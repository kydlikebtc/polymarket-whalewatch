# 账单与会员生命周期实施报告

日期：2026-10-10。对应统一服务实施计划 Task 3。实现文件在 `lib/billing*.ts`、会员及管理账单路由、Stripe 回调路由与相应测试；复审授权后另修复 `lib/users.ts` 的人工授予和到期事务，保留身份同步接线。未提交 Git、未安装依赖、未执行真实收款或退款。

## 已实现

- 商品配置没有默认价格，付款默认关闭。商品明确权益档位、预付天数、金额最小单位、币种、小数位、可用渠道、公开付款说明及可选 Stripe Price ID。
- 订单由服务端读取商品并保存不可变购买快照；所有者从会话读取。客户端重试使用当前用户范围内的 `requestId` 去重，待确认订单不会开通会员。
- 人工预付订单由管理员核对交易、金额和币种后确认，同一交易不能认领到第二个订单。可配置 USDC/USDT；网络、代币合约、收款地址和确认数写入公开说明，管理员负责外部核验，粘贴交易哈希不会自动发货。
- 来源台账区分存量 baseline、人工授予、付款及兑换。现有有限期与永久会员只迁移一次。兼容 `users.plan/plan_until` 与 `plan_grants`；后续旧 `grantPlan` 的人工延长会作为增量授予导入，人工降级或替换也会保留，不会被旧回调复活。
- 预付天数按有效来源重新叠加；撤销或全额退款只移除对应来源。部分退款保留权益，累计全额退款后撤销；拒绝超额退款。已停用账户收到合法付款不会因此解除停用。
- 兑换码使用 160 位随机原文，数据库只存摘要及尾部提示。认领、次数扣减、来源授予及兼容投影处于同一 SQLite 事务；同账号不得重复认领，多次码到达额度后拒绝。
- Stripe REST 请求固定 API 版本 `2025-02-24.acacia`。Checkout 使用服务端商品价格、订单 metadata、固定回跳来源及稳定幂等键；校验商户账号与 Stripe Price 金额、币种和计费类型。一次创建结果不确定且超过 23 小时，停止自动重建，避免跨 Stripe 幂等保留窗口产生另一会话。
- Stripe 回调校验原始正文 HMAC、时间窗口、模式、商户；取得 Stripe 当前对象后才入本地事务。事件 ID、支付/账单 ID 分别去重；订阅按已确认账单的绝对期间授予，不按回调次数累加天数。相同期间的已付账单仅形成覆盖区间，不叠加时间。
- 退款先到、付款后到时保留退款事实，随后同事务确认并撤销对应来源。取消续费和催付只更新订阅状态，保留已经付款的期间；较旧事件不能覆盖较新的订阅状态。与本应用无关的商户账单安全忽略。
- 官方 Billing Portal 入口从当前用户的已验证订阅订单选择客户，不接受客户端 `customerId`。返回 URL 限定为 `https://billing.stripe.com`；创建 Portal 会话本身不修改权益。
- self 投影不包含交易凭据、管理员备注、兑换码摘要或支付密钥。admin 可读付款、退款、授予来源和审计记录；错误输出不回显底层数据库或供应商详情。

## 调用契约

`initializeBillingSchema(db)` 由根任务在 `openDb` 末尾调用。

`getBillingOverview(db, userId, nowSec?)` 返回：

- `membership: { plan, effectivePlan, planUntil, status }`
- `providers: { manual: { enabled }, stripe: { enabled } }`
- `products`: 商品公开字段，不含 `stripePriceId`，增加 `stripeEnabled`，`manualEnabled` 与环境开关共同决定是否可用。
- `orders: [{ id, productId, productName, plan, durationDays, provider, billingMode, status, amountMinor, currency, currencyDecimals, createdAt, expiresAt, cancelable, paidAt, manualInstructions }]`
- `grants: [{ id, plan, sourceType, startsAt, endsAt, durationDays, createdAt, revokedAt }]`
- `subscriptions: [{ id, orderId, status, cancelAtPeriodEnd, paidUntil }]`

`grants.endsAt === null` 对于带 `durationDays` 的授予表示可重算的天数贡献，不能解释为永久会员；用户当前总到期时间应读取 `membership.planUntil`。

`reconcileBillingMembership(db, userId, nowSec?)` 导入外部人工变更并更新兼容投影。`reconcileBillingMemberships(db, nowSec?)` 用于 worker 维护周期，保证未来开始的已付期间和不同档位到期后的剩余来源会重新生效。

### 用户 API

`GET /api/me/billing` 返回上述概览。`POST` 仅支持以下严格请求体：

