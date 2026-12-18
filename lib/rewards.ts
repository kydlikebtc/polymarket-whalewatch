import { z } from "zod";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import { gammaIdOf } from "./marketSnapshot";

// 流动性奖励数据（Z3，2026-12-18）。
//
// Polymarket 给在中间价附近挂单的人发流动性奖励：每个市场每天一笔（rate_per_day），按每分钟抽样的挂单
// 得分分给所有人。CLOB 的公开列表 `GET /rewards/markets/multi`（不要鉴权）给每个有奖励的市场一行：奖励
// 条件（最大价差 rewards_max_spread，美分；最小份数 rewards_min_size）、rewards_config（每条一个奖励
// 资产和每日额度）、上游自己算的竞争度 market_competitiveness、当前价差、24 小时成交、两边 token 和价格。
//
// 12-18 实测（docs/plans/2026-12-18-z-series-phase-b.md）：
//   - page_size 最多 500（给 1000 也只回 500）；next_cursor 是偏移量的 base64（"NTAw" = 500），翻到头是
//     "LTE="，数据为空；order_by=rate_per_day&position=DESC 按每日奖励从高到低；
//   - 按奖励降序 15 页（约 16 秒，第 9 页起每页两秒上下）读到 $1/天 以下：7,258 个市场 ≥ $1/天，合计约
//     $93,956/天；再往后是 $1 以下和没有奖励配置的市场，列表超过 2 万行；
//   - 每行只有一条 rewards_config（资产都是 USDC.e 0x2791…，结束日都是 2500-12-31，total_rewards 都是 0）；
//   - 按偏移翻一个在变的列表：两页之间有市场插进来，同一行会出现两次（那一轮 9 行），有市场挪走，一行就会
//     漏掉。所以按 condition id 去重，没出现的行连着两轮完整的读数都没出现才删。
//
// 引擎每 30 分钟读一轮（worker/embeddedEngine.ts）：按奖励降序翻页，某一页最后一行 < $1/天、翻到头或
// 读满 20 页就停，≥ $1/天 的市场写进 rewards_latest（覆盖）和 rewards_day（那一天的读数）。一页没读到：
// 已经读到的照样写，但这一轮不算完整，不数「没出现」。上游调用记在 rewards 这个标签下。这一轮做了什么记在
// config 的 rewards_run，/manage 健康度的行情快照卡读它。
//
// 不打心跳：只喂展示页，理由和行情快照一样。只是展示：不进评分、信号、推送和战绩。

export const REWARDS_URL = "https://clob.polymarket.com/rewards/markets/multi";
/** 一页多少行（上游上限 500）。 */
export const REWARDS_PAGE_SIZE = 500;
/** 一轮最多翻几页：12-18 读到 $1/天 以下要 15 页。 */
export const REWARDS_MAX_PAGES = 20;
/** 每天奖励不到这么多（美元）的市场不存。 */
export const REWARDS_MIN_RATE = 1;
/** 每 30 分钟一轮。 */
export const REWARDS_STEP_SEC = 1800;
/** 上一次读到比这还旧（连着三轮没读到）：/manage 标琥珀，页面说数据旧了。 */
export const REWARDS_STALE_AFTER_SEC = 100 * 60;
/** 连着几轮完整的读数里没出现就删。 */
export const REWARDS_DROP_AFTER_MISSES = 2;
/** rewards_day 留多少天。 */
export const REWARDS_DAY_KEEP_DAYS = 400;
export const REWARDS_RUN_KEY = "rewards_run";
/** 上游调用的标签（/manage 的上游调用数按它分）。 */
export const REWARDS_LABEL = "rewards";
/** 上游翻到头的游标。 */
export const REWARDS_END_CURSOR = "LTE=";
/** 一页的时限：后面几页上游要两秒上下。 */
const PAGE_TIMEOUT_MS = 20_000;
/** 奖励配置的结束日在这之后就当没有结束日（12-18 全是 2500-12-31）。 */
const OPEN_ENDED_FROM = "2400-01-01";
const DAY_SEC = 86_400;

