import type { DB } from "../db";
import { settleWon } from "../outcomeStats";
import {
  ENTRY_PRICE_SQL,
  SIDE_SQL,
  gradeRows,
  typeSignalRecord,
  walletSignalRecord,
  type GradedRow,
  type SignalRecord,
} from "../signalRecord";
import { orderRuleOf, type OrderRule } from "./feedOrders";
import { sessionize, type SessionFill } from "./sessionize";

// 三层战绩（拆单聚合 S23，P21）：大额和聪明钱提醒的战绩在逐笔之外，并排给出合单和市场两层。
//
// - 三层读同一批行：大额、聪明钱两类 alerts 行，近 30 天（按入库时间，也就是成交时间），连上
//   alert_outcomes 里已经结算的。钱包页再按载荷里的钱包筛。
// - 逐笔层原样调用现有函数（walletSignalRecord、typeSignalRecord），和推送页脚同一个数。
// - 合单层：一张合单一个样本。一行落在哪张合单里，用 order_fills.dedup_key = alerts.dedup_key 查；
//   引擎记的合单价格读 orders.vwap（门槛以下的成交和点名补读补上的都算，挂单成交不算，和推送里的
//   均价一致）。归不到合单的行用 sessionize() 现切，间隔和最长时长读合单引擎的配置，只看得到过门槛
//   的成交。方向是合单的方向，胜负用结算价和合单的均价按 settleWon 重新判，判成平局的不进分母。同一
//   笔成交的大额、聪明钱两条行只算一笔。
// - 衔接：现切出来的一段如果和同一个归并键上引擎记的一张合单首尾相接（中间间隔不超过 gapSec，并起来
//   从首笔到末笔不超过 maxSpanSec），就并进那张合单，价格按金额加权并进均价。跨过引擎开始记录那一刻
//   （第一轮窗口的起点，或者引擎关过又开）的出手不会被切成两半。
// - 窗口边上的合单：只要有一行在窗口里就算，价格仍是整张合单的均价；现切的段为此往前多读
//   maxSpanSec 秒的行。
// - 市场层：一个钱包在一个市场上的全部出手算一个样本，取这个市场里最早的那张合单（判得出胜负的
//   里面最早的一张，和共识折叠升级行同一个原则）的均价、方向和胜负。
// - 三层都用 gradeRows 打分（市场同价位预期、超额、运气尺度），判词和推送里的战绩行同一套写法。
//
// 闸门 B（管理页）：并排天数（从 order_record_since 起）、合单口径下已结算的市场数、两层超额差得
// 最多的 20 个钱包和它们解释得了解释不了。
//
// 只是展示：只读，除了 openDb 写一次的 order_record_since 不写任何表，不碰上游。推送里的战绩行
// 默认仍是逐笔；主口径（合单引擎配置的 mainBasis，./mainBasis.ts）切到合单时改用合单层。质量行、
// 共识推送的类型战绩都不变。

/**
 * 合单口径战绩开始并排的时刻（unix 秒），存在 config 里。openDb 在没有这个键时写一次（这一版第一次
 * 打开库的时刻），之后不改；写法和 outcome_minute_since 一样（lib/db.ts）。
 */
export const ORDER_RECORD_SINCE_KEY = "order_record_since";

export const RECORD_LAYER_RULES = {
  /** 往回看几天，和推送页脚的战绩（lib/signalRecord.ts 的默认值）一样。 */
  windowDays: 30,
  /** 闸门 B 的三条标准。 */
  gateB: {
    /** 并排满几天。 */
    minDays: 30,
    /** 合单口径下判出胜负的样本至少涉及几个市场。 */
    minMarkets: 100,
    /** 列几个两层差得最多的钱包。 */
    topWallets: 20,
  },
} as const;

/** 三层的读数。 */
export interface LayerSet {
  /** 逐笔：现有函数原样算出来的，推送里用的就是这个数。 */
  fill: SignalRecord;
  /** 合单：一张合单一个样本。 */
  order: SignalRecord;
  /** 市场：一个钱包在一个市场上一个样本。 */
  market: SignalRecord;
}

