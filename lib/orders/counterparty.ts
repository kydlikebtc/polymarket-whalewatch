import type { DB } from "../db";
import {
  getMarketTrades,
  MARKET_TRADES_PAGE_LIMIT,
  type MarketTradesOpts,
  type MarketTradesQuery,
  type MarketTradesResult,
} from "../polymarket";
import type { Trade } from "../types";
import { MARKET_MAKER_MIN_MARKETS } from "../walletStats";
import { sourceTag } from "../walletTags";
import { ORDER_FILLS_KEEP_DAYS } from "./store";

// 合单的对手盘（拆单聚合 S28，P26）：一张合单是从谁手里买（卖）到的。只在页面上点开时读，不参与
// 触发、推送和评分。
//
// - 上游：按市场读成交带 taker_only=false 时多出挂单方的行，每行一个钱包，和吃单方同一个交易哈希
//   （2026-12-05 在运行器上探过：3 个市场 618 行挂单方全带地址，全部和吃单方同一笔交易，见 PR #182）。
//   裸的市场成交流不认 start / end，只能从最新的往回翻：翻过这张合单的首笔就停，最多 maxPages 页；
//   翻不到（热门市场一页 500 行大约一小时）记「上游翻不到这么早」，不再读。
// - 对手只算和这张合单同一笔交易里的别的钱包：用的是合单里这个钱包自己吃单的那几笔（order_fills 的
//   taker = 1、带交易哈希）；同一笔交易里这个钱包之外的行就是被它吃掉的挂单方。交易哈希对不上的行
//   不算，这个钱包自己的行不算。
// - 汇总：按钱包合计金额（份额 × 成交价）和份额，按金额排；前三个写占比，其余合成「其他 N 个钱包」；
//   集中度是前三的占比。对手在聪明钱名单上写名单标签，做市商按 wallet_stats 交易过的市场数（和全站
//   的「🤖 做市机器人」同一条线）。不评价好坏，只写是谁。
// - 落库：读一次写进 order_counterparty_reads（这张合单读过没有、结果）和 order_counterparties（每个
//   对手一行，带读的时刻的名单和做市标记），以后读库，不再调上游。和成交明细一样留 90 天。
// - 合单还在成交（state 不是 closed）的不读：读到的只是一半；成交明细已经清掉（90 天）的不读，写
//   「成交明细已清理」。
// - 限速：每分钟全站最多 RATE.perMinute 次上游请求（一页算一次），在读之前按要翻的页数预留；不够就答
//   「稍后再试」，什么都不写。

export const COUNTERPARTY_RULES = {
  /** 往回最多翻几页。 */
  maxPages: 6,
  /** 每页多少行。 */
  pageRows: MARKET_TRADES_PAGE_LIMIT,
  /** 前几个对手单列。 */
  top: 3,
  /** 每分钟全站最多几次上游请求。 */
  perMinute: 30,
  /** 读过的结果留多少天（跟成交明细）。 */
  keepDays: ORDER_FILLS_KEEP_DAYS,
} as const;

/** 一个对手（同一笔交易里被这张合单吃掉的挂单方）。 */
export interface Counterparty {
  wallet: string;
  usd: number;
  shares: number;
  /** 几行（几笔交易里出现过）。 */
  rows: number;
}

/**
 * 从市场成交里挑出这张合单的对手：交易哈希在 txs 里、钱包不是这个钱包、市场是这个市场的行，按钱包
 * 合计，按金额从大到小排（金额一样按地址）。matched 是 txs 里在成交里找到了对手的那几笔。
 */
