# 订阅者用户体系（User System）— 设计与工程量分析

> 状态：2026-09-15 设计稿，待批准后实施。
> 需求：在现有架构上加用户体系，让外部订阅者能自助注册、自选订阅粒度、绑定投递通道。
> 已定档（2026-09-15 脑暴确认）：
>
> - **档位 = B 档「订阅者体系」**：用户能选收哪些信号、绑自己的通道、拿自己的 key；
>   **不能**改阈值/策略参数（那是 C 档，与全局阈值校准冲突，本期明确排除）。
> - **认证 = Telegram 登录**（零密码、零邮件服务）。
> - **投递 = 混合形态**：免费用户进公开频道（扇出成本恒为 1），付费用户走私聊。
> - **首版规模 = 几十人内测** → 投递并发化本期不做，留作批次 5 的触发式改造。

---

## 1. 现状盘点：三套"准身份"，无一是用户

代码实证（2026-09-15 全仓调研，main = `28d6784`）：

| 机制                | 位置                                  | 语义                              | 粒度           | 有 owner？           |
| ------------------- | ------------------------------------- | --------------------------------- | -------------- | -------------------- |
| `ADMIN_TOKEN`       | `lib/apiGuard.ts:48 checkWriteAccess` | 部署级二元开关（能写 / 不能写）   | **全局单例**   | ❌ 无身份概念        |
| `api_keys`          | `lib/apiKeys.ts:23 issueApiKey`       | 对外消费者 + `tier` + `bus_types` | 每 key         | ❌ 但形状已预留      |
| `webhook_endpoints` | `lib/webhookDelivery.ts:451`          | 回调端点                          | 每 key 下 N 个 | ✅ `api_key_id` 外键 |
| `tg_targets`        | `lib/tgTargets.ts:178 listTargets`    | TG 投递目标                       | 运营者手工配   | ❌ 全量扫描          |
| `x_accounts`        | `lib/xAccounts.ts`                    | 项目自己的发推身份                | 每 X 账号      | —（不是本站用户）    |

全仓 grep 确认的缺失面：

- **零会话机制**：全站唯一 `import "next/headers"` 的文件是 `app/layout.tsx`（读语言偏好）。
  无 cookie 签发、无 session 表、无中间件。
- **37 张表零 `user_id`**（`x_accounts.user_id` 是 X 平台的 uid，见 §3.3 命名陷阱）。
- 数据库 = 单一 SQLite 文件 + WAL（`lib/db.ts:3 openDb`），建表是
  `CREATE TABLE IF NOT EXISTS` 幂等 + `ALTER TABLE` try/catch —— **无 migration 框架，也不需要引入**。

### 1.0 为什么是现在

`docs/plans/2026-08-13-external-signal-system-implementation.md` 的 Architecture 段原文：

> 多租户 = 轻量 `api_keys` 表（sha256 存储、tier 分层），**不建用户体系**。

`api_keys` 的 `tier`（`realtime`/`delayed`）与 `bus_types`（权限范围）本就是按「将来有 owner」
的形状设计的。本期不是从零加身份，是把当时刻意推迟的那一笔补上。

### 1.1 可直接复用的资产（决定了工程量下限）

这是本设计最重要的一节 —— B 档的大部分能力**代码里已经有了**，本期是接线而非建造。

