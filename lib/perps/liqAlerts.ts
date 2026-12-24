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
  composeLiqDigest,
  detectLiqFires,
  getPerpsLiqAlerts,
  LIQ_BURST_DEFAULT,
  LIQ_BURST_MAX,
  LIQ_BURST_MIN,
  LIQ_CHANNEL_PER_PASS,
  LIQ_FOOTER,
  LIQ_SIDE_ZH,
  LIQ_WINDOW_DEFAULT,
  LIQ_WINDOW_MAX,
  LIQ_WINDOW_MIN,
  liqLine,
  liqUrl,
  PERPS_LIQ_BURST_KEY,
  PERPS_LIQ_KEY,
  PERPS_LIQ_KIND,
  PERPS_LIQ_ON_AT_KEY,
  PERPS_LIQ_WINDOW_KEY,
  perpsLiqOnAt,
  readLiqChannelAlerts,
  readLiqThresholds,
  type LiqAlertEvent,
  type LiqAlertRow,
  type LiqChannelAlert,
  type LiqSide,
  type LiqThresholds,
} from "./liqChannel";
import { enqueueOwnNotice } from "./notify";

// 永续爆仓提醒（Z7，2026-12-18）：每轮成交流水（Z5，lib/perps/trades.ts）写完以后跑一次 runPerpsLiqPass。
// 认串、门槛、文案和 Discord 频道事件在 lib/perps/liqChannel.ts（discordEvents 引那边）。
//
// - 游标 perps_liq_alert_cursor 记处理到哪一轮读到的爆仓（perps_liquidations.seen_at，那一轮开始的时刻）。
//   第一次跑只记下游标；开关关着时游标照走：打开以后只推打开之后的成交，不补。
// - 频道：两条规则（一串合计 ≥ $250k，或同一品种同一方向 5 分钟合计 ≥ $1M），同一品种同一方向 15 分钟冷却；
//   一轮最多 10 条（合计大的先），记进 perps_liq_alerts；Telegram 合成一条发给勾了 perps_liquidation 的目标
//   （默认不勾），Discord 从那张表出事件。
// - 个人规则：一人一条（perps_liq_rules），设最低金额（一串的合计）、品种、方向、渠道；付费档可用，默认不建。
//   冷却同样 15 分钟，但按人算；一人一轮最多 LIQ_PER_USER_PASS 条。
// - 延迟：成交流水快档每 2 分钟、其余品种每 10 分钟读一次，提醒跟着那一轮出；正文写成交时刻（UTC）。

export const PERPS_LIQ_CURSOR_KEY = "perps_liq_alert_cursor";
export const PERPS_LIQ_RUN_KEY = "perps_liq_alert_run";
export const LIQ_USD_DEFAULT = LIQ_BURST_DEFAULT;
export const LIQ_USD_MIN = 50_000;
export const LIQ_USD_MAX = 1e9;
export const LIQ_INSTRUMENTS_MAX = 20;
/** 一个人一轮最多几条通知。 */
export const LIQ_PER_USER_PASS = 10;
/** 认串时往回带多少秒的旧行当上下文（一串的开头、5 分钟窗口）。 */
export const LIQ_CONTEXT_SEC = 3600;
/** 关口：生产上攒满几天成交流水再开。 */
export const LIQ_GATE_DAYS = 7;

export {
  getPerpsLiqAlerts,
  PERPS_LIQ_KEY,
  PERPS_LIQ_KIND,
  perpsLiqOnAt,
  readLiqThresholds,
};

function setConfig(db: DB, key: string, value: string): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

/** 翻开关。从关到开记下打开的时刻：成交时刻比它早的爆仓永远不推。 */
export function setPerpsLiqAlerts(
  db: DB,
  on: boolean,
  nowSec: number,
  actor?: string,
): void {
  const was = getPerpsLiqAlerts(db);
  logSwitch(db, PERPS_LIQ_KEY, onOff(was), onOff(on), actor);
  db.transaction(() => {
    setConfig(db, PERPS_LIQ_KEY, on ? "1" : "0");
    if (on && !was) setConfig(db, PERPS_LIQ_ON_AT_KEY, String(nowSec));
  })();
}

