import type { PoolStatus } from "./bigWinners";
import { scoreBand, type ScoreBand } from "./cardPublicView";
import { canonicalCategory } from "./categoryTaxonomy";
import {
  DATA_INTERVAL_SEC,
  historyWindow,
  type DataInterval,
} from "./dataApiRules";
import type { DB } from "./db";
import { FLOW_BUCKET, FLOW_FLOOR_USD, FLOW_HOUR_LINES } from "./flowBuckets";
import { buildMarketsBoard, type BoardRow } from "./marketsBoard";
import { PRICE_SCALE } from "./marketSnapshot";
import { BOARD_PERIODS, type BoardPeriod } from "./officialBoards";
import {
  DAY_SEC,
  dayOf,
  FIRST_HOUR_KEY,
  HOUR_SEC,
  hourOf,
  ROLLED_HOUR_KEY,
} from "./seriesRollup";
import { FILTER_CAT_OTHER } from "./siteFilterRules";
import { readWhalesBoard } from "./whalesBoard";

// 数据接口(Coinglass 方向第四期 G30,2026-11-12,docs/api-access.md §23)的读取层。
//
// 五样东西,全部读本地表,零上游:
//   - 总表:行情快照最新一轮的市场(lib/marketsBoard.ts,/markets 读的同一份),换成具名
//     字段;
//   - 市场历史:一个市场的日线、小时线(series_market_1d / _1h)或 5 分钟快照
//     (series_market_5m),每根带价格的开高低收、这一根里的成交、流动性、价差、未平仓量,
//     日线和小时线再带大单流向(series_flow_1h);
//   - 全站:全站未平仓量和 PUSD(series_global)、全站大单按金额分档(series_flow_hour);
//   - 品类:每个整点拍的分品类合计(series_cat_1h);
//   - 鲸鱼排行:/whales 读的同一份(lib/whalesBoard.ts),评分只给档位。
//
// 口径上要记住的几件事:
//   - 只给已经过完的一根。日线、小时线从小时线卷到的那一刻往前数(series_rolled_hour);
//     5 分钟快照到最近一轮写完了的为止(series_sweep);全站和品类到现在这一刻之前的最后
//     一个整点(或 UTC 0 点)。
//   - 「这一根里的成交」是累计成交和前一根相减。前一根没有(本站那会儿没拍到这个市场,
//     或者它就是第一根)是 null,不是 0:一段空档的量不能算到一根上。上游偶尔把累计成交
//     往回改一点,减出负数就记 0(和 /heatmap 同一条)。
//   - 大单流向只加读全了的小时(series_flow_hour.through 到了整点 + 1 小时),每一根写明
//     加了几个小时;一个都没有是 null。市场进字典(series_market.first_seen)之前那几个
//     小时,它的成交记在「字典外合计」里分不出来,不算。净流向朝第一个结果:买第一个、
//     卖第二个算流进,反过来算流出。
//   - 没有读数是 null,不是 0。
//
// 只是行情和研究读数:不写 alerts,不进战绩、评分、信号和推送。

// ---------------------------------------------------------------- 通用

