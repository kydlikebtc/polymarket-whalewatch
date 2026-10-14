import { gunzipSync } from "node:zlib";
import type { DB } from "../db";
import type { PathJson } from "./path";
import type { UpdownSettings } from "./settings";
import { DURATION_SEC, DURATIONS, marketTypeKey } from "./slugs";
import {
  aggregateCells,
  equitySeries,
  triggerTimingBuckets,
  type CellStats,
  type DailyRow,
  type TimingBucket,
} from "./stats";
import { getRecorderStatus, utcDay, type UpdownCycleRow } from "./store";
import type { Duration, Fill, Scenario, Side, Trigger, Variant } from "./types";
import { VARIANTS } from "./variants";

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
  /** 本次请求可见的变体码(主组,或主组 + 对照组);轮明细与日汇总都只在这个集合内取。 */
  allowedCodes: string[];
  /**
   * 本次请求可见的策略键(`${coin}_${duration}`,同 slugs.marketTypeKey):匿名 = settings.visibleStrategyKeys,
   * 日汇总 / 曲线 / 轮明细 / 止损时点分布 / 导出都只在这个集合内取;null = 不限(管理员 / 管理预览)。
   */
  allowedKeys: string[] | null;
}

const SCENARIOS: Scenario[] = ["no_trigger", "loser_stopped", "winner_stopped", "both_stopped"];
const FLAGS = ["early_trigger", "partial", "unfilled"];

