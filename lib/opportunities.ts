import type { DB } from "./db";
import { readFlowMarkets, type FlowQuad } from "./flowBoard";
import { HOUR_SEC } from "./seriesRollup";
import { getSettleRiskPublic } from "./settleRisk";
import {
  loadHoldingsAggregate,
  STALE_AFTER_SEC as HOLDINGS_STALE_SEC,
} from "./smartPositions";
import { readYieldBoard } from "./yieldBoard";
import { ladderEdgeByMarket, readLadderInversions } from "./ladderBoard";

// 机会榜(/opportunities,Y23 / T13,2026-12-17)的读取层:一页回答「今天看什么」。零上游,四个预设
// 全部读本地已有的表,一个预设一张表:
//
//   1. 聪明钱在买,价格还没走远(smartBuying):资金流小时桶里聪明钱那一层(单笔 ≥ $2,000,池内钱包)
//      最近 24 个读全了的整点小时,流向某一边的净额为正;这一边的现价比聪明钱持仓快照里这一边的
//      均价(Σ成本 ÷ Σ股数)高出不到 3¢(低于均价也算)。按净买入额排。快照里这一边没人持有的
//      不列(没有均价可比)。
//   2. 聪明钱和池外持有人方向相反(smartVsOutside):聪明钱持仓快照两边市值差(净持仓)的方向,和
//      前 100 名持有人里不在池子里的钱包两边市值差的方向相反。池外那一份是结算风险分那条循环
//      读退出深度时顺手记的(settle_risk.out_usd0 / out_usd1,未平仓量前 500 的市场,6 小时内读过
//      一次);持有人接口只给前 100 名,所以池外持有人是下限。两边的净额都要 ≥ $1,000。按聪明钱
//      净持仓额排。页面上写「池外持有人」,不写「散户」。
//   3. 临近结算的高年化(tailYield):/yield 的尾盘表(同一个函数),只要算得出年化的,按年化排。
//      结算风险分的公开开关开着时去掉高风险的、并带上档位;关着时不过滤、不带。
//   4. 可跟的提醒最多(follow):过去 24 小时跟单结论里「可跟」的条数,按市场合计,按条数排。
//
// 品类和最小金额由页面在浏览器里筛(最小金额只管前两个预设的金额)。每个预设最多给 PRESET_CAP 行。
// 只是展示读数:不发告警、不进战绩、不推送。

export const OPP_PRESETS = [
  "smartBuying",
  "smartVsOutside",
  "tailYield",
  "follow",
] as const;
export type OppPreset = (typeof OPP_PRESETS)[number];

export const OPP_RULES = {
  /** 预设 1:现价比聪明钱均价最多高这么多(0–1 的价格单位)。 */
  chaseMax: 0.03,
  /** 预设 1、2:看最近多少个读全了的整点小时 / 预设 4:多少小时内的结论。 */
  hours: 24,
  /** 预设 2:两边净额至少这么多美元才算有方向。 */
  minNetUsd: 1_000,
  /** 预设 2:池外读数最旧多少秒还算(结算风险分 6 小时读一次,留一轮余量)。 */
  outsideFreshSec: 8 * HOUR_SEC,
  presetCap: 200,
} as const;

/** 每一行都有的市场字段。 */
export interface OppMarket {
  conditionId: string;
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  /** 第一个结果的现价(行情快照),0–1。 */
  price: number | null;
  /**
   * 阶梯倒挂(T35):这个市场是某条阈值阶梯倒挂的一腿时,扣费后最大的每股差额(0–1)和那个事件。
   * 不是的市场没有这个字段。
   */
  ladder?: { edge: number; eventSlug: string };
}

export interface SmartBuyingRow extends OppMarket {
  side: 0 | 1;
  outcome: string | null;
  /** 聪明钱流向这一边减流向另一边(美元,24 个整点小时)。 */
  netUsd: number;
  /** 流向这一边的(买它 + 卖另一边)。 */
  towardUsd: number;
  fills: number;
  /** 这一边的现价。 */
  sidePrice: number;
  /** 聪明钱快照里这一边的均价。 */
  avgPrice: number;
  /** 现价 − 均价,单位分(0.1¢ 取整)。 */
  gapCents: number;
  /** 快照里这一边几个池内钱包、多少市值。 */
  wallets: number;
  valueUsd: number;
}

export interface SmartVsOutsideRow extends OppMarket {
  /** 聪明钱押的那一边。 */
  smartSide: 0 | 1;
  /** 聪明钱两边市值差(这一边减另一边,正数)。 */
  smartNetUsd: number;
  smartWallets: [number, number];
  smartUsd: [number, number];
  /** 池外持有人两边市值(前 100 名里不在池子的,下限)。 */
  outsideUsd: [number, number];
  /** 池外持有人押向另一边的净额(正数)。 */
  outsideNetUsd: number;
  /** 池外读数的时刻。 */
  outsideAt: number;
}

