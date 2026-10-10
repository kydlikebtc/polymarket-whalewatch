# 统一身份与消费权限实施报告

日期：2026-10-10。范围：实施计划 Task 1，以及经协调增加的 bus Webhook 逐条权限复核、安全解绑和 Discord-first → Telegram 显式绑定。

## 已交付

- `user_identities` 幂等建表与 Telegram 存量回填；保留内部用户 ID。外部 ID 用字符串保存，平台外部 ID、用户平台组合均唯一。用户外键使用 `ON DELETE CASCADE`，已有 RESTRICT 表原子迁移并保留身份行 ID，删除主体不会遗留登录身份。
- Discord OAuth 授权码登录与显式绑定。仅申请 `identify`；固定使用 `PUBLIC_URL` 的回调地址。一次性 state、独立 HttpOnly 浏览器 Cookie 和发起绑定的原会话绑定，10 分钟到期；数据库只存 state、浏览器绑定和会话摘要。令牌交换失败也消费 state。
- 首次 Discord 登录只创建 free 用户；登录不恢复停用账号、不修改已有套餐、不会隐式合并用户。绑定冲突拒绝，不按昵称、邮箱或浏览器当前账号自动合并。
- Discord-first 用户可在 Telegram Bot 私聊发送 `/connect` 或 `/linkaccount`，收到 10 分钟一次性绑定代码，在当前登录网站账户中提交绑定。严格要求私聊且 sender ID 等于 chat ID，拒绝群聊、缺失/不一致 sender 和机器人；代码只存 SHA-256，绝不用于旧登录流程。
- Telegram 代码签发每聊天最多 1 次/60 秒、5 次/小时，消费每用户最多 10 次/10 分钟，均持久化。新代码使旧代码失效；重复、到期、冲突均拒绝，冲突仍消费代码。绑定同时更新旧 `users.tg_chat_id` 与身份表，不创建第二个网站用户、不改套餐/期限/订单、不自动合并已有账户。
- `/api/me/connections` 直接验证会话，包含本地开发模式；管理员令牌不能充当个人用户。GET 返回 TG/Discord 连接、OAuth 配置缺项、HTTPS 社区链接与角色同步状态。响应不返回 OAuth secret、Bot token 或角色同步错误原文。
- 安全解绑：需要仍有 Telegram 登录身份；先由 Discord 角色模块持久化禁止重新授予的状态并撤回角色，再复核会话与原绑定并删除身份。外部失败保留绑定。普通重新登录不会清除禁止授予状态；只有新建绑定会重置。
- API Key 每次消费检查真实 owner、状态、当前有效套餐和 key 权益；到期/封禁/缺失 owner 均失败关闭。默认 free 不消费 Key，若运营配置允许 free Key，则最多 delayed。凭证记录保持，续费可恢复。
- Webhook 取列表和每次发送都复核当前 Key、owner 权益和订阅范围。策略与 bus 均能在批次中途封禁后停止余下投递。新 Webhook 不回灌创建之前的 entry/settle；旧持仓的新结算按结算发生时间正常投递。

## 对接接口

- `initializeIdentitySchema(db): void`
- `getUserByDiscordId(db, discordId): UserRow | null`：返回原用户状态，消费方仍须校验 status 和有效套餐。
- `getDiscordIdentity(db, userId): { providerUserId: string; username: string | null } | null`
- `syncTelegramIdentity(db, userId): void`：供现有 Telegram upsert 路径在写身份后调用。
- `getApiKeyAccessById(db, id, nowSec?)`：无审计写入的当前授权读取。
- `getActiveWebhook(db, endpointId, nowSec?)`：每次发送前的当前端点授权读取。
- `GET /api/auth/discord`：匿名登录；已登录时 409，避免误用登录代替绑定。
- `GET /api/auth/discord?mode=link`：发起当前用户绑定。
- `GET /api/auth/discord/callback`：一次性回调，成功转到 `/me`。
- `GET /api/me/connections`：`telegram`、`discord`、`discordOAuth`、`communityUrl`、`loginUrl`、`linkUrl`。
- `POST /api/me/connections`：JSON `{ provider: "discord", action: "link" | "disconnect" }`。link 返回 `authorizationUrl` 和 OAuth Cookie；disconnect 成功返回 `{ ok: true }`。忽略客户端 owner 字段，用户只取会话。
- Telegram 绑定：`POST /api/me/connections` JSON `{ provider: "telegram", action: "link", code }`；成功 200 `{ ok: true, telegram: { connected: true, providerUserId, username } }`；无效/到期/重放 400 `telegram_code_invalid`；已有归属 409 `identity_conflict`；限流 429 `telegram_link_rate_limited`、`retryAfterSec` 与 `Retry-After`。异步读取请求体之后再次检查会话有效性。
- `issueTelegramConnectionCode(db, sender, nowSec?)` 与 `consumeTelegramConnectionCode(db, userId, raw, nowSec?)` 位于 `lib/telegramConnections.ts`。Bot 复用既有 `runBotCycle` 单 poller 分发；原 `/login` 不变。