/** 钱包页的三层战绩（GET /api/wallet/{address}/record）。 */
export interface WalletRecordLayers {
  wallet: string;
  windowDays: number;
  /** 窗口里这个钱包的大额、聪明钱提醒行数（含没结算的）；是 0 时页面不放这一块。 */
  alerts: number;
  layers: LayerSet;
  /** 合单口径战绩开始并排的时刻；之前的合单是在告警上现切的。没有是 null。 */
  since: number | null;
  rules: OrderRule;
}

/** /record 的「大额提醒战绩 · 三层并排」（GET /api/record/alerts）。 */
export interface AlertRecordLayers {
  windowDays: number;
  /** 窗口里大额、聪明钱提醒的行数（含没结算的）；是 0 时页面不放这个面板。 */
  alerts: number;
  /**
   * 其中名单外大额（alerts.type = 'large'）几条。0 = 这段时间没有推过名单外的钱包，多半是提醒条件开了
   * 「仅聪明钱」：这时每一条大额都记成 smart，large 那一组永远没有样本，页面不放它。
   */
  largeAlerts: number;
  large: LayerSet;
  smart: LayerSet;
  since: number | null;
  rules: OrderRule;
}

/** 闸门 B 卡片上的一个钱包。 */
export interface GateBWallet {
  wallet: string;
  fill: SignalRecord;
  order: SignalRecord;
  /** 合单层的超额减逐笔层的超额。 */
  diff: number;
  /** 逐笔样本里解释不了的个数：落不进一张判出胜负的合单，或者胜负和那张合单不同。 */
  unexplained: number;
  explainable: boolean;
}

/** 闸门 B 卡片（GET /api/admin/orders/gate-b）。 */
export interface GateBReport {
  nowSec: number;
  windowDays: number;
  /** 并排从哪一刻起（order_record_since）；没有这个标记是 null。 */
  since: number | null;
  /** 并排了几天（整天）；没有标记是 null。 */
  days: number | null;
  daysOk: boolean;
  /** 合单口径下判出胜负的样本涉及几个不同的市场。 */
  markets: number;
  marketsOk: boolean;
  /** 两层超额差得最多的钱包，最多 topWallets 个。 */
  wallets: GateBWallet[];
  /** 列出来的钱包全部解释得了（一个都没有时不算过）。 */
  walletsOk: boolean;
  /** 列出来的钱包里解释不了的那几行。 */
  unexplained: GateBWallet[];
  /** 三条都过。 */
  allOk: boolean;
  /** 窗口里没有已结算的大额、聪明钱提醒，三层都没有样本。 */
  empty: boolean;
  rules: {
    minDays: number;
    minMarkets: number;
    topWallets: number;
  } & OrderRule;
}

// ---------------------------------------------------------------------------
// 读行

type Side = "BUY" | "SELL";

/** 一行大额或聪明钱提醒。 */
interface LayerRow {
  id: number;
  type: string;
  dedupKey: string | null;
  /** 入库时间，大额和聪明钱提醒记的就是成交时间（lib/seen.ts 的 recordAlert）。 */
  ts: number;
  /** 引擎记的合单（order_fills.order_id）；归不到的是 null。 */
  orderId: number | null;
  wallet: string | null;
  asset: string | null;
  size: number | null;
  /** 成交价（和逐笔战绩同一个取法）。 */
  price: number | null;
  side: Side;
  conditionId: string | null;
  /** 已结算的结算价；没结算是 null。 */
  rp: number | null;
  /** alert_outcomes.won：1 命中、0 失手，平局和没结算是 null。 */
  won: number | null;
}

interface LayerDbRow {
  id: number;
  type: string;
  dk: string | null;
  ts: number;
  orderId: number | null;
  j: string | null;
  price: number | null;
  side: string | null;
  rp: number | null;
  won: number | null;
}

