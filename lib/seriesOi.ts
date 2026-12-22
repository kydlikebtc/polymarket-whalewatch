import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { mapLimit } from "./mapLimit";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { fetchOiValue, type Fetcher } from "./oiSnapshot";
import { hourOf } from "./seriesRollup";

// 逐小时未平仓量(Coinglass 方向第一期 ②,2026-11-10)。
//
// 行情快照(lib/marketSnapshot.ts)一轮读得到每个事件的未平仓量,读不到单个市场的:那个
// 要一个市场一个市场地问 /v2/oi?condition=<id>(一次只认一个市场,上游不给历史)。这里
// 每个整点小时给成交前 500 名里的市场各问一次,存两处:
//
//   - market_latest.oi / oi_at:这个市场最新的读数和读到它的时刻,总表读它;
//   - series_market_1h.oi:读到它的那个小时的小时线(行不在就先插一行 n = 0 的,行情
//     快照卷线时只补别的列,不动 oi)。日线的 oi 由卷线从当天的小时线里取最后一个。
//
// 怎么摊开:不在整点一口气问 500 次,而是每 5 分钟问一批(60 个,3 路并发),按成交排名
// 从前往后,9 轮问完,一小时还剩 3 轮的余量给读失败的重问。一个市场一小时最多问 3 次;
// 一轮里失败满 8 次就收手(上游在限流或者挂了,别顶着问),剩下的留给下一轮。
//
// 读哪些市场:总表里最近两轮快照见到的、排名在前 500 以内、不是短周期盘、这一小时还没
// 读过的。排名是按 24 小时成交排的,短周期盘也占名次,所以实际不到 500 个。
//
// 口径:value 是这个市场各结果(股数 − 手续费账户的股数)× 现价,二元盘里就是完整仓的
// 份数,不随价格动。负风险盘(market_latest.neg_risk = 1)的读数会跟着价格动(原因见
// lib/oiSnapshot.ts 开头),照存不误,读的页面自己标出来。上游答了但没有这个市场那一行
// 时不写:没有读数是 NULL,不是 0。
//
// 只是展示和研究读数:不写 alerts,不进战绩、评分、信号总线和任何推送。**不打心跳。**

export const HOURLY_OI_LABEL = "hourlyOi";
/** 读成交排名在这以内的市场。 */
export const HOURLY_OI_TOP = 500;
/** 一轮最多问几个市场。 */
export const HOURLY_OI_PER_PASS = 60;
export const HOURLY_OI_CONCURRENCY = 3;
/** 一轮最多花这么久:过了就不再发新请求,已经发出去的等它回来。 */
export const HOURLY_OI_BUDGET_MS = 90_000;
/** 一个市场一小时最多问几次(读失败、或者上游没有它那一行,都算一次)。 */
export const HOURLY_OI_MAX_TRIES = 3;
/** 一轮里失败满这么多次就收手。 */
export const HOURLY_OI_ABORT_AFTER = 8;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    // 不原地重试:失败的留给 5 分钟后的下一轮,被限流时不顶着问。
    attempts: 1,
    timeoutMs: 8_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: HOURLY_OI_LABEL,
  });

/** 这一小时里每个市场已经问过几次(进程内;重启就清零,最多多问几次)。 */
const tries = new Map<string, { hour: number; n: number }>();

/** 测试用:清掉进程内的次数记录。 */
export function resetHourlyOiState(): void {
  tries.clear();
}

export interface HourlyOiDeps {
  nowSec?: () => number;
  /** 毫秒时钟,只用来算这一轮花了多久。 */
  nowMs?: () => number;
  fetcher?: Fetcher;
  perPass?: number;
  budgetMs?: number;
}

export interface HourlyOiResult {
  /** 这一轮开始时所在的整点小时。 */
  hour: number;
  /** 该读的市场有多少(最近两轮见到、排前 500、不是短周期盘)。 */
  top: number;
  /** 这一轮问了几个。 */
  asked: number;
  /** 读到并存下的。 */
  stored: number;
  /** 上游答了,但没有这个市场那一行。 */
  missing: number;
  /** 读失败的(网络错误、超时、非 2xx)。 */
  failed: number;
  /** 这一轮之后,这一小时还没读到的(含已经问满次数、不会再问的)。 */
  remaining: number;
  /** 其中已经问满次数、这一小时不会再问的。 */
  gaveUp: number;
  /** 因为失败太多提前收手了。 */
  aborted: boolean;
  /** 这一轮最后一次失败报的是什么;没有失败是 null。 */
  lastError: string | null;
  ms: number;
}

interface Candidate {
  cid: string;
  marketId: number;
}

/**
 * 一轮:给这一小时还没读过的市场里排名最靠前的一批各问一次未平仓量。读到的在这一轮
 * 末尾一个事务里写下去;中途抛错(不该发生,每个市场自己接住了错误)也先把读到的写了。
 */
