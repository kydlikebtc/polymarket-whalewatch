import { gateData, limitData } from "../../../../lib/contractAccess";
import type { DataWhalesResponse } from "../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import { readDataWhales } from "../../../../lib/dataApi";
import {
  DATA_WHALES_DEFAULT_LIMIT,
  DATA_WHALES_MAX_LIMIT,
  parseLimit,
} from "../../../../lib/dataApiRules";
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

// 数据接口 · 鲸鱼排行(Coinglass 方向第四期 G30,docs/api-access.md §23)。/whales 读的同一份
// (lib/whalesBoard.ts):聪明钱池里的钱包和四张官方盈利榜,换成具名字段,评分只给档位
// (§14)。零上游;此刻的快照,各档一样,key 可带可不带,只是限流不同。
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
      DATA_WHALES_DEFAULT_LIMIT,
      DATA_WHALES_MAX_LIMIT,
    );
    if (!limit.ok) return dataError(limit.status, limit.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const plan = gate.caller.plan;
    const packed = cache(`${plan}:${limit.value}`, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        ...readDataWhales(db!, nowSec, { limit: limit.value }),
        limit: limit.value,
        notice: VIEW_NOTICE,
      } satisfies DataWhalesResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/whales", e);
  } finally {
    db?.close();
  }
}
