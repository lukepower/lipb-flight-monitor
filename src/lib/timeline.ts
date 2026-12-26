import type { DayBoard } from "@/lib/board";
import { addMinutes, formatLocalHm, todayLocalDate } from "@/lib/time";

/** A little of the past, so the "now" line has room on its left. */
const LEAD_MIN = 20;
/** Never squeeze the last minutes of daylight into a chart with no context. */
const MIN_SPAN_MIN = 60;

/** Today starts at the present; other days show all their daylight. */
export function timelineRange(
  day: Pick<DayBoard, "dateLocal" | "daylight">,
  now: Date,
): { start: number; end: number } | null {
  const start = Date.parse(day.daylight.vfrStartIso);
  const end = Date.parse(day.daylight.vfrEndIso);
  if (end <= start) return null;
  if (day.dateLocal !== todayLocalDate(now)) return { start, end };
  if (now.getTime() >= end) return null;
  const from = Math.min(
    now.getTime() - LEAD_MIN * 60_000,
    end - MIN_SPAN_MIN * 60_000,
  );
  return { start: Math.max(start, from), end };
}

export type Tick = {
  pct: number;
  label: string;
  major: boolean;
  endpoint: boolean;
};

export function timelineTicks(rangeStart: number, rangeEnd: number): Tick[] {
  const start = new Date(rangeStart);
  const end = new Date(rangeEnd);
  const startLabel = formatLocalHm(start);
  const startMin = Number(startLabel.split(":")[1]);
  const ticks: Tick[] = [
    { pct: 0, label: startLabel, major: true, endpoint: true },
  ];
  let cursor = addMinutes(start, startMin === 0 ? 60 : 60 - startMin);
  while (cursor.getTime() < rangeEnd - 10 * 60_000) {
    const label = formatLocalHm(cursor);
    ticks.push({
      pct: ((cursor.getTime() - rangeStart) / (rangeEnd - rangeStart)) * 100,
      label,
      major: Number(label.slice(0, 2)) % 2 === 0,
      endpoint: false,
    });
    cursor = addMinutes(cursor, 60);
  }
  ticks.push({
    pct: 100,
    label: formatLocalHm(end),
    major: true,
    endpoint: true,
  });
  return ticks;
}

/** Advance of one Geist Mono character at the 10px label size, plus a hair. */
const CHAR_PX = 6.2;

/**
 * Label width in px. Computed, not measured, so the server and the browser
 * place the same labels on first paint.
 */
export function labelWidth(label: string): number {
  return label.length * CHAR_PX;
}

function tickLabelBounds(
  tick: { pct: number; label: string },
  trackWidthPx: number,
): { left: number; right: number } {
  const w = labelWidth(tick.label);
  if (tick.pct < 1) return { left: 0, right: w };
  if (tick.pct > 99) return { left: trackWidthPx - w, right: trackWidthPx };
  const center = (tick.pct / 100) * trackWidthPx;
  return { left: center - w / 2, right: center + w / 2 };
}

/** Keep tick labels that do not overlap when measured in px (not % proximity). */
export function visibleTickLabels(ticks: Tick[], trackWidthPx: number): Tick[] {
  const gap = 4;
  const occupied: { left: number; right: number }[] = [];
  const kept: Tick[] = [];
  const fits = (tick: Tick) => {
    const b = tickLabelBounds(tick, trackWidthPx);
    if (occupied.some((o) => b.left < o.right + gap && b.right > o.left - gap)) {
      return;
    }
    occupied.push(b);
    kept.push(tick);
  };
  // Endpoints first, then major hours, then the rest — drop what collides.
  ticks.filter((t) => t.endpoint).forEach(fits);
  ticks.filter((t) => !t.endpoint && t.major).forEach(fits);
  ticks.filter((t) => !t.endpoint && !t.major).forEach(fits);
  return kept.sort((a, b) => a.pct - b.pct);
}

/** Longest gap label that fits: range, then length, then nothing. */
export function gapBarLabel(
  startHm: string,
  endHm: string,
  minutes: number,
  widthPx: number,
): string {
  const range = `${startHm}–${endHm}`;
  const pad = 8;
  if (widthPx >= labelWidth(range) + pad) return range;
  const length = `${minutes}m`;
  return widthPx >= labelWidth(length) + 2 ? length : "";
}

export type PlacedLabel = { left: number; row: "above" | "below" };

/**
 * Put each flight number above its mark, or below when it would run into its
 * neighbour. Dropped (null) when neither row has room.
 */
export function placeFlightLabels(
  items: { centerPx: number; widthPx: number }[],
  trackWidthPx: number,
  gapPx = 4,
): (PlacedLabel | null)[] {
  const usedTo = { above: -Infinity, below: -Infinity };
  const order = items
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => a.centerPx - b.centerPx);
  const out: (PlacedLabel | null)[] = items.map(() => null);
  for (const { centerPx, widthPx, index } of order) {
    const left = Math.max(
      0,
      Math.min(centerPx - widthPx / 2, trackWidthPx - widthPx),
    );
    const row = (["above", "below"] as const).find(
      (r) => left >= usedTo[r] + gapPx,
    );
    if (!row) continue;
    out[index] = { left, row };
    usedTo[row] = left + widthPx;
  }
  return out;
}
