# Y 系列阶段 5 细化（T34–T44，2026-12-18）

阶段 4 收尾以后，按代码里的实际情况和读到的上游数据，把阶段 5 开发文档（`2026-12-17-y-series-specs.md` 的「阶段 5 开发文档」）细化一遍。原文不改，这里只写和原文不同的地方，以及原文没写到的地方。没提到的照原文做。

## 现状

- GitHub 运行机从 12-17 18:40Z 起因为账单问题不启动任务。所以原文「先推探针，看运行机日志」这一步暂时做不了。
- 这一期的探针照样写进 `lib/upstreamCanaryProbes.ts`。
- 能从开发环境读到的上游（gamma 经网页读取工具、`clob.polymarket.com` 直连）先读一遍，按读到的形状写正式代码。读不到的按官方文档写，PR 里写明「按文档，未实测」。
- 运行机恢复后，每日的 canary 跑一遍，把结论补进各自的 PR。
- 阶段验收第 1 条（四个探针都有运行机日志）要等运行机恢复。阶段小结里照实写。

## T34 阶梯盘：gamma 档位字段（2026-12-18 读到的）

读了三个事件：

- `what-price-will-bitcoin-hit-in-december-2026`：V2，阈值盘，进行中。
- `bitcoin-above-on-december-19`：V1，阈值盘，已结算。
- `bitcoin-price-on-december-19`：V1，区间盘，已结算。

读法都是 gamma `/events?slug=`。

- **`groupItemThreshold` 不是门槛值，是展示顺序。**
  - 它是从 0 起的整数，V1 是字符串 `"0"`，V2 是数字，中间可能有跳号。
  - 门槛值只在 `groupItemTitle` 里：`"80,000"`、`"↑ 100,000"`、`"↓ 60,000"`、`"<82,000"`、`"82,000-84,000"`、`">100,000"`。
  - 所以排序和分类都按标题里解析出的数，不按 `groupItemThreshold`。
- **没有 `groupItemRange` 字段。** 原文要确认的三个字段里，这一个在三个事件里都不存在。
- **`version` 是 `"v1"` / `"v2"`。** 只记下来，不参与分类。
- **区间盘是负风险事件**（`negRisk: true`），标题是 `<X`、`A-B`、`>X`。**阈值盘不是负风险**（`negRisk: false`）。
- **一个阈值事件里可以同时有两组。**
  - 「↑ X」= 曾经涨到 X，X 越大越不可能。
  - 「↓ X」= 曾经跌到 X，X 越小越不可能。
  - 两组分开算，各是一条阶梯。没有箭头的纯数字（V1 的 `above ___`）按问题里的词定方向：`above / reach / hit / at least / or more / greater / over` 是向上，`below / dip / less / under` 是向下。定不了方向的这一格不要。
- **同一个门槛可能有两个市场**，例如「(from December 3)」这种后来补开的。两个市场的条件不完全一样，分不清哪个算数，这个门槛的两个市场都不进阶梯（原文：分不清的不处理）。
- **盘口价。** gamma 事件行里每个市场都带 `bestBid`、`bestAsk`，就是 CLOB 盘口的买一、卖一。没有买一时这个键不出现。
  - 倒挂按这两个数算，和 `/yield` 的加总偏离同一口径：每 10 分钟随收益循环一次，问 gamma `/events`，十个事件一批，和加总偏离共用那一轮的时限。不另读 CLOB `/book`。
  - 原文「盘口读取共用那个循环的预算」就是指这个。
- **24 小时前的读数**用每个市场的 `oneDayPriceChange`：现价减去它，夹在 0 到 1 之间。读不到就不算 24 小时移动。
- **读哪些事件。**
  - 行情快照最近两轮里，至少有两个市场的事件，不含短周期盘，按事件 24 小时成交从大到小取前 60 个。
  - 加总偏离已经读的负风险事件不重复问，直接用同一批读到的行：区间盘就是负风险事件。
