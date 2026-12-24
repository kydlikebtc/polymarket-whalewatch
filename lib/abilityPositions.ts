import type { AbilityPosition } from "./abilityTest";
import {
  dataApiV2PageUrl,
  newCacheBust,
  positionRowToV1,
  readV2Page,
} from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// 能力检验要的持仓（R6，2026-12-24；检验在 lib/abilityTest.ts）。
//
// 钱包档案那条读法（lib/walletStats.ts）按已实现盈亏从高到低取前 1,000 行，持仓多的钱包拿到的全是
// 赢的那一头，不能拿来检验。这里两份清单都按时间从新到旧取，取不完就在同一个时刻截断，截掉的是
// 「更早的」，和输赢无关：
//   - 已平仓（status=CLOSED）：卖掉的、赎回的；
//   - 还开着的（status=OPEN，带已归档的）：压到归零的输家不会产生平仓记录，只在这里；没结算的按
//     现价算盈亏（赚了就跑、亏了死扛的钱包，亏的那些都在这里，不能漏）。
// 截断的时刻取两份清单各自读到的最早一刻里较晚的那个，再只留首次买入不早于它的持仓：首次买入在
// 它之后的，最后一次变动也在它之后，两份清单里都读得到。

export const ABILITY_FETCH_RULES = {
  /** 只看首次买入在近这么多天的持仓。 */
  windowDays: 365,
  pageSize: 1_000,
  /** 每份清单最多几页（一页最多 1,000 行）。 */
  maxPages: 3,
} as const;

const DAY_SEC = 86_400;

export interface AbilityFetch {
  positions: AbilityPosition[];
  /** 有一份清单没取完：只看了 from 以后的。 */
  truncated: boolean;
  /** 看的是首次买入不早于这一刻的持仓。 */
  from: number;
  /** 最近一次首次买入的时刻；没有持仓是 null。 */
  lastEntryAt: number | null;
}

export interface RawList {
  rows: unknown[];
  truncated: boolean;
}

type Fetcher = typeof fetchWithRetry;

async function walk(
  wallet: string,
  filters: Record<string, string | number | boolean>,
  maxPages: number,
  fetcher: Fetcher,
): Promise<RawList> {
  const cb = newCacheBust();
  const rows: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetcher(
      dataApiV2PageUrl(
        "/positions",
        { user: wallet, ...filters, _cb: cb },
        ABILITY_FETCH_RULES.pageSize,
        cursor,
      ),
      {
        timeoutMs: 10_000,
        headers: { "User-Agent": "polymarket-whalewatch" },
        label: "fetchAbilityPositions",
      },
    );
    if (!res.ok) throw new Error(`fetchAbilityPositions ${res.status}`);
    const p = readV2Page(await res.json());
    rows.push(...p.rows);
    if (p.nextCursor === null) return { rows, truncated: false };
    if (p.nextCursor === cursor) return { rows, truncated: true };
    cursor = p.nextCursor;
  }
  return { rows, truncated: true };
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const text = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

interface Row {
  key: string;
  event: string;
  shares: number;
  avg: number;
  pnl: number;
  held: boolean;
  firstAt: number | null;
  lastAt: number | null;
}

