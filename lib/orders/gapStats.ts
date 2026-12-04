import type { AlertConditions } from "../alertConditions";
import type { DB } from "../db";
import { notionalUsd } from "../trades";
import type { Trade } from "../types";
import { orderKey, sessionize } from "./sessionize";
import { loadShadowGate, type ShadowGate } from "./shadow";

// S7 成交间隔的七天实测（拆单聚合 P5）。共识循环每 5 分钟拉一次 6 小时、2,000 美元下限的成交
// 窗口；这里是那个窗口的又一个消费者，不加任何请求。能进合单的成交（方向和价格区间符合提醒
// 条件）按归并键（钱包、结果代币、方向）排好，记两类每日计数：
//   - gap：每笔成交和同键上一笔隔多久，落进哪个桶；
//   - sess60、sess90、sess120、sess180：按各候选间隔切出的合单，在收单的那一轮计一次。
// 处理进度标记（config 的 order_gap_through）保证每笔成交只算一次：每轮只处理成交时间在
// [标记, 抓窗口的时刻 − 600 秒) 的那一段，写库时先按读到的标记认领这一段（两个引擎进程同库也不会
// 重复），再把标记推到段尾。每笔往前至少要看 780 秒的窗口，窗口没盖住、或者往前看不够的那部分
// 记成缺口，不当成 0；买卖有一边没抓到的窗口整轮跳过，下一轮从原处接着算。只存每日计数，不存逐笔
// 成交。读数只进管理页「合单校准」，定闸门 A 的第 1、3 条，不进推送，不改任何已发布的数字。

/** 闸门 A 第 1 条在这几个候选间隔（秒）里挑。 */
export const GAP_CANDIDATES_SEC: readonly number[] = [60, 90, 120, 180];
/** 合单引擎的默认间隔：第 1 条没有结论时，第 3 条按它算。 */
export const GAP_DEFAULT_SEC = 120;
/** 一张合单从首笔起最多多少秒（合单引擎 maxSpanSec 的默认值）。 */
export const GAP_MAX_SPAN_SEC = 600;
/** 每轮只处理成交时间早于「抓窗口的时刻 − 这么多秒」的成交：给上游的延迟和收单留余量。 */
export const GAP_LAG_SEC = 600;
/**
 * 每笔成交往前至少看这么多秒：合单最长 600 秒加最大的候选间隔 180 秒。窗口最早的一端往后这么久
 * 以内的成交不算（第一次运行时直接跳过，窗口截断时记成缺口），这样 2g 以内的间隔和收单在段内的合单
 * 都看得全。
 */
export const GAP_LOOKBACK_SEC =
  GAP_MAX_SPAN_SEC + Math.max(...GAP_CANDIDATES_SEC);
/** 计数留多久（天）。 */
export const GAP_KEEP_DAYS = 400;
/** 处理进度标记在 config 里的键：已经处理到的成交时间（unix 秒，不含）。 */
export const GAP_THROUGH_KEY = "order_gap_through";

/** 闸门 A 第 1 条：间隔在 g 到 2g 之间的成交占比要低于这个数。 */
export const GATE_A_BETWEEN_MAX = 0.05;
/** 闸门 A 第 3 条：全小单合单 / 含过门槛单笔的合单，不超过这个数算过。 */
export const GATE_A_SMALL_ONLY_MAX = 0.3;
/** 闸门 A 要的天数。 */
export const GATE_A_DAYS = 7;
/** 缺口占处理时长超过这个比例，闸门 A 写「数据不足」。 */
export const GATE_A_MAX_MISSING = 0.1;
/** 一天算「记全了」：处理加缺口的秒数不少于一天减这么多（最后一段要等下一轮才处理）。 */
export const FULL_DAY_SLACK_SEC = 1800;

const DAY_SEC = 86_400;

/**
 * 间隔的桶（秒，两端都含）。规格给的桶里 181 到 300、301 到 600 各切成两段，第 1 条的
 * 「g 到 2g」在 120 秒和 180 秒两档才能按桶算准（2g 是 240 和 360）。
 */
