import type { DB } from "./db";
import { HOLDERS_PER_SIDE } from "./marketHolders";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import {
  readWipeoutCoverage,
  WIPEOUT_CURSOR_KEY,
  WIPEOUT_MIN_VOLUME_USD,
  WIPEOUT_RUN_KEY,
  WIPEOUT_TOP_LOSERS,
  type WipeoutGap,
} from "./settleWipeout";
import {
  DEFAULT_FILTER_WINDOW,
  FILTER_WINDOW_HOURS,
  type FilterWindow,
} from "./siteFilterRules";
import {
  WIPEOUT_PAGE_HOURLY_DAYS,
  WIPEOUT_PAGE_LOSERS,
  WIPEOUT_PAGE_MAX_MARKETS,
  WIPEOUT_PAGE_STALE_SEC,
} from "./wipeoutRules";

export {
  WIPEOUT_PAGE_HOURLY_DAYS,
  WIPEOUT_PAGE_LOSERS,
  WIPEOUT_PAGE_MAX_MARKETS,
  WIPEOUT_PAGE_STALE_SEC,
};

// 结算清零页(/wipeouts,Coinglass 方向第三期 G26,2026-11-11)的读取层。零上游,只读第一期
// ③ 存下的结算清零记录(lib/settleWipeout.ts):一个结算了的市场一行(settle_wipeout),
// 输的一侧(结算价为 0 的那个结果)在上游前 100 名持有人里有多少人、多少份额、多少建仓成本
// 归了零;每个市场清零成本最多的 10 个钱包(settle_wipeout_loser)。预测市场没有杠杆、没有
// 爆仓,这是最接近的对应物。几块:
//
//   - 时间窗(指标条):结算时刻在 (end − 窗口, end] 里的市场加起来,外加前一段同样长的。
//     end 是最近一轮记录跑的时刻(config.wipeout_run_at):记录每 10 分钟才往前走一步,到它
//     为止的数在两轮之间不变(接口答 304);引擎停了,end 就停在那里,页面写出停了多久。
//   - 市场:这个时间窗里的每个市场一行,带清零最多的那个钱包。
//   - 单笔最大的清零:这个时间窗里全站钱包 × 市场的清零成本,前 20 名。
//   - 走势:近 30 天一小时一格,和开始记录以来按 UTC 日的。
//
// 口径(lib/settleWipeout.ts 的文件头写全了,页面照着写):
//   - 名单是上游按份额排的前 100 名。名单满了(capped)的市场,人数、份额、成本只是前 100
//     名的合计,是下限。
//   - 成本是建仓成本(entry_cost_usdc,不含手续费)。查不到成本的持有人(转账、拆分、负风险
//     转换得来的份额)算人数和份额,不算成本:cost_holders 比 holders 少的市场,成本是下限。
//   - holders 为 NULL 的市场是名单没读到:不知道,不是没人被清零。
//   - 记录从 since 开始;gaps 是引擎停了好几天、列表没翻到的几段;游标(cursor)以后结算的
//     市场可能还在等名单(刚结算、持有人接口还没把输的一侧标成 0 的最多等 6 小时)。这三样
//     原样给页面,按天加总时它拿来把不完整的格子标出来。
//   - 只看输的一侧,也只看拿到了结算的人:结算前卖掉的不在里面;同一个钱包可能在另一侧赚了
//     (both_sides,下限)。
//
// 时间窗由调用方给(接口的 win 参数);品类、「只看自选」由页面在浏览器里筛(自选的市场 id
// 不上传)。只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和推送。

/** 一批结算了的市场,输的一侧加起来。 */
export interface WipeoutTotals {
  /** 记下的市场,含名单没读到的。 */
  markets: number;
  /** 名单没读到的市场:不知道,不是没人。 */
  unread: number;
  /** 名单满了的市场:前 100 名以外还有人,人数、份额、成本只是前 100 名的。 */
  capped: number;
  /** 读到了名单、有人查不到建仓成本的市场。 */
  costPartial: number;
  /** 读到的名单上输的一侧的人数、份额(整数),建仓成本(美元,只算查得到的人)。 */
  holders: number;
  shares: number;
  cost: number;
  /** 查得到成本的人数。 */
  costHolders: number;
  /** 这些市场的累计成交(美元)。 */
  vol: number;
}

