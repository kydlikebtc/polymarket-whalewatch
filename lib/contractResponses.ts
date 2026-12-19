import type { ApiKeyTier } from "./apiKeys";
import type { ApiPlanId } from "./apiPlans";
import type { CalibrationReport } from "./calibration";
import type { ComboStatusFilter } from "./comboRules";
import type { ContinuityReport } from "./continuity";
import type {
  DataCategoryHistory,
  DataMarketHistory,
  DataMarkets,
  DataSiteHistory,
  DataWhales,
} from "./dataApi";
import type { DataInterval, DataPlan } from "./dataApiRules";
import type { DataIndexHistory } from "./indexBoard";
import type { DataRewardHistory, DataRewards } from "./dataRewards";
import type {
  DataPerpsLiqHistory,
  DataPerpsLiquidations,
} from "./perps/dataLiq";
import type { OrderObject as OrderObjectForStream } from "./orders/object";
import type { PartnerLinks } from "./partners";
import type { WalletIntelWallet } from "./walletIntel";
import type {
  BigWinnersBody,
  ComboRadarFill,
  ComboRadarMarket,
  ComboRadarRecord,
  ComboRadarRun,
  ComboRadarSummary,
  EventCardBody,
  HoldingsBoardMarket,
  HoldingsBoardRun,
  HoldingsBoardSettlementOverview,
  HoldingsMove,
  HoldingsMovesRun,
  HoldingsMovesSummary,
  MarketHoldersBody,
  MarketPretradeBody,
  MarketReplay,
  MarketResolution,
  OiHistoryBody,
  OrderFill,
  OrderQuote,
  OrderView,
  WalletPnlBody,
} from "./contractViews";
import type { ConvictionReport } from "./convictionIndex";
import type { DisplayLoopsReport } from "./displayLoops";
import type { eventRules } from "./eventView";
import type { HealthReport } from "./health";
import type { MoveKindFilter } from "./holdingsRules";
import type { MarketCard } from "./marketCard";
import type { OrderStateFilter } from "./orders/apiRules";
import type { OrderObject } from "./orders/object";
import type { PulseReport } from "./marketPulse";
import type { OiBoardReport } from "./oiSnapshot";
import type { RecordFeed } from "./recordFeed";
import type { SettlementRadar } from "./settlementRadar";
import type { BusSignalRow } from "./signalBus";
import type { SignalCatalog } from "./signalCatalog";
import type { SignalFeed } from "./signalFeed";
import type { HoldFilter } from "./smartPositions";
import type { StreamByeReason, StreamKind } from "./streamRules";
import type { StrategyFeed } from "./strategyFeed";
import type { UpstreamLagHistory } from "./upstreamLag";
import type { UpstreamStatusReport } from "./upstreamStatus";

// webhook 两类事件体(§10)按文档里的名字导出,生成的 schema 也叫这两个名字。
export type { BusEventV1 } from "./busWebhook";
export type { SignalEventV1 } from "./webhookDelivery";
// 实时流(§24)item 事件的 data,按文档里的名字导出。
export type { StreamItem } from "./contractViews";
// 合单对象(拆单聚合 S21,§25):bus[] 里 order 行的 payload、webhook 的 bus.payload、实时流
// order 事件的 data、/api/orders/{id} 的 events[],四条路径同一个形状。
export type {
  OrderObject as OrderEvent,
  OrderMarket,
  OrderChainFigures,
  OrderFigures,
} from "./orders/object";
/**
 * 实时流 order 事件的 data(§24):合单对象;这把 key 有合作方记录时(T25)多一个 links。
 */
export type StreamOrderEvent = OrderObjectForStream & {
  /** 只在这把 key 有合作方记录时出现:带合作方自己下单参数的链接。 */
  links?: PartnerLinks;
};
// 合单状态查询(§25)里一张合单、一笔成交、一次盘口读数的形状。
export type { OrderFill, OrderQuote, OrderView } from "./contractViews";

