import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  heatPageOf,
  newHeatMemo,
  readHeatSource,
  type HeatSource,
} from "../../../lib/heatmap";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import { FILTER_PARAM, parseFilterCat } from "../../../lib/siteFilterRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 热力图页(/heatmap,Coinglass 方向第三期 ③ G6 + G7)。公开、零上游:市场热力图的块和
// 品类 × 时间的两档格子,全部从本地表现算(lib/heatmap.ts)。行情快照 5 分钟才换一轮,
// 所以读库的那一份在进程里缓存 30 秒,同时进来的请求等同一次计算;已经过完的小时和天
// 记在进程里(HeatMemo),每次只算新的那一列。
//
// 一个参数:
//   cat  全局筛选的品类(gamma 的品类名、other;all、空的或不带 = 全部品类),和
//        /api/overview 同一种读法。选了品类,块只有这个品类的,格子一行一个二级品类。
//        认不出的品类不是错误:答空的,known = false。
// 时间窗、最小金额不是参数:块带着四个时间窗的涨跌,格子带着三档下限的大单,页面自己挑。
// 「只看自选」也不是:自选的市场 id 不上传,那时页面拿 /api/markets 的整张表自己画。
//
// 缓存分两层,和 /api/category 一样:读库按 30 秒一份;按品类挑出来、序列化、gzip 的结果
// 按「那一份读库的时刻 + 品类」缓存,最多 64 份(地址是谁都能编的)。ETag 不看生成时刻:
// 页面一分钟拉一次,数据没变的那几次答 304。
const CACHE_TTL_MS = 30_000;
const sources = createPromiseCache<{ at: number; src: HeatSource }>(
  CACHE_TTL_MS,
  1,
);
const packs = createPromiseCache<PackedJson>(CACHE_TTL_MS, 64);
const memo = newHeatMemo();

export async function GET(req: Request) {
  const cat = parseFilterCat(new URL(req.url).searchParams.get(FILTER_PARAM.cat));
  const limited = guardExpensive(
    req,
    "heatmap",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const { at, src } = await sources("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        return { at: nowSec, src: readHeatSource(db, nowSec, memo) };
      } finally {
        db.close();
      }
    });
    const packed = await packs(`${at}:${cat ?? ""}`, async () => {
      const body = heatPageOf(src, cat);
      const { nowSec: _nowSec, ...content } = body;
      return packJson(body, content);
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/heatmap] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
