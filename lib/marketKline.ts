import { ALERT_MARKET_EXPR, type DB } from "./db";
import { FLOW_BUCKET } from "./flowBuckets";
import {
  KLINE_BARS,
  KLINE_MARK_CAP,
  KLINE_FLOW_TIERS,
  KLINE_STEP_SEC,
  KLINE_UMA_PHASES,
  type KlineBar,
  type KlineFlow,
  type KlineInterval,
  type KlineUma,
  type KlineUmaPhase,
  type MarketKline,
} from "./marketKlineRules";
import {
  LATEST_FRESH_SEC,
  PRICE_SCALE,
  SWEEP_STEP_SEC,
  sweepSlot,
} from "./marketSnapshot";
import {
  alertToMarker,
  mergeOrderMarkers,
  NOT_AN_ORDER,
  type MarkerAlertRow,
  type ReplayMarker,
} from "./marketReplay";
import {
  DEFAULT_MARKER_MODE,
  MARKER_READ_FACTOR,
  type MarkerMode,
} from "./markerModeRules";
import { orderRuleOf, type OrderRule } from "./orders/feedOrders";
import { loadReplayOverlay } from "./replayOverlay";
import {
  aggregateHour,
  dayOf,
  HOUR_SEC,
  hourOf,
  ROLLED_HOUR_KEY,
  type SeriesPoint,
} from "./seriesRollup";

// 市场卡 01 复盘的「K 线」视图(图表化 V8,2026-11-13)的读取层。零上游,只读本地表:
//
//   - 蜡烛:5 分钟线是行情快照本身(series_market_5m,一根一个读数:开是上一根的收,
//     收是这一次的价,最高最低就是这两个数);小时线是卷好的 series_market_1h,日线是
//     series_market_1d(UTC 0 点分日)。还没卷进小时线的那一两个小时(现在这一小时,卷线
//     落后时多一个)从 5 分钟快照现卷,日线把它们并进当天那一根。所以最后一根是到最新一轮
//     快照为止的。最高最低只在快照里取:两次快照之间的尖刺看不到。
//   - 成交:累计成交和前一根相减(前一根多读一根);前一根没拍到是 null,不是 0。上游把累计
//     成交往回改了一点,减出负数记 0。
//   - 大单流向:series_flow_1h 的 1–3 档(单笔 $2k–10k、$10k–50k、≥ $50k),每一档分流入
//     (买第一个结果、卖第二个)和流出;一根里加了哪几个小时、读全了几个(series_flow_hour 的
//     through 到了整点 + 1 小时)都写明。市场进字典之前的小时分不出来,不算;5 分钟线没有
//     (按小时汇总的)。
//   - 未平仓量:小时线里的 oi(每小时一个读数,只读成交前 500 的市场);日线一天取最后一个。
//     负风险盘的读数跟着价格动,页面照画、不给读法。
//   - 本站告警:alerts 按市场的表达式索引(idx_alerts_market)读,换成复盘的标记
//     (lib/marketReplay.ts 的 alertToMarker:价格换到第一个结果那一侧);拆单累计过档
//     (accum_alerts,按写入时刻的索引读)也换成标记,价格是过档那一刻那一边的价。两样
//     合起来最新的 KLINE_MARK_CAP 条。按合单画时(markers=order,拆单聚合 S19)大额和聪明钱的告警
//     一张合单一个标记(lib/marketReplay.ts 的 mergeOrderMarkers):告警读到上限的 10 倍,先归并,
//     再和拆单累计合起来截断到同样的上限。
//   - UMA 结算进度:settlement_changes(按市场的索引),只有持仓榜前列的市场有;时刻是
//     本站查到的那一轮。
//   - 复盘的三条叠层(分歧轨迹、聪明钱持仓、每天一读的未平仓量):lib/replayOverlay.ts,
//     和价格曲线那边同一份。不在前 500 的市场,未平仓量就用每天那一读。
//
// 时间窗:最后一根是最后一次快照所在的那一根(还在快照里的市场就是最新一轮),往前
// KLINE_BARS 根;市场进字典之前的那几根不给。
//
// 只是展示和研究读数:不写任何表,不进 alerts、战绩、评分、信号总线和推送。

interface RawBar {
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  vol: number | null;
  n: number;
}

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
/** 万分之一的整数 → 0–1 的价格。 */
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

