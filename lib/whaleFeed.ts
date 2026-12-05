import { lookupWallets, type PoolStatus } from "./bigWinners";
import type { DB } from "./db";
import { DEFAULT_FEED_VIEW, type FeedView } from "./feedViewRules";
import { MOVE_KINDS, type MoveKind } from "./holdingsRules";
import { consensusFoldKey } from "./outcomeStats";
import {
  DEFAULT_FEED_MIN_USD,
  FEED_LIMIT,
  FEED_WINDOW_SEC,
  type FeedKind,
  type FeedKindFilter,
} from "./overviewRules";
import {
  orderRuleOf,
  readFeedOrders,
  type FeedOrderPart,
  type FeedOrderRow,
  type OrderRule,
} from "./orders/feedOrders";
import { pageMergeKeys } from "./orders/eventMerge";
import {
  relativeSizes,
  type RelativeInput,
  type RelativeSize,
} from "./orders/relativeSize";
import { latestComparedAt, tradePriceOf } from "./positionMoves";
import { FILTER_CAT_OTHER } from "./siteFilterRules";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

// 鲸鱼动作流(Coinglass 方向 G20,2026-11-10)。
//
// 把本站已经分别记着的六样东西按时间并成一条流,首页仪表盘的那一栏读它:
//
//   trade      大单:告警表里的大额成交(type = large / smart),一行一笔。时刻是成交时刻,
//              金额是 股数 × 价格。只有引擎按当时的告警门槛记下来的那些。
//   consensus  共识:告警表里的聪明钱共识和同批新钱包(type = consensus / cohort)。一个
//              共识人数涨了会再记一行,这里同一个市场同一边只留最新的一行。金额是这批
//              钱包的净买入合计。
//   move       池内钱包的持仓变动(lib/positionMoves.ts):每小时比一次持仓得出的新开、加仓、
//              减仓、清仓。时刻是那一次快照的时刻,变动发生在它之前的一小时里。清仓要等
//              下一次比过确认了才算(没确认的可能被撤回),所以只列确认过的。
//   combo      组合单成交(lib/comboFills.ts)。
//   accum      拆单累计过档(lib/accumAlerts.ts):一个钱包在一个市场拆单买入的留存成本
//              第一次过 $25k / $50k / $100k / $250k 这几档里的一档。金额是过档那一刻的留存成本。
//   win        大赢家(lib/bigWinSightings.ts):本站第一次在大赢家榜上看到的一笔结算盈利。
//              时刻是本站看到的时刻,不是结算时刻;只有被看到过的才有。金额是盈利。
//
// 全部读本地表,零上游。每一样在别的页面上本来就是公开的(实时告警、聪明钱持仓、组合单
// 雷达、拆单累计、发现页),这里只是换了个排法。
//
// 按品类筛(全局筛选,2026-11-11):品类是行情快照给的(market_latest),所以只认现在还在
// 快照里的市场,也就是近 24 小时进过成交前 1,000 的。不在里面的市场说不出是哪个品类,
// 选了品类就不列;组合单跨好几个市场,没有品类,选了品类也不列。「只看自选」不在这里筛:
// 自选只存在访客的浏览器里,页面自己从多给的那几百条里挑。
//
// 按订单(拆单聚合 S18,P16,view = "order"):大单一行是一张合单,金额是合计、价格是均价,
// 最小金额比的是合计,时刻是最后一笔成交的时刻;读法在 lib/orders/feedOrders.ts。其余五类
// 不变。默认的按成交视图(不带 view)和改动之前逐字节相同。
//
// 只是展示:这里不写任何表,不进告警、战绩、评分、信号总线和推送。
// 种类、金额档、时间窗这些常数在 lib/overviewRules.ts(页面也要读)。

export {
  DEFAULT_FEED_MIN_USD,
  FEED_KIND_FILTERS,
  FEED_KINDS,
  FEED_LIMIT,
  FEED_MIN_USD_CHOICES,
  FEED_WIDE_LIMIT,
  FEED_WINDOW_SEC,
  type FeedKind,
  type FeedKindFilter,
} from "./overviewRules";

