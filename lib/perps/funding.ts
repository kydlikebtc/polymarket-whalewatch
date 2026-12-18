import { z } from "zod";
import type { DB } from "../db";
import { discordPublicUrl } from "../discordConfig";
import {
  notificationLimits,
  type NotificationEvent,
  type NotificationKind,
} from "../notifications";
import { logSwitch, onOff } from "../switchLog";
import { getDiscordIdentity } from "../userIdentities";
import { getUser } from "../users";
import { perpsSlug, readPerpsBoard, type PerpsBoardRow } from "./board";
import { hourOf } from "./store";

// 永续资金费率看板（Y7，T28，2026-12-17）和「资金费率提醒」规则类型 perps_funding。
//
// 看板三块，全部读本站自己的表，零上游：
// - 当前费率排行：最新行情里费率最高的 10 个（正的，多头付空头）和最低的 10 个（负的）。
// - 品种 × 小时热力格：最近 168 个整点小时（7 天），每格是那一小时最后一分钟的费率（perps_series_1h）；
//   本站没读到的小时是空格（斜纹），不是 0。不读上游的 funding 历史接口：本站从 T7 开始记，够 7 天。
// - 单品种曲线：品种页同一份小时表（/api/perps/instrument/<symbol>）。
//
// 规则 perps_funding：某个品种的每期费率绝对值不低于设定值（默认 0.05%；上游的结算间隔是 1 小时，所以
// 页面上写成每小时）就通知，同一个用户、同一个品种 6 小时内只通知一次。规则存在 perps_funding_rules（一人
// 一条），不放进 watch_rules：回退到之前的代码时，那边的规则解析认不出新类型会让整张规则表读不出来（T15 的
// 教训）；放在这里，旧代码看不到它。已经排进队的通知，旧代码按 watch_rules 找收件人，找不到就不发。
// 站点开关 perps_funding_alerts 默认关：关着时每小时那一轮不跑，用户也不能新开。付费档可用（和别的外发
// 通知一样）。永续数据不进告警台账、战绩和信号总线。

export const PERPS_FUNDING_KEY = "perps_funding_alerts";
export const PERPS_FUNDING_KIND = "perps_funding";
/** 门槛：每期费率的绝对值，单位是百分比（0.05 = 0.05%）。 */
export const FUNDING_PCT_DEFAULT = 0.05;
export const FUNDING_PCT_MIN = 0.01;
export const FUNDING_PCT_MAX = 1;
export const FUNDING_COOLDOWN_SEC = 6 * 3600;
export const FUNDING_STEP_SEC = 3600;
/** 一条规则最多点名几个品种；不点名 = 全部。 */
export const FUNDING_INSTRUMENTS_MAX = 20;
/** 判断用的行情多久以内算新鲜（采集每分钟一轮）。 */
export const FUNDING_FRESH_SEC = 15 * 60;
export const FUNDING_GRID_HOURS = 168;
export const FUNDING_RANK_N = 10;
const EPS = 1e-9;

// ------------------------------------------------------------------ 看板

export interface FundingRankRow {
  slug: string;
  display: string;
  category: PerpsBoardRow["category"];
  fundingRate: number;
  fundingAnnual: number | null;
  fundingIntervalSec: number;
  fundingIntervalAssumed: boolean;
  oiUsd: number | null;
}

export interface FundingGridRow {
  slug: string;
  display: string;
  category: PerpsBoardRow["category"];
  /** 和 hours 一一对应；null 是本站这一小时没读到。 */
  cells: (number | null)[];
  /** 有读数的格子里绝对值最大的那个（带符号）。 */
  peak: number | null;
}

export interface FundingBoard {
  updatedAt: number;
  asOf: number | null;
  stale: boolean;
  positive: FundingRankRow[];
  negative: FundingRankRow[];
  /** 每一列的整点（小时开始的时刻），从旧到新。 */
  hours: number[];
  grid: FundingGridRow[];
  /** 小时表最早的一小时：本站从这时开始记。 */
  recordedSince: number | null;
  thresholdPct: number;
}

const rankRow = (r: PerpsBoardRow): FundingRankRow => ({
  slug: r.slug,
  display: r.display,
  category: r.category,
  fundingRate: r.fundingRate!,
  fundingAnnual: r.fundingAnnual,
  fundingIntervalSec: r.fundingIntervalSec,
  fundingIntervalAssumed: r.fundingIntervalAssumed,
  oiUsd: r.oiUsd,
});

