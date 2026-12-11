import type { DB } from "./db";
import {
  SETTLE_CHANGES_KEEP_DAYS,
  SETTLE_MAX_PER_ROUND,
  SETTLE_QUIET_RECHECK_MIN,
  SETTLE_STALE_AFTER_MIN,
  SETTLE_TICK_MIN,
  SETTLE_TOP_MARKETS,
} from "./holdingsRules";
import {
  fetchResolution,
  getResolutions,
  type ResolutionBatch,
  type ResolutionPhase,
  type ResolutionState,
  type Verdict,
} from "./resolutions";
import { readCachedMarketBits, type CachedMarketBits } from "./settlementRadar";
import { loadHoldingsAggregate, type HoldingMarket } from "./smartPositions";

// 重仓市场结算进度(第二轮 U6,2026-11-04)。/record 的结算雷达只看本站发过信号的
// 市场;这里看聪明钱押得最重的那些:持仓榜(默认排序、不筛选)的前 SETTLE_TOP_MARKETS
// 个市场,引擎每 SETTLE_TICK_MIN 分钟一轮,按阶段决定谁该查(/v2/resolutions,一次
// 一个市场,与雷达、市场卡共用 lib/resolutions 的进程内缓存):
//   - 每轮都查:已有提议(挑战期)、被质疑、交了 UMA 投票、没见过的状态;已过结束
//     时间(或本地 gamma 缓存说市场已关、已有 UMA 动静)还没人提议的;还没查过的;
//   - 隔 SETTLE_QUIET_RECHECK_MIN 分钟查一次:还没到结束时间、没人提议的,以及上游
//     没有这个市场记录的;
//   - 不再查:已结算(终局)。
// 每轮最多查 SETTLE_MAX_PER_ROUND 个,先查变化快的,积压的下一轮接着查。
//
// 查到的状态存 settlement_watch(页面和对外持仓榜零上游地读它),状态变了在
// settlement_changes 记一行 —— 个人规则的结算事件(第二阶段 N1)读的是这张表。
//
// **只展示,不改战绩。** 与雷达同一条线:结算判定仍只认 gamma,这里读到「已结算」
// 也不回填任何东西;提议不是结果,挑战期内可被质疑。
//
// 刻意不打心跳(worker/embeddedEngine.ts 那段写了理由),运行情况存在 config
// (settlement_watch_run),/status「展示页的数据」那一块读它。

/** 本站的阶段:上游的六档,加上「上游没有这个市场的结算记录」。 */
export type SettlePhase = ResolutionPhase | "missing";

/** 挑战期或争议中:持仓榜上要标出来、「结算中」筛选看的就是这三档。 */
export const ACTIVE_PHASES: ReadonlySet<SettlePhase> = new Set([
  "proposed",
  "challenged",
  "disputed",
]);

/** 每轮都要查的阶段(还没查过、已过结束时间的另算)。 */
const LIVE_PHASES: ReadonlySet<SettlePhase> = new Set([
  "proposed",
  "challenged",
  "disputed",
  "unknown",
]);

const TICK_SEC = SETTLE_TICK_MIN * 60;
const QUIET_SEC = SETTLE_QUIET_RECHECK_MIN * 60;
/**
 * 到点判定的余量。下一轮在这一轮结束后 SETTLE_TICK_MIN 分钟才开始,而「下次查询」
 * 是按这一轮的开始时刻记的,正常总是到点了;余量只是给时钟抖动留的。
 */
const DUE_SLACK_SEC = 60;
export const SETTLE_STALE_AFTER_SEC = SETTLE_STALE_AFTER_MIN * 60;
const CHANGES_KEEP_SEC = SETTLE_CHANGES_KEEP_DAYS * 86_400;
/** settlement_watch 里这么久没再查的行删掉:早就掉出榜单前列、或结算完的市场。 */
const WATCH_ROW_KEEP_SEC = 30 * 86_400;
const RUN_KEY = "settlement_watch_run";

/** 一个市场最近一次查到的结算进度(settlement_watch 的一行)。 */
export interface StoredSettlement {
  conditionId: string; // 小写
  phase: SettlePhase;
  /** 上游原样 status(小写);missing 时 null。 */
  status: string | null;
  verdict: Verdict | null;
  contested: boolean;
  extendedReview: boolean;
  expectedAt: number | null;
  updatedAt: number | null;
  resolvedAt: number | null;
  wasArbitrated: boolean | null;
  /**
   * 挑战期到几点(V2 市场 UMA 这一轮提议的 expires_at,W4):只在挑战期里有,别的阶段和
   * 不走 UMA 的市场是 null(老行、老测试里没有这一项也按 null 读)。
   */
  challengeEndsAt?: number | null;
  /** 本站第一次看到这个状态(阶段、提议、是否被质疑过)的那一轮。 */
  phaseSince: number;
  checkedAt: number;
  /** 下一次该查的时刻;null = 已结算,不再查。 */
  nextCheckAt: number | null;
}

