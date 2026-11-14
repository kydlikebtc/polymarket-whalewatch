import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import { createPromiseCache } from "../../../../lib/promiseCache";
import { readRecordHistory } from "../../../../lib/recordHistory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /record 顶上的战绩曲线(图表化 V28)。站内专用,不进契约。已公开发布、已结算的信号按档位、
// 按天累计等额纸面盈亏,加每月命中率(lib/recordHistory.ts)。零上游,只读本地台账;结算一天
// 才几条,整份缓存 5 分钟,数没变答 304。限流和 /api/record 一样。

const CACHE_TTL_MS = 300_000;
const packs = createPromiseCache<PackedJson>(CACHE_TTL_MS);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "record-history",
    { perIp: 60, global: 300 },
    { lines: [] },
  );
  if (limited) return limited;
  try {
    const packed = await packs("record-history", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const body = readRecordHistory(db);
        // 生成时刻每次都变,不算内容变化:ETag 只看其余部分。
        const { updatedAt: _at, ...rest } = body;
        return packJson(body, rest);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=300",
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/record/history] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