export interface WipeoutWindow {
  /** 结算时刻在 (from, to] 里的市场。 */
  from: number;
  to: number;
  totals: WipeoutTotals;
  /** 这一段有一截在本站开始记录以前(还没开始记录也算)。 */
  before: boolean;
  /** 和这一段重叠的缺口(列表没翻到的结算)。 */
  gaps: WipeoutGap[];
}

/** 一个钱包在一个市场里被清零的那一笔。 */
export interface WipeoutLoserCell {
  wallet: string;
  /** 建仓成本(美元);上游没给就是 null。 */
  cost: number | null;
  shares: number;
  /** 读的那一刻它也在赢的一侧的名单上(下限:赢的一侧会赎走)。 */
  bothSides: boolean;
}

export interface WipeoutMarketRow {
  conditionId: string;
  closedAt: number;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  /** 输的那个结果的序号和名字,赢的那个的名字。 */
  loser: 0 | 1;
  loserName: string | null;
  winnerName: string | null;
  negRisk: boolean;
  /** 累计成交(美元)。 */
  vol: number | null;
  /** 输的一侧的人数;null = 名单没读到。 */
  holders: number | null;
  capped: boolean;
  shares: number | null;
  cost: number | null;
  costHolders: number | null;
  /** 事件的品类(本站的事件分类缓存);查不到是 null。 */
  category: string | null;
  subcategory: string | null;
  /** 这个市场清零成本最多的那个钱包;名单没读到、或者输的一侧没人是 null。 */
  top: WipeoutLoserCell | null;
}

/** 单笔最大的清零:一个钱包在一个市场里。 */
export interface WipeoutLoserRow extends WipeoutLoserCell {
  /** 在这个市场里排第几(按成本)。 */
  rank: number;
  conditionId: string;
  closedAt: number;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  loserName: string | null;
  /** 这个市场的名单满了(这个钱包前面可能还有没列到的人)。 */
  capped: boolean;
}

/**
 * 对齐到格子的一段读数:第 i 格是 [t0 + i × step, t0 + (i + 1) × step)。按结算时刻分格,
 * 格子是不是读全了由页面拿 since、gaps、cursor 去判断。
 */
export interface WipeoutSeries {
  t0: number;
  step: number;
  markets: number[];
  unread: number[];
  capped: number[];
  costPartial: number[];
  holders: number[];
  cost: number[];
}

export interface WipeoutBoard {
  nowSec: number;
  win: FilterWindow;
  /** 只记累计成交不少于这么多美元的市场;名单是上游前多少名;每个市场记几个钱包。 */
  minVolume: number;
  listCap: number;
  topPerMarket: number;
  /** 记录从哪个结算时刻开始(null = 还没跑过);列表没翻到的几段,从旧到新。 */
  since: number | null;
  gaps: WipeoutGap[];
  /** 最近一轮跑的时刻;没跑过是 null。 */
  runAt: number | null;
  /** 游标:结算时刻在它以后的市场可能还没记全。没跑过是 null。 */
  cursor: number | null;
  /** 超过 40 分钟没有跑成一轮(跑过才算)。 */
  stale: boolean;
  /** 时间窗的结束:最近一轮跑的时刻,没跑过是 nowSec。 */
  end: number;
  window: WipeoutWindow;
  prev: WipeoutWindow;
  /** 这个时间窗里的市场,按结算时刻从新到旧。 */
  markets: WipeoutMarketRow[];
  /** 市场多过上限,只给了最新的那些(合计不受影响)。 */
  truncated: boolean;
  /** 这个时间窗里全站单笔最大的清零,成本从大到小(只列成本查得到的)。 */
  losers: WipeoutLoserRow[];
  /** 近 30 天一小时一格,到 end 所在的那一小时为止;还没有记录是 null。 */
  hourly: WipeoutSeries | null;
  /** 第一条记录那一天起按 UTC 日,到 end 那一天为止;还没有记录是 null。 */
  daily: WipeoutSeries | null;
}

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

