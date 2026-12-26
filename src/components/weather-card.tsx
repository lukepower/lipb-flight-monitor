import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { FlightCategory } from "@/lib/weather";
import type { WeatherSummary } from "@/lib/weather-summary";

const CATEGORY: Record<FlightCategory, string> = {
  VFR: "bg-emerald-300 text-[#10211c]",
  MVFR: "bg-amber-300 text-[#10211c]",
  IFR: "bg-red-400 text-white",
  LIFR: "bg-fuchsia-400 text-[#10211c]",
  UNKNOWN: "bg-white/20 text-[#f3efe4]",
};

/** Weather in three lines; the full strips open on demand. */
export function WeatherCard({
  summary,
  open,
  onToggle,
  panelId,
  className,
}: {
  summary: WeatherSummary;
  open: boolean;
  onToggle: () => void;
  panelId: string;
  className?: string;
}) {
  return (
    <section
      aria-label="Weather"
      className={cn("panel flex flex-col justify-center gap-2.5 p-4", className)}
    >
      <dl className="space-y-2">
        {summary.lines.map((line) => (
          <div key={line.label} className="flex items-baseline gap-2.5">
            <dt className="w-17 shrink-0 text-[13px] text-[#d7d2c4]/80">
              {line.label}
            </dt>
            <dd className="flex min-w-0 flex-1 items-baseline gap-2.5 text-sm text-[#f6f1e6]">
              {line.category ? (
                <Badge className={CATEGORY[line.category]}>
                  {line.category === "UNKNOWN" ? "n/a" : line.category}
                </Badge>
              ) : null}
              <span className={line.category ? undefined : "text-amber-200"}>
                {line.text}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {summary.warnings.length > 0 ? (
        <p className="text-sm text-amber-200">{summary.warnings.join(" · ")}</p>
      ) : null}
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <p
          className={
            summary.turbulence.raised ? "text-amber-200" : "text-[#d7d2c4]/85"
          }
        >
          {summary.turbulence.text}
        </p>
        <button
          type="button"
          className="shrink-0 font-medium text-emerald-300 hover:text-emerald-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          {open ? "Less weather" : "Full weather"}
        </button>
      </div>
    </section>
  );
}