| 资产                                                         | 位置                                             | 复用方式                                     |
| ------------------------------------------------------------ | ------------------------------------------------ | -------------------------------------------- |
| TG 消息接收（getUpdates polling + offset 持久化 + 预算控制） | `lib/botCommands.ts:197 runBotCycle`             | `/start` 已被正则匹配，绑定码只需加一个分支  |
| 订阅粒度模型（八类 + label/hint 元数据）                     | `lib/tgTargets.ts:29 TgKind` / `:56 TG_KINDS`    | **零设计**，用户订阅页直接渲染 `TG_KINDS`    |
| 免费/付费分层语义                                            | `lib/tgTargets.ts:314 delay_min` + `:334` 注释   | 「免费层靠延迟而非阉割字段」已成立，直接继承 |
| 投递幂等范式（claim-then-send + 跨进程抢占锁）               | `lib/signalDelivery.ts:16` 头注                  | 私聊通道 = 新增一个 `DeliveryChannel` 适配器 |
| 投递限速与配额（`SEND_GAP_MS` / `MAX_SENDS_PER_CYCLE`）      | `lib/signalDelivery.ts:35-37`                    | 批次 5 并发化时的现成骨架                    |
| 投递健壮性（失败隔离、部分成功不抛、熔断计数）               | `lib/tgTargets.ts:416 makeKindSender`            | 加 owner 过滤后全部免费继承                  |
| 常量时间 token 比较                                          | `lib/apiGuard.ts:35 tokenMatches`                | session token 校验直接用                     |
| key 的 sha256 存储 + 吊销                                    | `lib/apiKeys.ts:23/154`                          | session 与 link code 照抄同一形状            |
| webhook 多租户投递                                           | `lib/webhookDelivery.ts:451`（已 JOIN api_keys） | `api_keys` 一旦有 owner，这条线**零改动**    |
| 写入守卫的返回类型                                           | `lib/apiGuard.ts:43 WriteAccess`                 | 见 §2.4，纯增量扩展成携带 actor              |

### 1.2 部署硬约束（决定了架构选型）

前 5 条继承 `2026-08-13-external-signal-system-design.md` §1.2，仍然成立：

1. **单容器单进程 + SQLite WAL**：常驻逻辑必须做成 `startAlertEngine()` 里的循环，
   不能新 container / 新进程（`instrumentation.ts` + `docker-compose.yml`）。
2. 限流是进程内 Map（`lib/apiGuard.ts`），重启清零 —— **配额/计费只能建在 SQLite 表上**。
3. **一个 bot token 只能有一个 `getUpdates` 消费者（409 冲突）**。
4. server bundle 内 Node 内置模块用裸名（`crypto` 而非 `node:crypto`，`next.config.mjs` 约定）。
5. compose 只暴露一个端口，新接口一律走 Next 路由。

本期新增两条：

6. **约束 3 直接决定 TG 登录的实现方式**：登录码的**签发**必须挂进现有
   `runBotCycle` 的 `/start|/login` 分支（§4.1 反向流程）。**不允许**新建第二个 bot
   消费者，也不允许改用 webhook 模式（会与现有 polling 互斥）。
7. **Telegram 私聊扇出是 O(N) 且共享单 bot 配额**。现网 `SEND_GAP_MS = 3200`
   ≈ 19 条/分钟；Telegram 单 bot 硬上限约 30 条/秒。混合形态（§2.3）就是为绕开这条约束而选的。

### 1.3 ⚠️ 地雷：`resolveTargets` 的 env 回退语义在多租户下反转

**这是本期最高风险项，必须在批次 2 拆除。**

`lib/tgTargets.ts:303 resolveTargets` 现有语义：

```
库里有启用行  → 完全用库里的，不叠加（防同一条消息推两遍）
库里零行      → 回退 env 的 tg_public / tg_paid 两条通道
全部被暂停    → 返回 []（运营者明确意图，不被"善意"覆盖）
```

在单租户下这是正确且经过深思的（函数头注释写明了「env 向后兼容是生产安全线」）。
但在订阅者体系下语义**反转成事故**：

> 第一个用户注册并插入 `tg_targets` 后，`rows.length > 0` 立即成立，
> `hasAnyRow` 分支返回 `[]` —— **现网 `tg_public` 与 `tg_paid` 两条频道当场静默停推**。

它不报错、不触发任何现有测试失败、监控也看不出来（心跳照常，只是没有消息）。
处置方案见 §2.2 方案 C。

---

## 2. 架构决策

### 2.1 方案对比

