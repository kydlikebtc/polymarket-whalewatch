import type { OiCatStack } from "../../lib/oiCatStack";
import type { OiChartRange } from "../../lib/oiRules";
import type { Slot } from "../charts/timePanesGeometry";

// 全站未平仓量按品类(图表化 V17)的图模型:纯函数,有测试。数从 /api/oi 的 cats 来
// (lib/oiCatStack.ts);这里按区间切出那几格,给每层配颜色。

/** 近 24 小时、近 7 天、近 30 天各几个整点;「全部」一天一格(UTC)。 */
const RANGE_HOURS: Record<Exclude<OiChartRange, "all">, number> = {
  "1d": 24,
  "7d": 168,
  "30d": 720,
};

export interface CatStackModel {
  slots: Slot[];
  /** values[层][格],和 cats.keys 同序(从下往上)。 */
  values: (number | null)[][];
  unit: "hour" | "utcDay";
  /** 最后一个有读数的格;一格都没有是 −1。 */
  lastIdx: number;
}

export function catStackModel(
  cs: OiCatStack,
  range: OiChartRange,
): CatStackModel | null {
  const grid = range === "all" ? cs.daily : cs.hourly;
  if (!grid || cs.keys.length === 0) return null;
  const n = grid.values[0]?.length ?? 0;
  const take = range === "all" ? n : Math.min(n, RANGE_HOURS[range]);
  const start = n - take;
  const slots: Slot[] = [];
  for (let i = start; i < n; i++) {
    const t0 = grid.t0 + i * grid.step;
    slots.push({ t0, t1: t0 + grid.step });
  }
  const values = grid.values.map((layer) => layer.slice(start));
  let lastIdx = -1;
  for (let i = take - 1; i >= 0 && lastIdx < 0; i--) {
    if (values.some((layer) => layer[i] != null)) lastIdx = i;
  }
  return {
    slots,
    values,
    unit: range === "all" ? "utcDay" : "hour",
    lastIdx,
  };
}

/** 第 k 层的颜色:前几个品类用系列色,「其他」(key null)灰。 */
export function layerColor(key: string | null, k: number): string {
  return key == null ? "var(--ww-series-other)" : `var(--ww-series-${k + 1})`;
}

/** 一格里各层的数和合计;这一格没读数是 null。 */
export function slotTotal(
  values: readonly (readonly (number | null)[])[],
  i: number,
): number | null {
  let any = false;
  let sum = 0;
  for (const layer of values) {
    const v = layer[i];
    if (v != null) {
      any = true;
      sum += v;
    }
  }
  return any ? sum : null;
}

/** 按小时的区间:本地 0 点那一格写日期;不到两个就按步长挑(返回 null)。 */
export function catTicks(m: CatStackModel): number[] | null {
  if (m.unit !== "hour") return null;
  const out: number[] = [];
  m.slots.forEach((s, i) => {
    if (new Date(s.t0 * 1000).getHours() === 0) out.push(i);
  });
  return out.length >= 2 ? out : null;
}
