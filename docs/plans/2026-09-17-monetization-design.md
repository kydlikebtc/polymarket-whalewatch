# 付费点与功能权限（Monetization & Entitlements）— 设计

> 状态：2026-09-17 设计稿，方向已由用户确认（2026-09-17 脑暴：按资源画像划线、保留三档 plan、两处反转）。
> 需求：在 2026-09-15 用户体系（`free` / `paid` / `dev`）之上，定出**每个功能面对每种身份的权限**与**付费点**，并补齐接支付前缺失的基础设施。
> 本文的第一批（基础设施）实施计划：`docs/plans/2026-09-17-monetization-batch1-implementation.md`。
> 已定档（2026-09-17 确认）：
>
> - **划线原则 = 用身份换「预算」与「通道」，不用身份换「字段」。** 零成本的东西全部公开当信任资产；贵的东西按身份给配额；扇出为 N 的通道归付费；唯一打上游的 API 能力归商用档。
> - **不新增 plan 枚举。** `free` 仍是免费档，`paid` 是个人付费档，`dev` 升为对外商用档；权益由配置表决定，枚举不动。
> - **两处反转 2026-09-15 的落地决定**：`free` 恢复 1 把 `delayed` key（批次 2）；`dev` 从「内部 API 消费者」升为对外商用档（批次 4）。
> - **首版收款走 Telegram Stars 订阅或 USDC 手工**，`/manage` 一键授予 30 天做兜底；商用档手工开票。
> - **执行层归因（Builder 深链）不进本设计**，仍是独立裁决项。

---

## 1. 现状盘点：登录几乎不解锁任何东西

代码实证（2026-09-16 两份全仓调研，main 含用户体系批次 1-4，HEAD = `3d44146`）。

### 1.1 五种身份 × 功能面（as-is）

| 功能面                                                                                                              | 匿名               | free                 | paid            | dev         | admin                 |
| ------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------- | --------------- | ----------- | --------------------- |
| 全部公开页与零上游 API（战绩、CSV、脉搏、校准、告警、发现、扫描、拆单、共识、自测、市场、钱包、embed、MCP、health） | 全开               | 同                   | 同              | 同          | 同                    |
| 策略中心列表（露出档位与四个模块由全局配置决定，参数一律剥离）                                                      | 全开               | 同                   | 同              | 同          | 全量 19 档含参数      |
| 策略详情弹窗                                                                                                        | 登录门（仅展示层） | 开                   | 开              | 开          | 开                    |
| 公开 TG 频道，延迟 30 分钟                                                                                          | 开                 | 开                   | 开              | 开          | 开                    |
| 零延迟私聊，逐档勾选，第一期仅策略类                                                                                | 无                 | 白名单默认空，返 402 | 开              | 开，需绑 TG | 不适用                |
| 零延迟私有频道（迁移后的 `tg_paid` 广播行）                                                                         | 无                 | 无                   | admin 手工拉人  | 同          | 管理                  |
| API key（`realtime`，上限 5 把，自助范围不含 `market`）                                                             | 无                 | 403                  | 开              | 开          | 无上限，可发 `market` |
| `delayed` 档 key                                                                                                    | 无                 | 无自助路径           | 无自助路径      | 无          | 仅 admin 或 CLI 发    |
| Webhook（https 强制，HMAC，上限 5 个）                                                                              | 无                 | 无                   | 开              | 开          | 开                    |
| 市场深度卡 API（全站唯一按需打上游的 key 能力）                                                                     | 无                 | 无                   | 需 admin 单独发 | 同          | 开                    |
| 告警阈值读写、`/manage`、`ops` 通知、走查报告                                                                       | 无                 | 无                   | 无              | 无          | 开                    |

出处：`lib/actor.ts:33 resolveActor`、`app/api/me/keys/route.ts:67-101`、`app/api/me/webhooks/route.ts:32`、`lib/freePlanKinds.ts:29 DM_ENABLED_KINDS`、`app/api/follow/route.ts:168-180`、`app/follow/page.tsx:2843-2896`、`lib/selfServeKeys.ts:15`。

**结论**：「登录」只换来一扇展示层的门（策略详情弹窗，数据本就在 `/api/follow` 响应里）；「付费」只换来三样：私聊、key、webhook。

### 1.2 接支付前缺失的四件基础设施

