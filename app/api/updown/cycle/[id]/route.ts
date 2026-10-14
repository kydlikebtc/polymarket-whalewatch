import { resolveActor } from "../../../../../lib/actor";
import { openDb } from "../../../../../lib/db";
import { getCycleDetail } from "../../../../../lib/updown/read";
import { getUpdownSettings, visibleStrategyKeys } from "../../../../../lib/updown/settings";
import { VARIANTS } from "../../../../../lib/updown/variants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 单轮详情(含该窗口价格路径)供回放弹窗。可见性规则与 /api/updown 一致:轮所属策略未露出时
 * 非管理员 404(与不存在的 id 同形),管理员照常。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { Vary: "x-admin-token, cookie" };
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "invalid id" }, { status: 400, headers });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const settings = getUpdownSettings(db);
    const admin = resolveActor(req, db)?.kind === "admin";
    if (!settings.publicVisible && !admin) {
      return Response.json({ visible: false }, { status: 404, headers });
    }
    const allowed = VARIANTS.filter((v) => admin || settings.showControlGroup || v.primary).map((v) => v.code);
    const detail = getCycleDetail(db, id, allowed, admin ? null : visibleStrategyKeys(settings));
    if (!detail) return Response.json({ error: "not found" }, { status: 404, headers });
    return Response.json({ visible: true, ...detail }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[/api/updown/cycle] failed:", message);
    return Response.json({ error: message }, { status: 500, headers });
  } finally {
    db?.close();
  }
}
