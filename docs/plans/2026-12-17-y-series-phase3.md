# Y 系列阶段 3 细化（T21–T26，2026-12-17）

阶段 2 收尾以后，按代码里的实际情况把阶段 3 开发文档（`2026-12-17-y-series-specs.md` 的「阶段 3 开发文档」）细化一遍。原文不改，这里只写和原文不同或原文没写到的地方；没提到的照原文做。

## 现状（动手前读到的）

- 所有带 key 的请求都先过 `lib/feedAuth.ts` 的 `checkFeedAccess`：`/api/signals`、契约接口（`lib/contractAccess.ts` 的 `gateContract`）、数据接口（`gateData`）、实时流。这是计量和套餐判定唯一需要挂的地方。
- key 的有效性今天跟着主人的会员走：主人被停用、会员到期（`entitlementFor(...).keyLimit` 为 0）就当没有这把 key（401）。免费会员发不了 key。
- 数据接口的历史深度按主人的会员档（free / paid / dev），限流按 key 每分钟 120 次、全站 600 次；契约里会打上游的接口另有按 key 的预算。实时流每把 key 最多 2 条连接。Webhook 登记在 `webhook_endpoints`，按 `api_key_id` 挂在 key 上。
- 账单（`lib/billing.ts`）卖的是会员：商品、订单、付款、会员授予（`billing_membership_grants`），授予的档只有 paid、dev。
- 疑似同一人已经有公开开关 `same_entity_public`（默认关）。
- MCP 0.3.11 已有交易前一屏（`get_market_pretrade`），0.3.12 已有指数（`get_index`）。

## 贯穿全期的一条规则：老 key 一个字节都不变

`api_keys.api_plan` 是空的 key 就是老 key，走今天的每一条路径，不经过任何套餐判定。只有两处会碰到老 key，而且都不改它的响应：

1. 计量：老 key 的调用也计数（用量面板和管理页客户表要看得到），计数不进响应。
2. 阶段 3 的新能力（钱包情报接口、合作方链接）：老 key 按主人的会员档折算成套餐来判能不能用：paid 当 Hobby，dev 当 Pro。这只用于新接口，不影响任何旧接口。

## T21 API 套餐和计量

- **套餐定义** `lib/apiPlans.ts`（客户端可用，不读库）：五个套餐的默认值照原文的表。每个套餐的字段：每分钟限速、数据深度（复用数据接口的 free / paid / dev 三档深度：Free = 日线 7 天，Hobby = 小时线 90 天，Pro 及以上 = 5 分钟线和全部历史）、信号延迟还是实时、能否用实时流和 Webhook、实时流连接数（Pro 2、Business 5、Enterprise 10）、能否用钱包情报、能否商用、是否要求署名、显示用的价位（中英文）。配置键 `api_plans` 只存运营者改过的字段，读的时候和默认值合并，坏值回落默认，和 `lib/planEntitlements.ts` 同一个写法。
- **套餐从哪来**。原文没说清楚，定成三种来源，按顺序取第一个：
  1. 管理页给这把 key 直接指定的套餐（`api_keys.api_plan`）。Business、Enterprise 这类面议的客户走这条。
  2. 主人买的 API 套餐（新表 `billing_api_grants`：主人、套餐、起止时间、来源，和会员授予分开记，互不影响）。主人的 key 里 `api_plan` 为空的，按这个套餐算。
  3. 都没有：老 key，照旧。
- **有套餐的 key 的有效性**：主人是正常状态，并且（key 上直接指定了套餐，或者主人的 API 套餐在有效期内）。这样只买 API、不买会员的客户也能有 key。套餐到期以后，这把 key 退回第 3 种：主人有会员就照会员走，没有就失效。
- **账单**：`billing_products` 加两列 `kind`（membership / api，老商品是 membership）和 `api_plan`。API 商品付款成功写 `billing_api_grants`，不写会员授予；退款撤销同一条授予。商品在管理页「会员账单」里和会员商品一起设，T21 只做到能建、能卖、能授予；购买入口在 T23 的介绍页。
- **免费 key**：任何登录用户可以在「我的 → API key」领一把 Free 套餐的 key（每人一把）。这是新的对外能力，放在新开关 `api_free_keys_open` 后面，默认关，登记进开关总表（人工决定）。和介绍页的「领免费 key」按钮一起在 T23 做。
- **计量** `lib/apiUsage.ts`：在 `checkFeedAccess` 认出 key 之后计一次。接口分五组：signals（`/api/signals*`、`/api/orders*`）、market（市场卡及其子段、事件卡、未平仓量走势、持仓榜、持仓变动、组合单雷达、大赢家）、wallet（钱包卡、T24 的钱包情报按地址数计）、data（`/api/data/*`）、stream（每次建立连接计一次）。内存里累加，每 60 秒用 `calls = calls + excluded.calls` 合并写一次；写之前先把整张表换成新的空表，写的过程中进来的计数落在新表里，不丢不重。进程收到 SIGTERM 时尽力写一次；用量面板写明「进程重启最多少记一分钟」。`api_usage_day` 保留 400 天，登记进存储台账。

