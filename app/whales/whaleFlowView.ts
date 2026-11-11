// 鲸鱼排行页两块大单面板(第三期 ⑥b)的页面模型:纯函数,有测试(./whaleFlowView.test.ts)。
// 读取层是 lib/whaleFlow.ts,给的是一个时间窗一份的分档合计和一小时一个数的金额;这里把
// 分档排成表的行,把一小时一个数按访客自己的时区折成一周 7 天 × 24 个钟点。

import type { WhaleFlowHours, WhaleTierWindow } from "../../lib/whaleFlow";
import {
  WHALE_GRID_HOURS,
  WHALE_TIER_FLOORS,
  WHALE_WEEK_HOURS,
} from "../../lib/whaleFlowRules";

/* ---------------------------------------------------------------- 大单金额分档 */

export interface TierRow {
  /** 这一档的下限、上限(美元);最后一档上限是 null。 */
  floor: number;
  ceil: number | null;
  fills: number;
  usd: number;
  /** 金额占合计的份额(0–1);合计是 0 时是 null。 */
  share: number | null;
}

export interface TierTable {
  rows: TierRow[];
  total: { fills: number; usd: number };
  /** 这个时间窗里有没读全或者还没分档的小时:每一档和合计都是下限。 */
  lowerBound: boolean;
}

export function tierTable(w: WhaleTierWindow): TierTable {
  const total = w.total;
  return {
    rows: w.tiers.map((t, i) => ({
      floor: WHALE_TIER_FLOORS[i],
      ceil: WHALE_TIER_FLOORS[i + 1] ?? null,
      fills: t.fills,
      usd: t.usd,
      share: total.usd > 0 ? t.usd / total.usd : null,
    })),
    total,
    lowerBound: w.read < w.hours,
  };
}

/* ---------------------------------------------------------------- 鲸鱼时段热力 */

export type WeekSpan = "4w" | "7d";
export const WEEK_SPANS: readonly WeekSpan[] = ["4w", "7d"];
export const DEFAULT_WEEK_SPAN: WeekSpan = "4w";
export const spanHours = (span: WeekSpan): number =>
  span === "7d" ? WHALE_WEEK_HOURS : WHALE_GRID_HOURS;

/** 一个时刻在访客时区里是星期几(周一是 0)、几点。页面传 Date 的本地时间进来。 */
export type LocalSlot = (ts: number) => { day: number; hour: number };

export const browserSlot: LocalSlot = (ts) => {
  const d = new Date(ts * 1000);
  return { day: (d.getDay() + 6) % 7, hour: d.getHours() };
};

export interface WeekCell {
  /** 读全了的那几个小时的平均(美元);一个都没有是 null。 */
  mean: number | null;
  /** 折进这一格、读全了的小时数。 */
  read: number;
  /** 这一段里落在这一格的小时数(读没读到都算)。 */
  slots: number;
  /** 最近一个折进来、读全了的小时(秒);近 7 天这一档一格就是它。 */
  last: number | null;
}

export interface WeekGrid {
  /** 7 行(周一到周日)× 24 列(0 点到 23 点)。 */
  cells: WeekCell[][];
  /** 每一行 24 格加起来:4 周时是平均一天,近 7 天是那一天的合计;有格子没读数时是下限。 */
  totals: { usd: number; partial: boolean; any: boolean }[];
  /** 最多的一格的平均(没有就是 0),颜色和它比。 */
  max: number;
  /** 最多的一格在哪儿;一格都没读到是 null。 */
  peak: { day: number; hour: number } | null;
  /** 这一段几个小时、其中读全了几个。 */
  hours: number;
  read: number;
}

/**
 * 把最后 spanHours(span) 个小时折进 7 × 24 格:每一格是落在这个星期几、这个钟点的、读全了的
 * 小时的平均。夏令时那一周有的钟点落进两个小时、有的一个都没有,平均自己就对了。
 * floor 是 lib/whaleFlow.ts 的 byFloor 下标(最小金额的第几档)。
 */
export function weekGrid(
  h: WhaleFlowHours,
  floor: number,
  span: WeekSpan,
  slot: LocalSlot,
): WeekGrid {
  const values = h.byFloor[floor] ?? [];
  const cells: WeekCell[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => ({
      mean: null,
      read: 0,
      slots: 0,
      last: null,
    })),
  );
  const sums = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const n = Math.min(spanHours(span), values.length);
  let read = 0;
  for (let i = values.length - n; i < values.length; i++) {
    const ts = h.from + i * 3600;
    const { day, hour } = slot(ts);
    const c = cells[day][hour];
    c.slots += 1;
    const v = values[i];
    if (v == null) continue;
    read += 1;
    c.read += 1;
    c.last = ts;
    sums[day][hour] += v;
  }
  let max = 0;
  let peak: WeekGrid["peak"] = null;
  const totals = cells.map((row, day) => {
    let usd = 0;
    let partial = false;
    let any = false;
    row.forEach((c, hour) => {
      if (c.read === 0) {
        partial = true;
        return;
      }
      c.mean = sums[day][hour] / c.read;
      usd += c.mean;
      any = true;
      if (peak == null || c.mean > max) {
        max = c.mean;
        peak = { day, hour };
      }
    });
    return { usd, partial: any && partial, any };
  });
  return { cells, totals, max, peak, hours: n, read };
}

/** 表头:0、6、12、18 点那几列写字,别的不写(一个字占到下一个字为止,手机上也放得下)。 */
export const WEEK_HOUR_LABELS: (string | null)[] = Array.from(
  { length: 24 },
  (_, h) => (h % 6 === 0 ? `${String(h).padStart(2, "0")}:00` : null),
);
