import type { PoolStatus, WalletLocal, WinnersView } from "./bigWinners";
import { scoreBand, type ScoreBand } from "./cardPublicView";
import type {
  ComboFillView,
  ComboLeg,
  ComboMarketView,
  ComboRun,
  ComboSummary,
} from "./comboFills";
import type { ComboRecord, ComboRecordProduct } from "./comboRecord";
import type { EventAlert, EventView } from "./eventView";
import type { HoldersResult } from "./holdersService";
import type { MoveKind, SettleFilter } from "./holdingsRules";
import type {
  HoldingSettlement,
  SettlementOverview,
} from "./holdingsSettlement";
import type { HolderView } from "./marketHolders";
import type {
  MarketPretrade,
  PretradeDepth,
  PretradeMissing,
  PretradeSmartMoney,
  PretradeTopHolders,
  PretradeUnderwater,
  PretradeWhaleFlow,
  PretradeYield,
} from "./marketPretrade";
import type { FeedKind } from "./overviewRules";
import type { OrderFillRow, OrderQuoteRow, OrderStateRow } from "./orders/api";
import type {
  OrderChainFigures,
  OrderEventKind,
  OrderFigures,
  OrderMarket,
} from "./orders/object";
import type { MoveSummary, MoveTally, MoveView } from "./positionMoves";
import type { OiHistory } from "./oiHistory";
import type { PartnerLinks } from "./partners";
import type { OiTrendSummary } from "./oiTrend";
import type { MarketReplayBody } from "./replayService";
import type { ResolutionState } from "./resolutions";
import type { HoldingMarket, SideWallet, SnapshotRun } from "./smartPositions";
import type { WalletPnlResult } from "./walletPnlService";
import type { FeedItem } from "./whaleFeed";
import type { WinnerBacktrack } from "./winnerBacktrack";
import type { LeadsSummary } from "./winnerLeads";

// 对外契约(docs/api-access.md)2026-11-03 批次的投影层:站内路由的数据 → 对外
// 端点的响应。与 lib/cardPublicView 同一个角色,两条纪律:
//
//   1. **逐字段白名单,不 spread。** 站内类型会随页面需要长字段;spread 一下,
//      页面加的每个字段都悄悄成了对外承诺(「字段只增不改」意味着一旦发出去就
//      收不回)。这里每个对外字段都是被点名的,站内多长一个字段,对外面不变 ——
//      contractViews.test.ts 按键集钉着,加字段要先改测试和文档。
//   2. **原始评分换分档。** 理由与市场深度卡相同:raw score 是内部模型输出,会随
//      模型迭代漂移,写进契约等于承诺它的语义永不变(lib/cardPublicView 文件头)。
//      winRate 照给:实测统计,不是模型输出。
//
// 本文件只放纯函数,不读库、不打网络;路由负责取数,这里只负责「给出去什么」。

/** 非信号读物的统一免责声明(信号类仍用 SIGNAL_DISCLAIMER)。 */
export const VIEW_NOTICE = "研究用途读物 · 不是信号 · 非投资建议 · 只读非托管";

// ---------------------------------------------------------------- 钱包读数

/**
 * 本站对一个钱包的读数,三张榜(持仓榜、组合单雷达、大赢家)共用一个形状。
 * poolStatus 是**开放集**:今天四个值,将来漏斗多一道门就可能多一个值 —— 未知值
 * 请按 "none" 处理,别用封闭枚举拒收(与 §10 `event` 同一条纪律)。
 */
export interface WalletReading {
  poolStatus: PoolStatus;
  scoreBand: ScoreBand | null;
  winRate: number | null;
  isMarketMaker: boolean;
}

export function toWalletReading(
  local: WalletLocal | null | undefined,
): WalletReading {
  if (!local) {
    return {
      poolStatus: "none",
      scoreBand: null,
      winRate: null,
      isMarketMaker: false,
    };
  }
  return {
    poolStatus: local.status,
    scoreBand: scoreBand(local.score),
    winRate: local.winRate,
    isMarketMaker: local.isMarketMaker,
  };
}

const readingOf = (locals: Map<string, WalletLocal>, wallet: string) =>
  toWalletReading(locals.get(wallet.toLowerCase()));

// ---------------------------------------------------------------- 持仓榜

export interface HoldingsBoardWallet {
  wallet: string;
  name: string | null;
  valueUsd: number;
  costUsd: number;
  shares: number;
  avgPrice: number | null;
  unrealizedUsd: number;
  firstEntryAt: number | null;
  lastEventAt: number | null;
  otherSideUsd: number | null;
  reading: WalletReading;
}

export interface HoldingsBoardSide {
  outcomeIndex: 0 | 1;
  outcome: string;
  walletCount: number;
  valueUsd: number;
  costUsd: number;
  shares: number;
  avgPrice: number | null;
  curPrice: number | null;
  unrealizedUsd: number;
  firstEntryMin: number | null;
  firstEntryMax: number | null;
  entryComplete: boolean;
  topShare: number;
  wallets: HoldingsBoardWallet[];
}

export interface HoldingsBoardMarket {
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  endDate: string | null;
  sides: HoldingsBoardSide[];
  hedged: { wallet: string; name: string | null; valueUsd: [number, number] }[];
  /**
   * UMA 结算进度(2026-11-04):只有持仓榜前 settlement.topMarkets 个市场有,且引擎
   * 查到过;其余 null。
   */
  settlement: HoldingsBoardSettlement | null;
}

function toBoardWallet(
  w: SideWallet,
  locals: Map<string, WalletLocal>,
): HoldingsBoardWallet {
  return {
    wallet: w.wallet,
    name: w.name,
    valueUsd: w.valueUsd,
    costUsd: w.costUsd,
    shares: w.size,
    avgPrice: w.avgPrice,
    unrealizedUsd: w.unrealizedUsd,
    firstEntryAt: w.firstEntryAt,
    lastEventAt: w.lastEventAt,
    otherSideUsd: w.otherSideUsd,
    reading: readingOf(locals, w.wallet),
  };
}

/** 一个市场 → 对外形状。每边钱包截到 walletsPerSide 个,walletCount 仍是全部。 */
export function toHoldingsBoardMarket(
  m: HoldingMarket,
  locals: Map<string, WalletLocal>,
  walletsPerSide: number,
  settlement: HoldingSettlement | null = null,
): HoldingsBoardMarket {
  return {
    conditionId: m.conditionId,
    title: m.title,
    slug: m.slug,
    eventSlug: m.eventSlug,
    endDate: m.endDate,
    sides: m.sides.map((s) => ({
      outcomeIndex: s.outcomeIndex,
      outcome: s.outcome,
      walletCount: s.walletCount,
      valueUsd: s.valueUsd,
      costUsd: s.costUsd,
      shares: s.size,
      avgPrice: s.avgPrice,
      curPrice: s.curPrice,
      unrealizedUsd: s.unrealizedUsd,
      firstEntryMin: s.firstEntryMin,
      firstEntryMax: s.firstEntryMax,
      entryComplete: s.entryComplete,
      topShare: s.topShare,
      wallets: s.wallets
        .slice(0, walletsPerSide)
        .map((w) => toBoardWallet(w, locals)),
    })),
    hedged: m.hedged.map((h) => ({
      wallet: h.wallet,
      name: h.name,
      valueUsd: [h.valueUsd[0], h.valueUsd[1]],
    })),
    settlement: settlement ? toHoldingsBoardSettlement(settlement) : null,
  };
}

