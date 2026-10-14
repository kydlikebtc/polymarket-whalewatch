# 涨跌模拟单：加密 5m / 15m Up or Down「拆分 + 止损」纸面批量模拟设计

- 日期：2026-10-13
- 状态：设计稿，待用户审阅后进入实施计划
- 分支：`claude/polymarket-strategy-simulator-93b3a7`（起点 main = 1a0e724）
- 相关：`docs/plans/2026-09-23-strategy-tiers-batch5-design.md`（策略中心的纸面口径与运营页同步惯例）

## 0. 一页摘要

Polymarket 对 8 个币种（BTC / ETH / SOL / XRP / DOGE / BNB / HYPE / ZEC）各滚动开设 5 分钟与 15 分钟的「Up or Down」市场，窗口对齐到 unix 时间的 300 秒 / 900 秒整数倍。本设计在现有引擎里新增一条常驻循环与一个 WebSocket 录制器，对每一个窗口按下面的机械策略做**纸面**模拟，并把结果按「币种 × 周期 × 变体」批量归档到新页面 `/updown`：

1. 窗口开始前把固定金额拆分成等量的 Up 与 Down 份额（拆分是合约原语：$1 恒换 1 Up + 1 Down，无费无滑点，时机不影响成本）。
2. 窗口开始那一刻两边各挂一个止损：该边**最优买价 ≤ 止损价**即按市价卖出，按当时买盘逐档撮合并扣吃单费。
3. 窗口结束等结算，赎回手里剩下的份额（赢方每股 $1，输方 $0）。
4. 下一个窗口重来。

第一阶段只跑一个变体 `stop10_keep`（止损 0.10、第一边触发后另一边止损保留），覆盖 8 币 × 2 周期共 16 条曲线；第二阶段把注册表扩到 4 个止损价 × 2 种第二止损政策共 8 个变体。数据模型、API、引擎从第一天起就带变体维度，第二阶段只加注册表条目与页面矩阵的行。

页面不进顶部导航，入口是直接 URL 与 `/manage` 分区里的链接；公开可见默认关。

## 1. 问题陈述

用户要验证的是一个与现有「跟谁买」完全不同的机械策略：它不预测方向，赌的是「一边跌到 0.10 之后很少再翻回来」。盈亏结构是小赢大亏（止损 0.10 时一轮赢约 +9.4%、反转一轮亏约 −81% 到 −91%），所以它只有在**反转率**低于盈亏平衡点时才成立，而反转率只能靠大样本实测。这类市场每天约 3000 个窗口（8 币 × 288 个 5m + 8 币 × 96 个 15m），16 个市场类型每类每天约 190 轮，一周即可得到有统计力的样本。

现有策略中心（`lib/follow.ts`）的结构是「检测族产出候选 → 按现价开仓 → 持有到结算」，没有任何实时卖出路径（止损只有离线的 10 分钟蜡烛反事实，`lib/exitCounterfactual.ts`），订单簿只解析卖盘（`lib/orderBook.ts`），上游全是 REST 轮询、无 WebSocket。5 分钟市场的最后几秒价格从 0.3 掉到 0.01 只要一两秒，1 秒以上的轮询粒度恰好在止损最关键的时刻失真，因此这是一个新子系统，而不是策略中心加一档。

## 2. 上游事实（2026-10-13 实测，免鉴权）

| 事实 | 取值 / 依据 |
| --- | --- |
| 事件 slug | `<coin>-updown-<5m\|15m>-<窗口起始 unix 秒>`，如 `btc-updown-5m-1791878400`；`gamma /events?slug=` 可直取 |
| 系列 | `btc-up-or-down-5m`（series id 10684，2025-11-21 起）、`btc-up-or-down-15m`（id 10192，2025-08-09 起）；其余币同构 |
| 窗口字段 | 市场级 `eventStartTime` = 窗口开始，`endDate` = 窗口结束；事件级 `startDate` 是建市时间（提前约 24 小时），不是窗口开始 |
| 接单时间 | `acceptingOrdersTimestamp` 约在窗口前 24 小时，所以窗口前拆分在真实操作上可行；窗口前盘口极薄（liquidity 数千美元） |
| 结果与 token | `outcomes = ["Up","Down"]`，`clobTokenIds[0]` 是 Up、`[1]` 是 Down |
| 费率 | `feesEnabled=true`、`feeType=crypto_fees_v2`、`feeSchedule={exponent:1, rate:0.07, takerOnly:true, rebateRate:0.2}`；`lib/fees.ts` 的 `takerFeeUsd` 直接复用 |
| 最小价位 | `orderPriceMinTickSize=0.01`、`orderMinSize=5`；价格越过 0.96 / 0.04 后 CLOB 会切到 0.001 档（WS 有 `tick_size_change` 事件；逐笔成交里见过 0.999） |
| 结算 | Chainlink BTC/USD 60 秒 TWAP，窗口末 TWAP ≥ 窗口初价格判 Up（平局 Up 赢）；窗口结束后约 5–6 分钟才结算（2026-10-14 真网冒烟实测：runner 在窗口结束后 5 分 41 秒 / 5 分 38 秒才拿到终局，含 meta 缓存 30 秒 TTL 与 10 秒节拍的滞后；初稿记为「约 1 分钟」），gamma `closed=true`、`outcomePrices=["1","0"]`、`umaResolutionStatus=resolved`；`/v2/resolutions?condition=` 亦可读 |
| 实时盘口 | `wss://ws-subscriptions-clob.polymarket.com/ws/market`，订阅消息 `{"assets_ids":[...],"type":"market"}`；Node 26 全局 `WebSocket` 可直接用。事件：`book`（全量买卖盘，时间戳毫秒）、`price_change`（逐档变化，带 `best_bid` / `best_ask`）、`last_trade_price`。单个 BTC 5m 市场 25 秒内收到 book 592 / price_change 14905 / last_trade_price 295 条 |
| 买盘形状 | 0.01 到 0.14 每档数百到数千股的挂单常年存在（买彩票单），止损 0.10 附近深度以数百股计 |
| 历史数据 | `/v2/prices-history` 对这类市场 404；`/v2/trades?condition=` 可翻出逐笔成交（秒级时间戳、含边与方向），无买盘，只能从最新往回翻页 |

未验证、留给实施第一步的只读压测：16 个市场同时订阅的总消息率与解析 CPU；`price_change` 的 `size` 是该档新总量还是增量；是否需要应用层 PING 以及 PONG 语义；同一连接能否追加订阅。

## 3. 策略语义（冻结）

记一个市场的窗口为 [T0, T1)，本金 N，份额 S = N（每股 Up 与每股 Down 各 S 股）。

| 周期 | 本金 N | 每边份额 S（拆分 $1 = 1 Up + 1 Down） | 止损触发时要卖的股数 |
| --- | --- | --- | --- |
| 5m | $20 | 20 | 20 |
| 15m | $60 | 60 | 60 |

> 勘误（2026-10-13 写实施计划时发现）：本表初稿写成 200 / 600 股，那是「用 N 美元按 0.10 买入」的算法，不适用于拆分。拆分只换出 N 股每边，止损卖的也只有 N 股，相对实测每档数百股的买盘，深度压力远小于初稿所述；撮合仍逐档走真实盘口，口径不变。

1. **拆分**视为 T0 前完成，成本 N，零费零滑点。模拟不记录拆分时刻。
2. **止损挂起**：T0 挂起两边，T1 撤销。触发条件：该边最优买价 ≤ 止损价 L（严格「≤」，与 0.01 档对齐）。只看最优买价，不看最新成交价与中间价。
3. **撮合与滑点**：触发不等于成交。触发后经过执行延迟 `execDelayMs`（默认 250 毫秒，模拟真实机器人从看到买一到订单撮合的往返）在**当时的真实买盘阶梯**上卖 S 股，从买一向下逐档吃单，成交均价是各档加权均价，不是止损价、也不是触发时的买一；每档费用 = 股数 × rate × p × (1 − p)，rate 取该市场自己的 `feeSchedule`；`feesEnabled=false` 费为 0，费率缺失则该轮费标 `unknown` 并从扣费口径剔除。买盘不足则部分成交，余股持有到结算，该笔打 `partial`。每笔记录触发时买一、执行时买一、成交均价、吃到的档数，并单独记 `slippage_usd = (L − 成交均价) × 成交股数`，作为页面可见的独立指标。
4. **第二止损政策** P：`keep` 第一边触发后另一边止损保留；`cancel` 第一边触发后立即撤掉另一边。
5. **赎回**：结算后赎回剩余份额，赢方每股 $1、输方 $0。
6. **盈亏**：`pnl_net = 卖出净收 + 赎回 − N`；`pnl_gross` 同式但不扣费。

**结局分类**（统计的基本单元）：

| 结局 | 定义 | L = 0.10 时每 $100 的近似盈亏 |
| --- | --- | --- |
| `no_trigger` | 两边都未触发，持有到结算 | 0 |
| `loser_stopped` | 只触发了输方 | +9.37 |
| `winner_stopped` | 只触发了赢方（晚反转或结算意外，另一边来不及跌到 L） | −90.63 |
| `both_stopped` | 两边都触发（`keep` 政策下的早反转） | −81.26 |

