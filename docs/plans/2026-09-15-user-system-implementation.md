# 订阅者用户体系 · 批次 1-4 实施计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 让外部订阅者能用 Telegram 一键登录、自选订阅粒度、绑定自己的投递通道与 API key；
同时拆除 `resolveTargets` 在多租户下会静默打断现网推送的语义地雷。

**Architecture:** 设计已批：`docs/plans/2026-09-15-user-system-design.md`（方案 C
「tg_targets 加 owner + env 通道迁移成真实行 + 删除回退分支」）。身份与投递解耦：
`users` 只记身份事实，`tg_targets.owner_user_id` 决定扇出对象，投递管线（claim-then-send、
熔断、失败隔离）**全部复用现有实现**。免费层走公开频道（扇出成本恒为 1），
付费层走私聊；首版几十人内测，**不做投递并发化**。

**Tech Stack:** TypeScript · better-sqlite3（唯一存储，零新组件、零 migration 框架）·
vitest（TDD，`openDb(":memory:")`）· 复用 `lib/apiGuard.ts`(tokenMatches) /
`lib/apiKeys.ts`(sha256 存储范式) / `lib/botCommands.ts`(runBotCycle) /
`lib/tgTargets.ts`(TG_KINDS、makeKindSender) / `lib/i18n`。

---

## 纪律（每个任务都适用）

- **TDD**：先写失败测试 → 实现 → 全绿。跑法 `npx vitest run lib/<file>.test.ts`，
  收尾 `npm run test`。
- **构建自查用 webpack**：`npm run build:webpack`。Turbopack 抓不到非法路由导出。
- **Node 内置模块用裸名**（`crypto` 而非 `node:crypto`，`next.config.mjs` 约定）。
- **i18n**：新页面**所有**用户可见文案必须过 `t("中文原文")`（以中文为 key，
  模板用 `t("{n} 个", { n })`）。漏包的文案在英文界面会裸露中文。
- **同步 `/manage`**：任何新增的运营能力（封禁、改 plan、看用户列表）没有进
  `/manage` 就不算完成 —— 否则新能力不可达。
- **同步 `docs/api-access.md` 三处**：新增对外端点必须改**端点总览表**、
  **可靠性承诺表**、**§16 变更记录**。只改正文会漏前两处。
- **fail-closed**：未配置 / 未登录 / 越权 → 静默关闭该出口，绝不降级放行。
- **凭据不回显**：`bot_token`、webhook `secret`、session 原文、API key 原文
  一律不进任何响应体（沿用 `lib/tgTargets.ts:99 TgTargetRow` 的既有纪律）。
- 每批次一个 commit（`feat: 用户体系批次N —— …`）。

**worktree 注意**：测试走 `node node_modules/vitest/vitest.mjs`；
`better-sqlite3` binding 需对齐本机默认 node，否则整批 `ERR_DLOPEN_FAILED`。
验证「无令牌剥字段」类行为必须带 `PUBLIC_READONLY=1`，否则本地恒走 admin 分支。

---

## 批次 1 · 身份底座

目标：能用 Telegram 登录并拿到 session。**不含**任何订阅功能，可独立上线。

### Task 1.1 三张表

- Modify: `lib/db.ts`（`db.exec()` 块尾部追加）
- Test: `lib/users.test.ts`（新）先断言三表存在、`users.tg_chat_id` UNIQUE 生效、
  `sessions` 两个索引存在

DDL 见设计 §3.1，原样照抄。**不要**加 `FOREIGN KEY` 约束 —— 全库现有表均未使用，
保持一致（SQLite 默认不强制外键，加了反而造成"有些表强制有些不强制"的错觉）。

### Task 1.2 `lib/linkCodes.ts` —— 登录码生命周期

- Create: `lib/linkCodes.ts`
- Test: `lib/linkCodes.test.ts`

> **方向很要紧**：code 由 **bot 签发**（此刻 chat_id 已确定），网页只负责消费。
> 反过来做会引入会话固定攻击 —— 理由见设计 §4.1，不要"优化"回去。