// 对外契约(docs/api-access.md)每个端点的响应体,一个端点一个类型。
//
// 两个用处,一份真相:
//   1. 路由里 `Response.json({...} satisfies XxxResponse)` —— 响应体手写的那几个
//      字段(updatedAt、回显的参数、rules、notice)由编译器对着这里检查,少一个、
//      类型不对、多写一个都过不了 typecheck;
//   2. scripts/openapi 用类型检查器把这里导出的每个类型翻成 JSON Schema,
//      进 /api-docs/openapi.json 的 components.schemas(npm run openapi 重新生成,
//      scripts/openapi/openapi.test.ts 比对提交的那份)。
//
// 字段的形状大多来自投影层(lib/contractViews、lib/cardPublicView)和各报表的
// 返回类型,这里只把它们拼成「一个端点给出去的整份」。JSDoc 会成为 schema 的
// description,写给订阅方看:说清是什么、单位、什么时候是 null,口径细节指回文档小节。
//
// 只放类型,运行时零代码。

// ------------------------------------------------------------------ 通用

/** 错误响应体(400 / 401 / 403 / 404 / 429 / 500 / 502 / 503)。 */
export interface ApiError {
  /** 人读的说明;别按文案做分支,按 HTTP 状态码分支。 */
  error: string;
  /**
   * 只在撞到 API 套餐的门时出现(403 / 429,§26):这把 key 此刻的套餐。没有套餐的
   * 老 key 撞到的还是只有 error 的正文。
   */
  plan?: ApiPlanId;
  /** 403 时:最低要哪个套餐才有这项能力;null = 此刻没有任何套餐包含它。 */
  requiredPlan?: ApiPlanId | null;
  /** 429 时:这个套餐每分钟能调几次(所有带 key 的接口合计)。 */
  limitPerMin?: number;
  /** 429 时:多少秒后再试(和 Retry-After 一样)。 */
  retryAfterSec?: number;
}

/** 市场深度卡的 429:上游预算用完了,按 Retry-After 退避(§14)。 */
export interface MarketCardBusy {
  error: string;
  /** 引擎此刻是否健康;不健康时预算会收紧。 */
  healthy: boolean;
}

/** /api/health 读不到库时的 503(引擎有没有在跑都不知道)。 */
export interface HealthUnavailable {
  ok: false;
  error: string;
}

// ------------------------------------------------------------------ 信号(§4–§9)

/** ① 原始事件的一条(§7)。webhook 的 `bus` 事件体里嵌的是同一个形状。 */
export type BusSignal = BusSignalRow;

/**
 * GET /api/signals 的响应体(§5–§9):信号(`bus[]` 原始事件、`strategies` 策略事件)
 * 与视图(`active[]`、`settled[]`、`record30d`)同一份。延迟档整份以
 * now − delayedMin 为基准(§3)。
 */
export type SignalsResponse = SignalFeed & {
  /** ② 策略事件(§8)。key 没有 `strategy` 范围时四个字段都是空的。 */
  strategies: StrategyFeed;
  /** ① 原始事件(§7),已按 key 的订阅范围过滤。 */
  bus: BusSignal[];
  /** 这把 key 的延迟分钟数,realtime 为 0(§3)。 */
  delayedMin: number;
  /** 引擎是否健康(按真实时间评估)。false 时「没有信号」不代表没有事件(§11)。 */
  healthy: boolean;
  /** 心跳过期的循环名。 */
  staleLoops: string[];
  /** 只在服务端内部异常时出现:仍回 200,其余字段是空的,别当成没信号(§11)。 */
  error?: string;
};

/** GET /api/signals/list 的响应体(§4.1):这把 key 实际收得到的信号名录。 */
export interface SignalCatalogResponse {
  updatedAt: number;
  /** 这把 key 的 tier。 */
  tier: ApiKeyTier;
  signals: SignalCatalog;
}

// ------------------------------------------------------------------ 按需查询(§14、§19、§22)

