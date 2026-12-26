import { describe, expect, it } from "vitest";
import { daylightForDate } from "@/lib/daylight";
import { fromZonedLocal } from "@/lib/time";
import { gapBarLabel, placeFlightLabels, timelineRange, timelineTicks } from "@/lib/timeline";

const DAY = "2026-12-26";
const at = (hm: string) => fromZonedLocal(DAY, hm);
const light = daylightForDate(DAY);
const day = {
  dateLocal: DAY,
  daylight: {
    vfrStartIso: light.vfrStart.toISOString(),
    vfrEndIso: light.vfrEnd.toISOString(),
  } as never,
};

describe("timelineRange", () => {
  it("starts just before now today and at first light on other days", () => {
    expect(timelineRange(day, at("10:40"))).toEqual({ start: at("10:20").getTime(), end: light.vfrEnd.getTime() });
    expect(timelineRange(day, at("05:00"))!.start).toBe(light.vfrStart.getTime());
    expect(timelineRange(day, fromZonedLocal("2026-12-25", "10:40"))!.start).toBe(light.vfrStart.getTime());
  });

  it("keeps an hour in view near dusk and ends with daylight", () => {
    const late = timelineRange(day, new Date(light.vfrEnd.getTime() - 60_000))!;
    expect(late.end - late.start).toBe(60 * 60_000);
    expect(timelineRange(day, light.vfrEnd)).toBeNull();
  });
});

it("ticks every full hour between the ends", () => {
  const labels = timelineTicks(at("10:20").getTime(), at("13:05").getTime()).map((t) => t.label);
  expect(labels).toEqual(["10:20", "11:00", "12:00", "13:05"]);
});

it("shortens gap labels to what fits", () => {
  expect(gapBarLabel("10:40", "11:26", 46, 120)).toBe("10:40–11:26");
  expect(gapBarLabel("10:40", "11:26", 46, 40)).toBe("46m");
  expect(gapBarLabel("10:40", "11:26", 46, 10)).toBe("");
});

describe("placeFlightLabels", () => {
  it("moves a colliding number below, then drops it", () => {
    const placed = placeFlightLabels([100, 105, 110].map((centerPx) => ({ centerPx, widthPx: 24 })), 300);
    expect(placed.map((p) => p?.row ?? null)).toEqual(["above", "below", null]);
  });
  it("keeps labels inside the track", () => {
    const [first, last] = placeFlightLabels([{ centerPx: 0, widthPx: 24 }, { centerPx: 300, widthPx: 24 }], 300);
    expect(first!.left).toBe(0);
    expect(last!.left).toBe(276);
  });
});
