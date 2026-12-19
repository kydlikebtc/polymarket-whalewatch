import { gateData, limitData } from "../../../../lib/contractAccess";
import type { DataRewardsResponse } from "../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import {
  DATA_REWARDS_DEFAULT_LIMIT,
  DATA_REWARDS_MAX_LIMIT,
  DATA_REWARDS_MAX_RATE,
  parseAmount,
  parseLimit,
} from "../../../../lib/dataApiRules";
import { readDataRewards } from "../../../../lib/dataRewards";
import {
  dataCache,
  dataError,
  dataFailure,
  dataResponse,
} from "../../../../lib/dataRoute";
import { openDb } from "../../../../lib/db";
import { packJson } from "../../../../lib/packedJson";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 数据接口 · 流动性奖励列表（Z10，docs/api-access.md §28）。奖励循环每 30 分钟存下的 rewards_latest（/rewards 读的
// 同一份），换成具名字段，零上游。此刻的快照，各档一样：key 可带可不带，只是限流不同。
// 每一种 limit × minRatePerDay 的结果打包缓存 60 秒，一共不超过 4 MB。
const cache = dataCache(4);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateData(req, db);
    if (!gate.ok) return gate.response;
    const limit = parseLimit(
      searchParams.get("limit"),
      DATA_REWARDS_DEFAULT_LIMIT,
      DATA_REWARDS_MAX_LIMIT,
    );
    if (!limit.ok) return dataError(limit.status, limit.error);
    const min = parseAmount(
      searchParams.get("minRatePerDay"),
      "minRatePerDay",
      0,
      DATA_REWARDS_MAX_RATE,
    );
    if (!min.ok) return dataError(min.status, min.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const plan = gate.caller.plan;
    const packed = cache(`${plan}:${limit.value}:${min.value}`, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        ...readDataRewards(db!, nowSec, {
          limit: limit.value,
          minRatePerDay: min.value,
        }),
        limit: limit.value,
        notice: VIEW_NOTICE,
      } satisfies DataRewardsResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/rewards", e);
  } finally {
    db?.close();
  }
}
