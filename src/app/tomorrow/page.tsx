import { DataSourceStatus } from "@/components/data-source-status";
import { DayView } from "@/components/day-view";
import { Disclaimer } from "@/components/disclaimer";
import { minFromSearchParam } from "@/components/hole-threshold";
import { MetarStrip } from "@/components/metar-strip";
import { OpsBanner } from "@/components/ops-banner";
import { SiteHeader } from "@/components/site-header";
import { TafStrip } from "@/components/taf-strip";
import { TurbulenceVerdictStrip } from "@/components/turbulence-verdict-card";
import { loadHangar } from "@/lib/board";
import { summarizeWeather } from "@/lib/weather-summary";

export const dynamic = "force-dynamic";

export default async function TomorrowPage({
  searchParams,
}: {
  searchParams: Promise<{ min?: string }>;
}) {
  const minMinutes = minFromSearchParam((await searchParams).min);
  const board = await loadHangar();
  const opsDown = Boolean(board.ops.error && board.ops.source === "none");
  return (
    <div className="flex min-h-full flex-col">
      <SiteHeader active="tomorrow" minMinutes={minMinutes} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-6">
        <DayView
          day={board.tomorrow}
          minMinutes={minMinutes}
          generatedAt={board.generatedAt}
          weather={summarizeWeather({
            metar: board.metar,
            later: board.tomorrowLater,
            verdict: board.tomorrowTurbulenceVerdict,
            day: "tomorrow",
          })}
          fullWeather={
            <>
              <MetarStrip metar={board.metar} kicker="Current (today)" />
              <TafStrip taf={board.taf} />
              <TurbulenceVerdictStrip verdict={board.tomorrowTurbulenceVerdict} />
            </>
          }
        />
        {opsDown ? (
          <DataSourceStatus opsError={board.ops.error} />
        ) : (
          <OpsBanner ops={board.ops} days={[board.tomorrow]} />
        )}
      </main>
      <Disclaimer minMinutes={minMinutes} />
    </div>
  );
}
