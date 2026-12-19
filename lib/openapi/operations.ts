import { COMBO_MIN_CHOICES, COMBO_STATUS_FILTERS } from "../comboRules";
import {
  DATA_CATEGORY_INTERVALS,
  DATA_CATEGORY_MAX_LEN,
  DATA_DEFAULT_DAYS,
  DATA_INDEX_INTERVALS,
  DATA_MARKET_INTERVALS,
  DATA_MARKETS_DEFAULT_LIMIT,
  DATA_MARKETS_MAX_LIMIT,
  DATA_MAX_DAYS_PARAM,
  DATA_SITE_INTERVALS,
  DATA_WHALES_DEFAULT_LIMIT,
  DATA_WHALES_MAX_LIMIT,
  DATA_PERPS_INSTRUMENT_RE,
  DATA_PERPS_INTERVALS,
  DATA_PERPS_LIQ_DEFAULT_LIMIT,
  DATA_PERPS_LIQ_MAX_LIMIT,
  DATA_PERPS_LIQ_SIDES,
  DATA_PERPS_MAX_MIN_USD,
  DATA_REWARDS_DEFAULT_LIMIT,
  DATA_REWARDS_INTERVALS,
  DATA_REWARDS_MAX_LIMIT,
  DATA_REWARDS_MAX_RATE,
  type DataInterval,
} from "../dataApiRules";
import {
  ORDER_DETAIL_MAX_FILLS,
  ORDER_RATE,
  ORDER_STATE_FILTERS,
  ORDERS_DEFAULT_LIMIT,
  ORDERS_DEFAULT_MIN_USD,
  ORDERS_DEFAULT_SINCE_SEC,
  ORDERS_MAX_BACK_SEC,
  ORDERS_MAX_LIMIT,
  ORDERS_MAX_MIN_USD,
  ORDERS_RATE,
} from "../orders/apiRules";
import { FEED_KINDS } from "../overviewRules";
import {
  STREAM_BUFFER_SEC,
  STREAM_FLOOR_USD,
  STREAM_KINDS,
  STREAM_MAX_MIN_USD,
} from "../streamRules";
import {
  DEFAULT_MIN_WALLETS,
  DEFAULT_MOVE_MIN_USD,
  DEFAULT_MOVE_WINDOW,
  HOLD_FILTERS,
  MIN_WALLET_CHOICES,
  MOVE_KIND_FILTERS,
  MOVE_MIN_USD_CHOICES,
  MOVE_WINDOW_CHOICES,
  SETTLE_FILTERS,
} from "../holdingsRules";

// /api-docs/openapi.json 的路径表:对外契约(docs/api-access.md)里每条 HTTP 端点
// 一行。响应体的形状不在这里写 —— `ok` 只点一个 lib/contractResponses 的类型名,
// schema 由 scripts/openapi 从类型生成。这里只写类型表达不了的部分:路径、参数、
// 鉴权、可能的错误状态码、指回文档哪一节。
//
// 参数的取值集合尽量直接引用路由用的同一份常量(只引零依赖的 rules 模块,文档
// 路由不必为一张表把整个数据层拉进来);少数写成字面量的(时段、分类、复盘视图、
// 格式正则),scripts/openapi/openapi.test.ts 对着真实常量钉着。
//
// 账号端点(§17,浏览器会话 cookie)和可嵌入的 HTML 卡片(/embed/*)不进这份描述:
// 前者不是 API key 的接入面,后者不是 JSON。

export type OperationTag =
  | "signals"
  | "lookups"
  | "readings"
  | "data"
  | "stream"
  | "orders"
  | "public";

/** 除 200 外,一个端点可能回的状态码。 */
export type ErrorStatus = 400 | 401 | 403 | 404 | 429 | 500 | 502 | 503;

export interface ParamSpec {
  name: string;
  in: "query" | "path";
  description: string;
  schema: Record<string, unknown>;
}

export interface OperationSpec {
  /** OpenAPI 路径;占位符与 app/ 下的动态目录同名(`{conditionId}` ↔ `[conditionId]`)。 */
  path: string;
  /** HTTP 方法;不写是 get。 */
  method?: "get" | "post";
  /** method 为 post 时:JSON 请求体是 lib/contractResponses 里的哪个类型。 */
  requestBody?: string;
  operationId: string;
  tag: OperationTag;
  summary: string;
  description: string;
  /** docs/api-access.md 里讲这条端点的小节在 /api-docs 上的锚点。 */
  anchor: string;
  /** key = 要 API key;optional = 可带可不带(数据接口,§23);public = 公开。 */
  auth: "key" | "optional" | "public";
  params?: ParamSpec[];
  /**
   * 200 的响应体:lib/contractResponses 导出的类型名;csv = text/csv;sse = Server-Sent
   * Events(text/event-stream),各个事件 data 的类型写在 events 里。
   */
  ok: string;
  /** ok 为 sse 时:事件名 → 它的 data 是 lib/contractResponses 里的哪个类型。 */
  events?: Record<string, string>;
  errors: ErrorStatus[];
  /** 429 带 Retry-After(按 key 限流的按需查询与市场深度卡)。 */
  retryAfter?: boolean;
  /** 某个状态码的响应体不是 ApiError 时,写在这里(类型名)。 */
  errorBodies?: Partial<Record<ErrorStatus, string>>;
  /** 某个状态码的说明要比通用说明更具体时,写在这里。 */
  errorNotes?: Partial<Record<ErrorStatus, string>>;
}

