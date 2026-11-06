import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { createPromiseCache } from "../../../../lib/promiseCache";
import { listPendingPublishedSignals } from "../../../../lib/recordFeed";
import { getResolutions } from "../../../../lib/resolutions";
import {
  composeSettlementRadar,
  groupPendingByMarket,
  pickMarketsToCheck,
  readCachedMarketBits,
  type SettlementRadar,
} from "../../../../lib/settlementRadar";
import type { SettlementRadarResponse } from "../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /record 的结算雷达(2026-11-03)。与 /api/record 分开的原因:那条是零上游的
// 公开账,这条要打上游(每个市场 1 次 /v2/resolutions)。拆开之后,上游慢或挂
// 只影响雷达这一张卡,战绩照常出。
//
// 开销有两道上限:全站只有一份雷达(一个缓存键,2 分钟),所以访客再多,上游
// 开销也只随缓存过期次数走;每次最多查 RADAR_MAX_MARKETS 个市场,且
// lib/resolutions 按阶段缓存(没人提议的市场 5 分钟才再问一次)。
const CACHE_TTL_MS = 120_000;
const cache = createPromiseCache<SettlementRadar>(CACHE_TTL_MS);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "record-radar",
    { perIp: 30, global: 120 },
    { upcoming: [], contested: [] },
  );
  if (limited) return limited;
  try {
    const body = await cache("radar", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      // 本地读完就关库,再去等上游 —— 不拿着连接等网络。
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      let markets;
      let bits;
      try {
        markets = groupPendingByMarket(listPendingPublishedSignals(db));
        bits = readCachedMarketBits(
          db,
          markets.map((m) => m.conditionId),
        );
      } finally {
        db.close();
      }
      const checked = pickMarketsToCheck(markets, bits, nowSec);
      const batch = await getResolutions(checked.map((m) => m.conditionId));
      return composeSettlementRadar({
        pendingMarkets: markets.length,
        checked,
        batch,
        bits,
        nowSec,
      }) satisfies SettlementRadarResponse;
    });
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/record/radar] failed:", message);
    return Response.json(
      { upcoming: [], contested: [], error: message },
      { status: 500 },
    );
  }
}
