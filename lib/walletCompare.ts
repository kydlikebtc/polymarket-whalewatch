import type { DB } from "./db";
import type { Holding, HoldingsSummary } from "./holdings";
import type { LayerSet } from "./orders/recordLayers";
import type { WalletStats } from "./walletStats";

// 钱包对比（下一轮脑暴 W16）：两三个钱包并排看持仓重叠、三层战绩、谁先进场。页面在
// /wallet/compare?w=<地址>,<地址>[,<地址>]，接口是 GET /api/wallet-compare。
//
// 这里是两块读数，都不写库：
//
//   持仓重叠（compareHoldings，纯函数）：几个钱包现在的持仓（lib/holdings 的 LIVE 仓位）按市场对齐，
//   列出至少两个钱包都持有的市场，每个钱包持有哪一边、多少。同一边、反向、或某个钱包两边都有（对冲）。
//
//   谁先进场（readEntryLeads，读 alerts）：近 90 天本站记下的大额、聪明钱提醒里，每个钱包在每个市场
//   最早的一笔买入。至少两个钱包都有的市场，看谁先买、领先多久。口径是「本站记下的大额买入」：
//   低于提醒门槛的小单不在里面，所以这是「谁先大额进场」，不是「谁的第一笔」。两个钱包在同一秒买进
//   算「同时」，不算谁先。

export const COMPARE_MIN = 2;
export const COMPARE_MAX = 3;
/** 谁先进场往回看几天（和钱包页「本工具历史命中」同一个窗口）。 */
export const LEAD_WINDOW_DAYS = 90;
/** 每个钱包最多读多少行提醒；读满了就标 truncated（最晚的那些市场可能没算进去）。 */
export const LEAD_SCAN_LIMIT = 20_000;
/** 谁先进场的明细最多列几行（按最近一次进场排）。 */
export const LEAD_ROWS_MAX = 100;
/** 持仓重叠最多列几行（按持有的钱包数、再按现值排）。 */
export const OVERLAP_ROWS_MAX = 200;

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

/** `w` 参数 → 2 到 3 个去重的小写地址；个数不对或有不是地址的就是 null。 */
export function parseCompareWallets(
  raw: string | null | undefined,
): string[] | null {
  if (!raw) return null;
  const parts = raw
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== "");
  if (parts.some((p) => !ADDRESS_RE.test(p))) return null;
  const list = [...new Set(parts)];
  if (list.length < COMPARE_MIN || list.length > COMPARE_MAX) return null;
  return list;
}

/** 页面预填用:`w` 里认得出的地址(去重、小写、最多 COMPARE_MAX 个),一个也行。 */
export function prefillWallets(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const list = raw
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => ADDRESS_RE.test(s));
  return [...new Set(list)].slice(0, COMPARE_MAX);
}

// ---- 持仓重叠 -------------------------------------------------------------

export interface CompareSide {
  outcome: string;
  size: number;
  avgPrice: number;
  curPrice: number;
  currentValue: number;
  cashPnl: number;
}

/** same = 都押同一边；opposite = 有人押另一边；hedged = 有钱包两边都持有。 */
export type OverlapRelation = "same" | "opposite" | "hedged";

export interface OverlapRow {
  conditionId: string;
  title: string;
  eventSlug: string;
  /** 和 wallets 同序；这个钱包在这个市场没仓位是空数组，读不到持仓是 null。 */
  sides: (CompareSide[] | null)[];
  holders: number;
  relation: OverlapRelation;
  /** 这几个钱包在这个市场的现值合计。 */
  valueUsd: number;
}

export interface PairOverlap {
  a: number;
  b: number;
  shared: number;
  same: number;
  opposite: number;
  hedged: number;
}

export interface WalletOverlap {
  /** null = 这个钱包的持仓没读到。 */
  count: number | null;
  totalValue: number | null;
  /** 和别的钱包重叠的市场数、这些市场里这个钱包的现值。 */
  sharedCount: number;
  sharedValue: number;
}

export interface HoldingsCompare {
  /** 最多 OVERLAP_ROWS_MAX 行；pairs、perWallet 按全部重叠的市场算。 */
  rows: OverlapRow[];
  /** 至少两个钱包都持有的市场总数。 */
  sharedMarkets: number;
  pairs: PairOverlap[];
  perWallet: WalletOverlap[];
}