/** 共识和同批新钱包一次最多往回翻多少行(要先归并再比金额,一天也就几十上百行)。 */
const GROUP_SCAN_CAP = 2_000;

export interface FeedItem {
  /** 整条流里唯一。 */
  key: string;
  kind: FeedKind;
  /** 这件事的时刻(每一类是什么时刻,见文件头)。 */
  ts: number;
  /** 金额档比的那个数(每一类是什么金额,见文件头)。 */
  usd: number;
  /** 钱包(小写);共识是一批钱包,没有。 */
  wallet: string | null;
  /** 上游给的钱包名字;没有是 null。 */
  name: string | null;
  /** 这个钱包在本站是什么:白名单、池内、候选、都不是;共识没有。 */
  status: PoolStatus | null;
  /** 市场标题;组合单是各条腿连起来的标题。 */
  title: string;
  outcome: string | null;
  /** 能点进市场卡的 id;组合单和一部分大赢家没有。 */
  conditionId: string | null;
  eventSlug: string | null;
  /** 大单、组合单:买还是卖。 */
  side: "BUY" | "SELL" | null;
  /** 大单、组合单的成交价;共识、拆单的买入均价;新开和加仓加进来那部分的均价。 */
  price: number | null;
  /** 大单:出手的是不是聪明钱池里的钱包(告警类型 smart)。 */
  smart: boolean;
  /** 持仓变动是哪一种。 */
  move: MoveKind | null;
  /** 共识:几个钱包;是不是「同批新钱包」。 */
  wallets: number | null;
  cohort: boolean;
  /** 拆单累计:过的是哪一档(美元)。 */
  tierUsd: number | null;
  /** 按订单时的大单:这张合单的笔数、首末时刻和每一笔;按成交的视图里没有这一项。 */
  order?: FeedOrderPart;
}

export interface WhaleFeed {
  nowSec: number;
  kind: FeedKindFilter;
  minUsd: number;
  /** 只列这个品类的市场上的动作;null = 全部。 */
  cat: string | null;
  /** 只看这个时刻以后的。 */
  since: number;
  /** 这一次最多给几条。 */
  limit: number;
  /** 最多 limit 条,新的在前。 */
  items: FeedItem[];
  /** 条数到了上限,后面还有更早的没列出来。 */
  more: boolean;
  /** 持仓变动比到了哪一刻;null = 还没比过。 */
  movesAt: number | null;
  /** 持仓快照太旧了(超过 3 小时):这段时间里的持仓变动还没有。 */
  movesStale: boolean;
  /** 按订单时才有:视图,和现切合单用的间隔、最长时长(口径标签读它)。 */
  view?: "order";
  orderRule?: OrderRule;
}

export interface FeedOptions {
  kind?: FeedKindFilter;
  minUsd?: number;
  limit?: number;
  windowSec?: number;
  /** 只列这个品类的(gamma 的品类名或 "other");null = 全部。 */
  cat?: string | null;
  /** 大单按成交(默认)还是按订单。 */
  view?: FeedView;
  /** 按订单时给每张合单算相对大小(拆单聚合 S29,relative=1);按成交时不看它。 */
  relative?: boolean;
  /** 按订单时给能合的几张合单同一个组键(拆单聚合 S30,merge=1);按成交时不看它。 */
  merge?: boolean;
}

/**
 * 「只看这个品类」加在 WHERE 后面的一段。expr 是这张表里市场 id 的写法(要已经是小写)。
 * 品类名走参数,不拼进 SQL。
 */
function catClause(
  expr: string,
  cat: string | null,
): { sql: string; args: string[] } {
  if (cat == null) return { sql: "", args: [] };
  if (cat === FILTER_CAT_OTHER) {
    return {
      sql: ` AND ${expr} IN (SELECT condition_id FROM market_latest
                             WHERE category IS NULL OR category = '')`,
      args: [],
    };
  }
  return {
    sql: ` AND ${expr} IN (SELECT condition_id FROM market_latest WHERE category = ?)`,
    args: [cat],
  };
}

