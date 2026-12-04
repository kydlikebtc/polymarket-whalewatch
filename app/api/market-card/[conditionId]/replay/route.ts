import {
  CONDITION_ID_RE,
  gateContract,
} from "../../../../../lib/contractAccess";
import { toMarketReplay, VIEW_NOTICE } from "../../../../../lib/contractViews";
import { openDb } from "../../../../../lib/db";
import {
  DEFAULT_MARKER_MODE,
  parseMarkersParam,
} from "../../../../../lib/markerModeRules";
import {
  buildMarketReplay,
  limitsForView,
  type ReplayView,
} from "../../../../../lib/replayService";
import type { MarketReplayResponse } from "../../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场深度卡的「复盘」子段(2026-11-03,docs/api-access.md §19)。按需查询:
// 价格曲线 + 本站在这个市场上发过的告警 + (近 7 天视图)大额成交。取数、缓存与
// 降级规则与站内市场卡共用 lib/replayService —— 三个上游缓存各只有一份。
//
// 与深度卡同一道门:范围 `market`、realtime 专属;限流按 key 计主体预算,按要的
// 视图收 cost(全程 2、近 7 天 6),全站上限与站内共用(路由名 market-replay)。
// view 非法静默回落默认(近 7 天,有的话),实际给的是哪种看响应里的 view。
//
// markers[] 是本站告警的**视图**(画在图上的点),不是事件:没有 id、不推送,
// 与 §9 视图同一条纪律,不受事件范围约束。
//
// markers=fill|order(拆单聚合 S19,2026-12-04):不带是逐笔,响应和加这个参数之前逐字节相同;
// order 时大额和聪明钱的告警一张合单一个标记,每个标记多出 fills、durationSec、orderId 三项。
// 非法值和 view 一样静默回落默认。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  if (!CONDITION_ID_RE.test(String(raw ?? ""))) {
    return Response.json({ error: "invalid conditionId" }, { status: 400 });
  }
  const conditionId = String(raw).toLowerCase();
  const url = new URL(req.url);
  const viewRaw = url.searchParams.get("view");
  const asked: ReplayView | null =
    viewRaw === "7d" || viewRaw === "full" ? viewRaw : null;
  // 参数名写成字面量:OpenAPI 的用例从路由源码里认读了哪些查询参数,和文档逐个核对。
  const markers =
    parseMarkersParam(url.searchParams.get("markers")) ?? DEFAULT_MARKER_MODE;
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const gate = gateContract(req, db, {
        what: "market replay",
        scope: "market",
        rateLimit: { route: "market-replay", limits: limitsForView(asked) },
      });
      if (!gate.ok) return gate.response;
      const nowSec = Math.floor(Date.now() / 1000);
      let out;
      try {
        out = await buildMarketReplay(db, conditionId, asked, nowSec, markers);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.warn("[/api/market-card/replay] upstream failed:", message);
        return Response.json(
          { error: `upstream fetch failed — retry shortly (${message})` },
          { status: 502 },
        );
      }
      if (!out.ok) {
        return Response.json({ error: out.error }, { status: out.status });
      }
      return Response.json({
        updatedAt: nowSec,
        ...toMarketReplay(out.body),
        // 缺了一部分(1 分钟曲线退回了全程,或缺了大额成交):稍后重试能拿全。
        degraded: out.degraded,
        notice: VIEW_NOTICE,
      } satisfies MarketReplayResponse);
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market-card/replay] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