export const GAP_BUCKETS: readonly {
  key: string;
  lo: number;
  hi: number | null;
}[] = [
  { key: "0", lo: 0, hi: 0 },
  { key: "1-5", lo: 1, hi: 5 },
  { key: "6-15", lo: 6, hi: 15 },
  { key: "16-30", lo: 16, hi: 30 },
  { key: "31-60", lo: 31, hi: 60 },
  { key: "61-90", lo: 61, hi: 90 },
  { key: "91-120", lo: 91, hi: 120 },
  { key: "121-180", lo: 121, hi: 180 },
  { key: "181-240", lo: 181, hi: 240 },
  { key: "241-300", lo: 241, hi: 300 },
  { key: "301-360", lo: 301, hi: 360 },
  { key: "361-600", lo: 361, hi: 600 },
  { key: "601-1800", lo: 601, hi: 1800 },
  { key: "1801-3600", lo: 1801, hi: 3600 },
  { key: "3601+", lo: 3601, hi: null },
];
/** 窗口里没有同键的上一笔。 */
export const NO_PREV_BUCKET = "none";

/** 合单计数的几个桶。 */
export type SessionBucket =
  | "all"
  | "qualified"
  | "anchored"
  | "small_only"
  | "alertable_fills";

/** 覆盖计数的几个桶：处理了几秒、缺了几秒、几轮、其中几轮窗口被截断。 */
export type CoverBucket =
  | "processed"
  | "missing"
  | "rounds"
  | "truncated_rounds";

export const sessKind = (gapSec: number) => `sess${gapSec}`;

export const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
const dayStart = (day: string): number =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
const shiftDay = (day: string, days: number): string =>
  utcDay(dayStart(day) + days * DAY_SEC);

/** 一个间隔（秒）落进哪个桶。不是整数的向上取整：60.5 秒算进 61 到 90。 */
export function gapBucket(gapSec: number): string {
  const g = Math.max(0, Math.ceil(gapSec));
  for (const b of GAP_BUCKETS) {
    if (g >= b.lo && (b.hi == null || g <= b.hi)) return b.key;
  }
  return GAP_BUCKETS[GAP_BUCKETS.length - 1].key;
}

export interface GapCount {
  day: string;
  kind: string;
  bucket: string;
  n: number;
  usd: number;
}

type Acc = Map<string, GapCount>;

function add(
  acc: Acc,
  day: string,
  kind: string,
  bucket: string,
  n: number,
  usd: number,
) {
  const k = `${day}|${kind}|${bucket}`;
  const row = acc.get(k);
  if (row) {
    row.n += n;
    row.usd += usd;
  } else {
    acc.set(k, { day, kind, bucket, n, usd });
  }
}

/** 把 [from, to) 按 UTC 日切开，每一天记这一天里的秒数。 */
function addSeconds(
  acc: Acc,
  bucket: CoverBucket,
  from: number,
  to: number,
): void {
  let a = from;
  while (a < to) {
    const b = Math.min(to, (Math.floor(a / DAY_SEC) + 1) * DAY_SEC);
    add(acc, utcDay(a), "cover", bucket, b - a, 0);
    a = b;
  }
}

interface GapFill {
  wallet: string;
  asset: string;
  side: "BUY" | "SELL";
  ts: number;
  usd: number;
}

type GapConditions = Pick<
  AlertConditions,
  "side" | "minPrice" | "maxPrice" | "minUsd"
>;

/** 能进合单的成交：方向和价格区间符合提醒条件（和逐笔规则的筛法一样），成交时间是有限数。 */
export function eligibleFills(
  trades: readonly Trade[],
  conditions: GapConditions,
): GapFill[] {
  const minPrice = conditions.minPrice ?? 0;
  const maxPrice = conditions.maxPrice ?? 1;
  const out: GapFill[] = [];
  for (const t of trades) {
    if (!Number.isFinite(t.timestamp)) continue;
    if (conditions.side !== "ALL" && t.side !== conditions.side) continue;
    if (t.price < minPrice || t.price > maxPrice) continue;
    out.push({
      wallet: t.proxyWallet,
      asset: t.asset,
      side: t.side,
      ts: t.timestamp,
      usd: notionalUsd(t),
    });
  }
  return out;
}

/**
 * 一轮的计数，纯函数。`trades` 是整个窗口（往前看上一笔、切合单都要用到窗口里更早的成交），
 * 只有成交时间在 [from, to) 的成交记 gap，只有收单时刻在 [from, to) 的合单记 sess。合单的收单
 * 时刻是末笔加间隔、首笔加 600 秒两者中较早的那个；to 比抓窗口的时刻早 600 秒，所以收单时刻在段内
 * 的合单，窗口里一定已经看得到它后面有没有成交。
 */