/** [from, to) 里这个市场的 5 分钟快照:每一格一次主键定位(表按 (ts, market_id) 聚)。 */
function readFiveMinute(
  db: DB,
  marketId: number,
  from: number,
  to: number,
): SeriesPoint[] {
  const one = db.prepare(
    "SELECT price, vol FROM series_market_5m WHERE ts = ? AND market_id = ?",
  );
  const out: SeriesPoint[] = [];
  for (let t = from; t < to; t += SWEEP_STEP_SEC) {
    const r = one.get(t, marketId) as
      | { price: number | null; vol: number | null }
      | undefined;
    if (r)
      out.push({
        ts: t,
        id: marketId,
        price: r.price,
        spread: null,
        liq: null,
        vol: r.vol,
      });
  }
  return out;
}

/** 5 分钟线:一根一个读数,开是上一根的收。 */
function fiveMinuteBars(
  db: DB,
  marketId: number,
  from: number,
  to: number,
): Map<number, RawBar> {
  const out = new Map<number, RawBar>();
  let prev: SeriesPoint | null = null;
  for (const p of readFiveMinute(db, marketId, from, to)) {
    const before: number | null =
      prev && prev.ts === p.ts - SWEEP_STEP_SEC ? prev.price : null;
    const o = before ?? p.price;
    out.set(p.ts, {
      o,
      h: o == null || p.price == null ? p.price : Math.max(o, p.price),
      l: o == null || p.price == null ? p.price : Math.min(o, p.price),
      c: p.price,
      vol: p.vol,
      n: 1,
    });
    prev = p;
  }
  return out;
}

/**
 * 还没卷进小时线的整点小时 [from, to):从 5 分钟快照现卷(和卷线同一个函数)。一个快照都
 * 没有的小时不给。
 */
function liveHours(
  db: DB,
  marketId: number,
  from: number,
  to: number,
): Map<number, RawBar> {
  const out = new Map<number, RawBar>();
  for (let h = from; h < to; h += HOUR_SEC) {
    const bar = aggregateHour(
      readFiveMinute(db, marketId, h, h + HOUR_SEC),
    ).get(marketId);
    if (bar) out.set(h, bar);
  }
  return out;
}

const emptyBar = (): RawBar => ({
  o: null,
  h: null,
  l: null,
  c: null,
  vol: null,
  n: 0,
});

/** 把一根(按时间在后的)并进另一根:和卷日线同一个规矩。 */
function mergeInto(acc: RawBar, x: RawBar): void {
  acc.n += x.n;
  if (x.o != null && acc.o == null) acc.o = x.o;
  if (x.h != null) acc.h = acc.h == null ? x.h : Math.max(acc.h, x.h);
  if (x.l != null) acc.l = acc.l == null ? x.l : Math.min(acc.l, x.l);
  if (x.c != null) acc.c = x.c;
  if (x.vol != null) acc.vol = x.vol;
}

/** 小时线或日线:卷好的那一段读表,卷线之后的小时现卷。 */
function rolledBars(
  db: DB,
  marketId: number,
  interval: "1h" | "1d",
  from: number,
  to: number,
  asOf: number,
): Map<number, RawBar> {
  const table = interval === "1d" ? "series_market_1d" : "series_market_1h";
  const rows = db
    .prepare(
      `SELECT ts, o, h, l, c, vol, n FROM ${table}
        WHERE market_id = ? AND ts >= ? AND ts < ? ORDER BY ts`,
    )
    .all(marketId, from, to) as (RawBar & { ts: number })[];
  const out = new Map<number, RawBar>();
  for (const r of rows) {
    const { ts, ...bar } = r;
    out.set(ts, bar);
  }
  const rolled = readInt(db, ROLLED_HOUR_KEY);
  const liveFrom = Math.max(
    hourOf(from),
    rolled == null ? hourOf(from) : rolled + HOUR_SEC,
  );
  const live = liveHours(
    db,
    marketId,
    liveFrom,
    Math.min(to, hourOf(asOf) + HOUR_SEC),
  );
  for (const [h, bar] of live) {
    if (interval === "1h") {
      out.set(h, bar);
      continue;
    }
    const d = dayOf(h);
    if (d < from) continue;
    let day = out.get(d);
    if (!day) {
      day = emptyBar();
      out.set(d, day);
    }
    mergeInto(day, bar);
  }
  return out;
}

