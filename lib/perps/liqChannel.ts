import type { DB } from "../db";
import { discordPublicUrl } from "../discordConfig";
import type { DiscordEvent } from "../discordEvents";
import { perpsSlug } from "./board";
import {
  getPerpsLiqAlerts,
  PERPS_LIQ_KEY,
  PERPS_LIQ_ON_AT_KEY,
  perpsLiqOnAt,
} from "./liqSwitch";

// 永续爆仓提醒（Z7，2026-12-18）的底层：站点开关、两个门槛、按「串」认爆仓的纯函数、文案、频道记录和 Discord
// 频道事件。单独一个文件，只引配置：lib/discordEvents.ts 引这里，这里不能反过来引通知那一层（会成环）。
// 个人规则和每轮的流程在 lib/perps/liqAlerts.ts。
//
// 数来自 Z5 的 perps_liquidations（上游标了爆仓的成交，只有保险基金接管的那部分，是下限）。11-13 起爆仓按每块
// 不超过 $10 万分批平，单笔几乎碰不到 $25 万，所以按「串」算：同一品种、同一被强平方向、前后相隔不超过 60 秒的爆仓
// 连成一串。触发：
// - 一串的合计达到 burstUsd（默认 $250,000），或者
// - 同一品种同一方向 5 分钟内合计达到 windowUsd（默认 $1,000,000）。
// 同一品种同一方向 15 分钟冷却（按成交时刻算）：冷却里再满足条件也不发，一串爆了半小时会每 15 分钟一条。
// 提醒里的这一串写到这一轮读到的最后一笔（不是触发那一笔），时间写成交时刻（UTC）。
//
// 站点开关 perps_liq_alerts 默认关。关着时：每轮只把游标挪到最新，什么都不发、不记；已经排进 Discord 队列的也不发
// （lib/discordDelivery.ts 投递前再看一次开关）。打开的那一刻记进 perps_liq_on_at：成交时刻比它早的爆仓永远不推。

export { getPerpsLiqAlerts, PERPS_LIQ_KEY, PERPS_LIQ_ON_AT_KEY, perpsLiqOnAt };
export const PERPS_LIQ_KIND = "perps_liquidation";
export const PERPS_LIQ_BURST_KEY = "perps_liq_burst_usd";
export const PERPS_LIQ_WINDOW_KEY = "perps_liq_window_usd";

export const LIQ_BURST_DEFAULT = 250_000;
export const LIQ_BURST_MIN = 50_000;
export const LIQ_BURST_MAX = 1e9;
export const LIQ_WINDOW_DEFAULT = 1_000_000;
export const LIQ_WINDOW_MIN = 100_000;
export const LIQ_WINDOW_MAX = 1e10;
/** 一串里相邻两笔最多隔几秒。 */
export const LIQ_STRING_GAP_SEC = 60;
/** 窗口规则看几秒。 */
export const LIQ_WINDOW_SEC = 300;
/** 同一品种同一方向（个人规则是同一个人）的冷却。 */
export const LIQ_COOLDOWN_SEC = 900;
/** 频道一轮最多几条（合计大的先）。 */
export const LIQ_CHANNEL_PER_PASS = 10;

function configValue(db: DB, key: string): string | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export interface LiqThresholds {
  burstUsd: number;
  windowUsd: number;
}

const inRange = (v: number, min: number, max: number) =>
  Number.isFinite(v) && v >= min && v <= max;

/** 两个门槛；没设或者存坏了用默认值。 */
export function readLiqThresholds(db: DB): LiqThresholds {
  const b = Number(configValue(db, PERPS_LIQ_BURST_KEY));
  const w = Number(configValue(db, PERPS_LIQ_WINDOW_KEY));
  return {
    burstUsd: inRange(b, LIQ_BURST_MIN, LIQ_BURST_MAX) ? b : LIQ_BURST_DEFAULT,
    windowUsd: inRange(w, LIQ_WINDOW_MIN, LIQ_WINDOW_MAX)
      ? w
      : LIQ_WINDOW_DEFAULT,
  };
}

// ------------------------------------------------------------------ 认串（纯函数）

export type LiqSide = "long" | "short";

export interface LiqAlertRow {
  tradeId: number;
  tsMs: number;
  price: number;
  mark: number | null;
  notional: number;
  /** 这一轮新读到的（只有新行能触发；旧行只是上下文）。 */
  fresh: boolean;
}

export interface LiqFire {
  rule: "burst" | "window";
  /** 触发的那一笔。 */
  tradeId: number;
  /** 触发那一笔的成交时刻（秒）：冷却按它算。 */
  ts: number;
  /** 触发时这一串的合计。 */
  fireUsd: number;
  /** 这一串（写到读到的最后一笔）。 */
  stringUsd: number;
  stringCount: number;
  from: number;
  to: number;
  priceLow: number;
  priceHigh: number;
  /** 这一串最后一笔的标记价。 */
  mark: number | null;
  /** 触发那一笔往前 5 分钟（含）的合计。 */
  windowUsd: number;
}