/** 告警表的市场 id 在 payload 里。 */
const ALERT_CID =
  "(CASE WHEN json_valid(payload) THEN lower(json_extract(payload, '$.conditionId')) END)";

/** 同一个写法，写明是提醒行（a）的载荷：按订单时提醒行和合单表连着查。 */
const ALERT_CID_A =
  "(CASE WHEN json_valid(a.payload) THEN lower(json_extract(a.payload, '$.conditionId')) END)";

/** 这个品类在行情快照里有没有市场;没有的话什么都不用读。 */
function catExists(db: DB, cat: string): boolean {
  const row =
    cat === FILTER_CAT_OTHER
      ? db
          .prepare(
            "SELECT 1 AS x FROM market_latest WHERE category IS NULL OR category = '' LIMIT 1",
          )
          .get()
      : db
          .prepare(
            "SELECT 1 AS x FROM market_latest WHERE category = ? LIMIT 1",
          )
          .get(cat);
  return row != null;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const side = (v: unknown): "BUY" | "SELL" | null =>
  v === "BUY" || v === "SELL" ? v : null;
const unitPrice = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 && n <= 1 ? n : null;
};

type Draft = Omit<FeedItem, "status">;

const blank = {
  wallet: null,
  name: null,
  outcome: null,
  conditionId: null,
  eventSlug: null,
  side: null,
  price: null,
  smart: false,
  move: null,
  wallets: null,
  cohort: false,
  tierUsd: null,
} satisfies Partial<Draft>;

interface AlertDbRow {
  id: number;
  type: string | null;
  dedup_key: string | null;
  payload: string | null;
  created_at: number | null;
}

