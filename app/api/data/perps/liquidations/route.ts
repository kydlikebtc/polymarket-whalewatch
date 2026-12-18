import { gateData, limitData } from "../../../../../lib/contractAccess";
import type { DataPerpsLiquidationsResponse } from "../../../../../lib/contractResponses";
import { VIEW_NOTICE } from "../../../../../lib/contractViews";
import {
  DATA_PERPS_LIQ_DEFAULT_LIMIT,
  DATA_PERPS_LIQ_MAX_LIMIT,
  DATA_PERPS_MAX_MIN_USD,
  parseAmount,
  parseLimit,
  parseLiqBefore,
  parseLiqDays,
  parseLiqSide,
  parsePerpsInstrument,
} from "../../../../../lib/dataApiRules";
import {
  dataCache,
  dataError,
  dataFailure,
  dataResponse,
} from "../../../../../lib/dataRoute";
import { openDb } from "../../../../../lib/db";
import { packJson } from "../../../../../lib/packedJson";
import {
  findPerpsInstrument,
  readDataLiquidations,
} from "../../../../../lib/perps/dataLiq";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 数据接口 · 永续爆仓明细（Z10，docs/api-access.md §28）。Z5 存下的 perps_liquidations：上游标为爆仓的成交（只有
// 保险基金接管的那部分，是下限），新的在前，按 before 往回翻。零上游。往回几天按档给：不带 key 7 天，付费和
// dev 90 天（明细只留 90 天）。不认识的品种回 404。
const cache = dataCache(8);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const gate = gateData(req, db);
    if (!gate.ok) return gate.response;
    const plan = gate.caller.plan;
    const inst = parsePerpsInstrument(searchParams.get("instrument"));
    if (!inst.ok) return dataError(inst.status, inst.error);
    const side = parseLiqSide(searchParams.get("side"));
    if (!side.ok) return dataError(side.status, side.error);
    const minUsd = parseAmount(
      searchParams.get("minUsd"),
      "minUsd",
      0,
      DATA_PERPS_MAX_MIN_USD,
    );
    if (!minUsd.ok) return dataError(minUsd.status, minUsd.error);
    const days = parseLiqDays(searchParams.get("days"), plan);
    if (!days.ok) return dataError(days.status, days.error);
    const limit = parseLimit(
      searchParams.get("limit"),
      DATA_PERPS_LIQ_DEFAULT_LIMIT,
      DATA_PERPS_LIQ_MAX_LIMIT,
    );
    if (!limit.ok) return dataError(limit.status, limit.error);
    const before = parseLiqBefore(searchParams.get("before"));
    if (!before.ok) return dataError(before.status, before.error);
    const instrument =
      inst.value == null ? null : findPerpsInstrument(db, inst.value);
    if (inst.value != null && instrument == null) {
      return dataError(404, `unknown instrument: ${inst.value}`);
    }
    const limited = limitData(req, gate.caller);
    if (limited) return limited;
    const key = [
      plan,
      inst.value ?? "",
      side.value ?? "",
      minUsd.value,
      days.value.days,
      limit.value,
      searchParams.get("before") ?? "",
    ].join(":");
    const packed = cache(key, () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const body = {
        updatedAt: nowSec,
        plan,
        days: days.value.days,
        maxDays: days.value.maxDays,
        limit: limit.value,
        ...readDataLiquidations(db!, nowSec, {
          instrument,
          side: side.value,
          minUsd: minUsd.value,
          days: days.value.days,
          limit: limit.value,
          before: before.value,
        }),
        notice: VIEW_NOTICE,
      } satisfies DataPerpsLiquidationsResponse;
      const { updatedAt: _updatedAt, ...content } = body;
      return packJson(body, content);
    });
    return dataResponse(req, packed);
  } catch (e) {
    return dataFailure("/api/data/perps/liquidations", e);
  } finally {
    db?.close();
  }
}
