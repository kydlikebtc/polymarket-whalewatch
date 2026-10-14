import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_UPDOWN_SETTINGS,
  getUpdownSettings,
  setUpdownSettings,
} from "../../../../lib/updown/settings";
import { getRecorderStatus } from "../../../../lib/updown/store";
import { VARIANTS } from "../../../../lib/updown/variants";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「涨跌模拟」分区的数据接口。与 admin/follow-display 同一姿态:
// checkWriteAccess → guardExpensive → zod → openDb;只管配置与运营概览,
// 战绩走 /api/updown(带令牌拿全量),不在这里再聚合一遍。

const Body = z.object({
  enabled: z.boolean(),
  coins: z.array(z.string().regex(/^[a-z0-9]{2,10}$/i)).min(1).max(40),
  // 与 settings.normalize 的区间一致:越界在这里就 400,而不是落库时被静默重置。
  notional: z.object({ "5m": z.number().min(1).max(10_000), "15m": z.number().min(1).max(10_000) }),
  execDelayMs: z.number().int().min(0).max(5000),
  publicVisible: z.boolean(),
  showControlGroup: z.boolean(),
  pathRetentionDays: z.number().int().min(1).max(365),
  cycleRetentionDays: z.number().int().min(1).max(3650),
});

const LIMITS = { perIp: 60, global: 120 };

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function overview(db: ReturnType<typeof openDash>) {
  const count = (sql: string, ...args: number[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  const dayAgo = Math.floor(Date.now() / 1000) - 86_400;
  const byStatus = Object.fromEntries(
    (db.prepare("SELECT status, COUNT(*) AS n FROM updown_markets GROUP BY status").all() as { status: string; n: number }[]).map((r) => [r.status, r.n]),
  );
  // 路径存储(gzip 后的字节数 / 还存着路径的市场数):部署后核对库增长不必上主机。
  // COUNT(path_gz) 只数非 NULL;空表时 SUM 是 NULL → 0。
  const path = db
    .prepare("SELECT COALESCE(SUM(LENGTH(path_gz)), 0) AS bytes, COUNT(path_gz) AS markets FROM updown_markets")
    .get() as { bytes: number; markets: number };
  return {
    byStatus,
    settled24h: count("SELECT COUNT(*) AS n FROM updown_cycles WHERE status = 'settled' AND settled_at >= ?", dayAgo),
    void24h: count("SELECT COUNT(*) AS n FROM updown_cycles WHERE status = 'void' AND window_start >= ?", dayAgo),
    pathBytes: path.bytes,
    pathMarkets: path.markets,
    sessions: db
      .prepare(
        "SELECT id, window_start, opened_at, closed_at, assets, msgs, reconnects, downtime_ms, errors, skipped, error FROM updown_sessions ORDER BY id DESC LIMIT 10",
      )
      .all(),
  };
}

function payload(db: ReturnType<typeof openDash>) {
  return {
    settings: getUpdownSettings(db),
    defaults: DEFAULT_UPDOWN_SETTINGS,
    variants: VARIANTS,
    status: getRecorderStatus(db),
    overview: overview(db),
  };
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-updown", LIMITS, {});
  if (limited) return limited;
  const db = openDash();
  try {
    return Response.json(payload(db));
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) return Response.json({ error: access.error }, { status: access.status });
  const limited = guardExpensive(req, "admin-updown", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const db = openDash();
  try {
    setUpdownSettings(db, body);
    console.log(`[updown] settings saved enabled=${body.enabled} coins=${body.coins.length} public=${body.publicVisible}`);
    return Response.json(payload(db));
  } finally {
    db.close();
  }
}
