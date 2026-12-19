import type { DB } from "../db";
import { portfolioCovers, type PerpsPortfolio } from "./client";
import { hourOf } from "./store";

// 关口 P2：永续「平仓」事件的误报核对（Y8，T30，2026-12-17）。
//
// 平仓事件是两轮仓位榜比出来的：上一轮在榜上、这一轮不在。榜只有每个品种的前 1,000 仓，读失败的品种已经
// 不出事件（T29），剩下的误报来源是上游榜本身的抖动。这里抽样核对：
// - 抽样：每轮新出的平仓事件里随机抽最多 2 个，每小时（按抽中的时刻算整点）最多 20 个。每轮最多 2 个是为了
//   让样本散在一小时的 12 轮里，不全挤在整点后头几轮。
// - 核对：事件时刻 10 分钟后，用 info/portfolio?address= 重读这个账户。同一品种还有仓位、方向和平仓前相同
//   （size 符号相同、绝对值不为 0）就是误报；没有仓位或者方向反了算平仓属实。读失败的样本记 failed，不进分母。
//   上游回答里的 coverage 说这个品种这次没读到（missing_instrument_ids，或 metadata_available 是 false，12-18 实读才知道
//   有这个字段）时，「没有仓位」不能算属实，同样记 failed，不进分母。
// - 预算：portfolio 和钱包页（T32）共用全站每分钟 30 次（lib/perps/portfolioBudget.ts），核对排在后面；拿不到
//   这一分钟就不读。到期一小时还没读上的记 skipped（不进分母，不补）。
// - 读数：管理页的核对卡看最近 7 天（按抽中时刻）：样本数、误报数、误报率。样本满 200、误报率低于 2% 时，
//   T1 的日报报「可以开」。永续数据不进告警台账、战绩和信号总线。

export const FALSE_CHECK_PER_HOUR = 20;
export const FALSE_CHECK_PER_ROUND = 2;
export const FALSE_CHECK_DELAY_SEC = 600;
/** 到期以后这么久还没读上（预算不够）就放弃。 */
export const FALSE_CHECK_GIVE_UP_SEC = 3600;
/** 一次最多核对几个（引擎每分钟一次）。 */
export const FALSE_CHECK_PER_TICK = 5;
export const FALSE_CHECK_WINDOW_SEC = 7 * 86_400;
export const P2_MIN_SAMPLES = 200;
export const P2_MAX_RATE = 0.02;
export const FALSE_CHECK_CURSOR_KEY = "perps_false_check_round";
const EPS = 1e-12;

export type FalseCheckOutcome = "false" | "ok" | "failed" | "skipped";

function readCursor(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(FALSE_CHECK_CURSOR_KEY) as { value: string } | undefined;
  const v = Number(row?.value);
  return row && Number.isFinite(v) ? v : null;
}

function setCursor(db: DB, round: number): void {
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(FALSE_CHECK_CURSOR_KEY, String(round));
}

interface CloseRow {
  round: number;
  ts: number;
  instrument_id: number;
  symbol: string;
  account: string;
  side: string;
  notional: number | null;
}

/**
 * 抽样：游标之后每一轮的平仓事件，每轮随机抽最多 2 个，这一小时抽满 20 个就停（这一小时剩下的不补）。
 * 第一次跑（没有游标）只记下游标，不抽历史。返回这次抽了几个。
 */