export class PerpsLiqError extends Error {
  constructor(
    message: string,
    readonly code: "closed" | "tier" | "channel" | "invalid",
  ) {
    super(message);
  }
}

export const LiqThresholdsInput = z
  .object({
    burstUsd: z.number().finite().min(LIQ_BURST_MIN).max(LIQ_BURST_MAX),
    windowUsd: z.number().finite().min(LIQ_WINDOW_MIN).max(LIQ_WINDOW_MAX),
  })
  .partial();

/** 改频道的两个门槛（/manage）。改动记进 switch_log。 */
export function setLiqThresholds(db: DB, input: unknown): LiqThresholds {
  const parsed = LiqThresholdsInput.safeParse(input);
  if (!parsed.success) throw new PerpsLiqError("门槛不对", "invalid");
  const was = readLiqThresholds(db);
  const next = { ...was, ...parsed.data };
  db.transaction(() => {
    if (next.burstUsd !== was.burstUsd) {
      logSwitch(
        db,
        PERPS_LIQ_BURST_KEY,
        String(was.burstUsd),
        String(next.burstUsd),
      );
      setConfig(db, PERPS_LIQ_BURST_KEY, String(next.burstUsd));
    }
    if (next.windowUsd !== was.windowUsd) {
      logSwitch(
        db,
        PERPS_LIQ_WINDOW_KEY,
        String(was.windowUsd),
        String(next.windowUsd),
      );
      setConfig(db, PERPS_LIQ_WINDOW_KEY, String(next.windowUsd));
    }
  })();
  return readLiqThresholds(db);
}

// ------------------------------------------------------------------ 规则

export const LIQ_CHANNELS = ["inbox", "telegram", "discord"] as const;
export type LiqChannel = (typeof LIQ_CHANNELS)[number];
export const LIQ_SIDES = ["long", "short"] as const;

export const PerpsLiqInput = z.object({
  minUsd: z
    .number()
    .finite()
    .min(LIQ_USD_MIN)
    .max(LIQ_USD_MAX)
    .default(LIQ_USD_DEFAULT),
  instruments: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9._-]{1,40}$/),
    )
    .max(LIQ_INSTRUMENTS_MAX)
    .default([]),
  /** 被强平的一方；空 = 多空都要。 */
  sides: z.array(z.enum(LIQ_SIDES)).max(2).default([]),
  channels: z.array(z.enum(LIQ_CHANNELS)).min(1).max(3),
  active: z.boolean().default(true),
});