/** 0x + 64 位十六进制;与 lib/contractAccess 的 CONDITION_ID_RE 同一条(测试钉着)。 */
export const CONDITION_ID_PATTERN = "^0x[0-9a-fA-F]{64}$";
/** 0x + 40 位十六进制;与 lib/contractAccess 的 ADDRESS_RE 同一条(测试钉着)。 */
export const ADDRESS_PATTERN = "^0x[0-9a-fA-F]{40}$";
/** 大写先转小写再比;与 lib/eventView 的 EVENT_SLUG_RE 同一条(测试钉着)。 */
export const EVENT_SLUG_PATTERN = "^[A-Za-z0-9][A-Za-z0-9-]{0,199}$";
/** /api/signals 的 windowHours;与路由用的 SIGNAL_WINDOW_HOURS 同一份(测试钉着)。 */
export const SIGNAL_WINDOW_CHOICES = [6, 12, 24, 48];
/** 与 lib/bigWinners 的 WINNERS_PERIODS / WINNERS_CATEGORIES 同一份(测试钉着)。 */
export const WINNER_PERIOD_CHOICES = ["day", "week"];
/** 复盘的标记画法(拆单聚合 S19),和 lib/markerModeRules.ts 的 MARKER_MODES 一致(用例看住)。 */
export const MARKER_MODE_CHOICES = ["fill", "order"];
export const WINNER_CATEGORY_CHOICES = ["overall", "esports", "combos"];

const choice = (
  name: string,
  values: readonly (string | number)[],
  dflt: string | number,
  description: string,
): ParamSpec => ({
  name,
  in: "query",
  description: `${description}非法值静默回落默认值,实际生效的值在响应里回显。`,
  schema: {
    type: typeof dflt === "number" ? "number" : "string",
    enum: [...values],
    default: dflt,
  },
});

const cidPath: ParamSpec = {
  name: "conditionId",
  in: "path",
  description: "市场的 conditionId(0x + 64 位十六进制)。格式不对回 400。",
  schema: { type: "string", pattern: CONDITION_ID_PATTERN },
};
const cidQuery = (what: string): ParamSpec => ({
  name: "conditionId",
  in: "query",
  description: `${what}格式不对回 400(筛错了市场却静默给全榜,比报错更难查)。`,
  schema: { type: "string", pattern: CONDITION_ID_PATTERN },
});
const walletQuery = (what: string): ParamSpec => ({
  name: "wallet",
  in: "query",
  description: `${what}0x + 40 位十六进制,格式不对回 400。`,
  schema: { type: "string", pattern: ADDRESS_PATTERN },
});

const ON_DEMAND =
  "按需向 Polymarket 取数:会背压(429 + Retry-After),也会受上游波动影响。";
const ZERO_UPSTREAM =
  "零上游调用:读本地已持久化的状态,请求不会失败于上游抖动。";
const READING =
  "读物:读引擎定时拍下的本地快照,零上游;数据可以旧(看 stale),不是信号。";
const sharedCache = (ttl: string) =>
  `上游数据经全站一份 ${ttl}的短缓存转述,订阅方再多,上游开销也不涨;最多晚一个缓存周期。`;
const REALTIME_ONLY = "要 realtime tier(此刻的快照,回不到 30 分钟前)。";

// 数据接口(§23)的参数:非法值一律回 400,不静默回落(与上面 choice 的约定不同)。
const DATA_NOTE =
  "数据接口:读本站自己攒的行情序列,零上游;key 可带可不带,带了按会员档给历史深度(§23)。不是信号。";
const dataInterval = (
  offered: readonly DataInterval[],
  extra = "",
): ParamSpec => ({
  name: "interval",
  in: "query",
  description: `粒度:1d 日线 / 1h 小时线 / 5m 5 分钟快照(这条端点给 ${offered.join("、")})。不认识回 400;这一档拿不到回 403,error 写明要哪一档。${extra}`,
  schema: { type: "string", enum: [...offered], default: "1d" },
});
const dataDays: ParamSpec = {
  name: "days",
  in: "query",
  description:
    "往回几天。不是正整数回 400;超过这一档、这种粒度的上限截到上限,实际天数在响应的 days 里回显(上限是 maxDays)。",
  schema: {
    type: "integer",
    minimum: 1,
    maximum: DATA_MAX_DAYS_PARAM,
    default: DATA_DEFAULT_DAYS,
  },
};
const dataLimit = (dflt: number, max: number, what: string): ParamSpec => ({
  name: "limit",
  in: "query",
  description: `${what}不是 1–${max} 的整数回 400。`,
  schema: { type: "integer", minimum: 1, maximum: max, default: dflt },
});
const dataCategory = (what: string): ParamSpec => ({
  name: "category",
  in: "query",
  description: `${what}不分大小写;没有品类的市场叫 other。去掉首尾空白后为空或超过 ${DATA_CATEGORY_MAX_LEN} 个字回 400。`,
  schema: { type: "string", minLength: 1, maxLength: DATA_CATEGORY_MAX_LEN },
});
const indexIdPath = (what: string): ParamSpec => ({
  name: "id",
  in: "path",
  description: `指数的短名(不带版本):smart-buy-share、whale-net-inflow、wipeout-cost、fresh-longshot-bets。${what}不认识的短名、还没公开的指数(fresh-longshot-bets 在运营者打开公开开关之前)回 404。`,
  schema: { type: "string", pattern: "^[a-z0-9-]+(\\.csv)?$" },
});
const perpsInstrument = (what: string): ParamSpec => ({
  name: "instrument",
  in: "query",
  description: `永续品种:小写的交易对,和 /perps 页地址里的一样(btc-usd),不分大小写。${what}格式不对回 400,不认识的品种回 404。`,
  schema: { type: "string", pattern: DATA_PERPS_INSTRUMENT_RE.source },
});
const DATA_ERROR_NOTES: Partial<Record<ErrorStatus, string>> = {
  400: "参数不对。数据接口的参数非法时一律回 400,不静默回落默认值。",
  401: "带了 key 却对不上(错的、已吊销,或主人的会员已到期)。不带 key 不会 401:按免费档给。",
  403: "这一档拿不到要的粒度,error 写明要哪一档。",
  429: "超了每分钟预算(不带 key 按 IP,带 key 按 key),或全站上限。按 Retry-After 退避。",
};

