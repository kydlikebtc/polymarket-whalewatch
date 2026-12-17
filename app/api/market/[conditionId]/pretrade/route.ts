import { guardExpensive } from "../../../../../lib/apiGuard";
import { subjectFor } from "../../../../../lib/actorGuard";
import { openDb } from "../../../../../lib/db";
import {
  PRETRADE_LIMITS,
  readKalshiGap,
  readLatestRow,
  type SitePretradeResponse,
} from "../../../../../lib/marketPretrade";
import { buildMarketPretrade } from "../../../../../lib/pretradeService";
import { readPublicSettleRisk } from "../../../../../lib/settleRisk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡最上面的筹码条(T11,2026-12-17)。默认只给本地读数(聪明钱两边、鲸鱼 24 小时净买入、
// 到期年化、和 Kalshi 的价差;结算风险分开关开着时加上它),零上游;带 live=1(点「读持有人和盘口」)才读持有人名单和
// 第一个结果的盘口,按访客限流,全站上限与对外的 /api/market-card/[cid]/pretrade 共用
// (路由名 market-pretrade)。取数在 lib/pretradeService.ts。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "").toLowerCase();
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  const live = new URL(req.url).searchParams.get("live") === "1";
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      if (live) {
        const limited = guardExpensive(
          req,
          "market-pretrade",
          PRETRADE_LIMITS,
          {},
          undefined,
          subjectFor(req, db, PRETRADE_LIMITS),
        );
        if (limited) return limited;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const result = await buildMarketPretrade(db, conditionId, {
        live,
        nowSec,
      });
      if ("error" in result) {
        return Response.json(
          { error: result.error },
          { status: result.status },
        );
      }
      // 和 Kalshi 的价差只在站内(和 /compare 一样,不进对外接口)。
      const kalshi = result.closed
        ? []
        : readKalshiGap(
            db,
            conditionId,
            readLatestRow(db, conditionId),
            nowSec,
          );
      // 结算风险分(T12)只在公开开关开着时带;关着时连字段都没有。
      const risk = result.closed ? null : readPublicSettleRisk(db, conditionId);
      return Response.json(
        {
          ...result,
          kalshi,
          ...(risk
            ? {
                settleRisk: {
                  tier: risk.tier,
                  score: risk.score,
                  factors: risk.reasons.map((x) => ({
                    factor: x.factor,
                    points: x.points,
                  })),
                  computedAt: risk.computedAt,
                },
              }
            : {}),
          live,
          readAt: nowSec,
        } satisfies SitePretradeResponse,
        {
          headers: {
            "Cache-Control": live ? "public, max-age=15" : "public, max-age=30",
          },
        },
      );
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/pretrade] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
