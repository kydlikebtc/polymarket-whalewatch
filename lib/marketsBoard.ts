import type { DB } from "./db";
import {
  FLOW_BUCKET,
  FLOW_FLOOR_USD,
  FLOW_LARGE_USD,
  FLOW_MID_USD,
} from "./flowBuckets";
import { isSportsMarket } from "./gamePhase";
import { LATEST_FRESH_SEC, PRICE_SCALE } from "./marketSnapshot";
import {
  MOVER_LOOKBACK_SEC,
  MOVER_QUIET_MAX_LAG_SEC,
  MOVER_QUIET_MIN_HOURS,
  MOVER_REF_TOLERANCE_SEC,
  SNAPSHOT_WINDOWS,
  type SnapshotWindow,
} from "./overviewRules";
import { FIRST_HOUR_KEY, HOUR_SEC, hourOf } from "./seriesRollup";
import { SNAPSHOT_STALE_AFTER_SEC } from "./seriesStatus";
import {
  loadHoldingsAggregate,
  STALE_AFTER_SEC as HOLDINGS_STALE_SEC,
} from "./smartPositions";

// 全市场总表的读取层(Coinglass 方向第二期,2026-11-10)。
//
// `/markets`、首页仪表盘和以后的榜单、热力图、品类页都读这一份:行情快照里最新一轮的
// 市场(market_latest),每个市场旁边拼上本站自己攒的几样读数。全部读本地表,零上游,
// 访客刷新不会多打一次 Polymarket。路由把整份结果缓存半分钟。
//
// 每一列的口径:
//   - 价格、涨跌、成交、流动性、价差:行情快照那一轮 gamma 给的(lib/marketSnapshot.ts)。
//     价格是第一个结果的;涨跌是价格差(0.042 = 4.2 个百分点);上游没给的是 null。
//   - 5 分钟、30 分钟、4 小时的涨跌上游不给,是本站两轮快照的价格相减:最近一轮写完了的
//     快照(series_sweep 里有它的行,正在写的不算),减去那么久之前的那一轮。5 分钟和
//     30 分钟要正好那一轮,4 小时前后差两轮之内都算。参照的那一轮本站没拍到,这个窗口
//     整列是 null(priceRefs 里也是 null);那一轮里没有这个市场,这一行是 null。
//   - 未平仓量:逐小时循环的最新一次读数(lib/seriesOi.ts),只有成交前 500 名有。读数
//     比 OI_FRESH_SEC 还旧(市场掉出了前 500,或者循环停了)就不给,不拿旧数冒充现在。
//     变化是和 1、4、24 小时前那一根小时线上的读数比;那一根没有读数就是 null。
//   - 大单净流:近 24 个整点小时里单笔 $2,000 以上的主动成交(lib/flowBuckets.ts 的
//     1–3 档)。净流按方向算:买第一个结果、卖第二个结果算流向第一个结果,反过来算流向
//     第二个;正数就是净流向价格列那一边。只加「读全了」的小时;市场进字典之前的小时
//     它的成交记在「字典外合计」里,分不出来,所以每一行带着自己覆盖了几个小时。
//     看几个小时、单笔多少钱起,调用方可以换(全局筛选的时间窗和最小金额):1、4、24、
//     168 个整点小时,$2,000、$10,000、$50,000 起(就是那三档的线)。
//   - 「期间没有大单」(quiet1h、quiet24h):只按单笔 $2,000 以上的主动成交判断,不跟上面
//     那两个参数走。1 小时的看上一个整点小时起到大单读到的那一刻(比窗口宽,所以只会
//     少标不会错标);24 小时的再加上之前读全了的整点小时,要覆盖够 MOVER_QUIET_MIN_HOURS
//     个才下判断。大单每 5 分钟读一次:读到的那一刻比行情快照早了 MOVER_QUIET_MAX_LAG_SEC
//     以上就不下判断(快照之前那一段可能有还没读到的成交)。判断不了是 null。
//   - 聪明钱:最新一张持仓快照里池内钱包在两边各有几个人、多少市值(lib/smartPositions.ts)。
//     快照旧了(超过 3 小时)整列不给。两边仓位差不多大的对冲钱包不算进任何一边。
//   - 迷你走势:小时线的收盘价,近 7 天,每 4 小时取一个点,最后补上现价。没有小时线的
//     格子是 null(画成断开),本站开始记录之前没有点。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。

