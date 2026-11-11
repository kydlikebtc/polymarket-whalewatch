import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { readEventsBoard } from "../../../lib/eventsBoard";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 事件总表(/events,Coinglass 方向第三期 ⑤ G24)。公开、零上游:从本地的行情快照和本站
// 那条循环读好的负风险加总按事件归并(lib/eventsBoard.ts),几毫秒。快照 5 分钟才换一轮、
// 加总 10 分钟一轮,所以整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 没有参数:品类、「只看自选」、搜索词都是页面拿到整份以后自己筛的,自选的市场 id 不
// 上传。别的参数不看。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec(跟着生成时刻走),别的数只跟着快照和加总换:页面一分钟拉一次,两轮快照之间答
// 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(req, "events", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readEventsBoard(db, Math.floor(Date.now() / 1000));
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
    console.error("[/api/events] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