/**
 * 持仓榜前列一个市场的 UMA 结算进度(2026-11-04,引擎每 10 分钟查好存在本地的,
 * 读它零上游)。与市场卡 resolution(§19)同一套字段,多两个本站的时刻。phase 是
 * **开放集**:今天 pending / proposed / challenged / disputed / resolved / unknown /
 * missing(上游没有这个市场的结算记录),未知值请当 unknown。
 */
export interface HoldingsBoardSettlement {
  phase: string;
  /** 上游原样 status(小写,开放集);missing 时 null。 */
  status: string | null;
  verdict: ResolutionVerdict | null;
  contested: boolean;
  extendedReview: boolean;
  expectedAt: number | null;
  updatedAt: number | null;
  resolvedAt: number | null;
  wasArbitrated: boolean | null;
  /** 本站第一次看到这个状态(阶段、提议、是否被质疑过)的那一轮。 */
  phaseSince: number;
  checkedAt: number;
}

export function toHoldingsBoardSettlement(
  s: HoldingSettlement,
): HoldingsBoardSettlement {
  let verdict: ResolutionVerdict | null = null;
  if (s.verdict?.kind === "outcome") {
    verdict = {
      kind: "outcome",
      index: s.verdict.index,
      outcome: s.verdictOutcome,
    };
  } else if (s.verdict?.kind === "split") {
    verdict = { kind: "split" };
  }
  return {
    phase: s.phase,
    status: s.status,
    verdict,
    contested: s.contested,
    extendedReview: s.extendedReview,
    expectedAt: s.expectedAt,
    updatedAt: s.updatedAt,
    resolvedAt: s.resolvedAt,
    wasArbitrated: s.wasArbitrated,
    phaseSince: s.phaseSince,
    checkedAt: s.checkedAt,
  };
}

/** 持仓榜响应顶上的结算进度总览;filter 回显请求里的 settlement 参数。 */
export interface HoldingsBoardSettlementOverview {
  filter: SettleFilter;
  checkedAt: number | null;
  stale: boolean;
  topMarkets: number;
  everyMin: number;
  quietEveryMin: number;
  staleAfterMin: number;
  /** 前 topMarkets 个市场里各阶段的个数;unchecked = 还没查到过。键集是开放集。 */
  counts: Record<string, number>;
}

export function toHoldingsBoardSettlementOverview(
  o: SettlementOverview,
  filter: SettleFilter,
  rules: { everyMin: number; quietEveryMin: number; staleAfterMin: number },
): HoldingsBoardSettlementOverview {
  const c = o.counts;
  return {
    filter,
    checkedAt: o.checkedAt,
    stale: o.stale,
    topMarkets: o.topMarkets,
    everyMin: rules.everyMin,
    quietEveryMin: rules.quietEveryMin,
    staleAfterMin: rules.staleAfterMin,
    counts: {
      pending: c.pending,
      proposed: c.proposed,
      challenged: c.challenged,
      disputed: c.disputed,
      resolved: c.resolved,
      unknown: c.unknown,
      missing: c.missing,
      unchecked: c.unchecked,
    },
  };
}

export interface HoldingsBoardRun {
  finishedAt: number;
  pool: number;
  skippedMm: number;
  ok: number;
  failed: number;
  truncated: number;
}

export function toHoldingsBoardRun(
  run: SnapshotRun | null,
): HoldingsBoardRun | null {
  if (!run) return null;
  return {
    finishedAt: run.finishedAt,
    pool: run.pool,
    skippedMm: run.skippedMm,
    ok: run.ok,
    failed: run.failed,
    truncated: run.truncated,
  };
}

// ---------------------------------------------------------------- 持仓变动流

/**
 * 一笔持仓变动(每小时快照和那个钱包上一份持仓比出来的)。kind 是**开放集**:今天
 * open / add / reduce / exit 四个值,未知值请跳过。key 是这一笔的稳定标识(快照
 * 时刻 + 钱包 + 市场 + 哪一边),拿来去重,别解析它。
 */
export interface HoldingsMove {
  key: string;
  ts: number;
  prevTs: number;
  kind: MoveKind;
  wallet: string;
  name: string | null;
  conditionId: string;
  outcomeIndex: 0 | 1;
  outcome: string;
  title: string;
  slug: string;
  eventSlug: string;
  endDate: string | null;
  sharesBefore: number;
  sharesAfter: number;
  costBefore: number;
  costAfter: number;
  price: number | null;
  usd: number;
  tradePrice: number | null;
  bothSides: boolean;
  reading: WalletReading;
}

export function toHoldingsMove(
  m: MoveView,
  locals: Map<string, WalletLocal>,
): HoldingsMove {
  return {
    key: m.key,
    ts: m.ts,
    prevTs: m.prevTs,
    kind: m.kind,
    wallet: m.wallet,
    name: m.name,
    conditionId: m.conditionId,
    outcomeIndex: m.outcomeIndex,
    outcome: m.outcome,
    title: m.title,
    slug: m.slug,
    eventSlug: m.eventSlug,
    endDate: m.endDate,
    sharesBefore: m.sizeBefore,
    sharesAfter: m.sizeAfter,
    costBefore: m.costBefore,
    costAfter: m.costAfter,
    price: m.price,
    usd: m.usd,
    tradePrice: m.tradePrice,
    bothSides: m.bothSides,
    reading: readingOf(locals, m.wallet),
  };
}

export interface HoldingsMovesTally {
  moves: number;
  wallets: number;
  usd: number;
}

/** 按 kind 的合计;键与 kind 同一个开放集。 */
export type HoldingsMovesSummary = Record<MoveKind, HoldingsMovesTally>;

const toMovesTally = (t: MoveTally): HoldingsMovesTally => ({
  moves: t.moves,
  wallets: t.wallets,
  usd: t.usd,
});

export const toHoldingsMovesSummary = (
  s: MoveSummary,
): HoldingsMovesSummary => ({
  open: toMovesTally(s.open),
  add: toMovesTally(s.add),
  reduce: toMovesTally(s.reduce),
  exit: toMovesTally(s.exit),
});

export interface HoldingsMovesRun extends HoldingsBoardRun {
  compared: number;
  moves: number;
  held: number;
  exitsUnconfirmed: number;
  retracted: number;
  inconsistent: number;
}

export function toHoldingsMovesRun(
  run: SnapshotRun | null,
): HoldingsMovesRun | null {
  if (!run) return null;
  return {
    finishedAt: run.finishedAt,
    pool: run.pool,
    skippedMm: run.skippedMm,
    ok: run.ok,
    failed: run.failed,
    truncated: run.truncated,
    compared: run.compared,
    moves: run.moves,
    held: run.held,
    exitsUnconfirmed: run.exitsUnconfirmed,
    retracted: run.retracted,
    inconsistent: run.inconsistent,
  };
}

// ---------------------------------------------------------------- 实时流

/**
 * 实时流(§24)里的一条:首页「鲸鱼动作」那一栏的同一份(lib/whaleFeed.ts),多了本站第一次
 * 看到它的时刻和它的品类。kind 是**开放集**:今天六个值,认不得的请跳过。key 整条流里唯一,
 * 拿来去重,别解析它。一个共识人数涨了是新的一条(新的 key),不是改旧的那条。
 */
