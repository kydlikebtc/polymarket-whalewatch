import {
  ALL_MARKETS,
  buildBoardLists,
  buildCalendar,
  categoryCounts,
  isDefaultRow,
  type CategoryCount,
  type MiniPath,
  type Mover,
  type OverviewCalendar,
  type SurgeRow,
} from "./boardLists";
import type { DB } from "./db";
import { DEFAULT_MOVE_MIN_USD, DEFAULT_MOVE_WINDOW } from "./holdingsRules";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import {
  BOARD_SPARK_SLOTS,
  BOARD_SPARK_STEP_SEC,
  buildMarketsBoard,
  fillSparks,
  type BoardRow,
  type MarketsBoard,
} from "./marketsBoard";
import {
  FLAT_PRICE_DIFF,
  KPI_REF_TOLERANCE_SEC,
  MOVER_PATH_HOURS,
  type MoverWindow,
  type SnapshotWindow,
} from "./overviewRules";
import { readHomeKpiTrend, type HomeKpiTrend } from "./kpiTrend";
import { latestComparedAt, queryMoves } from "./positionMoves";
import {
  categoryTotals,
  DAY_SEC,
  HOUR_SEC,
  hourOf,
  type LatestForCat,
} from "./seriesRollup";
import { GLOBAL_STALE_AFTER_SEC } from "./seriesStatus";
import { STALE_AFTER_SEC as HOLDINGS_STALE_SEC } from "./smartPositions";

export type {
  CalendarItem,
  MiniPath,
  Mover,
  OverviewCalendar,
  SurgeRow,
} from "./boardLists";

// 首页仪表盘的读取层(Coinglass 方向第二期,2026-11-10)。
//
// 一次算出首页除「鲸鱼动作流」以外的全部内容(动作流在 lib/whaleFeed.ts,它换得快、要按
// 种类和金额筛,单独一个接口):
//
//   - 全站指标条(G1):全站未平仓量和它 24 小时的变化、表里市场的 24h 成交合计和它相对
//     24 小时前的变化、近 24 个整点小时的大单笔数和金额、聪明钱池近 24 小时的加仓减仓、
//     24 小时里价格涨的跌的各几个市场、未来 24 小时要截止的市场数。
//   - 异动榜(G3):5 分钟、30 分钟、1 小时、4 小时、24 小时、7 天六个窗口里价格变得
//     最多的市场,1 小时和 24 小时的带一个「这段时间有没有大单」。
//   - 放量榜(G4):24h 成交是 7 日日均的几倍。
//   - 品类资金分布(G5):每个品类的市场数、24h 成交、事件未平仓量,和 24 小时前比。
//   - 未来 24 小时(G25 的预览):要截止的市场和要开赛的比赛,按事件归并;还有几个市场
//     在挑战期、几个被质疑。
//   - 总表的头 50 行(G2 的预览,带迷你走势);热力图预览(G6)画的也是这几十行。
//   - 小走势(图表化 V7,2026-11-13):异动榜每行近 24 小时的价格(每个整点小时的收盘,
//     series_market_1h,再加现价),品类资金分布每行近 7 天的 24h 成交(每 4 小时取最后一个
//     整点拍下的合计,series_cat_1h,再加这一轮的数)。只画形状,没读到的格断开。
//
// 全部读本地表,零上游:行情快照(market_latest、series_market_5m)、分品类合计
// (series_cat_1h)、全站读数(series_global)、大单小时桶(series_flow_1h、
// series_flow_hour)、持仓变动(smart_position_moves)。访客刷新首页不会多打一次
// Polymarket。路由把整份结果缓存半分钟。
//
// 读库和排榜是分开的两步(2026-11-11,全局筛选):
//   - readOverviewSource 读库:总表的行(lib/marketsBoard.ts)、指标条、品类合计。它
//     只跟「大单净流看多久、多少钱起」有关,跟品类无关。
//   - overviewFromSource 从读好的那一份里按品类排出榜单(lib/boardLists.ts 的纯函数),
//     只为头几十行的迷你走势再碰一次库。换一个品类不用重读。
// 指标条和品类分布说的是全站,不跟品类走。「只看自选」不经过这里:自选只存在访客的
// 浏览器里,页面拿 /api/markets 的整张表,用 lib/boardLists.ts 的同一个函数自己排。
//
// 口径上要记住的几件事:
//   - 「24h 成交合计」和品类分布加的是这一轮快照里开着的市场(成交前 1,000 名)。当天
//     已经收盘的市场不在里面,所以它比 Polymarket 全站的日成交小。和它比的是 24 小时前
//     那个整点拍下的同一种合计(series_cat_1h):两边读的都是「一轮完整的快照见到的
//     市场」。最近一轮没读完的时候这一边可能缺一截,就不比。
//   - 没有读数是 null,不是 0。参照读数缺了(本站还没记满一天、那个整点没拍到)就没有
//     变化,不拿别的时刻的数凑。
//   - 5 分钟、30 分钟、4 小时的涨跌和「没有大单」是总表那一层算的,口径写在
//     lib/marketsBoard.ts 的文件头。「没有大单」只给 1 小时和 24 小时两个窗口标:5 分钟
//     和 30 分钟比大单读数的间隔还短,4 小时和 7 天本站没有对得上的读法,都不标。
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
  /** 未来 24 小时里要截止或开赛的市场(不含短周期盘)。全站的数,不跟品类走。 */
  ending: { markets: number; events: number };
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
  /**
   * 近 7 天的 24h 成交(图表化 V7):每 4 小时一格(格子同总表的迷你走势,sparkSlots 格),
   * 取格子里最后一个整点拍下的合计,最后再加这一轮的 vol24;整美元。不到两个点是 null。
   */
  week: MiniPath | null;
}

