import {
  CONDITION_ID_RE,
  gateContract,
} from "../../../../../lib/contractAccess";
import type { MarketPretradeResponse } from "../../../../../lib/contractResponses";
import {
  toMarketPretrade,
  VIEW_NOTICE,
} from "../../../../../lib/contractViews";
import { openDb } from "../../../../../lib/db";
import { PRETRADE_LIMITS } from "../../../../../lib/marketPretrade";
import { buildMarketPretrade } from "../../../../../lib/pretradeService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场深度卡的「筹码」子段(T11,2026-12-17,docs/api-access.md §19)。一次给齐下单前的
// 六个读数:本地四样(聪明钱两边、鲸鱼 24 小时净买入、到期年化)+ 上游两样(持有人名单
// → 前十大占比与水下占比,第一个结果的盘口 → 上下 2¢ 深度)。上游两样走和网页共用的缓存;
// 哪一样没读到只空那一格(unavailable 写原因),整个响应照常 200。
//
// 与深度卡同一道门:范围 `market`、realtime 专属;按 key 计主体预算,全站上限与站内共用
// (路由名 market-pretrade)。和 Kalshi 的价差不在这里(和 /compare 的约定一致)。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  if (!CONDITION_ID_RE.test(String(raw ?? ""))) {
    return Response.json({ error: "invalid conditionId" }, { status: 400 });
  }
  const conditionId = String(raw).toLowerCase();
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const gate = gateContract(req, db, {
        what: "market pretrade",
        scope: "market",
        rateLimit: { route: "market-pretrade", limits: PRETRADE_LIMITS },
      });
      if (!gate.ok) return gate.response;
      const nowSec = Math.floor(Date.now() / 1000);
      const result = await buildMarketPretrade(db, conditionId, {
        live: true,
        nowSec,
      });
      if ("error" in result) {
        return Response.json(
          { error: result.error },
          { status: result.status },
        );
      }
      return Response.json({
        updatedAt: nowSec,
        ...toMarketPretrade(result),
        notice: VIEW_NOTICE,
      } satisfies MarketPretradeResponse);
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market-card/pretrade] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
