"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Panel, SectionKicker } from "@/components/panel";
import { SoundingPanel } from "@/components/sounding-chart";
import { TrackingBadge } from "@/components/tracking-badge";
import { Badge } from "@/components/ui/badge";
import type { DayBoard, SerializedMovement, WindowView } from "@/lib/board";
import { agendaRows, flightDetail } from "@/lib/decision";
import { isLiveMovement } from "@/lib/occupancy";
import type { LiveTrack } from "@/lib/opensky";
import { matchMovementTrack } from "@/lib/ops-flights";
import { formatLocalHm, minutesBetween } from "@/lib/time";
import { cn } from "@/lib/utils";

const ROWS_PHONE = 6;
const ROWS_DESKTOP = 11;

const ROW =
  "grid w-full grid-cols-[3.6rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left";
const TEXT =
  "min-w-0 lg:grid lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] lg:items-baseline lg:gap-5";
const LINK =
  "text-sm font-medium text-emerald-300 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300";

export function DayAgenda({
  day,
  minMinutes,
  now,
  openIso,
  onToggleGap,
  tracks = [],
  title,
}: {
  day: DayBoard;
  minMinutes: number;
  now: Date;
  openIso: string | null;
  onToggleGap: (startIso: string) => void;
  /** Live ADS-B tracks in the valley box, to highlight matching flights. */
  tracks?: LiveTrack[];
  title: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const [showFlown, setShowFlown] = useState(false);
  const { next, flown } = agendaRows(day, minMinutes, now, openIso);
  const morePhone = next.length - ROWS_PHONE;
  const moreDesktop = next.length - ROWS_DESKTOP;

  return (
    <Panel>
      <SectionKicker>{title}</SectionKicker>
      {next.length === 0 ? (
        <p className="mt-3 text-sm text-[#d7d2c4]/80">
          No more flights or gaps today.
        </p>
      ) : (
        <ul className="mt-3">
          {next.map((row, i) => {
            const open = row.kind === "gap" && row.gap.startIso === openIso;
            const hidden =
              showAll || open || i < ROWS_PHONE
                ? null
                : i < ROWS_DESKTOP
                  ? "hidden lg:block"
                  : "hidden";
            return (
              <li
                key={row.key}
                id={row.kind === "gap" ? `gap-${row.gap.startIso}` : undefined}
                className={cn("scroll-mt-24", hidden)}
              >
                {row.kind === "gap" ? (
                  <GapRow
                    gap={row.gap}
                    startMs={row.startMs}
                    open={open}
                    onToggle={() => onToggleGap(row.gap.startIso)}
                  />
                ) : (
                  <FlightRow m={row.flight} now={now} tracks={tracks} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-5 px-3">
        {morePhone > 0 ? (
          <button
            type="button"
            className={cn(LINK, moreDesktop <= 0 && "lg:hidden")}
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? (
              "Show fewer"
            ) : (
              <>
                <span className="lg:hidden">{morePhone} more</span>
                <span className="hidden lg:inline">{moreDesktop} more</span>
              </>
            )}
          </button>
        ) : null}
        {flown.length > 0 ? (
          <button
            type="button"
            className={LINK}
            aria-expanded={showFlown}
            onClick={() => setShowFlown((v) => !v)}
          >
            {showFlown ? "Hide flown" : `${flown.length} flown`}
          </button>
        ) : null}
      </div>
      {showFlown && flown.length > 0 ? (
        <ul className="mt-2 border-t border-white/8 pt-2">
          {flown.map((m) => (
            <li key={m.id}>
              <FlightRow m={m} now={now} tracks={tracks} flown />
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

/** Reasons not to take the gap at face value, in a few words. */
function gapWarnings(w: WindowView): string[] {
  const out: string[] = [];
  if (w.quality === "marginal") out.push("weather marginal");
  if (w.quality === "poor") out.push("weather below VFR");
  if (w.quality === "unknown") out.push("no forecast");
  if (
    w.turbulenceLabel &&
    (w.turbulenceCoverage !== "full" ||
      (w.turbulenceLevel != null && w.turbulenceLevel !== "none"))
  ) {
    out.push(w.turbulenceLabel);
  }
  return out.concat(w.soundingHazards.map((h) => h.label));
}

export function GapRow({
  gap: w,
  startMs,
  open,
  onToggle,
}: {
  gap: WindowView;
  /** Later than the gap's own start once it is under way. */
  startMs: number;
  open: boolean;
  onToggle: () => void;
}) {
  const panelId = `gap-sounding-${w.startIso}`;
  const minutes = minutesBetween(new Date(startMs), new Date(w.endIso));
  const warnings = gapWarnings(w);
  return (
    <div
      className={cn(
        "rounded-xl bg-emerald-300/12",
        open && "ring-1 ring-emerald-300/40",
      )}
    >
      <button
        type="button"
        className={cn(
          ROW,
          "rounded-xl transition hover:bg-emerald-300/8 focus-visible:outline-2 focus-visible:outline-emerald-300",
        )}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="font-mono text-lg font-semibold text-emerald-300">
          {formatLocalHm(new Date(startMs))}
        </span>
        <span className={TEXT}>
          <span className="block font-medium text-[#f6f1e6]">
            Gap until {w.endHm}
          </span>
          <span className="block text-[13px] text-[#d7d2c4]/85">
            {w.quiet
              ? `no charters: ${w.quiet.quietDays} of ${w.quiet.days} days`
              : null}
            {warnings.length > 0 ? (
              <span className="text-amber-200">
                {w.quiet ? " · " : ""}
                {warnings.join(" · ")}
              </span>
            ) : null}
          </span>
        </span>
        <span className="flex items-center gap-1.5 font-mono text-sm font-semibold text-emerald-300">
          {minutes} min
          <ChevronDown
            className={cn("size-3.5 transition", !open && "-rotate-90")}
            aria-hidden
          />
        </span>
      </button>
      {open ? (
        <div id={panelId} className="px-3 pb-3">
          <p className="text-sm text-[#d7d2c4]/90">
            {w.weatherSummary ?? "No TAF or model for this time."}
            {w.weatherSource === "model" ? " (model, not TAF)" : ""}
          </p>
          {w.soft.startIso !== w.startIso || w.soft.endIso !== w.endIso ? (
            <p className="mt-1 text-[13px] text-[#d7d2c4]/75">
              {w.soft.startHm}–{w.soft.endHm} if flights keep to the forecast.
            </p>
          ) : null}
          <SoundingPanel window={w} />
        </div>
      ) : null}
    </div>
  );
}

export function FlightRow({
  m,
  now,
  tracks,
  flown = false,
}: {
  m: SerializedMovement;
  now: Date;
  tracks: LiveTrack[];
  flown?: boolean;
}) {
  const arr = m.direction === "arrival";
  const late = m.tracking === "overdue";
  const unsure = m.tracking === "unconfirmed";
  const track = matchMovementTrack(m, tracks, now);
  const trackText = track
    ? track.onGround
      ? "on ground"
      : `${track.altitudeFt?.toLocaleString() ?? "?"} ft, ${track.velocityKt ?? "?"} kt`
    : null;
  const extra =
    (m.source === "ops" || m.source === "extra") && !m.scheduledHm;
  const detail = [flightDetail(m), trackText ? `ADS-B ${trackText}` : ""]
    .filter(Boolean)
    .join(" · ");
  const aircraft = [m.operator, m.aircraft].filter(Boolean).join(" ");
  return (
    <div
      className={cn(
        ROW,
        "rounded-xl",
        track && "bg-emerald-400/12 ring-1 ring-emerald-300/30",
        flown && !track && "opacity-65",
      )}
    >
      <span
        className={cn(
          "font-mono text-lg font-semibold",
          late || unsure
            ? "text-amber-300"
            : arr
              ? "text-rose-300"
              : "text-sky-300",
        )}
      >
        {late ? "late" : unsure ? "due" : m.atHm}
      </span>
      <span className={TEXT}>
        <span className="block font-medium text-[#f6f1e6]">
          {m.flightNumber} {arr ? "from" : "to"} {m.otherCity}
        </span>
        <span className="block text-[13px] text-[#d7d2c4]/85">
          {detail}
          {aircraft ? (
            // Phones only show it where it says something new.
            <span className={extra ? undefined : "hidden lg:inline"}>
              {detail ? " · " : ""}
              {aircraft}
            </span>
          ) : null}
        </span>
      </span>
      <span className="flex max-w-28 flex-wrap items-center justify-end gap-1.5 lg:max-w-none">
        {track ? (
          <Badge className="bg-emerald-300 text-[#10211c]">IN ATZ</Badge>
        ) : null}
        {isLiveMovement(m, now) ? (
          <Badge className="bg-amber-300 text-[#10211c]">
            <span className="live-dot mr-1 inline-block size-1.5 rounded-full bg-[#10211c]" />
            LIVE
          </Badge>
        ) : null}
        {late || unsure ? null : <TrackingBadge tracking={m.tracking} />}
        {extra ? (
          <Badge
            variant="outline"
            className="border-white/15 text-[#d7d2c4]"
            title="Not on the SkyAlps timetable, added from the airport board"
          >
            extra
          </Badge>
        ) : null}
        <span
          className={cn(
            "text-[11px] font-semibold",
            arr ? "text-rose-300" : "text-sky-300",
          )}
        >
          {arr ? "ARR" : "DEP"}
        </span>
      </span>
    </div>
  );
}
