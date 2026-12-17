import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import {
  parsePerpsWhalesFilter,
  perpsWhalesKey,
  readPerpsWhales,
} from "../../../../lib/perps/whales";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续大户仓位（/perps/whales,Y8 / T29)的页面接口。公开、零上游:最近一轮大户仓位和 24 小时开平仓
// 事件都从本地表读(lib/perps/whales.ts)。?instrument=<slug>&side=long|short&lev=5|10|20,认不出的
// 值当成不过滤。每种过滤组合缓存 60 秒,最多留 200 份;ETag 不看 updatedAt。
// 永续数据这一期只在页面上:这条接口不进契约文档、OpenAPI 和 MCP。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 200);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-whales",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const filter = parsePerpsWhalesFilter(new URL(req.url).searchParams);
  try {
    const packed = await cache(perpsWhalesKey(filter), async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const view = readPerpsWhales(db, Math.floor(Date.now() / 1000), filter);
        const { updatedAt: _updatedAt, ...content } = view;
        return packJson(view, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/perps/whales] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
