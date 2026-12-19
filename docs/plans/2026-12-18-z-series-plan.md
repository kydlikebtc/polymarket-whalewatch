# Z1–Z12：迭代计划与开发文档

- 日期：2026-12-18
- 状态：执行中，按 Z1 到 Z12 的顺序逐个实施
- 起点：main = db92420（Y 系列 T0–T43 全部合并），加上三个收尾提交（永续实测修正、美国站探针前缀、Discord 菜单分卡）
- 来源：12-18 读到的官方文档、更新日志和上游真实回答（见文末「来源」）

## 结论

这一轮叫 Z 系列，12 条，分五个阶段按顺序做。每条一个提交，每条都跑类型检查、全量测试和生产构建。

- 两块新数据最有价值：
  - **预测盘流动性奖励**：官方公开接口，12-18 实测 8,491 个市场有奖励，合计每天约 $96,700。开发环境能直接读。
  - **永续真实爆仓与大额成交**：官方成交接口给爆仓行打了标记。本站现在的清算分布只是估算。
- 先做两件收口的事：接上 Protocol V2 方向型市场的新字段；永续加「即将开盘」和单笔盈利榜。
- 会推送消息的新功能开关一律默认关。爆仓告警等生产环境攒满一周数据、运营者看过再开。
- GitHub 运行机仍因账单停着：提交留在本地，阶段末由运营者一次性决定是否按本地检查合并。

## 上游事实（12-18 实测）

| 能力 | 实测结果 | 用在 |
| --- | --- | --- |
| `GET https://clob.polymarket.com/rewards/markets/multi`（公开） | 参数 `page_size`（≤500）、`next_cursor`（`LTE=` = 末页）、`order_by=rate_per_day`、`position=DESC`。每行：`condition_id`、`market_id`、`event_id`、`event_slug`、`market_slug`、`question`、`group_item_title`、`rewards_max_spread`（美分）、`rewards_min_size`（份）、`rewards_config[{id, asset_address, start_date, end_date, rate_per_day, total_rewards}]`、`market_competitiveness`、`spread`、`volume_24hr`、`one_day_price_change`、`tokens[{token_id, outcome, price}]`、`created_at`、`end_date`。按 `rate_per_day` 降序读 17 页到 0：8,491 个市场 > 0，合计约 $96,685/天；最高 $4,114，中位数 $3，P90 $26；前 500 个占 53%。未排序分页超过 2 万行。`rewards_config` 每行最多 1 条（12-18）。 | Z3、Z4 |
| 奖励计分（官方文档） | 每张挂单得分 S = ((v − s) / v)² × 份数，v = 最大价差，s = 离调整后中间价的距离；Q_one = 本方买单 + 对面 token 的卖单，Q_two 反之；中间价在 [0.10, 0.90] 取 min(Q_one, Q_two)，单边按 max(Q_one/3, Q_two/3)；之外必须双边；每分钟抽样，按 UTC 天累计，份额 = 自己 / 全体。 | Z4 |
| `market_competitiveness` 与盘口算出的 Q_min | 抽了 8 个市场：同向但不成比例（比值 4 到 2,100）。口径未公开，只作参考。 | Z4 门槛 |
| 永续 `GET /v1/info/trades?instrument_id=` | `{data, more, cursor}`，一次最多 100 行，新的在前。行：`trade_id`、`instrument_id`、`side`（主动方）、`price`、`quantity`（字符串）、`settlement`、`timestamp`（毫秒）、`hash`；爆仓行多一个 `liquidation_details`（`mark`、`method` 如 `backstop`）。可选 `start_timestamp` / `end_timestamp`。抽样：一个指数品种 43 分钟 100 笔，其中 1 笔爆仓。 | Z5 |
| 永续推送 `wss://ws.perpetuals.polymarket.com/v1/ws` | 只有按品种的 `trades::<id>`，文档里的推送成交没有爆仓字段；`tickers::all`、`statistics::all` 有全品种频道。 | Z5 取舍：爆仓走 REST |
| 永续品种 `opens_at`（12-15 起） | 新品种可以先出现在品种列表，带开盘时间（毫秒），开盘前下单报 `instrument_not_open`。 | Z2 |
| `GET /v1/info/leaderboard/wins?window=` | `{window, timestamp, entries[{rank, account, instrument_id, symbol, side, pnl, timestamp, leverage}]}`，无 total。 | Z2 |
| `GET /v1/info/book-depth` | `instrument_id`、`interval`（30s/1m/5m/15m/1h/4h/1d）、`start_timestamp` 必填；≤1000 行、≤31 天；行：`timestamp`、`samples`、`mid`、`spread_bps`、`bid_depth` / `ask_depth`（键 5/10/20/50/100 bp）；权重 10（缓存命中 1）。 | Z8 |
| `GET /v1/info/funding?instrument_id=` | 资金费率历史，一次 100 条，`data[{funding_rate, timestamp}]` + `more`。 | Z2 |
| 方向型市场（Protocol V2） | 文档：事件 `moduleType: "directional"`；市场 `instrumentKind`（threshold / bucket / void）、`instrumentIndex`（1 = 最低一档）；`/v2/positions` 行的 `metadata.module`（`v1_ctf`/`binary`/`neg_risk`/`combo`/`directional`）、`metadata.instrument{kind, index, bucket_count}`。12-18 抽查 `bitcoin-above-on-december-19-2026` 还没有这些字段。 | Z1 |