反转率 = **赢方被卖出**的轮数 / 有触发的轮数（结局标签只用于计数；亏损结局里赢方始终未成交的轮盈亏与持有到结算相同，不计反转）。盈亏平衡反转率按变体的实际均值算：`avg(盈利轮净利) / (avg(盈利轮净利) + avg(反转轮净亏))`，盈利轮 = 赢方未卖且输方卖出的轮（含输方卖出、赢方未成交的 `both_stopped`）。此口径为实施期裁决（2026-10-13，见实施计划台账），替代初稿按结局标签的定义。理论参考值（rate 0.07）：

| 止损价 L | 卖出每股净收 | 盈亏平衡反转率 |
| --- | --- | --- |
| 0.05 | 0.0467 | 4.7% |
| 0.10 | 0.0937 | 9.4% |
| 0.15 | 0.1411 | 14.1% |
| 0.20 | 0.1888 | 18.9% |

**止损时点**（2026-10-14 加，页面见 §9、导出见 §17）：每轮记 `trigger_offset_sec` = (首个止损触发的 `tsMs` − `window_start` · 1000) / 1000，单位秒、保留 3 位小数，`NULL` = 未触发。两边都触发时取更早的一边（`triggers[0]`，按时间升序落库）；记的是触发时刻，不是成交时刻（成交还要再等 `execDelayMs`）。止损时点分布把**已结算且触发**的轮按它分进固定 10 个等宽桶（5m 每桶 30 秒、15m 每桶 90 秒；`offset ≥ 周期秒数` 归末桶、`< 0` 归首桶，正常都不出现），每桶给：轮数 n、三种触发结局各自的轮数（按标签，三者之和恒等于 n）、反转数、反转率 = 反转数 / n（n = 0 为空）、净盈亏合计（费未知的轮按毛利，同日汇总）。反转判据与上面的反转率完全相同——**赢方被卖出**才算：「赢方卖出、输方触发未成交」的 `both_stopped` 带 `unfilled` 标记但仍是反转，「赢方始终未成交」的不算，所以不按标记判。时间窗按 UTC 日对齐、与日汇总同一批轮，各桶之和与战绩全景对得上：Σn = 触发轮数、Σ反转 = 反转数、Σ净盈亏 = 净盈亏（窗口对齐到 since 当天零点，`days` ≥ 轮明细保留期（默认 90 天）时首日不全（约 0.5–1%），只数得到还留着的轮）。页面上的「m:ss」一律向下取整到秒（29.999 秒写 `0:29`、落第一桶）。

**诚实性规则**：

- 窗口内录制器连接中断累计超过 2 秒的轮标 `void`，默认剔除并单独计数（断线期间止损可能已该触发，不能假装没发生）。引擎重启让当窗所有轮 `void`。
- 窗口开始 15 秒内触发的打 `early_trigger` 标记（开盘薄盘口可能让买一瞬间低于 L），统计默认包含、页面可筛。
- 每笔成交记录触发时点差、买一档深度、吃到的档数，供日后判断成交价是否可信。
- 结算沿用现有 `resolveSettlementExit` 的 hold / stuck 语义；窗口结束 24 小时仍未结算标 `stuck`。`stuck` 不是终态：每小时复查一次（每次至多 40 个，与待结算同样按上次检查时间轮转；按派出计次，拉取超时也等下一小时），终局价可用即按同一路径结清并进日汇总；`price_unusable` 的告警附处置（closed 行在 `market_meta` 永久缓存，删掉该行后下一次复查重拉）（2026-10-14 终审修复波）。

**变体网格**（码冻结，ASCII snake_case，同 `lib/strategyCodes.ts` 的纪律）：

| 码 | L | P | 阶段 | 分组 |
| --- | --- | --- | --- | --- |
| `stop10_keep` | 0.10 | keep | 一 | 主组（用户原策略） |
| `stop05_keep` / `stop15_keep` / `stop20_keep` | 0.05 / 0.15 / 0.20 | keep | 二 | 主组 |
| `stop05_cancel` / `stop10_cancel` / `stop15_cancel` / `stop20_cancel` | 同上 | cancel | 二 | 次要对照组，默认折叠 |

市场类型键 `<coin>_<duration>`，如 `btc_5m`，第一阶段 16 个；它同时是每条策略「录制 / 露出」两个开关的键（§18）。

## 4. 方案对比

| 路线 | 做法 | 结论 |
| --- | --- | --- |
| **A. WebSocket 实时录制 + 内存止损引擎 + 落盘路径（选定）** | 按窗口订阅在跑市场，每条更新即评估止损、按真实买盘撮合，窗口结束落盘每秒路径 | 亚秒精度、真实卖出成交价；每天约 3000 窗自然积累样本；代价是引擎首次引入长连接，聚合消息压力未实测 |
| B. 每 1 到 2 秒轮询 32 个 token 的 `/book` | 延续纯轮询风格 | 持续每秒 16 到 32 次请求对 CLOB 过于粗暴且易限频；1 秒粒度恰在最后几秒失真，止损成交价系统性失准。否决 |
| C. 用 `/v2/trades` 回翻逐笔做历史回测 | 立即拿到数月历史 | 无买盘，成交价只能用后续成交近似；每市场 3 到 10 页、无时间过滤；适合第二阶段的补充脚本而非核心。延后 |

A 的关键设计约束：止损与撮合写成**不依赖 WebSocket 的纯函数**（输入一段盘口事件流，输出成交与盈亏），录制器只是事件来源之一。第二阶段的「从落盘路径重算新变体」与将来的「从逐笔回测」都只是换事件来源。

## 5. 架构

新代码集中在 `lib/updown/`，纯函数优先，录制器与循环只是薄壳：

| 模块 | 职责 | 依赖 |
| --- | --- | --- |
| `types.ts` | Variant / MarketType / CycleState / Fill / PathPoint / BookState 类型 | 无 |
| `variants.ts` | 变体注册表（第一阶段 1 条，第二阶段 8 条）、主组 / 对照组标记、码冻结 | 无 |
| `slugs.ts` | 窗口对齐（300 / 900 秒整数倍）、slug 推算与解析、窗口起止 | 无 |
| `discovery.ts` | 按 slug 拉 gamma 事件，解析两边 token、窗口起止、费率，写 `updown_markets` | `fetchWithRetry`（标签 `updown_discovery`，计量）、`lib/fees.ts` |
| `bookState.ts` | 由 `book` 全量快照 + `price_change` 增量维护每个 token 的买盘阶梯（上游最优档在数组末尾，须重排）；价格以 0.001 为单位存整数 | 无 |
| `fill.ts` | 卖出逐档撮合 `simulateBookSell(bids, shares, fee)`，镜像 `simulateBookBuy`；每档费用调 `takerFeeUsd` | `lib/fees.ts` |
| `stopEngine.ts` / `cycle.ts` | 一轮的状态机：挂起 → 触发 → 延迟执行 → 成交 → 撤销 → 结算；结局分类；盈亏；`void` / `early_trigger` / `partial` 标记。不知道 WebSocket 存在 | `fill.ts` |
| `recorder.ts` | WebSocket 客户端：每个市场一条连接（只订阅它的 Up / Down 两个 token；市场挂起时开、窗口结束评估完覆盖率后关，见 §16），连接期内断线首次立即重连、连上不满 5 秒又被断开才逐级退避（0.5 / 1 / 2 / 4 / 8 秒，存活满 5 秒的连接再断开又从立即重连开始）；每 10 秒 PING，窗口内 15 秒无任何帧判死重连（判死即就地接管重连，断线起点回溯到最后一帧；实施期裁决）；消息预筛；每秒线；连接会话记录 | 全局 `WebSocket`（构造器可注入以便测试） |
| `schema.ts` / `store.ts` | `initializeUpdownSchema(db)`（在 `openDb` 末尾调用，与 identity / billing 同款）；读写、结算、日汇总、裁剪 | `lib/db.ts` |
| `stats.ts` | 由日汇总与轮明细算矩阵指标、净值曲线、Wilson 区间、回撤、反转率、盈亏平衡 | 无 |
| `settings.ts` | `config` 表的 `updown_sim` 行：get / set、逐字段校验回退、`config_history` 仅真变更才写（沿用 `followDisplaySettings` 模式） | `lib/db.ts` |
| `loop.ts` | `runUpdownCycle(db, deps, nowSec)`：补发现、开关连接、收尾已结束窗口、结算、裁剪、写录制器状态；返回摘要供日志 | 以上全部，均经 `deps` 注入 |

**引擎接线**：`worker/embeddedEngine.ts` 新增循环 `updown_sim`，`setTimeout` 自调度、每 10 秒一拍、成功后 `beat(db, "updown_sim")`；`app/loopMeta.ts` 加条目；`lib/health.ts` 过期阈值 300 秒。循环**始终跳动**，`settings.enabled` 只决定是否开连接，因此不进 `CONDITIONAL_LOOPS`。遵守「一进程一容器」：录制器默认在主线程；压测若显示解析占用超过单核约 15% 或事件循环 p99 延迟超过 50ms，则把录制器放进 `worker_threads`，仍是一个进程。

**消息预筛**：`book` 与 `last_trade_price` 全量解析；`price_change` 先做字符串判断，只有 `best_bid` 落在 0.30 以下（含）才解析，其余只计数（前缀判断允许多解析一些，不允许少解析）。硬要求：任何「≤ 最高止损价 + 1 档」的买一变化不得漏；每秒线允许抽样。