function toSide(h: Holding): CompareSide {
  return {
    outcome: h.outcome,
    size: h.size,
    avgPrice: h.avgPrice,
    curPrice: h.curPrice,
    currentValue: h.currentValue,
    cashPnl: h.cashPnl,
  };
}

function relationOf(sets: string[][]): OverlapRelation {
  if (sets.some((s) => s.length > 1)) return "hedged";
  const first = sets[0][0];
  return sets.every((s) => s[0] === first) ? "same" : "opposite";
}

/** 几个钱包的持仓按市场对齐。books 和钱包同序，null = 没读到（不参与重叠）。 */
export function compareHoldings(
  books: (HoldingsSummary | null)[],
): HoldingsCompare {
  const byMarket = new Map<
    string,
    { title: string; eventSlug: string; sides: CompareSide[][] }
  >();
  books.forEach((book, i) => {
    if (!book) return;
    for (const h of book.holdings) {
      if (!h.conditionId) continue;
      const cid = h.conditionId.toLowerCase();
      let m = byMarket.get(cid);
      if (!m) {
        m = {
          title: h.title,
          eventSlug: h.eventSlug,
          sides: books.map(() => []),
        };
        byMarket.set(cid, m);
      }
      m.sides[i].push(toSide(h));
    }
  });

  const rows: OverlapRow[] = [];
  for (const [cid, m] of byMarket) {
    const held = m.sides
      .map((s, i) => ({ i, s }))
      .filter(({ s }) => s.length > 0);
    if (held.length < 2) continue;
    rows.push({
      conditionId: cid,
      title: m.title,
      eventSlug: m.eventSlug,
      sides: m.sides.map((s, i) => (books[i] ? s : null)),
      holders: held.length,
      relation: relationOf(held.map(({ s }) => s.map((x) => x.outcome))),
      valueUsd: held.reduce(
        (acc, { s }) => acc + s.reduce((a, x) => a + x.currentValue, 0),
        0,
      ),
    });
  }
  rows.sort((x, y) => y.holders - x.holders || y.valueUsd - x.valueUsd);

  const pairs: PairOverlap[] = [];
  for (let a = 0; a < books.length; a++) {
    for (let b = a + 1; b < books.length; b++) {
      const p: PairOverlap = {
        a,
        b,
        shared: 0,
        same: 0,
        opposite: 0,
        hedged: 0,
      };
      if (books[a] && books[b]) {
        for (const r of rows) {
          const sa = r.sides[a];
          const sb = r.sides[b];
          if (!sa?.length || !sb?.length) continue;
          p.shared += 1;
          p[relationOf([sa.map((x) => x.outcome), sb.map((x) => x.outcome)])] +=
            1;
        }
      }
      pairs.push(p);
    }
  }

  const perWallet: WalletOverlap[] = books.map((book, i) => {
    if (!book)
      return { count: null, totalValue: null, sharedCount: 0, sharedValue: 0 };
    let sharedCount = 0;
    let sharedValue = 0;
    for (const r of rows) {
      const s = r.sides[i];
      if (!s?.length) continue;
      sharedCount += 1;
      sharedValue += s.reduce((a, x) => a + x.currentValue, 0);
    }
    return {
      count: book.count,
      totalValue: book.totalValue,
      sharedCount,
      sharedValue,
    };
  });

  return {
    rows: rows.slice(0, OVERLAP_ROWS_MAX),
    sharedMarkets: rows.length,
    pairs,
    perWallet,
  };
}

// ---- 谁先进场 -------------------------------------------------------------

export interface EntryMark {
  /** 成交时刻（提醒里的成交时间；老格式没有就用记录时刻）。 */
  at: number;
  outcome: string;
  price: number | null;
  usd: number;
}

export interface LeadRow {
  conditionId: string;
  title: string;
  eventSlug: string;
  /** 和钱包同序；这个钱包在这个市场没有大额买入记录是 null。 */
  entries: (EntryMark | null)[];
  /** 最早进场的钱包（下标）；最早的两个在同一秒是 null（同时）。 */
  first: number | null;
  /** 第一个和第二个进场之间隔了几秒。 */
  leadSec: number;
  /** 进场的几个钱包买的是不是同一边。 */
  sameSide: boolean;
}