/** 未平仓量读数比这还旧就不显示:每小时读一次,容得下漏掉一次。 */
export const BOARD_OI_FRESH_SEC = 9000;
/** 大单净流默认看最近多少个整点小时;「近 24 小时没有大单」也按这么多个小时判断。 */
export const BOARD_FLOW_HOURS = 24;
/** 大单净流能看的几种小时数(全局筛选的 1h / 4h / 24h / 7 日)。 */
export const BOARD_FLOW_HOUR_CHOICES = [1, 4, 24, 168] as const;
/** 迷你走势:几天、每个点隔多久。 */
export const BOARD_SPARK_DAYS = 7;
export const BOARD_SPARK_STEP_SEC = 4 * HOUR_SEC;
/** 迷你走势的格数(不含最后补的现价)。 */
export const BOARD_SPARK_SLOTS =
  (BOARD_SPARK_DAYS * 24 * HOUR_SEC) / BOARD_SPARK_STEP_SEC;
/** 未平仓量的变化和几小时前比。 */
export const BOARD_OI_LOOKBACK_HOURS = [1, 4, 24] as const;

/** 聪明钱在一个市场两边的读数。 */
export interface BoardSmart {
  /** 第一个结果那边的池内钱包数和市值(美元)。 */
  w0: number;
  usd0: number;
  w1: number;
  usd1: number;
}

export interface BoardRow {
  conditionId: string;
  /** 行情快照字典里的 id;短周期盘没有(不存历史)。 */
  marketId: number | null;
  /** 这一轮里按 24h 成交排第几。 */
  rank: number;
  slug: string | null;
  title: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的价格,0–1。 */
  price: number | null;
  spread: number | null;
  /** 价格差:1 小时、24 小时、7 天(上游给的)。 */
  ch1h: number | null;
  ch24h: number | null;
  ch7d: number | null;
  /** 价格差:5 分钟、30 分钟、4 小时(本站两轮快照相减);那一轮里没有它是 null。 */
  ch5m: number | null;
  ch30m: number | null;
  ch4h: number | null;
  vol24: number | null;
  vol1w: number | null;
  volTotal: number | null;
  liq: number | null;
  /** 所属事件的未平仓量和 24h 成交(事件里所有市场合计,gamma 给的)。 */
  eventOi: number | null;
  eventVol24: number | null;
  /** 这个市场的未平仓量(美元);没有新鲜读数是 null。 */
  oi: number | null;
  oiAt: number | null;
  /** 未平仓量相对 1、4、24 小时前的变化(0.12 = +12%)。 */
  oiCh1h: number | null;
  oiCh4h: number | null;
  oiCh24h: number | null;
  /** 大单净流(美元,正 = 流向第一个结果)、买卖合计、笔数;一个小时都没覆盖是 null。 */
  flowNet: number | null;
  flowGross: number | null;
  flowN: number | null;
  /** 上面三个数覆盖了几个整点小时(最多是表头的 flowWindowHours)。 */
  flowHours: number;
  /**
   * 「期间没有大单」:近 1 小时、近 24 小时。true 没读到,false 有,null 判断不了。
   * 只按单笔 $2,000 以上的主动成交算,不跟表头的 flowWindowHours、flowMinUsd 走。
   */
  quiet1h: boolean | null;
  quiet24h: boolean | null;
  smart: BoardSmart | null;
  endTs: number | null;
  startTs: number | null;
  negRisk: boolean;
  shortWindow: boolean;
  /** 体育或电竞的市场(lib/gamePhase.ts 的 isSportsMarket):日历上它看开赛时刻。 */
  sports: boolean;
  umaStatus: string | null;
  /**
   * 迷你走势:价格 × 10,000 的整数,从第 sparkFrom 格起(前面的格子本站还没有记录),
   * 最后一个是现价。中间没有小时线的格子是 null。不足两个点就是 null。
   */
  sparkFrom: number;
  spark: (number | null)[] | null;
}

