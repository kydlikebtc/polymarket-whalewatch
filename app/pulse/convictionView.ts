import type { ConvictionDay } from "../../lib/convictionIndex";
import type { Slot, TimePoint } from "../charts/timePanesGeometry";

// /pulse 顶上确信指数的仪表、90 天走势和品类小倍图(图表化 V15)的图模型。纯函数,有测试。
// 数是 /api/pulse 的 conviction(lib/convictionIndex.ts):全站 site 和成交最大的几个品类,
// 每个都是「有分的日子」的升序序列(日总量不到 $10k 的日子缺席)。这里把它们摊到连续的
// UTC 日上:缺席的那天是缺口(线断开),不是 0。

const DAY = 86_400;

export const dayStart = (day: string): number =>
  Date.parse(`${day}T00:00:00Z`) / 1000;

/** 读数落在哪一档(写在仪表旁边,给的是词典里的中文键)。 */
export function convictionBand(score: number): string {
  if (score < 20) return "很确信";
  if (score < 40) return "偏确信";
  if (score < 60) return "居中";
  if (score < 80) return "偏激辩";
  return "很激辩";
}

/**
 * 最新一天比 back 天以前那一天高了几分;那一天没有分(或者序列里没有最新那天)是 null。
 * 比的是日历上的那一天,不是序列里往前数第几个。
 */
export function convictionDelta(
  series: readonly ConvictionDay[],
  latestDay: string,
  back: number,
): number | null {
  const last = series.find((d) => d.day === latestDay);
  if (!last) return null;
  const want = new Date((dayStart(latestDay) - back * DAY) * 1000)
    .toISOString()
    .slice(0, 10);
  const ref = series.find((d) => d.day === want);
  return ref ? last.score - ref.score : null;
}

export interface DayAxis {
  /** 第一天的 UTC 0 点、最后一天的结束。 */
  from: number;
  to: number;
  slots: Slot[];
  /** 每一天(YYYY-MM-DD),和 slots 一一对应。 */
  days: string[];
}

/** first..last(含两头)每个 UTC 日一段。 */
export function dayAxis(first: string, last: string): DayAxis {
  const from = dayStart(first);
  const n = Math.max(1, Math.round((dayStart(last) - from) / DAY) + 1);
  const slots: Slot[] = [];
  const days: string[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = from + i * DAY;
    slots.push({ t0, t1: t0 + DAY });
    days.push(new Date(t0 * 1000).toISOString().slice(0, 10));
  }
  return { from, to: from + n * DAY, slots, days };
}

/** 一条序列摊到横轴上:每一天一个点(画在那天的正午),没有分的那天是 null。 */
export function seriesPoints(
  axis: DayAxis,
  series: readonly ConvictionDay[],
): (TimePoint | null)[] {
  const byDay = new Map(series.map((d) => [d.day, d.score]));
  return axis.days.map((day, i) => {
    const v = byDay.get(day);
    return v == null ? null : { t: axis.slots[i].t0 + DAY / 2, v };
  });
}

/** 几条序列一起的横轴:最早的那天到 latestDay;一个点都没有是 null。 */
export function axisFor(
  list: readonly (readonly ConvictionDay[])[],
  latestDay: string,
): DayAxis | null {
  let first: string | null = null;
  for (const s of list) {
    for (const d of s) if (first == null || d.day < first) first = d.day;
  }
  if (first == null) return null;
  return dayAxis(first, latestDay > first ? latestDay : first);
}
