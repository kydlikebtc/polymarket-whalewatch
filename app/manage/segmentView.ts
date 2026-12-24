import type { SegmentRow, SegmentStat } from "../../lib/segmentEdge";
import { ruleLabel } from "../../lib/segmentEdge";
import type { SegmentReport } from "../../lib/segmentPass";
import { count } from "./orderCalibrationView";
import { agoText } from "./shared";

// 「分段重推」卡的纯展示逻辑（R8；和渲染分开，才测得动）。

export const edgeText = (s: SegmentStat): string => {
  if (s.n === 0) return "—";
  const v = s.edge * 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}¢`;
};

/** 「120 注赢 78，按价该赢 70.2」。 */
export const wonText = (s: SegmentStat): string =>
  s.n === 0
    ? "没有样本"
    : `${count(s.n)} 注赢 ${count(s.wins)}，按价该赢 ${s.implied.toFixed(1)}`;

export interface SegmentLine {
  key: string;
  label: string;
  train: string;
  trainEdge: string;
  valid: string;
  validEdge: string;
  verdict: string;
  good: boolean;
}

export function segmentLine(r: SegmentRow): SegmentLine {
  return {
    key: r.key,
    label: ruleLabel(r.rule),
    train: wonText(r.train),
    trainEdge: edgeText(r.train),
    valid: wonText(r.valid),
    validEdge: edgeText(r.valid),
    verdict: r.pass
      ? "两段都成立"
      : r.trainPass
        ? "后 15 天没站住"
        : "前 35 天没过线",
    good: r.pass,
  };
}

/** 没通过的最多列这么多条；通过的全列。 */
export const FAILED_ROWS = 8;

/** 要列的行：固定那一行在前，其余按重推给的顺序，不重复。 */
export function segmentLines(report: SegmentReport): SegmentLine[] {
  const run = report.run;
  if (!run) return [];
  const rest = run.rows.filter((r) => r.key !== run.pinned.key);
  return [
    run.pinned,
    ...rest.filter((r) => r.pass),
    ...rest.filter((r) => !r.pass).slice(0, FAILED_ROWS),
  ].map(segmentLine);
}

export function segmentLedger(report: SegmentReport): string {
  const run = report.run;
  if (!run) return "还没重推过（引擎启动后大约 9 分钟跑第一次）";
  return (
    `上次重推 ${agoText(run.at)} · ${count(run.samples)} 笔结算了的聪明钱买入、` +
    `${count(run.events)} 个事件 · 样本够的规则试了 ${count(run.tried)} 条，前 35 天过线 ` +
    `${count(run.trainPassed)} 条，后 15 天也成立 ${count(run.passed)} 条`
  );
}

export function segmentRuleNote(report: SegmentReport): string {
  const r = report.rules;
  return (
    `办法：每 ${report.everyDays} 天用最近 ${r.trainDays + r.validDays} 天的聪明钱买入（单笔 ` +
    `$${count(r.floorUsd)} 以上，每个市场每一边只算第一笔）重推一次。前 ${r.trainDays} 天至少 ` +
    `${r.trainMinEvents} 个事件，同时试很多条，所以按错误率 ${Math.round(r.fdr * 100)}% 控制（70–80¢ 是事先定下要验的，单独按 ` +
    `${Math.round(r.pinnedP * 100)}% 看）；后 ` +
    `${r.validDays} 天至少 ${r.validMinEvents} 个事件，方向一致、靠运气的机会不超过 ` +
    `${Math.round(r.validP * 100)}%；两段平均每注都要多赢 ${Math.round(r.minEdge * 100)}¢ 以上。启用后结算满 ` +
    `100 笔还没赢过买入价就停用。`
  );
}
