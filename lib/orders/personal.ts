import { buyReturn, type MarketFees } from "../alert";
import type { DB } from "../db";
import { noticeContent } from "../discordEvents";
import {
  activeRuleSets,
  listWatchRules,
  matchWatchRule,
  notificationLimits,
  type NoticePersonalizer,
  type NotificationEvent,
  type PersonalNotice,
  type WatchRule,
} from "../notifications";
import { cents, usd } from "../tgFormat";
import { getOrderEngineConfig } from "./config";
import { EXIT_CLOSE_PCT, EXIT_RETREAT_PCT } from "./follow";
import { flipPrevLine, orderDurText, soldShareText } from "./format";
import {
  ORDER_EVENT_COLUMNS,
  orderObjects,
  type OrderEventRow,
  type OrderObject,
} from "./object";
import {
  dearerTenths,
  quoteFiguresAt,
  quoteLines,
  QUOTE_WAIT_MS,
  type OrderQuoteReader,
} from "./quotes";
import { cachedMarketMeta, loadOrderChainView } from "./view";

// 个人规则按合单（拆单聚合 S22，阶段 2 规格「P20 · S22」）。规则多三项，只对大额事件生效：
//
// - 按什么匹配（matchOn）：fill 按成交，order 按合单。事件分两路（lib/discordEvents.ts 的 fillStream）：
//   合单推送开着的那些轮里逐笔规则记下的大额行标 fill，只给按成交的规则；合单事件标 order，只给按合单的
//   规则；别的逐笔事件两边都给。推送关着时没有合单事件，按合单的规则就按成交匹配。
// - 首次匹配发完整通知：同一个用户在一条链上第一次收到的合单通知是完整的（市场、方向和结果、累计、均价、
//   笔数、时长、钱包，读到现价时多一行现价，写法同合单消息现价段的第 1 行）；之后这条链上的事件只发一行
//   简短跟进（「加码到 $211,140，第 3 次出手」「撤退：已卖出 52%」「清仓：已卖出 93%」「反手到 Suns，
//   买入 $40,000」）。按用户判，不按规则；反手链上的第一条看旧链读者收到过没有。
// - 最大追价（maxChaseCents）：只看买入。现价取卖一价，比事件的均价（合单事件用这一刻的链均价，逐笔事件
//   用成交价）贵出这么多分以上（按显示的精度 0.1¢ 比，正好贵这么多照常通知），这条规则就不匹配。现价先找
//   这条链 60 秒内的盘口读数（order_quotes），没有再用通知循环自己的读取器读一次（每轮最多 8 次，同一个
//   代币 30 秒内复用，1.5 秒超时），只在有规则设了最大追价、别的条件都匹配、这个用户还没有这条通知时才读。
//   读不到照常通知，正文写「现价未读到」。同一个事件只判一次：重叠窗口里重列的事件沿用第一次的读数。
// - 单注（stakeUsd）：买入的完整通知和逐笔通知多一行「按你的单注 $50 → 若中净赚 $38」。价格用读到的现价，
//   没读到（或者卖盘是空的）用均价并写「按其均价」；净赚按回报行的纯函数算（lib/alert.ts 的 buyReturn），
//   手续费只读 market_meta 缓存，取不到时行尾加「未计手续费」。简短跟进只有一行，不写单注。
// - 有延迟的档位里，逐笔通知按成交入队、照常延迟，追价在入队那一刻判；露出来时已经过了延迟，所以现价行和
//   单注行写成「当时现价 59¢ …」「按当时现价」。合单的延迟通知到点才读现价，照旧写「现价」。
// - 延迟档（免费档默认 30 分钟）：按合单的规则一条链只出一条通知，事件键 order:<rootId>，时刻是这条链第一次
//   匹配到的事件。入队时先存一份那一刻的完整通知（回退到之前的代码时照这份露出来），render_due 记到点的
//   时刻；到点时 renderDueOrderNotices 按链在那一刻的样子渲染一次（累计、均价、笔数、加码撤退反手、
//   进行中还是已收单），之后固定。最大追价也在到点时判：用户此刻匹配这条链的规则都设了最大追价、读到的
//   现价都超出，就删掉这条还没露出来的通知。
//
// 只读库和缓存（盘口读取器除外）；每小时条数上限和规则数上限不变，完整通知和简短跟进都算条数。