## 阶段与顺序

| 阶段 | 条目 | 门槛 |
| --- | --- | --- |
| A 收口 | Z1 方向型市场，Z2 永续上新与单笔盈利榜 | — |
| B 流动性奖励 | Z3 奖励数据，Z4 奖励看板 | 估算校验：盘口算的竞争度与官方竞争度在奖励前 100 的市场上排名相关（Spearman）≥ 0.6，才显示收益估算，否则只显示官方竞争度 |
| C 永续真实爆仓 | Z5 成交与爆仓数据，Z6 爆仓页，Z7 爆仓告警，Z8 深度图 | 告警开关：生产攒满一周数据，运营者看过再开 |
| D 用户与 API | Z9 我的提醒战绩，Z10 奖励与爆仓 API，Z11 API 试用台 | — |
| E 体检 | Z12 无障碍与性能体检 | 合并：运行机仍停时由运营者选择是否按本地检查合并 |

每个阶段做完写验收，标准见各阶段最后一条。

## 阶段 A 收口

### Z1 方向型市场接入

- 目标：Protocol V2 的方向型事件按上游给的结构读，不靠解析标题。
- 改动：
  - `lib/ladder.ts`：`GammaRow` 读事件的 `moduleType` 和市场的 `instrumentKind`、`instrumentIndex`。事件是 `directional` 时：`threshold` 行按 `instrumentIndex` 升序成一条门槛梯；`bucket` 行（区间）按 `instrumentIndex` 成区间梯；`void` 行不进任何梯。门槛值和区间仍从 `groupItemTitle` 解析，解析不出的行跳过，和现在一样。
  - 非方向型事件的解析一字不改（现有测试原样通过）。
  - `/v2/positions` 读取处（`lib/holdings.ts`、`lib/positionSnapshot.ts` 等）解析 `metadata.module` 和 `metadata.instrument`，存进已有的持仓行；钱包页持仓在标题旁加小标签「方向型 · 第 i 档 / 共 n 档」（bucket）或「方向型 · 门槛」。没有这个字段的行不显示标签。
  - 探针 `gamma-directional`（PR 专用）：在 gamma 按成交额读一页进行中的事件，数 `moduleType: "directional"` 的事件和三种 `instrumentKind`；一个都没有记 warn，不算失败。
- 验收：混着 threshold / bucket / void 的方向型样例事件排对；旧样例不变；持仓标签中英文都有。

### Z2 永续上新与单笔盈利榜

- 目标：先上架后开盘的品种在开盘前看得到；补一个单笔盈利的榜。
- 改动：
  - `lib/perps/client.ts` 解析品种的 `opens_at`（毫秒，可空）；`perps_instruments` 加列 `opens_at`（秒）。
  - `/perps` 总表：`opens_at` 在未来的品种单独列在表上方「即将开盘」（品种、品类、最高杠杆、开盘时间和倒计时），不进品种数、未平仓合计和各品类计数；过了开盘时间自动回到总表。
  - `lib/perps/leaderboard.ts`：`fetchPerpsWins(window)` 读 `leaderboard/wins`；榜单页加「单笔盈利」页签（名次 · 地址、品种、方向、盈利、杠杆、时间），窗口沿用日 / 周 / 月 / 全部，5 分钟缓存，走现有的每分钟额度。
  - 资金费率历史：采集里第一次见到某个品种（`perps_funding_hour` 里没有它的行）时，用 `/v1/info/funding` 往回补到 30 天，每轮最多补 3 个品种，避免占满额度。
- 验收：「即将开盘」在截图里有倒计时，过点后进总表；单笔盈利页签中英文、390 宽都不溢出；补历史的测试覆盖翻页和「每轮最多 3 个」。

## 阶段 B 流动性奖励

### Z3 奖励数据

