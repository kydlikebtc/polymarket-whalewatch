import { lookupWallets } from "./bigWinners";
import type { DB } from "./db";
import { categoriesFor } from "./eventCategory";
import { POSITION_MIN_USD_CHOICES, POSITIONS_MAX_ROWS } from "./holdingsRules";
import {
  isHedge,
  loadLatestSnapshot,
  readLastRun,
  stake,
  STALE_AFTER_SEC,
  type SnapshotRun,
  type StoredPosition,
} from "./smartPositions";

// 聪明钱仓位总表(Coinglass 方向 G21,2026-11-11):/holdings「按仓位」视图的读取层,只读本地
// 表,零上游。
//
// 持仓榜(lib/smartPositions.ts 的 aggregateHoldings)按市场把两边加起来;这里不加:最新一张
// 持仓快照里,每个钱包在每个市场每一边的仓各占一行 —— 钱包、市场、方向、市值、均价、现价、
// 浮盈亏、持有时长。
//
// 口径:
//   - 和持仓榜同一张快照(loadLatestSnapshot:最新快照往前 3 小时内的行)。这一轮没取到的
//     钱包沿用上一两轮的行,行上记着是哪一张(carriedAt)。做市商不拍,所以也不在这里。
//   - 金额下限按仓算:成本和现值取大的(stake)不到 minUsd 的不列,和持仓榜的人头门槛同一个
//     意思。同一个钱包另一边的小仓不列,但这一行写着另一边现值多少(otherUsd)。
//   - 两边都有仓、差不到 HEDGE_RATIO 倍是对冲(isHedge,和持仓榜同一条):持仓榜两边都不算
//     人头,这里照列、标 hedged。
//   - 均价 = 成本 ÷ 股数,浮盈亏 = 现值 − 成本,同一个成本口径(不含手续费);现价、现值是这一行
//     那张快照拍下时的。这些由页面从 size / costUsd / valueUsd 算,这里不重复存。
//   - 品类是市场所在事件的品类(event_category,和品类页、鲸鱼排行同一份);没有这一行是 null,
//     筛选里算「其他」。
//   - 一次最多 POSITIONS_MAX_ROWS 行,按金额从大到小;total 是这一档过了下限的总数。
//   - 市场和钱包各列一次,行里只放下标:几千行里同一个市场名、同一个地址不重复几百遍。
//
// 只是展示:不发信号、不进战绩、不改任何公开数字。

/** 最低一档:比它还小的仓哪一档都不列,汇总时就丢掉。 */
const FLOOR_USD = Math.min(...POSITION_MIN_USD_CHOICES);

