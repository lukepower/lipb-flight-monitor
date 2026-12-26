import type { DayBoard, SerializedMovement, WindowView } from "@/lib/board";
import type { Decision } from "@/lib/decision";
import { cn } from "@/lib/utils";

const TONES = {
  go: "border-emerald-300/45 bg-[#0c3b2b]",
  wait: "border-amber-300/45 bg-[#3a2c0a]",
  quiet: "border-white/12 bg-white/5",
} as const;

function flightText(m: SerializedMovement): string {
  return `${m.flightNumber} ${m.direction === "arrival" ? "from" : "to"} ${m.otherCity}`;
}

function gapEnd(d: Decision, day: DayBoard): string {
  const f = d.nextFlight;
  if (f) return `Then ${flightText(f)}, from ${f.earliestHm ?? f.atHm}.`;
  if (d.window?.endHm === day.daylight.vfrEndHm) return "Then daylight ends.";
  return "";
}

/** Weather or turbulence that a pilot should know before trusting the gap. */
function weatherCaveat(w: WindowView): string | null {
  const parts: string[] = [];
  if (w.quality === "marginal") parts.push("Weather marginal");
  if (w.quality === "poor") parts.push("Weather below VFR");
  if (w.quality === "unknown") parts.push("No forecast for this time");
  if (w.turbulenceLevel === "possible" || w.turbulenceLevel === "wave") {
    parts.push(w.turbulenceLabel ?? "Turbulence possible");
  }
  return parts.length ? `${parts.join(". ")}.` : null;
}

function names(list: SerializedMovement[]): string {
  return list.map((m) => `${m.flightNumber} ${m.otherCity}`).join(", ");
}

function countFlights(list: SerializedMovement[]): string {
  const same = list.every((m) => m.direction === list[0].direction);
  const noun = same ? list[0].direction : "flight";
  return `${list.length} late ${noun}${list.length === 1 ? "" : "s"}`;
}

function lateVerb(list: SerializedMovement[]): string {
  const who = list.length === 1 ? "It" : "They";
  if (list.every((m) => m.direction === "departure")) {
    return `${who} could take off at any moment.`;
  }
  if (list.every((m) => m.direction === "arrival")) {
    return `${who} could land at any moment.`;
  }
  return `${who} could move at any moment.`;
}

export function DecisionCard({
  day,
  decision: d,
  minMinutes,
  isToday,
  className,
}: {
  day: DayBoard;
  decision: Decision;
  minMinutes: number;
  isToday: boolean;
  className?: string;
}) {
  const tone =
    d.kind === "now" || d.kind === "next"
      ? "go"
      : d.kind === "none" || d.kind === "dark"
        ? "quiet"
        : "wait";
  const w = d.window;
  return (
    <section
      aria-label="Decision"
      className={cn("rounded-[1.35rem] border p-5", TONES[tone], className)}
    >
      {(d.kind === "now" || d.kind === "next") && w ? (
        <>
          <p className="font-medium text-emerald-200">
            {d.kind === "now"
              ? "No known traffic until"
              : isToday
                ? "Next gap"
                : "First gap"}
          </p>
          <p className="text-[2.6rem] leading-tight font-semibold tracking-tight text-[#f6f1e6] tabular-nums md:text-6xl">
            {d.kind === "now" ? w.endHm : `${w.startHm}–${w.endHm}`}
          </p>
          <p className="mt-1 text-[#f6f1e6]">
            {d.minutesLeft} min. {gapEnd(d, day)}
          </p>
          <Caveat window={w} />
          <Charters window={w} />
        </>
      ) : null}

      {d.kind === "late" ? (
        <>
          <Headline>{countFlights(d.late)}</Headline>
          <p className="mt-1 text-[#f6f1e6]">{lateVerb(d.late)}</p>
          <p className="mt-1 text-sm text-amber-200">
            {d.opensAfterLate
              ? `No clear gap before dark until ${d.late.length === 1 ? "it has" : "they have"} moved.`
              : `No gap of ${minMinutes} min or more left before dark.`}
          </p>
        </>
      ) : null}

      {d.kind === "unconfirmed" ? (
        <>
          <Headline>Not confirmed</Headline>
          <p className="mt-1 text-[#f6f1e6]">
            The live board is unavailable, so {names(d.unconfirmed)} may or may
            not have moved.
          </p>
          <p className="mt-1 text-sm text-amber-200">
            {w
              ? `From the timetable alone, the next gap is ${w.startHm}–${w.endHm}.`
              : `No gap of ${minMinutes} min or more can be shown.`}
          </p>
        </>
      ) : null}

      {d.kind === "weather" && w ? (
        <>
          <Headline>
            {w.quality === "unknown" ? "No weather forecast" : "Weather below VFR"}
          </Headline>
          <p className="mt-1 text-[#f6f1e6]">
            Traffic gap {w.startHm}–{w.endHm}.{" "}
            {w.weatherSummary ?? "No TAF or model for this time."}
          </p>
        </>
      ) : null}

      {d.kind === "dark" ? (
        <>
          <Headline>Daylight is over</Headline>
          <p className="mt-1 text-[#d7d2c4]/85">
            VFR ended at {day.daylight.vfrEndHm}. See Tomorrow for the next gaps.
          </p>
        </>
      ) : null}

      {d.kind === "none" ? (
        <Headline>
          No gap of {minMinutes} min or more{isToday ? " left today" : ""}
        </Headline>
      ) : null}

      {d.late.length > 0 && d.kind !== "late" && d.kind !== "dark" ? (
        <p className="mt-2 text-sm text-amber-200">
          Late and not seen: {names(d.late)}. {lateVerb(d.late)}
        </p>
      ) : null}
    </section>
  );
}

function Headline({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-3xl leading-tight font-semibold tracking-tight text-[#f6f1e6] md:text-4xl">
      {children}
    </p>
  );
}

function Caveat({ window: w }: { window: WindowView }) {
  const text = weatherCaveat(w);
  return text ? <p className="mt-1 text-sm text-amber-200">{text}</p> : null;
}

function Charters({ window: w }: { window: WindowView }) {
  if (!w.quiet) return null;
  return (
    <p className="mt-1 text-sm text-amber-200">
      Charters can still appear: none on {w.quiet.quietDays} of the last{" "}
      {w.quiet.days} days.
    </p>
  );
}
