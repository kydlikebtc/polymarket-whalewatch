import { NO_SLOW_PARTS } from "../../../lib/discoveryView";
import { packedResponse } from "../../../lib/packedJson";
import { discoveryPacks } from "./source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The discovery funnel read-model: candidate wallets (30d evidence window,
// status derived — never stored) plus the program's pool output. All
// aggregation lives in lib/discoveryView (tested); ./source caches it. The
// per-wallet evidence detail is a second endpoint (./evidence), fetched when a
// row is opened or a search needs it.
export async function GET(req: Request) {
  try {
    return packedResponse(req, (await discoveryPacks()).rows);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/discovery] failed:", message);
    return Response.json({
      candidates: [],
      admitted: [],
      counts: { evidenceRows: 0, candidateWallets: 0, admitted: 0 },
      // 错误兜底与真实视图同形(additive 键也要在):渲染侧对 undefined 有
      // 防御,这里补空壳让「接口报错」与「记分卡没数据」在 UI 上可区分。
      scorecard: NO_SLOW_PARTS.scorecard,
      league: NO_SLOW_PARTS.league,
      error: message,
    });
  }
}