export interface StreamItem {
  key: string;
  kind: FeedKind;
  /** 这件事的时刻:成交、共识、拆单过档是记下来的时刻,持仓变动是那一次快照的时刻,组合单是成交时刻,大赢家是本站看到的时刻。 */
  ts: number;
  /** 实时流第一次看到它的时刻;流开起来时已经在表里的那些写它自己的 ts。 */
  seenAt: number;
  /** 金额:成交和组合单是股数 × 价格,共识是这批钱包的净买入,持仓变动是变动的金额,拆单过档是留存成本,大赢家是盈利。 */
  usd: number;
  /** 钱包(小写);共识是一批钱包,没有。 */
  wallet: string | null;
  name: string | null;
  /** 本站对这个钱包的读数;没有钱包(共识)是 null。 */
  reading: WalletReading | null;
  /** 市场标题;组合单是各条腿连起来的标题。 */
  title: string;
  outcome: string | null;
  /** 组合单和一部分大赢家没有。 */
  conditionId: string | null;
  eventSlug: string | null;
  /** 这个市场在本站行情快照里的一级品类;不在快照里、或没有品类是 null。 */
  category: string | null;
  /** 成交、组合单:买还是卖。 */
  side: "BUY" | "SELL" | null;
  /** 成交、组合单的成交价;共识、拆单的买入均价;新开和加仓加进来那部分的均价。 */
  price: number | null;
  /** 成交:出手的是不是聪明钱池里的钱包。 */
  smart: boolean;
  /** 持仓变动是哪一种:open / add / reduce / exit(开放集)。 */
  move: MoveKind | null;
  /** 共识:几个钱包。 */
  wallets: number | null;
  /** 共识:是不是「同批新钱包」。 */
  cohort: boolean;
  /** 拆单累计:过的是哪一档(美元)。 */
  tierUsd: number | null;
  /** 只在这把 key 有合作方记录时出现(T25):带合作方自己下单参数的链接。 */
  links?: PartnerLinks;
}

export function toStreamItem(
  item: FeedItem,
  extra: {
    seenAt: number;
    category: string | null;
    local: WalletLocal | null | undefined;
  },
): StreamItem {
  return {
    key: item.key,
    kind: item.kind,
    ts: item.ts,
    seenAt: extra.seenAt,
    usd: item.usd,
    wallet: item.wallet,
    name: item.name,
    reading: item.wallet ? toWalletReading(extra.local) : null,
    title: item.title,
    outcome: item.outcome,
    conditionId: item.conditionId,
    eventSlug: item.eventSlug,
    category: extra.category,
    side: item.side,
    price: item.price,
    smart: item.smart,
    move: item.move,
    wallets: item.wallets,
    cohort: item.cohort,
    tierUsd: item.tierUsd,
  };
}

// ---------------------------------------------------------------- 合单(§25)

/**
 * 一张合单此刻的样子:GET /api/orders 的一行、GET /api/orders/{id} 的 order。合单事件(OrderEvent)
 * 说的是事件那一刻,这里是现在;chain、order、market 和合单事件里的同名字段同一个形状。
 */
export interface OrderView {
  /** 合单编号:GET /api/orders/{id} 查它。 */
  id: number;
  /** 所在链的根合单编号(根合单是它自己),和合单事件的 rootId 对得上。 */
  rootId: number;
  /** 在链上的身份:root 开链那张、add 同向跟进、exit 买入链上的卖出。开放集。 */
  role: "root" | "add" | "exit";
  /** 触发时刻(unix 秒):引擎看到这张合单过门槛的时刻。列表按它倒序。 */
  firedAt: number;
  /** 收单时刻(unix 秒);还在合是 null。 */
  closedAt: number | null;
  /** 合单记下时推送的模式:shadow 只记录、没有推送;live 推送开着。 */
  mode: "shadow" | "live";
  /** 合出这张合单的规则版本(管理页改合单规则时加一)。 */
  ruleVersion: number;
  /** 钱包地址(小写)。 */
  wallet: string;
  /** 这条链的方向。买入链上的卖出(exit)也写 BUY。 */
  side: "BUY" | "SELL";
  market: OrderMarket;
  /** 这条链此刻的合计。 */
  chain: OrderChainFigures;
  /** 这张合单此刻的样子。 */
  order: OrderFigures;
  /** 反手开出的链的根合单:原来那条链的 rootId;别的是 null。 */
  flipOf: number | null;
}

export function toOrderView(r: OrderStateRow): OrderView {
  return {
    id: r.id,
    rootId: r.root_id,
    role: r.role,
    firedAt: r.fired_at,
    closedAt: r.closed_at,
    mode: r.mode,
    ruleVersion: r.rule_version,
    wallet: r.wallet,
    side: r.chain_side,
    market: {
      conditionId: r.condition_id,
      title: r.title,
      slug: r.slug,
      eventSlug: r.event_slug,
      outcome: r.outcome,
      outcomeIndex: r.outcome_index,
      asset: r.asset,
    },
    chain: {
      usd: r.chain_usd,
      shares: r.chain_shares,
      vwap: r.chain_vwap,
      orders: r.chain_orders,
      fills: r.chain_fills,
      exitUsd: r.chain_exit_usd,
      exitShares: r.chain_exit_shares,
      firstTs: r.chain_first_ts,
      lastTs: r.chain_last_ts,
    },
    order: {
      usd: r.usd,
      shares: r.shares,
      vwap: r.vwap,
      fills: r.fills,
      firstTs: r.first_ts,
      lastTs: r.last_ts,
      role: r.role,
      state: r.state,
      smallOnly: r.small_only === 1,
    },
    flipOf: r.flip_of,
  };
}

/** 合单的一笔成交(GET /api/orders/{id} 的 fills[])。 */
export interface OrderFill {
  /** 成交时刻(unix 秒)。 */
  ts: number;
  /** 金额(美元):份额 × 价格。 */
  usd: number;
  shares: number;
  price: number;
  /** 交易哈希;读不到是 null。 */
  tx: string | null;
  /** 是不是吃单。挂单成交只在点名补读时记下,不计入合计。 */
  taker: boolean;
  /** 计没计入这张合单的合计。 */
  counted: boolean;
  /** 从哪来:feed 是逐笔成交流,reread 是点名补读(补齐门槛以下的小单)。开放集。 */
  source: "feed" | "reread";
}

export function toOrderFill(f: OrderFillRow): OrderFill {
  return {
    ts: f.ts,
    usd: f.usd,
    shares: f.size,
    price: f.price,
    tx: f.tx,
    taker: f.taker === 1,
    counted: f.counted === 1,
    source: f.source,
  };
}

