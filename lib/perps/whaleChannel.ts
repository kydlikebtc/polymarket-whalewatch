import type { DB } from "../db";
import { discordPublicUrl } from "../discordConfig";
import type { DiscordEvent } from "../discordEvents";
import { perpsSlug } from "./board";
import type { PerpsEventType } from "./events";

// 永续大户动作推送（Y8，T30）的底层：站点开关、事件读取、文案、Discord 频道事件。单独一个文件，只引配置和
// 品种 slug：lib/discordEvents.ts 引这里，这里不能反过来引通知那一层（会成环）。
//
// 站点开关 perps_whale_alerts 默认关。关着时：个人规则那一轮不跑（游标照走，打开后不补发）、Telegram 不发、
// Discord 不出事件，已经排进 Discord 队列的也不发（lib/discordDelivery.ts 投递前再看一次开关）。
// 打开的那一刻记进 perps_whale_on_at：比它早的事件永远不推（Discord 每分钟会回看 7 天，没有这条会把旧事件
// 全补出去）。

export const PERPS_WHALE_KEY = "perps_whale_alerts";
export const PERPS_WHALE_ON_AT_KEY = "perps_whale_on_at";
export const PERPS_WHALE_KIND = "perps_whale";
/** 频道推送（Telegram、Discord）的名义价值下限。 */
export const WHALE_CHANNEL_MIN_USD = 250_000;
/** 频道推送一轮最多几条（名义价值最大的那几条）。 */
export const WHALE_CHANNEL_PER_ROUND = 10;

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

export function getPerpsWhaleAlerts(db: DB): boolean {
  return configValue(db, PERPS_WHALE_KEY) === "1";
}

/** 开关最近一次打开的时刻；没开过是 null。 */
export function perpsWhaleOnAt(db: DB): number | null {
  const v = Number(configValue(db, PERPS_WHALE_ON_AT_KEY));
  return Number.isFinite(v) && v > 0 ? v : null;
}

export interface WhaleEvent {
  round: number;
  ts: number;
  instrumentId: number;
  symbol: string;
  slug: string;
  display: string;
  account: string;
  type: PerpsEventType;
  side: "long" | "short";
  sizeBefore: number | null;
  sizeAfter: number | null;
  notional: number | null;
  price: number | null;
}

export interface WhaleEventRow {
  round: number;
  ts: number;
  instrument_id: number;
  symbol: string;
  display_symbol: string | null;
  account: string;
  type: PerpsEventType;
  side: "long" | "short";
  size_before: number | null;
  size_after: number | null;
  notional: number | null;
  price: number | null;
}

export const WHALE_EVENT_SELECT = `SELECT e.round, e.ts, e.instrument_id, e.symbol, i.display_symbol, e.account, e.type, e.side,
  e.size_before, e.size_after, e.notional, e.price
  FROM perps_events e LEFT JOIN perps_instruments i ON i.instrument_id = e.instrument_id`;

export function toWhaleEvent(r: WhaleEventRow): WhaleEvent {
  return {
    round: r.round,
    ts: r.ts,
    instrumentId: r.instrument_id,
    symbol: r.symbol,
    slug: perpsSlug(r.symbol),
    display: r.display_symbol ?? r.symbol,
    account: r.account,
    type: r.type,
    side: r.side,
    sizeBefore: r.size_before,
    sizeAfter: r.size_after,
    notional: r.notional,
    price: r.price,
  };
}

/** 按 where 读事件，轮次从旧到新、同一轮名义价值从大到小。 */
export function readWhaleEvents(
  db: DB,
  where: string,
  args: (number | string)[],
): WhaleEvent[] {
  return (
    db
      .prepare(
        `${WHALE_EVENT_SELECT} WHERE ${where} ORDER BY e.round, e.notional DESC NULLS LAST, e.account`,
      )
      .all(...args) as WhaleEventRow[]
  ).map(toWhaleEvent);
}

/** 每一轮名义价值最大的前 n 条（且不低于下限）：频道推送只发这些。 */
export function channelPick(
  events: readonly WhaleEvent[],
  minUsd = WHALE_CHANNEL_MIN_USD,
  perRound = WHALE_CHANNEL_PER_ROUND,
): WhaleEvent[] {
  const byRound = new Map<number, WhaleEvent[]>();
  for (const e of events) {
    if (e.notional == null || e.notional < minUsd) continue;
    const l = byRound.get(e.round) ?? [];
    l.push(e);
    byRound.set(e.round, l);
  }
  const out: WhaleEvent[] = [];
  for (const [, l] of [...byRound].sort((a, b) => a[0] - b[0]))
    out.push(
      ...l
        .sort(
          (a, b) =>
            (b.notional ?? 0) - (a.notional ?? 0) ||
            a.account.localeCompare(b.account),
        )
        .slice(0, perRound),
    );
  return out;
}