- **倒挂。**
  - 向上阶梯里，门槛低的卖一低于门槛高的买一：买低门槛、卖高门槛，扣掉两边每股手续费（`lib/yieldRules.ts` 的 `feePerShare`）以后每股还赚。
  - 向下阶梯里，门槛高的卖一低于门槛低的买一。
  - 任意两档都比，不只是相邻两档。差额正好被手续费吃掉的不算。手续费读不懂的那一对不报，单独计数。
- **表** `ladder_latest`：
  - 主键是事件加组（`range` / `up` / `down`），只留最新一轮。两小时没再读到的行删掉，和 `neg_risk_sum` 一样。
  - 存储台账登记为可重建。
- **探针** `gamma-ladder`：从行情快照挑一个阈值事件和一个区间事件，读 gamma 事件行，检查四件事：
  - `groupItemTitle` 能解析出门槛；
  - `groupItemThreshold` 还是序号；
  - `bestBid` / `bestAsk` 还在；
  - `groupItemRange` 出现了就提醒（形状变了）。

## 其余任务

T35–T44 在做到之前各自再读一遍上游，写进这份文件的新小节。这份文件只往后加，不回改。

## T35 阶梯盘页面（12-18 补）

- 没有新的上游读取，全部读 T34 写的 `ladder_latest`（30 分钟以内）。
- 规格说「`lib/marketAlertRules.ts` 加规则类型 `ladder_inversion`」。那几类规则存在 `watch_rules`，回退到之前的代码时认不出新类型会让整张规则表读不出来（T15 的教训）；所以和 T28、T30 一样，规则存在自己的表 `ladder_alert_rules`（一人一条），站点开关 `ladder_alerts` 默认关，登记进开关总表（手动）。
- 门槛按扣费后每股的美分（默认 1¢，0.1–20），随收益循环每 10 分钟判断一次，一个用户一轮至多一条消息，同一条阶梯 3 小时一次。
- 图用现成组件：区间盘 `BarList`（概率柱），阈值盘 `Dumbbell`（每格现在和 24 小时前）；中位数、24 小时前的中位数、永续现价都用标签标在对应的格上。
- 机会榜四个预设都加一栏：这个市场作为倒挂两腿之一时最大的差额。

## T36 新盘雷达（12-18 补）

- 上游（docs.polymarket.com/api-reference/wss/market，12-18 读）：订阅消息带 `custom_feature_enabled: true` 时多推 `best_bid_ask`、`new_market`、`market_resolved`。`new_market` 有 `id`、`question`、`market`（condition id）、`slug`、`assets_ids`、`outcomes`、`event_message{id, ticker, slug, title, description}`、`timestamp`（毫秒字符串）、`tags`，可选 `condition_id`、`clob_token_ids` 等；`market_resolved` 有 `market`、`assets_ids`、`winning_asset_id`、`winning_outcome`、`timestamp`。心跳每 10 秒发 `PING`。文档没写 `new_market` 是不是不管订了什么都推。
- 开发环境连不上 ws-subscriptions-clob，运行器也停着：按文档写，探针 `ws-market-features`（只在 PR 上跑，`CANARY_NEW_MARKETS_PASS`）照引擎的订阅方式收 90 秒，报三种事件来没来、字段缺没缺；`new_market` 一条都没有时提醒（也可能只是没有新盘上线）。
- 单独一条连接，种子是行情快照里排名最靠后的一个长周期市场的两个 token（订阅不能为空，消息最少），`initial_dump: false`；`price_change`、`book` 只做字符串预筛不解析。
- 短周期涨跌盘（5 分钟、15 分钟、整点、4 小时）一天上千个，只计数不存——存 90 天会有十几万行没人看的行。判定只能看 slug（`new_market` 不带截止时间）。
- 第一小时的价格路径：规格只说「第一小时的价格路径」，行情快照只覆盖全站前 1,000，新盘多半不在里面，所以新盘入库后订它首个结果一小时，按分钟存中间价（价差 ≤ 10¢，否则成交价）；同时最多跟 100 个。没跟上的用 5 分钟线补。
- 「提前放进现有的结算查询队列」：`settlement_watch` 里还在查的这一行下一次查改成现在，并叫醒结算进度循环（30 秒后，两轮至少隔 2 分钟）；累计成交 ≥ $100,000 的叫醒结算清零循环（3 分钟后，给 gamma 时间把它列进已结算列表；两轮至少隔 5 分钟）。两个循环改用 `lib/loopTimer.ts`，平时的节奏不变。
- 个人规则「新盘首批大单」：和 T28/T30/T35 一样存在自己的表 `new_market_alert_rules`，站点开关 `new_market_alerts` 默认关，登记进开关总表（手动）。门槛按单笔金额（默认 $10,000，$1,000–$1,000,000）；每 5 分钟看游标之后的大额 / 聪明钱告警；同一个新盘一人一次；开关关着时只挪游标（打开后不补发）。
- Discord 服务菜单到了 1,924 / 1,900：拿掉不在导航和站点地图里的 /guide（功能说明书），和 T27 拿掉 /status 一样。


