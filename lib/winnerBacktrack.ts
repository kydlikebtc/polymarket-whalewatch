import { ALERT_MARKET_EXPR, type DB } from "./db";
import { isSettled, type MarketMeta } from "./gamma";
import { OUTCOME_EPSILON } from "./outcomeStats";

// 大赢家回溯(第二轮 U7,2026-11-04)。发现页的每一行大赢家(某个钱包在某个市场
// 结算时赢了一大笔),回头查本站在结算之前有没有报过它:
//   - 告警:这个钱包在这个市场、赢的那一边的买入告警(大额 / 聪明钱成交告警,
//     或者它是成员的同批出生告警);
//   - 共识:它是成员的、这个市场赢的那一边的共识告警;
//   - 持仓榜:这个市场赢的那一边进过按天存档(smart_positions_daily:每天最后一张
//     快照里 ≥ 2 个池内钱包拿着),和是谁赢的无关。
// 报过就给最早那一次离结算多久、当时的价格,和每种来源各几次。
//
// 全是本地读,零上游。哪一边赢的,读 market_meta 里缓存的 gamma 结算(closed 且不在
// 争议中,outcomePrices 里唯一一个 ≈1 的那一边)。告警、共识和持仓验证的循环都会
// 给自己碰过的市场问结算,所以有记录的市场,结算后一两个小时内本地就读得到。
//
// 三种结果,照实标:
//   - flagged:赢的那一边有记录;
//   - missed:赢的那一边没有记录(本地还不知道哪边赢、但哪一边都没有记录的,也是它);
//   - unconfirmed:有这个钱包或这个市场的记录,但本地还没读到结算,不知道是不是赢的
//     那一边。先不算,读到结算后下一次打开就会判。结算成五五开(没有唯一赢的一边)
//     的市场也停在这里 —— 很少见,不硬判。
// 组合单不是一个真市场,不判(null)。
//
// 时间:告警用入库时刻(成交告警就是那笔成交的时刻),持仓榜用那天最后一张快照的
// 时刻 —— 那一边当天更早就可能出现了,所以算出来的提前量只会少算。持仓存档从功能
// 上线那天才开始有,更早结算的市场在持仓榜这一项上没有可比的。

export const BACKTRACK_SOURCES = ["alert", "consensus", "holdings"] as const;
export type BacktrackSource = (typeof BACKTRACK_SOURCES)[number];

export interface BacktrackHit {
  source: BacktrackSource;
  /** 本站报出来的时刻(秒)。 */
  at: number;
  /** 那一刻这一边的价格:成交价 / 这个钱包的买入均价 / 快照里的现价。 */
  price: number | null;
}

export type BacktrackStatus = "flagged" | "missed" | "unconfirmed";

export interface WinnerBacktrack {
  status: BacktrackStatus;
  /** 赢的那一边;本地还没读到结算时 null。 */
  outcomeIndex: number | null;
  /** 最早的一次(只有 flagged 有)。 */
  first: BacktrackHit | null;
  /** 结算时刻 − first.at,秒。 */
  leadSec: number | null;
  /**
   * 结算前每种来源的次数:flagged 只数赢的那一边;unconfirmed 两边都数(还不知道
   * 哪边赢);missed 全是 0。持仓榜按天数。
   */
  counts: Record<BacktrackSource, number>;
}

/** 回溯一行需要的字段(BigWin 的子集)。 */
export interface BacktrackWin {
  kind: "market" | "combo";
  wallet: string;
  conditionId: string | null;
  resolvedAt: number;
}

/** 一条记录:某来源、某一边、某个时刻。 */
export interface SideHit extends BacktrackHit {
  outcomeIndex: number;
}

/** 这个市场赢的那一边:已结算且 outcomePrices 里只有一个 ≈1;否则 null。 */
export function winningIndex(
  meta: MarketMeta | null | undefined,
): number | null {
  if (!meta || !isSettled(meta)) return null;
  const prices = Array.isArray(meta.outcomePrices) ? meta.outcomePrices : [];
  const top = prices
    .map((p, i) => ({ p: Number(p), i }))
    .filter((x) => Number.isFinite(x.p) && x.p >= 1 - OUTCOME_EPSILON);
  return top.length === 1 ? top[0].i : null;
}

const ZERO = (): Record<BacktrackSource, number> => ({
  alert: 0,
  consensus: 0,
  holdings: 0,
});

/**
 * 纯判定。hits 是这个钱包在这个市场的告警 / 共识记录,加上这个市场在持仓存档里的
 * 每一天(哪一边都给,这里按结算时刻和赢的那一边筛)。
 */
