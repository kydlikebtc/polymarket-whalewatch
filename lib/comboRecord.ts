import {
  comboHead,
  legEndSec,
  loadComboFills,
  REFRESH_WINDOW_SEC,
  type ComboFillView,
  type ComboLeg,
} from "./comboFills";
import {
  COMBO_KEEP_DAYS,
  COMBO_RECORD_GRACE_DAYS,
  COMBO_RECORD_MIN_DAYS,
} from "./comboRules";
import type { DB } from "./db";
import { clusteredInterval } from "./outcomeStats";

// 组合单结算战绩(U4,2026-11-04)。/combos 一直把「腿价乘积」和成交价比它高出的
// 「溢价」标成未验证;这里拿已经结算的组合单对一遍:按腿数、同场 / 跨场分组,
// 实际全中率和平均成交价、平均腿价乘积比。**只是展示**:不进告警、信号、策略和
// 战绩,不改任何公开数字。只读本地库(combo_fills / combos / combo_legs,留 90 天)。
//
// 口径(每一条都是为了不让样本偏向一边):
//   - 一个组合单算一次。只看买「全中」那边的买入:它的成交价就是市场给全中的
//     概率。价格取这些买入按股数加权的均价。只有反方向买入、或不知道买的哪边的
//     组合单不算。
//   - 等最晚那条腿结束 COMBO_RECORD_GRACE_DAYS 天后才进统计,赢的输的一样等。
//     一条腿输了整单就输(comboResult),全中却要等最后一条腿:按「已经有结果」
//     挑样本,先输的先进来,全中率被压低。按结束时间挑,挑的时候还不知道输赢。
//   - 引擎只刷新最近 REFRESH_WINDOW_SEC 里有成交的组合单。最晚那条腿结束得比
//     「第一笔成交 + 这个窗口」还晚的,输了看得到、赢了可能看不到,不算。用第一笔
//     而不是最后一笔:还活着的组合单才有人接着买,按最后一笔算窗口,活下来的会
//     多进来。
//   - 到了时间还没结算完(争议、延期)和部分赔付的不算,单独计数。
//   - 区间按天聚类:同一天定输赢的组合单常押着同一批比赛,不是独立样本,有效
//     样本量取定输赢的天数(clusteredInterval)。天数不到 COMBO_RECORD_MIN_DAYS
//     只标样本不足,不下结论。
//   - 腿价乘积只用成交后 COMBO_PRODUCT_MAX_LAG_MIN 分钟内读到腿价的买入
//     (ComboFillView.legsProduct 已经按这个筛好),跟这一批组合单自己的全中率比。
//   - 不计手续费。

/** 分组,按这个顺序给;每一组都给,没有组合单的 combos = 0。 */
export const RECORD_GROUP_KEYS = [
  "all",
  "legs2",
  "legs3",
  "legs4",
  "legs5plus",
  "sameGame",
  "crossGame",
  "mixed",
] as const;
export type ComboRecordGroupKey = (typeof RECORD_GROUP_KEYS)[number];

/**
 * 一个价格和实际全中率的 95% 区间比:高于区间 / 落在区间里 / 低于区间;天数不够
 * 一律 thin(样本不足)。
 */
export type RecordVerdict = "thin" | "above" | "inside" | "below";

export type ComboScope = "sameGame" | "crossGame" | "mixed";

/** 腿价乘积子样本:成交后不久就读到腿价的那些组合单,自己的全中率另算。 */
export interface ComboRecordProduct {
  combos: number;
  hits: number;
  days: number;
  hitRate: number;
  lo: number;
  hi: number;
  /** 这些组合单在读腿价前后那几笔买入的均价(和腿价乘积是同一时刻的)。 */
  avgPrice: number;
  avgProduct: number;
  /** 平均腿价乘积和这一批的全中率区间比。 */
  verdict: RecordVerdict;
}

export interface ComboRecordGroup {
  key: ComboRecordGroupKey;
  /** 进统计的组合单个数(赢 + 输)。 */
  combos: number;
  /** 其中全中的。 */
  hits: number;
  /** 这些组合单定输赢的不同日子数(UTC),即区间用的有效样本量。 */
  days: number;
  hitRate: number | null;
  /** 全中率的 95% 区间(按天聚类)。 */
  lo: number | null;
  hi: number | null;
  /** 每个组合单的均价再平均(一个组合单算一次)。 */
  avgPrice: number | null;
  /** 平均成交价和全中率区间比。 */
  verdict: RecordVerdict;
  /** 这一组里没有一个组合单有同一时刻的腿价乘积 = null。 */
  product: ComboRecordProduct | null;
}