```ts
export const LOGIN_CODE_TTL_SEC = 600;

/** bot 侧：/login 或 /start login 收到时签发。同一 chat 的旧码即刻作废。 */
export function issueLoginCode(
  db: DB,
  tg: { chatId: string; username?: string },
  nowSec: number,
): string; // 16 字符 base64url

/** 网页侧：GET /login?c=<code> 一次性消费。 */
export function consumeLoginCode(
  db: DB,
  code: string,
  nowSec: number,
):
  | { ok: true; chatId: string; username: string | null }
  | { ok: false; reason: "unknown" | "expired" | "consumed" };

export function pruneLoginCodes(db: DB, nowSec: number): number;
```

测试（T1）：签发→消费换 session 全链路；过期码拒（`reason:"expired"`）；
已消费的码二次消费拒（`reason:"consumed"`）；未知 code 拒（`reason:"unknown"`）；
**同一 chat 第二次 `issueLoginCode` 使第一个码失效**（防私聊里堆积多个可用码）；
`pruneLoginCodes` 只删过期行。

熵与存储：`crypto.randomBytes(12).toString("base64url")`（裸名 import，见纪律）。
code **明文存库** —— 与 `api_keys` 的 sha256 纪律不同，理由：它是 10 分钟一次性凭证，
且消费端需按明文主键查找；明文存储换来的是更简单的消费路径，风险由 TTL 与一次性兜住。

### Task 1.3 `lib/users.ts` —— 用户事实

- Create: `lib/users.ts`
- Test: `lib/users.test.ts`（承 Task 1.1）

```ts
export type Plan = "free" | "paid" | "dev";
export type UserStatus = "active" | "suspended";
export interface UserRow {
  id: number;
  tgChatId: string | null; // dev 用户无 Telegram
  tgUsername: string | null;
  label: string | null; // dev 用户的可读名
  plan: Plan;
  status: UserStatus;
  createdAt: number;
  lastLoginAt: number | null;
}

/** 登录即注册。⚠️ 永远只产出 plan='free'，且二次登录不得改动既有 plan/status。 */
export function upsertUserByTgChat(db, tg, nowSec): UserRow;

/** 仅 admin 可调（调用方须已校验 Actor.kind === 'admin'）。 */
export function createDevUser(db, label: string, nowSec): UserRow;

export function getUser(db, id): UserRow | null;
export function listUsers(db): UserRow[]; // /manage 用
export function setPlan(db, id, plan): boolean; // 仅 admin
export function setStatus(db, id, status): boolean; // 仅 admin
export function isDeliverable(db, id): boolean; // status=active && plan !== 'free'
```

测试（含 T9）：首次 upsert 建行且 `plan='free'`；二次 upsert 更新 `last_login_at`
与 `tg_username` 但**不重置** plan/status；**已是 `paid` 的用户再次 TG 登录不被降级，
已是 `free` 的用户再次登录也不被提升**；`createDevUser` 产出 `plan='dev'`、
`tg_chat_id IS NULL`、`label` 已设；多个 dev 用户共存（验证 `UNIQUE` 不约束 NULL）；
`isDeliverable` 对 free/paid/dev × active/suspended 六种组合的真值表。

### Task 1.4 `lib/sessions.ts` —— 会话

- Create: `lib/sessions.ts`
- Test: `lib/sessions.test.ts`

```ts
export const SESSION_TTL_SEC = 30 * 86_400;
export const SESSION_COOKIE = "ww_session";
export function issueSession(db, userId, nowSec): string; // 返回原文，只此一次
export function verifySession(db, raw, nowSec): UserRow | null; // ⚠️ 只读，不写
export function revokeSession(db, raw): void;
export function pruneSessions(db, nowSec): number;
```

存储照抄 `lib/apiKeys.ts`：sha256(raw) 入库，比较走 `tokenMatches`
（`lib/apiGuard.ts:35`）。

**测试 T6 是本任务的重点**：断言 `verifySession` 命中时**不产生任何写事务**
（以 spy 包住 `db.prepare` 统计 `INSERT|UPDATE|DELETE`，断言为 0）。
这条纪律刻意区别于 `verifyApiKey` 的 `last_used_at` 更新 —— session 是每请求校验，
每次写会把页面浏览变成 WAL 写。注释里写明这个 why。

### Task 1.5 `runBotCycle` 的 `/login` 签发分支

- Modify: `lib/botCommands.ts`（正则 + `isCommand` 分支内）、`BOT_HELP_HTML`
- Test: `lib/botCommands.test.ts`（补用例）

