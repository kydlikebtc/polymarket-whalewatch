import { packedResponse } from "../../../../lib/packedJson";
import { discoveryPacks } from "../source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 发现页的证据明细:地址 → 近 30 天的渠道证据(新的在前,每个钱包最多 30 条)。页面展开一行或者
// 搜索时才取;和 /api/discovery 是同一次计算(../source.ts)。
export async function GET(req: Request) {
  try {
    return packedResponse(req, (await discoveryPacks()).evidence);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/discovery/evidence] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