/** 一行持仓；缺关键字段、组合单（没有市场编号的形状）、没花钱的是 null。 */
export function readAbilityRow(raw: unknown, closed: boolean): Row | null {
  const r = positionRowToV1(raw);
  if (!r) return null;
  const cid = text(r.conditionId);
  const asset = text(r.asset);
  const shares = num(r.totalBought);
  const avg = num(r.avgPrice);
  if (!cid || !asset || shares == null || avg == null) return null;
  if (!(shares > 0) || !(avg > 0 && avg < 1)) return null;
  const realized = num(r.realizedPnl);
  const open = num(r.cashPnl);
  const pnl = num(r.total_pnl) ?? (realized ?? 0) + (closed ? 0 : (open ?? 0));
  if (realized == null && open == null && num(r.total_pnl) == null) return null;
  const price = num(r.curPrice);
  // 拿到结算：现价已经是 0 或 1，而且盈亏就是「结算价 − 买入价」乘份额（差在 2% 成本加 1 美元以内，
  // 留给手续费和取整）。中途卖掉的、部分卖掉的对不上，按中途卖掉算。
  const settled = price != null && (price <= 0.001 || price >= 0.999);
  const held =
    settled &&
    Math.abs(pnl - shares * ((price >= 0.5 ? 1 : 0) - avg)) <=
      0.02 * shares * avg + 1;
  const firstAt = num(r.first_entry_at);
  const lastAt = num(r.last_event_at);
  return {
    key: `${cid.toLowerCase()}|${asset}`,
    event: text(r.event_id) ?? text(r.eventSlug) ?? cid.toLowerCase(),
    shares,
    avg,
    pnl,
    held,
    firstAt: firstAt != null && firstAt > 0 ? firstAt : null,
    lastAt: lastAt != null && lastAt > 0 ? lastAt : null,
  };
}

/** 一份没取完的清单读到的最早一刻（按最后一次变动）；取完了是 null（不用截断）。 */
function reachOf(rows: readonly Row[], truncated: boolean): number | null {
  if (!truncated) return null;
  let min: number | null = null;
  for (const r of rows) {
    if (r.lastAt != null && (min == null || r.lastAt < min)) min = r.lastAt;
  }
  return min ?? Number.POSITIVE_INFINITY;
}

/** 两份清单合成检验要的持仓（纯函数）。 */
export function mergeAbilityRows(
  closed: RawList,
  open: RawList,
  sinceSec: number,
): AbilityFetch {
  const c = closed.rows
    .map((r) => readAbilityRow(r, true))
    .filter((r): r is Row => r !== null);
  const o = open.rows
    .map((r) => readAbilityRow(r, false))
    .filter((r): r is Row => r !== null);
  let from = sinceSec;
  for (const reach of [
    reachOf(c, closed.truncated),
    reachOf(o, open.truncated),
  ])
    if (reach != null && reach > from) from = reach;
  const seen = new Set<string>();
  const positions: AbilityPosition[] = [];
  let lastEntryAt: number | null = null;
  // 同一个持仓在翻页中间平掉，会两份清单都有：以已平仓的为准。
  for (const r of [...c, ...o]) {
    if (r.firstAt == null || r.firstAt < from || seen.has(r.key)) continue;
    seen.add(r.key);
    if (lastEntryAt == null || r.firstAt > lastEntryAt) lastEntryAt = r.firstAt;
    positions.push({
      event: r.event,
      shares: r.shares,
      avg: r.avg,
      pnl: r.pnl,
      held: r.held,
    });
  }
  return {
    positions,
    truncated: closed.truncated || open.truncated,
    from: Number.isFinite(from) ? from : sinceSec,
    lastEntryAt,
  };
}

/** 读一个钱包近一年的持仓（两份清单，通常各一次请求，最多各 maxPages 次）。上游出错就抛。 */
export async function fetchAbilityPositions(
  wallet: string,
  nowSec: number,
  opts: { fetcher?: Fetcher; maxPages?: number } = {},
): Promise<AbilityFetch> {
  const fetcher = opts.fetcher ?? fetchWithRetry;
  const maxPages = opts.maxPages ?? ABILITY_FETCH_RULES.maxPages;
  const since = nowSec - ABILITY_FETCH_RULES.windowDays * DAY_SEC;
  const byTime = {
    sort_by: "TIMESTAMP",
    sort_direction: "DESC",
    start: since,
  };
  const [closed, open] = await Promise.all([
    walk(wallet, { status: "CLOSED", ...byTime }, maxPages, fetcher),
    walk(
      wallet,
      {
        status: "OPEN",
        include_archived: true,
        filter_type: "TOKENS",
        filter_amount: 1,
        ...byTime,
      },
      maxPages,
      fetcher,
    ),
  ]);
  return mergeAbilityRows(closed, open, since);
}
