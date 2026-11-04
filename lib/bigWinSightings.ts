import {
  fetchBiggestWinners,
  keepInWindow,
  type BigWin,
  type WinnersCategory,
  type WinnersPeriod,
} from "./bigWinners";
import type { DB } from "./db";
import { getXKindSwitches } from "./xSettings";

// 大赢家出现记录(第二轮 N1,2026-11-04)。个人规则的「大赢家」事件(关注的钱包上了
// 大赢家榜)从这张表取:每一笔大赢第一次被本站看到的时刻、在哪一份榜上、第几名。
//
// 记账有两个来源:
//   - 发现页和对外 /api/big-winners 每组装一份新快照(全站共用 10 分钟缓存),顺手记
//     一遍(lib/winnersService.ts),不为记账多打上游;
//   - 有人要大赢家读数时(订了「大赢家」事件,或开了每日聪明钱动向 —— 它有一段大赢家回溯,
//     见 bigWinnersWanted),引擎每 BIG_WIN_REFRESH_MIN 分钟取一次「今天 · 全站」那一份
//     (一个请求),免得没人看页面时漏掉。没人要就一个请求都不打。
// U7 的线索(lib/winnerLeads)仍只从页面和接口的快照里记:它写明了是按访问抽样的,中途
// 换口径会让 12 月初那个决定看的比例前后不一致。
//
// 只是研究读数:不写候选、不碰准入、不进战绩。留 BIG_WIN_KEEP_DAYS 天(榜单最多看一周,
// 过了窗口的赢利不会再上榜,留久了也不会重新「第一次看到」)。

export const BIG_WIN_KEEP_DAYS = 30;
const KEEP_SEC = BIG_WIN_KEEP_DAYS * 86_400;
/** 有人订了大赢家事件时,引擎多久取一次「今天 · 全站」。 */
export const BIG_WIN_REFRESH_MIN = 30;
const REFRESH_SEC = BIG_WIN_REFRESH_MIN * 60;
const REFRESH_KEY = "big_win_refresh";
/** 引擎自己取的那一份。 */
const ENGINE_BOARD: { period: WinnersPeriod; category: WinnersCategory } = {
  period: "day",
  category: "overall",
};

/**
 * 一笔大赢的身份:钱包 + 那个仓(真市场看 condition id,组合单没有真市场 id,看各条腿
 * 连起来的标题)+ 结算时刻。同一笔在今天、本周、分类榜上出现多次,都是这一个键。
 */
export function winSightingKey(
  w: Pick<BigWin, "wallet" | "kind" | "conditionId" | "title" | "resolvedAt">,
): string {
  return `${w.wallet.toLowerCase()}:${w.kind}:${w.conditionId ?? w.title}:${w.resolvedAt}`;
}

/** 一笔大赢第一次被看到时记下的样子。 */
export interface BigWinSighting {
  winKey: string;
  wallet: string;
  kind: "market" | "combo";
  conditionId: string | null;
  eventSlug: string | null;
  title: string;
  name: string | null;
  pnlUsd: number;
  costUsd: number;
  payoutUsd: number;
  resolvedAt: number;
  firstSeenAt: number;
  /** 第一次在哪一份榜上看到:`${period}:${category}`。 */
  board: string;
  rank: number;
}

/**
 * 记一份快照里的大赢。已经记过的不动(第一次看到的时刻、那一份榜和名次都不改)。
 * 顺手删掉 BIG_WIN_KEEP_DAYS 天前第一次看到的。返回新记的条数。
 */
export function logBigWinSightings(
  db: DB,
  wins: BigWin[],
  board: { period: WinnersPeriod; category: WinnersCategory },
  nowSec: number,
): number {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO big_win_sightings (win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd, cost_usd, payout_usd, resolved_at, first_seen_at, board, rank)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let added = 0;
  db.transaction(() => {
    for (const w of wins) {
      added += ins.run(
        winSightingKey(w),
        w.wallet.toLowerCase(),
        w.kind,
        w.conditionId,
        w.eventSlug,
        w.title,
        w.name,
        w.pnlUsd,
        w.costUsd,
        w.payoutUsd,
        w.resolvedAt,
        nowSec,
        `${board.period}:${board.category}`,
        w.rank,
      ).changes;
    }
    db.prepare("DELETE FROM big_win_sightings WHERE first_seen_at < ?").run(
      nowSec - KEEP_SEC,
    );
  })();
  return added;
}