/** 合单推送时读的一次盘口(GET /api/orders/{id} 的 quotes[])。合单推送打开之前没有。 */
export interface OrderQuote {
  /** 为哪个事件读的,和合单事件的 event、seq 对得上;对不上是 null。 */
  event: OrderEventKind | null;
  seq: number | null;
  /** post 首发、final 收单定稿、follow 加码撤退清仓的回复、delayed 延迟出口的定稿。开放集。 */
  kind: "post" | "final" | "follow" | "delayed";
  /** ok 读到了;timeout、error 没读到;pending 排着等读;expired 排太久放弃了。开放集。 */
  status: "ok" | "timeout" | "error" | "pending" | "expired";
  /** 读的时刻(unix 秒);还没读的是排上的时刻。 */
  at: number;
  /** 读的时候这张合单最后一笔成交的时刻。 */
  lastFillTs: number;
  /** 拿来比的均价:买入是链的均价,卖出是卖出均价。 */
  vwap: number | null;
  /** 卖一价;没读到或者卖盘是空的是 null。 */
  bestAsk: number | null;
  /** 买一价;没读到或者买盘是空的是 null。 */
  bestBid: number | null;
  /** 按卖盘吃 100 美元的均价;卖盘不够吃 100 美元是 null。 */
  ask100: number | null;
  /** 回报保留率:((1 − 现价) / 现价) ÷ ((1 − 均价) / 均价),只对买入有。 */
  retention: number | null;
  /** 标了「已跑远」:现价比均价贵,保留率低于门槛。 */
  stale: boolean;
}

export function toOrderQuote(q: OrderQuoteRow): OrderQuote {
  return {
    event: q.event_kind,
    seq: q.event_seq,
    kind: q.kind,
    status: q.status,
    at: q.at,
    lastFillTs: q.last_fill_ts,
    vwap: q.vwap,
    bestAsk: q.best_ask,
    bestBid: q.best_bid,
    ask100: q.ask_100,
    retention: q.retention,
    stale: q.stale === 1,
  };
}

// ---------------------------------------------------------------- 组合单雷达

export interface ComboRadarLeg {
  index: number;
  conditionId: string | null;
  outcome: string;
  outcomeIndex: number | null;
  question: string;
  slug: string;
  eventSlug: string;
  eventTitle: string;
  endDate: string | null;
  /** 上游原样(开放集):OPEN / RESOLVED_WIN / RESOLVED_LOSS / RESOLVED_PARTIAL / … */
  status: string;
  resolvedAt: number | null;
  price: number | null;
}

export interface ComboRadarFill {
  key: string;
  txHash: string;
  wallet: string;
  name: string | null;
  side: "BUY" | "SELL";
  shares: number;
  price: number;
  usd: number;
  ts: number;
  title: string;
  comboId: string;
  pick: "yes" | "no" | null;
  result: "open" | "won" | "lost" | "partial" | null;
  legsResolved: number | null;
  legsAt: number | null;
  legsProduct: number | null;
  legs: ComboRadarLeg[] | null;
  reading: WalletReading;
}

const toComboLeg = (l: ComboLeg): ComboRadarLeg => ({
  index: l.index,
  conditionId: l.conditionId,
  outcome: l.outcome,
  outcomeIndex: l.outcomeIndex,
  question: l.question,
  slug: l.slug,
  eventSlug: l.eventSlug,
  eventTitle: l.eventTitle,
  endDate: l.endDate,
  status: l.status,
  resolvedAt: l.resolvedAt,
  price: l.price,
});

export function toComboRadarFill(
  f: ComboFillView,
  locals: Map<string, WalletLocal>,
): ComboRadarFill {
  return {
    key: f.key,
    txHash: f.txHash,
    wallet: f.wallet,
    name: f.name,
    side: f.side,
    shares: f.size,
    price: f.price,
    usd: f.usd,
    ts: f.ts,
    title: f.title,
    comboId: f.comboId,
    pick: f.pick,
    result: f.result,
    legsResolved: f.legsResolved,
    legsAt: f.legsAt,
    legsProduct: f.legsProduct,
    legs: f.legs ? f.legs.map(toComboLeg) : null,
    reading: readingOf(locals, f.wallet),
  };
}

export interface ComboRadarMarket {
  key: string;
  conditionId: string | null;
  question: string;
  eventTitle: string;
  slug: string;
  eventSlug: string;
  endDate: string | null;
  combos: number;
  wallets: number;
  usd: number;
  topOutcome: string;
  topOutcomeCombos: number;
  topPrice: number | null;
  topStatus: string;
}

export const toComboRadarMarket = (m: ComboMarketView): ComboRadarMarket => ({
  key: m.key,
  conditionId: m.conditionId,
  question: m.question,
  eventTitle: m.eventTitle,
  slug: m.slug,
  eventSlug: m.eventSlug,
  endDate: m.endDate,
  combos: m.combos,
  wallets: m.wallets,
  usd: m.usd,
  topOutcome: m.topOutcome,
  topOutcomeCombos: m.topOutcomeCombos,
  topPrice: m.topPrice,
  topStatus: m.topStatus,
});

export interface ComboRadarSummary {
  fills: number;
  wallets: number;
  usd: number;
  payout: number;
  biggest: { usd: number; shares: number; wallet: string; ts: number } | null;
}

export const toComboRadarSummary = (d: ComboSummary): ComboRadarSummary => ({
  fills: d.fills,
  wallets: d.wallets,
  usd: d.usd,
  payout: d.payout,
  biggest: d.biggest
    ? {
        usd: d.biggest.usd,
        shares: d.biggest.size,
        wallet: d.biggest.wallet,
        ts: d.biggest.ts,
      }
    : null,
});

export interface ComboRadarRun {
  finishedAt: number;
  /** 最近一次成功读到成交流的时刻。 */
  lastOkAt: number | null;
  /** 上一轮翻满页数还没接上:中间可能漏了一段组合单。 */
  gap: boolean;
}

export function toComboRadarRun(run: ComboRun | null): ComboRadarRun | null {
  if (!run) return null;
  return { finishedAt: run.finishedAt, lastOkAt: run.lastOkAt, gap: run.gap };
}

/** 一个价格和全中率 95% 区间比的读数;thin = 定输赢的天数不够,不下结论。 */
export type ComboRadarVerdict = "thin" | "above" | "inside" | "below";

export interface ComboRadarRecordProduct {
  combos: number;
  hits: number;
  days: number;
  hitRate: number;
  lo: number;
  hi: number;
  avgPrice: number;
  avgProduct: number;
  verdict: ComboRadarVerdict;
}

export interface ComboRadarRecordGroup {
  /** all / legs2 / legs3 / legs4 / legs5plus / sameGame / crossGame / mixed(开放集)。 */
  key: string;
  combos: number;
  hits: number;
  days: number;
  hitRate: number | null;
  lo: number | null;
  hi: number | null;
  avgPrice: number | null;
  verdict: ComboRadarVerdict;
  product: ComboRadarRecordProduct | null;
}

export interface ComboRadarRecord {
  groups: ComboRadarRecordGroup[];
  counts: {
    counted: number;
    partial: number;
    pending: number;
    overdue: number;
    unobservable: number;
    noYesBuy: number;
    noLegs: number;
  };
}

const toRecordProduct = (p: ComboRecordProduct): ComboRadarRecordProduct => ({
  combos: p.combos,
  hits: p.hits,
  days: p.days,
  hitRate: p.hitRate,
  lo: p.lo,
  hi: p.hi,
  avgPrice: p.avgPrice,
  avgProduct: p.avgProduct,
  verdict: p.verdict,
});

