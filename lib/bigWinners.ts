import { z } from "zod";
import { ADMIT_EVIDENCE_WINDOW_SEC } from "./admission";
import { dataApiV2Url } from "./dataApiV2";
import type { DB } from "./db";
import { fetchWithRetry } from "./fetchWithRetry";
import type { LeaderboardRow } from "./leaderboard";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";
import type { WinnerBacktrack } from "./winnerBacktrack";
import type { LeadsSummary } from "./winnerLeads";

// 大赢家与榜单新面孔(2026-11-03,Data API v2)。发现页的「新线索」视图:
//   - 大赢家:/v2/biggest-winners —— 今天 / 本周结算的单笔最大赢利(单个仓位,
//     不是钱包合计),可按全部 / 电竞 / 组合单看;
//   - 榜单新面孔:同一时段、同一分类的盈利榜前 100 名里,本站池子还没收录的钱包。
// 每个钱包旁边标本站的读数:白名单 / 池内 / 候选 / 未收录、评分、做市标记。
//
// **只是线索,不进漏斗。** 单笔大赢运气成分大:这里不写 wallet_candidates,
// 也不碰准入闸门。要让它进候选,会改变谁被收进池子(进而改变信号与战绩),
// 那是另一个决定。
//
// 每一行还回头查本站在结算前有没有报过(lib/winnerBacktrack),池外的钱包记成
// 线索、30 天后看有多少自己进了池子(lib/winnerLeads)。两者都只读本地、只展示。
//
// 2026-11-03 线上实测:
//   - 行字段:win_rank(唯一序号,不并列)、kind(market | combo)、user_id、
//     pnl = final_value − initial_value(美元)、resolved_at(秒,数字)、
//     condition_id、event_slug、event_title、user_name。组合单行的 event_id 是 0、
//     event_slug 为空、condition_id 是 0x03… 开头的合成 id(不是真市场),
//     event_title 是各条腿用 " / " 连起来;
//   - 探测时 week + limit=3 那个 URL 读到过 9 月中旬结算的行(距今 47 天),
//     同一榜单换成 limit=40 就是当周的。后来查明那次探测用的工具会缓存、还会
//     剥掉 `_cb`,旧行出在哪一层没定论。两道防线都留着、都便宜:每次请求带一个
//     从没请求过的 `_cb`,并且按 resolved_at 再筛一遍时间窗,窗口外的行剔除并计数;
//   - user_name 常是自动名:「0x<地址>-<毫秒>」、完整地址,甚至截断的地址。
//     这些都只是地址的复读,不当名字用。

export const WINNERS_PERIODS = ["day", "week"] as const;
export type WinnersPeriod = (typeof WINNERS_PERIODS)[number];

/** 实测都能答的三个分类:全站、电竞、组合单(后两个是 v2 新增的合成分类)。 */
export const WINNERS_CATEGORIES = ["overall", "esports", "combos"] as const;
export type WinnersCategory = (typeof WINNERS_CATEGORIES)[number];

const WINDOW_SEC: Record<WinnersPeriod, number> = {
  day: 86_400,
  week: 7 * 86_400,
};
// 上游的窗口边界与我们的时钟不必分秒不差;多给一小时,只剔真正的旧行。
const WINDOW_SLACK_SEC = 3600;

/** 每个时段 × 分类拉多少条大赢家(一次请求)。 */
export const WINNERS_LIMIT = 50;
/** 「榜单新面孔」看榜单前多少名。 */
export const BOARD_TOP = 100;

const AUTO_NAME_RE = /^0x[0-9a-fA-F]+(-\d+)?$/;
const MAX_NAME_LEN = 40;

/** 上游用户名 → 展示名;自动名(地址复读)与空串给 null。 */
export function displayName(raw: string | null | undefined): string | null {
  const name = (raw ?? "").trim();
  if (name === "" || AUTO_NAME_RE.test(name)) return null;
  return name.length > MAX_NAME_LEN ? `${name.slice(0, MAX_NAME_LEN)}…` : name;
}

const num = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
  z.number().finite(),
);

const WinSchema = z.object({
  win_rank: num,
  kind: z.string(),
  user_id: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  pnl: num,
  initial_value: num,
  final_value: num,
  resolved_at: num,
  condition_id: z.string().nullable().optional().catch(null),
  event_slug: z.string().nullable().optional().catch(null),
  event_title: z.string().nullable().optional().catch(null),
  user_name: z.string().nullable().optional().catch(null),
});