/** 收录了、却不进统计的组合单,各自为什么。 */
export interface ComboRecordCounts {
  /** 进了统计的(= 「全部」那一组的 combos)。 */
  counted: number;
  /** 全部腿结算了,但有腿既不是赢也不是输,只赔一部分。 */
  partial: number;
  /** 最晚那条腿结束还不满宽限期。 */
  pending: number;
  /** 过了宽限期还没结算完(争议、延期或引擎没刷到)。 */
  overdue: number;
  /** 有腿没写结束时间,或结束得太晚,引擎那时已经不刷新了。 */
  unobservable: number;
  /** 腿查到了,但没有买全中那边的成交(只有反方向的,或不知道买的哪边)。 */
  noYesBuy: number;
  /** 腿还没查到。 */
  noLegs: number;
}

export interface ComboRecord {
  groups: ComboRecordGroup[];
  counts: ComboRecordCounts;
}

/**
 * 纯函数:同场 / 跨场。按腿的事件(event slug)分:全部同一个事件 = 同场,两两
 * 不同 = 跨场,其余 = 部分同场。腿没有事件信息的,当成自己单独一场。
 */
export function comboScope(legs: Pick<ComboLeg, "eventSlug">[]): ComboScope {
  const keys = legs.map((l, i) => l.eventSlug.trim() || `#${i}`);
  const distinct = new Set(keys).size;
  if (legs.length > 1 && distinct === 1) return "sameGame";
  if (distinct === legs.length) return "crossGame";
  return "mixed";
}

function legsGroup(n: number): ComboRecordGroupKey | null {
  if (n < 2) return null;
  if (n === 2) return "legs2";
  if (n === 3) return "legs3";
  if (n === 4) return "legs4";
  return "legs5plus";
}

/**
 * 定输赢的时刻:输了 = 最早输掉的那条腿结算的时刻,赢了 = 最后一条腿结算的时刻;
 * 上游没给结算时刻就用读到这个结果的时刻。
 */
function decidedAt(legs: ComboLeg[], hit: boolean, readAt: number): number {
  let at: number | null = null;
  for (const l of legs) {
    if (l.resolvedAt == null) continue;
    if (hit) at = Math.max(at ?? 0, l.resolvedAt);
    else if (l.status === "RESOLVED_LOSS") {
      at = Math.min(at ?? Number.POSITIVE_INFINITY, l.resolvedAt);
    }
  }
  return at ?? readAt;
}

/** 按股数加权的均价(usd = 股数 × 价格)。 */
function avgFillPrice(fills: ComboFillView[]): number {
  let shares = 0;
  let usd = 0;
  for (const f of fills) {
    shares += f.size;
    usd += f.usd;
  }
  return usd / shares;
}

interface Settled {
  legs: number;
  scope: ComboScope;
  hit: boolean;
  /** 定输赢那天(UTC 日序号),聚类用。 */
  day: number;
  price: number;
  product: { price: number; product: number } | null;
}

const mean = (xs: number[]): number =>
  xs.reduce((a, b) => a + b, 0) / xs.length;

function verdictOf(
  value: number,
  lo: number,
  hi: number,
  days: number,
): RecordVerdict {
  if (days < COMBO_RECORD_MIN_DAYS) return "thin";
  if (value > hi) return "above";
  if (value < lo) return "below";
  return "inside";
}

function tally(rows: Settled[], key: ComboRecordGroupKey): ComboRecordGroup {
  if (rows.length === 0) {
    return {
      key,
      combos: 0,
      hits: 0,
      days: 0,
      hitRate: null,
      lo: null,
      hi: null,
      avgPrice: null,
      verdict: "thin",
      product: null,
    };
  }
  const hits = rows.filter((r) => r.hit).length;
  const days = new Set(rows.map((r) => r.day)).size;
  const { lo, hi } = clusteredInterval(hits, rows.length, days);
  const avgPrice = mean(rows.map((r) => r.price));
  const sub = rows.filter((r) => r.product != null);
  let product: ComboRecordProduct | null = null;
  if (sub.length > 0) {
    const sHits = sub.filter((r) => r.hit).length;
    const sDays = new Set(sub.map((r) => r.day)).size;
    const si = clusteredInterval(sHits, sub.length, sDays);
    const avgProduct = mean(sub.map((r) => r.product!.product));
    product = {
      combos: sub.length,
      hits: sHits,
      days: sDays,
      hitRate: sHits / sub.length,
      lo: si.lo,
      hi: si.hi,
      avgPrice: mean(sub.map((r) => r.product!.price)),
      avgProduct,
      verdict: verdictOf(avgProduct, si.lo, si.hi, sDays),
    };
  }
  return {
    key,
    combos: rows.length,
    hits,
    days,
    hitRate: hits / rows.length,
    lo,
    hi,
    avgPrice,
    verdict: verdictOf(avgPrice, lo, hi, days),
    product,
  };
}

