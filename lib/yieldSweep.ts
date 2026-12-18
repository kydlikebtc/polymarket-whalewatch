import type { DB } from "./db";
import {
  NEG_SUM_LABEL,
  pickNegRiskEvents,
  readNegRiskSums,
  type NegRiskDeps,
} from "./negRiskSums";
import {
  LADDER_LABEL,
  pickLadderEvents,
  readLadders,
  type LadderDeps,
} from "./ladderSweep";
import type { GammaRow } from "./gammaClient";
import {
  readTailBooks,
  TAIL_BOOK_LABEL,
  type TailBooksDeps,
} from "./tailBooks";

// 尾盘年化与加总偏离那条循环(/yield,Coinglass 方向第三期 ④,2026-11-11)的一轮。
//
// 每 10 分钟两步,各自不拦对方:
//   1. 负风险事件的价格加总(lib/negRiskSums.ts):行情快照里成交最大的 150 个负风险
//      事件,十个一批问 gamma /events,存进 neg_risk_sum。
//   2. 尾盘市场的卖一盘口(lib/tailBooks.ts):年化最高的 300 个尾盘市场各问一次 CLOB
//      /book,记到 market_latest 的 book_* 几列。
// 一轮最多花 4 分半(下一轮之前一定跑完),超了就停在读到的那里。这一轮做了什么记在
// config 的 yield_sweep_run(JSON),/manage 的行情快照卡和 /yield 页面读它。
//
// 不打心跳:只喂展示页,理由和行情快照一样(worker/embeddedEngine.ts)。

export const YIELD_RUN_KEY = "yield_sweep_run";
/** 一轮最多花多久。 */
export const YIELD_BUDGET_MS = 270_000;
/** 跑成过,但这么久没再跑成一轮(每 10 分钟一轮,等于连着三轮没成):页面和运营页说停了。 */
export const YIELD_STALE_AFTER_SEC = 40 * 60;
/** 这几个标签的上游调用数在 /manage 的行情快照卡上。 */
export const YIELD_LABELS = [
  NEG_SUM_LABEL,
  TAIL_BOOK_LABEL,
  LADDER_LABEL,
] as const;

export interface YieldRun {
  startedAt: number;
  ms: number;
  /** 加总:该读的事件、读到的事件、记下的组、没读到的批数。 */
  events: number;
  eventsRead: number;
  groups: number;
  sumFailed: number;
  /** 盘口:该读的市场、读到的、其中没人挂卖单的、没读到的、没有 token 的。 */
  candidates: number;
  books: number;
  emptyBooks: number;
  bookFailed: number;
  noToken: number;
  /** 阶梯盘（T34）：另外问的事件、读到的、借用加总那一步的、成了几条阶梯、几条倒挂、没读到的批数。 */
  ladderEvents: number;
  ladderRead: number;
  ladderShared: number;
  ladders: number;
  ladderInversions: number;
  ladderFailed: number;
  /** 时间到了,有一步没读完。 */
  timedOut: boolean;
  /** 第一个报错(只给运营页看)。 */
  error: string | null;
  /** 最近一轮跑成(读到了一批事件或一个盘口)的时刻;null = 还没跑成过。 */
  lastOkAt: number | null;
}

export interface YieldDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  sums?: Pick<NegRiskDeps, "fetcher" | "pause">;
  books?: Pick<TailBooksDeps, "fetchBook" | "pause">;
  ladders?: Pick<LadderDeps, "fetcher" | "pause">;
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

export function readYieldRun(db: DB): YieldRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(YIELD_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<YieldRun>;
    if (!(num(r.startedAt) > 0)) return null;
    return {
      startedAt: num(r.startedAt),
      ms: num(r.ms),
      events: num(r.events),
      eventsRead: num(r.eventsRead),
      groups: num(r.groups),
      sumFailed: num(r.sumFailed),
      candidates: num(r.candidates),
      books: num(r.books),
      emptyBooks: num(r.emptyBooks),
      bookFailed: num(r.bookFailed),
      noToken: num(r.noToken),
      ladderEvents: num(r.ladderEvents),
      ladderRead: num(r.ladderRead),
      ladderShared: num(r.ladderShared),
      ladders: num(r.ladders),
      ladderInversions: num(r.ladderInversions),
      ladderFailed: num(r.ladderFailed),
      timedOut: r.timedOut === true,
      error: typeof r.error === "string" ? r.error : null,
      lastOkAt:
        typeof r.lastOkAt === "number" && Number.isFinite(r.lastOkAt)
          ? r.lastOkAt
          : null,
    };
  } catch {
    return null;
  }
}

