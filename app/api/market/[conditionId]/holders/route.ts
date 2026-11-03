import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import { getMarketMeta } from "../../../../../lib/gamma";
import {
  composeMarketHolders,
  fetchMarketHolders,
  fetchOpenInterest,
  type RawHolderGroup,
} from "../../../../../lib/marketHolders";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import { getAllSmartTags } from "../../../../../lib/smartWallets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场持仓透视(2026-11-03)。与 01 复盘同一条纪律:**只在用户点「拉一次持有人」
// 时**才打上游,市场卡自身仍是零上游。一次查看 = /v2/holders 与 /v2/oi 各 1 次,
// 并发发出;2 分钟 promise 缓存按市场去重(持仓会动,不能像已结算曲线那样缓存
// 10 分钟)。聪明钱打标与结果名是纯本地读(smart_wallets / market_meta)。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
// 与复盘同档:每次未命中缓存的查看是 2 个上游请求。
const LIMITS = { perIp: 30, global: 120, cost: 2 };
const CACHE_TTL_MS = 120_000;
const snapshotCache = createPromiseCache<{
  groups: RawHolderGroup[];
  openInterestUsd: number | null;
  fetchedAt: number;
}>(CACHE_TTL_MS);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "").toLowerCase();
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  // openDb 与 guard 都在 try 里:任一环抛错都走本路由自己的 500 封套
  // (与复盘路由同一处修复)。
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-holders",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const snap = await snapshotCache(conditionId, async () => {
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
      const meta = (await getMarketMeta(db, [conditionId]))[conditionId];
      const view = composeMarketHolders(
        conditionId,
        snap.groups,
        getAllSmartTags(db),
        meta ?? null,
        snap.openInterestUsd,
      );
      return Response.json(
        {
          ...view,
          closed: meta?.closed === true,
          fetchedAt: snap.fetchedAt,
        },
        { headers: { "Cache-Control": "public, max-age=60" } },
      );
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/holders] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