export function pickCounterparties(
  txs: readonly string[],
  wallet: string,
  conditionId: string,
  rows: readonly Trade[],
): { parties: Counterparty[]; matched: number } {
  const want = new Set(txs.map((t) => t.toLowerCase()));
  const w = wallet.toLowerCase();
  const cid = conditionId.toLowerCase();
  const by = new Map<string, Counterparty>();
  const hit = new Set<string>();
  const seen = new Set<string>();
  for (const r of rows) {
    const tx = r.transactionHash.toLowerCase();
    if (!want.has(tx)) continue;
    const pw = r.proxyWallet.toLowerCase();
    if (pw === "" || pw === w) continue;
    if (r.conditionId.toLowerCase() !== cid) continue;
    // 翻页时同一行可能出现两次（同一秒跨页）：按整行去重。
    const k = `${tx}:${r.asset}:${pw}:${r.side}:${r.size}:${r.price}`;
    if (seen.has(k)) continue;
    seen.add(k);
    hit.add(tx);
    const p = by.get(pw) ?? { wallet: pw, usd: 0, shares: 0, rows: 0 };
    p.usd += r.size * r.price;
    p.shares += r.size;
    p.rows += 1;
    by.set(pw, p);
  }
  const parties = [...by.values()].sort(
    (a, b) => b.usd - a.usd || a.wallet.localeCompare(b.wallet),
  );
  return { parties, matched: hit.size };
}

/** 页面上的一个对手（前三个之一）。 */
export interface CounterpartyRow {
  wallet: string;
  usd: number;
  shares: number;
  /** 占全部对手金额的比例（0–1）。 */
  share: number;
  /** 在聪明钱名单上：名单标签；不在是 null。 */
  smartLabel: string | null;
  /** 做市商（交易过的市场数到线）。 */
  marketMaker: boolean;
}

export type CounterpartyState =
  /** 读过了，下面是结果（对手可能是 0 个）。 */
  | "ok"
  /** 读过了，上游往回翻不到这张合单的首笔。 */
  | "out_of_reach"
  /** 合单还在成交，收单以后再看。 */
  | "open"
  /** 成交明细已经清掉（90 天）。 */
  | "pruned"
  /** 合单里没有这个钱包自己吃单、带交易哈希的成交（全是挂单成交，或者是撤退单拆出来的）。 */
  | "no_taker_fills";

export interface OrderCounterparty {
  orderId: number;
  state: CounterpartyState;
  /** 读的时刻；没读过是 null。 */
  readAt: number | null;
  /** 这张合单里这个钱包自己吃单的笔数（按交易）。 */
  fills: number;
  /** 其中在市场成交里找到了对手的笔数。 */
  matchedFills: number;
  /** 全部对手的金额合计。 */
  totalUsd: number;
  /** 对手个数。 */
  wallets: number;
  /** 前三个。 */
  top: CounterpartyRow[];
  /** 其余合成一行；没有其余是 null。 */
  others: { wallets: number; usd: number; share: number } | null;
  /** 集中度：前三的金额占比；没有对手是 null。 */
  concentration: number | null;
  /** 上游翻到的最早一行的时刻（out_of_reach 时说明翻到哪里）。 */
  oldestTs: number | null;
  rules: typeof COUNTERPARTY_RULES;
}

/** 前三个加「其他」，占比和集中度。 */
export function summarizeCounterparties(parties: readonly Counterparty[]): {
  totalUsd: number;
  top: Counterparty[];
  others: { wallets: number; usd: number; share: number } | null;
  concentration: number | null;
  shareOf: (usd: number) => number;
} {
  const totalUsd = parties.reduce((s, p) => s + p.usd, 0);
  const shareOf = (usd: number) => (totalUsd > 0 ? usd / totalUsd : 0);
  const top = parties.slice(0, COUNTERPARTY_RULES.top);
  const rest = parties.slice(COUNTERPARTY_RULES.top);
  const restUsd = rest.reduce((s, p) => s + p.usd, 0);
  return {
    totalUsd,
    top,
    others:
      rest.length > 0
        ? { wallets: rest.length, usd: restUsd, share: shareOf(restUsd) }
        : null,
    concentration:
      parties.length > 0 ? shareOf(top.reduce((s, p) => s + p.usd, 0)) : null,
    shareOf,
  };
}

// ---------------------------------------------------------------- 限速

/**
 * 每分钟全站最多 perMinute 次上游请求（进程内，滑动一分钟）。take(n) 一次预留 n 次，不够就一次也不
 * 预留，返回 false。
 */
export class UpstreamBudget {
  private stamps: number[] = [];
  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  take(n: number): boolean {
    const t = this.now();
    this.stamps = this.stamps.filter((s) => s > t - 60_000);
    if (this.stamps.length + n > this.perMinute) return false;
    for (let i = 0; i < n; i++) this.stamps.push(t);
    return true;
  }

