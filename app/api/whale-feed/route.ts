import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  DEFAULT_FEED_MIN_USD,
  FEED_KIND_FILTERS,
  FEED_MIN_USD_CHOICES,
  readWhaleFeed,
  type FeedKindFilter,
  type WhaleFeed,
} from "../../../lib/whaleFeed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 鲸鱼动作流(Coinglass 方向 G20)。公开、零上游:大单、共识、池内钱包的持仓变动、组合单、
// 拆单过档、大赢家,从本地表并成一条(lib/whaleFeed.ts)。首页那一栏每半分钟读一次。
//
// 参数只有两个,都是固定的几档(种类 7 种 × 金额 4 档),所以结果按参数在进程里缓存
// 15 秒,键最多 28 个。认不出来的参数答 400,不悄悄换成默认值。
const CACHE_TTL_MS = 15_000;
const cache = createPromiseCache<WhaleFeed>(CACHE_TTL_MS, 64);

export async function GET(req: Request) {
  const url = new URL(req.url);
  const kindRaw = url.searchParams.get("kind") ?? "all";
  const minRaw = url.searchParams.get("minUsd");
  const minUsd = minRaw == null ? DEFAULT_FEED_MIN_USD : Number(minRaw);
  if (
    !(FEED_KIND_FILTERS as readonly string[]).includes(kindRaw) ||
    !(FEED_MIN_USD_CHOICES as readonly number[]).includes(minUsd)
  ) {
    return Response.json({ error: "bad kind or minUsd" }, { status: 400 });
  }
  const kind = kindRaw as FeedKindFilter;
  const limited = guardExpensive(
    req,
    "whale-feed",
    { perIp: 120, global: 1200 },
    {},
  );
  if (limited) return limited;
  try {
    const feed = await cache(`${kind}:${minUsd}`, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return readWhaleFeed(db, Math.floor(Date.now() / 1000), {
          kind,
          minUsd,
        });
      } finally {
        db.close();
      }
    });
    return Response.json(feed, {
      headers: { "Cache-Control": "public, max-age=15" },
    });
  } catch (error) {
    console.error("[/api/whale-feed] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
