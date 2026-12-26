import { isFlown, type Movement, type MovementForecast } from "@/lib/occupancy";
import { canonicalIdent, sameAirport } from "@/lib/ops-flights";
import { addMinutes, formatLocalHm } from "@/lib/time";

/** One flight we have both a plan and an as-flown time for. */
export type DelaySample = {
  direction: Movement["direction"];
  airport: string;
  scheduledMs: number;
  actualMs: number;
};

/** Offsets in minutes against the planned time. */
export type Spread = { n: number; early: number; mid: number; late: number };

export type DirectionStats = Spread & {
  /** Median delay per airport, pulled toward the overall median when data is thin. */
  byAirport: Record<string, number>;
};

export type RotationStats = {
  /** Median minutes from LIPB takeoff to landing back, per airport. */
  byAirport: Record<string, number>;
  spread: Spread;
};

/** Per archived day: minutes of the local day taken by unscheduled IFR. */
export type UnscheduledDay = { dateLocal: string; busy: [number, number][] };

export type ForecastStats = {
  arrival: DirectionStats;
  departure: DirectionStats;
  rotation: RotationStats;
  unscheduled: UnscheduledDay[];
};

const MIN_SAMPLES = 30;
const MIN_ROUTE_ROTATIONS = 4;
/** A route needs about this many flights before it outweighs the overall median. */
const ROUTE_SHRINK = 8;
const EARLY_Q = 0.1;
const LATE_Q = 0.8;
/** Longest LIPB → X → LIPB trip treated as one rotation. */
const MAX_ROTATION_MIN = 7 * 60;

/** Measured on the Sep–Dec 2026 archive; used until enough days are saved. */
export const DEFAULT_STATS: ForecastStats = {
  arrival: { n: 0, early: -26, mid: -4, late: 17, byAirport: {} },
  departure: { n: 0, early: -3, mid: 10, late: 26, byAirport: {} },
  rotation: { byAirport: {}, spread: { n: 0, early: -12, mid: 0, late: 16 } },
  unscheduled: [],
};

/**
 * Slack around live-board times. Provisional: the archive never stored
 * estimates, so these are judgement until the forecast log can measure them.
 */
const LIVE_RANGE = {
  airborne: { early: -8, late: 12 },
  estimate: { early: -15, late: 30 },
} as const;