/** 一个过了最低一档的仓,带上金额和另一边的读数。 */
export interface PositionCandidate extends StoredPosition {
  /** 成本和现值取大的。 */
  stakeUsd: number;
  /** 同一个钱包在这个市场另一边的现值;null = 另一边没有仓。 */
  otherUsd: number | null;
  /** 两边都有仓、差不到 HEDGE_RATIO 倍。 */
  hedged: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function compareCandidates(a: PositionCandidate, b: PositionCandidate): number {
  return (
    b.stakeUsd - a.stakeUsd ||
    b.valueUsd - a.valueUsd ||
    cmp(a.wallet, b.wallet) ||
    cmp(a.conditionId, b.conditionId) ||
    a.outcomeIndex - b.outcomeIndex
  );
}

/**
 * 纯函数:快照里的行 → 过了最低一档的仓,按金额从大到小(同金额看现值,再按钱包、市场、
 * 哪一边,顺序是定的)。另一边看的是全部行:另一边的小仓不列,但要知道它在。
 */
export function positionCandidates(
  rows: readonly StoredPosition[],
): PositionCandidate[] {
  const pairs = new Map<
    string,
    [StoredPosition | null, StoredPosition | null]
  >();
  for (const r of rows) {
    const key = `${r.wallet}:${r.conditionId}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = [null, null];
      pairs.set(key, pair);
    }
    pair[r.outcomeIndex] = r;
  }
  const out: PositionCandidate[] = [];
  for (const r of rows) {
    const stakeUsd = stake(r);
    if (stakeUsd < FLOOR_USD) continue;
    const pair = pairs.get(`${r.wallet}:${r.conditionId}`);
    const other = pair?.[r.outcomeIndex === 0 ? 1 : 0] ?? null;
    out.push({
      ...r,
      stakeUsd,
      otherUsd: other ? other.valueUsd : null,
      hedged: other != null && isHedge(r.valueUsd, other.valueUsd),
    });
  }
  return out.sort(compareCandidates);
}

/** 纯函数:这一档(minUsd)的仓。候选按金额降序,所以过了下限的是开头那一段。 */
export function positionsAtFloor(
  candidates: readonly PositionCandidate[],
  minUsd: number,
  limit: number = POSITIONS_MAX_ROWS,
): { total: number; rows: PositionCandidate[] } {
  let total = 0;
  while (total < candidates.length && candidates[total].stakeUsd >= minUsd) {
    total++;
  }
  return { total, rows: candidates.slice(0, Math.min(total, limit)) };
}

/** 一个市场(列出来的仓用到的)。 */
export interface PositionMarket {
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  /** 事件名、这一档的短名(多结果事件才有,lib/smartPositions.ts 的 SmartPosition);没有是空串。 */
  eventTitle: string;
  groupItemTitle: string;
  endDate: string | null;
  /** 事件的品类;没查到是 null(筛选里算「其他」)。 */
  category: string | null;
  subcategory: string | null;
  /** 两边的结果名:[outcome 0, outcome 1];列出来的仓没用到的一边可能是空的。 */
  outcomes: [string, string];
}

/** 一个钱包(列出来的仓用到的)。 */
export interface PositionWallet {
  address: string;
  name: string | null;
  /** 本站评分;不在池子里了是 null。 */
  score: number | null;
  isWhitelist: boolean;
}

/** 一个仓。金额是美元,股数和金额保留两位小数,价格保留四位。 */
export interface PositionRow {
  /** wallets 里的下标。 */
  w: number;
  /** markets 里的下标。 */
  m: number;
  side: 0 | 1;
  size: number;
  /** 不含手续费的成本。 */
  costUsd: number;
  /** 快照时的现值。 */
  valueUsd: number;
  /** 快照时的现价;上游没给是 null。 */
  curPrice: number | null;
  firstEntryAt: number | null;
  lastEventAt: number | null;
  /** 同一个钱包在这个市场另一边的现值;null = 另一边没有仓。 */
  otherUsd: number | null;
  /** 两边都有仓、差不到 HEDGE_RATIO 倍:对冲。 */
  hedged: boolean;
  /** 这个钱包这一轮没取到,这一行沿用的是这一刻那张快照;null = 最新那张。 */
  carriedAt: number | null;
}

const usd2 = (v: number): number => Math.round(v * 100) / 100;
const px4 = (v: number | null): number | null =>
  v == null ? null : Math.round(v * 10_000) / 10_000;

/**
 * 纯函数:列出来的仓 → 市场表、钱包表和行(行里只放下标,表按第一次出现的先后)。市场的
 * 标题、链接取那个市场最新的一行;钱包的名字取最新一行里有的。
 */
export function packPositions(
  rows: readonly PositionCandidate[],
  opts: {
    /** 最新快照的时刻:早于它的行是沿用的。 */
    snapshotAt: number;
    categoryOf: (
      eventSlug: string,
    ) => { category: string | null; subcategory: string | null } | null;
    localOf: (
      wallet: string,
    ) => { score: number | null; isWhitelist: boolean } | null;
  },
): {
  markets: PositionMarket[];
  wallets: PositionWallet[];
  positions: PositionRow[];
} {
  const markets: PositionMarket[] = [];
  const marketAt = new Map<string, { i: number; fetchedAt: number }>();
  const wallets: PositionWallet[] = [];
  const walletAt = new Map<string, { i: number; fetchedAt: number }>();
  const positions: PositionRow[] = [];
  for (const r of rows) {
    let m = marketAt.get(r.conditionId);
    if (!m) {
      const cat = r.eventSlug ? opts.categoryOf(r.eventSlug) : null;
      m = { i: markets.length, fetchedAt: -1 };
      marketAt.set(r.conditionId, m);
      markets.push({
        conditionId: r.conditionId,
        title: "",
        slug: "",
        eventSlug: "",
        eventTitle: "",
        groupItemTitle: "",
        endDate: null,
        category: cat?.category || null,
        subcategory: cat?.subcategory || null,
        outcomes: ["", ""],
      });
    }
    const market = markets[m.i];
    if (r.fetchedAt > m.fetchedAt) {
      m.fetchedAt = r.fetchedAt;
      market.title = r.title || r.conditionId;
      market.slug = r.slug;
      market.eventSlug = r.eventSlug;
      market.eventTitle = r.eventTitle ?? "";
      market.groupItemTitle = r.groupItemTitle ?? "";
      market.endDate = r.endDate;
    }
    if (r.outcome && !market.outcomes[r.outcomeIndex]) {
      market.outcomes[r.outcomeIndex] = r.outcome;
    }

    let w = walletAt.get(r.wallet);
    if (!w) {
      const local = opts.localOf(r.wallet);
      w = { i: wallets.length, fetchedAt: -1 };
      walletAt.set(r.wallet, w);
      wallets.push({
        address: r.wallet,
        name: null,
        score: local?.score ?? null,
        isWhitelist: local?.isWhitelist ?? false,
      });
    }
    if (r.name && r.fetchedAt > w.fetchedAt) {
      w.fetchedAt = r.fetchedAt;
      wallets[w.i].name = r.name;
    }

    positions.push({
      w: w.i,
      m: m.i,
      side: r.outcomeIndex,
      size: usd2(r.size),
      costUsd: usd2(r.costUsd),
      valueUsd: usd2(r.valueUsd),
      curPrice: px4(r.curPrice),
      firstEntryAt: r.firstEntryAt,
      lastEventAt: r.lastEventAt,
      otherUsd: r.otherUsd == null ? null : usd2(r.otherUsd),
      hedged: r.hedged,
      carriedAt: r.fetchedAt < opts.snapshotAt ? r.fetchedAt : null,
    });
  }
  return { markets, wallets, positions };
}

/**
 * 页脚那一行用到的上一轮读数。「按仓位」是每小时的快照(SnapshotRun 去掉错误和变动统计),
 * 「低价埋伏」是自己那一遍(lib/cheapPositions.ts 的 CheapRun),两边都有这几样。
 */
export type PositionsRun = Pick<
  SnapshotRun,
  | "startedAt"
  | "finishedAt"
  | "pool"
  | "skippedMm"
  | "ok"
  | "failed"
  | "truncated"
  | "rows"
>;

/** GET /api/holdings/positions(和 /api/holdings/cheap)的响应(页面与路由共用)。 */
export interface PositionsBoard {
  /** 最近一次成功快照的时刻;null = 还没拍过。 */
  snapshotAt: number | null;
  /** 最近一次快照比 STALE_AFTER_SEC 还旧。 */
  stale: boolean;
  /** 上一轮快照的统计(取到几个钱包、几个没取到、几个只取了一部分);null = 引擎还没跑过。 */
  run: PositionsRun | null;
  /** 这一档的金额下限。 */
  minUsd: number;
  /** 过了下限的仓的总数;positions 最多 POSITIONS_MAX_ROWS 行(金额最大的那些)。 */
  total: number;
  markets: PositionMarket[];
  wallets: PositionWallet[];
  positions: PositionRow[];
}

let candidatesMemo: {
  key: string;
  snapshotAt: number | null;
  candidates: PositionCandidate[];
} | null = null;

/**
 * 最新快照 → 候选。按「库文件 + 最新快照时刻 + 行数」记一份(单槽,和持仓榜的
 * loadHoldingsAggregate 同一个做法):四档下限共用,一张快照只排一次。
 */
function loadCandidates(db: DB): {
  snapshotAt: number | null;
  candidates: PositionCandidate[];
} {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts, COUNT(*) AS n FROM smart_positions")
    .get() as { ts: number | null; n: number };
  const key = `${db.name}:${head.ts}:${head.n}`;
  if (candidatesMemo?.key !== key) {
    const snap = loadLatestSnapshot(db);
    candidatesMemo = {
      key,
      snapshotAt: snap.snapshotAt,
      candidates: positionCandidates(snap.rows),
    };
  }
  return candidatesMemo;
}

/** 仓位总表的一档:最新快照里金额不小于 minUsd 的仓。 */
export function readPositionsBoard(
  db: DB,
  minUsd: number,
  nowSec: number,
): PositionsBoard {
  const base = loadCandidates(db);
  const lastRun = readLastRun(db);
  // 与持仓榜同一条:拍成功了但池子里没人持仓(表是空的),快照时刻取这一轮的结束时刻。
  const snapshotAt =
    base.snapshotAt ?? (lastRun && lastRun.ok > 0 ? lastRun.finishedAt : null);
  const { total, rows } = positionsAtFloor(base.candidates, minUsd);
  const cats = categoriesFor(
    db,
    rows.map((r) => r.eventSlug),
  );
  const locals = lookupWallets(
    db,
    rows.map((r) => r.wallet),
    nowSec,
  );
  const packed = packPositions(rows, {
    snapshotAt: base.snapshotAt ?? 0,
    categoryOf: (slug) => cats[slug] ?? null,
    localOf: (wallet) => {
      const local = locals.get(wallet);
      return local
        ? { score: local.score, isWhitelist: local.status === "whitelist" }
        : null;
    },
  });
  let run: PositionsBoard["run"] = null;
  if (lastRun) {
    const { firstError: _omit, ...rest } = lastRun;
    run = rest;
  }
  return {
    snapshotAt,
    stale: snapshotAt != null && nowSec - snapshotAt > STALE_AFTER_SEC,
    run,
    minUsd,
    total,
    ...packed,
  };
}