- 目标：存下每个有奖励的市场的奖励条件和每天的奖励额。
- 改动：
  - `lib/rewards.ts`：`fetchRewardMarkets()` 按 `rate_per_day` 降序翻页，读到某页最后一行 < $1/天或第 20 页就停；解析成 `RewardMarket`（条件 id、事件 slug、问题、每日奖励、最大价差、最小份数、官方竞争度、价差、24 小时成交额、两边 token 和价格、奖励开始 / 结束日）。
  - `lib/rewardsSchema.ts`：表 `rewards_latest`（PK 条件 id；本轮没出现的行删掉，表示奖励已结束）和 `rewards_day`（PK 日期 + 条件 id；每日奖励、最大价差、最小份数，保留 400 天）；存储台账加两条规则。
  - 循环：每 30 分钟一次，挂在展示类循环登记表里（`lib/displayLoops.ts`），上游计量标签 `rewards`。
  - 探针 `clob-rewards`（每日 canary）：读一页，检查必需字段和 `LTE=` 末页标记。
- 验收：一轮读完 ≤ 30 秒；行数等于上游 ≥ $1/天的市场数；第二天的 `rewards_day` 新增一行；失败的一轮不清空 `rewards_latest`。

### Z4 奖励看板 /rewards

- 目标：做市方一眼看到哪里奖励多、竞争少、挂多少能分多少。
- 改动：
  - 读盘口：奖励前 200 的市场每 30 分钟读两边 token 的 `/book`（复用 `lib/orderBook.ts`，间隔 50 ms），按官方公式算出全体的 Q_min，存进 `rewards_latest` 的 `book_*` 列（读的时刻、中间价、Q_min）。
  - 估算：假设在中间价 ±1¢ 双边各挂 $500（共 $1,000，不少于最小份数），算自己的得分 q，估算每天 ≈ 每日奖励 × q / (q + Q_min)，再折成年化。只按这一刻的盘口，写明是估算。
  - 门槛：奖励前 100 个市场上，Q_min 与 `market_competitiveness` 的 Spearman ≥ 0.6 才显示估算两列；不够就只显示官方竞争度，并在页脚写明原因。相关系数每轮算一次，存 config `rewards_estimate_check`。
  - 页面 `/rewards`（导航「市场」组）：列 = 市场、每日奖励、最大价差、最小份数、官方竞争度、估算日收益、估算年化、当前价差、24 小时成交额、结束日；筛选品类、最小奖励；默认按每日奖励排序。
  - 市场卡片：有奖励时显示一块「流动性奖励」（每日奖励、规则、估算）；有 5% 持仓奖励的市场加标签。
  - 页面注册全套：使用指南和文档（含英文）、站点地图、页面元数据、Discord 菜单、i18n。
- 验收：校验在开发环境用真实盘口跑过一次并写进验收；中英文、亮暗、390 宽截图无溢出；估算公式有单元测试（两边、单边、中间价在区间外三种）。

## 阶段 C 永续真实爆仓

### Z5 成交与爆仓数据

- 目标：存下每一笔爆仓和大额成交，以及每小时的成交与爆仓汇总。
- 改动：
  - `lib/perps/trades.ts`：每 2 分钟一轮；每个未下架、已开盘的品种从上次读到的时间往后读（第一次只读最近 1 小时），一页 100 行，翻到上次读到的 `trade_id` 或每个品种最多 5 页为止；按 `trade_id` 去重。
  - 只存三样：
    - `perps_liquidations`：每一笔有 `liquidation_details` 的成交（时间、品种、方向、价格、数量、名义价值、标记价、方式），保留 90 天。
    - `perps_big_trades`：名义价值 ≥ $50,000 的成交，保留 90 天。
    - `perps_trade_hour`：每小时每品种的主动买入额、主动卖出额、成交笔数、多头爆仓额、空头爆仓额、爆仓笔数，保留 400 天。
  - 多空：文档没说爆仓行的 `side` 指哪一方。按成交价和爆仓时标记价判断被强平的是哪边（成交价低于标记价 = 多头被强平，高于 = 空头），原始 `side` 一并存下。12-18 样本：`side` long，成交价 7038.5，标记价 7278.2。
  - 和现有永续请求共用 `perpsGatedFetcher()` 的 250 ms 节流；每个品种的游标存 config `perps_trades_cursor`。
  - 探针 `perps-trades`（PR 专用）：读一个品种两页，检查字段和游标。
- 验收：用 12-18 读到的真实回答做样例回放，不漏、不重；小时汇总等于明细加总；翻页上限触发时记一条「读不全」计数。

### Z6 爆仓页 /perps/liquidations

- 目标：看到真实爆仓的规模、方向和时间分布。
- 改动：
  - 页面（导航「资金」组，永续各页之后）：全站多空爆仓柱（1 小时 / 4 小时 / 24 小时一根，近 7 天）、各品种 24 小时爆仓排行、最新爆仓列表、大额成交流（筛选品种、方向、最小金额）。
  - 品种页：在「估算清算分布」旁边放「实际爆仓（近 24 小时）」，两者标清楚哪个是估算。
  - `/api/perps/liquidations`（页面用，60 秒缓存）。
