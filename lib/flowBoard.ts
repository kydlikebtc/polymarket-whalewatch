import type { DB } from "./db";
import { DEFAULT_FLOW_BASIS, type FlowBasis } from "./flowBasisRules";
import {
  FLOW_BUCKET,
  FLOW_LARGE_USD,
  FLOW_MARKET_OTHER,
  FLOW_MARKET_SHORT,
  FLOW_MID_USD,
} from "./flowBuckets";
import type { FlowCatDaily } from "./flowCatDaily";
import { FLOW_PAGE_HOURLY_DAYS, FLOW_PAGE_STALE_SEC } from "./flowRules";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { readBoardSmart, type BoardSmart } from "./marketsBoard";
import { orderRuleOf } from "./orders/feedOrders";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import {
  DEFAULT_FILTER_MIN_USD,
  DEFAULT_FILTER_WINDOW,
  FILTER_WINDOW_HOURS,
  type FilterMinUsd,
  type FilterWindow,
} from "./siteFilterRules";

export { FLOW_PAGE_HOURLY_DAYS, FLOW_PAGE_STALE_SEC };

// 资金流向页(/flow,Coinglass 方向第三期 ⑧ G14、G15,2026-11-11)的读取层。零上游,全部读
// 资金流小时桶(lib/flowBuckets.ts):共识循环每 5 分钟抓的「近 6 小时、单笔 ≥ $2,000」那个
// 成交窗口,按 (小时, 市场, 档位) 存下来的买卖金额。三块:
//
//   - 全站(指标条、走势图):series_flow_hour 一小时一行的全站合计。单笔不小于最小金额
//     ($2,000 / $10,000 / $50,000,就是那三条线)的主动买入、卖出和笔数,外加聪明钱、新钱包
//     两层(这两层按单笔 ≥ $2,000 记,不分金额)。全站 = 所有市场,连不在快照字典里的小市场
//     和短周期涨跌盘都在。
//   - 市场(G14 资金流向、G15 多空比):这一轮行情快照里的成交前 1,000 名(短周期盘除外,
//     它们只有一个合计),一行一个:这一段里大单(单笔不小于最小金额)、聪明钱、新钱包三层
//     各自买、卖两个结果多少钱,外加最新一张聪明钱持仓快照里两边的人数和市值。
//   - 没列的:字典里有、但这一轮不在总表里的市场(掉出了前 1,000 名),不在字典里的小市场
//     合计,短周期涨跌盘合计。品类表和表底拿它们把全站补齐。
//
// 口径:
//   - 只算读全了的整点小时(series_flow_hour.through 到了整点 + 1 小时)。时间窗是到「最近
//     一个读全了的整点小时」为止往回 1、4、24、168 个小时(和鲸鱼排行页的大单面板一样);
//     没读全的小时不拿来冒充,也不当 0:分成本站开始记录以前的(before)和之后没读全的
//     (missing),页面写「≥」。
//   - 一个市场进快照字典之前,它的成交记在「字典外合计」里,分不出来:每一行带着自己覆盖
//     了几个小时(hours)。
//   - 买、卖是吃单一方做了什么(窗口只有吃单一方的成交)。买第一个结果、卖第二个结果算
//     流向第一个结果,反过来算流向第二个结果(和全市场总表的大单净流同一个口径)。
//   - 聪明钱、新钱包是叠在金额档上面的两层,同一笔成交也在金额档里:三层不能相加。
//   - 按合单(拆单聚合 S24,P22,只在 basis=order 时多给一块 order,别的一样不动):全站
//     大单那一层另按合单算一份。同一钱包、同一结果、同一方向的几笔并成一张,合计不小于
//     最小金额的合单算进来,整张归到首笔所在的小时(series_flow_hour 的 ord_* 列)。只有
//     全站合计和走势按合单;聪明钱、新钱包两层,市场表、品类表都还是按单笔(小时桶里只有
//     全站一行有合单列)。只算读全了、分过合单的整点小时;ord_* 是 NULL 的小时在「本站从
//     哪个小时起按合单分」以前的算 before,以后的算 missing。
//
// 时间窗和最小金额由调用方给(接口的 win、min 参数);品类、「只看自选」由页面在浏览器里筛
// (自选的市场 id 不上传)。只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和推送。