| 缺口                   | 现状                                                                                                                                     | 后果                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **到期概念**           | `users.plan` 是永久态，没有到期时间（`lib/db.ts:57`）                                                                                    | 续费与降级全靠人记，付费用户永远不会自动回落       |
| **授予台账**           | `setPlan` 是一句 `UPDATE`（`lib/users.ts:144`），无审计行；`config_history` 只审计 config                                                | 谁在何时付了多久无从对账，退款争议没有依据         |
| **配额配置化**         | key 上限 5（`app/api/me/keys/route.ts:76`）、端点上限 5（`app/api/me/webhooks/route.ts:32`）、私聊只推策略类、延迟 30 分钟，全是代码常量 | 调一次配额要重新部署；「调不动的旋钮等于没有旋钮」 |
| **会话到数据投影的链** | `resolveActor` 已能拿到 `plan`，但没有任何页面 API 消费它；`/api/follow` 只认管理令牌二值（`app/api/follow/route.ts:169`）               | 想按档位分级任何数据都没有落点                     |

另有一件不在批次 1：**订户用量计量**。`api_keys.last_used_at` 只记最近一次（`lib/apiKeys.ts:116-119`），`upstream_calls` 计的是本站打上游。按用量计费的商用档（批次 4）才需要它。

### 1.3 两处漂移（与付费无关，顺手修）

- `docs/api-access.md:1238` 写「免费 → `delayed` key」，代码对 `plan === 'free'` 直接 403。批次 1 改文档说清「由档位权益决定」；批次 2 恢复免费 `delayed` key 后再改回。
- `app/guide.ts` 的 15 个条目里没有任何账号与档位内容。批次 5 补。

### 1.4 可直接复用的资产

| 资产                                                          | 位置                                                       | 复用方式                                                        |
| ------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| 「config 表 + config_history 审计 + 逐字段校验 + 坏值回默认」 | `lib/cardSettings.ts`、`lib/followDisplaySettings.ts`      | 档位权益配置表照抄这个形状                                      |
| 「唯一裁剪入口」模式                                          | `lib/freePlanKinds.ts:88 clampKindsForPlan`                | 权益读取只留一个入口 `entitlementFor`                           |
| 身份解析链                                                    | `lib/actor.ts:33 resolveActor`                             | `/api/follow` 与昂贵路由直接消费它的 `plan`                     |
| 两级限流器，单位是上游预算                                    | `lib/apiGuard.ts:177 guardExpensive`                       | 加一个可选的「主体」参数，per-IP 层换成 per-主体层，global 不动 |
| 白名单式投影                                                  | `lib/followPublicView.ts:66`                               | 历史深度裁剪追加在它之后，同一条投影链                          |
| 引擎里的清理槽                                                | `worker/embeddedEngine.ts:358-366`（`pruneSessions` 同处） | 到期扫描挂在这里，不新增循环                                    |
| `isDeliverable` 的 `plan !== 'free'` 写法                     | `lib/users.ts:167`                                         | 到期只需多一个时间判断，免费仍是唯一被排除的状态                |

---

## 2. 划线原则与资源画像

### 2.1 四条原则

1. **零上游、本地读、扇出 1 的东西全部公开**，不区分身份。它们是信任资产与引流面，拦住读者就没有护城河（`ARCHITECTURE.md:364-368` 对 `/api/record` 的定论推广到同类）。
2. **上游重的路由不拦访问、按身份给预算。** 匿名按 IP 且收紧到现值一半；登录用户按 user id 计，免费维持现值，付费翻倍。这是「用身份换预算」的落点，与「不阉割字段」不冲突。
3. **扇出为 N 的通道归付费，且高频类只走扇出为 1 的频道。** 大额成交与共识永远不进私聊；付费层靠私有频道拿零延迟。
4. **唯一打上游的 key 能力（`market`）归商用档，按 key 分桶。** 真正稀缺的是上游预算，不是信号本身（`lib/selfServeKeys.ts:3-12`）。

### 2.2 资源画像（每个功能面到底花什么）

