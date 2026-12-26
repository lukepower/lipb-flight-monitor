import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STATS,
  forecastMovement,
  learnStats,
  matchDay,
  quietRecord,
  withForecasts,
  type DelaySample,
  type ForecastStats,
} from "@/lib/forecast";
import {
  buildForecastStats,
  loadForecastLog,
  logForecasts,
  withPlannedTimes,
} from "@/lib/forecast-archive";
import { listHistoryDates } from "@/lib/history";
import { softHolesForDay, vfrWindowsForDay, type Movement } from "@/lib/occupancy";
import type { OpsBundle } from "@/lib/ops-flights";
import { addLocalDays, addMinutes, formatLocalHm, fromZonedLocal } from "@/lib/time";
import { trackMovements } from "@/lib/tracking";

const DAY = "2026-12-26";
const at = (hm: string, day = DAY) => fromZonedLocal(day, hm);

function flight(
  flightNumber: string,
  direction: Movement["direction"],
  hm: string,
  over: Partial<Movement> = {},
): Movement {
  const dateLocal = over.dateLocal ?? DAY;
  return {
    id: `${flightNumber}-${direction}-${dateLocal}-${hm}`,
    flightNumber,
    direction,
    otherAirport: "BER",
    otherCity: "Berlin",
    at: at(hm, dateLocal),
    dateLocal,
    source: "timetable",
    ...over,
  };
}

const STATS: ForecastStats = {
  ...DEFAULT_STATS,
  rotation: {
    byAirport: { BER: 245 },
    spread: { n: 50, early: -10, mid: 0, late: 15 },
  },
};
const hm = (d: Date) => formatLocalHm(d);

describe("forecastMovement", () => {
  it("shifts an untouched departure by the usual delay", () => {
    const m = flight("BQ1950", "departure", "13:00");
    const f = forecastMovement(m, [m], STATS);
    expect([f.basis, hm(f.earliest), hm(f.predictedAt), hm(f.latest)]).toEqual([
      "schedule", "12:57", "13:10", "13:26",
    ]);
    expect(f.basisText).toBe("schedule, usually 10 min late");
  });

  it("prefers the route's own delay and keeps it inside the range", () => {
    const stats = {
      ...STATS,
      departure: { ...STATS.departure, byAirport: { BER: 35 } },
    };
    const m = flight("BQ1950", "departure", "13:00");
    const f = forecastMovement(m, [m], stats);
    expect(hm(f.predictedAt)).toBe("13:35");
    expect(f.latest >= f.predictedAt).toBe(true);
  });

  it("times a return from the outbound's real takeoff", () => {
    const out = flight("BQ1950", "departure", "13:00", { at: at("15:00"), scheduledAt: at("13:00"), status: "departed" });
    const back = flight("BQ1951", "arrival", "17:15");
    const f = forecastMovement(back, [out, back], STATS);
    expect([f.basis, hm(f.earliest), hm(f.predictedAt), hm(f.latest)]).toEqual([
      "rotation", "18:55", "19:05", "19:20",
    ]);
  });

  it("falls back to the schedule while the outbound is on the ground, or the route is new", () => {
    const out = flight("BQ1950", "departure", "13:00");
    const back = flight("BQ1951", "arrival", "17:15");
    expect(forecastMovement(back, [out, back], STATS).basis).toBe("schedule");
    const gone = { ...out, status: "departed" as const };
    expect(forecastMovement(back, [gone, back], DEFAULT_STATS).basis).toBe("schedule");
  });

  it("trusts live times over learned ones", () => {
    const ops = { source: "ops" as const, scheduledAt: at("17:15"), at: at("18:00") };
    const estimate = flight("BQ1951", "arrival", "17:15", { ...ops, status: "estimated" });
    expect(forecastMovement(estimate, [estimate], STATS)).toMatchObject({
      basis: "live", predictedAt: at("18:00"), basisText: "live board estimate",
    });
    const airborne = { ...estimate, airborne: true };
    expect(hm(forecastMovement(airborne, [airborne], STATS).latest)).toBe("18:12");
    const flown = { ...estimate, status: "arrived" as const };
    const f = forecastMovement(flown, [flown], STATS);
    expect([f.basis, f.earliest, f.latest]).toEqual(["actual", at("18:00"), at("18:00")]);
  });

  it("ignores a live row that only repeats the plan", () => {
    const m = flight("BQ1950", "departure", "13:00", { source: "ops", status: "scheduled", scheduledAt: at("13:00") });
    expect(forecastMovement(m, [m], STATS).basis).toBe("schedule");
    const padded = { ...m, at: at("13:10") };
    expect(forecastMovement(padded, [padded], STATS).basis).toBe("schedule");
    const moved = { ...m, at: at("13:40") };
    expect(forecastMovement(moved, [moved], STATS).basis).toBe("live");
  });

  it("would not have promised 15:40 on 26 Dec, when BQ1954 left at 15:43", () => {
    const m = flight("BQ1954", "departure", "14:25", { source: "ops", status: "scheduled", at: at("14:35"), scheduledAt: at("14:25") });
    const [late] = trackMovements(withForecasts([m], STATS), { now: at("15:40"), opsFresh: true });
    expect(late.tracking).toBe("overdue");
    const solidAt = (t: string) => vfrWindowsForDay(DAY, [late], 20).some((w) => w.start <= at(t) && w.end > at(t));
    expect(solidAt("15:43")).toBe(false);
  });
});