| 方案          | 做法                                                                                                                                 | 代价                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| A             | `tg_targets` 加 `owner_user_id`，保留 env 回退，改成「用户行不计入 `rows.length` 判断」                                              | 省一次迁移，但 §1.3 的反转语义永久留在代码里，条件判断从 2 分支变 4 分支，下一个人照样踩                     |
| **C（选定）** | `tg_targets` 加 `owner_user_id`；**同时把 env 那两条通道迁移成真实 DB 行**（`owner_user_id IS NULL`），然后**删掉整个 env 回退分支** | 多一次性迁移，但地雷从根上拆除；`resolveTargets` 从「二选一 + 三种边界」退化成一句普通查询，**净减约 50 行** |
| B             | 新建 `user_subscriptions` 表 + 独立投递路径                                                                                          | 隔离最干净，但熔断/延迟/失败隔离/幂等去重要**全部重写一遍**，两套逻辑必然漂移。违反「复用现有为荣」          |

**选定方案 C。** 核心理由：它让 `resolveTargets` 变**短**而不是变长 —— env 回退连同它的
三种边界情况一起消失，换来一个 `WHERE paused != 1` 的普通查询。用户体系顺手还了一笔技术债。

迁移的安全性由「幂等 seed + 迁移后断言」保证，细节见批次 2 的 Task 2.1。

### 2.2 投递形态：免费进频道，付费走私聊

| 层级 | 通道                         | 扇出成本   | 延迟               | 个性化           |
| ---- | ---------------------------- | ---------- | ------------------ | ---------------- |
| 免费 | 公开频道（现网 `tg_public`） | **恒为 1** | `PUBLIC_DELAY_MIN` | 无（全员同一份） |
| 付费 | 私聊（每用户一个 chat）      | O(N)       | 0                  | 有（自选 kinds） |

免费层的实现代价**接近于零**：现网 `tg_public` 已是公开频道，免费用户拿到的就是一条
`t.me/<channel>` 链接，无需任何投递改造。付费层才需要 per-user 的 `tg_targets` 行。

这个分层不是新发明 —— `lib/tgTargets.ts:334` 的注释「免费层靠延迟而非阉割字段」
和 `lib/signalDelivery.ts:41 minEmitAgeSec` 早已把它实现了，本期只是把「两个固定频道」
推广成「频道 + N 个私聊」。

### 2.3 首版不做投递并发化的依据

几十人内测 + 混合形态 ⇒ 私聊目标数 = 付费用户数，预期个位数到十几。
现有串行扇出（`lib/tgTargets.ts:421` 的 `for...await`）在这个量级下完全够用。

**触发批次 5 的明确条件**（任一满足即启动）：

- 付费私聊目标数 > 30，或
- 单条告警的扇出耗时 > 30 秒（可由 `cycle_metrics` 观测），或
- 出现 Telegram 429 `retry_after`。

批次 5 的做法已经确定：把 `makeKindSender` 收敛到 `lib/signalDelivery.ts` 的
`DeliveryChannel` 范式，而**不是**新建队列表 —— 那套队列（claim-then-send + 限速 + 每轮配额

- 顺延不丢失）已经在跑，只是目前只服务 `strategy` 一类。

### 2.4 身份注入：扩展 `WriteAccess` 而非替换

`lib/apiGuard.ts:43` 现有类型：

```ts
export type WriteAccess =
  { ok: true } | { ok: false; status: 401 | 403; error: string };
```

全仓 39 个调用点（15 个文件）中，绝大多数只判断 `.ok`。本期扩展为：

```ts
export type Actor =
  | { kind: "admin" } // ADMIN_TOKEN 持有者
  | { kind: "user"; userId: number; plan: "free" | "paid" };

export type WriteAccess =
  { ok: true; actor: Actor } | { ok: false; status: 401 | 403; error: string };
```

**这是纯增量**：`{ ok: true }` → `{ ok: true, actor }` 不破坏任何 `if (!access.ok) return ...`
的既有写法。只有需要「记谁改的」或「限制只能改自己的」的路由才去读 `actor`。
39 个调用点中预计仅需修改 6 个（`app/api/admin/*` 里要区分 admin 与 self 的那些）。

---

## 3. 数据模型

### 3.1 新增三表（全部进 `lib/db.ts` 的 `db.exec()` 块）