## 修改文件

新增：

- `lib/identitySchema.ts`
- `lib/userIdentities.ts`、`lib/userIdentities.test.ts`
- `lib/discordOAuth.ts`、`lib/discordOAuth.test.ts`
- `lib/identityAccess.test.ts`
- `lib/telegramConnections.ts`、`lib/telegramConnections.test.ts`
- `lib/botConnections.test.ts`
- `app/api/auth/discord/route.ts`、`app/api/auth/discord/route.test.ts`
- `app/api/auth/discord/callback/route.ts`
- `app/api/me/connections/route.ts`、`app/api/me/connections/route.test.ts`

修改：

- `lib/botCommands.ts`
- `lib/apiKeys.ts`、`lib/apiKeys.test.ts`
- `lib/feedAuth.ts`、`lib/feedAuth.test.ts`
- `lib/webhookDelivery.ts`、`lib/webhookDelivery.test.ts`
- `lib/busWebhook.ts`、`lib/busWebhook.test.ts`
- `app/api/signals/list/route.test.ts`：存量测试现在创建真实消费者，避免用悬空 owner=1 冒充合法 Key。

根集成负责 `db.ts` schema 初始化、`users.ts` Telegram 同步调用、页面、worker、环境样例；Discord 角色模块由 Discord 子任务提供。

## 验证

- 已观察红阶段：当前权益绕过、OAuth 新模块缺失、封禁后继续发送、非法 Discord ID、本地个人会话被管理员模式遮挡、策略 Webhook 回灌历史、身份外键阻止用户删除、Bot 未识别连接命令、Telegram 连接 API 尚未接受请求。
- Telegram 扩展最新定向验证：Bot 新/旧命令、Telegram 连接、连接路由、Discord OAuth 路由、身份、sessions、tgTargets，**8 文件、121 测试通过**。此前完整身份消费权限定向集 **13 文件、157 测试通过**。
- 扩展后再次运行完整 `npm test`：**207 文件，2629 测试通过，2 测试失败**；两项均为 `lib/docsPlansIndexParity.test.ts`（文档索引链接集合、计数散文），根任务正在统一登记文档。完整日志 `/tmp/ww-identity-telegram-fulltest.log`。
- 最新 `npm run typecheck` 身份/Bot/连接代码无错误；共享开发中的 `lib/notificationDelivery.test.ts:33` mock.calls 空 tuple 索引报 TS2493，根任务已接手修复。日志 `/tmp/ww-identity-telegram-typecheck.log`。之前身份首批交接时 typecheck 退出 0。
- `git diff --check` 对本任务修改文件通过。最终全量验证与构建由根任务统一执行。

## 兼容与实际限制

- 按根任务确认，保留历史 `migrateKeysToDevUsers` 启动迁移和 `SIGNAL_FEED_TOKEN` 明确的旧消费者授权。日常读取绝不迁移 NULL owner、创建用户或赠送永久会员。新的自助签发仍要求真实会话用户。
- 两端首次登录与显式绑定均可用；两个已经注册的独立账户仍不会自动合并或转移订单。Telegram 已属于另一个账户时返回 409，需使用原账户。普通 Telegram 登录本身不是绑定操作；Discord-only 用户在成功补充 Telegram 身份前，仍不能解绑唯一登录身份。
- OAuth、加入服务器、角色权限实际联调依赖真实 Discord 应用、已登记回调、Bot 与服务器凭据；本次没有执行任何外部真实授权、发消息或改角色操作。Discord 解绑未配置角色撤回能力时失败关闭并保留连接。
- 官方 OAuth 契约核对来源：[Discord OAuth2 文档](https://docs.discord.com/developers/topics/oauth2)。
