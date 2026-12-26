"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { FlightRow, GapRow } from "@/components/day-agenda";
import { DayTimeline } from "@/components/day-timeline";
import { Panel, SectionKicker } from "@/components/panel";
import { useNow } from "@/components/use-now";
import type { DayBoard } from "@/lib/board";
import type { HoleThreshold } from "@/lib/constants";
import { agendaRows } from "@/lib/decision";

/** Compact day for the Week page: timeline, gaps, and flights on demand. */
export function DayPanel({
  day,
  minMinutes,
  generatedAt,
}: {
  day: DayBoard;
  minMinutes: HoleThreshold;
  generatedAt: string;
}) {
  const now = useNow(generatedAt);
  const [openIso, setOpenIso] = useState<string | null>(null);
  const [showFlights, setShowFlights] = useState(false);
  const { next } = agendaRows(day, minMinutes, now, openIso);
  const gaps = next.filter((row) => row.kind === "gap");
  const toggle = (startIso: string) =>
    setOpenIso((current) => (current === startIso ? null : startIso));
  return (
    <Panel id={`day-${day.dateLocal}`} className="scroll-mt-24">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-serif text-3xl tracking-tight text-[#f6f1e6]">
          {day.title}
        </h2>
        <p className="text-[13px] text-[#d7d2c4]/80">
          VFR daylight {day.daylight.vfrStartHm}–{day.daylight.vfrEndHm}
        </p>
      </div>
      <DayTimeline
        day={day}
        minMinutes={minMinutes}
        now={now}
        openIso={openIso}
        onToggleGap={toggle}
      />
      <SectionKicker className="mt-5">Gaps</SectionKicker>
      {gaps.length === 0 ? (
        <p className="mt-2 text-sm text-[#d7d2c4]/80">
          No gap of {minMinutes} minutes or more in daylight.
        </p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {gaps.map((row) => (
            <li key={row.key}>
              <GapRow
                gap={row.gap}
                startMs={row.startMs}
                open={openIso === row.gap.startIso}
                onToggle={() => toggle(row.gap.startIso)}
              />
            </li>
          ))}
        </ul>
      )}
      {day.movements.length > 0 ? (
        <button
          type="button"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-300 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
          aria-expanded={showFlights}
          onClick={() => setShowFlights((v) => !v)}
        >
          <ChevronDown
            className={`size-3.5 transition ${showFlights ? "" : "-rotate-90"}`}
            aria-hidden
          />
          {day.movements.length} flight{day.movements.length === 1 ? "" : "s"}
        </button>
      ) : (
        <p className="mt-4 text-sm text-[#d7d2c4]/80">
          No flights on the timetable or live board for this day.
        </p>
      )}
      {showFlights ? (
        <ul className="mt-2">
          {day.movements.map((m) => (
            <li key={m.id}>
              <FlightRow m={m} now={now} tracks={[]} />
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
