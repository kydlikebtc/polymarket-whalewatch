import { buyReturn, type BuyReturn, type MarketFees } from "../alert";
import type { DB } from "../db";
import type { Book, BookLevel } from "../orderBook";
import { cents, usd } from "../tgFormat";

// 合单推送的现价段（拆单聚合 S13，规格见设计文档「现价与追价成本、回报换算、钱包质量行」）。消息离
// 末笔成交超过 quoteAfterSec（60 秒）时，告诉读者现在的价格、比鲸鱼贵多少、回报还剩多少，跑得太远
// 的标「已跑远」。只读不判：读数不参与触发，也不影响入库，只决定消息里多几行；「已跑远」只是标记，
// 提醒照发、合单照常入库、战绩照常算（筛掉它们会让战绩变好看，所以不筛）。
//
// 什么时候读（lib/orders/delivery.ts 按这张表调这里；判断只有一条：这次发送或编辑的时刻离末笔成交
// 是否超过 quoteAfterSec，不超过时成交价就是现价）：
//
//   场景                            读不读                      写不写进消息         kind
//   首发，离末笔成交不超过 60 秒    发完之后在后台读一次        不写                 post
//   首发，离末笔成交超过 60 秒      发之前读，最多等 1.5 秒     写；超时照发、不带   post
//   多笔合单收单时的定稿编辑        编辑之前读                  写                   final
//   加码、撤退、清仓的回复          超过 60 秒才读              读了才写             follow
//   （延迟出口的定稿 delayed 由 S16 接上。进行中的编辑不读，30 秒内读过的才用上。）
//
// 每条发出去的首发都留一行 post 读数，不管消息里有没有用到：之后的可跟性统计（S26）用它。
//
// 预算：每轮最多读 8 次，同一个代币 30 秒内复用同一次读数（读失败的也复用，不追着一个出错的代币
// 读）。发送前的读数优先（投递一轮里先发送、再定稿，最后才补后台的），后台读数轮不到的顺延到下
// 一轮，排了 5 分钟还没读的放弃（记 expired）。读不到也记：超时、报错都写一行，价格列留空；没人
// 挂单的那一边也是空值。这样 S26 能说出读数的覆盖率，空值不会被当成 0。
//
// 算什么（买入的合单，现价取卖一价，就是读者现在去买要付的价格）：
//
//   追价成本     现价减均价，按分显示；两个价都按消息里显示的精度（0.1¢）比，显示一样就写持平
//   回报保留率   ((1 − 现价) / 现价) ÷ ((1 − 均价) / 均价)：现价下每 1 美元的若中净赚还剩几成
//   现在跟 $100  按卖盘逐档吃 100 美元的份额，净赚 = 份额 − 100 − 逐档的吃单手续费
//
//   现价 59¢ · 比其均价贵 2¢ · 回报保留 92%          （保留率低于 staleRetention 时末尾加「· 已跑远」）
//   现在跟 $100 → 若中净赚 $69                       （盘口不够吃 100 美元：「盘口只够跟 $64」）
//
// 现价低于均价写「比其均价便宜 2¢」、不写保留率；一样写「与其均价持平」；卖盘是空的写「现在没有
// 卖单」、没有第 2 行。卖出的合单（卖出链的继续卖出、买入链上的撤退清仓）现价取买一价，只写一行：
// 「现价 41¢ · 比其卖出均价低 3¢」。

export type QuoteKind = "post" | "final" | "follow" | "delayed";

/** 一次读盘口的结果：ok 是拿到了簿（哪一边空着也算），timeout 是到时限没回来，error 是出错或形状不对。 */
export type BookReadStatus = "ok" | "timeout" | "error";

/**
 * order_quotes 一行的状态：读数的结果，或者 pending（首发之后排着等后台读）、expired（排了 5 分钟
 * 没轮到，放弃了）。
 */
export type QuoteRowStatus = BookReadStatus | "pending" | "expired";

/** 每轮最多读几次盘口。 */
export const QUOTE_READS_PER_ROUND = 8;
/** 同一个代币多久之内复用同一次读数（秒）。 */
export const QUOTE_REUSE_SEC = 30;
/**
 * 读一次盘口最多等多久（毫秒）：发送、定稿、回复之前，和后台补读都一样。投递在提醒循环的同一轮里跑，
 * 等的时候下一次抓成交也跟着等，后台读数没有读者在等，也不多等。
 */