**连接生命周期**（2026-10-14 线上事故后改为每个市场一条连接，见 §16）：市场挂起时（窗口开始前 25 秒起的第一拍，`ARM_LEAD_SEC`）为它开一条连接，只订阅它自己的两个 token；窗口结束 15 秒（`END_GRACE_SEC`）后的第一拍评估完覆盖率即关闭这条连接。15m 市场由同一条连接贯穿整个 15 分钟窗口，不再由前后 5 分钟连接重叠接力；覆盖率只看本市场自己的连接，别的市场断线不影响它。录制器把「start 到首次 open」计为断线，连接没在 T0 前建好会自然计入覆盖率。状态更新按（token，服务端时间戳）幂等，止损触发一次即终态。时间一律用服务端毫秒时间戳，不依赖本机时钟。

## 6. 数据流（以一个 5m 窗口为例）

1. T0 − 90s：发现层确保 8 个币的本窗口 5m 市场与包含 T0 的 15m 市场已在 `updown_markets`（slug 推算 → `/events?slug=` → 校验 `eventStartTime` 等于推算值；某币缺市场则跳过该币并记日志）。
2. T0 − 25s 起的第一拍：挂起本窗口开始的 8 个 5m 市场（每第三个边界另有 8 个 15m 市场），同时为每个市场各开一条只订阅它自己 2 个 token 的连接；进行中的 15m 市场沿用它挂起时开的那条连接（任一时刻约 16 条连接；2026-10-14 前是每个窗口一条连接订阅全部 32 个 token，见 §16）；收到各 token 的首个 `book` 快照即初始化阶梯。
3. T0：8 个 5m 市场各为每个已启用变体开一轮（第一阶段 1 轮）；15m 市场在自己的 T0 开（每三个边界一次）。
4. 窗口内：每条更新先更新阶梯，再跑止损引擎；触发立即把成交写库（崩溃最多丢几秒）；每秒记一行 [买一, 卖一, 最新价] × 两边；买一 ≤ 0.30 的秒另记买盘前 5 档快照。
5. T1 + 15s 起的第一拍（`END_GRACE_SEC`）：撤止损、按该市场自己的连接评估覆盖率、轮转 `ended`、路径压成一条 JSON 落库；评估完立即关闭该市场的连接（不再保留 30 秒）。
6. 结算：每拍对 `ended` 且 T1 已过的市场调现有 `getMarketMeta`（短 TTL）+ `resolveSettlementExit`，拿到赢方后一次结清该市场全部变体、写 `updown_daily`。
7. 裁剪：按保留天数删路径与轮明细，日汇总永久；到期市场在 `market_meta` 里的缓存行（每次结算查询留下的永久 closed 行，约 3000 行/天）随市场一起删，但被告警 `payload.conditionId` 引用的保留（`lib/channelScorecard.ts` 与 `lib/seo.ts` 直接读这张表、不会重拉），整次裁剪在一个事务里。
8. 每拍把录制器状态（每条在线连接一项并带所属市场 `conditionId` / `slug`、在跑市场、消息速率、最后消息时间、重连数）写进 `config`，页面只读库、不读进程内存，遵守「两条路径只在 SQLite 相遇」的架构契约。消息速率 = 各连接自上一拍以来的增量之和 + 本拍关闭的连接关闭前的最后一段，再除以两拍间隔（连接关闭那一拍不再读 0）；单条连接本拍超过 1500 条/秒记一行 `[updown] ws rate … (slow-consumer risk)`，每市场每 60 秒至多一行。

上游调用量：发现每 5 分钟 16 次 gamma；结算每拍（10 秒）对至多 40 个待结算市场调一次 `getMarketMeta`（哪 40 个按上次真拿到 meta 的时刻轮转：从没查过的最先，其余按上次检查时刻升序，同档按 `window_end` 升序，所以积压超过一批时前面一批一直拿不到终局也饿不死后面的；候选列表只取结算要读的列、不读路径，待结算数用 `COUNT(*)`；经 `market_meta` 缓存：未终局的行 TTL 30 秒，closed 行永久缓存，所以一个市场终局后只真正请求一次），单次在飞、每拍最多等 3 秒，超时本拍不结算、拉取继续在飞，返回时结果已进缓存、下一拍直接命中（2026-10-14 终审修复波改为此实际行为，替代初稿「结算每分钟至多 1 次分块请求」）；全部经 `fetchWithRetry` 计量。盘口只走 WebSocket。

## 7. 数据模型

| 表 | 键 | 主要列 |
| --- | --- | --- |
| `updown_markets` | `condition_id` 主键，`slug` 唯一 | coin、duration、window_start、window_end、up_token、down_token、fees_enabled、fee_json、status（upcoming / live / ended / settled / stuck）、winner（0 Up / 1 Down）、downtime_sec、msg_count、path_gz（路径 JSON 的 gzip）、resolved_at、discovered_at |
| `updown_cycles` | `UNIQUE(condition_id, variant)` | coin、duration、window_start、notional、shares、status（armed / ended / settled / void）、fills_json、triggers_json、up_sold、down_sold、proceeds、fee_usd、fee_known、redeem_usd、pnl_gross、pnl_net、scenario、flags_json、settled_at、trigger_offset_sec（首个止损触发距窗口起点的秒数，3 位小数，NULL = 未触发，口径见 §3；2026-10-14 加列：`saveCycleProgress` / `settleMarket` 与 `triggers_json` 同步写，已有的库由建表守卫 `ADD COLUMN` 补列后按 `json_extract(triggers_json, '$[0].tsMs')` 一次性回填，坏 JSON / 缺 `tsMs` 的行跳过；回填每次 openDb 都跑：先只读探测、有待回填的行才 UPDATE（0 行的 UPDATE 也要 WAL 写锁），部分索引 `idx_updown_cycles_offset_backfill`（`WHERE trigger_offset_sec IS NULL AND triggers_json != '[]'`）正常为空，稳态常数时间、不拿写锁） |
| `updown_daily` | `PRIMARY KEY(day, variant, coin, duration)` | n、n_void、各结局计数、pnl_net_sum、pnl_gross_sum、fee_sum、trigger_count |
| `updown_sessions` | 自增 | condition_id（所属市场；2026-10-14 起每个市场一条连接，此前按 5 分钟窗口开的旧行为 NULL）、opened_at、closed_at、window_start（所属市场的窗口起点）、assets（每市场 2）、msgs、reconnects、downtime_ms（该市场窗口内没有可用连接的毫秒数）、errors / skipped（录制器的错误数与预筛跳过数，与其它计数一样在关连接时落库；2026-10-14 终审修复波加列）、error、last_close（最近一次断线的 `<code> <reason>`，判死为 `- silent`，整段没断过线为 NULL；2026-10-14 线上事故修复加列）。两列新列由建表守卫 `ADD COLUMN` 补到已有的库；会话行保留 7 天 |

`fills_json` 每笔：`{side, trigger_ts_ms, trigger_bid, exec_ts_ms, exec_bid, spread, depth_at_bid, shares_sold, avg_price, proceeds, fee, slippage_usd, levels, partial}`。

路径 JSON（版本 1）按 gzip（level 6）压缩后存 `path_gz BLOB`（读侧 `getCycleDetail` 解压，页面与回放拿到的仍是下面这个对象；2026-10-14 终审修复波由 `path_json TEXT` 改来，本分支早期建出的 dev 库由建表守卫 `ADD COLUMN path_gz` 补列、旧列不删不读）：

```json
{
  "v": 1,
  "t0": 1791878400,
  "n": 300,
  "up":   { "bb": [505, ...], "ba": [510, ...], "lt": [510, ...] },
  "down": { "bb": [...],      "ba": [...],      "lt": [...] },
  "ladders": [ { "t": 1791878688, "side": "down", "bids": [[100, 798.4], [90, 644.9], ...] } ]
}
```

价格为 0.001 单位整数，缺数据的秒为 `null`。`ladders` 只在该边买一 ≤ 0.30 的秒记录前 5 档，使第二阶段能对保留期内的窗口以 1 秒粒度**近似**重算其它止损价的变体（标注为近似，不冒充实时结果）。

体量估算（上线后实测校正）：

| 项目 | 每天 |
| --- | --- |
| 市场数 | 约 3072（2304 个 5m + 768 个 15m 窗口） |
| 轮明细行（第一阶段 1 变体 / 第二阶段 8 变体） | 约 3072 / 24576 |
| 路径体积（gzip 后，见下表） | 约 17–32 MB（低侧占比 50% 时约 24 MB）；未压缩约 76–132 MB |

路径体积实测（2026-10-14 终审修复波，替代初稿「约 10 MB/天」的估计）：抛弃式生成器（`/tmp/ww-updown-pathsize/gen.mts`，不入库）驱动真实的 `createPathBuilder`，每边每秒 3 次盘口更新，一侧买一 ≤ 0.30 占窗口 30% / 50% / 70%（这些秒每秒记一条 5 档阶梯），每格 20 个种子取均值；1 KB = 1000 字节、1 MB = 10^6 字节。阶梯每档份额每次随机抽取，而真实盘口相邻秒的阶梯多半不变，所以压缩比偏保守。

