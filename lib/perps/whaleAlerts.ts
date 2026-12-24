import { z } from "zod";
import type { DB } from "../db";
import {
  notificationLimits,
  type NotificationEvent,
  type NotificationKind,
} from "../notifications";
import { logSwitch, onOff } from "../switchLog";
import { getDiscordIdentity } from "../userIdentities";
import { getUser } from "../users";
import { perpsSlug } from "./board";
import {
  PERPS_EVENT_MIN_USD,
  PERPS_EVENT_TYPES,
  type PerpsEventType,
} from "./events";
import { enqueueOwnNotice } from "./notify";
import {
  channelPick,
  composeWhaleDigest,
  getPerpsWhaleAlerts,
  PERPS_WHALE_KEY,
  PERPS_WHALE_KIND,
  PERPS_WHALE_ON_AT_KEY,
  perpsWhaleOnAt,
  readWhaleEvents,
  WHALE_FOOTER,
  WHALE_SIDE_ZH,
  WHALE_TYPE_ZH,
  whaleLine,
  whaleUrl,
  type WhaleEvent,
} from "./whaleChannel";

// 永续大户动作推送（Y8，T30，2026-12-17）：个人规则 perps_whale 和 Telegram 频道类型 perps_whale。
// Discord 频道事件在 lib/perps/whaleChannel.ts（discordEvents 引那边）。
//
// 事件来源是 T29 的 perps_events（每 5 分钟一轮仓位，两轮比出开仓、加仓、减仓、平仓、反手）。引擎在每轮仓位
// 写完、事件认完以后跑一次 runPerpsWhalePass：
// - 游标 perps_whale_cursor 记处理到哪一轮。开关关着时游标照走：打开以后只推打开之后的轮次，不补。
// - 个人规则：一人一条（perps_whale_rules，不进 watch_rules，原因同 T28），可以设最低名义价值、品种、方向、
//   事件类型。付费档可用，默认不建。一个人一轮最多 WHALE_PER_USER_PASS 条（名义价值大的先），多的这一轮丢掉。
// - Telegram：这一轮名义价值 ≥ $250k 的前 10 条合成一条，发给勾了 perps_whale 的目标（默认不勾）。
// 关口 P2（lib/perps/falseCheck.ts）连续几天「可以开」就自动打开，误报变多自动关（lib/autoSwitch.ts）；运营者
// 在管理页上也能翻。

export const PERPS_WHALE_CURSOR_KEY = "perps_whale_cursor";
export const WHALE_USD_DEFAULT = 250_000;
/** 规则最低金额的下限就是事件本身的下限（榜没读全时开平仓不低于 $50k）。 */
export const WHALE_USD_MIN = PERPS_EVENT_MIN_USD;
export const WHALE_USD_MAX = 1e9;
export const WHALE_INSTRUMENTS_MAX = 20;
/** 一个人一轮最多几条通知。 */
export const WHALE_PER_USER_PASS = 10;

export {
  getPerpsWhaleAlerts,
  PERPS_WHALE_KEY,
  PERPS_WHALE_KIND,
  perpsWhaleOnAt,
};

function setConfig(db: DB, key: string, value: string): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/** 翻开关。从关到开记下打开的时刻：比它早的事件永远不推。 */
export function setPerpsWhaleAlerts(
  db: DB,
  on: boolean,
  nowSec: number,
  actor?: string,
): void {
  const was = getPerpsWhaleAlerts(db);
  logSwitch(db, PERPS_WHALE_KEY, onOff(was), onOff(on), actor);
  db.transaction(() => {
    setConfig(db, PERPS_WHALE_KEY, on ? "1" : "0");
    if (on && !was) setConfig(db, PERPS_WHALE_ON_AT_KEY, String(nowSec));
  })();
}

// ------------------------------------------------------------------ 规则

export class PerpsWhaleError extends Error {
  constructor(
    message: string,
    readonly code: "closed" | "tier" | "channel" | "invalid",
  ) {
    super(message);
  }
}

export const WHALE_CHANNELS = ["inbox", "telegram", "discord"] as const;
export type WhaleChannel = (typeof WHALE_CHANNELS)[number];
export const WHALE_SIDES = ["long", "short"] as const;