interface TotalsDbRow {
  markets: number;
  unread: number | null;
  capped: number | null;
  costPartial: number | null;
  holders: number | null;
  shares: number | null;
  cost: number | null;
  costHolders: number | null;
  vol: number | null;
}

// capped 只在读到了名单的行上算:没读到名单的行 capped 是 0,但也不能算「名单没满」。
const TOTALS_SQL = `COUNT(*) AS markets,
       SUM(holders IS NULL) AS unread,
       SUM(holders IS NOT NULL AND capped = 1) AS capped,
       SUM(holders IS NOT NULL AND COALESCE(cost_holders, 0) < holders) AS costPartial,
       SUM(holders) AS holders, SUM(shares) AS shares, SUM(cost) AS cost,
       SUM(cost_holders) AS costHolders, SUM(vol) AS vol`;

const totalsOf = (r: TotalsDbRow): WipeoutTotals => ({
  markets: r.markets,
  unread: r.unread ?? 0,
  capped: r.capped ?? 0,
  costPartial: r.costPartial ?? 0,
  holders: r.holders ?? 0,
  shares: r.shares ?? 0,
  cost: r.cost ?? 0,
  costHolders: r.costHolders ?? 0,
  vol: r.vol ?? 0,
});

/** 结算时刻在 (from, to] 里的市场加起来。 */
export function readWipeoutTotals(
  db: DB,
  from: number,
  to: number,
): WipeoutTotals {
  return totalsOf(
    db
      .prepare(
        `SELECT ${TOTALS_SQL} FROM settle_wipeout
          WHERE closed_at > ? AND closed_at <= ?`,
      )
      .get(from, to) as TotalsDbRow,
  );
}

function windowOf(
  db: DB,
  from: number,
  to: number,
  since: number | null,
  gaps: readonly WipeoutGap[],
): WipeoutWindow {
  return {
    from,
    to,
    totals: readWipeoutTotals(db, from, to),
    before: since == null || from < since,
    gaps: gaps.filter((g) => g.to > from && g.from < to),
  };
}

interface MarketDbRow {
  id: number;
  conditionId: string;
  closedAt: number;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  loser: number;
  loserName: string | null;
  winnerName: string | null;
  negRisk: number;
  vol: number | null;
  holders: number | null;
  capped: number;
  shares: number | null;
  cost: number | null;
  costHolders: number | null;
  category: string | null;
  subcategory: string | null;
  topWallet: string | null;
  topShares: number | null;
  topCost: number | null;
  topBoth: number | null;
}

