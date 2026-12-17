import type { DB } from "./db";
import { logSwitch, onOff } from "./switchLog";

// 疑似同一人（下一轮脑暴 W18，2026-12-11）：把可能是同一个人的几个钱包聚在一起，附证据，只展示不下结论。
//
// 两种线索，都是本站自己读到、存下的：
//   - 同一个链上地址打的第一笔入金（wallet_chain.funder，lib/sameEntityChain.ts 从 Polygon 读）。地址得像
//     一个人：普通地址（没有合约代码）、发过的交易不多（热钱包、中继、交易所动辄成千上万笔），而且本站读过
//     的钱包里连着它的不超过 8 个（再多就是服务，不是人）。
//   - 同步出手：近 30 天同一结果、同一方向、2 秒内、金额差 10% 以内的成交（wallet_sync_pairs，P32），
//     一对至少 3 次、2 个市场。这条单独成立时只算弱线索。
// 转出去向（脑暴里的「共用赎回地址」）不用：PR 金丝雀 12-11 看到，转出的去向全是合约（交易所、代理钱包、
// 提现走的跨链合约），收款人不在 Polygon 上露面。
// 线索连成的钱包按连通分量聚成组；一组超过 12 个钱包的多半是被某个服务串起来的，不展示。
// 有入金线索的是「强」，只有同步出手的是「弱」。只在管理页和（开关打开后）钱包页展示。

export const ENTITY_RULES = {
  /** 同步出手看近几天（wallet_sync_pairs 留 30 天）。 */
  syncDays: 30,
  /** 一对至少同步几次。 */
  minSyncs: 3,
  /** 一对至少涉及几个市场。 */
  minSyncMarkets: 2,
  /** 一个地址连着本站读过的钱包超过这么多个：服务（交易所、跨链桥、中继），不算线索。 */
  hubShare: 8,
  /** 一个普通地址发过的交易超过这么多笔：热钱包或中继，不算线索。 */
  hubSent: 2_000,
  /** 一组超过这么多个钱包不展示。 */
  maxCluster: 12,
} as const;

const DAY_SEC = 86_400;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 一条线索。 */
export type EntityEvidence =
  | {
      kind: "address";
      /** 打第一笔入金的那个链上地址。 */
      address: string;
      /** 它发过几笔交易（读到的话）。 */
      sent: number | null;
      /** 它给哪些钱包打了第一笔入金，各多少、大约什么时候（钱包第一笔活动的时刻）。 */
      wallets: { wallet: string; usd: number | null; firstTs: number | null }[];
    }
  | {
      kind: "sync";
      wallets: [string, string];
      syncs: number;
      markets: number;
      usd: number;
    };

export interface EntityTotals {
  /** 已结算盈亏（交易口径）合计；一个都没读到给 null。 */
  realizedPnl: number | null;
  /** 近 30 天盈亏合计。 */
  pnl30d: number | null;
  /** 做过的市场数相加（同一个市场在两个钱包里算两次）。 */
  marketsTraded: number | null;
  /** 近 30 天本站记下的大额、聪明钱买入合计。 */
  alertBuyUsd30d: number;
  alertBuys30d: number;
  /** 读到档案的钱包数。 */
  withStats: number;
}

export interface EntityCluster {
  /** 组里的钱包，按地址排。 */
  wallets: string[];
  evidence: EntityEvidence[];
  /** 有入金线索。 */
  strong: boolean;
  totals: EntityTotals;
}

export interface EntityRead {
  clusters: EntityCluster[];
  /** 读过入金来源的钱包数、找到普通地址入金的、太老读不到的（公共节点不给老日志）。 */
  fundingRead: number;
  fundingFound: number;
  fundingOld: number;
  /** 因为连着太多钱包被当成服务的地址数。 */
  hubs: number;
  /** 超过 maxCluster 没展示的组数。 */
  oversized: number;
}

interface FunderRow {
  address: string;
  wallet: string;
  usd: number | null;
  first_ts: number | null;
  sent: number | null;
  contract: number | null;
}

