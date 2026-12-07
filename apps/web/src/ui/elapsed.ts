import { useEffect, useState } from 'react';

/** "12s", "1m 05s": how long something has been going, for a step that takes a while. */
export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
}

/**
 * How many whole seconds something has been running: since `since` when it says when it started (a step), otherwise since
 * `running` became true. Null when it isn't running, and until it has been a few seconds (a quick step shows no clock).
 */
export function useElapsed(running: boolean, showAfter = 4, since?: number): number | null {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const started = since ?? Date.now();
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [running, since]);
  return running && seconds >= showAfter ? seconds : null;
}
