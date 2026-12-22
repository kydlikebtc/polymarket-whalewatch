import { lookupWallets } from "./bigWinners";
import { dataApiV2PageUrl, readV2Page } from "./dataApiV2";
import type { DB } from "./db";
import { categoriesFor } from "./eventCategory";
import { fetchWithRetry } from "./fetchWithRetry";
import {
  CHEAP_EVERY_HOURS,
  CHEAP_MAX_AVG_PRICE,
  CHEAP_MAX_PAGES,
  CHEAP_MIN_COST_CHOICES,
  CHEAP_PAGE_ROWS,
  CHEAP_STALE_AFTER_HOURS,
  POSITIONS_MAX_ROWS,
} from "./holdingsRules";
import { mapLimit } from "./mapLimit";
import {
  packPositions,
  type PositionCandidate,
  type PositionsBoard,
  type PositionsRun,
} from "./positionsBoard";
import {
  fromDb,
  loadPool,
  parsePositions,
  SELECT_COLS,
  SELECT_PLACEHOLDERS,
  type DbRow,
  type SmartPosition,
  type StoredPosition,
} from "./smartPositions";

// 低价埋伏(2026-12-11,下一轮脑暴 W6):池内钱包均价不超过 5¢ 的仓 —— 押冷门、押小概率,赢了
// 按 $1 一股兑。/holdings 的「低价埋伏」视图读这里,和「按仓位」同一张表的样子。
//
// 为什么单独取一遍:每小时的持仓快照(./smartPositions.ts)按市值从大到小、每个钱包只取
// ROWS_PER_WALLET 行;低价仓市值小,仓位多的钱包常常排不进去。12-04 起 /v2/positions 认
// sort_by=AVG_PRICE,这里每 CHEAP_EVERY_HOURS 小时按均价从低到高把每个钱包问一遍:
//   - 和快照同一个池子(loadPool:白名单里不是做市机器人的钱包),同一个解析(parsePositions:
//     已结算、等赎回的不收,两边以外的不收)。
//   - filter_type=TOKENS&filter_amount=CHEAP_MIN_TOKENS:成本 ≥ $500、均价 ≤ 5¢ 的仓至少有
//     10,000 股,更少的上游先筛掉,零头不占页。
//   - 一页 CHEAP_PAGE_ROWS 行,读到某一行的均价超过 5¢ 就停(后面只会更贵);最多 CHEAP_MAX_PAGES
//     页,还没读到头的钱包记「只取了一部分」。
//   - 只留均价 ≤ 5¢、成本 ≥ 最低一档($500)的仓。均价 = 成本 ÷ 股数(不含手续费),和快照同一个口径。
//   - 每个钱包取到就整本替换;没取到的沿用它上一两遍的行(CHEAP_ROW_MAX_AGE_SEC 以内),行上记着
//     是哪一遍(carriedAt)。离开池子的钱包、24 小时没取到的行删掉。
//
// 只是展示:不发信号、不进战绩、不改任何公开数字。不打心跳(和快照同一个理由,见引擎那段)。

/** 引擎多久取一遍。 */
export const CHEAP_EVERY_SEC = CHEAP_EVERY_HOURS * 3600;
/** 整遍都失败(上游挂了)后多久再试。 */
export const CHEAP_RETRY_SEC = 30 * 60;
/** 页面:最近一遍比这更旧就标琥珀。 */
export const CHEAP_STALE_AFTER_SEC = CHEAP_STALE_AFTER_HOURS * 3600;
/** 读的时候只用最新一遍往前这么久以内的行:某个钱包这一遍没取到,沿用它上一两遍的。 */
export const CHEAP_ROW_MAX_AGE_SEC = (2 * CHEAP_EVERY_HOURS + 1) * 3600;
/** 取不到的钱包,行在表里最多留这么久。 */
const CHEAP_PURGE_SEC = 24 * 3600;
/** 最低一档成本:比它还小的仓不存。 */
export const CHEAP_MIN_COST_USD = Math.min(...CHEAP_MIN_COST_CHOICES);
/** 成本 ≥ 最低一档、均价 ≤ 5¢ 的仓至少这么多股:请求里先让上游筛掉更小的。 */
export const CHEAP_MIN_TOKENS = Math.ceil(
  CHEAP_MIN_COST_USD / CHEAP_MAX_AVG_PRICE,
);
const FETCH_CONCURRENCY = 2;
const RUN_KEY = "cheap_positions_run";
/** 浮点误差:4.9999…¢ 也算 5¢。 */
const EPS = 1e-9;

/** 纯函数:这个仓算不算低价埋伏(均价 ≤ 5¢、成本不小于最低一档)。 */
export function isCheapPosition(p: SmartPosition): boolean {
  return (
    p.size > 0 &&
    p.costUsd >= CHEAP_MIN_COST_USD &&
    p.costUsd / p.size <= CHEAP_MAX_AVG_PRICE + EPS
  );
}