## T37 持仓者发言（12-18 补）

- 上游（docs.polymarket.com/api-reference/comments/list-comments + 12-18 实读 `gamma-api.polymarket.com/comments`）：`GET /comments?parent_entity_type=Event&parent_entity_id=<事件数字 id>&get_positions=true&holders_only=true&order=createdAt&ascending=false&limit=…`。`parent_entity_type` 只能是 `Event`、`Series`、`market`；用 `market` 加市场 id 实测返回 4xx，所以按事件读，一条评论落在哪个市场看作者持仓。行字段：`id`（字符串）、`body`、`parentEntityType`、`parentEntityID`、`parentCommentID`（顶层评论没有这个键）、`userAddress`（= `profile.baseAddress`，不是交易钱包）、`createdAt`、`reactionCount`、`reportCount`、`profile{name, pseudonym, displayUsernamePublic, proxyWallet, positions[{tokenId, positionSize}]}`。`positionSize` 是 6 位小数的股数字符串（"7457921579" = 7,457.92 股）。
- 本地没有 gamma 事件的数字 id（行情快照只存 slug）：评论循环自己按 slug 批量问 gamma `/events/keyset`（和事件分类同一个接口，一次 20 个），存进 `holder_comment_events`，不改行情快照的表。
- 范围：行情快照里新鲜的、不是短周期盘的市场，按未平仓量（`market_latest.oi`）取前 50，归到事件；每个事件一小时读一次；每 10 分钟一轮，一轮最多 25 个这一小时还没读的事件，和做市商库存同一个节奏（排在 10 分钟格的第 420 秒）。一次读最新 50 条；只看上次读到之后的（第一次看最近 7 天）。
- 作者是谁：`profile.proxyWallet`（交易钱包，小写）。持仓金额 = 每个 tokenId 的股数 × 行情快照里那一边的现价；只数行情快照里认得的 token。留下的条件：钱包在聪明钱池里，或者在这个事件的某一个市场持仓不低于 $1,000；评论挂在持仓最大的那个市场上。
- 去掉：正文去掉控制字符、合并空白后不到 12 个字的；带链接的（`http(s)://`、`www.`、常见域名后缀）；同一段正文（小写、去空白后）本站 90 天内已经存过的，不管谁发的；被举报 3 次以上的。正文按字符截到 500。
- 显示：只按纯文本显示（React 文本节点，不用 innerHTML），展示前再去一次链接；作者显示 Polymarket 公开的名字（`displayUsernamePublic` 为假时只显示缩写的钱包地址），不显示头像。页面和市场卡都写「来自 Polymarket 评论区，不代表本站观点」。
- 个人规则「持仓者发言」（`holder_comment`）：和 T28/T30/T35/T36 一样存在自己的表 `holder_comment_alert_rules`，站点开关 `holder_comment_alerts` 默认关，登记进开关总表（手动）。门槛：作者持仓（默认 $10,000，$1,000–$1,000,000），可选只看聪明钱；每轮评论循环之后看游标（`holder_comments.id`）之后新存的；一人一轮至多一条消息，最多列 5 条。
- 表 `holder_comments` 保留 90 天；`holder_comment_events` 是事件 id 缓存，永久（几千行）。探针 `gamma-comments`（每天跑）：问一个评论数最多的开着的事件，看字段还在不在、`positionSize` 还是不是整数字符串。

## T38 比分流录制（12-18 补）