export interface TailYieldRow extends OppMarket {
  side: 0 | 1;
  outcome: string | null;
  lead: number;
  entry: number;
  ret: number;
  apr: number;
  secs: number;
  endTs: number;
  /** 公开开关开着时的档位;关着时没有这个字段。 */
  risk?: "low" | "mid" | "high" | null;
}

export interface FollowRow extends OppMarket {
  follow: number;
  /** 同一段里这个市场所有结论(含贵了、别追、不评)。 */
  total: number;
  lastAt: number;
}

export interface OpportunitiesBoard {
  nowSec: number;
  /** 行情快照最新一轮;null = 还没有快照。 */
  asOf: number | null;
  /** 资金流读全了的最后一个整点小时的结束;null = 还没有。 */
  flowEnd: number | null;
  /** 聪明钱持仓快照时刻;旧过 3 小时或没有是 null。 */
  smartAt: number | null;
  /** 池外读数覆盖了几个市场、最早一份的时刻。 */
  outside: { markets: number; oldestAt: number | null };
  /** 结算风险分公开开关开着没有(开着时预设 3 去掉高风险)。 */
  riskPublic: boolean;
  /** 预设 3 因为高风险去掉了几个。 */
  riskDropped: number;
  smartBuying: SmartBuyingRow[];
  smartVsOutside: SmartVsOutsideRow[];
  tailYield: TailYieldRow[];
  follow: FollowRow[];
}

interface LatestRow {
  condition_id: string;
  title: string | null;
  slug: string | null;
  event_slug: string | null;
  event_title: string | null;
  category: string | null;
  subcategory: string | null;
  outcome0: string | null;
  outcome1: string | null;
  price: number | null;
}

const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

function marketOf(r: LatestRow): OppMarket {
  return {
    conditionId: r.condition_id,
    title: r.title,
    slug: r.slug,
    eventSlug: r.event_slug,
    eventTitle: r.event_title,
    category: r.category,
    subcategory: r.subcategory,
    outcome0: r.outcome0,
    outcome1: r.outcome1,
    price: r.price == null ? null : round4(r.price),
  };
}

/** 一层四个金额里流向两边各多少:买第一个结果 + 卖第二个结果算流向第一个结果。 */
export function towardSides(q: FlowQuad): [number, number] {
  return [q[0] + q[3], q[2] + q[1]];
}

function flowEndOf(db: DB): number | null {
  const head = db
    .prepare(
      `SELECT ts FROM series_flow_hour WHERE through >= ts + ${HOUR_SEC}
        ORDER BY ts DESC LIMIT 1`,
    )
    .get() as { ts: number } | undefined;
  return head ? head.ts + HOUR_SEC : null;
}

interface SmartSides {
  at: number;
  byMarket: Map<
    string,
    {
      wallets: [number, number];
      usd: [number, number];
      avg: [number | null, number | null];
    }
  >;
}

function readSmartSides(db: DB, nowSec: number): SmartSides | null {
  const agg = loadHoldingsAggregate(db);
  if (agg.snapshotAt == null || nowSec - agg.snapshotAt > HOLDINGS_STALE_SEC) {
    return null;
  }
  const byMarket: SmartSides["byMarket"] = new Map();
  for (const m of agg.markets) {
    const e = {
      wallets: [0, 0] as [number, number],
      usd: [0, 0] as [number, number],
      avg: [null, null] as [number | null, number | null],
    };
    for (const s of m.sides) {
      e.wallets[s.outcomeIndex] = s.walletCount;
      e.usd[s.outcomeIndex] = Math.round(s.valueUsd);
      e.avg[s.outcomeIndex] = s.avgPrice;
    }
    byMarket.set(m.conditionId, e);
  }
  return { at: agg.snapshotAt, byMarket };
}

const sidePriceOf = (price: number, side: 0 | 1): number =>
  round4(side === 0 ? price : 1 - price);

