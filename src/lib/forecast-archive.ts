import "server-only";

import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { TtlCache } from "@/lib/cache";
import { parseCalendarDate } from "@/lib/calendar-date";
import {
  learnStats,
  matchDay,
  withForecasts,
  type DelaySample,
  type ForecastStats,
  type UnscheduledDay,
} from "@/lib/forecast";
import {
  RETENTION_DAYS,
  atomicWriteJson,
  getHistoryDir,
  listHistoryDates,
  loadHistoryDay,
  withWriteLock,
} from "@/lib/history";
import {
  isFlown,
  movementOccupancy,
  type Movement,
  type MovementForecast,
} from "@/lib/occupancy";
import {
  canonicalIdent,
  mergeMovements,
  type OpsBundle,
} from "@/lib/ops-flights";
import { movementsOnDate } from "@/lib/schedule";
import {
  addLocalDays,
  formatLocalDate,
  localMinutes,
  todayLocalDate,
} from "@/lib/time";

/** Delays drift with the season, so only recent days teach them. */
export const LEARN_DAYS = 60;
export const QUIET_DAYS = 100;
const STATS_TTL_MS = 60 * 60_000;

const statsCache = new TtlCache<ForecastStats>();

export function resetForecastStatsForTests(): void {
  statsCache.clear();
}

type ArchiveOptions = {
  root?: string;
  planFor?: (dateLocal: string) => Movement[];
};

/** Learn delays and quiet hours from completed days before `now`. */
export async function buildForecastStats(
  now: Date,
  options: ArchiveOptions = {},
): Promise<ForecastStats> {
  const root = options.root ?? getHistoryDir();
  const planFor = options.planFor ?? movementsOnDate;
  const today = todayLocalDate(now);
  const learnFrom = addLocalDays(today, -LEARN_DAYS);
  const dates = (await listHistoryDates({ root, now }))
    .filter((d) => d < today)
    .slice(0, QUIET_DAYS);
  const samples: DelaySample[] = [];
  const unscheduled: UnscheduledDay[] = [];
  for (const dateLocal of dates) {
    const day = await loadHistoryDay(dateLocal, { root, now });
    if (!day) continue;
    const flown = day.movements.map((m) => ({
      ...m,
      at: new Date(m.at),
      scheduledAt: m.scheduledAt ? new Date(m.scheduledAt) : undefined,
    }));
    const { pairs, unscheduled: extra } = matchDay(planFor(dateLocal), flown);
    if (dateLocal >= learnFrom) {
      for (const { planned, flown: f } of pairs) {
        samples.push({
          direction: f.direction,
          airport: planned.otherAirport,
          // The time planned on the day beats a schedule imported since.
          scheduledMs: (f.scheduledAt ?? planned.at).getTime(),
          actualMs: f.at.getTime(),
        });
      }
      for (const f of extra) {
        if (!f.scheduledAt) continue;
        samples.push({
          direction: f.direction,
          airport: f.otherAirport,
          scheduledMs: f.scheduledAt.getTime(),
          actualMs: f.at.getTime(),
        });
      }
    }
    unscheduled.push({
      dateLocal,
      busy: extra
        // The plan may have been replaced since; the saved time still says so.
        .filter((m) => !m.scheduledAt)
        .map((m) => busyMinutes(m)),
    });
  }
  return learnStats(samples, unscheduled);
}

function busyMinutes(m: {
  direction: Movement["direction"];
  at: Date;
  flightNumber: string;
  otherAirport: string;
  otherCity: string;
  dateLocal: string;
}): [number, number] {
  const { atz, sector } = movementOccupancy({ id: "", ...m });
  const at = localMinutes(m.at);
  const offset = (d: Date) => (d.getTime() - m.at.getTime()) / 60_000;
  return [
    at + Math.min(offset(atz.start), offset(sector.start)),
    at + Math.max(offset(atz.end), offset(sector.end)),
  ];
}

export async function loadForecastStats(
  now = new Date(),
): Promise<ForecastStats> {
  const root = getHistoryDir();
  return statsCache.getOrFetch(
    `${root}|${todayLocalDate(now)}`,
    STATS_TTL_MS,
    () => buildForecastStats(now, { root }),
  );
}

/** One change in what we believed about a flight. */
export type ForecastLogEntry = {
  /** When we believed it. */
  t: string;
  /** Live-board time, if it was listed. */
  live?: string;
  predicted: string;
  earliest: string;
  latest: string;
  basis: MovementForecast["basis"];
  flown?: true;
};

export type ForecastLogFlight = {
  flightNumber: string;
  direction: Movement["direction"];
  otherAirport: string;
  scheduledAt?: string;
  /** First time the live board listed it: how much notice pilots had. */
  firstSeenAt?: string;
  log: ForecastLogEntry[];
};

export type ForecastLogFile = {
  dateLocal: string;
  flights: ForecastLogFlight[];
};

const LOG_DIR = "forecast-log";

export function forecastLogPath(
  dateLocal: string,
  root: string = getHistoryDir(),
): string | null {
  if (!parseCalendarDate(dateLocal)) return null;
  return join(root, LOG_DIR, `${dateLocal}.json`);
}

