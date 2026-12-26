import { describe, expect, it } from "vitest";
import type { TurbulenceVerdict } from "@/lib/turbulence-verdict-shared";
import { decodeMetar, type MetarBundle } from "@/lib/weather";
import { summarizeWeather } from "@/lib/weather-summary";

const NOW = new Date("2026-12-26T10:00:00Z");
const metar = (over: object = {}, ageMin = 10): MetarBundle => ({
  raw: "",
  decoded: decodeMetar(
    { obsTime: NOW.getTime() / 1000 - ageMin * 60, wdir: 284, wspd: 1, visib: "6+", clouds: [], ...over },
    NOW,
  ),
});
const verdict = (now = "none", next = "none") =>
  ({
    now: { level: now, label: now === "none" ? "None" : "Turbulence possible", chips: [] },
    nextHours: { hours: 12, level: next, label: next === "none" ? "None" : "Turbulence possible" },
    ridge: { windKt: 23 },
  }) as unknown as TurbulenceVerdict;

describe("summarizeWeather", () => {
  it("keeps a calm day to plain lines", () => {
    const s = summarizeWeather({ metar: metar(), later: null, verdict: verdict(), day: "today" });
    expect(s.lines.map((l) => l.label)).toEqual(["Now"]);
    expect(s.warnings).toEqual([]);
    expect(s.turbulence).toEqual({ text: "No turbulence signal, ridge 23 kt", raised: false });
  });

  it("never folds warnings away", () => {
    const low = metar({ visib: 1.5 }, 120);
    low.foehn = { strength: "strong", label: "N-Föhn 8 hPa" } as never;
    const s = summarizeWeather({ metar: low, later: null, verdict: verdict("none", "possible"), day: "today" });
    expect(s.warnings).toEqual(["Visibility under 5 km", "METAR is 120 min old", "N-Föhn 8 hPa"]);
    expect(s.turbulence.raised).toBe(true);
    expect(s.turbulence.text).toContain("next 12 h");
  });

  it("says when data is missing or comes from the model", () => {
    const model = { decoded: metar().decoded, source: "model", quality: "good" } as const;
    const s = summarizeWeather({ metar: { ...metar(), error: "timeout" }, later: model, verdict: verdict(), day: "tomorrow" });
    expect(s.lines[0]).toEqual({ label: "Today", category: null, text: "METAR unavailable" });
    expect(s.lines[1].label).toBe("Tomorrow");
    expect(s.lines[1].text).toContain("(model, not TAF)");
    const none = summarizeWeather({ metar: metar(), later: { decoded: null, source: "none", quality: "unknown" }, verdict: verdict(), day: "today" });
    expect(none.lines[1].text).toBe("No forecast available");
  });
});