/** 一批成交的买入、卖出金额(整美元)和笔数。 */
export interface FlowSums {
  buy: number;
  sell: number;
  fills: number;
}

/** 三层:大单(单笔不小于最小金额)、聪明钱、新钱包。 */
export interface FlowLayers {
  whale: FlowSums;
  smart: FlowSums;
  fresh: FlowSums;
}

export interface FlowSiteWindow extends FlowLayers {
  /** 这个时间窗几个整点小时。 */
  hours: number;
  /** 其中读全了的。 */
  read: number;
  /** 本站开始记录以前的小时。 */
  before: number;
  /** 开始记录以后没读全的小时(引擎停过、成交窗口没盖住):有它们时数是下限。 */
  missing: number;
}

/**
 * 对齐到格子的一段全站读数:第 i 格是 t0 + i × step。read[i] 是这一格里读全了几个整点
 * 小时(按小时的那一份是 0 或 1);是 0 的格子别的数都是 0,画成断开,不是 0。
 */
export interface FlowSeries {
  t0: number;
  step: number;
  read: number[];
  whaleBuy: number[];
  whaleSell: number[];
  whaleFills: number[];
  smartBuy: number[];
  smartSell: number[];
  smartFills: number[];
  freshBuy: number[];
  freshSell: number[];
  freshFills: number[];
}

/**
 * 一层成交在一个市场里的四个金额(整美元)和笔数:[买第一个结果, 卖第一个结果,
 * 买第二个结果, 卖第二个结果, 笔数]。
 */
export type FlowQuad = [number, number, number, number, number];

export interface FlowMarketRow {
  conditionId: string;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的价格(行情快照最新一轮),0–1。 */
  price: number | null;
  /** 成交排名(行情快照最新一轮)。 */
  rank: number;
  negRisk: boolean;
  /** 这一段里这个市场自己的成交覆盖了几个读全了的整点小时;0 = 分不出来。 */
  hours: number;
  /** 三层各自的 FlowQuad;hours 是 0 时是 null。 */
  whale: FlowQuad | null;
  smart: FlowQuad | null;
  fresh: FlowQuad | null;
  /** 聪明钱持仓快照里两边的读数;快照旧过 3 小时或者还没有是 null。 */
  holdings: BoardSmart | null;
}

/** 没列的那几份:每一层的合计,和这一段里有成交的市场个数(合计行是 null)。 */
export interface FlowGroup extends FlowLayers {
  markets: number | null;
}

export interface FlowBoard {
  nowSec: number;
  windowHours: number;
  minUsd: number;
  /** 最近一个读全了的整点小时的结束时刻;null = 还没有读全的小时。 */
  end: number | null;
  /** end 离现在超过 FLOW_PAGE_STALE_SEC。 */
  stale: boolean;
  /** 本站最早的一个大单小时;null = 还没有。 */
  since: number | null;
  /** 时间窗里的全站合计;end 是 null 时是 null。 */
  site: FlowSiteWindow | null;
  /** 走势:end 往前 30 天一小时一格;全部历史按 UTC 日一格。end 是 null 时是 null。 */
  hourly: FlowSeries | null;
  daily: FlowSeries | null;
  /** 行情快照最新一轮的时刻;没有快照是 null。 */
  asOf: number | null;
  /** 聪明钱持仓快照的时刻;旧过 3 小时或者还没有是 null。 */
  smartAt: number | null;
  /** 这一段有成交、或者有聪明钱持仓的市场,按成交排名。 */
  markets: FlowMarketRow[];
  others: { unlisted: FlowGroup; outside: FlowGroup; short: FlowGroup };
  /** 按合单的全站大单:只在 basis=order 时有,不带 basis 的响应里没有这一项。 */
  order?: FlowOrderBlock;
}

/** 按合单的全站大单,时间窗的合计。fills 在这里是合单张数。 */
export interface FlowOrderSite {
  hours: number;
  read: number;
  /** 本站开始按合单分以前的小时。 */
  before: number;
  /** 开始按合单分以后没读全、没分的小时:有它们时数是下限。 */
  missing: number;
  whale: FlowSums;
}

