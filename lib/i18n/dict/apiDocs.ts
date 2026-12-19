// /api-docs 页面外壳分片(T19)—— 键=中文原文,值=英文译文。
// 来源:app/api-docs/page.tsx 的字面量、lib/openapi/operations.ts 的 summary
// (英文概览的端点表)、docs/api-access.md 的二级标题(英文下的目录与标题)。
// 正文本身不翻(规格:英文读者读页面外壳和 OpenAPI);字段名、路径、JSON 不译。
// 与别的分片同名的键(或 / 端点 / 公开 …)不在此重复(同键同值纪律)。
export const DICT_API_DOCS: Record<string, string> = {
  "当前开放状态读不到（数据库不可用）—— 下文是能力全集，此刻开着什么请联系运营者。":
    "The current open status can't be read (database unavailable). What follows is the full capability set; ask the operator what is switched on right now.",
  "你这把 key 现在实际收得到什么": "What your key actually receives right now",
  "· 打开本页时查库生成 · 非手写快照":
    " · read from the database when this page opened · not a hand-written snapshot",
  核心端点: "Core endpoints",
  运行中: "Running",
  "{n} 档对外发布": "{n} tiers published",
  无档位对外发布: "No tiers published",
  "空结构 · 形状不变，不必判空":
    "Empty structure · same shape, no null check needed",
  均未开启: "None switched on",
  "{types} 未开启 —— 该类型不出现在数组里":
    "{types} off: that type doesn't appear in the array",
  "全部开启 —— bus[] 会出现全部 sourceType":
    "All on: bus[] carries every sourceType",
  存证链最新一条: "Latest evidence-chain entry",
  尚未生成: "Not generated yet",
  "见 /api/record 的 digest": "See digest in /api/record",
  "需已发布信号 + 公开频道配置":
    "Needs published signals + a public channel set up",
  "对照表读不到（数据库不可用）—— 认档用":
    "The mapping can't be read (database unavailable). Identify tiers by",
  "，或调": ", or call",
  "（公开）拿当下对照。": "(public) for the current mapping.",
  "strategies[].id ↔ 档名": "strategies[].id ↔ tier name",
  "· 打开本页时查库生成": " · read from the database when this page opened",
  "当前没有档位对外发布，故无对照；strategies 是空结构，形状不变，不必判空。":
    "No tiers are published right now, so there is no mapping; strategies is an empty structure with the same shape, so no null check is needed.",
  "本部署 id": "id on this deployment",
  "code · 认档用它": "code · use this to identify a tier",
  档位名: "Tier name",
  "—（未登记）": "— (not registered)",
  "只列已对外发布的档；左列 id ":
    "Only published tiers are listed; the id in the left column ",
  只对本部署有效: "is valid on this deployment only",
  "，硬编码请用 code（为什么见 §8.3）。":
    ", so hard-code code instead (§8.3 explains why).",
  英文读者先看这里: "Start here",
  "· 下方完整参考是中文": " · the full reference below is in Chinese",
  "下方完整参考以中文写成（docs/api-access.md 是唯一的源）。字段名、路径、参数和 JSON 在两种语言下逐字相同；二级标题和左栏目录已译成英文，可以按它们跳到对应小节。":
    "The full reference below is written in Chinese (docs/api-access.md is the single source). Field names, paths, parameters and JSON are identical in both languages; the section headings and the contents list on the left are in English, so you can use them to jump to a section.",
  "鉴权：请求头": "Authentication: send the header",
  或: "or",
  "，key 以 wlk_ 开头。缺失、错误或已吊销回 401。":
    "; keys start with wlk_. A missing, wrong or revoked key gets 401.",
  "Tier：realtime 实时，可挂 Webhook 推送；delayed 整个 feed 按当前时间往前平移一段（字段不删减）。":
    "Tiers: realtime is live and can have webhook pushes; delayed builds the whole feed as of a fixed time ago (no fields removed).",
  "数据接口（/api/data/*）key 可带可不带：不带按免费档给，带了就必须有效。":
    "Data endpoints (/api/data/*) take a key optionally: without one you get the free tier; if you send one it must be valid.",
  "要直接生成客户端，用页头的 OpenAPI 3.1 按钮：和下表是同一份清单。":
    "To generate a client, use the OpenAPI 3.1 button in the header: it lists the same endpoints as the table below.",
  端点: "Endpoints",
  用途: "What it returns",
  鉴权: "Auth",
  "<你的端点>": "<your endpoint>",
  "HMAC 签名": "HMAC signed",
  "要 key": "Key",
  "key 可选": "Key optional",
  公开: "Public",
  "Signals API 接入文档": "Signals API reference",
  "持有 API key 的订阅方按本文接入：鉴权、tier、字段契约与失败语义。":
    "For subscribers with an API key: authentication, tiers, field contracts and failure semantics.",
  "基址 {base}": "Base URL {base}",
  "机读版接口描述,可直接生成客户端":
    "Machine-readable API description; generate a client from it directly",
  章节: "Sections",
  "文档文件未随部署一起分发（docs/api-access.md）。\n请确认镜像构建包含 docs 目录（Dockerfile 的 COPY docs）。":
    "The documentation file (docs/api-access.md) was not shipped with this deployment.\nCheck that the image build includes the docs directory (COPY docs in the Dockerfile).",
  "主 feed:信号(事件)+ 视图": "Main feed: signals (events) + views",
  "名录:这把 key 实际收得到哪些信号":
    "Catalog: which signals this key actually receives",
  单市场深度卡: "Market deep-dive card",
  "市场两边的头部持有人,聪明钱标出来":
    "Top holders on both sides of a market, smart money marked",
  "下单前的六个读数:聪明钱两边、鲸鱼净买入、前十大、水下、盘口深度、到期年化":
    "Six pre-trade readings: smart money on each side, whale net buying, top ten, underwater, book depth, annualized to expiry",
  "市场走到 UMA 结算的哪一步": "Where the market stands in UMA resolution",
  "复盘:价格曲线 + 本站告警 + 大额成交":
    "Replay: price curve + this site's alerts + large trades",
  "钱包盈亏拆解:持仓 vs 返佣奖励,全口径 vs 主页口径":
    "Wallet PnL breakdown: positions vs rebates and rewards, all-in vs profile basis",
  "一批钱包(最多 100 个)的本站读数:成绩、聪明钱池、标签、跟单结论、首次出现":
    "This site's readings for a batch of up to 100 wallets: record, smart money pool, labels, follow verdict, first activity",
  "事件卡:一个事件的子市场并排": "Event card: an event's markets side by side",
  "聪明钱持仓榜(每小时一张快照)":
    "Smart money holdings board (hourly snapshot)",
  "持仓变动流:建仓、加仓、减仓、清仓": "Position moves: open, add, trim, exit",
  "组合单(串关)雷达与结算战绩": "Combo (parlay) radar and settled record",
  "大赢家 × 本站读数": "Big winners × this site's readings",
  "一个市场近 30 天的未平仓量走势":
    "A market's open interest over the last 30 days",
  "总表:行情快照最新一轮的市场":
    "Markets table: the latest market snapshot round",
  "市场历史:一个市场的 K 线、成交、未平仓量和大单流向":
    "Market history: a market's candles, volume, open interest and large-trade flow",
  "全站:未平仓量、PUSD 和按单笔金额分档的大单":
    "Site-wide: open interest, PUSD and large trades by size tier",
  "品类:每个整点拍的分品类合计":
    "Categories: per-category totals taken every hour",
  "鲸鱼排行:聪明钱池和四张官方盈利榜":
    "Whale rankings: the smart money pool and the four official profit boards",
  "每日指数:一个指数每天定稿的值":
    "Daily indices: an index's value frozen each day",
  "流动性奖励:此刻有奖励(每天 ≥ $1)的市场":
    "Liquidity rewards: markets paying rewards now (at least $1 a day)",
  "流动性奖励历史:一个市场每天的奖励":
    "Liquidity reward history: one market's daily rewards",
  "永续爆仓明细:上游标为爆仓的成交":
    "Perps liquidations: fills upstream flags as liquidations",
  "永续成交与爆仓汇总:每小时或每天":
    "Perps trade and liquidation totals: hourly or daily",
  "实时流:大单和鲸鱼动作(Server-Sent Events)":
    "Live stream: large trades and whale moves (Server-Sent Events)",
  "合单列表:每张合单现在的样子": "Orders: each merged order as it stands now",
  "一张合单:成交明细、这条链的事件和盘口读数":
    "One merged order: fills, the chain's events and book readings",
  已公开发布信号的战绩与逐日存证链:
    "Track record of published signals and the daily evidence chain",
  引擎存活探针: "Engine liveness probe",
  "展示型循环:持仓 / 组合单 / 未平仓量 / UMA / 行情快照的最近一轮":
    "Display loops: latest round of holdings / combos / open interest / UMA / market snapshot",
  "数据连续性:30 天起算时钟": "Data continuity: the 30-day clock",
  "已发布信号全量台账 CSV": "Full ledger of published signals (CSV)",
  "每日指数全部定稿行 CSV": "Every frozen daily index row (CSV)",
  市场脉搏日榜: "Daily market pulse board",
  市场校准研究: "Market calibration study",
  "上游健康度:Polymarket 数据延迟": "Upstream health: Polymarket data delay",
  "上游延迟:近 24 小时逐分钟": "Upstream delay: minute by minute over 24 hours",
  "结算雷达:已发布未结算信号的 UMA 进度":
    "Settlement radar: UMA progress of published, unsettled signals",
  "② 策略事件推送:买入 entry / 兑现 settle":
    "② Strategy event push: entry / settle",
  "① 原始事件推送:bus": "① Raw event push: bus",
  "1. 快速开始": "1. Quick start",
  "2. 鉴权": "2. Authentication",
  "3. Tier：`realtime` 与 `delayed`": "3. Tiers: `realtime` and `delayed`",
  "4. 订阅范围与当前开放状态": "4. Subscription scope and what is open now",
  "5. `GET /api/signals` —— 请求参数":
    "5. `GET /api/signals`: request parameters",
  "6. 核心概念：信号（事件） vs 视图":
    "6. Core concepts: signals (events) vs views",
  "7. 信号 · ① 原始事件（`bus[]`）": "7. Signals · ① raw events (`bus[]`)",
  "8. 信号 · ② 策略事件（`strategies`）":
    "8. Signals · ② strategy events (`strategies`)",
  "9. 视图（拉取展示，非信号）": "9. Views (pulled for display, not signals)",
  "10. `POST <你的端点>` —— Webhook 推送（`realtime` tier 专属）":
    "10. `POST <your endpoint>`: webhook push (`realtime` tier only)",
  "11. 失败语义": "11. Failure semantics",
  "12. 频率、拓扑与现价": "12. Polling rate, topology and current prices",
  "13. 公开端点（无需 key）": "13. Public endpoints (no key)",
  "14. `GET /api/market-card/{cid}` —— 按需查询 · 市场深度卡":
    "14. `GET /api/market-card/{cid}`: on-demand lookup · market deep-dive card",
  "15. 常见问题": "15. FAQ",
  "16. 变更记录": "16. Changelog",
  "17. 账号端点（Telegram 登录）": "17. Account endpoints (Telegram sign-in)",
  "18. 读物：持仓榜 · 组合单雷达 · 大赢家":
    "18. Readings: holdings board · combo radar · big winners",
  "19. 按需查询：市场卡子段与钱包卡":
    "19. On-demand lookups: market card sub-sections and wallet card",
  "20. 读物：持仓变动流": "20. Readings: position moves",
  "21. 读物：未平仓量走势": "21. Readings: open interest history",
  "22. 按需查询：事件卡": "22. On-demand lookups: event card",
  "23. 数据接口：总表 · 市场历史 · 全站 · 品类 · 鲸鱼排行":
    "23. Data endpoints: markets table · market history · site-wide · categories · whale rankings",
  "24. 实时流：大单和鲸鱼动作": "24. Live stream: large trades and whale moves",
  "25. 合单：事件与状态查询": "25. Merged orders: events and status lookups",
  "26. API 套餐：限速、能力与用量":
    "26. API plans: rate limits, capabilities and usage",
  "27. 钱包情报：一次查一批地址":
    "27. Wallet intel: look up a batch of addresses",
  "28. 数据接口：流动性奖励与永续爆仓":
    "28. Data endpoints: liquidity rewards and perps liquidations",
};