  /** 预留了没用上的还回去（翻页提前停了）。 */
  give(n: number): void {
    this.stamps.splice(this.stamps.length - n, n);
  }
}

const sharedBudget = new UpstreamBudget(COUNTERPARTY_RULES.perMinute);

// ---------------------------------------------------------------- 读库

interface OrderRow {
  id: number;
  wallet: string;
  condition_id: string;
  first_ts: number;
  state: string;
}

interface ReadRow {
  read_at: number;
  status: string;
  fills: number;
  matched_fills: number;
  oldest_ts: number | null;
}

interface PartyRow {
  wallet: string;
  usd: number;
  shares: number;
  smart_label: string | null;
  mm: number;
}

function orderRow(db: DB, id: number): OrderRow | null {
  return (
    (db
      .prepare(
        "SELECT id, wallet, condition_id, first_ts, state FROM orders WHERE id = ?",
      )
      .get(id) as OrderRow | undefined) ?? null
  );
}

/** 这张合单里这个钱包自己吃单、带交易哈希的成交（按交易去重）。 */
function takerTxs(db: DB, id: number): string[] {
  const rows = db
    .prepare(
      "SELECT DISTINCT lower(tx) AS tx FROM order_fills WHERE order_id = ? AND taker = 1 AND tx IS NOT NULL AND tx != '' ORDER BY tx",
    )
    .all(id) as { tx: string }[];
  return rows.map((r) => r.tx);
}

function hasFills(db: DB, id: number): boolean {
  return (
    db
      .prepare("SELECT 1 FROM order_fills WHERE order_id = ? LIMIT 1")
      .get(id) != null
  );
}

function blank(
  orderId: number,
  state: CounterpartyState,
  fills = 0,
): OrderCounterparty {
  return {
    orderId,
    state,
    readAt: null,
    fills,
    matchedFills: 0,
    totalUsd: 0,
    wallets: 0,
    top: [],
    others: null,
    concentration: null,
    oldestTs: null,
    rules: COUNTERPARTY_RULES,
  };
}

/** 读过的结果（读库）。没读过是 null。 */
function storedResult(db: DB, orderId: number): OrderCounterparty | null {
  const r = db
    .prepare(
      "SELECT read_at, status, fills, matched_fills, oldest_ts FROM order_counterparty_reads WHERE order_id = ?",
    )
    .get(orderId) as ReadRow | undefined;
  if (!r) return null;
  const rows = db
    .prepare(
      "SELECT wallet, usd, shares, smart_label, mm FROM order_counterparties WHERE order_id = ? ORDER BY usd DESC, wallet",
    )
    .all(orderId) as PartyRow[];
  const s = summarizeCounterparties(
    rows.map((p) => ({
      wallet: p.wallet,
      usd: p.usd,
      shares: p.shares,
      rows: 0,
    })),
  );
  const meta = new Map(rows.map((p) => [p.wallet, p]));
  return {
    orderId,
    state: r.status === "out_of_reach" ? "out_of_reach" : "ok",
    readAt: r.read_at,
    fills: r.fills,
    matchedFills: r.matched_fills,
    totalUsd: s.totalUsd,
    wallets: rows.length,
    top: s.top.map((p) => ({
      wallet: p.wallet,
      usd: p.usd,
      shares: p.shares,
      share: s.shareOf(p.usd),
      smartLabel: meta.get(p.wallet)?.smart_label ?? null,
      marketMaker: meta.get(p.wallet)?.mm === 1,
    })),
    others: s.others,
    concentration: s.concentration,
    oldestTs: r.oldest_ts,
    rules: COUNTERPARTY_RULES,
  };
}