/**
 * 按合单的大单走势:格子和按单笔的那一份(hourly、daily)对齐,t0、step、格数都一样;
 * read[i] 是这一格里读全了、分过合单的小时数。whaleFills 是合单张数。
 */
export type FlowOrderSeries = Pick<
  FlowSeries,
  "t0" | "step" | "read" | "whaleBuy" | "whaleSell" | "whaleFills"
>;

export interface FlowOrderBlock {
  /**
   * 合单的归并规则:合单引擎此刻的配置(页面的口径标签写间隔)。小时桶是按当时的配置切的,
   * 中途改过配置的话,更早的小时用的是旧的那一份。
   */
  rule: { gapSec: number; maxSpanSec: number };
  /** 本站从哪个小时起按合单分;null = 还没有。 */
  since: number | null;
  /** 时间窗的合计;end 是 null 时是 null。 */
  site: FlowOrderSite | null;
  hourly: FlowOrderSeries | null;
  daily: FlowOrderSeries | null;
}

/** /api/flow 的响应:资金流向页再加页尾按品类的每天净流(路由另缓存,lib/flowCatDaily.ts)。 */
export type FlowResponse = FlowBoard & { cats: FlowCatDaily | null };

export interface FlowBoardOptions {
  win?: FilterWindow;
  min?: FilterMinUsd;
  /** 默认按单笔;按合单时多给一块 order。 */
  basis?: FlowBasis;
}

const zeroSums = (): FlowSums => ({ buy: 0, sell: 0, fills: 0 });
const zeroLayers = (): FlowLayers => ({
  whale: zeroSums(),
  smart: zeroSums(),
  fresh: zeroSums(),
});

/** 单笔金额的下限落在哪一档起:$2,000 → 1,$10,000 → 2,$50,000 → 3。 */
const minBucketOf = (minUsd: number): number =>
  minUsd >= FLOW_LARGE_USD
    ? FLOW_BUCKET.large
    : minUsd >= FLOW_MID_USD
      ? FLOW_BUCKET.mid
      : FLOW_BUCKET.small;

/**
 * series_flow_hour 里单笔不小于 min 的那条线:笔数、金额、买入三列的列名。只从这三组里挑,
 * 拼进 SQL 是安全的。
 */
function lineColumns(min: number): {
  fills: string;
  usd: string;
  buy: string;
} {
  if (min >= FLOW_LARGE_USD) {
    return { fills: "fills_50k", usd: "usd_50k", buy: "buy_50k" };
  }
  if (min >= FLOW_MID_USD) {
    return { fills: "fills_10k", usd: "usd_10k", buy: "buy_10k" };
  }
  return { fills: "fills", usd: "usd", buy: "buy" };
}

/** 按合单的那条线:合计不小于 min 的合单的张数、金额、买入三列。同样只从这三组里挑。 */
function orderLineColumns(min: number): {
  fills: string;
  usd: string;
  buy: string;
} {
  if (min >= FLOW_LARGE_USD) {
    return { fills: "ord_n_50k", usd: "ord_usd_50k", buy: "ord_buy_50k" };
  }
  if (min >= FLOW_MID_USD) {
    return { fills: "ord_n_10k", usd: "ord_usd_10k", buy: "ord_buy_10k" };
  }
  return { fills: "ord_n", usd: "ord_usd", buy: "ord_buy" };
}

/** 全部历史按 UTC 日的那一份从哪一天起:本站最早的一个大单小时所在的那一天。 */
const dayFromOf = (since: number | null, end: number): number =>
  Math.floor((since ?? end) / DAY_SEC) * DAY_SEC;

/** 按小时的走势从哪个小时起:end 往前 30 天,本站开始记录以前的格子不给。 */
const hourlyFromOf = (since: number | null, end: number): number =>
  Math.max(
    end - FLOW_PAGE_HOURLY_DAYS * 24 * HOUR_SEC,
    Math.floor((since ?? end) / HOUR_SEC) * HOUR_SEC,
  );

/** 按 UTC 日的走势到哪一天为止(不含):最后一天只到 end。 */
const dayEndOf = (end: number): number =>
  Math.floor((end - 1) / DAY_SEC) * DAY_SEC + DAY_SEC;

