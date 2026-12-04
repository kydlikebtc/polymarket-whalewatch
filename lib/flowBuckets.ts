import { readCachedAges } from "./cohortBirth";
import type { DB } from "./db";
import { orderRuleOf, type OrderRule } from "./orders/feedOrders";
import { sessionize } from "./orders/sessionize";
import { DAY_SEC, HOUR_SEC, hourOf } from "./seriesRollup";
import type { SmartTag } from "./smartWallets";
import { notionalUsd } from "./trades";
import type { Trade } from "./types";
import { parseSlug } from "./updown/slugs";

// 大单资金流的小时桶(Coinglass 方向第一期 ②,2026-11-10)。
//
// 共识循环每 5 分钟抓一次「近 6 小时、单笔 ≥ $2,000」的成交窗口,抓完就丢。这里是它
// 的第七个消费者:把窗口里的成交按 (小时, 市场, 档位) 汇总存下来,以后的资金流页、
// 分品类的小时网格、市场卡上的大单流向都读它。零新增上游。
//
// 档位(series_flow_1h.bucket):
//   1  单笔 $2,000 – $10,000
//   2  单笔 $10,000 – $50,000
//   3  单笔 ≥ $50,000
//   4  聪明钱的成交(在聪明钱池里、不是做市商的钱包)
//   5  新钱包的成交(第一笔活动距这笔成交不到 7 天;只认本地 wallet_age 缓存里已经
//      验证过的出生时刻,缓存没有的钱包不算)
// 1–3 把每一笔成交分到恰好一档,加起来就是这个市场这一小时的全部大单;4、5 是叠在
// 上面的两个子集,同一笔成交会同时出现在 1–3 的某一档里,不能和 1–3 相加。
//
// 每一行四个金额(整美元):buy0 / sell0 是第一个结果的买入、卖出,buy1 / sell1 是第二
// 个结果的。n 是笔数。行只在有成交时才有,所以这里的 0 是真的 0。窗口里只有吃单一方
// 的成交(抓的时候带 taker_only),所以买入、卖出说的都是主动成交的那一方做了什么。
//
// 市场用行情快照的字典 id(series_market.id)。两个保留的 id:
//   0   不在字典里的市场合计(没进过成交前 1,000 的小市场)
//   -1  短周期盘合计(5 分钟、15 分钟、整点涨跌盘;它们一天换一两千个,不进字典)
// 这样每小时的总额是全的,又不会把字典撑大。
//
// 怎么保证一小时只算一遍:不做增量,每一轮把「窗口完整覆盖、还没定稿」的小时整个
// 重算、整小时覆盖写(先删后插,一个事务)。当前这一小时每轮都重算;一小时过完之后
// 再等 10 分钟(晚到的成交)重算最后一次,记成定稿,之后不再碰。窗口没能盖住一个小时
// 的开头(成交太密、窗口被截短,或者引擎停了很久)就不写这一小时:缺了就是不知道,
// 不拿半小时的量冒充一小时。series_flow_hour 记着每个小时读到了哪一刻。
//
// series_flow_hour 每小时一行,除了这一小时 1–3 档的合计(fills、usd,就是单笔 ≥ $2,000
// 的全部),还记四条线:同一批成交里单笔不小于 $10,000、$50,000、$100,000、$1,000,000 的
// 笔数和金额(第三期 ⑥b,/whales 的大单金额分档和鲸鱼时段热力读它们)。这几条线是全站的,
// 不分市场;$100,000 和 $1,000,000 两条只有这里有。
//
// 第三期 ⑧(资金流向页)又加了两样,也是全站一小时一个数:
//   - 主动买入的金额:单笔 ≥ $2,000 的记在 buy,$10,000、$50,000 两条线记在 buy_10k、
//     buy_50k(全局筛选的三档最小金额)。卖出 = 那条线的金额 − 买入,不另存。
//   - 聪明钱、新钱包两层(4、5 档)的全站合计:smart_fills / smart_usd / smart_buy,
//     fresh_ 同理。
// 它们和逐市场的行是同一次重算写下的同一批成交,只是先加好了:全站走势图一次读几百个
// 小时,不用每次去加几十万行。
//
// 窗口是买、卖两边分开抓的。有一边整个没抓到(sideFailed)时这一轮什么都不写:只有
// 一边的窗口里另一边全是 0,那不是真的 0。上一轮写下的留着,下一轮再算。
//
// 「现在」用的是窗口开始抓的那一刻,不是这段代码跑到的时刻:共识循环里它排在好几个
// 消费者后面,中间可能隔了几十秒,而窗口只看得到开始抓之前的成交。
//
// 拆单聚合 S24(P22)又加了一组按合单分档的列(ord_*,见 FLOW_ORDER_COLUMNS),也是全站一小时
// 一个数,和逐笔的几列同一次重算、写在同一条语句里:
//   - 每一轮在整个窗口上按合单的规则现切一次(sessionize(),同一钱包、同一结果代币、同一方向,
//     间隔和最长时长读合单引擎的配置),不读 orders 表,所以没触发提醒的合单也分得进档。窗口
//     只看得到单笔 $2,000 以上的成交,合单的合计就是这些成交的和。
//   - 合单按首笔成交归到它开始的那个小时,金额全算在这个小时,后面几笔落在下一个小时也一样;
//     所以同一个小时里两种口径的总额不一定相等。定稿和逐笔列一样在整点后 600 秒:合单最长
//     600 秒(默认),到那时这个小时开始的合单都收完了。
//   - 窗口起点之前的成交看不到,起点之后一个最长时长以内开始的合单可能少算了开头:开始时刻
//     早于「窗口起点 + 最长时长」的小时,合单列写 NULL,逐笔列照常写。
//   - 上线之前的小时是 NULL。上线后第一轮把窗口完整覆盖、已经定稿的那几个小时补上合单列
//     (只更新这几列,原有的列和 updated_at 不动),更早的一直是 NULL。NULL 是「没按合单分过」,
//     不是 0。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。

