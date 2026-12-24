import type { DB } from "./db";
import {
  buildChannelScorecard,
  type ChannelScorecard,
} from "./channelScorecard";
import { ADMIT_EVIDENCE_WINDOW_SEC } from "./admission";
import { getWalletTagsBatch, type WalletTag } from "./walletTags";
import { buildPoolStyles } from "./walletFingerprint";
import { buildWalletLeague, type WalletLeague } from "./walletLeague";

// Read-model for the /discovery dashboard: the candidate funnel (evidence →
// recurrence → verdict) plus the discovery program's output (pool members
// whose source is a discovery channel or a category board). Pure SQLite
// reads — one pass over each table, aggregation in JS. Every row carries its
// derived tags (lib/walletTags) and its full in-window evidence detail, so
// the page can filter by tag; the evidence detail ships separately
// (splitEvidence) and is fetched when a row is opened or a search needs it.

export interface DiscoveryEvidenceDetail {
  channel: string;
  conditionId: string;
  ts: number;
  usd: number;
  price: number;
  note: string;
  // Full market context (null on rows written before these columns existed —
  // the UI then falls back to the note's truncated title).
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  outcome: string | null;
}

export interface DiscoveryChannelStat {
  channel: string;
  markets: number; // distinct markets with evidence in the window
}

export interface DiscoveryCandidateRow {
  address: string;
  channels: DiscoveryChannelStat[];
  totalMarkets: number; // sum across channels (a market seen by two channels counts twice — two signatures beat one)
  lastTs: number;
  latestNote: string;
  // Pool members never appear here (they live in `members`), so the funnel
  // statuses are just "still watching" vs "permanently disqualified".
  status: "candidate" | "bot";
  tags: WalletTag[];
  evidence: DiscoveryEvidenceDetail[]; // newest first, capped
}

export interface DiscoveryMemberRow {
  address: string;
  source: string | null; // null = pre-attribution legacy row
  isWhitelist: boolean;
  score: number | null;
  winRate: number | null;
  netPnl: number | null;
  // 全口径盈亏(wallet_stats.economic_pnl:扣了手续费,算上返佣和奖励),和评分
  // 并排显示,只展示;评分用的是左边的 netPnl。null = 还不知道(没有战绩缓存,
  // 或缓存早于这一列,下次刷新补上)。
  economicPnl: number | null;
  updatedAt: number | null;
  tags: WalletTag[];
  // 交易风格(2026-08-28 八件套):lib/walletFingerprint 的 ASCII 标签键,
  // 译名在页面侧逐键写死(scorecardLabel 先例)。样本不足 = 空数组。
  styleTags: string[];
  // Upstream funnel evidence carried onto the pool row: a member that ALSO
  // left channel evidence (before joining, or a global-board member the
  // firehose observed) shows its ch:* history here. Newest first, capped.
  evidence: DiscoveryEvidenceDetail[];
}

export interface DiscoveryView {
  candidates: DiscoveryCandidateRow[];
  // The WHOLE whitelist pool (global boards + category specialists +
  // discovered graduates) — the funnel's terminal stage, shown in full.
  members: DiscoveryMemberRow[];
  /** 渠道效果记分卡(2026-08-28,additive):每渠道的向前告警战绩。 */
  scorecard: ChannelScorecard;
  /** 名人堂/反指(2026-08-28 八件套)。与记分卡各扫一遍台账(毫秒级,不共享)。 */
  league: WalletLeague;
  counts: {
    evidenceRows: number;
    candidateWallets: number;
    poolTotal: number;
    poolGlobal: number; // source = leaderboard (or legacy null)
    poolDiscovery: number; // source = category:* / discovered:*
  };
}

const CANDIDATE_ROW_CAP = 200;
const EVIDENCE_DETAIL_CAP = 30;
const MARKET_MAKER_MIN_MARKETS = 1000; // mirrors lib/walletStats

/**
 * 三样要把全部告警扫一遍的读数:渠道记分卡、名人堂、交易风格。线上十几万行告警时一共要三四秒,而且
 * 是同步的,这几秒里别的请求都在等;它们几个小时才变一点,所以接口单独缓存(app/api/discovery)。
 */
export interface DiscoverySlowParts {
  scorecard: ChannelScorecard;
  league: WalletLeague;
  poolStyles: ReturnType<typeof buildPoolStyles>;
}

