import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  SEARCH_MIN_QUERY,
  normalizeSearchQuery,
} from "../../../lib/searchRules";
import {
  buildSearchIndex,
  searchIndex,
  type SearchIndex,
} from "../../../lib/siteSearch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 顶栏搜索(Coinglass 方向第二期,2026-11-10)。公开、零上游:在行情快照最新一轮的市场里
// 按名字找市场和事件,在聪明钱池和候选里按地址开头找钱包(lib/siteSearch.ts)。
//
// 访客每敲一个字都可能来一次,所以要找的东西先读成一份索引,在进程里缓存半分钟(快照
// 5 分钟才换一轮);每次请求只是在内存里过一遍那一两千行,不碰数据库。同一个词的结果
// 半分钟内不变,所以也让浏览器缓存半分钟(退格回到刚才的词不用再问)。
//
// 这是页面自己的接口,不在带密钥的对外契约里。
const INDEX_TTL_MS = 30_000;
const indexCache = createPromiseCache<SearchIndex>(INDEX_TTL_MS, 1);

export async function GET(req: Request) {
  const q = normalizeSearchQuery(new URL(req.url).searchParams.get("q") ?? "");
  if (q.length < SEARCH_MIN_QUERY) {
    return Response.json(
      { error: `q needs at least ${SEARCH_MIN_QUERY} characters` },
      { status: 400 },
    );
  }
  const limited = guardExpensive(
    req,
    "search",
    { perIp: 240, global: 2400 },
    {},
  );
  if (limited) return limited;
  try {
    const index = await indexCache("index", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return buildSearchIndex(db, Math.floor(Date.now() / 1000));
      } finally {
        db.close();
      }
    });
    return Response.json(searchIndex(index, q), {
      headers: { "Cache-Control": "public, max-age=30" },
    });
  } catch (error) {
    console.error("[/api/search] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
