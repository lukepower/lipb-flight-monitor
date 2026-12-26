import type { TurbulenceVerdict } from "@/lib/turbulence-verdict-shared";
import type {
  DecodedWx,
  FlightCategory,
  MetarBundle,
  weatherForWindow,
} from "@/lib/weather";

/** METARs come every half hour; well past that the reading is worth a warning. */
const METAR_OLD_MIN = 90;
/** Forecast wind is only mentioned from here on. */
const WINDY_KT = 15;

export type WeatherLine = {
  label: string;
  category: FlightCategory | null;
  text: string;
};

export type WeatherSummary = {
  lines: WeatherLine[];
  turbulence: { text: string; raised: boolean };
  /** Never hidden behind "Full weather". */
  warnings: string[];
};

export type LaterWeather = ReturnType<typeof weatherForWindow>;

function kmText(d: DecodedWx): string {
  if (d.cavok) return "CAVOK";
  if (d.visKm === null) return "visibility n/a";
  const km = d.visKm.toFixed(1).replace(/\.0$/, "");
  return `${d.visPlus ? "over " : ""}${km} km`;
}

function describe(d: DecodedWx, withWind: boolean): string {
  const gust = d.gustKt ? ` G${d.gustKt}` : "";
  const windy = Math.max(d.windKt ?? 0, d.gustKt ?? 0) >= WINDY_KT;
  return [
    withWind || windy ? `${d.windDir}${gust}` : null,
    kmText(d),
    d.cavok ? null : d.ceilingFt === null ? "no ceiling" : `ceiling ${d.ceilingFt} ft`,
    d.wx,
  ]
    .filter(Boolean)
    .join(", ");
}

export function summarizeWeather({
  metar,
  later,
  verdict,
  day,
}: {
  metar: MetarBundle;
  /** Worst weather in the daylight that is left; null once it is dark. */
  later: LaterWeather | null;
  verdict: TurbulenceVerdict;
  day: "today" | "tomorrow";
}): WeatherSummary {
  const warnings: string[] = [];
  const d = metar.decoded;
  const nowLabel = day === "today" ? "Now" : "Today";
  const laterLabel = day === "today" ? "Later" : "Tomorrow";
  const lines: WeatherLine[] = [
    metar.error
      ? { label: nowLabel, category: null, text: "METAR unavailable" }
      : {
          label: nowLabel,
          category: d.flightCategory,
          text: describe(d, true),
        },
  ];
  if (!metar.error) {
    if (d.lipbVisLow) warnings.push("Visibility under 5 km");
    if (d.ageMin != null && d.ageMin > METAR_OLD_MIN) {
      warnings.push(`METAR is ${d.ageMin} min old`);
    }
    if (metar.foehn && metar.foehn.strength !== "none") {
      warnings.push(metar.foehn.label);
    }
  }
  if (later) {
    lines.push(
      later.decoded
        ? {
            label: laterLabel,
            category: later.decoded.flightCategory,
            text:
              describe(later.decoded, false) +
              (later.source === "model" ? " (model, not TAF)" : ""),
          }
        : { label: laterLabel, category: null, text: "No forecast available" },
    );
  }

  const { now, nextHours } = verdict;
  const raised = now.level !== "none" || nextHours.level !== "none";
  const ridge =
    verdict.ridge.windKt != null
      ? `, ridge ${Math.round(verdict.ridge.windKt)} kt`
      : "";
  const span = day === "today" ? `next ${nextHours.hours} h` : "in daylight";
  const text = !raised
    ? `No turbulence signal${ridge}`
    : now.level !== "none"
      ? `${now.label}${ridge}`
      : `${nextHours.label} ${span}${ridge}`;
  return { lines, turbulence: { text, raised }, warnings };
}