describe("learnStats", () => {
  const sample = (direction: Movement["direction"], airport: string, day: number, planned: number, delay: number): DelaySample => ({
    direction,
    airport,
    scheduledMs: Date.UTC(2026, 9, day, 0, planned),
    actualMs: Date.UTC(2026, 9, day, 0, planned + delay),
  });

  it("keeps defaults on thin data", () => {
    const s = learnStats([sample("departure", "BER", 1, 600, 90)]);
    expect(s.departure).toEqual(DEFAULT_STATS.departure);
    expect(s.rotation.byAirport).toEqual({});
  });

  it("learns delays, shrinks small routes and pairs rotations", () => {
    const list: DelaySample[] = [];
    for (let d = 1; d <= 28; d += 1) {
      list.push(sample("departure", "BER", d, 600, 12), sample("arrival", "BER", d, 855, 2));
      list.push(sample("departure", "DUS", d, 700, 12));
    }
    list.push(sample("departure", "WAW", 3, 800, 100));
    const s = learnStats(list);
    expect(s.departure.mid).toBe(12);
    expect(s.departure.byAirport.BER).toBe(12);
    expect(s.departure.byAirport.WAW).toBeGreaterThan(12);
    expect(s.departure.byAirport.WAW).toBeLessThan(30);
    expect(s.rotation.byAirport).toEqual({ BER: 245 });
  });
});

describe("matchDay", () => {
  it("pairs by number, then airport, and leaves the rest unscheduled", () => {
    const plan = [flight("BQ1938", "departure", "08:00", { otherAirport: "PVK" }), flight("BQ1950", "departure", "13:00")];
    const flown = [
      flight("BQ2344", "departure", "08:13", { otherAirport: "PVK" }),
      flight("BQ1950", "departure", "19:00"),
      flight("NJE1", "arrival", "13:00"),
    ];
    const { pairs, unscheduled } = matchDay(plan, flown);
    expect(pairs.map((p) => [p.planned.flightNumber, p.flown.flightNumber])).toEqual([
      ["BQ1950", "BQ1950"], ["BQ1938", "BQ2344"],
    ]);
    expect(unscheduled.map((m) => m.flightNumber)).toEqual(["NJE1"]);
  });
});

describe("solid and soft holes", () => {
  it("shrinks the solid part by the range and names the flight", () => {
    const list = withForecasts([flight("BQ1950", "departure", "13:00")], STATS);
    const before = vfrWindowsForDay(DAY, list, 45).find((w) => w.end < at("13:30"))!;
    expect(hm(before.end)).toBe("12:52"); // earliest 12:57 − 5
    expect(hm(before.soft!.end)).toBe("13:05"); // predicted 13:10 − 5
    expect(before.limitedBy?.end?.flightNumber).toBe("BQ1950");
    const after = vfrWindowsForDay(DAY, list, 45).find((w) => w.start > at("13:00"))!;
    expect(hm(after.start)).toBe("13:36"); // latest 13:26 + 10
    expect(hm(after.soft!.start)).toBe("13:20");
  });

  it("matches the old holes when there is no forecast", () => {
    const list = [flight("BQ1950", "departure", "13:00")];
    const solid = vfrWindowsForDay(DAY, list, 1).map((w) => [w.start, w.end]).sort();
    expect(solid).toEqual(softHolesForDay(DAY, list).map((h) => [h.start, h.end]).sort());
  });

  it("offers no solid hole while BQ1950 is overdue, then releases it", () => {
    const board = (now: string) =>
      trackMovements(withForecasts([flight("BQ1950", "departure", "13:00")], STATS), { now: at(now), opsFresh: true });
    const overdue = board("15:40");
    expect(overdue[0].tracking).toBe("overdue");
    expect(vfrWindowsForDay(DAY, overdue, 20).filter((w) => w.end > at("15:41")).map((w) => hm(w.start))).toEqual(["16:20"]);
    expect(softHolesForDay(DAY, overdue).some((h) => h.start < at("15:40") && h.end > at("15:40"))).toBe(true);
    const gone = board("16:15");
    expect(gone[0].tracking).toBe("no-record");
    expect(vfrWindowsForDay(DAY, gone, 45)).toHaveLength(1);
  });

  it("moves an unseen flight's range up to now", () => {
    const [m] = trackMovements(withForecasts([flight("BQ1950", "departure", "13:00")], STATS), { now: at("13:20"), opsFresh: true });
    expect(m.tracking).toBe("expected");
    expect(hm(m.at)).toBe("13:20");
    expect(hm(m.forecast!.earliest)).toBe("13:15");
    expect(hm(m.forecast!.latest)).toBe("13:26");
  });

  it("survives the clock change and a prediction past midnight", () => {
    const dst = withForecasts([flight("BQ1", "departure", "07:00", { dateLocal: "2026-10-25" })], STATS)[0];
    expect(dst.at.getTime() - at("07:00", "2026-10-25").getTime()).toBe(10 * 60_000);
    const late = withForecasts([flight("BQ2", "departure", "23:55")], STATS)[0];
    expect(late.dateLocal).toBe(DAY);
    expect(hm(late.at)).toBe("00:05");
  });
});