| 功能面                                                 | 上游调用                      | 投递扇出                                       | 存储与计算                   | 划线结论                      |
| ------------------------------------------------------ | ----------------------------- | ---------------------------------------------- | ---------------------------- | ----------------------------- |
| 战绩、CSV 数据集、存证链、embed 卡、health、continuity | 零                            | 无                                             | 缓存 60 到 300 秒            | 永远公开                      |
| 告警历史、发现池、白名单、策略中心数据                 | 零，本地读                    | 无                                             | 轻                           | 数据公开，分析深度可分层      |
| 脉搏、校准                                             | 零，读日线聚合                | 无                                             | 缓存 300 到 600 秒           | 公开                          |
| 信号 feed 与名录 API                                   | 零                            | 无                                             | 30 秒缓存                    | 成本与人数无关，只按延迟分档  |
| 扫描、拆单、共识                                       | 轻，成交流拉取带进程内缓存    | 无                                             | 限流 60/300 每分钟           | 公开                          |
| 钱包档案、自测、wallet-stats                           | 重，一次画像约 42 次上游      | 无                                             | cost 3，自测判决缓存 24 小时 | 公开，按身份给预算            |
| 市场卡网页版、复盘时光机                               | 重，Gamma 与 CLOB 盘口        | 无                                             | cost 2，全局桶 100 每分钟    | 公开，按身份给预算            |
| 深度卡 API                                             | 重，唯一按需打上游的 key 能力 | 无                                             | 与网页版共享同一全局桶       | 商用档，按 key 分桶（批次 4） |
| 公开 TG 频道                                           | 零                            | 恒为 1                                         | 无                           | 免费层主通道                  |
| 私有 TG 频道                                           | 零                            | 恒为 1                                         | 无                           | 付费层主通道（批次 2）        |
| TG 私聊                                                | 零                            | 每人一条；单 bot 约 30 条每秒，现网间隔 3.2 秒 | 每信号每通道一行台账         | 付费，只放低频类              |
| Webhook                                                | 零                            | 每端点一次 POST，5 秒超时，10 次熔断           | 台账                         | 付费                          |
| 走查重推                                               | 零                            | 无                                             | 重计算                       | admin 独占                    |

出处：`ARCHITECTURE.md:356-368`、各路由的 `guardExpensive` 调用（`app/api/wallet/[address]/route.ts:280`、`app/api/selftest/[address]/route.ts:71`、`app/api/market/[conditionId]/route.ts:32`）、`lib/cardBudget.ts:20`、`lib/webhookDelivery.ts:26-27`、`docs/plans/2026-09-15-user-system-design.md:70-72`。

---

## 3. 目标权限矩阵（to-be）

| 功能面                                                                  | 匿名                         | free                     | paid 个人档                   | dev 商用档                          |
| ----------------------------------------------------------------------- | ---------------------------- | ------------------------ | ----------------------------- | ----------------------------------- |
| 公开页与零上游 API：战绩、CSV、脉搏、校准、告警、发现、扫描、拆单、共识 | 全开                         | 全开                     | 全开                          | 全开                                |
| 策略中心：19 档列表与卡片，含 6 个反向对照；结算净值曲线                | 全开                         | 全开                     | 全开                          | 全开                                |
| 策略中心：仓位历史深度（详情弹窗、优势矩阵、仓位明细的底层数据）        | 0 天（数组为空，详情登录门） | 最近 30 天               | 全量                          | 全量                                |
| 策略中心：优势矩阵、仓位明细                                            | 不渲染                       | 不渲染，给升级提示       | 开                            | 开                                  |
| 钱包档案、自测、市场卡、复盘的访问预算                                  | 按 IP，现值 × 0.5            | 按用户，现值 × 1         | 按用户，现值 × 2              | 同 paid                             |
| 公开 TG 频道，延迟 30 分钟                                              | 开                           | 开                       | 开                            | 开                                  |
| 私有 TG 频道，零延迟，全部七类（批次 2）                                | 无                           | 无                       | 开，bot 邀请链接自动进出      | 开，需绑 TG                         |
| TG 私聊逐档：策略档 + 日更三类（批次 2）                                | 无                           | 无                       | 开                            | 开，需绑 TG                         |
| API key                                                                 | 无                           | 1 把 `delayed`（批次 2） | 5 把 `realtime`，仅可推送范围 | 上限配置化，可含 `market`（批次 4） |
| Webhook                                                                 | 无                           | 无                       | 5 个                          | 上限配置化                          |
| 深度卡 API 预算（批次 4）                                               | 无                           | 无                       | 无                            | 按 key 分桶，默认占全局桶 20%       |
| CSV 导出：钱包名单、脉搏榜、仓位明细（批次 4）                          | 无                           | 无                       | 无                            | 开                                  |
| 群投递席位（批次 2）                                                    | 无                           | 无                       | 1 个群                        | 3 个群                              |
| 阈值参数、`/manage`、`ops` 通知、走查报告                               | 无                           | 无                       | 无                            | 无                                  |

