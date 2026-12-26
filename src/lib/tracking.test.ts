import { describe, expect, it } from "vitest";
import { isPastMovement, type Movement } from "@/lib/occupancy";
import { mergeMovements, parseFlightAwareMarkdown } from "@/lib/ops-flights";
import { fromZonedLocal } from "@/lib/time";
import { trackMovements } from "@/lib/tracking";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const DAY = "2026-12-26";
const at = (hm: string) => fromZonedLocal(DAY, hm);

function flight(
  flightNumber: string,
  direction: Movement["direction"],
  hm: string,
  over: Partial<Movement> = {},
): Movement {
  return {
    id: `${flightNumber}-${direction}-${hm}`,
    flightNumber,
    direction,
    otherAirport: "BER",
    otherCity: "Berlin",
    at: at(hm),
    dateLocal: DAY,
    source: "timetable",
    ...over,
  };
}

const track = (list: Movement[], hm: string, opsFresh = true) =>
  trackMovements(list, { now: at(hm), opsFresh });

describe("trackMovements", () => {
  it("does not treat an unseen BQ1950 as flown (board of 26 Dec, 15:40)", () => {
    const [m] = track([flight("BQ1950", "departure", "13:00")], "15:40");
    expect(m.tracking).toBe("overdue");
    expect(isPastMovement(m, at("15:40"))).toBe(false);
  });

  it("waits quietly inside the usual delay", () => {
    const [m] = track([flight("BQ1950", "departure", "13:00")], "13:20");
    expect(m.tracking).toBe("expected");
    expect(isPastMovement(m, at("13:20"))).toBe(false);
  });

  it("says unconfirmed, not overdue, when the live board is down", () => {
    const [m] = track([flight("BQ1950", "departure", "13:00")], "15:40", false);
    expect(m.tracking).toBe("unconfirmed");
  });

  it("gives up after three hours", () => {
    const [m] = track([flight("BQ1950", "departure", "13:00")], "16:01");
    expect(m.tracking).toBe("no-record");
    expect(isPastMovement(m, at("16:01"))).toBe(true);
  });

  it("infers the departure once its return leg is airborne", () => {
    const list = [
      flight("BQ1950", "departure", "13:00"),
      flight("BQ1951", "arrival", "17:15", { airborne: true, status: "estimated" }),
    ];
    const [dep] = track(list, "15:40");
    expect(dep.tracking).toBe("inferred");
    expect(isPastMovement(dep, at("15:40"))).toBe(true);
  });

  it("does not infer from a return leg that is only scheduled", () => {
    const list = [
      flight("BQ1950", "departure", "13:00"),
      flight("BQ1951", "arrival", "17:15", { status: "estimated" }),
    ];
    expect(track(list, "15:40")[0].tracking).toBe("overdue");
  });

  it("credits a return leg to the later of two outbounds", () => {
    const list = [
      flight("BQ1950", "departure", "12:00"),
      flight("BQ1956", "departure", "13:00"),
      flight("BQ1951", "arrival", "16:00", { airborne: true }),
    ];
    const [first, second] = track(list, "14:30");
    expect(first.tracking).toBe("overdue");
    expect(second.tracking).toBe("inferred");
  });

  it("leaves flown and other-day flights alone", () => {
    const flown = flight("BQ1", "departure", "10:00", { status: "departed" });
    const unknown = flight("IAM9001", "arrival", "10:00", {
      status: "estimated",
      completed: true,
    });
    const tomorrow = flight("BQ2", "departure", "10:00", { dateLocal: "2026-12-27" });
    for (const m of track([flown, unknown, tomorrow], "15:40")) {
      expect(m.tracking).toBeUndefined();
    }
  });
});

describe("live board matching", () => {
  const ops = (n: string, hm: string, over: Partial<Movement> = {}) =>
    flight(n, "departure", hm, { id: `ops-${n}`, source: "ops", status: "departed", ...over });

  it("keeps a six-hour delay as one flight, not a ghost plus an extra", () => {
    const merged = mergeMovements([flight("BQ1936", "departure", "11:00")], [ops("BQ1936", "17:07")]);
    expect(merged).toHaveLength(1);
    expect(merged[0].scheduledAt).toEqual(at("11:00"));
  });

  it("matches the nearest slot when a number flies twice", () => {
    const merged = mergeMovements(
      [flight("BQ1", "departure", "09:00"), flight("BQ1", "departure", "15:00")],
      [ops("BQ1", "14:50")],
    );
    expect(merged.find((m) => m.source === "ops")?.scheduledAt).toEqual(at("15:00"));
  });

  it("does not let an airport match steal a delayed flight's slot", () => {
    const merged = mergeMovements(
      [flight("BQ1950", "departure", "13:00")],
      [ops("NJE1", "13:10"), ops("BQ1950", "15:30")],
    );
    expect(merged.find((m) => m.flightNumber === "BQ1950")?.scheduledAt).toEqual(at("13:00"));
    expect(merged.find((m) => m.flightNumber === "NJE1")?.scheduledAt).toBeUndefined();
  });

  it("reads airborne and completed from the board sections", () => {
    const sample = readFileSync(resolve(process.cwd(), "data/ops-sample.md"), "utf8");
    const rows = parseFlightAwareMarkdown(sample, fromZonedLocal("2026-09-05", "14:40"));
    const row = (n: string) => rows.find((m) => m.flightNumber === n);
    expect(row("BQ1905")?.airborne).toBe(true); // left Brindisi, ETA estimated
    expect(row("BN2110")?.airborne).toBeUndefined(); // both clocks estimated
    expect(row("BQ1911")?.airborne).toBeUndefined(); // tomorrow's plan
    expect(row("IAM9001")?.completed).toBe(true);
  });
});