export const FLOW_KEEP_DAYS = 400;
/** 窗口的单笔下限(美元):1 档从这里起。共识循环换了下限,档位的含义就变了,所以对一遍。 */
export const FLOW_FLOOR_USD = 2_000;
/** 一小时过完之后再等这么久才定稿:成交进上游的接口有延迟。 */
export const FLOW_SETTLE_SEC = 600;
/** 「新钱包」:第一笔活动距这笔成交不到这么多天(和同批出生检测同一条线)。 */
export const FLOW_NEW_WALLET_DAYS = 7;
/** 单笔金额分档的两条线(美元)。 */
export const FLOW_MID_USD = 10_000;
export const FLOW_LARGE_USD = 50_000;
/**
 * series_flow_hour 另外记的四条线(美元):这一小时全站单笔不小于它的笔数和金额,列名是
 * fills_<key> / usd_<key>。前两条和 2、3 档的下限是同一条线。
 */
export const FLOW_HOUR_LINES = [
  { usd: FLOW_MID_USD, key: "10k" },
  { usd: FLOW_LARGE_USD, key: "50k" },
  { usd: 100_000, key: "100k" },
  { usd: 1_000_000, key: "1m" },
] as const;

/**
 * series_flow_hour 里另记主动买入金额的线(第三期 ⑧):$2,000 那条是 buy 一列,这几条是
 * buy_<key>。和全局筛选的三档最小金额是同几条线。
 */
export const FLOW_HOUR_BUY_LINES = ["10k", "50k"] as const;
/** series_flow_hour 里另记全站合计的两层(第三期 ⑧):<层>_fills / _usd / _buy。 */
export const FLOW_HOUR_LAYERS = ["smart", "fresh"] as const;

/**
 * series_flow_hour 里按合单分档的列(拆单聚合 S24,P22),写入时就是这个顺序:
 *   - ord_n、ord_usd:这一小时开始的全部合单有几张、合计多少钱;
 *   - ord_n_<key>、ord_usd_<key>:其中合计不小于 FLOW_HOUR_LINES 那条线的;
 *   - ord_buy、ord_buy_<key>:其中买入合单的金额,线同 FLOW_HOUR_BUY_LINES。卖出 = 那条线的
 *     金额 − 买入,和逐笔列同一个办法。
 * NULL = 这个小时没按合单分过。lib/seriesSchema.ts 补列时用的单子写死了一份(那边不能 import
 * 这里),测试对着这一份。
 */