```sql
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_chat_id    TEXT UNIQUE,                    -- 可空：dev 用户无 Telegram（见下）
  tg_username   TEXT,                           -- 可空：用户可能没设 @username
  label         TEXT,                           -- dev 用户的可读名（沿用原 key 的 label）
  plan          TEXT NOT NULL DEFAULT 'free',   -- 'free' | 'paid' | 'dev'
  status        TEXT NOT NULL DEFAULT 'active', -- 'active' | 'suspended'
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,   -- sha256(raw token)，照抄 api_keys 的存储纪律
  user_id    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS tg_link_codes (
  code        TEXT PRIMARY KEY,  -- 16 字符 base64url，由 bot 签发
  tg_chat_id  TEXT NOT NULL,     -- 签发时即已确定（见 §4.1 反向流程），永不为空
  tg_username TEXT,
  created_at  INTEGER NOT NULL,
  consumed_at INTEGER            -- 非空 = 已换出 session，不可重复使用
);
CREATE INDEX IF NOT EXISTS idx_link_codes_created ON tg_link_codes(created_at);
```

> `tg_link_codes.tg_chat_id NOT NULL` 是本设计的安全基石：code 在**签发那一刻**就已绑定到
> 确定的 Telegram 账号，不存在「已签发但未认领」的中间态 —— 会话固定攻击因而无处落脚（§4.1）。

#### 三种 plan 的语义

| plan   | 来源                    | 可自助注册 | 投递       | 典型用途                        |
| ------ | ----------------------- | ---------- | ---------- | ------------------------------- |
| `free` | TG 登录（唯一自助路径） | ✅         | 仅公开频道 | 普通订阅者                      |
| `paid` | admin 在 `/manage` 升级 | ❌         | 零延迟私聊 | 付费订阅者                      |
| `dev`  | admin 在 `/manage` 创建 | ❌         | 同 `paid`  | API 消费者（如 mm-mobile 后端） |

**`users.tg_chat_id` 必须可空**，因为 dev 用户由 admin 直接创建、通常没有 Telegram
（它存在的意义是持有 API key）。SQLite 的 `UNIQUE` 不约束 NULL，故多个 dev 用户
共存无碍；「必须有 chat_id」的约束**下沉到登录路径**（`upsertUserByTgChat` 才写该列），
不放在表结构上。

**提权红线**：TG 登录路径**永远只能产生 `plan='free'`**。`paid` / `dev` 只能由
持 `ADMIN_TOKEN` 的 `/manage` 写入（§5）。

### 3.2 现有表改造（`ALTER TABLE` + try/catch 吞 duplicate column，照抄 `lib/db.ts:60` 的既有写法）

```sql
ALTER TABLE tg_targets ADD COLUMN owner_user_id INTEGER;  -- NULL = 广播频道（见下）
ALTER TABLE tg_targets ADD COLUMN delivery_key  TEXT;     -- NULL = 按 `tg:${id}` 生成
ALTER TABLE api_keys   ADD COLUMN owner_user_id INTEGER;  -- 迁移后恒非空（见下）
CREATE INDEX IF NOT EXISTS idx_tg_targets_owner ON tg_targets(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_owner   ON api_keys(owner_user_id);
```

#### 两个 `owner_user_id` 的 NULL 语义**刻意不对称**

| 表           | NULL 的含义                          | 迁移后是否还有 NULL        |
| ------------ | ------------------------------------ | -------------------------- |
| `tg_targets` | **广播频道**（一对多，不属于任何人） | ✅ 有，且是正常状态        |
| `api_keys`   | —                                    | ❌ **无**，每个 key 必有主 |

这不是疏漏，是两者物理性质不同：频道是广播通道，个人凭证必须有主。

**`api_keys` 消除 NULL 是 `dev` 类型带来的直接收益。** 若保留「NULL = 运营者手工发的 key」
这一隐式语义，每处查询都得写 `WHERE owner_user_id IS NULL OR owner_user_id = ?`，
**漏写一处即是越权或漏查**。存量 key 迁到 dev 用户后，所有查询统一为
`WHERE owner_user_id = ?`，隐式语义与它带来的越权面一并消失。

迁移策略（批次 3）：**一个存量 key → 一个 dev 用户**，用 key 现有的 `label`
（如 `mm-mobile`）作为 `users.label`。保留按消费者粒度封禁/降级/看用量的能力 ——
合并成单个账号会让「封一个」变成「封一片」。