export interface Overview {
  nowSec: number;
  /** 行情快照的状态,和总表(lib/marketsBoard.ts)同一个意思。 */
  asOf: number | null;
  stale: boolean;
  partial: boolean;
  historyFrom: number | null;
  /** 总表里一共多少个市场。 */
  listed: number;
  /** 榜单、日历和总表预览这一次只列哪个品类的市场;null = 全部品类。 */
  cat: string | null;
  /** 这个品类里默认会显示的市场(不是短周期盘、24h 成交够 $1k)有多少个。 */
  markets: number;
  kpi: OverviewKpi;
  /** 指标条下面的小走势(图表化 V3,lib/kpiTrend.ts)。全站的,不跟品类走。 */
  trend: HomeKpiTrend;
  /** 每个窗口按变化幅度从大到小;这个窗口没有数是 null。 */
  movers: Record<MoverWindow, Mover[] | null>;
  /** 5 分钟、30 分钟、4 小时的涨跌各是和哪一轮快照比的;没拍到是 null。 */
  priceRefs: Record<SnapshotWindow, number | null>;
  /**
   * 「没有大单」看的最近那一段:从上一个整点小时起,到大单读到的那一刻。判断不了
   * (大单的读数落后行情快照太多、上一个小时没读过、行情快照停了)是 null。
   */
  quietSpan: { since: number; through: number } | null;
  /** 放量榜:24h 成交是 7 日日均的几倍,从大到小;没有行情快照是 null。 */
  surge: SurgeRow[] | null;
  categories: {
    /** 和哪个整点比的;没有参照是 null。 */
    refAt: number | null;
    /** 按 24h 成交从大到小。 */
    rows: CategoryShare[];
  };
  /**
   * 筛选条品类下拉的选项:默认会显示的市场按品类数,和总表那一页的下拉是同一份数。
   * 不是上面品类分布的市场数:那张表算的是快照里的全部市场,连默认不显示的也在内。
   */
  filterCats: CategoryCount[];
  calendar: OverviewCalendar;
  /** 这个品类里,未来 24 小时要截止或开赛的市场和事件各几个(指标条上的是全站的)。 */
  ending: { markets: number; events: number };
  /** 总表默认排序(24h 成交)的头 HOME_TOP_ROWS 行,带迷你走势。 */
  top: BoardRow[];
  /** 下面这几个是给总表预览用的,意思同 MarketsBoard。 */
  flowWindowHours: number;
  flowMinUsd: number;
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

/**
 * 这一轮快照见到的市场:和整点拍分品类合计时读的是同一批(lib/seriesRollup.ts 的
 * snapshotCategories:最近一轮完整的快照以后见到的行)。总表为了跨过正在写的那一轮,
 * 多留了上一轮的行(刚掉出前 1,000 名的那几个),合计里不算它们。最近一轮完整的快照
 * 太早(之后的几轮都没读完)就退回总表的那个下限。品类看板(lib/categoryBoard.ts)也读它。
 */
export function readSweepRows(db: DB, asOf: number): LatestForCat[] {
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

/**
 * 每个一级品类近 7 天的 24h 成交:格子同总表的迷你走势(sparkStart 起 BOARD_SPARK_SLOTS 格,
 * 每格 4 小时),每格取落在里面最后一个整点拍下的合计(各二级品类加起来)。没拍到的格是 null。
 */
export function readCategoryWeek(
  db: DB,
  sparkStart: number,
): Map<string, (number | null)[]> {
  const rows = db
    .prepare(
      `SELECT ts, category, SUM(vol24) AS v, COUNT(vol24) AS k
         FROM series_cat_1h
        WHERE ts >= ? AND ts < ?
        GROUP BY ts, category
        ORDER BY ts`,
    )
    .all(sparkStart, sparkStart + BOARD_SPARK_SLOTS * BOARD_SPARK_STEP_SEC) as {
    ts: number;
    category: string;
    v: number | null;
    k: number;
  }[];
  const out = new Map<string, (number | null)[]>();
  for (const r of rows) {
    if (r.k === 0 || r.v == null) continue;
    const i = Math.floor((r.ts - sparkStart) / BOARD_SPARK_STEP_SEC);
    if (i < 0 || i >= BOARD_SPARK_SLOTS) continue;
    let slots = out.get(r.category);
    if (!slots) {
      slots = new Array(BOARD_SPARK_SLOTS).fill(null);
      out.set(r.category, slots);
    }
    // 按时刻排好了:同一格里后拍的盖掉先拍的。
    slots[i] = Math.round(r.v);
  }
  return out;
}

/** 一条小走势:slots 是格子里的读数,last 是最后补的那一个点;不到两个点是 null。 */
export function miniPath(
  slots: readonly (number | null)[],
  last: number | null,
): MiniPath | null {
  const all = [...slots, last];
  const from = all.findIndex((v) => v != null);
  if (from === -1) return null;
  const points = all.slice(from);
  return points.filter((v) => v != null).length >= 2 ? { from, points } : null;
}

function buildCategories(
  sweepRows: LatestForCat[],
  ref: ReturnType<typeof readCategoryRef>,
  week: Map<string, (number | null)[]>,
): Overview["categories"] {
  // 只看一级品类(整点拍的那一份分到二级,读参照的时候按一级加起来)。
  const totals = categoryTotals(
    sweepRows.map((r) => ({ ...r, subcategory: null })),
  );
  const empty: (number | null)[] = new Array(BOARD_SPARK_SLOTS).fill(null);
  const rows: CategoryShare[] = totals
    .map((t) => {
      const vol24 = t.vol24 == null ? null : Math.round(t.vol24);
      return {
        category: t.category,
        markets: t.markets,
        vol24,
        oi: t.oi == null ? null : Math.round(t.oi),
        vol24Ref: ref ? (ref.byCategory.get(t.category) ?? null) : null,
        week: miniPath(week.get(t.category) ?? empty, vol24),
      };
    })
    .sort(
      (a, b) =>
        (b.vol24 ?? -1) - (a.vol24 ?? -1) ||
        a.category.localeCompare(b.category),
    );
  return { refAt: ref?.at ?? null, rows };
}

export interface OverviewOptions {
  /** 榜单、日历、总表预览只列这个品类的市场(gamma 的品类名或 "other");null = 全部。 */
  cat?: string | null;
  /** 总表预览的大单净流看几个整点小时、单笔多少钱起(同 BoardOptions)。 */
  flowHours?: number;
  flowMinUsd?: number;
}

/** 读一次库得到的全部东西。和品类无关:换一个品类从同一份里重排就行。 */
export interface OverviewSource {
  nowSec: number;
  /** 不带迷你走势的总表;overviewFromSource 给它列出来的那几十行补。 */
  board: MarketsBoard;
  kpi: OverviewKpi;
  trend: HomeKpiTrend;
  categories: Overview["categories"];
  filterCats: CategoryCount[];
  /**
   * 异动榜的小走势,按 conditionId 记:overviewFromSource 排到哪个市场才读它,同一份再排
   * 别的品类时读过的不再读。
   */
  moverPaths: Map<string, MiniPath | null>;
}

/** 读库:总表的行、指标条、品类合计。nowSec 由调用方给,便于测试。 */
export function readOverviewSource(
  db: DB,
  nowSec: number,
  opts: Pick<OverviewOptions, "flowHours" | "flowMinUsd"> = {},
): OverviewSource {
  const board = buildMarketsBoard(db, nowSec, {
    spark: false,
    flowHours: opts.flowHours,
    flowMinUsd: opts.flowMinUsd,
  });
  const kpi: OverviewKpi = {
    oi: readGlobalOi(db, nowSec),
    vol24: null,
    whale: readWhale(db, nowSec),
    smart: readSmartMoves(db, nowSec),
    breadth: { up: 0, down: 0, flat: 0 },
    ending: { markets: 0, events: 0 },
  };
  const src: OverviewSource = {
    nowSec,
    board,
    kpi,
    trend: readHomeKpiTrend(db, nowSec, {
      smartAt: kpi.smart?.at ?? null,
      smartMinUsd: DEFAULT_MOVE_MIN_USD,
      rows: board.asOf == null ? null : board.rows,
    }),
    categories: { refAt: null, rows: [] },
    filterCats: [],
    moverPaths: new Map(),
  };
  if (board.asOf == null || board.rows.length === 0) return src;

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
  for (const r of board.rows) {
    if (!isDefaultRow(r) || r.ch24h == null) continue;
    if (r.ch24h > FLAT_PRICE_DIFF) kpi.breadth.up += 1;
    else if (r.ch24h < -FLAT_PRICE_DIFF) kpi.breadth.down += 1;
    else kpi.breadth.flat += 1;
  }
  // 指标条上的「未来 24 小时」数的是全站,不跟品类走。
  kpi.ending = buildCalendar(board.rows, nowSec).ending;
  src.categories = buildCategories(
    sweepRows,
    ref,
    readCategoryWeek(db, board.sparkStart),
  );
  src.filterCats = categoryCounts(board.rows.filter(isDefaultRow)).map((c) => ({
    ...c,
    vol24: Math.round(c.vol24),
  }));
  return src;
}

/**
 * 从读好的那一份里按品类排出首页。db 只用来给总表预览的那几十行补迷你走势(补在
 * src.board 的行上:同一份再排别的品类时,补过的行不用再补)。
 */
export function overviewFromSource(
  db: DB,
  src: OverviewSource,
  cat: string | null = null,
): Overview {
  const { board, nowSec } = src;
  const lists = buildBoardLists(
    board,
    cat == null ? ALL_MARKETS : { cat },
    nowSec,
  );
  fillSparks(
    db,
    lists.top.filter((r) => r.spark == null),
    board.sparkStart,
  );
  fillMoverPaths(db, src, lists.movers);
  return {
    nowSec,
    asOf: board.asOf,
    stale: board.stale,
    partial: board.partial,
    historyFrom: board.historyFrom,
    listed: board.rows.length,
    cat,
    markets: lists.markets,
    kpi: src.kpi,
    trend: src.trend,
    movers: lists.movers,
    priceRefs: board.priceRefs,
    quietSpan: board.quietSpan,
    surge: lists.surge,
    categories: src.categories,
    filterCats: src.filterCats,
    calendar: lists.calendar,
    ending: lists.ending,
    top: lists.top,
    flowWindowHours: board.flowWindowHours,
    flowMinUsd: board.flowMinUsd,
    flowHours: board.flowHours,
    smartAt: board.smartAt,
    sparkStart: board.sparkStart,
    sparkStep: board.sparkStep,
    sparkSlots: board.sparkSlots,
  };
}

/**
 * 异动榜一行的小走势:hour 以前 MOVER_PATH_HOURS 个整点小时的收盘价(bars 是这个市场那几个
 * 小时的小时线),最后再加现价一个点。价格是 ×10,000 的整数(同总表的迷你走势)。
 */
export function moverPath(
  bars: readonly { ts: number; c: number | null }[],
  hour: number,
  price: number | null,
): MiniPath | null {
  const first = hour - MOVER_PATH_HOURS * HOUR_SEC;
  const slots: (number | null)[] = new Array(MOVER_PATH_HOURS).fill(null);
  for (const b of bars) {
    const i = (b.ts - first) / HOUR_SEC;
    if (b.c != null && Number.isInteger(i) && i >= 0 && i < MOVER_PATH_HOURS) {
      slots[i] = b.c;
    }
  }
  return miniPath(slots, price == null ? null : Math.round(price * 10_000));
}

/**
 * 给榜上的市场补小走势(就地改 Mover)。一个市场读一次它近 24 根小时线,记在 src 上:
 * 六个时间窗的榜大多是同一批市场,换一个品类再排也不再读。
 */
function fillMoverPaths(
  db: DB,
  src: OverviewSource,
  movers: Overview["movers"],
): void {
  const hour = hourOf(src.nowSec);
  let byId: Map<string, BoardRow> | null = null;
  const bars = db.prepare(
    "SELECT ts, c FROM series_market_1h WHERE market_id = ? AND ts >= ? AND ts < ? ORDER BY ts",
  );
  for (const list of Object.values(movers)) {
    for (const m of list ?? []) {
      let path = src.moverPaths.get(m.conditionId);
      if (path === undefined) {
        byId ??= new Map(src.board.rows.map((r) => [r.conditionId, r]));
        const row = byId.get(m.conditionId);
        path =
          row?.marketId == null
            ? null
            : moverPath(
                bars.all(
                  row.marketId,
                  hour - MOVER_PATH_HOURS * HOUR_SEC,
                  hour,
                ) as { ts: number; c: number | null }[],
                hour,
                row.price,
              );
        src.moverPaths.set(m.conditionId, path);
      }
      m.path = path;
    }
  }
}

/** 首页仪表盘。nowSec 由调用方给,便于测试。 */
export function buildOverview(
  db: DB,
  nowSec: number,
  opts: OverviewOptions = {},
): Overview {
  return overviewFromSource(
    db,
    readOverviewSource(db, nowSec, opts),
    opts.cat ?? null,
  );
}
