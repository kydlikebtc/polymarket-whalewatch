# Discord 自营服务部署

本模块把现有网站账户、会员权益、市场查询、告警及报告接入一个配置的 Discord 服务器。初始化脚本只管理已有 Application 和 Guild；它不创建 Discord 账号、Application 或服务器。未启用时，工作循环不会请求 Discord。

## 先上线网站信号 → Discord 频道

频道推送可以先独立启用。只需配置 `PUBLIC_URL`、`DISCORD_APPLICATION_ID`、`DISCORD_GUILD_ID`、`DISCORD_BOT_TOKEN`，并让 Bot 加入服务器、拥有目标频道的查看与发送权限；不需要等 OAuth Client Secret 或 Interactions 回调完成。下面的账户登录、会员按钮和查询指令有各自额外配置要求。

网站新版本部署后，在 **`/manage` → 下游管线 → Discord** 设置：

1. 读取真实频道列表。频道按服务器分类显示；Bot 无法发送的频道不可选。保存时再次验证权限，会员内容只能配置到权限检查通过的私有频道。
2. 添加「信号类型 → 频道」规则，可设金额、钱包数、市场分类、指定策略、延迟和启停。同一信号可分发到多个频道，同一频道也可接多种信号。
3. 用「发送测试消息」确认频道连通性，最后启用自动推送。单独暂停频道或规则不影响其他目的地。
4. 在「最近投递」查看状态、失败原因和消息链接。明确失败的任务可重试；结果不确定的任务先在 Discord 核对。

默认映射：大额成交 → `#大额成交`，聪明钱共识 → `#聪明钱共识`，同批新钱包 → `#新钱包异动`，发现 → `#聪明钱发现`，策略进场/结算 → `#策略动态`，日榜、聪明钱动向和全站总览 → `#每日简报`（聪明钱动向和全站总览的路由先暂停），战报/周报 → `#战报与周报`；公开信号延迟 30 分钟（以 `SIGNAL_PUBLIC_DELAY_MIN` 为准）。策略信号还须在策略管理中打开该策略的推送开关。

自动推送复用网站已落库事件和报告，默认由现有引擎每 5 秒处理；正常入队后通常在下一轮尝试。每分钟核对近七天的事实，补入迟到入库和策略结算回填，仍受频道/规则创建时间与去重约束。配置延迟、采集健康门及 Discord 限流会影响投递时间。Web 与引擎须指向实际生产 `DASH_DB`。本地完成配置或发送测试不代表线上已启用。

### 当前 WhaleWatch 服务器的手动上线

服务器与 Bot 已建立。拉取本次 GitHub 分支代码后，把本机私有 `.env` 中的 Bot Token 安全复制到服务器环境配置，并确认：

```dotenv
PUBLIC_URL=https://whalewatch.wired.fund
DISCORD_APPLICATION_ID=1558358842033578035
DISCORD_GUILD_ID=1558354274574934017
DISCORD_BOT_TOKEN=填写已保存的真实令牌
WHALEWATCH_ENGINE_ENABLED=1
```

沿用项目 Docker Compose 部署时，在服务器项目目录执行：

```sh
docker compose up -d --build
docker compose exec whalewatch npm run discord:setup -- --apply
docker compose exec whalewatch npm run discord:check
```

初始化针对容器当前生产数据库，复用已创建的频道和角色。随后打开 `/manage → 下游管线 → Discord`，发送测试消息并启用自动推送。原有 Telegram 配置、管理员令牌和生产数据卷继续沿用。非 Docker 部署按现有方式构建并重启网站/引擎，再使用相同生产 `DASH_DB` 运行初始化和检查。

## 1. 准备应用、服务器与网站