**`UNIQUE(bot_token, chat_id)` 刻意保留。** 用户行的 `bot_token` 存空串 `''`
（解析时回退官方 token，见 §4.3），于是该约束对用户行退化成 `UNIQUE(chat_id)` ——
正好保证「一个 Telegram 用户至多一个私聊订阅」，无需新增约束。

**`delivery_key` 为什么必须新增。** 现网两条 env 通道的 deliveryKey 是
`tg_public` / `tg_paid`，`lib/tgTargets.ts:350/372` 的注释明写「历史键不能改」；
而 DB 行的 key 规则是 `tg:${id}`。批次 2 把 env 通道迁成 DB 行时，
若不能显式保留旧 key，`signal_deliveries` 台账会**断代** ——
所有已投递过的信号会被判定为「未投递」而**重推一遍**。
该列即为此而设：迁移的两行写入历史 key，其余行留 NULL 走默认规则。

### 3.3 ⚠️ 命名陷阱：`user_id` 已被占用

`x_accounts.user_id`（`lib/db.ts:42`）是 **X/Twitter 平台的 uid**，与本站用户无关。
为避免读代码时误判，本期新增的外键一律命名 **`owner_user_id`**，绝不用裸 `user_id`。
`sessions.user_id` 是唯一例外（它在 `sessions` 表内无歧义），但引用处须写全
`sessions.user_id`。

### 3.4 容量估算

| 表                  | 几十人内测             | 若增长到 1000 付费用户                                                                           |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------------------------ |
| `users`             | < 100 行               | 1000 行，可忽略                                                                                  |
| `sessions`          | < 200 行（需过期清理） | 数千行，需过期清理循环                                                                           |
| `tg_link_codes`     | 需过期清理             | 同左                                                                                             |
| `signal_deliveries` | 现有量级 × 1.x         | **每信号 × 每私聊通道一行** —— 这是唯一会随用户数线性膨胀的表，批次 5 时须同步规划保留窗口与清理 |

`sessions` / `tg_link_codes` 的过期清理挂进现有的 `maybePruneSeen`（`lib/seen.ts`）同一节奏，
不新增循环。

---

## 4. 关键流程

### 4.1 注册 / 登录（**由 bot 签发 code 的反向流程**）

```
用户在 TG 里对 bot 发 /login
  （或在网页点「用 Telegram 登录」→ 跳深链 t.me/<bot>?start=login，
    Telegram 自动发出 `/start login`，等价于上一行）
  → runBotCycle 的 /start|/login 分支：chat_id 此刻已确定
  → issueLoginCode(db, chatId, username)  签发 code（16 字符 base64url，TTL 10 分钟）
  → bot 私聊回复一条链接：https://<site>/login?c=<code>
  → 用户点击 → GET /login?c=<code> 服务端消费：
       consumeLoginCode → upsertUserByTgChat → issueSession
       → Set-Cookie(httpOnly) → 302 重定向到 /me
```

#### 为什么是反向流程（这是安全设计的核心，不是实现细节）

先考虑被否决的正向流程（网页签发 code、用户拿去 TG）。它存在**会话固定攻击**：

1. 攻击者在网页签发 code `X`；
2. 把 `t.me/<bot>?start=X` 伪装成「点此领取信号」发给受害者；
3. 受害者点击 → bot 把**受害者的** chat_id 绑定到 code `X`；
4. 攻击者的浏览器轮询 link-status → **拿到受害者账号的 session**。

根因是正向流程存在「code 已签发但归属未定」的中间态，而归属由**任何点击者**填充。

反向流程从结构上消除它：code 由 bot 在**已知 chat_id 的上下文里**签发，
且只投递到该用户的私聊。攻击者无法获得受害者私聊中的 code。
反向的镜像风险（攻击者把**自己的** code 链接发给受害者）只会让受害者登录进
攻击者的账号 —— 是钓鱼展示面问题，**不造成受害者账号或数据泄露**，
且可由登录后页面显著展示 `@username` 让用户自查。