export function readFundingBoard(db: DB, nowSec: number): FundingBoard {
  const board = readPerpsBoard(db, nowSec);
  const withRate = board.rows.filter((r) => r.fundingRate != null);
  const positive = withRate
    .filter((r) => r.fundingRate! > 0)
    .sort((a, b) => b.fundingRate! - a.fundingRate!)
    .slice(0, FUNDING_RANK_N)
    .map(rankRow);
  const negative = withRate
    .filter((r) => r.fundingRate! < 0)
    .sort((a, b) => a.fundingRate! - b.fundingRate!)
    .slice(0, FUNDING_RANK_N)
    .map(rankRow);
  // 最后一个整点小时（这一小时还没走完，汇总要等它结束）。
  const last = hourOf(nowSec) - 3600;
  const first = last - (FUNDING_GRID_HOURS - 1) * 3600;
  const hours = Array.from(
    { length: FUNDING_GRID_HOURS },
    (_, i) => first + i * 3600,
  );
  const byInst = new Map<number, Map<number, number | null>>();
  for (const r of db
    .prepare(
      "SELECT instrument_id, hour, funding_rate FROM perps_series_1h WHERE hour >= ? AND hour <= ?",
    )
    .all(first, last) as {
    instrument_id: number;
    hour: number;
    funding_rate: number | null;
  }[]) {
    let m = byInst.get(r.instrument_id);
    if (!m) byInst.set(r.instrument_id, (m = new Map()));
    m.set(r.hour, r.funding_rate);
  }
  const grid = board.rows.map((r) => {
    const m = byInst.get(r.instrumentId);
    const cells = hours.map((h) => m?.get(h) ?? null);
    let peak: number | null = null;
    for (const c of cells)
      if (c != null && (peak == null || Math.abs(c) > Math.abs(peak))) peak = c;
    return {
      slug: r.slug,
      display: r.display,
      category: r.category,
      cells,
      peak,
    };
  });
  const since = db
    .prepare("SELECT MIN(hour) AS h FROM perps_series_1h")
    .get() as { h: number | null };
  return {
    updatedAt: nowSec,
    asOf: board.asOf,
    stale: board.stale,
    positive,
    negative,
    hours,
    grid,
    recordedSince: since.h ?? null,
    thresholdPct: FUNDING_PCT_DEFAULT,
  };
}

// ------------------------------------------------------------------ 站点开关

export function getPerpsFundingAlerts(db: DB): boolean {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(PERPS_FUNDING_KEY) as { value: string } | undefined;
    return row?.value === "1";
  } catch {
    return false;
  }
}

export function setPerpsFundingAlerts(db: DB, on: boolean): void {
  logSwitch(db, PERPS_FUNDING_KEY, onOff(getPerpsFundingAlerts(db)), onOff(on));
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(PERPS_FUNDING_KEY, on ? "1" : "0");
}

// ------------------------------------------------------------------ 规则

export class PerpsFundingError extends Error {
  constructor(
    message: string,
    readonly code: "closed" | "tier" | "channel" | "invalid",
  ) {
    super(message);
  }
}

export const FUNDING_CHANNELS = ["inbox", "telegram", "discord"] as const;
export type FundingChannel = (typeof FUNDING_CHANNELS)[number];