const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v : null;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function parseRow(r: LayerDbRow): LayerRow {
  let wallet: string | null = null;
  let asset: string | null = null;
  let size: number | null = null;
  let conditionId: string | null = null;
  if (r.j != null) {
    try {
      const v = JSON.parse(r.j) as unknown;
      if (Array.isArray(v)) {
        wallet = text(v[0])?.toLowerCase() ?? null;
        asset = text(v[1]);
        size = num(v[2]);
        conditionId = text(v[3])?.toLowerCase() ?? null;
      }
    } catch {
      // 载荷坏了：这一行只进得了逐笔层（如果它判出了胜负）。
    }
  }
  return {
    id: r.id,
    type: r.type,
    dedupKey: r.dk,
    ts: r.ts,
    orderId: r.orderId,
    wallet,
    asset,
    size,
    price: num(r.price),
    side: r.side === "SELL" ? "SELL" : "BUY",
    conditionId,
    rp: num(r.rp),
    won: r.won == null ? null : r.won === 1 ? 1 : 0,
  };
}

/**
 * 读行：入库时间不早于 from 的大额、聪明钱提醒（types 里的类型），连上所属合单和结算结果。
 * wallet 给了就只读这个钱包的（LIKE 只是探针，按载荷里的钱包再筛一次）。
 */
function readRows(
  db: DB,
  from: number,
  types: readonly string[],
  wallet: string | null,
): LayerRow[] {
  // `+a.type` 让 SQLite 走 created_at 的索引（同 lib/orders/feedOrders.ts）。载荷坏了的行
  // json_extract 会抛错，先用 json_valid 挡住。
  const marks = types.map(() => "?").join(", ");
  const raw = db
    .prepare(
      `SELECT a.id, a.type, a.dedup_key AS dk, a.created_at AS ts, f.order_id AS orderId,
              CASE WHEN json_valid(a.payload)
                   THEN json_extract(a.payload, '$.proxyWallet', '$.asset', '$.size', '$.conditionId')
              END AS j,
              CASE WHEN json_valid(a.payload) THEN ${ENTRY_PRICE_SQL} END AS price,
              CASE WHEN json_valid(a.payload) THEN ${SIDE_SQL} END AS side,
              CASE WHEN o.resolved = 1 THEN o.resolution_price END AS rp,
              o.won AS won
         FROM alerts a
         LEFT JOIN order_fills f ON f.dedup_key = a.dedup_key
         LEFT JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE a.created_at >= ? AND +a.type IN (${marks})
          ${wallet == null ? "" : "AND a.payload LIKE ?"}
        ORDER BY a.created_at, a.id`,
    )
    .all(
      from,
      ...types,
      ...(wallet == null ? [] : [`%${wallet}%`]),
    ) as LayerDbRow[];
  const rows = raw.map(parseRow);
  return wallet == null ? rows : rows.filter((r) => r.wallet === wallet);
}

// ---------------------------------------------------------------------------
// 合单层的样本

/** 合单层的一个样本。 */
export interface OrderSample {
  /** order:<合单编号>（引擎记的，可能并进了现切的段），或 alerts:<最早一行的去重键>（现切的）。 */
  key: string;
  source: "engine" | "joined" | "alerts";
  wallet: string;
  /** 市场（conditionId）；载荷里没有时是 asset:<代币>。 */
  market: string;
  side: Side;
  firstTs: number;
  /** 金额加权的均价。 */
  price: number;
  /** 结算价。 */
  rp: number;
  /** settleWon(side, 均价, 结算价)；null 是平局，不进分母。 */
  won: boolean | null;
}

interface EngineOrderRow {
  id: number;
  wallet: string;
  asset: string;
  side: string;
  condition_id: string;
  first_ts: number;
  last_ts: number;
  usd: number;
  shares: number;
  vwap: number | null;
}

/** 拼样本时的中间状态。 */
interface Building {
  key: string;
  source: OrderSample["source"];
  wallet: string;
  /** 结果代币；现切时载荷里缺了代币是 row:<行号>。 */
  asset: string;
  market: string;
  side: Side;
  firstTs: number;
  lastTs: number;
  /** 引擎合单自己的均价；并进现切的段之后改按 usd / shares 算。 */
  vwap: number | null;
  usd: number;
  shares: number;
  rp: number | null;
  /** 有一行在窗口里。 */
  inWindow: boolean;
  /** 落在这个样本里的行（逐笔层对照用）。 */
  rowIds: number[];
}