/** 未平仓量:小时线里的 oi,点落在那一小时的中间(还没走完的落在 asOf);日线一天取最后一个。 */
function readOi(
  db: DB,
  marketId: number,
  interval: KlineInterval,
  from: number,
  to: number,
  asOf: number,
): { t: number; v: number }[] {
  const rows = db
    .prepare(
      `SELECT ts, oi FROM series_market_1h
        WHERE market_id = ? AND ts >= ? AND ts < ? AND oi IS NOT NULL
        ORDER BY ts`,
    )
    .all(marketId, hourOf(from), to) as { ts: number; oi: number }[];
  const at = (ts: number) => Math.min(ts + HOUR_SEC / 2, Math.max(ts, asOf));
  if (interval !== "1d") {
    return rows.map((r) => ({ t: at(r.ts), v: Math.round(r.oi) }));
  }
  const byDay = new Map<number, { t: number; v: number }>();
  for (const r of rows) {
    byDay.set(dayOf(r.ts), { t: at(r.ts), v: Math.round(r.oi) });
  }
  return [...byDay.values()];
}

interface FlowDbRow {
  bucket: number;
  buy0: number;
  sell0: number;
  buy1: number;
  sell1: number;
  n: number;
}

/**
 * 每一根的大单流向:根的起点 → 流向。series_flow_1h 按 (ts, market_id, bucket) 聚,一个
 * 小时一次主键前缀定位,不扫全部市场。
 */
function readFlows(
  db: DB,
  marketId: number,
  firstSeen: number,
  from: number,
  to: number,
  step: number,
  asOf: number,
): { since: number | null; byBar: Map<number, KlineFlow> } {
  const byBar = new Map<number, KlineFlow>();
  const first = db
    .prepare("SELECT MIN(ts) AS t FROM series_flow_hour")
    .get() as { t: number | null };
  const since = first.t;
  if (since == null) return { since, byBar };
  const start = Math.max(from, hourOf(firstSeen), since);
  const end = Math.min(to, hourOf(asOf) + HOUR_SEC);
  const barOf = (h: number): KlineFlow => {
    const b = Math.floor(h / step) * step;
    let f = byBar.get(b);
    if (!f) {
      f = {
        whole: 0,
        read: 0,
        span: 0,
        tiers: KLINE_FLOW_TIERS.map(() => ({ in: 0, out: 0, n: 0 })),
      };
      byBar.set(b, f);
    }
    return f;
  };
  for (let h = start; h < end; h += HOUR_SEC) barOf(h).span += 1;
  const hours = db
    .prepare(
      "SELECT ts, through FROM series_flow_hour WHERE ts >= ? AND ts < ? ORDER BY ts",
    )
    .all(start, end) as { ts: number; through: number }[];
  const cells = db.prepare(
    `SELECT bucket, buy0, sell0, buy1, sell1, n FROM series_flow_1h
      WHERE ts = ? AND market_id = ?`,
  );
  for (const hr of hours) {
    const f = barOf(hr.ts);
    f.read += 1;
    if (hr.through >= hr.ts + HOUR_SEC) f.whole += 1;
    for (const r of cells.all(hr.ts, marketId) as FlowDbRow[]) {
      if (r.bucket < FLOW_BUCKET.small || r.bucket > FLOW_BUCKET.large)
        continue;
      const x = f.tiers[r.bucket - FLOW_BUCKET.small];
      x.in += r.buy0 + r.sell1;
      x.out += r.sell0 + r.buy1;
      x.n += r.n;
    }
  }
  // 一个小时都没读到的根:不知道,不是 0。
  for (const [b, f] of byBar) if (f.read === 0) byBar.delete(b);
  return { since, byBar };
}

/**
 * 按合单画时的告警标记:最新的 KLINE_MARK_CAP × MARKER_READ_FACTOR 行告警先归并,再按标记自己的
 * 时刻(首笔成交)筛进 [from, to)。读满了 capped。
 */
