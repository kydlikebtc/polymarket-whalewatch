import { scoreBand, type ScoreBand } from "./cardPublicView";
import type { DB } from "./db";
import { FRESH_DAYS } from "./holdingsRules";
import { getEntityPublic, readEntityClusters } from "./sameEntity";
import { FOLLOW_VERDICTS, type FollowVerdict } from "./walletFollow";
import { MARKET_MAKER_MIN_MARKETS } from "./walletStats";

// 批量钱包情报(Y31,T24;docs/plans/2026-12-17-y-series-phase3.md「T24 钱包情报接口」)。
//
// POST /api/wallets/intel 的读层:一次最多 100 个地址,只读本地库 —— wallet_stats、聪明钱池
// (smart_wallets)、几张标签来源表、跟单结论(wallet_follow_scores)、首次出现时间(wallet_age)。
// 一个地址在这些表里都没有就是 { address, known: false },不去上游补:批量接口要是每个地址都
// 打一次上游,100 个地址就是 100 次,订阅方多了上游配额先没。
//
// 聪明钱池的评分只给分档(scoreBand),和其他对外读数一样不漏原始分数。
//
// 「疑似同一人」跟着站内开关 same_entity_public:关着时这个字段整个不出现(不是 null),开着时
// 不在任何组里的钱包给 null。

/** 一次最多几个地址(去重后计)。 */
export const WALLET_INTEL_MAX = 100;

/** 没有套餐的 key 和 env 令牌的预算:每分钟按地址数计(有套餐的 key 扣套餐总桶)。 */
export const WALLET_INTEL_LIMITS = { perIp: 600, global: 6000 };

/** 钱包的标签(开放集;将来会多,不认识的请忽略)。 */
export type WalletIntelLabel =
  | "smart_money"
  | "whitelist"
  | "official_board"
  | "big_winner"
  | "winner_lead"
  | "fresh_wallet"
  | "market_maker";

/** 钱包的成绩(本站定时从 Polymarket 读来存下的,不是这次请求现取的)。 */
export interface WalletIntelStats {
  /** 已实现盈亏(美元,Polymarket 主页口径,手续费前);null = 没读到。 */
  pnl: number | null;
  /** 全口径盈亏(美元,含返佣、奖励、收益);null = 没读到。 */
  economicPnl: number | null;
  /** 近 7 天盈亏变化(美元);null = 没读到或历史不够。 */
  pnl7d: number | null;
  /** 近 30 天盈亏变化(美元);null = 没读到或历史不够。 */
  pnl30d: number | null;
  /** 已结算市场里赚钱的比例(0–1);null = 没有已结算的市场。 */
  winRate: number | null;
  /** 已实现盈亏 ÷ 投入(比例,0.1 = 10%);null = 没读到。 */
  roi: number | null;
  /** 已结算的市场数。 */
  settledMarkets: number | null;
  /** 交易过的市场数;≥ 1,000 会打上 market_maker 标签。 */
  marketsTraded: number | null;
  /** 这组数字是什么时候读的(Unix 秒)。 */
  fetchedAt: number | null;
}

/** 本站聪明钱池里的位置。 */
export interface WalletIntelSmartMoney {
  /** 在不在聪明钱池里(本站按已实现盈亏、胜率、稳定性挑的那一批)。 */
  inPool: boolean;
  /** 运营者手动加进白名单的。 */
  whitelist: boolean;
  /** 池里评分的分档(high ≥ 80 / mid ≥ 60 / low,开放集;原始分数不对外);不在池里是 null。 */
  scoreBand: ScoreBand | null;
}

/** 跟单结论:按这个钱包近 90 天的提醒,晚 5 分钟(或推送那一刻)跟进去还赚不赚。 */
export interface WalletIntelFollow {
  /** followable 跟得上 / runsAway 跑得快 / unprofitable 跟了不赚钱 / thin 样本不够。开放集。 */
  verdict: FollowVerdict;
  /** 这条结论是什么时候算的(Unix 秒;引擎每 6 小时重算)。 */
  computedAt: number;
}