export function quantile(values: number[], q: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

export function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

type Leg = {
  flightNumber: string;
  direction: Movement["direction"];
  otherAirport: string;
  at: Date;
};

const ARCHIVE_AIRPORT_MATCH_MIN = 180;

/** Pair one day's plan with what flew: flight number first, then airport. */
export function matchDay<P extends Leg, F extends Leg>(
  planned: P[],
  flown: F[],
): { pairs: { planned: P; flown: F }[]; unscheduled: F[] } {
  const free = new Set(planned);
  const pairs: { planned: P; flown: F }[] = [];
  const claim = (f: F, limitMin: number, same: (p: P) => boolean) => {
    let best: P | undefined;
    let gap = limitMin * 60_000;
    for (const p of free) {
      if (p.direction !== f.direction || !same(p)) continue;
      const d = Math.abs(p.at.getTime() - f.at.getTime());
      if (d <= gap) {
        best = p;
        gap = d;
      }
    }
    if (!best) return false;
    free.delete(best);
    pairs.push({ planned: best, flown: f });
    return true;
  };
  const rest = flown.filter(
    (f) =>
      !claim(
        f,
        24 * 60,
        (p) => canonicalIdent(p.flightNumber) === canonicalIdent(f.flightNumber),
      ),
  );
  const unscheduled = rest.filter(
    (f) =>
      !claim(f, ARCHIVE_AIRPORT_MATCH_MIN, (p) =>
        sameAirport(p.otherAirport, f.otherAirport),
      ),
  );
  return { pairs, unscheduled };
}

function directionStats(
  samples: DelaySample[],
  fallback: DirectionStats,
): DirectionStats {
  if (samples.length < MIN_SAMPLES) return fallback;
  const delay = (s: DelaySample) => (s.actualMs - s.scheduledMs) / 60_000;
  const mid = median(samples.map(delay));
  const routes = new Map<string, number[]>();
  for (const s of samples) {
    routes.set(s.airport, [...(routes.get(s.airport) ?? []), delay(s)]);
  }
  const byAirport: Record<string, number> = {};
  for (const [airport, delays] of routes) {
    const w = delays.length / (delays.length + ROUTE_SHRINK);
    byAirport[airport] = Math.round(w * median(delays) + (1 - w) * mid);
  }
  const delays = samples.map(delay);
  return {
    n: samples.length,
    early: Math.round(quantile(delays, EARLY_Q)),
    mid: Math.round(mid),
    late: Math.round(quantile(delays, LATE_Q)),
    byAirport,
  };
}

/** Pair each return with the latest outbound to the same airport before it. */
function rotations(samples: DelaySample[]): { airport: string; minutes: number }[] {
  const out: { airport: string; minutes: number }[] = [];
  const deps = samples.filter((s) => s.direction === "departure");
  for (const arr of samples) {
    if (arr.direction !== "arrival") continue;
    let best: DelaySample | undefined;
    for (const dep of deps) {
      const planned = (arr.scheduledMs - dep.scheduledMs) / 60_000;
      if (!sameAirport(dep.airport, arr.airport)) continue;
      if (planned <= 0 || planned > MAX_ROTATION_MIN) continue;
      if (!best || dep.scheduledMs > best.scheduledMs) best = dep;
    }
    if (!best) continue;
    const minutes = (arr.actualMs - best.actualMs) / 60_000;
    if (minutes > 0) out.push({ airport: arr.airport, minutes });
  }
  return out;
}

export function learnStats(
  samples: DelaySample[],
  unscheduled: UnscheduledDay[] = [],
): ForecastStats {
  const rot = new Map<string, number[]>();
  for (const r of rotations(samples)) {
    rot.set(r.airport, [...(rot.get(r.airport) ?? []), r.minutes]);
  }
  const rotationBy: Record<string, number> = {};
  const residuals: number[] = [];
  for (const [airport, mins] of rot) {
    if (mins.length < MIN_ROUTE_ROTATIONS) continue;
    const m = Math.round(median(mins));
    rotationBy[airport] = m;
    residuals.push(...mins.map((x) => x - m));
  }
  return {
    arrival: directionStats(
      samples.filter((s) => s.direction === "arrival"),
      DEFAULT_STATS.arrival,
    ),
    departure: directionStats(
      samples.filter((s) => s.direction === "departure"),
      DEFAULT_STATS.departure,
    ),
    rotation: {
      byAirport: rotationBy,
      spread:
        residuals.length >= MIN_SAMPLES
          ? {
              n: residuals.length,
              early: Math.round(quantile(residuals, EARLY_Q)),
              mid: 0,
              late: Math.round(quantile(residuals, LATE_Q)),
            }
          : DEFAULT_STATS.rotation.spread,
    },
    unscheduled,
  };
}

function around(
  at: Date,
  early: number,
  late: number,
  basis: MovementForecast["basis"],
  basisText: string,
): MovementForecast {
  return {
    predictedAt: at,
    earliest: addMinutes(at, Math.min(early, 0)),
    latest: addMinutes(at, Math.max(late, 0)),
    basis,
    basisText,
  };
}

function signed(min: number): string {
  if (min === 0) return "on time";
  return min > 0 ? `${min} min late` : `${-min} min early`;
}

function fromSchedule(m: Movement, stats: ForecastStats): MovementForecast {
  const planned = m.scheduledAt ?? m.at;
  const s = stats[m.direction];
  const shift = s.byAirport[m.otherAirport] ?? s.mid;
  const predictedAt = addMinutes(planned, shift);
  const earliest = addMinutes(planned, Math.min(s.early, shift));
  const latest = addMinutes(planned, Math.max(s.late, shift));
  return {
    predictedAt,
    earliest,
    latest,
    basis: "schedule",
    basisText: `schedule, usually ${signed(shift)}`,
  };
}

/** Outbound already gone: takeoff time plus the usual round trip for the route. */
function fromRotation(
  m: Movement,
  all: Movement[],
  stats: ForecastStats,
): MovementForecast | null {
  if (m.direction !== "arrival") return null;
  const planned = (m.scheduledAt ?? m.at).getTime();
  const out = all
    .filter((d) => {
      const gap = (planned - (d.scheduledAt ?? d.at).getTime()) / 60_000;
      return (
        d.direction === "departure" &&
        sameAirport(d.otherAirport, m.otherAirport) &&
        gap > 0 &&
        gap <= MAX_ROTATION_MIN
      );
    })
    .sort(
      (a, b) =>
        (b.scheduledAt ?? b.at).getTime() - (a.scheduledAt ?? a.at).getTime(),
    )[0];
  if (!out || out.status !== "departed") return null;
  const usual = stats.rotation.byAirport[m.otherAirport];
  if (usual == null) return null;
  const { early, late } = stats.rotation.spread;
  return around(
    addMinutes(out.at, usual),
    early,
    late,
    "rotation",
    `outbound left ${formatLocalHm(out.at)}, usual round trip`,
  );
}

/** Live-board row that only repeats the plan carries no news about today. */
const SAME_AS_PLAN_MIN = 5;
/** Rows still "scheduled" show the plan plus about 10 min of taxi time. */
const SAME_AS_PLAN_SCHEDULED_MIN = 15;

export function forecastMovement(
  m: Movement,
  all: Movement[],
  stats: ForecastStats,
): MovementForecast {
  if (isFlown(m)) {
    const exact = m.status === "arrived" || m.status === "departed";
    return around(
      m.at,
      0,
      0,
      "actual",
      exact ? "live board, flown" : "live board, exact time unknown",
    );
  }
  if (m.airborne || m.status === "enroute") {
    const { early, late } = LIVE_RANGE.airborne;
    return around(m.at, early, late, "live", "live board, airborne");
  }
  const onBoard = m.source === "ops";
  const news =
    onBoard &&
    (m.scheduledAt == null ||
      Math.abs(m.at.getTime() - m.scheduledAt.getTime()) >
        (m.status === "scheduled"
          ? SAME_AS_PLAN_SCHEDULED_MIN
          : SAME_AS_PLAN_MIN) *
          60_000);
  if (news) {
    const { early, late } = LIVE_RANGE.estimate;
    return around(m.at, early, late, "live", "live board estimate");
  }
  // Ferries and charters have no route history, so they use the overall delay.
  return fromRotation(m, all, stats) ?? fromSchedule(m, stats);
}

export function withForecasts(
  movements: Movement[],
  stats: ForecastStats,
): Movement[] {
  return movements.map((m) => {
    const forecast = forecastMovement(m, movements, stats);
    return {
      ...m,
      scheduledAt:
        m.scheduledAt ?? (m.source === "ops" ? undefined : m.at),
      at: forecast.predictedAt,
      forecast,
    };
  });
}

export type QuietRecord = { quietDays: number; days: number };

/** On how many archived days was this clock interval free of unscheduled IFR? */
export function quietRecord(
  startMin: number,
  endMin: number,
  stats: ForecastStats,
): QuietRecord | null {
  const days = stats.unscheduled.length;
  if (days < MIN_SAMPLES || endMin <= startMin) return null;
  const quietDays = stats.unscheduled.filter(
    (d) => !d.busy.some(([s, e]) => s < endMin && e > startMin),
  ).length;
  return { quietDays, days };
}
