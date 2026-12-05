import type { ProbeCard, ProbeRow } from "../../lib/orders/probes";
import { count } from "./orderCalibrationView";

// 「合单校准」分区「试单雷达」卡片的纯展示逻辑（拆单聚合 S33，P31；和渲染分开，才测得动）。

const usd = (n: number): string => `$${count(Math.round(n))}`;

/** 秒数写成「39 秒」「2 分 05 秒」。 */
export function leadText(sec: number): string {
  const s = Math.round(sec);
  if (s < 60) return `${s} 秒`;
  return `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, "0")} 秒`;
}

export const isEmptyProbeCard = (r: ProbeCard): boolean => r.orders === 0;

export function probeEmptyText(r: ProbeCard): string {
  return `近 ${r.rules.cardDays} 天的 ${count(r.roots)} 张首发合单之前都没有读到试单。`;
}

/** 表头上的口径一行。 */
export function probeLedger(r: ProbeCard): string {
  const day = new Date(r.since * 1000).toISOString().slice(0, 10);
  const share =
    r.roots > 0 ? `${((r.orders / r.roots) * 100).toFixed(1)}%` : "—";
  const lead = r.lead
    ? `提前 中位 ${leadText(r.lead.median)}（${leadText(r.lead.p25)} – ${leadText(r.lead.p75)}）`
    : "提前 —";
  return `近 ${r.rules.cardDays} 天（${day} 起）· 试单 ${count(r.fills)} 笔 · 有试单的合单 ${count(r.orders)} / ${count(r.roots)} 张首发（${share}）· ${lead}`;
}

/** 卡片下面的口径和偏差说明。 */
export function probeBiasNote(r: ProbeCard): string {
  return `试单：同一钱包、同一代币、同一方向，在首发合单首笔之前 ${Math.round(r.rules.lookbackSec / 60)} 分钟以内、低于 ${usd(r.rules.maxUsd)} 的吃单；只看聪明钱池、近 ${r.rules.untouchedDays} 天没碰过这个市场的。只在合单触发时往前读，所以只看得到后面跟了大单的试单，试了没跟的看不到；分母是全部首发，不只是符合条件的。`;
}

/** 一张有试单的合单一行。 */
export function probeRow(r: ProbeRow): {
  key: string;
  wallet: string;
  market: string;
  when: string;
  probes: string;
  lead: string;
  order: string;
} {
  return {
    key: String(r.orderId),
    wallet: `${r.wallet.slice(0, 6)}…${r.wallet.slice(-4)}`,
    market: `${r.title || r.conditionId}${r.outcome ? ` · ${r.outcome}` : ""}`,
    when: `${new Date(r.firstTs * 1000).toISOString().slice(5, 16).replace("T", " ")} UTC`,
    probes: `${r.probes} 笔 ${usd(r.probeUsd)}`,
    lead: leadText(r.leadSec),
    order: usd(r.orderUsd),
  };
}
