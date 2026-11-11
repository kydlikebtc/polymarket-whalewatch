import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  overviewFromSource,
  readOverviewSource,
  type OverviewSource,
} from "../../../lib/overview";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  FILTER_PARAM,
  FILTER_WINDOW_HOURS,
  flowParamsFromSearch,
  parseFilterCat,
} from "../../../lib/siteFilterRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 首页仪表盘(Coinglass 方向第二期)。公开、零上游:指标条、异动榜、放量榜、品类分布、
// 未来 24 小时和总表的头 50 行,全部从本地表现算(lib/overview.ts)。行情快照 5 分钟才换
// 一轮,所以结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 三个参数,都是全局筛选(lib/siteFilterRules.ts)的:
//   cat   榜单、日历、总表预览只列这个品类的市场;不带、空的、「all」都是全部品类。
//         没有这个品类就是几张空榜,不是错误。指标条和品类分布说的是全站,不跟它走。
//   win   总表预览的大单净流看多久(1h / 4h / 24h / 7d,默认 24h)。
//   min   大单净流单笔多少美元起(2000 / 10000 / 50000,默认 2000)。
// win 和 min 认不出来答 400,不悄悄换成默认值。「只看自选」不是参数:自选只存在访客的
// 浏览器里,页面拿 /api/markets 的整张表自己排,市场 id 不上传。
//
// 缓存分两层,重的那一步不跟着品类翻倍:
//   - 读库(readOverviewSource,几十毫秒)按 win × min 缓存,最多 12 份。
//   - 按品类排榜(overviewFromSource,几毫秒)连同序列化、gzip 的结果按 win × min ×
//     品类缓存,键里带着那一份读库的时刻,所以它不会比读库的那一份活得更久。
// 所以不管来多少种参数,一分钟里读库的次数是有上限的。
//
// 和 /api/markets 一样由路由自己压(lib/packedJson.ts 写了为什么)。ETag 不看生成时刻
// nowSec —— 页面一分钟拉一次,中间数据没变的那几次答 304。
const CACHE_TTL_MS = 30_000;
const sources = createPromiseCache<OverviewSource>(CACHE_TTL_MS, 16);
const packs = createPromiseCache<PackedJson>(CACHE_TTL_MS, 64);

const dbPath = (): string => process.env.DASH_DB ?? "data.sqlite";

export async function GET(req: Request) {
  const search = new URL(req.url).searchParams;
  const flow = flowParamsFromSearch(search);
  if (!flow) {
    return Response.json({ error: "bad win or min" }, { status: 400 });
  }
  const cat = parseFilterCat(search.get(FILTER_PARAM.cat));
  const limited = guardExpensive(
    req,
    "overview",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const flowKey = `${flow.win}:${flow.min}`;
    const src = await sources(flowKey, async () => {
      const db = openDb(dbPath());
      try {
        return readOverviewSource(db, Math.floor(Date.now() / 1000), {
          flowHours: FILTER_WINDOW_HOURS[flow.win],
          flowMinUsd: flow.min,
        });
      } finally {
        db.close();
      }
    });
    const packed = await packs(
      `${flowKey}:${src.nowSec}:${cat ?? ""}`,
      async () => {
        const db = openDb(dbPath());
        try {
          const overview = overviewFromSource(db, src, cat);
          const { nowSec: _nowSec, ...content } = overview;
          return packJson(overview, content);
        } finally {
          db.close();
        }
      },
    );
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/overview] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