describe("quietRecord", () => {
  const days = Array.from({ length: 40 }, (_, i) => ({
    dateLocal: addLocalDays("2026-10-01", i),
    busy: (i < 10 ? [[600, 620]] : []) as [number, number][],
  }));
  it("counts days without unscheduled traffic in the interval", () => {
    const stats = { ...DEFAULT_STATS, unscheduled: days };
    expect(quietRecord(610, 660, stats)).toEqual({ quietDays: 30, days: 40 });
    expect(quietRecord(620, 660, stats)).toEqual({ quietDays: 40, days: 40 });
  });
  it("stays silent on thin data", () => {
    expect(quietRecord(610, 660, { ...DEFAULT_STATS, unscheduled: days.slice(0, 5) })).toBeNull();
  });
});

describe("archive", () => {
  const board = (movements: Movement[], over: Partial<OpsBundle> = {}): OpsBundle => ({
    movements, source: "flightaware", fetchedAt: at("12:00").toISOString(), ...over,
  });
  const plan = (d: string) => (d === DAY ? [flight("BQ1950", "departure", "13:00")] : []);
  const live = (hmText: string, status: Movement["status"]) =>
    flight("BQ1950", "departure", hmText, { source: "ops", status, id: "ops" });

  it("learns only from days before today, including old files without planned times", async () => {
    const root = mkdtempSync(join(tmpdir(), "lipb-fc-"));
    for (let i = 0; i <= 35; i += 1) {
      const dateLocal = addLocalDays(DAY, -i);
      const m = flight("BQ1950", "departure", "13:00", { dateLocal });
      const delay = i === 0 ? 500 : 20;
      writeFileSync(join(root, `${dateLocal}.json`), JSON.stringify({
        dateLocal,
        movements: [{ flightNumber: "BQ1950", direction: "departure", otherAirport: "BER", otherCity: "Berlin", dateLocal, at: addMinutes(m.at, delay).toISOString() }],
      }));
    }
    const stats = await buildForecastStats(at("12:00"), {
      root,
      planFor: (d) => [flight("BQ1950", "departure", "13:00", { dateLocal: d })],
    });
    expect(stats.departure).toMatchObject({ n: 35, mid: 20 });
    expect(stats.unscheduled).toHaveLength(35);
  });

  it("logs changes only, with the first sighting, and stays out of the history list", async () => {
    const root = mkdtempSync(join(tmpdir(), "lipb-fc-"));
    const opts = (now: string) => ({ root, now: at(now), planFor: plan });
    await logForecasts(board([]), STATS, opts("10:00"));
    await logForecasts(board([live("13:30", "estimated")]), STATS, opts("11:00"));
    expect(await logForecasts(board([live("13:30", "estimated")]), STATS, opts("11:10"))).toEqual([]);
    await logForecasts(board([live("13:41", "departed")]), STATS, opts("13:50"));
    const [f] = (await loadForecastLog(DAY, root))!.flights;
    expect(f.firstSeenAt).toBe(at("11:00").toISOString());
    expect(f.log.map((e) => e.basis)).toEqual(["schedule", "live", "actual"]);
    expect(f.log.at(-1)?.flown).toBe(true);
    expect(await listHistoryDates({ root, now: at("14:00") })).toEqual([]);
  });

  it("does not log from a stale board", async () => {
    const root = mkdtempSync(join(tmpdir(), "lipb-fc-"));
    expect(await logForecasts(board([], { stale: true }), STATS, { root, now: at("10:00"), planFor: plan })).toEqual([]);
  });

  it("adds planned times to flown rows without inventing flights", () => {
    const out = withPlannedTimes(board([live("13:41", "departed"), flight("NJE1", "arrival", "15:00", { source: "ops", otherAirport: "LBG" })]), plan);
    expect(out.movements).toHaveLength(2);
    expect(out.movements.find((m) => m.flightNumber === "BQ1950")?.scheduledAt).toEqual(at("13:00"));
    expect(out.movements.find((m) => m.flightNumber === "NJE1")?.scheduledAt).toBeUndefined();
  });
});
