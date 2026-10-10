# 网站会员与 Discord 服务实施计划

> 执行方式：按独立模块实现并集成；测试先行。用户已明确要求按讨论稿完成开发，不重复请求实施确认。

**Goal:** 网站、Telegram、Discord 共用账户权益，交付可配置的 Discord 登录、会员 Bot、服务器初始化、查询、分频道投递、会员订单与兑换。

**Architecture:** 保留 Next.js 与 SQLite，新增独立身份、Discord、账单 schema 模块，由现有 openDb 统一初始化。Discord 独立工作循环接现有事实与报告；旧 TG、X 投递保持兼容。首期客户服务器作为后续扩展，当前只管理配置的自营服务器。

**Tech Stack:** TypeScript、Next.js、better-sqlite3、Zod、Vitest；Discord REST/HTTP Interactions；支付用可配置 Stripe Checkout/回调与手工核验订单，未配置时明确禁用。

**Spec:** docs/plans/2026-10-10-unified-services-membership-discord-design.md

## 全局约束

- 保留 free、paid、dev 三档以及现有用户 ID、TG 目标和投递键。
- 配置中不写真实密钥；错误和 API 读响应不泄露 Bot token、OAuth secret、支付密钥。
- 新目标默认只投创建后事件；发送前检查当前权限；进程恢复后有持久化游标和任务。
- 不依赖前端隐藏实施权限；所有 self 路由从会话取用户，admin 路由延用 requireAdmin。
- 查询遵循现有预算、缓存、公开投影与健康判定；不承诺纸面策略实际收益。
- 外部真实应用、服务器和支付开通依赖账户登录与凭据，不以本地测试替代真实上线。

## Review Focus

1. OAuth 绑定 CSRF、重放及跨账号合并，匿名登录不能误绑定已登录账户。
2. 到期和封禁后旧 key、Webhook、Bot 命令及角色都应按当前权益执行。
3. 支付重复回调和同账单不同事件不可重复延长会员；退款只撤销对应授予。
4. 频道初始化重复运行不能重复创建，私有类别不能因覆写遗漏公开。
5. Discord 429、超时、频道删除和重启不阻塞原监控，不无限刷历史消息。

## 模块接口与任务

### Task 1 统一身份及消费权限

文件：lib/identitySchema.ts、lib/userIdentities.ts、lib/discordOAuth.ts、OAuth 与 /api/me/connections 路由及测试；修改 lib/apiKeys.ts、lib/webhookDelivery.ts、lib/feedAuth.ts 及必要回归测试。不要修改 lib/db.ts、页面主文件、worker。

接口：initializeIdentitySchema(db: DB): void；getUserByDiscordId(db: DB, discordId: string): UserRow | null；getDiscordIdentity(db: DB, userId: number): { providerUserId: string; username: string | null } | null。其他身份写入函数由模块封装。Discord env：DISCORD_APPLICATION_ID、DISCORD_CLIENT_SECRET、DISCORD_PUBLIC_KEY、DISCORD_BOT_TOKEN、DISCORD_GUILD_ID、PUBLIC_URL。

- [x] 为登录与绑定重放、冲突、到期 key、封禁 Webhook 写失败用例并运行。
- [x] 实现幂等 schema、旧 TG 身份回填、Discord OAuth 安全会话、连接读写；未配置时可读状态。
- [x] 运行模块测试与相关现有鉴权回归测试，记录结果。

### Task 2 Discord 完整运行机制

文件：lib/discordSchema.ts、lib/discord*.ts（discordOAuth.ts 除外）、app/api/discord/interactions/route.ts、app/api/admin/discord/route.ts、scripts/discord-setup.ts、docs/discord-setup.md 与测试。不要修改其他任务文件、lib/db.ts、worker、package.json、页面主文件。

接口：initializeDiscordSchema(db: DB): void；runDiscordCycle(db: DB, deps?: { nowSec?: number; fetchFn?: typeof fetch }): Promise<unknown>。复用 Task 1 的 getUserByDiscordId/getDiscordIdentity；角色同步读取 users 当前状态、planUntil，成员角色 ID 存配置。