export function countRound(
  trades: readonly Trade[],
  range: { from: number; to: number },
  conditions: GapConditions,
): GapCount[] {
  const fills = eligibleFills(trades, conditions);
  const acc: Acc = new Map();

  const byKey = new Map<string, GapFill[]>();
  for (const f of fills) {
    const k = orderKey(f);
    const list = byKey.get(k);
    if (list) list.push(f);
    else byKey.set(k, [f]);
  }
  for (const list of byKey.values()) {
    list.sort((a, b) => a.ts - b.ts);
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.ts < range.from || f.ts >= range.to) continue;
      const bucket =
        i === 0 ? NO_PREV_BUCKET : gapBucket(f.ts - list[i - 1].ts);
      add(acc, utcDay(f.ts), "gap", bucket, 1, f.usd);
    }
  }

  for (const gapSec of GAP_CANDIDATES_SEC) {
    const kind = sessKind(gapSec);
    for (const s of sessionize(fills, {
      gapSec,
      maxSpanSec: GAP_MAX_SPAN_SEC,
    })) {
      const closeAt = Math.min(s.lastTs + gapSec, s.firstTs + GAP_MAX_SPAN_SEC);
      if (closeAt < range.from || closeAt >= range.to) continue;
      const day = utcDay(closeAt);
      let total = 0;
      let big = 0;
      let bigUsd = 0;
      for (const f of s.fills) {
        total += f.usd;
        if (f.usd >= conditions.minUsd) {
          big++;
          bigUsd += f.usd;
        }
      }
      add(acc, day, kind, "all", 1, total);
      if (total >= conditions.minUsd) {
        add(acc, day, kind, "qualified", 1, total);
        add(acc, day, kind, big > 0 ? "anchored" : "small_only", 1, total);
      }
      if (big > 0) add(acc, day, kind, "alertable_fills", big, bigUsd);
    }
  }
  return [...acc.values()];
}

export interface GapRoundPlan {
  /** 这一轮处理的成交时间段；只记缺口、不处理时是 null。 */
  process: { from: number; to: number } | null;
  /** 窗口没盖住的那一段，记成缺口。 */
  missing: { from: number; to: number } | null;
  /** 处理完标记推到这里。 */
  to: number;
}

/**
 * 这一轮处理哪一段。段尾是抓窗口的时刻减 600 秒；段首离窗口最早的一端至少 GAP_LOOKBACK_SEC。
 * 买卖有一边没抓到的窗口整轮跳过，标记不动：这一段下一轮的 6 小时窗口一般还看得到（和资金流小时桶
 * 跳过这种窗口一样）；一直看不到时，恢复后的那一轮够不着标记，够不着的那段在下面记成缺口。
 * 没有标记（第一次）时从窗口最早的一端往后 GAP_LOOKBACK_SEC 开始。有标记时：段尾不比标记新就什么
 * 都不做（同一个窗口再喂一次就是这样）；窗口截断或者停机太久、窗口够不着标记，够不着的那段记缺口，
 * 剩下的照常处理。标记只往前走。
 */
export function planGapRound(args: {
  through: number | null;
  windowAtSec: number;
  effectiveSinceSec: number;
  sideFailed: boolean;
}): GapRoundPlan | null {
  if (args.sideFailed) return null;
  const to = args.windowAtSec - GAP_LAG_SEC;
  // 窗口里从这里往后的成交，往前都看得够远。
  const edge = Math.min(args.effectiveSinceSec + GAP_LOOKBACK_SEC, to);
  if (args.through == null) {
    return {
      process: edge < to ? { from: edge, to } : null,
      missing: null,
      to,
    };
  }
  const through = args.through;
  if (to <= through) return null;
  if (edge > through) {
    return {
      process: edge < to ? { from: edge, to } : null,
      missing: { from: through, to: edge },
      to,
    };
  }
  return { process: { from: through, to }, missing: null, to };
}

/** 标记在 config 里的原文；没有这一行是 undefined。 */
function readThroughText(db: DB): string | null | undefined {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(GAP_THROUGH_KEY) as { value: string | null } | undefined;
  return row === undefined ? undefined : row.value;
}