/** 疑似同一人:和这个钱包被认成同一个人在操作的其他钱包。 */
export interface WalletIntelEntity {
  /** 同一组的其他钱包(小写,不含自己)。 */
  wallets: string[];
  /** true = 有链上资金往来的证据;false = 只是动作时间高度同步。 */
  strong: boolean;
}

/** 本站认识的钱包。 */
export interface WalletIntelKnown {
  address: string;
  known: true;
  /** 没读过成绩是 null。 */
  stats: WalletIntelStats | null;
  smartMoney: WalletIntelSmartMoney;
  labels: WalletIntelLabel[];
  /** 近 90 天没有进任何一档的提醒是 null。 */
  follow: WalletIntelFollow | null;
  /** 第一次在 Polymarket 上有活动的时刻(Unix 秒);没查过是 null。 */
  firstActivityAt: number | null;
  /**
   * 疑似同一人。站点没公开这项时整个字段不出现;公开时不在任何组里是 null。
   */
  sameEntity?: WalletIntelEntity | null;
}

/** 本站不认识的钱包(本地库里什么都没有;不去上游补)。 */
export interface WalletIntelUnknown {
  address: string;
  known: false;
}

export type WalletIntelWallet = WalletIntelKnown | WalletIntelUnknown;

/** 请求体的问题:哪一个地址不对,或者个数不对。 */
export type WalletIntelParse =
  | { ok: true; addresses: string[] }
  | { ok: false; error: string };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** 解析请求体:{ addresses: string[] },去重(按小写)后 1–100 个;有一个格式不对整批 400。 */
export function parseWalletIntelBody(body: unknown): WalletIntelParse {
  const raw =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { addresses?: unknown }).addresses
      : undefined;
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      error: 'body must be JSON like { "addresses": ["0x…"] }',
    };
  }
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    if (typeof a !== "string" || !ADDRESS.test(a)) {
      return {
        ok: false,
        error: `addresses[${i}] is not a wallet address (0x + 40 hex): ${JSON.stringify(a)?.slice(0, 80) ?? String(a)}`,
      };
    }
  }
  const addresses = [...new Set(raw.map((a: string) => a.toLowerCase()))];
  if (addresses.length === 0) {
    return { ok: false, error: "addresses is empty" };
  }
  if (addresses.length > WALLET_INTEL_MAX) {
    return {
      ok: false,
      error: `at most ${WALLET_INTEL_MAX} distinct addresses per call (got ${addresses.length})`,
    };
  }
  return { ok: true, addresses };
}

function lookup<T extends { wallet: string }>(
  db: DB,
  sql: (marks: string) => string,
  wallets: string[],
): Map<string, T> {
  const marks = wallets.map(() => "?").join(",");
  const rows = db.prepare(sql(marks)).all(...wallets) as T[];
  return new Map(rows.map((r) => [r.wallet.toLowerCase(), r]));
}

type StatsRow = {
  wallet: string;
  realized_pnl: number | null;
  economic_pnl: number | null;
  pnl_7d: number | null;
  pnl_30d: number | null;
  win_rate: number | null;
  roi: number | null;
  settled_count: number | null;
  markets_traded: number | null;
  fetched_at: number | null;
};

/**
 * 一批地址的情报(按传入顺序)。addresses 要先过 parseWalletIntelBody(小写、去重)。
 * entityPublic 不给就读站内开关。
 */
