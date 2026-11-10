import type { DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { isSportsMarket } from "./gamePhase";
import { DEFAULT_MOVE_MIN_USD, DEFAULT_MOVE_WINDOW } from "./holdingsRules";
import { LATEST_FRESH_SEC, PRICE_SCALE } from "./marketSnapshot";
import {
  buildMarketsBoard,
  fillSparks,
  type BoardRow,
  type MarketsBoard,
} from "./marketsBoard";
import {
  BOARD_THIN_VOL24_USD,
  CALENDAR_DISPUTED_SHOWN,
  CALENDAR_ITEMS,
  CALENDAR_WINDOW_SEC,
  FLAT_PRICE_DIFF,
  HOME_TOP_ROWS,
  KPI_REF_TOLERANCE_SEC,
  MOVER_LOOKBACK_SEC,
  MOVER_QUIET_MAX_LAG_SEC,
  MOVER_QUIET_MIN_HOURS,
  MOVERS_PER_WINDOW,
  type MoverWindow,
} from "./overviewRules";
import { latestComparedAt, queryMoves } from "./positionMoves";
import {
  categoryTotals,
  DAY_SEC,
  HOUR_SEC,
  hourOf,
  type LatestForCat,
} from "./seriesRollup";
import {
  GLOBAL_STALE_AFTER_SEC,
  SNAPSHOT_STALE_AFTER_SEC,
} from "./seriesStatus";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

// 首页仪表盘的读取层(Coinglass 方向第二期,2026-11-10)。
//
// 一次算出首页除「鲸鱼动作流」以外的全部内容(动作流在 lib/whaleFeed.ts,它换得快、要按
// 种类和金额筛,单独一个接口):
//
//   - 全站指标条(G1):全站未平仓量和它 24 小时的变化、表里市场的 24h 成交合计和它相对
//     24 小时前的变化、近 24 个整点小时的大单笔数和金额、聪明钱池近 24 小时的加仓减仓、
//     24 小时里价格涨的跌的各几个市场、未来 24 小时要截止的市场数。
//   - 异动榜(G3):5 分钟、30 分钟、1 小时、24 小时四个窗口里价格变得最多的市场,每个
//     带一个「这段时间有没有大单」。
//   - 品类资金分布(G5):每个品类的市场数、24h 成交、事件未平仓量,和 24 小时前比。
//   - 未来 24 小时(G25 的预览):要截止的市场和要开赛的比赛,按事件归并;还有几个市场
//     在挑战期、几个被质疑。
//   - 总表的头 50 行(G2 的预览,带迷你走势);热力图预览(G6)画的也是这几十行。
//
// 全部读本地表,零上游:行情快照(market_latest、series_market_5m)、分品类合计
// (series_cat_1h)、全站读数(series_global)、大单小时桶(series_flow_1h、
// series_flow_hour)、持仓变动(smart_position_moves)。访客刷新首页不会多打一次
// Polymarket。路由把整份结果缓存半分钟。
//
// 口径上要记住的几件事:
//   - 「24h 成交合计」和品类分布加的是这一轮快照里开着的市场(成交前 1,000 名)。当天
//     已经收盘的市场不在里面,所以它比 Polymarket 全站的日成交小。和它比的是 24 小时前
//     那个整点拍下的同一种合计(series_cat_1h):两边读的都是「一轮完整的快照见到的
//     市场」。最近一轮没读完的时候这一边可能缺一截,就不比。
//   - 没有读数是 null,不是 0。参照读数缺了(本站还没记满一天、那个整点没拍到)就没有
//     变化,不拿别的时刻的数凑。
//   - 5 分钟、30 分钟的变化是本站两轮快照的价格相减:那一轮里没有这个市场就没有数。
//     「最新一轮」认的是写完了的那一轮(series_sweep 里有它的行),正在写的不算。
//   - 「没有大单」只按本站读到的单笔 $2,000 以上的主动成交判断(lib/flowBuckets.ts 的
//     1–3 档),只给 1 小时和 24 小时两个窗口标。1 小时的看上一个整点小时起到大单读到的
//     那一刻(比窗口宽,所以只会少标不会错标);24 小时的再加上之前读全了的整点小时,
//     要覆盖够 MOVER_QUIET_MIN_HOURS 个才下判断。大单每 5 分钟读一次:读到的那一刻比
//     行情快照早了 MOVER_QUIET_MAX_LAG_SEC 以上就不下判断(快照之前那一段可能有还没
//     读到的成交)。5 分钟和 30 分钟的窗口比这个读数的间隔还短,说不准,不标。
//     判断不了是 null。
//
// 只是展示和研究读数:不写任何表,不进 alerts、战绩、评分、信号总线和推送。

export interface OverviewKpi {
  /** 全站未平仓量(/v2/oi 的 GLOBAL 行);还没有读数是 null。 */
  oi: {
    value: number;
    at: number;
    /** 读数比 GLOBAL_STALE_AFTER_SEC 还旧。 */
    stale: boolean;
    /** 和 24 小时前那次读数比(0.012 = +1.2%);没有参照是 null。 */
    ch24h: number | null;
  } | null;
  /** 这一轮快照里全部市场(markets 个)的 24h 成交合计;没有快照是 null。 */
  vol24: {
    value: number;
    markets: number;
    /** 和 24 小时前那个整点的合计比;没有参照、或者最近一轮没读完是 null。 */
    ch24h: number | null;
  } | null;
  /** 近 24 个整点小时里读全了的那些小时的大单;一个小时都没读全是 null。 */
  whale: { fills: number; usd: number; hours: number } | null;
  /** 聪明钱池近 24 小时的持仓变动(从最近一次比过的快照往回算);还没比过是 null。 */
  smart: {
    at: number;
    /** 快照比 3 小时还旧。 */
    stale: boolean;
    /** 新开 + 加仓。 */
    buyUsd: number;
    /** 减仓 + 清仓。 */
    sellUsd: number;
    moves: number;
  } | null;
  /**
   * 默认会显示的市场里,24 小时价格涨的、跌的、持平(±0.5¢ 以内)的各几个;上游没给
   * 变化的不计。和 /markets 合计条上的「涨、跌、平」是同一种数法。
   */
  breadth: { up: number; down: number; flat: number };
  /** 未来 24 小时里要截止或开赛的市场(不含短周期盘)。 */
  ending: { markets: number; events: number };
}

export interface Mover {
  conditionId: string;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  price: number | null;
  /** 这个窗口里价格变了多少(价格差,0.042 = +4.2¢)。 */
  ch: number;
  vol24: number | null;
  /** 这段时间里:true 没有读到大单,false 有,null 判断不了(5 分钟、30 分钟的窗口不判断)。 */
  quiet: boolean | null;
}

export interface CategoryShare {
  /** gamma 的品类名;'' = 上游没给品类。 */
  category: string;
  markets: number;
  vol24: number | null;
  /** 事件未平仓量之和(同一个事件只算一次)。 */
  oi: number | null;
  /** 24 小时前那个整点这个品类的 24h 成交;没有是 null。 */
  vol24Ref: number | null;
}

export interface CalendarItem {
  /** 事件 slug;不属于事件的市场是它的 conditionId。 */
  key: string;
  eventSlug: string | null;
  /** 这个事件在窗口里成交最大的那个市场。 */
  conditionId: string;
  title: string | null;
  category: string | null;
  subcategory: string | null;
  /** 窗口里最早的那个时刻,和它是开赛还是截止。 */
  at: number;
  kind: "start" | "end";
  /** 这个事件有几个市场落在窗口里。 */
  markets: number;
  /** 整个事件的 24h 成交(上游给的);没有就是窗口里这几个市场的合计。 */
  vol24: number | null;
  oi: number | null;
}

export interface OverviewCalendar {
  /** 窗口里一共几个事件;items 只列成交最大的 CALENDAR_ITEMS 个,按时刻排。 */
  events: number;
  items: CalendarItem[];
  /** 结算进度:有人提交了结果、还在挑战期的市场数;被质疑的市场数。 */
  proposed: number;
  disputed: number;
  /** 被质疑的市场里成交最大的几个。 */
  disputedTop: { conditionId: string; title: string | null }[];
}

export interface Overview {
  nowSec: number;
  /** 行情快照的状态,和总表(lib/marketsBoard.ts)同一个意思。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  historyFrom: number | null;
  /** 总表里一共多少个市场;其中默认会显示的(不是短周期盘、24h 成交够 $1k)多少个。 */
  listed: number;
  markets: number;
  kpi: OverviewKpi;
  /** 每个窗口按变化幅度从大到小;这个窗口没有数是 null。 */
  movers: Record<MoverWindow, Mover[] | null>;
  /**
   * 「没有大单」看的最近那一段:从上一个整点小时起,到大单读到的那一刻。判断不了
   * (大单的读数落后行情快照太多、上一个小时没读过、行情快照停了)是 null。
   */
  quietSpan: { since: number; through: number } | null;
  categories: {
    /** 和哪个整点比的;没有参照是 null。 */
    refAt: number | null;
    /** 按 24h 成交从大到小。 */
    rows: CategoryShare[];
  };
  calendar: OverviewCalendar;
  /** 总表默认排序(24h 成交)的头 HOME_TOP_ROWS 行,带迷你走势。 */
  top: BoardRow[];
  /** 下面这几个是给总表预览用的,意思同 MarketsBoard。 */
  flowHours: number;
  smartAt: number | null;
  sparkStart: number;
  sparkStep: number;
  sparkSlots: number;
}

const round = (v: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

const isDefaultRow = (r: BoardRow): boolean =>
  !r.shortWindow && r.vol24 != null && r.vol24 >= BOARD_THIN_VOL24_USD;

function readGlobalOi(db: DB, nowSec: number): OverviewKpi["oi"] {
  const last = db
    .prepare(
      "SELECT ts, oi FROM series_global WHERE oi IS NOT NULL ORDER BY ts DESC LIMIT 1",
    )
    .get() as { ts: number; oi: number } | undefined;
  if (!last) return null;
  const target = last.ts - DAY_SEC;
  const ref = db
    .prepare(
      `SELECT oi FROM series_global
        WHERE oi IS NOT NULL AND ts >= ? AND ts <= ?
        ORDER BY ABS(ts - ?), ts LIMIT 1`,
    )
    .get(
      target - KPI_REF_TOLERANCE_SEC,
      target + KPI_REF_TOLERANCE_SEC,
      target,
    ) as { oi: number } | undefined;
  return {
    value: last.oi,
    at: last.ts,
    stale: nowSec - last.ts > GLOBAL_STALE_AFTER_SEC,
    ch24h: ref && ref.oi > 0 ? round((last.oi - ref.oi) / ref.oi, 4) : null,
  };
}

function readWhale(db: DB, nowSec: number): OverviewKpi["whale"] {
  const end = hourOf(nowSec);
  const r = db
    .prepare(
      `SELECT COUNT(*) AS hours, SUM(fills) AS fills, SUM(usd) AS usd
         FROM series_flow_hour
        WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}`,
    )
    .get(end - 24 * HOUR_SEC, end) as {
    hours: number;
    fills: number | null;
    usd: number | null;
  };
  return r.hours > 0
    ? { hours: r.hours, fills: r.fills ?? 0, usd: r.usd ?? 0 }
    : null;
}

/** 和 /holdings 的「变动」默认视图是同一次查询:近 24 小时、单笔变动 $1,000 以上。 */
function readSmartMoves(db: DB, nowSec: number): OverviewKpi["smart"] {
  const at = latestComparedAt(db);
  if (at == null) return null;
  const s = queryMoves(db, {
    kind: "all",
    sinceSec: at - DEFAULT_MOVE_WINDOW * HOUR_SEC,
    minUsd: DEFAULT_MOVE_MIN_USD,
    limit: 0,
  }).summary;
  return {
    at,
    stale: nowSec - at > HOLDINGS_STALE_SEC,
    buyUsd: Math.round(s.open.usd + s.add.usd),
    sellUsd: Math.round(s.reduce.usd + s.exit.usd),
    moves: s.open.moves + s.add.moves + s.reduce.moves + s.exit.moves,
  };
}

/** 24 小时前那个整点拍的分品类合计(series_cat_1h);那个整点没拍到就是 null。 */
function readCategoryRef(
  db: DB,
  asOf: number,
): {
  at: number;
  byCategory: Map<string, number | null>;
  total: number;
} | null {
  const at = Math.round((asOf - DAY_SEC) / HOUR_SEC) * HOUR_SEC;
  const rows = db
    .prepare(
      "SELECT category, SUM(vol24) AS vol24 FROM series_cat_1h WHERE ts = ? GROUP BY category",
    )
    .all(at) as { category: string; vol24: number | null }[];
  if (rows.length === 0) return null;
  let total = 0;
  const byCategory = new Map<string, number | null>();
  for (const r of rows) {
    byCategory.set(r.category, r.vol24);
    total += r.vol24 ?? 0;
  }
  return { at, byCategory, total };
}

/** 本站最近一轮快照和 5 分钟、30 分钟前那一轮的价格差(市场 id → 价格差)。 */
function readShortChanges(
  db: DB,
  nowSec: number,
): Record<"5m" | "30m", Map<number, number> | null> {
  const none = { "5m": null, "30m": null };
  // 一轮快照分几批写进表里,写完了才在 series_sweep 记一行:认这一行,不认表里最大的
  // 那个时刻(正在写的那一轮只有一部分市场)。
  const head = db.prepare("SELECT MAX(ts) AS ts FROM series_sweep").get() as {
    ts: number | null;
  };
  if (head.ts == null || nowSec - head.ts > SNAPSHOT_STALE_AFTER_SEC) {
    return none;
  }
  const slot = db.prepare(
    "SELECT market_id AS id, price FROM series_market_5m WHERE ts = ? AND price IS NOT NULL",
  );
  type Row = { id: number; price: number };
  const now = new Map((slot.all(head.ts) as Row[]).map((r) => [r.id, r.price]));
  const diff = (lookback: number): Map<number, number> | null => {
    const ref = slot.all((head.ts as number) - lookback) as Row[];
    if (ref.length === 0) return null;
    const out = new Map<number, number>();
    for (const r of ref) {
      const p = now.get(r.id);
      if (p != null) out.set(r.id, (p - r.price) / PRICE_SCALE);
    }
    return out;
  };
  return {
    "5m": diff(MOVER_LOOKBACK_SEC["5m"]),
    "30m": diff(MOVER_LOOKBACK_SEC["30m"]),
  };
}

interface RecentFills {
  since: number;
  through: number;
  /** 市场 id → 这一段里读到几笔大单(1–3 档);没有行就是没读到。 */
  fills: Map<number, number>;
}

/**
 * 上一个整点小时起到大单读到的那一刻,每个市场读到几笔大单。读数比行情快照(asOf)早了
 * MOVER_QUIET_MAX_LAG_SEC 以上、或者上一个小时没读过,就是 null(判断不了)。
 */
function readRecentFills(
  db: DB,
  nowSec: number,
  asOf: number,
): RecentFills | null {
  const prev = hourOf(nowSec) - HOUR_SEC;
  const head = db
    .prepare("SELECT MAX(through) AS t FROM series_flow_hour")
    .get() as { t: number | null };
  if (head.t == null || head.t < asOf - MOVER_QUIET_MAX_LAG_SEC) return null;
  const prevRow = db
    .prepare("SELECT through FROM series_flow_hour WHERE ts = ?")
    .get(prev) as { through: number } | undefined;
  if (!prevRow) return null;
  // 上一个小时要么读全了,要么读数的最新一刻就落在它里面(刚过整点、这个小时还没读过)。
  if (prevRow.through < prev + HOUR_SEC && prevRow.through < head.t) {
    return null;
  }
  const rows = db
    .prepare(
      `SELECT market_id AS id, SUM(n) AS n FROM series_flow_1h
        WHERE ts >= ? AND market_id > 0 AND bucket IN (?, ?, ?)
        GROUP BY market_id`,
    )
    .all(prev, FLOW_BUCKET.small, FLOW_BUCKET.mid, FLOW_BUCKET.large) as {
    id: number;
    n: number;
  }[];
  return {
    since: prev,
    through: head.t,
    fills: new Map(rows.map((r) => [r.id, r.n])),
  };
}

function toMover(r: BoardRow, ch: number, quiet: boolean | null): Mover {
  return {
    conditionId: r.conditionId,
    title: r.title,
    eventSlug: r.eventSlug,
    eventTitle: r.eventTitle,
    category: r.category,
    subcategory: r.subcategory,
    outcome0: r.outcome0,
    price: r.price,
    ch: round(ch, 4),
    vol24: r.vol24,
    quiet,
  };
}

function buildMovers(
  db: DB,
  nowSec: number,
  board: MarketsBoard,
): Pick<Overview, "movers" | "quietSpan"> {
  const none = { "5m": null, "30m": null, "1h": null, "24h": null };
  const pool = board.rows.filter((r) => isDefaultRow(r) && r.price != null);
  if (pool.length === 0 || board.asOf == null) {
    return { movers: none, quietSpan: null };
  }
  const recent = board.stale ? null : readRecentFills(db, nowSec, board.asOf);
  /** 最近那一段里这个市场读到几笔大单;分不出来(判断不了、还没进字典)是 null。 */
  const recentFills = (r: BoardRow): number | null =>
    recent == null || r.marketId == null
      ? null
      : (recent.fills.get(r.marketId) ?? 0);
  // 市场进字典那一小时起才分得出它自己的成交:flowHours ≥ 1 说明它在一个读全了的整点
  // 小时开始之前就在字典里了。
  const quietHour = (r: BoardRow): boolean | null => {
    const n = recentFills(r);
    return n == null || r.flowHours < 1 ? null : n === 0;
  };
  const quietDay = (r: BoardRow): boolean | null => {
    const n = recentFills(r);
    if ((r.flowN ?? 0) > 0 || (n ?? 0) > 0) return false;
    return n != null && r.flowHours >= MOVER_QUIET_MIN_HOURS ? true : null;
  };
  const rank = (
    chOf: (r: BoardRow) => number | null | undefined,
    quietOf: (r: BoardRow) => boolean | null,
  ): Mover[] =>
    pool
      .flatMap((r) => {
        const ch = chOf(r);
        return ch != null && Math.abs(ch) > FLAT_PRICE_DIFF ? [{ r, ch }] : [];
      })
      .sort(
        (a, b) =>
          Math.abs(b.ch) - Math.abs(a.ch) ||
          (b.r.vol24 ?? 0) - (a.r.vol24 ?? 0) ||
          (a.r.conditionId < b.r.conditionId ? -1 : 1),
      )
      .slice(0, MOVERS_PER_WINDOW)
      .map(({ r, ch }) => toMover(r, ch, quietOf(r)));

  const short = board.stale
    ? { "5m": null, "30m": null }
    : readShortChanges(db, nowSec);
  const fromSlots = (m: Map<number, number> | null): Mover[] | null =>
    m == null
      ? null
      : rank(
          (r) => (r.marketId == null ? null : m.get(r.marketId)),
          () => null,
        );
  return {
    movers: {
      "5m": fromSlots(short["5m"]),
      "30m": fromSlots(short["30m"]),
      "1h": rank((r) => r.ch1h, quietHour),
      "24h": rank((r) => r.ch24h, quietDay),
    },
    quietSpan: recent ? { since: recent.since, through: recent.through } : null,
  };
}

/**
 * 这一轮快照见到的市场:和整点拍分品类合计时读的是同一批(lib/seriesRollup.ts 的
 * snapshotCategories:最近一轮完整的快照以后见到的行)。总表为了跨过正在写的那一轮,
 * 多留了上一轮的行(刚掉出前 1,000 名的那几个),合计里不算它们。最近一轮完整的快照
 * 太早(之后的几轮都没读完)就退回总表的那个下限。
 */
function readSweepRows(db: DB, asOf: number): LatestForCat[] {
  const sweep = db
    .prepare(
      "SELECT ts FROM series_sweep WHERE complete = 1 ORDER BY ts DESC LIMIT 1",
    )
    .get() as { ts: number } | undefined;
  return db
    .prepare(
      `SELECT category, subcategory, event_slug AS eventSlug, vol24, liq,
              event_oi AS eventOi
         FROM market_latest WHERE seen_at >= ?`,
    )
    .all(Math.max(sweep?.ts ?? 0, asOf - LATEST_FRESH_SEC)) as LatestForCat[];
}

function buildCategories(
  sweepRows: LatestForCat[],
  ref: ReturnType<typeof readCategoryRef>,
): Overview["categories"] {
  // 只看一级品类(整点拍的那一份分到二级,读参照的时候按一级加起来)。
  const totals = categoryTotals(
    sweepRows.map((r) => ({ ...r, subcategory: null })),
  );
  const rows: CategoryShare[] = totals
    .map((t) => ({
      category: t.category,
      markets: t.markets,
      vol24: t.vol24 == null ? null : Math.round(t.vol24),
      oi: t.oi == null ? null : Math.round(t.oi),
      vol24Ref: ref ? (ref.byCategory.get(t.category) ?? null) : null,
    }))
    .sort(
      (a, b) =>
        (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
        a.category.localeCompare(b.category),
    );
  return { refAt: ref?.at ?? null, rows };
}

interface CalendarDbRow {
  condition_id: string;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  end_ts: number | null;
  start_ts: number | null;
  vol24: number | null;
  event_vol24: number | null;
  event_oi: number | null;
  fee_type: string | null;
}

/** seenFrom:只看这一刻以后见到过的市场(调用方给总表用的那个下限)。 */
function buildCalendar(
  db: DB,
  nowSec: number,
  seenFrom: number,
): { calendar: OverviewCalendar; ending: OverviewKpi["ending"] } {
  const until = nowSec + CALENDAR_WINDOW_SEC;
  const rows = db
    .prepare(
      `SELECT condition_id, title, event_slug, event_title, category, subcategory,
              end_ts, start_ts, vol24, event_vol24, event_oi, fee_type
         FROM market_latest
        WHERE seen_at >= ? AND short_window = 0
          AND ((end_ts > ? AND end_ts <= ?) OR (start_ts > ? AND start_ts <= ?))`,
    )
    .all(seenFrom, nowSec, until, nowSec, until) as CalendarDbRow[];

  interface Acc extends CalendarItem {
    leadVol: number;
    sumVol: number | null;
    eventVol: number | null;
  }
  const by = new Map<string, Acc>();
  const inWindow = (ts: number | null): ts is number =>
    ts != null && ts > nowSec && ts <= until;
  for (const r of rows) {
    // 比赛盘的截止时间就是开赛时刻(lib/marketSnapshot.ts 的 isShortWindow 上面写着),
    // 所以体育市场有开赛时刻落在窗口里就算「开赛」;别的市场看截止时间。
    const sports = isSportsMarket(r.category, r.subcategory, r.fee_type);
    let at: number;
    let kind: CalendarItem["kind"];
    if (sports && inWindow(r.start_ts)) {
      at = r.start_ts;
      kind = "start";
    } else if (inWindow(r.end_ts)) {
      at = r.end_ts;
      kind = "end";
    } else {
      continue;
    }
    const key = r.event_slug || r.condition_id;
    const vol = r.vol24 ?? 0;
    const a = by.get(key);
    if (!a) {
      by.set(key, {
        key,
        eventSlug: r.event_slug,
        conditionId: r.condition_id,
        title: r.event_title || r.title,
        category: r.category,
        subcategory: r.subcategory,
        at,
        kind,
        markets: 1,
        vol24: null,
        oi: r.event_oi == null ? null : Math.round(r.event_oi),
        leadVol: vol,
        sumVol: r.vol24,
        eventVol: r.event_vol24,
      });
      continue;
    }
    a.markets += 1;
    if (r.vol24 != null) a.sumVol = (a.sumVol ?? 0) + r.vol24;
    a.eventVol ??= r.event_vol24;
    a.oi ??= r.event_oi == null ? null : Math.round(r.event_oi);
    a.category ??= r.category;
    a.subcategory ??= r.subcategory;
    if (at < a.at) {
      a.at = at;
      a.kind = kind;
    }
    if (vol > a.leadVol) {
      a.leadVol = vol;
      a.conditionId = r.condition_id;
      if (!r.event_title) a.title = r.title;
    }
  }
  let markets = 0;
  const all = [...by.values()].map((a) => {
    markets += a.markets;
    const vol = a.eventVol ?? a.sumVol;
    const {
      leadVol: _leadVol,
      sumVol: _sumVol,
      eventVol: _eventVol,
      ...item
    } = a;
    return { ...item, vol24: vol == null ? null : Math.round(vol) };
  });
  const items = all
    .sort(
      (a, b) => (b.vol24 ?? -1) - (a.vol24 ?? -1) || (a.key < b.key ? -1 : 1),
    )
    .slice(0, CALENDAR_ITEMS)
    .sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));

  const uma = db
    .prepare(
      `SELECT condition_id, title, uma_status, vol24 FROM market_latest
        WHERE seen_at >= ? AND short_window = 0 AND uma_status IN ('proposed', 'disputed')
        ORDER BY vol24 DESC, condition_id`,
    )
    .all(seenFrom) as {
    condition_id: string;
    title: string | null;
    uma_status: string;
    vol24: number | null;
  }[];
  const disputed = uma.filter((u) => u.uma_status === "disputed");
  return {
    calendar: {
      events: all.length,
      items,
      proposed: uma.length - disputed.length,
      disputed: disputed.length,
      disputedTop: disputed.slice(0, CALENDAR_DISPUTED_SHOWN).map((u) => ({
        conditionId: u.condition_id,
        title: u.title,
      })),
    },
    ending: { markets, events: all.length },
  };
}

/** 首页仪表盘。nowSec 由调用方给,便于测试。 */
export function buildOverview(db: DB, nowSec: number): Overview {
  const board = buildMarketsBoard(db, nowSec, { spark: false });
  const kpi: OverviewKpi = {
    oi: readGlobalOi(db, nowSec),
    vol24: null,
    whale: readWhale(db, nowSec),
    smart: readSmartMoves(db, nowSec),
    breadth: { up: 0, down: 0, flat: 0 },
    ending: { markets: 0, events: 0 },
  };
  const base: Overview = {
    nowSec,
    asOf: board.asOf,
    stale: board.stale,
    partial: board.partial,
    historyFrom: board.historyFrom,
    listed: board.rows.length,
    markets: 0,
    kpi,
    movers: { "5m": null, "30m": null, "1h": null, "24h": null },
    quietSpan: null,
    categories: { refAt: null, rows: [] },
    calendar: {
      events: 0,
      items: [],
      proposed: 0,
      disputed: 0,
      disputedTop: [],
    },
    top: [],
    flowHours: board.flowHours,
    smartAt: board.smartAt,
    sparkStart: board.sparkStart,
    sparkStep: board.sparkStep,
    sparkSlots: board.sparkSlots,
  };
  if (board.asOf == null || board.rows.length === 0) return base;

  const sweepRows = readSweepRows(db, board.asOf);
  // 最近一轮没读完:这一边的合计可能缺一截,不和 24 小时前比。
  const ref = board.partial ? null : readCategoryRef(db, board.asOf);
  let vol24 = 0;
  for (const r of sweepRows) vol24 += r.vol24 ?? 0;
  kpi.vol24 = {
    value: Math.round(vol24),
    markets: sweepRows.length,
    ch24h:
      ref && ref.total > 0 ? round((vol24 - ref.total) / ref.total, 4) : null,
  };

  const shown = board.rows.filter(isDefaultRow);
  for (const r of shown) {
    if (r.ch24h == null) continue;
    if (r.ch24h > FLAT_PRICE_DIFF) kpi.breadth.up += 1;
    else if (r.ch24h < -FLAT_PRICE_DIFF) kpi.breadth.down += 1;
    else kpi.breadth.flat += 1;
  }
  const top = shown.slice(0, HOME_TOP_ROWS);
  fillSparks(db, top, board.sparkStart);

  // 日历读的是总表那一轮的行:下限和 buildMarketsBoard 用的是同一个。
  const cal = buildCalendar(db, nowSec, board.asOf - LATEST_FRESH_SEC);
  kpi.ending = cal.ending;

  return {
    ...base,
    markets: shown.length,
    ...buildMovers(db, nowSec, board),
    categories: buildCategories(sweepRows, ref),
    calendar: cal.calendar,
    top,
  };
}
