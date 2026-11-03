import type { DB } from "./db";
import { getMarketMeta } from "./gamma";
import {
  composeMarketHolders,
  fetchMarketHolders,
  fetchOpenInterest,
  type MarketHoldersView,
  type RawHolderGroup,
} from "./marketHolders";
import { createPromiseCache } from "./promiseCache";
import { getAllSmartTags } from "./smartWallets";

// 市场持仓透视的取数与组装(2026-11-03)。站内 /api/market/[cid]/holders 与对外
// /api/market-card/[cid]/holders 共用这一份:一次查看 = /v2/holders 与 /v2/oi
// 各 1 次,2 分钟缓存按市场去重,两条路由看同一个市场不会各打一遍上游。
//
// 单独成文件而不放进 lib/marketHolders:路由测试 mock 的是 marketHolders 的两个
// fetch 导出,同一模块内部的调用绕得过 mock,从这里 import 才走得到。

const CACHE_TTL_MS = 120_000;

/**
 * 限流档,与复盘同档:每次查看按 2 个上游请求计。站内路由按访客、对外路由按
 * key 计主体预算,全站上限(guardExpensive 的路由名 market-holders)两边共用。
 */
export const HOLDERS_LIMITS = { perIp: 30, global: 120, cost: 2 };

export interface HoldersSnapshot {
  groups: RawHolderGroup[];
  openInterestUsd: number | null;
  fetchedAt: number;
}

const snapshotCache = createPromiseCache<HoldersSnapshot>(CACHE_TTL_MS);

/** 上游部分(持有人名单 + 未平仓量),按市场缓存 2 分钟。cid 须已小写。 */
export function getHoldersSnapshot(
  conditionId: string,
): Promise<HoldersSnapshot> {
  return snapshotCache(conditionId, async () => {
    const [groups, openInterestUsd] = await Promise.all([
      fetchMarketHolders(conditionId),
      fetchOpenInterest(conditionId),
    ]);
    return {
      groups,
      openInterestUsd,
      fetchedAt: Math.floor(Date.now() / 1000),
    };
  });
}

export interface HoldersResult extends MarketHoldersView {
  closed: boolean;
  fetchedAt: number;
}

/**
 * 一次查看:上游快照 + 聪明钱打标与结果名(纯本地读:smart_wallets /
 * market_meta;gamma 元信息未命中时 getMarketMeta 会补抓一次)。
 */
export async function buildMarketHolders(
  db: DB,
  conditionId: string,
): Promise<HoldersResult> {
  const snap = await getHoldersSnapshot(conditionId);
  const meta = (await getMarketMeta(db, [conditionId]))[conditionId];
  const view = composeMarketHolders(
    conditionId,
    snap.groups,
    getAllSmartTags(db),
    meta ?? null,
    snap.openInterestUsd,
  );
  return { ...view, closed: meta?.closed === true, fetchedAt: snap.fetchedAt };
}