/** 这一轮跟踪的一个市场:持仓榜默认排序里的位置决定先后。 */
export interface TrackedMarket {
  conditionId: string; // 小写
  title: string;
  endDate: string | null;
  rank: number;
}

/** 持仓榜(已按默认排序)→ 前 top 个市场。 */
export function trackedMarkets(
  markets: HoldingMarket[],
  top: number = SETTLE_TOP_MARKETS,
): TrackedMarket[] {
  return markets.slice(0, top).map((m, rank) => ({
    conditionId: m.conditionId.toLowerCase(),
    title: m.title,
    endDate: m.endDate,
    rank,
  }));
}

/**
 * 市场多半已在结算流程里:本地 gamma 缓存说已关、或已有 UMA 动静,或已过结束时间
 * (缓存里的结束时间优先,没有就用持仓行带的)。都是本地读,零上游。
 */
export function marketDue(
  m: TrackedMarket,
  bits: CachedMarketBits | undefined,
  nowSec: number,
): boolean {
  if (bits?.closed || bits?.umaActive) return true;
  const end = Date.parse(bits?.endDate ?? m.endDate ?? "");
  return Number.isFinite(end) && end <= nowSec * 1000;
}

export interface RoundPlan {
  /** 到点该查的,按先后排好(含超出上限、留到下一轮的)。 */
  due: TrackedMarket[];
  /** 这一轮真查的:due 的前 max 个。 */
  check: TrackedMarket[];
}

/**
 * 纯函数:这一轮查谁。先后:挑战期 / 争议中 / 没见过的状态 → 还没查过的 → 已过结束
 * 时间还没人提议的 → 其余到点的;同一档按持仓榜的名次。
 */
export function planSettlementRound(
  tracked: TrackedMarket[],
  stored: Map<string, StoredSettlement>,
  bits: Map<string, CachedMarketBits>,
  nowSec: number,
  max: number = SETTLE_MAX_PER_ROUND,
): RoundPlan {
  const ranked: { m: TrackedMarket; bucket: number }[] = [];
  for (const m of tracked) {
    const prev = stored.get(m.conditionId);
    if (prev) {
      if (prev.nextCheckAt == null) continue; // 已结算
      if (prev.nextCheckAt > nowSec + DUE_SLACK_SEC) continue;
    }
    const bucket = !prev
      ? 1
      : LIVE_PHASES.has(prev.phase)
        ? 0
        : marketDue(m, bits.get(m.conditionId), nowSec)
          ? 2
          : 3;
    ranked.push({ m, bucket });
  }
  ranked.sort((a, b) => a.bucket - b.bucket || a.m.rank - b.m.rank);
  const due = ranked.map((x) => x.m);
  return { due, check: due.slice(0, Math.max(0, max)) };
}

/** 查完之后下一次什么时候查;null = 已结算,不再查。 */
export function nextCheckAt(
  phase: SettlePhase,
  due: boolean,
  nowSec: number,
): number | null {
  if (phase === "resolved") return null;
  if (phase === "pending" || phase === "missing") {
    return nowSec + (due ? TICK_SEC : QUIET_SEC);
  }
  return nowSec + TICK_SEC;
}

/** 提议(或终局)的存法:"0" / "1" = 落在第几个结果,"split" = 五五开。 */
export function verdictCode(v: Verdict | null): string | null {
  if (v == null) return null;
  return v.kind === "split" ? "split" : String(v.index);
}

export function verdictFromCode(c: string | null | undefined): Verdict | null {
  if (c === "0") return { kind: "outcome", index: 0 };
  if (c === "1") return { kind: "outcome", index: 1 };
  if (c === "split") return { kind: "split" };
  return null;
}

type StateBits = Pick<StoredSettlement, "phase" | "verdict" | "contested">;

const stateKey = (s: StateBits): string =>
  `${s.phase}|${verdictCode(s.verdict) ?? "-"}|${s.contested ? 1 : 0}`;

/**
 * 要不要记一条变化:阶段、提议或「被质疑过」和上一次不一样。第一次看到的市场,只有
 * 已经在结算流程里(挑战期、争议中、已结算、没见过的状态)才记 —— 还没人提议、或
 * 上游没有记录,不是一件事。
 */