/** 盘口读数在 order_quotes 里多久之内算数（秒）。 */
export const NOTICE_QUOTE_FRESH_SEC = 60;
/** 同一个事件的现价判过一次之后记多久（秒）：盖过通知循环重列的重叠窗口（120 秒）。 */
export const NOTICE_PRICE_KEEP_SEC = 10 * 60;
/** 一轮最多渲染几条到点的延迟通知。 */
export const NOTICE_RENDERS_PER_CYCLE = 200;

/** 一个大额事件的现价：读到了（卖盘、买盘可能是空的），或者没读到。 */
export type NoticePrice =
  | { ok: true; ask: number | null; bid: number | null; at: number }
  | { ok: false };

/**
 * 通知循环的现价：盘口读取器（worker 建一个跨轮保留的，测试可以不给，这时只看 order_quotes），和按事件记下的
 * 读数（同一个事件只判一次）。每轮开头 beginRound。
 */
export class NoticePrices {
  private readonly memo = new Map<string, { price: NoticePrice; at: number }>();

  constructor(readonly reader: OrderQuoteReader | null = null) {}

  beginRound(nowSec: number): void {
    this.reader?.beginRound(nowSec);
    for (const [key, m] of this.memo) {
      if (m.at < nowSec - NOTICE_PRICE_KEEP_SEC) this.memo.delete(key);
    }
  }

  get(eventKey: string): NoticePrice | undefined {
    return this.memo.get(eventKey)?.price;
  }

  set(eventKey: string, price: NoticePrice, nowSec: number): void {
    this.memo.set(eventKey, { price, at: nowSec });
  }
}

/** 一个大额事件按用户写的那几行要的：这一下的方向、和谁比的价格、代币、哪条链。 */
export interface NoticeFacts {
  /** 这个事件的方向：买入链上的撤退是 SELL。 */
  side: "BUY" | "SELL" | null;
  /** 和现价比的价格：合单事件是这一刻的链均价，逐笔事件是成交价。 */
  price: number | null;
  asset: string | null;
  conditionId: string | null;
  /** 合单事件的链；逐笔事件是 null。 */
  rootId: number | null;
}

interface OrderFact {
  o: OrderObject;
  payload: Record<string, unknown>;
}

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

