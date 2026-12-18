// Nansen 预测市场接口迁移对照(Y30,T26)。客户端安全:纯数据,不 import 数据库。
//
// 清单来源:Nansen 自己的更新日志「06-11-2026: Prediction Market retirement」(2026-12-17 读),
// 12 个接口全部是 POST、都在 /api/v1/prediction-market/ 下,2026-12-04 下线,Nansen 写明没有替代接口。
// 这里只照它的路径和 MCP 工具名列出来,不替它解释每个接口当时回什么;右边是本站对外接口里
// 最接近的那一个,和它实际给的是什么。没有等价的照实写「没有」(status none,ours 可以是 null,
// 也可以指一个只答一部分问题的接口,note 里写清差在哪)。
// 改这张表要同时看 lib/nansenMigration.test.ts:每个 ours 必须在契约路径表 OPERATIONS 里。

export const NANSEN_SOURCE_URL =
  "https://docs.nansen.ai/api/changelog/06-11-2026-prediction-market-retirement";
export const NANSEN_SOURCE_TITLE = "06-11-2026: Prediction Market retirement";
/** 我们读那一页的日子(UTC)。 */
export const NANSEN_READ_ON = "2026-12-17";
/** Nansen 写的下线日。 */
export const NANSEN_RETIRED_ON = "2026-12-04";
export const NANSEN_PREFIX = "/api/v1/prediction-market";

/** same = 本站有回答同一个问题的接口;partial = 只答一部分;none = 没有。 */
export type MigrationStatus = "same" | "partial" | "none";

export interface MigrationRow {
  /** Nansen 的路径,接在 NANSEN_PREFIX 后面。 */
  nansenPath: string;
  /** Nansen 更新日志里写的对应 MCP 工具。 */
  nansenTool: string;
  status: MigrationStatus;
  /** 本站对外接口(必须是契约路径表里的一条);null = 连部分对应的都没有。 */
  ours: { method: "get" | "post"; path: string } | null;
  /** 中文,字典键;英文在 lib/i18n/dict/developers.ts。 */
  note: string;
}

export const NANSEN_ROWS: MigrationRow[] = [
  {
    nansenPath: "/categories",
    nansenTool: "prediction_market_screener",
    status: "partial",
    ours: { method: "get", path: "/api/data/categories" },
    note: "本站给的是每个品类每个整点拍的合计，品类名在里面；没有单独的品类清单接口。",
  },
  {
    nansenPath: "/market-screener",
    nansenTool: "prediction_market_screener",
    status: "same",
    ours: { method: "get", path: "/api/data/markets" },
    note: "最新一轮行情快照里的市场（按 24 小时成交额排前 1,000 个），每 5 分钟一轮。",
  },
  {
    nansenPath: "/event-screener",
    nansenTool: "prediction_market_screener",
    status: "none",
    ours: { method: "get", path: "/api/event-card/{slug}" },
    note: "没有事件列表接口。点名一个事件时，事件卡给它全部子市场并排。",
  },
  {
    nansenPath: "/ohlcv",
    nansenTool: "prediction_market_ohlcv",
    status: "same",
    ours: { method: "get", path: "/api/data/markets/{conditionId}/history" },
    note: "一个市场的 K 线，另带成交、未平仓量和大单流向；只给已经过完的那几根。",
  },
  {
    nansenPath: "/orderbook",
    nansenTool: "prediction_market_orderbook",
    status: "none",
    ours: { method: "get", path: "/api/market-card/{conditionId}/pretrade" },
    note: "没有完整盘口。交易前读数里有第一个结果上下 2¢ 的盘口深度合计。",
  },
  {
    nansenPath: "/trades-by-market",
    nansenTool: "prediction_market_trades",
    status: "partial",
    ours: { method: "get", path: "/api/market-card/{conditionId}/replay" },
    note: "只有大额成交（复盘里的大单，近 7 天或全程），没有逐笔全部成交。",
  },
  {
    nansenPath: "/top-holders",
    nansenTool: "prediction_market_top_holders",
    status: "same",
    ours: { method: "get", path: "/api/market-card/{conditionId}/holders" },
    note: "两边的头部持有人，聪明钱标出来。",
  },
  {
    nansenPath: "/pnl-by-market",
    nansenTool: "prediction_market_pnl_leaderboard",
    status: "none",
    ours: null,
    note: "没有一个市场内的盈亏排行。",
  },
  {
    nansenPath: "/position-detail",
    nansenTool: "prediction_market_position_detail",
    status: "none",
    ours: null,
    note: "没有单个仓位的明细接口。",
  },
  {
    nansenPath: "/trades-by-address",
    nansenTool: "prediction_market_address_trades",
    status: "none",
    ours: null,
    note: "没有按地址查成交的接口。",
  },
  {
    nansenPath: "/address-summary",
    nansenTool: "prediction_market_address_summary",
    status: "same",
    ours: { method: "post", path: "/api/wallets/intel" },
    note: "一次最多 100 个地址：成绩、聪明钱分档、标签、跟单结论。只读本站自己的库。",
  },
  {
    nansenPath: "/pnl-by-address",
    nansenTool: "prediction_market_address_pnl",
    status: "same",
    ours: { method: "get", path: "/api/wallet-card/{address}/pnl" },
    note: "一个钱包逐日的盈亏，持仓盈亏和返佣奖励分开，全口径和主页口径并排。",
  },
];
