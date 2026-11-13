import { guardExpensive } from "../../../lib/apiGuard";
import { readCalendarBoard } from "../../../lib/calendarBoard";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 结算与开赛日历(/calendar,Coinglass 方向第三期 G25)。公开、零上游:从本地的行情快照
// 和本站查好的结算进度现算(lib/calendarBoard.ts),大约 45 毫秒。快照 5 分钟才换一轮,
// 所以整份结果在进程里缓存 30 秒,同时进来的请求等同一次计算。
//
// 没有参数:品类和「只看自选」是页面拿到整份以后自己筛的,自选的市场 id 不上传;分天
// 要用访客自己的时区,也是页面的事。别的参数不看。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec、until 和 waveUntil(都跟着生成时刻走):页面一分钟拉一次,内容没变就答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "calendar",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readCalendarBoard(db, Math.floor(Date.now() / 1000));
        const {
          nowSec: _nowSec,
          until: _until,
          waveUntil: _waveUntil,
          ...content
        } = board;
        return packJson(board, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/calendar] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