// ------------------------------------------------------------------ 文案

export const WHALE_TYPE_ZH: Record<PerpsEventType, string> = {
  open: "开仓",
  add: "加仓",
  reduce: "减仓",
  close: "平仓",
  flip: "反手",
};
export const WHALE_SIDE_ZH = { long: "多头", short: "空头" } as const;

export const shortAccount = (a: string) =>
  a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
const usdText = (n: number | null) =>
  n == null ? "—" : `$${Math.round(n).toLocaleString("en-US")}`;
const sizeText = (n: number | null) =>
  n == null
    ? "—"
    : Math.abs(n).toLocaleString("en-US", { maximumSignificantDigits: 6 });
const priceText = (n: number | null) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumSignificantDigits: 6 });

/** 一条事件的一行：「BTC 多头 开仓 $1,234,567 · 0x12ab…cdef · 数量 0 → 12.5 · 标记价 98,000」。 */
export function whaleLine(e: WhaleEvent): string {
  const signed = (n: number | null) =>
    n == null ? "—" : `${n < 0 ? "空" : "多"} ${sizeText(n)}`;
  const before =
    e.type === "flip" ? signed(e.sizeBefore) : sizeText(e.sizeBefore);
  const after = e.type === "flip" ? signed(e.sizeAfter) : sizeText(e.sizeAfter);
  return `${e.display} ${WHALE_SIDE_ZH[e.side]} ${WHALE_TYPE_ZH[e.type]} ${usdText(e.notional)} · ${shortAccount(e.account)} · 数量 ${before} → ${after} · 标记价 ${priceText(e.price)}`;
}

export const WHALE_FOOTER =
  "两轮大户仓位（每 5 分钟一轮，每个品种前 1,000 仓）比出来的动作，只陈述读数，不是交易建议。";

export function whaleUrl(e: Pick<WhaleEvent, "account">): string | null {
  const base = discordPublicUrl();
  return base
    ? `${base}/perps/flow?account=${encodeURIComponent(e.account)}`
    : null;
}

/** Telegram 那一条：这一轮挑出来的几条合成一条消息。 */
export function composeWhaleDigest(events: readonly WhaleEvent[]): string {
  const base = discordPublicUrl();
  return [
    `🐋 永续大户动作（${events.length} 条）`,
    ...events.map((e) => `• ${whaleLine(e)}`),
    WHALE_FOOTER,
    base ? `${base}/perps/flow` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// ------------------------------------------------------------------ Discord

/**
 * Discord 频道事件：开关开着时，[since, now] 里、打开那一刻之后的事件，每轮按名义价值挑前 10 条、不低于
 * $250,000。路由自己的最低金额（minUsd）照常再筛。开关关着一条都不出。
 */
export function perpsWhaleDiscordEvents(
  db: DB,
  sinceSec: number,
  nowSec: number,
): DiscordEvent[] {
  if (!getPerpsWhaleAlerts(db)) return [];
  const onAt = perpsWhaleOnAt(db);
  if (onAt == null) return [];
  let events: WhaleEvent[];
  try {
    events = readWhaleEvents(
      db,
      "e.ts >= ? AND e.ts <= ? AND e.notional >= ?",
      [Math.max(sinceSec, onAt), nowSec, WHALE_CHANNEL_MIN_USD],
    );
  } catch {
    return [];
  }
  return channelPick(events).map((e) => {
    const url = whaleUrl(e);
    const event: DiscordEvent = {
      eventKey: `${PERPS_WHALE_KIND}:${e.round}:${e.instrumentId}:${e.account}`,
      // 旧代码的 DiscordKind 里没有这个类型：discord_routes.kind 是普通文本，旧代码按类型相等匹配，认不出的
      // 路由永远匹配不上，只是跳过（lib/perps/whaleAlerts.test.ts 验过）。
      kind: PERPS_WHALE_KIND,
      emittedAt: e.ts,
      title: `永续大户${WHALE_TYPE_ZH[e.type]}：${e.display}`,
      content: [
        `**永续大户动作** · ${e.display}`,
        whaleLine(e),
        WHALE_FOOTER,
        url,
      ]
        .filter(Boolean)
        .join("\n"),
      url,
      conditionId: null,
      wallets: [],
      category: null,
      usd: e.notional,
      walletCount: null,
      strategyId: null,
    };
    return event;
  });
}