正则从 `/^\/(start|help|card)\b/` 扩为 `/^\/(start|login|help|card)\b/`。
分支逻辑：

| 输入              | 行为                                                          |
| ----------------- | ------------------------------------------------------------- |
| `/login`          | `issueLoginCode(chatId)` → 回 `https://<site>/login?c=<code>` |
| `/start login`    | 同上（网页深链入口，Telegram 自动发出这条）                   |
| `/start`（裸）    | 维持现有 `BOT_HELP_HTML` 不变                                 |
| `/help` / `/card` | 完全不变                                                      |

回复文案须含：有效期 10 分钟、**「请勿转发此链接」**（设计 §5）。
站点 URL 取自既有 `deps.publicUrl`（`runBotCycle` 已有此依赖，无需新增 env）。

测试 T8：`/login` 与 `/start login` 均签发并回链接；裸 `/start` 仍回 help；
`/help`、`/card` 行为不变；**非命令文本的 conditionId 解析分支不受影响**（回归断言）。

失败隔离：`issueLoginCode` 抛错只 warn + 回通用失败文案，
**绝不让 offset 停止推进**（否则 bot 卡死重放该条消息）。

### Task 1.6 登录消费与登出路由

- Create: `app/api/auth/login/route.ts`（GET，消费 code + 置 cookie + 302 到 `/me`）
- Create: `app/api/auth/logout/route.ts`（POST，清 cookie + `revokeSession`）
- Test: `lib/linkCodes.test.ts` / `lib/sessions.test.ts` 覆盖纯逻辑

**没有 `/api/auth/link` 与 `link-status`** —— 反向流程下网页不签发 code、无需轮询。

> **实现修正（2026-09-15，落地时发现）**：原计划让 `GET /login?c=<code>` 这个
> Server Component 直接消费并置 cookie。**Next App Router 不允许 Server Component
> 写 cookie**（只有 Route Handler / Server Action / Proxy 能写），照原计划会运行时抛错。
> 故消费改为独立的 `GET /api/auth/login?c=<code>`，bot 发出的链接相应指向它。

Cookie 置位规则：`ww_session=…; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`，
`Secure` **仅在 `isPublicDeployment()` 为真时添加**（否则本地 http 下浏览器丢弃 cookie）。

失败一律 302 回 `/login?e=<reason>`，四种：`missing` / `unknown` / `expired` / `consumed`。
URL 里不回带任何 code。

**同步 `docs/api-access.md` 三处**（两个端点都是新公开端点）。

### Task 1.7 登录入口页

- Create: `app/login/page.tsx`（Client Component）
- Test: 无单测（消费逻辑已由 T1 覆盖）；由批次收尾的 `build:webpack` 兜底

**这一页只负责把人送去 Telegram**，不签发也不消费任何码（见 Task 1.6 的实现修正）：
渲染「用 Telegram 登录」按钮指向深链 `https://t.me/<BOT_USERNAME>?start=login`，
外加兜底提示「也可直接在 Telegram 里对 bot 发送 `/login`」与「勿转发链接」警示。
`?e=<reason>` 存在时在顶部渲染对应的人话（四种 reason 各自指向不同的下一步动作）。

需新增 env `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`（客户端拼深链，故须 `NEXT_PUBLIC_` 前缀；
缺失时**不阻断登录** —— 隐藏深链按钮，只留「在 Telegram 里发送 /login」的兜底路径）。

**所有文案过 `t()`**，译文放 `lib/i18n/dict/account.ts`（新分片，需在 `dict/index.ts` 注册）。
标点也要进模板：`t("当前档位：{plan}")` 而不是把全角「：」硬编码在 JSX 里。

### Task 1.8 `/me` 落地页骨架

- Create: `app/me/page.tsx`（本批次只做骨架，批次 3 填充订阅功能）
- Test: 由 `build:webpack` 兜底

批次 1 必须建这个页面，否则 Task 1.7 的 `redirect("/me")` 在本批次独立上线时 404。

骨架内容：**显著展示当前登录身份 `@username` / chat id** + 登出按钮 + 一句
「订阅设置即将开放」。展示身份不只是占位 —— 它是设计 §4.1 反向流程镜像风险
（受害者被钓鱼登入攻击者账号）的自查手段，**不可省略**。