export function judgeBacktrack(
  win: BacktrackWin,
  winIdx: number | null,
  hits: SideHit[],
): WinnerBacktrack | null {
  if (win.kind !== "market" || !win.conditionId) return null;
  const before = hits.filter((h) => h.at < win.resolvedAt);
  const counted =
    winIdx == null ? before : before.filter((h) => h.outcomeIndex === winIdx);
  const counts = ZERO();
  for (const h of counted) counts[h.source]++;
  if (counted.length === 0) {
    return {
      status: "missed",
      outcomeIndex: winIdx,
      first: null,
      leadSec: null,
      counts,
    };
  }
  if (winIdx == null) {
    return {
      status: "unconfirmed",
      outcomeIndex: null,
      first: null,
      leadSec: null,
      counts,
    };
  }
  // 同一刻的,告警排在共识前、共识排在持仓榜前(BACKTRACK_SOURCES 的顺序)。
  const order = (s: BacktrackSource) => BACKTRACK_SOURCES.indexOf(s);
  const first = [...counted].sort(
    (a, b) => a.at - b.at || order(a.source) - order(b.source),
  )[0];
  return {
    status: "flagged",
    outcomeIndex: winIdx,
    first: { source: first.source, at: first.at, price: first.price },
    leadSec: win.resolvedAt - first.at,
    counts,
  };
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * 一条告警 → 这个钱包在里面的那条记录;不是它的、读不出来的给 null。成交告警只认
 * 买入;组告警(共识 / 同批出生)认成员,价格取这个成员自己的买入均价。
 */
export function alertHit(
  row: { type: string | null; payload: string | null; created_at: number },
  wallet: string,
): SideHit | null {
  if (!row.payload) return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(row.payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  const idx = num(p.outcomeIndex);
  if (idx == null) return null; // 老格式没有 outcomeIndex,分不出是哪一边
  const w = wallet.toLowerCase();
  if (row.type === "large" || row.type === "smart") {
    if (typeof p.proxyWallet !== "string") return null;
    if (p.proxyWallet.toLowerCase() !== w || p.side !== "BUY") return null;
    return {
      source: "alert",
      outcomeIndex: idx,
      at: row.created_at,
      price: num(p.price),
    };
  }
  if (row.type === "consensus" || row.type === "cohort") {
    const members = Array.isArray(p.wallets) ? p.wallets : [];
    const me = members.find(
      (m): m is { wallet: string; avgBuyPrice?: unknown } =>
        typeof m === "object" &&
        m !== null &&
        typeof (m as { wallet?: unknown }).wallet === "string" &&
        (m as { wallet: string }).wallet.toLowerCase() === w,
    );
    if (!me) return null;
    return {
      source: row.type === "consensus" ? "consensus" : "alert",
      outcomeIndex: idx,
      at: row.created_at,
      price: num(me.avgBuyPrice) ?? num(p.avgBuyPrice),
    };
  }
  return null;
}

/**
 * 读本地、逐行判。返回与 wins 一一对应;组合单与没有真市场 id 的行是 null。
 * 每一行一次按市场走索引的告警查询(再按钱包粗筛),持仓存档一次查完。
 */
export function loadBacktracks(
  db: DB,
  wins: BacktrackWin[],
): (WinnerBacktrack | null)[] {
  const markets = wins.filter(
    (w): w is BacktrackWin & { conditionId: string } =>
      w.kind === "market" && !!w.conditionId,
  );
  if (markets.length === 0) return wins.map(() => null);
  const cids = [...new Set(markets.map((w) => w.conditionId.toLowerCase()))];

  const metaSel = db.prepare(
    "SELECT meta_json FROM market_meta WHERE condition_id = ?",
  );
  const winIdx = new Map<string, number | null>();
  for (const cid of cids) {
    const row = metaSel.get(cid) as { meta_json: string } | undefined;
    let meta: MarketMeta | null = null;
    try {
      meta = row ? (JSON.parse(row.meta_json) as MarketMeta) : null;
    } catch {
      meta = null;
    }
    winIdx.set(cid, winningIndex(meta));
  }

  // 持仓存档:主键以 day 开头,按市场查只能扫表;一张表一次扫完,按市场分组。
  const holdings = new Map<string, SideHit[]>();
  const rows = db
    .prepare(
      `SELECT condition_id, outcome_index, snapshot_ts, cur_price FROM smart_positions_daily
        WHERE condition_id IN (${cids.map(() => "?").join(",")})`,
    )
    .all(...cids) as {
    condition_id: string;
    outcome_index: number;
    snapshot_ts: number;
    cur_price: number | null;
  }[];
  for (const r of rows) {
    const list = holdings.get(r.condition_id) ?? [];
    list.push({
      source: "holdings",
      outcomeIndex: r.outcome_index,
      at: r.snapshot_ts,
      price: r.cur_price,
    });
    holdings.set(r.condition_id, list);
  }

  // 告警:按市场走 idx_alerts_market,再用 LIKE 按钱包粗筛,只解析粗筛剩下的。
  const alertSel = db.prepare(
    `SELECT type, payload, created_at FROM alerts
      WHERE ${ALERT_MARKET_EXPR} = ? AND created_at < ? AND payload LIKE ?`,
  );
  return wins.map((w) => {
    if (w.kind !== "market" || !w.conditionId) return null;
    const cid = w.conditionId.toLowerCase();
    const wallet = w.wallet.toLowerCase();
    const alerts = (
      alertSel.all(cid, w.resolvedAt, `%${wallet}%`) as {
        type: string | null;
        payload: string | null;
        created_at: number;
      }[]
    )
      .map((r) => alertHit(r, wallet))
      .filter((h): h is SideHit => h !== null);
    return judgeBacktrack(w, winIdx.get(cid) ?? null, [
      ...alerts,
      ...(holdings.get(cid) ?? []),
    ]);
  });
}

/** 持仓存档最早的一天(还没有存档时 null):在那之前结算的市场,持仓榜一项没得比。 */
export function holdingsArchiveFrom(db: DB): string | null {
  const row = db
    .prepare("SELECT MIN(day) AS day FROM smart_positions_daily")
    .get() as { day: string | null } | undefined;
  return row?.day ?? null;
}