/** 三样都空着:只要名单和计数的(Discord 的 /smart)不必扫全部告警;接口报错时也回这个。 */
export const NO_SLOW_PARTS: DiscoverySlowParts = {
  scorecard: {
    groups: [],
    mmSplit: [],
    disclosures: {
      gradedAlerts: 0,
      rows: 0,
      feeUnknownDropped: 0,
      malformedDropped: 0,
      orphanRows: 0,
    },
    groupCount: 0,
  },
  league: {
    hall: [],
    fade: [],
    testedWallets: 0,
    disclosures: {
      gradedAlerts: 0,
      rows: 0,
      feeUnknownDropped: 0,
      malformedDropped: 0,
    },
  },
  poolStyles: new Map(),
};

export function readDiscoverySlowParts(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
): DiscoverySlowParts {
  // 风格表一趟算好(失败降级空表 —— 风格是装饰,不许拖垮发现页)。
  let poolStyles: DiscoverySlowParts["poolStyles"] = new Map();
  try {
    poolStyles = buildPoolStyles(db, { nowSec });
  } catch (e) {
    console.warn("[discoveryView] poolStyles 现算失败,降级空表:", e);
  }
  return {
    scorecard: buildChannelScorecard(db),
    league: buildWalletLeague(db),
    poolStyles,
  };
}

/** 每个钱包的证据明细(地址 → 新的在前)。只有展开一行或者搜索时才用得到,单独一个接口给。 */
export type DiscoveryEvidence = Record<string, DiscoveryEvidenceDetail[]>;

export type DiscoveryRows = Omit<DiscoveryView, "candidates" | "members"> & {
  candidates: Omit<DiscoveryCandidateRow, "evidence">[];
  members: Omit<DiscoveryMemberRow, "evidence">[];
};

/** 把证据明细从行里拆出来:行先发,明细(占了大半)按需再取。 */
export function splitEvidence(view: DiscoveryView): {
  rows: DiscoveryRows;
  evidence: DiscoveryEvidence;
} {
  const evidence: DiscoveryEvidence = {};
  const strip = <
    T extends { address: string; evidence: DiscoveryEvidenceDetail[] },
  >(
    row: T,
  ): Omit<T, "evidence"> => {
    const { evidence: details, ...rest } = row;
    if (details.length > 0) evidence[row.address] = details;
    return rest;
  };
  return {
    rows: {
      ...view,
      candidates: view.candidates.map(strip),
      members: view.members.map(strip),
    },
    evidence,
  };
}

