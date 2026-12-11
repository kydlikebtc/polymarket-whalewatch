import { lookupWallets, displayName, type PoolStatus } from "./bigWinners";
import type { DB } from "./db";
import { DEFAULT_FLOW_BASIS, type FlowBasis } from "./flowBasisRules";
import {
  BOARD_PERIODS,
  BOARDS_STALE_AFTER_SEC,
  readBoardsRun,
  readStoredBoards,
  type BoardPeriod,
} from "./officialBoards";
import {
  loadLatestSnapshot,
  ROW_MAX_AGE_SEC,
  STALE_AFTER_SEC,
} from "./smartPositions";
import {
  decodePnlCurve,
  MARKET_MAKER_MIN_MARKETS,
  type PnlCurve,
} from "./walletStats";
import { getWalletTagsBatch, type WalletTag } from "./walletTags";
import {
  readWalletFollowCells,
  readWalletFollowRun,
  WALLET_FOLLOW_STALE_AFTER_SEC,
  type WalletFollowCell,
} from "./walletFollow";
import { readWhaleFlow, type WhaleFlow } from "./whaleFlow";

// 鲸鱼排行(Coinglass 方向第三期 ⑥ G19,2026-11-11):/whales 的读取层,只读本地表。
//
// 两样东西:
//   - 池内钱包:聪明钱池(smart_wallets)里每个钱包一行。评分取池子里的(评分按它算);
//     盈亏、胜率、ROI、已结算市场数取 wallet_stats 那一份(一次读数,带读的时刻),没有
//     那一行才退回池子里存的净盈亏、胜率和 ROI。近 7 天、近 30 天是同一次读数里的盈亏
//     曲线算的(lib/walletStats.pnlChangeOver),旧行在下一次刷新之前是「不知道」。
//     当前敞口和主攻品类来自每小时一拍的持仓快照(lib/smartPositions.ts,做市商不拍):
//     敞口是这个钱包还开着的仓的现值合计,没把仓位翻完(只拿到市值最大的 200 行)时是
//     下限,快照里取到过、一个仓都没有的是 $0;主攻品类是现值最大的那个品类(事件的品类,
//     lib/categoryBoard 同一套:event_category 没有这一行就是不知道),带它占的份额。
//     标签和发现页同一份(lib/walletTags)。
//   - 官方榜:Polymarket 全站盈利榜日、周、月、全部四张(lib/officialBoards.ts 每 10 分钟
//     读一次存的表),每行带上本站怎么看这个钱包(白名单 / 池内 / 候选 / 没跟踪、评分、
//     是不是做市),池内的再带上敞口和主攻品类。
//   - 大单(第三期 ⑥b):全站大单按金额分档、按钟点的小时数,lib/whaleFlow.ts 读,和钱包无关,
//     跟着同一份结果走,页面一次拿全。
//
// 全部只是展示:不写候选、不碰准入,不进评分、信号和推送。

/** 池内钱包一行。金额是美元;null = 不知道,不是 0。 */
export interface PoolWhaleRow {
  address: string;
  name: string | null;
  source: string | null;
  isWhitelist: boolean;
  score: number | null;
  pnl7d: number | null;
  pnl30d: number | null;
  /**
   * 近 30 天净盈亏的小走势(图表化 V23):PNL_SPARK_SLOTS 格,一天一格,最后一格是战绩那次读数
   * 曲线上最新的一点;读数是累计净盈亏(整美元),null 是那天没有点。没存过曲线(旧行、读不到)
   * 是 null。
   */
  pnlSpark: (number | null)[] | null;
  netPnl: number | null;
  economicPnl: number | null;
  winRate: number | null;
  roi: number | null;
  /** 已结算的市场数;null = 没有战绩读数。 */
  settled: number | null;
  isMarketMaker: boolean;
  /** 盈亏、胜率那一次读数的时刻;null = 没有,用的是池子里存的。 */
  statsAt: number | null;
  /** 还开着的仓的现值合计;null = 持仓快照里没有这个钱包(做市商不拍,或还没拍到)。 */
  exposure: number | null;
  /** 仓位翻完了:false 时 exposure 是下限。 */
  exposureFull: boolean;
  positions: number;
  mainCat: string | null;
  /** 主攻品类占现值的份额(0–1)。 */
  mainCatShare: number | null;
  tags: WalletTag[];
  /** 在官方榜上的名次(只列在榜上的那几张)。 */
  ranks: Partial<Record<BoardPeriod, number>>;
  /**
   * 「跟得上」评分(下一轮脑暴 W7,lib/walletFollow.ts):看到它的大额买入晚几分钟再跟、扣吃单费后
   * 的结论和那一档的读数;近 90 天没有已结算、带分钟价的买入提醒是 null。
   */
  follow: WalletFollowCell | null;
}

