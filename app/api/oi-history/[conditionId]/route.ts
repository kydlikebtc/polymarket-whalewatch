import { CONDITION_ID_RE, gateContract } from "../../../../lib/contractAccess";
import { toOiHistory, VIEW_NOTICE } from "../../../../lib/contractViews";
import { openDb } from "../../../../lib/db";
import { buildOiHistory } from "../../../../lib/oiHistory";
import {
  OI_FLAT_PCT,
  OI_HISTORY_MAX_DAYS,
  OI_HISTORY_RANGES,
  OI_MIN_CHANGE_USD,
  OI_MIN_VOLUME_USD,
  OI_SET_DAYS,
  OI_WINDOW_MAX_HOURS,
  OI_WINDOW_MIN_HOURS,
} from "../../../../lib/oiRules";
import { OI_KEEP_DAYS, OI_MAX_MARKETS } from "../../../../lib/oiSnapshot";
import type { OiHistoryResponse } from "../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外的未平仓量走势(第二轮 U5,2026-11-04,docs/api-access.md §21)。市场卡第 04
// 段背后的数据:引擎每天 UTC 0 点后拍的 market_oi 快照(留 35 天)叠上市场日聚合,
// 一个市场近 30 天的读数、逐日增减和 7 / 14 / 30 天三档汇总。**零上游**,所以与
// §18、§20 的读物同一条规则:带 key、realtime 专属、不需要范围、不限流
// (lib/contractAccess 文件头)。虽然是按市场点名查,但不现打上游,不归 §19。

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  if (!CONDITION_ID_RE.test(String(raw ?? ""))) {
    return Response.json({ error: "invalid conditionId" }, { status: 400 });
  }
  const conditionId = String(raw).toLowerCase();
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateContract(req, db, { what: "the open-interest history" });
    if (!gate.ok) return gate.response;
    const nowSec = Math.floor(Date.now() / 1000);
    return Response.json({
      updatedAt: nowSec,
      ...toOiHistory(buildOiHistory(db, conditionId, { nowSec })),
      rules: {
        keepDays: OI_KEEP_DAYS,
        maxDays: OI_HISTORY_MAX_DAYS,
        ranges: [...OI_HISTORY_RANGES],
        setDays: OI_SET_DAYS,
        maxMarkets: OI_MAX_MARKETS,
        flatPct: OI_FLAT_PCT,
        flatUsd: OI_MIN_CHANGE_USD,
        minVolumeUsd: OI_MIN_VOLUME_USD,
        windowMinHours: OI_WINDOW_MIN_HOURS,
        windowMaxHours: OI_WINDOW_MAX_HOURS,
      },
      notice: VIEW_NOTICE,
    } satisfies OiHistoryResponse);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/oi-history] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