### 3.1 相对现状的变更，按争议度排序

1. **反转 2026-09-15 的两处决定。** `free` 恢复 1 把 `delayed` key：feed 零上游、30 秒缓存，成本与人数无关，且对外契约文档本就这样承诺。`dev` 升为对外商用档：枚举不变，权益由配置表决定。
2. **策略中心按「历史深度」分级，而不是按模块开关。** 优势矩阵与仓位明细吃的是同一份 `open[]/settled[]`（`app/follow/page.tsx:3887-3902`），详情弹窗与深度分析也吃它。只关渲染开关对登录用户是安全剧场；改成在 `/api/follow` 按身份裁剪 `settled[]` 的时间深度，矩阵与仓位明细在深度受限时不渲染。这是路线图首选收费依据里的「历史深度」（`docs/plans/2026-07-10-polymarket-monitor-strategic-roadmap.md:408`）。卡片与曲线读的是 `metrics`（含 `equityCurve`），不受影响。
3. **高频类信号只走频道。** 大额成交与共识永远不进私聊。
4. **限流键从 IP 改为身份。** 匿名收紧，登录维持，付费翻倍；global 层不动，它仍是真正的天花板。
5. **参数任何档都不给。** 它是可规避的规则集，不是可核验的战绩（`app/api/alert-config/route.ts:18-31` 的定论）。

### 3.2 不能卖的清单

- 公开战绩、CSV、存证链、embed、health：刻意公开，是信任资产。
- 阈值参数：任何档不给。
- 「信号赚钱」话术：edge 未证实（`README.zh-CN.md:100-114`）。
- 按条收费、收益分成、自动跟单、DRM：已明确否决（路线图 §9、对外信号系统设计 R5）。

---

## 4. 付费点与价格锚点

| 付费点           | 谁付                 | 建议锚点                  | 现成度                      | 批次 |
| ---------------- | -------------------- | ------------------------- | --------------------------- | ---- |
| paid 个人档      | 个人交易者           | 每月 9 美元或每年 79 美元 | 权益八成已有，缺到期与收款  | 1-3  |
| dev 商用档       | 专业买家，做市与基金 | 每月 49 美元起，手工开票  | 缺按 key 预算桶、导出、计量 | 4    |
| 商业 License     | 想商用自托管的团队   | 询价                      | 现成，`LICENSE` 第 7 节     | 0    |
| 打赏             | 任何人               | USDC 地址                 | 零工程                      | 5    |
| Builder 归因深链 | 无需用户付费         | Builders 返佣             | 独立裁决，不进本设计        | 无   |

价格锚点落在竞品带 5 到 39 美元的下半段（`docs/plans/2026-08-13-external-signal-system-design.md:467` D5「小额起步」），具体数字靠 5 到 10 个 design partners 验证。

**收款通道**：首选 Telegram Stars 订阅，用户全部从 TG 登录，付费频道成员制与它天然匹配；第三方资料给出的费率是桌面端综合约 3% 到 4%、移动端约 32%、Fragment 提现冻结 21 天，**上线前须按官方文档核实**。USDC 手工加 `/manage` 一键授予 30 天做兜底。既定触发点保留：订户超过 20 再上 Whop 自动化，私聊目标超过 30 再做并发化，付费用户超过 50 再重估 SaaS。

---

## 5. 架构决策

### 5.1 不新增 plan 枚举

`Plan = "free" | "paid" | "dev"` 不动。理由：投递侧 `isDeliverable` 写的是 `plan !== "free"`（`lib/users.ts:167`），免费是唯一需要被排除的状态；商用档与个人档的差异全部是**配额**，配额进配置表（§5.4），不进枚举。将来若真需要第四档，加枚举的成本已由 2026-09-15 设计压到最低。

### 5.2 到期：`plan_until` 列 + 引擎清理槽里的扫描