interface LooseFill extends SessionFill {
  rows: LayerRow[];
  usd: number;
  shares: number;
}

const marketOf = (conditionId: string | null, asset: string): string =>
  conditionId ?? `asset:${asset}`;

/**
 * 把行折成合单：引擎记的按合单，归不到的现切，再按衔接规则并进引擎的合单。不筛窗口和结算（样本、
 * 风格表的并列读数各自筛）；rowSample 是每一行落在哪张里。
 */
function foldOrders(
  db: DB,
  rows: readonly LayerRow[],
  since: number,
  rule: OrderRule,
): { building: Map<string, Building>; rowSample: Map<number, string> } {
  const building = new Map<string, Building>();
  const rowSample = new Map<number, string>();
  const orderById = db.prepare(
    `SELECT id, wallet, asset, side, condition_id, first_ts, last_ts, usd, shares, vwap
       FROM orders WHERE id = ?`,
  );
  const fromOrder = (o: EngineOrderRow): Building => ({
    key: `order:${o.id}`,
    source: "engine",
    wallet: o.wallet.toLowerCase(),
    asset: o.asset,
    market: marketOf(o.condition_id?.toLowerCase() ?? null, o.asset),
    side: o.side === "SELL" ? "SELL" : "BUY",
    firstTs: o.first_ts,
    lastTs: o.last_ts,
    vwap: o.vwap ?? (o.shares > 0 ? o.usd / o.shares : null),
    usd: o.usd,
    shares: o.shares,
    rp: null,
    inWindow: false,
    rowIds: [],
  });
  const take = (b: Building, r: LayerRow) => {
    b.rowIds.push(r.id);
    rowSample.set(r.id, b.key);
    if (r.ts >= since) b.inWindow = true;
    b.rp ??= r.rp;
  };

  // 引擎记的：按合单折。
  const loose: LayerRow[] = [];
  for (const r of rows) {
    if (r.orderId == null) {
      loose.push(r);
      continue;
    }
    const key = `order:${r.orderId}`;
    let b = building.get(key);
    if (!b) {
      const o = orderById.get(r.orderId) as EngineOrderRow | undefined;
      // order_fills 留 90 天，orders 永久：查不到合单是坏数据，这一行当现切的处理。
      if (!o) {
        loose.push({ ...r, orderId: null });
        continue;
      }
      b = fromOrder(o);
      building.set(key, b);
    }
    take(b, r);
  }

  // 归不到的：同一笔成交的大额、聪明钱两条行（去重键相同）只算一笔，再现切。
  const byKey = new Map<string, LooseFill>();
  const fills: LooseFill[] = [];
  for (const r of loose) {
    // 说不出是谁的成交进不了合单层（逐笔层照算）。
    if (r.wallet == null) continue;
    if (r.dedupKey != null) {
      const prev = byKey.get(r.dedupKey);
      if (prev) {
        prev.rows.push(r);
        continue;
      }
    }
    const shares = r.size != null && r.price != null ? r.size : 0;
    const f: LooseFill = {
      wallet: r.wallet,
      // 缺了代币说不出是哪张合单：自成一张。
      asset: r.asset ?? `row:${r.id}`,
      side: r.side,
      ts: r.ts,
      rows: [r],
      usd: shares * (r.price ?? 0),
      shares,
    };
    if (r.dedupKey != null) byKey.set(r.dedupKey, f);
    fills.push(f);
  }

  const neighbours = db.prepare(
    `SELECT id, wallet, asset, side, condition_id, first_ts, last_ts, usd, shares, vwap
       FROM orders
      WHERE wallet = ? AND asset = ? AND side = ? AND last_ts >= ? AND first_ts <= ?
      ORDER BY first_ts, id`,
  );
  for (const s of sessionize(fills, rule)) {
    const head = s.fills[0];
    // 衔接：同一个归并键上首尾相接的引擎合单，挑间隔最小的（一样小挑早的）。
    let joinTo: Building | null = null;
    let bestGap = Infinity;
    const candidates = neighbours.all(
      head.wallet,
      head.asset,
      head.side,
      s.firstTs - rule.gapSec,
      s.lastTs + rule.gapSec,
    ) as EngineOrderRow[];
    for (const o of candidates) {
      const b = building.get(`order:${o.id}`) ?? fromOrder(o);
      const gap = Math.max(s.firstTs, b.firstTs) - Math.min(s.lastTs, b.lastTs);
      const span =
        Math.max(s.lastTs, b.lastTs) - Math.min(s.firstTs, b.firstTs);
      if (gap > rule.gapSec || span > rule.maxSpanSec) continue;
      if (gap < bestGap) {
        bestGap = gap;
        joinTo = b;
      }
    }
    let usd = 0;
    let shares = 0;
    for (const f of s.fills) {
      usd += f.usd;
      shares += f.shares;
    }
    if (joinTo) {
      building.set(joinTo.key, joinTo);
      joinTo.source = "joined";
      joinTo.firstTs = Math.min(joinTo.firstTs, s.firstTs);
      joinTo.lastTs = Math.max(joinTo.lastTs, s.lastTs);
      joinTo.usd += usd;
      joinTo.shares += shares;
      joinTo.vwap = joinTo.shares > 0 ? joinTo.usd / joinTo.shares : null;
      for (const f of s.fills) for (const r of f.rows) take(joinTo, r);
      continue;
    }
    const first = s.fills
      .flatMap((f) => f.rows)
      .reduce((a, b) => (b.id < a.id ? b : a));
    const own: Building = {
      key: `alerts:${first.dedupKey ?? first.id}`,
      source: "alerts",
      wallet: head.wallet,
      asset: head.asset,
      market: marketOf(
        s.fills.flatMap((f) => f.rows).find((r) => r.conditionId != null)
          ?.conditionId ?? null,
        head.asset,
      ),
      side: head.side,
      firstTs: s.firstTs,
      lastTs: s.lastTs,
      vwap: shares > 0 ? usd / shares : null,
      usd,
      shares,
      rp: null,
      inWindow: false,
      rowIds: [],
    };
    building.set(own.key, own);
    for (const f of s.fills) for (const r of f.rows) take(own, r);
  }

  return { building, rowSample };
}

