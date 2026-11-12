import { gateData, limitData } from "../../../../lib/contractAccess";
import type { DataCategoriesResponse } from "../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import { readCategoryHistory } from "../../../../lib/dataApi";
import {
  DATA_CATEGORY_INTERVALS,
  parseCategory,
  parseHistoryParams,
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

// 数据接口 · 品类(Coinglass 方向第四期 G30,docs/api-access.md §23)。每个整点拍的分品类
// 合计(series_cat_1h:市场数、事件数、24h 成交、流动性、事件未平仓量),二级品类加起来。
// 零上游。日线读每天最后拍的那一张;小时线一次给全部品类太大,所以要先给 category。
// 深度按档给,和市场历史同一张表(lib/dataApiRules.ts)。
const cache = dataCache(4);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateData(req, db);
    if (!gate.ok) return gate.response;
    const plan = gate.caller.plan;
    const category = parseCategory(searchParams.get("category"));
    if (!category.ok) return dataError(category.status, category.error);
    const hp = parseHistoryParams(
      {
        interval: searchParams.get("interval"),
        days: searchParams.get("days"),
      },
      plan,
      category.value == null ? ["1d"] : DATA_CATEGORY_INTERVALS,
      category.value == null
        ? "1h needs a category: all categories come as daily points only"
        : undefined,
    );
    if (!hp.ok) return dataError(hp.status, hp.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const { interval, days, maxDays } = hp.value;
    const key = `${plan}:${interval}:${days}:${category.value ?? ""}`;
    const packed = cache(key, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        interval,
        days,
        maxDays,
        ...readCategoryHistory(db!, {
          interval,
          days,
          nowSec,
          category: category.value,
        }),
        category: category.value,
        notice: VIEW_NOTICE,
      } satisfies DataCategoriesResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/categories", e);
  } finally {
    db?.close();
  }
}
