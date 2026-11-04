# 统一会员、网站服务与跨平台通知

本次代码在现有 Next.js / SQLite 项目中增加 Discord 应用后端、会员账单、平台连接与个人通知。真实 Discord 应用、服务器安装和支付商户配置是独立的部署步骤；本地测试不会自动创建这些外部资源。

## 用户路径

1. 打开 `/login`，选择 Telegram 或 Discord。Telegram 通过 Bot 的一次性登录链接进入，Discord 通过 OAuth 授权进入。未配置的平台入口会显示不可用；已登录用户会直接进入账户页。
2. 老用户先登录原账户，在 `/me?tab=connections` → 账号连接中添加另一个平台。Discord 注册的新用户可点击「获取 Telegram 连接码」并在 Bot 点击「开始」，或私聊发送 `/connect`，将 10 分钟有效的一次性连接码填回网站。Discord 授权完成后返回账号连接页。连接码与登录码分开，已有两个账户不会自动合并。
3. 在会员与订单中购买已上架商品或兑换会员。重复点击复用未付款订单，可自行取消；订单付款窗口为 48 小时，Stripe 会先核实供应商状态再关闭。人工付款先生成订单、展示收款说明，由管理员核验到账；Stripe 付款以签名回调和供应商确认记录为准。
4. 加入官方 Discord 邀请链接。启用 Bot 后按当前有效会员同步角色；到期、封禁或安全解绑都会撤回对应角色。
5. 在钱包、市场、共识或发现页点击关注/订阅，或直接打开监控规则。可选择市场、钱包、分类、金额、钱包数、策略和通知渠道。条件同时成立才触发。
6. 站内通知保留最近 100 条可见记录。会员可主动开启 Telegram 和 Discord 私信；需要相应绑定和 Bot 私信权限。原有 Telegram 策略订阅继续工作，并与新个人规则避免重复投递同一策略事件。

绑定只给原有内部 user ID 添加登录身份，不创建第二份会员。两种登录方式共用套餐、到期时间、订单、订阅和使用额度；账号连接页可查看有效会员与 Discord 角色同步状态。仅有 Discord 登录方式时不可解绑，先绑定 Telegram 才能解除 Discord；解绑保留网站会员，但先撤回 Discord 会员角色。

## 管理入口

- `/manage` → 下游管线 → Discord：接入状态、初始化预览、初始化角色/频道/命令/会员面板、启停、目标和路由、角色同步、投递记录。
- `/manage` → 会员账单：商品上下架、真实价格、人工收款说明、确认到账、登记已完成退款、兑换码、审计。
- 原有订阅者、Telegram、API key、Webhook 和 X 管理继续沿用原入口与投递台账。

Discord 初始化预览不产生外部写入；点击初始化或显式执行 `npm run discord:setup -- --apply` 才修改已配置服务器。目标删除仅取消本站的目标与任务，不删除 Discord 频道。初始化后仍需显式启用 Discord 运行。

## 配置与启动