## T22 分档和用量面板

- **一个总限速**：有套餐的 key，所有带 key 的接口共用一个每分钟的桶（套餐的限速）。原有的按路由的限流（会打上游的接口、数据接口的全站上限）照旧叠在上面，护的是上游配额。老 key 没有总桶。
- **429 正文**：`{ "error", "plan", "limitPerMin", "retryAfterSec" }`，带 `Retry-After`。**403 正文**：`{ "error", "plan", "requiredPlan" }`。这两个正文只会发给有套餐的 key；老 key 撞到的还是今天的正文。
- **能力**：Free 套餐的 key 信号按延迟档给（`tier` 强制为 delayed），不能用实时流和 Webhook；Hobby 信号实时，不能用实时流和 Webhook；Pro 及以上都能用。实时流的每 key 连接数按套餐。Webhook 投递时检查 key 的套餐，不允许的跳过并在管理页标出来（不删登记）。
- **用量面板**：`/me` 的 API key 那一栏下面，最近 30 天每天的调用数按五组堆叠（`FlowBars` 的堆叠画法），每把 key 一行写套餐、限速、到期时间、最后使用时间。接口 `GET /api/me/usage`。
- **管理页客户表**：「会员账单」里加一块，每把 key 一行：主人、套餐和来源（指定 / 购买 / 会员折算）、30 天调用数、最后使用时间、是否商用。

## T23 API 介绍页

- 路径 `/developers`、`/developers/pricing`、`/developers/changelog`、`/developers/terms`，导航放在「帮助」组。中英文都有，英文是主要读者，但仍然中文作源、英文进字典，和全站一致。
- 购买按钮：只在套餐有价格、对应的 API 商品存在且上架、并且（不是 Business 或者 `api_business_open` 开着）时出现。Enterprise 永远是「联系我们」。Free 套餐的按钮是「领免费 key」，跟着 `api_free_keys_open`。
- 更新日志页读 `docs/api-access.md` §16 变更记录，不另写一份。
- 示例 `docs/examples/`：TypeScript（Node 22 自带的 fetch）和 Python（只用标准库），各三段：拉信号、按地址查钱包情报、拉指数。在本地对着种子库跑通，把输出存进验收材料。
- 条款页顶上一条醒目的说明：「这一页是草稿，上线前要由站点所有者确认，不是法律意见。」

## T24 钱包情报接口

- 权限：有套餐的 key 看套餐（Pro 及以上）；老 key 按会员折算（dev 可用，paid 不可用，回 403 写明需要 Pro）。要 wallet 范围，和钱包卡一致。
- 一次最多 100 个地址，去重后计数；地址格式不对的整批 400，写明是哪一个。
- 返回只读本地库：`wallet_stats`、聪明钱池、标签表、跟单结论、首次出现时间。没有的就是 `known: false`，不调上游。
- 「疑似同一人」字段读现有开关 `same_entity_public`，关着时这个字段整个不出现（不是 null）。
- 计量按地址数计（wallet 组），限速也按地址数扣。

## T25 Builder 合作包

- 载荷里的 `links` 字段**只在这把 key 有合作方记录时才出现**。没有合作方的 key（包括全部老 key）收到的 Webhook 和实时流逐字节不变。原文说「现有字段不变」，这里再收紧一步。
- 合作方的链接参数用 T5 的同一个校验（`lib/polymarketLinks.ts` / `lib/referral.ts`），存在 `partners.link_params`。
- 小组件 `/embed/smart-money/{conditionId}?partner=<合作方 id>`：合作方 id 不对就用本站的链接参数，不报错。

## T26 分发

- MCP 新加的只有钱包情报一个工具（交易前一屏和指数在 0.3.11、0.3.12 已经加了），版本升到 0.4.0。
- 迁移页的 Nansen 接口清单要从 Nansen 自己的更新日志页读。容器的网络如果打不开那个页面，页面上照实写「清单待核对」，不凭记忆补，并在阶段小结里告诉站点所有者。

## 阶段 3 的阶段验收（补充）

- 第 1 条用阶段 2 的对比脚本（`compare-y2.sh`），对照阶段 2 结束时的代码，库里只有老 key。
- 加一条：有套餐的 key 在五个套餐下各跑一遍限速、深度、能力，结果写进验收材料。