export async function loadForecastLog(
  dateLocal: string,
  root: string = getHistoryDir(),
): Promise<ForecastLogFile | null> {
  const path = forecastLogPath(dateLocal, root);
  if (!path) return null;
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as ForecastLogFile;
    if (parsed.dateLocal !== dateLocal || !Array.isArray(parsed.flights)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function sameBelief(a: ForecastLogEntry, b: ForecastLogEntry): boolean {
  return (
    a.live === b.live &&
    a.predicted === b.predicted &&
    a.earliest === b.earliest &&
    a.latest === b.latest &&
    a.basis === b.basis &&
    a.flown === b.flown
  );
}

function appendDay(
  prev: ForecastLogFile | null,
  dateLocal: string,
  movements: Movement[],
  seen: Movement[],
  now: Date,
): ForecastLogFile {
  const flights = structuredClone(prev?.flights ?? []);
  // The plan's time tells two same-number flights on one day apart.
  const keyOf = (n: string, dir: string, scheduledAt?: string) =>
    `${canonicalIdent(n)}|${dir}|${scheduledAt ?? ""}`;
  const byKey = new Map(
    flights.map((f) => [keyOf(f.flightNumber, f.direction, f.scheduledAt), f]),
  );
  for (const m of movements) {
    const f = m.forecast;
    if (!f) continue;
    const scheduledAt = m.scheduledAt?.toISOString();
    const key = keyOf(m.flightNumber, m.direction, scheduledAt);
    let flight = byKey.get(key);
    if (!flight) {
      flight = {
        flightNumber: m.flightNumber,
        direction: m.direction,
        otherAirport: m.otherAirport,
        scheduledAt,
        log: [],
      };
      byKey.set(key, flight);
      flights.push(flight);
    }
    const live =
      m.source === "ops"
        ? seen.find(
            (o) =>
              o.direction === m.direction &&
              canonicalIdent(o.flightNumber) === canonicalIdent(m.flightNumber),
          )
        : undefined;
    if (live && !flight.firstSeenAt) flight.firstSeenAt = now.toISOString();
    const entry: ForecastLogEntry = {
      t: now.toISOString(),
      ...(live ? { live: live.at.toISOString() } : {}),
      predicted: f.predictedAt.toISOString(),
      earliest: f.earliest.toISOString(),
      latest: f.latest.toISOString(),
      basis: f.basis,
      ...(isFlown(m) ? { flown: true as const } : {}),
    };
    const last = flight.log.at(-1);
    if (!last || !sameBelief(last, entry)) flight.log.push(entry);
  }
  return { dateLocal, flights };
}

/**
 * Record today's and tomorrow's forecasts whenever they change, so their real
 * accuracy and the notice given by the live board can be measured later.
 */
export async function logForecasts(
  bundle: OpsBundle,
  stats: ForecastStats,
  options: ArchiveOptions & { now?: Date } = {},
): Promise<string[]> {
  const now = options.now ?? new Date();
  const root = options.root ?? getHistoryDir();
  const planFor = options.planFor ?? movementsOnDate;
  if (bundle.source !== "flightaware" || bundle.stale || bundle.error) return [];
  return withWriteLock(async () => {
    await mkdir(join(root, LOG_DIR), { recursive: true });
    const today = todayLocalDate(now);
    const written: string[] = [];
    for (const dateLocal of [today, addLocalDays(today, 1)]) {
      const seen = bundle.movements.filter((m) => m.dateLocal === dateLocal);
      const movements = withForecasts(
        mergeMovements(planFor(dateLocal), seen),
        stats,
      );
      if (movements.length === 0) continue;
      const prev = await loadForecastLog(dateLocal, root);
      const next = `${JSON.stringify(appendDay(prev, dateLocal, movements, seen, now))}\n`;
      if (prev && next === `${JSON.stringify(prev)}\n`) continue;
      await atomicWriteJson(forecastLogPath(dateLocal, root)!, next);
      written.push(dateLocal);
    }
    await pruneForecastLog(root, now);
    return written;
  });
}

async function pruneForecastLog(root: string, now: Date): Promise<void> {
  const oldest = addLocalDays(formatLocalDate(now), -RETENTION_DAYS);
  for (const name of await readdir(/*turbopackIgnore: true*/ join(root, LOG_DIR))) {
    const date = parseCalendarDate(name.replace(/\.json$/, ""));
    if (!name.endsWith(".json") || !date || date >= oldest) continue;
    await unlink(join(root, LOG_DIR, name)).catch(() => undefined);
  }
}

/** Give flown rows the planned time they had, so the archive stands on its own. */
export function withPlannedTimes(
  bundle: OpsBundle,
  planFor: (dateLocal: string) => Movement[] = movementsOnDate,
): OpsBundle {
  const dates = [...new Set(bundle.movements.map((m) => m.dateLocal))];
  const movements = dates.flatMap((dateLocal) =>
    mergeMovements(
      planFor(dateLocal),
      bundle.movements.filter((m) => m.dateLocal === dateLocal),
    ).filter((m) => m.source === "ops"),
  );
  return { ...bundle, movements };
}