function readOrderMarks(
  db: DB,
  cid: string,
  from: number,
  to: number,
  rule: OrderRule,
): { marks: ReplayMarker[]; capped: boolean } {
  const readCap = KLINE_MARK_CAP * MARKER_READ_FACTOR;
  const rows = db
    .prepare(
      `SELECT type, payload, created_at, dedup_key FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND created_at < ?
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(cid, from, to + HOUR_SEC, readCap + 1) as MarkerAlertRow[];
  const capped = rows.length > readCap;
  const marks = mergeOrderMarkers(
    db,
    rows.slice(0, readCap),
    cid,
    2,
    rule,
  ).filter((m) => m.ts >= from && m.ts < to);
  return { marks, capped };
}

/**
 * 本站在这个市场上的告警,时刻落在 [from, to) 里的,最新的 KLINE_MARK_CAP 条(升序)。告警
 * 的写入时刻比成交晚几分钟(组告警是这一组最后一笔),所以按写入时刻往后多读一小时再按
 * 标记自己的时刻筛。
 */
function readMarks(
  db: DB,
  cid: string,
  from: number,
  to: number,
): { marks: ReplayMarker[]; capped: boolean } {
  const rows = db
    .prepare(
      `SELECT type, payload, created_at FROM alerts
        WHERE ${ALERT_MARKET_EXPR} = ? AND created_at >= ? AND created_at < ?
        ORDER BY created_at DESC LIMIT ?`,
    )
    .all(cid, from, to + HOUR_SEC, KLINE_MARK_CAP + 1) as {
    type: string | null;
    payload: string | null;
    created_at: number | null;
  }[];
  const capped = rows.length > KLINE_MARK_CAP;
  const marks: ReplayMarker[] = [];
  for (const r of rows.slice(0, KLINE_MARK_CAP)) {
    const m = alertToMarker(r, cid);
    if (m && m.ts >= from && m.ts < to) marks.push(m);
  }
  marks.sort((a, b) => a.ts - b.ts);
  return { marks, capped };
}

/**
 * 拆单累计过档 → 标记。price_at 是过档那一刻那一边的价(没取到的不标);第二个结果那一边
 * 按 1 − p 换到第一个结果那一侧,不是二元的只标第一个结果那一边。
 */
function readAccumMarks(
  db: DB,
  cid: string,
  from: number,
  to: number,
  binary: boolean,
): { marks: ReplayMarker[]; capped: boolean } {
  const rows = db
    .prepare(
      `SELECT outcome_index, outcome, price_at, exposure_usd, created_at
         FROM accum_alerts
        WHERE created_at >= ? AND created_at < ? AND condition_id = ?
        ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(from, to, cid, KLINE_MARK_CAP + 1) as {
    outcome_index: number;
    outcome: string | null;
    price_at: number | null;
    exposure_usd: number;
    created_at: number;
  }[];
  const out: ReplayMarker[] = [];
  for (const r of rows.slice(0, KLINE_MARK_CAP)) {
    const p = r.price_at;
    if (p == null || !(p >= 0 && p <= 1)) continue;
    if (r.outcome_index !== 0 && !(binary && r.outcome_index === 1)) continue;
    const other = r.outcome_index === 1;
    out.push({
      ts: r.created_at,
      type: "accum",
      side: "BUY",
      price: other ? round(1 - p, 4) : p,
      usd: r.exposure_usd,
      outcome: r.outcome,
      mappedFromOtherSide: other,
    });
  }
  return { marks: out, capped: rows.length > KLINE_MARK_CAP };
}

const UMA_PHASES = new Set<string>(KLINE_UMA_PHASES);

/** 本站看到的 UMA 结算进度变化(升序);没跟踪过的市场是空的。 */
function readUma(db: DB, cid: string, from: number, to: number): KlineUma[] {
  const rows = db
    .prepare(
      `SELECT at, to_phase, verdict FROM settlement_changes
        WHERE condition_id = ? AND at >= ? AND at < ?
        ORDER BY at, id`,
    )
    .all(cid, from, to) as {
    at: number;
    to_phase: string;
    verdict: string | null;
  }[];
  const out: KlineUma[] = [];
  for (const r of rows) {
    if (!UMA_PHASES.has(r.to_phase)) continue;
    out.push({
      ts: r.at,
      phase: r.to_phase as KlineUmaPhase,
      verdict:
        r.verdict === "0"
          ? 0
          : r.verdict === "1"
            ? 1
            : r.verdict === "split"
              ? "split"
              : null,
    });
  }
  return out;
}

export function readMarketKline(
  db: DB,
  conditionId: string,
  interval: KlineInterval,
  nowSec: number,
  markerMode: MarkerMode = DEFAULT_MARKER_MODE,
): MarketKline {
  const cid = conditionId.toLowerCase();
  const step = KLINE_STEP_SEC[interval];
  const market = db
    .prepare(
      "SELECT id, outcome0, outcome1, first_seen FROM series_market WHERE condition_id = ?",
    )
    .get(cid) as
    | {
        id: number;
        outcome0: string | null;
        outcome1: string | null;
        first_seen: number;
      }
    | undefined;
  const latest = db
    .prepare(
      "SELECT seen_at, neg_risk FROM market_latest WHERE condition_id = ?",
    )
    .get(cid) as { seen_at: number; neg_risk: number } | undefined;
  const base: MarketKline = {
    conditionId: cid,
    status: market ? "ok" : "none",
    interval,
    outcome0: market?.outcome0 ?? null,
    outcome1: market?.outcome1 ?? null,
    negRisk: latest?.neg_risk === 1,
    live: latest != null && latest.seen_at >= nowSec - LATEST_FRESH_SEC,
    asOf: null,
    from: 0,
    to: 0,
    step,
    running: false,
    bars: [],
    oi: [],
    flowSince: null,
    firstSeen: market?.first_seen ?? null,
    marks: [],
    marksCapped: false,
    uma: [],
    overlay: null,
  };
  if (!market) return base;

  // 最后一次快照:还在 market_latest 里的,是它最后一次被存下的那一轮;已经被清掉的
  // (一天没再进前 1,000),是最后一根小时线的最后一格。
  const sweep = db.prepare("SELECT MAX(ts) AS t FROM series_sweep").get() as {
    t: number | null;
  };
  let asOf: number | null = null;
  if (latest) {
    asOf = sweepSlot(latest.seen_at);
    if (sweep.t != null) asOf = Math.min(asOf, sweep.t);
  } else {
    const last = db
      .prepare(
        "SELECT MAX(ts) AS t FROM series_market_1h WHERE market_id = ? AND n > 0",
      )
      .get(market.id) as { t: number | null };
    asOf = last.t == null ? null : last.t + HOUR_SEC - SWEEP_STEP_SEC;
  }
  if (asOf == null) return base;

  const to = Math.floor(asOf / step) * step + step;
  const firstBar = Math.floor(market.first_seen / step) * step;
  const from = Math.min(
    to - step,
    Math.max(to - KLINE_BARS[interval] * step, firstBar),
  );
  // 多读前一根:第一根的成交要和它相减。
  const raw =
    interval === "5m"
      ? fiveMinuteBars(db, market.id, from - step, to)
      : rolledBars(db, market.id, interval, from - step, to, asOf);
  const flows =
    interval === "5m"
      ? { since: null, byBar: new Map<number, KlineFlow>() }
      : readFlows(db, market.id, market.first_seen, from, to, step, asOf);

  const bars: KlineBar[] = [];
  for (let ts = from; ts < to; ts += step) {
    const r = raw.get(ts) ?? emptyBar();
    const prev = raw.get(ts - step);
    bars.push({
      ts,
      o: unscale(r.o),
      h: unscale(r.h),
      l: unscale(r.l),
      c: unscale(r.c),
      vol:
        r.vol != null && prev?.vol != null
          ? Math.max(0, Math.round(r.vol - prev.vol))
          : null,
      n: r.n,
      flow: flows.byBar.get(ts) ?? null,
    });
  }
  const binary = market.outcome1 != null;
  const rule = markerMode === "order" ? orderRuleOf(db) : null;
  const byOrder = rule != null;
  const alertMarks = rule
    ? readOrderMarks(db, cid, from, to, rule)
    : readMarks(db, cid, from, to);
  const accum = readAccumMarks(db, cid, from, to, binary);
  // 两样合起来按时刻排,超过上限留最新的。按合单画时拆单累计不是一张合单,多出的三项是 null。
  const merged = [
    ...alertMarks.marks,
    ...(byOrder
      ? accum.marks.map((m) => ({ ...m, ...NOT_AN_ORDER }))
      : accum.marks),
  ].sort((a, b) => a.ts - b.ts);
  const marks = merged.slice(-KLINE_MARK_CAP);
  const capped =
    alertMarks.capped || accum.capped || merged.length > KLINE_MARK_CAP;
  // 叠层读失败只记日志,K 线照给(和价格曲线那边一样)。
  let ov: ReturnType<typeof loadReplayOverlay> | null = null;
  try {
    ov = loadReplayOverlay(db, cid, {
      startTs: from,
      endTs: to,
      curveOutcome: market.outcome0,
      otherOutcome: market.outcome1,
      binary,
    });
  } catch (e) {
    console.warn(
      `[kline] overlay failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return {
    ...base,
    asOf,
    from,
    to,
    running: base.live && to > asOf + SWEEP_STEP_SEC,
    bars,
    oi: readOi(db, market.id, interval, from, to, asOf),
    flowSince: interval === "5m" ? null : flows.since,
    marks,
    marksCapped: capped,
    uma: readUma(db, cid, from, to),
    overlay: ov && {
      rules: ov.rules,
      // 页面只画占比:领先边、少数边净买不带(一周的分歧一行一行带着有几十 KB)。
      tilt: ov.tilt.map((p) => ({ ts: p.ts, share: round(p.share, 4) })),
      tiltUnsupported: ov.tiltUnsupported,
      holdings: ov.holdings,
      oi: ov.oi,
      oiNegRisk: ov.oiNegRisk,
    },
    // 逐笔画法不带这一项:响应和改动之前逐字节相同。
    ...(rule ? { orderRule: rule } : {}),
  };
}
