import { OVERDUE_GIVE_UP_MIN } from "@/lib/constants";
import {
  isFlown,
  type Movement,
  type MovementForecast,
  type MovementTracking,
} from "@/lib/occupancy";
import { sameAirport } from "@/lib/ops-flights";
import { todayLocalDate } from "@/lib/time";

/** Slack for a flight without a forecast before it counts as overdue. */
export const OVERDUE_GRACE_MIN = 40;

export type TrackingContext = {
  now: Date;
  /** Live board fetched and current. When false we cannot call anything overdue. */
  opsFresh: boolean;
};

/** The aircraft is on its way back (or already home), so the outbound did leave. */
function returnLegSeen(dep: Movement, all: Movement[]): boolean {
  if (dep.direction !== "departure") return false;
  const depMs = (dep.scheduledAt ?? dep.at).getTime();
  const back = all
    .filter(
      (m) =>
        m.direction === "arrival" &&
        m.dateLocal === dep.dateLocal &&
        sameAirport(m.otherAirport, dep.otherAirport) &&
        (m.scheduledAt ?? m.at).getTime() > depMs,
    )
    .sort(
      (a, b) =>
        (a.scheduledAt ?? a.at).getTime() - (b.scheduledAt ?? b.at).getTime(),
    )[0];
  if (!back) return false;
  // Another departure to the same airport in between owns that return leg.
  const backMs = (back.scheduledAt ?? back.at).getTime();
  const later = all.some(
    (m) =>
      m !== dep &&
      m.direction === "departure" &&
      m.dateLocal === dep.dateLocal &&
      sameAirport(m.otherAirport, dep.otherAirport) &&
      (m.scheduledAt ?? m.at).getTime() > depMs &&
      (m.scheduledAt ?? m.at).getTime() < backMs,
  );
  if (later) return false;
  return isFlown(back) || back.airborne === true || back.status === "enroute";
}

function trackingFor(
  m: Movement,
  all: Movement[],
  ctx: TrackingContext,
): MovementTracking | undefined {
  if (isFlown(m)) return undefined;
  const nowMs = ctx.now.getTime();
  const atMs = m.at.getTime();
  if (nowMs > atMs && returnLegSeen(m, all)) return "inferred";
  const latestMs =
    m.forecast?.latest.getTime() ?? atMs + OVERDUE_GRACE_MIN * 60_000;
  if (nowMs <= latestMs) return "expected";
  if (nowMs > Math.max(atMs + OVERDUE_GIVE_UP_MIN * 60_000, latestMs)) {
    return "no-record";
  }
  return ctx.opsFresh ? "overdue" : "unconfirmed";
}

/** Live board lag: a flight can move this long before we hear about it. */
const BOARD_LAG_MIN = 5;

/**
 * An unseen flight cannot have moved yet, so its range starts now. Once overdue
 * it could move at any time until we stop waiting for it.
 */
function clampForecast(
  m: Movement,
  tracking: MovementTracking,
  ctx: TrackingContext,
): MovementForecast | undefined {
  const f = m.forecast;
  if (!f) return undefined;
  const nowMs = ctx.now.getTime();
  if (tracking === "expected") {
    // Without a live board we cannot rule out that it already went.
    if (!ctx.opsFresh) return f;
    const floor = nowMs - BOARD_LAG_MIN * 60_000;
    if (f.earliest.getTime() >= floor) return f;
    const earliest = new Date(floor);
    return {
      ...f,
      earliest,
      predictedAt: f.predictedAt < earliest ? ctx.now : f.predictedAt,
    };
  }
  if (tracking === "overdue" || tracking === "unconfirmed") {
    const giveUp = new Date(m.at.getTime() + OVERDUE_GIVE_UP_MIN * 60_000);
    return {
      ...f,
      earliest: tracking === "overdue" ? ctx.now : f.earliest,
      latest: giveUp > f.latest ? giveUp : f.latest,
    };
  }
  return f;
}

/** Annotate today's flights with whether they are still awaited. */
export function trackMovements(
  movements: Movement[],
  ctx: TrackingContext,
): Movement[] {
  const today = todayLocalDate(ctx.now);
  return movements.map((m) => {
    if (m.dateLocal !== today) return m;
    const tracking = trackingFor(m, movements, ctx);
    if (!tracking) return m;
    const forecast = clampForecast(m, tracking, ctx);
    if (!forecast) return { ...m, tracking };
    // An overdue flight keeps its last predicted time; only its range moves.
    const at = tracking === "expected" ? forecast.predictedAt : m.at;
    return { ...m, at, tracking, forecast };
  });
}