export function isSettlementChange(
  prev: StateBits | undefined,
  next: StateBits,
): boolean {
  if (!prev) return next.phase !== "pending" && next.phase !== "missing";
  return stateKey(prev) !== stateKey(next);
}

/** 上游这一次的读数(null = 没有这个市场的记录)→ 要存的那一行。 */
export function toStoredSettlement(
  conditionId: string,
  state: ResolutionState | null,
  prev: StoredSettlement | undefined,
  nowSec: number,
  due: boolean,
): StoredSettlement {
  const base =
    state == null
      ? {
          phase: "missing" as SettlePhase,
          status: null,
          verdict: null,
          contested: false,
          extendedReview: false,
          expectedAt: null,
          updatedAt: null,
          resolvedAt: null,
          wasArbitrated: null,
          challengeEndsAt: null,
        }
      : {
          phase: state.phase as SettlePhase,
          status: state.status,
          verdict: state.verdict,
          contested: state.contested,
          extendedReview: state.extendedReview,
          expectedAt: state.expectedAt,
          updatedAt: state.updatedAt,
          resolvedAt: state.resolvedAt,
          wasArbitrated: state.wasArbitrated,
          challengeEndsAt:
            state.phase === "proposed"
              ? (state.uma?.challengeEndsAt ?? null)
              : null,
        };
  const changed = !prev || stateKey(prev) !== stateKey(base);
  return {
    conditionId: conditionId.toLowerCase(),
    ...base,
    phaseSince: changed || !prev ? nowSec : prev.phaseSince,
    checkedAt: nowSec,
    nextCheckAt: nextCheckAt(base.phase, due, nowSec),
  };
}

// ---------------------------------------------------------------- 存取

const COLS = `condition_id, phase, status, verdict, contested, extended_review,
  expected_at, updated_at, resolved_at, was_arbitrated, phase_since, checked_at,
  next_check_at, challenge_ends_at`;

type WatchRow = {
  condition_id: string;
  phase: string;
  status: string | null;
  verdict: string | null;
  contested: number;
  extended_review: number;
  expected_at: number | null;
  updated_at: number | null;
  resolved_at: number | null;
  was_arbitrated: number | null;
  phase_since: number;
  checked_at: number;
  next_check_at: number | null;
  challenge_ends_at: number | null;
};

function fromRow(r: WatchRow): StoredSettlement {
  return {
    conditionId: r.condition_id,
    phase: r.phase as SettlePhase,
    status: r.status,
    verdict: verdictFromCode(r.verdict),
    contested: r.contested === 1,
    extendedReview: r.extended_review === 1,
    expectedAt: r.expected_at,
    updatedAt: r.updated_at,
    resolvedAt: r.resolved_at,
    wasArbitrated: r.was_arbitrated == null ? null : r.was_arbitrated === 1,
    phaseSince: r.phase_since,
    checkedAt: r.checked_at,
    nextCheckAt: r.next_check_at,
    challengeEndsAt: r.challenge_ends_at,
  };
}

/** settlement_watch 全表(最多几百行),键 = 小写 condition id。 */
export function loadSettlementStates(db: DB): Map<string, StoredSettlement> {
  const rows = db
    .prepare(`SELECT ${COLS} FROM settlement_watch`)
    .all() as WatchRow[];
  const out = new Map<string, StoredSettlement>();
  for (const r of rows) out.set(r.condition_id, fromRow(r));
  return out;
}

/** 一轮的情况(config settlement_watch_run)。 */
export interface SettleRun {
  startedAt: number;
  finishedAt: number;
  /** 这一轮跟踪的市场数(当时持仓榜的前 SETTLE_TOP_MARKETS 个)。 */
  tracked: number;
  /** 到点该查的个数,含超出上限、留到下一轮的。 */
  due: number;
  /** 这一轮查了几个(每个 1 次上游请求,缓存命中不算)。 */
  checked: number;
  failed: number;
  /** 这一轮记下的状态变化。 */
  changes: number;
  /** 最近一轮「成了」的结束时刻:这一轮没有到点的,或至少查到一个。null = 还没成过。 */
  lastOkAt: number | null;
  /** 给运维看的第一条上游报错;页面和对外接口不出。 */
  firstError: string | null;
}

export function readSettlementRun(db: DB): SettleRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<SettleRun>;
    const n = (v: unknown): number =>
      typeof v === "number" && Number.isFinite(v) ? v : 0;
    if (!(n(r.finishedAt) > 0)) return null;
    return {
      startedAt: n(r.startedAt),
      finishedAt: n(r.finishedAt),
      tracked: n(r.tracked),
      due: n(r.due),
      checked: n(r.checked),
      failed: n(r.failed),
      changes: n(r.changes),
      lastOkAt:
        typeof r.lastOkAt === "number" && Number.isFinite(r.lastOkAt)
          ? r.lastOkAt
          : null,
      firstError: typeof r.firstError === "string" ? r.firstError : null,
    };
  } catch {
    return null;
  }
}

