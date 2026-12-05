import type { DB } from "../db";
import { dedupKey, notionalUsd } from "../trades";
import type { Trade } from "../types";
import { MARKET_MAKER_MIN_MARKETS } from "../walletStats";

// 多钱包同步（拆单聚合 S34，P32）：几个钱包在同一结果上几乎同时、几乎同量出手，看跨钱包拆单有多常见。
// 共识循环每 5 分钟拉一次 6 小时、$2,000 下限的成交窗口；这里是那个窗口的又一个消费者，不加请求。
//
// - 一对：同一代币、同一方向、两个不同的钱包，两笔相隔不超过 2 秒，金额相差不超过 10%（按大的那笔算）。
// - 做市商不算（wallet_stats 里做过的市场数到了做市线的）。
// - 每笔成交只算一次：处理进度记在 config（wallet_sync_through），每轮只处理成交时间在
//   [标记, 抓窗口的时刻 − 600 秒) 的那一段，写库时按读到的标记认领（两个引擎同库也不重复，同 P5）。
//   一对在后一笔（按时刻、去重键排）落进的那一段计一次，所以窗口重叠的两轮不会重复计。
// - 买卖有一边没抓到的窗口整轮跳过，标记不动；窗口够不着标记的那一段不补（只是少计）。
// - 存按天、按钱包对、按市场的计数（wallet_sync_pairs），留 30 天；卡片再按钱包对合起来。
// - 研究读数，只在管理页「合单校准」。不进钱包页、推送和任何公开接口，也不说这几个钱包是同一个人。

export const WALLET_SYNC_RULES = {
  /** 两笔相隔不超过几秒。 */
  maxGapSec: 2,
  /** 金额相差不超过大的那笔的这个比例。 */
  maxUsdDiff: 0.1,
  /** 每轮只处理成交时间早于「抓窗口的时刻 − 这么多秒」的。 */
  lagSec: 600,
  /** 表留几天。 */
  keepDays: 30,
  /** 卡片看近几天。 */
  cardDays: 7,
  /** 卡片上一对至少同步几次。 */
  minSyncs: 3,
  /** 卡片上一对至少涉及几个市场。 */
  minMarkets: 2,
  /** 卡片最多几行。 */
  cardRows: 20,
} as const;

export const WALLET_SYNC_THROUGH_KEY = "wallet_sync_through";

const DAY_SEC = 86_400;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 金额够不够近：相差不超过大的那笔的 10%。 */
export const usdClose = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.max(a, b) * WALLET_SYNC_RULES.maxUsdDiff + 1e-9;

export interface SyncHit {
  day: string;
  /** 两个钱包，小写、按字典序。 */
  walletA: string;
  walletB: string;
  conditionId: string;
  /** 两笔合计。 */
  usd: number;
}

interface Fill {
  key: string;
  wallet: string;
  asset: string;
  side: string;
  conditionId: string;
  ts: number;
  usd: number;
}

/**
 * 一段里的同步对：后一笔落在 [from, to) 里的才计。前一笔可以在段外（往前 2 秒，窗口里有就看得到）。
 * mm 是做市商钱包（小写）。
 */
export function findSyncPairs(
  trades: readonly Trade[],
  seg: { from: number; to: number },
  mm: ReadonlySet<string> = new Set(),
): SyncHit[] {
  const seen = new Set<string>();
  const byAsset = new Map<string, Fill[]>();
  for (const t of trades) {
    const k = dedupKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const wallet = t.proxyWallet.toLowerCase();
    if (mm.has(wallet)) continue;
    if (t.timestamp >= seg.to) continue;
    if (t.timestamp < seg.from - WALLET_SYNC_RULES.maxGapSec) continue;
    const usd = notionalUsd(t);
    if (!(usd > 0)) continue;
    const g = `${t.asset}|${t.side}`;
    const list = byAsset.get(g) ?? [];
    list.push({
      key: k,
      wallet,
      asset: t.asset,
      side: t.side,
      conditionId: t.conditionId.toLowerCase(),
      ts: t.timestamp,
      usd,
    });
    byAsset.set(g, list);
  }
  const out: SyncHit[] = [];
  for (const list of byAsset.values()) {
    list.sort((a, b) => a.ts - b.ts || (a.key < b.key ? -1 : 1));
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (x.ts < seg.from) continue;
      for (let j = i - 1; j >= 0; j--) {
        const y = list[j];
        if (x.ts - y.ts > WALLET_SYNC_RULES.maxGapSec) break;
        if (y.wallet === x.wallet || !usdClose(x.usd, y.usd)) continue;
        const [a, b] =
          x.wallet < y.wallet ? [x.wallet, y.wallet] : [y.wallet, x.wallet];
        out.push({
          day: utcDay(x.ts),
          walletA: a,
          walletB: b,
          conditionId: x.conditionId,
          usd: x.usd + y.usd,
        });
      }
    }
  }
  return out;
}

export interface WalletSyncInput {
  db: DB;
  trades: readonly Trade[];
  windowAtSec: number;
  effectiveSinceSec: number;
  sideFailed: boolean;
}

export interface WalletSyncRun {
  processed: { from: number; to: number } | null;
  pairs: number;
  claimedElsewhere: boolean;
}

function marketMakers(db: DB, wallets: readonly string[]): Set<string> {
  const out = new Set<string>();
  const uniq = [...new Set(wallets)];
  for (let i = 0; i < uniq.length; i += 500) {
    const chunk = uniq.slice(i, i + 500);
    const rows = db
      .prepare(
        `SELECT lower(wallet) AS w FROM wallet_stats WHERE markets_traded >= ?
           AND lower(wallet) IN (${chunk.map(() => "?").join(",")})`,
      )
      .all(MARKET_MAKER_MIN_MARKETS, ...chunk) as { w: string }[];
    for (const r of rows) out.add(r.w);
  }
  return out;
}

