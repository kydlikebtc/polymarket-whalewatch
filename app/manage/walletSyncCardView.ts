import type {
  WalletSyncCard,
  WalletSyncPairRow,
} from "../../lib/orders/walletSync";
import { count } from "./orderCalibrationView";

// 「合单校准」分区「多钱包同步」卡片的纯展示逻辑（拆单聚合 S34，P32；和渲染分开，才测得动）。

const short = (w: string): string => `${w.slice(0, 6)}…${w.slice(-4)}`;

/** 表头上的口径一行。 */
export function walletSyncLedger(r: WalletSyncCard): string {
  const through = r.through
    ? `处理到 ${new Date(r.through * 1000).toISOString().slice(5, 16).replace("T", " ")} UTC`
    : "还没跑过";
  return `近 ${r.rules.cardDays} 天（${r.sinceDay} 起）· 同步过的钱包对 ${count(r.pairs)} 对、${count(r.syncs)} 次 · 同步 ≥ ${r.rules.minSyncs} 次且涉及 ≥ ${r.rules.minMarkets} 个市场的 ${count(r.shown)} 对 · ${through}`;
}

export function walletSyncEmptyText(r: WalletSyncCard): string {
  return r.pairs === 0
    ? `近 ${r.rules.cardDays} 天没有同步出手的钱包对。`
    : `近 ${r.rules.cardDays} 天没有同步 ≥ ${r.rules.minSyncs} 次、涉及 ≥ ${r.rules.minMarkets} 个市场的钱包对。`;
}

/** 卡片下面的口径和免责一行。 */
export function walletSyncRuleNote(r: WalletSyncCard): string {
  return `同一代币、同一方向，两个钱包相隔不超过 ${r.rules.maxGapSec} 秒、金额相差不超过 ${Math.round(r.rules.maxUsdDiff * 100)}% 的两笔记一次；做市商不算。只看共识窗口里 $2,000 以上的成交。同时出手的钱包对，可能是同一人，也可能是跟单或巧合，这里不下结论。`;
}

/** 一对一行。 */
export function walletSyncRow(r: WalletSyncPairRow): {
  key: string;
  a: string;
  b: string;
  syncs: string;
  markets: string;
  usd: string;
} {
  return {
    key: `${r.walletA}:${r.walletB}`,
    a: `${short(r.walletA)}${r.smartA ? " · 池" : ""}`,
    b: `${short(r.walletB)}${r.smartB ? " · 池" : ""}`,
    syncs: count(r.syncs),
    markets: count(r.markets),
    usd: `$${count(Math.round(r.usd))}`,
  };
}