function writeSettlementRun(db: DB, run: SettleRun): void {
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    RUN_KEY,
    JSON.stringify(run),
  );
}

export interface SettleDeps {
  /** 秒级时钟;测试钉死。 */
  clock?: () => number;
  fetcher?: (cid: string) => Promise<ResolutionState | null>;
}

/**
 * 引擎一轮:持仓榜前列 → 到点的市场 → 查结算进度 → 存状态、记变化。本地读完再等
 * 上游,写在一个事务里;单个市场查失败只记个数,这个市场下一轮还是到点的。
 */
export async function runSettlementWatch(
  db: DB,
  deps: SettleDeps = {},
): Promise<SettleRun> {
  const clock = deps.clock ?? (() => Math.floor(Date.now() / 1000));
  const fetcher = deps.fetcher ?? fetchResolution;
  const nowSec = clock();
  const prevRun = readSettlementRun(db);

  const tracked = trackedMarkets(loadHoldingsAggregate(db).markets);
  const stored = loadSettlementStates(db);
  const bits = readCachedMarketBits(
    db,
    tracked.map((m) => m.conditionId),
  );
  const plan = planSettlementRound(tracked, stored, bits, nowSec);

  let firstError: string | null = null;
  const batch: ResolutionBatch =
    plan.check.length > 0
      ? await getResolutions(
          plan.check.map((m) => m.conditionId),
          {
            fetcher: async (cid) => {
              try {
                return await fetcher(cid);
              } catch (e) {
                firstError ??= e instanceof Error ? e.message : String(e);
                throw e;
              }
            },
          },
        )
      : { states: new Map(), failed: [] };
  const failed = new Set(batch.failed.map((c) => c.toLowerCase()));

  const upsert = db.prepare(
    `INSERT INTO settlement_watch (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(condition_id) DO UPDATE SET phase = excluded.phase,
       status = excluded.status, verdict = excluded.verdict,
       contested = excluded.contested, extended_review = excluded.extended_review,
       expected_at = excluded.expected_at, updated_at = excluded.updated_at,
       resolved_at = excluded.resolved_at, was_arbitrated = excluded.was_arbitrated,
       phase_since = excluded.phase_since, checked_at = excluded.checked_at,
       next_check_at = excluded.next_check_at,
       challenge_ends_at = excluded.challenge_ends_at`,
  );
  const logChange = db.prepare(
    `INSERT INTO settlement_changes (condition_id, at, from_phase, to_phase, verdict, contested, title)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  let changes = 0;
  db.transaction(() => {
    for (const m of plan.check) {
      if (failed.has(m.conditionId) || !batch.states.has(m.conditionId)) {
        continue;
      }
      const prev = stored.get(m.conditionId);
      const next = toStoredSettlement(
        m.conditionId,
        batch.states.get(m.conditionId) ?? null,
        prev,
        nowSec,
        marketDue(m, bits.get(m.conditionId), nowSec),
      );
      if (isSettlementChange(prev, next)) {
        logChange.run(
          next.conditionId,
          nowSec,
          prev?.phase ?? null,
          next.phase,
          verdictCode(next.verdict),
          next.contested ? 1 : 0,
          m.title || null,
        );
        changes++;
      }
      upsert.run(
        next.conditionId,
        next.phase,
        next.status,
        verdictCode(next.verdict),
        next.contested ? 1 : 0,
        next.extendedReview ? 1 : 0,
        next.expectedAt,
        next.updatedAt,
        next.resolvedAt,
        next.wasArbitrated == null ? null : next.wasArbitrated ? 1 : 0,
        next.phaseSince,
        next.checkedAt,
        next.nextCheckAt,
        next.challengeEndsAt ?? null,
      );
    }
    db.prepare("DELETE FROM settlement_changes WHERE at < ?").run(
      nowSec - CHANGES_KEEP_SEC,
    );
    db.prepare("DELETE FROM settlement_watch WHERE checked_at < ?").run(
      nowSec - WATCH_ROW_KEEP_SEC,
    );
  })();

  const finishedAt = clock();
  const checked = plan.check.length;
  const ok = checked === 0 || failed.size < checked;
  const run: SettleRun = {
    startedAt: nowSec,
    finishedAt,
    tracked: tracked.length,
    due: plan.due.length,
    checked,
    failed: failed.size,
    changes,
    lastOkAt: ok ? finishedAt : (prevRun?.lastOkAt ?? null),
    firstError,
  };
  writeSettlementRun(db, run);
  return run;
}

// ---------------------------------------------------------------- 给页面和对外持仓榜

/** 持仓榜一个市场的结算进度(只给跟踪着、查到过的市场)。 */
export interface HoldingSettlement {
  phase: SettlePhase;
  status: string | null;
  verdict: Verdict | null;
  /**
   * 提议(或终局)落在的那一边的名字:先看持仓榜上两边的名字,再看本地 gamma 缓存;
   * 五五开或都没有时 null(页面退回「第 N 个结果」)。
   */
  verdictOutcome: string | null;
  contested: boolean;
  extendedReview: boolean;
  /** 上游给的预计结算时间;上游原话:不是保证的截止时间。 */
  expectedAt: number | null;
  updatedAt: number | null;
  resolvedAt: number | null;
  wasArbitrated: boolean | null;
  phaseSince: number;
  checkedAt: number;
}

export interface SettlementOverview {
  /** 最近一轮成功查询的时刻;null = 还没查过。 */
  checkedAt: number | null;
  /** 最近一轮成功查询比 SETTLE_STALE_AFTER_MIN 分钟还旧。 */
  stale: boolean;
  topMarkets: number;
  /**
   * 现在这张快照的前 topMarkets 个市场里各阶段的个数;unchecked = 跟踪着、还没
   * 查到过的。
   */
  counts: Record<SettlePhase | "unchecked", number>;
}

const emptyCounts = (): SettlementOverview["counts"] => ({
  pending: 0,
  proposed: 0,
  challenged: 0,
  disputed: 0,
  resolved: 0,
  unknown: 0,
  missing: 0,
  unchecked: 0,
});

/**
 * 持仓榜(已按默认排序的全部市场)→ 前 SETTLE_TOP_MARKETS 个市场的结算进度与总览。
 * 只读本地表,零上游。榜上更靠后的市场不给 —— 就算表里还留着它以前的一行,那一行
 * 已经不再更新了。
 */
export function settlementView(
  db: DB,
  markets: HoldingMarket[],
  nowSec: number,
): {
  overview: SettlementOverview;
  byMarket: Map<string, HoldingSettlement>;
} {
  const run = readSettlementRun(db);
  const stored = loadSettlementStates(db);
  const top = markets.slice(0, SETTLE_TOP_MARKETS);
  const counts = emptyCounts();
  const byMarket = new Map<string, HoldingSettlement>();
  const needNames: string[] = [];
  const names = new Map<string, [string, string]>();
  for (const m of top) {
    const cid = m.conditionId.toLowerCase();
    const s = stored.get(cid);
    if (!s) {
      counts.unchecked++;
      continue;
    }
    counts[s.phase] = (counts[s.phase] ?? 0) + 1;
    const pair: [string, string] = ["", ""];
    for (const side of m.sides) pair[side.outcomeIndex] = side.outcome;
    names.set(cid, pair);
    if (s.verdict?.kind === "outcome" && !pair[s.verdict.index]) {
      needNames.push(cid);
    }
  }
  const bits = needNames.length > 0 ? readCachedMarketBits(db, needNames) : null;
  for (const m of top) {
    const cid = m.conditionId.toLowerCase();
    const s = stored.get(cid);
    if (!s) continue;
    let verdictOutcome: string | null = null;
    if (s.verdict?.kind === "outcome") {
      verdictOutcome =
        names.get(cid)?.[s.verdict.index] ||
        bits?.get(cid)?.outcomes?.[s.verdict.index] ||
        null;
    }
    byMarket.set(cid, {
      phase: s.phase,
      status: s.status,
      verdict: s.verdict,
      verdictOutcome,
      contested: s.contested,
      extendedReview: s.extendedReview,
      expectedAt: s.expectedAt,
      updatedAt: s.updatedAt,
      resolvedAt: s.resolvedAt,
      wasArbitrated: s.wasArbitrated,
      phaseSince: s.phaseSince,
      checkedAt: s.checkedAt,
    });
  }
  const checkedAt = run?.lastOkAt ?? null;
  return {
    overview: {
      checkedAt,
      stale: checkedAt != null && nowSec - checkedAt > SETTLE_STALE_AFTER_SEC,
      topMarkets: SETTLE_TOP_MARKETS,
      counts,
    },
    byMarket,
  };
}

/** 挑战期或争议中(「结算中」筛选的口径)。 */
export function isSettling(s: HoldingSettlement | null | undefined): boolean {
  return s != null && ACTIVE_PHASES.has(s.phase);
}
