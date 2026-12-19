// 上游停用登记(下一轮脑暴 W10,2026-12-11)。
//
// 本站用到的每条上游路由(和几处要跟着官方公告改的字段)一行:谁在用、现在是什么状态、官方公告
// 的继任者、公告和停用的日子、本站迁没迁。起因是两件事:CLOB 的价格历史 9-04 就公告了继任者
// (/v2/prices-history),没给日期,12-11 直接答 410,本站当天才迁(PR #194);gamma 的旧
// /markets、/events 响应头写着 Sunset 2026-05-01,过了两百多天还在答,本站只拿它们做兜底。
// 这两类事以前只散在代码注释和金丝雀 issue 里,没有一处能一眼看出「谁已经公告了继任者、本站还没迁」。
//
// 谁读它:
//   - 每天的金丝雀报告(lib/upstreamCanary.ts renderReport)列出要人看的行,弃用提示出现在
//     登记里没标弃用的路由上、或者这一轮碰到了没登记的路由,都在报告里点出来;
//   - /manage 健康度的上游调用卡下面列出要人看的行。
// 完整性由测试守着:金丝雀对着假上游跑一整轮,碰到的每条路由都要在这里找得到
// (lib/upstreamCanaryProbes.test.ts)。新接一条上游路由,先在这里加一行。
//
// 纯数据和纯函数,不打上游。日期一律 UTC 的 YYYY-MM-DD。

export type RouteState =
  /** 现行,官方没说要换。 */
  | "current"
  /** 官方公告了继任者或者标了弃用,还在答。 */
  | "deprecated"
  /** 已经下线(410 或者整个主机关了)。 */
  | "retired";

export type RouteMigration =
  /** 已经换到继任者(或者本来就不用了)。 */
  | "done"
  /** 主路径已经换了,旧的只做兜底或者并排比对。 */
  | "fallback"
  /** 还在用旧的。 */
  | "pending"
  /** 现行路由,不用迁。 */
  | "n/a";

export interface UpstreamRoute {
  /**
   * host + path(和金丝雀的 routeOf 同一个写法,不带查询串);路径里会变的一段写成 {名字},
   * 例如 `clob.polymarket.com/markets/{id}`。字段级的登记写成 `route#字段`。
   */
  route: string;
  /** 本站谁在用,一句话。 */
  usedBy: string;
  state: RouteState;
  migration: RouteMigration;
  /** 官方公告的继任者;没有是 undefined。 */
  successor?: string;
  /** 公告继任者或者标弃用的那天。 */
  announced?: string;
  /** 停用日(响应头的 Sunset 或者公告里的日子);下线了的写下线那天。 */
  sunset?: string;
  /** 补充:证据、PR、要注意的事。 */
  note?: string;
}

const DATA = "data-api.polymarket.com";
const GAMMA = "gamma-api.polymarket.com";
const CLOB = "clob.polymarket.com";

const v2 = (path: string, usedBy: string, note?: string): UpstreamRoute => ({
  route: `${DATA}/v2/${path}`,
  usedBy,
  state: "current",
  migration: "n/a",
  ...(note ? { note } : {}),
});