export function sampleCloses(
  db: DB,
  nowSec: number,
  rng: () => number = Math.random,
): number {
  const latest = (
    db.prepare("SELECT MAX(round) AS r FROM perps_events").get() as {
      r: number | null;
    }
  ).r;
  const cursor = readCursor(db);
  if (cursor == null) {
    setCursor(db, latest ?? 0);
    return 0;
  }
  if (latest == null || latest <= cursor) return 0;
  const closes = db
    .prepare(
      "SELECT round, ts, instrument_id, symbol, account, side, notional FROM perps_events WHERE type = 'close' AND round > ? ORDER BY round, symbol, account",
    )
    .all(cursor) as CloseRow[];
  const hour = hourOf(nowSec);
  let used = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM perps_false_checks WHERE sampled_at >= ? AND sampled_at < ?",
      )
      .get(hour, hour + 3600) as { n: number }
  ).n;
  const byRound = new Map<number, CloseRow[]>();
  for (const c of closes) {
    const l = byRound.get(c.round) ?? [];
    l.push(c);
    byRound.set(c.round, l);
  }
  const insert = db.prepare(
    `INSERT OR IGNORE INTO perps_false_checks(round, symbol, account, instrument_id, side, notional, close_ts, sampled_at, due_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let sampled = 0;
  db.transaction(() => {
    for (const [, list] of [...byRound].sort((a, b) => a[0] - b[0])) {
      if (used >= FALSE_CHECK_PER_HOUR) break;
      // 洗牌（Fisher–Yates）后取前几个。
      const l = [...list];
      for (let i = l.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [l[i], l[j]] = [l[j], l[i]];
      }
      const take = Math.min(FALSE_CHECK_PER_ROUND, FALSE_CHECK_PER_HOUR - used);
      for (const c of l.slice(0, take)) {
        const n = insert.run(
          c.round,
          c.symbol,
          c.account,
          c.instrument_id,
          c.side,
          c.notional,
          c.ts,
          nowSec,
          c.ts + FALSE_CHECK_DELAY_SEC,
        ).changes;
        used += n;
        sampled += n;
      }
    }
    setCursor(db, latest);
  })();
  return sampled;
}

/**
 * 判一个样本：同一品种的净仓位（按 instrument_id；上游没给 id 的按 symbol）和平仓前同方向、不为 0 就是误报。
 * 上游说这次没读到这个品种（coverage）时判不了，是 unknown（记 failed）。
 */
export function judgeClose(
  sample: { instrumentId: number; symbol: string; side: string },
  portfolio: PerpsPortfolio,
): { outcome: "false" | "ok" | "unknown"; sizeNow: number | null } {
  if (!portfolioCovers(portfolio, sample.instrumentId))
    return { outcome: "unknown", sizeNow: null };
  let net = 0;
  for (const p of portfolio.positions) {
    const same =
      p.instrumentId != null
        ? p.instrumentId === sample.instrumentId
        : p.symbol != null &&
          p.symbol.toLowerCase() === sample.symbol.toLowerCase();
    if (same && p.size != null && Number.isFinite(p.size)) net += p.size;
  }
  const still = sample.side === "short" ? net < -EPS : net > EPS;
  return { outcome: still ? "false" : "ok", sizeNow: net };
}

export interface CheckDeps {
  read: (address: string) => Promise<PerpsPortfolio>;
  /** 向全站预算拿一次；拿不到返回 false。 */
  take: () => boolean;
}

export interface CheckTickResult {
  checked: number;
  falsePositives: number;
  failed: number;
  /** 到期太久放弃的。 */
  gaveUp: number;
  /** 这一次因为预算停下了。 */
  noBudget: boolean;
}

/** 核对到期的样本（引擎每分钟一次，一次最多 5 个）。 */
export async function checkDueCloses(
  db: DB,
  nowSec: number,
  deps: CheckDeps,
  limit = FALSE_CHECK_PER_TICK,
): Promise<CheckTickResult> {
  const out: CheckTickResult = {
    checked: 0,
    falsePositives: 0,
    failed: 0,
    gaveUp: 0,
    noBudget: false,
  };
  out.gaveUp = db
    .prepare(
      "UPDATE perps_false_checks SET checked_at = ?, outcome = 'skipped' WHERE checked_at IS NULL AND due_at < ?",
    )
    .run(nowSec, nowSec - FALSE_CHECK_GIVE_UP_SEC).changes;
  const due = db
    .prepare(
      "SELECT round, symbol, account, instrument_id, side FROM perps_false_checks WHERE checked_at IS NULL AND due_at <= ? ORDER BY due_at, round, symbol, account LIMIT ?",
    )
    .all(nowSec, limit) as {
    round: number;
    symbol: string;
    account: string;
    instrument_id: number;
    side: string;
  }[];
  const write = db.prepare(
    "UPDATE perps_false_checks SET checked_at = ?, outcome = ?, size_now = ? WHERE round = ? AND symbol = ? AND account = ? AND checked_at IS NULL",
  );
  for (const s of due) {
    if (!deps.take()) {
      out.noBudget = true;
      break;
    }
    let outcome: FalseCheckOutcome;
    let sizeNow: number | null = null;
    try {
      const p = await deps.read(s.account);
      const j = judgeClose(
        { instrumentId: s.instrument_id, symbol: s.symbol, side: s.side },
        p,
      );
      outcome = j.outcome === "unknown" ? "failed" : j.outcome;
      sizeNow = j.sizeNow;
    } catch {
      outcome = "failed";
    }
    write.run(nowSec, outcome, sizeNow, s.round, s.symbol, s.account);
    if (outcome === "failed") out.failed++;
    else {
      out.checked++;
      if (outcome === "false") out.falsePositives++;
    }
  }
  return out;
}

// ------------------------------------------------------------------ 读数

export type P2Verdict = "ready" | "thin" | "high";

export interface FalseCheckSample {
  closeTs: number;
  symbol: string;
  account: string;
  side: string;
  notional: number | null;
  checkedAt: number | null;
  outcome: FalseCheckOutcome | null;
  sizeNow: number | null;
}

export interface FalseCheckStatus {
  windowSec: number;
  /** 进分母的样本：核对完、结果是误报或属实。 */
  samples: number;
  falsePositives: number;
  /** 误报率；没有样本是 null。 */
  rate: number | null;
  failed: number;
  skipped: number;
  pending: number;
  verdict: P2Verdict;
  minSamples: number;
  maxRate: number;
  recent: FalseCheckSample[];
}

export function p2Verdict(samples: number, rate: number | null): P2Verdict {
  if (samples < P2_MIN_SAMPLES || rate == null) return "thin";
  return rate < P2_MAX_RATE ? "ready" : "high";
}

export function readFalseCheckStatus(db: DB, nowSec: number): FalseCheckStatus {
  const since = nowSec - FALSE_CHECK_WINDOW_SEC;
  const counts = new Map<string, number>();
  for (const r of db
    .prepare(
      "SELECT COALESCE(outcome, 'pending') AS o, COUNT(*) AS n FROM perps_false_checks WHERE sampled_at >= ? GROUP BY o",
    )
    .all(since) as { o: string; n: number }[])
    counts.set(r.o, r.n);
  const fp = counts.get("false") ?? 0;
  const samples = fp + (counts.get("ok") ?? 0);
  const rate = samples > 0 ? fp / samples : null;
  const recent = (
    db
      .prepare(
        "SELECT close_ts, symbol, account, side, notional, checked_at, outcome, size_now FROM perps_false_checks WHERE sampled_at >= ? ORDER BY close_ts DESC, symbol, account LIMIT 20",
      )
      .all(since) as {
      close_ts: number;
      symbol: string;
      account: string;
      side: string;
      notional: number | null;
      checked_at: number | null;
      outcome: FalseCheckOutcome | null;
      size_now: number | null;
    }[]
  ).map((r) => ({
    closeTs: r.close_ts,
    symbol: r.symbol,
    account: r.account,
    side: r.side,
    notional: r.notional,
    checkedAt: r.checked_at,
    outcome: r.outcome,
    sizeNow: r.size_now,
  }));
  return {
    windowSec: FALSE_CHECK_WINDOW_SEC,
    samples,
    falsePositives: fp,
    rate,
    failed: counts.get("failed") ?? 0,
    skipped: counts.get("skipped") ?? 0,
    pending: counts.get("pending") ?? 0,
    verdict: p2Verdict(samples, rate),
    minSamples: P2_MIN_SAMPLES,
    maxRate: P2_MAX_RATE,
    recent,
  };
}

export function falseCheckText(s: FalseCheckStatus): string {
  const rate =
    s.rate == null ? "—" : `${(Math.round(s.rate * 1000) / 10).toFixed(1)}%`;
  return `近 7 天核对 ${s.samples}/${s.minSamples} 个平仓，误报 ${s.falsePositives} 个（${rate}，门槛低于 ${s.maxRate * 100}%）；读失败 ${s.failed}、预算不够放弃 ${s.skipped}，不进分母`;
}

export function falseCheckLogLine(r: CheckTickResult): string {
  return `[perps-p2] checked ${r.checked} (${r.falsePositives} false), ${r.failed} failed, ${r.gaveUp} given up${r.noBudget ? ", out of budget" : ""}`;
}
