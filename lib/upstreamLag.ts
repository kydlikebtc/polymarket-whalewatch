import type { DB } from "./db";
import {
  SLOW_LAG_SEC,
  SNAPSHOT_STALE_SEC,
  type FreshnessVerdict,
  type UpstreamStatusReport,
} from "./upstreamStatus";

// 上游延迟曲线(第二轮 U11,2026-11-04)。
//
// /status 原来只有「此刻」那一格:Polymarket 自报的数据延迟是打开页面那一刻问的,
// 页面关着的时候上游慢没慢过,事后说不出来。现在引擎每分钟问一次 /v2/status,记
// 一行(问的时刻、结论、延迟、最慢的那类数据),留 24 小时,/status 画成曲线。
//
// 只记,不另立口径:结论就是 lib/upstreamStatus 的 judgeFreshness。快照旧了、上游
// 没报延迟、接口没答上来,这一分钟都记成判不了、延迟留空,曲线在那里断开 —— 不拿
// 旧快照里的数冒充那一分钟。引擎没在跑的那几分钟一行都没有,曲线同样断开,另记成
// 「没记录」:状态页只画有真行背书的点(app/status/page.tsx 文件头那条规矩)。
//
// 成本:每分钟 1 次 /v2/status(这条路由限 100 次 / 10 秒),一天 1,440 次;表最多
// 1,440 行。/api/upstream 那份「此刻」的读数照旧现问、全站 60 秒一份 —— 它要在引擎
// 停了的时候也答得上来,不能只等引擎记的行。
//
// 不打心跳:与持仓快照同一个理由(展示用的循环停了,不该让 /api/health 变红、冻结
// 对外投递)。它停了,曲线右端会多出一段「没记录」。

/** 一分钟一行。 */
export const LAG_BUCKET_SEC = 60;
/** 留 24 小时。 */
export const LAG_KEEP_SEC = 24 * 3600;
/** 曲线下面最多列几段异常时段(新的在前)。 */
export const MAX_SPANS = 8;

const VERDICTS: ReadonlySet<string> = new Set<FreshnessVerdict>([
  "ok",
  "slow",
  "stale_snapshot",
  "unmeasured",
  "unreachable",
]);

const bucketOf = (sec: number): number =>
  Math.floor(sec / LAG_BUCKET_SEC) * LAG_BUCKET_SEC;
const isMeasured = (v: FreshnessVerdict): boolean => v === "ok" || v === "slow";