未登录访问 `/me` → `redirect("/login")`。

### Task 1.9 登录态快速路径（`proxy.ts`）

- Create: `proxy.ts`、`lib/sessionCookie.ts`
- Test: 端到端 curl 验证（307 直跳 + 伪造 cookie 不泄露）

> **实现新增（2026-09-15，落地时发现）**：项目有全局 `app/loading.tsx`，
> 每个页面都被 Suspense 包住流式渲染，于是 Server Component 里的 `redirect()`
> 只能降级成 `<meta http-equiv="refresh" content="1;url=/login">` —— 未登录的人
> 要盯着骨架屏一秒才跳走（**dev 与 prod 均如此**，实测确认）。安全上无碍
> （响应体只有骨架，零用户数据），但 cookie 过期是常见路径，不该这么难看。

分层：

| 层                | 判据            | 覆盖                        | 开销     |
| ----------------- | --------------- | --------------------------- | -------- |
| `proxy.ts`        | cookie 在不在   | 未登录访问的绝大多数        | 零 DB    |
| `app/me/page.tsx` | `verifySession` | cookie 存在但过期/吊销/封禁 | 一次点查 |

`proxy.ts` **不能** import `lib/sessions.ts`（会把 better-sqlite3 拖进它的 bundle），
故 cookie 名单独放 `lib/sessionCookie.ts`（零依赖），`lib/sessions.ts` re-export 它，
保持单一事实源。

用 `proxy.ts` 而非 `middleware.ts`：Next 16 起后者已弃用（构建会告警）。
导出为 `export default function proxy`。

安全性**不依赖**这一层：伪造 cookie 只会让人走到页面层被 `verifySession` 拒掉。

### Task 1.10 过期清理接入

- Modify: `worker/embeddedEngine.ts`（在既有 `maybePruneSeen` 调用处同节奏加两行）
- Test: `lib/sessions.test.ts` / `lib/linkCodes.test.ts` 的 prune 用例已覆盖

**不新增循环**（部署硬约束 1）。

### Task 1.11 批次收尾

`npm run test` 全绿 + `npm run build:webpack` + 端到端冒烟（隔离的 `DASH_DB`：
四条失败路径、登录→`/me`→登出全链路、伪造 cookie 不泄露、中英双语）→
commit `feat: 用户体系批次1 —— Telegram 登录与 session 底座`。

---

## 批次 2 · 投递多租户 + 拆除地雷

目标：`tg_targets` 支持 owner，且**现网两条频道在迁移前后推送不中断**。

> ⚠️ 本批次触碰生产投递路径。Task 2.2 的迁移脚本必须幂等，
> 且 Task 2.5 的回归测试必须先于 Task 2.3 的删除动作写出来。

### Task 2.1 列与索引

- Modify: `lib/db.ts`（ALTER 块，try/catch 吞 duplicate column）
- Test: `lib/tgTargets.test.ts`（补断言列与索引存在）

见设计 §3.2。`UNIQUE(bot_token, chat_id)` **保持不变**（理由见设计 §3.2）。

### Task 2.2 env 通道迁移

- Modify: `lib/tgTargets.ts`（新增 `migrateEnvTargets`）、`worker/embeddedEngine.ts`
- Test: `lib/tgTargets.test.ts`（幂等 + 历史键保留）

> **实现修正（2026-09-15）**：原计划写一个独立脚本 `scripts/migrate-tg-env-targets.mjs`
> 由运维手工执行。改为**引擎启动时自动迁移**（`startAlertEngine` 里调一次，幂等）。
> 理由：手工脚本会留下「代码已部署但迁移没跑」的窗口，而那个窗口里
> `resolveTargets` 已经不看 env 了 —— 现网两条频道会静默停推，正是这批要拆的雷。
> 自动迁移让「部署」和「迁移」变成同一个原子动作。

逻辑：按 `resolveTargets` 原 env 回退分支逐字段建出两行，`owner_user_id = NULL`，
`delivery_key` 显式写入历史键 `tg_public` / `tg_paid`。

**幂等**：靠 `(bot_token, chat_id)` 的既有 UNIQUE 做 `INSERT OR IGNORE`。
**历史键不可变**：换键 = `signal_deliveries` 台账断代 = 已投递信号全部重推。