| 方案           | 做法                                                                                                                                                                                    | 代价                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A 读取侧有效档 | 每处读 `plan` 的地方按 `plan_until` 现算「有效档」                                                                                                                                      | 读者散落在 `resolveActor`、`isDeliverable`、`/api/me/*`、`layout`；漏一处即免费发货；`getUser` 没有 `nowSec` |
| **B（选定）**  | `users.plan_until INTEGER`（NULL = 不到期）；引擎每轮在 `pruneSessions` 同一清理槽跑 `expirePlans`，把到期行写回 `plan='free'` 并记台账；`isDeliverable` 额外核对 `plan_until` 作双保险 | 多一次每轮的轻量扫描；`plan` 列始终是真相，既有读者零改动                                                    |

选 B。到期传播延迟等于告警循环的一轮（秒级）。`isDeliverable` 的双保险不是冗余：清理槽的异常被 `try/catch` 吞掉（`worker/embeddedEngine.ts:362-366`），扫描一旦失败，投递侧仍不会给到期用户发私聊。「不确定时不投递」是 2026-09-15 立的纪律。

到期**不吊销 key、不删订阅行**：与降级同一语义（`lib/tgTargets.ts:415-418`），复购即恢复。key 不吊销的理由与 2026-09-15「免费档限 key」相同：存量 key 可能在用，`keyLimit = 0` 已挡住新建。

### 5.3 授予台账：`plan_grants` + 唯一写入口 `grantPlan`

`setPlan` 退役。所有改 `plan` 的路径（admin 授予、到期扫描、将来的支付回调）都过 `grantPlan` / `expirePlans`，每次写一行 `plan_grants`：从哪档到哪档、到期时刻、备注（付款凭据）、动作（`grant` / `expire`）。续费**叠加**：同档未到期时从当前到期时刻续算，不吞掉剩余天数。`free` 永不带到期。

### 5.4 档位权益配置表：`plan_entitlements`

config 表键 `plan_entitlements`，形状照 `lib/cardSettings.ts`：逐字段校验、夹取区间、坏值回默认、写入记 `config_history`。

```ts
export type ViewerTier = "anon" | Plan; // anon | free | paid | dev
export interface Entitlement {
  keyLimit: number; // 可同时持有的有效 key 数;0 = 本档不发 key
  webhookLimit: number; // 端点数
  historyDays: number | null; // 策略中心仓位历史深度;null = 全量;0 = 数组为空
  budgetMultiplier: number; // 昂贵路由的按身份预算倍率(乘 perIp)
}
```

| tier   | keyLimit | webhookLimit | historyDays | budgetMultiplier |
| ------ | -------- | ------------ | ----------- | ---------------- |
| `anon` | 0        | 0            | 0           | 0.5              |
| `free` | 0        | 0            | 30          | 1                |
| `paid` | 5        | 5            | null        | 2                |
| `dev`  | 5        | 5            | null        | 2                |

夹取区间：`keyLimit` 与 `webhookLimit` 0 到 50；`historyDays` 0 到 3650 或 null；`budgetMultiplier` 0.1 到 10。

`free.keyLimit = 0` 保持 2026-09-15 的现状；批次 2 把它翻成 1 并加 `delayed` tier 逻辑。keyLimit 的出厂值在 free/paid/dev 三档上都与旧常量相等；webhookLimit 只在 paid/dev 两档与旧常量相等——旧代码是不分档位的一刀切 `MAX_ENDPOINTS = 5`，新表把 free 的端点上限设成 0，是相对那个一刀切 5 个的真实下降（用户可见效果见 §8 批次 1 行「降档后仍持有未吊销 key 的用户无法再注册新 webhook 端点」）；历史深度与预算倍率同样是本批有意引入的行为变化（2026-09-18 复核订正：早先这句话把 webhookLimit 也算进「与旧常量相等」，对 free 档不成立；2026-09-17 F5 那版订正针对的是「批次 1 不改行为，只把常量搬进配置」这句更早的措辞）。

**唯一读取入口** `entitlementFor(db, tier)`，同 `clampKindsForPlan` 的纪律：分散读取只要漏一处，整道闸就等于没有。

### 5.5 按身份限流：`apiGuard` 保持无 db，主体解析放 `lib/actorGuard.ts`

`lib/apiGuard.ts` 被大量路由引用且刻意无 db 依赖（`lib/actor.ts:8-10`）。所以：

