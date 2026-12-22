import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { getEventCategories } from "./gamma";
import { parseBook } from "./marketBook";
import { REWARDS_LABEL, REWARDS_STALE_AFTER_SEC } from "./rewards";
import {
  bookScore,
  REWARDS_CHECK_MIN_N,
  REWARDS_CHECK_MIN_RHO,
  spearman,
  type BookScore,
} from "./rewardsEstimate";

// 流动性奖励的盘口读数和估算门槛（Z4，2026-12-18）。
//
// 奖励循环（lib/rewards.ts 的 runRewardsPass）每 30 分钟读完奖励列表以后，接着跑这里：
//   1. 盘口：每日奖励前 200 的市场（这一轮列表里还在的）读第一个结果的盘口。12-18 实测两个结果的盘口互为镜像，
//      读一本就够；CLOB 的 POST /books 一次给 50 个 token（实测 60 个 250 毫秒，回来的顺序和问的不一样，按
//      asset_id 对回去），200 个市场 4 次请求，两次之间停 200 毫秒，记在 rewards 这个上游标签下。按官方公式算
//      整本盘口的 Q_min（lib/rewardsEstimate.ts），写进 rewards_latest 的 book_* 几列。没读到的市场留着上一次
//      的读数；读数比 70 分钟旧（两轮没读到）页面就不拿来估算。
//   2. 门槛：前 100 个市场里，盘口算出的 Q_min 和上游的竞争度（market_competitiveness）都有读数的，算排名相关
//      （Spearman）。至少 30 个市场、相关 ≥ 0.6 才算过；12-18 用真实盘口试算是 0.946。没过，页面和市场卡只显示
//      上游的竞争度，并写明原因。
//   3. 品类：奖励列表不带品类。奖励市场所属的事件里，本站分类缓存（event_category）还没有的，按名次从前往后补
//      查最多 100 个（gamma /events，20 个一次）；之后每轮只有新出现的事件。
//
// 这一轮做了什么记在 config 的 rewards_estimate_check，页面、市场卡和 /manage 的行情快照卡都读它。只是展示：
// 不进评分、信号、推送和战绩。

export const REWARDS_BOOKS_URL = "https://clob.polymarket.com/books";
/** 每轮读每日奖励前多少个市场的盘口。 */
export const REWARDS_BOOK_TOP = 200;
/** POST /books 一次问多少个 token。 */
export const REWARDS_BOOK_BATCH = 50;
/** 排名相关在前多少个市场上算。 */
export const REWARDS_CHECK_TOP = 100;
export const REWARDS_CHECK_KEY = "rewards_estimate_check";
/** 盘口读数比这还旧（两轮没读到）就不拿来估算。 */
export const REWARDS_BOOK_FRESH_SEC = 70 * 60;
/** 每轮最多补查多少个事件的品类。 */
export const REWARDS_CATEGORY_LOOKUPS = 100;
const BATCH_TIMEOUT_MS = 15_000;
const BATCH_PAUSE_MS = 200;

/** 盘口这一步一轮做了什么（config rewards_estimate_check）。 */
export interface RewardsBookRun {
  /** 这一轮读盘口的时刻。 */
  at: number;
  ms: number;
  /** 该读的市场（奖励前 200 里这一轮还在列表上的）。 */
  asked: number;
  /** 读到、认得出的盘口。 */
  read: number;
  /** 其中算出了分的。 */
  scored: number;
  /** 读到了但有一边没挂单，算不出中间价的。 */
  noMid: number;
  /** 没读到的（整批出错、回来的里面没有它、形状不对）。 */
  failed: number;
  /** 第一个报错（只给运营页看）。 */
  error: string | null;
  /** 排名相关看前几个市场。 */
  top: number;
  /** 两样都有读数、算进相关的市场数。 */
  n: number;
  /** Spearman 排名相关，三位小数；算不出是 null。 */
  rho: number | null;
  /** 过没过门槛（n ≥ 30、rho ≥ 0.6）。 */
  passed: boolean;
  /** 这一轮补查了几个事件的品类、查到了几个。 */
  catAsked: number;
  catLearned: number;
}

type CategoryLookup = (
  db: DB,
  slugs: string[],
) => Promise<Record<string, { category: string | null } | undefined>>;

