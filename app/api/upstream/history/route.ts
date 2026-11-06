import { openDb } from "../../../../lib/db";
import { readUpstreamLagHistory } from "../../../../lib/upstreamLag";
import type { UpstreamHistoryResponse } from "../../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 上游延迟曲线(2026-11-04,公开,无鉴权 —— 与 /api/upstream 同一受众)。引擎每分钟
// 问一次 Polymarket 的 /v2/status、记一行,这里读近 24 小时:逐分钟的结论与延迟、
// 汇总和异常时段。读的是本地表,零上游;一分钟才多一行,所以允许缓存 60 秒。
// 「此刻」的读数仍是 /api/upstream。口径见 lib/upstreamLag.ts。
export async function GET() {
  try {
    const db = openDb(process.env.DASH_DB || "data.sqlite");
    try {
      return Response.json(
        readUpstreamLagHistory(
          db,
          Math.floor(Date.now() / 1000),
        ) satisfies UpstreamHistoryResponse,
        { headers: { "Cache-Control": "public, max-age=60" } },
      );
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/api/upstream/history] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