const CID_RE = /^0x[0-9a-f]{64}$/;
const TOKEN_RE = /^\d{1,90}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface RewardToken {
  tokenId: string;
  outcome: string | null;
  /** 上游给的价格，0–1；没有是 null。 */
  price: number | null;
}

/** 奖励列表的一行，解析过的。 */
export interface RewardMarket {
  conditionId: string;
  /** gamma 的数字 id。 */
  marketId: number | null;
  eventId: number | null;
  eventSlug: string | null;
  marketSlug: string | null;
  question: string;
  groupItemTitle: string | null;
  /** 每天的奖励（美元），rewards_config 各条相加。 */
  rate: number;
  /** 计分的最大价差（美分）。 */
  maxSpread: number;
  /** 计分的最小份数。 */
  minSize: number;
  /** 上游的 market_competitiveness（口径没公开）。 */
  competitiveness: number | null;
  /** 当前价差（价格单位，0.01 = 1¢）。 */
  spread: number | null;
  volume24h: number | null;
  priceChange24h: number | null;
  tokens: [RewardToken, RewardToken];
  /** 奖励配置最早的开始日、最晚的结束日（YYYY-MM-DD）；结束日在 2400 年以后记 null（没有结束日）。 */
  rewardStart: string | null;
  rewardEnd: string | null;
  /** 市场的截止时刻（秒）。 */
  marketEnd: number | null;
  createdAt: number | null;
  /** 奖励资产（第一条配置的 asset_address，小写）。 */
  asset: string | null;
}

const optStr = z.string().nullable().optional().catch(null);
const optNum = z.number().nullable().optional().catch(null);

const ConfigSchema = z.object({
  rate_per_day: z.number().finite().nonnegative(),
  start_date: optStr,
  end_date: optStr,
  asset_address: optStr,
});

const TokenSchema = z.object({
  token_id: z.string(),
  outcome: optStr,
  price: optNum,
});

const RowSchema = z.object({
  condition_id: z.string(),
  market_id: z.union([z.string(), z.number()]).nullable().optional(),
  event_id: z.union([z.string(), z.number()]).nullable().optional(),
  event_slug: optStr,
  market_slug: optStr,
  question: z.string(),
  group_item_title: optStr,
  rewards_config: z.array(z.unknown()),
  rewards_max_spread: z.number().finite().nonnegative(),
  rewards_min_size: z.number().finite().nonnegative(),
  market_competitiveness: optNum,
  spread: optNum,
  volume_24hr: optNum,
  one_day_price_change: optNum,
  tokens: z.array(z.unknown()),
  created_at: optStr,
  end_date: optStr,
});

const textOrNull = (v: string | null | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};

const finiteOrNull = (v: number | null | undefined): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const unitOrNull = (v: number | null | undefined): number | null => {
  const n = finiteOrNull(v);
  return n != null && n >= 0 && n <= 1 ? n : null;
};

/**
 * 上游的时刻字符串 → 秒。认 ISO（`2026-12-07T23:01:08.207344Z`）和 CLOB 的写法
 * （`2026-12-18 16:00:00+00`，可能带小数秒）；空串、认不出是 null。
 */