export interface RewardsBooksDeps {
  /** 问一批 token 的盘口，回 POST /books 的原始响应。 */
  fetchBooks?: (tokens: string[]) => Promise<unknown>;
  lookupCategories?: CategoryLookup;
  nowSec?: () => number;
  nowMs?: () => number;
  /** 两批之间等一下；默认 200 毫秒。 */
  pause?: () => Promise<void>;
}

const errText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

export async function fetchRewardBooks(tokens: string[]): Promise<unknown> {
  const res = await fetchWithRetry(REWARDS_BOOKS_URL, {
    method: "POST",
    body: JSON.stringify(tokens.map((token_id) => ({ token_id }))),
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "polymarket-whalewatch",
    },
    attempts: 2,
    timeoutMs: BATCH_TIMEOUT_MS,
    label: REWARDS_LABEL,
  });
  if (!res.ok) throw new Error(`books HTTP ${res.status}`);
  return res.json();
}

/** POST /books 的响应 → token → 那一本的原始数据。不是数组是 null（整批当没读到）。 */
export function booksByAsset(raw: unknown): Map<string, unknown> | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<string, unknown>();
  for (const b of raw) {
    if (!b || typeof b !== "object") continue;
    const id = (b as { asset_id?: unknown }).asset_id;
    if (typeof id === "string" && id !== "") out.set(id, b);
  }
  return out;
}

/**
 * 奖励市场所属的事件里，品类缓存还没有的，按名次从前往后补查最多 limit 个（查到的由 getEventCategories 写进
 * event_category）。asked 是问了几个，learned 是查到了品类的几个。
 */
export async function fillRewardsCategories(
  db: DB,
  opts: { limit?: number; lookup?: CategoryLookup } = {},
): Promise<{ asked: number; learned: number }> {
  const limit = opts.limit ?? REWARDS_CATEGORY_LOOKUPS;
  const lookup: CategoryLookup = opts.lookup ?? getEventCategories;
  const slugs = (
    db
      .prepare(
        `SELECT r.event_slug AS slug, MIN(r.rank) AS best
           FROM rewards_latest r
           LEFT JOIN event_category ec ON ec.event_slug = r.event_slug
          WHERE r.event_slug IS NOT NULL AND r.event_slug != '' AND ec.event_slug IS NULL
          GROUP BY r.event_slug
          ORDER BY best
          LIMIT ?`,
      )
      .all(limit) as { slug: string }[]
  ).map((r) => r.slug);
  if (slugs.length === 0) return { asked: 0, learned: 0 };
  const found = await lookup(db, slugs);
  return {
    asked: slugs.length,
    learned: slugs.filter((s) => found[s]?.category).length,
  };
}

interface Target {
  condition_id: string;
  token0: string;
  max_spread: number;
  min_size: number;
  competitiveness: number | null;
}

