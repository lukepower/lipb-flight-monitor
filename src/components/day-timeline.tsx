"use client";

import { useEffect, useRef, useState } from "react";
import type { DayBoard, SerializedMovement } from "@/lib/board";
import { isPastMovement } from "@/lib/occupancy";
import { formatLocalHm, minutesBetween, todayLocalDate } from "@/lib/time";
import {
  gapBarLabel,
  labelWidth,
  placeFlightLabels,
  timelineRange,
  timelineTicks,
  visibleTickLabels,
} from "@/lib/timeline";
import { cn } from "@/lib/utils";

const HATCH =
  "repeating-linear-gradient(120deg, oklch(0.84 0.16 155 / 0.5) 0 2px, transparent 2px 8px)";
const NARROW_PX = 500;

const LANES = {
  gap: { label: "Gap", top: 4, height: 32 },
  arrival: { label: "ARR", top: 56, height: 18 },
  departure: { label: "DEP", top: 104, height: 18 },
  security: { label: "Sec", top: 142, height: 12 },
  valley: { label: "Valley", top: 160, height: 12 },
} as const;
const TRACK_HEIGHT = 176;

export function DayTimeline({
  day,
  minMinutes,
  now,
  openIso,
  onToggleGap,
}: {
  day: DayBoard;
  minMinutes: number;
  now: Date;
  openIso: string | null;
  onToggleGap: (startIso: string) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(800);
  const range = timelineRange(day, now);
  const visible = range !== null;
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setTrackWidth(el.clientWidth || 800);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [visible]);

  if (!range) {
    return (
      <p className="text-sm text-[#d7d2c4]/80">Daylight is over for today.</p>
    );
  }

  const isToday = day.dateLocal === todayLocalDate(now);
  const nowMs = now.getTime();
  const span = range.end - range.start;
  const pct = (t: number) =>
    Math.max(0, Math.min(100, ((t - range.start) / span) * 100));
  const px = (t: number) => (pct(t) / 100) * trackWidth;
  const box = (from: number, to: number) => ({
    left: `${pct(from)}%`,
    width: `${Math.max(pct(to) - pct(from), 0.6)}%`,
  });
  const onChart = (from: number, to: number) =>
    to > range.start && from < range.end;
  // Gaps are only of interest from now on.
  const from = isToday ? Math.max(range.start, nowMs) : range.start;

  const softHoles = day.softHoles
    .map((h) => ({ ...h, a: Math.max(Date.parse(h.startIso), from), b: Date.parse(h.endIso) }))
    .filter((h) => h.b > h.a);
  const gaps = day.windows
    .map((w) => ({
      ...w,
      a: Math.max(Date.parse(w.startIso), from),
      b: Date.parse(w.endIso),
      short: w.durationMin < minMinutes,
    }))
    .filter((w) => w.b > w.a);

  const waiting = day.movements.filter(
    (m) => m.tracking === "overdue" || m.tracking === "unconfirmed",
  );
  const waitingIds = new Set(waiting.map((m) => m.id));
  const flights = day.movements.filter((m) => {
    const t = Date.parse(m.atIso);
    return (
      !waitingIds.has(m.id) &&
      m.tracking !== "no-record" &&
      t >= range.start &&
      t <= range.end
    );
  });

  const ticks = timelineTicks(range.start, range.end);
  const hourLabels = visibleTickLabels(ticks, trackWidth);
  const showNow = isToday && nowMs > range.start && nowMs < range.end;
  const overdue = waiting.some((m) => m.tracking === "overdue");
  const softText =
    waiting.length === 0 || gaps.length > 0
      ? "No known traffic if flights keep to the forecast"
      : overdue
        ? "Opens once the late flights have moved"
        : "Open only if the unconfirmed flights have moved";
  const security = day.security.filter((b) =>
    onChart(Date.parse(b.startIso), Date.parse(b.endIso)),
  );
  const sector = day.sector.filter((b) =>
    onChart(Date.parse(b.startIso), Date.parse(b.endIso)),
  );

  return (
    <div>
      <div className="flex gap-2">
        <div className="relative w-9 shrink-0 text-[10px] font-semibold text-[#d7d2c4]/75">
          {Object.values(LANES).map((lane) => (
            <span
              key={lane.label}
              className="absolute leading-none"
              style={{ top: 18 + lane.top + lane.height / 2 - 5 }}
            >
              {lane.label}
            </span>
          ))}
        </div>
        <div ref={trackRef} className="relative min-w-0 flex-1">
          <div className="relative h-[18px]">
            {showNow ? (
              <span
                className="absolute -translate-x-1/2 rounded-full bg-white px-1.5 font-mono text-[10px] leading-4 font-semibold text-[#10211c]"
                style={{ left: Math.max(18, px(nowMs)) }}
              >
                {formatLocalHm(now)}
              </span>
            ) : null}
          </div>
          <div
            className="relative overflow-hidden"
            style={{ height: TRACK_HEIGHT }}
          >
            {ticks
              .filter((t) => !t.endpoint)
              .map((tick) => (
                <div
                  key={tick.label}
                  className="absolute top-0 bottom-0 w-px bg-white/12"
                  style={{ left: `${tick.pct}%` }}
                />
              ))}

            {softHoles.map((h) => (
              <div
                key={`soft-${h.startIso}`}
                className="absolute rounded-md border border-emerald-300/50 bg-emerald-300/8"
                style={{
                  top: LANES.gap.top,
                  height: LANES.gap.height,
                  backgroundImage: HATCH,
                  ...box(h.a, h.b),
                }}
                title={`${formatLocalHm(new Date(h.a))}–${h.endHm}: ${softText}`}
              />
            ))}
            {gaps.map((w) => {
              const open = openIso === w.startIso;
              const startHm = formatLocalHm(new Date(w.a));
              const minutes = minutesBetween(new Date(w.a), new Date(w.b));
              const label = gapBarLabel(startHm, w.endHm, minutes, px(w.b) - px(w.a));
              return (
                <button
                  key={`gap-${w.startIso}`}
                  type="button"
                  className={cn(
                    "absolute flex items-center justify-center overflow-hidden rounded-md font-mono text-[10px] font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white",
                    w.short
                      ? "border border-dashed border-emerald-300/60 bg-[#1f4a3a] text-emerald-100 hover:bg-[#28604b]"
                      : "bg-emerald-400 text-[#06251a] hover:bg-emerald-300",
                    open && "ring-2 ring-white/80 ring-inset",
                  )}
                  style={{
                    top: LANES.gap.top,
                    height: LANES.gap.height,
                    ...box(w.a, w.b),
                  }}
                  title={`${startHm}–${w.endHm}, ${minutes} min${w.short ? `, shorter than ${minMinutes} min` : ""}`}
                  aria-pressed={open}
                  aria-label={`Gap ${startHm} to ${w.endHm}, ${minutes} minutes, ${open ? "hide" : "show"} sounding`}
                  onClick={() => onToggleGap(w.startIso)}
                >
                  {label}
                </button>
              );
            })}

            {(["arrival", "departure"] as const).map((direction) => (
              <FlightLane
                key={direction}
                direction={direction}
                flights={flights.filter((m) => m.direction === direction)}
                waiting={waiting.filter((m) => m.direction === direction)}
                now={now}
                box={box}
                px={px}
                trackWidth={trackWidth}
              />
            ))}

            {security.map((b) => (
                <div
                  key={`sec-${b.startIso}`}
                  className="absolute rounded-sm bg-violet-400/80"
                  style={{
                    top: LANES.security.top,
                    height: LANES.security.height,
                    ...box(Date.parse(b.startIso), Date.parse(b.endIso)),
                  }}
                  title={`Security queue ${b.startHm}–${b.endHm} · ${b.flights.join(", ")}`}
                />
              ))}
            {sector.map((b) => (
                <div
                  key={`val-${b.startIso}`}
                  className="absolute rounded-sm bg-orange-300/80"
                  style={{
                    top: LANES.valley.top,
                    height: LANES.valley.height,
                    ...box(Date.parse(b.startIso), Date.parse(b.endIso)),
                  }}
                  title={`Valle Adige ${b.startHm}–${b.endHm} · ${b.flights.join(", ")}`}
                />
              ))}
            {showNow ? (
              <div
                className="now-line absolute top-0 bottom-0 w-0.5 bg-white"
                style={{ left: `${pct(nowMs)}%` }}
              />
            ) : null}
          </div>
          <div className="relative mt-1 h-4">
            {hourLabels.map((tick) => (
              <span
                key={`label-${tick.pct}`}
                className={cn(
                  "absolute font-mono text-[10px] text-[#d7d2c4]/80",
                  tick.pct < 1
                    ? "left-0"
                    : tick.pct > 99
                      ? "right-0"
                      : "-translate-x-1/2",
                )}
                style={
                  tick.pct < 1 || tick.pct > 99
                    ? undefined
                    : { left: `${tick.pct}%` }
                }
              >
                {tick.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-[#d7d2c4]/80">
        {gaps.some((g) => !g.short) ? (
          <Key swatch="bg-emerald-400">
            No known traffic, even with usual delays
          </Key>
        ) : null}
        {softHoles.length > 0 ? (
          <Key swatch="border border-emerald-300/60" hatch>
            {softText}
          </Key>
        ) : null}
        {gaps.some((g) => g.short) ? (
          <Key swatch="border border-dashed border-emerald-300/60 bg-[#1f4a3a]">
            Shorter than {minMinutes} min
          </Key>
        ) : null}
        {flights.some((m) => m.earliestIso && !isPastMovement(m, now)) ? (
          <Key swatch="bg-sky-300/35">When a flight usually moves</Key>
        ) : null}
        {security.length > 0 ? (
          <Key swatch="bg-violet-400/80">Security queue, 2+ departures</Key>
        ) : null}
        {sector.length > 0 ? (
          <Key swatch="bg-orange-300/80">Traffic in Valle Adige</Key>
        ) : null}
      </ul>
    </div>
  );
}

function Key({
  swatch,
  hatch,
  children,
}: {
  swatch: string;
  hatch?: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="inline-flex items-center gap-2">
      <i
        className={cn("inline-block h-2.5 w-4.5 shrink-0 rounded-[3px]", swatch)}
        style={hatch ? { backgroundImage: HATCH } : undefined}
        aria-hidden
      />
      <span>{children}</span>
    </li>
  );
}

function FlightLane({
  direction,
  flights,
  waiting,
  now,
  box,
  px,
  trackWidth,
}: {
  direction: "arrival" | "departure";
  flights: SerializedMovement[];
  waiting: SerializedMovement[];
  now: Date;
  box: (from: number, to: number) => { left: string; width: string };
  px: (t: number) => number;
  trackWidth: number;
}) {
  const lane = LANES[direction];
  const arr = direction === "arrival";
  const names = flights.map((m) =>
    trackWidth < NARROW_PX
      ? m.flightNumber.replace(/^BQ(?=\d)/, "")
      : m.flightNumber,
  );
  const labels = placeFlightLabels(
    flights.map((m, i) => ({
      centerPx: px(Date.parse(m.atIso)),
      widthPx: labelWidth(names[i]),
    })),
    trackWidth,
  );
  const overdue = waiting.some((m) => m.tracking === "overdue");
  const lateUntil = Math.max(
    ...waiting.map((m) => Date.parse(m.latestIso ?? m.atIso)),
  );
  return (
    <>
      {waiting.length > 0 ? (
        <div
          className="absolute flex items-center overflow-hidden rounded-md border border-amber-300 bg-amber-300/20 px-2 text-[11px] font-semibold whitespace-nowrap text-amber-100"
          style={{
            top: lane.top - 2,
            height: lane.height + 4,
            ...box(now.getTime(), Math.max(lateUntil, now.getTime())),
          }}
          title={waiting
            .map((m) => `${m.flightNumber} planned ${m.scheduledHm ?? m.atHm}`)
            .join(", ")}
        >
          {waiting.length} {overdue ? "late: any moment" : "not confirmed"}
        </div>
      ) : null}
      {flights.map((m, i) => {
        const t = Date.parse(m.atIso);
        const past = isPastMovement(m, now);
        const label = labels[i];
        return (
          <div key={m.id} className={past ? "opacity-45" : undefined}>
            {m.earliestIso && m.latestIso && !past ? (
              <div
                className={cn(
                  "absolute rounded-sm",
                  arr ? "bg-rose-300/35" : "bg-sky-300/35",
                )}
                style={{
                  top: lane.top + 6,
                  height: 6,
                  ...box(Date.parse(m.earliestIso), Date.parse(m.latestIso)),
                }}
              />
            ) : null}
            <div
              className={cn(
                "absolute w-1 -translate-x-1/2 rounded-sm",
                arr ? "bg-rose-300" : "bg-sky-300",
              )}
              style={{ top: lane.top, height: lane.height, left: px(t) }}
              title={`${m.flightNumber} ${arr ? "from" : "to"} ${m.otherCity} ${m.atHm}${
                m.earliestHm ? ` (${m.earliestHm}–${m.latestHm})` : ""
              }`}
            />
            {label && !past ? (
              <span
                className="absolute font-mono text-[10px] leading-3 text-[#f6f1e6]"
                style={{
                  left: label.left,
                  top:
                    label.row === "above"
                      ? lane.top - 14
                      : lane.top + lane.height + 1,
                }}
              >
                {names[i]}
              </span>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
