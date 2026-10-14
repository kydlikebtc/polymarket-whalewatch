import { resolveActor } from "../../../lib/actor";
import { openDb } from "../../../lib/db";
import { buildUpdownView, parseUpdownQuery } from "../../../lib/updown/read";
import { getUpdownSettings, visibleStrategyKeys } from "../../../lib/updown/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /updown 页面馈送:零上游调用,只读库(日汇总 + 轮明细 + config 里的录制器状态)。
//
// 可见性:settings.publicVisible 关时,非管理员只得到 {visible:false},页面据此渲染
// 「尚未公开」空态;管理员(x-admin-token,见 lib/actor)永远全量。对照组变体
// (第二阶段)只有运营打开 showControlGroup 或管理员请求时才进响应。
// 逐条露出(settings.hiddenKeys):非管理员的 allowedKeys = visibleStrategyKeys,未露出的策略在
// 格 / 曲线 / 轮明细 / KPI 汇总里整条不出现,hiddenKeys 恒 [];管理员 allowedKeys = null(全量 + 真实 hiddenKeys)。
// 页面馈送,不在 docs/api-access.md 的契约里(与 /api/follow 同款)。
export async function GET(req: Request) {
  const headers = { Vary: "x-admin-token, cookie" };
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const settings = getUpdownSettings(db);
    const admin = resolveActor(req, db)?.kind === "admin";
    if (!settings.publicVisible && !admin) {
      return Response.json({ visible: false, admin: false }, { headers });
    }
    const q = parseUpdownQuery(new URL(req.url).searchParams, {
      includeControlAllowed: admin || settings.showControlGroup,
      allowedKeys: admin ? null : visibleStrategyKeys(settings),
    });
    return Response.json({ visible: true, admin, ...buildUpdownView(db, q, settings) }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/updown] failed:", message);
    // 与其它页面馈送同款:HTTP 200 + error 字段,页面画错误提示而不是裸 500。
    return Response.json({ visible: false, admin: false, error: message }, { headers });
  } finally {
    db?.close();
  }
}
