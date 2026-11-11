import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import { readYieldBoard } from "../../../lib/yieldBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 尾盘年化与加总偏离(/yield,Coinglass 方向第三期 ④ G16 + G17)。公开、零上游:从本地的
// 行情快照、本站那条循环读好的负风险加总和盘口现算(lib/yieldBoard.ts),几毫秒。快照 5
// 分钟才换一轮、那条循环 10 分钟一轮,所以整份结果在进程里缓存 30 秒,同时进来的请求等同
// 一次计算。
//
// 没有参数:离截止多久、品类、「只看自选」都是页面拿到整份以后自己筛的,自选的市场 id 不
// 上传。别的参数不看。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec(跟着生成时刻走):页面一分钟拉一次,内容没变就答 304。注意尾盘表里的 secs、apr
// 跟着 nowSec 走,每次生成都会变一点,所以这一页多半拿到的是 200;一份压完二三十 KB。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(req, "yield", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readYieldBoard(db, Math.floor(Date.now() / 1000));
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
    console.error("[/api/yield] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