/** 读一轮盘口、算一次门槛、补一批品类。从不抛：出错记在 error 里，读到的照样写。 */
export async function runRewardsBooks(
  db: DB,
  deps: RewardsBooksDeps = {},
): Promise<RewardsBookRun> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const pause =
    deps.pause ??
    (() => new Promise<void>((r) => setTimeout(r, BATCH_PAUSE_MS)));
  const fetchBooks = deps.fetchBooks ?? fetchRewardBooks;
  const startMs = nowMs();
  const at = nowSec();
  const targets = db
    .prepare(
      `SELECT condition_id, token0, max_spread, min_size, competitiveness
         FROM rewards_latest WHERE missed = 0
        ORDER BY rate DESC, rank ASC LIMIT ?`,
    )
    .all(REWARDS_BOOK_TOP) as Target[];
  const run: RewardsBookRun = {
    at,
    ms: 0,
    asked: targets.length,
    read: 0,
    scored: 0,
    noMid: 0,
    failed: 0,
    error: null,
    top: REWARDS_CHECK_TOP,
    n: 0,
    rho: null,
    passed: false,
    catAsked: 0,
    catLearned: 0,
  };
  const got: { t: Target; idx: number; score: BookScore | null }[] = [];
  for (let i = 0; i < targets.length; i += REWARDS_BOOK_BATCH) {
    if (i > 0) await pause();
    const batch = targets.slice(i, i + REWARDS_BOOK_BATCH);
    let byAsset: Map<string, unknown> | null = null;
    try {
      byAsset = booksByAsset(await fetchBooks(batch.map((t) => t.token0)));
      if (!byAsset) run.error ??= "unrecognized books response";
    } catch (e) {
      run.error ??= errText(e).slice(0, 200);
    }
    batch.forEach((t, j) => {
      const raw = byAsset?.get(t.token0);
      const book = raw == null ? null : parseBook(raw);
      if (!book) {
        run.failed += 1;
        return;
      }
      run.read += 1;
      const score = bookScore(book, t.max_spread, t.min_size);
      if (score) run.scored += 1;
      else run.noMid += 1;
      got.push({ t, idx: i + j, score });
    });
  }

  const upd = db.prepare(
    `UPDATE rewards_latest SET book_at = ?, book_mid = ?, book_q1 = ?, book_q2 = ?, book_q = ?
      WHERE condition_id = ?`,
  );
  db.transaction(() => {
    for (const g of got) {
      upd.run(
        at,
        g.score?.mid ?? null,
        g.score?.q1 ?? null,
        g.score?.q2 ?? null,
        g.score?.q ?? null,
        g.t.condition_id,
      );
    }
  })();

  const pairs = got.filter(
    (g) =>
      g.idx < REWARDS_CHECK_TOP &&
      g.score != null &&
      g.t.competitiveness != null,
  );
  run.n = pairs.length;
  const rho = spearman(
    pairs.map((g) => g.score!.q),
    pairs.map((g) => g.t.competitiveness!),
  );
  run.rho = rho == null ? null : Math.round(rho * 1000) / 1000;
  run.passed =
    run.n >= REWARDS_CHECK_MIN_N &&
    run.rho != null &&
    run.rho >= REWARDS_CHECK_MIN_RHO;

  try {
    const c = await fillRewardsCategories(db, {
      lookup: deps.lookupCategories,
    });
    run.catAsked = c.asked;
    run.catLearned = c.learned;
  } catch (e) {
    run.error ??= `categories: ${errText(e)}`.slice(0, 200);
  }

  run.ms = Math.max(0, nowMs() - startMs);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    REWARDS_CHECK_KEY,
    JSON.stringify(run),
  );
  return run;
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

export function readRewardsBookRun(db: DB): RewardsBookRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(REWARDS_CHECK_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<RewardsBookRun>;
    if (!(num(r.at) > 0)) return null;
    return {
      at: num(r.at),
      ms: num(r.ms),
      asked: num(r.asked),
      read: num(r.read),
      scored: num(r.scored),
      noMid: num(r.noMid),
      failed: num(r.failed),
      error: typeof r.error === "string" ? r.error : null,
      top: num(r.top),
      n: num(r.n),
      rho: typeof r.rho === "number" && Number.isFinite(r.rho) ? r.rho : null,
      passed: r.passed === true,
      catAsked: num(r.catAsked),
      catLearned: num(r.catLearned),
    };
  } catch {
    return null;
  }
}

/** 页面和市场卡显不显示估算：门槛这一轮过了，而且这一轮不旧（和奖励列表同一条旧的线）。 */
export function rewardsEstimateOpen(
  run: RewardsBookRun | null,
  nowSec: number,
): boolean {
  return (
    run != null && run.passed && nowSec - run.at <= REWARDS_STALE_AFTER_SEC
  );
}

/** 一本盘口都没读到、或有报错：每轮一行警告。 */
export function rewardsBooksNeedWarn(r: RewardsBookRun): boolean {
  return r.error != null || (r.asked > 0 && r.read === 0);
}

export function rewardsBooksLogLine(r: RewardsBookRun): string {
  const rho = r.rho == null ? "n/a" : r.rho.toFixed(3);
  const head =
    `[rewards] books ${r.read}/${r.asked} read (${r.noMid} one-sided, ${r.failed} missing) in ${r.ms} ms; ` +
    `rank correlation ${rho} on ${r.n} markets → estimate ${r.passed ? "shown" : "hidden"}; ` +
    `categories ${r.catLearned}/${r.catAsked}`;
  return r.error ? `${head}; error: ${r.error}` : head;
}
