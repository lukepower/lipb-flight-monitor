"use client";

import { useState, type ReactNode } from "react";
import { DayAgenda } from "@/components/day-agenda";
import { DayTimeline } from "@/components/day-timeline";
import { DecisionCard } from "@/components/decision-card";
import { Panel } from "@/components/panel";
import { useNow } from "@/components/use-now";
import { WeatherCard } from "@/components/weather-card";
import type { DayBoard } from "@/lib/board";
import type { HoleThreshold } from "@/lib/constants";
import { decide } from "@/lib/decision";
import type { LiveTrack } from "@/lib/opensky";
import { todayLocalDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { WeatherSummary } from "@/lib/weather-summary";

/**
 * Today and Tomorrow: decision, timeline, weather, then one list. On wide
 * screens the weather sits beside the decision.
 */
export function DayView({
  day,
  minMinutes,
  generatedAt,
  weather,
  fullWeather,
  tracks,
}: {
  day: DayBoard;
  minMinutes: HoleThreshold;
  /** Server render time, so the first paint matches the clock. */
  generatedAt: string;
  weather: WeatherSummary;
  /** Full METAR, TAF and turbulence strips, rendered on the server. */
  fullWeather: ReactNode;
  tracks?: LiveTrack[];
}) {
  const now = useNow(generatedAt);
  const [openIso, setOpenIso] = useState<string | null>(null);
  const [showWeather, setShowWeather] = useState(false);
  const isToday = day.dateLocal === todayLocalDate(now);
  const decision = decide(day, minMinutes, now);
  const dark = decision.kind === "dark";

  const toggleGap = (startIso: string, scroll: boolean) => {
    const next = openIso === startIso ? null : startIso;
    setOpenIso(next);
    if (next && scroll) {
      requestAnimationFrame(() => {
        document
          .getElementById(`gap-${next}`)
          ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  };

  return (
    <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <DecisionCard
        day={day}
        decision={decision}
        minMinutes={minMinutes}
        isToday={isToday}
        className="order-1"
      />
      <Panel
        className={cn("order-2 lg:order-4 lg:col-span-2", dark && "hidden")}
      >
        <div data-testid="day-timeline">
          <h2 className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 text-sm font-medium text-[#f6f1e6]">
            {day.title}
            <span className="text-[13px] font-normal text-[#d7d2c4]/80">
              VFR daylight {day.daylight.vfrStartHm}–{day.daylight.vfrEndHm}
            </span>
          </h2>
          <DayTimeline
            day={day}
            minMinutes={minMinutes}
            now={now}
            openIso={openIso}
            onToggleGap={(iso) => toggleGap(iso, true)}
          />
        </div>
      </Panel>
      <WeatherCard
        summary={weather}
        open={showWeather}
        onToggle={() => setShowWeather((v) => !v)}
        panelId="full-weather"
        className="order-3 lg:order-2"
      />
      <div
        id="full-weather"
        hidden={!showWeather}
        className="order-4 space-y-3.5 lg:order-3 lg:col-span-2"
      >
        {fullWeather}
      </div>
      <div className="order-5 lg:col-span-2">
        <DayAgenda
          day={day}
          minMinutes={minMinutes}
          now={now}
          openIso={openIso}
          onToggleGap={(iso) => toggleGap(iso, false)}
          tracks={tracks}
          title={isToday ? "What comes next" : "Flights and gaps"}
        />
      </div>
    </div>
  );
}