export const FLOW_ORDER_COLUMNS: readonly string[] = [
  "ord_n",
  "ord_usd",
  ...FLOW_HOUR_LINES.flatMap((l) => [`ord_n_${l.key}`, `ord_usd_${l.key}`]),
  "ord_buy",
  ...FLOW_HOUR_BUY_LINES.map((k) => `ord_buy_${k}`),
];

export const FLOW_BUCKET = {
  small: 1,
  mid: 2,
  large: 3,
  smart: 4,
  fresh: 5,
} as const;
export type FlowBucket = (typeof FLOW_BUCKET)[keyof typeof FLOW_BUCKET];

/** 不在字典里的市场合计。 */
export const FLOW_MARKET_OTHER = 0;
/** 短周期盘合计。 */
export const FLOW_MARKET_SHORT = -1;

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

/** 单笔金额 → 1 / 2 / 3 档。 */
export function sizeBucket(usd: number): 1 | 2 | 3 {
  if (usd >= FLOW_LARGE_USD) return FLOW_BUCKET.large;
  if (usd >= FLOW_MID_USD) return FLOW_BUCKET.mid;
  return FLOW_BUCKET.small;
}

export interface FlowCell {
  marketId: number;
  bucket: FlowBucket;
  buy0: number;
  sell0: number;
  buy1: number;
  sell1: number;
  n: number;
}

export interface FlowContext {
  /** 成交所在的市场 → 字典 id;不在字典里是 0,短周期盘是 -1。 */
  marketIdOf: (t: Trade) => number;
  /** 两个查钱包的函数,传进来的地址都是小写。 */
  isSmart: (wallet: string) => boolean;
  /** 钱包已验证的第一笔活动时刻(unix 秒);不知道是 undefined。 */
  firstTsOf: (wallet: string) => number | undefined;
}

/** 一小时里一批成交的合计:笔数、金额,其中主动买入的金额(美元)。 */
export interface FlowTotal {
  fills: number;
  usd: number;
  buy: number;
}

export interface HourFlows {
  cells: FlowCell[];
  /** 这一小时计入的成交笔数和金额(1–3 档合计,美元),以及其中主动买入的金额。 */
  fills: number;
  usd: number;
  buy: number;
  /** FLOW_HOUR_LINES 每一条线:单笔不小于它的笔数、金额和其中的买入,顺序同 FLOW_HOUR_LINES。 */
  lines: FlowTotal[];
  /** 聪明钱、新钱包两层(4、5 档)这一小时的全站合计。 */
  smart: FlowTotal;
  fresh: FlowTotal;
  /** 结果序号不是 0 / 1、或者金额不是正数,没计入的成交。 */
  skipped: number;
}

/**
 * 把 [hour, through) 里的成交汇总成一格一格的(市场 × 档位)。纯函数。
 * trades 不必排序,窗口之外的会被跳过。
 */
