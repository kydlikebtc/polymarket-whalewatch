import { createHash } from "node:crypto";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import {
  fetchGammaPage,
  GAMMA_API,
  gammaQuery,
  isRow,
  KEYSET_MAX_LIMIT,
  type GammaFetcher,
} from "./gammaClient";
import { mapLimit } from "./mapLimit";
import { LATEST_FRESH_SEC } from "./marketSnapshot";
import { hourOf } from "./seriesRollup";
import { getSmartTags } from "./smartWallets";

// 持仓者发言（Y15，T37）：在数字旁边看到持有人自己怎么说。
//
// 上游是 gamma 的评论接口（docs/plans/2026-12-18-y-series-phase5.md「T37」，12-18 实读）：
//   GET /comments?parent_entity_type=Event&parent_entity_id=<事件数字 id>&get_positions=true&holders_only=true
// 评论挂在事件上（按市场问会 4xx），每条带作者的交易钱包（profile.proxyWallet）和作者在这个事件里各个 token 的
// 股数（positionSize，6 位小数的整数字符串）。行情快照只存事件 slug，所以数字 id 由这里按 slug 批量问 gamma
// /events/keyset 再缓存进 holder_comment_events。
//
// 范围和节奏（和做市商库存同一个节奏）：行情快照里新鲜的、不是短周期盘的市场按未平仓量取前 50，归到事件；每个
// 事件一小时读一次最新 50 条；每 10 分钟一轮，一轮最多 25 个这一小时还没读的事件，2 路并发；一个事件一小时最多
// 问 2 次；一轮失败满 4 次就收手。
//
// 留哪些（screenComment，每条规则都有测试）：
//   - 作者在聪明钱池里，或者在这个事件的某一个市场持仓不低于 $1,000（股数 × 行情快照现价；快照里认不出的 token
//     不数）。评论挂在作者持仓最大的那个市场上。
//   - 去掉：正文不到 12 个字的、带链接的、本站 90 天内存过同一段正文的（不管谁发的）、被举报 3 次以上的。
//   - 正文去控制字符、合并空白，按字符截到 500。
//
// 评论是第三方写的内容：只按纯文本显示（React 文本节点），展示前再去一次链接，页面写「来自 Polymarket 评论区，
// 不代表本站观点」。只是展示：不写 alerts，不进战绩、评分、信号总线。个人规则「持仓者发言」见
// lib/holderCommentAlerts.ts（站点开关默认关）。**不打心跳。**

export const HC_LABEL = "holderComments";
/** 按未平仓量取前这么多个市场，再归到事件。 */
export const HC_TOP = 50;
export const HC_PER_PASS = 25;
export const HC_CONCURRENCY = 2;
export const HC_MAX_TRIES = 2;
export const HC_ABORT_AFTER = 4;
export const HC_BUDGET_MS = 60_000;
/** 循环的步长：每 10 分钟一轮。 */
export const HC_STEP_SEC = 600;
/** 一次读最新几条。 */
export const HC_PAGE = 50;
/** 一个事件第一次读时只看最近这么久的评论。 */
export const HC_FIRST_LOOKBACK_SEC = 7 * 86_400;
export const HC_KEEP_DAYS = 90;
/** 不在聪明钱池里的作者，持仓至少这么多才留。 */
export const HC_MIN_USD = 1_000;
/** 正文少于这么多个字（去空白后按字符数）不留。 */
export const HC_MIN_CHARS = 12;
/** 正文最多存这么多个字。 */
export const HC_MAX_CHARS = 500;
/** 被举报这么多次以上不留。 */
export const HC_MAX_REPORTS = 3;
/** gamma 没认出的事件 slug，过这么久再问。 */
export const HC_EVENT_RETRY_SEC = 86_400;
/** 市场卡只列最近这么久的。 */
export const HC_CARD_DAYS = 30;
export const HC_CARD_LIMIT = 5;
export const HC_RUN_KEY = "holder_comments_run";
/** 过了这么久没读到过就在 /voices、/manage 标旧（两小时）。 */
export const HC_STALE_AFTER_SEC = 2 * 3600;
/** 页面和市场卡上的出处说明。 */
export const HOLDER_COMMENT_NOTE = "来自 Polymarket 评论区，不代表本站观点";

export type Fetcher = (url: string) => Promise<Response>;

