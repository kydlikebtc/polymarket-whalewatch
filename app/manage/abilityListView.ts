import { pointsText } from "../../lib/abilityGate";
import type {
  AbilityReport,
  AbilitySide,
  AbilityWalletRow,
} from "../../lib/abilityList";
import { count, money } from "./orderCalibrationView";
import { agoText } from "./shared";

// 「能力名单」卡的纯展示逻辑（R6；和渲染分开，才测得动）。

export const shortWallet = (w: string): string =>
  `${w.slice(0, 6)}…${w.slice(-4)}`;

/** 表头上的一行：测了多少、名单多大、上次什么时候跑的。 */
export function abilityLedger(r: AbilityReport): string {
  const run = r.lastRun
    ? `上次检验 ${agoText(r.lastRun.at)}`
    : "还没开始检验（引擎启动后几分钟开始）";
  return (
    `候选 ${count(r.candidates)} 个钱包，测过 ${count(r.tested)} 个：` +
    `够 ${r.rules.minEvents} 个事件的 ${count(r.status.ok)} 个，事件太少 ${count(r.status.thin)} 个，` +
    `自动化账户 ${count(r.status.busy)} 个，没读到 ${count(r.status.error)} 个 · ` +
    `名单上 ${count(r.listed)} 个，其中 ${count(r.overlap)} 个也在现在的池子里 · ${run}`
  );
}

export interface SideRow {
  key: "ability" | "pool";
  label: string;
  bets: string;
  events: string;
  won: string;
  excess: string;
  range: string;
}

export function sideRow(
  key: SideRow["key"],
  label: string,
  s: AbilitySide,
): SideRow {
  const e = s.excess;
  return {
    key,
    label,
    bets: `${count(s.bets)} 注，已结算 ${count(e.n)}`,
    events: count(e.markets),
    won: e.n === 0 ? "—" : `${s.won.toFixed(0)} / ${s.expected.toFixed(1)}`,
    excess: pointsText(e.ret),
    range:
      e.lo == null || e.hi == null
        ? "—"
        : `${pointsText(e.lo).replace(" 个百分点", "")} 到 ${pointsText(e.hi)}`,
  };
}

export function pText(p: number): string {
  return p < 0.001 ? "不到 0.1%" : `${(p * 100).toFixed(1)}%`;
}

export function walletRow(r: AbilityWalletRow): {
  wallet: string;
  text: string;
  pool: string;
  events: string;
  pnl: string;
  roi: string;
  p: string;
} {
  return {
    wallet: r.wallet,
    text: shortWallet(r.wallet),
    pool: r.inPool ? "在" : "不在",
    events: count(r.events),
    pnl: money(Math.round(r.pnl)),
    roi: r.cost > 0 ? `${((r.pnl / r.cost) * 100).toFixed(1)}%` : "—",
    p: pText(r.p),
  };
}

export function abilityRuleNote(r: AbilityReport): string {
  return (
    `检验办法：读钱包近一年的持仓，把每个事件的盈亏随机取正或取负、再按买入价重抽输赢，各重复一万次，` +
    `真实盈亏要两边都明显高于随机。同时测了很多钱包，所以名单按错误率控制：混进来的运气账户平均不超过 ` +
    `${Math.round(r.rules.fdr * 100)}%。近 ${r.rules.activeDays} 天没出手的不留。并排成绩看两份名单上的钱包` +
    `每个结果的第一笔 $${count(r.rules.floorUsd)} 以上、价格在 ${Math.round(r.rules.priceMin * 100)}¢ 到 ` +
    `${Math.round(r.rules.priceMax * 100)}¢ 的买入，「多赢」是结算价减买入价的平均。`
  );
}
