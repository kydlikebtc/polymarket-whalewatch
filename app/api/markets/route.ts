import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { buildMarketsBoard } from "../../../lib/marketsBoard";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  FILTER_WINDOW_HOURS,
  flowParamsFromSearch,
} from "../../../lib/siteFilterRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 全市场总表(Coinglass 方向第二期)。公开、零上游:整张表从本地的行情快照和小时线
// 现算(lib/marketsBoard.ts),一千行带迷你走势大约 70 毫秒。行情快照 5 分钟才换一轮,
// 所以整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 两个参数,都是全局筛选(lib/siteFilterRules.ts)那几档:win 是大单净流看多久
// (1h / 4h / 24h / 7d,默认 24h),min 是单笔多少美元起(2000 / 10000 / 50000,默认
// 2000)。它们只改大单净流那几个数,别的列不变。一共 4 × 3 = 12 种组合,每一种各缓存
// 一份,所以再多的请求一分钟也只会重算有限的几次。认不出来的参数答 400,不悄悄换成
// 默认值。品类和「只看自选」不是参数:页面拿到整张表自己筛,自选的市场 id 不上传。
//
// 一千行的 JSON 大约 1 MB。缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了
// 为什么路由自己压):30 秒里只序列化和压一次,压完 200 多 KB。ETag 不看生成时刻
// nowSec —— 页面一分钟拉一次,表五分钟才变,中间那几次答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 16);

export async function GET(req: Request) {
  const flow = flowParamsFromSearch(new URL(req.url).searchParams);
  if (!flow) {
    return Response.json({ error: "bad win or min" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "markets",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache(`${flow.win}:${flow.min}`, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = buildMarketsBoard(db, Math.floor(Date.now() / 1000), {
          flowHours: FILTER_WINDOW_HOURS[flow.win],
          flowMinUsd: flow.min,
        });
        const { nowSec: _nowSec, ...content } = board;
        return packJson(board, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/markets] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