- 上游（docs.polymarket.com/market-data/websocket/sports 与 /api-reference/wss/sports，12-18 读）：`wss://sports-api.polymarket.com/ws`，不用订阅，连上就推所有进行中比赛的更新，一条消息一场比赛、没有外层信封；服务端每 5 秒发 `ping`，10 秒内要回 `pong`。字段 `slug`、`gameId`、`leagueAbbreviation`、`homeTeam`、`awayTeam`、`status`、`live`、`ended`、`score`（"主-客" 一个字符串）、`period`、`elapsed`、`turn`、`last_update`、`finished_timestamp`。两页文档不一致：一页只列 `slug`，另一页的例子只有 `gameId`。录制器两样都认，都没有的丢掉。官方原话：比分仅供参考，可能延迟、有错或漏掉最近的事件，不能作为交易依据；凡是用到比分的地方都带这句（`SPORTS_CAVEAT`）。
- 对应：文档没说比赛怎么对到预测盘的事件。gamma 事件对象没有 `gameId`，体育事件的 slug 和比分 slug 是同一种写法（例 `nfl-sf-lac-2026-12-18`），所以按 slug 对 gamma 事件 slug。只录对得上本站认得的事件（行情快照两天内见过的 `event_slug`、新盘表里的）的比赛；对不上的只计数，状态里留至多 5 个例子。认得的事件每 10 分钟刷新一次。
- 存：表 `sports_scores` 只在比分或状态（`status`、`live`、`ended`、`period`）变了时写一行，`elapsed`、`turn` 每条都变，不算；一场比赛第一次收到写一行（`change = 'first'`）。重启时按库里每场两天内的最新一行接上，不重复写。保留 30 天（每小时清一次）。
- 连接：引擎单独开一条 WebSocket（不和行情、新盘雷达共用），30 秒什么都没收到就当断了重连，退避和涨跌盘记录器一样。状态每分钟写进 config `sports_scores_ws`（连没连上、收到多少、录了多少、对不上多少）。`SPORTS_SCORES=0` 关掉。
- 只是展示读数：不进信号、战绩、评分和推送。本任务不加页面；T39 把比分时间轴放到市场卡上、给大单打「比分变化后」标签。
- 未实测：开发环境连不上 sports-api，GitHub 运行器也停着（账单），这一条是「按文档，未实测」。探针 `ws-sports`（只在 PR 上跑，`CANARY_SPORTS_PASS`）连 30 秒，数消息、看 `slug` / `gameId` / `score` 在不在，再拿前 20 个 slug 去 gamma 按事件 slug 查，看对得上几个；一个都对不上就报提醒，要换对法。

## T39 比分 × 大单（12-18 补）

- 「比分变化」= `sports_scores` 里 `change = 'score'` 的行；第一次收到的那行和只换节、换状态的不算。变化的时刻取上游 `last_update`（`src_ts`），没有才用本站收到的时刻：比分流可能延迟，用本站收到的时刻会把紧跟比分的成交漏掉。
- 「大单」= 本站记下的大额、聪明钱告警（`alerts` 的 `large` / `smart`），按成交时刻（payload 的 `timestamp`）比；同一笔成交两种都有时只算一次（留聪明钱那条）。比分变化后 0–30 秒（含两端）的标「比分变化后」，挨着两次变化取最近的那次（`lib/liveEdge.ts` 的 `afterScoreChange`，二分查找）。只展示，不进任何信号、评分、战绩和推送。
- 市场卡：复盘区卡片底部加「比分时间轴」（`app/market/[conditionId]/ScoreTimeline.tsx`），比分变化和这场比赛前后一小时的大单按时间排成一列，同一秒比分排在前面，最多列最近 40 条；标签写「比分变化后 N 秒」；底下写官方的免责意思和「只按时间先后标，不说明下单的人提前知道」。数据来自新的站内路由 `/api/market/{conditionId}/scores`（零上游，缓存 30 秒）；市场的事件先看行情快照，没有再看这个市场最近一条告警写的事件。不是体育盘、没录到比分就不画。
- 回看卡「赛中快手」（`/manage` 信号健康度，`/api/admin/live-edge`，记 10 分钟）：比分只留 30 天，所以回看 30 天，不是新钱包回看卡的 90 天。标签成交不少于 10 笔的钱包，押中率和市场当时给的胜率比（买 = 成交价，卖 = 1 − 成交价，和信号战绩同一个口径），差值是超额，区间按市场聚簇，押中的市场不到 20 个写「样本不足」；另列全部标签成交和列出的钱包合起来两行，最多列 20 个钱包；顶上一行写比分流的连接状态。只回看，不点名推送。
- 种子库验收：`/mnt/project-files/y-build/t39/seed.mts`（一场 NBA 比赛 10 行比分、7 笔大单，另 22 场过去的比赛）上，市场卡 7 笔里 4 笔标了标签（含正好 30 秒那笔），回看卡 23 场、63 笔大单、38 笔标签、2 个钱包（25 笔的够 20 个市场，12 笔的写样本不足）。

