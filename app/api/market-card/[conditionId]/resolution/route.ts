import {
  CONDITION_ID_RE,
  gateContract,
} from "../../../../../lib/contractAccess";
import {
  toMarketResolution,
  VIEW_NOTICE,
} from "../../../../../lib/contractViews";
import { openDb } from "../../../../../lib/db";
import {
  getResolutions,
  RESOLUTION_LIMITS,
} from "../../../../../lib/resolutions";
import { readCachedMarketBits } from "../../../../../lib/settlementRadar";
import type { MarketResolutionResponse } from "../../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场深度卡的「结算进度」子段(2026-11-03,docs/api-access.md §19)。按需查询:
// 一次 = 1 个 /v2/resolutions 请求,进程内缓存与站内市场卡、/record 的结算雷达
// 共用(lib/resolutions,按阶段 10 / 5 / 1 分钟)。
//
// 与深度卡同一道门:范围 `market`、realtime 专属;限流按 key 计主体预算,全站
// 上限与站内同一条路由共用(路由名 market-resolution)。结果名只读本地
// market_meta 缓存(不为它打 gamma),缓存里没有就是 null。
//
// **只展示,不改本站的结算判定**:战绩与仓位的结算仍只认 gamma。这里读到
// 「已结算」也不意味着 /api/signals 的 settled[] 会立刻出现这一条。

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
    let outcomes: string[] | null;
    try {
      const gate = gateContract(req, db, {
        what: "market resolution",
        scope: "market",
        rateLimit: { route: "market-resolution", limits: RESOLUTION_LIMITS },
      });
      if (!gate.ok) return gate.response;
      outcomes =
        readCachedMarketBits(db, [conditionId]).get(conditionId)?.outcomes ??
        null;
    } finally {
      db.close();
    }
    const { states, failed } = await getResolutions([conditionId], {
      concurrency: 1,
    });
    if (failed.length > 0) {
      return Response.json(
        { error: "upstream resolution lookup failed — retry shortly" },
        { status: 502 },
      );
    }
    const state = states.get(conditionId) ?? null;
    return Response.json({
      updatedAt: Math.floor(Date.now() / 1000),
      conditionId,
      // null = 上游没有这个市场的结算记录(多半还没走到结算这一步)。
      resolution: state ? toMarketResolution(state, outcomes) : null,
      notice: VIEW_NOTICE,
    } satisfies MarketResolutionResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market-card/resolution] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