| 窗口 | 低侧占比 | 原始 JSON（旧 `path_json`） | gzip level 6（`path_gz`） | 压缩比 |
| --- | --- | --- | --- | --- |
| 5m | 30% | 16.5 KB | 3.8 KB | 4.35× |
| 5m | 50% | 22.6 KB | 5.5 KB | 4.12× |
| 5m | 70% | 28.7 KB | 7.2 KB | 4.02× |
| 15m | 30% | 49.3 KB | 10.4 KB | 4.72× |
| 15m | 50% | 67.6 KB | 15.4 KB | 4.40× |
| 15m | 70% | 86.0 KB | 20.1 KB | 4.28× |

| 低侧占比 | 每天未压缩 | 每天 gzip | 旧默认（未压缩 × 14 天） | 新默认（gzip × 7 天） |
| --- | --- | --- | --- | --- |
| 30% | 75.9 MB | 16.8 MB | 1063 MB | 117 MB |
| 50% | 104.1 MB | 24.4 MB | 1457 MB | 171 MB |
| 70% | 132.3 MB | 31.9 MB | 1852 MB | 223 MB |

路径与其它表同在 `data.sqlite`（`lib/dbBackup.ts` 每日快照），所以默认保留同时下调。`/manage` 涨跌模拟分区的录制器表显示「路径存储 N MB / M 市场」（`/api/admin/updown` 的 `overview.pathBytes` / `pathMarkets`），上线后以它校正上表。

默认保留：路径 7 天（2026-10-14 由 14 天下调，见上表），轮明细 90 天，日汇总永久。矩阵与曲线读 `updown_daily`，轮明细表才读 `updown_cycles`。

`config` 行 `updown_sim`：

```json
{ "enabled": false,
  "coins": ["btc","eth","sol","xrp","doge","bnb","hype","zec"],
  "notional": { "5m": 20, "15m": 60 },
  "execDelayMs": 250,
  "publicVisible": false, "showControlGroup": false,
  "pathRetentionDays": 7, "cycleRetentionDays": 90,
  "disabledKeys": [], "hiddenKeys": [] }
```

本金改动只影响之后开的轮，每轮把自己的 notional 存在行里。

`disabledKeys`（2026-10-14 加，语义见 §18.1）：单独关闭的策略键（§3 的市场类型键，如 `btc_5m`），`[]` = 全开。读写两侧同一套归一化：去空白、小写、去重，只留格式合法（`/^[a-z0-9]{2,10}_(5m|15m)$/`）且币种在 `coins` 里的键，按 `coins × [5m, 15m]` 的顺序存（同一集合换个顺序保存不记 `config_history`）；从 `coins` 删掉的币，它的键随之消失，再加回来默认开着；非数组读成 `[]`，加字段之前写下的配置行同样读成 `[]`。总开关 `enabled` 是主闸：关着时全部停止，`disabledKeys` 不起作用；币种已从 `coins` 删掉的也视为关闭（`isStrategyEnabled`）。

`hiddenKeys`（2026-10-14 加，语义见 §18.2）：不对公众露出的策略键，`[]` = 全露出。键格式与归一化**与 `disabledKeys` 完全同一套**（`settings.normalizeStrategyKeys(coins, raw)`，两字段共用：删币即丢键、再加回来默认露出）；加字段之前写下的配置行读成 `[]`。与 `disabledKeys` 互相独立，引擎不读它。`visibleStrategyKeys(settings)` = `coins × [5m, 15m]` 去掉 `hiddenKeys`（按 coins 顺序），`isStrategyVisible(settings, coin, duration)` 同一判定——币种已从 `coins` 删掉的不算露出。

## 8. API

| 端点 | 鉴权 | 上游 | 用途 |
| --- | --- | --- | --- |
| `GET /api/updown` | 公开（`publicVisible` 关时非管理员得 `{visible:false}`）| 零 | 页面馈送：录制器状态、汇总、16 格指标、日净值曲线、分页轮明细、生效配置；另有 `triggerTiming`（止损时点分布，§3；同时带 `coin` 与 `duration` 时为 10 桶数组，否则为 `null`）、`disabledKeys`（单独关闭的策略键，§18.1；所有可见者都给，匿名只含露出的键）、`visibleKeys`（本次响应实际包含的策略键）与 `hiddenKeys`（未露出的策略键，只给管理员，匿名恒 `[]`）；非管理员只含露出的策略（§18.2） |
| `GET /api/updown/cycle/[id]` | 同上；轮所属策略未露出时非管理员 404 `{error:"not found"}`（与不存在的 id 同形） | 零 | 单轮含 fills 与路径，供回放 |
| `GET /api/updown/cycles.csv` | 同上（隐藏态非管理员 404 `{visible:false}`；点名未露出或不存在的 `coin` + `duration` 同样 404 `{visible:false}`）+ `guardExpensive` 每 IP 6 次 / 全局 30 次每分钟 | 零 | 轮明细 CSV 导出（§17）；非管理员不含未露出策略的轮 |
| `GET/POST /api/admin/updown` | `checkWriteAccess` → `guardExpensive` → zod → `openDb` | 零 | 读写 `updown_sim` 配置；`disabledKeys` 与 `hiddenKeys` 都可选（键须合法、至多 80 个，否则 400；不带 = 沿用库里的值，带 `[]` = 全开 / 全露出，§18） |

管理员识别沿用策略中心页的 `x-admin-token` 机制，响应带 `Vary: x-admin-token, cookie`。这四个端点是页面馈送 / 站内导出，不进 `docs/api-access.md` 的端点总览表与可靠性承诺表，只在 §16 变更记录加一行说明（与 `/api/follow` 的 2026-09-17 条目同款）。

## 9. 页面 `/updown`（第一阶段形态）

> **2026-10-14 改版**：首页主体改成与策略中心（`app/follow/page.tsx`）同构的「策略列表 / 卡片 + 详情弹窗」—— 一条策略 = 币种 × 周期（第一阶段 16 条），按周期分 5m、15m 两组。首页不再放 16 格矩阵、指标切换与总净值曲线，轮明细连同它的筛选搬进详情弹窗；首页 URL 只剩 `days`（旧链接里的 `coin / duration / scenario / flag / status / page` 打开即被清掉）。下文是改版后的形态。

客户端页（`"use client"`），`fetch("/api/updown")` 加可选 30 秒自动刷新；首页只把 `days` 经 `app/urlQuery.ts` 写进 URL（默认 30 天不写，`?preview=admin` 原样保留），首页请求带 `pageSize=1`（不渲染轮明细）；表格用 `div.ds-table-wrap > table.ds-table` 与 `data-label`；全部字面量走 `t()`，字典 `lib/i18n/dict/updown.ts` 并登记 `SHARDS` 与 `index.ts`。行、领先、分组、结局分布等可测逻辑在 `app/updown/strategyRows.ts`（单测 `strategyRows.test.ts`），`page.tsx` 不放命名导出。

- **不进顶部导航**（同 `/status`、`/guide` 的先例），公开可见打开前也不进 `STATIC_PAGES` 与 llms.txt；入口是直接 URL 与 `/manage` 分区里的链接。`/guide` 章节在公开可见时再加。
- 头部：eyebrow「纸面模拟 · 加密涨跌 5m / 15m」，标题「涨跌模拟单」；警示框写明：全部纸面；成交按当时买盘逐档撮合并扣吃单费；拆分视为窗口前完成；断线轮已剔除；非投资建议。
- KPI 行（五格，桌面一行）：录制状态（连接 / 在跑市场 / 每秒消息，取响应的 `recorder`——录制器全局口径、不按策略拆；判定为 `strategyRows.recorderState`，按页面上的行：页面上一条策略都没有（全部未露出）时只给中性的「—」，不报停用 / 在线 / 离线；总开关开着、没有连接而页面上的每条策略都单独关掉时显示中性的「全部策略已关闭」，不显示红色「离线」，§18.1——匿名时只看露出的策略，管理预览时与 `allStrategiesOff` 等价）、已记录窗口、已结算 · 剔除（如 `41 · 3`，剔除 = 未完整录到的窗口：断线超过 2 秒、引擎重启、策略关闭，悬停说明同此口径）、累计净盈亏、反转率（这两格跟随当前变体：取 `view.totals` 里生效变体那一行，取不到回落主变体汇总；变体名在页头标签里）。六格时 1080px 内容宽放不下（`.kpi` 每格下限 200px），会折成 5 + 1；本页把 `.kpi` 局部换成 flex-wrap，窄屏两格一行时第五格撑满末行（全局 `.kpi` 不动）。
- 筛选条：左 7 / 30 / 90 天；可见变体多于一个时再出现变体切换（码为值、主变体默认，写请求参数 `variant`，不写 URL）；右 列表 / 卡片（`localStorage` 键 `ww_updown_view`，首屏恒为列表、挂载后再读，同策略中心的 hydration 纪律）。
- 两组（5m、15m）：组头「5m · 每轮 $20」（金额读生效配置 `notional`）+「n 条」；组内按配置的币种顺序，一条策略一行 / 一张卡。行按响应的 `visibleKeys` 生成（2026-10-14，§18.2；缺该字段的旧响应按 `coins × [5m, 15m]` 全集）：匿名时未露出的策略没有行，「n 条」只数露出的；一组全部未露出时整组不画，一条露出的都没有时只剩一行「暂无公开的策略」。
  - **列表**（默认）：策略（币种 + 周期标签 + 状态标签）| 净盈亏 | 反转率（括号内为触发轮数，即反转率的分母；样本不足（按已结算轮数判）前加 ⚠；悬停看「触发 n 轮中反转 r · 95%CI lo–hi」）| 触发率 | 平均每轮 | 平均滑点 | 已结算 / 剔除 | 详情。还没有一轮结算的行战绩列为「—」、整行降一档；不提供点列头排序。
  - **卡片**：320 宽平铺；标题条（币种 + 周期 + 标签）→ 六格指标（净盈亏、反转率（副行为「(触发轮数) · 95%CI」）、触发率、平均每轮、平均滑点、已结算 · 剔除）→ 右下「查看详情 →」。还没有一轮结算的卡换成虚线灰底的「等待首轮结算」，领先卡蓝描边 + 蓝调阴影。
  - **标签**（列表、卡片、弹窗标题同一套）：领先（5m、15m 两组各评、每组至多一个：组内只在 `n ≥ 10`、没有停用也没有未露出的策略里比，净盈亏最高且严格高于第二名才标，候选不足两条或并列第一都不标；按组评是因为两组每轮本金不同，跨组比净盈亏永远偏向 15m；未露出的不参选，管理预览里的领先才与公众看到的是同一条）、样本不足 · n 轮（`0 < n < 10`，阈值复用策略中心 `LOW_SAMPLE_THRESHOLD`）、等待首轮（`n = 0`）、对照组（变体非主组）、已停用（2026-10-14，§18.1：运营在 `/manage` 单独关掉了这条策略，取响应的 `disabledKeys`；琥珀（`warn`），词条与颜色都同策略中心——它是运行状态，不是名称；战绩照常显示，样本不足 / 等待首轮照旧，所以可与等待首轮同时出现；已停用的卡不再用领先高亮）、未露出（2026-10-14，§18.2：取响应的 `hiddenKeys`，只有管理预览会带真实值，所以只在预览里出现；灰色默认 `<Tag>`，排在最后）。