export interface PerpsLiqRule {
  /** 一串的合计至少多少。 */
  minUsd: number;
  /** 品种页路径段（symbol 小写）；空 = 全部品种。 */
  instruments: string[];
  /** 被强平的一方；空 = 多空都要。 */
  sides: LiqSide[];
  channels: LiqChannel[];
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

export function getPerpsLiqRule(db: DB, userId: number): PerpsLiqRule | null {
  const r = db
    .prepare(
      "SELECT min_usd, instruments, sides, channels, active, created_at, starts_at FROM perps_liq_rules WHERE user_id = ?",
    )
    .get(userId) as
    | {
        min_usd: number;
        instruments: string;
        sides: string;
        channels: string;
        active: number;
        created_at: number;
        starts_at: number;
      }
    | undefined;
  if (!r) return null;
  const channels = parseList(r.channels, z.enum(LIQ_CHANNELS), ["inbox"]);
  return {
    minUsd: r.min_usd,
    instruments: parseList(r.instruments, z.string(), []),
    sides: parseList(r.sides, z.enum(LIQ_SIDES), []),
    channels: channels.length ? channels : ["inbox"],
    active: r.active === 1,
    createdAt: r.created_at,
    startsAt: r.starts_at,
  };
}

/**
 * 存或改这条提醒。打开时：站点开关要开着、账户正常、付费档、选的渠道要绑好。关掉随时可以。starts_at 每次存都
 * 重置：成交时刻不晚于它的爆仓不推。
 */
export function savePerpsLiqRule(
  db: DB,
  userId: number,
  input: unknown,
  nowSec: number,
): PerpsLiqRule {
  const parsed = PerpsLiqInput.safeParse(input);
  if (!parsed.success) throw new PerpsLiqError("设置不对", "invalid");
  const v = parsed.data;
  const channels = [...new Set(v.channels)];
  const instruments = [...new Set(v.instruments.map(perpsSlug))];
  const sides = [...new Set(v.sides)];
  if (v.active) {
    if (!getPerpsLiqAlerts(db))
      throw new PerpsLiqError("永续爆仓提醒还没开放", "closed");
    const user = getUser(db, userId);
    if (!user || user.status !== "active")
      throw new PerpsLiqError("账户不可用", "tier");
    if (!notificationLimits(db, userId, nowSec).privateChannels)
      throw new PerpsLiqError("永续爆仓提醒需要有效会员", "tier");
    if (channels.includes("telegram") && !user.tgChatId)
      throw new PerpsLiqError("请先绑定 Telegram", "channel");
    if (channels.includes("discord") && !getDiscordIdentity(db, userId))
      throw new PerpsLiqError("请先绑定 Discord", "channel");
  }
  db.prepare(
    `INSERT INTO perps_liq_rules(user_id, min_usd, instruments, sides, channels, active, created_at, starts_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET min_usd = excluded.min_usd, instruments = excluded.instruments,
       sides = excluded.sides, channels = excluded.channels, active = excluded.active, starts_at = excluded.starts_at`,
  ).run(
    userId,
    v.minUsd,
    JSON.stringify(instruments),
    JSON.stringify(sides),
    JSON.stringify(channels),
    v.active ? 1 : 0,
    nowSec,
    nowSec,
  );
  return getPerpsLiqRule(db, userId)!;
}

export function deletePerpsLiqRule(db: DB, userId: number): boolean {
  return (
    db.prepare("DELETE FROM perps_liq_rules WHERE user_id = ?").run(userId)
      .changes > 0
  );
}

/** 品种和方向两个过滤条件（金额在认串时按 minUsd 判）。 */
export function liqRuleMatches(
  rule: Pick<PerpsLiqRule, "instruments" | "sides">,
  e: { slug: string; side: LiqSide },
): boolean {
  if (rule.instruments.length && !rule.instruments.includes(e.slug))
    return false;
  return !rule.sides.length || rule.sides.includes(e.side);
}

/** 个人通知的事件键前缀：同一个人同一品种同一方向的冷却按它找上一条。 */
const noticePrefix = (instrumentId: number, side: LiqSide) =>
  `perpsliq:${instrumentId}:${side}:`;

const usdText = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function liqNotice(e: LiqAlertEvent): NotificationEvent {
  return {
    eventKey: `${noticePrefix(e.instrumentId, e.side)}${e.tradeId}`,
    // 不在 NOTIFICATION_KINDS 里（那张表是 watch_rules 的规则种类）。
    kind: PERPS_LIQ_KIND as unknown as NotificationKind,
    // 触发那一笔的成交时刻：个人冷却也按它算。
    emittedAt: e.ts,
    title: `永续爆仓：${e.display} ${LIQ_SIDE_ZH[e.side]} ${usdText(e.stringUsd)}`,
    content: [`永续爆仓 · ${e.display}`, liqLine(e), LIQ_FOOTER].join("\n"),
    url: liqUrl(e),
    conditionId: null,
    wallets: [],
    category: null,
    usd: e.stringUsd,
    walletCount: null,
    strategyId: null,
  };
}

/** 开着提醒、账户正常、付费档的用户。 */
function eligibleRules(
  db: DB,
  nowSec: number,
): { userId: number; rule: PerpsLiqRule }[] {
  let ids: { user_id: number }[];
  try {
    ids = db
      .prepare(
        "SELECT user_id FROM perps_liq_rules WHERE active = 1 ORDER BY created_at, user_id",
      )
      .all() as { user_id: number }[];
  } catch {
    return [];
  }
  const out: { userId: number; rule: PerpsLiqRule }[] = [];
  for (const { user_id } of ids) {
    const user = getUser(db, user_id);
    if (!user || user.status !== "active") continue;
    if (!notificationLimits(db, user_id, nowSec).privateChannels) continue;
    const rule = getPerpsLiqRule(db, user_id);
    if (rule?.active) out.push({ userId: user_id, rule });
  }
  return out;
}

// ------------------------------------------------------------------ 每轮

export interface LiqPassResult {
  skipped: "switch_off" | "first" | "no_fresh" | null;
  /** 这一次新读到的爆仓（打开之后成交的）。 */
  fresh: number;
  /** 有新爆仓的品种 × 方向。 */
  groups: number;
  /** 频道记下的提醒。 */
  channelFires: number;
  /** 超过频道一轮上限丢掉的。 */
  channelCapped: number;
  rules: number;
  matched: number;
  /** 超过一人一轮上限丢掉的条数。 */
  capped: number;
  notices: number;
}

export interface LiqPass {
  result: LiqPassResult;
  /** 这一轮频道记下的提醒（Telegram 那一条就是它们）。 */
  channel: LiqAlertEvent[];
  /** Telegram 要发的那一条；null 是不发。 */
  telegram: string | null;
}

function readCursor(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(PERPS_LIQ_CURSOR_KEY) as { value: string } | undefined;
  const v = Number(row?.value);
  return row && Number.isFinite(v) ? v : null;
}

interface InstrumentName {
  slug: string;
  display: string;
}

function instrumentNames(db: DB): Map<number, InstrumentName> {
  const rows = db
    .prepare(
      "SELECT instrument_id, symbol, display_symbol FROM perps_instruments",
    )
    .all() as {
    instrument_id: number;
    symbol: string;
    display_symbol: string | null;
  }[];
  return new Map(
    rows.map((r) => [
      r.instrument_id,
      { slug: perpsSlug(r.symbol), display: r.display_symbol ?? r.symbol },
    ]),
  );
}

interface LiqDbRow {
  trade_id: number;
  ts: number;
  ts_ms: number;
  price: number;
  mark: number | null;
  notional: number;
  fresh: number;
}

/**
 * 每轮成交流水写完以后跑一次。游标之后读到的爆仓：开关关着只把游标挪到最新；开着就按频道规则记下提醒、按个人
 * 规则入队，挑出 Telegram 那一条。第一次跑（没有游标）只记下游标，不推历史。
 */
export function runPerpsLiqPass(db: DB, nowSec: number): LiqPass {
  const result: LiqPassResult = {
    skipped: null,
    fresh: 0,
    groups: 0,
    channelFires: 0,
    channelCapped: 0,
    rules: 0,
    matched: 0,
    capped: 0,
    notices: 0,
  };
  const none = (skipped: LiqPassResult["skipped"]): LiqPass => ({
    result: { ...result, skipped },
    channel: [],
    telegram: null,
  });
  const latest = (
    db.prepare("SELECT MAX(seen_at) AS s FROM perps_liquidations").get() as {
      s: number | null;
    }
  ).s;
  const cursor = readCursor(db);
  const moveTo = (v: number | null) => {
    if (v != null && (cursor == null || v > cursor))
      setConfig(db, PERPS_LIQ_CURSOR_KEY, String(v));
  };
  if (cursor == null) {
    moveTo(latest ?? 0);
    return none("first");
  }
  if (!getPerpsLiqAlerts(db)) {
    moveTo(latest);
    return none("switch_off");
  }
  if (latest == null || latest <= cursor) return none("no_fresh");
  const onAt = perpsLiqOnAt(db) ?? nowSec;
  const groups = db
    .prepare(
      `SELECT instrument_id, liq_side, MIN(ts_ms) AS from_ms, COUNT(*) AS n FROM perps_liquidations
        WHERE seen_at > ? AND seen_at <= ? AND ts >= ?
        GROUP BY instrument_id, liq_side ORDER BY instrument_id, liq_side`,
    )
    .all(cursor, latest, onAt) as {
    instrument_id: number;
    liq_side: string;
    from_ms: number;
    n: number;
  }[];
  moveTo(latest);
  if (!groups.length) return none("no_fresh");
  result.groups = groups.length;
  result.fresh = groups.reduce((s, g) => s + g.n, 0);

  const thresholds = readLiqThresholds(db);
  const rules = eligibleRules(db, nowSec);
  result.rules = rules.length;
  const names = instrumentNames(db);
  const rowsOf = db.prepare(
    `SELECT trade_id, ts, ts_ms, price, mark, notional,
            (seen_at > ? AND seen_at <= ? AND ts >= ?) AS fresh
       FROM perps_liquidations
      WHERE instrument_id = ? AND liq_side = ? AND ts_ms >= ?
      ORDER BY ts_ms, trade_id`,
  );
  const lastChannelFire = db.prepare(
    "SELECT MAX(ts) AS t FROM perps_liq_alerts WHERE instrument_id = ? AND liq_side = ?",
  );
  // 前缀以「:」结尾，「;」是它后面那个字符：按范围找能走 (owner_user_id, event_key) 的唯一索引。
  const lastUserFire = db.prepare(
    "SELECT MAX(emitted_at) AS t FROM user_notifications WHERE owner_user_id = ? AND event_key > ? AND event_key < ?",
  );

  const channel: LiqAlertEvent[] = [];
  const perUser = new Map<
    number,
    { rule: PerpsLiqRule; events: LiqAlertEvent[] }
  >();
  for (const g of groups) {
    const side: LiqSide = g.liq_side === "short" ? "short" : "long";
    const name = names.get(g.instrument_id) ?? {
      slug: `#${g.instrument_id}`,
      display: `#${g.instrument_id}`,
    };
    const raw = rowsOf.all(
      cursor,
      latest,
      onAt,
      g.instrument_id,
      g.liq_side,
      g.from_ms - LIQ_CONTEXT_SEC * 1000,
    ) as LiqDbRow[];
    const rows: (LiqAlertRow & { ts: number })[] = raw.map((r) => ({
      tradeId: r.trade_id,
      ts: r.ts,
      tsMs: r.ts_ms,
      price: r.price,
      mark: r.mark,
      notional: r.notional,
      fresh: r.fresh === 1,
    }));
    const tag = (f: ReturnType<typeof detectLiqFires>[number]) => ({
      ...f,
      instrumentId: g.instrument_id,
      slug: name.slug,
      display: name.display,
      side,
    });
    const lastCh = (
      lastChannelFire.get(g.instrument_id, side) as { t: number | null }
    ).t;
    for (const f of detectLiqFires(rows, { ...thresholds, lastFireTs: lastCh }))
      channel.push(tag(f));
    for (const { userId, rule } of rules) {
      if (!liqRuleMatches(rule, { slug: name.slug, side })) continue;
      const prefix = noticePrefix(g.instrument_id, side);
      const last = (
        lastUserFire.get(userId, prefix, `${prefix.slice(0, -1)};`) as {
          t: number | null;
        }
      ).t;
      // 规则存之前（含那一秒）成交的只当上下文。
      const mine = rows.map((r) => ({
        ...r,
        fresh: r.fresh && r.ts > rule.startsAt,
      }));
      const fires = detectLiqFires(mine, {
        burstUsd: rule.minUsd,
        windowUsd: Infinity,
        lastFireTs: last,
      });
      if (!fires.length) continue;
      const slot = perUser.get(userId) ?? { rule, events: [] };
      slot.events.push(...fires.map(tag));
      perUser.set(userId, slot);
    }
  }

  channel.sort((a, b) => b.stringUsd - a.stringUsd || a.ts - b.ts);
  const pick = channel.slice(0, LIQ_CHANNEL_PER_PASS);
  result.channelCapped = channel.length - pick.length;
  if (pick.length) {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO perps_liq_alerts(created_at, instrument_id, liq_side, rule, trade_id, ts, fire_usd,
         string_usd, string_count, string_from, string_to, price_low, price_high, mark, window_usd)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    db.transaction(() => {
      for (const e of pick)
        result.channelFires += ins.run(
          nowSec,
          e.instrumentId,
          e.side,
          e.rule,
          e.tradeId,
          e.ts,
          e.fireUsd,
          e.stringUsd,
          e.stringCount,
          e.from,
          e.to,
          e.priceLow,
          e.priceHigh,
          e.mark,
          e.windowUsd,
        ).changes;
    })();
  }

  for (const [userId, { rule, events }] of perUser) {
    const hits = events.sort(
      (a, b) => b.stringUsd - a.stringUsd || a.ts - b.ts,
    );
    result.matched += hits.length;
    result.capped += Math.max(0, hits.length - LIQ_PER_USER_PASS);
    for (const e of hits.slice(0, LIQ_PER_USER_PASS))
      if (enqueueOwnNotice(db, userId, rule, liqNotice(e), nowSec))
        result.notices++;
  }

  return {
    result,
    channel: pick,
    telegram: pick.length ? composeLiqDigest(pick) : null,
  };
}

export function recordLiqRun(
  db: DB,
  r: LiqPassResult & { telegram?: "sent" | "failed" | "none" },
  nowSec: number,
): void {
  setConfig(db, PERPS_LIQ_RUN_KEY, JSON.stringify({ ...r, at: nowSec }));
}

// ------------------------------------------------------------------ 试算与状态

export interface LiqDryRun {
  days: number;
  /** 这几天的爆仓笔数和合计。 */
  liqs: number;
  usd: number;
  /** 按给的门槛、从头算会发几条（单串、5 分钟各几条）。 */
  alerts: number;
  burst: number;
  window: number;
  /** 合计最大的几串。 */
  top: LiqAlertEvent[];
}

/**
 * 按给的门槛把近几天的爆仓从头认一遍：会发几条、最大的几串（管理页和关口读数用，不写库）。冷却按品种 × 方向从
 * 窗口起点算，所以窗口头上那几条可能比真跑多一点。
 */
export function dryRunLiq(
  db: DB,
  nowSec: number,
  t: LiqThresholds,
  days = 7,
): LiqDryRun {
  const out: LiqDryRun = {
    days,
    liqs: 0,
    usd: 0,
    alerts: 0,
    burst: 0,
    window: 0,
    top: [],
  };
  let raw: (Omit<LiqDbRow, "fresh"> & {
    instrument_id: number;
    liq_side: string;
  })[];
  try {
    raw = db
      .prepare(
        `SELECT instrument_id, liq_side, trade_id, ts, ts_ms, price, mark, notional FROM perps_liquidations
          WHERE ts >= ? ORDER BY instrument_id, liq_side, ts_ms, trade_id`,
      )
      .all(nowSec - days * 86_400) as typeof raw;
  } catch {
    return out;
  }
  const names = instrumentNames(db);
  const fires: LiqAlertEvent[] = [];
  let i = 0;
  while (i < raw.length) {
    const { instrument_id: id, liq_side } = raw[i];
    const rows: LiqAlertRow[] = [];
    while (
      i < raw.length &&
      raw[i].instrument_id === id &&
      raw[i].liq_side === liq_side
    ) {
      const r = raw[i++];
      rows.push({
        tradeId: r.trade_id,
        tsMs: r.ts_ms,
        price: r.price,
        mark: r.mark,
        notional: r.notional,
        fresh: true,
      });
      out.liqs += 1;
      out.usd += r.notional;
    }
    const name = names.get(id) ?? { slug: `#${id}`, display: `#${id}` };
    const side: LiqSide = liq_side === "short" ? "short" : "long";
    for (const f of detectLiqFires(rows, { ...t, lastFireTs: null }))
      fires.push({
        ...f,
        instrumentId: id,
        slug: name.slug,
        display: name.display,
        side,
      });
  }
  out.alerts = fires.length;
  out.burst = fires.filter((f) => f.rule === "burst").length;
  out.window = out.alerts - out.burst;
  out.top = fires
    .sort((a, b) => b.stringUsd - a.stringUsd || b.ts - a.ts)
    .slice(0, 5);
  return out;
}

export interface LiqDataSpan {
  /** 成交小时表最早的一小时（成交流水从那时起读）；没有是 null。 */
  since: number | null;
  /** 攒了几整天。 */
  days: number;
}

export function readLiqDataSpan(db: DB, nowSec: number): LiqDataSpan {
  try {
    const { h } = db
      .prepare("SELECT MIN(hour) AS h FROM perps_trade_hour")
      .get() as { h: number | null };
    return {
      since: h,
      days: h == null ? 0 : Math.max(0, Math.floor((nowSec - h) / 86_400)),
    };
  } catch {
    return { since: null, days: 0 };
  }
}

export type LiqRunRecord = LiqPassResult & {
  at: number;
  telegram?: "sent" | "failed" | "none";
};

export interface PerpsLiqStatus {
  open: boolean;
  onAt: number | null;
  thresholds: LiqThresholds;
  limits: {
    burst: { default: number; min: number; max: number };
    window: { default: number; min: number; max: number };
  };
  rules: number;
  users: number;
  lastRun: LiqRunRecord | null;
  /** 频道最近记下的提醒。 */
  recent: LiqChannelAlert[];
  data: LiqDataSpan;
  dryRun: LiqDryRun;
}

export function readLiqRun(db: DB): LiqRunRecord | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(PERPS_LIQ_RUN_KEY) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as LiqRunRecord) : null;
  } catch {
    return null;
  }
}