function inGroup(s: Settled, key: ComboRecordGroupKey): boolean {
  if (key === "all") return true;
  if (key === "sameGame" || key === "crossGame" || key === "mixed") {
    return s.scope === key;
  }
  return legsGroup(s.legs) === key;
}

/**
 * 纯函数:收录的组合单成交(loadComboFills,含卖出和反方向的)→ 结算战绩。
 * 口径见文件头。
 */
export function buildComboRecord(
  fills: ComboFillView[],
  nowSec: number,
): ComboRecord {
  const byCombo = new Map<string, ComboFillView[]>();
  for (const f of fills) {
    const list = byCombo.get(f.comboId);
    if (list) list.push(f);
    else byCombo.set(f.comboId, [f]);
  }
  const counts: ComboRecordCounts = {
    counted: 0,
    partial: 0,
    pending: 0,
    overdue: 0,
    unobservable: 0,
    noYesBuy: 0,
    noLegs: 0,
  };
  const grace = COMBO_RECORD_GRACE_DAYS * 86_400;
  const settled: Settled[] = [];
  for (const list of byCombo.values()) {
    // 同一个组合单的每一笔配的是同一份腿(loadComboFills 按组合单读)。
    const legs = list.find((f) => f.legs != null && f.legs.length > 0)?.legs;
    if (!legs) {
      counts.noLegs++;
      continue;
    }
    const yes = list.filter((f) => f.side === "BUY" && f.pick === "yes");
    if (yes.length === 0) {
      counts.noYesBuy++;
      continue;
    }
    let horizon: number | null = 0;
    for (const l of legs) {
      const end = legEndSec(l.endDate);
      if (end == null) {
        horizon = null;
        break;
      }
      horizon = Math.max(horizon, end);
    }
    let firstTs = Number.POSITIVE_INFINITY;
    for (const f of list) firstTs = Math.min(firstTs, f.ts);
    const due = horizon == null ? null : horizon + grace;
    if (due == null || due > firstTs + REFRESH_WINDOW_SEC) {
      counts.unobservable++;
      continue;
    }
    if (due > nowSec) {
      counts.pending++;
      continue;
    }
    // 买全中那边的成交,result 就是组合单自己的结果(全中那边的角度)。
    const result = yes[0].result;
    if (result === "partial") {
      counts.partial++;
      continue;
    }
    if (result !== "won" && result !== "lost") {
      counts.overdue++;
      continue;
    }
    const hit = result === "won";
    const withProduct = yes.filter((f) => f.legsProduct != null);
    settled.push({
      legs: legs.length,
      scope: comboScope(legs),
      hit,
      day: Math.floor(decidedAt(legs, hit, yes[0].legsAt ?? nowSec) / 86_400),
      price: avgFillPrice(yes),
      product:
        withProduct.length > 0
          ? {
              price: avgFillPrice(withProduct),
              product: withProduct[0].legsProduct as number,
            }
          : null,
    });
  }
  counts.counted = settled.length;
  return {
    groups: RECORD_GROUP_KEYS.map((key) =>
      tally(
        settled.filter((s) => inGroup(s, key)),
        key,
      ),
    ),
    counts,
  };
}

let memo: { key: string; record: ComboRecord } | null = null;

/**
 * 读库:收录的全部组合单成交(留 COMBO_KEEP_DAYS 天)→ 结算战绩。按库里的变化和
 * 钟点记一份(到期与否随时间走,一小时内的差别不要紧)。/api/combos 与对外
 * /api/combo-radar 共用。
 */
export function loadComboRecord(db: DB, nowSec: number): ComboRecord {
  const key = `${db.name}:${comboHead(db)}:${Math.floor(nowSec / 3600)}`;
  if (memo?.key !== key) {
    memo = {
      key,
      record: buildComboRecord(
        loadComboFills(db, nowSec - COMBO_KEEP_DAYS * 86_400),
        nowSec,
      ),
    };
  }
  return memo.record;
}

/** 测试用:清掉记下的那一份。 */
export function __resetComboRecordMemo(): void {
  memo = null;
}