export const QUOTE_WAIT_MS = 1500;
/** 后台读数排了这么久还没轮到就放弃（秒）。 */
export const QUOTE_GIVE_UP_SEC = 5 * 60;
/** 「现在跟 $100」。 */
export const FOLLOW_PROBE_USD = 100;

/** 一次盘口读数（同一个代币 30 秒内的几次用处共用它）。 */
export interface BookReading {
  asset: string;
  /** 读的时刻（投递的时钟，unix 秒）。 */
  at: number;
  status: BookReadStatus;
  /** 卖盘升序、买盘降序，最优在前；没读到是空的。 */
  asks: readonly BookLevel[];
  bids: readonly BookLevel[];
}

/** 「现在跟 $100」：按卖盘逐档吃到的份额和金额，以及若中净赚。 */
export interface FollowProbe {
  shares: number;
  /** 实际吃到的金额；不到 100 是盘口不够吃。 */
  filledUsd: number;
  /** 若中净赚（同回报行的算法，逐档算手续费）；吃到的不合法时是 null。 */
  ret: BuyReturn | null;
}

/** 按一次读数算好的现价段（纯数据，排版见 quoteLines）。 */
export interface QuoteFigures {
  /** 读到了簿；没读到（超时、出错）时消息里没有现价段。 */
  ok: boolean;
  side: "BUY" | "SELL";
  /** 和谁比：买入是链（或这一刻）的均价，卖出是卖出均价。 */
  vwap: number;
  bestAsk: number | null;
  bestBid: number | null;
  /** 按卖盘吃 100 美元的均价；卖盘不够吃 100 美元（或者是空的）时是 null。 */
  ask100: number | null;
  /** 只对买入、卖盘不空时有。 */
  follow: FollowProbe | null;
  /** 回报保留率：只对买入、有卖一价、两个价都在 (0, 1] 里（均价不到 1）时有。 */
  retention: number | null;
  /** 标「已跑远」：现价比均价贵（按显示的精度），保留率低于 staleRetention。 */
  stale: boolean;
}

/**
 * 按卖盘（升序）逐档吃 usdAmt 美元：每一档吃了多少份、什么价。和 simulateBookBuy 同一个走法，留着
 * 每一档，吃单手续费按档算。
 */
export function takeAsks(
  asks: readonly BookLevel[],
  usdAmt: number,
): { size: number; price: number }[] {
  const out: { size: number; price: number }[] = [];
  let remaining = usdAmt;
  for (const lv of asks) {
    if (remaining <= 1e-9) break;
    const take = Math.min(remaining, lv.price * lv.size);
    if (!(take > 0)) continue;
    out.push({ size: take / lv.price, price: lv.price });
    remaining -= take;
  }
  return out;
}

/**
 * 回报保留率 = ((1 − 现价) / 现价) ÷ ((1 − 均价) / 均价)。现价不在 (0, 1]、均价不在 (0, 1) 里时算不了，
 * 是 null。
 */
export function retentionOf(price: number, vwap: number): number | null {
  if (!(price > 0 && price <= 1) || !(vwap > 0 && vwap < 1)) return null;
  return (1 - price) / price / ((1 - vwap) / vwap);
}

// 消息里显示的价格（cents：一位小数）换成整数的 0.1¢，追价成本按它算，和读者看到的两个数对得上。
const shownTenths = (p: number): number =>
  Math.round(Number((p * 100).toFixed(1)) * 10);

const tenthsText = (t: number): string =>
  `${t % 10 === 0 ? String(t / 10) : (t / 10).toFixed(1)}¢`;

/**
 * 现价比均价贵多少，按消息里显示的精度（0.1¢）比，单位是 0.1¢（便宜是负数）。个人规则的最大追价（S22）
 * 按它判，和读者在价格行里看到的「贵 2¢」对得上。
 */
export const dearerTenths = (price: number, vwap: number): number =>
  shownTenths(price) - shownTenths(vwap);