/** GET /api/market-card/{cid} 的响应体(§14)。深度卡不是信号。 */
export interface MarketCardResponse {
  card: MarketCard;
  /** 本卡数据的基准时刻(Unix 秒)。 */
  builtAt: number;
  /** 响应时刻 − builtAt(秒)。 */
  staleSec: number;
  /** true = 新鲜期内;false = 上游预算用完,发的是用陈旧窗口重算的卡。 */
  live: boolean;
  /** 引擎健康位,与 /api/signals 的 healthy 同义。 */
  healthy: boolean;
  notice: string;
}

/** GET /api/market-card/{cid}/holders 的响应体(§19)。 */
export type MarketHoldersResponse = MarketHoldersBody & {
  updatedAt: number;
  notice: string;
};

/** GET /api/market-card/{cid}/pretrade 的响应体(§19)。 */
export type MarketPretradeResponse = MarketPretradeBody & {
  updatedAt: number;
  notice: string;
};

/** GET /api/market-card/{cid}/resolution 的响应体(§19)。 */
export interface MarketResolutionResponse {
  updatedAt: number;
  conditionId: string;
  /** null = 上游没有这个市场的结算记录(多半还没走到这一步)。 */
  resolution: MarketResolution | null;
  notice: string;
}

/** GET /api/market-card/{cid}/replay 的响应体(§19)。 */
export type MarketReplayResponse = MarketReplay & {
  updatedAt: number;
  /** true = 缺了一部分(曲线退回全程或缺了成交),稍后重试能拿全。 */
  degraded: boolean;
  notice: string;
};

/** GET /api/wallet-card/{address}/pnl 的响应体(§19)。 */
export type WalletPnlResponse = WalletPnlBody & {
  updatedAt: number;
  notice: string;
};

/** POST /api/wallets/intel 的请求体(§27)。 */
export interface WalletIntelRequest {
  /** 钱包地址(0x + 40 位十六进制),大小写不限;去重后 1–100 个。有一个格式不对整批 400。 */
  addresses: string[];
}

/** POST /api/wallets/intel 的响应体(§27)。 */
export interface WalletIntelResponse {
  updatedAt: number;
  /** 去重后的地址数(也是这次计量和限速扣的次数)。 */
  count: number;
  /** 按请求里第一次出现的顺序,一个地址一行(小写)。 */
  wallets: WalletIntelWallet[];
  notice: string;
}

/** 事件卡的口径数字(§22)。 */
export type EventCardRules = ReturnType<typeof eventRules>;

/** GET /api/event-card/{slug} 的响应体(§22)。 */
export type EventCardResponse = EventCardBody & {
  updatedAt: number;
  rules: EventCardRules;
  notice: string;
};

// ------------------------------------------------------------------ 读物(§18、§20、§21)

/** 持仓榜的口径数字(§18)。 */
export interface HoldingsBoardRules {
  walletFloorUsd: number;
  hedgeRatio: number;
  rankCapUsd: number;
  freshDays: number;
  longDays: number;
  walletsPerSide: number;
  snapshotEveryMin: number;
  staleAfterHours: number;
}

/** GET /api/holdings-board 的响应体(§18):聪明钱持仓榜,读物,不是信号。 */
export interface HoldingsBoardResponse {
  updatedAt: number;
  /** 这份榜读的那张持仓快照的时刻;null = 还没拍成过。 */
  snapshotAt: number | null;
  /** 快照超过 staleAfterHours 没更新。 */
  stale: boolean;
  run: HoldingsBoardRun | null;
  /** 回显:实际生效的 hold 参数。 */
  hold: HoldFilter;
  /** 回显:实际生效的 minWallets 参数。 */
  minWallets: number;
  /** 回显:按市场筛时的 conditionId(小写),不筛为 null。 */
  conditionId: string | null;
  /** 符合筛选的市场数(markets 只给前一段)。 */
  total: number;
  /** 这张快照里有持仓的池内钱包数。 */
  walletsInPlay: number;
  rules: HoldingsBoardRules;
  settlement: HoldingsBoardSettlementOverview;
  markets: HoldingsBoardMarket[];
  notice: string;
}