### Task 2.3 `resolveTargets` 改造

- Modify: `lib/tgTargets.ts`（`resolveTargets` + `makeKindSender` 签名）
- Test: `lib/tgTargets.test.ts`

删除 env 回退分支与 `hasAnyRow` 判断，改为设计 §4.3 的形态：

- owner 过滤：`owner_user_id == null || isDeliverable(db, owner_user_id)`
- `bot_token === ""` → 回退官方 token（新 env `TELEGRAM_BOT_TOKEN` 已存在）
- `deliveryKey`：`r.delivery_key ?? \`tg:${r.id}\``

签名从 `resolveTargets(db, env)` 变为 `resolveTargets(db)`；`TgEnvFallback` 类型删除。

### Task 2.4 调用点更新

- Modify: `worker/embeddedEngine.ts`（`makeKindSender` / `resolveTargets` 调用处）
- Test: 由 T2/T3 覆盖

### Task 2.5 地雷回归测试（最高优先，先写）

- Test: `lib/tgTargets.test.ts` 新增 describe「多租户下现网频道不中断」

断言（设计 §7 的 T2/T3）：

1. 迁移后 `resolveTargets` 返回两条 `owner_user_id IS NULL` 的行，`deliveryKey`
   分别为 `tg_public` / `tg_paid`。
2. **插入一个 `owner_user_id` 非空的用户 target 后，上面两条仍在结果中**
   —— 这条就是地雷的回归锁。
3. env 变量清空后结果不变（证明已不依赖 env）。
4. `plan='free'` / `status='suspended'` 的用户行不出现在结果中，但行仍在库里。

### Task 2.6 `/manage` 同步

- Modify: `app/api/admin/tg-targets/route.ts`、`app/manage/TgTargetsSection.tsx`

`source: "db" | "env"` 字段随 env 回退一起消失，改为 `ownerUserId`。
运营页原本那条「当前仍在使用 .env 配置」的警告条已无意义（env 通道现在就是普通库行），
替换为「N 条生效目标中有 M 条是订阅者私聊」的说明 —— 那部分不由运营者维护，
随用户升降级自动进出。

### Task 2.7 批次收尾

`npm run test` + `npm run build:webpack`（**必须**：类型检查会抓到 `source` 字段的
残留消费方，测试抓不到）+ 端到端冒烟（隔离 `DASH_DB`，模拟现网两条 env 通道：
引擎启动自动迁移 → 插入用户订阅 → 断言两条频道仍在 `active[]` → 降级/封禁的
停推不删行）→
commit `feat: 用户体系批次2 —— 投递多租户与 env 回退分支拆除`。

**上线顺序**：直接部署即可 —— 迁移随引擎启动自动执行且幂等。
部署后验证 `/manage` 的「TG 推送」区能看到两条频道且 `deliveryKey` 未变，
再观察一条真实推送落地，**之后才可**从 env 删除 `TELEGRAM_CHANNEL_ID` 等变量
（删早了迁移就没有源数据了）。

---

## 批次 3 · 订阅页 + API key 自助

### Task 3.1 `WriteAccess` 扩展出 actor

- Modify: `lib/apiGuard.ts`
- Test: `lib/apiGuard.test.ts`（T7）

见设计 §2.4。新增 `checkActor(req, db, env): Actor | null`
（先看 `x-admin-token` → admin；再看 session cookie → user）。
`checkWriteAccess` 返回值加 `actor` 字段。

T7 断言：既有 39 个调用点的 `if (!access.ok)` 行为逐一不变；
**session 永不产生 `kind:"admin"`**（提权红线）。

### Task 3.2 `api_keys` 加 owner

- Modify: `lib/apiKeys.ts`（`issueApiKey` 增 `ownerUserId`（**必填**），`listApiKeys` 增按 owner 筛选）
- Test: `lib/apiKeys.test.ts`

`ownerUserId` 设为必填而非可选：迁移后**每个 key 必有主**，可选参数会留下
重新引入 NULL 的口子。

`webhook_endpoints` 侧**零改动** —— 它已 JOIN `api_keys`。

### Task 3.3 存量 key → dev 用户迁移

- Modify: `lib/apiKeys.ts`（`migrateKeysToDevUsers` + `countOwnerlessKeys`）、
  `worker/embeddedEngine.ts`