export interface DetectOpts {
  burstUsd: number;
  /** Infinity = 不看窗口规则（个人规则）。 */
  windowUsd: number;
  /** 上一次触发的成交时刻；冷却从它算。 */
  lastFireTs: number | null;
  gapSec?: number;
  windowSec?: number;
  cooldownSec?: number;
}

/**
 * 同一品种、同一被强平方向的爆仓（按成交时刻从旧到新），认出这一轮该发的提醒。新行满足条件（所在的串合计 ≥
 * burstUsd，或往前 5 分钟合计 ≥ windowUsd）、又不在冷却里就触发；触发以后 15 分钟内的新行不再触发。
 */
export function detectLiqFires(
  rows: readonly LiqAlertRow[],
  opts: DetectOpts,
): LiqFire[] {
  const gapMs = (opts.gapSec ?? LIQ_STRING_GAP_SEC) * 1000;
  const winMs = (opts.windowSec ?? LIQ_WINDOW_SEC) * 1000;
  const cooldown = opts.cooldownSec ?? LIQ_COOLDOWN_SEC;
  // 先分串：每一行属于第几串。
  const strOf: number[] = [];
  let s = -1;
  rows.forEach((r, i) => {
    if (i === 0 || r.tsMs - rows[i - 1].tsMs > gapMs) s += 1;
    strOf.push(s);
  });
  const strings = new Map<
    number,
    {
      usd: number;
      count: number;
      from: number;
      to: number;
      low: number;
      high: number;
      mark: number | null;
    }
  >();
  rows.forEach((r, i) => {
    const k = strOf[i];
    const sec = Math.floor(r.tsMs / 1000);
    const cur = strings.get(k);
    if (!cur)
      strings.set(k, {
        usd: r.notional,
        count: 1,
        from: sec,
        to: sec,
        low: r.price,
        high: r.price,
        mark: r.mark,
      });
    else {
      cur.usd += r.notional;
      cur.count += 1;
      cur.to = sec;
      cur.low = Math.min(cur.low, r.price);
      cur.high = Math.max(cur.high, r.price);
      if (r.mark != null) cur.mark = r.mark;
    }
  });

  const out: LiqFire[] = [];
  let last = opts.lastFireTs;
  let run = 0;
  let win = 0;
  let w0 = 0;
  rows.forEach((r, i) => {
    if (i === 0 || strOf[i] !== strOf[i - 1]) run = 0;
    run += r.notional;
    win += r.notional;
    while (rows[w0].tsMs <= r.tsMs - winMs) win -= rows[w0++].notional;
    if (!r.fresh) return;
    const burst = run >= opts.burstUsd;
    const window = win >= opts.windowUsd;
    if (!burst && !window) return;
    const ts = Math.floor(r.tsMs / 1000);
    if (last != null && ts - last < cooldown) return;
    const st = strings.get(strOf[i])!;
    out.push({
      rule: burst ? "burst" : "window",
      tradeId: r.tradeId,
      ts,
      fireUsd: run,
      stringUsd: st.usd,
      stringCount: st.count,
      from: st.from,
      to: st.to,
      priceLow: st.low,
      priceHigh: st.high,
      mark: st.mark,
      windowUsd: win,
    });
    last = ts;
  });
  return out;
}

// ------------------------------------------------------------------ 文案

export const LIQ_SIDE_ZH = { long: "多头", short: "空头" } as const;

const usdText = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const priceText = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
const hm = (sec: number) => new Date(sec * 1000).toISOString().slice(11, 16);

export interface LiqAlertEvent extends LiqFire {
  instrumentId: number;
  slug: string;
  display: string;
  side: LiqSide;
}

/** 「BTC 多头被强平 $1,234,567 · 14 笔 · 14:15–14:17 UTC · 成交价 97,500–98,000 · 标记价 98,489」。 */
export function liqLine(e: LiqAlertEvent): string {
  const when =
    hm(e.from) === hm(e.to)
      ? `${hm(e.from)} UTC`
      : `${hm(e.from)}–${hm(e.to)} UTC`;
  const price =
    e.priceLow === e.priceHigh
      ? priceText(e.priceLow)
      : `${priceText(e.priceLow)}–${priceText(e.priceHigh)}`;
  return [
    `${e.display} ${LIQ_SIDE_ZH[e.side]}被强平 ${usdText(e.stringUsd)}`,
    `${e.stringCount} 笔`,
    when,
    `成交价 ${price}`,
    `标记价 ${priceText(e.mark)}`,
    ...(e.rule === "window" ? [`5 分钟内合计 ${usdText(e.windowUsd)}`] : []),
  ].join(" · ");
}