/**
 * 共识循环里的一轮：读标记、定段、找同步对，再在一个 BEGIN IMMEDIATE 事务里认领这一段（标记还是开头
 * 读到的才推到段尾）、累加计数、清 30 天以前的行。只读传进来的窗口，不调上游。
 */
export function runWalletSync(input: WalletSyncInput): WalletSyncRun {
  const idle = { processed: null, pairs: 0, claimedElsewhere: false };
  if (input.sideFailed) return idle;
  const { db } = input;
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(WALLET_SYNC_THROUGH_KEY) as { value: string | null } | undefined;
  const seenText = row === undefined ? undefined : row.value;
  const parsed = seenText == null ? NaN : Number(seenText);
  const through = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  const to = input.windowAtSec - WALLET_SYNC_RULES.lagSec;
  // 窗口最早一端往后 2 秒以内的成交往前看不全，从这里开始。
  const edge = input.effectiveSinceSec + WALLET_SYNC_RULES.maxGapSec;
  if (through != null && to <= through) return idle;
  const from = through == null ? edge : Math.max(through, edge);
  const seg = { from, to };
  const hits =
    from < to
      ? findSyncPairs(
          input.trades,
          seg,
          marketMakers(
            db,
            input.trades.map((t) => t.proxyWallet.toLowerCase()),
          ),
        )
      : [];
  const upsert = db.prepare(
    `INSERT INTO wallet_sync_pairs (day, wallet_a, wallet_b, condition_id, syncs, usd) VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT(day, wallet_a, wallet_b, condition_id) DO UPDATE SET syncs = syncs + 1, usd = usd + excluded.usd`,
  );
  const claimed = db
    .transaction((): boolean => {
      const c =
        seenText === undefined
          ? db
              .prepare(
                "INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING",
              )
              .run(WALLET_SYNC_THROUGH_KEY, String(to))
          : db
              .prepare(
                "UPDATE config SET value = ? WHERE key = ? AND value IS ?",
              )
              .run(String(to), WALLET_SYNC_THROUGH_KEY, seenText);
      if (c.changes === 0) return false;
      for (const h of hits)
        upsert.run(h.day, h.walletA, h.walletB, h.conditionId, h.usd);
      db.prepare("DELETE FROM wallet_sync_pairs WHERE day < ?").run(
        utcDay(to - WALLET_SYNC_RULES.keepDays * DAY_SEC),
      );
      return true;
    })
    .immediate();
  if (!claimed) return { ...idle, claimedElsewhere: true };
  return {
    processed: from < to ? seg : null,
    pairs: hits.length,
    claimedElsewhere: false,
  };
}

export interface WalletSyncPairRow {
  walletA: string;
  walletB: string;
  syncs: number;
  markets: number;
  usd: number;
  /** 两个钱包在不在聪明钱池里（只是标记，不下结论）。 */
  smartA: boolean;
  smartB: boolean;
}

export interface WalletSyncCard {
  /** 读的第一天（UTC 日，含）。 */
  sinceDay: string;
  /** 处理到哪里（unix 秒）；还没跑过是 null。 */
  through: number | null;
  /** 窗口里全部同步对（不论次数）的对数、同步次数。 */
  pairs: number;
  syncs: number;
  /** 达到卡片门槛（≥ 3 次、≥ 2 个市场）的对数。 */
  shown: number;
  rows: WalletSyncPairRow[];
  capped: boolean;
  rules: typeof WALLET_SYNC_RULES;
}

/** 管理页「合单校准」的多钱包同步卡片：近 7 个 UTC 日（含今天）。 */
export function loadWalletSyncCard(db: DB, nowSec: number): WalletSyncCard {
  const sinceDay = utcDay(nowSec - (WALLET_SYNC_RULES.cardDays - 1) * DAY_SEC);
  const all = db
    .prepare(
      `SELECT wallet_a AS walletA, wallet_b AS walletB, SUM(syncs) AS syncs,
              COUNT(DISTINCT condition_id) AS markets, SUM(usd) AS usd
         FROM wallet_sync_pairs WHERE day >= ?
        GROUP BY wallet_a, wallet_b
        ORDER BY syncs DESC, usd DESC, wallet_a, wallet_b`,
    )
    .all(sinceDay) as Omit<WalletSyncPairRow, "smartA" | "smartB">[];
  const hit = all.filter(
    (r) =>
      r.syncs >= WALLET_SYNC_RULES.minSyncs &&
      r.markets >= WALLET_SYNC_RULES.minMarkets,
  );
  const shownRows = hit.slice(0, WALLET_SYNC_RULES.cardRows);
  const pool = new Set(
    (
      db.prepare("SELECT lower(address) AS a FROM smart_wallets").all() as {
        a: string;
      }[]
    ).map((r) => r.a),
  );
  const t = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(WALLET_SYNC_THROUGH_KEY) as { value: string | null } | undefined;
  const through =
    t?.value != null && Number(t.value) > 0 ? Number(t.value) : null;
  return {
    sinceDay,
    through,
    pairs: all.length,
    syncs: all.reduce((s, r) => s + r.syncs, 0),
    shown: hit.length,
    rows: shownRows.map((r) => ({
      ...r,
      smartA: pool.has(r.walletA),
      smartB: pool.has(r.walletB),
    })),
    capped: hit.length > WALLET_SYNC_RULES.cardRows,
    rules: WALLET_SYNC_RULES,
  };
}