/** 登记表。先按主机,再按路径;停用的、下线的排在各自主机的最后。 */
export const UPSTREAM_ROUTES: readonly UpstreamRoute[] = [
  // ---- Data API v2(v1 2026-11-02 起答 410,见最后一组) ----
  v2("trades", "大额成交流、单个市场的成交、点名补读、对手盘"),
  v2("leaderboard", "官方盈利榜、钱包池补种"),
  v2("biggest-winners", "本周大赢家"),
  v2("status", "上游自报延迟(/status 的曲线)"),
  v2("activity", "钱包档案的成交记录、钱包第一笔活动"),
  v2("activity/combos", "组合单的腿"),
  v2("positions", "持仓快照、钱包在一个市场的仓、已平仓、已结算未赎回"),
  {
    route: `${DATA}/v2/positions#metadata`,
    usedBy: "只读比对:metadata.module 和本站的组合单推断(/manage 健康度)",
    state: "current",
    migration: "n/a",
    announced: "2026-12-15",
    note: "module 取 v1_ctf / binary / neg_risk / combo / directional;instrument 只在 directional 盘上",
  },
  v2("positions/combos", "组合单的腿"),
  v2("positions/snapshot", "钱包页的持仓日历(某个已收盘 UTC 日的仓)"),
  v2("user-stats", "交易过的市场数(做市商判定)"),
  v2("user-pnl", "盈亏曲线和净盈亏(评分)"),
  v2("value", "钱包总资产(档案)"),
  v2("holders", "市场持有人、结算清零记录、持仓成本分布、做市商库存"),
  v2("oi", "未平仓量(每个市场和全站)"),
  v2("resolutions", "结算进度、结算口径核对"),
  v2("tokens", "结算口径核对"),
  v2(
    "prices-history",
    "告警价格、markout、可跟性的 1/5/15 分钟价、复盘、持仓当前价",
    "2026-12-11 接替 CLOB /prices-history(PR #194);一分钟网格至少留 7 天,金丝雀每天验",
  ),
  {
    // 不写成 {名字}:那样会把 data-api 上任何没登记的新路由都认成这一行。
    route: `${DATA}/(v1 的全部路由)`,
    usedBy: "(全部换到 v2)",
    state: "retired",
    migration: "done",
    successor: `${DATA}/v2/*`,
    sunset: "2026-11-02",
    note: "v1 路由 2026-11-02 起答 410",
  },

  // ---- gamma ----
  {
    route: `${GAMMA}/markets/keyset`,
    usedBy: "市场元数据、结算判定、全市场快照、链接解析、负风险标记",
    state: "current",
    migration: "n/a",
  },
  {
    route: `${GAMMA}/events/keyset`,
    usedBy: "事件分类、涨跌盘发现、事件总表",
    state: "current",
    migration: "n/a",
  },
  {
    route: `${GAMMA}/market-clarifications`,
    usedBy: "结算说明(市场卡、个人规则,W3)",
    state: "current",
    migration: "n/a",
    note: "2026-11-25 上线;offset 翻页,按 id 从新到旧",
  },
  {
    route: `${GAMMA}/comments`,
    usedBy:
      "持仓者发言(/voices、市场卡、个人规则,T37):按事件数字 id 读,带持仓、只要持有人",
    state: "current",
    migration: "n/a",
    note: "parent_entity_type 只认 Event / Series / market,按 market 问回 4xx;positionSize 是 6 位小数的整数字符串(12-18 实读)",
  },
  {
    route: `${GAMMA}/markets`,
    usedBy: "keyset 失败时的兜底、金丝雀的并排比对",
    state: "deprecated",
    migration: "fallback",
    successor: `${GAMMA}/markets/keyset`,
    sunset: "2026-05-01",
    note: "响应头 Deprecation: true、Sunset 2026-05-01、Warning「use /markets/keyset」;过了停用日还在答,随时可能关",
  },
  {
    route: `${GAMMA}/events`,
    usedBy: "keyset 失败时的兜底、金丝雀的并排比对",
    state: "deprecated",
    migration: "fallback",
    successor: `${GAMMA}/events/keyset`,
    sunset: "2026-05-01",
    note: "响应头 Deprecation: true、Sunset 2026-05-01、Warning「use /events/keyset」;过了停用日还在答,随时可能关",
  },

  // ---- CLOB ----
  {
    route: `${CLOB}/book`,
    usedBy: "纸面跟单的卖盘、合单推送的现价段、尾盘年化",
    state: "current",
    migration: "n/a",
  },
  {
    route: `${CLOB}/rewards/markets/multi`,
    usedBy: "流动性奖励（Z3）：每 30 分钟按每日奖励从高到低翻一遍有奖励的市场",
    state: "current",
    migration: "n/a",
    note: "page_size 最多 500；next_cursor 是偏移量的 base64，翻到头是 LTE=；列表在变，跨页会重复或漏一两行（12-18）",
  },
  {
    route: `${CLOB}/books`,
    usedBy: "流动性奖励的估算（Z4）：每 30 分钟 POST 一次，一批 50 个 token，读每日奖励前 200 的市场的盘口",
    state: "current",
    migration: "n/a",
    note: "POST，正文是 [{token_id}]；回来的顺序和问的不一样，按 asset_id 对回去；一个市场两个结果的盘口互为镜像，只读第一个（12-18）",
  },
  {
    route: "ws-subscriptions-clob.polymarket.com/ws/market",
    usedBy: "涨跌盘记录器(实时盘口)",
    state: "current",
    migration: "n/a",
    note: "2026-11-30 起连满 24 小时断开(记录器会重连)",
  },
  {
    route: "ws-subscriptions-clob.polymarket.com/ws/market#hash",
    usedBy: "(本站不读)",
    state: "deprecated",
    migration: "n/a",
    successor: "epoch + seq",
    announced: "2026-12-09",
    sunset: "2026-12-29",
    note: "book / price_changes 的 hash 从 12-29 起是空串;记录器不读它",
  },
  {
    route: "ws-subscriptions-clob.polymarket.com/ws/market#epoch+seq",
    usedBy: "涨跌盘记录器的补漏检测(跳号、换代就退订再订阅、等新的全量)",
    state: "current",
    migration: "n/a",
    announced: "2026-12-09",
    note: "12-14 起有;同一资产同一代逐条 +1,实时 book 的 seq 等于最后一条变化,订阅时的首份 book 不带(PR 金丝雀 12-17)",
  },
  {
    route: "gateway.polymarket.us/v1/{path}",
    usedBy: "美国站探针 us-gateway(只看字段和能不能按 slug 对上国际站,本站不接)",
    state: "current",
    migration: "n/a",
    note: "公开网关不要 key;开发环境连不上。按 docs.polymarket.us 写,PR 探针 us-gateway(CANARY_US_PASS)",
  },
  {
    route: "sports-api.polymarket.com/ws",
    usedBy: "比分流录制器(体育盘的比分时间线,只做展示)",
    state: "current",
    migration: "n/a",
    note: "按文档写,开发环境连不上;官方说比分仅供参考、可能延迟或有误。PR 探针 ws-sports(CANARY_SPORTS_PASS)",
  },
  {
    route: `${CLOB}/prices-history`,
    usedBy: "(已换到 /v2/prices-history)",
    state: "retired",
    migration: "done",
    successor: `${DATA}/v2/prices-history`,
    announced: "2026-09-04",
    sunset: "2026-12-11",
    note: "公告了继任者没给日子,12-11 直接答 410;当天迁走(PR #194)",
  },
  {
    route: `${CLOB}/batch-prices-history`,
    usedBy: "(本站没用过)",
    state: "retired",
    migration: "n/a",
    successor: `${DATA}/v2/prices-history`,
    sunset: "2026-12-11",
  },

  // ---- Polygon 公共节点(PUSD 余额和总量) ----
  {
    route: "polygon-bor-rpc.publicnode.com/",
    usedBy:
      "PUSD 余额和总量(首选节点);疑似同一人的入金(eth_getLogs,往回 14 天能读)",
    state: "current",
    migration: "n/a",
  },
  {
    route: "1rpc.io/matic",
    usedBy:
      "PUSD 余额和总量(第二个节点);疑似同一人的入金(eth_getLogs 一次只认 50 块,只是兜底)",
    state: "current",
    migration: "n/a",
    note: "12-11 金丝雀读总量超时过一次,本站会退到下一个",
  },

  // ---- 官方文档(金丝雀读变更日志) ----
  {
    route: "docs.polymarket.com/changelog{file}",
    usedBy: "金丝雀的变更日志探针",
    state: "current",
    migration: "n/a",
  },

  // ---- Polymarket 永续(Y5,公开,无鉴权) ----
  {
    route: "api.perpetuals.polymarket.com/v1/info/tickers",
    usedBy: "永续采集:每个品种的指数价、标记价、未平仓、多空人数、资金费率",
    state: "current",
    migration: "n/a",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/largest-positions",
    usedBy: "永续采集:每个品种的前 1,000 名大户仓位",
    state: "current",
    migration: "n/a",
    note: "instrument_id 必填,不带回 client_error",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/exchange-stats",
    usedBy: "永续采集:全站成交额、未平仓、手续费",
    state: "current",
    migration: "n/a",
    note: "start_timestamp、end_timestamp(毫秒)必填",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/leaderboard",
    usedBy: "永续钱包榜(阶段 4)",
    state: "current",
    migration: "n/a",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/instruments",
    usedBy: "永续采集:品种信息(品类、最高杠杆、分档、结算间隔、开盘时刻 opens_at),每小时一次",
    state: "current",
    migration: "n/a",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/statistics",
    usedBy: "永续采集:每个品种的 24 小时成交额和开盘价,每轮大户仓位一次",
    state: "current",
    migration: "n/a",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/portfolio",
    usedBy: "永续钱包页和误报核对:一个地址的权益和持仓",
    state: "current",
    migration: "n/a",
    note: "address 必填;权重 5,和钱包页共用全站每分钟 30 次的预算",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/leaderboard/wins",
    usedBy: "永续排行榜的「单笔盈利」页签(Z2)",
    state: "current",
    migration: "n/a",
    note: "limit 只收 1–100,不认 offset",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/funding",
    usedBy: "永续采集:第一次见到一个品种时往回补 30 天资金费率结算记录(Z2)",
    state: "current",
    migration: "n/a",
    note: "按 start_timestamp / end_timestamp 时间窗翻页;带 cursor 回 400",
  },
  {
    route: "api.perpetuals.polymarket.com/v1/info/trades",
    usedBy: "永续成交与爆仓(Z5):每 2 分钟往后读成交,存上游标了爆仓的成交、≥ $5 万的成交和小时汇总",
    state: "current",
    migration: "n/a",
    note: "instrument_id 必填;sort=asc 加 start_timestamp(含这一毫秒)跟 cursor 翻页,一页 100 行;权重 10",
  },

  // ---- Kalshi(跨平台价差) ----
  {
    route: "external-api.kalshi.com/trade-api/v2/{path}",
    usedBy: "跨平台价差:交易所状态、事件、市场、按票号一批读",
    state: "current",
    migration: "n/a",
  },
  {
    route: "kalshi.com/markets/{slug}",
    usedBy: "跨平台价差页链回 Kalshi 的市场页(金丝雀只验链接打不打得开)",
    state: "current",
    migration: "n/a",
  },
  {
    route: "api.elections.kalshi.com/trade-api/v2/{path}",
    usedBy: "金丝雀的旧主机探针(本站主路径不用)",
    state: "current",
    migration: "n/a",
    note: "官方说旧主机「也支持」;只拿来看它还答不答",
  },
];

