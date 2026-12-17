import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import { readFundingBoard } from "../../../../lib/perps/funding";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 资金费率看板(/perps/funding,Y7 / T28)的页面接口。公开、零上游:排行和 7 天热力格都从本地表读
// (lib/perps/funding.ts readFundingBoard)。整份结果在进程里缓存 60 秒;ETag 不看 updatedAt,内容没变答 304。
// 永续数据这一期只在页面上:这条接口不进契约文档、OpenAPI 和 MCP。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 1);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "perps-funding",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache("all", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readFundingBoard(db, Math.floor(Date.now() / 1000));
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
    console.error("[/api/perps/funding] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