- `guardExpensive` 加第六个可选参数 `subject?: { key: string; limit: number }`。给了主体就用 `${route}:${subject.key}` 与 `subject.limit` 替换 per-IP 层；不给则行为与今天逐字节相同。global 层不动。
- 新文件 `lib/actorGuard.ts` 的 `subjectFor(req, db, limits)`：匿名 → `ip:<ip>`，上限 `perIp × anon.budgetMultiplier`；用户 → `user:<id>`，上限 `perIp × 本档倍率`；admin → `admin`，上限无穷（global 仍计费）。
- 接入四条路由：钱包档案、自测、市场卡网页版、复盘时光机。每条只改一行。

副作用是正面的：NAT 后的多个免费用户不再挤同一个 IP 桶。

### 5.6 `/api/follow` 按 viewer 投影：历史深度

投影链在现有 `toPublicFollowStrategies`（档位白名单 + 参数剥离）之后追加一步 `applyHistoryDepth`：

- `historyDays === null` → 不动。
- `historyDays === 0` → 每档 `open: []`、`settled: []`。
- `historyDays = N` → `settled` 只留 `exit_ts >= now − N × 86400` 的行；`open` 保留（它是当前状态，不是历史）。

响应新增 `viewer: { tier, historyDays, depthLimited }`。`depthLimited = historyDays !== null`，页面据此让优势矩阵与仓位明细两块不渲染并给升级提示，而不是在半份数据上算出错误的统计。`display` 字段语义不变（仍是运营配置事实），`admin` 字段语义不变（全量回执，管理预览只认它）。响应头 `Vary` 从 `x-admin-token` 扩成 `x-admin-token, cookie`。

卡片与曲线零影响：它们读 `metrics`（含 `equityCurve`），不读数组。`StrategyFullMetrics` 的均滑点在数组为空时显示「—」，是既有的降级路径。

匿名的详情登录门保留，且从「转化点」变成真门：匿名此时确实没有数据。

### 5.7 通道（批次 2 摘要）

- 私有频道成员制自动化：升级时 bot 生成一次性邀请链接（`createChatInviteLink`，`member_limit = 1`），降级或到期时踢出；频道行仍是 `owner_user_id IS NULL` 的广播行，扇出恒为 1。
- 私聊放开日更三类（`pulse` / `scorecard` / `weekly`）：`DM_ENABLED_KINDS` 加三项；`large` 与 `consensus` 仍不进私聊。
- `free` 的 `delayed` key：`free.keyLimit = 1`，自助签发按档位决定 tier（`free → delayed`，其余 `realtime`）。

### 5.8 收款（批次 3 摘要）

Stars 订阅的回调与 USDC 手工路径都只做一件事：调 `grantPlan`。`/manage` 的「授予 30 / 90 / 365 天」按钮在批次 1 就有，手工收款从批次 1 起可运营。

---

## 6. 数据模型（全部进 `lib/db.ts`，`ALTER TABLE` + try/catch 吞 duplicate column）

```sql
ALTER TABLE users ADD COLUMN plan_until INTEGER;   -- NULL = 不到期(free 恒为 NULL;paid/dev 由授予决定)

CREATE TABLE IF NOT EXISTS plan_grants (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id INTEGER NOT NULL,          -- 命名沿用 2026-09-15 §3.3:不用裸 user_id
  action        TEXT NOT NULL,             -- 'grant' | 'expire'
  from_plan     TEXT NOT NULL,
  to_plan       TEXT NOT NULL,
  until_ts      INTEGER,                   -- 本次动作之后的到期时刻;NULL = 不到期
  note          TEXT,                      -- 付款凭据 / 备注,admin 手填;expire 行为 NULL
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plan_grants_owner ON plan_grants(owner_user_id, id);
```

config 表新增键：`plan_entitlements`（JSON，形状见 §5.4）。

**不加 FOREIGN KEY**：全库既有表均未使用，保持一致（2026-09-15 实施计划 Task 1.1 的理由）。

---

## 7. 安全边界（每条都要有对应测试）