/** 持仓变动流的口径数字(§20)。 */
export interface HoldingsMovesRules {
  moveFloorUsd: number;
  keepDays: number;
  snapshotEveryMin: number;
  staleAfterHours: number;
  maxMoves: number;
}

/** GET /api/holdings-moves 的响应体(§20):相邻两张持仓快照之间的建仓、加仓、减仓、清仓。 */
export interface HoldingsMovesResponse {
  updatedAt: number;
  /** 最近一次比对的快照时刻;null = 还没比过。 */
  snapshotAt: number | null;
  stale: boolean;
  run: HoldingsMovesRun | null;
  /** 回显:实际生效的 kind 参数。 */
  kind: MoveKindFilter;
  /** 回显:实际生效的 windowHours 参数。 */
  windowHours: number;
  /** 回显:实际生效的 minUsd 参数。 */
  minUsd: number;
  /** 回显:按钱包筛时的地址(小写),不筛为 null。 */
  wallet: string | null;
  /** 回显:按市场筛时的 conditionId(小写),不筛为 null。 */
  conditionId: string | null;
  /** 窗口起点(Unix 秒)。 */
  since: number;
  /** 本地留存的最早一条变动的时刻;null = 一条都还没有。 */
  firstTs: number | null;
  /** 窗口内符合筛选的变动条数(moves 最多给 maxMoves 条)。 */
  total: number;
  summary: HoldingsMovesSummary;
  rules: HoldingsMovesRules;
  moves: HoldingsMove[];
  notice: string;
}

/** 组合单雷达的口径数字(§18)。 */
export interface ComboRadarRules {
  collectMinUsd: number;
  viewDays: number;
  marketMinCombos: number;
  productMaxLagMin: number;
  staleAfterMin: number;
  keepDays: number;
  recordGraceDays: number;
  recordWindowDays: number;
  recordMinDays: number;
}

/** GET /api/combo-radar 的响应体(§18):大额组合单(串关)成交,读物,不是信号。 */
export interface ComboRadarResponse {
  updatedAt: number;
  run: ComboRadarRun | null;
  stale: boolean;
  /** 回显:实际生效的 status 参数。 */
  status: ComboStatusFilter;
  /** 回显:实际生效的 minUsd 参数。 */
  minUsd: number;
  /** 回显:按钱包筛时的地址(小写),不筛为 null。 */
  wallet: string | null;
  /** 回显:按腿的市场筛时的 conditionId(小写),不筛为 null。 */
  conditionId: string | null;
  /** 近 24 小时概况,不受筛选影响。 */
  day: ComboRadarSummary;
  /** 窗口内符合筛选的成交笔数(fills 只给前一段)。 */
  total: number;
  fills: ComboRadarFill[];
  markets: ComboRadarMarket[];
  /** 收录了但还没查到腿的笔数。 */
  pendingLegs: number;
  record: ComboRadarRecord;
  rules: ComboRadarRules;
  notice: string;
}

/** GET /api/big-winners 的响应体(§18):大赢家 × 本站读数。 */
export type BigWinnersResponse = BigWinnersBody & {
  updatedAt: number;
  notice: string;
};

/** 未平仓量走势的口径数字(§21)。 */
export interface OiHistoryRules {
  keepDays: number;
  maxDays: number;
  /** 汇总的几档天数(7 / 14 / 30)。 */
  ranges: number[];
  setDays: number;
  maxMarkets: number;
  flatPct: number;
  flatUsd: number;
  minVolumeUsd: number;
  windowMinHours: number;
  windowMaxHours: number;
}

/** GET /api/oi-history/{cid} 的响应体(§21)。 */
export type OiHistoryResponse = OiHistoryBody & {
  updatedAt: number;
  rules: OiHistoryRules;
  notice: string;
};

// ------------------------------------------------------------------ 公开端点(§13)

/** GET /api/record 的响应体(§13):已公开发布信号的战绩与逐日存证链。 */
export type RecordResponse = RecordFeed & {
  /** 只在服务端内部异常时出现:仍回 200,其余字段是空的。 */
  error?: string;
};