/** 读的时刻的名单标签和做市标记。 */
function labelWallets(
  db: DB,
  wallets: readonly string[],
): Map<string, { smartLabel: string | null; mm: boolean }> {
  const out = new Map<string, { smartLabel: string | null; mm: boolean }>();
  for (const w of wallets) out.set(w, { smartLabel: null, mm: false });
  if (wallets.length === 0) return out;
  const ph = wallets.map(() => "?").join(",");
  const smart = db
    .prepare(
      `SELECT lower(address) AS address, source, is_whitelist FROM smart_wallets WHERE lower(address) IN (${ph})`,
    )
    .all(...wallets) as {
    address: string;
    source: string | null;
    is_whitelist: number;
  }[];
  for (const r of smart) {
    const e = out.get(r.address);
    if (!e) continue;
    e.smartLabel = r.is_whitelist
      ? "🏆 手动白名单"
      : r.source
        ? sourceTag(r.source).label
        : "池成员·来源未知";
  }
  const mm = db
    .prepare(
      `SELECT lower(wallet) AS wallet FROM wallet_stats WHERE markets_traded >= ? AND lower(wallet) IN (${ph})`,
    )
    .all(MARKET_MAKER_MIN_MARKETS, ...wallets) as { wallet: string }[];
  for (const r of mm) {
    const e = out.get(r.wallet);
    if (e) e.mm = true;
  }
  return out;
}

/** 不调上游：读过的结果，或者为什么不读；需要读是 null。 */
export function readOrderCounterparty(
  db: DB,
  orderId: number,
): OrderCounterparty | "not_found" | null {
  const o = orderRow(db, orderId);
  if (!o) return "not_found";
  const stored = storedResult(db, orderId);
  if (stored) return stored;
  if (!hasFills(db, orderId)) return blank(orderId, "pruned");
  const txs = takerTxs(db, orderId);
  if (txs.length === 0) return blank(orderId, "no_taker_fills");
  if (o.state !== "closed") return blank(orderId, "open", txs.length);
  return null;
}

export type MarketTradesReader = (
  q: MarketTradesQuery,
  opts: MarketTradesOpts,
) => Promise<MarketTradesResult>;

export interface CounterpartyDeps {
  read?: MarketTradesReader;
  budget?: UpstreamBudget;
  nowSec?: number;
}

/**
 * 点开一张合单：读过的读库；没读过、能读的，调一次上游、落库、返回。限速不够返回 "rate_limited"，
 * 什么都不写；上游失败抛错，什么都不写（下次点开再读）。
 */
export async function loadOrderCounterparty(
  db: DB,
  orderId: number,
  deps: CounterpartyDeps = {},
): Promise<OrderCounterparty | "not_found" | "rate_limited"> {
  const ready = readOrderCounterparty(db, orderId);
  if (ready !== null) return ready;
  const o = orderRow(db, orderId)!;
  const txs = takerTxs(db, orderId);
  const budget = deps.budget ?? sharedBudget;
  const pages = COUNTERPARTY_RULES.maxPages;
  if (!budget.take(pages)) return "rate_limited";
  let res: MarketTradesResult;
  try {
    res = await (deps.read ?? getMarketTrades)(
      { condition: o.condition_id, takerOnly: false },
      {
        untilTs: o.first_ts,
        maxPages: pages,
        limit: COUNTERPARTY_RULES.pageRows,
      },
    );
  } catch (e) {
    budget.give(pages);
    throw e;
  }
  budget.give(Math.max(0, pages - res.pages));
  const reached =
    !res.truncated || (res.oldestTs != null && res.oldestTs < o.first_ts);
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const { parties, matched } = reached
    ? pickCounterparties(txs, o.wallet, o.condition_id, res.rows)
    : { parties: [], matched: 0 };
  const labels = labelWallets(
    db,
    parties.map((p) => p.wallet),
  );
  db.transaction(() => {
    const done = db
      .prepare(
        "INSERT OR IGNORE INTO order_counterparty_reads (order_id, read_at, status, fills, matched_fills, oldest_ts, pages) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        orderId,
        nowSec,
        reached ? "ok" : "out_of_reach",
        txs.length,
        matched,
        res.oldestTs,
        res.pages,
      );
    // 两个请求同时读了同一张：先落库的算数。
    if (done.changes === 0) return;
    const put = db.prepare(
      "INSERT INTO order_counterparties (order_id, wallet, usd, shares, rows, smart, smart_label, mm, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const p of parties) {
      const l = labels.get(p.wallet)!;
      put.run(
        orderId,
        p.wallet,
        p.usd,
        p.shares,
        p.rows,
        l.smartLabel ? 1 : 0,
        l.smartLabel,
        l.mm ? 1 : 0,
        nowSec,
      );
    }
  })();
  return storedResult(db, orderId)!;
}
