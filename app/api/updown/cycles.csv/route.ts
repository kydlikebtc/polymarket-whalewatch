import { resolveActor } from "../../../../lib/actor";
import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { buildCyclesCsv, cyclesCsvFilename } from "../../../../lib/updown/csv";
import { listCyclesForExport, parseCyclesExportQuery } from "../../../../lib/updown/read";
import { getUpdownSettings, visibleStrategyKeys } from "../../../../lib/updown/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /updown 轮明细的 CSV 导出(止损时点统计批次,2026-10-14):给策略优化拿去本地分析的批量出口,
// 零上游、只读库。参数 coin / duration / days(默认 30、上限 365)/ status(settled|void|all,默认 all)/
// variant(不带 = 本次全部可见变体),单次最多 CYCLES_EXPORT_MAX_ROWS 行(超出截掉最旧的、带 X-Truncated)。
//
// 可见性与 /api/updown 一致:publicVisible 关时非管理员 404 {visible:false};对照组码同 parseUpdownQuery
// 的 allowedCodes;未露出的策略(settings.hiddenKeys)对非管理员整条不导,点名它(或根本不存在)的
// coin + duration 同样 404 {visible:false},而不是回落成全量导出。限流从紧(同 /api/dataset/record.csv):
// 正常用法是「拿一次、本地分析」。
// 站内导出,不在 docs/api-access.md 的契约里(与 /api/updown 同款,只在 §16 变更记录登记)。
export async function GET(req: Request) {
  const vary = { Vary: "x-admin-token, cookie" };
  const limited = guardExpensive(req, "updown-csv", { perIp: 6, global: 30 }, {});
  if (limited) {
    return new Response("rate limited — retry in a minute", {
      status: 429,
      headers: { ...vary, "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const settings = getUpdownSettings(db);
    const admin = resolveActor(req, db)?.kind === "admin";
    if (!settings.publicVisible && !admin) {
      return Response.json({ visible: false }, { status: 404, headers: vary });
    }
    const q = parseCyclesExportQuery(new URL(req.url).searchParams, {
      includeControlAllowed: admin || settings.showControlGroup,
      allowedKeys: admin ? null : visibleStrategyKeys(settings),
    });
    // 点名的策略不露出:与整页隐藏同形(匿名 404 不记日志,同上)。
    if (q.keyNotVisible) {
      return Response.json({ visible: false }, { status: 404, headers: vary });
    }
    const startedMs = Date.now();
    const { rows, truncated } = listCyclesForExport(db, q, Math.floor(startedMs / 1000) - q.days * 86_400);
    const csv = buildCyclesCsv(rows);
    console.log(
      `[updown] cycles.csv rows=${rows.length}${truncated ? " TRUNCATED" : ""} variants=${q.codes.join("|") || "-"} ` +
        `coin=${q.coin ?? "all"} duration=${q.duration ?? "all"} days=${q.days} status=${q.status} ` +
        `admin=${admin} ${Date.now() - startedMs}ms`,
    );
    return new Response(csv, {
      headers: {
        ...vary,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${cyclesCsvFilename(q)}"`,
        "Cache-Control": "private, max-age=60",
        ...(truncated ? { "X-Truncated": "1" } : {}),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[updown] cycles.csv export failed: ${message}`);
    return new Response("export unavailable", {
      status: 500,
      headers: { ...vary, "Content-Type": "text/plain; charset=utf-8" },
    });
  } finally {
    db?.close();
  }
}
