// 事件复盘帖(Y28,T18,开关 recap 默认关)—— 复盘页定稿以后发一帖:复盘分享图 + 一段文案,不带链接。
// 模式照抄 xWeekly:台账 dedup → 配额 → 先取图(失败零副作用,下一轮重试)→ claim → 发 → settle。
//
// 只发最近 3 天定稿的复盘:开关打开那一刻不把几周的旧页一口气发出去;一轮至多一帖,一天至多
// DAILY_CAP.recap 条(lib/xQuota)。数据就是 /recap 页的定稿内容(lib/eventRecap),零上游。
import type { DB } from "./db";
import { recapHeadline, type RecapBody } from "./eventRecap";
import { composeRecapPost } from "./xComposer";
import type { XClient } from "./xPublisher";
import { isPermanentXError } from "./xPublisher";
import { costOf, quotaDecision } from "./xQuota";

/** 定稿多久以内的复盘还发。 */
export const RECAP_POST_WINDOW_SEC = 3 * 86_400;

export interface RecapPostDeps {
  db: DB;
  client: XClient;
  /** 取分享图的站点源(与周报同一个,cfg.xOgOrigin)。 */
  ogOrigin: string;
  budgetUsd: number;
  dailySpendCapUsd?: number | null;
  weeklySpendCapUsd?: number | null;
  template?: string | null;
  nowSec?: number;
  fetchImpl?: typeof fetch;
}

/** 还没发过、最近 3 天定稿的复盘里最早定稿的一页;没有是 null。 */
export function nextRecapToPost(
  db: DB,
  nowSec: number,
): { slug: string; body: RecapBody } | null {
  const rows = db
    .prepare(
      `SELECT r.event_slug, r.body FROM event_recaps r
        WHERE r.frozen_at >= ?
          AND NOT EXISTS (SELECT 1 FROM x_posts x
                           WHERE x.kind = 'recap' AND x.dedup_key = 'recap:' || r.event_slug)
        ORDER BY r.frozen_at, r.event_slug LIMIT 5`,
    )
    .all(nowSec - RECAP_POST_WINDOW_SEC) as {
    event_slug: string;
    body: string;
  }[];
  for (const r of rows) {
    try {
      return { slug: r.event_slug, body: JSON.parse(r.body) as RecapBody };
    } catch {
      continue;
    }
  }
  return null;
}

/** 至多发一帖复盘。返回是否发出;瞬态发帖错误 rethrow(调用方记日志,下一轮重试)。 */
export async function maybeRecapPost(d: RecapPostDeps): Promise<boolean> {
  const nowSec = d.nowSec ?? Math.floor(Date.now() / 1000);
  const fetchImpl = d.fetchImpl ?? fetch;
  const next = nextRecapToPost(d.db, nowSec);
  if (!next) return false;
  const dedup = `recap:${next.slug}`;
  const decision = quotaDecision(d.db, {
    kind: "recap",
    hasLink: false,
    budgetUsd: d.budgetUsd,
    nowSec,
    dailySpendCapUsd: d.dailySpendCapUsd,
    weeklySpendCapUsd: d.weeklySpendCapUsd,
  });
  if (!decision.ok) {
    console.log(`[xRecap] quota rejected: ${decision.reason}`);
    return false;
  }

  // 先取图,失败零副作用。
  let png: Buffer;
  try {
    const res = await fetchImpl(
      `${d.ogOrigin}/api/og/recap?slug=${encodeURIComponent(next.slug)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!res.ok) throw new Error(`og fetch ${res.status}`);
    png = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.error(
      `[xRecap] recap card fetch failed (${next.slug}) — will retry:`,
      e,
    );
    return false;
  }

  const cat = d.db
    .prepare(
      "SELECT category, subcategory FROM event_category WHERE event_slug = ?",
    )
    .get(next.slug) as
    | { category: string | null; subcategory: string | null }
    | undefined;
  const h = recapHeadline(next.body);
  const text = composeRecapPost({
    title: next.body.title ?? next.slug,
    settledAt: next.body.settledAt,
    volumeUsd: next.body.volumeUsd,
    winnerUsd: h.winnerUsd,
    loserUsd: h.loserUsd,
    smartPct: h.smartPct,
    earlyCount: next.body.earlyTotal,
    category: cat?.category ?? null,
    subcategory: cat?.subcategory ?? null,
    template: d.template,
  });

  const claimed = d.db
    .prepare(
      `INSERT OR IGNORE INTO x_posts (kind, dedup_key, text, has_link, est_cost_usd, status, created_at)
       VALUES ('recap', ?, ?, 0, ?, 'claimed', ?)`,
    )
    .run(dedup, text, costOf(false), nowSec);
  if (claimed.changes === 0) {
    console.log("[xRecap] skip: claimed by another process");
    return false;
  }
  const settle = d.db.prepare(
    "UPDATE x_posts SET status = ?, x_post_id = ? WHERE kind = 'recap' AND dedup_key = ?",
  );
  try {
    const xPostId = await d.client.postWithPng(text, png);
    settle.run("posted", xPostId, dedup);
    console.log(`[xRecap] recap posted (${next.slug})`);
    return true;
  } catch (e) {
    if (isPermanentXError(e)) {
      settle.run("failed", null, dedup);
      console.error("[xRecap] permanent post failure — marked failed:", e);
      return false;
    }
    d.db
      .prepare(
        "DELETE FROM x_posts WHERE kind = 'recap' AND dedup_key = ? AND status = 'claimed'",
      )
      .run(dedup);
    throw e;
  }
}
