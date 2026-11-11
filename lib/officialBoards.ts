import type { DB } from "./db";
import {
  fetchLeaderboard,
  type LeaderboardPeriod,
  type LeaderboardRow,
} from "./leaderboard";

// 官方盈利榜(Coinglass 方向第三期 ⑥ G19,2026-11-11)。
//
// /whales 的「官方榜」:Polymarket 自己的盈利榜(/v2/leaderboard,全站、按盈利排)日、周、
// 月、全部四张,各取前 100 名。引擎每 10 分钟读一轮(四次请求,带缓存破坏参数,上游
// 调用记在 officialBoards 这个标签下),一张榜读到了就整张换掉;没读到(报错或一行都没有)
// 就留着上一份,页面按每张榜自己的读数时刻判断旧不旧。页面只读这张表,访客再多也不多问
// 一次上游。
//
// 口径(lib/leaderboard.ts 文件头,2026-11-03 线上实测):日、周、月榜的盈利是这段时间的
// 账面变化(已实现加浮动,扣掉出入金),全部榜是历史已实现盈亏;成交是份数,不是美元。
// 名次可以并列。名字常常是自动生成的(地址加后缀),页面只认真名
// (lib/bigWinners.displayName)。
//
// 这一轮做了什么记在 config 的 official_boards_run(JSON),/manage 的行情快照卡和
// /whales 读它。不打心跳:只喂展示页,理由和行情快照一样(worker/embeddedEngine.ts)。
// 只是展示:不写候选、不碰准入、不进评分、信号和推送。

export const BOARD_PERIODS = ["day", "week", "month", "all"] as const;
export type BoardPeriod = (typeof BOARD_PERIODS)[number];

const LB_PERIOD: Record<BoardPeriod, LeaderboardPeriod> = {
  day: "DAY",
  week: "WEEK",
  month: "MONTH",
  all: "ALL",
};

/** 每张榜存前几名(一次请求就够:上游一页最多 1,000 行)。 */
export const BOARD_ROWS = 100;
/** 每 10 分钟一轮。 */
export const BOARDS_STEP_SEC = 600;
/** 一张榜的读数比这更旧(连着三轮没读到):页面和运营页说停了。 */
export const BOARDS_STALE_AFTER_SEC = 40 * 60;
export const BOARDS_RUN_KEY = "official_boards_run";
/** 上游调用的标签(/manage 的行情快照卡数它)。 */
export const BOARDS_LABEL = "officialBoards";

export interface BoardsRun {
  startedAt: number;
  ms: number;
  /** 这一轮读到、没读到的榜。 */
  ok: BoardPeriod[];
  failed: BoardPeriod[];
  /** 这一轮写下的行数。 */
  rows: number;
  /** 第一个报错(只给运营页看)。 */
  error: string | null;
  /** 最近一轮读到至少一张榜的时刻;null = 还没读到过。 */
  lastOkAt: number | null;
}

export interface BoardsDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  fetchBoard?: (period: BoardPeriod) => Promise<LeaderboardRow[]>;
}

const fetchOfficialBoard = (period: BoardPeriod) =>
  fetchLeaderboard({
    period: LB_PERIOD[period],
    orderBy: "PNL",
    maxEntries: BOARD_ROWS,
    cacheBust: true,
    label: BOARDS_LABEL,
  });

const isPeriod = (v: unknown): v is BoardPeriod =>
  typeof v === "string" && (BOARD_PERIODS as readonly string[]).includes(v);

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

export function readBoardsRun(db: DB): BoardsRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(BOARDS_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<BoardsRun>;
    if (!(num(r.startedAt) > 0)) return null;
    return {
      startedAt: num(r.startedAt),
      ms: num(r.ms),
      ok: Array.isArray(r.ok) ? r.ok.filter(isPeriod) : [],
      failed: Array.isArray(r.failed) ? r.failed.filter(isPeriod) : [],
      rows: num(r.rows),
      error: typeof r.error === "string" ? r.error : null,
      lastOkAt: num(r.lastOkAt) > 0 ? num(r.lastOkAt) : null,
    };
  } catch {
    return null;
  }
}

