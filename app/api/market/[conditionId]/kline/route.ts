import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { readMarketKline } from "../../../../../lib/marketKline";
import {
  MARKERS_PARAM,
  parseMarkersParam,
} from "../../../../../lib/markerModeRules";
import {
  KLINE_DEFAULT_INTERVAL,
  parseKlineInterval,
} from "../../../../../lib/marketKlineRules";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../../lib/packedJson";
import { createPromiseCache } from "../../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡第 01 段「复盘」的 K 线视图(图表化 V8)。**零上游**:读行情快照的 5 分钟读数、小时线、
// 日线和大单流向的小时桶(lib/marketKline.ts),和 04、09 段一样打开市场卡就读。站内专用。
//
// ?interval=5m|1h|1d,缺省 1h,认不出的答 400。?markers=fill|order:告警标记逐笔画(缺省,和改动
// 之前逐字节相同)还是一张合单一个(拆单聚合 S19),认不出的答 400。快照 5 分钟一轮,按 (粒度,
// 画法, 市场) 缓存 60 秒,最多 256 份(地址是谁都能编的);浏览器缓存 60 秒,数没变答 304。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
const CACHE_TTL_MS = 60_000;
/** 和 09 成交额历史同一档:纯本地读,打开市场卡就读。 */
const MARKET_KLINE_LIMITS = { perIp: 60, global: 600, cost: 1 };

const packs = createPromiseCache<PackedJson>(CACHE_TTL_MS, 256);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "").toLowerCase();
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  const search = new URL(req.url).searchParams;
  const q = search.get("interval");
  const interval = q == null ? KLINE_DEFAULT_INTERVAL : parseKlineInterval(q);
  if (!interval) {
    return Response.json({ error: "bad interval" }, { status: 400 });
  }
  const markers = parseMarkersParam(search.get(MARKERS_PARAM));
  if (markers == null) {
    return Response.json({ error: "bad markers" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-kline",
        MARKET_KLINE_LIMITS,
        {},
        undefined,
        subjectFor(req, db, MARKET_KLINE_LIMITS),
      );
      if (limited) return limited;
      const packed = await packs(
        `${interval}:${markers}:${conditionId}`,
        async () =>
          packJson(
            readMarketKline(
              db,
              conditionId,
              interval,
              Math.floor(Date.now() / 1000),
              markers,
            ),
          ),
      );
      return packedResponse(req, packed, {
        "Cache-Control": "public, max-age=60",
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/kline] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
