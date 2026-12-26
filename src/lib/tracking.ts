import { OVERDUE_GIVE_UP_MIN } from "@/lib/constants";
import { isFlown, type Movement, type MovementTracking } from "@/lib/occupancy";
import { sameAirport } from "@/lib/ops-flights";
import { todayLocalDate } from "@/lib/time";

/** Default slack before an unseen flight counts as overdue (≈ p90 of delays). */
export const OVERDUE_GRACE_MIN = 40;

export type TrackingContext = {
  now: Date;
  /** Live board fetched and current. When false we cannot call anything overdue. */
  opsFresh: boolean;
  /** Last moment the flight would still be on its usual pattern. */
  latestOf?: (m: Movement) => Date;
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
    ctx.latestOf?.(m).getTime() ?? atMs + OVERDUE_GRACE_MIN * 60_000;
  if (nowMs <= latestMs) return "expected";
  if (nowMs > Math.max(atMs + OVERDUE_GIVE_UP_MIN * 60_000, latestMs)) {
    return "no-record";
  }
  return ctx.opsFresh ? "overdue" : "unconfirmed";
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
    return tracking ? { ...m, tracking } : m;
  });
}
