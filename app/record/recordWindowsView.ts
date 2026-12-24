// /record 每张策略卡上那张「近 30 天 / 近 90 天 / 全部」小表的每一格写什么。纯函数，有测试；数据在
// lib/recordFeed.ts 的 windows，画在 ./RecordWindowsTable.tsx。
//
// 三段都按发出时刻框同一批已发布信号，一行里的已发布、已结算、命中、盈亏是同一段时间的（2026-12-24
// 之前卡上的已发布是全部时间、已结算是近 30 天，两个数放在一起读不通）。
//
// 命中率要满 MIN_RATE_SAMPLE 条才给百分数：13 中 13 写成 100% 会被当成结论。不到的时候照实写几中几。
// 超额和盈亏的闸和推送里的战绩行一样（recordLineGraded，5 条）。

import type { RecordWindow } from "../../lib/recordFeed";
import { MIN_RATE_SAMPLE, recordLineGraded } from "../../lib/signalRecord";

export interface RecordWindowCells {
  pushed: string;
  settled: string;
  /** 命中率（一位小数的百分数）；条数不够是 null。 */
  rate: string | null;
  /** 市场同价位预期的命中率，只在给了 rate 时给。 */
  baseline: string | null;
  /** 几中几；没有结算是 null。 */
  hits: string | null;
  /** 超额（带正负号）和它等于几个 σ；过不了闸是 null。 */
  excess: string | null;
  sigma: string | null;
  /** 纸面盈亏；过不了闸、或有行缺盈亏，是 null。 */
  pnl: number | null;
  /** 有结算，但不到给百分数的条数。 */
  small: boolean;
}

const count = (n: number): string => n.toLocaleString("en-US");
const signed1 = (n: number): string =>
  `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;

export function recordWindowCells(w: RecordWindow): RecordWindowCells {
  const r = w.record;
  const graded = recordLineGraded("", r);
  const rated = r.settled >= MIN_RATE_SAMPLE;
  return {
    pushed: count(w.pushed),
    settled: count(r.settled),
    rate: rated ? `${((r.wins / r.settled) * 100).toFixed(1)}%` : null,
    baseline: rated ? `${((r.implied / r.settled) * 100).toFixed(1)}%` : null,
    hits: r.settled > 0 ? `${count(r.wins)}/${count(r.settled)}` : null,
    excess: graded ? signed1(r.excess) : null,
    sigma: graded && r.sd > 0 ? `${signed1(r.excess / r.sd)}σ` : null,
    pnl: graded ? w.realizedPnl : null,
    small: r.settled > 0 && !rated,
  };
}