export async function runHourlyOi(
  db: DB,
  deps: HourlyOiDeps = {},
): Promise<HourlyOiResult> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const fetcher = deps.fetcher ?? defaultFetcher;
  const perPass = deps.perPass ?? HOURLY_OI_PER_PASS;
  const budgetMs = deps.budgetMs ?? HOURLY_OI_BUDGET_MS;

  const startedMs = nowMs();
  const startSec = nowSec();
  const hour = hourOf(startSec);
  for (const [cid, t] of tries) if (t.hour !== hour) tries.delete(cid);

  const fresh = startSec - LATEST_FRESH_SEC;
  const scope = `FROM market_latest
     WHERE seen_at >= ? AND short_window = 0 AND market_id IS NOT NULL AND rank <= ?`;
  const top = (
    db.prepare(`SELECT COUNT(*) AS n ${scope}`).get(fresh, HOURLY_OI_TOP) as {
      n: number;
    }
  ).n;
  const due = db
    .prepare(
      `SELECT condition_id AS cid, market_id AS marketId ${scope}
          AND (oi_at IS NULL OR oi_at < ?) ORDER BY rank`,
    )
    .all(fresh, HOURLY_OI_TOP, hour) as Candidate[];

  const exhausted = (c: Candidate): boolean =>
    (tries.get(c.cid)?.n ?? 0) >= HOURLY_OI_MAX_TRIES;
  const batch = due.filter((c) => !exhausted(c)).slice(0, perPass);

  const result: HourlyOiResult = {
    hour,
    top,
    asked: 0,
    stored: 0,
    missing: 0,
    failed: 0,
    remaining: due.length,
    gaveUp: 0,
    aborted: false,
    lastError: null,
    ms: 0,
  };

  const readings: { c: Candidate; value: number; at: number }[] = [];
  const cacheBust = String(startSec);
  const bump = (c: Candidate): void => {
    const t = tries.get(c.cid);
    if (t) t.n++;
    else tries.set(c.cid, { hour, n: 1 });
  };
  try {
    await mapLimit(batch, HOURLY_OI_CONCURRENCY, async (c) => {
      if (
        result.failed >= HOURLY_OI_ABORT_AFTER ||
        nowMs() - startedMs > budgetMs
      ) {
        if (result.failed >= HOURLY_OI_ABORT_AFTER) result.aborted = true;
        return;
      }
      result.asked++;
      bump(c);
      try {
        const value = await fetchOiValue(c.cid, cacheBust, fetcher);
        if (value == null) result.missing++;
        else readings.push({ c, value, at: nowSec() });
      } catch (e) {
        result.failed++;
        result.lastError = e instanceof Error ? e.message : String(e);
      }
    });
  } finally {
    if (readings.length > 0) {
      const setLatest = db.prepare(
        "UPDATE market_latest SET oi = ?, oi_at = ? WHERE condition_id = ?",
      );
      const setBar = db.prepare(
        `INSERT INTO series_market_1h (market_id, ts, oi, n) VALUES (?, ?, ?, 0)
         ON CONFLICT(market_id, ts) DO UPDATE SET oi = excluded.oi`,
      );
      db.transaction(() => {
        // 按市场 id 排着写:小时线按市场聚簇。
        readings.sort((a, b) => a.c.marketId - b.c.marketId);
        for (const r of readings) {
          setLatest.run(r.value, r.at, r.c.cid);
          setBar.run(r.c.marketId, hourOf(r.at), Math.round(r.value));
        }
      })();
      result.stored = readings.length;
    }
    result.remaining = due.length - result.stored;
    const stored = new Set(readings.map((r) => r.c.cid));
    result.gaveUp = due.filter(
      (c) => !stored.has(c.cid) && exhausted(c),
    ).length;
    result.ms = nowMs() - startedMs;
  }
  return result;
}

/**
 * 引擎日志里的一行。有失败、有问满次数还没读到的,每一轮都打(warn);读完了这一小时
 * 的那一轮打一行;别的轮次是 null(不刷屏)。
 */
export function hourlyOiLogLine(
  r: HourlyOiResult,
): { level: "log" | "warn"; line: string } | null {
  if (r.asked === 0) return null;
  const at = new Date(r.hour * 1000).toISOString().slice(0, 13);
  const done = r.top - r.remaining;
  const head = `[oi-hourly] ${at}h: ${done} / ${r.top} markets read`;
  const tail =
    ` · this pass +${r.stored}` +
    (r.missing > 0 ? ` · ${r.missing} without a row` : "") +
    (r.failed > 0 ? ` · ${r.failed} failed (${r.lastError ?? "?"})` : "") +
    (r.gaveUp > 0 ? ` · ${r.gaveUp} given up for this hour` : "") +
    (r.aborted ? " · stopped early" : "") +
    ` · ${(r.ms / 1000).toFixed(1)}s`;
  if (r.failed > 0 || r.aborted) return { level: "warn", line: head + tail };
  // 这一小时能读的都读了(剩下的只有问满次数的)。
  if (r.remaining === r.gaveUp) return { level: "log", line: head + tail };
  return null;
}
