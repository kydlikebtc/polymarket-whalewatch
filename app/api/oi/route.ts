import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { readOiBoard } from "../../../lib/oiBoard";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 未平仓量页(/oi,Coinglass 方向第三期 ⑦)。公开、零上游:全站未平仓量和 PUSD 总量读
// series_global,前 500 个市场的增减读逐小时那条循环存下的读数和行情快照
// (lib/oiBoard.ts),几毫秒。全站读数 10 分钟一格、市场读数每小时一个,所以整份结果在
// 进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 没有参数:时间窗、品类、「只看自选」都是页面拿到整份以后自己算、自己筛的,自选的市场
// id 不上传。别的参数不看。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec(跟着生成时刻走),别的数只跟着读数换:页面一分钟拉一次,两次读数之间答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(req, "oi", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readOiBoard(db, Math.floor(Date.now() / 1000));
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
    console.error("[/api/oi] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
