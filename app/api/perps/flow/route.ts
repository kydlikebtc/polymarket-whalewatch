import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import {
  parsePerpsFlowFilter,
  perpsFlowKey,
  readPerpsFlow,
} from "../../../../lib/perps/flow";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续大户开平仓流（/perps/flow,Y8 / T30)的页面接口。公开、零上游:事件从本地表读(lib/perps/flow.ts)。
// ?instrument=<slug>&side=long|short&type=open|add|reduce|close|flip&min=0|250000|1000000&account=0x…
// &window=24|168&page=N,认不出的值当成不过滤。每种组合缓存 60 秒,最多留 200 份;ETag 不看 updatedAt。
// 永续数据这一期只在页面上:这条接口不进契约文档、OpenAPI 和 MCP。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 200);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-flow",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const filter = parsePerpsFlowFilter(new URL(req.url).searchParams);
  try {
    const packed = await cache(perpsFlowKey(filter), async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const view = readPerpsFlow(db, Math.floor(Date.now() / 1000), filter);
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
    console.error("[/api/perps/flow] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
