import type { VolumeDay, VolumeHistory } from "../../lib/volumeHistoryRules";

// 成交额历史(G13)在页面上的算法:能切哪几档、默认看哪一档、一档里的合计和读法、给柱图的
// 段。纯函数,有测试;画在 ./VolumeHistory.tsx。

export type VolumeRange = 30 | 90 | "all";

const DAY_SEC = 86_400;
export const volumeDayStart = (day: string): number =>
  Date.parse(`${day}T00:00:00Z`) / 1000;

/** 能切哪几档:比历史短的档才给,「全部」一直在。只有「全部」一档时页面不画切换。 */
export function volumeRanges(h: VolumeHistory): VolumeRange[] {
  const n = h.days.length;
  const out: VolumeRange[] = [];
  if (n > 30) out.push(30);
  if (n > 90) out.push(90);
  out.push("all");
  return out;
}

/** 一档里的那几天(最近的在最后)。 */
export function volumeWindow(h: VolumeHistory, r: VolumeRange): VolumeDay[] {
  return r === "all" ? h.days : h.days.slice(-r);
}

/**
 * 默认看哪一档:最短的、里面有成交的那一档。全站和品类几乎总是近 30 天;一个最近没有大单的
 * 市场会落到更长的一档,别让读者对着一排空白。都没有就是「全部」。
 */
export function defaultVolumeRange(h: VolumeHistory): VolumeRange {
  for (const r of volumeRanges(h)) {
    if (volumeWindow(h, r).some((d) => (d.usd ?? 0) > 0)) return r;
  }
  return "all";
}

export interface VolumeSummary {
  /** 这一档有几天、几天有读数、几天没读数、几天是下限。 */
  days: number;
  read: number;
  missing: number;
  partial: number;
  /** 有读数的那些天加起来;missing 或 partial 不是 0 时是下限。 */
  usd: number;
  whale: number;
  mid: number;
  small: number;
  fills: number;
  /** 有成交(> 0)的天数。 */
  active: number;
  /** 有读数的天的日均;一天读数都没有是 null。 */
  avg: number | null;
  /** 成交最多的一天;一天成交都没有是 null。 */
  peak: VolumeDay | null;
  /** 最近一个有读数的天。 */
  latest: VolumeDay | null;
  /**
   * latest 是它前面 7 个有读数的天的日均的几倍。前面不到 3 天、或者那几天的日均是 0,是 null。
   */
  latestVsWeek: number | null;
  /** ≥ $50k 那一档占几成;合计是 0 时是 null。 */
  whaleShare: number | null;
}

export function volumeSummary(days: readonly VolumeDay[]): VolumeSummary {
  let read = 0;
  let missing = 0;
  let partial = 0;
  let usd = 0;
  let whale = 0;
  let mid = 0;
  let small = 0;
  let fills = 0;
  let active = 0;
  let peak: VolumeDay | null = null;
  let latestAt = -1;
  days.forEach((d, i) => {
    if (d.usd == null) {
      missing++;
      return;
    }
    read++;
    if (d.partial) partial++;
    usd += d.usd;
    whale += d.whale ?? 0;
    mid += d.mid ?? 0;
    small += d.small ?? 0;
    fills += d.fills ?? 0;
    if (d.usd > 0) {
      active++;
      if (peak == null || d.usd > (peak.usd ?? 0)) peak = d;
    }
    latestAt = i;
  });
  const latest = latestAt >= 0 ? days[latestAt] : null;
  let latestVsWeek: number | null = null;
  if (latest != null) {
    const before: number[] = [];
    for (let i = latestAt - 1; i >= 0 && before.length < 7; i--) {
      const v = days[i].usd;
      if (v != null) before.push(v);
    }
    const mean =
      before.length >= 3
        ? before.reduce((s, v) => s + v, 0) / before.length
        : null;
    latestVsWeek = mean != null && mean > 0 ? (latest.usd ?? 0) / mean : null;
  }
  return {
    days: days.length,
    read,
    missing,
    partial,
    usd,
    whale,
    mid,
    small,
    fills,
    active,
    avg: read > 0 ? usd / read : null,
    peak,
    latest,
    latestVsWeek,
    whaleShare: usd > 0 ? whale / usd : null,
  };
}

/** 给柱图(app/charts/FlowBars.tsx 的单边堆叠)的段:一天一段,从下往上是鲸鱼、中间、小单。 */
export interface VolumeBarPeriod {
  t0: number;
  t1: number;
  buy: number | null;
  sell: null;
  partial: boolean;
  stack: readonly number[];
}

export function volumeBars(days: readonly VolumeDay[]): {
  from: number;
  to: number;
  periods: VolumeBarPeriod[];
} {
  const periods = days.map((d) => {
    const t0 = volumeDayStart(d.day);
    return {
      t0,
      t1: t0 + DAY_SEC,
      buy: d.usd,
      sell: null,
      partial: d.partial,
      stack: [d.whale ?? 0, d.mid ?? 0, d.small ?? 0],
    };
  });
  return {
    from: periods.length > 0 ? periods[0].t0 : 0,
    to: periods.length > 0 ? periods[periods.length - 1].t1 : DAY_SEC,
    periods,
  };
}

/** 横轴每隔几天写一个日子:从这几个步长里挑(柱图从最近一天往前数)。 */
export const VOLUME_TICK_STEPS = [1, 2, 3, 5, 7, 14, 30, 61] as const;