export function parseRewardTime(v: string | null | undefined): number | null {
  const t = v?.trim();
  if (!t) return null;
  const iso = t
    .replace(" ", "T")
    .replace(/(\.\d{3})\d+/, "$1")
    .replace(/([+-]\d{2})$/, "$1:00");
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** 奖励列表的一行 → RewardMarket；形状不对（没有合法的 condition id、不是两个 token、没有奖励配置）是 null。 */
export function parseRewardMarket(row: unknown): RewardMarket | null {
  const parsed = RowSchema.safeParse(row);
  if (!parsed.success) return null;
  const r = parsed.data;
  const cid = r.condition_id.trim().toLowerCase();
  if (!CID_RE.test(cid)) return null;
  const tokens = r.tokens
    .map((t) => TokenSchema.safeParse(t))
    .filter((t) => t.success)
    .map((t) => t.data);
  if (tokens.length !== 2 || tokens.length !== r.tokens.length) return null;
  const pair = tokens.map((t) => ({
    tokenId: t.token_id.trim(),
    outcome: textOrNull(t.outcome),
    price: unitOrNull(t.price),
  }));
  if (!pair.every((t) => TOKEN_RE.test(t.tokenId))) return null;
  const configs = r.rewards_config
    .map((c) => ConfigSchema.safeParse(c))
    .filter((c) => c.success)
    .map((c) => c.data);
  if (configs.length === 0) return null;
  const starts = configs
    .map((c) => c.start_date?.trim() ?? "")
    .filter((d) => DATE_RE.test(d))
    .sort();
  const ends = configs
    .map((c) => c.end_date?.trim() ?? "")
    .filter((d) => DATE_RE.test(d))
    .sort();
  const lastEnd = ends.length > 0 ? ends[ends.length - 1] : null;
  const asset = configs
    .map((c) => textOrNull(c.asset_address))
    .find((a) => a != null);
  return {
    conditionId: cid,
    marketId: gammaIdOf(r.market_id),
    eventId: gammaIdOf(r.event_id),
    eventSlug: textOrNull(r.event_slug),
    marketSlug: textOrNull(r.market_slug),
    question: r.question.trim(),
    groupItemTitle: textOrNull(r.group_item_title),
    rate: configs.reduce((s, c) => s + c.rate_per_day, 0),
    maxSpread: r.rewards_max_spread,
    minSize: r.rewards_min_size,
    competitiveness: finiteOrNull(r.market_competitiveness),
    spread: unitOrNull(r.spread),
    volume24h: finiteOrNull(r.volume_24hr),
    priceChange24h: finiteOrNull(r.one_day_price_change),
    tokens: [pair[0], pair[1]],
    rewardStart: starts[0] ?? null,
    rewardEnd: lastEnd != null && lastEnd < OPEN_ENDED_FROM ? lastEnd : null,
    marketEnd: parseRewardTime(r.end_date),
    createdAt: parseRewardTime(r.created_at),
    asset: asset ? asset.toLowerCase() : null,
  };
}

export interface RewardsPage {
  /** 上游给的原始行。 */
  rows: unknown[];
  /** 下一页的游标；翻到头（"LTE="、空串、没给）是 null。 */
  nextCursor: string | null;
}

/** 一页的响应 → 原始行和游标；外层形状不对是 null。 */
export function parseRewardsPage(body: unknown): RewardsPage | null {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const { data, next_cursor } = body as {
    data?: unknown;
    next_cursor?: unknown;
  };
  if (!Array.isArray(data)) return null;
  const next =
    typeof next_cursor === "string" &&
    next_cursor !== "" &&
    next_cursor !== REWARDS_END_CURSOR
      ? next_cursor
      : null;
  return { rows: data, nextCursor: next };
}

/** 一页的网址：按每日奖励从高到低。 */
export function rewardsPageUrl(
  cursor: string | null,
  pageSize = REWARDS_PAGE_SIZE,
): string {
  const q = new URLSearchParams({
    page_size: String(pageSize),
    order_by: "rate_per_day",
    position: "DESC",
  });
  if (cursor) q.set("next_cursor", cursor);
  return `${REWARDS_URL}?${q.toString()}`;
}

export type RewardsFetcher = (url: string) => Promise<Response>;

const defaultFetcher: RewardsFetcher = (url) =>
  fetchWithRetry(url, { timeoutMs: PAGE_TIMEOUT_MS, label: REWARDS_LABEL });

/** 读一页；HTTP 出错或形状不对就抛。 */
export async function fetchRewardsPage(
  cursor: string | null,
  opts: { fetcher?: RewardsFetcher; pageSize?: number } = {},
): Promise<RewardsPage> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const res = await fetcher(rewardsPageUrl(cursor, opts.pageSize));
  if (!res.ok) throw new Error(`rewards page ${res.status}`);
  const page = parseRewardsPage(await res.json());
  if (!page) throw new Error("rewards page: unexpected shape");
  return page;
}