export type WhaleLocalStatus = PoolStatus;

/** 官方榜一行。 */
export interface BoardWhaleRow {
  rank: number;
  address: string;
  name: string | null;
  pnl: number;
  /** 这段时间的成交,单位是份数,不是美元。 */
  volume: number | null;
  status: WhaleLocalStatus;
  score: number | null;
  isMarketMaker: boolean;
  /** 池内钱包才有(同上)。 */
  exposure: number | null;
  exposureFull: boolean;
  mainCat: string | null;
  /**
   * 本站对这个钱包的胜率读数(wallet_stats,池内钱包和池子那一行同一个数)和已结算市场数;
   * 本站没读过这个钱包是 null。鲸鱼页的钱包分布散点(图表化 V22)拿它当纵轴。
   */
  winRate: number | null;
  settled: number | null;
}

export interface WhaleBoardTable {
  rows: BoardWhaleRow[];
  /** 这张榜读到的时刻;null = 还没读到过。 */
  readAt: number | null;
  /** 读到过,但超过 40 分钟没再读到。 */
  stale: boolean;
}

export interface WhalesBoard {
  nowSec: number;
  pool: PoolWhaleRow[];
  boards: Record<BoardPeriod, WhaleBoardTable>;
  /** 持仓快照的时刻;null = 还没拍过。 */
  holdingsAt: number | null;
  /** 持仓快照超过 3 小时没更新。 */
  holdingsStale: boolean;
  /** 官方榜那条循环最近一次读到榜的时刻;null = 还没读到过。 */
  boardsOkAt: number | null;
  /** 大单金额分档和鲸鱼时段热力(lib/whaleFlow.ts)。 */
  flow: WhaleFlow;
  /** 「跟得上」评分上一次重算的时刻;null = 还没算过。 */
  followAt: number | null;
  /** 上一次重算比 13 小时还旧(每 6 小时一次,连着两次没算)。 */
  followStale: boolean;
}

interface Holding {
  value: number;
  positions: number;
  byCat: Map<string, number>;
  name: string | null;
}

/**
 * 持仓快照 → 每个钱包的敞口、仓数、按品类的现值、名字。快照窗口里取到过、一个仓都
 * 没有的钱包是 $0(知道是空的),没取到过的不在表里(不知道)。
 */
function holdingsOf(db: DB): {
  at: number | null;
  byWallet: Map<string, Holding>;
  full: Set<string>;
} {
  const snap = loadLatestSnapshot(db);
  const byWallet = new Map<string, Holding>();
  const full = new Set<string>();
  if (snap.snapshotAt == null) return { at: null, byWallet, full };
  // 和 loadLatestSnapshot 同一个窗口:这一轮没取到、沿用上一两轮的钱包也算。读空了
  // 先不信的那一轮不改 fetched_at(lib/smartPositions.ts),所以这里的时刻和行的时刻一致。
  const states = db
    .prepare(
      "SELECT wallet, complete FROM smart_positions_wallets WHERE fetched_at >= ?",
    )
    .all(snap.snapshotAt - ROW_MAX_AGE_SEC) as {
    wallet: string;
    complete: number;
  }[];
  for (const s of states) {
    const w = s.wallet.toLowerCase();
    byWallet.set(w, { value: 0, positions: 0, byCat: new Map(), name: null });
    if (s.complete === 1) full.add(w);
  }
  if (snap.rows.length === 0) return { at: snap.snapshotAt, byWallet, full };
  const cats = new Map(
    (
      db
        .prepare(
          "SELECT event_slug, category FROM event_category WHERE category IS NOT NULL",
        )
        .all() as { event_slug: string; category: string }[]
    ).map((r) => [r.event_slug, r.category]),
  );
  for (const p of snap.rows) {
    const w = p.wallet.toLowerCase();
    let h = byWallet.get(w);
    if (!h) {
      h = { value: 0, positions: 0, byCat: new Map(), name: null };
      byWallet.set(w, h);
    }
    h.value += p.valueUsd;
    h.positions += 1;
    h.name ??= displayName(p.name);
    const cat = p.eventSlug ? cats.get(p.eventSlug) : undefined;
    if (cat) h.byCat.set(cat, (h.byCat.get(cat) ?? 0) + p.valueUsd);
  }
  return { at: snap.snapshotAt, byWallet, full };
}

