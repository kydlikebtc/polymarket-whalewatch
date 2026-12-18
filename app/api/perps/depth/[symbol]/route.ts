import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  fetchPerpsBookDepth,
  readPerpsDepth,
} from "../../../../../lib/perps/depth";
import { perpsGatedFetcher, readPerpsRun } from "../../../../../lib/perps/loop";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续品种页「盘口深度（近 7 天）」（Z8）的页面接口。按需读上游 info/book-depth（lib/perps/depth.ts：每个品种缓存
// 30 分钟，全站每分钟 6 次预算，过进程共用的 250 毫秒闸门）；拿不到预算或者上游在限流时回 429 和 Retry-After，
// 正文照样是一份读数（unavailable 写原因）。认不出来的品种（或者已下架）回 404。
// 永续数据这一期只在页面上：这条接口不进契约文档、OpenAPI 和 MCP。
export async function GET(
  req: Request,
  ctx: { params: Promise<{ symbol: string }> },
) {
  const limited = guardExpensive(
    req,
    "perps-depth",
    { perIp: 30, global: 600 },
    {},
  );
  if (limited) return limited;
  const { symbol } = await ctx.params;
  const slug = decodeURIComponent(symbol).trim().toLowerCase();
  if (!/^[a-z0-9._-]{1,40}$/.test(slug))
    return Response.json({ error: "unknown instrument" }, { status: 404 });
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const view = await readPerpsDepth(db, slug, {
      read: (id, startMs) =>
        fetchPerpsBookDepth(id, startMs, { fetcher: perpsGatedFetcher() }),
      engineNextAllowedAt: readPerpsRun(db)?.nextAllowedAt ?? null,
    });
    if (!view)
      return Response.json({ error: "unknown instrument" }, { status: 404 });
    const busy =
      view.unavailable === "budget" || view.unavailable === "backoff";
    return Response.json(view, {
      status: busy ? 429 : 200,
      headers: {
        "Cache-Control": "no-store",
        ...(busy && view.retryAfterSec != null
          ? { "Retry-After": String(view.retryAfterSec) }
          : {}),
      },
    });
  } catch (error) {
    console.error("[/api/perps/depth] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  } finally {
    db.close();
  }
}
