import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import {
  parsePerpsLiqFilter,
  perpsLiqKey,
  readPerpsLiquidations,
} from "../../../../lib/perps/liqBoard";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续爆仓页（/perps/liquidations，Z6）的页面接口。公开、零上游：Z5 的三张表（lib/perps/liqBoard.ts）。
// ?instrument=<slug>&side=long|short&min=50000|100000|250000|1000000&window=24|168&page=N 只管大额成交那一张表，
// 认不出的值当成不过滤（min 回到 $50,000）。每种组合缓存 60 秒，最多留 200 份；ETag 不看 updatedAt。
// 这条接口是页面用的，不进契约文档、OpenAPI 和 MCP；对外的是 Z10 的 /api/data/perps/liquidations（§28）。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 200);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-liquidations",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const filter = parsePerpsLiqFilter(new URL(req.url).searchParams);
  try {
    const packed = await cache(perpsLiqKey(filter), async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const view = readPerpsLiquidations(
          db,
          Math.floor(Date.now() / 1000),
          filter,
        );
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
    console.error("[/api/perps/liquidations] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
