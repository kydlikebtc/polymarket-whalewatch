import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_UPDOWN_SETTINGS,
  getUpdownSettings,
  setUpdownSettings,
  STRATEGY_KEY_RE,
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
  // 单独关闭的策略(键 = `${coin}_${duration}`,与 settings 归一化同一个正则);落库时只留币种在 coins 里的。
  // 可选:不带的旧客户端沿用库里的值(见 POST),不会把单独关闭的策略悄悄全打开。
  disabledKeys: z.array(z.string().regex(STRATEGY_KEY_RE)).max(80).optional(),
  // 不对公众露出的策略:键格式、上限与「不带 = 沿用、带 [] = 全露出」都同 disabledKeys,两组各管各的。
  hiddenKeys: z.array(z.string().regex(STRATEGY_KEY_RE)).max(80).optional(),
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
    // 盘口编号漏更新(Y3):近 24 小时关掉的连接合计;连接关闭时才落库。
    seq24h: db
      .prepare(
        `SELECT COUNT(*) AS sessions, COALESCE(SUM(seq_gaps), 0) AS gaps, COALESCE(SUM(seq_stale), 0) AS stale,
                COALESCE(SUM(resync_ms), 0) AS resyncMs, COALESCE(SUM(CASE WHEN seq_gaps > 0 THEN 1 ELSE 0 END), 0) AS gapSessions
           FROM updown_sessions WHERE closed_at >= ?`,
      )
      .get(dayAgo),
    // 每个市场一条连接(2026-10-14 起):一轮 5 分钟就有十几条,列最近 40 条。LEFT JOIN 取市场 slug ——
    // 旧版按 5 分钟窗口开的行没有 condition_id,slug 为 null(运营页只显示窗口时间)。
    sessions: db
      .prepare(
        `SELECT s.id, s.condition_id, m.slug, s.window_start, s.opened_at, s.closed_at, s.assets, s.msgs, s.reconnects,
                s.downtime_ms, s.errors, s.skipped, s.error, s.last_close, s.seq_gaps, s.seq_stale, s.resync_ms
           FROM updown_sessions s LEFT JOIN updown_markets m ON m.condition_id = s.condition_id
          ORDER BY s.id DESC LIMIT 40`,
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
    // 请求体不带 disabledKeys / hiddenKeys(旧客户端)= 沿用库里的值;带 [] 才是全开 / 全露出。
    const current = getUpdownSettings(db);
    const disabledKeys = body.disabledKeys ?? current.disabledKeys;
    const hiddenKeys = body.hiddenKeys ?? current.hiddenKeys;
    setUpdownSettings(db, { ...body, disabledKeys, hiddenKeys });
    const out = payload(db);
    const saved = out.settings; // 归一化后真正落库的值(键只留币种在 coins 里的)
    console.log(
      `[updown] settings saved enabled=${saved.enabled} coins=${saved.coins.length} public=${saved.publicVisible} ` +
        `disabled=[${saved.disabledKeys.join(",")}] hidden=[${saved.hiddenKeys.join(",")}]` +
        `${body.disabledKeys ? "" : " (disabledKeys kept)"}${body.hiddenKeys ? "" : " (hiddenKeys kept)"}`,
    );
    return Response.json(out);
  } finally {
    db.close();
  }
}