```json
{"action":"order","productId":"configured-product-id","provider":"manual","requestId":"a-new-uuid-per-purchase"}
{"action":"redeem","code":"raw-code-issued-once"}
{"action":"portal","orderId":"optional-own-subscription-order-id"}
{"action":"cancelOrder","orderId":"own-pending-order-id"}
```

Stripe 下单把 `provider` 改成 `stripe`，成功时另外返回 `checkoutUrl`。Portal 返回 `{ ok: true, portalUrl }`；省略 `orderId` 选择当前用户最新已绑定的 Stripe 订阅订单。多份订阅可按对应自己的订单定位。所有 POST 拒绝跨来源浏览器请求及非 JSON 请求；匿名/停用会话返回 401，跨用户 Portal 订单返回 404。

取消返回 `{ ok: true, order }`；仅本人订单可访问，已付款或处理中不能直接取消，已取消/已过期的重复请求幂等返回原终态。订单状态新增 `canceled/expired`；`expiresAt` 是创建后 48 小时，`cancelable` 表示当前本地状态为 pending（Stripe 仍需远端确认）。同用户、同商品、同渠道的待付款订单自动复用，并保存新旧 `requestId` 到同一订单的别名；已付款后重放任何旧别名返回原终态，只有新的购买尝试才创建新订单。

### 管理 API

`GET /api/admin/billing` 返回 `providers/products/orders/subscriptions/payments/refunds/grants/redeemCodes/audit`。订单、订阅和授予带 `ownerUserId`。兑换码列表只有提示，不返回原文或摘要。

`POST /api/admin/billing` 延用 `requireAdmin`：

| action | 字段 |
| --- | --- |
| `saveProduct` | `product: { id, name, plan: paid/dev, durationDays, amountMinor, currency, currencyDecimals, active, manualEnabled, manualInstructions, stripePriceId, billingMode: prepaid/subscription }` |
| `confirmOrder` | `orderId, transactionId, amountMinor, currency, note?` |
| `refundOrder` | `orderId, refundId, amountMinor, note?`；只登记已在外部确认完成的人工退款，不调用退款服务 |
| `createCode` | `plan: paid/dev, durationDays, maxUses, expiresAt: seconds/null, note?`；返回的 `code` 原文只展示此次 |
| `revokeCode` | `codeId`；停止后续认领，不撤销已兑换权益 |
| `revokeGrant` | `grantId, note?`；撤销指定来源并重新计算权益 |

`amountMinor` 是精确整数，`currencyDecimals` 必须显式配置，例如 USDC/USDT 的指定代币精度需要运营者核对。商品启用人工渠道时必须使用预付模式并提供公开付款说明。

## 部署接线与真实限制

1. 根任务集成 schema、页面和 worker。worker 定期调用 `reconcileBillingMemberships`；到期消费授权仍读取现有当前权益。新的来源表不会删除用户 key、订阅或身份。
2. `BILLING_MANUAL_ENABLED=1` 加上已启用的人工商品才允许创建人工订单。
3. Stripe 需同时提供 `STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`、`STRIPE_ACCOUNT_ID`、明确的 `STRIPE_LIVE_MODE=0/1`、有效 HTTPS `PUBLIC_URL`，以及商品对应的真实 Stripe Price ID。密钥和默认售价没有写入代码。
4. 注册公开回调 `POST /api/billing/stripe/webhook`，允许通过应用公共路由保护层；该路由以 Stripe 签名鉴权，不使用网站会话或管理员令牌。
5. 订阅以下事件：`checkout.session.completed`、`checkout.session.async_payment_succeeded`、`checkout.session.expired`、`invoice.paid`、`invoice.payment_succeeded`、`invoice.payment_failed`、`customer.subscription.created/updated/deleted`、`refund.created/updated`。回调对象通过当前商户 API 再核对，本地事务成功后才记录已处理事件。
6. 在 Stripe 控制台配置默认 Billing Portal，开启允许的取消订阅功能。商品更换、折扣、税费、按比例账单及多行账单当前不自动支持；金额、价格、数量、期间不符合订单快照时拒绝发货，需运营核对。建议 Portal 首期只开放取消续费、付款方式与账单管理。
7. 部分退款不按金额猜测天数；争议也没有自动缩短会员的政策，需运营按证据处理对应授予。退款入口是账务登记，不能代替真实退款。
8. 未完成真实商户准入、Stripe 测试/生产账户端到端回调或真实链上确认。签名、金额、顺序与鉴权测试使用离线受控 Stripe HTTP 响应，不表示供应商已接通。
9. Checkout 结果不确定时，可按服务端写入的订单 metadata 和 `client_reference_id` 找回远端会话；恢复查询最多扫描 500 个候选会话，找不到、找到多个或扫描未完成时保留 pending 并要求重试/运营核对，绝不猜测为未付款。超过 23 小时不再自动创建第二个 Checkout。已找到的 open/unpaid 会话需 Stripe expire 成功（或再次读取确认已 expired/unpaid）后才关闭本地订单。供应商故障、支付处理中或付款抢先完成会保留订单事实。支付调用有超时并依赖供应商回调重试，未新增独立支付后台队列。
10. 人工订单和从未发起 Checkout 的订单在读取概览或创建购买时，超过 48 小时自动过期；已有远端会话不会只按本地时钟关闭。Checkout 明确设置不超过 24 小时的远端期限，`checkout.session.expired` 签名回调核验当前远端状态后释放待付款订单。self 返回最近 100 条订单，管理列表返回最近 200 条付款/订单/授予及最近 100 条审计/兑换码；完整记录保留在数据库，当前未实现分页。