| 边界                                | 风险                       | 处置                                                                                                |
| ----------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------- |
| `grantPlan` 只能由 admin 调         | 提权：自助授予             | 路由层 `requireAdmin`；`grantPlan` 是纯数据层，不自行鉴权（同 `createDevUser` 的分工）              |
| 到期扫描失败                        | 到期用户继续收私聊         | `isDeliverable` 核对 `plan_until` 作双保险；扫描异常打 `console.error` 且不影响告警主链路           |
| `free` 带到期                       | 语义污染                   | `grantPlan` 对 `free` 强制 `until = NULL`                                                           |
| 权益配置写坏                        | 免费档突然拿到全量         | 逐字段校验、夹取区间、坏 JSON 回默认；`anon` 与 `free` 的默认值是最小权限                           |
| `/api/follow` 投影漏档              | 深度受限的用户拿到全量数组 | `applyHistoryDepth` 是唯一裁剪入口；测试断言序列化后的字节里没有超出窗口的 `exit_ts`                |
| `/api/follow` 被缓存跨身份复用      | 匿名拿到付费用户的响应     | `Vary: x-admin-token, cookie`；路由本就 `force-dynamic`                                             |
| 限流主体伪造                        | 伪造 cookie 换新桶         | 主体只来自 `verifySession` 换出的 user id；伪造 cookie 换不出身份，落回 `ip:` 桶；global 层照旧兜底 |
| 管理令牌路径不得被用户 session 冒充 | 提权                       | 沿用 `resolveActor` 的顺序；session 永不产生 admin                                                  |
| 台账被改写                          | 对账失真                   | `plan_grants` 只 INSERT，无 UPDATE/DELETE 路径                                                      |

---

## 8. 分批实施与工程量

| 批次  | 内容                                                                                                           | 新增文件                                                                                                          | 改动文件                                                                                                                                                                                                                                                                                                  | 可独立上线                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | 基础设施：到期 + 台账 + 权益配置表 + 按身份限流 + `/api/follow` 历史深度投影 + `/manage` 授予与权益编辑 + 文档 | `lib/planEntitlements.ts` `lib/actorGuard.ts` `app/manage/entitlementsParity.test.ts` `worker/planExpiry.test.ts` | `lib/db.ts` `lib/users.ts` `lib/apiGuard.ts` `lib/followPublicView.ts` `worker/embeddedEngine.ts` `app/api/follow/route.ts` `app/api/me/keys/route.ts` `app/api/me/webhooks/route.ts` `app/api/admin/users/route.ts` `app/manage/UsersSection.tsx` `app/follow/page.tsx` `app/me/*` 四条昂贵路由 `docs/*` | ✅ 四处用户可见变化，不是零变化（2026-09-17 最终评审 F5 订正：早先漏计第四处）：匿名访客的优势矩阵与仓位明细不再渲染（历史深度裁到 0 天）；免费档仅留最近 30 天历史，超出部分让这两块不渲染、改给升级提示；降档后仍持有未吊销 key 的用户无法再注册新 webhook 端点（已有端点不受影响）；匿名访客在钱包档案、自测、市场卡网页版、复盘时光机这四条路由上的预算减半（`anon.budgetMultiplier` 出厂 0.5，等效旧行为是全员 1 倍——以 `wallet-profile` 桶为例，`perIp: 120`、`cost: 3` 时匿名从每分钟 40 次钱包档案查询降到 20 次） |
| 2     | 通道：私有频道成员制自动化、私聊放开日更三类、`free` 的 `delayed` key                                          | `lib/channelMembership.ts`                                                                                        | `lib/freePlanKinds.ts` `lib/botCommands.ts` `app/api/me/keys/route.ts` `lib/planEntitlements.ts`（默认值）                                                                                                                                                                                                | ✅                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 3     | 收款：Stars 订阅回调 → `grantPlan`；USDC 手工路径文案                                                          | `app/api/billing/telegram/route.ts`                                                                               | `lib/botCommands.ts` `app/me/*`                                                                                                                                                                                                                                                                           | ✅                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 4     | 商用档（触发式）：按 key 深度卡预算桶、订户用量计量、CSV 导出                                                  | `lib/keyUsage.ts`                                                                                                 | `lib/cardBudget.ts` `app/api/market-card/*` `lib/apiKeys.ts`                                                                                                                                                                                                                                              | 第一个专业买家出现再启动                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 5     | 文案：`/guide` 档位条目、`/me` 升级页、打赏地址、CHANGELOG                                                     | —                                                                                                                 | `app/guide.ts` `app/me/MeView.tsx` `lib/i18n/dict/*`                                                                                                                                                                                                                                                      | ✅                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

批次 1 的工程量下限：真正从零写的只有两个小模块（权益配置、主体解析）；其余是给现有函数加一个参数（`guardExpensive` 的主体、`isDeliverable` 的时间）、给现有投影链加一步、给现有路由换一个数据源。

---

## 9. 测试策略

