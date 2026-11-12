import {
  CONDITION_ID_RE,
  gateData,
  limitData,
} from "../../../../../../lib/contractAccess";
import type { DataMarketHistoryResponse } from "../../../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../../../lib/contractViews";
import { readMarketHistory } from "../../../../../../lib/dataApi";
import {
  DATA_MARKET_INTERVALS,
  parseHistoryParams,
} from "../../../../../../lib/dataApiRules";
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

// 数据接口 · 市场历史(Coinglass 方向第四期 G30,docs/api-access.md §23)。一个市场的
// 日线、小时线或 5 分钟快照:价格的开高低收、这一根里的成交、流动性、价差、未平仓量,
// 日线和小时线再带大单流向(lib/dataApi.ts)。零上游,只给已经过完的那几根。
//
// 深度按档给(lib/dataApiRules.ts):不带 key 是日线、往回 7 天;付费会员的 key 加小时线、
// 往回 90 天;dev 的 key 加 5 分钟快照、本站存着的全部。这一档拿不到的粒度回 403,写明
// 要哪一档;天数超过上限截到上限,响应里回显。
//
// 同一个市场、同一档、同一组参数的结果缓存 60 秒,一共不超过 16 MB(dev 一次能要几千根)。
const cache = dataCache(16);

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
      DATA_MARKET_INTERVALS,
    );
    if (!hp.ok) return dataError(hp.status, hp.error);
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const { interval, days, maxDays } = hp.value;
    const packed = cache(`${plan}:${conditionId}:${interval}:${days}`, () => {
      const body = {
        updatedAt: Math.floor(Date.now() / 1000),
        plan,
        interval,
        days,
        maxDays,
        ...readMarketHistory(db!, conditionId, { interval, days }),
        notice: VIEW_NOTICE,
      } satisfies DataMarketHistoryResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/markets/history", e);
  } finally {
    db?.close();
  }
}