/** 预设 1。 */
export function smartBuyingRows(
  db: DB,
  nowSec: number,
  end: number | null,
  smart: SmartSides | null,
): SmartBuyingRow[] {
  if (end == null || smart == null) return [];
  const flows = readFlowMarkets(db, nowSec, end, {
    windowHours: OPP_RULES.hours,
    minUsd: 2_000,
  });
  const out: SmartBuyingRow[] = [];
  for (const m of flows.markets) {
    if (!m.smart || m.price == null) continue;
    const [t0, t1] = towardSides(m.smart);
    if (t0 === t1) continue;
    const side: 0 | 1 = t0 > t1 ? 0 : 1;
    const net = Math.abs(t0 - t1);
    const held = smart.byMarket.get(m.conditionId);
    const avg = held?.avg[side] ?? null;
    if (avg == null || !(held!.wallets[side] > 0)) continue;
    const sidePrice = sidePriceOf(m.price, side);
    const gap = sidePrice - avg;
    if (gap > OPP_RULES.chaseMax + 1e-9) continue;
    out.push({
      conditionId: m.conditionId,
      title: m.title,
      slug: m.slug,
      eventSlug: m.eventSlug,
      eventTitle: m.eventTitle,
      category: m.category,
      subcategory: m.subcategory,
      outcome0: m.outcome0,
      outcome1: m.outcome1,
      price: m.price,
      side,
      outcome: side === 0 ? m.outcome0 : m.outcome1,
      netUsd: net,
      towardUsd: side === 0 ? t0 : t1,
      fills: m.smart[4],
      sidePrice,
      avgPrice: round4(avg),
      gapCents: Math.round(gap * 1000) / 10,
      wallets: held!.wallets[side],
      valueUsd: held!.usd[side],
    });
  }
  out.sort(
    (a, b) => b.netUsd - a.netUsd || (a.conditionId < b.conditionId ? -1 : 1),
  );
  return out.slice(0, OPP_RULES.presetCap);
}

/** 预设 2。 */
export function smartVsOutsideRows(
  db: DB,
  nowSec: number,
  smart: SmartSides | null,
  latest: Map<string, LatestRow>,
): { rows: SmartVsOutsideRow[]; markets: number; oldestAt: number | null } {
  const reads = db
    .prepare(
      `SELECT condition_id, out_usd0, out_usd1, exit_at FROM settle_risk
        WHERE out_usd0 IS NOT NULL AND out_usd1 IS NOT NULL AND exit_at >= ?`,
    )
    .all(nowSec - OPP_RULES.outsideFreshSec) as {
    condition_id: string;
    out_usd0: number;
    out_usd1: number;
    exit_at: number;
  }[];
  let oldestAt: number | null = null;
  for (const r of reads) {
    if (oldestAt == null || r.exit_at < oldestAt) oldestAt = r.exit_at;
  }
  const rows: SmartVsOutsideRow[] = [];
  if (smart) {
    for (const r of reads) {
      const s = smart.byMarket.get(r.condition_id);
      const l = latest.get(r.condition_id);
      if (!s || !l) continue;
      const smartNet = s.usd[0] - s.usd[1];
      const outNet = Math.round(r.out_usd0 - r.out_usd1);
      if (
        Math.abs(smartNet) < OPP_RULES.minNetUsd ||
        Math.abs(outNet) < OPP_RULES.minNetUsd ||
        Math.sign(smartNet) === Math.sign(outNet)
      ) {
        continue;
      }
      rows.push({
        ...marketOf(l),
        smartSide: smartNet > 0 ? 0 : 1,
        smartNetUsd: Math.abs(smartNet),
        smartWallets: s.wallets,
        smartUsd: s.usd,
        outsideUsd: [Math.round(r.out_usd0), Math.round(r.out_usd1)],
        outsideNetUsd: Math.abs(outNet),
        outsideAt: r.exit_at,
      });
    }
  }
  rows.sort(
    (a, b) =>
      b.smartNetUsd - a.smartNetUsd || (a.conditionId < b.conditionId ? -1 : 1),
  );
  return {
    rows: rows.slice(0, OPP_RULES.presetCap),
    markets: reads.length,
    oldestAt,
  };
}