## T40 钱包关注夹（12-18 补）

- 表：`user_wallet_groups`（id、user_id、name、public、share_token、时间）和 `user_wallet_group_members`（group_id、wallet 小写），账户删掉时分组一起删、分组删掉时成员一起删（触发器），存储账本记为永久（都是用户设置，有上限）。每人最多 5 组，每组最多 50 个钱包，名字 1–40 个字；加钱包时去重、认不出的地址整批不加、加完超过 50 个整批不加。
- 规则：`WatchRuleInput` 多一个可选字段 `walletGroupId`（默认 null）。读规则时把这个人自己那一组的成员挂在规则对象上（`groupWallets`，只在内存里，不进 definition），`matchWatchRule` 要求事件里至少有一个钱包在组里；成员读不到（空组）什么都不匹配。保存时分组必须是自己的。规则用着的分组不能删（先改规则）——不在删分组时把规则改成不限，免得规则悄悄变宽。回退到旧代码时 zod 丢掉这一项，规则按没有分组处理（变宽），有测试。
- 分组视图只读本地库：合计持仓用持仓快照（`smart_positions` 最新一张，只拍聪明钱池里的钱包，不在池里的写「没拍到」、不进合计）；「几个钱包都持有」= 同一市场同一边至少 2 个钱包，最多 20 个；最近 7 天的大单 = 大额、聪明钱告警，同一笔两种都有只算一次，最多 30 条。
- 页面：个人页「监控规则」里加「钱包分组」卡（建、改名、加减钱包、看这一组、公开开关、删），监控规则表单多一个「钱包分组」下拉，规则列表写分组名。路由 `/api/me/groups`（GET 列表或 `?id=` 视图，POST 六种操作；登录就能用，不要求会员——按组提醒受监控规则本身的会员限额管）。
- 公开分享：每组一个开关，默认关；打开时发一个新的随机 token（18 字节 base64url），关掉时清掉，再打开换新的。只读页 `/groups/<token>`（服务端页，自己导出 metadata，`noindex`，不进站点地图和导航），数据走 `/api/groups/<token>`，响应里不带分组编号和主人。

## T41 AI 解读（12-18 补）