沿用项目纪律：vitest + `openDb(":memory:")` + TDD。新增测试文件与被测模块同目录同名。

| 编号 | 主题                   | 必须覆盖的断言                                                                                                                                                         |
| ---- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1   | 建表与列               | `users.plan_until` 存在且默认 NULL；`plan_grants` 表与索引存在；重复 `openDb` 幂等                                                                                     |
| M2   | `grantPlan`            | 写 `plan` 与 `plan_until`；同档未到期续费从原到期时刻叠加；换档从 now 起算；`free` 强制 NULL；每次写一行台账；未知 id 返 not_found 且不写台账                          |
| M3   | `expirePlans`          | 到期行降为 `free` 且 `plan_until` 清空；写 `expire` 台账行带原到期时刻；未到期与不到期行不动；二次执行返回空（幂等）                                                   |
| M4   | `isDeliverable` 双保险 | 到期但扫描未跑的 `paid` 返 false；`plan_until` 为 NULL 的 `paid`/`dev` 返 true；`suspended` 一律 false                                                                 |
| M5   | 权益配置               | 默认值等于 §5.4 表；坏 JSON 回默认；单字段坏值只回退该字段；夹取区间生效；`historyDays: null` 能存能读；写入记 `config_history` 且值未变不重复记                       |
| M6   | 按身份限流             | 匿名主体键为 `ip:`、上限为 perIp × 0.5 向下取整且至少 1；用户主体键为 `user:<id>`；admin 上限无穷；不传主体时 `guardExpensive` 行为不变；global 层在主体放行时仍被计费 |
| M7   | `/api/follow` 历史深度 | `null` 不动；`0` 两数组皆空；`N` 天只留窗口内 `exit_ts` 且 `open` 不动；序列化后没有窗口外的 `exit_ts`；`depthLimited` 语义；admin 走全量                              |
| M8   | 自助配额               | `keyLimit = 0` 的档领 key 返 403；达到上限返 409；`webhookLimit` 同理；改配置后无需重启即生效                                                                          |
| M9   | 运营页同步守卫         | `UsersSection.tsx` 源码含全部四个 tier 的权益行；含 `grant` 动作；到期扫描调用出现在 `embeddedEngine.ts`                                                               |
| M10  | 提权红线回归           | `upsertUserByTgChat` 仍只产出 `free` 且不碰 `plan_until`；session 永不产生 admin（既有 T7/T9 不得变红）                                                                |

收尾统一：`npm run typecheck` + `npm test` 全绿 + `npm run build:webpack`（Turbopack 抓不到非法路由导出）。

---

## 10. 已定决策记录（2026-09-17 确认）

| #   | 议题                 | 结论                                                                                      |
| --- | -------------------- | ----------------------------------------------------------------------------------------- |
| 1   | 首版形态             | 按资源画像划线的三档方案（free / paid 个人 / dev 商用），商用档触发式启动                 |
| 2   | plan 枚举            | 不新增；权益进配置表                                                                      |
| 3   | 免费档 `delayed` key | 恢复，1 把，批次 2 落地（反转 2026-09-15）                                                |
| 4   | 策略中心分级方式     | 历史深度（匿名 0 / 免费 30 天 / 付费全量），不按模块开关剥数据                            |
| 5   | 到期机制             | `plan_until` + 引擎清理槽扫描写回 `free` + `isDeliverable` 双保险；不吊销 key、不删订阅行 |
| 6   | 收款                 | Stars 订阅或 USDC 手工，`/manage` 一键授予；Whop 自动化 >20 订户再上                      |
| 7   | 价格锚点             | 个人档每月 9 美元或每年 79 美元；商用档每月 49 美元起；待 design partners 验证            |
| 8   | 执行层归因           | 不进本设计，独立裁决                                                                      |

---

## 11. 明确排除的范围（YAGNI）

- ❌ 用户自定义阈值/策略参数（C 档）—— 与全局校准冲突，2026-09-15 已排除。
- ❌ 订户用量计量与按用量计费 —— 批次 4 商用档才需要。
- ❌ 支付网关 SDK（Stripe 等）—— 2026-08-13 方案 C 已否决；Stars 与 USDC 不需要。
- ❌ 多档并存的 pro 枚举 —— 权益表已覆盖。
- ❌ 邮件、发票、退款自动化 —— 单人运营，手工。
- ❌ DRM / 防转发 —— 延迟差与存证是防线。