/**
 * 把行折成合单层的样本（foldOrders）。只返回窗口里（有一行入库时间不早于 since）、已结算、算得出
 * 均价的样本；rowSample 是每一行落在哪个样本里。
 */
function buildOrderSamples(
  db: DB,
  rows: readonly LayerRow[],
  since: number,
  rule: OrderRule,
): { samples: OrderSample[]; rowSample: Map<number, string> } {
  const { building, rowSample } = foldOrders(db, rows, since, rule);
  const samples: OrderSample[] = [];
  for (const b of building.values()) {
    if (!b.inWindow || b.rp == null || b.vwap == null) continue;
    samples.push({
      key: b.key,
      source: b.source,
      wallet: b.wallet,
      market: b.market,
      side: b.side,
      firstTs: b.firstTs,
      price: b.vwap,
      rp: b.rp,
      won: settleWon(b.side, b.vwap, b.rp),
    });
  }
  samples.sort((a, b) =>
    a.firstTs !== b.firstTs
      ? a.firstTs - b.firstTs
      : a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0,
  );
  return { samples, rowSample };
}

const graded = (s: OrderSample): GradedRow => ({
  won: s.won ? 1 : 0,
  price: s.price,
  side: s.side,
});

/** 合单层：判出胜负的样本一张一个。 */
export function gradeOrderSamples(
  samples: readonly OrderSample[],
): SignalRecord {
  return gradeRows(samples.filter((s) => s.won != null).map(graded));
}

/**
 * 市场层：一个钱包在一个市场上取最早的那张合单。只在判得出胜负的样本里挑（和
 * lib/signalRecord.ts 的 foldEscalations 一样：最早那张判成平局时，后面判得出的那张代它）。
 */