export const LIQ_FOOTER =
  "上游标出的爆仓（只有保险基金接管的那部分，是下限）；同一品种同一方向相隔 60 秒以内的连成一串。只陈述读数，不是交易建议。";

export function liqUrl(e: Pick<LiqAlertEvent, "slug">): string | null {
  const base = discordPublicUrl();
  return base
    ? `${base}/perps/liquidations?instrument=${encodeURIComponent(e.slug)}`
    : null;
}

/** Telegram 那一条：这一轮频道要发的几串合成一条。 */
export function composeLiqDigest(events: readonly LiqAlertEvent[]): string {
  const base = discordPublicUrl();
  return [
    `💥 永续爆仓（${events.length} 串）`,
    ...events.map((e) => `• ${liqLine(e)}`),
    LIQ_FOOTER,
    base ? `${base}/perps/liquidations` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// ------------------------------------------------------------------ 频道记录

/** 频道发过的提醒（perps_liq_alerts，留 90 天）。 */
export interface LiqChannelAlert extends LiqAlertEvent {
  id: number;
  createdAt: number;
}

interface AlertDbRow {
  id: number;
  created_at: number;
  instrument_id: number;
  liq_side: string;
  rule: string;
  trade_id: number;
  ts: number;
  fire_usd: number;
  string_usd: number;
  string_count: number;
  string_from: number;
  string_to: number;
  price_low: number;
  price_high: number;
  mark: number | null;
  window_usd: number;
  symbol: string | null;
  display_symbol: string | null;
}

const ALERT_SELECT = `SELECT a.id, a.created_at, a.instrument_id, a.liq_side, a.rule, a.trade_id, a.ts, a.fire_usd,
  a.string_usd, a.string_count, a.string_from, a.string_to, a.price_low, a.price_high, a.mark, a.window_usd,
  i.symbol, i.display_symbol
  FROM perps_liq_alerts a LEFT JOIN perps_instruments i ON i.instrument_id = a.instrument_id`;

function toAlert(r: AlertDbRow): LiqChannelAlert {
  const symbol = r.symbol ?? `#${r.instrument_id}`;
  return {
    id: r.id,
    createdAt: r.created_at,
    instrumentId: r.instrument_id,
    slug: perpsSlug(symbol),
    display: r.display_symbol ?? symbol,
    side: r.liq_side === "short" ? "short" : "long",
    rule: r.rule === "window" ? "window" : "burst",
    tradeId: r.trade_id,
    ts: r.ts,
    fireUsd: r.fire_usd,
    stringUsd: r.string_usd,
    stringCount: r.string_count,
    from: r.string_from,
    to: r.string_to,
    priceLow: r.price_low,
    priceHigh: r.price_high,
    mark: r.mark,
    windowUsd: r.window_usd,
  };
}

/** 频道发过的提醒，新认出的在前（同一轮里合计大的在前）。 */
export function readLiqChannelAlerts(
  db: DB,
  where: string,
  args: number[],
  limit: number,
): LiqChannelAlert[] {
  try {
    return (
      db
        .prepare(
          `${ALERT_SELECT} WHERE ${where} ORDER BY a.created_at DESC, a.string_usd DESC, a.id DESC LIMIT ?`,
        )
        .all(...args, limit) as AlertDbRow[]
    ).map(toAlert);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ Discord

/**
 * Discord 频道事件：开关开着时，[since, now] 里（按认出来的时刻）、打开那一刻之后记下的频道提醒。路由自己的最低
 * 金额（minUsd）照常再筛（金额是这一串的合计）。开关关着一条都不出。
 */
export function perpsLiqDiscordEvents(
  db: DB,
  sinceSec: number,
  nowSec: number,
): DiscordEvent[] {
  if (!getPerpsLiqAlerts(db)) return [];
  const onAt = perpsLiqOnAt(db);
  if (onAt == null) return [];
  return readLiqChannelAlerts(
    db,
    "a.created_at >= ? AND a.created_at <= ?",
    [Math.max(sinceSec, onAt), nowSec],
    500,
  ).map((e) => {
    const url = liqUrl(e);
    const event: DiscordEvent = {
      eventKey: `${PERPS_LIQ_KIND}:${e.id}`,
      // 旧代码的 DiscordKind 里没有这个类型：discord_routes.kind 是普通文本，旧代码按类型相等匹配，认不出的
      // 路由永远匹配不上，只是跳过。
      kind: PERPS_LIQ_KIND,
      emittedAt: e.createdAt,
      title: `永续爆仓：${e.display} ${LIQ_SIDE_ZH[e.side]}`,
      content: [`**永续爆仓** · ${e.display}`, liqLine(e), LIQ_FOOTER, url]
        .filter(Boolean)
        .join("\n"),
      url,
      conditionId: null,
      wallets: [],
      category: null,
      usd: e.stringUsd,
      walletCount: null,
      strategyId: null,
    };
    return event;
  });
}