export interface RewardsRead {
  /** ≥ $1/天 的市场，按上游的顺序（每日奖励从高到低），按 condition id 去过重。 */
  markets: RewardMarket[];
  pages: number;
  /** 上游给了多少行（去重、过滤之前）。 */
  raw: number;
  /** 形状不对、丢掉的行。 */
  unreadable: number;
  /** 跨页重复、丢掉的行。 */
  duplicates: number;
  /** 按规则停下来的（某页最后一行 < $1/天，或翻到头）：没出现的行可以记一笔「没出现」。 */
  complete: boolean;
  /** 读满了页数上限，最后一页还都 ≥ $1/天。 */
  capped: boolean;
  /** 中途出错的那一页的报错；null = 没出错。 */
  error: string | null;
}

export interface RewardsReadDeps {
  fetcher?: RewardsFetcher;
  maxPages?: number;
  pageSize?: number;
}

const errText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** 按每日奖励从高到低翻页，读到某页最后一行 < $1/天、翻到头或页数上限。从不抛：出错就停，带上已经读到的。 */
export async function fetchRewardMarkets(
  deps: RewardsReadDeps = {},
): Promise<RewardsRead> {
  const maxPages = deps.maxPages ?? REWARDS_MAX_PAGES;
  const out: RewardsRead = {
    markets: [],
    pages: 0,
    raw: 0,
    unreadable: 0,
    duplicates: 0,
    complete: false,
    capped: false,
    error: null,
  };
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    let page: RewardsPage;
    try {
      page = await fetchRewardsPage(cursor, {
        fetcher: deps.fetcher,
        pageSize: deps.pageSize,
      });
    } catch (e) {
      out.error = errText(e);
      return out;
    }
    out.pages += 1;
    out.raw += page.rows.length;
    let lastRate: number | null = null;
    for (const raw of page.rows) {
      const m = parseRewardMarket(raw);
      if (!m) {
        // 没有奖励配置的行（列表的尾巴）不算形状不对：它们只是到了 $0。
        const cfg = (raw as { rewards_config?: unknown } | null)
          ?.rewards_config;
        if (Array.isArray(cfg) && cfg.length === 0) lastRate = 0;
        else out.unreadable += 1;
        continue;
      }
      lastRate = m.rate;
      if (m.rate < REWARDS_MIN_RATE) continue;
      if (seen.has(m.conditionId)) {
        out.duplicates += 1;
        continue;
      }
      seen.add(m.conditionId);
      out.markets.push(m);
    }
    if (
      page.rows.length === 0 ||
      page.nextCursor == null ||
      (lastRate != null && lastRate < REWARDS_MIN_RATE)
    ) {
      out.complete = true;
      return out;
    }
    if (out.pages >= maxPages) {
      out.capped = true;
      return out;
    }
    cursor = page.nextCursor;
  }
}

// ---------------------------------------------------------------- 一轮

export interface RewardsRun {
  startedAt: number;
  ms: number;
  pages: number;
  raw: number;
  /** 这一轮写进 rewards_latest 的市场（≥ $1/天，去过重）。 */
  kept: number;
  /** 其中第一次见到的。 */
  added: number;
  /** 连着两轮完整的读数没出现、删掉的。 */
  dropped: number;
  /** 这一轮完整的读数里没出现、先留着的（再没出现一轮就删）。 */
  missing: number;
  duplicates: number;
  unreadable: number;
  complete: boolean;
  capped: boolean;
  /** 这一轮写下的市场每天的奖励合计（美元）。 */
  totalRate: number;
  /** rewards_day 清掉的行。 */
  pruned: number;
  /** 第一个报错（只给运营页看）。 */
  error: string | null;
  /** 最近一轮读到至少一页的时刻；null = 还没读到过。 */
  lastOkAt: number | null;
  /** 最近一轮完整的时刻；null = 还没有过。 */
  lastCompleteAt: number | null;
}