interface HourDbRow {
  ts: number;
  through: number;
  fills: number | null;
  usd: number | null;
  buy: number | null;
  smart_fills: number | null;
  smart_usd: number | null;
  smart_buy: number | null;
  fresh_fills: number | null;
  fresh_usd: number | null;
  fresh_buy: number | null;
}

/** 金额减买入就是卖出;老的小时是逐行四舍五入再加的,可能差一两美元,不让它变成负数。 */
const sellOf = (usd: number, buy: number): number => Math.max(0, usd - buy);

/** 一小时三层的读数;没读全、或者这一小时没分买卖(NULL)是 null。 */
function layersOf(r: HourDbRow): FlowLayers | null {
  if (r.through < r.ts + HOUR_SEC) return null;
  if (
    r.fills == null ||
    r.usd == null ||
    r.buy == null ||
    r.smart_fills == null ||
    r.smart_usd == null ||
    r.smart_buy == null ||
    r.fresh_fills == null ||
    r.fresh_usd == null ||
    r.fresh_buy == null
  ) {
    return null;
  }
  return {
    whale: { buy: r.buy, sell: sellOf(r.usd, r.buy), fills: r.fills },
    smart: {
      buy: r.smart_buy,
      sell: sellOf(r.smart_usd, r.smart_buy),
      fills: r.smart_fills,
    },
    fresh: {
      buy: r.fresh_buy,
      sell: sellOf(r.fresh_usd, r.fresh_buy),
      fills: r.fresh_fills,
    },
  };
}

function addLayers(into: FlowLayers, l: FlowLayers): void {
  for (const k of ["whale", "smart", "fresh"] as const) {
    into[k].buy += l[k].buy;
    into[k].sell += l[k].sell;
    into[k].fills += l[k].fills;
  }
}

function emptySeries(t0: number, step: number, n: number): FlowSeries {
  const z = () => new Array<number>(n).fill(0);
  return {
    t0,
    step,
    read: z(),
    whaleBuy: z(),
    whaleSell: z(),
    whaleFills: z(),
    smartBuy: z(),
    smartSell: z(),
    smartFills: z(),
    freshBuy: z(),
    freshSell: z(),
    freshFills: z(),
  };
}

function addToSeries(s: FlowSeries, i: number, l: FlowLayers): void {
  s.read[i] += 1;
  s.whaleBuy[i] += l.whale.buy;
  s.whaleSell[i] += l.whale.sell;
  s.whaleFills[i] += l.whale.fills;
  s.smartBuy[i] += l.smart.buy;
  s.smartSell[i] += l.smart.sell;
  s.smartFills[i] += l.smart.fills;
  s.freshBuy[i] += l.fresh.buy;
  s.freshSell[i] += l.fresh.sell;
  s.freshFills[i] += l.fresh.fills;
}