/** 记下这一分钟的读数(同一分钟再记就覆盖),顺手删掉 24 小时以前的行。 */
export function recordUpstreamLag(db: DB, report: UpstreamStatusReport): void {
  const minute = bucketOf(report.checkedAt);
  const measured = isMeasured(report.verdict);
  const f = report.freshness;
  db.prepare(
    `INSERT OR REPLACE INTO upstream_lag (minute, checked_at, verdict, lag_sec, worst)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    minute,
    report.checkedAt,
    report.verdict,
    measured ? (f?.lagSec ?? null) : null,
    measured ? (f?.worst ?? null) : null,
  );
  db.prepare("DELETE FROM upstream_lag WHERE minute <= ?").run(
    minute - LAG_KEEP_SEC,
  );
}

export interface UpstreamLagPoint {
  /** 分钟桶的起点(epoch 秒)。 */
  at: number;
  verdict: FreshnessVerdict;
  /** 只在量到了(ok / slow)时有值。 */
  lagSec: number | null;
  /** 最慢的那类数据;量到了才有。 */
  worst: string | null;
}

/**
 * 一段连续的异常时段:slow = 上游慢了;unmeasured = 判不了(快照旧了、没报延迟、
 * 接口没答上来);missing = 应有却没有一行(引擎没在跑,或这一分钟没问成)。
 */
export type UpstreamLagSpanKind = "slow" | "unmeasured" | "missing";

export interface UpstreamLagSpan {
  kind: UpstreamLagSpanKind;
  /** 第一分钟和最后一分钟(分钟桶起点,两头都含)。 */
  from: number;
  to: number;
  minutes: number;
  /** 这一段里最大的延迟;slow 才有。 */
  maxLagSec: number | null;
}

export interface UpstreamLagHistory {
  nowSec: number;
  bucketSec: number;
  /** 窗口起点(含):现在这一分钟往前 24 小时。 */
  fromSec: number;
  /** 窗口里最早 / 最新的一行;一行都没有时 null。 */
  firstAt: number | null;
  latestAt: number | null;
  thresholds: { slowLagSec: number; staleSnapshotSec: number };
  summary: {
    /** 从最早一行到现在应有的分钟数(这一分钟还没记的不算)。 */
    expected: number;
    /** 记下了的分钟数 = ok + slow + unmeasured。 */
    recorded: number;
    ok: number;
    slow: number;
    unmeasured: number;
    /** expected − recorded。 */
    missing: number;
    /** 量到了的那些分钟里,延迟的中位数、最大值和最大值出现的那一分钟。 */
    medianLagSec: number | null;
    maxLagSec: number | null;
    maxLagAt: number | null;
  };
  /** 慢、判不了、没记录的连续时段,新的在前,最多 MAX_SPANS 段。 */
  spans: UpstreamLagSpan[];
  /** 一共几段(spans 只给最新的 MAX_SPANS 段)。 */
  spanCount: number;
  /** 旧 → 新;没有行的分钟不出现。 */
  points: UpstreamLagPoint[];
}

/** 读近 24 小时。零上游,最多 1,440 行。 */
export function readUpstreamLagHistory(
  db: DB,
  nowSec: number,
): UpstreamLagHistory {
  const nowBucket = bucketOf(nowSec);
  const fromSec = nowBucket - LAG_KEEP_SEC + LAG_BUCKET_SEC;
  const rows = db
    .prepare(
      `SELECT minute, verdict, lag_sec, worst FROM upstream_lag
        WHERE minute >= ? AND minute <= ? ORDER BY minute`,
    )
    .all(fromSec, nowBucket) as {
    minute: number;
    verdict: string;
    lag_sec: number | null;
    worst: string | null;
  }[];
  const points: UpstreamLagPoint[] = rows.map((r) => {
    // 表里只会有这五种;万一混进别的,当判不了,不当量到了。
    const verdict = (
      VERDICTS.has(r.verdict) ? r.verdict : "unmeasured"
    ) as FreshnessVerdict;
    const measured = isMeasured(verdict) && r.lag_sec != null;
    return {
      at: r.minute,
      verdict: measured || !isMeasured(verdict) ? verdict : "unmeasured",
      lagSec: measured ? r.lag_sec : null,
      worst: measured ? r.worst : null,
    };
  });

  const firstAt = points[0]?.at ?? null;
  const latestAt = points.at(-1)?.at ?? null;
  // 引擎在每分钟的第 5 秒才问:这一分钟还没记的,不算缺。
  const end = latestAt === nowBucket ? nowBucket : nowBucket - LAG_BUCKET_SEC;
  const expected =
    firstAt == null || end < firstAt ? 0 : (end - firstAt) / LAG_BUCKET_SEC + 1;

  let ok = 0;
  let slow = 0;
  let unmeasured = 0;
  const lags: number[] = [];
  let maxLagSec: number | null = null;
  let maxLagAt: number | null = null;
  for (const p of points) {
    if (p.verdict === "ok") ok++;
    else if (p.verdict === "slow") slow++;
    else unmeasured++;
    if (p.lagSec != null) {
      lags.push(p.lagSec);
      if (maxLagSec == null || p.lagSec > maxLagSec) {
        maxLagSec = p.lagSec;
        maxLagAt = p.at;
      }
    }
  }
  lags.sort((a, b) => a - b);
  const mid = lags.length >> 1;
  const medianLagSec =
    lags.length === 0
      ? null
      : lags.length % 2 === 1
        ? lags[mid]
        : (lags[mid - 1] + lags[mid]) / 2;

  // 逐分钟走一遍,把相邻的同类异常并成一段。
  const all: UpstreamLagSpan[] = [];
  if (firstAt != null) {
    const byMinute = new Map(points.map((p) => [p.at, p]));
    let cur: UpstreamLagSpan | null = null;
    for (let m = firstAt; m <= end; m += LAG_BUCKET_SEC) {
      const p = byMinute.get(m);
      const kind: UpstreamLagSpanKind | null =
        p == null
          ? "missing"
          : p.verdict === "ok"
            ? null
            : p.verdict === "slow"
              ? "slow"
              : "unmeasured";
      if (kind == null) {
        cur = null;
        continue;
      }
      const lag = kind === "slow" ? (p?.lagSec ?? null) : null;
      if (cur != null && cur.kind === kind) {
        cur.to = m;
        cur.minutes++;
        if (lag != null && (cur.maxLagSec == null || lag > cur.maxLagSec)) {
          cur.maxLagSec = lag;
        }
      } else {
        cur = { kind, from: m, to: m, minutes: 1, maxLagSec: lag };
        all.push(cur);
      }
    }
  }

  return {
    nowSec,
    bucketSec: LAG_BUCKET_SEC,
    fromSec,
    firstAt,
    latestAt,
    thresholds: {
      slowLagSec: SLOW_LAG_SEC,
      staleSnapshotSec: SNAPSHOT_STALE_SEC,
    },
    summary: {
      expected,
      recorded: points.length,
      ok,
      slow,
      unmeasured,
      missing: Math.max(0, expected - points.length),
      medianLagSec,
      maxLagSec,
      maxLagAt,
    },
    spans: all.reverse().slice(0, MAX_SPANS),
    spanCount: all.length,
    points,
  };
}