- **详情弹窗**（宽 `min(1200px, 92vw)`，标题「币种 · 周期 · 变体」+ 同一套标签；每次打开回到总览；弹窗里不写 URL）。数据自取同一个 `/api/updown?variant=&coin=&duration=&days=`，轮明细筛选变化时再带 `status / scenario / flag`（页码回 1）与 `page`：
  - **总览**：净值曲线（按日累计，只画本策略一条；还没有一轮结算时显示「暂无已结算数据」）；战绩全景十二格（净盈亏 / 毛盈亏 / 费用 / 反转率含 95%CI / 盈亏平衡反转率 / 触发率 / 平均每轮 / 平均盈 / 平均亏 / 平均滑点 / 已结算 · 剔除 / 触发未成交的亏损轮）；结局分布四段比例条 + 图例（未触发 / 止损打在输方 / 打在赢方 / 两边都触发，计数来自 `CellStats` 的 `nNoTrigger / nLoserStopped / nWinnerStopped / nBothStopped`）；止损时点分布（2026-10-14，口径见 §3，数据为响应的 `triggerTiming`）：每桶一根堆叠柱（打在输方 / 打在赢方 / 两边都触发，配色与结局分布同一套），横轴 `0:00 / 0:30 / … / 5:00`（15m 为 `0:00 / 1:30 / … / 15:00`），柱顶「轮数 · 反转率」，悬停整格看三段计数、反转率与净盈亏；没有已触发的轮显示「暂无已触发的轮」（`app/updown/TriggerTimingChart.tsx`，纯 SVG）。
  - **轮明细**：筛选结局 / 状态（已结算 / 剔除 / 已结算 + 剔除）/ 标记（开盘 15 秒内触发 / 部分成交 / 触发未成交）；列：窗口（链到该轮的 Polymarket 页）、触发（首个止损触发的边 + 窗口内时刻，如 `down +4:21`；优先读 `trigger_offset_sec`，为空时按 `triggers[0]` 现算；回放成交表的触发列同一写法）、触发买一、执行买一、成交均价、滑点、费、赎回、净盈亏、结局、标记；弹窗里只看一个币种 × 周期，「市场」列逐行同值故隐去（`CyclesTable` 的 `hideMarket`，默认仍带这一列）；「回放」列吸附在表格右缘，表比弹窗内容区宽时横向滚动也始终可见；每页 50 轮分页；「回放」叠第二层弹窗画买一路径、止损线、成交点与结算结果（回放开着时 Esc 只关回放）；区块标题条右上「导出 CSV」（§17，带本弹窗的变体 / 币种 / 周期 / 天数，与轮明细当前的状态筛选无关）。
- 公开访客在 `publicVisible` 关时看到「尚未公开」空态；管理员带令牌看全量。
- **逐条露出**（2026-10-14，§18.2）：`publicVisible` 管整页，`hiddenKeys` 管单条。未露出的策略对公开访客整条消失——列表行、卡片、详情、曲线、轮明细、导出、KPI 汇总（已记录窗口 / 已结算 · 剔除 / 累计净盈亏 / 反转率）都不含它，全部由服务端在响应里剥掉，页面不另做过滤；唯一例外是响应里的 `recorder` 整块——录制器全局口径（`connected` / `liveMarkets` / `msgsPerSec` / `lastMsgAgeSec` / `pendingSettlement` / `stuck` / `discoveryFailStreak` / `discoveryStallSec`），不按策略拆，仍含未露出策略的市场，页面上即 KPI「录制状态」一格。管理预览（`?preview=admin` + 令牌）拿全量，未露出的挂「未露出」标签。详情弹窗取数时若响应回显的 `coin` / `duration` 与所看策略不一致（它在页面加载后被设为不露出、服务端回落成不限），按「未公开」处理（`strategyRows.queryMatchesStrategy`），不把别的策略的轮明细画在它的标题下。

第二阶段：注册表扩到多个变体后，筛选条的变体切换自动出现（一次看一个变体的 16 条策略），KPI 的累计净盈亏与反转率随之切到该变体；「显示对照组」开关（请求带 `control=1`）留待第二阶段，对照组的行挂「对照组」标签。

## 10. `/manage` 分区「涨跌模拟」

在 `app/manage/navigation.ts` 注册子项、`page.tsx` 的 switch 加一行、新建 `UpdownSection.tsx`（`SectionHead` + `ds-card`，GET / POST `/api/admin/updown`，`authHeaders(token)`）。内容：

- 开关：录制启用、公开可见、对照组公开可见。
- 策略开关（2026-10-14，§18）：「开关」下方一张矩阵，行 = 币种（跟着「币种」输入框走，改了不必先保存；新币录制与露出都默认开），列 = 5m / 15m，每格两个互相独立的复选框——「录制」（勾 = 录制，关掉的标红「录制已关」）与「露出」（勾 = 对公众露出，关掉的灰字「未露出」）；行首两组按钮「录制全开 / 录制全关」「露出全开 / 露出全关」各管一列；标题旁「录制已关 a · 未露出 b / 共 m 条」；勾选只改草稿，随「保存」提交 `disabledKeys` 与 `hiddenKeys`（都只发还在币种列表里的币的键）。纯逻辑 `app/manage/updownSwitchView.ts` 按「关掉的键集合」通用（`switchMatrix(coins, disabledKeys, hiddenKeys)` 每格 `{ recording, visible }`，`toggleSwitch` / `setCoinSwitches` / `offKeysFor` / `switchSummary` 两组键各调各的）。矩阵上方一句口径：录制——关掉只停止该策略的发现、录制与开新轮，在跑窗口按 disabled 剔除；历史与统计保留；总开关关闭时全部停止；露出——露出关掉的策略对公众整条消失（列表 / 卡片 / 详情 / 曲线 / 轮明细 / 导出 / KPI 汇总都不含它），管理预览全量；与「录制」互相独立。录制的说明条写明生效时机（引擎下一拍）、生效那一拍谁被剔除（窗口还没结束的在跑市场）谁照常收尾（窗口已结束、结束后约 15–25 秒才收尾的）、已发现窗口到点收档不计入剔除、重新打开不补录关闭期间已收档 / 已剔除的窗口与当前窗口的头部缺口、新币默认启用 / 删币视同关闭并清开关、`/updown` 上的「已停用」标签与「全部策略已关闭」、露出全关（`/updown` 上一条策略都没有）时公众看到的录制状态只是中性的「—」。露出的说明条写明：保存后公开接口下一次请求即生效（不经引擎）；匿名响应里不含它的哪些部分（列表行、卡片、格与曲线、轮明细、单轮详情 404、KPI 汇总四格、导出不含它的轮且点名它 404、它的「已停用」状态），例外是响应里的 `recorder` 整块（录制器全局口径，页面上即 KPI「录制状态」）；分组头只数露出的、整组未露出时不画；管理预览的「未露出」标签与它不参与「领先」；与录制互相独立；新币默认露出、删掉的币对公众同样不露出（历史不再计入公开的 KPI 汇总）、再加回来默认露出。页头 Tag：总开关开着、连接为 0 且每条策略都单独关掉时显示中性的「全部策略已关闭」，不再显示红色「已启用但无连接」。纯逻辑在 `app/manage/updownSwitchView.ts`（单测）。
- 参数：币种列表、5m / 15m 本金、执行延迟毫秒、路径与轮明细保留天数。变体网格 v1 固定在代码里，只读展示。
- 状态卡：近期连接会话、最后消息距今、每分钟消息数、待结算与 `stuck` 数、`void` 轮数；链接到 `/updown`。会话表每行是一个市场的连接（2026-10-14 起）：第一列「市场」= 大写币种 + 周期 + 窗口时间（旧版按窗口开的行只显示窗口时间），列最近 40 条，「最近关闭」列显示这条连接最后一次被断开的 code 与原因（`1013` 开头标红、悬停「服务端判定慢消费者」）；说明条写明每个市场一条连接、挂起时开、结束评估后关、首次立即重连随后退避。「连接 x/y」与页头 Tag 口径不变（在线连接数 / 状态行列出的连接数）。
- 循环健康随 `LOOP_META` 自动出现在 `/status` 与 `/manage` 健康页；`lib/i18n/dict/status.ts` 补该循环的英文名。
- `TaxonomyOverview` / 路由矩阵 / `KEY_SCOPES` 不动：本功能不是信号种类，不进推送与订阅范围。