1. 在 [Discord Developer Portal](https://discord.com/developers/applications) 创建或选择自己的 Application，创建 Bot，保存 Application ID、Public Key、Bot Token 和 OAuth2 Client Secret。
2. 创建或选择用户授权的服务器，打开 Discord 开发者模式，复制服务器 ID。操作者须能管理该服务器。
3. 部署网站到公开 HTTPS 域名。环境变量放在服务器私有环境文件中，不提交到 Git：

```dotenv
PUBLIC_URL=https://your-domain.example
DISCORD_APPLICATION_ID=YOUR_APPLICATION_ID
DISCORD_GUILD_ID=YOUR_GUILD_ID
DISCORD_PUBLIC_KEY=YOUR_64_HEX_PUBLIC_KEY
DISCORD_BOT_TOKEN=YOUR_BOT_TOKEN
DISCORD_CLIENT_SECRET=YOUR_OAUTH_CLIENT_SECRET
DASH_DB=/absolute/path/to/data.sqlite
PUBLIC_READONLY=1
ADMIN_TOKEN=YOUR_PRIVATE_ADMIN_TOKEN
WHALEWATCH_ENGINE_ENABLED=1
```

`DISCORD_CLIENT_SECRET` 用于网站 OAuth；`DISCORD_PUBLIC_KEY` 用于验证指令交互签名；两者不阻挡单向频道推送。`PUBLIC_URL` 是网站 origin，不带路径。Web 和引擎必须指向同一 SQLite 文件；多个进程须共享同一可写文件，不能各用临时磁盘。

4. 在 Application 的 OAuth2 页面登记精确回调 `https://your-domain.example/api/auth/discord/callback`。网站入口是 `/api/auth/discord`；已有账户应在 `/me` 连接 Discord，避免另建账户。

   WhaleWatch 正式域名使用 `https://whalewatch.wired.fund/api/auth/discord/callback`，`PUBLIC_URL=https://whalewatch.wired.fund`。网站登录还需 `DISCORD_CLIENT_SECRET`，不能用 Bot Token 代替。仅请求 `identify` 身份权限，不读取私信。配置后重启网站，先确认 `/login` 的 Discord 按钮可用，再用已有会员从「账号连接」授权，并核对账户编号、原套餐和到期时间保持一致。Telegram 登录与连接入口需配置 `TELEGRAM_BOT_USERNAME`，且运行中的 Bot 能接收 `/start login`、`/start connect` 和 `/connect`。

5. 启动网站后，在 Application 的 General Information 中设置 Interactions Endpoint URL：`https://your-domain.example/api/discord/interactions`。Discord 会发签名 PING 验证；此路径必须可从公网访问，不能被反向代理的登录页拦截。请求正文必须原样到达服务端。
6. 从 `/manage` 的 Discord 面板或初始化预览取得安装链接，授权 Bot 加入配置的服务器。链接使用 `bot` 和 `applications.commands` scope，以及 Manage Channels、Manage Roles、View Channel、Send Messages、Embed Links、Read Message History，权限整数 `268520464`，不请求 Administrator。
7. 在服务器角色列表中，把 Bot 自己的角色放到 WhaleWatch Member / Dev / Staff 角色之上。无需开启 Message Content、Presence 或 Members 特权 Gateway Intent；此实现使用 HTTP Interactions 和 REST，不消费 Gateway 消息。

## 2. 预览、初始化与启用

确保依赖已安装；以下命令在项目根目录运行，读取 `.env` 与 `DASH_DB`。

```sh
npm run discord:setup
npm run discord:setup -- --apply
npm run discord:check
```

第一条仅输出计划和安装链接，零 Discord HTTP 请求；可以在凭据不齐全时查看。`--apply` 明确执行外部写入；`--check` 只读检查真实角色和目标频道。也可使用 `npx tsx scripts/discord-setup.ts` 加对应参数。

Apply 会收敛以下资源：

- 三个无服务器级权限的 Member / Dev / Staff 角色，使用频道覆写授予访问。
- 五个分类、16 个文字频道：入门、公开体验、会员实时、研究与服务、运营。会员和运营分类的每个子频道都有独立 `@everyone` 拒绝访问覆写。
- 17 个服务器 slash commands、一个可更新的会员面板，以及官方投递目标和路由。

重复 Apply 会复用已记录 ID 或唯一同名资源，修复受管频道权限，更新命令和会员面板。已有路由的筛选、延迟、停用状态保持不变。Apply 会管理这些频道的权限覆写；不要在受管频道上依赖手工添加的覆写。Discord Administrator 权限按平台规则始终可以绕过私有频道限制。

如果先在本机完成服务器初始化，生产上线时应指定实际生产 `DASH_DB` 再执行 `--apply`，复用已有 Discord 资源并登记生产目标与路由。不要用本地 SQLite 文件替换线上业务数据库。

初始化保留全局启用状态，初次默认为关闭。检查完成后，在 `/manage` 启用 Discord，确认角色 ID、目标和路由。可执行目标测试消息和立即同步；两者是明确的管理操作，即使自动循环未启用也会执行。

正式运行使用 `npm run build` 后 `npm start`，或现有项目部署流程。引擎已集成 Discord 独立循环；也支持 `npm run worker` 的独立引擎部署。根据现有部署选择引擎入口，避免重复运行同一数据库的市场采集任务。`WHALEWATCH_ENGINE_ENABLED=0` 用于本地页面验证，设为 0 时不会处理延迟查询和自动投递。

## 3. 账户与服务能力

所有账户信息、会员状态和查询回复仅调用者可见。身份只取 Discord 签名载荷中的本人 ID，不能代查其他成员账户。购买、订单、兑换按钮打开或指向网站 `/me`，不在频道中展示订单资料或输入兑换码。

| 命令 | 实际能力 |
| --- | --- |
| `/help`、`/services` | 完整网站服务菜单：Bot 回答的服务（摘要、缓存摘要）带命令，写在正文里；页面入口在正文下面的卡片里，按网站导航分组，每页一个链接 |
| `/account`、`/membership` | 本人绑定、有效档位、期限及角色同步状态 |
| `/market condition:` | 复用市场卡服务、缓存、公开投影和健康预算 |
| `/wallet address:` | 复用钱包缓存战绩及本地告警记录 |
| `/scan`、`/consensus` | 最近已落库大额/共识告警摘要；不是一次全市场扫描 |
| `/smart` | 发现漏斗和当前钱包池摘要 |
| `/accumulation`、`/disagreement` | 最多 20 个已有市场缓存的局部摘要；无缓存时明确给页面入口 |
| `/selftest [address:]` | 地址的缓存判决；完整刷新在网站执行 |
| `/research` | 渠道研究摘要与校准、策略研究、方法页面 |
| `/strategy`、`/record` | 公开策略动态、已发布信号记录，保留模拟收益与样本口径 |
| `/brief`、`/pulse` | 最近完整 UTC 日的市场脉搏摘要 |

查询需绑定且账户未暂停。长查询先私密确认、持久化任务，再由工作循环编辑原回复。初始响应满足 Discord 的 3 秒要求；任务在 14 分钟失效，早于 Discord 的 15 分钟 token 有效期。市场与钱包查询复用网站用户和全局预算，不额外取得无限额度。网络等待之后再次核对身份、状态和当前有效会员；过期的实时查询会重算为免费延迟结果。以上交互时限来自 [Discord Interactions 文档](https://docs.discord.com/developers/interactions/receiving-and-responding)。

## 4. 投递、角色与故障处理

支持 `large`、`consensus`、`cohort`、`discovery`、`strategy_entry`、`strategy_settle`、`pulse`、`scorecard`、`weekly`、`moves`、`overview` 十一类官方事件。`moves` 是每日聪明钱动向（研究读数，不是信号，2026-11-04 起）：初始化时在每日简报频道建好路由但先暂停，要推就在推送规则里点「恢复规则」。`overview` 是全站总览（行情读数，不是信号，2026-11-12 起）：每 4 小时一条，UTC 00、04、08、12、16、20 点过 10 分钟准备，事件键 `overview:<时段起点>`；同样在每日简报频道建好、先暂停。它写的是网站首页和资金流向页本来就公开的读数，所以和日报一样不受公开频道的信号延迟约束。路由可选择类型、金额下限、钱包数下限、分类、策略 ID、延迟和启停。缺少被筛选字段的事件不会通过该筛选。公开实时信号最少使用 `SIGNAL_PUBLIC_DELAY_MIN` 的延迟（默认 30 分钟）。

新目标和新路由只接创建后的事件。任务和游标在 SQLite 中持久化，目标与事件键唯一去重；同一天晚完成的日报仍可补入队列。每日内容在 14:00 UTC 后准备，周报在周一 13:00 UTC 后准备，全站总览在每个 4 小时时段的整点过 10 分钟准备、过 1 小时还没准备好（行情快照旧了）就跳过那一段，沿用现有报告数据与样本口径。七天前的待发送任务取消，不补发无限历史。实时事件在采集健康异常时保持待发送，恢复后再处理；报告、结算和角色核对不受实时健康门限制。

### 推送文案

Discord 频道和个人私信使用独立的 Markdown 文案：首屏展示方向、金额、价格与市场，后接必要依据、详情链接和记录时间。钱包以缩写链接展示；来源代码转换为中文发现理由。成交价格用 `¢`，大额金额用 K/M；结算盈亏保留正负号，小额亏损不会被四舍五入为零。缺失事实不补成 0 或“买入”。

策略入场区分模拟本金和来源信号的“触发金额”，使用“参考价／入场价差”，适用于共识、巨鲸及同批新钱包等来源。每日战报显示“告警价”，避免把卖出告警误称为买入价格。

聪明钱动向每段取前两名，页面链接放在末尾，开头写「研究读数，不是信号」、结尾写不进战绩。全站总览三段（全站指标、4 小时异动前五、大单净流向前五）不带行内链接、市场名截到 48 个字，链接只留结尾的首页总览，开头写「行情总览，不是信号」；它和 Telegram 频道、个人规则读同一份冻结的数。日榜取前三个异常市场与最多两条分歧；每日战报沿用有输有赢的代表行，并保留命中分子/分母和告警台账口径；周报沿用公开策略聚合，平局不进入胜率分母。每条消息保留研究声明；超长内容按完整段落省略，优先保留统计口径与详情入口。链接和本地化时间采用 [Discord 消息格式](https://docs.discord.com/developers/reference#message-formatting)。

例如（示例数据）：

```text
💰 卖出 $42K · No @ 42¢
Will Bitcoin exceed $100,000 by December 31?

钱包 0xaaaa…aaaa（可点击）

查看市场 · 记录时间
研究用途模拟信号 · 非投资建议 · 只读非托管
```

本次文案升级不改变频道、筛选、延迟和去重规则。共用事件的 `content` 仍供 Telegram 私信及站内通知使用，Discord 使用 `discordContent`；升级前已入队任务缺少新字段时继续发送原文案，新事件使用新版。

### 合单推送（拆单聚合，默认关）

合单推送开着时（`/api/admin/order-engine` 的 `push`，默认 `off`），`large` 类路由不再收逐笔的大额和聪明钱事件，改收合单的首发事件：事件键 `order:<根合单编号>:open:0`，金额下限按事件发生时这条链的累计比。哪些逐笔行不再出事件，和 Telegram 是同一个判断：逐笔规则那一轮没有推送的（推送开着的那些轮里记下的提醒行，编号范围存在 `config` 的 `order_push_alert_ids`），所以开关翻动那几秒的成交不会丢，也不会发两次。文案沿用上面的大额提醒：只有一笔成交的合单和这一笔的大额提醒逐字相同；多笔的第一行写合计和均价（「🐳 **买入 $259.3K · Knicks 均价 57¢**」），市场标题下多一行状态（「4 笔 · 42 秒 · 已收单」），全小单用 🧩 和「拆单买入」。内容在投递那一刻按链此刻的样子生成，只读库和缓存。投递成功后记下消息编号，之后链在 30 分钟内有变化（又有成交挂上来、收单），机器人就原地改这条消息，每轮最多改 5 条；编辑不会再提醒频道里的人。有延迟的路由不改，保留投递时的数字。消息被删、或者机器人没了权限，这条消息就不再改。推送打开前已经入队的逐笔事件照常发完；关掉之后，下一轮起回到逐笔事件。

跟进（拆单聚合 S12）：合单推送开着时，`large` 类路由还收这条链的跟进事件，事件键 `order:<根合单编号>:<add|exit|flip>:<序号>`，金额下限同样按事件发生时链的累计比。反手（`flip`，同一钱包在同一市场的对立结果上新开的链）的首发回复在旧链在本频道的根消息下面。加码（`add`）和撤退、清仓（`exit`）按频道看：这条链在本频道还没有根消息（首发没过这条路由的最小金额，链长大以后才过）时，发一张链此刻的全貌，登记成根消息，之后照常原地改；已经有根消息时发成它的回复（「🐳 **加码 +$111.4K · 累计 $259.3K**」「🔴 **撤退 · 已卖出 $34.2K，约占买入份额的 57%**」），内容是事件那一刻的快照，发出后不改。根消息还在排队、或者是在这条跟进之后才发出去的（它发出去时已经写着这个累计），或者同一条链后面又有了更新的撤退，这条跟进就不发，投递记 `cancelled`，原因写在 `last_error`。买入链卖出以后，根消息原地改，多一行「已卖出 57%」；只有一笔成交的根消息也改，仍是大额提醒的样子，这一行在市场标题下面。

### 权益同步与运行状态

角色同步按当前 `users` 状态和有效期限执行，不把 Discord 角色当作网站权益来源。付费授予 Member，开发者授予 Member + Dev，免费/到期/暂停/解绑撤回角色。默认每 60 秒核对；每轮最多 25 人，20 秒后不再开始新成员，以免大服务器阻塞查询。429 会持久化退避，所以繁忙服务器的撤权延迟可能超过一个周期。解绑先撤权，失败保留连接且持久化禁止重新授予；新的明确绑定才清除该保护。

管理 API 返回近 100 条投递和角色状态；界面展示最近 30 条投递、累计状态、配置缺项与服务能力。健康暂停或某频道退避中的任务不会占满当前批次，其他频道及报告仍可处理。常见处理：

- `not_in_guild`：用户尚未加入配置服务器；加入后等待下一轮。
- 403 / 权限检查失败：检查 Bot 角色层级、频道覆写和角色是否存在，再运行 `discord:check`。
- 429：等待 `retry_after`；实现区分频道与全局限制，不阻塞原采集引擎。参见 [Discord Rate Limits](https://docs.discord.com/developers/topics/rate-limits)。
- `failed`：修复明确失败原因后，可在后台重试。
- `uncertain`：消息 POST 超时、网络断开或进程中断后无法确认是否已发送。先检查目标频道再人工处理；系统不盲目重发。使用稳定 nonce 和 `enforce_nonce` 降低短期重试重复，不能把它当作无限期幂等保证。参见 [Discord Message 文档](https://docs.discord.com/developers/resources/message)。

首次接入请依次验证：签名 PING、OAuth 绑定、普通成员看不到私有频道、开通会员授予角色、到期/暂停撤权、一个私密查询、一条目标测试消息、一个真实事实事件的唯一投递。初次设置需真实服务器与凭据；单元测试通过不代表这些外部步骤已完成。

## 5. 管理 API

`GET /api/admin/discord` 和所有 POST 沿用 `requireAdmin`。GET 只返回安全状态：`status`、`settings`、`targets`、`routes`、`strategies`、`deliverySummary`、`engineHealth`、`deliveries`、`roleSync`、`kinds`、`commands`、`services`、`queries`，不返回 Bot Token、OAuth Secret 或交互 token。`status.pushConfigured/pushMissing` 单独报告频道推送所需配置；`deliveries` 包含标题与已确认的 Discord 消息 ID。

POST JSON 为扁平对象，以 `action` 区分：

| action | 字段与用途 |
| --- | --- |
| `settings` | `enabled?`、`memberRoleId?`、`devRoleId?`、`roleSyncIntervalSec?` |
| `upsert-target` | `id?`、`label`、`guildId`、`channelId`、`audience: public/member/dev`、`paused?` |
| `delete-target` | `id`，同时取消未发送任务 |
| `upsert-route` | `id?`、`targetId`、`kind`、`enabled?`、`delaySec?`、`minUsd?`、`minWallets?`、`categories?`、`strategyIds?` |
| `delete-route` | `id`，同时取消未发送任务 |
| `setup` | `apply` 默认为 false；true 执行实际初始化 |
| `check` | 只读检查真实 Guild、角色、频道 |
| `channels` | 读取当前服务器文字频道、分类、Bot 发送能力及允许的内容范围 |
| `test` | `targetId`，核对频道权限后发送测试消息 |
| `sync` | 立即执行一次有批次上限的角色核对 |
| `retry` | `jobId`，仅允许重试已明确 `failed` 的任务 |

目标已创建后不允许改换 Guild、频道或 audience；需要新建目标，以保留事件去重和权限边界。当前版本只接受配置的自营 Guild。
