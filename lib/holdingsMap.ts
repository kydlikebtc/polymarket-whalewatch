import type { DB } from "./db";
import { categoriesFor } from "./eventCategory";
import { filterCatKey } from "./siteFilterRules";
import type { HoldingMarket } from "./smartPositions";

// 聪明钱仓位地图(图表化 V24,2026-11-13):持仓榜(/holdings)最上面那张方块树图的数。
// 读的是持仓榜同一份汇总(loadHoldingsAggregate:最新一张快照,人头门槛、对冲两边都
// 不算,和下面的表一个口径),不跟页面的筛选走,整张快照。两种分法:
//   - 按品类:一块是一个市场的一边(押 Yes 的聪明钱、押 No 的聪明钱各是一块),面积是
//     这一边的现值合计,组是市场所在事件的品类(event_category,没有的是「其他」)。
//     现值最大的 MAP_TILES 块。
//   - 按钱包:一组是一个钱包,一块是它的一个仓(市场的一边),现值最大的 MAP_WALLETS 个
//     钱包,每个最多 MAP_PER_WALLET 块;组上写着这个钱包所有仓(不只画出来的)的合计。
// 颜色由页面按浮盈亏 %(现值 ÷ 成本 − 1)上。只是展示。

/** 按品类最多给几块(页面再按地方大小少画)。 */
export const MAP_TILES = 120;
/** 按钱包:几个钱包、每个几块。 */
export const MAP_WALLETS = 12;
export const MAP_PER_WALLET = 10;

export interface MapTile {
  conditionId: string;
  outcomeIndex: 0 | 1;
  title: string;
  /**
   * 块上写的短名:多结果事件里的市场写档名(group_item_title,下一轮脑暴 W6),别的同 title。
   * 悬停照旧给整句问题。
   */
  short: string;
  outcome: string;
  valueUsd: number;
  costUsd: number;
  unrealizedUsd: number;
  /** 这一边算了几个钱包的人头(按钱包分时是 1)。 */
  wallets: number;
}

/** 块上的短名:有档名、有事件名、事件名和问题不同才用档名。 */
function shortTitle(m: HoldingMarket): string {
  const item = (m.groupItemTitle ?? "").trim();
  const event = (m.eventTitle ?? "").trim();
  return item && event && event !== m.title ? item : m.title;
}

export interface MapCatGroup {
  /** filterCatKey:gamma 的品类名,没有品类的是 other。 */
  key: string;
  /** 原始品类名;null = 没有品类。 */
  category: string | null;
  tiles: MapTile[];
}

export interface MapWalletGroup {
  wallet: string;
  name: string | null;
  /** 这个钱包所有算了人头的仓的合计(不只画出来的)。 */
  valueUsd: number;
  costUsd: number;
  unrealizedUsd: number;
  positions: number;
  tiles: MapTile[];
}

export interface HoldingsMap {
  byCat: MapCatGroup[];
  byWallet: MapWalletGroup[];
  /** 快照里一共几块(市场的一边)、几个钱包可以画。 */
  sides: number;
  wallets: number;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

const byValue = (a: MapTile, b: MapTile): number =>
  b.valueUsd - a.valueUsd ||
  a.conditionId.localeCompare(b.conditionId) ||
  a.outcomeIndex - b.outcomeIndex;

/** 纯函数:汇总好的市场 + 每个事件的品类 → 地图的两种分法。 */
export function buildHoldingsMap(
  markets: readonly HoldingMarket[],
  categoryOf: (eventSlug: string) => string | null,
): HoldingsMap {
  const sides: (MapTile & { cat: string | null })[] = [];
  const wallets = new Map<
    string,
    Omit<MapWalletGroup, "tiles"> & { tiles: MapTile[] }
  >();
  for (const m of markets) {
    const cat = categoryOf(m.eventSlug);
    for (const s of m.sides) {
      if (!(s.valueUsd > 0)) continue;
      sides.push({
        conditionId: m.conditionId,
        outcomeIndex: s.outcomeIndex,
        title: m.title,
        short: shortTitle(m),
        outcome: s.outcome,
        valueUsd: round2(s.valueUsd),
        costUsd: round2(s.costUsd),
        unrealizedUsd: round2(s.unrealizedUsd),
        wallets: s.walletCount,
        cat,
      });
      for (const w of s.wallets) {
        let g = wallets.get(w.wallet);
        if (!g) {
          g = {
            wallet: w.wallet,
            name: w.name,
            valueUsd: 0,
            costUsd: 0,
            unrealizedUsd: 0,
            positions: 0,
            tiles: [],
          };
          wallets.set(w.wallet, g);
        }
        if (g.name == null && w.name) g.name = w.name;
        g.valueUsd += w.valueUsd;
        g.costUsd += w.costUsd;
        g.unrealizedUsd += w.unrealizedUsd;
        g.positions += 1;
        if (w.valueUsd > 0) {
          g.tiles.push({
            conditionId: m.conditionId,
            outcomeIndex: s.outcomeIndex,
            title: m.title,
            short: shortTitle(m),
            outcome: s.outcome,
            valueUsd: round2(w.valueUsd),
            costUsd: round2(w.costUsd),
            unrealizedUsd: round2(w.unrealizedUsd),
            wallets: 1,
          });
        }
      }
    }
  }

  sides.sort(byValue);
  const groups = new Map<string, MapCatGroup>();
  for (const { cat, ...tile } of sides.slice(0, MAP_TILES)) {
    const key = filterCatKey(cat);
    let g = groups.get(key);
    if (!g) {
      g = { key, category: cat || null, tiles: [] };
      groups.set(key, g);
    }
    g.tiles.push(tile);
  }
  const sum = (g: MapCatGroup): number =>
    g.tiles.reduce((a, x) => a + x.valueUsd, 0);
  const byCat = [...groups.values()].sort(
    (a, b) => sum(b) - sum(a) || a.key.localeCompare(b.key),
  );

  const drawable = [...wallets.values()].filter((g) => g.tiles.length > 0);
  const byWallet = drawable
    .sort((a, b) => b.valueUsd - a.valueUsd || a.wallet.localeCompare(b.wallet))
    .slice(0, MAP_WALLETS)
    .map((g) => ({
      ...g,
      valueUsd: round2(g.valueUsd),
      costUsd: round2(g.costUsd),
      unrealizedUsd: round2(g.unrealizedUsd),
      tiles: g.tiles.sort(byValue).slice(0, MAP_PER_WALLET),
    }));

  return { byCat, byWallet, sides: sides.length, wallets: drawable.length };
}

let memo: { markets: readonly HoldingMarket[]; map: HoldingsMap } | null = null;

/**
 * 持仓榜汇总 → 地图。汇总那一份(loadHoldingsAggregate)换了快照才是新的数组,这里按它记
 * 一份:同一张快照只查一次品类、只排一次。
 */
export function readHoldingsMap(
  db: DB,
  markets: readonly HoldingMarket[],
): HoldingsMap {
  if (memo?.markets === markets) return memo.map;
  const cats = categoriesFor(
    db,
    markets.map((m) => m.eventSlug),
  );
  const map = buildHoldingsMap(markets, (slug) => cats[slug]?.category ?? null);
  memo = { markets, map };
  return map;
}
