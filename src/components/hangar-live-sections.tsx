"use client";

import type { ComponentProps, ReactNode } from "react";
import { DataSourceStatus } from "@/components/data-source-status";
import { DayView } from "@/components/day-view";
import { LiveTraffic } from "@/components/live-traffic";
import { useLiveTracks } from "@/components/use-live-tracks";

/** One ADS-B poll shared by today's flight list and the ATZ map. */
export function HangarLiveSections({
  opsError,
  children,
  ...view
}: Omit<ComponentProps<typeof DayView>, "tracks"> & {
  /** FlightAware down — passed from the server page as a prop. */
  opsError?: string | null;
  /** Live-board status line. */
  children?: ReactNode;
}) {
  const live = useLiveTracks();
  return (
    <>
      <DayView {...view} tracks={live.tracks} />
      <DataSourceStatus opsError={opsError} liveError={live.error} />
      {children}
      <LiveTraffic live={live} />
    </>
  );
}
