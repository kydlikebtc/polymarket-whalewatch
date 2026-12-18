import type { DB } from "./db";
import {
  fetchGammaPage,
  KEYSET_MAX_LIMIT,
  type GammaFetcher,
  type GammaRow,
} from "./gammaClient";
import { parseLadders, type Ladder } from "./ladder";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { NEG_SUM_CHUNK } from "./negRiskSums";

// 阶梯盘读数的一轮（Y12，T34）：收益循环（lib/yieldSweep.ts）每 10 分钟的第三步，和加总偏离共用那一轮的时限。
//   - 负风险事件（区间盘就在里面）：加总偏离那一步已经问过 gamma，直接用它读到的事件行（NegRiskDeps.onRows），不再问。
//   - 别的事件（阈值盘不是负风险）：行情快照最近两轮里至少有两个市场、不是短周期盘的事件，按事件 24h 成交取前
//     LADDER_EVENTS_MAX 个，去掉上面已经读过的，十个一批问 gamma /events。
// 读到的事件整个换成这一轮的阶梯（一条都不成的，旧行删掉）；两小时没再读到的行删掉。从不抛。

export const LADDER_LABEL = "ladders";
/** 一轮最多另外问几个不是负风险的事件。 */
export const LADDER_EVENTS_MAX = 60;
/** 这么久没再读到的行删掉。 */
export const LADDER_KEEP_SEC = 2 * 3600;
/** 页面只用这么新的行。 */
export const LADDER_FRESH_SEC = 30 * 60;
const LADDER_TIMEOUT_MS = 20_000;

/** 不是负风险、至少两个市场在快照里的事件，按事件 24h 成交从大到小。 */
export function pickLadderEvents(
  db: DB,
  nowSec: number,
  max: number = LADDER_EVENTS_MAX,
): string[] {
  const rows = db
    .prepare(
      `SELECT event_slug AS slug FROM market_latest
        WHERE seen_at >= ? AND COALESCE(neg_risk, 0) = 0 AND short_window = 0
          AND event_slug IS NOT NULL
        GROUP BY event_slug
        HAVING COUNT(*) >= 2
        ORDER BY COALESCE(MAX(event_vol24), -1) DESC, event_slug
        LIMIT ?`,
    )
    .all(nowSec - LATEST_FRESH_SEC, max) as { slug: string }[];
  return rows.map((r) => r.slug);
}

const UPSERT = `
  INSERT OR REPLACE INTO ladder_latest
    (event_slug, kind, read_at, title, rungs_n, median, median_edge, median24, sum_dev, inversions_n, best_edge,
     fee_unknown, dropped, vol24, end_ts, rungs, inversions)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** 这几个事件的行换成这一轮的（读到了但一条阶梯都不成的事件，旧行删掉）。 */
export function storeLadders(
  db: DB,
  slugs: readonly string[],
  ladders: readonly Ladder[],
  readAt: number,
): void {
  const ins = db.prepare(UPSERT);
  const drop = db.prepare(
    "DELETE FROM ladder_latest WHERE event_slug = ? AND read_at < ?",
  );
  db.transaction(() => {
    for (const l of ladders) {
      ins.run(
        l.eventSlug,
        l.kind,
        readAt,
        l.title,
        l.rungs.length,
        l.median,
        l.medianEdge,
        l.median24,
        l.sumDev,
        l.inversions.length,
        l.inversions[0]?.edge ?? null,
        l.feeUnknown,
        l.dropped,
        l.vol24,
        l.endTs,
        JSON.stringify(
          l.rungs.map((r) => ({
            cid: r.conditionId,
            label: r.label,
            lo: r.lo,
            hi: r.hi,
            p: r.price,
            p24: r.price24,
            bid: r.bid,
            ask: r.ask,
          })),
        ),
        JSON.stringify(l.inversions),
      );
    }
    for (const s of slugs) drop.run(s, readAt);
  })();
}

export interface LadderRead {
  /** 另外问的事件数、读到的。 */
  events: number;
  read: number;
  /** 从加总偏离那一步借来的事件行。 */
  shared: number;
  ladders: number;
  inversions: number;
  failed: number;
  error: string | null;
  timedOut: boolean;
}

export interface LadderDeps {
  fetcher?: GammaFetcher;
  nowSec?: () => number;
  nowMs?: () => number;
  deadlineMs?: number;
  pause?: () => Promise<void>;
}

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));
const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** 存一批事件行，返回这批成了几条阶梯、几条倒挂。 */
export function storeLadderRows(
  db: DB,
  slugs: readonly string[],
  rows: readonly GammaRow[],
  readAt: number,
): { ladders: number; inversions: number } {
  const asked = new Set(slugs);
  const ladders = rows
    .filter((r) => typeof r.slug === "string" && asked.has(r.slug))
    .flatMap((r) => {
      try {
        return parseLadders(r);
      } catch {
        return [];
      }
    });
  storeLadders(db, slugs, ladders, readAt);
  return {
    ladders: ladders.length,
    inversions: ladders.reduce((s, l) => s + l.inversions.length, 0),
  };
}

/**
 * 读一轮：`shared` 是加总偏离那一步已经读到的负风险事件行（按问的事件分好）；`slugs` 是另外要问的事件。
 */
export async function readLadders(
  db: DB,
  slugs: readonly string[],
  shared: readonly { slugs: readonly string[]; rows: readonly GammaRow[] }[],
  deps: LadderDeps = {},
): Promise<LadderRead> {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? Date.now;
  const pause = deps.pause ?? yieldToLoop;
  const out: LadderRead = {
    events: 0,
    read: 0,
    shared: 0,
    ladders: 0,
    inversions: 0,
    failed: 0,
    error: null,
    timedOut: false,
  };
  const done = new Set<string>();
  for (const s of shared) {
    try {
      const r = storeLadderRows(db, s.slugs, s.rows, clock());
      out.shared += s.slugs.length;
      out.ladders += r.ladders;
      out.inversions += r.inversions;
      for (const x of s.slugs) done.add(x);
    } catch (e) {
      out.error ??= errText(e).slice(0, 200);
    }
  }
  const todo = slugs.filter((s) => !done.has(s));
  out.events = todo.length;
  for (let i = 0; i < todo.length; i += NEG_SUM_CHUNK) {
    if (deps.deadlineMs != null && nowMs() >= deps.deadlineMs) {
      out.timedOut = true;
      break;
    }
    const chunk = todo.slice(i, i + NEG_SUM_CHUNK);
    try {
      const { rows } = await fetchGammaPage(
        "events",
        { slug: [...chunk], limit: KEYSET_MAX_LIMIT },
        {
          label: LADDER_LABEL,
          timeoutMs: LADDER_TIMEOUT_MS,
          ...(deps.fetcher ? { fetcher: deps.fetcher } : {}),
        },
      );
      const r = storeLadderRows(db, chunk, rows, clock());
      out.read += chunk.length;
      out.ladders += r.ladders;
      out.inversions += r.inversions;
    } catch (e) {
      out.failed++;
      out.error ??= errText(e).slice(0, 200);
    }
    await pause();
  }
  try {
    db.prepare("DELETE FROM ladder_latest WHERE read_at < ?").run(
      clock() - LADDER_KEEP_SEC,
    );
  } catch (e) {
    out.error ??= `prune failed: ${errText(e)}`;
  }
  return out;
}