export function readWalletIntel(
  db: DB,
  addresses: string[],
  nowSec: number,
  entityPublic: boolean = getEntityPublic(db),
): WalletIntelWallet[] {
  if (addresses.length === 0) return [];
  const stats = lookup<StatsRow>(
    db,
    (m) =>
      `SELECT wallet, realized_pnl, economic_pnl, pnl_7d, pnl_30d, win_rate, roi, settled_count,
              markets_traded, fetched_at
         FROM wallet_stats WHERE wallet IN (${m})`,
    addresses,
  );
  // smart_wallets 的地址历史上有大小写混写的行:按小写比(与发现页同一口径)。
  const pool = lookup<{
    wallet: string;
    score: number | null;
    is_whitelist: number;
  }>(
    db,
    (m) =>
      `SELECT address AS wallet, score, is_whitelist FROM smart_wallets WHERE lower(address) IN (${m})`,
    addresses,
  );
  const board = lookup<{ wallet: string }>(
    db,
    (m) =>
      `SELECT DISTINCT lower(wallet) AS wallet FROM official_board WHERE lower(wallet) IN (${m})`,
    addresses,
  );
  const wins = lookup<{ wallet: string }>(
    db,
    (m) =>
      `SELECT DISTINCT lower(wallet) AS wallet FROM big_win_sightings WHERE lower(wallet) IN (${m})`,
    addresses,
  );
  const leads = lookup<{ wallet: string }>(
    db,
    (m) =>
      `SELECT lower(wallet) AS wallet FROM winner_leads WHERE lower(wallet) IN (${m})`,
    addresses,
  );
  const ages = lookup<{ wallet: string; first_ts: number | null }>(
    db,
    (m) => `SELECT wallet, first_ts FROM wallet_age WHERE wallet IN (${m})`,
    addresses,
  );
  const follows = lookup<{
    wallet: string;
    verdict: string;
    computed_at: number;
  }>(
    db,
    (m) =>
      `SELECT wallet, verdict, computed_at FROM wallet_follow_scores WHERE wallet IN (${m})`,
    addresses,
  );
  const entityOf = new Map<string, { wallets: string[]; strong: boolean }>();
  if (entityPublic) {
    const want = new Set(addresses);
    for (const c of readEntityClusters(db, nowSec).clusters) {
      for (const w of c.wallets) {
        if (want.has(w)) entityOf.set(w, c);
      }
    }
  }

  return addresses.map((address): WalletIntelWallet => {
    const s = stats.get(address);
    const p = pool.get(address);
    const age = ages.get(address);
    const firstActivityAt = age?.first_ts ?? null;
    const f = follows.get(address);
    const labels: WalletIntelLabel[] = [];
    if (p) labels.push("smart_money");
    if (p?.is_whitelist) labels.push("whitelist");
    if (board.has(address)) labels.push("official_board");
    if (wins.has(address)) labels.push("big_winner");
    if (leads.has(address)) labels.push("winner_lead");
    if (
      firstActivityAt != null &&
      nowSec - firstActivityAt < FRESH_DAYS * 86_400
    ) {
      labels.push("fresh_wallet");
    }
    if (
      s?.markets_traded != null &&
      s.markets_traded >= MARKET_MAKER_MIN_MARKETS
    )
      labels.push("market_maker");
    const known =
      s != null ||
      p != null ||
      labels.length > 0 ||
      f != null ||
      firstActivityAt != null;
    if (!known) return { address, known: false };
    const out: WalletIntelKnown = {
      address,
      known: true,
      stats: s
        ? {
            pnl: s.realized_pnl,
            economicPnl: s.economic_pnl,
            pnl7d: s.pnl_7d,
            pnl30d: s.pnl_30d,
            winRate: s.win_rate,
            roi: s.roi,
            settledMarkets: s.settled_count,
            marketsTraded: s.markets_traded,
            fetchedAt: s.fetched_at,
          }
        : null,
      smartMoney: {
        inPool: p != null,
        whitelist: Boolean(p?.is_whitelist),
        scoreBand: scoreBand(p?.score),
      },
      labels,
      follow: f
        ? {
            verdict: (FOLLOW_VERDICTS as readonly string[]).includes(f.verdict)
              ? (f.verdict as FollowVerdict)
              : "thin",
            computedAt: f.computed_at,
          }
        : null,
      firstActivityAt,
    };
    if (entityPublic) {
      const c = entityOf.get(address);
      out.sameEntity = c
        ? {
            wallets: c.wallets.filter((w) => w !== address),
            strong: c.strong,
          }
        : null;
    }
    return out;
  });
}
