"use client";

import { useEffect, useState } from "react";

/**
 * Clock that ticks in the browser. Starts from the server's render time so the
 * first paint already shows the right part of the day.
 */
export function useNow(initialIso: string, intervalMs = 30_000): Date {
  const [nowMs, setNowMs] = useState(() => Date.parse(initialIso));
  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    tick();
    const id = window.setInterval(tick, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return new Date(nowMs);
}
