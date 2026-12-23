import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { bookCapacityUsd, parseAskBook } from "./orderBook";
import {
  TAIL_BOOK_MAX,
  TAIL_DEPTH_CENTS,
  TAIL_MIN_PRICE,
  tailBookOrder,
  tailEntry,
  tailListable,
  type TailEntry,
  type TailInput,
} from "./yieldRules";

// 尾盘市场领先一边的卖一盘口(/yield 的尾盘年化表,Coinglass 方向第三期 ④ G16,2026-11-11)。
//
// 尾盘年化本身只用行情快照里 gamma 给的卖一、截止时间和费率,零上游;这里补的是「卖一
// 挂了多少钱」:按那一边的卖一能买进多少,年化才有意义。每 10 分钟给年化最高的 300 个
// 尾盘市场各问一次 CLOB 的 /book(上限是每 10 秒 1,500 次;一轮 300 次,隔 50 毫秒一次),
// 记到 market_latest 的 book_* 几列:读的时刻、读的是哪一边、最优卖价、最优卖价上挂的钱、
// 往上 1 美分以内挂的钱。
//
// 读的是领先那一边自己的 token(第二个结果领先就读第二个 token 的盘口)。token id 是行情
// 快照从 gamma 的 clobTokenIds 存下的;没有的市场不读。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和推送。

/** 上游计量标签(运营页的计量表按它分)。 */
export const TAIL_BOOK_LABEL = "tailBooks";
const CLOB_BOOK = "https://clob.polymarket.com/book";
/** 两次 /book 之间隔多久。 */
const BOOK_SPACING_MS = 50;
/** 浮点:0.1 存进库里再读出来不一定正好是 0.1,两头各放一点。 */
const EPS = 1e-9;

/** market_latest 里算尾盘要的那几列(这条循环和读取层 lib/yieldBoard.ts 共用)。 */
export interface TailDbRow {
  condition_id: string;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  price1: number | null;
  bid: number | null;
  ask: number | null;
  end_ts: number | null;
  accepting: number;
  short_window: number;
  neg_risk: number;
  fees_enabled: number;
  fee_rate: number | null;
  fee_exponent: number | null;
  vol24: number | null;
  liq: number | null;
  uma_status: string | null;
  token0: string | null;
  token1: string | null;
  book_at: number | null;
  book_side: number | null;
  book_ask: number | null;
  book_ask_usd: number | null;
  book_depth_usd: number | null;
  /** 开没开持仓奖励:1 / 0;NULL = 快照那一行看不出来。 */
  holding_rewards: number | null;
}

// 领先一边到了 90¢、在收单、不是短周期盘、写明了截止时间的市场。价格条件在库里先粗筛
// 一遍,准的判断在 tailEntry。
const TAIL_SQL = `
  SELECT condition_id, title, event_slug, event_title, category, subcategory,
         outcome0, outcome1, price, price1, bid, ask, end_ts, accepting, short_window,
         neg_risk, fees_enabled, fee_rate, fee_exponent, vol24, liq, uma_status,
         token0, token1, book_at, book_side, book_ask, book_ask_usd, book_depth_usd,
         holding_rewards
    FROM market_latest
   WHERE seen_at >= ? AND short_window = 0 AND accepting = 1 AND end_ts IS NOT NULL
     AND (price >= ? OR price <= ?)`;

/** 行情快照里最近两轮(从 floor 起)见到的、领先一边到了 90¢ 的市场。 */
export function readTailDbRows(db: DB, floor: number): TailDbRow[] {
  return db
    .prepare(TAIL_SQL)
    .all(floor, TAIL_MIN_PRICE - EPS, 1 - TAIL_MIN_PRICE + EPS) as TailDbRow[];
}

export function tailInputOf(r: TailDbRow): TailInput {
  return {
    price: r.price,
    price1: r.price1,
    bid: r.bid,
    ask: r.ask,
    endTs: r.end_ts,
    accepting: r.accepting === 1,
    shortWindow: r.short_window === 1,
    feesEnabled: r.fees_enabled === 1,
    feeRate: r.fee_rate,
    feeExponent: r.fee_exponent,
    holdingRewards: r.holding_rewards == null ? null : r.holding_rewards === 1,
  };
}

export interface TailCandidate {
  conditionId: string;
  side: 0 | 1;
  /** 领先那一边的 token id;行情快照没存下是 null(不读)。 */
  token: string | null;
  entry: TailEntry;
}

/**
 * 这一轮读哪些市场的盘口:行情快照最近两轮见到的尾盘市场,收益率是正的(或者手续费
 * 不明),按年化从高到低,最多 max 个。快照停了就是空的。
 */