// 和 lib/discordEvents.ts 同一个写法：去掉 Markdown 记号，最多 240 字。
const clean = (v: string): string =>
  v.replace(/[\\*_`~|<>]/g, "").slice(0, 240);

const isOrderEvent = (e: NotificationEvent): boolean =>
  e.kind === "large" && e.stream === "order" && e.order != null;

/** 一批事件里的合单事件读成合单对象（事件那一刻的样子，lib/orders/object.ts），按事件编号放。 */
export class NoticeFactsBook {
  private readonly orders = new Map<number, OrderFact>();

  constructor(db: DB, events: readonly NotificationEvent[]) {
    const ids = [
      ...new Set(events.filter(isOrderEvent).map((e) => e.order!.eventId)),
    ];
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const rows = db
        .prepare(
          `SELECT ${ORDER_EVENT_COLUMNS} FROM order_events WHERE id IN (${chunk.map(() => "?").join(",")})`,
        )
        .all(...chunk) as OrderEventRow[];
      const objects = orderObjects(db, rows);
      rows.forEach((r, j) => {
        let payload: Record<string, unknown> = {};
        try {
          payload = rec(JSON.parse(r.payload));
        } catch {
          payload = {};
        }
        this.orders.set(r.id, { o: objects[j], payload });
      });
    }
  }

  order(e: NotificationEvent): OrderFact | null {
    return isOrderEvent(e) ? (this.orders.get(e.order!.eventId) ?? null) : null;
  }

  facts(e: NotificationEvent): NoticeFacts | null {
    if (e.kind !== "large") return null;
    if (isOrderEvent(e)) {
      const f = this.order(e);
      if (!f) return null;
      return {
        side: f.o.event === "exit" ? "SELL" : f.o.side,
        price: f.o.chain.vwap,
        asset: f.o.market.asset,
        conditionId: f.o.market.conditionId,
        rootId: f.o.rootId,
      };
    }
    if (!e.trade) return null;
    return {
      side: e.trade.side,
      price: e.trade.price,
      asset: e.trade.asset,
      conditionId: e.conditionId,
      rootId: null,
    };
  }
}

/**
 * 读一次现价：先找这条链 60 秒内的盘口读数（order_quotes，不调上游），没有、又允许读时用读取器读一次（这一轮
 * 的预算用完了也算没读到）。
 */
async function readPrice(
  db: DB,
  ref: { rootId: number | null; asset: string | null },
  nowSec: number,
  reader: OrderQuoteReader | null,
  allowRead: boolean,
): Promise<NoticePrice> {
  if (ref.rootId != null) {
    const q = db
      .prepare(
        `SELECT best_ask, best_bid, at FROM order_quotes
          WHERE root_id = ? AND status = 'ok' AND at >= ? AND at <= ?
          ORDER BY at DESC, id DESC LIMIT 1`,
      )
      .get(ref.rootId, nowSec - NOTICE_QUOTE_FRESH_SEC, nowSec) as
      | { best_ask: number | null; best_bid: number | null; at: number }
      | undefined;
    if (q) return { ok: true, ask: q.best_ask, bid: q.best_bid, at: q.at };
  }
  if (!allowRead || !reader || !ref.asset) return { ok: false };
  const r = await reader.read(ref.asset, nowSec, QUOTE_WAIT_MS);
  if (!r || r.status !== "ok") return { ok: false };
  return {
    ok: true,
    ask: r.asks[0]?.price ?? null,
    bid: r.bids[0]?.price ?? null,
    at: r.at,
  };
}

const hasNotice = (db: DB, userId: number, key: string): boolean =>
  db
    .prepare(
      "SELECT 1 FROM user_notifications WHERE owner_user_id = ? AND event_key = ?",
    )
    .get(userId, key) != null;

// 延迟档按合单的通知（一条链一条）：到点再判最大追价，入队时不读。
const delayedOrder = (e: NotificationEvent, delaySec: number): boolean =>
  delaySec > 0 && isOrderEvent(e);

/**
 * 入队之前把这一批大额买入事件的现价读好（按事件记在 prices 里）：有人匹配到这个事件、又还没有这条通知时，
 * 合单事件找 order_quotes（完整通知的现价行、单注换算），逐笔事件在有规则设了单注时也找；有规则设了最大追价
 * 时才用读取器读。
 */
export async function readNoticePrices(
  db: DB,
  events: readonly NotificationEvent[],
  nowSec: number,
  prices: NoticePrices,
  book: NoticeFactsBook,
): Promise<void> {
  const sets = activeRuleSets(db, nowSec);
  if (sets.length === 0) return;
  for (const e of events) {
    if (e.kind !== "large" || prices.get(e.eventKey) !== undefined) continue;
    if (e.emittedAt > nowSec || e.emittedAt < nowSec - 7 * 86_400) continue;
    const f = book.facts(e);
    if (!f || f.side !== "BUY") continue;
    let want = false;
    let read = false;
    for (const s of sets) {
      if (delayedOrder(e, s.limits.delaySec)) continue;
      const matched = s.rules.filter((r) => matchWatchRule(r, e));
      if (matched.length === 0 || hasNotice(db, s.userId, e.eventKey)) {
        continue;
      }
      if (
        f.rootId != null ||
        matched.some((r) => r.maxChaseCents != null || r.stakeUsd != null)
      ) {
        want = true;
      }
      if (matched.some((r) => r.maxChaseCents != null)) read = true;
    }
    if (!want) continue;
    prices.set(
      e.eventKey,
      await readPrice(db, f, nowSec, prices.reader, read),
      nowSec,
    );
  }
}

/**
 * 最大追价放不放行：买入、读到了卖一价、两边都有价时，贵出的分数（按显示的精度）不超过规则的上限才放行；
 * 别的情况都放行（读不到照常通知）。
 */
export function chaseAllows(
  maxChaseCents: number | null,
  facts: NoticeFacts | null,
  price: NoticePrice | undefined,
): boolean {
  if (maxChaseCents == null || !facts || facts.side !== "BUY") return true;
  if (!price?.ok || price.ask == null || facts.price == null) return true;
  return dearerTenths(price.ask, facts.price) <= maxChaseCents * 10;
}

/**
 * 单注换算行：「按你的单注 $50 → 若中净赚 $38」。按 price 买 stake 美元的份额，净赚按回报行的算法（逐笔的
 * 吃单手续费）；byAvg 是没读到现价、按均价算的；then 是按入队那一刻读到的现价算、露出来时已经过了延迟的，
 * 写「按当时现价」；手续费取不到时行尾加「未计手续费」。价格不合法时是 null。
 */
export function stakeLine(
  stakeUsd: number,
  price: number,
  byAvg: boolean,
  fees: MarketFees | null | undefined,
  then = false,
): string | null {
  if (!(price > 0 && price <= 1)) return null;
  const r = buyReturn([{ size: stakeUsd / price, price }], fees);
  if (!r) return null;
  const net =
    Math.round(r.netUsd) < 0
      ? `-${usd(-r.netUsd)}`
      : usd(Math.max(0, r.netUsd));
  return [
    `按你的单注 ${usd(stakeUsd)} → 若中净赚 ${net}`,
    byAvg ? "按其均价" : then ? "按当时现价" : null,
    r.feeCounted ? null : "未计手续费",
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * 现价那一行：读到了写合单消息现价段的第 1 行（「现价 59¢ · 比其均价贵 2¢ · 回报保留 92%」，卖盘空的写
 * 「现在没有卖单」）；没读到、又有规则设了最大追价时写「现价未读到」；别的情况不写。then 是入队那一刻读的、
 * 露出来时已经过了延迟（延迟档的逐笔通知）：写成「当时现价 59¢ …」「当时没有卖单」。
 */
export function priceLine(
  price: NoticePrice | undefined,
  vwap: number | null,
  o: { wantRead: boolean; staleRetention: number; then?: boolean },
): string | null {
  if (!price?.ok) return o.wantRead ? "现价未读到" : null;
  let line: string | null;
  if (vwap == null || !(vwap > 0)) {
    line = price.ask == null ? "现在没有卖单" : `现价 ${cents(price.ask)}`;
  } else {
    const q = quoteFiguresAt({
      ask: price.ask,
      bid: price.bid,
      side: "BUY",
      vwap,
      staleRetention: o.staleRetention,
    });
    line = quoteLines(q)[0] ?? null;
  }
  if (!o.then || line == null) return line;
  return line === "现在没有卖单"
    ? "当时没有卖单"
    : line.replace(/^现价 /, "当时现价 ");
}

/** 完整通知要的链的样子（事件那一刻的快照，或者到点时库里的样子）。 */
export interface NoticeChain {
  title: string;
  outcome: string;
  side: "BUY" | "SELL";
  wallet: string;
  usd: number;
  shares: number;
  vwap: number | null;
  orders: number;
  fills: number;
  firstTs: number | null;
  lastTs: number | null;
  exitShares: number;
  /** 反手链：旧链在反手那一刻的样子。 */
  flip: {
    flipOf: number;
    outcome: string;
    usd: number;
    shares: number;
    exitShares: number;
  } | null;
}

/**
 * 完整通知的正文（不含事件时间、链接和免责那句）。state 是到点渲染时的「进行中 / 已收单」，process 是那时的
 * 「加码 2 次 · 撤退：已卖出 52% · 反手到 No」；事件那一刻的通知两样都不给，买入链卖过时写「已卖出 52%」，
 * 撤退事件写「撤退：已卖出 52%」。extra 是现价行、单注行这几行按用户写的。
 */
export function fullNoticeLines(
  c: NoticeChain,
  o: {
    state?: string | null;
    process?: string | null;
    exitLabel?: string | null;
    extra?: readonly (string | null)[];
  },
): string[] {
  const action = c.flip ? "反手买入" : c.side === "SELL" ? "卖出" : "买入";
  const avg =
    c.vwap != null
      ? `${c.fills === 1 ? "成交价" : "均价"} ${(c.vwap * 100).toFixed(1)}¢`
      : null;
  // 只有一笔时不写时长（「1 笔 · 同一秒」没有意思），和合单消息里单笔的合单不写状态行一样。
  const span =
    c.fills > 1 && c.firstTs != null && c.lastTs != null
      ? orderDurText(c.lastTs - c.firstTs)
      : null;
  const sold = c.side === "BUY" ? soldShareText(c.exitShares, c.shares) : null;
  const soldLine = o.process
    ? o.process
    : sold
      ? o.exitLabel
        ? `${o.exitLabel}：${sold}`
        : sold
      : null;
  return [
    `**大额合单** · ${clean(c.title || "未知市场")}`,
    [`${action} ${clean(c.outcome || "结果未知")}`, avg]
      .filter(Boolean)
      .join(" · "),
    [
      `累计 ${usd(c.usd)}`,
      c.orders > 1 ? `${c.orders} 次出手` : null,
      `${c.fills} 笔`,
      span,
      o.state ?? null,
    ]
      .filter(Boolean)
      .join(" · "),
    ...(soldLine ? [soldLine] : []),
    ...(c.flip ? [flipPrevLine(c.flip, usd, clean)] : []),
    `钱包 ${clean(c.wallet)}`,
    ...(o.extra ?? []).filter((l): l is string => !!l),
  ];
}

// 撤退事件记下的那一级：90 起是清仓。
const exitLabelOf = (payload: Record<string, unknown>): string =>
  (num(payload.level) ?? 0) >= EXIT_CLOSE_PCT ? "清仓" : "撤退";

/**
 * 简短跟进那一行：加码写「加码到 $211,140，第 3 次出手」（卖出链「继续卖出到」，链上只有一张时写笔数），
 * 撤退、清仓写「撤退：已卖出 52%」「清仓：已卖出 93%」，反手写「反手到 Suns，买入 $40,000」。
 */
export function shortNoticeLine(f: OrderFact): string {
  const { o, payload } = f;
  const total = o.chain.usd ?? 0;
  if (o.event === "exit") {
    const sold =
      soldShareText(o.chain.exitShares ?? 0, o.chain.shares ?? 0) ?? "已卖出";
    return `${exitLabelOf(payload)}：${sold}`;
  }
  if (o.event === "flip") {
    return `反手到 ${clean(o.market.outcome ?? "结果未知")}，买入 ${usd(total)}`;
  }
  const orders = o.chain.orders ?? 1;
  const step = orders > 1 ? `第 ${orders} 次出手` : `${o.chain.fills ?? 1} 笔`;
  return `${o.side === "SELL" ? "继续卖出到" : "加码到"} ${usd(total)}，${step}`;
}

// 合单事件那一刻的链（合单对象的快照）；快照缺的项用事件行的金额和零补上。
function chainAtEvent(f: OrderFact, e: NotificationEvent): NoticeChain {
  const { o, payload } = f;
  const prev = rec(payload.prev);
  const flipOf = num(payload.flipOf);
  return {
    title: o.market.title ?? e.title,
    outcome: o.market.outcome ?? "",
    side: o.side === "SELL" ? "SELL" : "BUY",
    wallet: o.wallet ?? e.wallets[0] ?? "",
    usd: o.chain.usd ?? e.usd ?? 0,
    shares: o.chain.shares ?? 0,
    vwap: o.chain.vwap,
    orders: o.chain.orders ?? 1,
    fills: o.chain.fills ?? 1,
    firstTs: o.chain.firstTs,
    lastTs: o.chain.lastTs,
    exitShares: o.chain.exitShares ?? 0,
    flip:
      o.event === "flip" && flipOf != null && num(prev.usd) != null
        ? {
            flipOf,
            outcome: typeof prev.outcome === "string" ? prev.outcome : "",
            usd: num(prev.usd)!,
            shares: num(prev.shares) ?? 0,
            exitShares: num(prev.exitShares) ?? 0,
          }
        : null,
  };
}

/** 逐笔事件按用户多写的几行，插在「事件时间」那一行前面（Discord 私信那份插在结尾那一段前面）。 */
export function withNoticeLines(
  e: NotificationEvent,
  lines: readonly string[],
): NotificationEvent {
  if (lines.length === 0) return e;
  const add = lines.join("\n");
  const at = e.content.lastIndexOf("\n事件时间 ");
  const content =
    at >= 0
      ? `${e.content.slice(0, at)}\n${add}${e.content.slice(at)}`
      : `${e.content}\n${add}`;
  if (!e.discordContent) return { ...e, content };
  const cut = e.discordContent.lastIndexOf("\n\n");
  const discordContent =
    cut >= 0
      ? `${e.discordContent.slice(0, cut)}\n\n${add}${e.discordContent.slice(cut)}`
      : `${e.discordContent}\n\n${add}`;
  return { ...e, content, discordContent };
}

/** 这个用户在这几条链上收到过合单通知没有（延迟档的那条，或者任何一个事件的那条）。 */
export function userKnowsChain(
  db: DB,
  userId: number,
  rootIds: readonly number[],
): boolean {
  for (const r of rootIds) {
    if (hasNotice(db, userId, `order:${r}`)) return true;
    if (
      db
        .prepare(
          "SELECT 1 FROM user_notifications WHERE owner_user_id = ? AND event_key >= ? AND event_key < ? LIMIT 1",
        )
        .get(userId, `order:${r}:`, `order:${r};`) != null
    ) {
      return true;
    }
  }
  return false;
}

/** 按用户写的几行里的单注行：匹配到的规则里第一条设了单注的（规则按编号排）。then 见 stakeLine。 */
function stakeFor(
  matches: readonly WatchRule[],
  facts: NoticeFacts | null,
  price: NoticePrice | undefined,
  fees: MarketFees | null | undefined,
  then = false,
): string | null {
  const rule = matches.find((r) => r.stakeUsd != null);
  if (!rule || !facts || facts.side !== "BUY") return null;
  const ask = price?.ok ? price.ask : null;
  if (ask != null) return stakeLine(rule.stakeUsd!, ask, false, fees, then);
  return facts.price != null
    ? stakeLine(rule.stakeUsd!, facts.price, true, fees)
    : null;
}

/** 通知循环入队时按用户写的那一部分（lib/notifications.ts 的 NoticePersonalizer）。 */
export function noticePersonalizer(
  db: DB,
  book: NoticeFactsBook,
  prices: NoticePrices,
): NoticePersonalizer {
  const staleRetention = getOrderEngineConfig(db).staleRetention;
  const fees = new Map<string, MarketFees | undefined>();
  const feesOf = (cid: string | null): MarketFees | undefined => {
    if (!cid) return undefined;
    if (!fees.has(cid)) fees.set(cid, cachedMarketMeta(db, cid));
    return fees.get(cid);
  };
  return {
    allows(rule, event, o) {
      if (rule.maxChaseCents == null || event.kind !== "large") return true;
      if (delayedOrder(event, o.delaySec)) return true;
      return chaseAllows(
        rule.maxChaseCents,
        book.facts(event),
        prices.get(event.eventKey),
      );
    },
    notice(event, matches, o): PersonalNotice {
      const same = { key: event.eventKey, event, renderDue: null };
      if (event.kind !== "large") return same;
      const facts = book.facts(event);
      const price = prices.get(event.eventKey);
      const buy = facts?.side === "BUY";
      const wantRead = buy && matches.some((r) => r.maxChaseCents != null);
      const f = book.order(event);
      if (!f) {
        // 逐笔事件（或者读不到的合单事件）：只在规则设了最大追价、单注时多写几行。有延迟的档位里这几行是
        // 入队那一刻读的，露出来时已经过了延迟，写成「当时现价」「按当时现价」（追价也是在那一刻判的）。
        const then = o.delaySec > 0;
        const lines = [
          wantRead
            ? priceLine(price, facts?.price ?? null, {
                wantRead,
                staleRetention,
                then,
              })
            : null,
          stakeFor(
            matches,
            facts,
            price,
            feesOf(facts?.conditionId ?? null),
            then,
          ),
        ].filter((l): l is string => !!l);
        return { ...same, event: withNoticeLines(event, lines) };
      }
      const chain = chainAtEvent(f, event);
      const full = (extra: (string | null)[]): string =>
        fullNoticeLines(chain, {
          exitLabel: f.o.event === "exit" ? exitLabelOf(f.payload) : null,
          extra,
        }).join("\n");
      if (delayedOrder(event, o.delaySec)) {
        // 延迟档一条链一条：先存一份这一刻的完整通知，到点再按链那时的样子渲染。
        const key = `order:${f.o.rootId}`;
        return {
          key,
          event: {
            ...event,
            eventKey: key,
            content: noticeContent(full([]), event.emittedAt, event.url),
          },
          renderDue: event.emittedAt + o.delaySec,
        };
      }
      const known = userKnowsChain(db, o.userId, [
        f.o.rootId,
        ...(f.o.flipOf != null ? [f.o.flipOf] : []),
      ]);
      if (known) {
        const tail = wantRead
          ? price?.ok
            ? price.ask == null
              ? " · 现在没有卖单"
              : ` · 现价 ${cents(price.ask)}`
            : " · 现价未读到"
          : "";
        return {
          ...same,
          event: {
            ...event,
            content: noticeContent(
              `**合单跟进** · ${clean(chain.title || "未知市场")}\n${shortNoticeLine(f)}${tail}`,
              event.emittedAt,
              event.url,
            ),
          },
        };
      }
      const extra = buy
        ? [
            priceLine(price, chain.vwap, { wantRead, staleRetention }),
            stakeFor(matches, facts, price, feesOf(facts?.conditionId ?? null)),
          ]
        : [];
      return {
        ...same,
        event: {
          ...event,
          content: noticeContent(full(extra), event.emittedAt, event.url),
        },
      };
    },
  };
}

// 到点渲染时的「加码 2 次 · 撤退：已卖出 52% · 反手到 No」：只写发生过的。
function processLine(
  db: DB,
  rootId: number,
  c: { side: "BUY" | "SELL"; exitShares: number; shares: number },
): string | null {
  const adds = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM order_events WHERE root_id = ? AND kind = 'add'",
      )
      .get(rootId) as { n: number }
  ).n;
  const chain = db
    .prepare(
      "SELECT exit_level, flip_root_id FROM order_chains WHERE root_id = ?",
    )
    .get(rootId) as
    | { exit_level: number; flip_root_id: number | null }
    | undefined;
  const parts: string[] = [];
  if (adds > 0)
    parts.push(`${c.side === "SELL" ? "继续卖出" : "加码"} ${adds} 次`);
  const sold = c.side === "BUY" ? soldShareText(c.exitShares, c.shares) : null;
  if (sold) {
    const level = chain?.exit_level ?? 0;
    parts.push(
      level >= EXIT_CLOSE_PCT
        ? `清仓：${sold}`
        : level >= EXIT_RETREAT_PCT
          ? `撤退：${sold}`
          : sold,
    );
  }
  if (chain?.flip_root_id != null) {
    const to = db
      .prepare("SELECT outcome FROM orders WHERE id = ?")
      .get(chain.flip_root_id) as { outcome: string | null } | undefined;
    parts.push(`反手到 ${clean(to?.outcome ?? "结果未知")}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function parseEvent(json: string): NotificationEvent | null {
  try {
    const e = JSON.parse(json) as unknown;
    return typeof e === "object" && e !== null && !Array.isArray(e)
      ? (e as NotificationEvent)
      : null;
  } catch {
    return null;
  }
}

/**
 * 延迟档按合单的通知到点渲染（通知循环每轮在投递之前调）：按链此刻的样子写一次、之后固定；最大追价此刻判，
 * 用户此刻匹配这条链的规则都设了最大追价、读到的现价又都超出，就删掉这条（连同它的投递）。返回渲染了几条。
 */
export async function renderDueOrderNotices(
  db: DB,
  nowSec: number,
  prices: NoticePrices,
): Promise<{ rendered: number; dropped: number }> {
  const rows = db
    .prepare(
      `SELECT id, owner_user_id, event_json FROM user_notifications
        WHERE render_due IS NOT NULL AND render_due <= ?
        ORDER BY render_due, id LIMIT ?`,
    )
    .all(nowSec, NOTICE_RENDERS_PER_CYCLE) as {
    id: number;
    owner_user_id: number;
    event_json: string;
  }[];
  if (rows.length === 0) return { rendered: 0, dropped: 0 };
  const staleRetention = getOrderEngineConfig(db).staleRetention;
  let rendered = 0;
  let dropped = 0;
  for (const row of rows) {
    const e = parseEvent(row.event_json);
    const rootId = e?.order?.rootId;
    const v = rootId != null ? loadOrderChainView(db, rootId) : null;
    if (!e || rootId == null || !v) {
      // 链不在库里（或者存的不认得）：照入队时那一份露出来。
      db.prepare(
        "UPDATE user_notifications SET render_due = NULL WHERE id = ? AND render_due IS NOT NULL",
      ).run(row.id);
      rendered++;
      continue;
    }
    const limits = notificationLimits(db, row.owner_user_id, nowSec);
    // 此刻匹配这条链的规则（按合单的那些）：最小金额比此刻的链累计。
    const asOf: NotificationEvent = { ...e, usd: v.usd, stream: "order" };
    const rules = listWatchRules(db, row.owner_user_id)
      .filter((r) => r.active)
      .slice(0, limits.rules)
      .filter((r) => matchWatchRule(r, asOf));
    const buy = v.side === "BUY";
    const vwap = v.shares > 0 ? v.usd / v.shares : null;
    const chase = rules.filter((r) => r.maxChaseCents != null);
    const facts: NoticeFacts = {
      side: v.side,
      price: vwap,
      asset: v.asset,
      conditionId: v.conditionId,
      rootId,
    };
    const price = buy
      ? await readPrice(db, facts, nowSec, prices.reader, chase.length > 0)
      : ({ ok: false } as const);
    if (
      chase.length > 0 &&
      chase.length === rules.length &&
      chase.every((r) => !chaseAllows(r.maxChaseCents, facts, price))
    ) {
      db.transaction(() => {
        db.prepare(
          "DELETE FROM notification_jobs WHERE notification_id = ?",
        ).run(row.id);
        db.prepare(
          "DELETE FROM user_notifications WHERE id = ? AND render_due IS NOT NULL",
        ).run(row.id);
      })();
      dropped++;
      continue;
    }
    const chain: NoticeChain = {
      title: v.title || e.title,
      outcome: v.outcome,
      side: v.side,
      wallet: v.wallet,
      usd: v.usd,
      shares: v.shares,
      vwap,
      orders: v.orders,
      fills: v.fills,
      firstTs: v.firstTs,
      lastTs: v.lastTs,
      exitShares: v.exitShares,
      flip: v.flip,
    };
    const extra = buy
      ? [
          priceLine(price, vwap, {
            wantRead: chase.length > 0,
            staleRetention,
          }),
          stakeFor(rules, facts, price, cachedMarketMeta(db, v.conditionId)),
        ]
      : [];
    const body = fullNoticeLines(chain, {
      state: v.open ? "进行中" : "已收单",
      process: processLine(db, rootId, chain),
      extra: [...extra, `截至 ${new Date(nowSec * 1000).toISOString()}`],
    }).join("\n");
    const out: NotificationEvent = {
      ...e,
      title: chain.title,
      usd: v.usd,
      content: noticeContent(body, e.emittedAt, e.url),
    };
    db.prepare(
      "UPDATE user_notifications SET event_json = ?, render_due = NULL WHERE id = ? AND render_due IS NOT NULL",
    ).run(JSON.stringify(out), row.id);
    rendered++;
  }
  return { rendered, dropped };
}