/** 一行要不要人看:公告了继任者或标了弃用、还没完全迁走;或者已经下线、本站还在用。 */
export function needsAttention(r: UpstreamRoute): boolean {
  if (r.migration === "done" || r.migration === "n/a") return false;
  return r.state !== "current";
}

/** 要人看的行,登记顺序。 */
export function attentionRoutes(
  routes: readonly UpstreamRoute[] = UPSTREAM_ROUTES,
): UpstreamRoute[] {
  return routes.filter(needsAttention);
}

const patternCache = new Map<string, RegExp>();

/** 登记里的写法 → 正则:{名字} 匹配一段或多段路径,`#字段` 那种字段级的行不参加匹配。 */
function patternOf(route: string): RegExp | null {
  if (route.includes("#")) return null;
  let re = patternCache.get(route);
  if (!re) {
    const body = route
      .split(/\{[^}]+\}/)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^?#]+");
    re = new RegExp(`^${body}$`);
    patternCache.set(route, re);
  }
  return re;
}

/**
 * 一条实际请求的路由(host + path,金丝雀 routeOf 的写法)对应登记里的哪一行:先找写法完全
 * 一样的,再按 {名字} 匹配;找不到是 null。
 */
export function findRoute(
  route: string,
  routes: readonly UpstreamRoute[] = UPSTREAM_ROUTES,
): UpstreamRoute | null {
  const exact = routes.find((r) => r.route === route);
  if (exact) return exact;
  for (const r of routes) {
    const re = patternOf(r.route);
    if (re && re.test(route)) return r;
  }
  return null;
}