export interface RewardsDeps extends RewardsReadDeps {
  nowSec?: () => number;
  nowMs?: () => number;
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;
const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;

export function readRewardsRun(db: DB): RewardsRun | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(REWARDS_RUN_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const r = JSON.parse(row.value) as Partial<RewardsRun>;
    if (!(num(r.startedAt) > 0)) return null;
    return {
      startedAt: num(r.startedAt),
      ms: num(r.ms),
      pages: num(r.pages),
      raw: num(r.raw),
      kept: num(r.kept),
      added: num(r.added),
      dropped: num(r.dropped),
      missing: num(r.missing),
      duplicates: num(r.duplicates),
      unreadable: num(r.unreadable),
      complete: r.complete === true,
      capped: r.capped === true,
      totalRate: num(r.totalRate),
      pruned: num(r.pruned),
      error: typeof r.error === "string" ? r.error : null,
      lastOkAt: numOrNull(r.lastOkAt),
      lastCompleteAt: numOrNull(r.lastCompleteAt),
    };
  } catch {
    return null;
  }
}

/** UTC 那一天 0 点的秒数。 */
export const rewardDayOf = (sec: number): number =>
  Math.floor(sec / DAY_SEC) * DAY_SEC;

const LATEST_UPSERT = `
  INSERT INTO rewards_latest (condition_id, market_id, event_id, event_slug, market_slug, question,
    group_item_title, rate, max_spread, min_size, competitiveness, spread, volume_24h, price_change_24h,
    token0, outcome0, price0, token1, outcome1, price1, reward_start, reward_end, market_end, created_at,
    asset, rank, first_seen, seen_at, missed)
  VALUES (${Array(29).fill("?").join(", ")})
  ON CONFLICT(condition_id) DO UPDATE SET
    market_id = excluded.market_id, event_id = excluded.event_id, event_slug = excluded.event_slug,
    market_slug = excluded.market_slug, question = excluded.question,
    group_item_title = excluded.group_item_title, rate = excluded.rate,
    max_spread = excluded.max_spread, min_size = excluded.min_size,
    competitiveness = excluded.competitiveness, spread = excluded.spread,
    volume_24h = excluded.volume_24h, price_change_24h = excluded.price_change_24h,
    token0 = excluded.token0, outcome0 = excluded.outcome0, price0 = excluded.price0,
    token1 = excluded.token1, outcome1 = excluded.outcome1, price1 = excluded.price1,
    reward_start = excluded.reward_start, reward_end = excluded.reward_end,
    market_end = excluded.market_end, created_at = excluded.created_at, asset = excluded.asset,
    rank = excluded.rank, seen_at = excluded.seen_at, missed = 0
`;

// 那一天已经有一样的读数就不重写（每轮 7 千多行，值一天里很少变）。
const DAY_UPSERT = `
  INSERT INTO rewards_day (condition_id, day, rate_c, max_spread_t, min_size)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(condition_id, day) DO UPDATE SET
    rate_c = excluded.rate_c, max_spread_t = excluded.max_spread_t, min_size = excluded.min_size
  WHERE rate_c != excluded.rate_c OR max_spread_t != excluded.max_spread_t
    OR min_size != excluded.min_size
`;

/** 每轮清 rewards_day 里 condition id 第一位是哪个十六进制数的那一段（16 轮、8 小时清完一遍）。 */
export function pruneRewardDays(db: DB, nowSec: number): number {
  const slot = Math.floor(nowSec / REWARDS_STEP_SEC) % 16;
  const lo = `0x${slot.toString(16)}`;
  const hi = slot === 15 ? "0xg" : `0x${(slot + 1).toString(16)}`;
  const cutoff = rewardDayOf(nowSec) - REWARDS_DAY_KEEP_DAYS * DAY_SEC;
  return db
    .prepare(
      "DELETE FROM rewards_day WHERE condition_id >= ? AND condition_id < ? AND day < ?",
    )
    .run(lo, hi, cutoff).changes;
}

