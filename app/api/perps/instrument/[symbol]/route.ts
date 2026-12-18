import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../../lib/packedJson";
import {
  parsePerpsRange,
  perpsSlug,
  readPerpsInstrument,
} from "../../../../../lib/perps/board";
import { createPromiseCache } from "../../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续品种页(/perps/[symbol],Y6 / T27)换时间范围时的页面接口。公开、零上游。认不出来的品种
// (或者已下架)答 404。每个品种 × 范围缓存 60 秒,最多留 300 份。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson | null>(CACHE_TTL_MS, 300);

export async function GET(
  req: Request,
  ctx: { params: Promise<{ symbol: string }> },
) {
  const limited = guardExpensive(
    req,
    "perps-instrument",
    { perIp: 120, global: 1200 },
    {},
  );
  if (limited) return limited;
  const { symbol } = await ctx.params;
  const slug = perpsSlug(decodeURIComponent(symbol));
  const range = parsePerpsRange(new URL(req.url).searchParams.get("range"));
  if (!/^[a-z0-9._-]{1,40}$/.test(slug)) {
    return Response.json({ error: "unknown instrument" }, { status: 404 });
  }
  try {
    const packed = await cache(`${slug}|${range}`, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const view = readPerpsInstrument(
          db,
          slug,
          range,
          Math.floor(Date.now() / 1000),
        );
        if (!view) return null;
        const { updatedAt: _updatedAt, ...content } = view;
        return packJson(view, content);
      } finally {
        db.close();
      }
    });
    if (!packed) {
      return Response.json({ error: "unknown instrument" }, { status: 404 });
    }
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/perps/instrument] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