/** 组合单结算战绩(2026-11-04,U4):逐字段投影。 */
export function toComboRadarRecord(r: ComboRecord): ComboRadarRecord {
  return {
    groups: r.groups.map((g) => ({
      key: g.key,
      combos: g.combos,
      hits: g.hits,
      days: g.days,
      hitRate: g.hitRate,
      lo: g.lo,
      hi: g.hi,
      avgPrice: g.avgPrice,
      verdict: g.verdict,
      product: g.product ? toRecordProduct(g.product) : null,
    })),
    counts: {
      counted: r.counts.counted,
      partial: r.counts.partial,
      pending: r.counts.pending,
      overdue: r.counts.overdue,
      unobservable: r.counts.unobservable,
      noYesBuy: r.counts.noYesBuy,
      noLegs: r.counts.noLegs,
    },
  };
}

// ---------------------------------------------------------------- 大赢家

/**
 * 本站在结算前有没有报过(2026-11-04)。status 与 source 都是**开放集**:今天各三个
 * 值,将来回溯多一种来源就多一个值 —— 未知值请当成「有记录、不认识来源」,别拒收。
 */
export interface BigWinnerBacktrack {
  status: "flagged" | "missed" | "unconfirmed";
  outcomeIndex: number | null;
  first: {
    source: "alert" | "consensus" | "holdings";
    at: number;
    price: number | null;
  } | null;
  leadSec: number | null;
  counts: { alert: number; consensus: number; holdings: number };
}

export function toBigWinnerBacktrack(
  b: WinnerBacktrack | null,
): BigWinnerBacktrack | null {
  if (!b) return null;
  return {
    status: b.status,
    outcomeIndex: b.outcomeIndex,
    first: b.first
      ? { source: b.first.source, at: b.first.at, price: b.first.price }
      : null,
    leadSec: b.leadSec,
    counts: {
      alert: b.counts.alert,
      consensus: b.counts.consensus,
      holdings: b.counts.holdings,
    },
  };
}

export interface BigWinnersLeads {
  logged: number;
  matured: number;
  passed: number;
  since: number | null;
  checkDays: number;
}

export function toBigWinnersLeads(
  l: LeadsSummary | null,
): BigWinnersLeads | null {
  if (!l) return null;
  return {
    logged: l.logged,
    matured: l.matured,
    passed: l.passed,
    since: l.since,
    checkDays: l.checkDays,
  };
}

export interface BigWinnerRow {
  rank: number;
  kind: "market" | "combo";
  wallet: string;
  name: string | null;
  pnlUsd: number;
  costUsd: number;
  payoutUsd: number;
  resolvedAt: number;
  conditionId: string | null;
  eventSlug: string | null;
  title: string;
  reading: WalletReading;
  backtrack: BigWinnerBacktrack | null;
}

export interface BigWinnersNewFace {
  rank: number;
  wallet: string;
  name: string | null;
  pnlUsd: number;
  reading: WalletReading;
}

export interface BigWinnersBody {
  period: WinnersView["period"];
  category: WinnersView["category"];
  fetchedAt: number;
  winners: BigWinnerRow[];
  droppedStale: number;
  board: { size: number; inPool: number; newFaces: BigWinnersNewFace[] } | null;
  holdingsArchiveFrom: string | null;
  leads: BigWinnersLeads | null;
}

export function toBigWinners(v: WinnersView): BigWinnersBody {
  return {
    period: v.period,
    category: v.category,
    fetchedAt: v.fetchedAt,
    winners: v.winners.map((w) => ({
      rank: w.rank,
      kind: w.kind,
      wallet: w.wallet,
      name: w.name,
      pnlUsd: w.pnlUsd,
      costUsd: w.costUsd,
      payoutUsd: w.payoutUsd,
      resolvedAt: w.resolvedAt,
      conditionId: w.conditionId,
      eventSlug: w.eventSlug,
      title: w.title,
      reading: toWalletReading(w.local),
      backtrack: toBigWinnerBacktrack(w.backtrack),
    })),
    droppedStale: v.droppedStale,
    board: v.board
      ? {
          size: v.board.size,
          inPool: v.board.inPool,
          newFaces: v.board.newFaces.map((r) => ({
            rank: r.rank,
            wallet: r.wallet,
            name: r.name,
            pnlUsd: r.pnlUsd,
            reading: toWalletReading(r.local),
          })),
        }
      : null,
    holdingsArchiveFrom: v.holdingsArchiveFrom,
    leads: toBigWinnersLeads(v.leads),
  };
}

// ---------------------------------------------------------------- 市场卡 · 持仓透视

export interface MarketHolder {
  wallet: string;
  name: string | null;
  rank: number;
  shares: number;
  avgPrice: number | null;
  valueUsd: number | null;
  unrealizedPnlUsd: number | null;
  bothSides: boolean;
  /** 本站聪明钱池成员才有;null = 不在池子里。 */
  smart: {
    scoreBand: ScoreBand | null;
    winRate: number | null;
    isMarketMaker: boolean;
  } | null;
}

export interface MarketHolderSide {
  /** 这一边的 CLOB token id(与 /api/signals 的 `asset` 同义)。 */
  asset: string;
  outcomeIndex: number | null;
  outcome: string | null;
  capped: boolean;
  listedCount: number;
  listedValueUsd: number;
  smartCount: number;
  smartValueUsd: number;
  holders: MarketHolder[];
}

export interface MarketHoldersBody {
  conditionId: string;
  closed: boolean;
  fetchedAt: number;
  limitPerSide: number;
  topN: number;
  openInterestUsd: number | null;
  topShareOfOi: number | null;
  bothSidesWallets: number;
  burnAddressExcluded: boolean;
  sides: MarketHolderSide[];
}

const toHolder = (h: HolderView): MarketHolder => ({
  wallet: h.wallet,
  name: h.name,
  rank: h.rank,
  shares: h.shares,
  avgPrice: h.avgPrice,
  valueUsd: h.valueUsd,
  unrealizedPnlUsd: h.unrealizedPnlUsd,
  bothSides: h.bothSides,
  smart: h.smart
    ? {
        scoreBand: scoreBand(h.smart.score),
        winRate: h.smart.winRate,
        isMarketMaker: h.smart.isMarketMaker,
      }
    : null,
});

export function toMarketHolders(v: HoldersResult): MarketHoldersBody {
  return {
    conditionId: v.conditionId,
    closed: v.closed,
    fetchedAt: v.fetchedAt,
    limitPerSide: v.limitPerSide,
    topN: v.topN,
    openInterestUsd: v.openInterestUsd,
    topShareOfOi: v.topShareOfOi,
    bothSidesWallets: v.bothSidesWallets,
    burnAddressExcluded: v.burnAddressExcluded,
    sides: v.sides.map((s) => ({
      asset: s.tokenId,
      outcomeIndex: s.outcomeIndex,
      outcome: s.outcome,
      capped: s.capped,
      listedCount: s.listedCount,
      listedValueUsd: s.listedValueUsd,
      smartCount: s.smartCount,
      smartValueUsd: s.smartValueUsd,
      holders: s.holders.map(toHolder),
    })),
  };
}

// ---------------------------------------------------------------- 市场卡 · 筹码(T11)

/**
 * GET /api/market-card/{cid}/pretrade 的主体(§19):下单前的六个读数。每一格读不到是
 * null,`unavailable` 写是哪一格、为什么;和 Kalshi 的价差不在对外接口里。
 */