export function buildDiscoveryView(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  slow: DiscoverySlowParts = readDiscoverySlowParts(db, nowSec),
): DiscoveryView {
  // Window keyed on evidence_ts (behavior freshness, refreshed on
  // re-observation) — the same basis the admission gate uses.
  const evidence = db
    .prepare(
      `SELECT address, channel, condition_id, evidence_ts, usd, price, note,
              title, slug, event_slug, outcome
         FROM wallet_candidates
        WHERE evidence_ts >= ?`,
    )
    .all(nowSec - ADMIT_EVIDENCE_WINDOW_SEC) as {
    address: string;
    channel: string;
    condition_id: string;
    evidence_ts: number;
    usd: number | null;
    price: number | null;
    note: string | null;
    title: string | null;
    slug: string | null;
    event_slug: string | null;
    outcome: string | null;
  }[];

  type Agg = {
    perChannel: Map<string, Set<string>>;
    lastTs: number;
    latestNote: string;
    details: DiscoveryEvidenceDetail[];
  };
  const byWallet = new Map<string, Agg>();
  for (const r of evidence) {
    let agg = byWallet.get(r.address);
    if (!agg) {
      agg = { perChannel: new Map(), lastTs: 0, latestNote: "", details: [] };
      byWallet.set(r.address, agg);
    }
    let set = agg.perChannel.get(r.channel);
    if (!set) {
      set = new Set();
      agg.perChannel.set(r.channel, set);
    }
    set.add(r.condition_id);
    if (r.evidence_ts >= agg.lastTs) {
      agg.lastTs = r.evidence_ts;
      agg.latestNote = r.note ?? "";
    }
    agg.details.push({
      channel: r.channel,
      conditionId: r.condition_id,
      ts: r.evidence_ts,
      usd: r.usd ?? 0,
      price: r.price ?? 0,
      note: r.note ?? "",
      title: r.title,
      slug: r.slug,
      eventSlug: r.event_slug,
      outcome: r.outcome,
    });
  }
  const detailsOf = (address: string): DiscoveryEvidenceDetail[] =>
    (byWallet.get(address)?.details ?? [])
      .slice()
      .sort((a, b) => b.ts - a.ts)
      .slice(0, EVIDENCE_DETAIL_CAP);

  const poolSource = new Map(
    (
      db
        .prepare(
          `SELECT sw.address, sw.source, sw.is_whitelist, sw.score, sw.win_rate,
                  sw.realized_pnl, sw.updated_at, ws.economic_pnl
           FROM smart_wallets sw
           LEFT JOIN wallet_stats ws ON ws.wallet = lower(sw.address)`,
        )
        .all() as {
        address: string;
        source: string | null;
        is_whitelist: number;
        score: number | null;
        win_rate: number | null;
        realized_pnl: number | null;
        updated_at: number | null;
        economic_pnl: number | null;
      }[]
    ).map((r) => [r.address.toLowerCase(), r]),
  );
  const bots = new Set(
    (
      db
        .prepare("SELECT wallet FROM wallet_stats WHERE markets_traded >= ?")
        .all(MARKET_MAKER_MIN_MARKETS) as { wallet: string }[]
    ).map((r) => r.wallet.toLowerCase()),
  );

  // The candidate funnel lists NON-POOL wallets only: evidence rows exist for
  // pool members too (splitter/early-winner double as behavior tags), but a
  // member's place is the pool tab — its evidence rides along there. Without
  // this filter every whitelist whale's split-buy would flood the funnel.
  const candidates: DiscoveryCandidateRow[] = [...byWallet.entries()]
    .filter(([address]) => !poolSource.has(address))
    .map(([address, agg]) => {
      const channels = [...agg.perChannel.entries()]
        .map(([channel, set]) => ({ channel, markets: set.size }))
        .sort((a, b) => b.markets - a.markets);
      const totalMarkets = channels.reduce((s, c) => s + c.markets, 0);
      return {
        address,
        channels,
        totalMarkets,
        lastTs: agg.lastTs,
        latestNote: agg.latestNote,
        status: (bots.has(address)
          ? "bot"
          : "candidate") as DiscoveryCandidateRow["status"],
        tags: [] as WalletTag[], // filled below in one batch
        evidence: detailsOf(address),
      };
    })
    .sort((a, b) => b.totalMarkets - a.totalMarkets || b.lastTs - a.lastTs)
    .slice(0, CANDIDATE_ROW_CAP);

  // The funnel's terminal stage in FULL: every pool member, whichever door it
  // came through. Discovery-program output (category/discovered) sorts first
  // within equal scores? No — one honest ordering: score desc, ties by
  // freshest confirmation. Upstream channel evidence (ch:* tags + detail
  // rows) rides along on each member row.
  const isDiscovery = (source: string | null) =>
    source != null &&
    (source.startsWith("discovered:") || source.startsWith("category:"));
  const members: DiscoveryMemberRow[] = [...poolSource.values()]
    .map((r) => {
      const address = r.address.toLowerCase();
      return {
        address,
        source: r.source,
        isWhitelist: !!r.is_whitelist,
        score: r.score,
        winRate: r.win_rate,
        netPnl: r.realized_pnl,
        economicPnl: r.economic_pnl,
        updatedAt: r.updated_at,
        tags: [] as WalletTag[],
        styleTags: slow.poolStyles.get(address)?.tags ?? [],
        evidence: detailsOf(address),
      };
    })
    .sort(
      (a, b) =>
        (b.score ?? -1) - (a.score ?? -1) ||
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    );
  const poolDiscovery = members.filter((m) => isDiscovery(m.source)).length;

  // One batch tag derivation over every surfaced wallet.
  const tagged = getWalletTagsBatch(
    db,
    [...candidates.map((c) => c.address), ...members.map((m) => m.address)],
    nowSec,
  );
  for (const c of candidates) c.tags = tagged.get(c.address) ?? [];
  for (const m of members) m.tags = tagged.get(m.address) ?? [];

  return {
    candidates,
    members,
    scorecard: slow.scorecard,
    league: slow.league,
    counts: {
      evidenceRows: evidence.length,
      // Funnel semantics: wallets under observation OUTSIDE the pool. Pool
      // members with evidence are counted in poolTotal, not here.
      candidateWallets: [...byWallet.keys()].filter((a) => !poolSource.has(a))
        .length,
      poolTotal: members.length,
      poolGlobal: members.length - poolDiscovery,
      poolDiscovery,
    },
  };
}
