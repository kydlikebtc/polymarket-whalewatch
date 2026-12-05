import type { DB } from "../db";
import { settleWon } from "../outcomeStats";
import { readOrderEngineSince } from "./config";
import { orderRuleOf, type OrderRule } from "./feedOrders";
import { EXIT_CLOSE_PCT, EXIT_RETREAT_PCT } from "./follow";
import {
  execStylesFor,
  walletExecShares,
  type ExecStyle,
  type ExecStyleShares,
} from "./execStyle";
import { relativeSizes, type RelativeSize } from "./relativeSize";
import { sessionize, type SessionFill } from "./sessionize";

// 钱包页的出手记录（拆单聚合 S20，P18）。一行是这个钱包的一次出手，也就是一条跟进链：
//
// - 行：这个钱包的 order_chains，影子和正式都算（页面上不区分），按根合单的触发时刻倒序，最近
//   windowDays 天，最多 maxRows 行。
// - 规模：链的同向累计（金额、份额、均价）、出手次数（链上的合单数，不含撤退单，就是 chain.orders）
//   和笔数（chain.fills）。点开一行看到每一次出手（链上的合单按序号排，撤退单也列出来）。
// - 过程：加码几次是这条链 add 事件的条数（按加码提醒的规则，累计比上次提醒时大出一截才记一次，
//   没到的小额加单只算进出手次数）；卖出份额到买入份额的 50% 是撤退、90% 是清仓（exit_level）；
//   flip_root_id 有值是反手，写反手到的那个结果。
// - 结果：链上锚点成交对应的 alerts 行在 alert_outcomes 里的结算价；全小单的根合单没有告警行，读
//   order_outcomes。都没有的算未结算。买入链：没结算写若中净赚（剩余份额 + 卖出金额 − 累计金额，
//   剩余份额 = 份额 − 卖出份额），结算了写已实现（剩余份额 × 结算价 + 卖出金额 − 累计金额）；命中、
//   失手、平局按 settleWon（和告警战绩同一个判法）。都不减手续费。卖出链不写盈亏：不知道当初的买入
//   成本。
// - 引擎没记过的大额行（引擎上线之前、关着或出错的时段）：这个钱包在窗口里、归不到 order_fills 的
//   large、smart 行，用 sessionize() 现切，间隔和最长时长读合单引擎的配置。一行一张合单，只有规模和
//   结果，没有过程；只看得到过门槛的成交，金额是下限（atLeast）。同一笔成交的大单和聪明钱两条告警
//   只算一笔。完整记录从合单引擎这一次开始跑的时刻（order_engine_since）起。
// - 汇总：只由列出来的行算（summarizeWalletOrders），四个数和明细对得上。
//
// 只是展示：只读，不写任何表，也不碰上游。

export const WALLET_ORDERS_RULES = {
  /** 往回看几天：链按根合单的触发时刻，现切的按首笔成交的时刻。 */
  windowDays: 90,
  /** 最多列几行。 */
  maxRows: 100,
  /** 点开一行最多列几次出手，多出来的只给个数。 */
  maxSteps: 20,
  /** 现切时最多往回读几行大额行（新的在前）；读满了 capped。 */
  looseScanCap: 2_000,
  /** 合单口径的命中率至少几张合单才给数，少了页面写「样本不足」。 */
  minSamples: 10,
} as const;

/** 链上的一次出手（一张合单）。 */
export interface WalletOrderStep {
  /** 首发、加码，还是撤退（卖出）。 */
  role: "root" | "add" | "exit";
  side: "BUY" | "SELL";
  firstTs: number;
  lastTs: number;
  usd: number;
  fills: number;
  vwap: number | null;
  /**
   * 这条链的加码提醒（`add` 事件）发在这一次出手上：事件记的是发出那一刻链上最新的非撤退合单，常常
   * 就是还在成交的首发（累计比首发时大出一截）。页面在这一次后面标「加码」。
   */
  alerted: boolean;
}

/**
 * 未结算、命中、失手、平局（50/50 结算或结算价落在成交价 ±0.5¢ 以内）；卖出链结算了只写已结算，
 * 不判对错。
 */