/** 一个钱包按均价从低到高的一页。 */
export function cheapPositionsUrl(
  wallet: string,
  cursor: string | null,
  cacheBust: string,
): string {
  return dataApiV2PageUrl(
    "/positions",
    {
      user: wallet,
      status: "OPEN",
      filter_type: "TOKENS",
      filter_amount: CHEAP_MIN_TOKENS,
      sort_by: "AVG_PRICE",
      sort_direction: "ASC",
      _cb: cacheBust,
    },
    CHEAP_PAGE_ROWS,
    cursor,
  );
}

function rawAvgOf(row: unknown): number | null {
  const v = (row as { avg_price?: unknown } | null)?.avg_price;
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

export interface CheapBook {
  positions: SmartPosition[];
  /** 读到的每一行的均价(按上游给的先后;没有均价的行不算):探针拿它看排序还对不对。 */
  rawAvgs: number[];
  pages: number;
  /** 读满 CHEAP_MAX_PAGES 页还没读到均价超过 5¢ 的行、上游也还有下一页:可能没取全。 */
  truncated: boolean;
}

/** 一页的读法(测试换成假的)。 */
export type CheapPageFetch = (url: string) => Promise<unknown>;

async function fetchPageBody(url: string): Promise<unknown> {
  const res = await fetchWithRetry(url, {
    timeoutMs: 10_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "cheapPositions",
  });
  if (!res.ok) throw new Error(`cheapPositions ${res.status}`);
  return res.json();
}

/**
 * 一个钱包的低价仓:按均价从低到高一页一页读,读到均价超过 5¢ 的行就停。同一边出现两次只留
 * 第一行。
 */
export async function fetchCheapBook(
  wallet: string,
  cacheBust: string,
  fetchPage: CheapPageFetch = fetchPageBody,
): Promise<CheapBook> {
  const positions: SmartPosition[] = [];
  const seen = new Set<string>();
  const rawAvgs: number[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let pastCheap = false;
  let nextCursor: string | null = null;
  while (pages < CHEAP_MAX_PAGES) {
    const { rows, nextCursor: next } = readV2Page(
      await fetchPage(cheapPositionsUrl(wallet, cursor, cacheBust)),
    );
    pages++;
    nextCursor = next;
    for (const row of rows) {
      const avg = rawAvgOf(row);
      if (avg == null) continue;
      rawAvgs.push(avg);
      if (avg > CHEAP_MAX_AVG_PRICE + EPS) pastCheap = true;
    }
    for (const p of parsePositions(wallet, rows)) {
      if (!isCheapPosition(p)) continue;
      const key = `${p.conditionId}:${p.outcomeIndex}`;
      if (seen.has(key)) continue;
      seen.add(key);
      positions.push(p);
    }
    if (pastCheap || next === null) break;
    cursor = next;
  }
  return {
    positions,
    rawAvgs,
    pages,
    truncated: !pastCheap && nextCursor !== null,
  };
}

// ---------------------------------------------------------------- 引擎

/** 一遍的读数(存在 config 的 cheap_positions_run)。 */
export interface CheapRun extends PositionsRun {
  firstError: string | null;
}

export interface CheapDeps {
  fetchBook?: (wallet: string, cacheBust: string) => Promise<CheapBook>;
  nowSec?: () => number;
}

export function readCheapRun(db: DB): CheapRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as CheapRun;
  } catch {
    return null;
  }
}

