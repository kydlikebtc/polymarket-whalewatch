import { guardExpensive } from "../../../lib/apiGuard";
import { parseCategorySlug } from "../../../lib/categoryRules";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  categoryVolume,
  readCategoryVolumes,
  readSiteVolume,
  type CategoryVolumes,
} from "../../../lib/volumeHistory";
import type { VolumeHistory } from "../../../lib/volumeHistoryRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 成交额历史(Coinglass 方向第三期 G13):全站、一个品类每天单笔 ≥ $2k 的成交,分三档
// (lib/volumeHistory.ts)。公开、零上游,站内用(市场脉搏页的全站图、品类页的那一块),不在
// 带 key 的对外合约里。单个市场的在 /api/market/[conditionId]/volume。
//
// 一个参数:
//   cat  品类页地址里的名字(lib/categoryRules.ts)。不带:全站。日聚合里没有这个品类:
//        category 是 null、days 是空的,不是错误。空的、太长的答 400。
//
// 日聚合一天才多一行(UTC 零点过后半小时内),所以读库的那一份(全站 + 所有品类,一遍按天的
// GROUP BY)在进程里缓存 10 分钟;按范围挑出来、序列化、gzip 的结果按「那一份的时刻 + 范围」
// 缓存,最多 64 份(地址是谁都能编的)。ETag 跟着内容走,10 分钟里数没变就答 304。
const CACHE_TTL_MS = 10 * 60_000;
const sources = createPromiseCache<{
  at: number;
  site: VolumeHistory;
  cats: CategoryVolumes;
}>(CACHE_TTL_MS, 1);
const packs = createPromiseCache<PackedJson>(CACHE_TTL_MS, 64);

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("cat");
  const slug = raw == null ? null : parseCategorySlug(raw);
  if (raw != null && slug == null) {
    return Response.json({ error: "bad cat" }, { status: 400 });
  }
  const limited = guardExpensive(req, "volume", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  try {
    const { at, site, cats } = await sources("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const site = readSiteVolume(db);
        return {
          at: Date.now(),
          site,
          cats: readCategoryVolumes(db, site),
        };
      } finally {
        db.close();
      }
    });
    const packed = await packs(`${at}:${slug ?? ""}`, async () =>
      packJson(slug == null ? site : categoryVolume(site, cats, slug)),
    );
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=300",
    });
  } catch (error) {
    console.error("[/api/volume] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
