import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { FLOW_BASIS_PARAM, parseBasisParam } from "../../../lib/flowBasisRules";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import { readWhalesBoard } from "../../../lib/whalesBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 鲸鱼排行(/whales,Coinglass 方向第三期 ⑥ G19)。公开、零上游:池内钱包从本地的池子、
// 战绩缓存和持仓快照读,四张官方榜从引擎每 10 分钟读一次存下的表读(lib/whalesBoard.ts),
// 最上面两块大单面板(⑥b G22、G9)读资金流小时桶 series_flow_hour 最多 672 行
// (lib/whaleFlow.ts),合起来几毫秒。持仓一小时一拍、官方榜 10 分钟一轮、小时桶一小时
// 读全一个小时,所以整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 只有一个参数 basis(拆单聚合 S24,P22):不带或者 fill 是原来那一份,一个字节都不变;
// order 在 flow 里多给一块 order,大单金额分档按合单另算一份(热力格和别的都不变)。认不出来
// 答 400,不悄悄换成默认值。看哪张榜、品类、搜索词、排序都是页面拿到整份以后自己切的。别的
// 参数不看。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec(跟着生成时刻走),别的数只跟着池子、快照、榜和读全了的大单小时换:页面一分钟拉
// 一次,两次更新之间答 304。
const CACHE_TTL_MS = 30_000;
// 两份:按单笔(键 all,和原来同一个)、按合单。
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 2);

export async function GET(req: Request) {
  const basis = parseBasisParam(
    new URL(req.url).searchParams.get(FLOW_BASIS_PARAM),
  );
  if (!basis) {
    return Response.json({ error: "bad basis" }, { status: 400 });
  }
  const limited = guardExpensive(req, "whales", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  try {
    const packed = await cache(
      basis === "order" ? "order" : "all",
      async () => {
        const db = openDb(process.env.DASH_DB ?? "data.sqlite");
        try {
          const board = readWhalesBoard(
            db,
            Math.floor(Date.now() / 1000),
            basis,
          );
          const { nowSec: _nowSec, ...content } = board;
          return packJson(board, content);
        } finally {
          db.close();
        }
      },
    );
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/whales] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