export interface MarketPretradeBody {
  conditionId: string;
  closed: boolean;
  outcomes: string[];
  /** 本站聪明钱池最新一张持仓快照里,两边各几个钱包、多少市值。null = 从没拍过快照。 */
  smartMoney: PretradeSmartMoney | null;
  /** 近 24 个读全了的整点小时里,单笔 ≥ $10,000 的主动成交押向两边的金额。 */
  whaleFlow24h: PretradeWhaleFlow | null;
  /** 前 topN 名持有人(两边合并、按钱包计现值)占未平仓量。 */
  topHolders: PretradeTopHolders | null;
  /** 每边前 N 名有成本价的份额里,建仓均价高于现价的占比。已结算的市场是 null。 */
  underwater: PretradeUnderwater[] | null;
  /** 第一个结果的盘口在中点上下 range 以内两边各挂了多少美元。 */
  depth: PretradeDepth | null;
  /** 领先一边到 90¢ 时,按卖一买进、拿到结算的收益率与单利年化(含吃单手续费)。 */
  yieldToEnd: PretradeYield | null;
  unavailable: PretradeMissing[];
}

export function toMarketPretrade(v: MarketPretrade): MarketPretradeBody {
  const s = v.smartMoney;
  const f = v.whaleFlow24h;
  const t = v.topHolders;
  const d = v.depth;
  const y = v.yieldToEnd;
  return {
    conditionId: v.conditionId,
    closed: v.closed,
    outcomes: v.outcomes.slice(),
    smartMoney: s
      ? {
          snapshotAt: s.snapshotAt,
          stale: s.stale,
          sides: s.sides.map((x) => ({
            outcomeIndex: x.outcomeIndex,
            outcome: x.outcome,
            wallets: x.wallets,
            valueUsd: x.valueUsd,
          })),
          valueShare0: s.valueShare0,
          walletShare0: s.walletShare0,
          hedged: s.hedged,
        }
      : null,
    whaleFlow24h: f
      ? {
          minUsd: f.minUsd,
          hours: f.hours,
          toward0Usd: f.toward0Usd,
          toward1Usd: f.toward1Usd,
          netUsd: f.netUsd,
          fills: f.fills,
        }
      : null,
    topHolders: t
      ? {
          topN: t.topN,
          shareOfOi: t.shareOfOi,
          openInterestUsd: t.openInterestUsd,
        }
      : null,
    underwater: v.underwater
      ? v.underwater.map((u) => ({
          outcomeIndex: u.outcomeIndex,
          outcome: u.outcome,
          share: u.share,
          holders: u.holders,
          capped: u.capped,
        }))
      : null,
    depth: d
      ? {
          outcomeIndex: d.outcomeIndex,
          outcome: d.outcome,
          range: d.range,
          mid: d.mid,
          bestBid: d.bestBid,
          bestAsk: d.bestAsk,
          bidUsd: d.bidUsd,
          askUsd: d.askUsd,
          fetchedAt: d.fetchedAt,
        }
      : null,
    yieldToEnd: y
      ? {
          outcomeIndex: y.outcomeIndex,
          outcome: y.outcome,
          entry: y.entry,
          feePerShare: y.feePerShare,
          ret: y.ret,
          apr: y.apr,
          endTs: y.endTs,
        }
      : null,
    unavailable: v.unavailable.map((m) => ({
      reading: m.reading,
      reason: m.reason,
    })),
  };
}

// ---------------------------------------------------------------- 市场卡 · 结算进度

export type ResolutionVerdict =
  | { kind: "outcome"; index: 0 | 1; outcome: string | null }
  | { kind: "split" };

export interface MarketResolution {
  /** 上游原样 status(小写,开放集)。 */
  status: string;
  /** pending / proposed / challenged / disputed / resolved / unknown(开放集)。 */
  phase: ResolutionState["phase"];
  verdict: ResolutionVerdict | null;
  contested: boolean;
  extendedReview: boolean;
  expectedAt: number | null;
  updatedAt: number | null;
  resolvedAt: number | null;
  wasArbitrated: boolean | null;
}

/** 结果名来自本地 market_meta 缓存(不打 gamma);缓存里没有就是 null。 */
export function toMarketResolution(
  s: ResolutionState,
  outcomes: string[] | null,
): MarketResolution {
  let verdict: ResolutionVerdict | null = null;
  if (s.verdict?.kind === "outcome") {
    verdict = {
      kind: "outcome",
      index: s.verdict.index,
      outcome: outcomes?.[s.verdict.index] ?? null,
    };
  } else if (s.verdict?.kind === "split") {
    verdict = { kind: "split" };
  }
  return {
    status: s.status,
    phase: s.phase,
    verdict,
    contested: s.contested,
    extendedReview: s.extendedReview,
    expectedAt: s.expectedAt,
    updatedAt: s.updatedAt,
    resolvedAt: s.resolvedAt,
    wasArbitrated: s.wasArbitrated,
  };
}

// ---------------------------------------------------------------- 市场卡 · 复盘

// 叠层(overlay,第二轮 U10)和按合单画时的口径(orderRule,拆单聚合 S19)是站内专用的,对外的
// 形状不带。
export type MarketReplay = Omit<MarketReplayBody, "overlay" | "orderRule">;

/** 复盘的对外形状与站内同名同义,这里逐字段抄一遍,站内再长字段也不外泄。 */
export function toMarketReplay(b: MarketReplayBody): MarketReplay {
  return {
    conditionId: b.conditionId,
    outcome: b.outcome,
    binary: b.binary,
    closed: b.closed,
    resolutionPrice: b.resolutionPrice,
    fineAvailable: b.fineAvailable,
    view: b.view,
    fineError: b.fineError,
    bucketSec: b.bucketSec,
    startTs: b.startTs,
    endTs: b.endTs,
    series: b.series.map((p) => ({ t: p.t, p: p.p })),
    seriesTruncated: b.seriesTruncated,
    markers: b.markers.map((m) => ({
      ts: m.ts,
      type: m.type,
      side: m.side,
      price: m.price,
      usd: m.usd,
      outcome: m.outcome,
      mappedFromOtherSide: m.mappedFromOtherSide,
      // 按合单画(markers=order)时才有这三项;逐笔画法里没有,响应和以前逐字节相同。
      ...(m.fills !== undefined
        ? {
            fills: m.fills,
            durationSec: m.durationSec ?? null,
            orderId: m.orderId ?? null,
          }
        : {}),
    })),
    earlierMarkers: b.earlierMarkers,
    markersCapped: b.markersCapped,
    trades: b.trades
      ? b.trades.map((t) => ({
          ts: t.ts,
          side: t.side,
          price: t.price,
          usd: t.usd,
          outcome: t.outcome,
          mappedFromOtherSide: t.mappedFromOtherSide,
        }))
      : null,
    tradesTruncated: b.tradesTruncated,
    tradesError: b.tradesError,
    tradeFloorUsd: b.tradeFloorUsd,
    tradeTiersUsd: b.tradeTiersUsd ? [...b.tradeTiersUsd] : null,
  };
}

// ---------------------------------------------------------------- 钱包卡 · 盈亏拆解

/**
 * 站内的 `reading`(盈亏读法,一个字符串)在对外面改叫 `pnlReading`:三张榜上的
 * `reading` 已经是「本站对这个钱包的读数」对象(WalletReading),同一个字段名在
 * 两个端点上是两种类型,订阅方写一个通用的解析就会踩空。钱包卡上的 `reading`
 * 与三张榜同形同义。
 */
