/**
 * Replay an archive folder through the real forecast code.
 *
 *   npx tsx --conditions=react-server scripts/backtest-forecast.ts <history-dir> [test-from]
 *
 * Each day is predicted from earlier days only.
 */
import {
  buildForecastStats,
} from "../src/lib/forecast-archive";
import {
  forecastMovement,
  matchDay,
  median,
  quantile,
  withForecasts,
} from "../src/lib/forecast";
import { deserializeAsFlown, listHistoryDates, loadHistoryDay } from "../src/lib/history";
import { movementOccupancy, vfrWindowsForDay, type Movement } from "../src/lib/occupancy";
import { movementsOnDate } from "../src/lib/schedule";
import { addMinutes, fromZonedLocal, todayLocalDate } from "../src/lib/time";

const MIN = 60_000;

function report(label: string, errors: number[], inside?: number) {
  const abs = errors.map(Math.abs);
  const within = abs.filter((e) => e <= 10).length / abs.length;
  console.log(
    `  ${label.padEnd(34)} n=${String(abs.length).padStart(4)}  median ${median(abs).toFixed(0).padStart(3)} min  p80 ${quantile(abs, 0.8).toFixed(0).padStart(3)} min  within 10: ${(within * 100).toFixed(0)}%` +
      (inside == null ? "" : `  in range: ${((inside / abs.length) * 100).toFixed(0)}%`),
  );
}

async function main() {
  const [root, from = "2026-10-05"] = process.argv.slice(2);
  if (!root) throw new Error("usage: backtest-forecast.ts <history-dir> [test-from]");
  const now = new Date();
  const dates = (await listHistoryDates({ root, now }))
    .filter((d) => d >= from && d < todayLocalDate(now))
    .sort();
  const err: Record<string, { plan: number[]; ours: number[]; inside: number }> = {};
  const holes = {
    plan: { n: 0, minutes: 0, scheduled: 0, unscheduled: 0 },
    solid: { n: 0, minutes: 0, scheduled: 0, unscheduled: 0 },
  };
  const add = (key: string, planned: Date, actual: Date, f: ReturnType<typeof forecastMovement>) => {
    const e = (err[key] ??= { plan: [], ours: [], inside: 0 });
    e.plan.push((actual.getTime() - planned.getTime()) / MIN);
    e.ours.push((actual.getTime() - f.predictedAt.getTime()) / MIN);
    if (actual >= f.earliest && actual <= f.latest) e.inside += 1;
  };

  for (const dateLocal of dates) {
    const stats = await buildForecastStats(fromZonedLocal(dateLocal, "05:00"), { root });
    const day = await loadHistoryDay(dateLocal, { root, now });
    if (!day) continue;
    const plan = movementsOnDate(dateLocal).map((m) => ({ ...m, scheduledAt: m.at }));
    const flown = day.movements.map(deserializeAsFlown);
    const { pairs, unscheduled } = matchDay(plan, flown);

    for (const { planned, flown: f } of pairs) {
      add(planned.direction, planned.at, f.at, forecastMovement(planned, plan, stats));
      if (planned.direction !== "arrival") continue;
      const board: Movement[] = plan.map((p) => {
        const left = pairs.find((x) => x.planned === p && p.direction === "departure");
        return left ? { ...p, at: left.flown.at, status: "departed" } : p;
      });
      const live = forecastMovement(planned, board, stats);
      if (live.basis === "rotation") add("return, outbound left", planned.at, f.at, live);
    }

    const lo = fromZonedLocal(dateLocal, "08:30");
    const hi = fromZonedLocal(dateLocal, "16:30");
    const blocks = (list: { at: Date; direction: Movement["direction"] }[]) =>
      list.map((m) => {
        const { atz, sector } = movementOccupancy(m as Movement);
        return {
          start: Math.min(atz.start.getTime(), sector.start.getTime()),
          end: Math.max(atz.end.getTime(), sector.end.getTime()),
        };
      });
    const scheduledBlocks = blocks(pairs.map((p) => p.flown));
    const extraBlocks = blocks(unscheduled);
    for (const [key, list] of [
      ["plan", plan],
      ["solid", withForecasts(plan, stats)],
    ] as const) {
      for (const w of vfrWindowsForDay(dateLocal, list, 1)) {
        const start = Math.max(w.start.getTime(), lo.getTime());
        const end = Math.min(w.end.getTime(), hi.getTime());
        if (end < addMinutes(new Date(start), 45).getTime()) continue;
        const hit = (b: { start: number; end: number }[]) =>
          b.some((x) => x.start < end && x.end > start) ? 1 : 0;
        const h = holes[key];
        h.n += 1;
        h.minutes += (end - start) / MIN;
        h.scheduled += hit(scheduledBlocks);
        h.unscheduled += hit(extraBlocks);
      }
    }
  }

  console.log(`${dates.length} days, ${dates[0]} to ${dates.at(-1)}\n\nTime error against as-flown`);
  for (const [key, e] of Object.entries(err)) {
    report(`${key}: schedule`, e.plan);
    report(`${key}: forecast`, e.ours, e.inside);
  }
  console.log("\n45+ min holes, 08:30–16:30, planned the evening before");
  for (const [key, h] of Object.entries(holes)) {
    const pct = (x: number) => `${((x / h.n) * 100).toFixed(0)}%`;
    console.log(
      `  ${key.padEnd(6)} ${h.n} holes, mean ${(h.minutes / h.n).toFixed(0)} min, entered by scheduled ${pct(h.scheduled)}, by unscheduled ${pct(h.unscheduled)}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
