import type { DB } from "./db";
import type { MarketMeta } from "./gamma";
import {
  fetchMinuteMarks,
  fetchPriceAt,
  MINUTE_MARKS_SEC,
} from "./priceHistory";
import { mapLimit } from "./mapLimit";
import { settleWon } from "./outcomeStats";

// The validation loop's answer to "was this signal any good?": the market
// price 1h/24h after the signal plus the final settlement result. Everything
// here is queried ON DEMAND from public history (prices-history + gamma) —
// no archival layer needed — and cached because past prices are immutable.
export interface AlertOutcome {
  /** 10 分钟标记(2026-08-28 八件套):价格影响持久性的「初动」端。 */
  price10m: number | null;
  price1h: number | null;
  price24h: number | null;
  resolved: boolean;
  resolutionPrice: number | null; // settled price of the alert's outcome (≈0 or 1)
  won: boolean | null; // P&L direction vs the fill price (settleWon); null = push
}

// Minimal payload fields required for outcome tracking. Large/smart payloads
// are single fills; consensus payloads are group aggregates tracked as a
// synthetic BUY at the group's usd-weighted average price, timed at the LAST
// member fill (the moment the alert-worthy formation completed).
// Exported for the markout source cross-check (lib/markoutCrosscheck.ts), which
// must re-derive each mark's target time from the same fields.
export interface TrackablePayload {
  asset: string;
  conditionId: string;
  price: number;
  timestamp: number;
  side: "BUY" | "SELL";
  outcomeIndex: number;
}

export function parseTrackable(
  type: string | null,
  payload: string | null,
): TrackablePayload | null {
  if (!payload) return null;
  try {
    const p = JSON.parse(payload) as Record<string, unknown>;
    // cohort(同批出生,2026-08-28)payload 字段名与 ConsensusGroup 对齐,
    // trackable 语义完全同款:组级合成 BUY,按 USD 加权均价、计时于最后一笔
    // 成员成交。共用 consensus 分支即是契约 —— 两类组告警不发明两套字段学。
    if (type === "consensus" || type === "cohort") {
      // Every member trade of a (conditionId, outcome) group shares the same
      // token, so the group-level asset/outcomeIndex identify it. Pre-upgrade
      // payloads (before detectConsensus carried these fields) skip gracefully.
      if (
        typeof p.asset !== "string" ||
        typeof p.conditionId !== "string" ||
        typeof p.avgBuyPrice !== "number" ||
        typeof p.lastTs !== "number" ||
        typeof p.outcomeIndex !== "number"
      ) {
        return null;
      }
      return {
        asset: p.asset,
        conditionId: p.conditionId,
        price: p.avgBuyPrice,
        timestamp: p.lastTs,
        side: "BUY",
        outcomeIndex: p.outcomeIndex,
      };
    }
    if (
      typeof p.asset !== "string" ||
      typeof p.conditionId !== "string" ||
      typeof p.price !== "number" ||
      typeof p.timestamp !== "number" ||
      (p.side !== "BUY" && p.side !== "SELL") ||
      typeof p.outcomeIndex !== "number"
    ) {
      return null;
    }
    return {
      asset: p.asset,
      conditionId: p.conditionId,
      price: p.price,
      timestamp: p.timestamp,
      side: p.side,
      outcomeIndex: p.outcomeIndex,
    };
  } catch {
    return null;
  }
}

const TEN_MIN = 600;
const HOUR = 3600;
const DAY = 86_400;
// Wait a little past the mark so the candle actually exists. Exported for the
// markout source cross-check, which uses it to tell a mark that was asked and
// came back empty from one not asked yet.
export const SETTLE_MARGIN_SEC = 300;
// A null price (inactive market) retries at most this often, not per request.
const NULL_RETRY_SEC = 6 * HOUR;

// 一分钟标记(可跟性报告,拆单聚合 P6,2026-12-03):成交后 1、5、15 分钟的价格,存在
// alert_outcomes 的 price_1m、price_5m、price_15m。只给买入的大额提醒(大额、聪明钱两类,
// 和报告的口径一致)取,而且只取加列之后的:加列的时刻由 lib/db.ts 的迁移记在 config 的
// 这个键里,更早的行一直是空值,不往回补。三个标记一次请求取齐(fidelity=1),最后一个
// 标记过了 SETTLE_MARGIN_SEC 才取;取不到的留空,隔 NULL_RETRY_SEC 再试,成交满
// MINUTE_RETRY_HORIZON_SEC 之后不再试。
export const MINUTE_MARKS_SINCE_KEY = "outcome_minute_since";
export const MINUTE_RETRY_HORIZON_SEC = 7 * DAY;
export const MINUTE_ALERT_TYPES: readonly string[] = ["large", "smart"];

/** 一分钟标记从哪一刻起的提醒才取(unix 秒);没有这个键或者值不对是 null(一个都不取)。 */
export function readMinuteMarksSince(db: DB): number | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(MINUTE_MARKS_SINCE_KEY) as { value: string | null } | undefined;
  const v = row?.value == null ? NaN : Number(row.value);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** 这条提醒取不取一分钟标记:买入的大额提醒,而且是加列之后的。 */
