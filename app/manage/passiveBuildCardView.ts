import type { PassiveBuildCard, PositionBuild } from "../../lib/passiveBuilds";
import { count } from "./orderCalibrationView";

// 「合单校准」分区「被动建仓」卡片的纯展示逻辑（拆单聚合 S32，P30；和渲染分开，才测得动）。

const usd = (n: number): string => `$${count(Math.round(n))}`;

export const isEmptyPassiveCard = (r: PassiveBuildCard): boolean =>
  r.builds === 0;

export function passiveEmptyText(r: PassiveBuildCard): string {
  return `近 ${r.rules.cardDays} 天没有持仓成本涨过 ${usd(r.rules.minCostUsd)} 的。按持仓快照，最多晚 ${r.rules.lagHours} 小时。`;
}

/** 表头上的口径一行。 */
export function passiveLedger(r: PassiveBuildCard): string {
  const day = new Date(r.since * 1000).toISOString().slice(0, 10);
  const share =
    r.builds > 0 ? `${Math.round((r.passive / r.builds) * 100)}%` : "—";
  return `近 ${r.rules.cardDays} 天（${day} 起）· 成本涨过 ${usd(r.rules.minCostUsd)} ${count(r.builds)} 次 · 被动 ${count(r.passive)} 次（${share}）· 按持仓快照，最多晚 ${r.rules.lagHours} 小时`;
}

/** 一次被动建仓一行。 */
export function passiveRow(b: PositionBuild): {
  key: string;
  wallet: string;
  market: string;
  window: string;
  text: string;
  maker: string;
} {
  const fmt = (s: number) =>
    new Date(s * 1000).toISOString().slice(5, 16).replace("T", " ");
  return {
    key: `${b.wallet}:${b.conditionId}:${b.outcomeIndex}:${b.at}`,
    wallet: `${b.wallet.slice(0, 6)}…${b.wallet.slice(-4)}`,
    market: `${b.title || b.conditionId}${b.outcome ? ` · ${b.outcome}` : ""}`,
    window: `${fmt(b.prevAt)} → ${fmt(b.at)} UTC`,
    text: `成本增加 ${usd(b.dCost)}，其中看得到的吃单 ${usd(b.takerUsd)}`,
    maker: b.makerUsd > 0 ? usd(b.makerUsd) : "—",
  };
}
