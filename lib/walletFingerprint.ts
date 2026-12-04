import type { DB } from "./db";
import { orderRuleOf, type OrderRule } from "./orders/feedOrders";
import { readFoldedOrders } from "./orders/recordLayers";

// 行为指纹 · 限池内(第二梯队八件套,2026-08-28,设计
// docs/plans/2026-08-28-tier2-octet-design.md §四):池内钱包的交易风格,
// 从本地告警台账一趟扫出 —— 可解释规则型标签,**拒绝黑盒聚类**(每个标签
// 都能一句话说清判定条件,读者可自行核对;k-means 的簇没有这个性质)。
// 零上游:只读 alerts(90 天窗,large/smart —— consensus 组 payload 无
// side/marketCtx,风格轴不适用)与 smart_wallets。
// 标签是稳定 ASCII 键,中文/英文译名在页面侧逐键写死(scorecardLabel 先例
// —— i18n coverage 闸只认页面里的静态 t() 字面量)。

export interface WalletStyle {
  wallet: string;
  alerts: number;
  medPriceCents: number;
  medUsd: number;
  sellShare: number;
  /** 中位距结算小时;marketCtx 缺失过半时 null(不硬造时钟轴)。 */
  medHoursToEnd: number | null;
  winRate: number | null;
  tags: string[];
}