const defaultFetcher: Fetcher = (url) =>
  fetchWithRetry(url, {
    // 不原地重试：失败的留给 10 分钟后的下一轮。
    attempts: 1,
    timeoutMs: 15_000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: HC_LABEL,
  });

// ------------------------------------------------------------------ 正文

const LINK_RE =
  /(?:https?:\/\/|www\.)\S+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|xyz|gg|me|co|ly|app|link|finance|market|markets|fi|sh|to|cc|tv|ai|info|biz|site|online|bet|vip|top|ru|cn)\b(?:\/\S*)?/gi;

/** 去控制字符、合并空白（换行保留，最多空一行）。 */
export function cleanBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(
      /[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      " ",
    )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 正文里有没有链接（http(s)://、www.、常见域名后缀）。 */
export function hasLink(text: string): boolean {
  LINK_RE.lastIndex = 0;
  const hit = LINK_RE.test(text);
  LINK_RE.lastIndex = 0;
  return hit;
}

/** 展示前再去一次链接（存的时候已经丢掉了带链接的，这里是第二道）。 */
export function stripLinks(text: string): string {
  return text
    .replace(LINK_RE, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** 按字符（不是 UTF-16 单元）数长度。 */
export function charLength(text: string): number {
  return Array.from(text.replace(/\s+/g, "")).length;
}

export function truncateChars(text: string, max = HC_MAX_CHARS): string {
  const chars = Array.from(text);
  return chars.length <= max
    ? text
    : `${chars.slice(0, max).join("").trimEnd()}…`;
}

/** 去重用：小写、去掉全部空白后的摘要。 */
export function bodyHash(text: string): string {
  return createHash("sha1")
    .update(text.toLowerCase().replace(/\s+/g, ""))
    .digest("hex");
}

// ------------------------------------------------------------------ 解析

export interface CommentPosition {
  tokenId: string;
  /** 股数（positionSize ÷ 10^6）。 */
  shares: number;
}

export interface RawComment {
  id: string;
  body: string;
  createdAt: number;
  /** 交易钱包（profile.proxyWallet，小写）；没有就是 null。 */
  wallet: string | null;
  /** 公开的名字；作者没公开（displayUsernamePublic 为假）时是 null。 */
  author: string | null;
  positions: CommentPosition[];
  reportCount: number;
  reactionCount: number;
  isReply: boolean;
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;
const intOf = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? Math.trunc(n) : 0;
};
const WALLET_RE = /^0x[0-9a-f]{40}$/;

/** positionSize：6 位小数的整数字符串（"7457921579" = 7,457.92 股）。认不出是 null。 */
export function parsePositionSize(v: unknown): number | null {
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number(v) / 1e6;
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v / 1e6;
  return null;
}

/** 一条评论。认不出 id、正文或时间就是 null。 */
export function parseComment(raw: unknown): RawComment | null {
  if (!isRow(raw)) return null;
  const id =
    str(raw.id) ?? (typeof raw.id === "number" ? String(raw.id) : null);
  const body = typeof raw.body === "string" ? raw.body : null;
  const ms =
    typeof raw.createdAt === "string" ? Date.parse(raw.createdAt) : NaN;
  if (!id || body == null || !Number.isFinite(ms)) return null;
  const profile = isRow(raw.profile) ? raw.profile : {};
  const w = str(profile.proxyWallet)?.toLowerCase() ?? null;
  const pub = profile.displayUsernamePublic !== false;
  const name = pub ? (str(profile.name) ?? str(profile.pseudonym)) : null;
  const positions: CommentPosition[] = [];
  for (const p of Array.isArray(profile.positions) ? profile.positions : []) {
    if (!isRow(p)) continue;
    const tokenId = str(p.tokenId);
    const shares = parsePositionSize(p.positionSize);
    if (tokenId && shares != null && shares > 0)
      positions.push({ tokenId, shares });
  }
  return {
    id,
    body,
    createdAt: Math.floor(ms / 1000),
    wallet: w && WALLET_RE.test(w) ? w : null,
    author: name ? cleanBody(name).slice(0, 40) : null,
    positions,
    reportCount: intOf(raw.reportCount),
    reactionCount: intOf(raw.reactionCount),
    isReply: str(raw.parentCommentID) != null,
  };
}

export function parseComments(body: unknown): RawComment[] {
  if (!Array.isArray(body)) throw new Error("comments: 形状认不出");
  return body.map(parseComment).filter((c): c is RawComment => c != null);
}

// ------------------------------------------------------------------ 筛

/** 一个事件里的 token → 哪个市场、哪一边、现价（来自行情快照）。 */
export interface TokenInfo {
  conditionId: string;
  outcome: string | null;
  price: number | null;
}

export interface BestPosition {
  conditionId: string;
  outcome: string | null;
  usd: number;
}

/** 作者在这个事件里持仓最大的那个市场（同一个市场两边的持仓加在一起；认不出价格的 token 不数）。 */
export function bestPosition(
  positions: readonly CommentPosition[],
  tokens: ReadonlyMap<string, TokenInfo>,
): BestPosition | null {
  const byMarket = new Map<
    string,
    { usd: number; top: number; outcome: string | null }
  >();
  for (const p of positions) {
    const t = tokens.get(p.tokenId);
    if (!t || t.price == null || !(t.price >= 0)) continue;
    const usd = p.shares * t.price;
    const cur = byMarket.get(t.conditionId) ?? {
      usd: 0,
      top: -1,
      outcome: null,
    };
    cur.usd += usd;
    if (usd > cur.top) {
      cur.top = usd;
      cur.outcome = t.outcome;
    }
    byMarket.set(t.conditionId, cur);
  }
  let best: BestPosition | null = null;
  for (const [conditionId, v] of byMarket) {
    if (!best || v.usd > best.usd)
      best = { conditionId, outcome: v.outcome, usd: v.usd };
  }
  return best;
}

export type DropReason =
  | "no_wallet"
  | "short"
  | "link"
  | "reported"
  | "dup"
  | "not_holder";

export type Screened =
  | {
      keep: true;
      body: string;
      hash: string;
      best: BestPosition | null;
      smart: boolean;
    }
  | { keep: false; reason: DropReason };

/**
 * 一条评论留不留。seenHashes 是已经存过的正文（含这一轮前面留下的）；smart = 作者在聪明钱池里。
 * 次序：没钱包 → 太短 → 带链接 → 被举报 → 重复 → 不是够格的持有人。
 */
export function screenComment(
  c: RawComment,
  ctx: {
    tokens: ReadonlyMap<string, TokenInfo>;
    smart: boolean;
    seenHashes: ReadonlySet<string>;
    minUsd?: number;
  },
): Screened {
  if (!c.wallet) return { keep: false, reason: "no_wallet" };
  const cleaned = cleanBody(c.body);
  if (charLength(cleaned) < HC_MIN_CHARS)
    return { keep: false, reason: "short" };
  if (hasLink(cleaned)) return { keep: false, reason: "link" };
  if (c.reportCount >= HC_MAX_REPORTS)
    return { keep: false, reason: "reported" };
  const hash = bodyHash(cleaned);
  if (ctx.seenHashes.has(hash)) return { keep: false, reason: "dup" };
  const best = bestPosition(c.positions, ctx.tokens);
  const minUsd = ctx.minUsd ?? HC_MIN_USD;
  if (!ctx.smart && !(best && best.usd >= minUsd))
    return { keep: false, reason: "not_holder" };
  return {
    keep: true,
    body: truncateChars(cleaned),
    hash,
    best,
    smart: ctx.smart,
  };
}

// ------------------------------------------------------------------ 上游

export function commentsUrl(eventId: number, limit = HC_PAGE): string {
  return `${GAMMA_API}/comments?${gammaQuery({
    parent_entity_type: "Event",
    parent_entity_id: eventId,
    get_positions: "true",
    holders_only: "true",
    order: "createdAt",
    ascending: "false",
    limit,
  })}`;
}

/** 读一个事件最新的评论（探针也用它）。 */
export async function fetchEventComments(
  eventId: number,
  fetcher: Fetcher = defaultFetcher,
  limit = HC_PAGE,
): Promise<RawComment[]> {
  const res = await fetcher(commentsUrl(eventId, limit));
  if (!res.ok) throw new Error(`comments ${res.status}`);
  return parseComments(await res.json());
}

/** 按 slug 批量问 gamma 事件的数字 id。成功的那一批里没返回的 slug 记 null（gamma 不认得）。失败的批不在结果里。 */
export async function fetchEventIds(
  slugs: readonly string[],
  fetcher?: GammaFetcher,
): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  const uniq = [...new Set(slugs.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 20) {
    const chunk = uniq.slice(i, i + 20);
    try {
      const { rows } = await fetchGammaPage(
        "events",
        { slug: chunk, limit: KEYSET_MAX_LIMIT },
        { label: HC_LABEL, fetcher },
      );
      for (const s of chunk) out.set(s, null);
      for (const ev of rows) {
        const slug = typeof ev.slug === "string" ? ev.slug : null;
        const id = typeof ev.id === "string" ? Number(ev.id) : ev.id;
        if (
          slug &&
          out.has(slug) &&
          typeof id === "number" &&
          Number.isInteger(id) &&
          id > 0
        )
          out.set(slug, id);
      }
    } catch (e) {
      console.warn(
        `[holder-comments] events chunk failed (${chunk.length} slugs): ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return out;
}

// ------------------------------------------------------------------ 一轮

export interface HolderCommentsRun {
  startedAt: number;
  ms: number;
  hour: number;
  /** 这一小时该读的事件（未平仓量前 50 的市场归出来的）。 */
  scope: number;
  /** 这一轮开始时还没读的。 */
  due: number;
  /** 这一轮问了 gamma 几个事件的 id。 */
  idLookups: number;
  asked: number;
  failed: number;
  /** 读到的评论（只算上次之后的新评论）。 */
  seen: number;
  stored: number;
  dropped: Record<DropReason, number>;
  aborted: boolean;
  pruned: number;
  error: string | null;
  lastOkAt: number | null;
}

const emptyDrops = (): Record<DropReason, number> => ({
  no_wallet: 0,
  short: 0,
  link: 0,
  reported: 0,
  dup: 0,
  not_holder: 0,
});

/** 这一小时里每个事件已经问过几次（进程内；重启就清零，最多多问几次）。 */
const tries = new Map<string, { hour: number; n: number }>();

export function resetHolderCommentsState(): void {
  tries.clear();
}

export interface HolderCommentsDeps {
  nowSec?: () => number;
  nowMs?: () => number;
  fetcher?: Fetcher;
  gammaFetcher?: GammaFetcher;
  perPass?: number;
  budgetMs?: number;
}

interface EventScope {
  slug: string;
  title: string | null;
}

/** 未平仓量前 50 的市场归到事件（按其中最大的未平仓量排）。 */
export function holderCommentScope(db: DB, nowSec: number): EventScope[] {
  const rows = db
    .prepare(
      `SELECT event_slug AS slug, event_title AS title FROM market_latest
        WHERE seen_at >= ? AND short_window = 0 AND oi IS NOT NULL AND event_slug IS NOT NULL
        ORDER BY oi DESC LIMIT ?`,
    )
    .all(nowSec - LATEST_FRESH_SEC, HC_TOP) as {
    slug: string;
    title: string | null;
  }[];
  const seen = new Set<string>();
  const out: EventScope[] = [];
  for (const r of rows) {
    if (seen.has(r.slug)) continue;
    seen.add(r.slug);
    out.push(r);
  }
  return out;
}

function tokensOf(db: DB, slug: string): Map<string, TokenInfo> {
  const rows = db
    .prepare(
      `SELECT condition_id, token0, token1, price, price1, outcome0, outcome1
         FROM market_latest WHERE event_slug = ?`,
    )
    .all(slug) as {
    condition_id: string;
    token0: string | null;
    token1: string | null;
    price: number | null;
    price1: number | null;
    outcome0: string | null;
    outcome1: string | null;
  }[];
  const out = new Map<string, TokenInfo>();
  for (const r of rows) {
    const cid = r.condition_id.toLowerCase();
    const p0 = r.price;
    const p1 = r.price1 ?? (p0 != null ? 1 - p0 : null);
    if (r.token0)
      out.set(r.token0, { conditionId: cid, outcome: r.outcome0, price: p0 });
    if (r.token1)
      out.set(r.token1, { conditionId: cid, outcome: r.outcome1, price: p1 });
  }
  return out;
}

function knownHashes(db: DB, hashes: readonly string[]): Set<string> {
  const out = new Set<string>();
  const uniq = [...new Set(hashes)];
  for (let i = 0; i < uniq.length; i += 400) {
    const part = uniq.slice(i, i + 400);
    const rows = db
      .prepare(
        `SELECT body_hash FROM holder_comments WHERE body_hash IN (${part.map(() => "?").join(", ")})`,
      )
      .all(...part) as { body_hash: string }[];
    for (const r of rows) out.add(r.body_hash);
  }
  return out;
}

interface EventRow {
  event_slug: string;
  event_id: number | null;
  fetched_at: number;
  last_read_at: number | null;
  last_comment_ts: number | null;
}

/** 一轮：读这一小时还没读的事件，筛、存，清掉过期的行，记一条运行记录。 */
export async function runHolderCommentsPass(
  db: DB,
  deps: HolderCommentsDeps = {},
): Promise<HolderCommentsRun> {
  const nowSec = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const nowMs = deps.nowMs ?? (() => Date.now());
  const fetcher = deps.fetcher ?? defaultFetcher;
  const perPass = deps.perPass ?? HC_PER_PASS;
  const budgetMs = deps.budgetMs ?? HC_BUDGET_MS;
  const startedMs = nowMs();
  const startSec = nowSec();
  const hour = hourOf(startSec);
  for (const [k, t] of tries) if (t.hour !== hour) tries.delete(k);

  const prev = readHolderCommentsRun(db);
  const run: HolderCommentsRun = {
    startedAt: startSec,
    ms: 0,
    hour,
    scope: 0,
    due: 0,
    idLookups: 0,
    asked: 0,
    failed: 0,
    seen: 0,
    stored: 0,
    dropped: emptyDrops(),
    aborted: false,
    pruned: 0,
    error: null,
    lastOkAt: prev?.lastOkAt ?? null,
  };

  try {
    const scope = holderCommentScope(db, startSec);
    run.scope = scope.length;
    const getEv = db.prepare(
      "SELECT event_slug, event_id, fetched_at, last_read_at, last_comment_ts FROM holder_comment_events WHERE event_slug = ?",
    );
    const cache = new Map<string, EventRow | undefined>(
      scope.map((s) => [s.slug, getEv.get(s.slug) as EventRow | undefined]),
    );
    const due = scope.filter((s) => {
      const r = cache.get(s.slug);
      return !r || r.last_read_at == null || r.last_read_at < hour;
    });
    run.due = due.length;
    const batch = due
      .filter((s) => (tries.get(s.slug)?.n ?? 0) < HC_MAX_TRIES)
      .filter((s) => {
        const r = cache.get(s.slug);
        // gamma 不认得的 slug 一天后再问。
        return !(
          r &&
          r.event_id == null &&
          r.fetched_at > startSec - HC_EVENT_RETRY_SEC
        );
      })
      .slice(0, perPass);

    // 缺数字 id 的先问 gamma。
    const need = batch
      .filter((s) => cache.get(s.slug)?.event_id == null)
      .map((s) => s.slug);
    if (need.length) {
      run.idLookups = need.length;
      const ids = await fetchEventIds(need, deps.gammaFetcher);
      const up = db.prepare(
        `INSERT INTO holder_comment_events(event_slug, event_id, fetched_at) VALUES(?, ?, ?)
         ON CONFLICT(event_slug) DO UPDATE SET event_id = excluded.event_id, fetched_at = excluded.fetched_at`,
      );
      for (const [slug, id] of ids) {
        up.run(slug, id, startSec);
        cache.set(slug, getEv.get(slug) as EventRow | undefined);
      }
    }

    const read: {
      s: EventScope;
      ev: EventRow;
      comments: RawComment[];
      at: number;
    }[] = [];
    await mapLimit(
      batch.filter((s) => cache.get(s.slug)?.event_id != null),
      HC_CONCURRENCY,
      async (s) => {
        if (run.failed >= HC_ABORT_AFTER || nowMs() - startedMs > budgetMs) {
          if (run.failed >= HC_ABORT_AFTER) run.aborted = true;
          return;
        }
        const ev = cache.get(s.slug)!;
        run.asked++;
        const t = tries.get(s.slug);
        if (t) t.n++;
        else tries.set(s.slug, { hour, n: 1 });
        try {
          const comments = await fetchEventComments(ev.event_id!, fetcher);
          read.push({ s, ev, comments, at: nowSec() });
        } catch (e) {
          run.failed++;
          run.error = e instanceof Error ? e.message : String(e);
        }
      },
    );

    const ins = db.prepare(
      `INSERT OR IGNORE INTO holder_comments(comment_id, event_slug, event_title, condition_id, wallet, author, body, body_hash,
         created_at, read_at, position_usd, position_outcome, smart, reactions, is_reply)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const mark = db.prepare(
      "UPDATE holder_comment_events SET last_read_at = ?, last_comment_ts = ? WHERE event_slug = ?",
    );
    const minTs = startSec - HC_FIRST_LOOKBACK_SEC;
    db.transaction(() => {
      for (const { s, ev, comments, at } of read) {
        const since = Math.max(ev.last_comment_ts ?? minTs, minTs);
        const fresh = comments.filter((c) => c.createdAt > since);
        run.seen += fresh.length;
        const tokens = tokensOf(db, s.slug);
        const smartTags = getSmartTags(
          db,
          fresh.map((c) => c.wallet).filter((w): w is string => w != null),
        );
        const seenHashes = knownHashes(
          db,
          fresh.map((c) => bodyHash(cleanBody(c.body))),
        );
        // 旧的先存：重复的正文留最早那条。
        for (const c of [...fresh].sort(
          (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
        )) {
          const r = screenComment(c, {
            tokens,
            smart: c.wallet != null && c.wallet in smartTags,
            seenHashes,
          });
          if (!r.keep) {
            run.dropped[r.reason]++;
            continue;
          }
          seenHashes.add(r.hash);
          const changes = ins.run(
            c.id,
            s.slug,
            s.title,
            r.best?.conditionId ?? null,
            c.wallet,
            c.author,
            r.body,
            r.hash,
            c.createdAt,
            at,
            r.best ? Math.round(r.best.usd * 100) / 100 : null,
            r.best?.outcome ?? null,
            r.smart ? 1 : 0,
            c.reactionCount,
            c.isReply ? 1 : 0,
          ).changes;
          run.stored += changes;
        }
        const newest = comments.reduce(
          (m, c) => Math.max(m, c.createdAt),
          ev.last_comment_ts ?? 0,
        );
        mark.run(at, newest || null, s.slug);
      }
    })();
    if (read.length > 0) run.lastOkAt = startSec;
    run.pruned = pruneHolderComments(db, startSec);
  } catch (e) {
    run.error = e instanceof Error ? e.message : String(e);
  }
  run.ms = nowMs() - startedMs;
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(HC_RUN_KEY, JSON.stringify(run));
  return run;
}

export function pruneHolderComments(db: DB, nowSec: number): number {
  return db
    .prepare("DELETE FROM holder_comments WHERE created_at < ?")
    .run(nowSec - HC_KEEP_DAYS * 86_400).changes;
}

export function readHolderCommentsRun(db: DB): HolderCommentsRun | null {
  try {
    const row = db
      .prepare("SELECT value FROM config WHERE key = ?")
      .get(HC_RUN_KEY) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as HolderCommentsRun) : null;
  } catch {
    return null;
  }
}

export function holderCommentsNeedsWarn(r: HolderCommentsRun): boolean {
  return r.failed > 0 || r.aborted || r.error != null;
}

export function holderCommentsLogLine(r: HolderCommentsRun): string {
  const d = Object.entries(r.dropped)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
  return `[holder-comments] hour ${new Date(r.hour * 1000).toISOString().slice(11, 16)}: scope ${r.scope}, due ${r.due}, asked ${r.asked}, failed ${r.failed}, ids ${r.idLookups}, seen ${r.seen}, stored ${r.stored}${d ? ` (dropped ${d})` : ""}${r.aborted ? ", aborted" : ""}${r.error ? `, last error: ${r.error}` : ""} in ${r.ms} ms`;
}

// ------------------------------------------------------------------ 读

export interface HolderComment {
  id: number;
  eventSlug: string;
  eventTitle: string | null;
  conditionId: string | null;
  marketTitle: string | null;
  wallet: string;
  author: string | null;
  body: string;
  createdAt: number;
  positionUsd: number | null;
  outcome: string | null;
  smart: boolean;
  reactions: number | null;
  isReply: boolean;
}

interface Row {
  id: number;
  event_slug: string;
  event_title: string | null;
  condition_id: string | null;
  title: string | null;
  wallet: string;
  author: string | null;
  body: string;
  created_at: number;
  position_usd: number | null;
  position_outcome: string | null;
  smart: number;
  reactions: number | null;
  is_reply: number;
}

const SELECT = `SELECT h.id, h.event_slug, h.event_title, h.condition_id, m.title, h.wallet, h.author, h.body, h.created_at,
    h.position_usd, h.position_outcome, h.smart, h.reactions, h.is_reply
  FROM holder_comments h LEFT JOIN market_latest m ON m.condition_id = h.condition_id`;

function toComment(r: Row): HolderComment {
  return {
    id: r.id,
    eventSlug: r.event_slug,
    eventTitle: r.event_title,
    conditionId: r.condition_id,
    marketTitle: r.title,
    wallet: r.wallet,
    author: r.author,
    // 第二道：展示前再去一次链接。
    body: stripLinks(r.body),
    createdAt: r.created_at,
    positionUsd: r.position_usd,
    outcome: r.position_outcome,
    smart: r.smart === 1,
    reactions: r.reactions,
    isReply: r.is_reply === 1,
  };
}

/** 市场卡：这个市场最近 30 天的发言，新的在前，最多 5 条。 */
export function readMarketComments(
  db: DB,
  conditionId: string,
  nowSec: number,
  limit = HC_CARD_LIMIT,
): { comments: HolderComment[]; total: number } {
  const cid = conditionId.toLowerCase();
  const since = nowSec - HC_CARD_DAYS * 86_400;
  const rows = db
    .prepare(
      `${SELECT} WHERE h.condition_id = ? AND h.created_at >= ? ORDER BY h.created_at DESC, h.id DESC LIMIT ?`,
    )
    .all(cid, since, limit) as Row[];
  const { n } = db
    .prepare(
      "SELECT COUNT(*) AS n FROM holder_comments WHERE condition_id = ? AND created_at >= ?",
    )
    .get(cid, since) as { n: number };
  return { comments: rows.map(toComment), total: n };
}

export const VOICES_DAYS = [1, 7, 30] as const;
export const VOICES_MIN_USD = [0, 10_000, 100_000] as const;
export const VOICES_LIMIT = 200;

export interface VoicesQuery {
  days: (typeof VOICES_DAYS)[number];
  smartOnly: boolean;
  minUsd: (typeof VOICES_MIN_USD)[number];
}

export interface VoicesBoard {
  comments: HolderComment[];
  /** 筛完以后一共多少条（列表最多 200 条）。 */
  total: number;
  smart: number;
  wallets: number;
  feed: {
    lastOkAt: number | null;
    stale: boolean;
    scope: number | null;
  };
  readAt: number;
}

export function parseVoicesQuery(sp: URLSearchParams): VoicesQuery {
  const d = Number(sp.get("days"));
  const u = Number(sp.get("min"));
  return {
    days: (VOICES_DAYS as readonly number[]).includes(d)
      ? (d as VoicesQuery["days"])
      : 7,
    smartOnly: sp.get("smart") === "1",
    minUsd: (VOICES_MIN_USD as readonly number[]).includes(u)
      ? (u as VoicesQuery["minUsd"])
      : 0,
  };
}

/** /voices：全站的持有人发言流。 */
export function readVoices(
  db: DB,
  nowSec: number,
  q: VoicesQuery,
): VoicesBoard {
  const where: string[] = ["h.created_at >= ?"];
  const args: (number | string)[] = [nowSec - q.days * 86_400];
  if (q.smartOnly) where.push("h.smart = 1");
  if (q.minUsd > 0) {
    where.push("h.position_usd >= ?");
    args.push(q.minUsd);
  }
  const w = where.join(" AND ");
  const rows = db
    .prepare(
      `${SELECT} WHERE ${w} ORDER BY h.created_at DESC, h.id DESC LIMIT ?`,
    )
    .all(...args, VOICES_LIMIT) as Row[];
  const agg = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(h.smart), 0) AS s, COUNT(DISTINCT h.wallet) AS w FROM holder_comments h WHERE ${w}`,
    )
    .get(...args) as { n: number; s: number; w: number };
  const run = readHolderCommentsRun(db);
  return {
    comments: rows.map(toComment),
    total: agg.n,
    smart: agg.s,
    wallets: agg.w,
    feed: {
      lastOkAt: run?.lastOkAt ?? null,
      stale: !run?.lastOkAt || nowSec - run.lastOkAt > HC_STALE_AFTER_SEC,
      scope: run?.scope ?? null,
    },
    readAt: nowSec,
  };
}
