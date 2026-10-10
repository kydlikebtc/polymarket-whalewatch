# Discord 实现与验证报告

日期：2026-10-10。对应 [实施计划 Task 2](2026-10-10-unified-discord-implementation.md)；部署操作见 [Discord 部署说明](../discord-setup.md)。本模块没有发出真实 Discord 消息、注册真实命令或创建外部应用/服务器。

## 已实现

- 独立幂等 schema：目标、路由、事件任务、交互回执、延迟查询、角色同步、资源映射和持久化状态。由主任务接入 `openDb`。
- Ed25519 原始正文验证、五分钟时间戳边界、应用/服务器校验、请求体大小限制和事务内交互去重；账户信息仅本人可见。
- REST 客户端固定 Discord v10 origin，拒绝重定向，超时、错误脱敏、禁用 mentions、稳定 nonce、429 持久化退避与未知发送结果隔离。
- 自营服务器初始化预览/Apply/检查，三种无全局权限角色、五分类与 16 频道、17 个命令、会员面板恢复和资源复用。私有子频道显式权限覆写，重跑修复权限并保留路由设置。
- 账户、会员、帮助、完整网站服务目录；现有市场卡/钱包/策略/战绩/简报服务复用，共享预算与健康判定。扫描与共识返回已落库摘要，拆单/分歧/自测明确缓存范围，不把网页入口说成已完成分析。
- 当前档位驱动的角色授予与撤回，解绑先撤权及持久化抑制，网络 await 前后当前时间和身份复核；每轮最多 25 人，20 秒后不开始新成员。
- 官方九类事件收集、筛选、延迟、持久化任务、去重、重启恢复、7 天老化。策略成功发送写入既有 `signal_deliveries`，保持公开记录分母。
- 实时事件健康门：入发送和频道权限检查之后都检查当前心跳；不健康时保留队列。报告、结算、角色继续处理。
- 独立并行工作流，查询优先启动，慢角色请求不阻塞交互回复。延迟回复最长 14 分钟；当前档位变化时重算敏感结果；到期 token 删除。
- 管理状态/目标/路由 CRUD、命令和服务清单、显式测试/同步/初始化动作及失败任务重试。

## 集成接口

`initializeDiscordSchema(db)` 位于 `lib/discordSchema.ts`。`runDiscordCycle(db, { nowSec?, fetchFn? })` 位于 `lib/discordDelivery.ts`；未启用返回 `{ enabled:false, sent:0, queued:0, queries:0, roles:0 }`，零 HTTP。凭据不齐返回额外 `reason:"not_configured"`。

`getDiscordSettings(db)` 位于 `lib/discordConfig.ts`；设置为 `enabled`、`memberRoleId`、`devRoleId`、`roleSyncIntervalSec`。身份模块调用 `revokeDiscordMemberAccess(db, discordId, deps?)` 后才解绑；只有新绑定调用 `resetDiscordMemberAccess(db, discordId)`。

`listDiscordEvents(db, sinceSec, nowSec)` 位于 `lib/discordEvents.ts`，与个人通知模块共用本地事实投影。事件包含 `eventKey, kind, emittedAt, title, content, url, conditionId, wallets, category, usd, walletCount, strategyId` 及可选 `signalId, signalEvent`。当天报告可能在计划时间之后才准备完成，因此在当天重复提供相同稳定键；消费者须维持创建时间边界和事件键去重。

`sendDiscordDirectMessage(recipientId, content, deps?)` 位于 `lib/discordClient.ts`。deps 支持 `fetchFn`、`botToken`、`eventKey`、`beforeSend: () => void`；在创建/打开 DM 之后、发送消息之前同步执行授权回调，回调错误原样传回。消息 POST 不明结果通过 `DiscordApiError.uncertain` 标识，调用方不应盲目重试。

`processDiscordQueries`、`syncDiscordRoles`、`processDiscordDeliveries` 支持 `clock: () => number` 秒，用于异步跨到期回归；生产默认每次读实时时间，`nowSec` 是固定测试时刻。生产 worker 调用 `runDiscordCycle(db)`。

完整管理 API 字段和初始化环境变量见部署文档；GET 响应不包含 token。主任务负责 worker、数据库接线、环境样例、脚本命令和管理页面。

## 验证

实现前观察了缺失模块、签名/幂等/角色/路由相关失败；之后补充并观察了暂停、过期缓存查询、停用服务、面板丢失本地确认、慢角色/查询并行、实时健康门、晚完成日报的回归失败。

最终权限复核先观察 5 个失败，再修复：上一条回复等待导致下一条查询过期、查询计算期间过期、上一成员等待导致下一成员过期、授予角色期间过期的补偿删除，以及 DM 开频道后授权取消。补充覆盖角色目录读取期间过期、25 人批次公平性、频道权限检查期间心跳过期。

最终验证（2026-10-10 13:45）：

- Discord 专项 `npm test -- lib/discord.test.ts lib/discordRoles.test.ts lib/discordSetup.test.ts lib/discordQueries.test.ts lib/discordServices.test.ts lib/discordEvents.test.ts`：6 文件、41 测试通过。
- `npm run typecheck`：通过。
- 隔离数据库预览 `DASH_DB=/tmp/whalewatch-discord-setup-preview.sqlite node --import tsx scripts/discord-setup.ts`：通过，输出 `apply:false` 和 17 命令计划，无 Discord 请求。沙箱内 `npm run discord:setup` 的 tsx CLI 因本地 IPC pipe 权限失败，改用相同脚本的 Node loader 成功；不是初始化逻辑失败。
- 全仓 `npm test`：205 文件通过、4 文件失败；2645 测试通过、9 测试失败。失败在文档索引与并行计费模块，已交主任务修复；完整记录 `/tmp/whalewatch-discord-final-suite.log`。本报告不声称全仓已通过，也未运行生产 build。

## 尚需真实接入验证及边界

- 后续已配置真实 Application / Guild，完成安装、角色、频道和真实外发验证；详见同日统一实施计划。公开回调和 OAuth 仍待生产部署；频道推送可独立启用。
- 单一配置自营服务器。查询在服务器 slash commands 中提供；个人通知可使用独立 DM helper。
- 初始化运营频道已建模；投递和角色故障在后台持久化展示，本模块没有另加自动运营频道广播。
- 当前路由配置含类型、金额、钱包数、分类、策略和延迟；没有新增多语言模板、优先级或自定义摘要合并规则。
- 较大成员集或 Discord 429 会延迟角色收敛；每次网站/Bot 查询仍实时校验权益，不依赖角色缓存。
- 消息 POST 的不明结果进入 `uncertain`，需要核对频道后人工处理，以避免重复发布。
- 后续复核已修正迟到事实窗口：正常循环回看 120 秒，每分钟核对近七天以捕获补采、慢扫描和策略结算回填；仍保留配置创建时间与去重边界。共识/同批使用来源稳定事件键，自动发现按实际 discovered 准入来源接入。日报当天重复提供稳定键，避免聚合稍晚完成而丢失。

协议依据：[Interactions](https://docs.discord.com/developers/interactions/receiving-and-responding)、[Rate Limits](https://docs.discord.com/developers/topics/rate-limits)、[Permissions](https://docs.discord.com/developers/topics/permissions)、[Message](https://docs.discord.com/developers/resources/message)、[Application Commands](https://docs.discord.com/developers/interactions/application-commands)。