附带收益：**不再需要轮询**（`link-status` 端点与前端定时器一并消失），
实现更短，`tg_link_codes.tg_chat_id` 可以是 `NOT NULL`。

#### 与现有 bot 逻辑的兼容性

`lib/botCommands.ts:221` 的正则 `/^\/(start|help|card)\b/` 已匹配 `/start`，
`\b` 后的 payload 不影响判定。本期把 `login` 加入该正则。
现有「非命令文本按 conditionId 解析」的分支完全不受影响。

**部署硬约束 3 的体现**：整个流程没有引入第二个 `getUpdates` 消费者 ——
签发动作挂在既有 `runBotCycle` 里。

### 4.2 订阅管理

登录后的 `/me`（新页面）：

- 渲染 `TG_KINDS`（`lib/tgTargets.ts:56`）的复选框 —— **`ops` 一类对任何 plan 都不可见**（见 §5）。
- 免费用户：可勾选范围 = **免费层白名单**（下述配置项），默认为空
  → 页面展示公开频道链接 + 「升级可解锁零延迟私聊」，不写 `tg_targets`。
- 付费 / dev 用户：勾选后写入 `tg_targets`（`owner_user_id = 自己`，`bot_token = ''`，
  `chat_id = users.tg_chat_id`，`delay_min = 0`）。
- API key 自助领取/吊销（复用 `issueApiKey` / `revokeApiKey`，带上 `owner_user_id`）。

#### 免费层白名单（新配置项 `free_plan_kinds`）

免费层能自助订阅哪几类**是可配置的**，存 `config` 表（键 `free_plan_kinds`，
值为 `TgKinds` 的 JSON），由 `/manage` 维护。

**默认值 = 全部 false（免费层无任何可订阅项）。** 这沿用项目既有纪律
——「新能力一律默认关，运营者显式打开才推」（`lib/tgTargets.ts:44` 注释）——
并让免费层的开放程度成为一个可随时收回的运营杠杆，而非写死在代码里的产品承诺。

白名单只约束**免费**用户；`paid` / `dev` 不受其限制（仍受 `ops` 红线约束）。
写入端必须对免费用户的提交做白名单二次校验，不信任前端（§5）。

### 4.3 投递解析（`resolveTargets` 新语义）

迁移完成后（批次 2），函数体退化为：

```ts
export function resolveTargets(db: DB): ResolvedTarget[] {
  // 不再有 env 回退分支，不再有 hasAnyRow 判断
  return (db.prepare(SELECT_ACTIVE).all() as Row[])
    .filter((r) => r.paused !== 1)
    .filter(
      (r) => r.owner_user_id == null || isDeliverable(db, r.owner_user_id),
    )
    .map(toResolvedTarget); // bot_token === '' → 回退 OFFICIAL_BOT_TOKEN
}
```

`isDeliverable(db, userId)` = 用户 `status = 'active'` 且 **`plan !== 'free'`**
（即 `paid` 或 `dev`）。降级/封禁的用户**自动停推且无需删行**
（保留其订阅偏好，复购或解封即恢复）。

写成 `plan !== 'free'` 而非 `plan === 'paid' || plan === 'dev'` 是刻意的：
将来若再加付费档（如 `pro`），投递侧无需改动 —— 免费是唯一需要被排除的状态。

---

## 5. 安全边界（每条都要有对应测试）