const errorText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** 读一轮:四张榜挨个读,读到一张换一张。 */
export async function runBoardsPass(
  db: DB,
  deps: BoardsDeps = {},
): Promise<BoardsRun> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const fetchBoard = deps.fetchBoard ?? fetchOfficialBoard;
  const startMs = nowMs();
  const startedAt = nowSec();
  const prev = readBoardsRun(db);
  const run: BoardsRun = {
    startedAt,
    ms: 0,
    ok: [],
    failed: [],
    rows: 0,
    error: null,
    lastOkAt: prev?.lastOkAt ?? null,
  };
  const del = db.prepare("DELETE FROM official_board WHERE period = ?");
  const ins = db.prepare(
    `INSERT OR REPLACE INTO official_board (period, rank, wallet, name, pnl, volume, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const period of BOARD_PERIODS) {
    let rows: LeaderboardRow[];
    try {
      rows = await fetchBoard(period);
    } catch (e) {
      run.failed.push(period);
      run.error ??= `${period}: ${errorText(e)}`;
      continue;
    }
    // 一行都没有不算读到:上游的榜不会是空的,留着上一份。
    if (rows.length === 0) {
      run.failed.push(period);
      run.error ??= `${period}: empty board`;
      continue;
    }
    const kept = rows.slice(0, BOARD_ROWS);
    const readAt = nowSec();
    db.transaction(() => {
      del.run(period);
      for (const r of kept) {
        ins.run(
          period,
          r.rank,
          r.proxyWallet.toLowerCase(),
          r.userName.trim() === "" ? null : r.userName.trim(),
          r.pnl,
          Number.isFinite(r.vol) ? r.vol : null,
          readAt,
        );
      }
    })();
    run.ok.push(period);
    run.rows += kept.length;
  }
  if (run.ok.length > 0) run.lastOkAt = startedAt;
  run.ms = Math.max(0, nowMs() - startMs);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    BOARDS_RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

/** 有一张榜没读到:每轮一行警告。 */
export function boardsNeedWarn(r: BoardsRun): boolean {
  return r.failed.length > 0;
}

export function boardsLogLine(r: BoardsRun): string {
  const head = `[boards] ${r.ok.length}/${BOARD_PERIODS.length} boards read, ${r.rows} rows in ${r.ms} ms`;
  return r.failed.length > 0
    ? `${head}; not read: ${r.failed.join(", ")}${r.error ? ` (${r.error})` : ""}`
    : head;
}

/** 表里的一行(钱包地址是小写)。 */
export interface StoredBoardRow {
  period: BoardPeriod;
  rank: number;
  wallet: string;
  name: string | null;
  pnl: number;
  volume: number | null;
  readAt: number;
}

/** 四张榜现在存着的行,每张按名次排。 */
export function readStoredBoards(
  db: DB,
): Record<BoardPeriod, StoredBoardRow[]> {
  const out: Record<BoardPeriod, StoredBoardRow[]> = {
    day: [],
    week: [],
    month: [],
    all: [],
  };
  const rows = db
    .prepare(
      `SELECT period, rank, wallet, name, pnl, volume, read_at
         FROM official_board
        ORDER BY period, rank, pnl DESC, wallet`,
    )
    .all() as {
    period: string;
    rank: number;
    wallet: string;
    name: string | null;
    pnl: number;
    volume: number | null;
    read_at: number;
  }[];
  for (const r of rows) {
    if (!isPeriod(r.period)) continue;
    out[r.period].push({
      period: r.period,
      rank: r.rank,
      wallet: r.wallet,
      name: r.name,
      pnl: r.pnl,
      volume: r.volume,
      readAt: r.read_at,
    });
  }
  return out;
}
