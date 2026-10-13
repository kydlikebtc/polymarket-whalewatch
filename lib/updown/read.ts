import type { DB } from "../db";
import type { PathJson } from "./path";
import type { UpdownSettings } from "./settings";
import { aggregateCells, equitySeries, type CellStats, type DailyRow } from "./stats";
import { getRecorderStatus, utcDay, type UpdownCycleRow } from "./store";
import type { Duration, Fill, Scenario, Side, Trigger, Variant } from "./types";
import { VARIANTS, enabledVariants } from "./variants";

export interface UpdownQuery {
  variant: string;
  coin: string | null;
  duration: Duration | null;
  scenario: Scenario | null;
  flag: string | null;
  status: "settled" | "void" | "all";
  days: number;
  page: number;
  pageSize: number;
  includeControl: boolean;
}

const SCENARIOS: Scenario[] = ["no_trigger", "loser_stopped", "winner_stopped", "both_stopped"];
const FLAGS = ["early_trigger", "partial", "unfilled"];

function intParam(v: string | null, dflt: number, lo: number, hi: number): number {
  // 缺参 / 空串回默认:Number(null) 与 Number("") 都是 0(有限),不拦就被钳到下限。
  const n = v == null || v.trim() === "" ? NaN : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export function parseUpdownQuery(
  p: URLSearchParams,
  opts: { includeControlAllowed: boolean },
): UpdownQuery {
  const variantRaw = p.get("variant") ?? "stop10_keep";
  const variant = VARIANTS.some((v) => v.code === variantRaw) ? variantRaw : "stop10_keep";
  const coinRaw = (p.get("coin") ?? "").trim().toLowerCase();
  const durRaw = p.get("duration");
  const scRaw = p.get("scenario");
  const flagRaw = p.get("flag");
  const stRaw = p.get("status");
  return {
    variant,
    coin: /^[a-z0-9]{2,10}$/.test(coinRaw) ? coinRaw : null,
    duration: durRaw === "5m" || durRaw === "15m" ? durRaw : null,
    scenario: SCENARIOS.includes(scRaw as Scenario) ? (scRaw as Scenario) : null,
    flag: flagRaw && FLAGS.includes(flagRaw) ? flagRaw : null,
    status: stRaw === "void" || stRaw === "all" ? stRaw : "settled",
    days: intParam(p.get("days"), 30, 1, 365),
    page: intParam(p.get("page"), 1, 1, 100_000),
    pageSize: intParam(p.get("pageSize"), 50, 1, 200),
    includeControl: opts.includeControlAllowed && p.get("control") === "1",
  };
}

export interface CycleView {
  id: number;
  conditionId: string;
  slug: string;
  variant: string;
  coin: string;
  duration: Duration;
  windowStart: number;
  notional: number;
  shares: number;
  status: string;
  scenario: Scenario | null;
  flags: string[];
  fills: Fill[];
  triggers: Trigger[];
  proceeds: number;
  feeUsd: number | null;
  slippageUsd: number;
  redeemUsd: number | null;
  pnlGross: number | null;
  pnlNet: number | null;
  winner: Side | null;
  voidReason: string | null;
}

type JoinedCycleRow = UpdownCycleRow & { slug: string; winner: number | null };

function parseJson<T>(s: string, fallback: T): T {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export function rowToCycleView(r: JoinedCycleRow): CycleView {
  return {
    id: r.id,
    conditionId: r.condition_id,
    slug: r.slug,
    variant: r.variant,
    coin: r.coin,
    duration: r.duration,
    windowStart: r.window_start,
    notional: r.notional,
    shares: r.shares,
    status: r.status,
    scenario: (r.scenario as Scenario | null) ?? null,
    flags: parseJson<string[]>(r.flags_json, []),
    fills: parseJson<Fill[]>(r.fills_json, []),
    triggers: parseJson<Trigger[]>(r.triggers_json, []),
    proceeds: r.proceeds,
    feeUsd: r.fee_usd,
    slippageUsd: r.slippage_usd,
    redeemUsd: r.redeem_usd,
    pnlGross: r.pnl_gross,
    pnlNet: r.pnl_net,
    winner: r.winner == null ? null : r.winner === 0 ? "up" : "down",
    voidReason: r.void_reason,
  };
}

export function listCycles(
  db: DB,
  q: UpdownQuery,
  sinceSec: number,
): { rows: CycleView[]; total: number } {
  const where: string[] = ["c.window_start >= ?"];
  const args: (string | number)[] = [sinceSec];
  if (q.includeControl) {
    where.push("c.variant = ?");
    args.push(q.variant);
  } else {
    where.push("c.variant = ?");
    args.push(q.variant);
  }
  if (q.coin) {
    where.push("c.coin = ?");
    args.push(q.coin);
  }
  if (q.duration) {
    where.push("c.duration = ?");
    args.push(q.duration);
  }
  if (q.scenario) {
    where.push("c.scenario = ?");
    args.push(q.scenario);
  }
  if (q.flag) {
    where.push("c.flags_json LIKE ?");
    args.push(`%"${q.flag}"%`);
  }
  if (q.status === "settled") where.push("c.status = 'settled'");
  else if (q.status === "void") where.push("c.status = 'void'");
  else where.push("c.status IN ('settled','void')");
  const sql = `FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id WHERE ${where.join(" AND ")}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(...args) as { n: number }).n;
  const rows = db
    .prepare(`SELECT c.*, m.slug, m.winner ${sql} ORDER BY c.window_start DESC, c.variant LIMIT ? OFFSET ?`)
    .all(...args, q.pageSize, (q.page - 1) * q.pageSize) as JoinedCycleRow[];
  return { rows: rows.map(rowToCycleView), total };
}

export interface RecorderStatusView {
  enabled: boolean;
  updatedAt: number | null;
  connected: number;
  liveMarkets: number;
  msgsPerSec: number | null;
  lastMsgAgeSec: number | null;
  pendingSettlement: number;
  stuck: number;
}

export interface UpdownView {
  recorder: RecorderStatusView;
  summary: { markets: number; settledCycles: number; voidCycles: number; primary: CellStats | null };
  cells: CellStats[];
  totals: CellStats[];
  curves: Record<string, { day: string; cum: number }[]>;
  cycles: { rows: CycleView[]; total: number; page: number; pageSize: number };
  variants: Variant[];
  coins: string[];
  notional: Record<Duration, number>;
  query: UpdownQuery;
  generatedAt: number;
}

export function buildUpdownView(
  db: DB,
  q: UpdownQuery,
  settings: UpdownSettings,
  nowSec: number = Math.floor(Date.now() / 1000),
): UpdownView {
  const sinceSec = nowSec - q.days * 86_400;
  const variants = enabledVariants(q.includeControl);
  const codes = variants.map((v) => v.code);
  const placeholders = codes.map(() => "?").join(",");
  const daily = db
    .prepare(`SELECT * FROM updown_daily WHERE day >= ? AND variant IN (${placeholders}) ORDER BY day`)
    .all(utcDay(sinceSec), ...codes) as DailyRow[];
  const cells = aggregateCells(daily, "cell");
  const totals = aggregateCells(daily, "variant");
  const curves: Record<string, { day: string; cum: number }[]> = {};
  for (const [k, series] of equitySeries(daily.filter((r) => r.variant === q.variant))) curves[k] = series;
  const status = getRecorderStatus(db);
  const count = (sql: string, ...args: (string | number)[]) =>
    (db.prepare(sql).get(...args) as { n: number }).n;
  const lastMsgMs = status?.sessions.reduce<number | null>(
    (m, s) => (s.lastMsgMs != null && (m == null || s.lastMsgMs > m) ? s.lastMsgMs : m),
    null,
  );
  return {
    recorder: {
      enabled: status?.enabled ?? false,
      updatedAt: status?.updatedAt ?? null,
      connected: status?.sessions.filter((s) => s.connected).length ?? 0,
      liveMarkets: status?.liveMarkets ?? 0,
      msgsPerSec: status?.msgsPerSec ?? null,
      lastMsgAgeSec: lastMsgMs != null ? Math.max(0, nowSec - Math.floor(lastMsgMs / 1000)) : null,
      pendingSettlement: count("SELECT COUNT(*) AS n FROM updown_markets WHERE status = 'ended'"),
      stuck: count("SELECT COUNT(*) AS n FROM updown_markets WHERE status = 'stuck'"),
    },
    summary: {
      markets: count("SELECT COUNT(*) AS n FROM updown_markets WHERE window_start >= ?", sinceSec),
      settledCycles: count(
        "SELECT COUNT(*) AS n FROM updown_cycles WHERE status = 'settled' AND window_start >= ?",
        sinceSec,
      ),
      voidCycles: count(
        "SELECT COUNT(*) AS n FROM updown_cycles WHERE status = 'void' AND window_start >= ?",
        sinceSec,
      ),
      primary: totals.find((t) => t.variant === "stop10_keep") ?? null,
    },
    cells,
    totals,
    curves,
    cycles: { ...listCycles(db, q, sinceSec), page: q.page, pageSize: q.pageSize },
    variants,
    coins: settings.coins,
    notional: settings.notional,
    query: q,
    generatedAt: nowSec,
  };
}

export interface CycleDetail {
  cycle: CycleView;
  market: {
    slug: string;
    coin: string;
    duration: Duration;
    windowStart: number;
    windowEnd: number;
    winner: Side | null;
    downtimeSec: number;
    msgCount: number;
  };
  path: PathJson | null;
}

export function getCycleDetail(db: DB, id: number): CycleDetail | null {
  const r = db
    .prepare(
      `SELECT c.*, m.slug, m.winner, m.window_end, m.downtime_sec, m.msg_count, m.path_json
         FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id WHERE c.id = ?`,
    )
    .get(id) as
    | (JoinedCycleRow & { window_end: number; downtime_sec: number; msg_count: number; path_json: string | null })
    | undefined;
  if (!r) return null;
  const cycle = rowToCycleView(r);
  return {
    cycle,
    market: {
      slug: r.slug,
      coin: r.coin,
      duration: r.duration,
      windowStart: r.window_start,
      windowEnd: r.window_end,
      winner: cycle.winner,
      downtimeSec: r.downtime_sec,
      msgCount: r.msg_count,
    },
    path: r.path_json ? parseJson<PathJson | null>(r.path_json, null) : null,
  };
}
