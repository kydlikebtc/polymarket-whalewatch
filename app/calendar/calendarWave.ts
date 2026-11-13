import type { CalendarWaveItem } from "../../lib/calendarBoard";
import { CALENDAR_WAVE_DAYS } from "../../lib/calendarRules";
import type { Slot } from "../charts/timePanesGeometry";
import { localDayIndex, localDayStart } from "./calendarView";

// 日历顶上「结算潮」(图表化 V13,2026-11-13;Coinglass「期权到期分布」的对应物)的模型:纯函数,
// 有测试。数从 /api/calendar 的 wave 来(lib/calendarBoard.ts):往后 30 天里每个市场一条。
// 按访客的天、按事件并成一份(未平仓量取整个事件的读数,没有就加市场的,和表里「未平仓量」
// 那一列同一个算法),再按品类加:这 30 天未平仓量最多的 4 个品类各一层,其余并成「其他」。

/** 单独成层的品类数。 */
export const WAVE_LAYERS = 4;

export interface WaveModel {
  /** 访客的天,0 = 今天(只算还没过去的部分)。 */
  slots: Slot[];
  /** 层,从下往上;最后一个 null 是「其他」(连没有品类的)。 */
  keys: (string | null)[];
  /** values[层][天]:那天截止或开赛的事件的未平仓量。 */
  values: number[][];
  /** 每天几个事件(和表里一天几行一样数)。 */
  events: number[];
  /** 每天有几个事件没有未平仓量读数(不在柱子里)。 */
  unknown: number[];
}

export function calendarWave(
  items: readonly CalendarWaveItem[],
  nowSec: number,
  offsetMin: number,
  days: number = CALENDAR_WAVE_DAYS,
): WaveModel {
  // 先按 (事件, 天) 并。
  const groups = new Map<
    string,
    { day: number; cat: string | null; eoi: number | null; oi: number | null }
  >();
  for (const w of items) {
    const day = localDayIndex(w.at, nowSec, offsetMin);
    if (day < 0 || day >= days) continue;
    const key = `${w.ev}@${day}`;
    const g = groups.get(key);
    if (g) {
      g.eoi ??= w.eoi;
      g.cat ??= w.cat;
      if (w.oi != null) g.oi = (g.oi ?? 0) + w.oi;
    } else {
      groups.set(key, { day, cat: w.cat, eoi: w.eoi, oi: w.oi });
    }
  }
  const byCat = new Map<string, number>();
  for (const g of groups.values()) {
    const v = g.eoi ?? g.oi;
    if (v == null || !g.cat) continue;
    byCat.set(g.cat, (byCat.get(g.cat) ?? 0) + v);
  }
  const top = [...byCat]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, WAVE_LAYERS)
    .map(([c]) => c);
  const keys: (string | null)[] = [...top, null];
  const layerOf = new Map(top.map((c, i) => [c, i]));
  const values = keys.map(() => new Array<number>(days).fill(0));
  const events = new Array<number>(days).fill(0);
  const unknown = new Array<number>(days).fill(0);
  for (const g of groups.values()) {
    events[g.day] += 1;
    const v = g.eoi ?? g.oi;
    if (v == null) {
      unknown[g.day] += 1;
      continue;
    }
    const k =
      (g.cat != null ? layerOf.get(g.cat) : undefined) ?? keys.length - 1;
    values[k][g.day] += v;
  }
  const slots: Slot[] = [];
  for (let i = 0; i < days; i++) {
    slots.push({
      t0: localDayStart(i, nowSec, offsetMin),
      t1: localDayStart(i + 1, nowSec, offsetMin),
    });
  }
  return { slots, keys, values, events, unknown };
}