/** GET /api/health 的响应体:200 时 ok 为 true,503 时为 false。 */
export type HealthResponse = HealthReport;

/** GET /api/display-loops 的响应体(§13):展示型循环的最近一轮。 */
export type DisplayLoopsResponse = DisplayLoopsReport;

/** GET /api/continuity 的响应体(§13):逐日数据覆盖与 30 天不间断起算时钟。 */
export type ContinuityResponse = ContinuityReport;

/** GET /api/pulse 的响应体(§13):市场脉搏日榜。 */
export type PulseResponse = PulseReport & {
  /** 聪明钱确信度;现算失败时为 null,其余照给。 */
  conviction: ConvictionReport | null;
  /** 未平仓量日榜;现算失败时为 null,其余照给。 */
  oi: OiBoardReport | null;
};

/** GET /api/calibration 的响应体(§13):市场校准研究。 */
export type CalibrationResponse = CalibrationReport;

/** GET /api/upstream 的响应体(§13):Polymarket 数据延迟。 */
export type UpstreamResponse = UpstreamStatusReport;

/** GET /api/upstream/history 的响应体(§13):近 24 小时逐分钟的上游延迟。 */
export type UpstreamHistoryResponse = UpstreamLagHistory;

/** GET /api/record/radar 的响应体(§13):已发布未结算信号的 UMA 结算进度。 */
export type SettlementRadarResponse = SettlementRadar;

// ------------------------------------------------------------------ 数据接口(§23)

/** 数据接口每个响应都带的几项(不导出:并进每个响应体,不单独成 schema)。 */
interface DataEnvelope {
  /** 这份数据生成的时刻(进程里缓存 60 秒,所以最多晚一分钟)。 */
  updatedAt: number;
  /** 这次按哪一档给的:free = 没带 key / paid / dev —— 开放集。 */
  plan: DataPlan;
  notice: string;
}

/** 历史端点回显的参数。 */
interface DataHistoryEcho {
  interval: DataInterval;
  /** 实际给的天数:要的超过这一档的上限就截到上限。 */
  days: number;
  /** 这一档、这种粒度最多能要几天(也受本站每种粒度留多久限制)。 */
  maxDays: number;
}

/** GET /api/data/markets 的响应体(§23):行情快照最新一轮的总表。 */
export type DataMarketsResponse = DataEnvelope &
  DataMarkets & {
    /** 回显:按哪个品类筛的;没筛是 null。 */
    category: string | null;
    /** 回显:最多给几行。 */
    limit: number;
  };

/** GET /api/data/markets/{cid}/history 的响应体(§23):一个市场的 K 线。 */
export type DataMarketHistoryResponse = DataEnvelope &
  DataHistoryEcho &
  DataMarketHistory;

/** GET /api/data/site 的响应体(§23):全站未平仓量、PUSD 和大单。 */
export type DataSiteResponse = DataEnvelope & DataHistoryEcho & DataSiteHistory;

/** GET /api/data/categories 的响应体(§23):分品类合计。 */
export type DataCategoriesResponse = DataEnvelope &
  DataHistoryEcho &
  DataCategoryHistory & {
    /** 回显:只要了哪个品类;全部是 null。 */
    category: string | null;
  };

/** GET /api/data/index/{id} 的响应体(§23):一个指数每天定稿的值。 */
export type DataIndexResponse = DataEnvelope &
  DataHistoryEcho &
  DataIndexHistory & {
    /** 回显:要了哪个品类;没要(全站)是 null。 */
    category: string | null;
  };

/** GET /api/data/whales 的响应体(§23):聪明钱池和四张官方盈利榜。 */
export type DataWhalesResponse = DataEnvelope &
  DataWhales & {
    /** 回显:池子和每张榜最多给几行。 */
    limit: number;
  };

