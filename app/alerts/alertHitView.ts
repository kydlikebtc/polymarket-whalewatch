// /alerts 告警命中率条(图表化 V28)的读数。纯函数,有测试;画在 ./AlertHitRates.tsx。
//
// 和页上那条「信号验证」同一个算法、同一批样本:列表里这些告警(最近 100 条)和已经算出来的
// 后续价格(summarizeOutcomes:方向按入场价、±0.5¢ 以内算平局不进分母、共识的升级重发折成
// 一条),只是按类型拆开、画成条。区间是按市场数聚簇的 Wilson 95% 区间(同一个市场的几条告警
// 共用一次结果);样本门槛也看市场数,和那条一样不到 10 个市场算样本不足。

import {
  clusteredInterval,
  summarizeOutcomes,
  type OutcomeStat,
  type SummaryAlert,
  type SummaryOutcome,
} from "../../lib/outcomeStats";

/** 不到这么多个市场算样本不足(和信号验证那条同一个数)。 */
export const HIT_MIN_CLUSTERS = 10;

export type HitMark = "dir10m" | "dir1h" | "dir24h";
export const HIT_MARKS: readonly HitMark[] = ["dir10m", "dir1h", "dir24h"];

export interface HitBar {
  mark: HitMark;
  hits: number;
  total: number;
  clusters: number;
  /** hits ÷ total;没有能评的是 null。 */
  rate: number | null;
  lo: number | null;
  hi: number | null;
  small: boolean;
}

export interface HitGroup {
  /** "all" 或告警类型。 */
  key: string;
  bars: HitBar[];
}

function bar(mark: HitMark, s: OutcomeStat): HitBar {
  if (s.total <= 0) {
    return {
      mark,
      hits: 0,
      total: 0,
      clusters: 0,
      rate: null,
      lo: null,
      hi: null,
      small: true,
    };
  }
  const { lo, hi } = clusteredInterval(s.hits, s.total, s.clusters);
  return {
    mark,
    hits: s.hits,
    total: s.total,
    clusters: s.clusters,
    rate: s.hits / s.total,
    lo,
    hi,
    small: s.clusters < HIT_MIN_CLUSTERS,
  };
}

/**
 * 「全部」一组加列表里出现过的每种类型一组(按 order 排,没列出来的类型排在后面);
 * 三档都没有能评的样本的组不给。
 */
export function hitGroups(
  alerts: readonly SummaryAlert[],
  outcomes: Record<number, SummaryOutcome>,
  order: readonly string[],
): HitGroup[] {
  const groupOf = (key: string, rows: readonly SummaryAlert[]): HitGroup => {
    const s = summarizeOutcomes([...rows], outcomes);
    return { key, bars: HIT_MARKS.map((m) => bar(m, s[m])) };
  };
  const types = [...new Set(alerts.map((a) => a.type))].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (
      (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib) ||
      (a < b ? -1 : a > b ? 1 : 0)
    );
  });
  const out = [groupOf("all", alerts)];
  // 只有一种类型时「全部」就是它,不重复画。
  if (types.length > 1) {
    for (const ty of types) {
      out.push(
        groupOf(
          ty,
          alerts.filter((a) => a.type === ty),
        ),
      );
    }
  }
  return out.filter((g) => g.bars.some((b) => b.total > 0));
}