/** 预设 3。 */
export function tailYieldRows(
  db: DB,
  nowSec: number,
  latest: Map<string, LatestRow>,
  riskPublic: boolean,
): { rows: TailYieldRow[]; dropped: number } {
  const board = readYieldBoard(db, nowSec);
  const tiers = riskPublic
    ? new Map(
        (
          db.prepare("SELECT condition_id, tier FROM settle_risk").all() as {
            condition_id: string;
            tier: string;
          }[]
        ).map((r) => [r.condition_id, r.tier]),
      )
    : null;
  let dropped = 0;
  const rows: TailYieldRow[] = [];
  for (const t of board.tail) {
    if (t.apr == null || t.ret == null || t.secs <= 0) continue;
    const tier = tiers?.get(t.conditionId) ?? null;
    if (tier === "high") {
      dropped += 1;
      continue;
    }
    const l = latest.get(t.conditionId);
    rows.push({
      conditionId: t.conditionId,
      title: t.title,
      slug: l?.slug ?? null,
      eventSlug: t.eventSlug,
      eventTitle: t.eventTitle,
      category: t.category,
      subcategory: t.subcategory,
      outcome0: l?.outcome0 ?? null,
      outcome1: l?.outcome1 ?? null,
      price: l?.price == null ? null : round4(l.price),
      side: t.side,
      outcome: t.outcome,
      lead: t.lead,
      entry: t.entry,
      ret: t.ret,
      apr: t.apr,
      secs: t.secs,
      endTs: t.endTs,
      ...(tiers
        ? { risk: tier === "mid" ? "mid" : tier === "low" ? "low" : null }
        : {}),
    });
  }
  rows.sort(
    (a, b) => b.apr - a.apr || (a.conditionId < b.conditionId ? -1 : 1),
  );
  return { rows: rows.slice(0, OPP_RULES.presetCap), dropped };
}

/** 预设 4。 */
export function followRows(db: DB, nowSec: number): FollowRow[] {
  const rows = db
    .prepare(
      `SELECT v.condition_id AS cid,
              SUM(v.verdict = 'follow') AS follow, COUNT(*) AS total, MAX(v.created_at) AS last_at,
              l.title, l.slug, l.event_slug, l.event_title, l.category, l.subcategory,
              COALESCE(l.outcome0, m.outcome0) AS outcome0, COALESCE(l.outcome1, m.outcome1) AS outcome1,
              l.price, m.title AS m_title, m.slug AS m_slug, m.event_slug AS m_event_slug
         FROM follow_verdicts v
         LEFT JOIN market_latest l ON l.condition_id = v.condition_id
         LEFT JOIN series_market m ON m.condition_id = v.condition_id
        WHERE v.created_at >= ?
        GROUP BY v.condition_id
       HAVING follow > 0
        ORDER BY follow DESC, v.condition_id
        LIMIT ?`,
    )
    .all(nowSec - OPP_RULES.hours * HOUR_SEC, OPP_RULES.presetCap) as {
    cid: string;
    follow: number;
    total: number;
    last_at: number;
    title: string | null;
    slug: string | null;
    event_slug: string | null;
    event_title: string | null;
    category: string | null;
    subcategory: string | null;
    outcome0: string | null;
    outcome1: string | null;
    price: number | null;
    m_title: string | null;
    m_slug: string | null;
    m_event_slug: string | null;
  }[];
  return rows.map((r) => ({
    conditionId: r.cid,
    title: r.title ?? r.m_title,
    slug: r.slug ?? r.m_slug,
    eventSlug: r.event_slug ?? r.m_event_slug,
    eventTitle: r.event_title,
    category: r.category,
    subcategory: r.subcategory,
    outcome0: r.outcome0,
    outcome1: r.outcome1,
    price: r.price == null ? null : round4(r.price),
    follow: r.follow,
    total: r.total,
    lastAt: r.last_at,
  }));
}

export function readOpportunities(db: DB, nowSec: number): OpportunitiesBoard {
  const asOf =
    (
      db.prepare("SELECT MAX(seen_at) AS at FROM market_latest").get() as {
        at: number | null;
      }
    ).at ?? null;
  const latest = new Map(
    (
      db
        .prepare(
          `SELECT condition_id, title, slug, event_slug, event_title, category, subcategory,
                  outcome0, outcome1, price
             FROM market_latest`,
        )
        .all() as LatestRow[]
    ).map((r) => [r.condition_id, r]),
  );
  const end = flowEndOf(db);
  const smart = readSmartSides(db, nowSec);
  const riskPublic = getSettleRiskPublic(db);
  const vs = smartVsOutsideRows(db, nowSec, smart, latest);
  const tail = tailYieldRows(db, nowSec, latest, riskPublic);
  const ladder = ladderEdgeByMarket(readLadderInversions(db, nowSec));
  const withLadder = <T extends OppMarket>(rows: T[]): T[] =>
    ladder.size === 0
      ? rows
      : rows.map((r) => {
          const l = ladder.get(r.conditionId);
          return l ? { ...r, ladder: l } : r;
        });
  return {
    nowSec,
    asOf,
    flowEnd: end,
    smartAt: smart?.at ?? null,
    outside: { markets: vs.markets, oldestAt: vs.oldestAt },
    riskPublic,
    riskDropped: tail.dropped,
    smartBuying: withLadder(smartBuyingRows(db, nowSec, end, smart)),
    smartVsOutside: withLadder(vs.rows),
    tailYield: withLadder(tail.rows),
    follow: withLadder(followRows(db, nowSec)),
  };
}
