import { gateData, limitData } from "../../../../lib/contractAccess";
import type { DataSiteResponse } from "../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../lib/contractViews";
import { readSiteHistory } from "../../../../lib/dataApi";
import {
  DATA_SITE_INTERVALS,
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

// 数据接口 · 全站(Coinglass 方向第四期 G30,docs/api-access.md §23)。全站未平仓量和 PUSD
// 总量(series_global,每 10 分钟一行)、全站大单按单笔金额分的五条线和聪明钱、新钱包两层
// (series_flow_hour,只加读全了的小时)。零上游,日线和小时线,到现在之前最后一根过完的为止。
// 深度按档给,和市场历史同一张表(lib/dataApiRules.ts)。
// 缓存给 16 MB:dev 的小时线 400 天约 9,600 个点、原文加压缩约 4.5 MB,4 MB 一份都放不下。
const cache = dataCache(16);

export async function GET(req: Request) {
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
      DATA_SITE_INTERVALS,
    );
    if (!hp.ok) return dataError(hp.status, hp.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const { interval, days, maxDays } = hp.value;
    const packed = cache(`${plan}:${interval}:${days}`, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        interval,
        days,
        maxDays,
        ...readSiteHistory(db!, { interval, days, nowSec }),
        notice: VIEW_NOTICE,
      } satisfies DataSiteResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/site", e);
  } finally {
    db?.close();
  }
}