export type WalletPnlBody = Omit<WalletPnlResult, "reading"> & {
  pnlReading: WalletPnlResult["reading"];
  reading: WalletReading;
};

/** 盈亏拆解本身没有评分可打码;逐字段抄一遍,站内再长字段也不外泄。 */
export function toWalletPnl(
  v: WalletPnlResult,
  local: WalletLocal | null | undefined,
): WalletPnlBody {
  const l = v.latest;
  const d = v.drawdown;
  const p = v.profile;
  return {
    wallet: v.wallet,
    fetchedAt: v.fetchedAt,
    firstTs: v.firstTs,
    asOf: v.asOf,
    stale: v.stale,
    pointCount: v.pointCount,
    skipped: v.skipped,
    series: {
      t: [...v.series.t],
      economic: [...v.series.economic],
      trade: [...v.series.trade],
    },
    latest: l
      ? {
          ts: l.ts,
          realizedMarket: l.realizedMarket,
          realizedCombo: l.realizedCombo,
          realizedLp: l.realizedLp,
          unrealized: l.unrealized,
          positionPnl: l.positionPnl,
          makerRebate: l.makerRebate,
          takerRebate: l.takerRebate,
          rewardIncome: l.rewardIncome,
          yieldIncome: l.yieldIncome,
          referralIncome: l.referralIncome,
          walletIncome: l.walletIncome,
          economicPnl: l.economicPnl,
          tradePnl: l.tradePnl,
          feesNet: l.feesNet,
          feesRefunded: l.feesRefunded,
          deposits: l.deposits,
          withdrawals: l.withdrawals,
        }
      : null,
    drawdown: d
      ? {
          amount: d.amount,
          peakTs: d.peakTs,
          peakValue: d.peakValue,
          troughTs: d.troughTs,
          troughValue: d.troughValue,
          recoveredTs: d.recoveredTs,
        }
      : null,
    peak: v.peak
      ? { ts: v.peak.ts, value: v.peak.value, below: v.peak.below }
      : null,
    pnlReading: v.reading,
    incentiveShare: v.incentiveShare,
    profile: p
      ? {
          joinDate: p.joinDate,
          biggestWin: p.biggestWin,
          views: p.views,
          marketsTraded: p.marketsTraded,
        }
      : null,
    reading: toWalletReading(local),
  };
}

// ---------------------------------------------------------------- 未平仓量走势

/**
 * 一段区间的走势汇总(7 / 14 / 30 天)。`streakDir` 与逐日的 `direction`、
 * `reading` 一样是开放集,未知值请跳过。
 */
export interface OiTrend {
  fromDay: string;
  toDay: string;
  firstSnapDay: string | null;
  lastSnapDay: string | null;
  oiFirst: number | null;
  oiLast: number | null;
  change: number | null;
  changePct: number | null;
  measuredDays: number;
  upDays: number;
  downDays: number;
  flatDays: number;
  streak: number;
  streakDir: string | null;
  topDay: { day: string; change: number; share: number } | null;
}

export function toOiTrend(s: OiTrendSummary): OiTrend {
  return {
    fromDay: s.fromDay,
    toDay: s.toDay,
    firstSnapDay: s.firstSnapDay,
    lastSnapDay: s.lastSnapDay,
    oiFirst: s.oiFirst,
    oiLast: s.oiLast,
    change: s.change,
    changePct: s.changePct,
    measuredDays: s.measuredDays,
    upDays: s.upDays,
    downDays: s.downDays,
    flatDays: s.flatDays,
    streak: s.streak,
    streakDir: s.streakDir,
    topDay: s.topDay
      ? { day: s.topDay.day, change: s.topDay.change, share: s.topDay.share }
      : null,
  };
}

export interface OiHistoryBody {
  conditionId: string;
  status: string;
  title: string | null;
  negRisk: boolean | null;
  outcome: string | null;
  latestSnapDay: string | null;
  stale: boolean;
  firstSnapDay: string | null;
  lastSnapDay: string | null;
  points: { day: string; value: number; readAt: number }[];
  days: {
    day: string;
    oiStart: number;
    oiEnd: number;
    change: number;
    changePct: number | null;
    direction: string;
    windowHours: number;
    windowOff: boolean;
    volumeUsd: number | null;
    ratio: number | null;
    reading: string | null;
    priceFirst: number | null;
    priceLast: number | null;
  }[];
  ranges: ({ range: number } & OiTrend)[];
}

export function toOiHistory(h: OiHistory): OiHistoryBody {
  return {
    conditionId: h.conditionId,
    status: h.status,
    title: h.title,
    negRisk: h.negRisk,
    outcome: h.outcome,
    latestSnapDay: h.latestSnapDay,
    stale: h.stale,
    firstSnapDay: h.firstSnapDay,
    lastSnapDay: h.lastSnapDay,
    points: h.points.map((p) => ({
      day: p.day,
      value: p.value,
      readAt: p.readAt,
    })),
    days: h.days.map((d) => ({
      day: d.day,
      oiStart: d.oiStart,
      oiEnd: d.oiEnd,
      change: d.change,
      changePct: d.changePct,
      direction: d.direction,
      windowHours: d.windowHours,
      windowOff: d.windowOff,
      volumeUsd: d.volumeUsd,
      ratio: d.ratio,
      reading: d.reading,
      priceFirst: d.priceFirst,
      priceLast: d.priceLast,
    })),
    ranges: h.ranges.map((r) => ({ range: r.range, ...toOiTrend(r) })),
  };
}

// ---------------------------------------------------------------- 事件卡

/** 一个子市场里一个结果的大额流向(买入 − 卖出是现金流口径)。 */
export interface EventCardFlowOutcome {
  outcome: string;
  outcomeIndex: number;
  fills: number;
  buyUsd: number;
  sellUsd: number;
  netUsd: number;
}

export interface EventCardHolder {
  wallet: string;
  name: string | null;
  valueUsd: number;
  avgPrice: number | null;
  reading: WalletReading;
}

export interface EventCardMarket {
  conditionId: string;
  question: string;
  label: string;
  slug: string | null;
  closed: boolean;
  outcomes: string[];
  prices: (number | null)[];
  bestBid: number | null;
  bestAsk: number | null;
  lastTradePrice: number | null;
  dayChange: number | null;
  volume24hUsd: number | null;
  volumeUsd: number | null;
  liquidityUsd: number | null;
  endDate: string | null;
  /** null = 窗口没取到;窗口取到、这个市场没有大额成交时 fills 为 0。 */
  flow: {
    fills: number;
    buyUsd: number;
    sellUsd: number;
    outcomes: EventCardFlowOutcome[];
  } | null;
  /** null = 池内没有钱包在这个市场算了人头。 */
  holdings: {
    sides: {
      outcomeIndex: number;
      outcome: string;
      walletCount: number;
      valueUsd: number;
      avgPrice: number | null;
      curPrice: number | null;
      unrealizedUsd: number;
      wallets: EventCardHolder[];
    }[];
    hedgedWallets: number;
  } | null;
  /** null = 本地快照里没有这个市场的读数。 */
  openInterest: {
    snapDay: string;
    valueUsd: number;
    readAt: number;
    changeUsd: number | null;
  } | null;
  alerts30d: number;
}

