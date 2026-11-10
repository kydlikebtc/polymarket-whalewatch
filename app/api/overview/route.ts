import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { buildOverview } from "../../../lib/overview";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 首页仪表盘(Coinglass 方向第二期)。公开、零上游:指标条、异动榜、品类分布、未来
// 24 小时和总表的头 50 行,全部从本地表现算(lib/overview.ts)。行情快照 5 分钟才换一轮,
// 所以整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 和 /api/markets 一样由路由自己压(lib/packedJson.ts 写了为什么):缓存里放的是序列化、
// gzip 过的字节。ETag 不看生成时刻 nowSec —— 页面一分钟拉一次,中间数据没变的那几次答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "overview",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("overview", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const overview = buildOverview(db, Math.floor(Date.now() / 1000));
        const { nowSec: _nowSec, ...content } = overview;
        return packJson(overview, content);
      } finally {
        db.close();
      }
    });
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