const round = (v: number | null, digits: number): number | null => {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
/** 万分之一的整数 → 0–1 的价格(或价差)。 */
const unscale = (v: number | null): number | null =>
  v == null ? null : round(v / PRICE_SCALE, 4);

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

/** 品类的叫法:没有品类是 other(和站内筛选一样)。 */
const categoryKey = (category: string | null): string =>
  category == null || category === "" ? FILTER_CAT_OTHER : category;

/** 调用方给的品类和这一行的品类是不是一个(不分大小写;other = 没有品类)。 */
export function categoryMatches(
  category: string | null,
  want: string,
): boolean {
  return (
    categoryKey(category).toLowerCase() ===
    canonicalCategory(want).toLowerCase()
  );
}

/** 一段时间窗;本站还什么都没有时是 null。 */
export interface DataWindow {
  /** 第一根的起点(unix 秒,含)。 */
  from: number;
  /** 最后一根的终点(unix 秒,不含):这之前的每一根都已经过完了。 */
  to: number;
}

// ---------------------------------------------------------------- 总表

/** 总表一行:行情快照最新一轮里的一个市场。价格都是第一个结果的,0–1。 */
export interface DataMarketRow {
  conditionId: string;
  /** 这一轮里按 24h 成交排第几(1 起)。 */
  rank: number;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  /** 一级、二级品类;没有是 null。 */
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的价格(0–1)。 */
  price: number | null;
  spread: number | null;
  /** 5 分钟的价格差(0.042 = 涨了 4.2 个百分点):本站两轮快照相减。 */
  change5m: number | null;
  /** 30 分钟的价格差:本站两轮快照相减。 */
  change30m: number | null;
  /** 1 小时的价格差:gamma 给的。 */
  change1h: number | null;
  /** 4 小时的价格差:本站两轮快照相减。 */
  change4h: number | null;
  /** 24 小时的价格差:gamma 给的。 */
  change24h: number | null;
  /** 7 天的价格差:gamma 给的。 */
  change7d: number | null;
  /** 24 小时成交(美元,gamma 给的)。 */
  volume24h: number | null;
  /** 7 天成交(美元)。 */
  volume7d: number | null;
  /** 累计成交(美元)。 */
  volumeTotal: number | null;
  /** 流动性(美元)。 */
  liquidity: number | null;
  /** 这个市场的未平仓量(美元,成交前 500 名每小时读一次);读数超过 2.5 小时是 null。 */
  oi: number | null;
  oiAt: number | null;
  /** 未平仓量相对 1 小时前那一根小时线上的读数(0.12 = +12%);那一根没有读数是 null。 */
  oiChange1h: number | null;
  /** 相对 4 小时前,同上。 */
  oiChange4h: number | null;
  /** 相对 24 小时前,同上。 */
  oiChange24h: number | null;
  /** 所属事件的未平仓量(事件里所有市场合计,gamma 给的)。 */
  eventOi: number | null;
  /** 所属事件的 24h 成交。 */
  eventVolume24h: number | null;
  /**
   * 近 24 个整点小时里单笔 $2,000 以上的主动成交的净流向(美元,正 = 流向第一个结果)。
   * 只加读全了的小时;一个小时都没覆盖是 null。
   */
  whaleNet24h: number | null;
  /** 同一批成交的买卖合计(美元)。 */
  whaleGross24h: number | null;
  /** 同一批成交的笔数。 */
  whaleFills24h: number | null;
  /** 上面三个数覆盖了几个整点小时(最多 24)。 */
  whaleHours: number;
  /**
   * 最新一张聪明钱持仓快照里押第一个结果的池内钱包数;快照超过 3 小时没更新是 null。两边
   * 仓位差不多大的对冲钱包不算进任何一边。
   */
  smartWallets0: number | null;
  /** 这些钱包在第一个结果上的仓位市值(美元)。 */
  smartUsd0: number | null;
  /** 押第二个结果的池内钱包数。 */
  smartWallets1: number | null;
  /** 这些钱包在第二个结果上的仓位市值(美元)。 */
  smartUsd1: number | null;
  /** 截止时刻(unix 秒)。 */
  endTs: number | null;
  /** gamma 给的开始时刻(unix 秒)。 */
  startTs: number | null;
  /** 负风险盘(多选一事件里的一个结果)。 */
  negRisk: boolean;
  /** 5 分钟、15 分钟、整点涨跌这类短周期盘:本站不存它们的历史。 */
  shortWindow: boolean;
  /** UMA 结算进度(gamma 给的原样字符串)。 */
  umaStatus: string | null;
}

/** 5 分钟、30 分钟、4 小时的涨跌各是和哪一轮快照比的;那一轮没拍到是 null。 */
export interface DataPriceRefs {
  change5m: number | null;
  change30m: number | null;
  change4h: number | null;
}

export interface DataMarkets {
  /** 最新一轮快照的时刻;一轮都没有是 null。 */
  asOf: number | null;
  /** 最新一轮超过 20 分钟没更新(引擎停着或上游出问题)。 */
  stale: boolean;
  /** 最近一轮没读完,表里可能缺一截。 */
  partial: boolean;
  /** 小时线从哪个小时开始有(本站开始记录的时刻)。 */
  recordedSince: number | null;
  priceRefs: DataPriceRefs;
  /** 大单那几列看的是近几个整点小时、单笔多少美元起(24、2000)。 */
  whaleWindowHours: number;
  whaleMinUsd: number;
  /** 那几个整点小时里读全了几个。 */
  whaleHoursRead: number;
  /** 聪明钱持仓快照的时刻;没有或太旧是 null。 */
  smartAt: number | null;
  /** 符合品类的市场一共几个(limit 截之前)。 */
  total: number;
  rows: DataMarketRow[];
}

function toDataMarketRow(r: BoardRow): DataMarketRow {
  return {
    conditionId: r.conditionId,
    rank: r.rank,
    slug: r.slug,
    title: r.title,
    eventSlug: r.eventSlug,
    eventTitle: r.eventTitle,
    category: r.category,
    subcategory: r.subcategory,
    outcome0: r.outcome0,
    outcome1: r.outcome1,
    price: r.price,
    spread: r.spread,
    change5m: r.ch5m,
    change30m: r.ch30m,
    change1h: r.ch1h,
    change4h: r.ch4h,
    change24h: r.ch24h,
    change7d: r.ch7d,
    volume24h: r.vol24,
    volume7d: r.vol1w,
    volumeTotal: r.volTotal,
    liquidity: r.liq,
    oi: r.oi,
    oiAt: r.oiAt,
    oiChange1h: r.oiCh1h,
    oiChange4h: r.oiCh4h,
    oiChange24h: r.oiCh24h,
    eventOi: r.eventOi,
    eventVolume24h: r.eventVol24,
    whaleNet24h: r.flowNet,
    whaleGross24h: r.flowGross,
    whaleFills24h: r.flowN,
    whaleHours: r.flowHours,
    smartWallets0: r.smart?.w0 ?? null,
    smartUsd0: r.smart?.usd0 ?? null,
    smartWallets1: r.smart?.w1 ?? null,
    smartUsd1: r.smart?.usd1 ?? null,
    endTs: r.endTs,
    startTs: r.startTs,
    negRisk: r.negRisk,
    shortWindow: r.shortWindow,
    umaStatus: r.umaStatus,
  };
}

/** 整张总表(路由缓存它,再按品类和行数切)。 */
export function readDataBoard(db: DB, nowSec: number): DataMarkets {
  const board = buildMarketsBoard(db, nowSec, { spark: false });
  return {
    asOf: board.asOf,
    stale: board.stale,
    partial: board.partial,
    recordedSince: board.historyFrom,
    priceRefs: {
      change5m: board.priceRefs["5m"],
      change30m: board.priceRefs["30m"],
      change4h: board.priceRefs["4h"],
    },
    whaleWindowHours: board.flowWindowHours,
    whaleMinUsd: board.flowMinUsd,
    whaleHoursRead: board.flowHours,
    smartAt: board.smartAt,
    total: board.rows.length,
    rows: board.rows.map(toDataMarketRow),
  };
}

/** 按品类筛、按行数截。 */
export function sliceDataBoard(
  board: DataMarkets,
  opts: { category: string | null; limit: number },
): DataMarkets {
  const matched =
    opts.category == null
      ? board.rows
      : board.rows.filter((r) => categoryMatches(r.category, opts.category!));
  return {
    ...board,
    total: matched.length,
    rows: matched.slice(0, opts.limit),
  };
}

// ---------------------------------------------------------------- 大单流向

/** 一种成交的买卖(美元)和笔数;net 朝第一个结果。 */
export interface DataFlowSide {
  /** 主动买入第一个结果(美元)。 */
  buy0: number;
  /** 主动卖出第一个结果。 */
  sell0: number;
  /** 主动买入第二个结果。 */
  buy1: number;
  /** 主动卖出第二个结果。 */
  sell1: number;
  /** 笔数。 */
  fills: number;
  /** buy0 + sell1 − sell0 − buy1:正 = 钱流向第一个结果。 */
  net: number;
}

/** 一根里的大单流向(主动成交,吃单那一方)。 */
export interface DataBarFlow {
  /** 加了几个读全了的整点小时(小时线是 1,日线最多 24)。 */
  hours: number;
  /** 单笔 $2,000 以上的全部。 */
  whale: DataFlowSide;
  /** 其中聪明钱池里(不是做市商)的钱包。 */
  smart: DataFlowSide;
  /** 其中新钱包(第一笔活动距这笔成交不到 7 天)。 */
  fresh: DataFlowSide;
}

const zeroSide = (): DataFlowSide => ({
  buy0: 0,
  sell0: 0,
  buy1: 0,
  sell1: 0,
  fills: 0,
  net: 0,
});

interface FlowDbRow {
  bucket: number;
  buy0: number;
  sell0: number;
  buy1: number;
  sell1: number;
  n: number;
}

function addSide(side: DataFlowSide, r: FlowDbRow): void {
  side.buy0 += r.buy0;
  side.sell0 += r.sell0;
  side.buy1 += r.buy1;
  side.sell1 += r.sell1;
  side.fills += r.n;
  side.net += r.buy0 + r.sell1 - r.sell0 - r.buy1;
}

/** [from, to) 里读全了的整点小时。 */
function wholeFlowHours(db: DB, from: number, to: number): number[] {
  return (
    db
      .prepare(
        `SELECT ts FROM series_flow_hour
          WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}
          ORDER BY ts`,
      )
      .all(from, to) as { ts: number }[]
  ).map((r) => r.ts);
}

/**
 * 一个市场每一根的大单流向:桶的起点 → 流向。series_flow_1h 按 (ts, market_id, bucket)
 * 聚,所以一个小时一次主键前缀定位,不扫全部市场。
 */
function marketFlows(
  db: DB,
  marketId: number,
  firstSeen: number,
  window: DataWindow,
  step: number,
): Map<number, DataBarFlow> {
  const out = new Map<number, DataBarFlow>();
  const since = hourOf(firstSeen);
  const hours = wholeFlowHours(db, Math.max(window.from, since), window.to);
  const rows = db.prepare(
    `SELECT bucket, buy0, sell0, buy1, sell1, n FROM series_flow_1h
      WHERE ts = ? AND market_id = ?`,
  );
  for (const h of hours) {
    const bar = Math.floor(h / step) * step;
    let f = out.get(bar);
    if (!f) {
      f = { hours: 0, whale: zeroSide(), smart: zeroSide(), fresh: zeroSide() };
      out.set(bar, f);
    }
    f.hours += 1;
    for (const r of rows.all(h, marketId) as FlowDbRow[]) {
      if (r.bucket === FLOW_BUCKET.smart) addSide(f.smart, r);
      else if (r.bucket === FLOW_BUCKET.fresh) addSide(f.fresh, r);
      else if (r.bucket >= FLOW_BUCKET.small && r.bucket <= FLOW_BUCKET.large) {
        addSide(f.whale, r);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- 市场历史

/** 一根 K 线(5 分钟快照是一个读数,开高低收是同一个价)。价格是第一个结果的,0–1。 */
export interface DataMarketPoint {
  /** 这一根的起点(unix 秒,UTC)。 */
  ts: number;
  /** 这一根里第一个价格读数。 */
  open: number | null;
  /** 最高。 */
  high: number | null;
  /** 最低。 */
  low: number | null;
  /** 最后一个价格读数。 */
  close: number | null;
  /** 这一根里成交了多少美元:累计成交和前一根相减;没有前一根是 null。 */
  volume: number | null;
  /** 这一根结束时的累计成交(美元)。 */
  volumeTotal: number | null;
  /** 流动性(美元):这一根里最后一个读数。 */
  liquidity: number | null;
  /** 价差(0–1):这一根里最后一个读数。 */
  spread: number | null;
  /** 这个市场的未平仓量(美元,这一根里最后一次读数);5 分钟快照不带,是 null。 */
  oi: number | null;
  /** 这一根里有几个 5 分钟读数(小时线满的是 12,日线 288,5 分钟快照是 1)。 */
  readings: number;
  /** 大单流向(日线、小时线);一个读全了的小时都没有,或 5 分钟快照,是 null。 */
  flow: DataBarFlow | null;
}

export interface DataMarketHistory {
  /** 小写。 */
  conditionId: string;
  /** none = 本站没有这个市场的序列(从没进过行情快照的前 1,000,或者是短周期盘)/ ok。 */
  status: "ok" | "none";
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  outcome0: string | null;
  outcome1: string | null;
  endTs: number | null;
  /** 这个市场第一次进行情快照的时刻;status 为 none 时是 null。 */
  firstSeen: number | null;
  /** 这一次的时间窗;本站还没卷出过这种粒度是 null。 */
  window: DataWindow | null;
  /** 本站从什么时候开始有这种粒度(全站,不是这个市场);还没有是 null。 */
  recordedSince: number | null;
  /** 按 ts 升序;本站没拍到这个市场的那几根没有这一项。 */
  points: DataMarketPoint[];
}

interface BarDbRow {
  ts: number;
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  vol: number | null;
  liq: number | null;
  spread: number | null;
  oi: number | null;
  n: number;
}

/** 这种粒度最后一根过完的那一刻、本站从什么时候开始有。 */
function seriesThrough(
  db: DB,
  interval: DataInterval,
): { through: number | null; since: number | null } {
  if (interval === "5m") {
    const head = db.prepare("SELECT MAX(ts) AS t FROM series_sweep").get() as {
      t: number | null;
    };
    const first = db
      .prepare("SELECT MIN(ts) AS t FROM series_market_5m")
      .get() as { t: number | null };
    return { through: head.t, since: first.t };
  }
  const rolled = readInt(db, ROLLED_HOUR_KEY);
  const first = readInt(db, FIRST_HOUR_KEY);
  return {
    through: rolled == null ? null : rolled + HOUR_SEC,
    since: first == null ? null : interval === "1d" ? dayOf(first) : first,
  };
}

/** 一个市场的 5 分钟快照:每一格一次主键定位(表按 (ts, market_id) 聚)。 */
function readFiveMinute(
  db: DB,
  marketId: number,
  from: number,
  to: number,
): BarDbRow[] {
  const step = DATA_INTERVAL_SEC["5m"];
  const one = db.prepare(
    "SELECT price, spread, liq, vol FROM series_market_5m WHERE ts = ? AND market_id = ?",
  );
  const out: BarDbRow[] = [];
  for (let t = from; t < to; t += step) {
    const r = one.get(t, marketId) as
      | {
          price: number | null;
          spread: number | null;
          liq: number | null;
          vol: number | null;
        }
      | undefined;
    if (!r) continue;
    out.push({
      ts: t,
      o: r.price,
      h: r.price,
      l: r.price,
      c: r.price,
      vol: r.vol,
      liq: r.liq,
      spread: r.spread,
      oi: null,
      n: 1,
    });
  }
  return out;
}

export function readMarketHistory(
  db: DB,
  conditionId: string,
  opts: { interval: DataInterval; days: number },
): DataMarketHistory {
  const cid = conditionId.toLowerCase();
  const { through, since } = seriesThrough(db, opts.interval);
  const window = historyWindow(opts.interval, opts.days, through);
  const market = db
    .prepare(
      `SELECT id, slug, title, event_slug, outcome0, outcome1, end_ts, first_seen
         FROM series_market WHERE condition_id = ?`,
    )
    .get(cid) as
    | {
        id: number;
        slug: string | null;
        title: string | null;
        event_slug: string | null;
        outcome0: string | null;
        outcome1: string | null;
        end_ts: number | null;
        first_seen: number;
      }
    | undefined;
  const base: DataMarketHistory = {
    conditionId: cid,
    status: market ? "ok" : "none",
    title: market?.title ?? null,
    slug: market?.slug ?? null,
    eventSlug: market?.event_slug ?? null,
    outcome0: market?.outcome0 ?? null,
    outcome1: market?.outcome1 ?? null,
    endTs: market?.end_ts ?? null,
    firstSeen: market?.first_seen ?? null,
    window,
    recordedSince: since,
    points: [],
  };
  if (!market || !window) return base;

  const step = DATA_INTERVAL_SEC[opts.interval];
  // 多读前一根:第一根的成交要和它相减。
  const rows =
    opts.interval === "5m"
      ? readFiveMinute(db, market.id, window.from - step, window.to)
      : (db
          .prepare(
            `SELECT ts, o, h, l, c, vol, liq, spread, oi, n
               FROM ${opts.interval === "1d" ? "series_market_1d" : "series_market_1h"}
              WHERE market_id = ? AND ts >= ? AND ts < ? ORDER BY ts`,
          )
          .all(market.id, window.from - step, window.to) as BarDbRow[]);
  const byTs = new Map(rows.map((r) => [r.ts, r]));
  const flows =
    opts.interval === "5m"
      ? null
      : marketFlows(db, market.id, market.first_seen, window, step);

  base.points = rows
    .filter((r) => r.ts >= window.from)
    .map((r) => {
      const prev = byTs.get(r.ts - step);
      const volume =
        r.vol != null && prev?.vol != null
          ? Math.max(0, r.vol - prev.vol)
          : null;
      return {
        ts: r.ts,
        open: unscale(r.o),
        high: unscale(r.h),
        low: unscale(r.l),
        close: unscale(r.c),
        volume,
        volumeTotal: r.vol,
        liquidity: r.liq,
        spread: unscale(r.spread),
        oi: r.oi,
        readings: r.n,
        flow: flows?.get(r.ts) ?? null,
      };
    });
  return base;
}

// ---------------------------------------------------------------- 全站

/** 全站一条金额线:这一根里单笔不小于 minUsd 的主动成交。 */
export interface DataSiteLine {
  minUsd: number;
  /** 笔数、金额(美元);有一个小时没分出这条线(老读数)是 null。 */
  fills: number | null;
  usd: number | null;
  /** 其中主动买入的金额(卖出 = usd − buy);$100,000、$1,000,000 两条不记,是 null。 */
  buy: number | null;
}

/** 全站一层(聪明钱、新钱包)的单笔 $2,000 以上主动成交。 */
export interface DataSiteLayer {
  fills: number | null;
  usd: number | null;
  buy: number | null;
}

export interface DataSiteFlow {
  /** 加了几个读全了的整点小时。 */
  hours: number;
  /** $2,000、$10,000、$50,000、$100,000、$1,000,000 五条线(都是全站,不分市场)。 */
  lines: DataSiteLine[];
  smart: DataSiteLayer;
  fresh: DataSiteLayer;
}

export interface DataSitePoint {
  ts: number;
  /** 全站未平仓量、PUSD 总量(美元):这一根里最后一次读数(每 10 分钟读一次);没读到是 null。 */
  oi: number | null;
  pusd: number | null;
  /** 一个读全了的小时都没有是 null。 */
  flow: DataSiteFlow | null;
}

export interface DataSiteHistory {
  window: DataWindow;
  /** 本站从什么时候开始有全站读数、大单小时读数;还没有是 null。 */
  recordedSince: { oi: number | null; flow: number | null };
  /** 按 ts 升序;未平仓量和大单都没有的那几根没有这一项。 */
  points: DataSitePoint[];
}

interface FlowHourDbRow {
  ts: number;
  fills: number;
  usd: number;
  buy: number | null;
  fills_10k: number | null;
  usd_10k: number | null;
  buy_10k: number | null;
  fills_50k: number | null;
  usd_50k: number | null;
  buy_50k: number | null;
  fills_100k: number | null;
  usd_100k: number | null;
  fills_1m: number | null;
  usd_1m: number | null;
  smart_fills: number | null;
  smart_usd: number | null;
  smart_buy: number | null;
  fresh_fills: number | null;
  fresh_usd: number | null;
  fresh_buy: number | null;
}

/** 可空的累加:有一个是 null,合计就是 null(不知道,不是少算)。 */
class NullableSum {
  private v: number | null = 0;
  add(x: number | null): void {
    this.v = this.v == null || x == null ? null : this.v + x;
  }
  get value(): number | null {
    return this.v;
  }
}

interface SiteAcc {
  hours: number;
  lines: { fills: NullableSum; usd: NullableSum; buy: NullableSum | null }[];
  smart: { fills: NullableSum; usd: NullableSum; buy: NullableSum };
  fresh: { fills: NullableSum; usd: NullableSum; buy: NullableSum };
}

const SITE_LINE_USD = [FLOW_FLOOR_USD, ...FLOW_HOUR_LINES.map((l) => l.usd)];

function newSiteAcc(): SiteAcc {
  const sums = () => ({
    fills: new NullableSum(),
    usd: new NullableSum(),
    buy: new NullableSum(),
  });
  return {
    hours: 0,
    lines: SITE_LINE_USD.map((_, i) => ({
      fills: new NullableSum(),
      usd: new NullableSum(),
      // $100,000、$1,000,000 两条只记了笔数和金额。
      buy: i <= 2 ? new NullableSum() : null,
    })),
    smart: sums(),
    fresh: sums(),
  };
}

function addSiteHour(acc: SiteAcc, r: FlowHourDbRow): void {
  acc.hours += 1;
  const cols: [number | null, number | null, number | null][] = [
    [r.fills, r.usd, r.buy],
    [r.fills_10k, r.usd_10k, r.buy_10k],
    [r.fills_50k, r.usd_50k, r.buy_50k],
    [r.fills_100k, r.usd_100k, null],
    [r.fills_1m, r.usd_1m, null],
  ];
  cols.forEach(([fills, usd, buy], i) => {
    const line = acc.lines[i];
    line.fills.add(fills);
    line.usd.add(usd);
    line.buy?.add(buy);
  });
  acc.smart.fills.add(r.smart_fills);
  acc.smart.usd.add(r.smart_usd);
  acc.smart.buy.add(r.smart_buy);
  acc.fresh.fills.add(r.fresh_fills);
  acc.fresh.usd.add(r.fresh_usd);
  acc.fresh.buy.add(r.fresh_buy);
}

function siteFlowOf(acc: SiteAcc): DataSiteFlow {
  const layer = (l: SiteAcc["smart"]): DataSiteLayer => ({
    fills: l.fills.value,
    usd: l.usd.value,
    buy: l.buy.value,
  });
  return {
    hours: acc.hours,
    lines: acc.lines.map((l, i) => ({
      minUsd: SITE_LINE_USD[i],
      fills: l.fills.value,
      usd: l.usd.value,
      buy: l.buy?.value ?? null,
    })),
    smart: layer(acc.smart),
    fresh: layer(acc.fresh),
  };
}

/** 全站和品类:到现在这一刻之前最后一根过完的为止。 */
function clockWindow(
  interval: DataInterval,
  days: number,
  nowSec: number,
): DataWindow {
  // 现在这一刻算「卷到了」:historyWindow 取它之前的最后一个整点(或 UTC 0 点)。
  return historyWindow(interval, days, nowSec)!;
}

export function readSiteHistory(
  db: DB,
  opts: { interval: DataInterval; days: number; nowSec: number },
): DataSiteHistory {
  const window = clockWindow(opts.interval, opts.days, opts.nowSec);
  const step = DATA_INTERVAL_SEC[opts.interval];
  const points = new Map<
    number,
    { oi: number | null; pusd: number | null; acc: SiteAcc | null }
  >();
  const pointAt = (ts: number) => {
    let p = points.get(ts);
    if (!p) {
      p = { oi: null, pusd: null, acc: null };
      points.set(ts, p);
    }
    return p;
  };
  // series_global 每 10 分钟一行,按 ts 升序读:同一根里后读到的盖掉先读到的。
  for (const r of db
    .prepare(
      `SELECT ts, oi, pusd FROM series_global
        WHERE ts >= ? AND ts < ? ORDER BY ts`,
    )
    .all(window.from, window.to) as {
    ts: number;
    oi: number | null;
    pusd: number | null;
  }[]) {
    if (r.oi == null && r.pusd == null) continue;
    const p = pointAt(Math.floor(r.ts / step) * step);
    if (r.oi != null) p.oi = r.oi;
    if (r.pusd != null) p.pusd = r.pusd;
  }
  for (const r of db
    .prepare(
      `SELECT ts, fills, usd, buy, fills_10k, usd_10k, buy_10k, fills_50k, usd_50k,
              buy_50k, fills_100k, usd_100k, fills_1m, usd_1m, smart_fills, smart_usd,
              smart_buy, fresh_fills, fresh_usd, fresh_buy
         FROM series_flow_hour
        WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}
        ORDER BY ts`,
    )
    .all(window.from, window.to) as FlowHourDbRow[]) {
    const p = pointAt(Math.floor(r.ts / step) * step);
    p.acc ??= newSiteAcc();
    addSiteHour(p.acc, r);
  }
  const first = (sql: string) =>
    (db.prepare(sql).get() as { t: number | null }).t;
  return {
    window,
    recordedSince: {
      oi: first("SELECT MIN(ts) AS t FROM series_global"),
      flow: first("SELECT MIN(ts) AS t FROM series_flow_hour"),
    },
    points: [...points.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ts, p]) => ({
        ts,
        oi: p.oi,
        pusd: p.pusd,
        flow: p.acc ? siteFlowOf(p.acc) : null,
      })),
  };
}

// ---------------------------------------------------------------- 品类

/** 一个品类在某个整点拍下的合计(当时行情快照里的市场,二级品类加起来)。 */
export interface DataCategoryPoint {
  /** 这一根的起点。 */
  ts: number;
  /** 读的是哪个整点拍的那一张(日线是那一天最后一张)。 */
  at: number;
  markets: number;
  events: number;
  /** 24h 成交、流动性的合计(美元)。 */
  volume24h: number | null;
  liquidity: number | null;
  /** 事件未平仓量之和(同一个事件只算一次);一个都没有读数是 null。 */
  oi: number | null;
}

export interface DataCategorySeries {
  /** 品类名;没有品类的市场合在 other 里。 */
  category: string;
  points: DataCategoryPoint[];
}

export interface DataCategoryHistory {
  window: DataWindow;
  /** 本站从什么时候开始拍分品类合计;还没有是 null。 */
  recordedSince: number | null;
  /** 按最后一个点的 24h 成交从大到小。 */
  categories: DataCategorySeries[];
}

interface CatDbRow {
  ts: number;
  category: string;
  markets: number;
  events: number;
  vol24: number | null;
  liq: number | null;
  oi: number | null;
}

const addNullable = (a: number | null, b: number | null): number | null =>
  b == null ? a : (a ?? 0) + b;

export function readCategoryHistory(
  db: DB,
  opts: {
    interval: DataInterval;
    days: number;
    nowSec: number;
    category: string | null;
  },
): DataCategoryHistory {
  const window = clockWindow(opts.interval, opts.days, opts.nowSec);
  const step = DATA_INTERVAL_SEC[opts.interval];
  // 旧的原始标签(「Iran」)也认:归到一级品类再查。
  const want =
    opts.category == null ? null : canonicalCategory(opts.category);
  // 一个品类的这几张,SQL 里先按品类筛(不分大小写;other 是 '')。
  const catSql =
    want == null
      ? ""
      : want.toLowerCase() === FILTER_CAT_OTHER
        ? " AND category = ''"
        : " AND category = @cat COLLATE NOCASE";
  const cols = "ts, category, markets, events, vol24, liq, oi";
  let rows: CatDbRow[];
  if (opts.interval === "1h") {
    rows = db
      .prepare(
        `SELECT ${cols} FROM series_cat_1h
          WHERE ts >= @from AND ts < @to${catSql}`,
      )
      .all({ from: window.from, to: window.to, cat: want }) as CatDbRow[];
  } else {
    // 日线:每一天最后拍的那一张(表按 ts 聚,一天一次定位)。
    const last = db.prepare(
      "SELECT ts FROM series_cat_1h WHERE ts >= ? AND ts < ? ORDER BY ts DESC LIMIT 1",
    );
    const at = db.prepare(
      `SELECT ${cols} FROM series_cat_1h WHERE ts = @ts${catSql}`,
    );
    const firstTs = (
      db.prepare("SELECT MIN(ts) AS t FROM series_cat_1h").get() as {
        t: number | null;
      }
    ).t;
    rows = [];
    if (firstTs != null) {
      for (
        let d = Math.max(window.from, dayOf(firstTs));
        d < window.to;
        d += DAY_SEC
      ) {
        const hit = last.get(d, d + DAY_SEC) as { ts: number } | undefined;
        if (!hit) continue;
        rows.push(...(at.all({ ts: hit.ts, cat: want }) as CatDbRow[]));
      }
    }
  }

  const byCat = new Map<string, Map<number, DataCategoryPoint>>();
  for (const r of rows) {
    const key = categoryKey(r.category);
    let series = byCat.get(key);
    if (!series) {
      series = new Map();
      byCat.set(key, series);
    }
    const bar = Math.floor(r.ts / step) * step;
    let p = series.get(bar);
    if (!p) {
      p = {
        ts: bar,
        at: r.ts,
        markets: 0,
        events: 0,
        volume24h: null,
        liquidity: null,
        oi: null,
      };
      series.set(bar, p);
    }
    p.markets += r.markets;
    p.events += r.events;
    p.volume24h = addNullable(p.volume24h, r.vol24);
    p.liquidity = addNullable(p.liquidity, r.liq);
    p.oi = addNullable(p.oi, r.oi);
  }
  const first = db.prepare("SELECT MIN(ts) AS t FROM series_cat_1h").get() as {
    t: number | null;
  };
  const categories = [...byCat.entries()].map(([category, m]) => ({
    category,
    points: [...m.values()].sort((a, b) => a.ts - b.ts),
  }));
  const lastVol = (s: DataCategorySeries) =>
    s.points[s.points.length - 1]?.volume24h ?? -1;
  categories.sort(
    (a, b) => lastVol(b) - lastVol(a) || (a.category < b.category ? -1 : 1),
  );
  return { window, recordedSince: first.t, categories };
}

// ---------------------------------------------------------------- 鲸鱼排行

/** 一个钱包在四张官方盈利榜上的名次;不在那张榜上是 null。 */
export interface DataWhaleRanks {
  day: number | null;
  week: number | null;
  month: number | null;
  all: number | null;
}

/** 聪明钱池里的一个钱包。金额是美元;null = 不知道,不是 0。 */
export interface DataPoolWhale {
  /** 小写。 */
  address: string;
  name: string | null;
  isWhitelist: boolean;
  /** 本站评分的档位(high ≥ 80 / mid ≥ 60 / low);不给原始分(§14)。 */
  scoreBand: ScoreBand | null;
  pnl7d: number | null;
  pnl30d: number | null;
  /** 已实现盈亏(按成交价,未扣手续费)。 */
  netPnl: number | null;
  /** 全口径盈亏(含手续费、返佣、未结算的按市值)。 */
  economicPnl: number | null;
  winRate: number | null;
  roi: number | null;
  /** 已结算的市场数;没有战绩读数是 null。 */
  settled: number | null;
  isMarketMaker: boolean;
  /** 盈亏、胜率那一次读数的时刻;null = 用的是池子里存的。 */
  statsAt: number | null;
  /** 还开着的仓的现值合计;持仓快照里没有这个钱包是 null。 */
  exposure: number | null;
  /** false 时 exposure 是下限(只拿到了市值最大的 200 个仓)。 */
  exposureFull: boolean;
  positions: number;
  /** 现值最大的品类和它占的份额(0–1)。 */
  mainCategory: string | null;
  mainCategoryShare: number | null;
  /** 标签的键(whitelist、bot、src:…、ch:… —— 开放集)。 */
  tags: string[];
  ranks: DataWhaleRanks;
}

/** 官方盈利榜的一行。 */
export interface DataBoardWhale {
  rank: number;
  address: string;
  name: string | null;
  /** 这段时间的盈亏(美元)。 */
  pnl: number;
  /** 这段时间的成交,单位是份数,不是美元。 */
  volume: number | null;
  /** 本站怎么看这个钱包:whitelist / pool / candidate / none —— 开放集。 */
  status: PoolStatus;
  scoreBand: ScoreBand | null;
  isMarketMaker: boolean;
  /** 池内钱包才有。 */
  exposure: number | null;
  exposureFull: boolean;
  mainCategory: string | null;
}

export interface DataWhaleBoard {
  /** 这张榜读到的时刻;还没读到过是 null。 */
  readAt: number | null;
  /** 读到过,但超过 40 分钟没再读到。 */
  stale: boolean;
  rows: DataBoardWhale[];
}

export interface DataWhaleBoards {
  day: DataWhaleBoard;
  week: DataWhaleBoard;
  month: DataWhaleBoard;
  all: DataWhaleBoard;
}

export interface DataWhales {
  /** 池里一共几个钱包(limit 截之前)。 */
  poolTotal: number;
  /** 按评分从高到低,同分按已实现盈亏。 */
  pool: DataPoolWhale[];
  boards: DataWhaleBoards;
  /** 持仓快照的时刻;还没拍过是 null。 */
  holdingsAt: number | null;
  /** 持仓快照超过 3 小时没更新:敞口和主攻品类是旧的。 */
  holdingsStale: boolean;
  /** 官方榜那条循环最近一次读到榜的时刻。 */
  boardsOkAt: number | null;
}

export function readDataWhales(
  db: DB,
  nowSec: number,
  opts: { limit: number },
): DataWhales {
  const w = readWhalesBoard(db, nowSec);
  const rank = (
    ranks: Partial<Record<BoardPeriod, number>>,
    p: BoardPeriod,
  ): number | null => ranks[p] ?? null;
  const pool: DataPoolWhale[] = w.pool.slice(0, opts.limit).map((r) => ({
    address: r.address,
    name: r.name,
    isWhitelist: r.isWhitelist,
    scoreBand: scoreBand(r.score),
    pnl7d: r.pnl7d,
    pnl30d: r.pnl30d,
    netPnl: r.netPnl,
    economicPnl: r.economicPnl,
    winRate: r.winRate,
    roi: r.roi,
    settled: r.settled,
    isMarketMaker: r.isMarketMaker,
    statsAt: r.statsAt,
    exposure: r.exposure,
    exposureFull: r.exposureFull,
    positions: r.positions,
    mainCategory: r.mainCat,
    mainCategoryShare: r.mainCatShare,
    tags: r.tags.map((t) => t.key),
    ranks: {
      day: rank(r.ranks, "day"),
      week: rank(r.ranks, "week"),
      month: rank(r.ranks, "month"),
      all: rank(r.ranks, "all"),
    },
  }));
  const board = (p: BoardPeriod): DataWhaleBoard => ({
    readAt: w.boards[p].readAt,
    stale: w.boards[p].stale,
    rows: w.boards[p].rows.slice(0, opts.limit).map((r) => ({
      rank: r.rank,
      address: r.address,
      name: r.name,
      pnl: r.pnl,
      volume: r.volume,
      status: r.status,
      scoreBand: scoreBand(r.score),
      isMarketMaker: r.isMarketMaker,
      exposure: r.exposure,
      exposureFull: r.exposureFull,
      mainCategory: r.mainCat,
    })),
  });
  const boards = Object.fromEntries(
    BOARD_PERIODS.map((p) => [p, board(p)]),
  ) as unknown as DataWhaleBoards;
  return {
    poolTotal: w.pool.length,
    pool,
    boards,
    holdingsAt: w.holdingsAt,
    holdingsStale: w.holdingsStale,
    boardsOkAt: w.boardsOkAt,
  };
}
