import type { DB } from "./db";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 大赢家线索(第二轮 U7,2026-11-04)。大赢家视图里还不在池子里的钱包(未收录或
// 候选中,已知做市的不记)记一行:第一次看到的时刻、当时的状态、那一笔赢利。之后
// 每天发现与准入跑完,对一次池子,第一次发现它进了池子就记下那一刻。满 30 天的线索
// 里有多少 30 天内自己进了池子 —— 这是「大赢家要不要进候选漏斗」那个决定要看的数:
// 比例低,说明大赢家多半是一次性的运气,维持只做线索。
//
// **这里不写候选、不碰准入闸门。** 线索进不进漏斗是另一个决定;这张表只是旁观记账。
// 进池子走的仍是原来的几条路(榜单播种、发现渠道 + 准入闸),「自己进了」就是指这个。
//
// 记账时机:站内页面或对外接口每取到一份新的大赢家快照(全站共用 10 分钟缓存),
// 就把里面的池外钱包记一遍 —— 不为记账多打上游。没人看的那几天会漏记,所以这是
// 一个样本,不是全量;按池子状态挑不出偏差,够回答比例的问题。

/** 线索满多少天看结果(与准入闸的证据窗口同长)。 */
export const LEAD_CHECK_DAYS = 30;
const CHECK_SEC = LEAD_CHECK_DAYS * 86_400;

export interface LeadRow {
  wallet: string;
  status: "none" | "candidate";
  kind: "market" | "combo";
  conditionId: string | null;
  title: string;
  pnlUsd: number;
  resolvedAt: number;
}

/**
 * 记一批池外大赢家。已记过的只更新最近一次看到的时刻和最大一笔赢利(第一次看到的
 * 时刻和当时的状态不动)。返回新记下的个数。
 */
export function logWinnerLeads(
  db: DB,
  rows: LeadRow[],
  category: string,
  nowSec: number,
): number {
  if (rows.length === 0) return 0;
  const exists = db.prepare("SELECT 1 FROM winner_leads WHERE wallet = ?");
  const ins = db.prepare(
    `INSERT INTO winner_leads (wallet, first_seen_at, first_status, category, kind, condition_id, title, pnl_usd, resolved_at, best_pnl_usd, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(wallet) DO UPDATE SET
       last_seen_at = MAX(winner_leads.last_seen_at, excluded.last_seen_at),
       best_pnl_usd = MAX(winner_leads.best_pnl_usd, excluded.best_pnl_usd)`,
  );
  let added = 0;
  db.transaction(() => {
    for (const r of rows) {
      const wallet = r.wallet.toLowerCase();
      if (!exists.get(wallet)) added++;
      ins.run(
        wallet,
        nowSec,
        r.status,
        category,
        r.kind,
        r.conditionId,
        r.title,
        r.pnlUsd,
        r.resolvedAt,
        r.pnlUsd,
        nowSec,
      );
    }
  })();
  return added;
}

/**
 * 对一次池子:还没记过进池的线索,现在在 smart_wallets 里的,记下这一刻和它的
 * 来源。引擎每天发现与准入跑完后调一次(那是池子一天里变化的时刻)。返回新记的个数。
 */
export function stampWinnerLeads(db: DB, nowSec: number): number {
  return db
    .prepare(
      `UPDATE winner_leads
          SET pool_at = ?,
              pool_source = (SELECT source FROM smart_wallets s
                              WHERE lower(s.address) = winner_leads.wallet LIMIT 1)
        WHERE pool_at IS NULL
          AND wallet IN (SELECT lower(address) FROM smart_wallets)`,
    )
    .run(nowSec).changes;
}

export interface LeadsSummary {
  /** 记下的线索(钱包数;后来查出是做市的不算)。 */
  logged: number;
  /** 其中第一次记下已满 30 天的。 */
  matured: number;
  /** matured 里 30 天内自己进了池子的。 */
  passed: number;
  /** 最早一条线索记下的时刻;还没有时 null。 */
  since: number | null;
  checkDays: number;
}

export function readLeadsSummary(db: DB, nowSec: number): LeadsSummary {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS logged,
              COALESCE(SUM(l.first_seen_at <= @cut), 0) AS matured,
              COALESCE(SUM(l.first_seen_at <= @cut AND l.pool_at IS NOT NULL
                           AND l.pool_at <= l.first_seen_at + @win), 0) AS passed,
              MIN(l.first_seen_at) AS since
         FROM winner_leads l
         LEFT JOIN wallet_stats ws ON ws.wallet = l.wallet
        WHERE COALESCE(ws.markets_traded, 0) < @mm`,
    )
    .get({
      cut: nowSec - CHECK_SEC,
      win: CHECK_SEC,
      mm: MARKET_MAKER_MIN_MARKETS,
    }) as {
    logged: number;
    matured: number;
    passed: number;
    since: number | null;
  };
  return {
    logged: row.logged,
    matured: row.matured,
    passed: row.passed,
    since: row.since,
    checkDays: LEAD_CHECK_DAYS,
  };
}