复制 `.env.example` 的相关变量到部署环境，保持所有密钥仅在服务器保存。开发者后台的应用注册及真实服务器安装见 [Discord 接入说明](discord-setup.md)。

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run discord:setup
npm run discord:check
```

`npm run dev` / `npm start` 会启动内嵌引擎，通常不需要再并行运行 `npm run worker`。`WHALEWATCH_ENGINE_ENABLED=0` 用于隔离 UI 预览或维护：关闭采集和发送，不修改会员数据与队列。

必要 Discord 环境项：`PUBLIC_URL`、`DISCORD_APPLICATION_ID`、`DISCORD_CLIENT_SECRET`、`DISCORD_PUBLIC_KEY`、`DISCORD_BOT_TOKEN`、`DISCORD_GUILD_ID`。`DISCORD_INVITE_URL` 为用户提供入群按钮。OAuth 回调为 `/api/auth/discord/callback`，交互回调为 `/api/discord/interactions`。配置 Discord HTTP Interactions 后不需要常驻 Gateway WebSocket，也不要求 Message Content Intent。

`BILLING_MANUAL_ENABLED=1` 只启用商品明确允许的人工核验付款。USDC/USDT 收款说明须明确链、合约、地址和确认方式；本实现不持有钱包私钥，也不把用户提交的交易编号当成到账证明。管理员必须核验外部到账事实后确认订单。

Stripe 使用 `STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`、`STRIPE_ACCOUNT_ID`、`STRIPE_LIVE_MODE` 和 `PUBLIC_URL`。在后台商品中填入匹配的 Price ID、币种和金额；在 Stripe Billing Portal 开启取消订阅能力。取消自动续费保留已付款期限，退款只处理对应来源。具体支持事件及限制见 [计费交接报告](plans/2026-10-10-billing-report.md)。

## 通知与运行纪律

- 默认个人规则额度：free 3、paid 20、dev 100。免费站内信号延迟 30 分钟，外部私信为有效付费会员权益；paid / dev 的外部消息限额分别为每小时 60 / 120 条。可在数据库 `config.notification_limits` 中按档覆盖有界配额；免费档始终不启用外部私信。
- 个人规则只匹配创建/修改后的新事实，重叠规则以账户和事件去重；后台新建频道路由也不回灌创建前事件。
- 自动播报覆盖已有大额、共识、同批、发现、策略进场与结算、日榜、每日战报、周报。拆单、分歧等服务在 Bot 提供缓存查询或网站入口，不伪装成已经存在的持续事件源。
- 个人规则另有四类**研究读数**（2026-11-04 起）：持仓变动（池内钱包 $1k 以上的新开、加仓、减仓、清仓；清仓等下一张快照确认没有漏读才推，所以晚一小时左右）、结算进度（持仓榜前 50 个市场进入挑战期、被质疑、UMA 投票、链上已结算；本站第一次查到就已结算的不推）、组合单（$1k 以上，查到腿才推；规则填的市场 ID 碰到任何一条腿都算）、大赢家（一笔大赢第一次被本站在大赢家榜上看到）。数据都来自只展示的那几页，每条消息开头都写「研究读数，不是信号」，不进 `/record`、不算战绩、不产生信号；只进个人规则，后台的 Discord 频道路由不收。从钱包页点「关注」默认勾上持仓变动和大赢家，从市场页点默认勾上持仓变动、结算进度和组合单。有生效规则订了大赢家时，引擎每 30 分钟取一次「今天 · 全站」大赢家榜（一个请求），没人订就不取。
- 数据采集不健康时暂停个人外部通知（站内仍入库）和官方实时交易外发；官方报告、结算与角色核对仍可处理。权限同步、账单和 Bot 工作循环与原采集、Telegram 和 Webhook 分离，Discord 故障不会占用原采集循环。
- 每次实际发送均检查当前会员、封禁、身份绑定和规则；策略推送开关也在发送时重新检查。
- 已知 429 按供应商退避；结果不确定的发送进入 `uncertain`，避免自动重试制造重复消息。运营者需核对实际频道后处理；不会把不确定状态报告为已送达。
- 新个人队列位于 `notification_jobs`，频道队列位于 `discord_jobs`。`discord_state.last_cycle_at` 与个人游标记录各自进度，不参与原行情采集健康闸，避免某个外发平台故障连带冻结其他平台。

## 升级兼容

`openDb` 执行幂等 schema 初始化。保留内部 user ID、free/paid/dev 枚举、原 TG 目标以及 `tg_public` / `tg_paid` 投递键。存量会员成为来源账本的 baseline，续费、兑换、退款和人工授予在来源账本对账后投影到原 `users.plan` / `plan_until`。

Key 与 Webhook 在消费时检查所属账户的当前权益。到期会失去付费消费能力，保留配置以供续费恢复。部署前应备份 SQLite 文件，并在隔离库验证旧会员、TG 目标与支付配置。
