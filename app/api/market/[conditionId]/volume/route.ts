import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../../lib/packedJson";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import {
  readMarketVolume,
  readSiteVolume,
} from "../../../../../lib/volumeHistory";
import type { VolumeHistory } from "../../../../../lib/volumeHistoryRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡第 09 段「成交额历史」(Coinglass 方向第三期 G13)。**零上游**:读市场日聚合
// (lib/volumeHistory.ts),和 04 未平仓量走势、08 组合单一样打开市场卡就读。站内专用。
//
// 「哪天有读数、哪天是下限」看全站那一份(一遍按天的 GROUP BY,进程里缓存 10 分钟),这个
// 市场自己的行按天点查主键,几毫秒;按市场缓存 10 分钟,最多 256 个(地址是谁都能编的)。
// 日聚合一天才多一行,浏览器缓存 5 分钟,数没变答 304。

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
const CACHE_TTL_MS = 10 * 60_000;
/** 与 04 未平仓量走势同一档:纯本地读,打开市场卡就读。 */
const MARKET_VOLUME_LIMITS = { perIp: 60, global: 600, cost: 1 };

const sites = createPromiseCache<VolumeHistory>(CACHE_TTL_MS, 1);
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
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-volume",
        MARKET_VOLUME_LIMITS,
        {},
        undefined,
        subjectFor(req, db, MARKET_VOLUME_LIMITS),
      );
      if (limited) return limited;
      const site = await sites("site", async () => readSiteVolume(db));
      const packed = await packs(
        `${site.last ?? ""}:${conditionId}`,
        async () => packJson(readMarketVolume(db, conditionId, site)),
      );
      return packedResponse(req, packed, {
        "Cache-Control": "public, max-age=300",
      });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/market/volume] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
