import type {
  BoardWhaleRow,
  PoolWhaleRow,
  WhaleBoardTable,
} from "../../lib/whalesBoard";

// 鲸鱼页的钱包分布散点(图表化 V22,2026-11-13)的图模型。纯函数,有测试。
//
// 一个钱包一个点:横轴是这段时间的盈亏(对称对数),纵轴是本站读到的胜率,面积是现在的敞口。
//   - 池内(蓝):聪明钱池的钱包,盈亏是本站从上游 1 个月盈亏曲线算的近 7 天 / 近 30 天
//     (wallet_stats.pnl_7d / pnl_30d),胜率和池子表同一个数,敞口是持仓快照。
//   - 官方榜(橙):Polymarket 的周榜(7 天)或月榜(30 天)上的钱包,盈亏是榜上写的那个数;
//     胜率是本站读过它才有(候选、以前读过的),敞口只有池内的才知道,其余画最小的点。
//   - 两个都看:同时在池子和榜上的钱包只画一次,画成池内的蓝点(盈亏用本站那一份,两边
//     对得上口径的是池子表)。
// 没有盈亏或者没有胜率的不画(各数几个,页面写出来);做市商没有胜率,自然不在图上。
// 名字写在盈亏绝对值最大的几个点旁边(两边都画时池内、榜上各两个)。

export type ScatterWho = "pool" | "board" | "both";
export type ScatterSpan = "7d" | "30d";

/** 名字写在几个点旁边(两边都画时一边一半);窄屏只写一半。 */
export const SCATTER_LABELS = 4;
export const SCATTER_LABELS_NARROW = 2;

export interface WalletDot {
  address: string;
  name: string | null;
  from: "pool" | "board";
  pnl: number;
  winRate: number;
  settled: number | null;
  exposure: number | null;
  exposureFull: boolean;
  mainCat: string | null;
  mainCatShare: number | null;
  /** 官方榜上的名次(这段时间那张榜);不在榜上是 null。 */
  rank: number | null;
  label: boolean;
}

export interface WalletScatter {
  dots: WalletDot[];
  /** 想画、但没有这段时间的盈亏读数的。 */
  noPnl: number;
  /** 有盈亏、但本站没有胜率读数的。 */
  noWin: number;
}

const inPool = (r: BoardWhaleRow): boolean =>
  r.status === "pool" || r.status === "whitelist";

export function walletScatter(
  pool: readonly PoolWhaleRow[],
  boards: { week: WhaleBoardTable; month: WhaleBoardTable },
  who: ScatterWho,
  span: ScatterSpan,
  labels: number = SCATTER_LABELS,
): WalletScatter {
  const table = span === "7d" ? boards.week : boards.month;
  const rankOf = new Map(table.rows.map((r) => [r.address, r.rank]));
  const dots: WalletDot[] = [];
  let noPnl = 0;
  let noWin = 0;
  const seen = new Set<string>();

  if (who !== "board") {
    for (const p of pool) {
      seen.add(p.address);
      const pnl = span === "7d" ? p.pnl7d : p.pnl30d;
      if (pnl == null) {
        noPnl += 1;
        continue;
      }
      if (p.winRate == null) {
        noWin += 1;
        continue;
      }
      dots.push({
        address: p.address,
        name: p.name,
        from: "pool",
        pnl,
        winRate: p.winRate,
        settled: p.settled,
        exposure: p.exposure,
        exposureFull: p.exposureFull,
        mainCat: p.mainCat,
        mainCatShare: p.mainCatShare,
        rank: rankOf.get(p.address) ?? null,
        label: false,
      });
    }
  }
  if (who !== "pool") {
    for (const r of table.rows) {
      if (who === "both" && (seen.has(r.address) || inPool(r))) continue;
      if (r.winRate == null) {
        noWin += 1;
        continue;
      }
      dots.push({
        address: r.address,
        name: r.name,
        from: "board",
        pnl: r.pnl,
        winRate: r.winRate,
        settled: r.settled,
        exposure: r.exposure,
        exposureFull: r.exposureFull,
        mainCat: r.mainCat,
        mainCatShare: null,
        rank: r.rank,
        label: false,
      });
    }
  }

  // 两边都画时各写一半,免得名字全落在盈亏大得多的那一边。
  const each = who === "both" ? Math.ceil(labels / 2) : labels;
  for (const from of ["pool", "board"] as const) {
    const byAbs = dots
      .filter((d) => d.from === from)
      .sort(
        (a, b) =>
          Math.abs(b.pnl) - Math.abs(a.pnl) ||
          a.address.localeCompare(b.address),
      );
    for (const d of byAbs.slice(0, each)) d.label = true;
  }
  return { dots, noPnl, noWin };
}

/** 对称对数轴零附近线性那一段的宽度:$10k 以内按线性画。 */
export const PNL_C = 10_000;

/**
 * 盈亏轴的范围:哪边有点就按那边最远的那个往外撑两成,至少到 $10k;没有亏钱的点左边就停在
 * 零(只看官方榜时全是赚的,不空出一截),反过来也一样。零总在图里。
 */
export function pnlRange(values: readonly number[]): {
  min: number;
  max: number;
} {
  let lo = 0;
  let hi = 0;
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (lo === 0 && hi === 0) return { min: -PNL_C, max: PNL_C };
  return {
    min: lo < 0 ? -Math.max(PNL_C, -lo * 1.2) : 0,
    max: hi > 0 ? Math.max(PNL_C, hi * 1.2) : 0,
  };
}

/** 胜率轴:读数的最低、最高各往外留 5 个百分点,夹在 0–1 里。 */
export function winBounds(values: readonly number[]): {
  min: number;
  max: number;
} {
  if (values.length === 0) return { min: 0, max: 1 };
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return {
    min: Math.max(0, Math.floor((lo - 0.05) * 20) / 20),
    max: Math.min(1, Math.ceil((hi + 0.05) * 20) / 20),
  };
}
