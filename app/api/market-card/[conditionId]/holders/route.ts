import {
  CONDITION_ID_RE,
  gateContract,
} from "../../../../../lib/contractAccess";
import { toMarketHolders, VIEW_NOTICE } from "../../../../../lib/contractViews";
import { openDb } from "../../../../../lib/db";
import {
  buildMarketHolders,
  HOLDERS_LIMITS,
} from "../../../../../lib/holdersService";
import type { MarketHoldersResponse } from "../../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场深度卡的「持仓透视」子段(2026-11-03,docs/api-access.md §19)。按需查询:
// 一次 = /v2/holders 与 /v2/oi 各 1 次,2 分钟缓存按市场去重,与站内市场卡共用
// (lib/holdersService)—— 订阅方和网页看同一个市场,上游只打一遍。
//
// 与深度卡同一道门:范围 `market`、realtime 专属;限流按 key 计主体预算,全站
// 上限与站内共用(路由名 market-holders)。聪明钱打标的原始评分换成分档
// (lib/contractViews)。取数失败回 502(稍后重试),与内部异常的 500 分开。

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
        what: "market holders",
        scope: "market",
        rateLimit: { route: "market-holders", limits: HOLDERS_LIMITS },
      });
      if (!gate.ok) return gate.response;
      let result;
      try {
        result = await buildMarketHolders(db, conditionId);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.warn("[/api/market-card/holders] upstream failed:", message);
        return Response.json(
          { error: `upstream fetch failed — retry shortly (${message})` },
          { status: 502 },
        );
      }
      return Response.json({
        updatedAt: Math.floor(Date.now() / 1000),
        ...toMarketHolders(result),
        notice: VIEW_NOTICE,
      } satisfies MarketHoldersResponse);
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market-card/holders] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
