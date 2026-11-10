import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { buildMarketsBoard } from "../../../lib/marketsBoard";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 全市场总表(Coinglass 方向第二期)。公开、零上游:整张表从本地的行情快照和小时线
// 现算(lib/marketsBoard.ts),一千行带迷你走势大约 70 毫秒。行情快照 5 分钟才换一轮,
// 所以整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 一千行的 JSON 大约 1 MB。缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了
// 为什么路由自己压):30 秒里只序列化和压一次,压完 200 多 KB。ETag 不看生成时刻
// nowSec —— 页面一分钟拉一次,表五分钟才变,中间那几次答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "markets",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("board", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = buildMarketsBoard(db, Math.floor(Date.now() / 1000));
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