参考官方文档：[Stripe 回调签名与去重](https://docs.stripe.com/events/manage-webhook-endpoints)、[Checkout 创建接口](https://docs.stripe.com/api/checkout/sessions/create)、[订阅回调](https://docs.stripe.com/billing/subscriptions/webhooks)、[Invoice 对象](https://docs.stripe.com/api/invoices/object)、[Billing Portal 创建接口](https://docs.stripe.com/api/customer_portal/sessions/create)。

## 验证记录

- 初始测试先运行并观察缺少新模块/路由的失败，随后补实现；额外边界测试实际发现不确定 Checkout 可重复创建、无关账单重试和未实现的 Portal/管理投影，再修复到通过。
- 2026-10-10 13:30，`npm test -- lib/billing.test.ts lib/billingProviders.test.ts app/api/me/billing/route.test.ts`：3 文件，36 测试通过。覆盖真实 SQLite 状态、兑换失败回滚、同交易重复、同期间账单、乱序退款、人工旧授予兼容、签名和路由越权。
- 同次 `npm run typecheck` 全项目通过。
- 13:28 全量 `npm test`：200 文件，2590/2594 测试通过。4 个失败属于当时其他并行模块及文档索引：`lib/docsPlansIndexParity.test.ts` 的文件集合和 README 数量两项、`lib/discordSetup.test.ts` 的成员面板恢复、`lib/discordQueries.test.ts` 的服务禁用阻止排队。已报告根任务；新报告文档也需加入统一索引。最终全量测试与生产构建由根任务统一执行。
- 13:32 再跑计费 36/36 通过；全量最新为 2595/2601 通过。Discord 模块上述两项已修，剩余 6 项为文档索引两项、`app/loopRegistry.test.ts` Discord 循环展示名/停跳阈值两项，以及 `lib/sessions.test.ts` 和 `lib/tgTargets.test.ts` 的删除用户后孤儿记录用例（并行身份外键接线导致 DELETE 失败）。最新类型检查只剩 `lib/users.ts:110/119` 的并行接口参数数量错误，均已告知根任务。

## 复审修复

1. 用两条真实 SQLite 连接复现人工续期旧快照覆写付款：从 30 天起，一笔 30 天付款与管理员加 5 天竞态原先只剩 35 天。`grantPlan` 改成读、计算、写处于同一个 IMMEDIATE 事务；`setPlan` 继承此保护，到期扫描也把查询与更新放进同一 IMMEDIATE 事务。账单相关写事务同样从开始取得写锁。回归验证最终保留 65 天，付款来源未被错误撤销；到期扫描与新付款竞态也不再清空已续费会员。
2. `checkBillingWriteOrigin` 优先使用校验过协议、凭据的服务端 `PUBLIC_URL.origin`，无有效配置时回退请求来源，不信任客户端转发头；明确拒绝 `Sec-Fetch-Site: cross-site`。已用 `req.url=http://localhost:3000` 与浏览器公开 HTTPS Origin 的真实路由请求验证兑换成功，跨站负例仍拒绝。
3. 补上订单取消、48 小时本地过期、同次购买复用及请求 ID 别名；Stripe 取消前检查远端所有权与支付状态，先 expire 再关本地。付款抢赢取消竞态时返回 409 并保留事实；缺失创建响应可以找回会话，不能确认时不丢弃订单。终态订单的旧 requestId 重试直接返回 public order，不会再次触发 Checkout。
4. 13:49 最新针对性验证：6 个文件、85 项测试通过（含既有 `lib/users.test.ts`）；全项目 `npm run typecheck` 通过。根任务要求避免重复全仓执行，复审修复后的 full suite/build/UI smoke 由根任务统一运行。用户及管理请求体契约至此固定。