// 「已跑远」：现价比均价贵（按显示的精度），保留率低于 staleRetention。
const isStale = (
  side: "BUY" | "SELL",
  bestAsk: number | null,
  vwap: number,
  retention: number | null,
  staleRetention: number,
): boolean =>
  side === "BUY" &&
  bestAsk != null &&
  dearerTenths(bestAsk, vwap) > 0 &&
  retention != null &&
  retention < staleRetention - 1e-9;

/** 按一次读数算现价段。fees 是市场的手续费（查不到时「现在跟」那一行写「未计手续费」）。 */
export function quoteFigures(o: {
  reading: BookReading;
  side: "BUY" | "SELL";
  vwap: number;
  fees: MarketFees | null | undefined;
  staleRetention: number;
}): QuoteFigures {
  const ok = o.reading.status === "ok";
  const asks = ok ? o.reading.asks : [];
  const bids = ok ? o.reading.bids : [];
  const bestAsk = asks.length > 0 ? asks[0].price : null;
  const bestBid = bids.length > 0 ? bids[0].price : null;
  const taken = takeAsks(asks, FOLLOW_PROBE_USD);
  let shares = 0;
  let filledUsd = 0;
  for (const t of taken) {
    shares += t.size;
    filledUsd += t.size * t.price;
  }
  const full = filledUsd >= FOLLOW_PROBE_USD - 1e-6;
  const buy = o.side === "BUY";
  const retention =
    buy && bestAsk != null ? retentionOf(bestAsk, o.vwap) : null;
  return {
    ok,
    side: o.side,
    vwap: o.vwap,
    bestAsk,
    bestBid,
    ask100: full && shares > 0 ? filledUsd / shares : null,
    follow:
      buy && taken.length > 0
        ? { shares, filledUsd, ret: buyReturn(taken, o.fees) }
        : null,
    retention,
    stale: isStale(o.side, bestAsk, o.vwap, retention, o.staleRetention),
  };
}

/**
 * 只有卖一价和买一价、没有整个簿时的现价段数字（个人规则的合单通知，S22：价格行只写第 1 行，读数可能来自
 * order_quotes 里记下的一行）。没有「现在跟 $100」那一行。
 */
export function quoteFiguresAt(o: {
  ask: number | null;
  bid: number | null;
  side: "BUY" | "SELL";
  vwap: number;
  staleRetention: number;
}): QuoteFigures {
  const retention =
    o.side === "BUY" && o.ask != null ? retentionOf(o.ask, o.vwap) : null;
  return {
    ok: true,
    side: o.side,
    vwap: o.vwap,
    bestAsk: o.ask,
    bestBid: o.bid,
    ask100: null,
    follow: null,
    retention,
    stale: isStale(o.side, o.ask, o.vwap, retention, o.staleRetention),
  };
}

// 若中净赚：同回报行的写法，四舍五入到整数美元，亏的写「-$3」。
function netText(r: BuyReturn, money: (n: number) => string): string {
  return Math.round(r.netUsd) < 0
    ? `-${money(-r.netUsd)}`
    : money(Math.max(0, r.netUsd));
}

/**
 * 现价段的价格行（不含「成交于 N 前」，那一行由调用方放在最前面）。没读到是空数组：消息里不出现
 * 现价段。money 是金额的写法，默认 Telegram 的（$69）。
 */
export function quoteLines(
  q: QuoteFigures | null | undefined,
  money: (n: number) => string = usd,
): string[] {
  if (!q || !q.ok) return [];
  if (q.side === "SELL") {
    if (q.bestBid == null) return ["现在没有买单"];
    const d = shownTenths(q.bestBid) - shownTenths(q.vwap);
    const cmp =
      d === 0
        ? "与其卖出均价持平"
        : d < 0
          ? `比其卖出均价低 ${tenthsText(-d)}`
          : `比其卖出均价高 ${tenthsText(d)}`;
    return [`现价 ${cents(q.bestBid)} · ${cmp}`];
  }
  if (q.bestAsk == null) return ["现在没有卖单"];
  const d = shownTenths(q.bestAsk) - shownTenths(q.vwap);
  const head = [`现价 ${cents(q.bestAsk)}`];
  if (d > 0) {
    head.push(`比其均价贵 ${tenthsText(d)}`);
    if (q.retention != null) {
      head.push(
        `回报保留 ${Math.min(100, Math.floor(q.retention * 100 + 1e-6))}%`,
      );
    }
    if (q.stale) head.push("已跑远");
  } else if (d < 0) {
    head.push(`比其均价便宜 ${tenthsText(-d)}`);
  } else {
    head.push("与其均价持平");
  }
  const lines = [head.join(" · ")];
  const f = q.follow;
  if (f) {
    if (f.filledUsd < FOLLOW_PROBE_USD - 1e-6) {
      lines.push(`盘口只够跟 ${money(Math.floor(f.filledUsd))}`);
    } else if (f.ret) {
      const line = `现在跟 ${money(FOLLOW_PROBE_USD)} → 若中净赚 ${netText(f.ret, money)}`;
      lines.push(f.ret.feeCounted ? line : `${line} · 未计手续费`);
    }
  }
  return lines;
}