export const PerpsWhaleInput = z.object({
  minUsd: z
    .number()
    .finite()
    .min(WHALE_USD_MIN)
    .max(WHALE_USD_MAX)
    .default(WHALE_USD_DEFAULT),
  instruments: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9._-]{1,40}$/),
    )
    .max(WHALE_INSTRUMENTS_MAX)
    .default([]),
  /** 空 = 多空都要。 */
  sides: z.array(z.enum(WHALE_SIDES)).max(2).default([]),
  types: z
    .array(z.enum(PERPS_EVENT_TYPES))
    .min(1)
    .max(PERPS_EVENT_TYPES.length)
    .default([...PERPS_EVENT_TYPES]),
  channels: z.array(z.enum(WHALE_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface PerpsWhaleRule {
  minUsd: number;
  /** 品种页路径段（symbol 小写）；空 = 全部品种。 */
  instruments: string[];
  /** 空 = 多空都要。 */
  sides: ("long" | "short")[];
  types: PerpsEventType[];
  channels: WhaleChannel[];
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

export function getPerpsWhaleRule(
  db: DB,
  userId: number,
): PerpsWhaleRule | null {
  const r = db
    .prepare(
      "SELECT min_usd, instruments, sides, types, channels, active, created_at, starts_at FROM perps_whale_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        min_usd: number;
        instruments: string;
        sides: string;
        types: string;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  const channels = parseList(r.channels, z.enum(WHALE_CHANNELS), ["inbox"]);
  const types = parseList(r.types, z.enum(PERPS_EVENT_TYPES), [
    ...PERPS_EVENT_TYPES,
  ]);
  return {
    minUsd: r.min_usd,
    instruments: parseList(r.instruments, z.string(), []),
    sides: parseList(r.sides, z.enum(WHALE_SIDES), []),
    types: types.length ? types : [...PERPS_EVENT_TYPES],
    channels: channels.length ? channels : ["inbox"],
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/**
 * 存或改这条提醒。打开时：站点开关要开着、账户正常、付费档、选的渠道要绑好。关掉随时可以。starts_at 每次存都
 * 重置：存之前的事件不推。
 */
export function savePerpsWhaleRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): PerpsWhaleRule {
  const parsed = PerpsWhaleInput.safeParse(input);
  if (!parsed.success) throw new PerpsWhaleError("设置不对", "invalid");
  const v = parsed.data;
  const channels = [...new Set(v.channels)];
  const instruments = [...new Set(v.instruments.map(perpsSlug))];
  const sides = [...new Set(v.sides)];
  const types = PERPS_EVENT_TYPES.filter((t) => v.types.includes(t));
  if (v.active) {
    if (!getPerpsWhaleAlerts(db))
      throw new PerpsWhaleError("永续大户动作提醒还没开放", "closed");
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new PerpsWhaleError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels)
      throw new PerpsWhaleError("永续大户动作提醒需要有效会员", "tier");
    if (channels.includes("telegram") && !user.tgChatId)
      throw new PerpsWhaleError("请先绑定 Telegram", "channel");
    if (channels.includes("discord") && !getDiscordIdentity(db, userId))
      throw new PerpsWhaleError("请先绑定 Discord", "channel");
  }
  db.prepare(
    `INSERT INTO perps_whale_rules(user_id, min_usd, instruments, sides, types, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET min_usd = excluded.min_usd, instruments = excluded.instruments,
       sides = excluded.sides, types = excluded.types, channels = excluded.channels, active = excluded.active,
       starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.minUsd,
    JSON.stringify(instruments),
    JSON.stringify(sides),
    JSON.stringify(types),
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getPerpsWhaleRule(db, userId)!;
}

export function deletePerpsWhaleRule(db: DB, userId: number): boolean {
  return (
    db.prepare("DELETE FROM perps_whale_rules WHERE user_id = ?").run(userId)
      .changes > 0
  );
}

/** 规则的四个过滤条件：最低名义价值（读不到名义价值的不算）、品种、方向、事件类型。 */
export function whaleRuleMatches(
  rule: Pick<PerpsWhaleRule, "minUsd" | "instruments" | "sides" | "types">,
  e: Pick<WhaleEvent, "notional" | "slug" | "side" | "type">,
): boolean {
  if (e.notional == null || e.notional < rule.minUsd) return false;
  if (rule.instruments.length && !rule.instruments.includes(e.slug))
    return false;
  if (rule.sides.length && !rule.sides.includes(e.side)) return false;
  return rule.types.includes(e.type);
}

export function whaleNotice(e: WhaleEvent): NotificationEvent {
  return {
    eventKey: `perpswhale:${e.round}:${e.instrumentId}:${e.account}`,
    // 不在 NOTIFICATION_KINDS 里（那张表是 watch_rules 的规则种类）。
    kind: PERPS_WHALE_KIND as unknown as NotificationKind,
    emittedAt: e.ts,
    title: `永续大户${WHALE_TYPE_ZH[e.type]}：${e.display} ${WHALE_SIDE_ZH[e.side]}`,
    content: [`永续大户动作 · ${e.display}`, whaleLine(e), WHALE_FOOTER].join(
      "\n",
    ),
    url: whaleUrl(e),
    conditionId: null,
    wallets: [],
    category: null,
    usd: e.notional,
    walletCount: null,
    strategyId: null,
  };
}

/** 开着提醒、账户正常、付费档的用户。 */
function eligibleRules(
  db: DB,
  nowSec: number,
): { userId: number; rule: PerpsWhaleRule }[] {
  const ids = db
    .prepare(
      "SELECT user_id FROM perps_whale_rules WHERE active = 1 ORDER BY created_at, user_id",
    )
    .all() as { user_id: number }[];
  const out: { userId: number; rule: PerpsWhaleRule }[] = [];
  for (const { user_id } of ids) {
    const user = getUser(db, user_id);
    if (!user || user.status !== "active") continue;
    if (!notificationLimits(db, user_id, nowSec).privateChannels) continue;
    const rule = getPerpsWhaleRule(db, user_id);
    if (rule?.active) out.push({ userId: user_id, rule });
  }
  return out;
}

// ------------------------------------------------------------------ 每轮

export interface WhalePassResult {
  skipped: "switch_off" | "first" | "no_events" | null;
  /** 这一次处理了几轮的事件。 */
  rounds: number;
  events: number;
  rules: number;
  matched: number;
  /** 超过一人一轮上限丢掉的条数。 */
  capped: number;
  notices: number;
  /** Telegram 那一条带了几条事件（0 = 不发）。 */
  channelEvents: number;
}

export interface WhalePass {
  result: WhalePassResult;
  /** Telegram 要发的那一条；null 是不发。 */
  telegram: string | null;
}

function readCursor(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PERPS_WHALE_CURSOR_KEY) as { value: string } | undefined;
  const v = Number(row?.value);
  return row && Number.isFinite(v) ? v : null;
}

/**
 * 每轮仓位写完以后跑一次。游标之后的轮次：开关关着只把游标挪到最新；开着就按个人规则入队、挑出 Telegram 那一条。
 * 第一次跑（没有游标）只记下游标，不推历史。
 */
export function runPerpsWhalePass(db: DB, nowSec: number): WhalePass {
  const result: WhalePassResult = {
    skipped: null,
    rounds: 0,
    events: 0,
    rules: 0,
    matched: 0,
    capped: 0,
    notices: 0,
    channelEvents: 0,
  };
  const latest = (
    db.prepare("SELECT MAX(round) AS r FROM perps_events").get() as {
      r: number | null;
    }
  ).r;
  const cursor = readCursor(db);
  const moveTo = (r: number | null) => {
    if (r != null && (cursor == null || r > cursor))
      setConfig(db, PERPS_WHALE_CURSOR_KEY, String(r));
  };
  if (cursor == null) {
    moveTo(latest ?? 0);
    return { result: { ...result, skipped: "first" }, telegram: null };
  }
  if (!getPerpsWhaleAlerts(db)) {
    moveTo(latest);
    return { result: { ...result, skipped: "switch_off" }, telegram: null };
  }
  const onAt = perpsWhaleOnAt(db) ?? nowSec;
  const events = readWhaleEvents(db, "e.round > ? AND e.ts >= ?", [
    cursor,
    onAt,
  ]);
  moveTo(latest);
  if (!events.length)
    return { result: { ...result, skipped: "no_events" }, telegram: null };
  result.rounds = new Set(events.map((e) => e.round)).size;
  result.events = events.length;

  const rules = eligibleRules(db, nowSec);
  result.rules = rules.length;
  for (const { userId, rule } of rules) {
    const hits = events
      .filter((e) => whaleRuleMatches(rule, e))
      .sort((a, b) => (b.notional ?? 0) - (a.notional ?? 0));
    result.matched += hits.length;
    result.capped += Math.max(0, hits.length - WHALE_PER_USER_PASS);
    for (const e of hits.slice(0, WHALE_PER_USER_PASS))
      if (enqueueOwnNotice(db, userId, rule, whaleNotice(e), nowSec))
        result.notices++;
  }

  const pick = channelPick(events);
  result.channelEvents = pick.length;
  return {
    result,
    telegram: pick.length ? composeWhaleDigest(pick) : null,
  };
}

const RUN_KEY = "perps_whale_run";

export function recordWhaleRun(
  db: DB,
  r: WhalePassResult & { telegram?: "sent" | "failed" | "none" },
  nowSec: number,
): void {
  setConfig(db, RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

export interface PerpsWhaleStatus {
  open: boolean;
  onAt: number | null;
  rules: number;
  users: number;
  lastRun:
    | (WhalePassResult & { at: number; telegram?: "sent" | "failed" | "none" })
    | null;
}

export function readPerpsWhaleStatus(db: DB, nowSec: number): PerpsWhaleStatus {
  const { n } = db
    .prepare("SELECT COUNT(*) AS n FROM perps_whale_rules WHERE active = 1")
    .get() as { n: number };
  let lastRun: PerpsWhaleStatus["lastRun"] = null;
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(RUN_KEY) as { value: string } | undefined;
    if (row) lastRun = JSON.parse(row.value);
  } catch {
    lastRun = null;
  }
  return {
    open: getPerpsWhaleAlerts(db),
    onAt: perpsWhaleOnAt(db),
    rules: n,
    users: eligibleRules(db, nowSec).length,
    lastRun,
  };
}

export function perpsWhaleLogLine(r: WhalePassResult): string {
  return r.skipped
    ? `[perps-whale] pass skipped (${r.skipped})`
    : `[perps-whale] pass: ${r.rounds} rounds, ${r.events} events, ${r.rules} rules, ${r.matched} matched (${r.capped} over the per-pass cap), ${r.notices} notices, ${r.channelEvents} in the channel digest`;
}