/** 现值最大的品类和它的份额(份额按全部现值算,没有品类的仓也算在分母里)。 */
export function mainCategory(
  byCat: Map<string, number>,
  total: number,
): { cat: string | null; share: number | null } {
  let best: string | null = null;
  let bestV = 0;
  for (const [cat, v] of byCat) {
    if (v > bestV || (v === bestV && best != null && cat < best)) {
      best = cat;
      bestV = v;
    }
  }
  if (best == null || !(total > 0)) return { cat: null, share: null };
  return { cat: best, share: Math.min(1, bestV / total) };
}

/** 30 天小走势的格数:最新一点那天往回 30 天,一天一格。 */
export const PNL_SPARK_SLOTS = 31;
const DAY_SEC = 86_400;

/**
 * 存下的盈亏曲线(wallet_stats.pnl_curve)→ 小走势的格子:按这条曲线自己最新的那一点往回数
 * 天(四舍五入到整天),最新的在最后一格;30 天以前的不要,同一格有两个点留后一个,没点的格
 * 是 null(画成断开)。不到两个点是 null(没有线)。各行的最新一点不一定是同一天(战绩缓存
 * 一天一刷),所以只看形状,不跨行对齐。
 */
export function pnlSparkSlots(
  curve: PnlCurve | null,
): (number | null)[] | null {
  if (!curve || curve.length < 2) return null;
  const newest = curve[curve.length - 1][0];
  const out: (number | null)[] = new Array(PNL_SPARK_SLOTS).fill(null);
  let known = 0;
  for (const [ts, v] of curve) {
    const back = Math.round((newest - ts) / DAY_SEC);
    if (back < 0 || back >= PNL_SPARK_SLOTS) continue;
    const i = PNL_SPARK_SLOTS - 1 - back;
    if (out[i] == null) known++;
    out[i] = v;
  }
  return known >= 2 ? out : null;
}

const round2 = (v: number | null): number | null =>
  v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100;
const round4 = (v: number | null): number | null =>
  v == null || !Number.isFinite(v) ? null : Math.round(v * 10_000) / 10_000;

