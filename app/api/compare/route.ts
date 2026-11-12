import { guardExpensive } from "../../../lib/apiGuard";
import { readCompareBoard } from "../../../lib/compareBoard";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 跨平台价差(/compare,Coinglass 方向第五期 G18)。公开、零上游:Kalshi 一边是本站那条循环
// 每 10 分钟读好存下的配对和报价,Polymarket 一边从行情快照现读(lib/compareBoard.ts),几
// 毫秒。整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 没有参数:品类、「只看自选」、价差大小、两边都有挂单都是页面拿到整份以后自己筛的,自选的
// 市场 id 不上传。别的参数不看。
//
// 这是页面自己的接口,不在对外的数据接口、OpenAPI 和 MCP 里:没找到 Kalshi 对转载行情数据
// 的许可条款,Kalshi 的数只在页面上展示(标明来源、链回 Kalshi)。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec:报价 10 分钟才换一轮、快照 5 分钟一轮,页面一分钟拉一次,内容没变就答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "compare",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readCompareBoard(db, Math.floor(Date.now() / 1000));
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
    console.error("[/api/compare] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
