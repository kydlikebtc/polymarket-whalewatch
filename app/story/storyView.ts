import type { StoryFill } from "../../lib/story";
import type { StoryOutcome } from "../../lib/storyText";

// 鲸鱼故事页的纯函数。

/** 每笔一根，高度是最大那一笔的百分之几；再小也留 3%，看得见有这一笔。 */
export function fillBars(
  rows: readonly StoryFill[],
): { ts: number; usd: number; price: number; pct: number }[] {
  const max = Math.max(...rows.map((r) => r[1]), 0);
  return rows.map(([ts, usd, price]) => ({
    ts,
    usd,
    price,
    pct: max > 0 ? Math.max(3, (usd / max) * 100) : 3,
  }));
}

export const outcomeTone = (o: StoryOutcome): "up" | "down" | "" =>
  o.state === "won" ? "up" : o.state === "lost" ? "down" : "";

export const storyClock = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(11, 19);