- [x] 编写并观察失败：Ed25519 签名、时间戳、注册初始化幂等、角色开通撤回、路由过滤、延迟、重复发送与 429 退避。
- [x] 实现 Bot REST 客户端、权限最小安装链接、自营 guild 检查/初始化角色及频道、slash 注册、会员面板；setup 默认 dry-run，显式 apply 执行。
- [x] 实现私密 account/help/membership 交互与市场、钱包、策略、记录、简报查询入口，长查询延迟回应且共用服务及用户预算。
- [x] 实现官方频道路由、配置 CRUD、持久化发送任务、角色核对、失败日志；包括已有大单、共识、同批、发现、策略 entry/settle 和日榜/战报/周报产物。
- [x] 提供可展示的 admin 状态/目标/路由/记录、测试消息与手动同步 API；真实副作用必须由显式 admin action 触发。
- [x] 运行针对性测试，写清启动/初始化/回调域名/所需权限说明。

### Task 3 账单与会员生命周期

文件：lib/billingSchema.ts、lib/billing.ts、lib/billingProviders.ts、lib/billing*.test.ts、app/api/me/billing/route.ts、app/api/admin/billing/route.ts、app/api/billing/* 与测试。不要修改 users.ts、db.ts、worker 或页面主文件。

接口：initializeBillingSchema(db: DB): void；getBillingOverview(db: DB, userId: number, nowSec?: number): unknown。账单相关独立接口与当前 users.plan/plan_until、plan_grants 兼容；无真实价格默认关闭付款。

- [x] 为重复交易、续费、退款保留其他授予、兑换原子性与用户越权写失败测试。
- [x] 实现商品配置、订单、管理员确认预付付款、兑换码、授予来源、撤销和审计；既有会员按 baseline 迁移保留期限。
- [x] 实现可选 Stripe Checkout 和签名回调适配，周期来自已确认账单，未配置禁用，用户订单不回显管理备注或付款敏感信息。
- [x] 运行账务及路由权限测试并报告调用约定。

### Task 4 页面与运行集成

文件：lib/db.ts、worker/embeddedEngine.ts、app/me/*、app/login/*、app/manage/*、.env.example、package.json、README.zh-CN.md、个人监控/通知模块及路由与测试。

- [x] 数据库统一初始化三个 schema，集成迁移测试；为跨模块到期/绑定与 worker 门控写测试。
- [x] 增加登录入口、账户连接、会员/订单/兑换与通知界面，保留旧 key/Webhook 界面。
- [x] 管理后台增加 Discord 与账单面板、初始化预览、路由配置、记录和同步结果。
- [x] 增加个人规则与站内通知，绑定用户选择的通知渠道；使用现有事件基础，明确未开放类型。
- [x] 为 Discord 设置独立循环，配置未启用时无外部请求，错误不扰动原采集和投递。
- [x] 增加 env、setup 命令和部署说明。

### Task 5 全量验证与实际接入

- [x] 运行 npm test、npm run typecheck、npm run build；修复新增回归。
- [x] 用隔离本地数据库和关闭外发的运行配置检查登录、会员和管理界面。
- [x] 独立代码复核账户接管、付费绕过、角色泄漏、重复投递风险并修复。
- [x] 创建真实 Application / Bot 与服务器，完成授权、角色、频道、命令和会员面板初始化。
- [x] 核验真实频道权限、重复初始化幂等性、Bot 自身角色授予/撤回，以及会员和运营频道测试消息。
- [ ] 部署网站新版本并配置 HTTPS Interactions / OAuth；完成网站账户绑定、会员到期撤权、私密查询和真实事件投递联调。

## 执行记录

- 2026-10-10：创建 codex/unified-discord-services 分支。应用工作区路径不可写，退回已授权项目目录开发；原 reports/ 保留。
- 已按锁文件安装依赖；最终 209 个测试文件、2,657 项测试通过，类型检查与生产构建通过。构建保留现有 dbBackup → instrumentation 的 Turbopack 文件追踪警告。
- 付款供应商与凭据尚未提供；软件支持可配置收款和可审计人工确认，不擅自设定价格或开启扣款。

## 当前交付与真实接入状态

- 完成身份、计费、Discord、个人通知及页面集成；按用户要求汇总到 GitHub 开发分支，生产由用户手动更新。模块详情见同日 identity / billing / discord 报告。
- 独立复核发现的反代 Origin、并发续期、订单恢复、跨 await 到期、策略开关、渠道队头阻塞及 Discord 暂停边界均已修复。最后一项本地复现从关闭后发送 1 条变为 0 条，暂停任务保留待发状态且不消耗重试次数。
- 使用 /tmp 独立数据库、仅监听 127.0.0.1 的预览环境、关闭内嵌引擎，实测登录、重复下单复用、取消订单、兑换延长期限、监控保存/编辑/暂停、平台连接状态、后台鉴权、商品编辑与 Discord 初始化预览。修复服务列表重复 React key，刷新后的浏览器错误日志为空。没有真实付款或 Bot 消息外发。
- 用户已明确同意社区守则并创建 WhaleWatch；Guild ID 为 1558354274574934017，用户后续将服务器名称和图标调整为 Polymarket WhaleWatch，保留其设置。
- Developer Portal 已登录，真实应用 Polymarket WhaleWatch 已创建，Application ID 为 1558358842033578035，Bot 为 Polymarket WhaleWatch#6454。保留用户设置的应用名称与图标，描述已保存；Application ID、Public Key 已写入 Git 忽略且权限为 0600 的本地 .env。
- 用户确认六项权限后 Bot 已安装：管理身份组、管理频道、查看频道、发送消息、嵌入链接、阅读消息历史；未授予 Administrator。Bot Token 已通过本机文本编辑器中转保存于 .env，官方 API 验证其为本应用 Bot；临时令牌文件和窗口已清理。OAuth Client Secret 尚未配置。
- 在本地 data.sqlite 中登记了 5 个分类、16 个文字频道、3 个零全局权限身份组、17 个服务器命令、9 个投递目标和 11 条路由。已发布会员面板、入门说明，以及明确标注的会员/运营频道连通性测试消息；未发送真实交易信号。
- 真实 API 权限矩阵检查通过：普通成员看不到会员与运营频道，Member / Dev 可见会员频道且不可见运营频道，Staff 可见全部受管频道。以 Bot 自身添加和撤回 Member / Dev 的测试通过并确认清理完成，未修改真人账户权益。
- 再次 Apply 后分类和频道数量不变，会员面板 ID 不变且仅有一份；所有文字频道已换为中文用途说明。该说明更新后的 3 项 setup 测试、类型检查通过。一般会员账户的完整网站权益同步仍待部署后联调。
- 用户已确认正式 origin 为 https://whalewatch.wired.fund，已写入本地 .env 的 PUBLIC_URL。当前公网 /api/discord/interactions 返回 404，新代码尚未部署；不能据本地实现宣称生产 Bot 已运行。公开 HTTPS 回调、支付商户和实际联调尚未完成。
- 自动投递保持关闭。生产上线时应针对实际生产 DASH_DB 再执行 setup --apply，复用已建立的 Discord 资源并登记生产路由；不要用本地 data.sqlite 替换线上业务数据库。本地配置前备份为 data.before-discord-2026-10-10.sqlite，权限 0600 且被 Git 忽略。
- 首期商品价格和支付方式仍由运营者配置，没有自动上架正式商品。

## 网站信号分频道推送（2026-10-10 后续）

- 用户优先要求现有网站信号接入 Discord，并在后台设置对应频道。单向频道推送的配置检查已与 OAuth / Interactions 分离。
- `/manage → 下游管线 → Discord` 可读取真实频道与分类，保存时验证 Bot 发送权限和会员可见范围；支持规则筛选、暂停/恢复、消息测试、累计状态和投递记录跳转。
- 大额、共识与同批消息补充买卖方向、结果、价格和关联钱包。修复健康暂停及频道限流任务占满批次、阻塞其他频道或报告的问题。
- 新增管理员鉴权、真实频道选择/权限、独立推送配置和队列阻塞回归；本阶段 210 个测试文件、2,665 项测试通过，类型检查通过。
- 在隔离预览数据库实测真实频道列表、添加目标、编辑金额门槛、规则暂停/恢复、推送总开关和投递记录。浏览器无错误或警告。
- 通过正式投递循环向真实 `#大额成交`、`#聪明钱共识` 各发送一条明确标注“联调测试·虚构样例”的消息，分别读回确认频道 ID 和内容；再次执行入队/投递循环为 0 入队、0 发送。金额不足样例未进入会员频道，公开频道任务保持延迟且未发送。预览环境随后关闭自动推送，生产数据未写入测试事件。
- 用户要求直接更新 GitHub，再由用户手动更新线上代码。生产启动、环境变量和默认路由登记步骤见 `docs/discord-setup.md`；没有直接部署生产服务器。
- 推送前独立复核发现并修复三项来源集成问题：每分钟核对近七天补入迟到事实与结算修复；共识/同批按稳定来源键去重；自动发现读取实际 discovered 准入钱包。新增三项回归先失败后通过，覆盖配置创建边界、七天期限和重复核对不重发。
- 合入 origin/main 的结算滞留修复后，最终 211 个测试文件、2,712 项测试通过；类型检查及生产构建通过。构建仍有原有 dbBackup → instrumentation 文件追踪警告。分支 `codex/unified-discord-services` 用于 GitHub 交付；本地令牌、数据库与原 reports/ 均未进入提交。
