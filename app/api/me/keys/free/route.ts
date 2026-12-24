import { requireUserId } from "../../../../../lib/actor";
import { issueApiKey } from "../../../../../lib/apiKeys";
import { issueFreeApiKey } from "../../../../../lib/apiPlanStore";
import { openDb } from "../../../../../lib/db";
import { clampSelfServeScopes } from "../../../../../lib/selfServeKeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 「领免费 key」(Y30,T23):/developers/pricing 和「我的 → API key」上的按钮。开关
// api_free_keys_open(默认开,R19)关着时只发给买了 API 套餐的人;一人一把,一天最多领 3 次,Free 套餐,延迟档,自助可选的全部范围。主人只来自 session。

export async function POST(req: Request) {
  const db = openDb(process.env.DASH_DB || "data.sqlite");
  try {
    const userId = requireUserId(req, db);
    if (userId == null)
      return Response.json({ error: "未登录" }, { status: 401 });
    const scopes = clampSelfServeScopes(undefined) ?? [];
    const r = issueFreeApiKey(db, userId, scopes, (opts) =>
      issueApiKey(db, opts),
    );
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
    return Response.json({
      id: r.id,
      key: r.key,
      plan: "free",
      tier: "delayed",
      scopes: r.scopes,
      notice: "明文 key 只显示这一次,库中仅存哈希 — 请立即保存",
    });
  } finally {
    db.close();
  }
}