## 11. 测试策略

TDD 逐模块，先红后绿：

| 模块 | 关键断言 |
| --- | --- |
| `slugs` | 300 / 900 秒对齐、slug 往返、15m 边界与每第三个 5m 边界重合 |
| `bookState` | 快照重排（最优档在末尾）、增量更新、size 0 删档、0.001 档价格不丢精度 |
| `fill` | 从买一向下逐档、加权均价、部分成交、`slippage_usd` 相对止损价、每档费用与 `takerFeeUsd` 闭式一致、`feesEnabled=false` 费 0 |
| `stopEngine` / `cycle` | 只认买一不认最新价；触发后按 `execDelayMs` 之后的阶梯成交（延迟 0 与延迟 250 两例，崩盘中延迟后成交更差）；T0 前 T1 后不触发；keep / cancel 两政策；四种结局分类；$20 / $60 的盈亏数值；`void` / `early_trigger` / `partial` 标记；重复更新幂等 |
| `stats` | 日汇总、反转率、盈亏平衡、Wilson 区间、回撤 |
| `store`（`:memory:`） | 建表幂等、唯一约束、结算写日汇总、裁剪只删到期行 |
| `recorder`（注入假 WebSocket） | 开关时机、重连退避、PING 判死、预筛不漏 ≤ 0.30 的买一、每秒线、会话行 |
| `loop`（假依赖） | T0 − 90 发现、挂起即开该市场的连接（恰 2 个 token）、收尾评估覆盖率后即关、覆盖率只取本市场连接、结算经假 `getMeta`、状态写 `config`（速率按连接增量）、摘要 |
| 路由 | 公开 / 管理员投影、`visible:false`、写接口守门与 zod |

仓库守卫测试必须全绿：`app/loopRegistry.test.ts`、`lib/i18n/coverage.test.ts`、`lib/i18n/dict.test.ts`（`SHARDS`）、`lib/docsPlansIndexParity.test.ts`；`npm run typecheck` 与 `npm run build:webpack`。

## 12. 分阶段交付

**第一阶段（本设计对应的实施计划）**

1. 只读压测（60 秒，抛弃式脚本）：全部在跑市场同时订阅，量总消息率、解析耗时、事件循环延迟；验证 PING / PONG、`price_change.size` 语义、追加订阅。据此定主线程还是 `worker_threads`。
2. `lib/updown/*` 全部模块，变体注册表只含 `stop10_keep`。
3. 引擎循环与三处注册、`/api/updown`、`/api/updown/cycle/[id]`、`/api/admin/updown`。
4. `/updown` 页（16 格总览、曲线、轮明细、回放）、`/manage` 分区、i18n 字典。
5. 文档：本设计、`docs/README.md` 索引、CHANGELOG、`api-access.md` §16 一行、ARCHITECTURE.md 数据流图加 `updown_sim 10s`。
6. PR → CI 绿 → 部署重建 → `/manage` 打开录制 → 看 `/status` 与 `/api/health` → 24 小时后看覆盖率、消息率、库增长 → 7 天后读 16 格。

**第二阶段**

1. 注册表扩到 8 个变体（码已在本文冻结），引擎自动为新变体开轮。
2. 页面矩阵加变体行与对照组开关。
3. 可选：对保留期内的路径按 `ladders` 近似重算新变体，结果单独标注「回放近似」。
4. 公开可见打开时：`/guide` 章节、`STATIC_PAGES`、llms.txt。

**以后（不承诺）**：`/v2/trades` 历史回测脚本（换事件来源复用同一撮合核心）；币种自动发现；推送。

## 13. 风险与未验证项

- 聚合消息压力未实测：第一阶段第 1 步解决，并给出主线程 / 工作线程的切换判据。（2026-10-14 线上实测：16 个市场挤一条连接 ≈2,500 条/秒，被服务端以 `1013 slow consumer` 反复断开，已改为每个市场一条连接，见 §16。）
- 阶梯保真度决定滑点保真度：执行时刻的阶梯来自最近一次 `book` 快照加其后的增量，两次快照之间的档位若有漏更新会让成交价偏乐观；压测要对照快照核验增量。
- `price_change` 增量语义未验证：若不可靠，阶梯退化为只用 `book` 快照（单市场约每秒 24 次，仍远优于轮询）。
- PING / PONG 未验证：若上游无应用层心跳，改为「窗口内 10 秒无任何消息且该市场上一分钟活跃」判死。
- gamma 对新窗口 slug 偶发查不到：跳过该币该窗并记日志，不阻塞其它市场。
- 结算意外（盘口以为 Down 赢、TWAP 判 Up）是策略本身的风险而非系统缺陷，会体现在 `winner_stopped` 里。
- 库增长：日汇总 + 两档保留期；上线 24 小时后用实测校正估算。
- 引擎重启当窗全部 `void`：这是诚实而非缺陷；重启频率本身在 `/status` 可见。

## 14. 用户裁决记录

| # | 裁决 | 日期 |
| --- | --- | --- |
| D1 | 止损触发看最优买价，不看最新成交价 | 2026-10-13 |
| D2 | 「领取两边」= 结算后赎回剩余持仓 | 2026-10-13 |
| D3 | 第二止损撤掉的变体作为次要对照组 | 2026-10-13 |
| D4 | 变体网格按方案 B：4 个止损价 × 2 种政策 | 2026-10-13 |
| D5 | 本金 5m 每轮 $20、15m 每轮 $100（5m 深度不够 $100） | 2026-10-13 |
| D9 | 15m 本金由 $100 改为 $60（审阅设计稿时的修订） | 2026-10-13 |
| D10 | 止损成交必须按真实盘口逐档撮合计滑点，滑点作为独立指标记录 | 2026-10-13 |
| D6 | 路线 A：WebSocket 实时录制 | 2026-10-13 |
| D7 | 分阶段：第一阶段只 `stop10_keep` × 16 市场类型；第二阶段全部变体 | 2026-10-13 |
| D8 | 独立页面，不进顶部导航 | 2026-10-13 |

设计者默认拍板、用户可推翻：执行延迟默认 250 毫秒；公开可见默认关；对照组默认折叠；止损严格「≤」；断线 2 秒即 `void`；路径保留 7 天（含 ≤ 0.30 的阶梯快照；初稿 14 天，2026-10-14 按 §7 实测体积下调）、轮明细 90 天；文档放 `docs/plans/` 而非 superpowers 默认目录。

## 15. 全仓改动清单（第一阶段）

| 区域 | 文件 |
| --- | --- |
| 新模块 | `lib/updown/{types,variants,slugs,discovery,bookState,fill,stopEngine,cycle,recorder,schema,store,stats,settings,loop}.ts` 及同名 `.test.ts` |
| 数据库 | `lib/db.ts` 末尾调用 `initializeUpdownSchema` |
| 引擎 | `worker/embeddedEngine.ts`（循环 + `beat`）、`app/loopMeta.ts`、`lib/health.ts`、`lib/i18n/dict/status.ts` |
| API | `app/api/updown/route.ts`、`app/api/updown/cycle/[id]/route.ts`、`app/api/admin/updown/route.ts` 及测试 |
| 页面 | `app/updown/page.tsx`、`lib/i18n/dict/updown.ts`、`lib/i18n/dict/index.ts`、`lib/i18n/dict.test.ts` 的 `SHARDS` |
| 运营页 | `app/manage/navigation.ts`、`app/manage/page.tsx`、`app/manage/UpdownSection.tsx` |
| 文档 | 本文、`docs/README.md`、`CHANGELOG.md`、`docs/api-access.md` §16、`ARCHITECTURE.md` |
| 抛弃式 | 压测脚本放 `scripts/` 之外的临时目录，不入库 |

## 16. 2026-10-14 线上事故：单连接 2,500 条/秒被 1013 反复断开 → 改为每市场一条连接

**现象**：线上按「每个 5 分钟窗口一条连接（T0 − 30s 开、T1 + 30s 关）」录制，一条 `/ws/market` 连接订阅 16 个市场的 32 个 token，消息约 2,500 条/秒、约 1 MB/秒，服务端反复以 `1013 slow consumer` 断开。每次重连约 1 秒缺口，每窗累计 4–20 秒，超过「窗口内断线累计 > 2 秒整窗剔除」的硬规则：7 天 328 窗只有 8 窗结算、320 窗 void（原因以 `downtime` 为主）。