export interface BigWin {
  rank: number;
  kind: "market" | "combo";
  wallet: string; // 小写
  name: string | null;
  pnlUsd: number;
  /** 这个仓位的成本(initial_value)。 */
  costUsd: number;
  /** 结算时的价值(final_value)。 */
  payoutUsd: number;
  resolvedAt: number;
  /** 真市场的 condition id;组合单是合成 id,给 null(没有市场卡可链)。 */
  conditionId: string | null;
  eventSlug: string | null;
  title: string;
}

/** 读 /v2/biggest-winners 的 body。坏行单独跳过;kind 只认 market / combo。 */
export function parseBiggestWinners(body: unknown): BigWin[] {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const out: BigWin[] = [];
  for (const raw of data) {
    const p = WinSchema.safeParse(raw);
    if (!p.success) continue;
    const r = p.data;
    if (r.kind !== "market" && r.kind !== "combo") continue;
    const cid =
      r.kind === "market" &&
      typeof r.condition_id === "string" &&
      /^0x[0-9a-fA-F]{64}$/.test(r.condition_id)
        ? r.condition_id.toLowerCase()
        : null;
    out.push({
      rank: r.win_rank,
      kind: r.kind,
      wallet: r.user_id.toLowerCase(),
      name: displayName(r.user_name),
      pnlUsd: r.pnl,
      costUsd: r.initial_value,
      payoutUsd: r.final_value,
      resolvedAt: Math.floor(r.resolved_at),
      conditionId: cid,
      eventSlug: r.event_slug ? r.event_slug : null,
      title: (r.event_title ?? "").trim(),
    });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/** 按 resolved_at 只留窗口内的行;窗口外的(某层缓存里的旧页)计数后丢掉。 */
export function keepInWindow(
  rows: BigWin[],
  period: WinnersPeriod,
  nowSec: number,
): { kept: BigWin[]; dropped: number } {
  const floor = nowSec - WINDOW_SEC[period] - WINDOW_SLACK_SEC;
  const kept = rows.filter((r) => r.resolvedAt >= floor);
  return { kept, dropped: rows.length - kept.length };
}

const UA = { "User-Agent": "polymarket-whalewatch" };

/** 一次请求:某时段、某分类的大赢家。非 2xx 抛错。 */
export async function fetchBiggestWinners(
  period: WinnersPeriod,
  category: WinnersCategory,
  limit: number = WINNERS_LIMIT,
): Promise<BigWin[]> {
  const cb =
    Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  const res = await fetchWithRetry(
    dataApiV2Url("/biggest-winners", {
      time_period: period,
      category: category === "overall" ? undefined : category,
      limit,
      _cb: cb,
    }),
    {
      attempts: 2,
      timeoutMs: 10_000,
      headers: UA,
      label: "fetchBiggestWinners",
    },
  );
  if (!res.ok) throw new Error(`fetchBiggestWinners ${res.status}`);
  return parseBiggestWinners(await res.json());
}

// ---------------------------------------------------------------------------
// 本站读数:纯本地读,零上游。
// ---------------------------------------------------------------------------

/** 白名单 / 池内(未上白名单)/ 30 天内有证据的候选 / 都不是。 */
export type PoolStatus = "whitelist" | "pool" | "candidate" | "none";

export interface WalletLocal {
  status: PoolStatus;
  score: number | null;
  winRate: number | null;
  /** 交易过 ≥1000 个市场:做市机器人。 */
  isMarketMaker: boolean;
}

export function lookupWallets(
  db: DB,
  wallets: string[],
  nowSec: number,
): Map<string, WalletLocal> {
  const ids = [...new Set(wallets.map((w) => w.toLowerCase()))];
  // 池子与 30 天候选各读一趟(与发现页同一口径,地址一律按小写比);
  // wallet_stats 的键本来就是小写,逐个查走主键。
  const pool = new Map(
    (
      db
        .prepare(
          "SELECT address, is_whitelist, score, win_rate FROM smart_wallets",
        )
        .all() as {
        address: string;
        is_whitelist: number;
        score: number | null;
        win_rate: number | null;
      }[]
    ).map((r) => [r.address.toLowerCase(), r]),
  );
  const candidates = new Set(
    (
      db
        .prepare(
          "SELECT DISTINCT address FROM wallet_candidates WHERE evidence_ts >= ?",
        )
        .all(nowSec - ADMIT_EVIDENCE_WINDOW_SEC) as { address: string }[]
    ).map((r) => r.address.toLowerCase()),
  );
  const stats = db.prepare(
    "SELECT markets_traded FROM wallet_stats WHERE wallet = ?",
  );
  const out = new Map<string, WalletLocal>();
  for (const w of ids) {
    const p = pool.get(w);
    const mt = (stats.get(w) as { markets_traded: number | null } | undefined)
      ?.markets_traded;
    out.set(w, {
      status: p
        ? p.is_whitelist
          ? "whitelist"
          : "pool"
        : candidates.has(w)
          ? "candidate"
          : "none",
      score: p?.score ?? null,
      winRate: p?.win_rate ?? null,
      isMarketMaker: mt != null && mt >= MARKET_MAKER_MIN_MARKETS,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 组装:纯函数。
// ---------------------------------------------------------------------------

export interface WinnerRow extends BigWin {
  local: WalletLocal;
  /** 本站在结算前有没有报过;组合单(没有真市场)是 null。 */
  backtrack: WinnerBacktrack | null;
}

/** 一份快照里一行的键:win_rank 在一份快照里唯一。 */
export const winKey = (w: Pick<BigWin, "rank" | "wallet">): string =>
  `${w.rank}:${w.wallet.toLowerCase()}`;

export interface NewFaceRow {
  rank: number;
  wallet: string;
  name: string | null;
  pnlUsd: number;
  local: WalletLocal;
}

export interface WinnersView {
  period: WinnersPeriod;
  category: WinnersCategory;
  fetchedAt: number;
  winners: WinnerRow[];
  /** 上游返回、但结算时间不在窗口内而被剔除的行数。 */
  droppedStale: number;
  /** 榜单拿不到时 null(大赢家照常出)。 */
  board: {
    size: number;
    /** 榜上已在本站池子里的钱包数(白名单 + 池内)。 */
    inPool: number;
    newFaces: NewFaceRow[];
  } | null;
  /** 持仓存档最早的一天:更早结算的市场,回溯里持仓榜一项没得比。 */
  holdingsArchiveFrom: string | null;
  /** 池外大赢家线索的累计读数;读不出来时 null。 */
  leads: LeadsSummary | null;
}

const NONE: WalletLocal = {
  status: "none",
  score: null,
  winRate: null,
  isMarketMaker: false,
};

export function composeWinnersView(input: {
  period: WinnersPeriod;
  category: WinnersCategory;
  fetchedAt: number;
  wins: BigWin[];
  board: LeaderboardRow[] | null;
  locals: Map<string, WalletLocal>;
  nowSec: number;
  /** 按 winKey 查;缺的行给 null。 */
  backtracks?: Map<string, WinnerBacktrack | null>;
  holdingsArchiveFrom?: string | null;
  leads?: LeadsSummary | null;
}): WinnersView {
  const { kept, dropped } = keepInWindow(
    input.wins,
    input.period,
    input.nowSec,
  );
  const localOf = (w: string) => input.locals.get(w.toLowerCase()) ?? NONE;
  const board = input.board
    ? input.board.slice(0, BOARD_TOP).map((r) => ({
        rank: r.rank,
        wallet: r.proxyWallet.toLowerCase(),
        name: displayName(r.userName),
        pnlUsd: r.pnl,
        local: localOf(r.proxyWallet),
      }))
    : null;
  const inPool = (l: WalletLocal) =>
    l.status === "whitelist" || l.status === "pool";
  return {
    period: input.period,
    category: input.category,
    fetchedAt: input.fetchedAt,
    winners: kept.map((w) => ({
      ...w,
      local: localOf(w.wallet),
      backtrack: input.backtracks?.get(winKey(w)) ?? null,
    })),
    droppedStale: dropped,
    board: board
      ? {
          size: board.length,
          inPool: board.filter((r) => inPool(r.local)).length,
          newFaces: board.filter((r) => !inPool(r.local)),
        }
      : null,
    holdingsArchiveFrom: input.holdingsArchiveFrom ?? null,
    leads: input.leads ?? null,
  };
}