export interface MarketsBoard {
  nowSec: number;
  /** 表里最新一行是哪一刻见到的;一行都没有是 null。 */
  asOf: number | null;
  /** 最新一轮比 SNAPSHOT_STALE_AFTER_SEC 还旧:页面要说数据停在哪一刻。 */
  stale: boolean;
  /** 最近一轮没读完(上游超时或报错),表里可能缺一截。 */
  partial: boolean;
  /** 小时线从哪个小时开始有(本站开始记录的时刻);还没有是 null。 */
  historyFrom: number | null;
  /** 大单净流这一次看的是近几个整点小时、单笔多少美元起。 */
  flowWindowHours: number;
  flowMinUsd: number;
  /** 那几个整点小时里读全了几个。 */
  flowHours: number;
  /**
   * 5 分钟、30 分钟、4 小时的涨跌各是和哪一轮快照比的(那一轮的时刻)。那一轮本站没
   * 拍到、或者行情快照停了,是 null:这个窗口整列没有数。
   */
  priceRefs: Record<SnapshotWindow, number | null>;
  /**
   * 「近 1 小时没有大单」看的那一段:从上一个整点小时起,到大单读到的那一刻。判断不了
   * (大单的读数落后行情快照太多、上一个小时没读过、行情快照停了)是 null。
   */
  quietSpan: { since: number; through: number } | null;
  /** 聪明钱持仓快照的时刻;没有或太旧是 null(整列不给)。 */
  smartAt: number | null;
  /** 迷你走势第 0 格的起点、每格的秒数、一共几格(每行最后另补一个现价的点)。 */
  sparkStart: number;
  sparkStep: number;
  sparkSlots: number;
  rows: BoardRow[];
}

interface LatestDbRow {
  condition_id: string;
  market_id: number | null;
  rank: number;
  seen_at: number;
  slug: string | null;
  title: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
  spread: number | null;
  ch1h: number | null;
  ch24h: number | null;
  ch7d: number | null;
  vol24: number | null;
  vol1w: number | null;
  vol_total: number | null;
  liq: number | null;
  event_oi: number | null;
  event_vol24: number | null;
  oi: number | null;
  oi_at: number | null;
  end_ts: number | null;
  start_ts: number | null;
  neg_risk: number;
  short_window: number;
  fee_type: string | null;
  uma_status: string | null;
  first_seen: number | null;
}

const LATEST_SQL = `
  SELECT l.condition_id, l.market_id, l.rank, l.seen_at, l.slug, l.title, l.event_slug,
         l.event_title, l.category, l.subcategory, l.outcome0, l.outcome1, l.price, l.spread,
         l.ch1h, l.ch24h, l.ch7d, l.vol24, l.vol1w, l.vol_total, l.liq, l.event_oi,
         l.event_vol24, l.oi, l.oi_at, l.end_ts, l.start_ts, l.neg_risk, l.short_window,
         l.fee_type, l.uma_status, m.first_seen
    FROM market_latest l
    LEFT JOIN series_market m ON m.id = l.market_id
   WHERE l.seen_at >= ?
   ORDER BY l.rank, l.condition_id`;

function readInt(db: DB, key: string): number | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    | { value: string | null }
    | undefined;
  if (row?.value == null) return null;
  const n = Number(row.value);
  return Number.isInteger(n) ? n : null;
}