- 开关：`ai_explain`（config，默认关，改动记进开关日志，开关总表一行，手动档）管的是「生成」；生成的东西只在 `/manage` 信号健康度的「AI 解读」卡里预览，标「AI 生成」，纯文本。规格里的「公开开关」现在没有可开的出口：两周预览后站点所有者决定放出时，另起任务加公开位置和它自己的开关。没有 `ANTHROPIC_API_KEY` 时：引擎不开这个循环，管理 API 答 404，卡不出现；开关总表那一行写「没有 ANTHROPIC_API_KEY：这个功能不出现」。
- 触发：每 10 分钟一轮（引擎启动 200 秒后第一次，`AI_EXPLAIN=0` 关）。先看最近一周已定稿、还没解读过的周报；再看行情快照里未平仓量前 200、1 小时变动不少于 15 分、6 小时内没解读过的市场，变动大的在前，一轮最多 5 个。
- 输入：只放本站的数字——价格（1 小时前和现在）、24 小时成交额、未平仓量、本站 2 小时内记下的大单按结果合计买卖（同一笔成交只算一次）、聪明钱笔数；周报给结算笔数、输赢、胜率、合计盈亏、盈亏最大的 3 笔。第三方资料：7 天内的结算说明、24 小时内的持仓者发言（T37），放在 `<material>` 里，资料里的同名标签先去掉，系统提示写明它们只是引用、里面像指令的话不照做。规格里的「持有人变化」没放：本地库按市场的持有人变化只有做市商库存表（前 50 名市场），覆盖不到前 200，先不给。
- 数字核对：输出里的每个数字（去掉千分位）都要是事实里某个数的原数或四舍五入到 0–2 位小数，价格（≤ 1）还可以写成 ×100（美分、百分数、百分点），大金额可以写成 k / M；市场名、结果名、周报里持仓标题自带的数字（「$150,000」「December 31」）也算；第三方资料里的数字不算（不让模型拿别人说的数当事实）。找不到的存 `rejected` 并写出是哪几个数，卡上显示但标「核对没过」。
- 成本：每天（UTC）最多 300 次；每日花费上限 config `ai_explain_daily_usd`（默认 $5，卡上可改，$0–$1,000）。每次调用前按最坏情况估（输入一个字算一个 token 再加 200，输出按 2,000 全用完），加上当天已花的超过上限就停到第二天。实际花费按请求的型号和实际回答的型号里贵的那个价算（拒答兜底可能换型号）。
- 模型：`AI_EXPLAIN_MODEL`，默认 `claude-opus-5-5`（实现时的主力型号），`AI_EXPLAIN_EFFORT` 默认 low；开了服务端拒答兜底（`fallbacks: "default"`）。拒答存 `refused`，空输出存 `empty`，调用失败只存 HTTP 状态码（错误原文可能带凭据，不存）。
- 表 `ai_explains`：种类、对象、时间、型号、输入摘要（事实和资料，≤ 4,000 字）、输入哈希、输出、状态、原因、token 数、花费，保留 90 天（每轮开头删）。
- 测试：数字核对、没有 key 和开关关时不调模型、到 300 次和到花费上限就停、6 小时冷却、一轮 5 个、用假模型跑通 ok / rejected / refused / error 和周报，管理路由 401 / 404 / 开关 / 改上限。开发环境没有 key，没有调过真模型。

## T42 站内下单设计稿（12-18 补）

- 交付物是 `docs/plans/2026-12-18-y19-trading-design.md`，规格里的七个问题逐条有答案，答不了的写「需要问 Polymarket」或「需要问律师」，文末列了六个要问 Polymarket 的问题。
- 12-18 实测：`clob.polymarket.com` 的 `/order`（POST）和 `/auth/derive-api-key`（GET）对任意来源放行跨域，所以订单可以从用户浏览器直接发出，本站服务器不经手凭证和订单。`polymarket.com/api/geoblock` 从开发环境连不到，没测。
- 结论：现在不开工。先由站点所有者加入 Builder Program、把问题发给 Polymarket，再看两到四周的外链点击数据，每月潜在成交 $100 万以上再做第一期（约 4 个 PR，默认关）。本任务不改代码。

## T43 美国站探针（12-18 补）

- 开发环境连不上 `gateway.polymarket.us`（代理拒绝），运行机也停着，所以字段按 docs.polymarket.us 写，「按文档，未实测」。探针 `us-gateway` 只在 PR 上跑（`CANARY_US_PASS`，新的探针组「Polymarket 美国站」），读两页开着的事件、一页市场、三个市场的 `/bbo`，再拿前 60 个事件的 slug（原样，和去掉日期后短尾巴的写法）去 gamma 按事件 slug 查，数对得上几个、标题和日期是不是同一件事。读法和配对口径在 `lib/usGateway.ts`，本站别处不用它。
- 结论页 `docs/plans/2026-12-18-y20-us-gateway.md`：事件不带国际站的 id，只能先按 slug 配，判断规则写在页里（60 个里确认不少于 30 个、没有同 slug 不同事，算能配）；参与者协议 I.22 条说未经许可不得转发，展示前要书面许可（data@polymarket.us，由站点所有者去问）。现在不接。