export type WalletOrderResult = "open" | "hit" | "miss" | "push" | "settled";

export interface WalletOrderRow {
  /** 链是 chain:根合单编号，现切的是 alerts:最早入库那一行的去重键。 */
  key: string;
  /** 引擎记下的跟进链，还是在告警上现切的合单。 */
  source: "chain" | "alerts";
  /** 排序用的时刻：链是根合单的触发时刻，现切的是首笔成交的时刻。 */
  ts: number;
  /** 首笔成交的时刻。 */
  firstTs: number;
  /** 最后一笔成交的时刻（链上含撤退单）。 */
  lastTs: number;
  title: string;
  outcome: string | null;
  conditionId: string | null;
  slug: string | null;
  eventSlug: string | null;
  side: "BUY" | "SELL";
  /** 同向累计金额；现切的是下限。 */
  usd: number;
  shares: number;
  /** 金额加权的均价。 */
  vwap: number | null;
  /** 出手次数：链上的合单数，不含撤退单；现切的是 1。 */
  orders: number;
  /** 笔数（同向）；现切的只数得到过门槛的。 */
  fills: number;
  /** 出手里笔数不少于 2 的有几张。 */
  multiOrders: number;
  /** 现切的：只看得到过门槛的成交，金额、笔数是下限。 */
  atLeast: boolean;
  /** 加码事件的条数。 */
  adds: number;
  /** 撤退（卖出过半）、清仓（九成以上），没有是 null。 */
  exit: "retreat" | "closeout" | null;
  exitUsd: number;
  exitShares: number;
  /** 反手到的结果；没反手是 null，反手了但不知道结果名是空串。 */
  flipTo: string | null;
  /** 每一次出手，按序号排，最多 maxSteps 张；现切的没有。 */
  steps: WalletOrderStep[];
  /** 没列出来的出手（含撤退单）。 */
  moreSteps: number;
  result: WalletOrderResult;
  /** 这一边的结算价；没结算是 null。 */
  resolutionPrice: number | null;
  /**
   * 买入：没结算是若中净赚，结算了是已实现，都不减手续费；现切的只算看得到的成交（若中、命中是
   * 下限，失手是上限，平局不给）。卖出是 null。
   */
  pnl: number | null;
  /** 带 relative=1 时才有（拆单聚合 S29）：这条链累计金额相对钱包、相对市场的两个倍数。 */
  relative?: RelativeSize;
  /**
   * 带 exec=1 时才有（拆单聚合 S31）：链的首发合单的执行方式；现切的行、成交明细已清理的是 null。
   */
  exec?: ExecStyle | null;
}

export interface WalletOrdersSummary {
  /** 出手次数（不含撤退单）。 */
  orders: number;
  usd: number;
  /** 平均每次出手的金额。 */
  avgUsd: number | null;
  /** 笔数不少于 2 的出手。 */
  multiOrders: number;
  multiShare: number | null;
  /** 命中率的样本：已结算（命中或失手）的买入合单，一张一个。 */
  samples: number;
  hits: number;
  hitRate: number | null;
  /** 有现切的行：金额和多笔占比是下限。 */
  atLeast: boolean;
}

export interface WalletOrders {
  rows: WalletOrderRow[];
  summary: WalletOrdersSummary;
  /** 完整记录的起点：合单引擎这一次开始跑的时刻；引擎关着、没跑过是 null。 */
  since: number | null;
  /** 列满了 maxRows 行（或者现切读满了），更早的没列。 */
  capped: boolean;
  rules: {
    windowDays: number;
    maxRows: number;
    minSamples: number;
  } & OrderRule;
  /** 带 exec=1 时才有（拆单聚合 S31）：这个钱包近 90 天合单里四种执行方式的占比。 */
  exec?: ExecStyleShares;
}