/** 读一个代币的两边的簿；timeoutMs 到了应当中止。null 是响应的形状不对。 */
export type BookReader = (
  asset: string,
  timeoutMs: number,
) => Promise<Book | null>;

const isTimeoutError = (e: unknown): boolean =>
  e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

/**
 * 盘口读取：每轮的预算、30 秒的复用、等待的时限。投递一个实例（跨轮保留缓存），每轮开头 beginRound。
 * 读失败不抛：返回一个 timeout 或 error 的读数。
 */
export class OrderQuoteReader {
  private used = 0;
  private readonly cache = new Map<string, BookReading>();
  private readonly inflight = new Map<string, Promise<BookReading>>();
  private readonly limit: number;
  private readonly reuseSec: number;

  constructor(
    private readonly getBook: BookReader,
    opts: { readsPerRound?: number; reuseSec?: number } = {},
  ) {
    this.limit = opts.readsPerRound ?? QUOTE_READS_PER_ROUND;
    this.reuseSec = opts.reuseSec ?? QUOTE_REUSE_SEC;
  }

  /** 这一轮读了几次（复用的不算）。 */
  get reads(): number {
    return this.used;
  }

  /** 新的一轮：预算清零，过了复用期的读数扔掉。 */
  beginRound(nowSec: number): void {
    this.used = 0;
    for (const [asset, r] of this.cache) {
      if (r.at < nowSec - this.reuseSec) this.cache.delete(asset);
    }
  }

  /** 30 秒内读过的（不读）。 */
  cached(asset: string, nowSec: number): BookReading | null {
    const r = this.cache.get(asset);
    return r && r.at >= nowSec - this.reuseSec ? r : null;
  }

  /**
   * 有 30 秒内的读数就复用，同一个代币正在读就等那一次；不然读一次（占这一轮的预算，最多等 waitMs）。
   * 这一轮的预算用完了返回 null。
   */
  read(
    asset: string,
    nowSec: number,
    waitMs: number,
  ): Promise<BookReading | null> {
    const hit = this.cached(asset, nowSec);
    if (hit) return Promise.resolve(hit);
    const going = this.inflight.get(asset);
    if (going) return going;
    if (this.used >= this.limit) return Promise.resolve(null);
    this.used++;
    const p = this.fetchWithin(asset, nowSec, waitMs)
      .then((r) => {
        this.cache.set(asset, r);
        return r;
      })
      .finally(() => this.inflight.delete(asset));
    this.inflight.set(asset, p);
    return p;
  }

