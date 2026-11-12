import { gateData, limitData } from "../../../../lib/contractAccess";
import type { DataMarketsResponse } from "../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import {
  readDataBoard,
  sliceDataBoard,
  type DataMarkets,
} from "../../../../lib/dataApi";
import {
  DATA_CACHE_SEC,
  DATA_MARKETS_DEFAULT_LIMIT,
  DATA_MARKETS_MAX_LIMIT,
  parseCategory,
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

// 数据接口 · 总表(Coinglass 方向第四期 G30,docs/api-access.md §23)。行情快照最新一轮的
// 市场(/markets 读的同一份,lib/marketsBoard.ts),换成具名字段,零上游。此刻的快照网站
// 上本来就公开,所以各档一样:key 可带可不带,只是限流不同(lib/contractAccess 的
// gateData)。
//
// 整张表 60 秒算一次(快照 5 分钟才换一轮),再按 category、limit 切;切好的每一种组合
// 打包缓存 60 秒,一共不超过 4 MB。
let board: { at: number; value: DataMarkets } | null = null;
const cache = dataCache(4);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateData(req, db);
    if (!gate.ok) return gate.response;
    const category = parseCategory(searchParams.get("category"));
    if (!category.ok) return dataError(category.status, category.error);
    const limit = parseLimit(
      searchParams.get("limit"),
      DATA_MARKETS_DEFAULT_LIMIT,
      DATA_MARKETS_MAX_LIMIT,
    );
    if (!limit.ok) return dataError(limit.status, limit.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const plan = gate.caller.plan;
    const key = `${plan}:${limit.value}:${category.value ?? ""}`;
    const packed = cache(key, () => {
      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      if (board == null || nowMs - board.at >= DATA_CACHE_SEC * 1000) {
        board = { at: nowMs, value: readDataBoard(db!, nowSec) };
      }
      const body = {
        updatedAt: nowSec,
        plan,
        ...sliceDataBoard(board.value, {
          category: category.value,
          limit: limit.value,
        }),
        category: category.value,
        limit: limit.value,
        notice: VIEW_NOTICE,
      } satisfies DataMarketsResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/markets", e);
  } finally {
    db?.close();
  }
}