/** 结算时刻在 (from, to] 里的市场,从新到旧,最多 limit 行(多读一行看有没有截)。 */
export function readWipeoutMarkets(
  db: DB,
  from: number,
  to: number,
  limit: number = WIPEOUT_PAGE_MAX_MARKETS,
): { rows: WipeoutMarketRow[]; truncated: boolean } {
  const raw = db
    .prepare(
      `SELECT w.id, w.condition_id AS conditionId, w.closed_at AS closedAt, w.slug,
              w.title, w.event_slug AS eventSlug, w.event_title AS eventTitle, w.loser,
              w.loser_name AS loserName, w.winner_name AS winnerName,
              w.neg_risk AS negRisk, w.vol, w.holders, w.capped, w.shares, w.cost,
              w.cost_holders AS costHolders, ec.category, ec.subcategory,
              l.wallet AS topWallet, l.shares AS topShares, l.cost AS topCost,
              l.both_sides AS topBoth
         FROM settle_wipeout w
         LEFT JOIN event_category ec ON ec.event_slug = w.event_slug
         LEFT JOIN settle_wipeout_loser l
           ON l.closed_at = w.closed_at AND l.wipeout_id = w.id AND l.rank = 1
        WHERE w.closed_at > ? AND w.closed_at <= ?
        ORDER BY w.closed_at DESC, w.id DESC
        LIMIT ?`,
    )
    .all(from, to, limit + 1) as MarketDbRow[];
  const truncated = raw.length > limit;
  const rows = raw.slice(0, limit).map(
    (r): WipeoutMarketRow => ({
      conditionId: r.conditionId,
      closedAt: r.closedAt,
      slug: r.slug,
      title: r.title,
      eventSlug: r.eventSlug,
      eventTitle: r.eventTitle,
      loser: r.loser === 0 ? 0 : 1,
      loserName: r.loserName,
      winnerName: r.winnerName,
      negRisk: r.negRisk === 1,
      vol: r.vol,
      holders: r.holders,
      // 没读到名单的行不说名单满没满。
      capped: r.holders != null && r.capped === 1,
      shares: r.shares,
      cost: r.cost,
      costHolders: r.costHolders,
      category: r.category,
      subcategory: r.subcategory,
      top:
        r.holders != null && r.topWallet != null
          ? {
              wallet: r.topWallet,
              cost: r.topCost,
              shares: r.topShares ?? 0,
              bothSides: r.topBoth === 1,
            }
          : null,
    }),
  );
  return { rows, truncated };
}

interface LoserDbRow {
  wallet: string;
  shares: number;
  cost: number;
  bothSides: number;
  rank: number;
  closedAt: number;
  conditionId: string;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  loserName: string | null;
  capped: number;
}

/** 结算时刻在 (from, to] 里全站单笔最大的清零,只列成本查得到的。 */
export function readWipeoutLosers(
  db: DB,
  from: number,
  to: number,
  limit: number = WIPEOUT_PAGE_LOSERS,
): WipeoutLoserRow[] {
  const rows = db
    .prepare(
      `SELECT l.wallet, l.shares, l.cost, l.both_sides AS bothSides, l.rank,
              l.closed_at AS closedAt, w.condition_id AS conditionId, w.title, w.slug,
              w.event_slug AS eventSlug, w.event_title AS eventTitle,
              w.loser_name AS loserName, w.capped
         FROM settle_wipeout_loser l
         JOIN settle_wipeout w ON w.id = l.wipeout_id
        WHERE l.closed_at > ? AND l.closed_at <= ? AND l.cost IS NOT NULL
        ORDER BY l.cost DESC, l.closed_at DESC, l.wipeout_id, l.rank
        LIMIT ?`,
    )
    .all(from, to, limit) as LoserDbRow[];
  return rows.map((r) => ({
    wallet: r.wallet,
    cost: r.cost,
    shares: r.shares,
    bothSides: r.bothSides === 1,
    rank: r.rank,
    conditionId: r.conditionId,
    closedAt: r.closedAt,
    title: r.title,
    slug: r.slug,
    eventSlug: r.eventSlug,
    eventTitle: r.eventTitle,
    loserName: r.loserName,
    capped: r.capped === 1,
  }));
}

interface CellDbRow extends TotalsDbRow {
  k: number;
}

const emptySeries = (t0: number, step: number, n: number): WipeoutSeries => ({
  t0,
  step,
  markets: new Array<number>(n).fill(0),
  unread: new Array<number>(n).fill(0),
  capped: new Array<number>(n).fill(0),
  costPartial: new Array<number>(n).fill(0),
  holders: new Array<number>(n).fill(0),
  cost: new Array<number>(n).fill(0),
});

