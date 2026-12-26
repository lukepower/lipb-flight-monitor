import { describe, expect, it } from "vitest";
import { buildDayBoard, type DayBoard, type WindowView } from "@/lib/board";
import { agendaRows, decide, flightDetail } from "@/lib/decision";
import type { Movement } from "@/lib/occupancy";
import { fromZonedLocal } from "@/lib/time";

const DAY = "2026-12-26";
const at = (hm: string) => fromZonedLocal(DAY, hm);
const NO_TAF = { raw: "", issuedAt: null, validFrom: null, validTo: null, periods: [] };

function flown(n: string, direction: Movement["direction"], ap: string, hm: string): Movement {
  return {
    id: `${n}-${direction}`,
    flightNumber: n,
    direction,
    otherAirport: ap,
    otherCity: ap,
    at: at(hm),
    dateLocal: DAY,
    source: "ops",
    status: direction === "arrival" ? "arrived" : "departed",
  };
}

/** Everything seen on 26 Dec by 15:40; BQ1950, BQ1954 and BQ1932 were not. */
const SEEN = [
  flown("BQ1995", "departure", "WAW", "09:51"),
  flown("BQ1963", "departure", "ANR", "10:12"),
  flown("BQ1952", "departure", "DUS", "10:26"),
  flown("BQ1943", "departure", "CPH", "11:59"),
  flown("BQ1964", "arrival", "ANR", "14:22"),
  flown("BQ1996", "arrival", "WAW", "14:54"),
  flown("BQ1953", "arrival", "DUS", "15:18"),
];

function board(
  hm: string,
  { fresh = true, quality = "good" as WindowView["quality"] } = {},
): DayBoard {
  const b = buildDayBoard(
    DAY,
    NO_TAF,
    [],
    SEEN.filter((m) => m.at <= at(hm)),
    null,
    [],
    at(hm),
    fresh,
  );
  return { ...b, windows: b.windows.map((w) => ({ ...w, quality })) };
}

describe("decide", () => {
  it("offers no window at 15:40 on 26 Dec while three departures are late", () => {
    const d = decide(board("15:40"), 45, at("15:40"));
    expect(d.kind).toBe("late");
    expect(d.window).toBeNull();
    expect(d.late.map((m) => m.flightNumber)).toEqual(["BQ1950", "BQ1954", "BQ1932"]);
    expect(d.opensAfterLate).toBe(true);
  });

  it("counts down inside a gap and names the flight that ends it", () => {
    const b = board("10:45");
    const w = b.windows.find((x) => Date.parse(x.startIso) <= at("10:45").getTime() && Date.parse(x.endIso) > at("10:45").getTime())!;
    const d = decide(b, 20, at("10:45"));
    expect(d.kind).toBe("now");
    expect(d.window?.endHm).toBe(w.endHm);
    expect(d.minutesLeft).toBe(Math.round((Date.parse(w.endIso) - at("10:45").getTime()) / 60_000));
    expect(d.nextFlight?.flightNumber).toBe("BQ1943");
  });

  it("points to the next gap before the first one opens", () => {
    const d = decide(board("06:00"), 45, at("06:00"));
    expect(d.kind).toBe("next");
    expect(d.window?.startHm).toBe("07:22");
  });

  it("never offers a gap without usable weather", () => {
    for (const quality of ["poor", "unknown"] as const) {
      const d = decide(board("06:00", { quality }), 45, at("06:00"));
      expect(d.kind).toBe("weather");
    }
    expect(decide(board("06:00", { quality: "marginal" }), 45, at("06:00")).kind).toBe("next");
  });

  it("says not confirmed when the live board is down", () => {
    const d = decide(board("15:40", { fresh: false }), 45, at("15:40"));
    expect(d.kind).toBe("unconfirmed");
    expect(d.unconfirmed.map((m) => m.flightNumber)).toContain("BQ1950");
  });

  it("reports the end of daylight and an empty rest of the day", () => {
    expect(decide(board("18:00"), 45, at("18:00")).kind).toBe("dark");
    const none = { ...board("06:00"), windows: [], softHoles: [] };
    expect(decide(none, 45, at("06:00")).kind).toBe("none");
  });
});

describe("agendaRows", () => {
  it("lists late flights first and keeps flown ones apart", () => {
    const { next, flown: done } = agendaRows(board("15:40"), 45, at("15:40"));
    const numbers = next.map((r) => (r.kind === "flight" ? r.flight.flightNumber : "gap"));
    expect(numbers.slice(0, 3)).toEqual(["BQ1950", "BQ1954", "BQ1932"]);
    expect(done.map((m) => m.flightNumber)).toContain("BQ1964");
    expect(numbers).not.toContain("BQ1964");
  });

  it("hides gaps under the minimum unless picked on the timeline", () => {
    const b = board("06:00");
    const short = b.windows.find((w) => w.durationMin < 45)!;
    expect(short).toBeTruthy();
    const starts = (open: string | null) =>
      agendaRows(b, 45, at("06:00"), open).next.flatMap((r) => (r.kind === "gap" ? [r.gap.startIso] : []));
    expect(starts(null)).not.toContain(short.startIso);
    expect(starts(short.startIso)).toContain(short.startIso);
  });

  it("puts gaps and flights in time order", () => {
    const rows = agendaRows(board("06:00"), 20, at("06:00")).next;
    expect(rows[0].kind).toBe("gap");
    expect(rows.map((r) => r.startMs)).toEqual(rows.map((r) => r.startMs).sort((a, b) => a - b));
  });
});

describe("flightDetail", () => {
  it("explains where the time comes from", () => {
    const b = board("15:40");
    const by = (n: string) => b.movements.find((m) => m.flightNumber === n)!;
    expect(flightDetail(by("BQ1950"))).toBe("planned 13:00, takeoff not seen");
    expect(flightDetail(by("BQ1964"))).toBe("planned 14:25");
    const early = board("10:45").movements.find((m) => m.flightNumber === "BQ1964")!;
    expect(flightDetail(early)).toMatch(/^\d\d:\d\d–\d\d:\d\d, /);
  });
});
