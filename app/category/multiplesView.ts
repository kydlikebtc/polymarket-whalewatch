import type { CategoryMultiples } from "../../lib/categoryMultiples";
import type { Slot, TimePoint } from "../charts/timePanesGeometry";
import { changeOf } from "./categoryView";

// 品类小倍图(图表化 V14)的图模型:把 /api/category 的 multiples(lib/categoryMultiples.ts)
// 按品类表的行顺序摊成一张张小卡,算出两个指标各自的那把刻度。纯函数,有测试。
//
//   - 成交:一天一段(UTC 日),柱子;那一天全站没有日聚合是 missing(垫灰),窗口没盖住全天
//     是 partial(画浅,下限)。品类在日聚合里一天都没出现过:有日聚合的那些天是 0。
//   - 未平仓量:一个整点一段,线画在整点那一刻;那个整点没拍到是 missing。品类在那几天的整点
//     合计里一次都没出现:拍到的整点是 0(那一刻它没有市场在快照里)。
//   - 刻度:同一刻度(缺省)是所有卡里这个指标最高的那个读数,几张卡直接比高低;各自刻度
//     每张卡按自己的读数撑,看的是形状。

const DAY = 86_400;

export type MultiplesScale = "shared" | "own";

export interface MultipleCard {
  key: string;
  /** 每天的成交;没有日聚合的那天是 null。没有成交那一样(vol 是 null)是空的。 */
  vol: (number | null)[];
  /** 有日聚合的那几天的合计;一天都没有是 null。 */
  volSum: number | null;
  /** 每个整点的未平仓量;没拍到的整点是 null。 */
  oi: (TimePoint | null)[];
  /** 窗口里最早、最近一个拍到的整点。 */
  oiFirst: TimePoint | null;
  oiLast: TimePoint | null;
  /** 最近一个比最早一个(没有参照、参照不是正数是 null)。 */
  oiChange: number | null;
}

export interface MultiplesAxis {
  from: number;
  to: number;
  slots: Slot[];
  /** 所有卡里这个指标最高的读数(同一刻度用);一个正的都没有是 0。 */
  max: number;
}

export interface MultiplesModel {
  vol: MultiplesAxis | null;
  oi: MultiplesAxis | null;
  cards: MultipleCard[];
}

const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;

export function multiplesModel(
  keys: readonly string[],
  m: CategoryMultiples,
): MultiplesModel {
  const v = m.vol;
  const o = m.oi;
  const volSlots: Slot[] | null = v
    ? v.days.map((day, i) => {
        const t0 = dayStart(day);
        return {
          t0,
          t1: t0 + DAY,
          ...(v.known[i] ? {} : { missing: true }),
          ...(v.known[i] && v.partial[i] ? { partial: true } : {}),
        };
      })
    : null;
  const oiSlots: Slot[] | null = o
    ? o.known.map((k, j) => ({
        t0: o.t0 + j * o.step,
        t1: o.t0 + (j + 1) * o.step,
        ...(k ? {} : { missing: true }),
      }))
    : null;

  let volMax = 0;
  let oiMax = 0;
  const cards = keys.map((key): MultipleCard => {
    const vol = v ? (v.byCat[key] ?? v.known.map((k) => (k ? 0 : null))) : [];
    let volSum: number | null = null;
    for (const x of vol) {
      if (x == null) continue;
      volSum = (volSum ?? 0) + x;
      volMax = Math.max(volMax, x);
    }
    const raw = o ? (o.byCat[key] ?? o.known.map((k) => (k ? 0 : null))) : [];
    const oi = raw.map((x, j): TimePoint | null =>
      x == null || !o ? null : { t: o.t0 + j * o.step, v: x },
    );
    let oiFirst: TimePoint | null = null;
    let oiLast: TimePoint | null = null;
    for (const p of oi) {
      if (p == null) continue;
      if (oiFirst == null) oiFirst = p;
      oiLast = p;
      oiMax = Math.max(oiMax, p.v);
    }
    return {
      key,
      vol,
      volSum,
      oi,
      oiFirst,
      oiLast,
      oiChange:
        oiFirst && oiLast && oiFirst !== oiLast
          ? changeOf(oiLast.v, oiFirst.v)
          : null,
    };
  });

  return {
    vol:
      volSlots && volSlots.length > 0
        ? {
            from: volSlots[0].t0,
            to: volSlots[volSlots.length - 1].t1,
            slots: volSlots,
            max: volMax,
          }
        : null,
    oi:
      oiSlots && oiSlots.length > 0
        ? {
            from: oiSlots[0].t0,
            to: oiSlots[oiSlots.length - 1].t1,
            slots: oiSlots,
            max: oiMax,
          }
        : null,
    cards,
  };
}