export function wantsMinuteMarks(
  type: string | null,
  side: "BUY" | "SELL",
  createdAt: number | null,
  since: number | null,
): boolean {
  return (
    since != null &&
    createdAt != null &&
    createdAt >= since &&
    side === "BUY" &&
    type != null &&
    MINUTE_ALERT_TYPES.includes(type)
  );
}

export interface OutcomeDeps {
  fetchPrice?: typeof fetchPriceAt;
  /** 成交后 1、5、15 分钟的价格,一次请求(测试替身用)。 */
  fetchMinute?: typeof fetchMinuteMarks;
  getMeta: (conditionIds: string[]) => Promise<Record<string, MarketMeta>>;
  nowSec?: number;
  concurrency?: number;
}

/**
 * Compute (and cache) outcomes for the given alert ids. Immutable facts —
 * historical prices and settlements — are written once to alert_outcomes;
 * unresolved markets are re-checked via the (cached) gamma meta each call.
 * Untrackable rows (pre-upgrade consensus payloads, malformed payloads) are
 * skipped.
 */
export async function computeAlertOutcomes(
  db: DB,
  ids: number[],
  deps: OutcomeDeps,
): Promise<Record<number, AlertOutcome>> {
  const {
    fetchPrice = fetchPriceAt,
    fetchMinute = fetchMinuteMarks,
    getMeta,
    nowSec = Math.floor(Date.now() / 1000),
    concurrency = 4,
  } = deps;
  if (ids.length === 0) return {};

  const placeholders = ids.map(() => "?").join(",");
  const alerts = db
    .prepare(
      `SELECT id, type, payload, created_at FROM alerts WHERE id IN (${placeholders})`,
    )
    .all(...ids) as {
    id: number;
    type: string | null;
    payload: string | null;
    created_at: number | null;
  }[];

  const minuteSince = readMinuteMarksSince(db);
  const trackable = alerts
    .map((a) => {
      const p = parseTrackable(a.type, a.payload);
      return {
        id: a.id,
        p,
        minute:
          p != null &&
          wantsMinuteMarks(a.type, p.side, a.created_at, minuteSince),
      };
    })
    .filter(
      (a): a is { id: number; p: TrackablePayload; minute: boolean } =>
        a.p !== null,
    );
  if (trackable.length === 0) return {};

  const selOut = db.prepare(
    "SELECT price_10m, price_1h, price_24h, price_1m, price_5m, price_15m, resolved, resolution_price, won, checked_at FROM alert_outcomes WHERE alert_id = ?",
  );
  // MERGE, not replace: every fact here is immutable once known (historical
  // prices, settlement), so an existing non-null column always wins over the
  // incoming value. This makes concurrent writers safe by construction — the
  // worker backfill loop, the dashboard route, and a second engine process
  // routinely process the same fresh alerts, and a full-row REPLACE from the
  // slower writer's stale snapshot used to blank out already-persisted facts
  // (then the bumped checked_at armed the 6h null backoff against a value we
  // already had). resolved is monotonic 0→1; checked_at keeps the most recent
  // attempt so the null-retry backoff stays honest.
  const upsert = db.prepare(
    `INSERT INTO alert_outcomes
       (alert_id, price_10m, price_1h, price_24h, price_1m, price_5m, price_15m,
        resolved, resolution_price, won, checked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(alert_id) DO UPDATE SET
       price_10m = COALESCE(alert_outcomes.price_10m, excluded.price_10m),
       price_1h = COALESCE(alert_outcomes.price_1h, excluded.price_1h),
       price_24h = COALESCE(alert_outcomes.price_24h, excluded.price_24h),
       price_1m = COALESCE(alert_outcomes.price_1m, excluded.price_1m),
       price_5m = COALESCE(alert_outcomes.price_5m, excluded.price_5m),
       price_15m = COALESCE(alert_outcomes.price_15m, excluded.price_15m),
       resolved = MAX(alert_outcomes.resolved, excluded.resolved),
       resolution_price = COALESCE(alert_outcomes.resolution_price, excluded.resolution_price),
       won = COALESCE(alert_outcomes.won, excluded.won),
       checked_at = MAX(alert_outcomes.checked_at, excluded.checked_at)`,
  );

  // One batched (cached) meta lookup covers every unresolved market.
  const cachedRows = new Map(
    trackable.map((a) => [
      a.id,
      selOut.get(a.id) as
        | {
            price_10m: number | null;
            price_1h: number | null;
            price_24h: number | null;
            price_1m: number | null;
            price_5m: number | null;
            price_15m: number | null;
            resolved: number;
            resolution_price: number | null;
            won: number | null;
            checked_at: number;
          }
        | undefined,
    ]),
  );
  const unresolvedCids = [
    ...new Set(
      trackable
        .filter((a) => !cachedRows.get(a.id)?.resolved)
        .map((a) => a.p.conditionId),
    ),
  ];
  let metaByCid: Record<string, MarketMeta> = {};
  if (unresolvedCids.length > 0) {
    try {
      metaByCid = await getMeta(unresolvedCids);
    } catch (e) {
      console.warn("[alertOutcomes] meta lookup failed:", e);
    }
  }

  const out: Record<number, AlertOutcome> = {};
  await mapLimit(trackable, concurrency, async ({ id, p, minute }) => {
    const cached = cachedRows.get(id);
    let price10m = cached?.price_10m ?? null;
    let price1h = cached?.price_1h ?? null;
    let price24h = cached?.price_24h ?? null;
    let price1m = cached?.price_1m ?? null;
    let price5m = cached?.price_5m ?? null;
    let price15m = cached?.price_15m ?? null;
    let resolved = !!cached?.resolved;
    let resolutionPrice = cached?.resolution_price ?? null;
    let won: boolean | null = cached?.won == null ? null : cached.won === 1;
    let dirty = !cached;

    if (!resolved) {
      const meta = metaByCid[p.conditionId];
      // UMA 争议门:争议中的市场其 outcomePrices 仍可能被推翻,而结算判定
      // (won)一旦写入就是终局并直接进 30 天战绩分子/分母。严格 ===true,
      // null(未知)照常结算 —— fail-open,与 follow 结算同一条纪律。
      const disputed = meta?.umaDisputed === true;
      const rp =
        meta?.closed && !disputed
          ? meta.outcomePrices[p.outcomeIndex]
          : undefined;
      if (typeof rp === "number" && Number.isFinite(rp)) {
        resolved = true;
        resolutionPrice = rp;
        // Win/loss is judged by P&L direction against the FILL price, not a
        // fixed 0.5 divider — BUY@0.9 settling at 0.6 lost 0.3/share even
        // though 0.6 > 0.5 (fractional settlements). Pushes (≈50/50
        // cancellation/draw ruling, or a settle within ε of the fill) stay
        // null and never enter the win-rate denominator; standard 0/1
        // settlements score exactly as before.
        won = settleWon(p.side, p.price, rp);
        dirty = true;
      }
    }

    // Historical prices are immutable: fetch once when the mark has passed;
    // nulls (dead market) back off instead of retrying every request.
    // "Attempted" must be judged PER MARK: a cached row whose checked_at
    // predates the mark (e.g. the dashboard viewed the alert before the hour
    // elapsed) has NEVER tried this mark, so the null backoff must not gate it.
    // 10m 标记(价格影响持久性,2026-08-28):每告警上游预算 2→3 次;历史
    // 已终态行经 CANDIDATE_WHERE 的 price_10m IS NULL 分支按既有轮转预算滴灌。
    const marks: [number, "10m" | "1h" | "24h"][] = [
      [TEN_MIN, "10m"],
      [HOUR, "1h"],
      [DAY, "24h"],
    ];
    for (const [delta, which] of marks) {
      const have =
        which === "10m" ? price10m : which === "1h" ? price1h : price24h;
      if (have != null) continue;
      const markAt = p.timestamp + delta + SETTLE_MARGIN_SEC;
      if (nowSec < markAt) continue;
      const attempted = cached != null && cached.checked_at >= markAt;
      if (attempted && nowSec - cached.checked_at <= NULL_RETRY_SEC) continue;
      try {
        const price = await fetchPrice(p.asset, p.timestamp + delta);
        if (which === "10m") price10m = price;
        else if (which === "1h") price1h = price;
        else price24h = price;
        dirty = true;
      } catch (e) {
        console.warn(`[alertOutcomes] price fetch failed (alert ${id}):`, e);
      }
    }

    // 一分钟标记:三个一起取,一次请求;已经有的不覆盖(价格不可变)。时机和退避同上面
    // 的标记,按最后一个标记(15 分钟)判;成交满 MINUTE_RETRY_HORIZON_SEC 不再试。
    if (minute && (price1m == null || price5m == null || price15m == null)) {
      const lastMark = Math.max(0, ...MINUTE_MARKS_SEC);
      const markAt = p.timestamp + lastMark + SETTLE_MARGIN_SEC;
      const attempted = cached != null && cached.checked_at >= markAt;
      if (
        nowSec >= markAt &&
        nowSec - p.timestamp <= MINUTE_RETRY_HORIZON_SEC &&
        !(attempted && nowSec - cached.checked_at <= NULL_RETRY_SEC)
      ) {
        try {
          const [m1, m5, m15] = await fetchMinute(p.asset, p.timestamp);
          price1m ??= m1 ?? null;
          price5m ??= m5 ?? null;
          price15m ??= m15 ?? null;
          dirty = true;
        } catch (e) {
          console.warn(
            `[alertOutcomes] minute marks fetch failed (alert ${id}):`,
            e,
          );
        }
      }
    }

    if (dirty) {
      upsert.run(
        id,
        price10m,
        price1h,
        price24h,
        price1m,
        price5m,
        price15m,
        resolved ? 1 : 0,
        resolutionPrice,
        won == null ? null : won ? 1 : 0,
        nowSec,
      );
    }
    out[id] = { price10m, price1h, price24h, resolved, resolutionPrice, won };
  });
  return out;
}