export function pickTailCandidates(
  db: DB,
  nowSec: number,
  max: number = TAIL_BOOK_MAX,
): TailCandidate[] {
  const out: TailCandidate[] = [];
  for (const r of readTailDbRows(db, nowSec - LATEST_FRESH_SEC)) {
    const entry = tailEntry(tailInputOf(r), nowSec);
    if (!entry || !tailListable(entry)) continue;
    out.push({
      conditionId: r.condition_id,
      side: entry.side,
      token: entry.side === 0 ? r.token0 : r.token1,
      entry,
    });
  }
  out.sort(
    (a, b) =>
      tailBookOrder(a.entry, b.entry) ||
      (a.conditionId < b.conditionId ? -1 : 1),
  );
  return out.slice(0, max);
}

/** 一份盘口里这里要的三样。没有人挂卖单:三样都是 null。 */
export interface BookReading {
  ask: number | null;
  askUsd: number | null;
  depthUsd: number | null;
}

/** /book 的响应 → 读数;形状不对是 null(当没读到)。 */
export function bookReadingOf(raw: unknown): BookReading | null {
  const book = parseAskBook(raw);
  if (!book) return null;
  if (book.asks.length === 0)
    return { ask: null, askUsd: null, depthUsd: null };
  const best = book.asks[0].price;
  let atBest = 0;
  for (const lv of book.asks) {
    if (lv.price > best + EPS) break;
    atBest += lv.price * lv.size;
  }
  return {
    ask: best,
    askUsd: atBest,
    depthUsd: bookCapacityUsd(book.asks, TAIL_DEPTH_CENTS),
  };
}

async function fetchBook(token: string): Promise<unknown> {
  const res = await fetchWithRetry(
    `${CLOB_BOOK}?token_id=${encodeURIComponent(token)}`,
    {
      attempts: 2,
      timeoutMs: 10_000,
      label: TAIL_BOOK_LABEL,
      headers: { "User-Agent": "polymarket-whalewatch" },
    },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export interface TailBooksRead {
  /** 这一轮该读的市场。 */
  candidates: number;
  /** 读到并记下的。 */
  read: number;
  /** 其中那一边没有人挂卖单的。 */
  empty: number;
  /** 没读到的(上游报错、超时、形状不对),和第一个报错。 */
  failed: number;
  error: string | null;
  /** 行情快照没存下 token、读不了的。 */
  noToken: number;
  /** 时间到了,后面的没读。 */
  timedOut: boolean;
}

export interface TailBooksDeps {
  fetchBook?: (token: string) => Promise<unknown>;
  nowSec?: () => number;
  nowMs?: () => number;
  /** 这个时刻(毫秒)以后不再发新的请求。 */
  deadlineMs?: number;
  /** 两次请求之间等一下;默认 50 毫秒。 */
  pause?: () => Promise<void>;
}

const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);
const round2 = (v: number | null): number | null =>
  v == null ? null : Math.round(v * 100) / 100;

/**
 * 读一轮盘口,读完一起写进 market_latest。从不抛:读不到的市场留着上一次的读数
 * (页面只用 30 分钟以内、读的又是现在领先那一边的)。
 */
export async function readTailBooks(
  db: DB,
  deps: TailBooksDeps = {},
): Promise<TailBooksRead> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? Date.now;
  const pause =
    deps.pause ??
    (() => new Promise<void>((r) => setTimeout(r, BOOK_SPACING_MS)));
  const get = deps.fetchBook ?? fetchBook;
  const candidates = pickTailCandidates(db, clock());
  const out: TailBooksRead = {
    candidates: candidates.length,
    read: 0,
    empty: 0,
    failed: 0,
    error: null,
    noToken: 0,
    timedOut: false,
  };
  const got: { c: TailCandidate; at: number; b: BookReading }[] = [];
  for (const c of candidates) {
    if (!c.token) {
      out.noToken++;
      continue;
    }
    if (deps.deadlineMs != null && nowMs() >= deps.deadlineMs) {
      out.timedOut = true;
      break;
    }
    try {
      const b = bookReadingOf(await get(c.token));
      if (b) {
        got.push({ c, at: clock(), b });
      } else {
        out.failed++;
        out.error ??= "unrecognized book shape";
      }
    } catch (e) {
      out.failed++;
      out.error ??= errText(e).slice(0, 200);
    }
    await pause();
  }
  if (got.length > 0) {
    const upd = db.prepare(
      `UPDATE market_latest
          SET book_at = ?, book_side = ?, book_ask = ?, book_ask_usd = ?, book_depth_usd = ?
        WHERE condition_id = ?`,
    );
    try {
      db.transaction(() => {
        for (const { c, at, b } of got) {
          upd.run(
            at,
            c.side,
            b.ask,
            round2(b.askUsd),
            round2(b.depthUsd),
            c.conditionId,
          );
        }
      })();
      out.read = got.length;
      out.empty = got.filter((g) => g.b.ask == null).length;
    } catch (e) {
      out.failed += got.length;
      out.error ??= `write failed: ${errText(e)}`;
    }
  }
  return out;
}