export function marketSamples(samples: readonly OrderSample[]): OrderSample[] {
  const first = new Map<string, OrderSample>();
  for (const s of samples) {
    if (s.won == null) continue;
    const k = `${s.wallet}|${s.market}`;
    const prev = first.get(k);
    if (
      !prev ||
      s.firstTs < prev.firstTs ||
      (s.firstTs === prev.firstTs && s.key < prev.key)
    ) {
      first.set(k, s);
    }
  }
  return [...first.values()];
}

/** 市场层的读数。 */
export function gradeMarketSamples(
  samples: readonly OrderSample[],
): SignalRecord {
  return gradeRows(marketSamples(samples).map(graded));
}

// ---------------------------------------------------------------------------
// 三处读数

/** 合单口径战绩开始并排的时刻；没有、坏了是 null。 */
export function readOrderRecordSince(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ORDER_RECORD_SINCE_KEY) as { value: string | null } | undefined;
  const n = row?.value == null ? NaN : Number(row.value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const windowStart = (nowSec: number): number =>
  nowSec - RECORD_LAYER_RULES.windowDays * 86_400;

/**
 * 合单层的样本（判成平局的也在，won 是 null）。wallet 给了只读这个钱包的，types 默认大额和聪明钱
 * 两类。三处读数各自折一遍，这个函数给测试和对账用。
 */
export function readOrderSamples(
  db: DB,
  nowSec: number,
  opts: { wallet?: string; types?: readonly ("large" | "smart")[] } = {},
): OrderSample[] {
  const rule = orderRuleOf(db);
  const since = windowStart(nowSec);
  const rows = readRows(
    db,
    since - rule.maxSpanSec,
    opts.types ?? ["large", "smart"],
    opts.wallet?.toLowerCase() ?? null,
  );
  return buildOrderSamples(db, rows, since, rule).samples;
}

/** 折出来的一张合单（不按结算筛），池内钱包风格表的并列读数用（拆单聚合 P23）。 */
export interface FoldedOrder {
  /** order:<合单编号> 或 alerts:<最早一行的去重键>，和合单层样本的 key 同一个写法。 */
  key: string;
  wallet: string;
  side: Side;
  firstTs: number;
  /**
   * 合单合计：引擎记的是 orders.usd（门槛以下的成交、点名补读补上的都算，挂单成交不算），并进了
   * 现切的段的再加上那几行；现切的是这几行的金额。
   */
  usd: number;
  /** 落在这张里的提醒行数（同一笔成交的大额、聪明钱两条行各算一行）。 */
  alerts: number;
}

/**
 * 近 days 天的大额、聪明钱提醒按合单层的规则折成合单（引擎记的按合单、归不到的现切、首尾相接的
 * 并进引擎的合单），不按结算筛，有一行在窗口里就算。keep 给了只留它说要的行（钱包风格表只要池内
 * 钱包、载荷里有价格和数量的行，和 buildPoolStyles 读的是同一批）。只读。
 */
export function readFoldedOrders(
  db: DB,
  nowSec: number,
  opts: {
    days: number;
    keep?: (row: {
      wallet: string | null;
      price: number | null;
      size: number | null;
    }) => boolean;
  },
): FoldedOrder[] {
  const rule = orderRuleOf(db);
  const since = nowSec - opts.days * 86_400;
  const all = readRows(db, since - rule.maxSpanSec, ["large", "smart"], null);
  const rows = opts.keep ? all.filter((r) => opts.keep!(r)) : all;
  const { building } = foldOrders(db, rows, since, rule);
  const out: FoldedOrder[] = [];
  for (const b of building.values()) {
    if (!b.inWindow) continue;
    out.push({
      key: b.key,
      wallet: b.wallet,
      side: b.side,
      firstTs: b.firstTs,
      usd: b.usd,
      alerts: b.rowIds.length,
    });
  }
  out.sort((a, b) =>
    a.firstTs !== b.firstTs
      ? a.firstTs - b.firstTs
      : a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0,
  );
  return out;
}

/** 折出来的一张合单，带上组成它的提醒行（建仓层用，拆单聚合 P25）。 */
export interface WalletFoldedOrder {
  /** order:<合单编号> 或 alerts:<最早一行的去重键>。 */
  key: string;
  source: OrderSample["source"];
  /** 引擎记的合单编号；现切的是 null。 */
  orderId: number | null;
  wallet: string;
  /** 结果代币；现切时载荷里缺了代币是 row:<行号>。 */
  asset: string;
  side: Side;
  firstTs: number;
  lastTs: number;
  usd: number;
  shares: number;
  /** 落在这张里的提醒行（按行号升序）。 */
  rowIds: number[];
  /** 这些提醒行里最大的一笔（份额 × 成交价）；没有算得出的是 0。 */
  maxRowUsd: number;
}

/**
 * 入库时间不早于 from 的大额、聪明钱提醒，按合单层的规则折成合单（引擎记的按合单、归不到的现切、
 * 首尾相接的并进引擎的合单），不按结算和窗口筛。wallet 给了只读这个钱包的。只读。
 */
export function readWalletFoldedOrders(
  db: DB,
  wallet: string | null,
  from: number,
): WalletFoldedOrder[] {
  const rule = orderRuleOf(db);
  const rows = readRows(
    db,
    from,
    ["large", "smart"],
    wallet == null ? null : wallet.toLowerCase(),
  );
  const rowUsd = new Map<number, number>();
  for (const r of rows) {
    if (r.size != null && r.price != null) rowUsd.set(r.id, r.size * r.price);
  }
  const { building } = foldOrders(db, rows, from, rule);
  const out: WalletFoldedOrder[] = [];
  for (const b of building.values()) {
    let maxRowUsd = 0;
    for (const id of b.rowIds)
      maxRowUsd = Math.max(maxRowUsd, rowUsd.get(id) ?? 0);
    out.push({
      key: b.key,
      source: b.source,
      orderId: b.key.startsWith("order:") ? Number(b.key.slice(6)) : null,
      wallet: b.wallet,
      asset: b.asset,
      side: b.side,
      firstTs: b.firstTs,
      lastTs: b.lastTs,
      usd: b.usd,
      shares: b.shares,
      rowIds: [...b.rowIds].sort((x, y) => x - y),
      maxRowUsd,
    });
  }
  return out;
}

/** 钱包页的三层战绩。读失败时抛错，调用方（钱包页的接口）答 500。 */
export function loadWalletRecordLayers(
  db: DB,
  wallet: string,
  nowSec: number,
): WalletRecordLayers {
  const w = wallet.toLowerCase();
  const rule = orderRuleOf(db);
  const since = windowStart(nowSec);
  const rows = readRows(db, since - rule.maxSpanSec, ["large", "smart"], w);
  const { samples } = buildOrderSamples(db, rows, since, rule);
  return {
    wallet: w,
    windowDays: RECORD_LAYER_RULES.windowDays,
    alerts: rows.filter((r) => r.ts >= since).length,
    layers: {
      fill: walletSignalRecord(db, w, { nowSec }),
      order: gradeOrderSamples(samples),
      market: gradeMarketSamples(samples),
    },
    since: readOrderRecordSince(db),
    rules: rule,
  };
}

/**
 * 一个钱包的合单层战绩（loadWalletRecordLayers 的 layers.order，只算这一层）。主口径切到合单时
 * 推送里的「该钱包 30d 信号」行用它（./mainBasis.ts）。读失败时抛错。
 */
export function walletOrderSignalRecord(
  db: DB,
  wallet: string,
  nowSec: number,
): SignalRecord {
  const rule = orderRuleOf(db);
  const since = windowStart(nowSec);
  const rows = readRows(
    db,
    since - rule.maxSpanSec,
    ["large", "smart"],
    wallet.toLowerCase(),
  );
  return gradeOrderSamples(buildOrderSamples(db, rows, since, rule).samples);
}

/** /record 的大额、聪明钱两组三层战绩。 */
export function loadAlertRecordLayers(
  db: DB,
  nowSec: number,
): AlertRecordLayers {
  const rule = orderRuleOf(db);
  const since = windowStart(nowSec);
  const rows = readRows(db, since - rule.maxSpanSec, ["large", "smart"], null);
  const layersOf = (type: "large" | "smart"): LayerSet => {
    const { samples } = buildOrderSamples(
      db,
      rows.filter((r) => r.type === type),
      since,
      rule,
    );
    return {
      fill: typeSignalRecord(db, type, { nowSec }),
      order: gradeOrderSamples(samples),
      market: gradeMarketSamples(samples),
    };
  };
  return {
    windowDays: RECORD_LAYER_RULES.windowDays,
    alerts: rows.filter((r) => r.ts >= since).length,
    largeAlerts: rows.filter((r) => r.ts >= since && r.type === "large").length,
    large: layersOf("large"),
    smart: layersOf("smart"),
    since: readOrderRecordSince(db),
    rules: rule,
  };
}

/**
 * 闸门 B。逐笔层按钱包一次读出来算（和 walletSignalRecord 同一批行、同一个 gradeRows，测试里逐个
 * 钱包对过），不逐个钱包查库。
 */
export function loadGateB(db: DB, nowSec: number): GateBReport {
  const rule = orderRuleOf(db);
  const { minDays, minMarkets, topWallets } = RECORD_LAYER_RULES.gateB;
  const since = windowStart(nowSec);
  const rows = readRows(db, since - rule.maxSpanSec, ["large", "smart"], null);
  const { samples, rowSample } = buildOrderSamples(db, rows, since, rule);
  const sampleByKey = new Map(samples.map((s) => [s.key, s]));

  // 1. 并排天数。
  const recordSince = readOrderRecordSince(db);
  const days =
    recordSince == null
      ? null
      : Math.max(0, Math.floor((nowSec - recordSince) / 86_400));

  // 2. 合单口径下判出胜负的样本涉及几个市场。
  const markets = new Set(
    samples.filter((s) => s.won != null).map((s) => s.market),
  ).size;

  // 3. 每个钱包两层的读数和差。
  const fillRows = new Map<string, LayerRow[]>();
  for (const r of rows) {
    if (r.ts < since || r.won == null || r.wallet == null) continue;
    const list = fillRows.get(r.wallet);
    if (list) list.push(r);
    else fillRows.set(r.wallet, [r]);
  }
  const orderRows = new Map<string, OrderSample[]>();
  for (const s of samples) {
    const list = orderRows.get(s.wallet);
    if (list) list.push(s);
    else orderRows.set(s.wallet, [s]);
  }
  const all: GateBWallet[] = [];
  for (const wallet of new Set([...fillRows.keys(), ...orderRows.keys()])) {
    const fr = fillRows.get(wallet) ?? [];
    const fill = gradeRows(
      fr.map((r) => ({ won: r.won as number, price: r.price, side: r.side })),
    );
    const order = gradeOrderSamples(orderRows.get(wallet) ?? []);
    if (fill.settled === 0 && order.settled === 0) continue;
    // 可解释：每个逐笔样本都落在一张判出胜负的合单里，而且胜负相同。
    let unexplained = 0;
    for (const r of fr) {
      if (r.price == null) continue; // 逐笔层也不算它
      const key = rowSample.get(r.id);
      const s = key == null ? undefined : sampleByKey.get(key);
      if (!s || s.won == null || s.won !== (r.won === 1)) unexplained++;
    }
    all.push({
      wallet,
      fill,
      order,
      diff: order.excess - fill.excess,
      unexplained,
      explainable: unexplained === 0,
    });
  }
  all.sort(
    (a, b) =>
      Math.abs(b.diff) - Math.abs(a.diff) ||
      b.fill.settled - a.fill.settled ||
      (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0),
  );
  const wallets = all.slice(0, topWallets);
  const unexplainedRows = wallets.filter((w) => !w.explainable);

  const daysOk = days != null && days >= minDays;
  const marketsOk = markets >= minMarkets;
  const walletsOk = wallets.length > 0 && unexplainedRows.length === 0;
  return {
    nowSec,
    windowDays: RECORD_LAYER_RULES.windowDays,
    since: recordSince,
    days,
    daysOk,
    markets,
    marketsOk,
    wallets,
    walletsOk,
    unexplained: unexplainedRows,
    allOk: daysOk && marketsOk && walletsOk,
    empty: all.length === 0,
    rules: { minDays, minMarkets, topWallets, ...rule },
  };
}
