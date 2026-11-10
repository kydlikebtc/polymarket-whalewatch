import type { DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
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
//   - 未平仓量:逐小时循环的最新一次读数(lib/seriesOi.ts),只有成交前 500 名有。读数
//     比 OI_FRESH_SEC 还旧(市场掉出了前 500,或者循环停了)就不给,不拿旧数冒充现在。
//     变化是和 1、4、24 小时前那一根小时线上的读数比;那一根没有读数就是 null。
//   - 大单净流:近 24 个整点小时里单笔 $2,000 以上的主动成交(lib/flowBuckets.ts 的
//     1–3 档)。净流按方向算:买第一个结果、卖第二个结果算流向第一个结果,反过来算流向
//     第二个;正数就是净流向价格列那一边。只加「读全了」的小时;市场进字典之前的小时
//     它的成交记在「字典外合计」里,分不出来,所以每一行带着自己覆盖了几个小时。
//   - 聪明钱:最新一张持仓快照里池内钱包在两边各有几个人、多少市值(lib/smartPositions.ts)。
//     快照旧了(超过 3 小时)整列不给。两边仓位差不多大的对冲钱包不算进任何一边。
//   - 迷你走势:小时线的收盘价,近 7 天,每 4 小时取一个点,最后补上现价。没有小时线的
//     格子是 null(画成断开),本站开始记录之前没有点。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。

/** 未平仓量读数比这还旧就不显示:每小时读一次,容得下漏掉一次。 */
export const BOARD_OI_FRESH_SEC = 9000;
/** 大单净流看最近多少个整点小时。 */
export const BOARD_FLOW_HOURS = 24;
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
  /** 价格差:1 小时、24 小时、7 天。 */
  ch1h: number | null;
  ch24h: number | null;
  ch7d: number | null;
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
  /** 上面三个数覆盖了几个整点小时(最多 BOARD_FLOW_HOURS)。 */
  flowHours: number;
  smart: BoardSmart | null;
  endTs: number | null;
  startTs: number | null;
  negRisk: boolean;
  shortWindow: boolean;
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
  /** 大单净流:近 BOARD_FLOW_HOURS 个整点小时里读全了几个。 */
  flowHours: number;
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
  uma_status: string | null;
  first_seen: number | null;
}

const LATEST_SQL = `
  SELECT l.condition_id, l.market_id, l.rank, l.seen_at, l.slug, l.title, l.event_slug,
         l.event_title, l.category, l.subcategory, l.outcome0, l.outcome1, l.price, l.spread,
         l.ch1h, l.ch24h, l.ch7d, l.vol24, l.vol1w, l.vol_total, l.liq, l.event_oi,
         l.event_vol24, l.oi, l.oi_at, l.end_ts, l.start_ts, l.neg_risk, l.short_window,
         l.uma_status, m.first_seen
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
  net: number;
  gross: number;
  n: number;
}

/**
 * 近 BOARD_FLOW_HOURS 个整点小时里读全了的那些小时,以及每个市场在每个小时里 1–3 档的
 * 合计。返回按小时升序的列表和 (市场 id → 小时 → 合计)。
 */
function readFlows(
  db: DB,
  nowSec: number,
): { hours: number[]; byMarket: Map<number, Map<number, FlowSum>> } {
  const end = hourOf(nowSec);
  const start = end - BOARD_FLOW_HOURS * HOUR_SEC;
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
              SUM(buy0 + sell1 - sell0 - buy1) AS net,
              SUM(buy0 + sell0 + buy1 + sell1) AS gross,
              SUM(n) AS n
         FROM series_flow_1h
        WHERE ts >= ? AND ts < ? AND market_id > 0 AND bucket IN (?, ?, ?)
        GROUP BY ts, market_id`,
    )
    .all(start, end, FLOW_BUCKET.small, FLOW_BUCKET.mid, FLOW_BUCKET.large) as {
    ts: number;
    market_id: number;
    net: number;
    gross: number;
    n: number;
  }[];
  for (const r of rows) {
    if (!whole.has(r.ts)) continue;
    let m = byMarket.get(r.market_id);
    if (!m) {
      m = new Map();
      byMarket.set(r.market_id, m);
    }
    m.set(r.ts, { net: r.net, gross: r.gross, n: r.n });
  }
  return { hours, byMarket };
}

/** 聪明钱:最新持仓快照按市场两边的人数和市值;快照没有或太旧返回 null。 */
function readSmart(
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
}

/** 全市场总表。nowSec 由调用方给,便于测试。 */
export function buildMarketsBoard(
  db: DB,
  nowSec: number,
  opts: BoardOptions = {},
): MarketsBoard {
  const withSpark = opts.spark !== false;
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
    flowHours: 0,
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

  const oiFloor = nowSec - BOARD_OI_FRESH_SEC;
  const oiCh = oiChanges(db, latest, oiFloor);
  const flows = readFlows(db, nowSec);
  const smart = readSmart(db, nowSec);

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
    if (r.market_id != null && r.first_seen != null) {
      const since = hourOf(r.first_seen);
      const mine = flows.byMarket.get(r.market_id);
      let net = 0;
      let gross = 0;
      let n = 0;
      for (const h of flows.hours) {
        if (h < since) continue;
        flowHours += 1;
        const f = mine?.get(h);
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
      umaStatus: r.uma_status,
      sparkFrom: 0,
      spark: null,
    };
  });
  // 行里的价格已经四舍五入到万分之一,乘回一万是同一个整数:线头落在价格列的那个数上。
  if (withSpark) fillSparks(db, rows, sparkStart);

  return {
    ...base,
    stale: nowSec - asOf > SNAPSHOT_STALE_AFTER_SEC,
    partial: lastSweep != null && lastSweep.complete === 0,
    flowHours: flows.hours.length,
    smartAt: smart?.at ?? null,
    rows,
  };
}