| 边界                                    | 风险                                    | 处置                                                                                                                  |
| --------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ops` kind 绝不能给用户                 | 运维通知含自检细节、熔断状态、存证摘要  | `TG_KINDS` 渲染时过滤；写入端**再校验一次**（不信任前端）。**对 `dev` 同样封禁** —— dev 是 API 消费者，不是半个 admin |
| **`plan` 只能由 admin 写**              | 提权：自助升级为 paid/dev               | TG 登录路径硬编码 `plan='free'`；`setPlan`/`createDevUser` 只在 `Actor.kind === 'admin'` 下可调                       |
| 免费层白名单被绕过                      | 免费用户提交白名单外的 kind             | 写入端按 `free_plan_kinds` 对 `plan='free'` 的提交做交集裁剪，不报错、静默丢弃越界项（fail-closed）                   |
| session 不得每请求写                    | 每次页面浏览变成一次 WAL 写事务         | 只在登录时写；**刻意不抄** `verifyApiKey` 的 `last_used_at` 更新模式                                                  |
| 用户不得读写他人的 target / key         | 越权                                    | 所有 self 路由强制 `WHERE owner_user_id = ?`，不接受前端传入的 id                                                     |
| `bot_token` / webhook `secret` 绝不回显 | 凭据泄露                                | 沿用 `TgTargetRow`「刻意不含 bot_token」的既有纪律（`lib/tgTargets.ts:99`）                                           |
| 登录码爆破                              | 劫持他人登录                            | 16 字符高熵（`randomBytes(12)`）+ 10 分钟 TTL + 一次性 `consumed_at`；code 只投递到本人私聊                           |
| **会话固定攻击**                        | 诱导受害者认领攻击者的 code，登进其账号 | **由 §4.1 反向流程从结构上消除**（签发时 chat_id 已确定，无「归属未定」中间态）。这是选型理由，不是附加防护           |
| 登录码在私聊被转发                      | 他人拿 code 登入本账号                  | TTL 10 分钟 + 一次性；bot 回复文案明确「勿转发此链接」                                                                |
| bot 签发被刷                            | code 表膨胀                             | 按 chat_id 限流（同一 chat 每分钟至多 1 次），复用既有 `rateLimit` 形状                                               |
| 管理令牌路径不得被用户 session 冒充     | 提权                                    | `Actor.kind === 'admin'` 只能由 `ADMIN_TOKEN` 产生，**session 永不产生 admin**                                        |
| 用户注册打断现网推送                    | §1.3 地雷                               | 批次 2 的迁移 + 回归测试（见测试策略 T2）                                                                             |

---

## 6. 分批实施与工程量

| 批次  | 内容                                                            | 新增文件                                                                                                                 | 改动文件                                                          | 可独立上线                 |
| ----- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | -------------------------- |
| **1** | 身份底座：三张表 + TG 登录（反向流程）+ session                 | `lib/users.ts` `lib/sessions.ts` `lib/linkCodes.ts` `app/login/page.tsx` `app/me/page.tsx`（骨架） `app/api/auth/logout` | `lib/db.ts` `lib/botCommands.ts` `worker/embeddedEngine.ts`       | ✅（登录可用，无订阅功能） |
| **2** | 投递多租户 + **拆除 §1.3 地雷**                                 | `scripts/migrate-tg-env-targets.mjs`                                                                                     | `lib/db.ts` `lib/tgTargets.ts` `worker/embeddedEngine.ts`         | ✅                         |
| **3** | 订阅页 + API key 自助 + **存量 key 迁 dev** + 免费层白名单      | `lib/freePlanKinds.ts` `app/api/me/*` `scripts/migrate-keys-to-dev-users.mjs`                                            | `app/me/page.tsx` `lib/apiKeys.ts` `lib/apiGuard.ts`              | ✅                         |
| **4** | 运营视图：用户列表 / 封禁 / plan / **建 dev 用户** / 白名单配置 | `app/manage/UsersSection.tsx` `app/api/admin/users/route.ts`                                                             | `app/manage/page.tsx` `lib/adminOverview.ts` `docs/api-access.md` | ✅                         |
| **5** | 投递并发化（**触发式，非本期**）                                | —                                                                                                                        | `lib/tgTargets.ts` → 收敛到 `lib/signalDelivery.ts` 范式          | 见 §2.3 触发条件           |

**工程量下限的依据**：批次 2 的核心改动是**一个函数**（`resolveTargets`），
批次 3 的 key 逻辑是**给现有函数加一个参数**（`issueApiKey` 的 `owner_user_id`），
webhook 侧因 `webhook_endpoints.api_key_id` 已存在而**零改动**。真正从零写的只有批次 1。

---

## 7. 测试策略

沿用项目纪律：vitest + `openDb(":memory:")` + TDD（先写失败测试）。新增测试文件与
被测模块同目录同名（`lib/users.test.ts` 等）。

| 编号 | 主题                     | 必须覆盖的断言                                                                                                                                                 |
| ---- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1   | 登录码生命周期           | bot 签发→消费换 session 全链路；过期码拒绝；已 `consumed_at` 的码二次消费拒绝；未知 code 拒绝；同一 chat 重复 `/login` 使旧码失效                              |
| T2   | **地雷回归（最高优先）** | 迁移后 `tg_targets` 含两条 `owner_user_id IS NULL` 的行；**插入一个用户 target 后，原两条频道仍在 `resolveTargets` 结果中**；env 变量被删除后结果不变          |
| T3   | 投递 owner 过滤          | `plan='free'` 的用户行不出现在结果中；`paid` 与 **`dev` 都出现**；`status='suspended'` 一律排除；降级后行仍在库（偏好保留）                                    |
| T4   | 越权                     | 用户 A 的 session 读/改 B 的 target 与 key 一律 403；前端传入 `owner_user_id` 被忽略                                                                           |
| T5   | `ops` 隔离               | 用户订阅页不含 `ops`；即便请求体里带 `ops: true`，落库后仍为 false；**`dev` 亦然**                                                                             |
| T9   | `plan` 提权红线          | TG 登录路径产出的用户恒为 `plan='free'`（即便库里已有同 chat_id 的 paid 行，二次登录也不得降/升级）；`setPlan` / `createDevUser` 在非 admin actor 下拒绝       |
| T10  | 免费层白名单             | `free_plan_kinds` 默认全 false → 免费用户可勾选项为空；配置打开 `large` 后仅 `large` 可勾；免费用户提交白名单外的 kind 被静默裁剪；`paid`/`dev` 不受白名单约束 |
| T11  | 存量 key 迁移            | 每个存量 key 迁出一个 dev 用户且 `users.label` = 原 key label；迁移后 `api_keys.owner_user_id` **无 NULL**；重复执行迁移无副作用（幂等）                       |
| T6   | session 语义             | 校验命中**不产生写事务**（以 `db.prepare` 调用计数或 spy 断言）；过期 session 拒绝；清理循环删除过期行                                                         |
| T7   | `WriteAccess` 向后兼容   | 39 个调用点的既有 `if (!access.ok)` 行为不变；admin 路径 `actor.kind === 'admin'`；session 永不产生 admin                                                      |
| T8   | bot 兼容性               | `/login` 与 `/start login` 均签发登录码；裸 `/start` 仍回 help；`/help`、`/card` 不变；conditionId 文本解析分支不受影响                                        |

收尾统一：`npm run test` 全绿 + `npm run build:webpack`
（Turbopack 抓不到非法路由导出，见 `whalewatch-ci-checks` 惯例）。

---

## 8. 已定决策记录（2026-09-15 确认）

| #   | 议题             | 结论                                                                                                                            |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 免费层订阅哪几类 | **可配置**（`config.free_plan_kinds`，`/manage` 维护），**默认全部关闭** —— 免费层初始无任何自助可订阅项，只给公开频道链接      |
| 2   | `plan` 如何变更  | **仅 `/manage` 手工切换**，本期不接支付                                                                                         |
| 3   | 存量 `api_keys`  | **新增 `dev` plan**；**一个存量 key → 一个 dev 用户**（用原 label 命名），由 admin 创建；迁移后 `api_keys.owner_user_id` 恒非空 |
| 4   | `dev` 的投递权限 | **等同 `paid`**（零延迟私聊、全部 kinds），但 **`ops` 仍封禁**，且**不可自助注册**                                              |

决策 3 的额外收益见 §3.2：它消除了 `api_keys.owner_user_id` 的 NULL 隐式语义，
把所有查询统一成 `WHERE owner_user_id = ?`。

---

## 9. 明确排除的范围（YAGNI）

- ❌ 用户自定义阈值/策略参数（C 档）—— 与「重推所有阈值」的全局校准直接冲突。
- ❌ 支付/订阅计费 —— 独立议题。
- ❌ 邮箱/密码/找回流程 —— Telegram 登录已覆盖。
- ❌ 多设备 session 管理界面 —— 内测期不需要。
- ❌ 投递并发化 —— 见 §2.3 触发条件，非本期。