function intParam(v: string | null, dflt: number, lo: number, hi: number): number {
  // Number(null) === 0,缺参会被钳到下限;缺参 / 空串必须回默认。
  const n = v == null || v.trim() === "" ? Number.NaN : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

/**
 * 币种 / 周期筛选:格式不合法的回 null(不限)。coin 与 duration 都带、而它们拼成的键不在 allowedKeys 里
 * (未露出,或根本没有这条策略 —— 两者同形,不让人借此试探藏了什么)→ 两者都回落不限,keyNotVisible = true。
 */
function parseStrategyFilter(
  p: URLSearchParams,
  allowedKeys: readonly string[] | null,
): { coin: string | null; duration: Duration | null; keyNotVisible: boolean } {
  const coinRaw = (p.get("coin") ?? "").trim().toLowerCase();
  const durRaw = p.get("duration");
  const coin = /^[a-z0-9]{2,10}$/.test(coinRaw) ? coinRaw : null;
  const duration: Duration | null = durRaw === "5m" || durRaw === "15m" ? durRaw : null;
  if (allowedKeys != null && coin != null && duration != null && !allowedKeys.includes(marketTypeKey(coin, duration))) {
    return { coin: null, duration: null, keyNotVisible: true };
  }
  return { coin, duration, keyNotVisible: false };
}

export function parseUpdownQuery(
  p: URLSearchParams,
  opts: { includeControlAllowed: boolean; variants?: readonly Variant[]; allowedKeys?: readonly string[] | null },
): UpdownQuery {
  const pool = opts.variants ?? VARIANTS;
  const includeControl = opts.includeControlAllowed && p.get("control") === "1";
  const allowedCodes = pool.filter((v) => includeControl || v.primary).map((v) => v.code);
  const primary = pool.find((v) => v.primary)?.code ?? "stop10_keep";
  const variantRaw = p.get("variant") ?? primary;
  // 不在可见集合里的变体(对照组对未授权访客)一律回落到主变体,而不是原样放行。
  const variant = allowedCodes.includes(variantRaw) ? variantRaw : primary;
  const allowedKeys = opts.allowedKeys == null ? null : [...opts.allowedKeys];
  // 未露出的策略同理:点名它的 coin + duration 回落成不限(查询层另按 allowedKeys 兜底)。
  const { coin, duration } = parseStrategyFilter(p, allowedKeys);
  const scRaw = p.get("scenario");
  const flagRaw = p.get("flag");
  const stRaw = p.get("status");
  return {
    variant,
    coin,
    duration,
    scenario: SCENARIOS.includes(scRaw as Scenario) ? (scRaw as Scenario) : null,
    flag: flagRaw && FLAGS.includes(flagRaw) ? flagRaw : null,
    status: stRaw === "void" || stRaw === "all" ? stRaw : "settled",
    days: intParam(p.get("days"), 30, 1, 365),
    page: intParam(p.get("page"), 1, 1, 100_000),
    pageSize: intParam(p.get("pageSize"), 50, 1, 200),
    includeControl,
    allowedCodes,
    allowedKeys,
  };
}

/** 策略键的 SQL 条件(轮表别名 c);allowedKeys 为 null(不限)时不加条件。空集由调用方先短路。 */
function keyClause(allowedKeys: readonly string[] | null): { sql: string[]; args: string[] } {
  if (allowedKeys == null) return { sql: [], args: [] };
  return { sql: [`(c.coin || '_' || c.duration) IN (${allowedKeys.map(() => "?").join(",")})`], args: [...allowedKeys] };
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
  /** 首个止损触发距窗口起点的秒数(3 位小数,来自 trigger_offset_sec 列);null = 未触发。 */
  triggerOffsetSec: number | null;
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
    triggerOffsetSec: r.trigger_offset_sec ?? null,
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
  // 一条都不露出:不必查。
  if (q.allowedKeys != null && q.allowedKeys.length === 0) return { rows: [], total: 0 };
  const where: string[] = ["c.window_start >= ?", "c.variant = ?"];
  const args: (string | number)[] = [sinceSec, q.variant];
  // 兜底:哪怕 variant 被改成不可见的码,也只在可见集合内取。
  where.push(`c.variant IN (${q.allowedCodes.map(() => "?").join(",")})`);
  args.push(...q.allowedCodes);
  // 同理只在露出的策略里取(coin / duration 被改回未露出的键也拿不到)。
  const keys = keyClause(q.allowedKeys);
  where.push(...keys.sql);
  args.push(...keys.args);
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
  where.push(statusClause(q.status));
  const sql = `FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id WHERE ${where.join(" AND ")}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(...args) as { n: number }).n;
  const rows = db
    .prepare(`SELECT c.*, m.slug, m.winner ${sql} ORDER BY ${CYCLE_ORDER} LIMIT ? OFFSET ?`)
    .all(...args, q.pageSize, (q.page - 1) * q.pageSize) as JoinedCycleRow[];
  return { rows: rows.map(rowToCycleView), total };
}

/** 轮明细与导出共用的状态条件:'all' = 已结算 + 剔除,不含还在进行的 armed / ended 轮。 */
function statusClause(status: UpdownQuery["status"]): string {
  if (status === "settled") return "c.status = 'settled'";
  if (status === "void") return "c.status = 'void'";
  return "c.status IN ('settled','void')";
}

/** 轮明细与导出同一个排序:新窗口在前,同窗口按变体码、再按 id 倒序。 */
const CYCLE_ORDER = "c.window_start DESC, c.variant, c.id DESC";

/** /api/updown/cycles.csv 单次最多导出的行数;超出时截断(取最新的),响应带 X-Truncated。 */
export const CYCLES_EXPORT_MAX_ROWS = 50_000;

export interface CyclesExportQuery {
  /** 导出哪些变体:请求带了 variant → 只这一个(经 parseUpdownQuery 校验,不可见回落主变体);没带 → 本次全部可见变体。 */
  codes: string[];
  coin: string | null;
  duration: Duration | null;
  /** 默认 all(与 /api/updown 默认 settled 不同):导出要能看到哪些窗口被剔除了。 */
  status: UpdownQuery["status"];
  days: number;
  /** 可导出的策略键(同 UpdownQuery.allowedKeys);null = 不限(管理员)。 */
  allowedKeys: string[] | null;
  /**
   * 请求点名的 coin + duration 不在 allowedKeys 里(未露出,或没有这条策略)。coin / duration 已回落不限,
   * 但把「不限」的全量当成所点名策略的导出是错的 —— 路由据此直接 404(与隐藏态同形)。管理员恒 false。
   */
  keyNotVisible: boolean;
}

/** 导出参数:coin / duration / days 的解析与可见变体 / 策略集合(allowedCodes / allowedKeys)全部复用 parseUpdownQuery。 */
export function parseCyclesExportQuery(
  p: URLSearchParams,
  opts: { includeControlAllowed: boolean; variants?: readonly Variant[]; allowedKeys?: readonly string[] | null },
): CyclesExportQuery {
  const base = parseUpdownQuery(p, opts);
  const st = p.get("status");
  return {
    codes: (p.get("variant") ?? "").trim() === "" ? base.allowedCodes : [base.variant],
    coin: base.coin,
    duration: base.duration,
    status: st === "settled" || st === "void" ? st : "all",
    days: base.days,
    allowedKeys: base.allowedKeys,
    keyNotVisible: parseStrategyFilter(p, base.allowedKeys).keyNotVisible,
  };
}

/**
 * 导出用的轮列表:不分页,排序同轮明细(新的在前),最多 limit 行;多出来的截掉并报 truncated。
 * since 与轮明细同口径(按秒,window_start ≥ sinceSec)。
 */
export function listCyclesForExport(
  db: DB,
  q: CyclesExportQuery,
  sinceSec: number,
  limit: number = CYCLES_EXPORT_MAX_ROWS,
): { rows: CycleView[]; truncated: boolean } {
  if (q.codes.length === 0) return { rows: [], truncated: false };
  if (q.allowedKeys != null && q.allowedKeys.length === 0) return { rows: [], truncated: false };
  const keys = keyClause(q.allowedKeys);
  const where = [
    "c.window_start >= ?",
    `c.variant IN (${q.codes.map(() => "?").join(",")})`,
    ...keys.sql,
    ...(q.coin ? ["c.coin = ?"] : []),
    ...(q.duration ? ["c.duration = ?"] : []),
    statusClause(q.status),
  ];
  const args: (string | number)[] = [
    sinceSec,
    ...q.codes,
    ...keys.args,
    ...(q.coin ? [q.coin] : []),
    ...(q.duration ? [q.duration] : []),
  ];
  const rows = db
    .prepare(
      `SELECT c.*, m.slug, m.winner FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id
        WHERE ${where.join(" AND ")} ORDER BY ${CYCLE_ORDER} LIMIT ?`,
    )
    .all(...args, limit + 1) as JoinedCycleRow[];
  return { rows: rows.slice(0, limit).map(rowToCycleView), truncated: rows.length > limit };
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
  /** 发现层连续找不到市场的批次数(诊断)。 */
  discoveryFailStreak: number;
  /** 发现层停滞秒数;≥ 600 时引擎已扣心跳,/api/health 将判红。 */
  discoveryStallSec: number;
}

export interface UpdownView {
  recorder: RecorderStatusView;
  summary: { markets: number; settledCycles: number; voidCycles: number; primary: CellStats | null };
  cells: CellStats[];
  totals: CellStats[];
  curves: Record<string, { day: string; cum: number }[]>;
  cycles: { rows: CycleView[]; total: number; page: number; pageSize: number };
  variants: Variant[];
  /**
   * 币种(设置顺序)。管理员 = 全部配置的币;匿名只列至少有一条露出策略的币 —— 全集减去 visibleKeys 就能推出
   * 藏了哪些,所以两条都未露出的币不出现。页面按 visibleKeys 出行,coins 只是缺该字段的旧响应的兜底。
   */
  coins: string[];
  notional: Record<Duration, number>;
  /** 当前执行延迟设置(毫秒);页面免责声明照它写,运营改了就跟着变。 */
  execDelayMs: number;
  /**
   * 单独关闭的策略键(settings.disabledKeys,如 `btc_5m`;[] = 全开):页面据此给这些策略挂「已停用」、
   * 不让它们参与「领先」评定。所有可见者都给,但匿名只给露出的键(未露出的键一个都不出现)。
   * 总开关的状态在 recorder.enabled,不在这里。
   */
  disabledKeys: string[];
  /**
   * 本次响应实际包含的策略键,按 coins × [5m, 15m] 的顺序:管理员 = 全部配置的策略,匿名 = 露出的策略。
   * 页面的策略行按它生成(未露出的策略对匿名整条不出现)。
   */
  visibleKeys: string[];
  /**
   * 未露出的策略键(settings.hiddenKeys):只有不限可见范围的请求(管理员 / 管理预览,allowedKeys = null)
   * 给真实值,页面据此挂「未露出」;匿名恒 [],不泄露藏了什么。
   */
  hiddenKeys: string[];
  /**
   * 止损时点分布(10 桶,见 stats.triggerTimingBuckets):只在查询同时带 coin 与 duration 时给(详情弹窗),
   * 否则 null。与 cells / curves 一样不受轮明细的结局 / 标记 / 状态筛选与分页影响。
   */
  triggerTiming: TimingBucket[] | null;
  query: UpdownQuery;
  generatedAt: number;
}

/**
 * 止损时点分布:该变体 · 币种 · 周期、已结算且触发的轮(不分页,不读 fills / triggers JSON)。时间窗按 UTC 日对齐,
 * 与日汇总(战绩全景 / 结局分布)同一批轮 —— 轮明细按秒截 since,首日会少半天,两边的触发轮数就对不上了。
 * 轮明细只留 cycleRetentionDays(默认 90 天),而日汇总永久保留:窗口按 UTC 日对齐到 since 当天零点,
 * days ≥ 保留期时首日不全(约 0.5–1%),这里只数得到还留着的轮。
 */
function triggerTimingOf(db: DB, q: UpdownQuery, sinceSec: number): TimingBucket[] | null {
  if (!q.coin || !q.duration) return null;
  // 未露出的策略没有分布(parseUpdownQuery 已把点名它的查询回落成不限;这里兜住改写过的查询)。
  if (q.allowedKeys != null && !q.allowedKeys.includes(marketTypeKey(q.coin, q.duration))) return null;
  const dayStartSec = Math.floor(sinceSec / 86_400) * 86_400;
  const rows = db
    .prepare(
      `SELECT c.trigger_offset_sec, c.scenario, c.status, c.pnl_net, c.pnl_gross,
              CASE m.winner WHEN 0 THEN c.up_sold WHEN 1 THEN c.down_sold ELSE 0 END AS winner_sold
         FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id
        WHERE c.variant = ? AND c.variant IN (${q.allowedCodes.map(() => "?").join(",")})
          AND c.coin = ? AND c.duration = ? AND c.window_start >= ?
          AND c.status = 'settled' AND c.trigger_offset_sec IS NOT NULL`,
    )
    .all(q.variant, ...q.allowedCodes, q.coin, q.duration, dayStartSec) as {
    trigger_offset_sec: number | null;
    scenario: Scenario | null;
    status: string;
    pnl_net: number | null;
    pnl_gross: number | null;
    winner_sold: number;
  }[];
  return triggerTimingBuckets(
    rows.map((r) => ({
      triggerOffsetSec: r.trigger_offset_sec,
      scenario: r.scenario,
      status: r.status,
      pnlNet: r.pnl_net,
      pnlGross: r.pnl_gross,
      winnerSold: r.winner_sold,
    })),
    DURATION_SEC[q.duration],
  );
}

export function buildUpdownView(
  db: DB,
  q: UpdownQuery,
  settings: UpdownSettings,
  nowSec: number = Math.floor(Date.now() / 1000),
): UpdownView {
  const sinceSec = nowSec - q.days * 86_400;
  const codes = q.allowedCodes;
  const variants = VARIANTS.filter((v) => codes.includes(v.code));
  const placeholders = codes.map(() => "?").join(",");
  // 逐条露出:日汇总在内存里按键过滤后再聚合,所以 cells / totals / summary(KPI)/ curves 都只含可见策略。
  const allowed = q.allowedKeys == null ? null : new Set(q.allowedKeys);
  const visible = (coin: string, d: Duration) => allowed == null || allowed.has(marketTypeKey(coin, d));
  const daily = (
    db
      .prepare(`SELECT * FROM updown_daily WHERE day >= ? AND variant IN (${placeholders}) ORDER BY day`)
      .all(utcDay(sinceSec), ...codes) as DailyRow[]
  ).filter((r) => visible(r.coin, r.duration));
  const visibleKeys = settings.coins.flatMap((c) => DURATIONS.filter((d) => visible(c, d)).map((d) => marketTypeKey(c, d)));
  const cells = aggregateCells(daily, "cell");
  const totals = aggregateCells(daily, "variant");
  const curves: Record<string, { day: string; cum: number }[]> = {};
  for (const [k, series] of equitySeries(daily.filter((r) => r.variant === q.variant))) curves[k] = series;
  const status = getRecorderStatus(db);
  const count = (sql: string, ...args: (string | number)[]) =>
    (db.prepare(sql).get(...args) as { n: number }).n;
  // 状态行可能来自旧版本引擎或损坏:缺 sessions 时按空处理,不让整个视图 500。
  const sessions = Array.isArray(status?.sessions) ? status.sessions : [];
  const lastMsgMs = sessions.reduce<number | null>(
    (m, s) => (s.lastMsgMs != null && (m == null || s.lastMsgMs > m) ? s.lastMsgMs : m),
    null,
  );
  const primaryTotals = totals.find((t) => t.variant === (variants.find((v) => v.primary)?.code ?? "stop10_keep")) ?? null;
  return {
    recorder: {
      enabled: status?.enabled ?? false,
      updatedAt: status?.updatedAt ?? null,
      connected: sessions.filter((s) => s.connected).length,
      liveMarkets: status?.liveMarkets ?? 0,
      msgsPerSec: status?.msgsPerSec ?? null,
      lastMsgAgeSec: lastMsgMs != null ? Math.max(0, nowSec - Math.floor(lastMsgMs / 1000)) : null,
      // 与 store.listSettleable 同一谓词:只数还要去问 gamma 的市场(全 void 的不算)。
      pendingSettlement: count(
        `SELECT COUNT(*) AS n FROM updown_markets m WHERE m.status = 'ended'
           AND EXISTS (SELECT 1 FROM updown_cycles c WHERE c.condition_id = m.condition_id AND c.status = 'ended')`,
      ),
      stuck: count("SELECT COUNT(*) AS n FROM updown_markets WHERE status = 'stuck'"),
      discoveryFailStreak: status?.discoveryFailStreak ?? 0,
      discoveryStallSec: status?.discoveryStallSec ?? 0,
    },
    // 汇总与矩阵同源(日汇总),口径一致:已记录窗口 = 主变体的 结算 + 剔除 轮数(每个市场恰一轮)。
    summary: {
      markets: primaryTotals ? primaryTotals.n + primaryTotals.nVoid : 0,
      settledCycles: totals.reduce((a, t) => a + t.n, 0),
      voidCycles: totals.reduce((a, t) => a + t.nVoid, 0),
      primary: primaryTotals,
    },
    cells,
    totals,
    curves,
    cycles: { ...listCycles(db, q, sinceSec), page: q.page, pageSize: q.pageSize },
    variants,
    // 匿名:两条都未露出的币不列(见 UpdownView.coins);管理员全集。
    coins: settings.coins.filter((c) => DURATIONS.some((d) => visible(c, d))),
    notional: settings.notional,
    execDelayMs: settings.execDelayMs,
    disabledKeys: settings.disabledKeys.filter((k) => allowed == null || allowed.has(k)),
    visibleKeys,
    hiddenKeys: allowed == null ? [...settings.hiddenKeys] : [],
    triggerTiming: triggerTimingOf(db, q, sinceSec),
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

/** path_gz(store.endMarket 写入的 gzip)→ PathJson;解不开 / 不是 JSON 记一行警告并按「无路径」处理,不让回放 500。 */
function decodePath(gz: Buffer | null, cycleId: number): PathJson | null {
  if (gz == null) return null;
  try {
    return JSON.parse(gunzipSync(gz).toString("utf8")) as PathJson;
  } catch (e) {
    console.warn(
      `[updown] cycle ${cycleId}: path_gz undecodable (${gz.length} bytes): ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}

/**
 * allowedCodes 给了就只放行可见变体的轮(对照组对未授权访客 → null);allowedKeys 给了(非 null)就只放行
 * 露出策略的轮(未露出 → null,路由 404 与不存在的 id 同形)。
 */
export function getCycleDetail(
  db: DB,
  id: number,
  allowedCodes?: readonly string[],
  allowedKeys?: readonly string[] | null,
): CycleDetail | null {
  // 可见性下推进 WHERE:不可见的轮与不存在的 id 走同一条路(都查不到行),不为前者读 path_gz、也不在 JS 里分叉。
  // 空集 = 一个都不放行,与 id 无关,直接返回。
  if ((allowedCodes && allowedCodes.length === 0) || (allowedKeys != null && allowedKeys.length === 0)) return null;
  const where = ["c.id = ?"];
  const args: (string | number)[] = [id];
  if (allowedCodes) {
    where.push(`c.variant IN (${allowedCodes.map(() => "?").join(",")})`);
    args.push(...allowedCodes);
  }
  const keys = keyClause(allowedKeys ?? null);
  where.push(...keys.sql);
  args.push(...keys.args);
  const r = db
    .prepare(
      `SELECT c.*, m.slug, m.winner, m.window_end, m.downtime_sec, m.msg_count, m.path_gz
         FROM updown_cycles c JOIN updown_markets m ON m.condition_id = c.condition_id WHERE ${where.join(" AND ")}`,
    )
    .get(...args) as
    | (JoinedCycleRow & { window_end: number; downtime_sec: number; msg_count: number; path_gz: Buffer | null })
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
    path: decodePath(r.path_gz, r.id),
  };
}
