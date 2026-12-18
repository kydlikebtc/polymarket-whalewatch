import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import { readPerpsBoard } from "../../../../lib/perps/board";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续总表(/perps,Y6 / T27)的页面接口。公开、零上游:全部从采集循环存下的本地表现读
// (lib/perps/board.ts)。整份结果在进程里缓存 60 秒;ETag 不看 updatedAt,内容没变答 304。
// 永续数据这一期只在页面上:这条接口不进契约文档、OpenAPI 和 MCP。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-board",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readPerpsBoard(db, Math.floor(Date.now() / 1000));
        const { updatedAt: _updatedAt, ...content } = board;
        return packJson(board, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/perps/board] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