/** 入金线索：第一笔入金来自同一个普通地址的钱包。服务地址剔掉，计数。 */
function addressEvidence(db: DB): { ev: EntityEvidence[]; hubs: number } {
  const rows = db
    .prepare(
      `SELECT f.funder AS address, f.wallet AS wallet, f.fund_usd AS usd, f.first_ts AS first_ts,
              a.sent AS sent, a.contract AS contract
         FROM wallet_chain f LEFT JOIN chain_addresses a ON a.address = f.funder
        WHERE f.funding_status = 'ok' AND f.funder IS NOT NULL`,
    )
    .all() as FunderRow[];
  const byAddr = new Map<string, FunderRow[]>();
  for (const r of rows) {
    // 合约（交易所、跨链桥、代理钱包）、发过很多交易的地址都不是一个人。读不到代码的也不算：写进来的
    // 时候就只留普通地址，这里再守一道。
    if (r.contract !== 0) continue;
    if (r.sent != null && r.sent > ENTITY_RULES.hubSent) continue;
    const list = byAddr.get(r.address) ?? [];
    list.push(r);
    byAddr.set(r.address, list);
  }
  const ev: EntityEvidence[] = [];
  let hubs = 0;
  for (const [address, list] of byAddr) {
    if (list.length < 2) continue;
    if (list.length > ENTITY_RULES.hubShare) {
      hubs++;
      continue;
    }
    ev.push({
      kind: "address",
      address,
      sent: list[0].sent,
      wallets: list
        .map((r) => ({ wallet: r.wallet, usd: r.usd, firstTs: r.first_ts }))
        .sort((a, b) => a.wallet.localeCompare(b.wallet)),
    });
  }
  return { ev, hubs };
}

/** 同步出手线索（近 30 天，一对至少 3 次、2 个市场）。 */
function syncEvidence(db: DB, nowSec: number): EntityEvidence[] {
  const fromDay = utcDay(nowSec - (ENTITY_RULES.syncDays - 1) * DAY_SEC);
  const rows = db
    .prepare(
      `SELECT wallet_a, wallet_b, SUM(syncs) AS syncs, COUNT(DISTINCT condition_id) AS markets, SUM(usd) AS usd
         FROM wallet_sync_pairs WHERE day >= ?
        GROUP BY wallet_a, wallet_b
       HAVING SUM(syncs) >= ? AND COUNT(DISTINCT condition_id) >= ?`,
    )
    .all(fromDay, ENTITY_RULES.minSyncs, ENTITY_RULES.minSyncMarkets) as {
    wallet_a: string;
    wallet_b: string;
    syncs: number;
    markets: number;
    usd: number;
  }[];
  return rows.map((r) => ({
    kind: "sync" as const,
    wallets: [r.wallet_a, r.wallet_b] as [string, string],
    syncs: r.syncs,
    markets: r.markets,
    usd: r.usd,
  }));
}

const evidenceWallets = (e: EntityEvidence): string[] =>
  e.kind === "sync" ? [...e.wallets] : e.wallets.map((w) => w.wallet);

/** 线索按连通分量聚成组（并查集）。超过 maxCluster 的组计数、不返回。 */
export function clusterEvidence(
  evidence: readonly EntityEvidence[],
  maxCluster: number = ENTITY_RULES.maxCluster,
): {
  groups: { wallets: string[]; evidence: EntityEvidence[] }[];
  oversized: number;
} {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) {
      const next = parent.get(c)!;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const add = (x: string) => {
    if (!parent.has(x)) parent.set(x, x);
  };
  for (const e of evidence) {
    const ws = evidenceWallets(e);
    ws.forEach(add);
    for (let i = 1; i < ws.length; i++) {
      const a = find(ws[0]);
      const b = find(ws[i]);
      if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
    }
  }
  const members = new Map<string, string[]>();
  for (const w of parent.keys()) {
    const r = find(w);
    const list = members.get(r) ?? [];
    list.push(w);
    members.set(r, list);
  }
  const evByRoot = new Map<string, EntityEvidence[]>();
  for (const e of evidence) {
    const r = find(evidenceWallets(e)[0]);
    const list = evByRoot.get(r) ?? [];
    list.push(e);
    evByRoot.set(r, list);
  }
  const groups: { wallets: string[]; evidence: EntityEvidence[] }[] = [];
  let oversized = 0;
  for (const [root, ws] of members) {
    if (ws.length < 2) continue;
    if (ws.length > maxCluster) {
      oversized++;
      continue;
    }
    groups.push({ wallets: ws.sort(), evidence: evByRoot.get(root) ?? [] });
  }
  return { groups, oversized };
}

/**
 * 近 30 天本站记下的大额、聪明钱买入，按钱包合计（钱包在 payload 里，没有单独的列：一次扫 30 天，
 * 只留要的钱包）。
 */