export function readPerpsLiqStatus(db: DB, nowSec: number): PerpsLiqStatus {
  let rules = 0;
  try {
    rules = (
      db
        .prepare("SELECT COUNT(*) AS n FROM perps_liq_rules WHERE active = 1")
        .get() as { n: number }
    ).n;
  } catch {
    rules = 0;
  }
  const thresholds = readLiqThresholds(db);
  return {
    open: getPerpsLiqAlerts(db),
    onAt: perpsLiqOnAt(db),
    thresholds,
    limits: {
      burst: {
        default: LIQ_BURST_DEFAULT,
        min: LIQ_BURST_MIN,
        max: LIQ_BURST_MAX,
      },
      window: {
        default: LIQ_WINDOW_DEFAULT,
        min: LIQ_WINDOW_MIN,
        max: LIQ_WINDOW_MAX,
      },
    },
    rules,
    users: eligibleRules(db, nowSec).length,
    lastRun: readLiqRun(db),
    recent: readLiqChannelAlerts(db, "1 = 1", [], 10),
    data: readLiqDataSpan(db, nowSec),
    dryRun: dryRunLiq(db, nowSec, thresholds),
  };
}

/** 关口读数的一句话。 */
export function perpsLiqGateText(s: PerpsLiqStatus): string {
  const d = s.dryRun;
  const data =
    s.data.since == null
      ? "还没有成交流水"
      : `成交流水攒了 ${s.data.days} 天（满 ${LIQ_GATE_DAYS} 天再看）`;
  return `${data}；近 ${d.days} 天爆仓 ${d.liqs} 笔 ${usdText(d.usd)}，按现在的门槛（一串 ${usdText(s.thresholds.burstUsd)}、5 分钟 ${usdText(s.thresholds.windowUsd)}）会发 ${d.alerts} 条；开着个人提醒的 ${s.users} 人`;
}

export function perpsLiqLogLine(r: LiqPassResult): string {
  return r.skipped
    ? `[perps-liq] pass skipped (${r.skipped})`
    : `[perps-liq] pass: ${r.fresh} new liquidations in ${r.groups} instrument sides, ${r.channelFires} channel alerts (${r.channelCapped} over the cap), ${r.rules} rules, ${r.matched} matched (${r.capped} over the per-pass cap), ${r.notices} notices`;
}