- 验收：中英文、390 宽截图；数字与明细表加总一致；没有数据时显示「还没有记录」而不是 0。

### Z7 爆仓告警

- 目标：大额爆仓时推送。
- 改动：
  - 开关 `perps_liq_alerts`（默认关，进开关日志和 GATES 表）。
  - 规则：单笔 ≥ $250,000，或 5 分钟内同一品种同一方向累计 ≥ $1,000,000（两个阈值可在 /manage 改）。每品种每方向 15 分钟冷却。
  - 出口：TG、Discord（新 kind `perps_liquidation`，默认关）、个人规则（/me 面板：最小金额、品种、方向、渠道）。
  - 开关关着时，循环只移动游标，不发任何东西。
- 验收：开关关 / 开两种状态的测试；冷却测试；个人规则只收自己选的品种。

### Z8 永续深度图

- 目标：看一个品种的流动性在变好还是变差。
- 改动：品种页加「深度」图：离中间价 5 / 20 / 100 bp 内的买卖深度（美元）和价差，近 7 天、每小时一个点；打开页面时按需读 `book-depth`，缓存 30 分钟，走现有每分钟额度，读不到时显示「稍后再试」。
- 验收：缓存和额度的测试；截图。

## 阶段 D 用户与 API

### Z9 我的提醒战绩

- 目标：用户知道自己的哪条规则值得留。
- 改动：/me 每条个人规则近 30 天：推送条数、推后 1 小时和 24 小时价格往提醒方向走了多少（中位数）、已结算的胜率、按规则设定金额跟单的盈亏。复用已有的价格回填和结算数据，不新增上游请求。样本少于 10 条写「样本不足」。
- 验收：与手算样例一致；没有规则时不显示这一块。

### Z10 奖励与爆仓 API

- 目标：把 Z3 到 Z6 的数据卖给做市方和量化客户。
- 改动：`/api/data/rewards`（当前奖励列表 + 每日历史）和 `/api/data/perps/liquidations`（明细 + 小时汇总），深度按 key 分（免费 / 付费 / 开发者，和现有 `/api/data/*` 一致）；OpenAPI 操作、契约测试、MCP 工具 `get_rewards`、`get_perps_liquidations`；开发者文档新增两节和变更日志。
- 验收：契约测试、OpenAPI 生成无差异、MCP 测试通过。

### Z11 API 试用台

- 目标：接入方不写代码就能试每个接口。
- 改动：`/developers/playground`：从 OpenAPI 操作表生成表单（路径参数、查询参数、POST 体）；用浏览器里填的 key 发同源请求，显示状态码、耗时、返回 JSON；生成 curl、TypeScript（fetch）、Python（requests）片段；key 只存在当前标签页内存里。
- 验收：每个操作都能生成三段代码；生成的 curl 在本地服务上跑通（脚本验证）。

## 阶段 E 体检

### Z12 无障碍与性能体检

- 目标：页面越来越多，加一道防退化的线。
- 改动：用 axe-core 在 Playwright 里查 15 个主要页面（中英文、亮暗主题），修严重和关键问题；从生产构建的输出读各页面首屏 JS 体积，写进 `docs/perf-budget.json`，加一个超过上限 10% 就失败的测试（构建后运行的脚本，不进 vitest）。
- 验收：严重和关键问题为 0；体积检查脚本在本地跑通。

## 不做的

| 不做 | 为什么 | 什么时候再考虑 |
| --- | --- | --- |
| 按次付费的 API（x402 一类） | 收款和合规都新；会员加 key 够用 | 有客户点名要时 |
| 本站代下单 | Y19 设计文档：先加入 Builder Program | 运营者加入之后 |
| 永续全量成交存档 | 量大；三样存储够用 | 有 API 客户要逐笔数据时 |
| 永续流动性奖励池看板 | 每个品种每天 $100–$325，做市方很少 | 有人问时 |
| 链上直接读成交（T44） | 触发条件只能在生产环境读到 | 漏单 > 1% 或延迟中位数 > 10 秒 |
| 方向型市场的合并 / 重建计算器 | 线上还没见到方向型事件 | Z1 探针第一次找到时 |
| 美国站价差上线 | 参与协议不允许转发数据 | 拿到书面许可后 |

## 来源

- 流动性奖励：https://docs.polymarket.com/programs/liquidity-rewards.md
- 市场字段与事件类型：https://docs.polymarket.com/market-data/market-details.md
- 方向型市场：https://docs.polymarket.com/concepts/directional-markets.md
- 预测盘更新日志：https://docs.polymarket.com/changelog/predictions.md
- 永续更新日志：https://docs.polymarket.com/changelog/perps.md
- 永续行情接口：https://docs.polymarket.com/perps/market-data.md
- 永续实时推送：https://docs.polymarket.com/perps/realtime-updates.md
