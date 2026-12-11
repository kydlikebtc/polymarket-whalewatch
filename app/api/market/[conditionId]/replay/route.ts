import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import {
  MARKERS_PARAM,
  parseMarkersParam,
} from "../../../../../lib/markerModeRules";
import {
  buildMarketReplay,
  limitsForView,
  type ReplayView,
} from "../../../../../lib/replayService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 时光机 · 市场复盘(2026-08-28 八件套)。**只在用户点「加载复盘」时**拉取
// (市场卡自身零上游的纪律不被稀释)。标记与区间是纯本地读(lib/marketReplay)。
//
// 两种视图(2026-11-03),?view= 选,不带参数 = 近 7 天(有的话);取数、缓存与
// 降级规则在 lib/replayService(与对外的 /api/market-card/[cid]/replay 共用)。
// 两种都只用于展示。告警成绩按 lib/priceHistory 的取点规矩另取(2026-12-11 起也走 v2)。
//
// ?markers=fill|order:标记逐笔画(默认,和改动之前逐字节相同)还是一张合单一个(拆单聚合 S19,
// lib/markerModeRules.ts);认不出的答 400。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "");
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  const search = new URL(req.url).searchParams;
  const asked = search.get("view");
  if (asked != null && asked !== "7d" && asked !== "full") {
    return Response.json({ error: "bad view" }, { status: 400 });
  }
  const markers = parseMarkersParam(search.get(MARKERS_PARAM));
  if (markers == null) {
    return Response.json({ error: "bad markers" }, { status: 400 });
  }
  const limits = limitsForView(asked as ReplayView | null);
  // guard 前置需要 db(subjectFor 要查 sessions 表定身份),所以 openDb 与
  // guardExpensive/subjectFor 都挪进了这个 try —— 与 /api/wallet-stats 同一
  // 处修复(2026-09-17 最终评审 F4):此前 db 提到 try 外、外层只剩 finally
  // 没有 catch,openDb 或 subjectFor 任一环抛错都会漏成框架 500,而不是这条
  // 路由自己的降级封套。
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-replay",
        limits,
        {},
        undefined,
        subjectFor(req, db, limits),
      );
      if (limited) return limited;
      const out = await buildMarketReplay(
        db,
        conditionId,
        asked as ReplayView | null,
        Math.floor(Date.now() / 1000),
        markers,
      );
      if (!out.ok) {
        return Response.json({ error: out.error }, { status: out.status });
      }
      // 降级的那份(缺了空心圈,或近 7 天没取到才退回全程)别让浏览器存着:
      // 下次点要能重新拉。
      const cacheControl = out.degraded
        ? "no-store"
        : out.body.view === "7d"
          ? "public, max-age=60"
          : "public, max-age=300";
      return Response.json(out.body, {
        headers: { "Cache-Control": cacheControl },
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/replay] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