export function aggregateHourFlows(
  trades: Trade[],
  hour: number,
  through: number,
  ctx: FlowContext,
): HourFlows {
  const cells = new Map<string, FlowCell>();
  const out: HourFlows = {
    cells: [],
    fills: 0,
    usd: 0,
    buy: 0,
    lines: FLOW_HOUR_LINES.map(() => ({ fills: 0, usd: 0, buy: 0 })),
    smart: { fills: 0, usd: 0, buy: 0 },
    fresh: { fills: 0, usd: 0, buy: 0 },
    skipped: 0,
  };
  const tally = (tot: FlowTotal, usd: number, buy: boolean): void => {
    tot.fills++;
    tot.usd += usd;
    if (buy) tot.buy += usd;
  };
  const add = (
    marketId: number,
    bucket: FlowBucket,
    t: Trade,
    usd: number,
  ): void => {
    const key = `${marketId}:${bucket}`;
    let c = cells.get(key);
    if (!c) {
      c = { marketId, bucket, buy0: 0, sell0: 0, buy1: 0, sell1: 0, n: 0 };
      cells.set(key, c);
    }
    c.n++;
    if (t.outcomeIndex === 0) {
      if (t.side === "BUY") c.buy0 += usd;
      else c.sell0 += usd;
    } else if (t.side === "BUY") c.buy1 += usd;
    else c.sell1 += usd;
  };
  const newWithin = FLOW_NEW_WALLET_DAYS * DAY_SEC;
  for (const t of trades) {
    if (t.timestamp < hour || t.timestamp >= through) continue;
    const usd = notionalUsd(t);
    if (
      !Number.isFinite(usd) ||
      usd <= 0 ||
      (t.outcomeIndex !== 0 && t.outcomeIndex !== 1)
    ) {
      out.skipped++;
      continue;
    }
    const marketId = ctx.marketIdOf(t);
    const buy = t.side === "BUY";
    add(marketId, sizeBucket(usd), t, usd);
    out.fills++;
    out.usd += usd;
    if (buy) out.buy += usd;
    FLOW_HOUR_LINES.forEach((line, i) => {
      if (usd >= line.usd) tally(out.lines[i], usd, buy);
    });
    const wallet = t.proxyWallet.toLowerCase();
    if (ctx.isSmart(wallet)) {
      add(marketId, FLOW_BUCKET.smart, t, usd);
      tally(out.smart, usd, buy);
    }
    const firstTs = ctx.firstTsOf(wallet);
    if (
      firstTs != null &&
      t.timestamp >= firstTs &&
      t.timestamp - firstTs <= newWithin
    ) {
      add(marketId, FLOW_BUCKET.fresh, t, usd);
      tally(out.fresh, usd, buy);
    }
  }
  out.cells = [...cells.values()].sort(
    (a, b) => a.marketId - b.marketId || a.bucket - b.bucket,
  );
  return out;
}

/** 一批合单的合计:几张、合计金额(美元),其中买入合单的金额。 */
export interface OrderTotal {
  n: number;
  usd: number;
  buy: number;
}

/** 一个小时开始的合单:全部,以及合计不小于 FLOW_HOUR_LINES 每一条线的(顺序同 FLOW_HOUR_LINES)。 */
export interface OrderHourFlows {
  all: OrderTotal;
  lines: OrderTotal[];
}

const zeroOrderHour = (): OrderHourFlows => ({
  all: { n: 0, usd: 0, buy: 0 },
  lines: FLOW_HOUR_LINES.map(() => ({ n: 0, usd: 0, buy: 0 })),
});

/**
 * 按合单分档(P22):把窗口里 before 之前的成交按合单的规则切开(sessionize(),归并键是钱包、
 * 结果代币、方向),按首笔成交归到它开始的那个小时,一张合单的金额全算在这个小时。纯函数,
 * trades 不必排序。金额不是正数、结果序号不是 0 / 1 的成交不进合单(逐笔那边也跳过它们)。
 * 返回有合单开始的那些小时;没有的小时不在里面。
 */
export function orderHourFlows(
  trades: readonly Trade[],
  rule: OrderRule,
  before: number,
): Map<number, OrderHourFlows> {
  const fills: {
    wallet: string;
    asset: string;
    side: "BUY" | "SELL";
    ts: number;
    usd: number;
  }[] = [];
  for (const t of trades) {
    if (t.timestamp >= before) continue;
    const usd = notionalUsd(t);
    if (
      !Number.isFinite(usd) ||
      usd <= 0 ||
      (t.outcomeIndex !== 0 && t.outcomeIndex !== 1)
    ) {
      continue;
    }
    fills.push({
      wallet: t.proxyWallet,
      asset: t.asset,
      side: t.side,
      ts: t.timestamp,
      usd,
    });
  }
  const out = new Map<number, OrderHourFlows>();
  const tally = (tot: OrderTotal, usd: number, buy: boolean): void => {
    tot.n++;
    tot.usd += usd;
    if (buy) tot.buy += usd;
  };
  for (const s of sessionize(fills, rule)) {
    const hour = hourOf(s.firstTs);
    let h = out.get(hour);
    if (!h) {
      h = zeroOrderHour();
      out.set(hour, h);
    }
    const usd = s.fills.reduce((sum, f) => sum + f.usd, 0);
    const buy = s.fills[0].side === "BUY";
    tally(h.all, usd, buy);
    FLOW_HOUR_LINES.forEach((line, i) => {
      if (usd >= line.usd) tally(h.lines[i], usd, buy);
    });
  }
  return out;
}