**证据**：同一窗口 8 个币的 `downtimeSec` 完全相同（它们共用一条连接）；路径逐秒数据里 BTC / ETH / SOL 在同一批秒同时无帧。官方文档 / AsyncAPI 合约与实测都表明订阅参数（`level` / `custom_feature_enabled` / `initial_dump`）不能减少消息量，拆连接是唯一手段；压测单连接 1,700 条/秒稳定，32 个 token 挤一条连接 3 秒即被踢（与 Task 0 压测补充观测 1 的 `1013 'slow consumer: send buffer full'` 同形）。

**修法**（订阅帧与 PING / PONG 协议不变）：

- **每个市场一条连接**（2 个 token），生命周期跟市场走：`arm()` 挂起时开（含重启恢复的重新挂起），`endLive()` 算完覆盖率即关（不再保留 30 秒），停用分支与 `shutdown()` 关全部；删除按 5 分钟窗口开关连接的那一步（`SESSION_LEAD_SEC` / `SESSION_LINGER_SEC` / 「armed but unsubscribed」告警随之删除）。同时在线的连接数 = 在录市场数（默认 8 币 × 2 周期 = 16 条），窗口边界前后约 30–50 秒新旧市场的连接并存（15m 边界最多 32 条）。
- **覆盖率只看本市场的连接**：挂起前的头部缺口 + 该市场连接在 `[max(start, armedAt), end)` 内的断线；没有会话记录（开连接失败）= 整窗未覆盖。别的市场断线不再连坐。
- **重连更快**：默认退避改为 `[0, 500, 1000, 2000, 4000, 8000]` 毫秒（第一次立即）；退避只在这条连接存活满 5 秒（open 到断线起点，判死时回溯到最后一帧）时归零 —— 「连上 3 秒就被踢」逐级退避，长寿连接偶发断开立即重连。
- **可见性**：会话行加 `condition_id` / `last_close`（§7）；状态行 `sessions[]` 每项带 `conditionId` / `slug`；消息速率按连接增量求和（连接关闭那一拍不再读 0）；单条连接本拍超过 1500 条/秒记 `[updown] ws rate <slug> <n>/s exceeds 1500/s (slow-consumer risk)`（每市场每 60 秒至多一行）；`/manage` 会话表按市场显示并加「最近关闭」列（§10）。

部署前真网冒烟（2026-10-14 04:41–05:04 UTC，本机经沙箱代理）：完整录到的 32 个市场窗口全部 downtime < 2 秒（29 个 0 秒，BTC 5m 三窗各约 1.1 秒），64 条连接共 3 次断线，全在 BTC 5m（`1013` ×2、`1006` ×1，各一次立即重连）；细节见实施计划「线上事故修复（2026-10-14）」。

部署后核对：`/manage` 会话表的「最近关闭」不应再成片出现 `1013`；`/updown` 的剔除率应回落到「断线 > 2 秒」的真实少数；日志 `grep "ws closed"` 看 code 分布。

## 17. 导出：`GET /api/updown/cycles.csv`（2026-10-14）

给策略优化拿去本地分析的逐轮明细，零上游、只读库。实现：路由 `app/api/updown/cycles.csv/route.ts`，纯函数 `lib/updown/csv.ts`（`buildCyclesCsv` / `cyclesCsvFilename`），查询 `lib/updown/read.ts`（`parseCyclesExportQuery` / `listCyclesForExport`）。

- **可见性与限流**：与 `/api/updown` 一致——`publicVisible` 关时非管理员 404 `{visible:false}`；对照组码同 `parseUpdownQuery` 的 `allowedCodes`（管理员或 `showControlGroup`，且请求带 `control=1`）。`guardExpensive("updown-csv", { perIp: 6, global: 30 })`，超限 429 纯文本。响应带 `Vary: x-admin-token, cookie`、`Cache-Control: private, max-age=60`。
- **参数**：`coin` / `duration`（不带 = 全部）；`days`（默认 30、上限 365，与轮明细同样按秒截 since）；`status`（`settled` / `void` / `all`，默认 `all` = 已结算 + 剔除，进行中的轮不导）；`variant`（不带或空串 = 本次全部可见变体；带了只导这一个，不可见回落主变体，同 `/api/updown`）。
- **行数**：单次最多 50,000 行，排序同轮明细（新窗口在前，同窗口按变体码、再按 id 倒序）；超出时截掉最旧的、响应带 `X-Truncated: 1`。第一阶段不带币种与周期导 30 天约 9.2 万行会截断；页面链接恒带币种与周期（弹窗最多 90 天，约 2.6 万行）不会截断。
- **文件**：`Content-Disposition: attachment; filename="updown-cycles-<coin|all>-<duration|all>-<days>d.csv"`。表头即首行（不加 `#` 注释行，pandas / Excel 直接读），`\n` 换行、末尾换行；数字不加引号、ASCII 负号（CSV 面向工具，不用页面的 U+2212）、最多 6 位小数（抹掉浮点尾巴）；字符串按 RFC 4180 转义（复用 `lib/datasetExport.ts` 的 `csvField`）；空值一律空串。
- **列**（固定顺序，只许往末尾追加）：

| 列 | 含义 |
| --- | --- |
| `cycle_id` | `updown_cycles.id` |
| `variant` / `coin` / `duration` | 变体码 / 币种 / 周期 |
| `window_start_utc` / `window_start_unix` | 窗口起点（ISO 8601 UTC / Unix 秒） |
| `slug` | gamma 事件 slug |
| `status` / `scenario` / `void_reason` | `settled` 或 `void`；结局标签（剔除轮为空）；剔除原因码 |
| `flags` | 标记，多个用竖线连接（如 `early_trigger\|unfilled`） |
| `notional` / `shares` | 本金 / 每边份额 |
| `trigger_side` / `trigger_offset_sec` | 首个止损触发的边与窗口内秒数（§3；列为空时按 `triggers[0]` 现算） |
| `trigger_up_offset_sec` / `trigger_down_offset_sec` | 两边各自的触发秒数（该边没触发为空） |
| `exec_bid` / `trigger_bid` / `avg_price` / `shares_sold` | **首笔**成交（按成交时间）的执行买一 / 触发买一 / 成交均价 / 股数（没成交为空） |
| `slippage_usd` / `fee_usd` / `proceeds` / `redeem_usd` | 整轮滑点 / 费（未知为空）/ 卖出收入 / 赎回 |
| `pnl_gross` / `pnl_net` | 整轮毛 / 净盈亏 |
| `winner` | 结算赢方 `up` / `down`（剔除轮为空） |

  剔除轮只记录触发与成交事实，金额列从未结算：`proceeds` / `slippage_usd` 为 0，`fee_usd` / `redeem_usd` / `pnl_gross` / `pnl_net` / `winner` 为空；分析时按 `status` 过滤。
- **页面入口**：详情弹窗「轮明细」区块标题条右上「导出 CSV」（`app/updown/ExportCsvLink.tsx`），带本弹窗的 `variant / coin / duration / days`。点击一律 fetch → blob 存成文件（文件名取 `Content-Disposition`），从不让浏览器直接导航到导出地址——429 / 404 / 500 不会顶掉 `/updown` 页面，失败时按钮旁一行「导出失败：…」；预览模式（`?preview=admin`，页面未公开）下请求带 `x-admin-token`（导出端点只认它）；下载在飞时按钮置灰，并用 ref 挡住同一帧里的连点。
- **日志**：每次导出一行 `[updown] cycles.csv rows=N [TRUNCATED] variants=… coin=… duration=… days=… status=… admin=… Xms`，失败一行 `[updown] cycles.csv export failed: …`（返回 500 纯文本）。
- 站内导出，与 `/api/updown` 同款不在 `docs/api-access.md` 的契约里，只在其 §16 变更记录登记。

## 18. 每条策略开关：录制 / 露出（2026-10-14）

每条策略（币种 × 周期，第一阶段 16 条）两个互相独立的开关，键都是 §3 的市场类型键：**录制**（§18.1，`disabledKeys`）管引擎录不录，**露出**（§18.2，`hiddenKeys`）管公众看不看得见。两者分别照策略中心的「每档一个启用」与「逐档露出」；运营页同一张矩阵，每格两个复选框（§10）。

### 18.1 录制（`disabledKeys`）

此前只有总开关 `enabled` + 币种列表：5m 与 15m 分不开，想单独停一条策略（如线上老被 `1013` 踢的 BTC 5m）做不到。现在每条策略（币种 × 周期，第一阶段 16 条）一个开关，总开关保留为主闸；语义、运营页、公开页标签照策略中心「每档一个启用」。