export function alertBuysByWallet(
  db: DB,
  wallets: ReadonlySet<string>,
  nowSec: number,
): Map<string, { n: number; usd: number }> {
  const out = new Map<string, { n: number; usd: number }>();
  if (wallets.size === 0) return out;
  const rows = db
    .prepare(
      `SELECT payload FROM alerts
        WHERE created_at >= ? AND type IN ('large', 'smart') AND payload LIKE '%BUY%'`,
    )
    .all(nowSec - 30 * DAY_SEC) as { payload: string | null }[];
  for (const r of rows) {
    if (!r.payload) continue;
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(r.payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (p.side !== "BUY" || typeof p.proxyWallet !== "string") continue;
    const w = p.proxyWallet.toLowerCase();
    if (!wallets.has(w)) continue;
    const usd = Number(p.size) * Number(p.price);
    if (!Number.isFinite(usd)) continue;
    const t = out.get(w) ?? { n: 0, usd: 0 };
    t.n++;
    t.usd += usd;
    out.set(w, t);
  }
  return out;
}

/** 一组钱包的合计：档案（wallet_stats）和近 30 天本站记下的大额、聪明钱买入（alertBuysByWallet）。 */
export function entityTotals(
  db: DB,
  wallets: readonly string[],
  buys: ReadonlyMap<string, { n: number; usd: number }>,
): EntityTotals {
  let alertBuyUsd30d = 0;
  let alertBuys30d = 0;
  for (const w of wallets) {
    const b = buys.get(w);
    if (!b) continue;
    alertBuyUsd30d += b.usd;
    alertBuys30d += b.n;
  }
  if (wallets.length === 0) {
    return {
      realizedPnl: null,
      pnl30d: null,
      marketsTraded: null,
      alertBuyUsd30d,
      alertBuys30d,
      withStats: 0,
    };
  }
  const ph = wallets.map(() => "?").join(",");
  const s = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(realized_pnl) AS pnl, SUM(pnl_30d) AS pnl30, SUM(markets_traded) AS markets,
              COUNT(realized_pnl) AS npnl, COUNT(pnl_30d) AS npnl30, COUNT(markets_traded) AS nmarkets
         FROM wallet_stats WHERE wallet IN (${ph})`,
    )
    .get(...wallets) as {
    n: number;
    pnl: number | null;
    pnl30: number | null;
    markets: number | null;
    npnl: number;
    npnl30: number;
    nmarkets: number;
  };
  return {
    realizedPnl: s.npnl > 0 ? s.pnl : null,
    pnl30d: s.npnl30 > 0 ? s.pnl30 : null,
    marketsTraded: s.nmarkets > 0 ? s.markets : null,
    alertBuyUsd30d,
    alertBuys30d,
    withStats: s.n,
  };
}

/** 全部的组（管理页用），强的在前，再按钱包多少、合计买入。 */
export function readEntityClusters(db: DB, nowSec: number): EntityRead {
  const { ev, hubs } = addressEvidence(db);
  const all = [...ev, ...syncEvidence(db, nowSec)];
  const { groups, oversized } = clusterEvidence(all);
  const buys = alertBuysByWallet(
    db,
    new Set(groups.flatMap((g) => g.wallets)),
    nowSec,
  );
  const clusters: EntityCluster[] = groups.map((g) => ({
    wallets: g.wallets,
    evidence: g.evidence,
    strong: g.evidence.some((e) => e.kind === "address"),
    totals: entityTotals(db, g.wallets, buys),
  }));
  clusters.sort(
    (a, b) =>
      Number(b.strong) - Number(a.strong) ||
      b.wallets.length - a.wallets.length ||
      b.totals.alertBuyUsd30d - a.totals.alertBuyUsd30d ||
      a.wallets[0].localeCompare(b.wallets[0]),
  );
  const f = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN funding_status = 'ok' THEN 1 ELSE 0 END) AS ok,
              SUM(CASE WHEN funding_status = 'old' THEN 1 ELSE 0 END) AS old
         FROM wallet_chain`,
    )
    .get() as { n: number; ok: number | null; old: number | null };
  return {
    clusters,
    fundingRead: f.n,
    fundingFound: f.ok ?? 0,
    fundingOld: f.old ?? 0,
    hubs,
    oversized,
  };
}

/** 一个钱包所在的组（钱包页用）；不在任何组里给 null。 */
export function readWalletEntity(
  db: DB,
  wallet: string,
  nowSec: number,
): EntityCluster | null {
  const w = wallet.toLowerCase();
  return (
    readEntityClusters(db, nowSec).clusters.find((c) =>
      c.wallets.includes(w),
    ) ?? null
  );
}

/** 钱包页显示「疑似同一人」的开关（config same_entity_public，默认关：只在管理页看）。 */
export const ENTITY_PUBLIC_KEY = "same_entity_public";

export function getEntityPublic(db: DB): boolean {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(ENTITY_PUBLIC_KEY) as { value: string } | undefined;
  return row?.value === "1";
}

export function setEntityPublic(db: DB, on: boolean): void {
  logSwitch(db, "same_entity_public", onOff(getEntityPublic(db)), onOff(on));
  db.prepare(
    "INSERT INTO config(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(ENTITY_PUBLIC_KEY, on ? "1" : "0");
}