const round = (v: number | null, digits: number): number | null => {
  if (v == null) return null;
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

/** 小时线上的未平仓量:一个市场、几个小时,一次主键定位一根。 */
function oiChanges(
  db: DB,
  rows: LatestDbRow[],
  floorAt: number,
): Map<string, [number | null, number | null, number | null]> {
  const out = new Map<string, [number | null, number | null, number | null]>();
  const bar = db.prepare(
    "SELECT oi FROM series_market_1h WHERE market_id = ? AND ts = ?",
  );
  for (const r of rows) {
    if (r.market_id == null || r.oi == null || r.oi_at == null) continue;
    if (r.oi_at < floorAt) continue;
    const hour = hourOf(r.oi_at);
    const now = r.oi;
    const change = BOARD_OI_LOOKBACK_HOURS.map((h) => {
      const ref = bar.get(r.market_id, hour - h * HOUR_SEC) as
        | { oi: number | null }
        | undefined;
      if (ref?.oi == null || ref.oi <= 0) return null;
      return round((now - ref.oi) / ref.oi, 4);
    }) as [number | null, number | null, number | null];
    out.set(r.condition_id, change);
  }
  return out;
}

interface FlowSum {
  /** 单笔不小于所选那一档的成交:净流、买卖合计、笔数。 */
  net: number;
  gross: number;
  n: number;
  /** 1–3 档全部的笔数(「期间没有大单」看这个)。 */
  all: number;
}

/** 单笔金额的下限落在哪一档起:$2,000 → 1,$10,000 → 2,$50,000 → 3。 */
const minBucketOf = (minUsd: number): number =>
  minUsd >= FLOW_LARGE_USD
    ? FLOW_BUCKET.large
    : minUsd >= FLOW_MID_USD
      ? FLOW_BUCKET.mid
      : FLOW_BUCKET.small;

/**
 * 近 hoursBack 个整点小时里读全了的那些小时,以及每个市场在每个小时里的合计。返回按小时
 * 升序的列表和 (市场 id → 小时 → 合计)。
 */
function readFlows(
  db: DB,
  nowSec: number,
  hoursBack: number,
  minBucket: number,
): { hours: number[]; byMarket: Map<number, Map<number, FlowSum>> } {
  const end = hourOf(nowSec);
  const start = end - hoursBack * HOUR_SEC;
  const hours = (
    db
      .prepare(
        `SELECT ts FROM series_flow_hour
          WHERE ts >= ? AND ts < ? AND through >= ts + ${HOUR_SEC}
          ORDER BY ts`,
      )
      .all(start, end) as { ts: number }[]
  ).map((r) => r.ts);
  const byMarket = new Map<number, Map<number, FlowSum>>();
  if (hours.length === 0) return { hours, byMarket };
  const whole = new Set(hours);
  const rows = db
    .prepare(
      `SELECT ts, market_id,
              SUM(CASE WHEN bucket >= @min THEN buy0 + sell1 - sell0 - buy1 ELSE 0 END) AS net,
              SUM(CASE WHEN bucket >= @min THEN buy0 + sell0 + buy1 + sell1 ELSE 0 END) AS gross,
              SUM(CASE WHEN bucket >= @min THEN n ELSE 0 END) AS n,
              SUM(n) AS allN
         FROM series_flow_1h
        WHERE ts >= @start AND ts < @end AND market_id > 0
          AND bucket IN (@small, @mid, @large)
        GROUP BY ts, market_id`,
    )
    .all({
      min: minBucket,
      start,
      end,
      small: FLOW_BUCKET.small,
      mid: FLOW_BUCKET.mid,
      large: FLOW_BUCKET.large,
    }) as {
    ts: number;
    market_id: number;
    net: number;
    gross: number;
    n: number;
    allN: number;
  }[];
  for (const r of rows) {
    if (!whole.has(r.ts)) continue;
    let m = byMarket.get(r.market_id);
    if (!m) {
      m = new Map();
      byMarket.set(r.market_id, m);
    }
    m.set(r.ts, { net: r.net, gross: r.gross, n: r.n, all: r.allN });
  }
  return { hours, byMarket };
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

const NO_PRICE_REFS: Record<SnapshotWindow, number | null> = {
  "5m": null,
  "30m": null,
  "4h": null,
};

/**
 * 本站最近一轮写完的快照,和 5 分钟、30 分钟、4 小时前那一轮的价格差(市场 id → 价格差)。
 * refs 是每个窗口参照的那一轮的时刻;没拍到是 null。
 */
function readSnapshotChanges(
  db: DB,
  nowSec: number,
): {
  refs: Record<SnapshotWindow, number | null>;
  changes: Record<SnapshotWindow, Map<number, number> | null>;
} {
  const none = {
    refs: NO_PRICE_REFS,
    changes: { "5m": null, "30m": null, "4h": null },
  };
  // 一轮快照分几批写进表里,写完了才在 series_sweep 记一行:认这一行,不认表里最大的
  // 那个时刻(正在写的那一轮只有一部分市场)。
  const head = db.prepare("SELECT MAX(ts) AS ts FROM series_sweep").get() as {
    ts: number | null;
  };
  if (head.ts == null || nowSec - head.ts > SNAPSHOT_STALE_AFTER_SEC) {
    return none;
  }
  const headTs = head.ts;
  const slot = db.prepare(
    "SELECT market_id AS id, price FROM series_market_5m WHERE ts = ? AND price IS NOT NULL",
  );
  // 容差之内离目标最近的那一轮(有行的才算);同样近取早的那一轮。
  const nearest = db.prepare(
    `SELECT ts FROM series_market_5m
      WHERE ts >= ? AND ts <= ? AND price IS NOT NULL
      GROUP BY ts ORDER BY ABS(ts - ?), ts LIMIT 1`,
  );
  type Row = { id: number; price: number };
  const now = new Map((slot.all(headTs) as Row[]).map((r) => [r.id, r.price]));
  const refs: Record<SnapshotWindow, number | null> = { ...NO_PRICE_REFS };
  const changes: Record<SnapshotWindow, Map<number, number> | null> = {
    "5m": null,
    "30m": null,
    "4h": null,
  };
  for (const win of SNAPSHOT_WINDOWS) {
    const target = headTs - MOVER_LOOKBACK_SEC[win];
    const tol = MOVER_REF_TOLERANCE_SEC[win];
    const at =
      tol === 0
        ? target
        : (
            nearest.get(target - tol, target + tol, target) as
              | { ts: number }
              | undefined
          )?.ts;
    if (at == null) continue;
    const ref = slot.all(at) as Row[];
    if (ref.length === 0) continue;
    const out = new Map<number, number>();
    for (const r of ref) {
      const p = now.get(r.id);
      if (p != null) out.set(r.id, (p - r.price) / PRICE_SCALE);
    }
    refs[win] = at;
    changes[win] = out;
  }
  return { refs, changes };
}

/**
 * 最新一张聪明钱持仓快照里,每个市场两边的池内钱包数和市值(condition id → 读数)。快照
 * 旧过 3 小时或者还没有是 null。资金流向页(lib/flowBoard.ts)也读它。
 */
export function readBoardSmart(
  db: DB,
  nowSec: number,
): { at: number; byMarket: Map<string, BoardSmart> } | null {
  const agg = loadHoldingsAggregate(db);
  if (agg.snapshotAt == null) return null;
  if (nowSec - agg.snapshotAt > HOLDINGS_STALE_SEC) return null;
  const byMarket = new Map<string, BoardSmart>();
  for (const m of agg.markets) {
    const s: BoardSmart = { w0: 0, usd0: 0, w1: 0, usd1: 0 };
    for (const side of m.sides) {
      if (side.outcomeIndex === 0) {
        s.w0 = side.walletCount;
        s.usd0 = Math.round(side.valueUsd);
      } else {
        s.w1 = side.walletCount;
        s.usd1 = Math.round(side.valueUsd);
      }
    }
    byMarket.set(m.conditionId, s);
  }
  return { at: agg.snapshotAt, byMarket };
}

/**
 * 一个市场的迷你走势。bars 是这个市场近 7 天的小时线(升序);priceNow 是现价(0–1)。
 * 每格取落在格子里最后一根有收盘价的小时线。
 */
export function sparkOf(
  bars: { ts: number; c: number | null }[],
  sparkStart: number,
  priceNow: number | null,
): { from: number; points: (number | null)[] | null } {
  const slots: (number | null)[] = new Array(BOARD_SPARK_SLOTS).fill(null);
  for (const b of bars) {
    if (b.c == null) continue;
    const i = Math.floor((b.ts - sparkStart) / BOARD_SPARK_STEP_SEC);
    if (i < 0 || i >= BOARD_SPARK_SLOTS) continue;
    slots[i] = b.c;
  }
  const from = slots.findIndex((v) => v != null);
  if (from === -1) return { from: 0, points: null };
  const points = slots.slice(from);
  // 走势的最后一格可能正是现在这四个小时:现价另算一个点,让线头落在价格列的那个数上。
  if (priceNow != null) points.push(Math.round(priceNow * 10_000));
  const known = points.filter((v) => v != null).length;
  return known >= 2 ? { from, points } : { from: 0, points: null };
}

/**
 * 给一批行补上迷你走势(就地改)。总表给每一行都补;首页只给它列出来的那几十行补
 * (buildMarketsBoard 的 spark: false 再加这一步),省掉其余市场各一次范围扫描。
 * sparkStart 用同一次 buildMarketsBoard 返回的那个。
 */
export function fillSparks(db: DB, rows: BoardRow[], sparkStart: number): void {
  const bars = db.prepare(
    "SELECT ts, c FROM series_market_1h WHERE market_id = ? AND ts >= ? ORDER BY ts",
  );
  for (const r of rows) {
    if (r.marketId == null) continue;
    const s = sparkOf(
      bars.all(r.marketId, sparkStart) as { ts: number; c: number | null }[],
      sparkStart,
      r.price,
    );
    r.sparkFrom = s.from;
    r.spark = s.points;
  }
}

export interface BoardOptions {
  /** 不要迷你走势(只要榜单的调用方;首页自己用 fillSparks 给头几十行补)。 */
  spark?: boolean;
  /** 大单净流看最近几个整点小时(BOARD_FLOW_HOUR_CHOICES 里的一个);缺省 24。 */
  flowHours?: number;
  /** 大单净流只加单笔不小于这个数的成交($2,000、$10,000、$50,000);缺省 $2,000。 */
  flowMinUsd?: number;
}

/** 认不出来的小时数回到默认:读取层不替调用方猜,参数由接口先验过。 */
const flowHoursOf = (raw: number | undefined): number =>
  (BOARD_FLOW_HOUR_CHOICES as readonly number[]).includes(raw ?? NaN)
    ? (raw as number)
    : BOARD_FLOW_HOURS;

/** 全市场总表。nowSec 由调用方给,便于测试。 */
export function buildMarketsBoard(
  db: DB,
  nowSec: number,
  opts: BoardOptions = {},
): MarketsBoard {
  const withSpark = opts.spark !== false;
  const flowWindowHours = flowHoursOf(opts.flowHours);
  const minBucket = minBucketOf(opts.flowMinUsd ?? FLOW_FLOOR_USD);
  const flowMinUsd =
    minBucket === FLOW_BUCKET.large
      ? FLOW_LARGE_USD
      : minBucket === FLOW_BUCKET.mid
        ? FLOW_MID_USD
        : FLOW_FLOOR_USD;
  const head = db
    .prepare("SELECT MAX(seen_at) AS at FROM market_latest")
    .get() as { at: number | null };
  const asOf = head.at ?? null;
  const sparkEnd = hourOf(nowSec) + HOUR_SEC;
  const sparkStart = sparkEnd - BOARD_SPARK_SLOTS * BOARD_SPARK_STEP_SEC;
  const base: MarketsBoard = {
    nowSec,
    asOf,
    stale: false,
    partial: false,
    historyFrom: readInt(db, FIRST_HOUR_KEY),
    flowWindowHours,
    flowMinUsd,
    flowHours: 0,
    priceRefs: NO_PRICE_REFS,
    quietSpan: null,
    smartAt: null,
    sparkStart,
    sparkStep: BOARD_SPARK_STEP_SEC,
    sparkSlots: BOARD_SPARK_SLOTS,
    rows: [],
  };
  if (asOf == null) return base;

  const latest = db
    .prepare(LATEST_SQL)
    .all(asOf - LATEST_FRESH_SEC) as LatestDbRow[];
  const lastSweep = db
    .prepare("SELECT complete FROM series_sweep ORDER BY ts DESC LIMIT 1")
    .get() as { complete: number } | undefined;

  const stale = nowSec - asOf > SNAPSHOT_STALE_AFTER_SEC;
  const oiFloor = nowSec - BOARD_OI_FRESH_SEC;
  const oiCh = oiChanges(db, latest, oiFloor);
  // 一次读够两样要的小时:所选时间窗的净流,和「近 24 小时没有大单」看的那 24 个。
  const flows = readFlows(
    db,
    nowSec,
    Math.max(flowWindowHours, BOARD_FLOW_HOURS),
    minBucket,
  );
  const flowEnd = hourOf(nowSec);
  const flowFrom = flowEnd - flowWindowHours * HOUR_SEC;
  const dayFrom = flowEnd - BOARD_FLOW_HOURS * HOUR_SEC;
  // 行情快照停了:那之后的价格不知道,短窗口的涨跌和「期间没有大单」都不给。
  const snap = stale
    ? { refs: NO_PRICE_REFS, changes: { "5m": null, "30m": null, "4h": null } }
    : readSnapshotChanges(db, nowSec);
  const recent = stale ? null : readRecentFills(db, nowSec, asOf);
  const smart = readBoardSmart(db, nowSec);
  const snapChange = (
    win: SnapshotWindow,
    marketId: number | null,
  ): number | null =>
    marketId == null
      ? null
      : round(snap.changes[win]?.get(marketId) ?? null, 4);

  const rows: BoardRow[] = latest.map((r) => {
    const oiFresh = r.oi != null && r.oi_at != null && r.oi_at >= oiFloor;
    const [oiCh1h, oiCh4h, oiCh24h] = oiCh.get(r.condition_id) ?? [
      null,
      null,
      null,
    ];

    // 这个市场进字典那一小时起才分得出它自己的成交(见文件头)。
    let flowHours = 0;
    let flowNet: number | null = null;
    let flowGross: number | null = null;
    let flowN: number | null = null;
    // 近 24 个整点小时里覆盖了几个、读到几笔大单(全部三档):「期间没有大单」看它。
    let dayHours = 0;
    let dayFills = 0;
    if (r.market_id != null && r.first_seen != null) {
      const since = hourOf(r.first_seen);
      const mine = flows.byMarket.get(r.market_id);
      let net = 0;
      let gross = 0;
      let n = 0;
      for (const h of flows.hours) {
        if (h < since) continue;
        const f = mine?.get(h);
        if (h >= dayFrom) {
          dayHours += 1;
          if (f) dayFills += f.all;
        }
        if (h < flowFrom) continue;
        flowHours += 1;
        if (!f) continue;
        net += f.net;
        gross += f.gross;
        n += f.n;
      }
      if (flowHours > 0) {
        flowNet = net;
        flowGross = gross;
        flowN = n;
      }
    }
    /** 最近那一段里这个市场读到几笔大单;分不出来(判断不了、还没进字典)是 null。 */
    const recentFills =
      recent == null || r.market_id == null
        ? null
        : (recent.fills.get(r.market_id) ?? 0);
    // 市场进字典那一小时起才分得出它自己的成交:dayHours ≥ 1 说明它在一个读全了的整点
    // 小时开始之前就在字典里了。
    const quiet1h =
      recentFills == null || dayHours < 1 ? null : recentFills === 0;
    const quiet24h =
      dayFills > 0 || (recentFills ?? 0) > 0
        ? false
        : recentFills != null && dayHours >= MOVER_QUIET_MIN_HOURS
          ? true
          : null;

    return {
      conditionId: r.condition_id,
      marketId: r.market_id,
      rank: r.rank,
      slug: r.slug,
      title: r.title,
      eventSlug: r.event_slug,
      eventTitle: r.event_title,
      category: r.category,
      subcategory: r.subcategory,
      outcome0: r.outcome0,
      outcome1: r.outcome1,
      price: round(r.price, 4),
      spread: round(r.spread, 4),
      ch1h: round(r.ch1h, 4),
      ch24h: round(r.ch24h, 4),
      ch7d: round(r.ch7d, 4),
      ch5m: snapChange("5m", r.market_id),
      ch30m: snapChange("30m", r.market_id),
      ch4h: snapChange("4h", r.market_id),
      vol24: round(r.vol24, 0),
      vol1w: round(r.vol1w, 0),
      volTotal: round(r.vol_total, 0),
      liq: round(r.liq, 0),
      eventOi: round(r.event_oi, 0),
      eventVol24: round(r.event_vol24, 0),
      oi: oiFresh ? round(r.oi, 0) : null,
      oiAt: oiFresh ? r.oi_at : null,
      oiCh1h,
      oiCh4h,
      oiCh24h,
      flowNet,
      flowGross,
      flowN,
      flowHours,
      quiet1h,
      quiet24h,
      smart: smart
        ? (smart.byMarket.get(r.condition_id) ?? {
            w0: 0,
            usd0: 0,
            w1: 0,
            usd1: 0,
          })
        : null,
      endTs: r.end_ts,
      startTs: r.start_ts,
      negRisk: r.neg_risk === 1,
      shortWindow: r.short_window === 1,
      sports: isSportsMarket(r.category, r.subcategory, r.fee_type),
      umaStatus: r.uma_status,
      sparkFrom: 0,
      spark: null,
    };
  });
  // 行里的价格已经四舍五入到万分之一,乘回一万是同一个整数:线头落在价格列的那个数上。
  if (withSpark) fillSparks(db, rows, sparkStart);

  return {
    ...base,
    stale,
    partial: lastSweep != null && lastSweep.complete === 0,
    flowHours: flows.hours.filter((h) => h >= flowFrom).length,
    priceRefs: snap.refs,
    quietSpan: recent ? { since: recent.since, through: recent.through } : null,
    smartAt: smart?.at ?? null,
    rows,
  };
}