export function readWhalesBoard(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  basis: FlowBasis = DEFAULT_FLOW_BASIS,
): WhalesBoard {
  const poolRows = db
    .prepare(
      `SELECT sw.address, sw.source, sw.is_whitelist, sw.score,
              sw.realized_pnl AS sw_pnl, sw.win_rate AS sw_win, sw.roi AS sw_roi,
              ws.win_rate, ws.realized_pnl, ws.roi, ws.settled_count,
              ws.markets_traded, ws.economic_pnl, ws.pnl_7d, ws.pnl_30d,
              ws.pnl_curve, ws.fetched_at
         FROM smart_wallets sw
         LEFT JOIN wallet_stats ws ON ws.wallet = lower(sw.address)
        ORDER BY sw.is_whitelist DESC, sw.address`,
    )
    .all() as {
    address: string;
    source: string | null;
    is_whitelist: number;
    score: number | null;
    sw_pnl: number | null;
    sw_win: number | null;
    sw_roi: number | null;
    win_rate: number | null;
    realized_pnl: number | null;
    roi: number | null;
    settled_count: number | null;
    markets_traded: number | null;
    economic_pnl: number | null;
    pnl_7d: number | null;
    pnl_30d: number | null;
    pnl_curve: string | null;
    fetched_at: number | null;
  }[];

  const holdings = holdingsOf(db);
  const stored = readStoredBoards(db);

  // 每个钱包在每张榜上的名次和上游给的名字(只认真名)。
  const ranks = new Map<string, Partial<Record<BoardPeriod, number>>>();
  const boardNames = new Map<string, string>();
  for (const period of BOARD_PERIODS) {
    for (const r of stored[period]) {
      const m = ranks.get(r.wallet) ?? {};
      m[period] = r.rank;
      ranks.set(r.wallet, m);
      const n = displayName(r.name);
      if (n && !boardNames.has(r.wallet)) boardNames.set(r.wallet, n);
    }
  }

  // 同一个地址大小写不同的两行(手工加的白名单)只留一行,白名单那行优先。
  const seen = new Set<string>();
  const poolList = poolRows.filter((r) => {
    const a = r.address.toLowerCase();
    if (seen.has(a)) return false;
    seen.add(a);
    return true;
  });
  const addresses = poolList.map((r) => r.address.toLowerCase());
  const tags = getWalletTagsBatch(db, addresses, nowSec);

  const exposureOf = (address: string) => {
    const h = holdings.byWallet.get(address);
    if (!h) {
      return {
        exposure: null,
        exposureFull: false,
        positions: 0,
        mainCat: null,
        mainCatShare: null,
        name: null,
      };
    }
    const main = mainCategory(h.byCat, h.value);
    return {
      exposure: round2(h.value),
      exposureFull: holdings.full.has(address),
      positions: h.positions,
      mainCat: main.cat,
      mainCatShare: round4(main.share),
      name: h.name,
    };
  };

  const follow = readWalletFollowCells(db);
  const pool: PoolWhaleRow[] = poolList.map((r) => {
    const address = r.address.toLowerCase();
    const hasStats = r.fetched_at != null;
    const held = exposureOf(address);
    return {
      address,
      name: boardNames.get(address) ?? held.name,
      source: r.source,
      isWhitelist: r.is_whitelist === 1,
      score: round2(r.score),
      pnl7d: round2(r.pnl_7d),
      pnl30d: round2(r.pnl_30d),
      pnlSpark: pnlSparkSlots(decodePnlCurve(r.pnl_curve)),
      netPnl: round2(hasStats ? r.realized_pnl : r.sw_pnl),
      economicPnl: round2(r.economic_pnl),
      winRate: round4(hasStats ? r.win_rate : r.sw_win),
      roi: round4(hasStats ? r.roi : r.sw_roi),
      settled: hasStats ? r.settled_count : null,
      isMarketMaker:
        r.markets_traded != null &&
        r.markets_traded >= MARKET_MAKER_MIN_MARKETS,
      statsAt: r.fetched_at,
      exposure: held.exposure,
      exposureFull: held.exposureFull,
      positions: held.positions,
      mainCat: held.mainCat,
      mainCatShare: held.mainCatShare,
      tags: tags.get(address) ?? [],
      ranks: ranks.get(address) ?? {},
      follow: follow.get(address) ?? null,
    };
  });
  pool.sort(
    (a, b) =>
      (b.score ?? -1) - (a.score ?? -1) ||
      (b.netPnl ?? -Infinity) - (a.netPnl ?? -Infinity) ||
      a.address.localeCompare(b.address),
  );

  const boardWallets = [
    ...new Set(BOARD_PERIODS.flatMap((p) => stored[p].map((r) => r.wallet))),
  ];
  const local = lookupWallets(db, boardWallets, nowSec);
  // 榜上钱包的胜率:池内的用池子那一行(上面已经按 wallet_stats 优先取过),其余的有
  // wallet_stats 行就用它(候选、以前读过的),没有是 null。
  const poolByAddr = new Map(pool.map((p) => [p.address, p]));
  const statsOf = db.prepare(
    "SELECT win_rate, settled_count FROM wallet_stats WHERE wallet = ?",
  );
  const winOf = (
    wallet: string,
  ): { winRate: number | null; settled: number | null } => {
    const p = poolByAddr.get(wallet);
    if (p) return { winRate: p.winRate, settled: p.settled };
    const r = statsOf.get(wallet) as
      | { win_rate: number | null; settled_count: number | null }
      | undefined;
    return {
      winRate: round4(r?.win_rate ?? null),
      settled: r?.settled_count ?? null,
    };
  };
  const wins = new Map(boardWallets.map((w) => [w, winOf(w)]));
  const boards = {} as Record<BoardPeriod, WhaleBoardTable>;
  for (const period of BOARD_PERIODS) {
    const rows = stored[period];
    const readAt =
      rows.length > 0 ? Math.max(...rows.map((r) => r.readAt)) : null;
    boards[period] = {
      readAt,
      stale: readAt != null && nowSec - readAt > BOARDS_STALE_AFTER_SEC,
      rows: rows.map((r) => {
        const l = local.get(r.wallet);
        const inPool = l?.status === "pool" || l?.status === "whitelist";
        const held = inPool ? exposureOf(r.wallet) : null;
        return {
          rank: r.rank,
          address: r.wallet,
          name: displayName(r.name) ?? held?.name ?? null,
          pnl: Math.round(r.pnl),
          volume: r.volume == null ? null : Math.round(r.volume),
          status: l?.status ?? "none",
          score: round2(l?.score ?? null),
          isMarketMaker: l?.isMarketMaker ?? false,
          exposure: held?.exposure ?? null,
          exposureFull: held?.exposureFull ?? false,
          mainCat: held?.mainCat ?? null,
          winRate: wins.get(r.wallet)?.winRate ?? null,
          settled: wins.get(r.wallet)?.settled ?? null,
        };
      }),
    };
  }

  const followAt = readWalletFollowRun(db)?.at ?? null;
  return {
    nowSec,
    pool,
    boards,
    holdingsAt: holdings.at,
    holdingsStale:
      holdings.at != null && nowSec - holdings.at > STALE_AFTER_SEC,
    boardsOkAt: readBoardsRun(db)?.lastOkAt ?? null,
    flow: readWhaleFlow(db, nowSec, basis),
    followAt,
    followStale:
      followAt != null && nowSec - followAt > WALLET_FOLLOW_STALE_AFTER_SEC,
  };
}
