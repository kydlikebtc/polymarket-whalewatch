import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import { readSiteTrend } from "../../../lib/siteTrend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 首页「全站走势」(图表化 V6)。公开、零上游:全站未平仓量读 series_global,每小时成交读
// 卷线记下的 series_vol_1h(还没卷的这一小时现算),大单买卖读 series_flow_hour
// (lib/siteTrend.ts),几毫秒。都是全站的数,不跟全局筛选走,所以没有参数(别的参数不看)。
// 读数最快 5 分钟换一次,整份结果在进程里缓存 60 秒,同时进来的请求等同一次计算。
//
// 近 30 天每小时一格,压完几 KB。缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts
// 写了为什么路由自己压)。ETag 不看 nowSec,别的数只跟着读数换:页面一分钟拉一次,两次
// 读数之间答 304。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "site-trend",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const trend = readSiteTrend(db, Math.floor(Date.now() / 1000));
        const { nowSec: _nowSec, ...content } = trend;
        return packJson(trend, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/site-trend] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