/** 一轮。从不抛:两步各自 try/catch,这一轮的记录照写。 */
export async function runYieldPass(
  db: DB,
  deps: YieldDeps = {},
): Promise<YieldRun> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? Date.now;
  const startedAt = clock();
  const startedMs = nowMs();
  const deadlineMs = startedMs + YIELD_BUDGET_MS;
  const prior = readYieldRun(db);
  const run: YieldRun = {
    startedAt,
    ms: 0,
    events: 0,
    eventsRead: 0,
    groups: 0,
    sumFailed: 0,
    candidates: 0,
    books: 0,
    emptyBooks: 0,
    bookFailed: 0,
    noToken: 0,
    ladderEvents: 0,
    ladderRead: 0,
    ladderShared: 0,
    ladders: 0,
    ladderInversions: 0,
    ladderFailed: 0,
    timedOut: false,
    error: null,
    lastOkAt: prior?.lastOkAt ?? null,
  };
  const note = (e: unknown) => {
    run.error ??= (e instanceof Error ? e.message : String(e)).slice(0, 300);
  };

  // 加总那一步读到的负风险事件行留给阶梯盘（第三步）用，不再问一次 gamma。
  const shared: { slugs: readonly string[]; rows: readonly GammaRow[] }[] = [];
  try {
    const slugs = pickNegRiskEvents(db, startedAt);
    const s = await readNegRiskSums(db, slugs, {
      ...deps.sums,
      onRows: (sl, rows) => shared.push({ slugs: sl, rows }),
      nowSec: clock,
      nowMs,
      deadlineMs,
    });
    run.events = s.events;
    run.eventsRead = s.read;
    run.groups = s.groups;
    run.sumFailed = s.failed;
    run.timedOut ||= s.timedOut;
    if (s.error) note(`sums: ${s.error}`);
  } catch (e) {
    note(e);
  }

  try {
    const b = await readTailBooks(db, {
      ...deps.books,
      nowSec: clock,
      nowMs,
      deadlineMs,
    });
    run.candidates = b.candidates;
    run.books = b.read;
    run.emptyBooks = b.empty;
    run.bookFailed = b.failed;
    run.noToken = b.noToken;
    run.timedOut ||= b.timedOut;
    if (b.error) note(`books: ${b.error}`);
  } catch (e) {
    note(e);
  }

  try {
    const l = await readLadders(db, pickLadderEvents(db, startedAt), shared, {
      ...deps.ladders,
      nowSec: clock,
      nowMs,
      deadlineMs,
    });
    run.ladderEvents = l.events;
    run.ladderRead = l.read;
    run.ladderShared = l.shared;
    run.ladders = l.ladders;
    run.ladderInversions = l.inversions;
    run.ladderFailed = l.failed;
    run.timedOut ||= l.timedOut;
    if (l.error) note(`ladders: ${l.error}`);
  } catch (e) {
    note(e);
  }

  run.ms = Math.max(0, nowMs() - startedMs);
  if (run.eventsRead > 0 || run.books > 0) run.lastOkAt = startedAt;
  try {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      YIELD_RUN_KEY,
      JSON.stringify(run),
    );
  } catch (e) {
    note(`write failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return run;
}

/** 引擎日志里的一行。 */
export function yieldLogLine(r: YieldRun): string {
  return (
    `[yield] sums ${r.eventsRead}/${r.events} events, ${r.groups} sets` +
    (r.sumFailed ? `, ${r.sumFailed} chunks failed` : "") +
    ` · books ${r.books}/${r.candidates}` +
    (r.emptyBooks ? ` (${r.emptyBooks} empty)` : "") +
    (r.bookFailed ? `, ${r.bookFailed} failed` : "") +
    (r.noToken ? `, ${r.noToken} without token` : "") +
    ` · ladders ${r.ladders} (${r.ladderInversions} inversions; ${r.ladderRead}/${r.ladderEvents} events + ${r.ladderShared} shared)` +
    (r.ladderFailed ? `, ${r.ladderFailed} ladder chunks failed` : "") +
    (r.timedOut ? " · out of time" : "") +
    ` · ${(r.ms / 1000).toFixed(1)}s` +
    (r.error ? ` · ${r.error}` : "")
  );
}

/**
 * 要不要记一行警告:有一批事件没读到、超时、有报错,或者盘口没读到的不少于一成(几个
 * 零星的 404 是正常的:刚结算的市场盘口撤了)。
 */
export function yieldNeedsWarn(r: YieldRun): boolean {
  return (
    r.sumFailed > 0 ||
    r.ladderFailed > 0 ||
    r.timedOut ||
    (r.candidates > 0 && r.bookFailed * 10 >= r.candidates) ||
    (r.error != null && r.books === 0 && r.eventsRead === 0)
  );
}
