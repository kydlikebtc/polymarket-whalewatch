import { gateData, limitData } from "../../../../../../lib/contractAccess";
import type { DataPerpsLiqHistoryResponse } from "../../../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../../../lib/contractViews";
import {
  DATA_PERPS_HOUR_KEEP_DAYS,
  DATA_PERPS_INTERVALS,
  parseHistoryParams,
  parsePerpsInstrument,
} from "../../../../../../lib/dataApiRules";
import {
  dataCache,
  dataError,
  dataFailure,
  dataResponse,
} from "../../../../../../lib/dataRoute";
import { openDb } from "../../../../../../lib/db";
import { packJson } from "../../../../../../lib/packedJson";
import {
  findPerpsInstrument,
  readDataLiqHistory,
} from "../../../../../../lib/perps/dataLiq";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 数据接口 · 永续成交与爆仓汇总（Z10，docs/api-access.md §28）。Z5 的 perps_trade_hour：每小时或每天的主动买入额、
// 主动卖出额、成交笔数、多头 / 空头爆仓额、爆仓笔数；给 instrument 是一个品种，不给是全站合计。零上游，只给
// 过完、读全了的时段。粒度和深度和其他历史端点一样按档给（表只留 400 天）。不认识的品种回 404。
const cache = dataCache(8);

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
      DATA_PERPS_INTERVALS,
    );
    if (!hp.ok) return dataError(hp.status, hp.error);
    const inst = parsePerpsInstrument(searchParams.get("instrument"));
    if (!inst.ok) return dataError(inst.status, inst.error);
    const instrument =
      inst.value == null ? null : findPerpsInstrument(db, inst.value);
    if (inst.value != null && instrument == null) {
      return dataError(404, `unknown instrument: ${inst.value}`);
    }
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const interval = hp.value.interval === "1h" ? "1h" : "1d";
    const maxDays = Math.min(hp.value.maxDays, DATA_PERPS_HOUR_KEEP_DAYS);
    const days = Math.min(hp.value.days, maxDays);
    const packed = cache(
      `${plan}:${inst.value ?? ""}:${interval}:${days}`,
      () => {
        const nowSec = Math.floor(Date.now() / 1000);
        const body = {
          updatedAt: nowSec,
          plan,
          interval,
          days,
          maxDays,
          ...readDataLiqHistory(db!, nowSec, { instrument, interval, days }),
          notice: VIEW_NOTICE,
        } satisfies DataPerpsLiqHistoryResponse;
        const { updatedAt: _updatedAt, ...content } = body;
        return packJson(body, content);
      },
    );
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/perps/liquidations/history", e);
  } finally {
    db?.close();
  }
}