/** 合单列一小时的值,顺序同 FLOW_ORDER_COLUMNS(整美元);null 是这个小时不按合单分。 */
function orderColumnValues(h: OrderHourFlows | null): (number | null)[] {
  if (h == null) return FLOW_ORDER_COLUMNS.map(() => null);
  return [
    h.all.n,
    Math.round(h.all.usd),
    ...h.lines.flatMap((l) => [l.n, Math.round(l.usd)]),
    Math.round(h.all.buy),
    ...FLOW_HOUR_BUY_LINES.map((k) =>
      Math.round(h.lines[FLOW_HOUR_LINES.findIndex((l) => l.key === k)].buy),
    ),
  ];
}

/** 成交 → 字典 id 的查法:先认短周期盘的 slug,再查总表和字典。一轮之内缓存。 */
export function marketResolver(db: DB): (t: Trade) => number {
  const latest = db.prepare(
    "SELECT market_id AS id, short_window AS short FROM market_latest WHERE condition_id = ?",
  );
  const dict = db.prepare(
    "SELECT id FROM series_market WHERE condition_id = ?",
  );
  const cache = new Map<string, number>();
  return (t) => {
    const cid = t.conditionId.toLowerCase();
    const hit = cache.get(cid);
    if (hit != null) return hit;
    let id: number;
    if (parseSlug(t.slug) || parseSlug(t.eventSlug)) {
      id = FLOW_MARKET_SHORT;
    } else {
      const row = latest.get(cid) as
        | { id: number | null; short: number }
        | undefined;
      if (row?.short === 1) id = FLOW_MARKET_SHORT;
      else if (row?.id != null) id = row.id;
      else {
        const d = dict.get(cid) as { id: number } | undefined;
        id = d?.id ?? FLOW_MARKET_OTHER;
      }
    }
    cache.set(cid, id);
    return id;
  };
}

export interface FlowRunDeps {
  db: DB;
  /** 共识循环这一轮抓到的窗口(单笔 ≥ $2,000)。 */
  trades: Trade[];
  /** 窗口完整覆盖的起点(unix 秒):窗口被截短时比要的起点晚。 */
  effectiveSinceSec: number;
  /** 买、卖有一边整个没抓到:这一轮不写。 */
  sideFailed: boolean;
  /** 窗口的单笔下限(美元),要和 FLOW_FLOOR_USD 一致。 */
  floorUsd: number;
  /** 窗口开始抓的那一刻(unix 秒):窗口只看得到这之前的成交。 */
  windowAtSec: number;
  /** 聪明钱池(地址 → 标签),和共识检测用同一份。 */
  smart: Map<string, SmartTag>;
  /** 两个小时之间让出事件循环;默认 setImmediate。 */
  pause?: () => Promise<void>;
}

export interface FlowRunResult {
  /** 这一轮重算了哪几个小时(开始时刻)。 */
  hours: number[];
  /** 其中这一轮定稿的。 */
  settled: number[];
  /** 写了多少行。 */
  rows: number;
  /** 这一轮重算的小时里计入的成交笔数。 */
  fills: number;
  pruned: number;
  /** 窗口缺了一边,这一轮什么都没写。 */
  skipped: boolean;
  /** 这一轮补上合单列的老小时(已经定稿的,开始时刻);没有就不带。 */
  orderFilled?: number[];
}

/**
 * 重算窗口完整覆盖、还没定稿的每一个小时,整小时覆盖写。每小时一个事务;一个小时写
 * 失败会抛出去(共识循环那边有自己的 try/catch),已经写完的小时留着,下一轮接着做。
 */