- Test: `lib/apiKeys.test.ts`（T11）

> **实现修正（2026-09-15）**：与批次 2 同理，改为**引擎启动时自动执行**而非
> 独立脚本。手工脚本会留下「代码已部署但迁移没跑」的窗口，那期间所有存量 key
> 在 `/api/me/keys` 与运营列表里都是无主状态。

对每个 `owner_user_id IS NULL` 的存量 key：`createDevUser(db, key.label)` →
回写 `api_keys.owner_user_id`。**一个 key 一个 dev 用户**（设计 §3.2：
保留按消费者粒度封禁的能力）。

**幂等**：只处理 `owner_user_id IS NULL` 的行；重复执行时该集合为空，无副作用。
若同 label 的 dev 用户已存在（上一次跑到一半中断），复用它而非新建。

迁移后断言：`countOwnerlessKeys(db) === 0`。**这条断言在运行时跑**（启动日志里
`⚠️ 仍有 N 把无主 API key`），不只在测试里 —— 迁移没跑干净是静默的。

`ensureDevUser`（`lib/users.ts`）是「按 label 取/建 dev 用户」的唯一入口，
迁移、`/api/admin/keys`、`scripts/issue-key.ts` 三处共用它 —— 否则它们会对
「同一个 label 该不该复用同一账号」给出不同答案。

### Task 3.4 免费层白名单

- Create: `lib/freePlanKinds.ts`（读写 `config.free_plan_kinds`）
- Test: `lib/freePlanKinds.test.ts`（T10）

```ts
export function getFreePlanKinds(db: DB): TgKinds; // 默认全 false
export function setFreePlanKinds(db: DB, kinds: Partial<TgKinds>): void;
/** 免费用户提交的 kinds ∩ 白名单；paid/dev 原样返回。ops 在任何 plan 下都被剔除。 */
export function clampKindsForPlan(
  db: DB,
  plan: Plan,
  requested: TgKinds,
): TgKinds;
```

`clampKindsForPlan` 是**唯一**的裁剪入口 —— 所有写订阅的路径都必须过它，
避免「某条路径忘了校验」（这正是 `config` 表 69 处裸 SQL 的教训）。
读写 `config` 沿用既有裸 SQL 形状，**并写 `config_history`**（与
`lib/alertConditions.ts:77` 的审计纪律一致）。

### Task 3.5 self 路由

- Create: `app/api/me/subscription/route.ts`（GET/PUT 订阅 kinds）
  `app/api/me/keys/route.ts`（GET/POST/DELETE）
- Test: `lib/meRoutes.test.ts`（新，纯逻辑层）

**越权红线（T4/T5/T10）**：所有查询强制 `WHERE owner_user_id = ?`，
其中 `?` 只来自 session，**永不接受请求体传入的 id**；
写入端一律经 `clampKindsForPlan`（同时兜住 `ops` 与免费白名单）。

免费用户 PUT 订阅：白名单为空时返回 402 + 公开频道链接，不写 `tg_targets`；
白名单非空时按交集写入。

**同步 `docs/api-access.md` 三处**。

### Task 3.6 订阅页

- Modify: `app/me/page.tsx`（批次 1 Task 1.8 已建骨架，此处填充功能）
- Test: 由 build 兜底

在骨架的身份展示之下，增加：当前 plan、`TG_KINDS` 复选框、公开频道链接（免费）
或私聊状态（付费/dev）、API key 列表与领取/吊销。文案全过 `t()`。

复选框的可选集由 `clampKindsForPlan` 的同源规则决定（`ops` 恒不显示；
免费用户只显示白名单内的）。**白名单为空时**（默认态）不渲染空列表，
改为展示「当前免费层未开放自助订阅，可加入公开频道」+ 频道链接。

### Task 3.7 批次收尾

`npm run test` + `npm run build:webpack` →
跑 `scripts/migrate-keys-to-dev-users.mjs` 的演练（对 `data.sqlite` 副本执行两遍，
断言幂等且无 NULL 残留）→
commit `feat: 用户体系批次3 —— 自助订阅页、API key 领取与存量 key 迁移`。

---

## 批次 4 · 运营视图

### Task 4.1 `/manage` 用户区