function parsePayload(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v != null && typeof v === "object" && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * 告警表里的大单。金额在 payload 里(股数 × 价格),筛选交给 SQLite 在库里算:一天几千行
 * 不用逐行搬进 JS 再解开。不是合法 JSON 的行当没有。
 */
function readTrades(
  db: DB,
  since: number,
  minUsd: number,
  limit: number,
  cat: string | null,
): Draft[] {
  const c = catClause(ALERT_CID, cat);
  const rows = db
    .prepare(
      `SELECT id, type, dedup_key, payload, created_at FROM alerts
        WHERE created_at >= ? AND type IN ('large', 'smart')
          AND (CASE WHEN json_valid(payload)
                    THEN json_extract(payload, '$.size') * json_extract(payload, '$.price')
               END) >= ?${c.sql}
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(since, minUsd, ...c.args, limit) as AlertDbRow[];
  const out: Draft[] = [];
  for (const row of rows) {
    const p = parsePayload(row.payload);
    if (!p || row.created_at == null) continue;
    const size = num(p.size);
    const price = num(p.price);
    if (size == null || price == null) continue;
    out.push({
      ...blank,
      // 同一笔成交重新入库(推送失败后重试)行号会变,去重键不变。
      key: `trade:${row.dedup_key ?? row.id}`,
      kind: "trade",
      ts: row.created_at,
      usd: size * price,
      wallet: text(p.proxyWallet)?.toLowerCase() ?? null,
      title: text(p.title) ?? "",
      outcome: text(p.outcome),
      conditionId: text(p.conditionId)?.toLowerCase() ?? null,
      eventSlug: text(p.eventSlug) ?? text(p.slug),
      side: side(p.side),
      price: unitPrice(price),
      smart: row.type === "smart",
    });
  }
  return out;
}

/** 按订单时的大单:一行一张合单(lib/orders/feedOrders.ts)。 */
function orderDrafts(rows: readonly FeedOrderRow[]): Draft[] {
  return rows.map((r) => ({
    ...blank,
    key: r.key,
    kind: "trade" as const,
    ts: r.ts,
    usd: r.usd,
    wallet: r.wallet,
    title: r.title,
    outcome: r.outcome,
    conditionId: r.conditionId,
    eventSlug: r.eventSlug,
    side: r.side,
    price: unitPrice(r.vwap),
    smart: r.smart,
    order: r.order,
  }));
}

/** 告警表里的共识和同批新钱包:同一个市场同一边只留最新的一行,再比金额。 */
function readGroups(
  db: DB,
  since: number,
  minUsd: number,
  limit: number,
  cat: string | null,
): Draft[] {
  const c = catClause(ALERT_CID, cat);
  const rows = db
    .prepare(
      `SELECT id, type, dedup_key, payload, created_at FROM alerts
        WHERE created_at >= ? AND type IN ('consensus', 'cohort')${c.sql}
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(since, ...c.args, GROUP_SCAN_CAP) as AlertDbRow[];
  const out: Draft[] = [];
  const folded = new Set<string>();
  for (const row of rows) {
    if (out.length >= limit) break;
    // 人数涨了会再记一行,去重键的最后一段是人数:去掉它就是「这个市场这一边」。
    const fold = consensusFoldKey(row.dedup_key) ?? `id:${row.id}`;
    const foldKey = `${row.type}:${fold}`;
    if (folded.has(foldKey)) continue;
    folded.add(foldKey);
    const p = parsePayload(row.payload);
    if (!p || row.created_at == null) continue;
    const usd = num(p.totalNetUsd);
    if (usd == null || usd < minUsd) continue;
    out.push({
      ...blank,
      key: `group:${row.dedup_key ?? `${row.type}:${row.id}`}`,
      kind: "consensus",
      ts: row.created_at,
      usd,
      title: text(p.title) ?? "",
      outcome: text(p.outcome),
      conditionId: text(p.conditionId)?.toLowerCase() ?? null,
      eventSlug: text(p.eventSlug),
      price: unitPrice(p.avgBuyPrice),
      wallets: num(p.walletCount),
      cohort: row.type === "cohort",
    });
  }
  return out;
}

interface MoveDbRow {
  ts: number;
  wallet: string;
  condition_id: string;
  outcome_index: number;
  kind: string;
  size_before: number;
  size_after: number;
  cost_before: number;
  cost_after: number;
  usd: number;
  outcome: string | null;
  title: string | null;
  event_slug: string | null;
  name: string | null;
}

function readMoves(
  db: DB,
  since: number,
  minUsd: number,
  limit: number,
  cat: string | null,
): Draft[] {
  const c = catClause("lower(condition_id)", cat);
  const rows = db
    .prepare(
      `SELECT ts, wallet, condition_id, outcome_index, kind, size_before, size_after,
              cost_before, cost_after, usd, outcome, title, event_slug, name
         FROM smart_position_moves
        WHERE ts >= ? AND usd >= ? AND (kind != 'exit' OR confirmed_at IS NOT NULL)${c.sql}
        ORDER BY ts DESC, usd DESC, wallet, condition_id, outcome_index LIMIT ?`,
    )
    .all(since, minUsd, ...c.args, limit) as MoveDbRow[];
  const out: Draft[] = [];
  for (const r of rows) {
    if (!(MOVE_KINDS as readonly string[]).includes(r.kind)) continue;
    const kind = r.kind as MoveKind;
    out.push({
      ...blank,
      key: `move:${r.ts}:${r.wallet}:${r.condition_id}:${r.outcome_index}`,
      kind: "move",
      ts: r.ts,
      usd: r.usd,
      wallet: r.wallet.toLowerCase(),
      name: text(r.name),
      title: r.title ?? "",
      outcome: text(r.outcome),
      conditionId: r.condition_id.toLowerCase(),
      eventSlug: text(r.event_slug),
      price: tradePriceOf({
        kind,
        sizeBefore: r.size_before,
        sizeAfter: r.size_after,
        costBefore: r.cost_before,
        costAfter: r.cost_after,
      }),
      move: kind,
    });
  }
  return out;
}

function readCombos(
  db: DB,
  since: number,
  minUsd: number,
  limit: number,
): Draft[] {
  const rows = db
    .prepare(
      `SELECT key, wallet, side, price, usd, ts, title, name FROM combo_fills
        WHERE ts >= ? AND usd >= ? ORDER BY ts DESC, key LIMIT ?`,
    )
    .all(since, minUsd, limit) as {
    key: string;
    wallet: string;
    side: string;
    price: number;
    usd: number;
    ts: number;
    title: string | null;
    name: string | null;
  }[];
  return rows.map((r) => ({
    ...blank,
    key: `combo:${r.key}`,
    kind: "combo" as const,
    ts: r.ts,
    usd: r.usd,
    wallet: r.wallet.toLowerCase(),
    name: text(r.name),
    title: r.title ?? "",
    side: side(r.side),
    price: unitPrice(r.price),
  }));
}

function readAccum(
  db: DB,
  since: number,
  minUsd: number,
  limit: number,
  cat: string | null,
): Draft[] {
  const c = catClause("lower(condition_id)", cat);
  const rows = db
    .prepare(
      `SELECT id, wallet, condition_id, outcome, title, event_slug, tier_usd,
              exposure_usd, avg_buy_price, created_at
         FROM accum_alerts
        WHERE created_at >= ? AND exposure_usd >= ?${c.sql}
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(since, minUsd, ...c.args, limit) as {
    id: number;
    wallet: string;
    condition_id: string;
    outcome: string | null;
    title: string | null;
    event_slug: string | null;
    tier_usd: number;
    exposure_usd: number;
    avg_buy_price: number;
    created_at: number;
  }[];
  return rows.map((r) => ({
    ...blank,
    key: `accum:${r.id}`,
    kind: "accum" as const,
    ts: r.created_at,
    usd: r.exposure_usd,
    wallet: r.wallet.toLowerCase(),
    title: r.title ?? "",
    outcome: text(r.outcome),
    conditionId: r.condition_id.toLowerCase(),
    eventSlug: text(r.event_slug),
    price: unitPrice(r.avg_buy_price),
    tierUsd: r.tier_usd,
  }));
}

function readWins(
  db: DB,
  since: number,
  minUsd: number,
  limit: number,
  cat: string | null,
): Draft[] {
  const c = catClause("lower(condition_id)", cat);
  const rows = db
    .prepare(
      `SELECT win_key, wallet, condition_id, event_slug, title, name, pnl_usd,
              first_seen_at
         FROM big_win_sightings
        WHERE first_seen_at >= ? AND pnl_usd >= ?${c.sql}
        ORDER BY first_seen_at DESC, win_key LIMIT ?`,
    )
    .all(since, minUsd, ...c.args, limit) as {
    win_key: string;
    wallet: string;
    condition_id: string | null;
    event_slug: string | null;
    title: string | null;
    name: string | null;
    pnl_usd: number;
    first_seen_at: number;
  }[];
  return rows.map((r) => ({
    ...blank,
    key: `win:${r.win_key}`,
    kind: "win" as const,
    ts: r.first_seen_at,
    usd: r.pnl_usd,
    wallet: r.wallet.toLowerCase(),
    name: text(r.name),
    title: r.title ?? "",
    conditionId: text(r.condition_id)?.toLowerCase() ?? null,
    eventSlug: text(r.event_slug),
  }));
}

/** 读一条流。nowSec 由调用方给,便于测试。 */
/**
 * 相对大小(S29):给按订单的每一行大单挂上两个倍数。引擎合单按合单号去掉自己,现切的按同市场、
 * 时间重叠去掉。读不动库时整批不挂,流照常出。
 */
function attachRelative(db: DB, items: FeedItem[], nowSec: number): void {
  const at: number[] = [];
  const inputs: RelativeInput[] = [];
  items.forEach((it, i) => {
    if (!it.order || !it.wallet) return;
    at.push(i);
    inputs.push({
      wallet: it.wallet,
      conditionId: it.conditionId,
      usd: it.usd,
      firstTs: it.order.firstTs,
      lastTs: it.order.lastTs,
      orderId: it.order.id,
    });
  });
  if (inputs.length === 0) return;
  let sizes: RelativeSize[];
  try {
    sizes = relativeSizes(db, inputs, nowSec);
  } catch (error) {
    console.error(
      "[whaleFeed] relative sizes failed:",
      error instanceof Error ? error.message : String(error),
    );
    return;
  }
  at.forEach((i, k) => {
    const it = items[i];
    items[i] = { ...it, order: { ...it.order!, relative: sizes[k] } };
  });
}

/** 同事件分组(S30):按订单的大单里能合的几张共用一个组键,只是页面上缩进。读不动库就不分。 */
function attachGroups(db: DB, items: FeedItem[]): void {
  const at: number[] = [];
  items.forEach((it, i) => {
    if (it.order && it.wallet) at.push(i);
  });
  if (at.length < 2) return;
  let keys: (string | null)[];
  try {
    keys = pageMergeKeys(
      db,
      at.map((i) => {
        const it = items[i];
        return {
          key: it.key,
          wallet: it.wallet!,
          eventSlug: it.eventSlug,
          side: it.side ?? "",
          firstTs: it.order!.firstTs,
          conditionId: it.conditionId,
        };
      }),
    );
  } catch (error) {
    console.error(
      "[whaleFeed] merge groups failed:",
      error instanceof Error ? error.message : String(error),
    );
    return;
  }
  at.forEach((i, k) => {
    const g = keys[k];
    if (g == null) return;
    const it = items[i];
    items[i] = { ...it, order: { ...it.order!, group: g } };
  });
}

export function readWhaleFeed(
  db: DB,
  nowSec: number,
  opts: FeedOptions = {},
): WhaleFeed {
  const kind = opts.kind ?? "all";
  const minUsd = opts.minUsd ?? DEFAULT_FEED_MIN_USD;
  const limit = opts.limit ?? FEED_LIMIT;
  const cat = opts.cat ?? null;
  const since = nowSec - (opts.windowSec ?? FEED_WINDOW_SEC);
  // 选了一个行情快照里没有的品类:一条都不会有,不用去翻那几张表。
  const reads = cat == null || catExists(db, cat);
  const wants = (k: FeedKind): boolean =>
    reads && (kind === "all" || kind === k);
  // 每一类各取 limit + 1 条再并:并完的前 limit 条一定是对的,多的那一条用来判断后面还有没有。
  const take = limit + 1;
  const byOrder = (opts.view ?? DEFAULT_FEED_VIEW) === "order";
  const rule = byOrder ? orderRuleOf(db) : null;
  let capped = false;
  const trades = (): Draft[] => {
    if (!wants("trade")) return [];
    if (!rule) return readTrades(db, since, minUsd, take, cat);
    const r = readFeedOrders(db, {
      since,
      minUsd,
      take,
      cat: catClause(ALERT_CID_A, cat),
      rule,
    });
    capped = r.capped;
    return orderDrafts(r.rows);
  };

  const drafts: Draft[] = [
    ...trades(),
    ...(wants("consensus") ? readGroups(db, since, minUsd, take, cat) : []),
    ...(wants("move") ? readMoves(db, since, minUsd, take, cat) : []),
    // 组合单跨好几个市场,没有品类:选了品类就不列。
    ...(wants("combo") && cat == null
      ? readCombos(db, since, minUsd, take)
      : []),
    ...(wants("accum") ? readAccum(db, since, minUsd, take, cat) : []),
    ...(wants("win") ? readWins(db, since, minUsd, take, cat) : []),
  ];
  drafts.sort(
    (a, b) => b.ts - a.ts || b.usd - a.usd || (a.key < b.key ? -1 : 1),
  );
  const top = drafts.slice(0, limit);
  const locals = lookupWallets(
    db,
    top.flatMap((d) => (d.wallet ? [d.wallet] : [])),
    nowSec,
  );
  const movesAt = latestComparedAt(db);
  const feed: WhaleFeed = {
    nowSec,
    kind,
    minUsd,
    cat,
    since,
    limit,
    items: top.map((d) => ({
      ...d,
      status: d.wallet ? (locals.get(d.wallet)?.status ?? "none") : null,
    })),
    more: drafts.length > limit || capped,
    movesAt,
    movesStale: movesAt != null && nowSec - movesAt > HOLDINGS_STALE_SEC,
  };
  if (rule && opts.relative) attachRelative(db, feed.items, nowSec);
  if (rule && opts.merge) attachGroups(db, feed.items);
  // 按成交的视图不加字段:响应和改动之前逐字节相同。
  return rule ? { ...feed, view: "order", orderRule: rule } : feed;
}
