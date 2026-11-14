import { ACCUM_TIERS } from "../../lib/accumAlerts";
import type { PoolStatus } from "../../lib/bigWinners";

// 过档时间轴(图表化 V27)的纯函数:纵轴、颜色、日刻度。组件在 ./AccumTimeline.tsx。

/** 泡泡画最大的那个留存成本(固定刻度,最高一档)。 */
export const ACCUM_SIZE_REF_USD = ACCUM_TIERS[ACCUM_TIERS.length - 1];

/** 图例的顺序。 */
export const ACCUM_STATUS_ORDER: readonly PoolStatus[] = [
  "whitelist",
  "pool",
  "candidate",
  "none",
];

/** 钱包身份 → 颜色(身份色,不是涨跌):白名单 1、池内 2、候选 3,都不是灰。 */
export function accumStatusColor(status: PoolStatus): string {
  switch (status) {
    case "whitelist":
      return "var(--ww-series-1)";
    case "pool":
      return "var(--ww-series-2)";
    case "candidate":
      return "var(--ww-series-3)";
    default:
      return "var(--ww-series-other)";
  }
}

/**
 * 纵轴(对数):底在最低一档下面留一点,刻度就是四档(四道横线),顶至少到最高一档的两倍;
 * 有比这更大的,顶跟到它的 1.5 倍,并按 1、2.5、5 补刻度。
 */
export function accumAxis(maxExposure: number): {
  min: number;
  max: number;
  ticks: number[];
} {
  const lo = ACCUM_TIERS[0];
  const hi = ACCUM_TIERS[ACCUM_TIERS.length - 1];
  const max = Math.max(
    hi * 2,
    Number.isFinite(maxExposure) ? maxExposure * 1.5 : 0,
  );
  const ticks: number[] = [...ACCUM_TIERS];
  for (let e = 5; e <= 9; e++) {
    for (const m of [1, 2.5, 5]) {
      const v = m * 10 ** e;
      if (v > hi && v <= max) ticks.push(v);
    }
  }
  return { min: lo / 1.4, max, ticks };
}

/** [from, to] 里每个 UTC 零点(秒)。 */
export function dayTicks(from: number, to: number): number[] {
  const out: number[] = [];
  for (let d = Math.ceil(from / 86_400) * 86_400; d <= to; d += 86_400) {
    out.push(d);
  }
  return out;
}