/** 标记的原文换成 unix 秒。空的、不是数的、不是正数的都当没有标记（空串不能当成 1970 年）。 */
function parseThrough(text: string | null | undefined): number | null {
  const v = text == null ? NaN : Number(text);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function readGapThrough(db: DB): number | null {
  return parseThrough(readThroughText(db));
}

export interface GapRoundInput {
  db: DB;
  trades: readonly Trade[];
  windowAtSec: number;
  effectiveSinceSec: number;
  truncated: boolean;
  sideFailed: boolean;
  conditions: GapConditions;
}

/** 算好、还没写库的一轮。 */
export interface GapRound {
  /** 开头读到的标记原文（没有这一行是 undefined）：写库时拿它认领这一段。 */
  seen: string | null | undefined;
  plan: GapRoundPlan;
  counts: GapCount[];
  /** 记进 gap 的成交笔数。 */
  fills: number;
}

/** 读标记、定段、计数，不写库。这一轮什么都不用做时是 null。只读传进来的窗口，不调上游。 */
export function prepareGapRound(input: GapRoundInput): GapRound | null {
  const seen = readThroughText(input.db);
  const plan = planGapRound({
    through: parseThrough(seen),
    windowAtSec: input.windowAtSec,
    effectiveSinceSec: input.effectiveSinceSec,
    sideFailed: input.sideFailed,
  });
  if (!plan) return null;

  const acc: Acc = new Map();
  let fills = 0;
  if (plan.process) {
    for (const r of countRound(input.trades, plan.process, input.conditions)) {
      add(acc, r.day, r.kind, r.bucket, r.n, r.usd);
      if (r.kind === "gap") fills += r.n;
    }
    addSeconds(acc, "processed", plan.process.from, plan.process.to);
  }
  if (plan.missing && plan.missing.to > plan.missing.from) {
    addSeconds(acc, "missing", plan.missing.from, plan.missing.to);
  }
  const roundDay = utcDay(plan.to - 1);
  add(acc, roundDay, "cover", "rounds", 1, 0);
  if (input.truncated) add(acc, roundDay, "cover", "truncated_rounds", 1, 0);
  return { seen, plan, counts: [...acc.values()], fills };
}

/**
 * 写一轮，一个 BEGIN IMMEDIATE 事务：先认领这一段，标记还是开头读到的原文才把它推到段尾，再累加
 * 计数、清掉 400 天以前的行。嵌入式引擎和独立 worker 同库跑是写明支持的部署，两个进程可能读到
 * 同一个标记；后写的那个在这里认领不到，什么都不写，返回 false，这一段已经由先写的那个算过，
 * 它的下一轮从新标记接着算。
 */
export function commitGapRound(db: DB, round: GapRound): boolean {
  const to = String(round.plan.to);
  const upsert = db.prepare(
    `INSERT INTO order_gap_stats (day, kind, bucket, n, usd) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(day, kind, bucket) DO UPDATE SET n = n + excluded.n, usd = usd + excluded.usd`,
  );
  const prune = db.prepare("DELETE FROM order_gap_stats WHERE day < ?");
  return db
    .transaction((): boolean => {
      const claimed =
        round.seen === undefined
          ? db
              .prepare(
                "INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING",
              )
              .run(GAP_THROUGH_KEY, to)
          : db
              .prepare(
                "UPDATE config SET value = ? WHERE key = ? AND value IS ?",
              )
              .run(to, GAP_THROUGH_KEY, round.seen);
      if (claimed.changes === 0) return false;
      for (const r of round.counts)
        upsert.run(r.day, r.kind, r.bucket, r.n, r.usd);
      prune.run(utcDay(round.plan.to - GAP_KEEP_DAYS * DAY_SEC));
      return true;
    })
    .immediate();
}

export interface GapStatsRun {
  /** 这一轮处理的段；什么都没做时是 null。 */
  processed: { from: number; to: number } | null;
  missingSec: number;
  /** 记进 gap 的成交笔数。 */
  fills: number;
  /** 标记推到了哪里；没动是 null。 */
  through: number | null;
  /** 这一段已经被同库的另一个引擎进程认领、算过，这一轮什么都没写。 */
  claimedElsewhere: boolean;
}

/**
 * 共识循环里的一轮：读标记、定段、计数（prepareGapRound），再在一个事务里认领这一段、写库、推标记
 * （commitGapRound）。只读传进来的窗口，不调上游。
 */
export function runGapStats(input: GapRoundInput): GapStatsRun {
  const idle = {
    processed: null,
    missingSec: 0,
    fills: 0,
    through: null,
    claimedElsewhere: false,
  };
  const round = prepareGapRound(input);
  if (!round) return idle;
  if (!commitGapRound(input.db, round)) {
    return { ...idle, claimedElsewhere: true };
  }
  const { plan } = round;
  return {
    processed: plan.process,
    missingSec: plan.missing ? plan.missing.to - plan.missing.from : 0,
    fills: round.fills,
    through: plan.to,
    claimedElsewhere: false,
  };
}

// ------------------------------------------------------------------ 读数

export interface Tally {
  n: number;
  usd: number;
}

export interface GapBucketReading extends Tally {
  key: string;
  lo: number | null; // none 是 null
  hi: number | null;
}

export interface ShareReading extends Tally {
  /** 占全部成交（笔数、金额）的比例；没有成交是 null。 */
  shareN: number | null;
  shareUsd: number | null;
}

export interface CandidateReading {
  gapSec: number;
  /** 间隔不超过 g 的成交。 */
  within: ShareReading;
  /** 间隔在 g 到 2g 之间（大于 g、不超过 2g）的成交。 */
  between: ShareReading;
  sessions: Record<SessionBucket, Tally>;
  /** 全小单合单张数 / 含过门槛单笔的合单张数；分母为 0 是 null。 */
  smallOnlyRatio: number | null;
}

export type GateVerdict = "pass" | "fail" | "insufficient" | "pending";

export interface GapStatsReport {
  nowSec: number;
  /**
   * 读哪几天。full：今天之前 7 个记全了的 UTC 日；partial：还不满 7 天，读已有的那几天（含今天）；
   * empty：一行都没有。
   */
  window: { kind: "full" | "partial" | "empty"; days: string[] };
  coverage: {
    processedSec: number;
    missingSec: number;
    /** 缺口占（处理 + 缺口）的比例；都是 0 时是 null。 */
    missingShare: number | null;
    rounds: number;
    truncatedRounds: number;
    /** 有缺口的日子。 */
    missingDays: { day: string; sec: number }[];
    /** 今天之前的 7 天里记全了几天（满 7 天才下结论）。 */
    fullDays: number;
    /** 读到的行里最早的一天；没有是 null。 */
    firstDay: string | null;
  };
  gaps: { buckets: GapBucketReading[]; none: Tally; total: Tally };
  candidates: CandidateReading[];
  gateA: {
    /** 读数够不够下结论：满 7 天、缺口不超过一成。 */
    sufficient: boolean;
    reason: "ok" | "empty" | "under-7-days" | "too-many-gaps";
    c1: {
      /** 按笔数、按金额各自满足的最小 g；四个都不满足是 null。 */
      byCount: number | null;
      byUsd: number | null;
      /** 两者取较大的；有一个是 null 就是 null。 */
      gapSec: number | null;
      verdict: GateVerdict;
    };
    /** 合单引擎影子期的通知覆盖率（lib/orders/shadow.ts）。没给读数时 verdict 是 pending。 */
    c2: ShadowGate;
    c3: {
      /** 按哪个间隔算的：第 1 条有结论用它，否则用默认的 120 秒。 */
      gapSec: number;
      smallOnly: number;
      anchored: number;
      ratio: number | null;
      verdict: GateVerdict;
    };
  };
  rules: {
    candidatesSec: number[];
    defaultGapSec: number;
    maxSpanSec: number;
    lagSec: number;
    lookbackSec: number;
    betweenMax: number;
    smallOnlyMax: number;
    days: number;
    maxMissing: number;
    keepDays: number;
  };
  declarations: string[];
}

const ratio = (part: number, whole: number): number | null =>
  whole > 0 ? part / whole : null;

const emptyTally = (): Tally => ({ n: 0, usd: 0 });

interface StatRow {
  day: string;
  kind: string;
  bucket: string;
  n: number;
  usd: number;
}

/** 今天之前的 7 个 UTC 日，早的在前。 */
const priorDays = (today: string): string[] => {
  const days: string[] = [];
  for (let i = GATE_A_DAYS; i >= 1; i--) days.push(shiftDay(today, -i));
  return days;
};

/** 这 7 天里记全了几天：处理加缺口的秒数不少于一天减半小时。 */
function fullDaysOf(rows: readonly StatRow[], today: string): string[] {
  const accounted = new Map<string, number>();
  for (const r of rows) {
    if (r.kind !== "cover") continue;
    if (r.bucket !== "processed" && r.bucket !== "missing") continue;
    accounted.set(r.day, (accounted.get(r.day) ?? 0) + r.n);
  }
  return priorDays(today).filter(
    (d) => (accounted.get(d) ?? 0) >= DAY_SEC - FULL_DAY_SLACK_SEC,
  );
}

/** 定读哪几天：今天之前的 7 天都记全了就读这 7 天，否则读已有的（最多到 7 天前，含今天）。 */
export function pickGapWindow(
  rows: readonly StatRow[],
  today: string,
): GapStatsReport["window"] {
  if (rows.length === 0) return { kind: "empty", days: [] };
  const prior = priorDays(today);
  if (fullDaysOf(rows, today).length === prior.length) {
    return { kind: "full", days: prior };
  }
  const days = [...prior, today].filter((d) => rows.some((r) => r.day === d));
  return days.length > 0
    ? { kind: "partial", days }
    : { kind: "empty", days: [] };
}

/** 还没有影子期读数时第 2 条的样子。 */
const PENDING_SHADOW: ShadowGate = {
  window: "empty",
  days: [],
  fullDays: 0,
  ledgerUsd: 0,
  coveredUsd: 0,
  coverage: null,
  verdict: "pending",
};

/** 按读到的计数出报告，纯函数。第 2 条的读数由调用方给（loadShadowGate）。 */
export function buildGapStatsReport(input: {
  rows: readonly StatRow[];
  nowSec: number;
  shadow?: ShadowGate;
}): GapStatsReport {
  const today = utcDay(input.nowSec);
  const window = pickGapWindow(input.rows, today);
  const inWindow = new Set(window.days);
  const rows = input.rows.filter((r) => inWindow.has(r.day));

  const sum = (kind: string, bucket: string): Tally => {
    const t = emptyTally();
    for (const r of rows) {
      if (r.kind === kind && r.bucket === bucket) {
        t.n += r.n;
        t.usd += r.usd;
      }
    }
    return t;
  };

  const processedSec = sum("cover", "processed").n;
  const missingSec = sum("cover", "missing").n;
  const missingDays = window.days
    .map((day) => ({
      day,
      sec: rows
        .filter(
          (r) => r.day === day && r.kind === "cover" && r.bucket === "missing",
        )
        .reduce((s, r) => s + r.n, 0),
    }))
    .filter((d) => d.sec > 0);
  const firstDay =
    input.rows.length > 0
      ? input.rows.reduce((m, r) => (r.day < m ? r.day : m), input.rows[0].day)
      : null;

  const buckets: GapBucketReading[] = GAP_BUCKETS.map((b) => ({
    key: b.key,
    lo: b.lo,
    hi: b.hi,
    ...sum("gap", b.key),
  }));
  const none = sum("gap", NO_PREV_BUCKET);
  const total: Tally = {
    n: buckets.reduce((s, b) => s + b.n, none.n),
    usd: buckets.reduce((s, b) => s + b.usd, none.usd),
  };
  const share = (t: Tally): ShareReading => ({
    ...t,
    shareN: ratio(t.n, total.n),
    shareUsd: ratio(t.usd, total.usd),
  });
  const span = (lo: number, hi: number): Tally => {
    // 间隔在 (lo, hi] 里的桶；桶的边界正好落在候选间隔和它的两倍上。
    const t = emptyTally();
    for (const b of buckets) {
      if (b.lo != null && b.lo > lo && b.hi != null && b.hi <= hi) {
        t.n += b.n;
        t.usd += b.usd;
      }
    }
    return t;
  };

  const candidates: CandidateReading[] = GAP_CANDIDATES_SEC.map((g) => {
    const kind = sessKind(g);
    const sessions = {
      all: sum(kind, "all"),
      qualified: sum(kind, "qualified"),
      anchored: sum(kind, "anchored"),
      small_only: sum(kind, "small_only"),
      alertable_fills: sum(kind, "alertable_fills"),
    };
    return {
      gapSec: g,
      within: share(span(-1, g)),
      between: share(span(g, 2 * g)),
      sessions,
      smallOnlyRatio: ratio(sessions.small_only.n, sessions.anchored.n),
    };
  });

  const missingShare = ratio(missingSec, processedSec + missingSec);
  const reason: GapStatsReport["gateA"]["reason"] =
    window.kind === "empty"
      ? "empty"
      : window.kind === "partial"
        ? "under-7-days"
        : missingShare != null && missingShare > GATE_A_MAX_MISSING
          ? "too-many-gaps"
          : "ok";
  const sufficient = reason === "ok";

  const firstUnder = (pick: (c: CandidateReading) => number | null) =>
    candidates.find((c) => {
      const v = pick(c);
      return v != null && v < GATE_A_BETWEEN_MAX;
    })?.gapSec ?? null;
  const byCount = firstUnder((c) => c.between.shareN);
  const byUsd = firstUnder((c) => c.between.shareUsd);
  const c1Gap =
    byCount != null && byUsd != null ? Math.max(byCount, byUsd) : null;
  const c1Verdict: GateVerdict = !sufficient
    ? "insufficient"
    : c1Gap != null
      ? "pass"
      : "fail";

  const c3Gap = c1Verdict === "pass" && c1Gap != null ? c1Gap : GAP_DEFAULT_SEC;
  const c3Cand = candidates.find((c) => c.gapSec === c3Gap);
  const c3Ratio = c3Cand?.smallOnlyRatio ?? null;
  const c3Verdict: GateVerdict = !sufficient
    ? "insufficient"
    : c3Ratio == null
      ? "insufficient"
      : c3Ratio <= GATE_A_SMALL_ONLY_MAX
        ? "pass"
        : "fail";

  const rules = {
    candidatesSec: [...GAP_CANDIDATES_SEC],
    defaultGapSec: GAP_DEFAULT_SEC,
    maxSpanSec: GAP_MAX_SPAN_SEC,
    lagSec: GAP_LAG_SEC,
    lookbackSec: GAP_LOOKBACK_SEC,
    betweenMax: GATE_A_BETWEEN_MAX,
    smallOnlyMax: GATE_A_SMALL_ONLY_MAX,
    days: GATE_A_DAYS,
    maxMissing: GATE_A_MAX_MISSING,
    keepDays: GAP_KEEP_DAYS,
  };

  return {
    nowSec: input.nowSec,
    window,
    coverage: {
      processedSec,
      missingSec,
      missingShare,
      rounds: sum("cover", "rounds").n,
      truncatedRounds: sum("cover", "truncated_rounds").n,
      missingDays,
      fullDays: fullDaysOf(input.rows, today).length,
      firstDay,
    },
    gaps: { buckets, none, total },
    candidates,
    gateA: {
      sufficient,
      reason,
      c1: { byCount, byUsd, gapSec: c1Gap, verdict: c1Verdict },
      c2: input.shadow ?? PENDING_SHADOW,
      c3: {
        gapSec: c3Gap,
        smallOnly: c3Cand?.sessions.small_only.n ?? 0,
        anchored: c3Cand?.sessions.anchored.n ?? 0,
        ratio: c3Ratio,
        verdict: c3Verdict,
      },
    },
    rules,
    declarations: gapDeclarations(rules),
  };
}

/** 卡片底部的口径说明，事先定好，不按结果改。 */
export function gapDeclarations(rules: GapStatsReport["rules"]): string[] {
  const cands = rules.candidatesSec.join("、");
  const pctOf = (x: number) => `${Math.round(x * 100)}%`;
  return [
    `只用共识循环每 5 分钟已经拉到的成交窗口（近 6 小时、每笔 2,000 美元以上），不多打一次上游；只存每天的计数，不存逐笔成交，留 ${rules.keepDays} 天。`,
    "能进合单的成交才算：方向和价格区间符合提醒条件（默认价格高于 95¢ 的不算）。同一钱包、同一结果代币、同一方向是一个归并键。",
    `每轮只处理成交时间在上次处理到的地方之后、抓窗口那一刻 ${rules.lagSec / 60} 分钟之前的那一段，每笔只算一次；每笔往前至少看 ${rules.lookbackSec / 60} 分钟（合单最长 ${rules.maxSpanSec / 60} 分钟加最大的候选间隔）。买卖有一边没抓到的那一轮跳过，下一轮从原处接着算。窗口没盖住、或者往前看不够的那一段记成缺口，写在卡片上，不当成 0。`,
    "间隔：每笔成交和同键上一笔隔多少秒，落进哪个桶；窗口里没有上一笔的单独算一类。占比的分母是全部成交，包括没有上一笔的。181 到 300 秒、301 到 600 秒各切成两段，这样 120 秒、180 秒两档的「g 到 2g」也能按桶算准。",
    `合单：按 ${cands} 秒各切一遍，相邻两笔不超过间隔、离首笔不超过 ${rules.maxSpanSec} 秒算同一张，在收单的那一轮记一次，记在收单那天。合计过门槛的合单里，含一笔单独过门槛成交的算「含过门槛单笔」，一笔都没有的算「全小单」。`,
    `闸门 A 第 1 条：在 ${cands} 秒里找最小的 g，使间隔大于 g、不超过 2g 的成交不到 ${pctOf(rules.betweenMax)}；按笔数和按金额各找一次，取较大的那个。四个都不满足算不过。`,
    "闸门 A 第 2 条：合单引擎影子期的通知覆盖率不低于 90%，今天之前 7 个整天都在影子期里才下结论；覆盖率的口径写在「管线」页签合单引擎那张卡上。",
    `闸门 A 第 3 条：按第 1 条取的间隔（没有结论时按 ${rules.defaultGapSec} 秒），全小单合单的张数除以含过门槛单笔的合单张数，不超过 ${pctOf(rules.smallOnlyMax)} 算过。`,
    `读今天之前 ${rules.days} 个记全了的 UTC 日；不满 ${rules.days} 天，或者缺口超过（处理加缺口）时长的 ${pctOf(rules.maxMissing)}，第 1、3 条写「数据不足」，不给结论。`,
    "这些读数只是定合单规则用的，不进推送，不改任何已发布的数字。",
  ];
}

/** 读最近 8 个 UTC 日的计数（今天和之前 7 天）。 */
export function readGapStatsRows(db: DB, nowSec: number): StatRow[] {
  const from = shiftDay(utcDay(nowSec), -GATE_A_DAYS);
  return db
    .prepare(
      "SELECT day, kind, bucket, n, usd FROM order_gap_stats WHERE day >= ? ORDER BY day",
    )
    .all(from) as StatRow[];
}

/**
 * 闸门 A 第 1 条的读数，合单引擎卡片的推送开关确认框用（S12）：第 1 条的结论，成交笔数（0 是还
 * 没有成交），和读数不够下结论的原因。
 */
export interface GateOneReading {
  c1: GapStatsReport["gateA"]["c1"];
  fills: number;
  reason: GapStatsReport["gateA"]["reason"];
  fullDays: number;
  days: number;
  maxMissing: number;
}

export const gateOneReading = (r: GapStatsReport): GateOneReading => ({
  c1: r.gateA.c1,
  fills: r.gaps.total.n,
  reason: r.gateA.reason,
  fullDays: r.coverage.fullDays,
  days: r.rules.days,
  maxMissing: r.rules.maxMissing,
});

/**
 * 闸门 A 第 3 条的读数，合单引擎卡片的全小单推送开关确认框用（S17）：第 3 条的读数和结论，按哪个
 * 间隔算的（第 1 条过了用它的结果，否则按默认间隔），门槛，和读数不够下结论的原因。
 */
export interface GateThreeReading {
  c3: GapStatsReport["gateA"]["c3"];
  /** 第 1 条有没有结论（有就按它取的间隔算，没有按默认间隔）。 */
  c1Pass: boolean;
  defaultGapSec: number;
  /** 全小单合单 / 含过门槛单笔的合单，不超过它算过。 */
  smallOnlyMax: number;
  reason: GapStatsReport["gateA"]["reason"];
  fullDays: number;
  days: number;
  maxMissing: number;
}

export const gateThreeReading = (r: GapStatsReport): GateThreeReading => ({
  c3: r.gateA.c3,
  c1Pass: r.gateA.c1.verdict === "pass",
  defaultGapSec: r.rules.defaultGapSec,
  smallOnlyMax: r.rules.smallOnlyMax,
  reason: r.gateA.reason,
  fullDays: r.coverage.fullDays,
  days: r.rules.days,
  maxMissing: r.rules.maxMissing,
});

/** 管理接口用。 */
export function loadGapStatsReport(db: DB, nowSec: number): GapStatsReport {
  return buildGapStatsReport({
    rows: readGapStatsRows(db, nowSec),
    nowSec,
    shadow: loadShadowGate(db, nowSec),
  });
}
