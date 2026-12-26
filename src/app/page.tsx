import { Disclaimer } from "@/components/disclaimer";
import { HangarLiveSections } from "@/components/hangar-live-sections";
import { minFromSearchParam } from "@/components/hole-threshold";
import { MetarStrip } from "@/components/metar-strip";
import { OpsBanner } from "@/components/ops-banner";
import { SiteHeader } from "@/components/site-header";
import { TafStrip } from "@/components/taf-strip";
import { TurbulenceVerdictStrip } from "@/components/turbulence-verdict-card";
import { loadHangar } from "@/lib/board";
import { summarizeWeather } from "@/lib/weather-summary";

export const dynamic = "force-dynamic";

export default async function HangarPage({
  searchParams,
}: {
  searchParams: Promise<{ min?: string }>;
}) {
  const minMinutes = minFromSearchParam((await searchParams).min);
  const board = await loadHangar();
  const opsDown = Boolean(board.ops.error && board.ops.source === "none");
  return (
    <div className="flex min-h-full flex-col">
      <SiteHeader active="today" minMinutes={minMinutes} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-6">
        <HangarLiveSections
          day={board.today}
          minMinutes={minMinutes}
          generatedAt={board.generatedAt}
          weather={summarizeWeather({
            metar: board.metar,
            later: board.todayLater,
            verdict: board.turbulenceVerdict,
            day: "today",
          })}
          fullWeather={
            <>
              <MetarStrip metar={board.metar} />
              <TafStrip taf={board.taf} />
              <TurbulenceVerdictStrip
                verdict={board.turbulenceVerdict}
                risk={board.waveRisk}
              />
            </>
          }
          opsError={opsDown ? board.ops.error : null}
        >
          {!opsDown ? (
            <OpsBanner ops={board.ops} days={[board.today]} />
          ) : null}
        </HangarLiveSections>
      </main>
      <Disclaimer minMinutes={minMinutes} />
    </div>
  );
}