- **设置**：`updown_sim.disabledKeys`（§7）。判定 `isStrategyEnabled(settings, coin, duration)`：总开关关着恒 false；币种已从 `coins` 删掉的视为关闭（它留下的 upcoming 不挂起、在跑的按下面第 2 条剔除）；否则看键在不在 `disabledKeys` 里。`allStrategiesOff(settings)`：`disabledKeys` 覆盖全部 `coins × [5m, 15m]`（币种为空不算）——总开关开着时这是合法状态，不是故障。
- **引擎**（`lib/updown/loop.ts`，每拍读一次设置）：
  1. **开关变化**：与上一拍的快照比，每个新关 / 重开的键各打一行 `[updown] strategy <key> disabled|enabled`，同一变化只打一次；键因币种被删而消失的打 `dropped: coin removed`（不是「打开」）；新 runner 的第一拍把当前已关的键各报一行。总开关关着时照样比对。
  2. **在跑中途关闭**（第 1 步之前，所以也在发现与第 3 步收尾之前）：`live` 里键已关闭、**窗口还没结束**（`now < window_end`，含已提前挂起、尚未开始的）的市场关它的连接（会话行照常落库）、整窗按 `disabled` 剔除（进 `n_void`），日志 `[updown] strategy <key> disabled: void <slug>`。窗口已结束、还在 15 秒收尾宽限里等尾部断线入账的**不剔除**：照常走第 3 步收尾，按真实覆盖率记 `ended` / `downtime`，随后正常结算（复审裁决，2026-10-14；与总开关关闭不同——总开关关闭时在录市场一律剔除）。单市场版本 `voidLive(cid, reason, nowSec)`，总开关的 `voidAllLive` 逐个调它。
  3. **重启恢复**（第 1 步）：库里 `live`、窗口未结束但键已关闭的不重新挂起、不开连接，整窗 `disabled`（同上一行日志）。
  4. **到点不挂起**（第 4 步挂起，及第 1b 步停机期间整窗错过的）：键已关闭的 `upcoming` 市场不挂起、不开轮、不开连接，直接收档（`endMarket` 带 `voidReason: "disabled"`，没开过轮所以不进 `n_void`），随后由结算步按全 void 市场收成 `settled`；日志 `[updown] skip <slug>: strategy <key> disabled`。还没到挂起时刻的留在 `upcoming`，这期间重新打开就照常挂起。
  5. **发现**（第 2 步）：跳过已关闭的键。重新打开没有补录：关闭期间已收档（第 4 条）或已剔除（第 2、3 条）的窗口保持原样，不会重新录制——发现层只插入库里还没有的 slug，第 4 步只挂起 `upcoming`。下一拍发现层补上当前与后 2 个窗口里还没发现过的，录制从第一个没在关闭期间被收档或剔除的窗口恢复；当前窗口若是这时才补上的，会中途挂起，头部缺口按未覆盖计（> 2 秒即整窗 `downtime`），它之后的窗口完整录制。每条策略都单独关着（总开关开，`allStrategiesOff`）= 没有上游工作：发现停滞清零（同总开关关闭），不会因一次旧的停滞判红。
  6. **诊断**：`TickSummary.strategiesOff` = `disabledKeys` 条数（不含总开关），日志汇总行尾 ` off=N`；录制器状态行加可选字段 `disabledKeys`。
- **管理 API**：`POST /api/admin/updown` 的 `disabledKeys` 可选，`z.array(z.string().regex(STRATEGY_KEY_RE)).max(80)`（与归一化共用正则：小写，大写键 400），经归一化落库；**不带时沿用库里的值**（旧客户端不会把单独关闭的策略悄悄全打开），带 `[]` 才是全开。GET / POST 回包的 `settings` 与 `defaults` 都带该字段；保存日志带 `disabled=[…]`。
- **运营页**：§10「策略开关」。
- **公开页**：`UpdownView.disabledKeys`（来自设置，所有可见者都给；匿名只含露出的键，§18.2）→ `StrategyRow.disabled`；已停用的不参与「领先」评定，`lowSample` / `empty` 照旧；`StrategyTags` 加琥珀色「已停用」（`warn`，与策略中心一致，§9），列表、卡片、弹窗标题三处同源。总开关的状态仍看 KPI「录制状态」；总开关开着、每条策略都单独关掉时那一格显示中性的「全部策略已关闭」（运营页页头 Tag 同理；`/updown` 自露出开关起按页面上的行判，§18.2）。KPI「已结算 · 剔除」的悬停说明改为「未完整录到的窗口（断线超过 2 秒、引擎重启、策略关闭）」。
- **历史与统计保留**：关闭不删任何数据，已结算的轮、日汇总、曲线照常显示；只是之后不再产生新轮。

### 18.2 露出（`hiddenKeys`）

照策略中心的「逐档露出」（`followDisplaySettings.visibleCodes`，真剥离）：露出关掉的策略对公众整条消失，管理预览全量；与录制互相独立——不露出的照常录制，停止录制的照常露出（挂「已停用」）。默认全部露出。

- **设置**：`updown_sim.hiddenKeys`（§7），归一化与 `disabledKeys` 共用 `normalizeStrategyKeys(coins, raw)`（删币即丢键、再加回来默认露出）。`visibleStrategyKeys(settings)` / `isStrategyVisible(settings, coin, duration)`：`coins × [5m, 15m]` 去掉 `hiddenKeys`，删掉的币不算露出。引擎不读它。
- **读模型**（`lib/updown/read.ts`）：`UpdownQuery.allowedKeys: string[] | null`（null = 不限：管理员 / 管理预览）。`parseUpdownQuery` 的 `allowedKeys` 选项：请求同时带 `coin` 与 `duration`、而它们拼成的键不在其中（未露出，或根本没有这条策略——两者同形，不给人试探藏了什么）→ 两者都回落不限，同 `allowedCodes` 对不可见变体回落主变体；只带一个维度的照常筛，由查询层兜底。`buildUpdownView` 把 `updown_daily` 在内存里按键过滤后再聚合，所以 `cells` / `totals` / `summary`（KPI）/ `curves` 都只含可见策略；`listCycles` 与 `listCyclesForExport` 加 `(c.coin || '_' || c.duration) IN (…)`（空集直接返回空），`triggerTimingOf` 对不可见的键返回 `null`（兜住改写过的查询），`getCycleDetail(db, id, allowedCodes?, allowedKeys?)` 把两组可见性条件下推进 `WHERE`，不可见策略的轮与不存在的 id 一样查不到行（不为它读 `path_gz`），返回 `null`。设置读侧：`disabledKeys` / `hiddenKeys` 存在却不是数组时读成 `[]` 并记一行 `[updown] settings: <field> malformed, treating as []`（字段缺失静默）。
- **视图字段**：`visibleKeys`（本次响应实际包含的策略键，按 coins × [5m, 15m]；管理员 = 全部配置的策略）、`hiddenKeys`（只在 `allowedKeys` 为 null 时给真实值，匿名恒 `[]`）。匿名响应里不出现任何未露出的键：`disabledKeys` 只含露出的键，`coins` 只列至少有一条露出策略的币——全集减去 `visibleKeys` 就能推出藏了哪些，所以两条都未露出的币不列（一个币只藏一条时，页面按币 × 周期排布，缺的那条本就看得出来）。`query.allowedKeys` 随 `query` 回显，匿名时就是 `visibleKeys`。
- **路由**：`/api/updown`、`/api/updown/cycle/[id]`、`/api/updown/cycles.csv` 对非管理员传 `allowedKeys = visibleStrategyKeys(settings)`，管理员传 null。单轮详情对未露出策略的轮 404 `{error:"not found"}`（与不存在的 id 同形）；导出点名未露出（或不存在）的 `coin` + `duration` 时 404 `{visible:false}`（与整页隐藏同形，`CyclesExportQuery.keyNotVisible`），不回落成全量导出，匿名 404 不记导出日志。`Vary` 不变。`POST /api/admin/updown` 的 `hiddenKeys` 可选（zod 同 `disabledKeys`：键须合法、至多 80 个，否则 400；不带 = 沿用库里的值，带 `[]` = 全露出；两组键各管各的），保存日志带 `hidden=[…]`，没带时注明 `(hiddenKeys kept)`。
- **运营页**：§10「策略开关」每格的「露出」复选框与行首「露出全开 / 露出全关」。
- **公开页**：行按 `visibleKeys` 生成（§9），分组头「n 条」随之变化，整组未露出时不画，一条都没有时只剩「暂无公开的策略」；`StrategyRow.hidden` ← `hiddenKeys`，`StrategyTags` 加灰色「未露出」（只在管理预览出现），未露出的不参与「领先」评定（预览里的领先与公众看到的是同一条）；KPI「录制状态」改按页面上的行判（`strategyRows.recorderState`）：一行都没有时中性「—」（不报「全部策略已关闭」——那等于说藏起来的也都停了——也不报停用 / 在线 / 离线），页面上每条都已停用时「全部策略已关闭」（`allRowsDisabled`；匿名只看露出的策略，管理预览与 `allStrategiesOff` 等价）。详情弹窗的回落守卫：响应回显的 `coin` / `duration` 与所看策略不一致时按「未公开」处理（`queryMatchesStrategy`）。KPI、曲线等已由服务端过滤，页面不另做过滤。
- **口径边界**：匿名响应里的 `recorder` 整块是录制器全局口径（连接、在录市场、每秒消息、最后消息距今、待结算、`stuck`、发现停滞），不按策略拆，仍含未露出策略的市场。删掉的币对公众同样不露出：它在日汇总里的历史不再计入公开的 KPI 汇总（管理员照常全量）——此前公开 KPI 会算进已删币的历史，页面上却没有它的行。
- **生效**：公开接口每次请求读设置，保存后下一次请求即按新配置，不经引擎。