/** 读一轮、存一轮。从不抛（读到一半出错：已经读到的照样存，这一轮记成不完整）。 */
export async function runRewardsPass(
  db: DB,
  deps: RewardsDeps = {},
): Promise<RewardsRun> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const startMs = nowMs();
  const startedAt = nowSec();
  const prev = readRewardsRun(db);
  const read = await fetchRewardMarkets(deps);
  const run: RewardsRun = {
    startedAt,
    ms: 0,
    pages: read.pages,
    raw: read.raw,
    kept: read.markets.length,
    added: 0,
    dropped: 0,
    missing: 0,
    duplicates: read.duplicates,
    unreadable: read.unreadable,
    complete: read.complete,
    capped: read.capped,
    totalRate: read.markets.reduce((s, m) => s + m.rate, 0),
    pruned: 0,
    error: read.error,
    lastOkAt: read.pages > 0 ? startedAt : (prev?.lastOkAt ?? null),
    lastCompleteAt: read.complete ? startedAt : (prev?.lastCompleteAt ?? null),
  };
  const at = nowSec();
  const day = rewardDayOf(at);
  const known = db.prepare(
    "SELECT 1 FROM rewards_latest WHERE condition_id = ?",
  );
  const upsert = db.prepare(LATEST_UPSERT);
  const upsertDay = db.prepare(DAY_UPSERT);
  db.transaction(() => {
    read.markets.forEach((m, i) => {
      if (!known.get(m.conditionId)) run.added += 1;
      const [a, b] = m.tokens;
      upsert.run(
        m.conditionId,
        m.marketId,
        m.eventId,
        m.eventSlug,
        m.marketSlug,
        m.question,
        m.groupItemTitle,
        m.rate,
        m.maxSpread,
        m.minSize,
        m.competitiveness,
        m.spread,
        m.volume24h,
        m.priceChange24h,
        a.tokenId,
        a.outcome,
        a.price,
        b.tokenId,
        b.outcome,
        b.price,
        m.rewardStart,
        m.rewardEnd,
        m.marketEnd,
        m.createdAt,
        m.asset,
        i + 1,
        at,
        at,
        0,
      );
      upsertDay.run(
        m.conditionId,
        day,
        Math.round(m.rate * 100),
        Math.round(m.maxSpread * 10),
        Math.round(m.minSize),
      );
    });
    // 只有完整的一轮才数「没出现」：读到一半出错、或读满页数上限，后面的市场本来就没读到。
    if (read.complete) {
      db.prepare(
        "UPDATE rewards_latest SET missed = missed + 1 WHERE seen_at < ?",
      ).run(startedAt);
      run.dropped = db
        .prepare("DELETE FROM rewards_latest WHERE missed >= ?")
        .run(REWARDS_DROP_AFTER_MISSES).changes;
      run.missing = (
        db
          .prepare("SELECT COUNT(*) AS n FROM rewards_latest WHERE missed > 0")
          .get() as { n: number }
      ).n;
    }
    run.pruned = pruneRewardDays(db, at);
  })();
  run.ms = Math.max(0, nowMs() - startMs);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    REWARDS_RUN_KEY,
    JSON.stringify(run),
  );
  return run;
}

/** 出错、读满页数上限、或一页都没读到：每轮一行警告。 */
export function rewardsNeedWarn(r: RewardsRun): boolean {
  return r.error != null || r.capped || r.pages === 0;
}

export function rewardsLogLine(r: RewardsRun): string {
  const head =
    `[rewards] ${r.kept} markets ≥ $${REWARDS_MIN_RATE}/day ($${Math.round(r.totalRate)}/day) ` +
    `from ${r.pages} pages in ${r.ms} ms; +${r.added} new, ${r.dropped} dropped, ${r.missing} missing once`;
  const extra = [
    r.duplicates > 0 ? `${r.duplicates} duplicates` : "",
    r.unreadable > 0 ? `${r.unreadable} unreadable` : "",
    r.capped ? `stopped at the ${REWARDS_MAX_PAGES}-page cap` : "",
    r.error ? `error: ${r.error}` : "",
  ].filter((s) => s !== "");
  return extra.length > 0 ? `${head}; ${extra.join(", ")}` : head;
}

// ---------------------------------------------------------------- 读

