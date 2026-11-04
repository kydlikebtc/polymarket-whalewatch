import { createPromiseCache } from "./promiseCache";
import {
  composeWalletPnl,
  fetchPnlHistory,
  fetchProfileStats,
  type WalletPnlView,
} from "./walletPnl";

// 钱包盈亏拆解的取数与缓存(2026-11-03)。站内 /api/wallet/[address]/pnl 与对外
// /api/wallet-card/[address]/pnl 共用这一份:一次查看 = /v2/user-pnl(全历史
// 日线)+ /v2/user-stats,按钱包缓存 10 分钟,两条路由看同一个钱包只打一遍上游。
// 地址是公开可枚举的键,缓存设上限。
//
// 单独成文件而不放进 lib/walletPnl:路由测试 mock 的是 walletPnl 的两个 fetch
// 导出,同一模块内部的调用绕得过 mock,从这里 import 才走得到。

const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 300;

/**
 * 限流档:每次查看按 2 个上游请求计,与持仓透视同档。站内按访客、对外按 key 计
 * 主体预算,全站上限(guardExpensive 的路由名 wallet-pnl)两边共用。
 */
export const WALLET_PNL_LIMITS = { perIp: 30, global: 120, cost: 2 };

export type WalletPnlResult = WalletPnlView & { fetchedAt: number };

const viewCache = createPromiseCache<WalletPnlResult>(CACHE_TTL_MS, CACHE_MAX);

/** address 须已小写。概况取不到只空着那一行,曲线取不到整段抛错。 */
export function getWalletPnlView(address: string): Promise<WalletPnlResult> {
  return viewCache(address, async () => {
    const [history, profile] = await Promise.all([
      fetchPnlHistory(address),
      fetchProfileStats(address).catch((e) => {
        console.warn("[wallet pnl] user-stats failed:", e);
        return null;
      }),
    ]);
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      ...composeWalletPnl(
        address,
        history.points,
        profile,
        nowSec,
        history.skipped,
      ),
      fetchedAt: nowSec,
    };
  });
}