export async function runFlowBuckets(
  deps: FlowRunDeps,
): Promise<FlowRunResult> {
  const { db, trades, smart } = deps;
  if (deps.floorUsd !== FLOW_FLOOR_USD) {
    throw new Error(
      `flow buckets expect a ${FLOW_FLOOR_USD} USD window floor, got ${deps.floorUsd}`,
    );
  }
  const now = deps.windowAtSec;
  const pause = deps.pause ?? yieldToLoop;
  const curHour = hourOf(now);
  const result: FlowRunResult = {
    hours: [],
    settled: [],
    rows: 0,
    fills: 0,
    pruned: 0,
    skipped: deps.sideFailed,
  };
  if (deps.sideFailed) return result;
  // 窗口完整覆盖的第一个整点小时。
  const firstFull = Math.ceil(deps.effectiveSinceSec / HOUR_SEC) * HOUR_SEC;
  if (firstFull > curHour) return result;

  const written = new Map(
    (
      db
        .prepare(
          "SELECT ts, updated_at AS updatedAt, ord_n IS NULL AS ordNull FROM series_flow_hour WHERE ts >= ?",
        )
        .all(firstFull) as { ts: number; updatedAt: number; ordNull: number }[]
    ).map((r) => [r.ts, r]),
  );
  // 合单(P22):窗口起点之后一个最长时长以内开始的合单可能少算了开头,开始得比这更早的小时
  // 合单列写 NULL。
  const rule = orderRuleOf(db);
  const orderFrom = deps.effectiveSinceSec + rule.maxSpanSec;
  const todo: number[] = [];
  // 已经定稿、合单列还空着(上线之前写的,或者当时窗口没盖住)、这一轮的窗口又盖得住的小时:
  // 补上合单列。
  const fill: number[] = [];
  for (let h = firstFull; h <= curHour; h += HOUR_SEC) {
    const last = written.get(h);
    if (last != null && last.updatedAt >= h + HOUR_SEC + FLOW_SETTLE_SEC) {
      if (last.ordNull === 1 && h >= orderFrom) fill.push(h);
      continue;
    }
    todo.push(h);
  }
  if (todo.length === 0 && fill.length === 0) return result;

  // 钱包一律用小写去查:wallet_age 的键是小写,聪明钱池的查法和共识检测一样。
  const wallets = new Set<string>();
  for (const t of trades) {
    if (t.timestamp >= todo[0]) wallets.add(t.proxyWallet.toLowerCase());
  }
  const ages = readCachedAges(db, [...wallets]);
  const ctx: FlowContext = {
    marketIdOf: marketResolver(db),
    isSmart: (w) => {
      const tag = smart.get(w);
      return tag != null && !tag.isMarketMaker;
    },
    firstTsOf: (w) => ages[w],
  };

  const del = db.prepare("DELETE FROM series_flow_1h WHERE ts = ?");
  const ins = db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const lineCols = FLOW_HOUR_LINES.map(
    (l) => `fills_${l.key}, usd_${l.key}`,
  ).join(", ");
  const buyCols = FLOW_HOUR_BUY_LINES.map((k) => `buy_${k}`).join(", ");
  const layerCols = FLOW_HOUR_LAYERS.map(
    (l) => `${l}_fills, ${l}_usd, ${l}_buy`,
  ).join(", ");
  const ordCols = FLOW_ORDER_COLUMNS.join(", ");
  const extra =
    2 * FLOW_HOUR_LINES.length +
    1 +
    FLOW_HOUR_BUY_LINES.length +
    3 * FLOW_HOUR_LAYERS.length +
    FLOW_ORDER_COLUMNS.length;
  // 整行覆盖写:合单列也在这一条里,不在里面就会被冲成 NULL。
  const mark = db.prepare(
    `INSERT OR REPLACE INTO series_flow_hour
       (ts, through, fills, usd, updated_at, ${lineCols}, buy, ${buyCols}, ${layerCols}, ${ordCols})
     VALUES (?, ?, ?, ?, ?${", ?".repeat(extra)})`,
  );
  const buyLineAt = FLOW_HOUR_BUY_LINES.map((k) =>
    FLOW_HOUR_LINES.findIndex((l) => l.key === k),
  );
  const orders = orderHourFlows(trades, rule, now);
  const orderValues = (hour: number): (number | null)[] =>
    orderColumnValues(
      hour < orderFrom ? null : (orders.get(hour) ?? zeroOrderHour()),
    );
  const writeHour = db.transaction(
    (hour: number, through: number, flows: HourFlows) => {
      del.run(hour);
      for (const c of flows.cells) {
        ins.run(
          hour,
          c.marketId,
          c.bucket,
          Math.round(c.buy0),
          Math.round(c.sell0),
          Math.round(c.buy1),
          Math.round(c.sell1),
          c.n,
        );
      }
      mark.run(
        hour,
        through,
        flows.fills,
        Math.round(flows.usd),
        now,
        ...flows.lines.flatMap((l) => [l.fills, Math.round(l.usd)]),
        Math.round(flows.buy),
        ...buyLineAt.map((i) => Math.round(flows.lines[i].buy)),
        ...FLOW_HOUR_LAYERS.flatMap((l) => [
          flows[l].fills,
          Math.round(flows[l].usd),
          Math.round(flows[l].buy),
        ]),
        ...orderValues(hour),
      );
    },
  );

  for (const hour of todo) {
    const through = Math.min(now, hour + HOUR_SEC);
    const flows = aggregateHourFlows(trades, hour, through, ctx);
    writeHour(hour, through, flows);
    result.hours.push(hour);
    result.rows += flows.cells.length;
    result.fills += flows.fills;
    if (now >= hour + HOUR_SEC + FLOW_SETTLE_SEC) result.settled.push(hour);
    await pause();
  }

  // 补合单列:只更新这几列,原有的列和 updated_at 不动;别的进程先补了就不再写。
  if (fill.length > 0) {
    const fillOrder = db.prepare(
      `UPDATE series_flow_hour SET ${FLOW_ORDER_COLUMNS.map((c) => `${c} = ?`).join(", ")}
        WHERE ts = ? AND ord_n IS NULL`,
    );
    const filled: number[] = [];
    db.transaction(() => {
      for (const hour of fill) {
        if (fillOrder.run(...orderValues(hour), hour).changes > 0) {
          filled.push(hour);
        }
      }
    })();
    if (filled.length > 0) result.orderFilled = filled;
  }

  // 清理挂在定稿了一个小时的那一轮上(一小时一次):从表头删,一次最多一天的量。
  if (result.settled.length > 0) {
    result.pruned = pruneFlows(db, now);
  }
  return result;
}