/** 取一遍:池子里每个钱包问一次,取到的整本替换。 */
export async function runCheapPass(
  db: DB,
  deps: CheapDeps = {},
): Promise<CheapRun> {
  const fetchBook = deps.fetchBook ?? fetchCheapBook;
  const now = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const startedAt = now();
  const { wallets, skippedMm } = loadPool(db);
  const cacheBust = startedAt.toString(36);
  const results = await mapLimit(wallets, FETCH_CONCURRENCY, async (wallet) => {
    try {
      return { wallet, book: await fetchBook(wallet, cacheBust), error: null };
    } catch (e) {
      return {
        wallet,
        book: null,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });
  const finishedAt = now();
  const run: CheapRun = {
    startedAt,
    finishedAt,
    pool: wallets.length,
    skippedMm,
    ok: 0,
    failed: 0,
    truncated: 0,
    rows: 0,
    firstError: null,
  };
  const del = db.prepare("DELETE FROM smart_cheap_positions WHERE wallet = ?");
  const ins = db.prepare(
    `INSERT OR REPLACE INTO smart_cheap_positions (${SELECT_COLS})
     VALUES (${SELECT_PLACEHOLDERS})`,
  );
  db.transaction(() => {
    for (const r of results) {
      if (!r.book) {
        run.failed++;
        run.firstError ??= r.error;
        continue;
      }
      run.ok++;
      if (r.book.truncated) run.truncated++;
      del.run(r.wallet);
      for (const p of r.book.positions) {
        ins.run(
          p.wallet,
          p.conditionId,
          p.outcomeIndex,
          p.outcome,
          p.title,
          p.slug,
          p.eventSlug,
          p.endDate,
          p.name,
          p.size,
          p.costUsd,
          p.curPrice,
          p.valueUsd,
          p.firstEntryAt,
          p.lastEventAt,
          p.mergeable ? 1 : 0,
          finishedAt,
          p.eventTitle ?? "",
          p.groupItemTitle ?? "",
        );
        run.rows++;
      }
    }
    const keep = new Set(wallets);
    const present = db
      .prepare("SELECT DISTINCT wallet FROM smart_cheap_positions")
      .all() as { wallet: string }[];
    for (const { wallet } of present) {
      if (!keep.has(wallet)) del.run(wallet);
    }
    db.prepare("DELETE FROM smart_cheap_positions WHERE fetched_at < ?").run(
      finishedAt - CHEAP_PURGE_SEC,
    );
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      RUN_KEY,
      JSON.stringify(run),
    );
  })();
  return run;
}

/**
 * 引擎循环每 10 分钟问一次:离上一遍开始满 CHEAP_EVERY_HOURS 小时差 5 分钟(或上一遍整遍失败、
 * 满 30 分钟)才真取。重启不会连取。null = 还没到点。
 */
export async function maybeRunCheapPass(
  db: DB,
  deps: CheapDeps = {},
): Promise<CheapRun | null> {
  const nowSec = (deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))();
  const last = readCheapRun(db);
  if (last) {
    const healthy = last.ok > 0 || last.pool === 0;
    const gap = healthy ? CHEAP_EVERY_SEC - 5 * 60 : CHEAP_RETRY_SEC;
    if (nowSec - last.startedAt < gap) return null;
  }
  return runCheapPass(db, deps);
}

/** 引擎日志的一行。 */
export function cheapLogLine(r: CheapRun): string {
  return (
    `[cheap-positions] ${r.ok}/${r.pool} wallets · ${r.rows} rows` +
    (r.truncated > 0 ? ` · ${r.truncated} truncated at page cap` : "") +
    (r.failed > 0 ? ` · ${r.failed} failed (${r.firstError})` : "")
  );
}

// ---------------------------------------------------------------- 读取

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 纯函数:表里的行 → 候选,按成本从大到小(同成本看现值,再按钱包、市场、哪一边)。金额
 * (stakeUsd)这里就是成本:这一视图的下限按押了多少钱算。另一边的仓这一遍不读,一律 null。
 */
export function cheapCandidates(
  rows: readonly StoredPosition[],
): PositionCandidate[] {
  return rows
    .map((r) => ({ ...r, stakeUsd: r.costUsd, otherUsd: null, hedged: false }))
    .sort(
      (a, b) =>
        b.costUsd - a.costUsd ||
        b.valueUsd - a.valueUsd ||
        cmp(a.wallet, b.wallet) ||
        cmp(a.conditionId, b.conditionId) ||
        a.outcomeIndex - b.outcomeIndex,
    );
}

/** 「低价埋伏」的一档:成本不小于 minCost 的低价仓。 */
export function readCheapBoard(
  db: DB,
  minCost: number,
  nowSec: number,
): PositionsBoard {
  const head = db
    .prepare("SELECT MAX(fetched_at) AS ts FROM smart_cheap_positions")
    .get() as { ts: number | null };
  const rows =
    head.ts == null
      ? []
      : (
          db
            .prepare(
              `SELECT ${SELECT_COLS} FROM smart_cheap_positions
               WHERE fetched_at >= ? AND cost_usd >= ?`,
            )
            .all(head.ts - CHEAP_ROW_MAX_AGE_SEC, minCost) as DbRow[]
        ).map(fromDb);
  const lastRun = readCheapRun(db);
  // 取成功了但池子里没人有低价仓(表是空的):时刻取这一遍的结束时刻。
  const snapshotAt =
    head.ts ?? (lastRun && lastRun.ok > 0 ? lastRun.finishedAt : null);
  const all = cheapCandidates(rows);
  const listed = all.slice(0, POSITIONS_MAX_ROWS);
  const cats = categoriesFor(
    db,
    listed.map((r) => r.eventSlug),
  );
  const locals = lookupWallets(
    db,
    listed.map((r) => r.wallet),
    nowSec,
  );
  const packed = packPositions(listed, {
    snapshotAt: head.ts ?? 0,
    categoryOf: (slug) => cats[slug] ?? null,
    localOf: (wallet) => {
      const local = locals.get(wallet);
      return local
        ? { score: local.score, isWhitelist: local.status === "whitelist" }
        : null;
    },
  });
  let run: PositionsRun | null = null;
  if (lastRun) {
    const { firstError: _omit, ...rest } = lastRun;
    run = rest;
  }
  return {
    snapshotAt,
    stale: snapshotAt != null && nowSec - snapshotAt > CHEAP_STALE_AFTER_SEC,
    run,
    minUsd: minCost,
    total: all.length,
    ...packed,
  };
}