/** 全站那一块:时间窗的合计和两份走势。 */
export function readFlowSite(
  db: DB,
  nowSec: number,
  opts: { windowHours: number; minUsd: number },
): Pick<FlowBoard, "end" | "stale" | "since" | "site" | "hourly" | "daily"> {
  const head = db
    .prepare(
      `SELECT ts FROM series_flow_hour WHERE through >= ts + ${HOUR_SEC}
        ORDER BY ts DESC LIMIT 1`,
    )
    .get() as { ts: number } | undefined;
  const since = (
    db.prepare("SELECT MIN(ts) AS t FROM series_flow_hour").get() as {
      t: number | null;
    }
  ).t;
  if (!head) {
    return {
      end: null,
      stale: false,
      since,
      site: null,
      hourly: null,
      daily: null,
    };
  }
  const end = head.ts + HOUR_SEC;
  const col = lineColumns(opts.minUsd);
  // 全部历史一次读出来(一小时一行,留 400 天也不到一万行),三份都从这一份里加。
  const dayFrom = dayFromOf(since, end);
  const byTs = new Map<number, FlowLayers>();
  for (const r of db
    .prepare(
      `SELECT ts, through, ${col.fills} AS fills, ${col.usd} AS usd, ${col.buy} AS buy,
              smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy
         FROM series_flow_hour WHERE ts >= ? AND ts < ?`,
    )
    .all(dayFrom, end) as HourDbRow[]) {
    const l = layersOf(r);
    if (l) byTs.set(r.ts, l);
  }

  // 时间窗。
  const winFrom = end - opts.windowHours * HOUR_SEC;
  const site: FlowSiteWindow = {
    hours: opts.windowHours,
    read: 0,
    before: 0,
    missing: 0,
    ...zeroLayers(),
  };
  for (let h = winFrom; h < end; h += HOUR_SEC) {
    const l = byTs.get(h);
    if (l) {
      site.read += 1;
      addLayers(site, l);
    } else if (since == null || h < since) site.before += 1;
    else site.missing += 1;
  }

  // 按小时的走势:end 往前 30 天,本站开始记录以前的格子不给。
  const hourlyFrom = hourlyFromOf(since, end);
  const hourly = emptySeries(
    hourlyFrom,
    HOUR_SEC,
    Math.max(0, (end - hourlyFrom) / HOUR_SEC),
  );
  // 全部历史按 UTC 日:每一天读全了几个小时、合计多少。最后一天只到 end。
  const dayEnd = dayEndOf(end);
  const daily = emptySeries(dayFrom, DAY_SEC, (dayEnd - dayFrom) / DAY_SEC);
  for (const [ts, l] of byTs) {
    if (ts >= hourlyFrom) addToSeries(hourly, (ts - hourlyFrom) / HOUR_SEC, l);
    addToSeries(daily, Math.floor((ts - dayFrom) / DAY_SEC), l);
  }

  return {
    end,
    stale: nowSec - end > FLOW_PAGE_STALE_SEC,
    since,
    site,
    hourly,
    daily,
  };
}

interface OrderHourDbRow {
  ts: number;
  through: number;
  n: number | null;
  usd: number | null;
  buy: number | null;
}

function emptyOrderSeries(
  t0: number,
  step: number,
  n: number,
): FlowOrderSeries {
  const z = () => new Array<number>(n).fill(0);
  return {
    t0,
    step,
    read: z(),
    whaleBuy: z(),
    whaleSell: z(),
    whaleFills: z(),
  };
}

function addToOrderSeries(s: FlowOrderSeries, i: number, w: FlowSums): void {
  s.read[i] += 1;
  s.whaleBuy[i] += w.buy;
  s.whaleSell[i] += w.sell;
  s.whaleFills[i] += w.fills;
}

/**
 * 按合单的全站大单。end、since 是按单笔那一份的(readFlowSite):走势的格子和它对齐,本站
 * 开始按合单分以前的格子 read 是 0。
 */
export function readFlowOrder(
  db: DB,
  opts: {
    end: number | null;
    since: number | null;
    windowHours: number;
    minUsd: number;
  },
): FlowOrderBlock {
  const rule = orderRuleOf(db);
  const orderSince = (
    db
      .prepare(
        "SELECT MIN(ts) AS t FROM series_flow_hour WHERE ord_n IS NOT NULL",
      )
      .get() as { t: number | null }
  ).t;
  const { end, since } = opts;
  if (end == null) {
    return {
      rule: { ...rule },
      since: orderSince,
      site: null,
      hourly: null,
      daily: null,
    };
  }
  const col = orderLineColumns(opts.minUsd);
  const dayFrom = dayFromOf(since, end);
  const byTs = new Map<number, FlowSums>();
  for (const r of db
    .prepare(
      `SELECT ts, through, ${col.fills} AS n, ${col.usd} AS usd, ${col.buy} AS buy
         FROM series_flow_hour WHERE ts >= ? AND ts < ?`,
    )
    .all(dayFrom, end) as OrderHourDbRow[]) {
    if (r.through < r.ts + HOUR_SEC) continue;
    if (r.n == null || r.usd == null || r.buy == null) continue;
    byTs.set(r.ts, { buy: r.buy, sell: sellOf(r.usd, r.buy), fills: r.n });
  }

  const winFrom = end - opts.windowHours * HOUR_SEC;
  const site: FlowOrderSite = {
    hours: opts.windowHours,
    read: 0,
    before: 0,
    missing: 0,
    whale: zeroSums(),
  };
  for (let h = winFrom; h < end; h += HOUR_SEC) {
    const w = byTs.get(h);
    if (w) {
      site.read += 1;
      site.whale.buy += w.buy;
      site.whale.sell += w.sell;
      site.whale.fills += w.fills;
    } else if (orderSince == null || h < orderSince) site.before += 1;
    else site.missing += 1;
  }

  const hourlyFrom = hourlyFromOf(since, end);
  const hourly = emptyOrderSeries(
    hourlyFrom,
    HOUR_SEC,
    Math.max(0, (end - hourlyFrom) / HOUR_SEC),
  );
  const daily = emptyOrderSeries(
    dayFrom,
    DAY_SEC,
    (dayEndOf(end) - dayFrom) / DAY_SEC,
  );
  for (const [ts, w] of byTs) {
    if (ts >= hourlyFrom) {
      addToOrderSeries(hourly, (ts - hourlyFrom) / HOUR_SEC, w);
    }
    addToOrderSeries(daily, Math.floor((ts - dayFrom) / DAY_SEC), w);
  }

  return { rule: { ...rule }, since: orderSince, site, hourly, daily };
}

