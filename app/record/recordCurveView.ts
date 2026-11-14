// /record 战绩曲线(图表化 V28)的图模型。纯函数,有测试;数据在 /api/record/history
// (lib/recordHistory.ts),画在 ./RecordCurve.tsx。
//
// 曲线:一档一条,纵轴是这段时间里累计的等额纸面盈亏(每条信号 $100),从时间范围的左沿 0 起
// (近 90 天看的是这 90 天里挣了多少,不是开站以来)。只在有信号结算的那天动。前 4 档(条数最多
// 的)用系列色,其余灰;颜色按全部时间的条数排,换时间范围不变色。
//
// 月度命中率:挑中的那一档,每个结算月一根条,对着同一批信号按入场价算出来的市场预期(基准)。
// 不给「全部档合计」:同一市场常被多档重叠开仓,战绩不可跨档相加(/record 口径三声明)。

import type { Slot, TimePoint } from "../charts/timePanesGeometry";
import type {
  RecordHistory,
  RecordHistoryMonth,
} from "../../lib/recordHistory";
import { MIN_RECORD_SAMPLE } from "../../lib/signalRecord";

export type CurveRange = "90d" | "all";

const DAY = 86_400;
/** 近 90 天。 */
export const RANGE_DAYS = 90;
/** 「全部」至少画这么多天(才开始发布的时候不至于只有一两格)。 */
export const MIN_DAYS = 30;
/** 前几档用系列色,其余灰。 */
export const CURVE_COLORED = 4;

export const curveColor = (i: number): string =>
  i < CURVE_COLORED ? `var(--ww-series-${i + 1})` : "var(--ww-series-other)";

export interface CurveLine {
  id: number;
  name: string;
  source: string;
  color: string;
  colored: boolean;
  /** 每格(一天)结束时累计多少;和 slots 一一对应。 */
  cum: number[];
  /** 每格那天结算了几条。 */
  n: number[];
  /** 画线的点:左沿一个 0,之后每天一个(那天中午)。 */
  points: TimePoint[];
  /** 这段时间里一共结算、进了曲线的条数。 */
  signals: number;
  /** 这段时间里累计多少(最后一格的 cum)。 */
  total: number;
}

export interface CurveMonth extends RecordHistoryMonth {
  /** wins ÷ settled;没有可评的条数是 null。 */
  rate: number | null;
  /** implied ÷ settled。 */
  bench: number | null;
  /** 这个月还没过完。 */
  partial: boolean;
  /** 条数不到战绩卡的样本门槛。 */
  small: boolean;
}

export interface CurveModel {
  range: CurveRange;
  from: number;
  to: number;
  slots: Slot[];
  lines: CurveLine[];
  /** 有一档在这段时间里有结算。 */
  any: boolean;
}

/** UTC 0 点。 */
const dayOf = (sec: number): number => Math.floor(sec / DAY) * DAY;

export function curveModel(
  h: RecordHistory,
  range: CurveRange,
  nowSec: number,
): CurveModel {
  const to = dayOf(nowSec) + DAY;
  let first = Infinity;
  for (const l of h.lines)
    if (l.days.length > 0) first = Math.min(first, l.days[0].t);
  const from =
    range === "90d"
      ? to - RANGE_DAYS * DAY
      : Math.min(to - MIN_DAYS * DAY, Number.isFinite(first) ? first : to);
  const slots: Slot[] = [];
  for (let t = from; t < to; t += DAY) {
    slots.push({ t0: t, t1: t + DAY, partial: t + DAY > nowSec });
  }
  const lines = h.lines.map((l, i): CurveLine => {
    const byDay = new Map(l.days.map((d) => [d.t, d]));
    const cum: number[] = [];
    const n: number[] = [];
    const points: TimePoint[] = [{ t: from, v: 0 }];
    let run = 0;
    let signals = 0;
    for (const s of slots) {
      const d = byDay.get(s.t0);
      if (d) {
        run += d.pnl;
        signals += d.n;
      }
      cum.push(run);
      n.push(d?.n ?? 0);
      points.push({ t: s.t0 + DAY / 2, v: Math.round(run * 100) / 100 });
    }
    return {
      id: l.id,
      name: l.name,
      source: l.source,
      color: curveColor(i),
      colored: i < CURVE_COLORED,
      cum,
      n,
      points,
      signals,
      total: run,
    };
  });
  return {
    range,
    from,
    to,
    slots,
    lines,
    any: lines.some((l) => l.signals > 0),
  };
}

/** 挑中那一档的月份:近 90 天是和它交叠的那几个月,「全部」是数据层给的最近 12 个月。 */
export function curveMonths(
  h: RecordHistory,
  id: number | null,
  m: CurveModel,
  nowSec: number,
): CurveMonth[] {
  const line = h.lines.find((l) => l.id === id) ?? h.lines[0];
  if (!line) return [];
  return line.months
    .filter((x) => m.range === "all" || (x.to > m.from && x.from < m.to))
    .map((x) => ({
      ...x,
      rate: x.settled > 0 ? x.wins / x.settled : null,
      bench: x.settled > 0 ? x.implied / x.settled : null,
      partial: x.to > nowSec,
      small: x.settled < MIN_RECORD_SAMPLE,
    }));
}

/** 横轴写字的那几格:每月 1 号(UTC);不到两个就按步长挑(返回 null)。 */
export function curveTicks(m: CurveModel): number[] | null {
  const out: number[] = [];
  m.slots.forEach((s, i) => {
    if (new Date(s.t0 * 1000).getUTCDate() === 1) out.push(i);
  });
  return out.length >= 2 ? out : null;
}