export interface EventCardWallet {
  wallet: string;
  fills: number;
  markets: number;
  buyUsd: number;
  sellUsd: number;
  netUsd: number;
  lastTs: number;
  legCount: number;
  legs: (EventCardFlowOutcome & { conditionId: string; lastTs: number })[];
  reading: WalletReading;
}

export type EventCardAlert = EventAlert;

export interface EventCardBody {
  slug: string;
  event: {
    id: string | null;
    title: string;
    negRisk: boolean;
    closed: boolean;
    endDate: string | null;
    category: string | null;
    subcategory: string | null;
    volume24hUsd: number | null;
    volumeUsd: number | null;
    liquidityUsd: number | null;
    openInterestUsd: number | null;
    marketCount: number;
    openMarketCount: number;
    placeholderCount: number;
    overflowCount: number;
  };
  priceSum: {
    applicable: boolean;
    markets: number;
    mid: number | null;
    ask: number | null;
    bid: number | null;
    missingQuotes: number;
  };
  markets: EventCardMarket[];
  flow: {
    hours: number;
    minUsd: number;
    coveredFrom: number;
    truncated: boolean;
    fills: number;
    buyUsd: number;
    sellUsd: number;
    walletCount: number;
    /** 跨子市场的合计,按买入 + 卖出从大到小,前 EVENT_FLOW_WALLETS 个。 */
    wallets: EventCardWallet[];
  } | null;
  flowError: string | null;
  holdings: {
    snapshotAt: number | null;
    stale: boolean;
    walletCount: number;
    valueUsd: number;
  };
  openInterest: { latestSnapDay: string | null };
  alerts: {
    days: number;
    total: number;
    byType: Record<string, number>;
    recent: EventCardAlert[];
  };
}

const toFlowOutcome = (o: EventCardFlowOutcome): EventCardFlowOutcome => ({
  outcome: o.outcome,
  outcomeIndex: o.outcomeIndex,
  fills: o.fills,
  buyUsd: o.buyUsd,
  sellUsd: o.sellUsd,
  netUsd: o.netUsd,
});

/**
 * 事件卡(2026-11-05,第二轮 N3):站内事件页与对外 /api/event-card/{slug} 同一个
 * 投影 —— 两边看同一个事件,读到的必须是同一份东西。钱包只给本站读数(分档),
 * 不给原始评分。
 */
export function toEventCard(
  v: EventView,
  opts: { flowWallets: number; walletLegs: number },
): EventCardBody {
  const ev = v.event;
  return {
    slug: v.slug,
    event: {
      id: ev.id,
      title: ev.title,
      negRisk: ev.negRisk,
      closed: ev.closed,
      endDate: ev.endDate,
      category: ev.category,
      subcategory: ev.subcategory,
      volume24hUsd: ev.volume24hUsd,
      volumeUsd: ev.volumeUsd,
      liquidityUsd: ev.liquidityUsd,
      openInterestUsd: ev.openInterestUsd,
      marketCount: ev.markets.length,
      openMarketCount: ev.markets.filter((m) => !m.closed).length,
      placeholderCount: ev.placeholders,
      overflowCount: ev.overflow,
    },
    priceSum: {
      applicable: v.priceSum.applicable,
      markets: v.priceSum.markets,
      mid: v.priceSum.mid,
      ask: v.priceSum.ask,
      bid: v.priceSum.bid,
      missingQuotes: v.priceSum.missingQuotes,
    },
    markets: ev.markets.map((m) => {
      const flow = v.flow ? v.flow.byMarket.get(m.conditionId) : undefined;
      const hold = v.holdings.byMarket.get(m.conditionId);
      const oi = v.oi.byMarket.get(m.conditionId);
      return {
        conditionId: m.conditionId,
        question: m.question,
        label: m.label,
        slug: m.slug,
        closed: m.closed,
        outcomes: [...m.outcomes],
        prices: [...m.prices],
        bestBid: m.bestBid,
        bestAsk: m.bestAsk,
        lastTradePrice: m.lastTradePrice,
        dayChange: m.dayChange,
        volume24hUsd: m.volume24hUsd,
        volumeUsd: m.volumeUsd,
        liquidityUsd: m.liquidityUsd,
        endDate: m.endDate,
        flow: v.flow
          ? {
              fills: flow?.fills ?? 0,
              buyUsd: flow?.buyUsd ?? 0,
              sellUsd: flow?.sellUsd ?? 0,
              outcomes: (flow?.outcomes ?? []).map(toFlowOutcome),
            }
          : null,
        holdings: hold
          ? {
              sides: hold.sides.map((s) => ({
                outcomeIndex: s.outcomeIndex,
                outcome: s.outcome,
                walletCount: s.walletCount,
                valueUsd: s.valueUsd,
                avgPrice: s.avgPrice,
                curPrice: s.curPrice,
                unrealizedUsd: s.unrealizedUsd,
                wallets: s.wallets.map((w) => ({
                  wallet: w.wallet,
                  name: w.name,
                  valueUsd: w.valueUsd,
                  avgPrice: w.avgPrice,
                  reading: readingOf(v.locals, w.wallet),
                })),
              })),
              hedgedWallets: hold.hedgedWallets,
            }
          : null,
        openInterest: oi
          ? {
              snapDay: oi.snapDay,
              valueUsd: oi.valueUsd,
              readAt: oi.readAt,
              changeUsd: oi.changeUsd,
            }
          : null,
        alerts30d: v.alerts.byMarket.get(m.conditionId) ?? 0,
      };
    }),
    flow: v.flow
      ? {
          hours: v.flow.hours,
          minUsd: v.flow.minUsd,
          coveredFrom: v.flow.coveredFrom,
          truncated: v.flow.truncated,
          fills: v.flow.fills,
          buyUsd: v.flow.buyUsd,
          sellUsd: v.flow.sellUsd,
          walletCount: v.flow.walletCount,
          wallets: v.flow.wallets.slice(0, opts.flowWallets).map((w) => ({
            wallet: w.wallet,
            fills: w.fills,
            markets: w.markets,
            buyUsd: w.buyUsd,
            sellUsd: w.sellUsd,
            netUsd: w.netUsd,
            lastTs: w.lastTs,
            legCount: w.legs.length,
            legs: w.legs.slice(0, opts.walletLegs).map((l) => ({
              conditionId: l.conditionId,
              ...toFlowOutcome(l),
              lastTs: l.lastTs,
            })),
            reading: readingOf(v.locals, w.wallet),
          })),
        }
      : null,
    flowError: v.flowError,
    holdings: {
      snapshotAt: v.holdings.snapshotAt,
      stale: v.holdings.stale,
      walletCount: v.holdings.walletCount,
      valueUsd: v.holdings.valueUsd,
    },
    openInterest: { latestSnapDay: v.oi.latestSnapDay },
    alerts: {
      days: v.alerts.days,
      total: v.alerts.total,
      byType: { ...v.alerts.byType },
      recent: v.alerts.recent.map((a) => ({
        id: a.id,
        type: a.type,
        createdAt: a.createdAt,
        conditionId: a.conditionId,
        title: a.title,
        outcome: a.outcome,
        side: a.side,
        usd: a.usd,
        price: a.price,
        wallet: a.wallet,
        walletCount: a.walletCount,
      })),
    },
  };
}