interface LatestDbRow {
  condition_id: string;
  market_id: number;
  rank: number;
  slug: string | null;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  neg_risk: number;
  first_seen: number | null;
}

interface FlowDbRow {
  id: number;
  bucket: number;
  b0: number;
  s0: number;
  b1: number;
  s1: number;
  n: number;
}

const zeroQuad = (): FlowQuad => [0, 0, 0, 0, 0];

function addQuad(q: FlowQuad, r: FlowDbRow): void {
  q[0] += r.b0;
  q[1] += r.s0;
  q[2] += r.b1;
  q[3] += r.s1;
  q[4] += r.n;
}

const quadSums = (q: FlowQuad): FlowSums => ({
  buy: q[0] + q[2],
  sell: q[1] + q[3],
  fills: q[4],
});

interface MarketFlows {
  whale: FlowQuad;
  smart: FlowQuad;
  fresh: FlowQuad;
}

/** 市场那一块和没列的那几份。end 是最近一个读全了的整点小时的结束时刻。 */
export function readFlowMarkets(
  db: DB,
  nowSec: number,
  end: number | null,
  opts: { windowHours: number; minUsd: number },
): Pick<FlowBoard, "asOf" | "smartAt" | "markets" | "others"> {
  const others = {
    unlisted: { ...zeroLayers(), markets: 0 },
    outside: { ...zeroLayers(), markets: null },
    short: { ...zeroLayers(), markets: null },
  };
  const head = db
    .prepare("SELECT MAX(seen_at) AS at FROM market_latest")
    .get() as { at: number | null };
  const asOf = head.at ?? null;
  const smart = readBoardSmart(db, nowSec);

  // 窗口里读全了的整点小时,和每个市场、每一档的合计。
  const winFrom = end == null ? 0 : end - opts.windowHours * HOUR_SEC;
  const whole =
    end == null
      ? []
      : (
          db
            .prepare(
              `SELECT ts FROM series_flow_hour
                WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}
                ORDER BY ts`,
            )
            .all(winFrom, end) as { ts: number }[]
        ).map((r) => r.ts);
  const minBucket = minBucketOf(opts.minUsd);
  const flows = new Map<number, MarketFlows>();
  if (end != null && whole.length > 0) {
    const rows = db
      .prepare(
        `SELECT market_id AS id, bucket,
                SUM(buy0) AS b0, SUM(sell0) AS s0, SUM(buy1) AS b1, SUM(sell1) AS s1,
                SUM(n) AS n
           FROM series_flow_1h
          WHERE ts >= @from AND ts < @end
            AND ts IN (SELECT ts FROM series_flow_hour
                        WHERE ts >= @from AND ts < @end AND through >= ts + ${HOUR_SEC})
          GROUP BY market_id, bucket`,
      )
      .all({ from: winFrom, end }) as FlowDbRow[];
    for (const r of rows) {
      let f = flows.get(r.id);
      if (!f) {
        f = { whale: zeroQuad(), smart: zeroQuad(), fresh: zeroQuad() };
        flows.set(r.id, f);
      }
      if (r.bucket === FLOW_BUCKET.smart) addQuad(f.smart, r);
      else if (r.bucket === FLOW_BUCKET.fresh) addQuad(f.fresh, r);
      else if (r.bucket >= minBucket && r.bucket <= FLOW_BUCKET.large) {
        addQuad(f.whale, r);
      }
    }
  }

  const latest =
    asOf == null
      ? []
      : (db
          .prepare(
            `SELECT l.condition_id, l.market_id, l.rank, l.slug, l.title, l.event_slug,
                    l.event_title, l.category, l.subcategory, l.outcome0, l.outcome1,
                    l.price, l.neg_risk, m.first_seen
               FROM market_latest l
               LEFT JOIN series_market m ON m.id = l.market_id
              WHERE l.seen_at >= ? AND l.short_window = 0 AND l.market_id IS NOT NULL
              ORDER BY l.rank, l.condition_id`,
          )
          .all(asOf - LATEST_FRESH_SEC) as LatestDbRow[]);

  const listed = new Set<number>();
  const markets: FlowMarketRow[] = [];
  for (const r of latest) {
    listed.add(r.market_id);
    const since =
      r.first_seen == null
        ? null
        : Math.floor(r.first_seen / HOUR_SEC) * HOUR_SEC;
    const hours = since == null ? 0 : whole.filter((h) => h >= since).length;
    const f = flows.get(r.market_id);
    const holdings = smart
      ? (smart.byMarket.get(r.condition_id) ?? {
          w0: 0,
          usd0: 0,
          w1: 0,
          usd1: 0,
        })
      : null;
    const traded =
      f != null && (f.whale[4] > 0 || f.smart[4] > 0 || f.fresh[4] > 0);
    const held = holdings != null && holdings.w0 + holdings.w1 > 0;
    if (!traded && !held) continue;
    markets.push({
      conditionId: r.condition_id,
      slug: r.slug,
      title: r.title,
      eventSlug: r.event_slug,
      eventTitle: r.event_title,
      category: r.category,
      subcategory: r.subcategory,
      outcome0: r.outcome0,
      outcome1: r.outcome1,
      price: r.price == null ? null : Math.round(r.price * 1e4) / 1e4,
      rank: r.rank,
      negRisk: r.neg_risk === 1,
      hours,
      whale: hours > 0 ? (f?.whale ?? zeroQuad()) : null,
      smart: hours > 0 ? (f?.smart ?? zeroQuad()) : null,
      fresh: hours > 0 ? (f?.fresh ?? zeroQuad()) : null,
      holdings,
    });
  }

  for (const [id, f] of flows) {
    const group =
      id === FLOW_MARKET_OTHER
        ? others.outside
        : id === FLOW_MARKET_SHORT
          ? others.short
          : listed.has(id)
            ? null
            : others.unlisted;
    if (!group) continue;
    addLayers(group, {
      whale: quadSums(f.whale),
      smart: quadSums(f.smart),
      fresh: quadSums(f.fresh),
    });
    if (group.markets != null && f.whale[4] + f.smart[4] + f.fresh[4] > 0) {
      group.markets += 1;
    }
  }

  return { asOf, smartAt: smart?.at ?? null, markets, others };
}

/**
 * 资金流向页。时间窗、最小金额是全局筛选那几档,basis 是按单笔还是按合单;认不出来的回到
 * 默认(接口先验过参数)。
 */
export function readFlowBoard(
  db: DB,
  nowSec: number,
  opts: FlowBoardOptions = {},
): FlowBoard {
  const windowHours = FILTER_WINDOW_HOURS[opts.win ?? DEFAULT_FILTER_WINDOW];
  const minUsd: number = opts.min ?? DEFAULT_FILTER_MIN_USD;
  const basis = opts.basis ?? DEFAULT_FLOW_BASIS;
  const site = readFlowSite(db, nowSec, { windowHours, minUsd });
  return {
    nowSec,
    windowHours,
    minUsd,
    ...site,
    ...readFlowMarkets(db, nowSec, site.end, { windowHours, minUsd }),
    ...(basis === "order"
      ? {
          order: readFlowOrder(db, {
            end: site.end,
            since: site.since,
            windowHours,
            minUsd,
          }),
        }
      : {}),
  };
}