/** 比 400 天还旧的行,从表头删,一次最多一天的量;series_flow_hour 跟着删。 */
export function pruneFlows(db: DB, nowSec: number): number {
  const cutoff = nowSec - FLOW_KEEP_DAYS * DAY_SEC;
  const oldest = (
    db.prepare("SELECT MIN(ts) AS t FROM series_flow_hour").get() as {
      t: number | null;
    }
  ).t;
  if (oldest == null || oldest >= cutoff) return 0;
  const upTo = Math.min(cutoff, oldest + DAY_SEC);
  const removed = db
    .prepare("DELETE FROM series_flow_1h WHERE ts < ?")
    .run(upTo).changes;
  db.prepare("DELETE FROM series_flow_hour WHERE ts < ?").run(upTo);
  return removed;
}

/**
 * 引擎日志里的一行;只在定稿了小时的那一轮打(一小时一行),别的轮次是 null。补了合单列的
 * 那一轮(上线后第一轮)也打一行。
 */
export function flowLogLine(r: FlowRunResult): string | null {
  const filled = r.orderFilled ?? [];
  if (r.settled.length === 0 && filled.length === 0) return null;
  const at = (h: number) => new Date(h * 1000).toISOString().slice(0, 13);
  const spanOf = (hs: number[]): string =>
    hs.length === 1
      ? `${at(hs[0])}h`
      : `${at(hs[0])}h … ${at(hs[hs.length - 1])}h`;
  const fillText =
    filled.length > 0 ? `order columns filled ${spanOf(filled)}` : "";
  if (r.settled.length === 0) return `[flow] ${fillText}`;
  return (
    `[flow] settled ${spanOf(r.settled)} · ${r.hours.length} hour(s) recomputed · ${r.rows} rows · ${r.fills} fills` +
    (r.pruned > 0 ? ` · pruned ${r.pruned}` : "") +
    (fillText ? ` · ${fillText}` : "")
  );
}