/** rewards_latest 的一行。 */
export interface StoredReward {
  conditionId: string;
  marketId: number | null;
  eventSlug: string | null;
  marketSlug: string | null;
  question: string;
  groupItemTitle: string | null;
  rate: number;
  maxSpread: number;
  minSize: number;
  competitiveness: number | null;
  spread: number | null;
  volume24h: number | null;
  tokens: [RewardToken, RewardToken];
  rewardStart: string | null;
  rewardEnd: string | null;
  marketEnd: number | null;
  rank: number;
  firstSeen: number;
  seenAt: number;
  /** 上一轮完整的读数里没出现（再没出现一轮就删）。 */
  missed: boolean;
}

interface LatestRow {
  condition_id: string;
  market_id: number | null;
  event_slug: string | null;
  market_slug: string | null;
  question: string;
  group_item_title: string | null;
  rate: number;
  max_spread: number;
  min_size: number;
  competitiveness: number | null;
  spread: number | null;
  volume_24h: number | null;
  token0: string;
  outcome0: string | null;
  price0: number | null;
  token1: string;
  outcome1: string | null;
  price1: number | null;
  reward_start: string | null;
  reward_end: string | null;
  market_end: number | null;
  rank: number;
  first_seen: number;
  seen_at: number;
  missed: number;
}

const toStored = (r: LatestRow): StoredReward => ({
  conditionId: r.condition_id,
  marketId: r.market_id,
  eventSlug: r.event_slug,
  marketSlug: r.market_slug,
  question: r.question,
  groupItemTitle: r.group_item_title,
  rate: r.rate,
  maxSpread: r.max_spread,
  minSize: r.min_size,
  competitiveness: r.competitiveness,
  spread: r.spread,
  volume24h: r.volume_24h,
  tokens: [
    { tokenId: r.token0, outcome: r.outcome0, price: r.price0 },
    { tokenId: r.token1, outcome: r.outcome1, price: r.price1 },
  ],
  rewardStart: r.reward_start,
  rewardEnd: r.reward_end,
  marketEnd: r.market_end,
  rank: r.rank,
  firstSeen: r.first_seen,
  seenAt: r.seen_at,
  missed: r.missed > 0,
});

const LATEST_COLUMNS = `condition_id, market_id, event_slug, market_slug, question, group_item_title, rate,
  max_spread, min_size, competitiveness, spread, volume_24h, token0, outcome0, price0, token1, outcome1,
  price1, reward_start, reward_end, market_end, rank, first_seen, seen_at, missed`;

/** 有奖励的市场，按每日奖励从高到低（同额按名次）；limit 缺省全部。 */
export function readRewardsLatest(
  db: DB,
  opts: { limit?: number } = {},
): StoredReward[] {
  const rows = db
    .prepare(
      `SELECT ${LATEST_COLUMNS} FROM rewards_latest ORDER BY rate DESC, rank ASC LIMIT ?`,
    )
    .all(opts.limit ?? -1) as LatestRow[];
  return rows.map(toStored);
}

/** 一个市场现在的奖励；没有（从没有过、或已经结束）是 null。 */
export function readMarketReward(
  db: DB,
  conditionId: string,
): StoredReward | null {
  const row = db
    .prepare(
      `SELECT ${LATEST_COLUMNS} FROM rewards_latest WHERE condition_id = ?`,
    )
    .get(conditionId.toLowerCase()) as LatestRow | undefined;
  return row ? toStored(row) : null;
}

export interface RewardDay {
  /** UTC 那一天 0 点的秒数。 */
  day: number;
  /** 那天最后一次读到的每日奖励（美元）。 */
  rate: number;
  maxSpread: number;
  minSize: number;
}

/** 一个市场每天的奖励读数，从早到晚；sinceDay 缺省全部。 */
export function readRewardDays(
  db: DB,
  conditionId: string,
  sinceDay = 0,
): RewardDay[] {
  const rows = db
    .prepare(
      `SELECT day, rate_c, max_spread_t, min_size FROM rewards_day
        WHERE condition_id = ? AND day >= ? ORDER BY day`,
    )
    .all(conditionId.toLowerCase(), sinceDay) as {
    day: number;
    rate_c: number;
    max_spread_t: number;
    min_size: number;
  }[];
  return rows.map((r) => ({
    day: r.day,
    rate: r.rate_c / 100,
    maxSpread: r.max_spread_t / 10,
    minSize: r.min_size,
  }));
}
