import {
  EXEC_STYLE_LABEL,
  EXEC_STYLES,
  type ExecStyleCard,
} from "../../lib/orders/execStyle";
import { count } from "./orderCalibrationView";

// 「合单校准」分区「执行方式分布」卡片的纯展示逻辑（拆单聚合 S31，P29；和渲染分开，才测得动）。

export const isEmptyExecStyleCard = (r: ExecStyleCard): boolean =>
  r.total === 0;

export function execStyleEmptyText(r: ExecStyleCard): string {
  return `近 ${r.rules.cardDays} 天没有合单。`;
}

/** 表头上的口径一行。 */
export function execStyleLedger(r: ExecStyleCard): string {
  const day = new Date(r.since * 1000).toISOString().slice(0, 10);
  return `近 ${r.rules.cardDays} 天（${day} 起）· 合单 ${count(r.total)} 张 · 判出 ${count(r.orders)} 张 · 判不出 ${count(r.unknown)} 张 · 有读完的补读 ${count(r.reread)} 张`;
}

/** 四类一行一个：标签、张数和占比、现在的阈值。 */
export function execStyleRows(
  r: ExecStyleCard,
): { key: string; label: string; value: string; hint: string }[] {
  const R = r.rules;
  const hints: Record<string, string> = {
    maker: `补读读到的挂单成交占合单（吃单 + 挂单）超过 ${Math.round(R.makerShare * 100)}%；没有读完的补读不判`,
    sweep: `吃单 ≤ ${R.sweepMaxFills} 笔，或首末笔相隔 ≤ ${R.sweepMaxSpanSec} 秒`,
    even: `吃单 ≥ ${R.evenMinFills} 笔，金额变异系数 ≤ ${R.evenMaxUsdCv}，间隔变异系数 ≤ ${R.evenMaxGapCv}`,
    mixed: "都不是",
  };
  return EXEC_STYLES.map((k) => ({
    key: k,
    label: EXEC_STYLE_LABEL[k],
    value:
      r.shares[k] == null
        ? `${count(r.counts[k])} 张`
        : `${count(r.counts[k])} 张 · ${Math.round(r.shares[k]! * 100)}%`,
    hint: hints[k],
  }));
}