export const STYLE_MIN_ALERTS = 5;
const WINDOW_DAYS = 90;
// 标签阈值(可解释性即合约,改动须同步页面译名 tooltip):
const LONGSHOT_MAX_CENTS = 35; // 冷门猎手
const FAVORITE_MIN_CENTS = 65; // 热门守卫
const HAMMER_MIN_USD = 50_000; // 重锤
const LASTCALL_MAX_H = 6; // 临场
const INTRADAY_MAX_H = 48; // 隔日
const TWOWAY_MIN_SELL = 0.3; // 双向

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** 一趟扫描 → 池内钱包风格表(键 = lowercase 地址)。 */
export function buildPoolStyles(
  db: DB,
  opts: { nowSec?: number; days?: number } = {},
): Map<string, WalletStyle> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const days = opts.days ?? WINDOW_DAYS;
  const pool = new Map<string, number | null>();
  for (const r of db
    .prepare("SELECT address, win_rate FROM smart_wallets")
    .all() as { address: string; win_rate: number | null }[]) {
    pool.set(r.address.toLowerCase(), r.win_rate);
  }
  if (pool.size === 0) return new Map();

  const acc = new Map<
    string,
    {
      prices: number[];
      usds: number[];
      sells: number;
      hours: number[];
      n: number;
    }
  >();
  const rows = db
    .prepare(
      `SELECT payload FROM alerts
        WHERE created_at >= ? AND type IN ('large','smart')`,
    )
    .all(nowSec - days * 86_400) as { payload: string | null }[];
  for (const r of rows) {
    if (!r.payload) continue;
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    const w =
      typeof p.proxyWallet === "string" ? p.proxyWallet.toLowerCase() : null;
    if (!w || !pool.has(w)) continue;
    if (typeof p.price !== "number" || typeof p.size !== "number") continue;
    const a = acc.get(w) ?? { prices: [], usds: [], sells: 0, hours: [], n: 0 };
    acc.set(w, a);
    a.n++;
    a.prices.push(p.price);
    a.usds.push(p.size * p.price);
    if (p.side === "SELL") a.sells++;
    const ctx = p.marketCtx as { hoursToEnd?: unknown } | undefined;
    if (ctx && typeof ctx.hoursToEnd === "number") a.hours.push(ctx.hoursToEnd);
  }

  const out = new Map<string, WalletStyle>();
  for (const [wallet, a] of acc) {
    if (a.n < STYLE_MIN_ALERTS) continue;
    const medPriceCents = (median(a.prices) ?? 0) * 100;
    const medUsd = median(a.usds) ?? 0;
    const sellShare = a.sells / a.n;
    // 时钟轴要求覆盖过半 —— 缺 marketCtx 的老告警不该被少数几条带偏。
    const medHoursToEnd = a.hours.length * 2 >= a.n ? median(a.hours) : null;
    const tags: string[] = [];
    if (medPriceCents <= LONGSHOT_MAX_CENTS) tags.push("longshot");
    else if (medPriceCents >= FAVORITE_MIN_CENTS) tags.push("favorite");
    else tags.push("midrange");
    if (medHoursToEnd != null) {
      if (medHoursToEnd <= LASTCALL_MAX_H) tags.push("lastcall");
      else if (medHoursToEnd <= INTRADAY_MAX_H) tags.push("intraday");
      else tags.push("longhaul");
    }
    if (medUsd >= HAMMER_MIN_USD) tags.push("hammer");
    if (sellShare >= TWOWAY_MIN_SELL) tags.push("twoway");
    out.set(wallet, {
      wallet,
      alerts: a.n,
      medPriceCents,
      medUsd,
      sellShare,
      medHoursToEnd,
      winRate: pool.get(wallet) ?? null,
      tags,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 按合单的并列读数(拆单聚合 S25,P23)
//
// 读 buildPoolStyles 的同一批行(池内钱包近 90 天的大额、聪明钱提醒,载荷里有价格和数量),按
// P21 的折叠规则折成合单(lib/orders/recordLayers.ts 的 readFoldedOrders:引擎记的按合单、归不到
// 的现切、首尾相接的并进引擎的合单),记合单数和合单金额的中位数。只给 /manage「合单校准」的对照
// 卡片看:风格标签(「重锤」照旧按单笔的中位数判)、buildPoolStyles 和 /api/wallet 都不变。

/** 一个池内钱包两种口径的读数。只列风格表里有的钱包(提醒数够 STYLE_MIN_ALERTS 的)。 */
export interface PoolOrderStyle {
  wallet: string;
  /** 风格表的提醒数(buildPoolStyles 的 alerts:同一笔成交的大额、聪明钱两条行各算一条)。 */
  alerts: number;
  /** 同一批行折成的合单数。 */
  orders: number;
  /** 风格表的金额中位数(按单笔)。 */
  medUsd: number;
  /** 合单金额的中位数。 */
  medOrderUsd: number;
  /** 「重锤」按单笔判(风格表照旧用的就是这个)。 */
  hammerByFill: boolean;
  /** 「重锤」按合单判。 */
  hammerByOrder: boolean;
}

/** 池内钱包两种口径的读数(键 = lowercase 地址)。只读,零上游。 */
export function buildPoolOrderStyles(
  db: DB,
  opts: { nowSec?: number; days?: number } = {},
): Map<string, PoolOrderStyle> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const days = opts.days ?? WINDOW_DAYS;
  const styles = buildPoolStyles(db, { nowSec, days });
  if (styles.size === 0) return new Map();
  const usds = new Map<string, number[]>();
  for (const o of readFoldedOrders(db, nowSec, {
    days,
    keep: (r) =>
      r.wallet != null &&
      styles.has(r.wallet) &&
      r.price != null &&
      r.size != null,
  })) {
    const list = usds.get(o.wallet);
    if (list) list.push(o.usd);
    else usds.set(o.wallet, [o.usd]);
  }
  const out = new Map<string, PoolOrderStyle>();
  for (const [wallet, st] of styles) {
    const list = usds.get(wallet) ?? [];
    const medOrderUsd = median(list) ?? 0;
    out.set(wallet, {
      wallet,
      alerts: st.alerts,
      orders: list.length,
      medUsd: st.medUsd,
      medOrderUsd,
      hammerByFill: st.tags.includes("hammer"),
      hammerByOrder: medOrderUsd >= HAMMER_MIN_USD,
    });
  }
  return out;
}

/** 对照卡片两张表各列几行。 */
export const STYLE_COMPARE_TOP = 20;

/** /manage「合单校准」的风格标签对照卡片。 */
export interface StyleCompareReport {
  windowDays: number;
  minAlerts: number;
  hammerUsd: number;
  /** 现在的合单规则(现切的段按它切)。 */
  rule: OrderRule;
  /** 风格表里的钱包数。 */
  wallets: number;
  /** 「重锤」两种口径各判了几个、两种都判的几个。 */
  hammer: { byFill: number; byOrder: number; both: number };
  /** 两种口径下「重锤」判得不一样的钱包一共几个。 */
  differs: number;
  /** 判得不一样的钱包,两个中位数差得最多的在前。 */
  hammerDiffers: PoolOrderStyle[];
  /** 合单数比提醒数少得最多的钱包。 */
  topDrops: PoolOrderStyle[];
}

export function readStyleCompareReport(
  db: DB,
  nowSec: number,
): StyleCompareReport {
  const rows = [...buildPoolOrderStyles(db, { nowSec }).values()];
  const differs = rows
    .filter((r) => r.hammerByFill !== r.hammerByOrder)
    .sort(
      (a, b) =>
        Math.abs(b.medOrderUsd - b.medUsd) -
          Math.abs(a.medOrderUsd - a.medUsd) || (a.wallet < b.wallet ? -1 : 1),
    );
  const topDrops = rows
    .filter((r) => r.alerts > r.orders)
    .sort(
      (a, b) =>
        b.alerts - b.orders - (a.alerts - a.orders) ||
        b.alerts - a.alerts ||
        (a.wallet < b.wallet ? -1 : 1),
    )
    .slice(0, STYLE_COMPARE_TOP);
  return {
    windowDays: WINDOW_DAYS,
    minAlerts: STYLE_MIN_ALERTS,
    hammerUsd: HAMMER_MIN_USD,
    rule: orderRuleOf(db),
    wallets: rows.length,
    hammer: {
      byFill: rows.filter((r) => r.hammerByFill).length,
      byOrder: rows.filter((r) => r.hammerByOrder).length,
      both: rows.filter((r) => r.hammerByFill && r.hammerByOrder).length,
    },
    differs: differs.length,
    hammerDiffers: differs.slice(0, STYLE_COMPARE_TOP),
    topDrops,
  };
}

export interface SimilarWallet {
  wallet: string;
  distance: number;
}

/**
 * 池内最近邻:z 分数特征(中位价 / log 中位额 / 时钟 / 胜率)欧氏距离。
 * 缺失特征(时钟 null / 胜率 null)以池中位数顶替 —— 缺数据钱包退化为
 * 「平均风格」而不是被排除。
 */
export function similarWallets(
  styles: Map<string, WalletStyle>,
  address: string,
  k = 3,
): SimilarWallet[] {
  const me = styles.get(address.toLowerCase());
  if (!me || styles.size < 2) return [];
  const all = [...styles.values()];
  const feats = (s: WalletStyle): (number | null)[] => [
    s.medPriceCents,
    Math.log10(Math.max(1, s.medUsd)),
    s.medHoursToEnd,
    s.winRate,
  ];
  const dims = feats(me).length;
  const cols: number[][] = Array.from({ length: dims }, () => []);
  for (const s of all) {
    feats(s).forEach((v, i) => {
      if (v != null && Number.isFinite(v)) cols[i].push(v);
    });
  }
  const fill = cols.map((c) => median(c) ?? 0);
  const mean = cols.map((c, i) =>
    c.length > 0 ? c.reduce((s, v) => s + v, 0) / c.length : fill[i],
  );
  const sd = cols.map((c, i) => {
    if (c.length < 2) return 1;
    const m = mean[i];
    return Math.max(
      Math.sqrt(c.reduce((s, v) => s + (v - m) ** 2, 0) / (c.length - 1)),
      1e-9,
    );
  });
  const vec = (s: WalletStyle): number[] =>
    feats(s).map((v, i) => (((v ?? fill[i]) as number) - mean[i]) / sd[i]);
  const mine = vec(me);
  return all
    .filter((s) => s.wallet !== me.wallet)
    .map((s) => {
      const v = vec(s);
      const d = Math.sqrt(v.reduce((sum, x, i) => sum + (x - mine[i]) ** 2, 0));
      return { wallet: s.wallet, distance: d };
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, k);
}