/** 汇总行：只由列出来的行算。 */
export function summarizeWalletOrders(
  rows: readonly WalletOrderRow[],
): WalletOrdersSummary {
  let orders = 0;
  let usd = 0;
  let multiOrders = 0;
  let samples = 0;
  let hits = 0;
  let atLeast = false;
  for (const r of rows) {
    orders += r.orders;
    usd += r.usd;
    multiOrders += r.multiOrders;
    if (r.atLeast) atLeast = true;
    if (r.side === "BUY" && (r.result === "hit" || r.result === "miss")) {
      samples += r.orders;
      if (r.result === "hit") hits += r.orders;
    }
  }
  return {
    orders,
    usd,
    avgUsd: orders > 0 ? usd / orders : null,
    multiOrders,
    multiShare: orders > 0 ? multiOrders / orders : null,
    samples,
    hits,
    hitRate: samples > 0 ? hits / samples : null,
    atLeast,
  };
}

/** 结果和盈亏。lowerBound：现切的，只算得到看得到的成交。 */
function settle(
  side: "BUY" | "SELL",
  vwap: number | null,
  rp: number | null,
  amounts: { usd: number; shares: number; exitUsd: number; exitShares: number },
  lowerBound: boolean,
): { result: WalletOrderResult; pnl: number | null } {
  if (side === "SELL")
    return { result: rp == null ? "open" : "settled", pnl: null };
  const remaining = Math.max(0, amounts.shares - amounts.exitShares);
  if (rp == null) {
    return { result: "open", pnl: remaining + amounts.exitUsd - amounts.usd };
  }
  const won = vwap == null ? null : settleWon("BUY", vwap, rp);
  const result: WalletOrderResult = won == null ? "push" : won ? "hit" : "miss";
  // 平局时看不见的成交可能让盈亏往哪边走都有可能：现切的不给数。
  if (lowerBound && result === "push") return { result, pnl: null };
  return { result, pnl: remaining * rp + amounts.exitUsd - amounts.usd };
}

const exitOf = (level: number): WalletOrderRow["exit"] =>
  level >= EXIT_CLOSE_PCT
    ? "closeout"
    : level >= EXIT_RETREAT_PCT
      ? "retreat"
      : null;

const sideOf = (s: string): "BUY" | "SELL" => (s === "SELL" ? "SELL" : "BUY");

interface ChainDbRow {
  root_id: number;
  side: string;
  condition_id: string;
  orders: number;
  fills: number;
  usd: number;
  shares: number;
  vwap: number | null;
  exit_usd: number;
  exit_shares: number;
  exit_level: number;
  flip_root_id: number | null;
  fired_at: number;
  first_ts: number;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  outcome: string | null;
}

interface StepDbRow {
  id: number;
  role: string;
  side: string;
  first_ts: number;
  last_ts: number;
  fills: number;
  usd: number;
  vwap: number | null;
}