export interface LeadPair {
  a: number;
  b: number;
  /** 两个钱包都有大额买入的市场数。 */
  shared: number;
  aFirst: number;
  bFirst: number;
  /** 同一秒买进。 */
  together: number;
  /** a 先进场时领先时间的中位数（秒）；a 一次都没先过是 null。b 同理。 */
  aMedianLeadSec: number | null;
  bMedianLeadSec: number | null;
}

export interface LeadsCompare {
  windowDays: number;
  rows: LeadRow[];
  /** 至少两个钱包都有大额买入的市场总数（rows 最多列 LEAD_ROWS_MAX 行）。 */
  sharedMarkets: number;
  pairs: LeadPair[];
  /** 每个钱包窗口里有大额买入记录的市场数。 */
  markets: number[];
  /** 每个钱包读满了 LEAD_SCAN_LIMIT 行。 */
  truncated: boolean[];
}

interface FirstBuy extends EntryMark {
  title: string;
  eventSlug: string;
}

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** 一个钱包窗口里每个市场最早的一笔大额买入。 */
function firstBuys(
  db: DB,
  wallet: string,
  sinceSec: number,
  limit: number,
): { buys: Map<string, FirstBuy>; truncated: boolean } {
  // proxyWallet 在 payload 里（没有单独的列），和钱包页「本工具历史命中」一样用 LIKE 粗筛、
  // created_at 下限走 idx_alerts_created_at，再逐行解析核对。
  const rows = db
    .prepare(
      `SELECT payload, created_at FROM alerts
        WHERE created_at > ? AND type IN ('large', 'smart') AND payload LIKE ?
        ORDER BY created_at ASC LIMIT ?`,
    )
    .all(sinceSec, `%${wallet}%`, limit) as {
    payload: string | null;
    created_at: number;
  }[];
  const buys = new Map<string, FirstBuy>();
  for (const r of rows) {
    if (!r.payload) continue;
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (
      typeof p.proxyWallet !== "string" ||
      p.proxyWallet.toLowerCase() !== wallet
    )
      continue;
    if (
      p.side !== "BUY" ||
      typeof p.conditionId !== "string" ||
      p.conditionId === ""
    )
      continue;
    const cid = p.conditionId.toLowerCase();
    const tradeTs = num(p.timestamp);
    const at = tradeTs != null && tradeTs > 0 ? tradeTs : r.created_at;
    const prev = buys.get(cid);
    if (prev && prev.at <= at) continue;
    const price = num(p.price);
    const size = num(p.size) ?? 0;
    buys.set(cid, {
      at,
      outcome: String(p.outcome ?? ""),
      price,
      usd: price != null ? size * price : 0,
      title: String(p.title ?? ""),
      eventSlug: String(p.eventSlug ?? p.slug ?? ""),
    });
  }
  return { buys, truncated: rows.length >= limit };
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 谁先进场：近 LEAD_WINDOW_DAYS 天本站记下的大额买入。 */
export function readEntryLeads(
  db: DB,
  wallets: string[],
  nowSec: number,
  opts: { limit?: number } = {},
): LeadsCompare {
  const limit = opts.limit ?? LEAD_SCAN_LIMIT;
  const sinceSec = nowSec - LEAD_WINDOW_DAYS * 86_400;
  const per = wallets.map((w) =>
    firstBuys(db, w.toLowerCase(), sinceSec, limit),
  );

  const cids = new Set<string>();
  for (const { buys } of per) for (const cid of buys.keys()) cids.add(cid);

  const all: LeadRow[] = [];
  for (const cid of cids) {
    const marks = per.map(({ buys }) => buys.get(cid) ?? null);
    const present = marks
      .map((m, i) => ({ m, i }))
      .filter((x): x is { m: FirstBuy; i: number } => x.m !== null);
    if (present.length < 2) continue;
    present.sort((x, y) => x.m.at - y.m.at || x.i - y.i);
    const [p0, p1] = present;
    const meta = p0.m;
    all.push({
      conditionId: cid,
      title: meta.title || present.find((x) => x.m.title)?.m.title || "",
      eventSlug:
        meta.eventSlug || present.find((x) => x.m.eventSlug)?.m.eventSlug || "",
      entries: marks.map((m) =>
        m ? { at: m.at, outcome: m.outcome, price: m.price, usd: m.usd } : null,
      ),
      first: p0.m.at === p1.m.at ? null : p0.i,
      leadSec: p1.m.at - p0.m.at,
      sameSide: present.every((x) => x.m.outcome === p0.m.outcome),
    });
  }

  const pairs: LeadPair[] = [];
  for (let a = 0; a < wallets.length; a++) {
    for (let b = a + 1; b < wallets.length; b++) {
      const aLeads: number[] = [];
      const bLeads: number[] = [];
      let shared = 0;
      let together = 0;
      for (const r of all) {
        const ea = r.entries[a];
        const eb = r.entries[b];
        if (!ea || !eb) continue;
        shared += 1;
        if (ea.at < eb.at) aLeads.push(eb.at - ea.at);
        else if (eb.at < ea.at) bLeads.push(ea.at - eb.at);
        else together += 1;
      }
      pairs.push({
        a,
        b,
        shared,
        aFirst: aLeads.length,
        bFirst: bLeads.length,
        together,
        aMedianLeadSec: median(aLeads),
        bMedianLeadSec: median(bLeads),
      });
    }
  }

  const latest = (r: LeadRow) => Math.max(...r.entries.map((e) => e?.at ?? 0));
  all.sort(
    (x, y) => latest(y) - latest(x) || (x.conditionId < y.conditionId ? -1 : 1),
  );
  return {
    windowDays: LEAD_WINDOW_DAYS,
    rows: all.slice(0, LEAD_ROWS_MAX),
    sharedMarkets: all.length,
    pairs,
    markets: per.map(({ buys }) => buys.size),
    truncated: per.map(({ truncated }) => truncated),
  };
}

/** 官方排行榜上登记的名字（任意一个榜，最近读到的那次）；没有是 null。 */
export function readBoardNames(
  db: DB,
  wallets: string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  const stmt = db.prepare(
    `SELECT name FROM official_board WHERE wallet = ? AND name IS NOT NULL AND name != ''
      ORDER BY read_at DESC LIMIT 1`,
  );
  for (const w of wallets) {
    const row = stmt.get(w.toLowerCase()) as { name: string } | undefined;
    if (row) out[w.toLowerCase()] = row.name;
  }
  return out;
}

// ---- 接口 -----------------------------------------------------------------

/** GET /api/wallet-compare 里的一个钱包。 */
export interface CompareWallet {
  address: string;
  /** 官方排行榜上的名字；没上过榜是 null。 */
  name: string | null;
  /** 在聪明钱池里的标记；不在池里是 null。 */
  smart: {
    score: number | null;
    isWhitelist: boolean;
    isMarketMaker: boolean;
  } | null;
  stats: WalletStats | null;
  /** 近 30 天三层战绩（lib/orders/recordLayers）；读失败是 null。 */
  record: LayerSet | null;
  /** 近 30 天这个钱包的大额、聪明钱提醒行数（含没结算的）。 */
  recordAlerts: number;
  /** 现在的持仓合计；没读到（上游出错或被限流）是 null。 */
  holdings: {
    count: number;
    totalValue: number;
    totalCashPnl: number;
    truncated: boolean;
  } | null;
}

/** GET /api/wallet-compare?w=<地址>,<地址>[,<地址>] 的回答（站内页面接口，不进契约）。 */
export interface WalletCompareResponse {
  wallets: CompareWallet[];
  overlap: HoldingsCompare;
  leads: LeadsCompare;
  recordWindowDays: number;
  /** 主口径（lib/orders/mainBasis.ts）：切到合单时三层战绩里合单那一行标「主口径」。 */
  mainBasis: "fill" | "order";
  /** 被限流时只给本地读数：持仓不读，战绩统计只用缓存。 */
  degraded: "rate_limited" | null;
  nowSec: number;
}