export const PerpsFundingInput = z.object({
  pct: z
    .number()
    .finite()
    .min(FUNDING_PCT_MIN)
    .max(FUNDING_PCT_MAX)
    .default(FUNDING_PCT_DEFAULT),
  instruments: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9._-]{1,40}$/),
    )
    .max(FUNDING_INSTRUMENTS_MAX)
    .default([]),
  channels: z.array(z.enum(FUNDING_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface PerpsFundingRule {
  pct: number;
  /** 品种页路径段（symbol 小写）；空 = 全部品种。 */
  instruments: string[];
  channels: FundingChannel[];
  active: boolean;
  createdAt: number;
  startsAt: number;
}

function parseList<T extends string>(
  raw: string,
  item: z.ZodType<T>,
  fallback: T[],
): T[] {
  try {
    const p = z.array(item).safeParse(JSON.parse(raw));
    return p.success ? p.data : fallback;
  } catch {
    return fallback;
  }
}

export function getPerpsFundingRule(
  db: DB,
  userId: number,
): PerpsFundingRule | null {
  const r = db
    .prepare(
      "SELECT pct, instruments, channels, active, created_at, starts_at FROM perps_funding_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        pct: number;
        instruments: string;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  const channels = parseList(r.channels, z.enum(FUNDING_CHANNELS), ["inbox"]);
  return {
    pct: r.pct,
    instruments: parseList(r.instruments, z.string(), []),
    channels: channels.length ? channels : ["inbox"],
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/**
 * 存或改这条提醒。打开时：站点开关要开着、账户正常、付费档、选的渠道要绑好。关掉随时可以。starts_at 每次存都
 * 重置：存之前已经超过门槛的品种，下一轮照样会推（判断看的是那一刻的费率，不是「翻过来」）。
 */
export function savePerpsFundingRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): PerpsFundingRule {
  const parsed = PerpsFundingInput.safeParse(input);
  if (!parsed.success) throw new PerpsFundingError("设置不对", "invalid");
  const v = parsed.data;
  const channels = [...new Set(v.channels)];
  const instruments = [...new Set(v.instruments.map(perpsSlug))];
  if (v.active) {
    if (!getPerpsFundingAlerts(db))
      throw new PerpsFundingError("资金费率提醒还没开放", "closed");
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new PerpsFundingError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels)
      throw new PerpsFundingError("资金费率提醒需要有效会员", "tier");
    if (channels.includes("telegram") && !user.tgChatId)
      throw new PerpsFundingError("请先绑定 Telegram", "channel");
    if (channels.includes("discord") && !getDiscordIdentity(db, userId))
      throw new PerpsFundingError("请先绑定 Discord", "channel");
  }
  db.prepare(
    `INSERT INTO perps_funding_rules(user_id, pct, instruments, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET pct = excluded.pct, instruments = excluded.instruments,
       channels = excluded.channels, active = excluded.active, starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.pct,
    JSON.stringify(instruments),
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getPerpsFundingRule(db, userId)!;
}

export function deletePerpsFundingRule(db: DB, userId: number): boolean {
  return (
    db.prepare("DELETE FROM perps_funding_rules WHERE user_id = ?").run(userId)
      .changes > 0
  );
}

/** 每期费率（小数）的绝对值到没到门槛（百分比）。读不到不算。 */
export function fundingTriggered(
  rate: number | null | undefined,
  pct: number,
): boolean {
  return (
    rate != null && Number.isFinite(rate) && Math.abs(rate) * 100 >= pct - EPS
  );
}

const pctText = (rate: number) =>
  `${rate < 0 ? "−" : "+"}${(Math.abs(rate) * 100).toFixed(4)}%`;

export interface FundingInstrument {
  instrumentId: number;
  slug: string;
  display: string;
  fundingRate: number | null;
  fundingAnnual: number | null;
  fundingIntervalSec: number;
}

export function fundingNotice(
  inst: FundingInstrument,
  pct: number,
  nowSec: number,
): NotificationEvent {
  const rate = inst.fundingRate!;
  const base = discordPublicUrl();
  const per =
    inst.fundingIntervalSec === 3600
      ? "每小时一期"
      : `每 ${Math.round(inst.fundingIntervalSec / 360) / 10} 小时一期`;
  const annual =
    inst.fundingAnnual != null
      ? `，年化约 ${inst.fundingAnnual < 0 ? "−" : "+"}${Math.round(Math.abs(inst.fundingAnnual) * 100).toLocaleString("en-US")}%`
      : "";
  const content = [
    `永续资金费率 · ${inst.display}`,
    `${inst.display} 当期资金费率 ${pctText(rate)}（${per}${annual}），绝对值超过你设的 ${pct}%。`,
    rate > 0
      ? "正的费率是多头付给空头：做多的人每期在付钱。"
      : "负的费率是空头付给多头：做空的人每期在付钱。",
    "只陈述读数，不是交易建议；同一个品种 6 小时内只提醒一次。",
  ].join("\n");
  return {
    eventKey: `perpsfund:${inst.instrumentId}:${hourOf(nowSec)}`,
    // 不在 NOTIFICATION_KINDS 里（那张表是 watch_rules 的规则种类，见文件头）。
    kind: PERPS_FUNDING_KIND as unknown as NotificationKind,
    emittedAt: nowSec,
    title: `资金费率 ${pctText(rate)}：${inst.display}`,
    content,
    url: base ? `${base}/perps/${inst.slug}` : null,
    conditionId: null,
    wallets: [],
    category: null,
    usd: null,
    walletCount: null,
    strategyId: null,
  };
}

/** 这个用户 6 小时内有没有收过这个品种的提醒。 */
function inCooldown(
  db: DB,
  userId: number,
  instrumentId: number,
  nowSec: number,
): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM user_notifications WHERE owner_user_id = ? AND event_key LIKE ? AND emitted_at > ? LIMIT 1",
      )
      .get(
        userId,
        `perpsfund:${instrumentId}:%`,
        nowSec - FUNDING_COOLDOWN_SEC,
      ) != null
  );
}

function enqueue(
  db: DB,
  userId: number,
  rule: PerpsFundingRule,
  event: NotificationEvent,
  nowSec: number,
): boolean {
  if (event.emittedAt <= rule.startsAt) return false;
  const limits = notificationLimits(db, userId, nowSec);
  return db.transaction(() => {
    const inserted = db
      .prepare(
        "INSERT OR IGNORE INTO user_notifications(owner_user_id,event_key,kind,event_json,emitted_at,available_at,render_due) VALUES(?,?,?,?,?,?,NULL)",
      )
      .run(
        userId,
        event.eventKey,
        event.kind,
        JSON.stringify(event),
        event.emittedAt,
        event.emittedAt + limits.delaySec,
      ).changes;
    if (!inserted) return false;
    const n = db
      .prepare(
        "SELECT id, available_at FROM user_notifications WHERE owner_user_id=? AND event_key=?",
      )
      .get(userId, event.eventKey) as { id: number; available_at: number };
    if (limits.privateChannels) {
      for (const c of rule.channels) {
        if (c === "inbox") continue;
        db.prepare(
          "INSERT OR IGNORE INTO notification_jobs(notification_id,channel,due_at) VALUES(?,?,?)",
        ).run(n.id, c, n.available_at);
      }
    }
    return true;
  })();
}

export interface FundingPassResult {
  skipped: "switch_off" | "stale" | null;
  rules: number;
  instruments: number;
  over: number;
  cooled: number;
  notices: number;
}

/** 开着提醒、账户正常、付费档的用户。 */
function eligibleRules(
  db: DB,
  nowSec: number,
): { userId: number; rule: PerpsFundingRule }[] {
  const ids = db
    .prepare(
      "SELECT user_id FROM perps_funding_rules WHERE active = 1 ORDER BY created_at, user_id",
    )
    .all() as { user_id: number }[];
  const out: { userId: number; rule: PerpsFundingRule }[] = [];
  for (const { user_id } of ids) {
    const user = getUser(db, user_id);
    if (!user || user.status !== "active") continue;
    if (!notificationLimits(db, user_id, nowSec).privateChannels) continue;
    const rule = getPerpsFundingRule(db, user_id);
    if (rule?.active) out.push({ userId: user_id, rule });
  }
  return out;
}

/** 每小时一轮：读最新行情里的费率，按每条规则的门槛和品种筛，冷却 6 小时。零上游。 */
export function runPerpsFundingPass(db: DB, nowSec: number): FundingPassResult {
  const out: FundingPassResult = {
    skipped: null,
    rules: 0,
    instruments: 0,
    over: 0,
    cooled: 0,
    notices: 0,
  };
  if (!getPerpsFundingAlerts(db)) return { ...out, skipped: "switch_off" };
  const rows = readPerpsBoard(db, nowSec).rows.filter(
    (r) => nowSec - r.updatedAt <= FUNDING_FRESH_SEC,
  );
  out.instruments = rows.length;
  if (!rows.length) return { ...out, skipped: "stale" };
  const rules = eligibleRules(db, nowSec);
  out.rules = rules.length;
  for (const { userId, rule } of rules) {
    const pick = new Set(rule.instruments);
    for (const r of rows) {
      if (pick.size && !pick.has(r.slug)) continue;
      if (!fundingTriggered(r.fundingRate, rule.pct)) continue;
      out.over++;
      if (inCooldown(db, userId, r.instrumentId, nowSec)) {
        out.cooled++;
        continue;
      }
      if (enqueue(db, userId, rule, fundingNotice(r, rule.pct, nowSec), nowSec))
        out.notices++;
    }
  }
  return out;
}

const RUN_KEY = "perps_funding_run";

export function recordFundingRun(
  db: DB,
  r: FundingPassResult,
  nowSec: number,
): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

export interface PerpsFundingStatus {
  open: boolean;
  /** 开着的规则数，其中符合条件（账户正常、付费档）的用户数。 */
  rules: number;
  users: number;
  lastRun: (FundingPassResult & { at: number }) | null;
}

export function readPerpsFundingStatus(
  db: DB,
  nowSec: number,
): PerpsFundingStatus {
  const { n } = db
    .prepare("SELECT COUNT(*) AS n FROM perps_funding_rules WHERE active = 1")
    .get() as { n: number };
  let lastRun: PerpsFundingStatus["lastRun"] = null;
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(RUN_KEY) as { value: string } | undefined;
    if (row) lastRun = JSON.parse(row.value);
  } catch {
    lastRun = null;
  }
  return {
    open: getPerpsFundingAlerts(db),
    rules: n,
    users: eligibleRules(db, nowSec).length,
    lastRun,
  };
}

export function perpsFundingGateText(s: PerpsFundingStatus): string {
  return `开着资金费率提醒的 ${s.users} 人（${s.rules} 条规则）`;
}

export function perpsFundingLogLine(r: FundingPassResult): string {
  return r.skipped
    ? `[perps-funding] pass skipped (${r.skipped})`
    : `[perps-funding] pass: ${r.rules} rules, ${r.instruments} instruments, ${r.over} over threshold, ${r.cooled} cooling down, ${r.notices} notices`;
}