/** 这个钱包窗口里的链，新的在前；多读一行用来判断后面还有没有。 */
function readChains(
  db: DB,
  wallet: string,
  since: number,
  nowSec: number,
): WalletOrderRow[] {
  const chains = db
    .prepare(
      `SELECT c.root_id, c.side, c.condition_id, c.orders, c.fills, c.usd, c.shares, c.vwap,
              c.exit_usd, c.exit_shares, c.exit_level, c.flip_root_id,
              r.fired_at, r.first_ts, r.title, r.slug, r.event_slug, r.outcome
         FROM order_chains c JOIN orders r ON r.id = c.root_id
        WHERE c.wallet = ? AND r.fired_at >= ? AND r.fired_at <= ?
        ORDER BY r.fired_at DESC, c.root_id DESC
        LIMIT ?`,
    )
    .all(
      wallet,
      since,
      nowSec,
      WALLET_ORDERS_RULES.maxRows + 1,
    ) as ChainDbRow[];
  if (chains.length === 0) return [];

  const stepsOf = db.prepare(
    `SELECT id, role, side, first_ts, last_ts, fills, usd, vwap FROM orders
      WHERE root_id = ? ORDER BY seq, id`,
  );
  // 加码几次是这条链 add 事件的条数；每条事件记着发出那一刻链上最新的非撤退合单（可能是首发）。
  const addsOf = db.prepare(
    "SELECT order_id FROM order_events WHERE root_id = ? AND kind = 'add'",
  );
  const outcomeOf = db.prepare("SELECT outcome FROM orders WHERE id = ?");
  // 结算价：链上锚点成交的告警行（大单、聪明钱，(type, dedup_key) 的索引）在 alert_outcomes 里的；
  // 同一个代币的告警结算价都一样，取到一条就够。
  const alertRp = db.prepare(
    `SELECT o.resolution_price AS rp
       FROM order_fills f
       JOIN alerts a ON a.type IN ('large', 'smart') AND a.dedup_key = f.dedup_key
       JOIN alert_outcomes o ON o.alert_id = a.id
      WHERE f.root_id = ? AND f.anchored = 1 AND o.resolved = 1
        AND o.resolution_price IS NOT NULL
      LIMIT 1`,
  );
  // 全小单的根合单没有告警行：结算记在 order_outcomes。
  const orderRp = db.prepare(
    `SELECT x.resolution_price AS rp
       FROM orders d JOIN order_outcomes x ON x.order_id = d.id
      WHERE d.root_id = ? AND x.resolved = 1 AND x.resolution_price IS NOT NULL
      LIMIT 1`,
  );
  const rpOf = (rootId: number): number | null => {
    const a = alertRp.get(rootId) as { rp: number } | undefined;
    if (a) return a.rp;
    const o = orderRp.get(rootId) as { rp: number } | undefined;
    return o ? o.rp : null;
  };

  return chains.map((c) => {
    const all = stepsOf.all(c.root_id) as StepDbRow[];
    const addEvents = addsOf.all(c.root_id) as { order_id: number | null }[];
    const alertedIds = new Set(addEvents.map((e) => e.order_id));
    let lastTs = c.first_ts;
    let multiOrders = 0;
    for (const s of all) {
      lastTs = Math.max(lastTs, s.last_ts);
      if (s.role !== "exit" && s.fills >= 2) multiOrders++;
    }
    const steps = all.slice(0, WALLET_ORDERS_RULES.maxSteps).map(
      (s): WalletOrderStep => ({
        role: s.role === "exit" ? "exit" : s.role === "add" ? "add" : "root",
        side: sideOf(s.side),
        firstTs: s.first_ts,
        lastTs: s.last_ts,
        usd: s.usd,
        fills: s.fills,
        vwap: s.vwap,
        alerted: s.role !== "exit" && alertedIds.has(s.id),
      }),
    );
    const side = sideOf(c.side);
    const vwap = c.vwap ?? (c.shares > 0 ? c.usd / c.shares : null);
    const rp = rpOf(c.root_id);
    const { result, pnl } = settle(
      side,
      vwap,
      rp,
      {
        usd: c.usd,
        shares: c.shares,
        exitUsd: c.exit_usd,
        exitShares: c.exit_shares,
      },
      false,
    );
    const flip =
      c.flip_root_id == null
        ? null
        : ((
            outcomeOf.get(c.flip_root_id) as
              | { outcome: string | null }
              | undefined
          )?.outcome ?? "");
    return {
      key: `chain:${c.root_id}`,
      source: "chain" as const,
      ts: c.fired_at,
      firstTs: c.first_ts,
      lastTs,
      title: c.title ?? "",
      outcome: c.outcome,
      conditionId: c.condition_id,
      slug: c.slug,
      eventSlug: c.event_slug,
      side,
      usd: c.usd,
      shares: c.shares,
      vwap,
      orders: c.orders,
      fills: c.fills,
      multiOrders,
      atLeast: false,
      adds: addEvents.length,
      exit: exitOf(c.exit_level),
      exitUsd: c.exit_usd,
      exitShares: c.exit_shares,
      flipTo: flip,
      steps,
      moreSteps: all.length - steps.length,
      result,
      resolutionPrice: rp,
      pnl,
    };
  });
}

interface LooseDbRow {
  id: number;
  type: string;
  dedup_key: string | null;
  ts: number | null;
  j: string | null;
  rp: number | null;
}

