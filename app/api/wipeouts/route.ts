import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  DEFAULT_FILTER_WINDOW,
  FILTER_PARAM,
  parseFilterWindow,
} from "../../../lib/siteFilterRules";
import { readWipeoutBoard } from "../../../lib/wipeoutBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 结算清零页(/wipeouts,Coinglass 方向第三期 G26)。公开、零上游:只读引擎每 10 分钟记下的
// 结算清零记录(settle_wipeout、settle_wipeout_loser,lib/wipeoutBoard.ts),几毫秒。整份结果
// 在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 一个参数 win:时间窗(1h / 4h / 24h / 7d,默认 24h),是全局筛选(lib/siteFilterRules.ts)
// 那几档,每一档各缓存一份。认不出来的答 400,不悄悄换成默认值。品类和「只看自选」不是参数:
// 页面拿到整份自己筛,自选的市场 id 不上传。别的参数不看。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec(跟着生成时刻走);时间窗到最近一轮记录为止,别的数只在新的一轮跑过以后才变,
// 页面一分钟拉一次,两轮之间答 304。stale 在 ETag 里:引擎停了,下一次就是 200 和新的标记。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 4);

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get(FILTER_PARAM.win);
  const win = raw == null ? DEFAULT_FILTER_WINDOW : parseFilterWindow(raw);
  if (!win) return Response.json({ error: "bad win" }, { status: 400 });
  const limited = guardExpensive(
    req,
    "wipeouts",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache(win, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readWipeoutBoard(db, Math.floor(Date.now() / 1000), win);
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
    console.error("[/api/wipeouts] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
