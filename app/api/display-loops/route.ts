import { openDb } from "../../../lib/db";
import { readDisplayLoops } from "../../../lib/displayLoops";
import type { DisplayLoopsResponse } from "../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 展示型循环的运行状态(2026-11-04,公开,无鉴权 —— 与 /api/health 同一受众)。
// 持仓快照、组合单、未平仓量三条循环不打心跳,停了不让 /api/health 变红;这里把它们
// 的上一轮和数据时刻单独答出来,/status 的「展示页的数据」一块渲染的就是本响应。
// **不是存活探针**:有循环过期也答 200 —— 判过期的是 stale / staleLoops 字段。
// 零上游,口径见 lib/displayLoops.ts。
export async function GET() {
  try {
    const db = openDb(process.env.DASH_DB || "data.sqlite");
    try {
      return Response.json(
        readDisplayLoops(
          db,
          Math.floor(Date.now() / 1000),
        ) satisfies DisplayLoopsResponse,
      );
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/display-loops] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