/** GET /api/data/rewards 的响应体(§28):此刻有流动性奖励(每天 ≥ $1)的市场。 */
export type DataRewardsResponse = DataEnvelope &
  DataRewards & {
    /** 回显:最多给几行。 */
    limit: number;
  };

/** GET /api/data/rewards/{cid}/history 的响应体(§28):一个市场每天的流动性奖励。 */
export type DataRewardHistoryResponse = DataEnvelope &
  DataHistoryEcho &
  DataRewardHistory;

/** GET /api/data/perps/liquidations 的响应体(§28):上游标为爆仓的永续成交。 */
export type DataPerpsLiquidationsResponse = DataEnvelope &
  DataPerpsLiquidations & {
    /** 回显:实际往回几天(超过这一档的上限截到上限)和这一档最多几天。 */
    days: number;
    maxDays: number;
    /** 回显:最多给几行。 */
    limit: number;
  };

/** GET /api/data/perps/liquidations/history 的响应体(§28):每小时或每天的永续成交与爆仓汇总。 */
export type DataPerpsLiqHistoryResponse = DataEnvelope &
  DataHistoryEcho &
  DataPerpsLiqHistory;

// ------------------------------------------------------------------ 合单状态查询(§25)

/** 合单列表的口径数字(§25)。 */
export interface OrdersRules {
  /** 不带 since 时往回几小时。 */
  defaultSinceHours: number;
  /** since 最早往回几天;更早的截到这里。 */
  maxBackDays: number;
  /** 不带 minUsd 时的链累计下限(美元)。 */
  defaultMinUsd: number;
  /** limit 的上限。 */
  maxLimit: number;
}

/**
 * GET /api/orders 的响应体(§25):合单列表,按触发时刻倒序。事件(bus[]、webhook、实时流)说的是
 * 刚发生了什么,这里是每张合单现在的样子。
 */
export interface OrdersResponse {
  updatedAt: number;
  /** 回显:实际生效的触发时刻下限(unix 秒;早于 30 天的截到 30 天)。 */
  since: number;
  /** 回显:实际生效的链累计下限(美元)。 */
  minUsd: number;
  /** 回显:按钱包筛时的地址(小写),不筛为 null。 */
  wallet: string | null;
  /** 回显:按市场筛时的 conditionId(小写),不筛为 null。 */
  conditionId: string | null;
  /** 回显:按状态筛,all 是不筛。 */
  state: OrderStateFilter;
  /** 回显:这一页最多几行。 */
  limit: number;
  /** 回显:这一页从哪里接着翻;第一页是 null。 */
  cursor: string | null;
  orders: OrderView[];
  /** 下一页的游标,原样放进 cursor 参数;没有下一页是 null。 */
  nextCursor: string | null;
  rules: OrdersRules;
  notice: string;
}

/** 一张合单的口径数字(§25)。 */
export interface OrderRules {
  /** 成交明细留几天;第一笔过了这么久,fills 是 null。 */
  fillsKeepDays: number;
  /** fills 最多给几笔。 */
  maxFills: number;
}

/**
 * GET /api/orders/{id} 的响应体(§25):一张合单现在的样子,外加它的成交明细、它所在那条链的全部
 * 事件和它的盘口读数。
 */
export interface OrderResponse {
  updatedAt: number;
  order: OrderView;
  /**
   * 成交明细,按成交时刻从早到晚。只留 90 天:第一笔过了 90 天是 null(合单本身的合计一直在)。
   */
  fills: OrderFill[] | null;
  /** 明细超过 maxFills 笔,后面的没给。 */
  fillsTruncated: boolean;
  /** 这条链的全部事件(合单对象),按写下的先后;和 bus[]、webhook、实时流里的同一个事件逐字段相同。 */
  events: OrderObject[];
  /** 这张合单的盘口读数,按读的时刻;合单推送打开之前没有。 */
  quotes: OrderQuote[];
  rules: OrderRules;
  notice: string;
}

// ------------------------------------------------------------------ 实时流(§24)
//
// GET /api/stream 是 Server-Sent Events,不是一个 JSON 响应体:下面是各个事件 data 的形状
// (item 事件的 data 是 StreamItem)。每个事件的 data 是一行 JSON。