/** 停用日离 nowSec 那个 UTC 日还有几天(当天是 0,过了是负数);没有停用日或者写错了是 null。 */
export function daysToSunset(
  r: Pick<UpstreamRoute, "sunset">,
  nowSec: number,
): number | null {
  if (!r.sunset) return null;
  const at = Date.parse(`${r.sunset}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  const today = Math.floor(nowSec / 86_400) * 86_400;
  return Math.round((at / 1000 - today) / 86_400);
}

const STATE_TEXT: Record<RouteState, string> = {
  current: "现行",
  deprecated: "已公告停用",
  retired: "已下线",
};

const MIGRATION_TEXT: Record<RouteMigration, string> = {
  done: "已迁走",
  fallback: "只做兜底",
  pending: "还没迁",
  "n/a": "不用迁",
};

/** 一行的说法:「gamma-api.polymarket.com/markets · 已公告停用 · 只做兜底 · 继任者 … · 停用日 2026-05-01(已过 224 天)」。 */
export function routeLine(r: UpstreamRoute, nowSec: number): string {
  const parts = [r.route, STATE_TEXT[r.state], MIGRATION_TEXT[r.migration]];
  if (r.successor) parts.push(`继任者 ${r.successor}`);
  if (r.announced) parts.push(`公告于 ${r.announced}`);
  const d = daysToSunset(r, nowSec);
  if (r.sunset) {
    parts.push(
      d == null
        ? `停用日 ${r.sunset}`
        : d < 0
          ? `停用日 ${r.sunset}(已过 ${-d} 天)`
          : d === 0
            ? `停用日 ${r.sunset}(就是今天)`
            : `停用日 ${r.sunset}(还有 ${d} 天)`,
    );
  }
  return parts.join(" · ");
}