function fill(s: WipeoutSeries, rows: readonly CellDbRow[]): WipeoutSeries {
  const n = s.markets.length;
  for (const r of rows) {
    const i = Math.round((r.k * s.step - s.t0) / s.step);
    if (i < 0 || i >= n) continue;
    const t = totalsOf(r);
    s.markets[i] = t.markets;
    s.unread[i] = t.unread;
    s.capped[i] = t.capped;
    s.costPartial[i] = t.costPartial;
    s.holders[i] = t.holders;
    s.cost[i] = t.cost;
  }
  return s;
}

/**
 * 近 30 天一小时一格,到 end 所在的那一小时(含)为止。按小时分组的除数直接写在 SQL 里:
 * better-sqlite3 把 JS 的数绑成 REAL,绑进去的除数会让整数除法变成小数除法(未平仓量页
 * 踩过)。
 */
export function readWipeoutHourly(db: DB, end: number): WipeoutSeries {
  const n = WIPEOUT_PAGE_HOURLY_DAYS * 24;
  const lastHour = Math.floor(end / HOUR_SEC) * HOUR_SEC;
  const t0 = lastHour - (n - 1) * HOUR_SEC;
  const rows = db
    .prepare(
      `SELECT closed_at / 3600 AS k, ${TOTALS_SQL} FROM settle_wipeout
        WHERE closed_at >= ? AND closed_at < ?
        GROUP BY closed_at / 3600`,
    )
    .all(t0, lastHour + HOUR_SEC) as CellDbRow[];
  return fill(emptySeries(t0, HOUR_SEC, n), rows);
}

/** 第一条记录那一天起按 UTC 日,到 end 那一天(含)为止;还没有记录是 null。 */
export function readWipeoutDaily(db: DB, end: number): WipeoutSeries | null {
  const first = (
    db.prepare("SELECT MIN(closed_at) AS t FROM settle_wipeout").get() as {
      t: number | null;
    }
  ).t;
  if (first == null) return null;
  const lastDay = Math.floor(end / DAY_SEC) * DAY_SEC;
  const t0 = Math.min(Math.floor(first / DAY_SEC) * DAY_SEC, lastDay);
  const n = Math.round((lastDay - t0) / DAY_SEC) + 1;
  const rows = db
    .prepare(
      `SELECT closed_at / 86400 AS k, ${TOTALS_SQL} FROM settle_wipeout
        WHERE closed_at < ?
        GROUP BY closed_at / 86400`,
    )
    .all(lastDay + DAY_SEC) as CellDbRow[];
  return fill(emptySeries(t0, DAY_SEC, n), rows);
}

/** 一整页。win 是时间窗(默认 24 小时)。 */
export function readWipeoutBoard(
  db: DB,
  nowSec: number,
  win: FilterWindow = DEFAULT_FILTER_WINDOW,
): WipeoutBoard {
  const { since, gaps } = readWipeoutCoverage(db);
  const runAt = readInt(db, WIPEOUT_RUN_KEY);
  const cursor = readInt(db, WIPEOUT_CURSOR_KEY);
  // 时钟往回拨过(或者测试里)最近一轮比现在还晚:到现在为止。
  const end = runAt == null ? nowSec : Math.min(runAt, nowSec);
  const span = FILTER_WINDOW_HOURS[win] * HOUR_SEC;
  const window = windowOf(db, end - span, end, since, gaps);
  const prev = windowOf(db, end - 2 * span, end - span, since, gaps);
  const { rows, truncated } = readWipeoutMarkets(db, end - span, end);
  const daily = readWipeoutDaily(db, end);
  return {
    nowSec,
    win,
    minVolume: WIPEOUT_MIN_VOLUME_USD,
    listCap: HOLDERS_PER_SIDE,
    topPerMarket: WIPEOUT_TOP_LOSERS,
    since,
    gaps,
    runAt,
    cursor,
    stale: runAt != null && nowSec - runAt > WIPEOUT_PAGE_STALE_SEC,
    end,
    window,
    prev,
    markets: rows,
    truncated,
    losers: readWipeoutLosers(db, end - span, end),
    hourly: daily == null ? null : readWipeoutHourly(db, end),
    daily,
  };
}