/** 第一次看到的时刻落在 [sinceSec, nowSec] 里的大赢(个人规则的事件源)。 */
export function loadBigWinSightings(
  db: DB,
  sinceSec: number,
  nowSec: number,
): BigWinSighting[] {
  const rows = db
    .prepare(
      `SELECT win_key, wallet, kind, condition_id, event_slug, title, name, pnl_usd, cost_usd, payout_usd, resolved_at, first_seen_at, board, rank
       FROM big_win_sightings WHERE first_seen_at >= ? AND first_seen_at <= ?
       ORDER BY first_seen_at, win_key`,
    )
    .all(sinceSec, nowSec) as {
    win_key: string;
    wallet: string;
    kind: string;
    condition_id: string | null;
    event_slug: string | null;
    title: string | null;
    name: string | null;
    pnl_usd: number;
    cost_usd: number;
    payout_usd: number;
    resolved_at: number;
    first_seen_at: number;
    board: string;
    rank: number;
  }[];
  return rows.map((r) => ({
    winKey: r.win_key,
    wallet: r.wallet,
    kind: r.kind === "combo" ? "combo" : "market",
    conditionId: r.condition_id,
    eventSlug: r.event_slug,
    title: r.title ?? "",
    name: r.name,
    pnlUsd: r.pnl_usd,
    costUsd: r.cost_usd,
    payoutUsd: r.payout_usd,
    resolvedAt: r.resolved_at,
    firstSeenAt: r.first_seen_at,
    board: r.board,
    rank: r.rank,
  }));
}

/** 要大赢家读数的个人规则事件:大赢家本身,和带大赢家回溯的每日聪明钱动向。 */
const WANTING_KINDS = ["big_winner", "moves"];

const parseJson = (raw: string | null): unknown => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/**
 * 有没有人要大赢家读数(没有就不为它打上游):
 *   - 生效的个人规则订了大赢家事件或每日聪明钱动向;
 *   - 没暂停的 Telegram 目标勾了聪明钱动向;
 *   - 启用的 Discord 聪明钱动向路由(频道没暂停);
 *   - X 周报开着、第二张图(聪明钱本周动向)也开着。
 * 后三样是每日动向的出口(lib/smartMoneyDigest),它的大赢家回溯从这张表取。
 */
export function bigWinnersWanted(db: DB): boolean {
  const rules = db
    .prepare("SELECT definition FROM watch_rules WHERE active = 1")
    .all() as { definition: string }[];
  if (
    rules.some((r) => {
      const d = parseJson(r.definition) as { kinds?: unknown } | null;
      return Array.isArray(d?.kinds) && d.kinds.some((k) => WANTING_KINDS.includes(k as string));
    })
  ) {
    return true;
  }
  const tg = db
    .prepare("SELECT kinds FROM tg_targets WHERE paused = 0")
    .all() as { kinds: string | null }[];
  if (tg.some((t) => (parseJson(t.kinds) as { moves?: unknown } | null)?.moves === true)) {
    return true;
  }
  if (
    db
      .prepare(
        `SELECT 1 AS x FROM discord_routes r JOIN discord_targets t ON t.id = r.target_id
         WHERE r.kind = 'moves' AND r.enabled = 1 AND t.paused = 0 LIMIT 1`,
      )
      .get()
  ) {
    return true;
  }
  const x = getXKindSwitches(db);
  return x.weekly && x.weeklyMoves;
}

export type BigWinRefresh =
  | { status: "skipped"; reason: "no_rule" | "not_due" }
  | { status: "ok"; wins: number; added: number }
  | { status: "failed"; error: string };

/**
 * 引擎那一份:有人订了大赢家事件、距上次取超过 BIG_WIN_REFRESH_MIN 分钟,才取一次
 * 「今天 · 全站」并记下。失败也记下这一刻(下一次照常隔 BIG_WIN_REFRESH_MIN 分钟,
 * 不连着重试)。
 */
export async function refreshBigWinSightings(
  db: DB,
  opts: {
    nowSec?: number;
    fetcher?: (
      period: WinnersPeriod,
      category: WinnersCategory,
    ) => Promise<BigWin[]>;
  } = {},
): Promise<BigWinRefresh> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!bigWinnersWanted(db)) return { status: "skipped", reason: "no_rule" };
  const last = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(REFRESH_KEY) as { value: string } | undefined;
  const lastAt = last ? Number(last.value) : NaN;
  if (Number.isFinite(lastAt) && nowSec - lastAt < REFRESH_SEC) {
    return { status: "skipped", reason: "not_due" };
  }
  db.prepare(
    `INSERT INTO config (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(REFRESH_KEY, String(nowSec));
  try {
    const fetcher = opts.fetcher ?? fetchBiggestWinners;
    const raw = await fetcher(ENGINE_BOARD.period, ENGINE_BOARD.category);
    // 与页面同一道防线:某层缓存里的旧页(结算时刻在窗口外的行)不记。
    const { kept } = keepInWindow(raw, ENGINE_BOARD.period, nowSec);
    const added = logBigWinSightings(db, kept, ENGINE_BOARD, nowSec);
    return { status: "ok", wins: kept.length, added };
  } catch (e) {
    return {
      status: "failed",
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
