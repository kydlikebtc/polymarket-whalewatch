import type { Duration } from "./types";

export const DURATIONS: readonly Duration[] = ["5m", "15m"];
export const DURATION_SEC: Record<Duration, number> = { "5m": 300, "15m": 900 };

/** 窗口起始 = 对齐到周期秒数的整数倍(gamma 实测:15m 边界恰是每第三个 5m 边界)。 */
export function windowStart(nowSec: number, d: Duration): number {
  const step = DURATION_SEC[d];
  return Math.floor(nowSec / step) * step;
}

export function windowEnd(start: number, d: Duration): number {
  return start + DURATION_SEC[d];
}

/** gamma 事件 slug,实测形状 `btc-updown-5m-1791878400`。 */
export function slugFor(coin: string, d: Duration, start: number): string {
  return `${coin}-updown-${d}-${start}`;
}

const SLUG_RE = /^([a-z0-9]+)-updown-(5m|15m)-(\d{9,11})$/;

export function parseSlug(
  slug: string,
): { coin: string; duration: Duration; windowStart: number } | null {
  const m = SLUG_RE.exec(slug);
  if (!m) return null;
  const duration = m[2] as Duration;
  const start = Number(m[3]);
  if (start % DURATION_SEC[duration] !== 0) return null;
  return { coin: m[1], duration, windowStart: start };
}

export function marketTypeKey(coin: string, d: Duration): string {
  return `${coin}_${d}`;
}