export const OPERATIONS: OperationSpec[] = [
  // ---------------------------------------------------------------- 信号
  {
    path: "/api/signals",
    operationId: "getSignals",
    tag: "signals",
    summary: "主 feed:信号(事件)+ 视图",
    description: `${ZERO_UPSTREAM}服务端内部异常时仍回 200,响应里带 error、healthy 为 false —— 别当成没信号(§11)。30 秒缓存,不做请求数限流。`,
    anchor: "5.-get-apisignals-请求参数",
    auth: "key",
    params: [
      choice(
        "windowHours",
        SIGNAL_WINDOW_CHOICES,
        24,
        "作用于 active[] 与 bus[];不影响 strategies.active(固定 48 小时)、settled(固定 3 天)、record30d(固定 30 天)。",
      ),
    ],
    ok: "SignalsResponse",
    errors: [401, 403],
  },
  {
    path: "/api/signals/list",
    operationId: "listSignals",
    tag: "signals",
    summary: "名录:这把 key 实际收得到哪些信号",
    description: `${ZERO_UPSTREAM}接入前先调一次,确认 key 的范围(§4.1)。`,
    anchor: "4.1-get-apisignalslist-机读版名录",
    auth: "key",
    ok: "SignalCatalogResponse",
    errors: [401, 403, 503],
    errorNotes: { 503: "名录现算失败,稍后重试。" },
  },

  // ---------------------------------------------------------------- 按需查询
  {
    path: "/api/market-card/{conditionId}",
    operationId: "getMarketCard",
    tag: "lookups",
    summary: "单市场深度卡",
    description: `${ON_DEMAND}要 market 范围,${REALTIME_ONLY}深度卡不是信号:没有事件 id、不可被推送(§14)。`,
    anchor: "14.-get-apimarket-cardcid-按需查询-市场深度卡",
    auth: "key",
    params: [cidPath],
    ok: "MarketCardResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorBodies: { 429: "MarketCardBusy" },
    errorNotes: {
      429: "上游预算用完:背压不是故障,按 Retry-After 退避。",
    },
  },
  {
    path: "/api/market-card/{conditionId}/holders",
    operationId: "getMarketHolders",
    tag: "lookups",
    summary: "市场两边的头部持有人,聪明钱标出来",
    description: `${ON_DEMAND}要 market 范围,${REALTIME_ONLY}`,
    anchor: "get-apimarket-cardcidholders",
    auth: "key",
    params: [cidPath],
    ok: "MarketHoldersResponse",
    errors: [400, 401, 403, 429, 500, 502],
    retryAfter: true,
  },
  {
    path: "/api/market-card/{conditionId}/pretrade",
    operationId: "getMarketPretrade",
    tag: "lookups",
    summary:
      "下单前的六个读数:聪明钱两边、鲸鱼净买入、前十大、水下、盘口深度、到期年化",
    description: `${ON_DEMAND}要 market 范围,${REALTIME_ONLY}持有人名单与盘口与网页共用缓存;某一格读不到只空那一格(unavailable 写原因),不整体失败。`,
    anchor: "get-apimarket-cardcidpretrade",
    auth: "key",
    params: [cidPath],
    ok: "MarketPretradeResponse",
    errors: [400, 401, 403, 404, 429, 500],
    retryAfter: true,
    errorNotes: { 404: "不认识这个市场(本地和 gamma 都查不到)。" },
  },
  {
    path: "/api/market-card/{conditionId}/resolution",
    operationId: "getMarketResolution",
    tag: "lookups",
    summary: "市场走到 UMA 结算的哪一步",
    description: `${ON_DEMAND}要 market 范围,${REALTIME_ONLY}`,
    anchor: "get-apimarket-cardcidresolution",
    auth: "key",
    params: [cidPath],
    ok: "MarketResolutionResponse",
    errors: [400, 401, 403, 429, 500, 502],
    retryAfter: true,
  },
  {
    path: "/api/market-card/{conditionId}/replay",
    operationId: "getMarketReplay",
    tag: "lookups",
    summary: "复盘:价格曲线 + 本站告警 + 大额成交",
    description: `${ON_DEMAND}要 market 范围,${REALTIME_ONLY}画图用的大块序列,MCP 不做成工具。`,
    anchor: "get-apimarket-cardcidreplay",
    auth: "key",
    params: [
      cidPath,
      {
        name: "view",
        in: "query",
        description:
          "7d = 近 7 天(1 分钟曲线 + 大额成交);full = 全程。默认 7d,收盘早于 7 天前的市场直接给 full;非法值回落默认,实际给的是哪种看响应里的 view。",
        schema: { type: "string", enum: ["7d", "full"] },
      },
      {
        name: "markers",
        in: "query",
        description:
          "fill = 每条告警一个标记(默认,和以前一样);order = 大单和聪明钱的告警按合单归并,一张合单一个标记,每个标记多出 fills、durationSec、orderId。非法值回落默认。",
        schema: { type: "string", enum: MARKER_MODE_CHOICES },
      },
    ],
    ok: "MarketReplayResponse",
    errors: [400, 401, 403, 404, 429, 500, 502],
    retryAfter: true,
    errorNotes: { 404: "拿不到这个市场的 token 元数据,画不了曲线。" },
  },
  {
    path: "/api/wallet-card/{address}/pnl",
    operationId: "getWalletPnl",
    tag: "lookups",
    summary: "钱包盈亏拆解:持仓 vs 返佣奖励,全口径 vs 主页口径",
    description: `${ON_DEMAND}要 wallet 范围,${REALTIME_ONLY}`,
    anchor: "get-apiwallet-cardaddresspnl",
    auth: "key",
    params: [
      {
        name: "address",
        in: "path",
        description: "钱包地址(0x + 40 位十六进制)。格式不对回 400。",
        schema: { type: "string", pattern: ADDRESS_PATTERN },
      },
    ],
    ok: "WalletPnlResponse",
    errors: [400, 401, 403, 429, 500, 502],
    retryAfter: true,
  },
  {
    path: "/api/wallets/intel",
    method: "post",
    requestBody: "WalletIntelRequest",
    operationId: "postWalletsIntel",
    tag: "lookups",
    summary:
      "一批钱包(最多 100 个)的本站读数:成绩、聪明钱池、标签、跟单结论、首次出现",
    description: `${ZERO_UPSTREAM}要 wallet 范围,${REALTIME_ONLY}有套餐的 key 要 Pro 及以上;老 key 按主人的会员档折算(dev 可用,paid 不可用)。计量和限速都按去重后的地址数扣。本站没见过的地址回 known: false,不去上游补。`,
    anchor: "post-apiwalletsintel",
    auth: "key",
    ok: "WalletIntelResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: {
      400: "请求体不是 { addresses: [...] }、为空、去重后超过 100 个,或者有一个地址格式不对(error 写明是第几个)。",
      403: "key 没有 wallet 范围、不是 realtime tier,或者套餐(老 key 按会员档折算)不含钱包情报;套餐的 403 带 plan 和 requiredPlan。",
    },
  },
  {
    path: "/api/event-card/{slug}",
    operationId: "getEventCard",
    tag: "lookups",
    summary: "事件卡:一个事件的子市场并排",
    description: `${ON_DEMAND}要 market 范围,${REALTIME_ONLY}负风险事件的价格加总、24 小时大额流向、聪明钱持仓、未平仓量与本站告警(§22)。`,
    anchor: "get-apievent-cardslug",
    auth: "key",
    params: [
      {
        name: "slug",
        in: "path",
        description:
          "polymarket.com/event/ 后面那一段:字母、数字和连字符,最长 200,大写先转小写。格式不对回 400。",
        schema: { type: "string", pattern: EVENT_SLUG_PATTERN },
      },
    ],
    ok: "EventCardResponse",
    errors: [400, 401, 403, 404, 429, 500, 502],
    retryAfter: true,
    errorNotes: {
      404: "gamma 上没有这个事件(开着的和已结束的都查过);查无结果也缓存 60 秒。",
      502: "gamma 事件行这次没取到,失败不缓存,稍后重试。",
    },
  },

  // ---------------------------------------------------------------- 读物
  {
    path: "/api/holdings-board",
    operationId: "getHoldingsBoard",
    tag: "readings",
    summary: "聪明钱持仓榜(每小时一张快照)",
    description: `${READING}${REALTIME_ONLY}不需要范围,不限流。`,
    anchor: "get-apiholdings-board",
    auth: "key",
    params: [
      choice(
        "hold",
        HOLD_FILTERS,
        "all",
        "fresh = 这一边所有钱包都是 7 天内首次建仓;long = 都已拿了 30 天以上。",
      ),
      choice(
        "minWallets",
        MIN_WALLET_CHOICES,
        DEFAULT_MIN_WALLETS,
        "至少有一边达到这么多个钱包。",
      ),
      choice(
        "settlement",
        SETTLE_FILTERS,
        "all",
        "active = 只看前列市场里在挑战期、被质疑或交了 UMA 投票的。",
      ),
      cidQuery("只看这一个市场;与其余筛选是「且」。"),
    ],
    ok: "HoldingsBoardResponse",
    errors: [400, 401, 403, 500],
  },
  {
    path: "/api/holdings-moves",
    operationId: "getHoldingsMoves",
    tag: "readings",
    summary: "持仓变动流:建仓、加仓、减仓、清仓",
    description: `${READING}${REALTIME_ONLY}不需要范围,不限流。summary 不看 kind:筛了一类,其余几类的笔数照样给。`,
    anchor: "get-apiholdings-moves",
    auth: "key",
    params: [
      choice(
        "kind",
        MOVE_KIND_FILTERS,
        "all",
        "只看一类:open 新开 / add 加仓 / reduce 减仓 / exit 清仓。",
      ),
      choice(
        "windowHours",
        MOVE_WINDOW_CHOICES,
        DEFAULT_MOVE_WINDOW,
        "时间窗:从 snapshotAt 往回这么多小时(不是从此刻)。",
      ),
      choice(
        "minUsd",
        MOVE_MIN_USD_CHOICES,
        DEFAULT_MOVE_MIN_USD,
        "单笔金额下限(美元)。",
      ),
      walletQuery("只看这个钱包。"),
      cidQuery("只看这个市场;各个筛选之间都是「且」。"),
    ],
    ok: "HoldingsMovesResponse",
    errors: [400, 401, 403, 500],
  },
  {
    path: "/api/combo-radar",
    operationId: "getComboRadar",
    tag: "readings",
    summary: "组合单(串关)雷达与结算战绩",
    description: `${READING}${REALTIME_ONLY}不需要范围,不限流。wallet / conditionId 只筛 fills 与 total,不动 day、markets 与 record。`,
    anchor: "get-apicombo-radar",
    auth: "key",
    params: [
      choice(
        "status",
        COMBO_STATUS_FILTERS,
        "all",
        "open = 还有腿没结算;settled = 赢、输或部分作废。",
      ),
      choice(
        "minUsd",
        COMBO_MIN_CHOICES,
        COMBO_MIN_CHOICES[0],
        "单笔金额下限(美元)。",
      ),
      walletQuery("只看这个钱包的成交。"),
      cidQuery("只看有一条腿押在这个市场上的成交;与 wallet 是「且」。"),
    ],
    ok: "ComboRadarResponse",
    errors: [400, 401, 403, 500],
  },
  {
    path: "/api/big-winners",
    operationId: "getBigWinners",
    tag: "readings",
    summary: "大赢家 × 本站读数",
    description: `${sharedCache("10 分钟")}本站读数每次现读。${REALTIME_ONLY}不需要范围。`,
    anchor: "get-apibig-winners",
    auth: "key",
    params: [
      choice("period", WINNER_PERIOD_CHOICES, "day", "时段。"),
      choice("category", WINNER_CATEGORY_CHOICES, "overall", "分类。"),
    ],
    ok: "BigWinnersResponse",
    errors: [401, 403, 429, 500, 502],
    retryAfter: true,
  },
  {
    path: "/api/oi-history/{conditionId}",
    operationId: "getMarketOiHistory",
    tag: "readings",
    summary: "一个市场近 30 天的未平仓量走势",
    description: `${READING}${REALTIME_ONLY}不需要范围,不限流。这个市场一次读数都没有不是错误:回 200、status 为 none,各数组为空。`,
    anchor: "get-apioi-historycid",
    auth: "key",
    params: [cidPath],
    ok: "OiHistoryResponse",
    errors: [400, 401, 403, 500],
  },

  // ---------------------------------------------------------------- 数据接口
  {
    path: "/api/data/markets",
    operationId: "getDataMarkets",
    tag: "data",
    summary: "总表:行情快照最新一轮的市场",
    description: `${DATA_NOTE}此刻的快照,各档一样(只是限流不同)。60 秒缓存。`,
    anchor: "get-apidatamarkets",
    auth: "optional",
    params: [
      dataCategory("只要这个一级品类的市场。"),
      dataLimit(
        DATA_MARKETS_DEFAULT_LIMIT,
        DATA_MARKETS_MAX_LIMIT,
        "最多给几行(按 24h 成交排)。",
      ),
    ],
    ok: "DataMarketsResponse",
    errors: [400, 401, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },
  {
    path: "/api/data/markets/{conditionId}/history",
    operationId: "getDataMarketHistory",
    tag: "data",
    summary: "市场历史:一个市场的 K 线、成交、未平仓量和大单流向",
    description: `${DATA_NOTE}只给已经过完的那几根。这个市场本站没有序列不是错误:回 200、status 为 none、points 为空。60 秒缓存。`,
    anchor: "get-apidatamarketscidhistory",
    auth: "optional",
    params: [cidPath, dataInterval(DATA_MARKET_INTERVALS), dataDays],
    ok: "DataMarketHistoryResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },
  {
    path: "/api/data/site",
    operationId: "getDataSite",
    tag: "data",
    summary: "全站:未平仓量、PUSD 和按单笔金额分档的大单",
    description: `${DATA_NOTE}到现在之前最后一根过完的为止。60 秒缓存。`,
    anchor: "get-apidatasite",
    auth: "optional",
    params: [dataInterval(DATA_SITE_INTERVALS), dataDays],
    ok: "DataSiteResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },
  {
    path: "/api/data/categories",
    operationId: "getDataCategories",
    tag: "data",
    summary: "品类:每个整点拍的分品类合计",
    description: `${DATA_NOTE}到现在之前最后一根过完的为止。60 秒缓存。`,
    anchor: "get-apidatacategories",
    auth: "optional",
    params: [
      dataInterval(
        DATA_CATEGORY_INTERVALS,
        "1h 要先给 category(一次给全部品类的小时线太大)。",
      ),
      dataDays,
      dataCategory("只要这个一级品类。"),
    ],
    ok: "DataCategoriesResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },
  {
    path: "/api/data/whales",
    operationId: "getDataWhales",
    tag: "data",
    summary: "鲸鱼排行:聪明钱池和四张官方盈利榜",
    description: `${DATA_NOTE}此刻的快照,各档一样(只是限流不同)。评分只给档位(§14)。60 秒缓存。`,
    anchor: "get-apidatawhales",
    auth: "optional",
    params: [
      dataLimit(
        DATA_WHALES_DEFAULT_LIMIT,
        DATA_WHALES_MAX_LIMIT,
        "池子和每张榜最多给几行。",
      ),
    ],
    ok: "DataWhalesResponse",
    errors: [400, 401, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },

  {
    path: "/api/data/index/{id}",
    operationId: "getDataIndex",
    tag: "data",
    summary: "每日指数:一个指数每天定稿的值",
    description: `${DATA_NOTE}只有日线:每个 UTC 日一个值,第二天固定时刻定稿一次、之后不改写;窗口最后一天是最晚能定稿的那天。没有值的天是 null,不是 0(frozenThrough 分清「还没定稿」和「没有数」)。60 秒缓存。`,
    anchor: "get-apidataindexid",
    auth: "optional",
    params: [
      indexIdPath(""),
      dataInterval(DATA_INDEX_INTERVALS),
      dataDays,
      dataCategory(
        "只对 smart-buy-share:只要这个品类的值,别的指数给了回 400;本站没有过这个品类的值时每天都是 null。",
      ),
    ],
    ok: "DataIndexResponse",
    errors: [400, 401, 403, 404, 429, 500],
    retryAfter: true,
    errorNotes: {
      ...DATA_ERROR_NOTES,
      404: "不认识的短名,或者这个指数还没公开。",
    },
  },

  {
    path: "/api/data/rewards",
    operationId: "getDataRewards",
    tag: "data",
    summary: "流动性奖励:此刻有奖励(每天 ≥ $1)的市场",
    description: `${DATA_NOTE}奖励循环每 30 分钟读一次 CLOB 的奖励列表;此刻的快照,各档一样(只是限流不同)。按每天奖励从高到低。不带估算(那是页面上的读数,有自己的门槛)。60 秒缓存。`,
    anchor: "get-apidatarewards",
    auth: "optional",
    params: [
      dataLimit(
        DATA_REWARDS_DEFAULT_LIMIT,
        DATA_REWARDS_MAX_LIMIT,
        "最多给几行(按每天奖励排)。",
      ),
      {
        name: "minRatePerDay",
        in: "query",
        description: `只要每天奖励不少于它的市场(美元)。不是 0–${DATA_REWARDS_MAX_RATE} 的数回 400。`,
        schema: {
          type: "number",
          minimum: 0,
          maximum: DATA_REWARDS_MAX_RATE,
          default: 0,
        },
      },
    ],
    ok: "DataRewardsResponse",
    errors: [400, 401, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },
  {
    path: "/api/data/rewards/{conditionId}/history",
    operationId: "getDataRewardHistory",
    tag: "data",
    summary: "流动性奖励历史:一个市场每天的奖励",
    description: `${DATA_NOTE}只有日线:每个 UTC 日最后一次读到的每天奖励、最大价差、最小份数,只给过完的日子;本站只留 400 天。那天没有读数(不在每天 ≥ $1 的列表里,或者奖励循环没读到)是 null,不是 0。这个市场本站从没记到过奖励不是错误:回 200、points 为空。60 秒缓存。`,
    anchor: "get-apidatarewardscidhistory",
    auth: "optional",
    params: [cidPath, dataInterval(DATA_REWARDS_INTERVALS), dataDays],
    ok: "DataRewardHistoryResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: DATA_ERROR_NOTES,
  },
  {
    path: "/api/data/perps/liquidations",
    operationId: "getDataPerpsLiquidations",
    tag: "data",
    summary: "永续爆仓明细:上游标为爆仓的成交",
    description: `${DATA_NOTE}上游只给保险基金接管的成交打爆仓标记,所以每个数都是下限。新的在前,用响应里的 next 往回翻。往回几天按档给:不带 key 7 天,付费和 dev 90 天(明细只留 90 天)。60 秒缓存。`,
    anchor: "get-apidataperpsliquidations",
    auth: "optional",
    params: [
      perpsInstrument("不给是全部品种。"),
      {
        name: "side",
        in: "query",
        description:
          "被强平的一方:long 多头 / short 空头;不给是两边。别的值回 400。",
        schema: { type: "string", enum: [...DATA_PERPS_LIQ_SIDES] },
      },
      {
        name: "minUsd",
        in: "query",
        description: `名义额不少于它(美元)。不是 0–${DATA_PERPS_MAX_MIN_USD} 的数回 400。`,
        schema: {
          type: "number",
          minimum: 0,
          maximum: DATA_PERPS_MAX_MIN_USD,
          default: 0,
        },
      },
      {
        ...dataDays,
        description:
          "往回几天。不是正整数回 400;超过这一档的上限截到上限(不带 key 7 天,付费和 dev 90 天),实际天数在响应的 days 里回显。",
      },
      dataLimit(
        DATA_PERPS_LIQ_DEFAULT_LIMIT,
        DATA_PERPS_LIQ_MAX_LIMIT,
        "最多给几行。",
      ),
      {
        name: "before",
        in: "query",
        description:
          "翻页:上一页响应里的 next(`<毫秒>:<trade_id>`),只要比它早的。格式不对回 400。",
        schema: { type: "string", pattern: "^\\d{1,16}:\\d{1,16}$" },
      },
    ],
    ok: "DataPerpsLiquidationsResponse",
    errors: [400, 401, 404, 429, 500],
    retryAfter: true,
    errorNotes: { ...DATA_ERROR_NOTES, 404: "不认识的品种。" },
  },
  {
    path: "/api/data/perps/liquidations/history",
    operationId: "getDataPerpsLiqHistory",
    tag: "data",
    summary: "永续成交与爆仓汇总:每小时或每天",
    description: `${DATA_NOTE}每一根:主动买入额、主动卖出额、成交笔数、多头和空头被强平的名义额(下限)、爆仓笔数,带读到了几个小时(hours,0 时各项是 null)。只给过完、读全了的时段;本站只留 400 天。不给品种是全站合计。60 秒缓存。`,
    anchor: "get-apidataperpsliquidationshistory",
    auth: "optional",
    params: [
      dataInterval(DATA_PERPS_INTERVALS),
      dataDays,
      perpsInstrument("不给是全站合计。"),
    ],
    ok: "DataPerpsLiqHistoryResponse",
    errors: [400, 401, 403, 404, 429, 500],
    retryAfter: true,
    errorNotes: { ...DATA_ERROR_NOTES, 404: "不认识的品种。" },
  },

  // ---------------------------------------------------------------- 实时流
  {
    path: "/api/stream",
    operationId: "getStream",
    tag: "stream",
    summary: "实时流:大单和鲸鱼动作(Server-Sent Events)",
    description: `${ZERO_UPSTREAM}${REALTIME_ONLY}首页「鲸鱼动作」那一栏的同一份:服务端每 5 秒看一次本地表,有新的就推。大单(trade)要 large 范围、共识(consensus)要 consensus 范围,其余四类不看范围。合单事件(order,拆单聚合,§25)发 order 事件,data 是合单对象(和 bus[]、webhook、/api/orders/{id} 的 events[] 同一个形状),要点名才推、要 large 范围。key 只认请求头;断线重连带 Last-Event-ID 请求头,同一轮里按序号接着补,不然按时间补(按 key 去重)。全站 50 条连接、每把 key 2 条,每条最长 60 分钟。不保证送达:要保证送达用 webhook。`,
    anchor: "get-apistream",
    auth: "key",
    params: [
      {
        name: "kind",
        in: "query",
        description: `all(默认),或者逗号隔开的几类:${STREAM_KINDS.join(", ")}。all 是鲸鱼动作那六类(${FEED_KINDS.join(", ")}),不含合单事件 order:要它就点名。认不出来回 400;点名要了 key 没有范围的那一类回 403。`,
        schema: { type: "string", default: "all" },
      },
      {
        name: "minUsd",
        in: "query",
        description: `金额不小于它才推(美元;合单事件比的是事件那一刻的链累计)。${STREAM_FLOOR_USD} 到 ${STREAM_MAX_MIN_USD},超出回 400。`,
        schema: {
          type: "number",
          minimum: STREAM_FLOOR_USD,
          maximum: STREAM_MAX_MIN_USD,
          default: STREAM_FLOOR_USD,
        },
      },
      {
        name: "cat",
        in: "query",
        description:
          "只推这个一级品类的市场上的(gamma 的品类名,大小写要一样;other = 在行情快照里但没有品类的)。不带、空的、all 是全部;不在行情快照里的市场和组合单选了品类就不推。",
        schema: { type: "string" },
      },
      {
        name: "since",
        in: "query",
        description: `连上时先补这个时刻(unix 秒)以后的,最多往回 ${STREAM_BUFFER_SEC} 秒(更早的从能补的最早那一刻补起,hello 里写明)。在未来(比如写成了毫秒)回 400。带了能接上的 Last-Event-ID 时不看它。`,
        schema: { type: "integer", minimum: 0 },
      },
    ],
    ok: "sse",
    events: {
      hello: "StreamHello",
      item: "StreamItem",
      order: "StreamOrderEvent",
      status: "StreamStatus",
      bye: "StreamBye",
    },
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: {
      400: "参数不对(kind、minUsd、since 认不出来),一律回 400,不静默回落默认值。",
      403: "feed 未开放、这条端点要 realtime tier,或者点名要了 key 没有范围的那一类(trade、order 要 large,consensus 要 consensus)。error 写明是哪一条。",
      429: "连接满了:这把 key 已经开着 2 条,或者全站 50 条。关掉一条,或者按 Retry-After 退避。",
    },
  },

  // ---------------------------------------------------------------- 合单
  {
    path: "/api/orders",
    operationId: "listOrders",
    tag: "orders",
    summary: "合单列表:每张合单现在的样子",
    description: `${ZERO_UPSTREAM}${REALTIME_ONLY}要 large 范围。按触发时刻倒序,游标翻页;影子期的合单也在,mode 写明。合单事件(刚发生了什么)在 bus[]、webhook 和实时流里,这里回答现在是什么样。每把 key 每分钟 ${ORDERS_RATE.perIp} 次。`,
    anchor: "get-apiorders",
    auth: "key",
    params: [
      {
        name: "since",
        in: "query",
        description: `触发时刻的下限(unix 秒)。默认 ${ORDERS_DEFAULT_SINCE_SEC / 3600} 小时前,最早往回 ${ORDERS_MAX_BACK_SEC / 86_400} 天(更早的截到这里,实际生效的在响应的 since 里回显)。在未来(比如写成了毫秒)回 400。`,
        schema: { type: "integer", minimum: 0 },
      },
      {
        name: "minUsd",
        in: "query",
        description: `这条链此刻的同向累计不低于它(美元)。0 到 ${ORDERS_MAX_MIN_USD},超出回 400。`,
        schema: {
          type: "number",
          minimum: 0,
          maximum: ORDERS_MAX_MIN_USD,
          default: ORDERS_DEFAULT_MIN_USD,
        },
      },
      walletQuery("只看这个钱包的合单。"),
      cidQuery("只看这个市场的合单。"),
      {
        name: "state",
        in: "query",
        description: "open 还在合、closed 已收单、all 不筛。认不出来回 400。",
        schema: {
          type: "string",
          enum: [...ORDER_STATE_FILTERS],
          default: "all",
        },
      },
      {
        name: "limit",
        in: "query",
        description: `一页几行。不是 1–${ORDERS_MAX_LIMIT} 的整数回 400。`,
        schema: {
          type: "integer",
          minimum: 1,
          maximum: ORDERS_MAX_LIMIT,
          default: ORDERS_DEFAULT_LIMIT,
        },
      },
      {
        name: "cursor",
        in: "query",
        description:
          "上一页响应里的 nextCursor,原样带回来(别拼它),连同第一页回显的 since 一起带:不带 since 的话每一页各按自己的时刻算默认窗口,翻得慢了窗口往后挪,最早那头的会翻不到。认不出来回 400。",
        schema: { type: "string" },
      },
    ],
    ok: "OrdersResponse",
    errors: [400, 401, 403, 429, 500],
    retryAfter: true,
    errorNotes: {
      400: "参数不对。这条端点的参数非法时一律回 400,不静默回落默认值。",
      403: "feed 未开放、这条端点要 realtime tier,或者 key 没有 large 范围。error 写明是哪一条。",
      429: `超了这把 key 的每分钟预算(${ORDERS_RATE.perIp} 次)。按 Retry-After 退避。`,
    },
  },
  {
    path: "/api/orders/{id}",
    operationId: "getOrder",
    tag: "orders",
    summary: "一张合单:成交明细、这条链的事件和盘口读数",
    description: `${ZERO_UPSTREAM}${REALTIME_ONLY}要 large 范围。events[] 是这张合单所在那条链的全部事件,和 bus[]、webhook、实时流里的同一个事件逐字段相同。成交明细只留 90 天:第一笔过了 90 天 fills 是 null;最多给 ${ORDER_DETAIL_MAX_FILLS} 笔。每把 key 每分钟 ${ORDER_RATE.perIp} 次。`,
    anchor: "get-apiordersid",
    auth: "key",
    params: [
      {
        name: "id",
        in: "path",
        description:
          "合单编号:/api/orders 的 id,或者合单事件里的 rootId、orderId。不是正整数回 400。",
        schema: { type: "integer", minimum: 1 },
      },
    ],
    ok: "OrderResponse",
    errors: [400, 401, 403, 404, 429, 500],
    retryAfter: true,
    errorNotes: {
      400: "id 不是正整数。",
      403: "feed 未开放、这条端点要 realtime tier,或者 key 没有 large 范围。error 写明是哪一条。",
      404: "没有这张合单。",
      429: `超了这把 key 的每分钟预算(${ORDER_RATE.perIp} 次)。按 Retry-After 退避。`,
    },
  },

  // ---------------------------------------------------------------- 公开端点
  {
    path: "/api/record",
    operationId: "getRecord",
    tag: "public",
    summary: "已公开发布信号的战绩与逐日存证链",
    description: `${ZERO_UPSTREAM}60 秒缓存。服务端内部异常时仍回 200,响应里带 error。`,
    anchor: "get-apirecord",
    auth: "public",
    ok: "RecordResponse",
    errors: [429],
  },
  {
    path: "/api/health",
    operationId: "getHealth",
    tag: "public",
    summary: "引擎存活探针",
    description: "健康回 200,不健康回 503(响应体同形,ok 为 false)。",
    anchor: "get-apihealth",
    auth: "public",
    ok: "HealthResponse",
    errors: [503],
    errorBodies: { 503: "HealthResponse" },
    errorNotes: {
      503: "引擎不健康(有循环心跳过期),或连库都读不到(这时响应体是 HealthUnavailable)。",
    },
  },
  {
    path: "/api/display-loops",
    operationId: "getDisplayLoops",
    tag: "public",
    summary: "展示型循环:持仓 / 组合单 / 未平仓量 / UMA / 行情快照的最近一轮",
    description: ZERO_UPSTREAM,
    anchor: "get-apidisplay-loops",
    auth: "public",
    ok: "DisplayLoopsResponse",
    errors: [500],
  },
  {
    path: "/api/continuity",
    operationId: "getContinuity",
    tag: "public",
    summary: "数据连续性:30 天起算时钟",
    description: ZERO_UPSTREAM,
    anchor: "get-apicontinuity",
    auth: "public",
    ok: "ContinuityResponse",
    errors: [500],
  },
  {
    path: "/api/dataset/record.csv",
    operationId: "getRecordCsv",
    tag: "public",
    summary: "已发布信号全量台账 CSV",
    description: `${ZERO_UPSTREAM}300 秒缓存,每 IP 每分钟 6 次。`,
    anchor: "get-apidatasetrecord.csv",
    auth: "public",
    ok: "csv",
    errors: [429, 500],
  },
  {
    path: "/api/dataset/index/{id}",
    operationId: "getIndexCsv",
    tag: "public",
    summary: "每日指数全部定稿行 CSV",
    description: `${ZERO_UPSTREAM}CC BY 4.0。地址可以带 .csv 结尾。300 秒缓存,每 IP 每分钟 6 次(和战绩台账 CSV 共用)。`,
    anchor: "get-apidatasetindexid-get-embedindexid",
    auth: "public",
    params: [indexIdPath("可以带 .csv 结尾。")],
    ok: "csv",
    errors: [404, 429, 500],
  },
  {
    path: "/api/pulse",
    operationId: "getPulse",
    tag: "public",
    summary: "市场脉搏日榜",
    description: `${ZERO_UPSTREAM}300 秒缓存。conviction / oi 现算失败时为 null,其余照给。`,
    anchor: "get-apipulse",
    auth: "public",
    ok: "PulseResponse",
    errors: [429, 500],
  },
  {
    path: "/api/calibration",
    operationId: "getCalibration",
    tag: "public",
    summary: "市场校准研究",
    description: `${ZERO_UPSTREAM}600 秒缓存。`,
    anchor: "get-apicalibration",
    auth: "public",
    ok: "CalibrationResponse",
    errors: [429, 500],
  },
  {
    path: "/api/upstream",
    operationId: "getUpstreamStatus",
    tag: "public",
    summary: "上游健康度:Polymarket 数据延迟",
    description: `${sharedCache("60 秒")}状态接口没答上来也是一份读数(verdict 为 unreachable),永不 5xx。`,
    anchor: "get-apiupstream",
    auth: "public",
    ok: "UpstreamResponse",
    errors: [],
  },
  {
    path: "/api/upstream/history",
    operationId: "getUpstreamHistory",
    tag: "public",
    summary: "上游延迟:近 24 小时逐分钟",
    description: `${ZERO_UPSTREAM}画图用的大块序列,MCP 不做成工具。`,
    anchor: "get-apiupstreamhistory",
    auth: "public",
    ok: "UpstreamHistoryResponse",
    errors: [500],
  },
  {
    path: "/api/record/radar",
    operationId: "getSettlementRadar",
    tag: "public",
    summary: "结算雷达:已发布未结算信号的 UMA 进度",
    description: sharedCache("120 秒"),
    anchor: "get-apirecordradar",
    auth: "public",
    ok: "SettlementRadarResponse",
    errors: [429, 500],
  },
];

/** webhook(§10):本站 POST 到订阅方登记的 URL。 */
export interface WebhookSpec {
  name: string;
  summary: string;
  description: string;
  /** 请求体:lib/contractResponses 导出的类型名。 */
  body: string;
  /** x-signal-event 头的取值。 */
  events: string[];
}

export const WEBHOOKS: WebhookSpec[] = [
  {
    name: "strategySignal",
    summary: "② 策略事件推送:买入 entry / 兑现 settle",
    description:
      "与 /api/signals 的 strategies.events[] 逐条同构。event 是开放集:未知值请跳过并记日志,别回 4xx(4xx = 永久拒收)。请按 strategy.code 分派,别按 strategy.id。",
    body: "SignalEventV1",
    events: ["entry", "settle"],
  },
  {
    name: "busSignal",
    summary: "① 原始事件推送:bus",
    description:
      "bus 与 /api/signals 的 bus[] 单条完全同形。只投登记之后的事件,不回灌;每端点每轮最多 10 条。",
    body: "BusEventV1",
    events: ["bus"],
  },
];
