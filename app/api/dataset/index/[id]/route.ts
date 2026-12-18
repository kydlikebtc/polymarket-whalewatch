import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  buildIndexCsv,
  publicIndexBySlug,
} from "../../../../../lib/indexBoard";
import { createPromiseCache } from "../../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 公开数据集:一个指数的全部定稿行(Y27,T17)。和战绩台账 CSV 一样按 CC BY 4.0 公开、零上游、
// 限流从紧(拿一次、本地分析)。地址可以带 .csv 结尾(/api/dataset/index/smart-buy-share.csv),也可以
// 不带。没公开的指数和不认识的短名回 404。行一天只写一次,缓存 5 分钟足够。
const CACHE_TTL_MS = 300_000;
const cache = createPromiseCache<string>(CACHE_TTL_MS);

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = guardExpensive(req, "dataset", { perIp: 6, global: 30 }, {});
  if (limited) return text("rate limited — retry in a minute", 429);
  const { id } = await params;
  const slug = id.replace(/\.csv$/i, "");
  try {
    // 公开与否每次都看(开关一关就 404),缓存只存生成好的正文。
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    let csv: string | null = null;
    try {
      const def = publicIndexBySlug(db, slug);
      if (def) {
        csv = await cache(def.id, async () =>
          buildIndexCsv(db, def, Math.floor(Date.now() / 1000)),
        );
      }
    } finally {
      db.close();
    }
    if (csv == null) return text(`unknown index: ${slug}`, 404);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="whalewatch-index-${slug}.csv"`,
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch (error) {
    console.error("[/api/dataset/index] failed:", error);
    return text("dataset unavailable", 500);
  }
}