- Create: `app/manage/UsersSection.tsx`、`app/api/admin/users/route.ts`
- Modify: `app/manage/page.tsx`（挂进「02 🚚 下游管线」的子 tab）
- Test: 端到端 curl（17 条断言，见 Task 4.4）

放在「下游管线」而非「对外产出」：它管的是「谁在收」，与 🅐/🅑 的「往哪儿发」
是同一类决定。

四项能力，缺一则对应的 lib 函数不可达：

| 能力              | 对应函数                        |
| ----------------- | ------------------------------- |
| 用户列表          | `listUsers`                     |
| 改 plan（三档）   | `setPlan`                       |
| 封禁 / 解封       | `setStatus`                     |
| **创建 dev 用户** | `createDevUser`（本期唯一入口） |

列表列：注册时间、`plan`、`status`、`label`（dev）或 `@username`（TG 用户）、
私聊是否活跃、最近登录、名下 key 数。

路由须校验 `Actor.kind === 'admin'`（T9 提权红线）。

### Task 4.2 `/manage` 免费层白名单区

- Modify: `app/manage/UsersSection.tsx`（与用户列表同区，不另起 Section）
- Test: `lib/freePlanKinds.test.ts` 已覆盖逻辑

渲染 `TG_KINDS` 复选框写 `free_plan_kinds`，**`ops` 不出现在此处**。
旁注说明「默认全关；打开某类即允许免费用户在 /me 自助订阅它」。

**没有这个区块，Task 3.4 的配置项永远只能是默认值** —— 属于
「改动必须同步 /manage」纪律的直接适用场景。

### Task 4.3 健康与文档

- Modify: `app/api/health/route.ts`（`TELEGRAM_BOT_USERNAME` 未配置时标注深链不可用）
- Modify: `docs/api-access.md`（三处）、`README.md` / `README.zh-CN.md` 功能矩阵
- Test: `lib/apiDocsContract.test.ts` 若有端点契约断言需同步

### Task 4.4 批次收尾

`npm run test` + `npm run build:webpack` →
commit `feat: 用户体系批次4 —— 运营视图、免费层白名单与文档同步`。

---

## 批次 5 · 投递并发化（触发式，非本期）

**不要在没有触发条件时启动。** 触发条件（任一满足，见设计 §2.3）：
付费私聊目标数 > 30 ／ 单条扇出 > 30 秒 ／ 出现 Telegram 429 `retry_after`。

做法已定：把 `makeKindSender` 收敛到 `lib/signalDelivery.ts` 的 `DeliveryChannel`
范式（claim-then-send + `SEND_GAP_MS` + `MAX_SENDS_PER_CYCLE` + 顺延不丢失），
**不新建队列表**。同时规划 `signal_deliveries` 的保留窗口与清理
（它是唯一随用户数线性膨胀的表）。

---

## 验收清单（全批次完成后）

- [ ] 陌生人能完成注册登录：`/login` 点深链（或在 TG 直接发 `/login`）→ 点 bot 回复的链接 → 落到 `/me`
- [ ] `/me` 显著展示当前登录的 `@username`（钓鱼自查面）
- [ ] 现网 `tg_public` / `tg_paid` 两条频道在迁移前后推送未中断，`deliveryKey` 未变
- [ ] 付费 / dev 用户勾选 kinds 后能在私聊收到，免费用户不能
- [ ] 免费层白名单默认为空 → `/me` 展示频道链接而非空复选框；`/manage` 打开某类后免费用户即可勾选它
- [ ] 用户 A 无法读写用户 B 的任何数据（T4 全绿）
- [ ] `ops` 类在**所有** plan（含 dev）的用户侧完全不可达（T5 全绿）
- [ ] session 校验不产生写事务（T6 全绿）
- [ ] TG 登录路径无论如何都只产出 `plan='free'`（T9 全绿）
- [ ] 存量 key 已全部迁到 dev 用户，`api_keys.owner_user_id` **无 NULL 残留**（T11 全绿）
- [ ] `/manage` 能看到用户列表、改 plan（三档）、封禁、**创建 dev 用户**、配免费层白名单
- [ ] `docs/api-access.md` 三处均已同步
- [ ] 中英两种语言下无裸露的未翻译文案
- [ ] `npm run test` 全绿、`npm run build:webpack` 通过
