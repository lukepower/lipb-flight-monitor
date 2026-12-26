import type { DayBoard, SerializedMovement, WindowView } from "@/lib/board";
import { isPastMovement } from "@/lib/occupancy";
import { todayLocalDate } from "@/lib/time";

export type Decision = {
  kind:
    | "late" // late flights keep every gap closed
    | "unconfirmed" // live board down, flights may or may not have gone
    | "now" // inside a gap
    | "next" // gap later in the day
    | "weather" // gaps exist, but none with VFR or marginal weather
    | "dark" // daylight is over
    | "none";
  /** The gap the card is about. */
  window: WindowView | null;
  minutesLeft: number;
  /** Scheduled flight that ends the gap. */
  nextFlight: SerializedMovement | null;
  late: SerializedMovement[];
  unconfirmed: SerializedMovement[];
  /** Late flights are all that keeps a long enough gap closed. */
  opensAfterLate: boolean;
};

export function isFlyable(w: Pick<WindowView, "quality">): boolean {
  return w.quality === "good" || w.quality === "marginal";
}

const ms = (iso: string) => Date.parse(iso);

/** Gaps of at least the chosen length that are not over yet, soonest first. */
export function upcomingGaps(
  day: DayBoard,
  minMinutes: number,
  now: Date,
): WindowView[] {
  return day.windows
    .filter((w) => w.durationMin >= minMinutes && ms(w.endIso) > now.getTime())
    .sort((a, b) => ms(a.startIso) - ms(b.startIso));
}

export function decide(
  day: DayBoard,
  minMinutes: number,
  now: Date,
): Decision {
  const nowMs = now.getTime();
  const late = day.movements.filter((m) => m.tracking === "overdue");
  const unconfirmed = day.movements.filter((m) => m.tracking === "unconfirmed");
  const gaps = upcomingGaps(day, minMinutes, now);
  const base = {
    window: null,
    minutesLeft: 0,
    nextFlight: null,
    late,
    unconfirmed,
    opensAfterLate: day.softHoles.some(
      (h) =>
        ms(h.endIso) - Math.max(ms(h.startIso), nowMs) >= minMinutes * 60_000,
    ),
  };
  const about = (w: WindowView) => ({
    window: w,
    minutesLeft: Math.max(
      1,
      Math.round((ms(w.endIso) - Math.max(ms(w.startIso), nowMs)) / 60_000),
    ),
    nextFlight: day.movements.find((m) => m.id === w.endFlightId) ?? null,
  });

  if (ms(day.daylight.vfrEndIso) <= nowMs) return { ...base, kind: "dark" };
  if (late.length > 0 && gaps.length === 0) return { ...base, kind: "late" };
  const flyable = gaps.find(isFlyable);
  if (unconfirmed.length > 0) {
    return { ...base, ...(flyable ? about(flyable) : {}), kind: "unconfirmed" };
  }
  if (flyable) {
    const inside = ms(flyable.startIso) <= nowMs;
    return { ...base, ...about(flyable), kind: inside ? "now" : "next" };
  }
  if (gaps.length > 0) return { ...base, ...about(gaps[0]), kind: "weather" };
  return { ...base, kind: "none" };
}

export type AgendaRow =
  | { kind: "gap"; key: string; startMs: number; gap: WindowView }
  | { kind: "flight"; key: string; startMs: number; flight: SerializedMovement };

/**
 * One list of gaps and flights in time order. Late and unconfirmed flights come
 * first, since they can move at any moment. Flown and never-seen flights are
 * kept apart in `flown`.
 */
export function agendaRows(
  day: DayBoard,
  minMinutes: number,
  now: Date,
  /** Shorter gap picked on the timeline; listed too so it can open. */
  openIso: string | null = null,
): { next: AgendaRow[]; flown: SerializedMovement[] } {
  const nowMs = now.getTime();
  const isToday = day.dateLocal === todayLocalDate(now);
  const flown = day.movements.filter((m) => isPastMovement(m, now));
  const done = new Set(flown.map((m) => m.id));
  const waiting = (m: SerializedMovement) =>
    m.tracking === "overdue" || m.tracking === "unconfirmed";
  const flights: AgendaRow[] = day.movements
    .filter((m) => !done.has(m.id))
    .map((flight) => ({
      kind: "flight",
      key: flight.id,
      startMs: waiting(flight) ? -1 : ms(flight.atIso),
      flight,
    }));
  const gaps: AgendaRow[] = day.windows
    .filter(
      (w) =>
        (w.durationMin >= minMinutes || w.startIso === openIso) &&
        ms(w.endIso) > nowMs,
    )
    .map((gap) => ({
      kind: "gap",
      key: `gap-${gap.startIso}`,
      startMs: isToday ? Math.max(ms(gap.startIso), nowMs) : ms(gap.startIso),
      gap,
    }));
  // Array.sort is stable, so late flights keep their planned order.
  const next = [...flights, ...gaps].sort((a, b) => a.startMs - b.startMs);
  return { next, flown };
}

/** "11:31–12:01, usually 13 min late" */
export function flightDetail(m: SerializedMovement): string {
  if (m.tracking === "overdue") {
    return `planned ${m.scheduledHm ?? m.atHm}, ${m.direction === "arrival" ? "landing" : "takeoff"} not seen`;
  }
  if (m.tracking === "unconfirmed") {
    return `planned ${m.scheduledHm ?? m.atHm}, live board unavailable`;
  }
  if (m.basis === "actual" || m.completed) {
    return m.scheduledHm ? `planned ${m.scheduledHm}` : "";
  }
  const range = m.earliestHm && m.latestHm ? `${m.earliestHm}–${m.latestHm}` : "";
  const why = (m.basisText ?? "")
    .replace(/^schedule, /, "")
    .replace(/^outbound left (\S+), .*/, "left here $1")
    .replace(/^live board, airborne$/, "airborne")
    .replace(/^live board estimate$/, "live estimate");
  return [range, why].filter(Boolean).join(", ");
}
