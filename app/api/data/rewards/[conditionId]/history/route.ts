import {
  CONDITION_ID_RE,
  gateData,
  limitData,
} from "../../../../../../lib/contractAccess";
import type { DataRewardHistoryResponse } from "../../../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../../../lib/contractViews";
import {
  DATA_REWARDS_INTERVALS,
  DATA_REWARDS_KEEP_DAYS,
  parseHistoryParams,
} from "../../../../../../lib/dataApiRules";
import { readRewardHistory } from "../../../../../../lib/dataRewards";
import {
  dataCache,
  dataError,
  dataFailure,
  dataResponse,
} from "../../../../../../lib/dataRoute";
import { openDb } from "../../../../../../lib/db";
import { packJson } from "../../../../../../lib/packedJson";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 数据接口 · 一个市场每天的流动性奖励（Z10，docs/api-access.md §28）。rewards_day 里每个 UTC 日最后一次读到的
// 每天奖励、最大价差、最小份数，零上游，只给过完的日子。只有日线；深度按档给（不带 key 7 天、付费 90 天、
// dev 全部，表只留 400 天）。这个市场本站从来没记到过奖励不是错误：回 200、points 为空。
const cache = dataCache(4);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  if (!CONDITION_ID_RE.test(String(raw ?? ""))) {
    return dataError(400, "invalid conditionId");
  }
  const conditionId = String(raw).toLowerCase();
  const { searchParams } = new URL(req.url);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateData(req, db);
    if (!gate.ok) return gate.response;
    const plan = gate.caller.plan;
    const hp = parseHistoryParams(
      {
        interval: searchParams.get("interval"),
        days: searchParams.get("days"),
      },
      plan,
      DATA_REWARDS_INTERVALS,
    );
    if (!hp.ok) return dataError(hp.status, hp.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const maxDays = Math.min(hp.value.maxDays, DATA_REWARDS_KEEP_DAYS);
    const days = Math.min(hp.value.days, maxDays);
    const packed = cache(`${plan}:${conditionId}:${days}`, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        interval: hp.value.interval,
        days,
        maxDays,
        ...readRewardHistory(db!, conditionId, { days, nowSec }),
        notice: VIEW_NOTICE,
      } satisfies DataRewardHistoryResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/rewards/history", e);
  } finally {
    db?.close();
  }
}