interface LooseFill extends SessionFill {
  id: number;
  dedupKey: string | null;
  usd: number;
  size: number;
  title: string;
  outcome: string | null;
  conditionId: string | null;
  slug: string | null;
  eventSlug: string | null;
  rp: number | null;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** 一行大额告警；不是这个钱包的、载荷坏了的是 null。 */
function parseLoose(r: LooseDbRow, wallet: string): LooseFill | null {
  if (r.j == null || r.ts == null) return null;
  let v: unknown;
  try {
    v = JSON.parse(r.j);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  const [w, asset, side, size, price, title, outcome, cid, eventSlug, slug] =
    v as unknown[];
  // LIKE 只是探针：载荷里别处（比如标题）提到这个地址的不算。
  if (text(w)?.toLowerCase() !== wallet) return null;
  const sz = num(size);
  const px = num(price);
  if (sz == null || px == null) return null;
  if (side !== "BUY" && side !== "SELL") return null;
  return {
    id: r.id,
    dedupKey: r.dedup_key,
    wallet,
    // 缺了代币说不出是哪张合单：自成一张。
    asset: text(asset) ?? `row:${r.id}`,
    side,
    ts: r.ts,
    usd: sz * px,
    size: sz,
    title: text(title) ?? "",
    outcome: text(outcome),
    conditionId: text(cid)?.toLowerCase() ?? null,
    slug: text(slug),
    eventSlug: text(eventSlug) ?? text(slug),
    rp: r.rp,
  };
}

/** 引擎没记过的大额行现切成的合单；capped：读满了 looseScanCap 行。 */
function readLoose(
  db: DB,
  wallet: string,
  since: number,
  nowSec: number,
  rule: OrderRule,
): { rows: WalletOrderRow[]; capped: boolean } {
  // `+a.type` 让 SQLite 走 created_at 的索引（同 lib/orders/feedOrders.ts）；钱包在载荷里，LIKE 探针
  // 和钱包页「本站告警」一样（lib/alertHits.ts）。归到 order_fills 的行是引擎记过的，在链上。
  const raw = db
    .prepare(
      `SELECT a.id, a.type, a.dedup_key, a.created_at AS ts,
              CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.proxyWallet', '$.asset', '$.side', '$.size',
                                     '$.price', '$.title', '$.outcome', '$.conditionId',
                                     '$.eventSlug', '$.slug')
              END AS j,
              o.resolution_price AS rp
         FROM alerts a
         LEFT JOIN order_fills f ON f.dedup_key = a.dedup_key
         LEFT JOIN alert_outcomes o ON o.alert_id = a.id AND o.resolved = 1
        WHERE a.created_at >= ? AND a.created_at <= ? AND +a.type IN ('large', 'smart')
          AND a.payload LIKE ? AND f.dedup_key IS NULL
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ?`,
    )
    .all(
      since,
      nowSec,
      `%${wallet}%`,
      WALLET_ORDERS_RULES.looseScanCap + 1,
    ) as LooseDbRow[];
  const capped = raw.length > WALLET_ORDERS_RULES.looseScanCap;
  if (capped) raw.length = WALLET_ORDERS_RULES.looseScanCap;

  // 同一笔成交的大单和聪明钱两条告警（去重键相同）只算一笔；结算价取得到的那条。
  const byKey = new Map<string, LooseFill>();
  const fills: LooseFill[] = [];
  for (const r of raw) {
    const f = parseLoose(r, wallet);
    if (!f) continue;
    if (f.dedupKey != null) {
      const prev = byKey.get(f.dedupKey);
      if (prev) {
        prev.rp ??= f.rp;
        prev.id = Math.min(prev.id, f.id);
        continue;
      }
      byKey.set(f.dedupKey, f);
    }
    fills.push(f);
  }

  const rows = sessionize(fills, rule).map((s): WalletOrderRow => {
    let usd = 0;
    let shares = 0;
    let rp: number | null = null;
    let first = s.fills[0];
    for (const f of s.fills) {
      usd += f.usd;
      shares += f.size;
      rp ??= f.rp;
      if (f.id < first.id) first = f;
    }
    const head = s.fills[s.fills.length - 1];
    const vwap = shares > 0 ? usd / shares : null;
    const side = head.side;
    const { result, pnl } = settle(
      side,
      vwap,
      rp,
      { usd, shares, exitUsd: 0, exitShares: 0 },
      true,
    );
    return {
      key: `alerts:${first.dedupKey ?? first.id}`,
      source: "alerts",
      ts: s.firstTs,
      firstTs: s.firstTs,
      lastTs: s.lastTs,
      title: head.title,
      outcome: head.outcome,
      conditionId: head.conditionId,
      slug: head.slug,
      eventSlug: head.eventSlug,
      side,
      usd,
      shares,
      vwap,
      orders: 1,
      fills: s.fills.length,
      multiOrders: s.fills.length >= 2 ? 1 : 0,
      atLeast: true,
      adds: 0,
      exit: null,
      exitUsd: 0,
      exitShares: 0,
      flipTo: null,
      steps: [],
      moreSteps: 0,
      result,
      resolutionPrice: rp,
      pnl,
    };
  });
  return { rows, capped };
}

const byRow = (a: WalletOrderRow, b: WalletOrderRow): number =>
  b.ts - a.ts || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** 一个钱包的出手记录。读失败时抛错，调用方（钱包页的接口）降级成 null。 */
export function loadWalletOrders(
  db: DB,
  wallet: string,
  nowSec: number,
): WalletOrders {
  const w = wallet.toLowerCase();
  const rule = orderRuleOf(db);
  const since = nowSec - WALLET_ORDERS_RULES.windowDays * 86_400;
  const chains = readChains(db, w, since, nowSec);
  const loose = readLoose(db, w, since, nowSec, rule);
  const all = [...chains, ...loose.rows].sort(byRow);
  const rows = all.slice(0, WALLET_ORDERS_RULES.maxRows);
  return {
    rows,
    summary: summarizeWalletOrders(rows),
    since: readOrderEngineSince(db),
    capped: all.length > rows.length || loose.capped,
    rules: {
      windowDays: WALLET_ORDERS_RULES.windowDays,
      maxRows: WALLET_ORDERS_RULES.maxRows,
      minSamples: WALLET_ORDERS_RULES.minSamples,
      gapSec: rule.gapSec,
      maxSpanSec: rule.maxSpanSec,
    },
  };
}

/** 链的行 key 是 chain:根合单编号；现切的不是链，null。 */
function chainRootOf(key: string): number | null {
  const m = /^chain:(\d+)$/.exec(key);
  return m ? Number(m[1]) : null;
}

/**
 * 出手记录每一行挂上相对大小（拆单聚合 S29，relative=1）：一行是一条跟进链，金额是同向累计，
 * 「不含这张」去掉整条链；现切的行去掉同市场、时间重叠的引擎合单。读不动库就抛错，由调用方降级。
 */
export function withRelativeSizes(
  db: DB,
  wallet: string,
  orders: WalletOrders,
  nowSec: number,
): WalletOrders {
  if (orders.rows.length === 0) return orders;
  const sizes = relativeSizes(
    db,
    orders.rows.map((r) => ({
      wallet,
      conditionId: r.conditionId,
      usd: r.usd,
      firstTs: r.firstTs,
      lastTs: r.lastTs,
      rootId: chainRootOf(r.key),
    })),
    nowSec,
  );
  return {
    ...orders,
    rows: orders.rows.map((r, i) => ({ ...r, relative: sizes[i] })),
  };
}

/**
 * 出手记录挂上执行方式（拆单聚合 S31，exec=1）：每一条链取首发那张合单的标签，现切的行没有成交明细
 * 是 null；另给这个钱包近 90 天全部合单的四种占比。读不动库就抛错，由调用方降级。
 */
export function withExecStyles(
  db: DB,
  wallet: string,
  orders: WalletOrders,
  nowSec: number,
): WalletOrders {
  const roots = orders.rows.map((r) => chainRootOf(r.key));
  const styles = execStylesFor(
    db,
    roots.filter((id): id is number => id != null),
  );
  return {
    ...orders,
    rows: orders.rows.map((r, i) => ({
      ...r,
      exec: roots[i] == null ? null : (styles.get(roots[i]!) ?? null),
    })),
    exec: walletExecShares(db, wallet, nowSec),
  };
}