/** hello 事件的 data(§24):连上以后的第一条,写明这条连接按什么推、补了什么。 */
export interface StreamHello {
  /** 这一轮轮询的标识(事件 id 的第一段)。服务端重启、或者两分钟没人连,再开就是新的一轮。 */
  run: string;
  /** 服务端此刻的时间(unix 秒)。 */
  nowSec: number;
  /**
   * 实际推哪几类。没点名 kind 时,key 没有订阅范围的大单(large)、共识(consensus)不在里面;
   * 合单事件(order)要点名才有。
   */
  kinds: StreamKind[];
  /** 回显:金额不小于它的才推(美元)。 */
  minUsd: number;
  /** 回显:只推这个品类的;null = 全部。 */
  cat: string | null;
  backlog: StreamBacklog;
  limits: StreamLimits;
  notice: string;
}

/** 连上时补发了什么(紧跟在 hello 后面的那几条 item)。 */
export interface StreamBacklog {
  /**
   * id = 按 Last-Event-ID 接着补,不丢不重;time = 按时间补(换了一轮,或者只给了 since),
   * 可能和手里的重复,请按 key 去重;null = 没补。开放集。
   */
  by: "id" | "time" | null;
  /** 按时间补时从哪一刻补起(已经截到服务端留着的最早那一刻);不是按时间补时为 null。 */
  from: number | null;
  /** 补了几条。 */
  items: number;
  /**
   * 没补全:要的比服务端留着的早,或者合条件的超过上限、只补了最新的那些。缺的那段请用
   * REST 端点补(§18、§20)。
   */
  truncated: boolean;
}

/** 这条连接的几个上限和节奏。 */
export interface StreamLimits {
  /** 服务端每隔几秒看一次本地表里有没有新的。 */
  pollSec: number;
  /** 一条连接最长多少秒;到了发 bye(max_age)再断开,带 Last-Event-ID 重连就接上了。 */
  maxAgeSec: number;
  /** 多少秒没有别的事件就发一行心跳注释。 */
  pingSec: number;
  /** 多少秒发一次 status。 */
  statusSec: number;
  /** 断线续传、since 最多往回补多少秒。 */
  bufferSec: number;
  /** 一次连接最多补几条。 */
  backlogMax: number;
  /** 一把 key 最多同时开几条连接。 */
  maxConnectionsPerKey: number;
}

/** status 事件的 data(§24):连上时一条,之后每 statusSec 秒一条。 */
export interface StreamStatus {
  /** 服务端此刻的时间(unix 秒)。 */
  nowSec: number;
  /** 服务端最后一次读到本地表的时刻;落后 nowSec 一分钟以上,说明这台服务器读不了表了。 */
  polledAt: number | null;
  /**
   * 引擎各个循环都在跑(和 /api/signals 的 healthy 同一个判断)。false 的时候流里没有新的,
   * 不代表市场上没有动作。
   */
  healthy: boolean;
  /** 停了的循环。 */
  staleLoops: string[];
  /** 持仓变动比到了哪一刻;null = 还没比过。 */
  movesAt: number | null;
  /** 持仓快照超过 3 小时没更新:这段时间的持仓变动还没有。 */
  movesStale: boolean;
  /**
   * 这一轮里最新的一条 item(不论类型、你的过滤条件之前)第一次被看到的时刻;null = 还没有。
   * 合单事件(order)不算在内。
   */
  lastItemAt: number | null;
}

/** bye 事件的 data(§24):服务端主动断开之前的最后一条。 */
export interface StreamBye {
  /**
   * max_age = 连接到了最长时间,马上重连就行;access_changed = key 吊销了、主人会员到期了、
   * 降成了延迟档或者范围变了,重连会拿到现在的答案(401 / 403,或者新的 hello)。开放集。
   */
  reason: StreamByeReason;
  /** 服务端此刻的时间(unix 秒)。 */
  nowSec: number;
}
