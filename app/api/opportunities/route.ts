import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { readOpportunities } from "../../../lib/opportunities";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 机会榜(/opportunities,Y23 / T13)的页面接口。公开、零上游:四个预设全部从本地表现算
// (lib/opportunities.ts)。整份结果在进程里缓存 60 秒,同时进来的请求等同一次计算;压过的字节
// 放在缓存里,ETag 不看 nowSec,内容没变答 304。没有参数:品类、最小金额由页面在浏览器里筛。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "opportunities",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readOpportunities(db, Math.floor(Date.now() / 1000));
        const { nowSec: _nowSec, ...content } = board;
        return packJson(board, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/opportunities] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