  private async fetchWithin(
    asset: string,
    nowSec: number,
    waitMs: number,
  ): Promise<BookReading> {
    const empty = { asset, at: nowSec, asks: [], bids: [] };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), waitMs);
    });
    try {
      const got = await Promise.race([
        Promise.resolve()
          .then(() => this.getBook(asset, waitMs))
          .then(
            (book) => ({ book }),
            (error: unknown) => ({ error }),
          ),
        late,
      ]);
      if (got === "late") {
        console.warn(
          `[orders] book read for ${asset} timed out after ${waitMs}ms`,
        );
        return { ...empty, status: "timeout" };
      }
      if ("error" in got) {
        const timeout = isTimeoutError(got.error);
        console.warn(
          `[orders] book read for ${asset} ${timeout ? "timed out" : "failed"}:`,
          got.error,
        );
        return { ...empty, status: timeout ? "timeout" : "error" };
      }
      if (!got.book) {
        console.warn(`[orders] book read for ${asset}: unexpected shape`);
        return { ...empty, status: "error" };
      }
      return {
        asset,
        at: nowSec,
        status: "ok",
        asks: got.book.asks,
        bids: got.book.bids,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** order_quotes 一行指向的东西：哪条链、哪张合单、哪条事件，和谁比。 */
export interface QuoteRef {
  rootId: number;
  orderId: number;
  eventId: number;
  kind: QuoteKind;
  /** 这次发送或编辑按哪一笔成交算「离末笔成交多久」。 */
  lastFillTs: number;
  /** 和谁比的均价（买入是均价，卖出是卖出均价）。 */
  vwap: number | null;
}

/**
 * 记一行读数。同一条事件、同一类只记一行（INSERT OR IGNORE）：两个进程各读一遍、或者一次编辑
 * 下一轮重试，留下的都是先写的那行。
 */
export function recordQuote(
  db: DB,
  ref: QuoteRef,
  reading: BookReading,
  q: QuoteFigures,
): void {
  db.prepare(
    `INSERT OR IGNORE INTO order_quotes
       (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap, best_ask, best_bid,
        ask_100, retention, stale)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ref.rootId,
    ref.orderId,
    ref.eventId,
    ref.kind,
    reading.status,
    reading.at,
    ref.lastFillTs,
    ref.vwap,
    q.bestAsk,
    q.bestBid,
    q.ask100,
    q.retention,
    q.stale ? 1 : 0,
  );
}

/** 首发之后排一行后台读数：状态 pending、价格列空着，at 先记排队的时刻。 */
export function queueQuote(db: DB, ref: QuoteRef, nowSec: number): void {
  db.prepare(
    `INSERT OR IGNORE INTO order_quotes
       (root_id, order_id, event_id, kind, status, at, last_fill_ts, vwap)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(
    ref.rootId,
    ref.orderId,
    ref.eventId,
    ref.kind,
    nowSec,
    ref.lastFillTs,
    ref.vwap,
  );
}

/** 排着等后台读的一行，带上它那条链的代币和方向。 */
export interface PendingQuote {
  id: number;
  rootId: number;
  asset: string;
  side: "BUY" | "SELL";
  vwap: number | null;
  /** 排队的时刻。 */
  at: number;
}

/**
 * 后台读数：排了超过 giveUpSec 的记 expired（返回几行），其余按排队先后返回。
 */
export function takePendingQuotes(
  db: DB,
  nowSec: number,
  giveUpSec = QUOTE_GIVE_UP_SEC,
): { pending: PendingQuote[]; expired: number } {
  const expired = db
    .prepare(
      "UPDATE order_quotes SET status = 'expired' WHERE status = 'pending' AND at < ?",
    )
    .run(nowSec - giveUpSec).changes;
  const rows = db
    .prepare(
      `SELECT q.id, q.root_id, q.vwap, q.at, o.asset, o.side
         FROM order_quotes q JOIN orders o ON o.id = q.root_id
        WHERE q.status = 'pending'
        ORDER BY q.id`,
    )
    .all() as {
    id: number;
    root_id: number;
    vwap: number | null;
    at: number;
    asset: string;
    side: string;
  }[];
  return {
    expired,
    pending: rows.map((r) => ({
      id: r.id,
      rootId: r.root_id,
      asset: r.asset,
      side: r.side === "SELL" ? "SELL" : "BUY",
      vwap: r.vwap,
      at: r.at,
    })),
  };
}

/** 后台读回来了：把排着的那行填上（只填还是 pending 的，两个进程各读一遍只留先写的）。 */
export function completeQuote(
  db: DB,
  id: number,
  reading: BookReading,
  q: QuoteFigures,
): boolean {
  return (
    db
      .prepare(
        `UPDATE order_quotes
            SET status = ?, at = ?, best_ask = ?, best_bid = ?, ask_100 = ?, retention = ?, stale = ?
          WHERE id = ? AND status = 'pending'`,
      )
      .run(
        reading.status,
        reading.at,
        q.bestAsk,
        q.bestBid,
        q.ask100,
        q.retention,
        q.stale ? 1 : 0,
        id,
      ).changes === 1
  );
}
