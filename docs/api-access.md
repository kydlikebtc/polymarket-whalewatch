# WhaleWatch API — 接入文档

> 面向持有 API key 的订阅方。key 由运营者签发，明文只显示一次（库中仅存
> sha256），丢失只能重新签发。本文覆盖几类端点：**信号**（推/拉事件与视图）、
> **读物**（本站榜单背后的研究数据，不是信号）与**按需查询**（点名一个市场或钱包
> 现算答案）——各类的可靠性承诺不同，见下表。设计取舍与口径修订史见内部契约
> `docs/signals-api.md`，本文只讲怎么用。

**基址**：`https://whalewatch.wired.fund`

| 端点                             | 方法                  | 鉴权          | 缓存  | 用途                                          |
| -------------------------------- | --------------------- | ------------- | ----- | --------------------------------------------- |
| `/api/signals`                   | `GET`                 | API key       | 30s   | 主 feed：信号（事件）+ 视图                   |
| `/api/signals/list`              | `GET`                 | API key       | 30s   | 名录：这把 key 实际收得到哪些信号（§4.1）     |
| `/api/market-card/{cid}`         | `GET`                 | API key       | 30s   | 单市场深度卡（`realtime` + `market` 范围）    |
| `/api/market-card/{cid}/*`       | `GET`                 | API key       | 见§19 | 深度卡子段：持仓 / 结算 / 复盘 / 筹码（§19）  |
| `/api/wallet-card/{address}/pnl` | `GET`                 | API key       | 600s  | 钱包盈亏拆解（`realtime` + `wallet` 范围）    |
| `/api/wallets/intel`             | `POST`                | API key       | 无    | 批量钱包情报：一次最多 100 个地址（§27）      |
| `/api/holdings-board`            | `GET`                 | API key       | 无    | 聪明钱持仓榜（读物，每小时一张快照，§18）     |
| `/api/holdings-moves`            | `GET`                 | API key       | 无    | 持仓变动流（读物，每小时比一次，§20）         |
| `/api/combo-radar`               | `GET`                 | API key       | 无    | 组合单雷达（读物，每分钟收一次，§18）         |
| `/api/big-winners`               | `GET`                 | API key       | 600s  | 大赢家 × 本站读数（读物，§18）                |
| `/api/oi-history/{cid}`          | `GET`                 | API key       | 无    | 未平仓量走势（读物，每天一次快照，§21）       |
| `/api/event-card/{slug}`         | `GET`                 | API key       | 无    | 事件卡：一个事件的子市场并排（§22）           |
| `/api/data/markets`              | `GET`                 | 可选 API key  | 60s   | 数据接口：总表（§23）                         |
| `/api/data/markets/{cid}/history`| `GET`                 | 可选 API key  | 60s   | 数据接口：一个市场的 K 线与大单流向（§23）    |
| `/api/data/site`                 | `GET`                 | 可选 API key  | 60s   | 数据接口：全站未平仓量与大单（§23）           |
| `/api/data/categories`           | `GET`                 | 可选 API key  | 60s   | 数据接口：分品类合计（§23）                   |
| `/api/data/whales`               | `GET`                 | 可选 API key  | 60s   | 数据接口：聪明钱池与官方盈利榜（§23）         |
| `/api/data/index/{id}`           | `GET`                 | 可选 API key  | 60s   | 数据接口：每日指数（§23）                     |
| `/api/data/rewards`              | `GET`                 | 可选 API key  | 60s   | 数据接口：此刻有流动性奖励的市场（§28）       |
| `/api/data/rewards/{cid}/history`| `GET`                 | 可选 API key  | 60s   | 数据接口：一个市场每天的流动性奖励（§28）     |
| `/api/data/perps/liquidations`   | `GET`                 | 可选 API key  | 60s   | 数据接口：永续爆仓明细（§28）                 |
| `/api/data/perps/liquidations/history` | `GET`           | 可选 API key  | 60s   | 数据接口：永续成交与爆仓汇总（§28）           |
| `/api/stream`                    | `GET`                 | API key       | 无    | 实时流：大单和鲸鱼动作（SSE，§24）            |
| `/api/orders`                    | `GET`                 | API key       | 无    | 合单列表：每张合单现在的样子（§25）           |
| `/api/orders/{id}`               | `GET`                 | API key       | 无    | 一张合单：明细、链上事件、盘口（§25）         |
| `/api/record`                    | `GET`                 | 无（公开）    | 60s   | 已公开发布信号的战绩与逐日存证链（§13）       |
| `/api/health`                    | `GET`                 | 无（公开）    | 无    | 引擎存活探针（200 / 503）                     |
| `/api/continuity`                | `GET`                 | 无（公开）    | 无    | 数据连续性 · 30 天起算时钟（§13）             |
| `/api/dataset/record.csv`        | `GET`                 | 无（公开）    | 300s  | 已发布信号全量台账 CSV 数据集（§13）          |
| `/api/dataset/index/{id}`        | `GET`                 | 无（公开）    | 300s  | 每日指数全部定稿行 CSV 数据集（§13）          |
| `/api/pulse`                     | `GET`                 | 无（公开）    | 300s  | 市场脉搏日榜（§13）                           |
| `/api/calibration`               | `GET`                 | 无（公开）    | 600s  | 市场校准研究（§13）                           |
| `/api/upstream`                  | `GET`                 | 无（公开）    | 60s   | 上游健康度：Polymarket 数据延迟（§13）        |
| `/api/display-loops`             | `GET`                 | 无（公开）    | 无    | 展示型循环：持仓 / 组合单 / 行情快照等（§13） |
| `/api/upstream/history`          | `GET`                 | 无（公开）    | 60s   | 上游延迟 · 近 24 小时逐分钟（§13）            |
| `/api/record/radar`              | `GET`                 | 无（公开）    | 120s  | 结算雷达：已发布未结算信号的 UMA 进度（§13）  |
| `/api-docs/openapi.json`         | `GET`                 | 无（公开）    | 3600s | 机读版接口描述：OpenAPI 3.1（§1）             |
| `/embed/record` `/embed/status`  | `GET`                 | 无（公开）    | 60s   | 可嵌入 HTML 卡片：战绩卡 / 状态徽章（§13）    |
| `/embed/market/{cid}`            | `GET`                 | 无（公开）    | 60s   | 可嵌入走势图卡：一个市场的价格（§13）         |
| `/embed/oi`                      | `GET`                 | 无（公开）    | 60s   | 可嵌入走势图卡：全站未平仓量（§13）           |
| `/embed/index/{id}`              | `GET`                 | 无（公开）    | 60s   | 可嵌入走势图卡：每日指数（§13）               |
| `/embed/smart-money/{cid}`       | `GET`                 | 无（公开）    | 60s   | 合作方小组件：聪明钱两边和最近大单（§13）     |
| `/api/auth/login`                | `GET`                 | 一次性登录码  | 无    | 消费 Telegram bot 签发的登录码，置会话（§17） |
| `/api/auth/telegram`             | `GET`                 | HMAC 签名验证 | 无    | Telegram Login Widget 回调（§17）             |
| `/api/auth/logout`               | `POST`                | 会话 cookie   | 无    | 登出：吊销会话并清 cookie（§17）              |
| `/api/me/subscription`           | `GET` `PUT` `DELETE`  | 会话 cookie   | 无    | 读写「我的」信号订阅（§17）                   |
| `/api/me/keys`                   | `GET` `POST` `DELETE` | 会话 cookie   | 无    | 自助领取 / 吊销 API key（§17）                |
| `/api/me/webhooks`               | `GET` `POST` `DELETE` | 会话 cookie   | 无    | 自助登记 / 启停 webhook 端点（§17）           |
| webhook（你的端点）              | `POST`                | HMAC 签名验证 | —     | 事件推送（`realtime` tier 专属）              |

本文的端点分几类，**它们的可靠性承诺不同**，别把一类的经验套到另一类上：

| 类别             | 端点                                                                                                                                        | 承诺                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **信号**         | `/api/signals`、`/api/signals/list`、webhook、`/api/record`、`/api/continuity`、`/api/dataset/record.csv`、`/api/pulse`、`/api/calibration` | **零上游调用**——全部字段来自已持久化状态，你的请求不会失败于上游抖动                                     |
| **读物**         | `/api/holdings-board`、`/api/holdings-moves`、`/api/combo-radar`、`/api/oi-history/{cid}`                                                   | **零上游调用**——读引擎定时拍下的本地快照；数据可以旧（看 `stale`），请求不会失败于上游抖动；不是信号     |
| **数据**         | `/api/data/markets`、`/api/data/markets/{cid}/history`、`/api/data/site`、`/api/data/categories`、`/api/data/whales`、`/api/data/index/{id}`、`/api/data/rewards`、`/api/data/rewards/{cid}/history`、`/api/data/perps/liquidations`、`/api/data/perps/liquidations/history` | **零上游调用**——读本站自己攒的行情序列；key 可带可不带，带了按会员档给更深的历史；不是信号               |
| **实时流**       | `/api/stream`                                                                                                                               | **零上游调用**——每 5 秒读一次本地表，有新的就推；断线最多补 1 小时，**不保证送达**；不是信号             |
| **合单**         | `/api/orders`、`/api/orders/{id}`                                                                                                           | **零上游调用**——读本地的合单表，回答每张合单现在的样子；事件本身走 `bus[]`、webhook 和实时流；不是信号   |
| **钱包情报**     | `/api/wallets/intel`                                                                                                                        | **零上游调用**——只读本站本地库里已有的钱包读数；本站没见过的地址回 `known: false`，不去上游补；不是信号 |
| **共享缓存转述** | `/api/big-winners`、`/api/upstream`、`/api/record/radar`                                                                                    | 上游数据经**全站一份**短缓存转述，订阅方再多上游开销也不涨；最多晚一个缓存周期，上游出错时按各节说明降级 |
| **按需查询**     | `/api/market-card/{cid}`、`/api/market-card/{cid}/*`、`/api/wallet-card/{address}/pnl`、`/api/event-card/{slug}`                            | **按需向 Polymarket 取数**——会背压（`429`），也会受上游波动影响                                          |
| **账号**         | `/api/auth/login`、`/api/auth/telegram`、`/api/auth/logout`、`/api/me/*`                                                                    | **零上游调用**——只读写本地会话/订阅表；不返回任何信号数据                                                |

深度卡不是信号：它没有事件 id、不可被推送、也不是任何事件的折叠。它是你点名一个
市场、我们现算一份答案。接入前请读完 §14。2026-11-03 起新增的读物与按需查询端点
（§18–§22）一律 **`realtime` 专属**：它们都是此刻的快照，回不到 30 分钟前。
2026-11-12 起的数据接口（§23）是另一回事：key 可带可不带，按会员档给历史深度，不分 tier。
同一天的实时流（§24）和 §18–§22 一样 `realtime` 专属，把首页「鲸鱼动作」那一栏推给你；
要保证送达的推送用 webhook。2026-12-04 起的合单（§25）：同一个钱包拆成好几笔的成交合成一张，合单事件
从 `bus[]`、webhook、实时流送出，两个状态查询端点 `realtime` 专属，都要 `large` 范围。

一条跨类别的恒定承诺：

- **字段只增不改**：既有字段名称与语义不变；解析时请忽略未知字段。

---

## 1. 快速开始

```bash
curl -s -H "x-feed-token: $WHALEWATCH_KEY" \
  "https://whalewatch.wired.fund/api/signals?windowHours=24" | jq
```

```javascript
const KEY = process.env.WHALEWATCH_KEY;

async function pull() {
  const res = await fetch(
    "https://whalewatch.wired.fund/api/signals?windowHours=24",
    { headers: { "x-feed-token": KEY }, signal: AbortSignal.timeout(15000) },
  );
  if (res.status === 401) throw new Error("key 无效或已被吊销");
  if (res.status === 403) throw new Error("服务端未开放 feed，联系运营者");
  const feed = await res.json();
  if (!feed.healthy) return null; // 故障 ≠ 没信号，见 §11
  return feed;
}

setInterval(() => void pull(), 60_000); // 推荐节奏：1 次/分钟
```

接入前先调一次 **`GET /api/signals/list`**（同一把 key），确认你这把 key 实际
能收到哪些信号——省掉「接口通、返回 200、就是没数据」的排查。见 §4.1。

要生成客户端，读机读版 **`GET /api-docs/openapi.json`**（OpenAPI 3.1，公开、可跨域）：本文
每条 HTTP 端点和两类 webhook 的路径、参数、鉴权、状态码与响应字段都在里面，可以直接
交给 openapi-generator、openapi-typescript 一类的工具。schema 从本站代码里的响应类型生成，测试里
拿真实响应逐字段对过；讲解与口径仍以本文为准，每条端点都链回讲它的那一节。两条约定照搬到
生成的代码里：标了 `x-extensible-enum` 的字符串是开放集（今天的取值都列出来了，将来可能多），
对象都没有封口（字段只增不改）——别把它们改成封闭枚举或拒收未知字段的严格对象。

---

## 2. 鉴权

两种写法等价：

```http
x-feed-token: <YOUR_API_KEY>
```

```http
authorization: Bearer <YOUR_API_KEY>
```

key 形如 `wlk_` + 32 字符 base64url。

| 状态                   | 含义                   | 处理                       |
| ---------------------- | ---------------------- | -------------------------- |
| `401`                  | key 缺失、错误或已吊销 | 核对 header；联系运营者    |
| `403`                  | 服务端尚未开放 feed    | 联系运营者                 |
| `200` + 响应含 `error` | 服务端内部异常         | 见 §11，**不要当成没信号** |

`401`/`403` 的响应体是 `{ "error": "<说明>" }`，没有 feed 结构。
`/api/signals` 不做请求数限流（30s 缓存即保护）；`/api/record` 限流见 §13；
会打上游的按需查询端点按 key 限流，超限 `429` + `Retry-After`，见 §19。
数据接口（§23）key 可带可不带：不带按免费档给；带了就要对，错的、吊销了的、主人会员到期了的
key 回 `401`，不会悄悄降成免费档。

---

## 3. Tier：`realtime` 与 `delayed`

| tier       | 语义                                                         |
| ---------- | ------------------------------------------------------------ |
| `realtime` | 实时；可挂 webhook 推送（§10）                               |
| `delayed`  | 整个 feed 以 `now − delayedMin` 构建（当前部署延迟 30 分钟） |

延迟层**不删减字段**，只是时间平移：晚于基准时刻的事件不可见、晚于基准
时刻的结算仍显示为进行中；`updatedAt` 即数据基准时刻（已时移），展示
「截至 HH:MM」以它为准。唯一例外：`healthy`/`staleLoops` 永远按真实时间
评估。

---

## 4. 订阅范围与当前开放状态

签发 key 时可限定订阅范围，**过滤在服务端执行**：

| 类型        | 对应的信号                    | 出现在                                                                                      |
| ----------- | ----------------------------- | ------------------------------------------------------------------------------------------- |
| `strategy`  | ② 策略事件                    | `strategies` 段 + webhook                                                                   |
| `large`     | ① 大额成交事件；① 合单事件    | `bus[]` + webhook（勾选）；合单另有实时流和 `/api/orders`（§25）                            |
| `consensus` | ① 聪明钱共识事件              | `bus[]` + webhook（勾选）                                                                   |
| `discovery` | ① 钱包发现事件                | `bus[]` + webhook（勾选）                                                                   |
| `market`    | —（非事件，属**按需查询**类） | `/api/market-card/{cid}` 及其子段、`/api/event-card/{slug}`，仅 `realtime`（§14、§19、§22） |
| `wallet`    | —（非事件，属**按需查询**类） | `/api/wallet-card/{address}/pnl`，仅 `realtime`（§19）                                      |

- 未限定 = 不限，拿全部类型。
- key 不含 `strategy` 时 `strategies` 段是空结构（形状不变，不必判空）。
- 视图字段（`active[]`/`settled[]`/`record30d`，§9）**不受范围约束**，任何
  有效 key 都能拿到。§18、§20、§21 的读物同理，不需要范围（但要 `realtime`）。
- 实时流（§24）跟着这张表走：大单和合单事件（`order`）要 `large`、共识要 `consensus`；另外四类
  （持仓变动、组合单、拆单过档、大赢家）是读物，不需要范围。
- 合单（§25）不是新的范围：`bus[]` 和 webhook 里的 `order` 类型、实时流的 `order`、两个合单状态查询
  端点都按 `large` 放行。
- `market` 不顶替 `wallet`，反之亦然：钱包不是市场，两项分开授予。

**当前开放状态**（本页渲染时按运营开关实时生成）：

```status
（此表由 /api-docs 渲染时按当前开关实时生成；直接阅读源文件时此处为空。）
```

标「未开启」的事件类型不会产出任何数据（`bus[]` 中无该类型条目）；
`strategies` 只含已放开推送的档位——**遍历请以 `recordByStrategy` 的键为
准**，不要写死档数。

### 4.1 `GET /api/signals/list` —— 机读版名录

上面那张状态表是给人看的、且只讲全局开关。**你这把 key 实际能收到什么**
（全局开关 ∩ 你的订阅范围）由本端点回答，全 ASCII、可直接进代码：

```jsonc
{
  "updatedAt": 1755412800, // 响应时刻（unix 秒）
  "tier": "delayed", // realtime | delayed
  "signals": {
    "bus": [
      // ① 原始事件（§7）
      { "type": "large", "threshold": 50000 },
      { "type": "large", "threshold": 500000 },
      { "type": "consensus", "threshold": 2 },
    ],
    "strategy": [
      // ② 策略事件（§8）
      {
        "code": "mega_whale",
        "source": "heavy",
        "events": ["entry", "settle"],
      },
      {
        "code": "first_mover_consensus",
        "source": "consensus",
        "events": ["entry", "settle"],
      },
    ],
  },
}
```

| 字段                | 说明                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bus[].type`        | 与 `bus[]` 条目的 `sourceType` 同值                                                                                                              |
| `bus[].threshold`   | 该档下限；语义随类型：`large`=USD，`consensus`=钱包数，`discovery`=评分，`order`=链累计 USD                                                      |
| `strategy[].code`   | 档位码，认档用它（§8.3）；`null` = 运营手工建、未登记码                                                                                          |
| `strategy[].source` | 检测器族（§8.3）                                                                                                                                 |
| `strategy[].events` | 该档会发出的事件种类，当前为买入 `entry` 与兑现 `settle`。**开放集**：新动作种类（如卖出）上线前会先出现在这里——按值分发、未知值跳过（§8.4/§10） |

三条口径：

- **列出来的就是收得到的。** 运营没开、或不在你订阅范围内的，一律不出现——
  两段都可能是 `[]`。名录不解释「为什么没有」，那是运营者的事。
- **同一 `type` 可有多档**（如大额 ≥$50k 与 ≥$500k 各占一行）。`bus[]` 按
  最低启用档入账，按档过滤请自行筛 `payload` 数值（§7）。
- **不含中文展示名，也不含 `id`。** 展示名会被运营改动、`id` 是部署本地行号
  （§8.3），两者都不该进你的代码。

鉴权、`401`/`403` 与 `/api/signals` 完全一致，所以本端点也可以当「我的 key
还有效吗」的探针。**内部异常返 `503`**——与 §11 刻意相反：feed 空了只是「今天
没信号」，名录空了却等于「你的 key 被削了范围」，那个谎撒不起。

---

## 5. `GET /api/signals` —— 请求参数

主 feed。响应结构见 §6–§9。

| 参数          | 类型   | 取值                     | 默认 | 说明                 |
| ------------- | ------ | ------------------------ | ---- | -------------------- |
| `windowHours` | number | `6` / `12` / `24` / `48` | `24` | 非法值静默回落默认值 |

作用于 `active[]` 与 `bus[]`；不影响 `strategies.active`（固定 48h）、
`settled`（固定 3 天）、`record30d`（固定 30 天）。

---

## 6. 核心概念：信号（事件） vs 视图

**判据：触发后发出的才是信号。** 事件不可变、逐条、有稳定 id——推送与
计数都以它为准。视图是事件的折叠/汇总，回答「现在该看什么」，只用于渲染。

|      | 信号（事件）            | 视图                 |
| ---- | ----------------------- | -------------------- |
| 性质 | 不可变，逐条，有稳定 id | 折叠快照，随事件更新 |
| 用途 | 触发、推送、计数        | 渲染、看战绩         |
| 管线 | TG / webhook / API      | 无（仅拉取展示）     |

响应顶层字段归类：

| 字段           | 归类                                                                         | 内容                             | 详见 |
| -------------- | ---------------------------------------------------------------------------- | -------------------------------- | ---- |
| `bus[]`        | 信号 · ① 原始事件                                                            | 大额成交 / 聪明钱共识 / 钱包发现 | §7   |
| `strategies`   | 信号 · ② 策略事件（`events`）+ 视图（`active`/`settled`/`recordByStrategy`） | 各档买入/兑现动作流              | §8   |
| `active[]`     | 视图                                                                         | ① 大额/共识事件按市场×方向折叠   | §9.1 |
| `settled[]`    | 视图                                                                         | 已结算折叠条目（与 active 同构） | §9.2 |
| `record30d`    | 视图                                                                         | ① 已结算事件的 30 天战绩汇总     | §9.3 |
| `updatedAt` 等 | 元信息                                                                       | 见 §6.1                          | —    |

**推荐消费模式：事件做触发，视图做渲染。** webhook 收到事件后，拿
`conditionId` + `outcome` 去视图取当前折叠状态展示。不挂 webhook 的轮询方，
策略侧请以 `strategies.events[]`（§8.4）为触发流——它与 webhook 推送体
同构、同幂等键，买入与兑现都在里面。三条纪律：

- 幂等去重键是 `(id, event)`，`event` 值域 `entry` / `settle` / `bus`；
- 同一共识组每次**升级**（2 人 → 3 人）是一条新事件——统计共识个数请按
  `(conditionId, outcome)` 归并，或直接用视图（已折叠）；
- 不要跨形态相加：同一笔市场行为会同时出现在事件与视图里。

### 6.1 元信息与通用格式

```jsonc
{
  "updatedAt": 1755412800, // 数据基准时刻（延迟层已时移）
  "windowHours": 24,
  "heavyMinUsd": 50000, // 视图 heavy 门槛（常量）
  "delayedMin": 0, // 0 = realtime；30 = 延迟 30 分钟
  "healthy": true, // 引擎健康位（永远按真实时间）
  "staleLoops": [], // 停跳循环名；healthy=false 时非空
}
```

| 约定      | 说明                                                               |
| --------- | ------------------------------------------------------------------ |
| 时间戳    | unix **秒**（UTC），不是毫秒                                       |
| 价格      | `0`–`1` 小数 = 隐含概率 = 每份合约 USDC 价                         |
| 金额      | USD 数值                                                           |
| `null`    | 不适用或未知；字段本身恒在（含 §11 失败响应）                      |
| ID        | `conditionId` = `0x…` 市场 ID；`asset` = CLOB token id（十进制串） |
| 数组/排序 | 空为 `[]`；各列表新在前                                            |

三个时刻，务必分清：

| 字段          | 含义                                   |
| ------------- | -------------------------------------- |
| `formationTs` | 信号在客观世界**成立**的时刻           |
| `emittedAt`   | 我们检测到并**发布**的时刻（存证锚点） |
| `updatedAt`   | 本次响应的数据基准时刻                 |

`emittedAt − formationTs` = 检测延迟，公开它让你自己判断来不来得及跟。

---

## 7. 信号 · ① 原始事件（`bus[]`）

全站原始事件的不可变台账。窗口 = `windowHours`，按 `emittedAt` 倒序，
最多 200 条。

```typescript
interface BusSignal {
  id: number; // 幂等键的一半（配合 event="bus"）
  sourceType: "large" | "consensus" | "discovery" | "order"; // 开放集
  dedupKey: string;

  // ——— 市场身份（discovery 无市场，一律 null）———
  conditionId: string | null;
  title: string | null;
  slug: string | null; // 单市场页；eventSlug 只能落到事件页
  eventSlug: string | null;
  category: string | null; // 如 "Sports"
  subcategory: string | null; // 如 "NBA"；无/未知 = null

  // ——— 方向 ———
  outcome: string | null; // 如 "Yes"
  outcomeIndex: number | null;
  asset: string | null; // CLOB token id

  // ——— 金额（跨类型同名同义）———
  netUsd: number | null; // large=名义额，consensus=总净买，order=事件那一刻的链累计
  avgPrice: number | null; // 成本基准：large=成交价，consensus=组级 USD 加权均价，order=链均价
  walletCount: number | null; // large、order 恒 1（一笔成交、一条链都是一个钱包）
  // ——— 谁买的（与 walletCount 同源，数字与列表不打架）———
  wallets: { wallet: string; netUsd: number; avgPrice: number }[] | null;

  payload: Record<string, unknown>; // 原始载荷，形状随 sourceType，见下
  emittedAt: number;

  // ——— 体育相位（2026-11-04 起，读时现判，见下）———
  gamePhase: string | null; // "pregame" | "inplay"，开放集
  gameStartTs: number | null; // 开赛时刻（unix 秒）
}
```

**这些顶层字段与 `active[]` 的 `Signal`（§9）同名同义** —— 同一套解析器可以
同时吃 `bus[]` 和 `active[]`，不必先 `switch (sourceType)` 再决定读哪个键。

`wallets` 的三种取值，按类型：

| `sourceType` | `wallets`                                                   |
| ------------ | ----------------------------------------------------------- |
| `large`      | 单元素——一笔成交就是一个钱包，金额/价即该笔的名义额与成交价 |
| `consensus`  | 全量参与钱包，**按净买降序**（顺序即信息，勿重排）          |
| `discovery`  | `null`——没有仓位，地址在 `payload.address`                  |
| `order`      | 单元素——这条链的钱包，金额/价是事件那一刻的链累计与链均价   |

> `null` 而非 `[]`：空数组会把「不知道」谎报成「零个钱包」。2026-08-21 之前
> 入账的 `consensus` 事件载荷里没有这份明细，同样为 `null`——与
> `outcomeIndex`/`asset` 一样，一天之后全量数据都齐。

`payload` 保留原始载荷，字段一个没少（**additive**，既有消费方零改动）：

| `sourceType` | 事件含义                           | `payload` 字段（中文名）                                                                                                                                                                         |
| ------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `large`      | 单笔大额成交（含白名单与非白名单） | `usd` 名义额 · `side` 买卖向（`"BUY"\|"SELL"\|null`）· `outcome` 方向 · `outcomeIndex` · `asset` · `price` 成交价 · `wallet` 钱包 · `slug`/`eventSlug`                                           |
| `consensus`  | ≥N 个白名单钱包同向共识            | `outcome` 方向 · `outcomeIndex` · `asset` · `walletCount` 钱包数 · `totalNetUsd` 总净买 · `avgBuyPrice` 组级加权均价 · `wallets` 钱包明细（`wallet`/`netUsd`/`avgBuyPrice`）· `slug`/`eventSlug` |
| `discovery`  | 新钱包通过准入进白名单池           | `address` 地址 · `score` 评分(0-100) · `source` 发现渠道                                                                                                                                         |
| `order`      | 合单事件（拆单聚合，§25）          | 合单对象（§25）：`rootId` · `orderId` · `event` · `seq` · `at` · `mode` · `ruleVersion` · `wallet` · `side` · `market` · `chain` · `order` · `knownBefore` · `tier` · `flipOf`                   |

> `payload.usd`（large）与 `payload.totalNetUsd`（consensus）是同一语义的两个
> 历史名字，顶层的 `netUsd` 已统一；`payload.price`（large）与
> `payload.avgBuyPrice`（consensus）同理，顶层 `avgPrice` 已统一；
> `payload.wallets[].avgBuyPrice` 同理，顶层 `wallets[].avgPrice` 才是归一后的
> 名字。新接入请读顶层字段。
> `outcomeIndex`/`asset` 自 2026-08-19 起、`wallets` 与 `avgBuyPrice` 自
> 2026-08-21 起写入载荷，此前入账的事件为 `null`；`bus[]` 窗口最长 48h，一天
> 之后全量数据都齐。

> **`consensus` 的 `avgPrice` 请勿自行从 `wallets[]` 重算。** 源侧给的是按份额
> **USD 加权**的组级成本（`totalNetUsd / Σ(netUsd / avgBuyPrice)`），不是各钱包
> 均价的算术平均——两者能差近 1¢，而追高闸门的红线只有 10¢。顶层 `avgPrice`
> 与 `active[]` 的同名字段读的是同一个源字段，口径保证一致。

**`gamePhase` / `gameStartTs`（2026-11-04 起）**：事件的 `emittedAt` 落在开赛之前是
`"pregame"`，开赛那一秒起是 `"inplay"`；`gameStartTs` 是开赛时刻。只有体育 / 电竞市场、
且 gamma 给了这个市场自己的开赛时刻（`gameStartTime`）才有值，其余一律 `null`：
`discovery`、非体育市场（带开赛时刻的加密窗口盘也算非体育）、冠军盘这类长期盘（只有
事件的开始时间，不拿它当开赛）、本站还没缓存这个市场资料的。

- **「赛中」就是开赛之后。** 上游只给开赛时刻、不给终场时刻，终场之后、结算之前的事件
  也记 `"inplay"`；`emittedAt − gameStartTs` 就是开赛了多久。
- **不在台账里。** 这两个字段每次读的时候按本站缓存的市场资料现判，不写进 `bus_signals`：
  同一个事件前后两次读，可能从 `null` 变成有值（市场资料后来才缓存上），比赛改期时也会
  跟着变。按 `id` 幂等去重时别把它们算进事件身份。
- **只在 `bus[]`。** `active[]` 按「市场 × 方向」折叠，一行跨好几个事件时刻，没有单一的
  「开赛前还是后」，所以不带这两个字段（与上面「同名同义」的顶层字段不同，这是 `bus[]`
  独有的两个）。要相位请读 `bus[]`。
- **开放集。** 今天只有这两个值；不认识的值请当 `null`，不要用封闭枚举拒收。

要点：

- **阈值分档**：运营者可为同一类型配多档定义（如「大额 ≥$50k / 巨额
  ≥$500k」）。`bus[]` 按最低启用档入账；按档过滤请自行筛 payload 数值，
  或让运营者把你的 webhook 配成只订某一档（§10）。
- `large` **不等于聪明钱**：它是流水，不带判断；白名单身份不在 payload 里。
- `discovery.source` 取值：`leaderboard` 全球榜 / `category:<分类>` 分类榜 /
  `discovered:echo|splitter|insider|early_winner` 四条发现渠道。
- `order`（2026-12-04 起，§25）一个合单事件一行，`dedupKey` 是 `order:<rootId>:<event>:<seq>`，
  `payload` 是合单对象。默认关，运营者打开后才有；门槛比的是事件那一刻的链累计（默认 $100,000）。
  和 `large` 互相独立：两类都订的，同一次出手会同时收到逐笔事件和合单事件。延迟档的 key 按自己的
  基准时刻看到（晚于基准时刻的事件不可见）。

---

## 8. 信号 · ② 策略事件（`strategies`）

纸面策略的买入/兑现动作（影子档除外，见 §8.3）。需 key 范围含 `strategy`。

**只轮询的消费方请以 `events[]` 为事件源**（§8.4）：买入（`entry`）与兑现
（`settle`）在里面是一等对称动作，逐条与 webhook 推送体同构。`active[]`/
`settled[]` 是折叠视图——`active[]` 的行在结算后**消失**（它回答「现在还能
行动什么」，不是「发生过什么」），`settled[]` 只保留近 3 天、最多 20 条。
拿视图当事件流，就会得出「只有买入、没有兑现」的错觉。

```typescript
interface StrategyFeed {
  active: StrategyFeedSignal[]; // 视图：近 48h 触发、未结算（结算后行消失）
  settled: StrategyFeedSettled[]; // 视图：近 3 天结算，最多 20 条
  events: SignalEventV1[]; // 事件：买入+兑现动作流，webhook 载荷的拉取镜像（§8.4）
  recordByStrategy: Record<
    string, // 键 = strategy id 字符串（部署本地，别写死；认档用 code，见 §8.3）
    {
      code: string | null; // 跨部署稳定的档位码 ← 认档用它
      name: string;
      source: string;
      record: SignalRecord; // 视图：30d 汇总
    }
  >;
}
```

### 8.1 `active[]` 字段

| 字段             | 类型           | 中文名     | 说明                                      |
| ---------------- | -------------- | ---------- | ----------------------------------------- |
| `id`             | number         | 事件 ID    | webhook 去重键的一半                      |
| `strategy`       | object         | 档位       | `{id, code, name, source}`；认档用 `code` |
| `conditionId`    | string         | 市场 ID    | —                                         |
| `title`          | string         | 市场问题   | 英文原文                                  |
| `slug`           | string         | 市场短名   | 拼**单市场**页链接                        |
| `eventSlug`      | string         | 事件短名   | 拼事件页链接（一个事件下可挂几十个市场）  |
| `category`       | string \| null | 一级分类   | 如 `Sports`                               |
| `subcategory`    | string \| null | 二级分类   | 如 `NBA`；无为 null                       |
| `outcome`        | string         | 买入方向   | 反向档已是翻转后的方向                    |
| `outcomeIndex`   | number \| null | 方向序号   | —                                         |
| `asset`          | string \| null | 代币 ID    | 用它订实时价（§12）                       |
| `formationTs`    | number         | 形成时刻   | 语义随 `source`，见 §8.3                  |
| `referencePrice` | number \| null | 聪明钱成本 | —                                         |
| `walletCount`    | number \| null | 钱包数     | heavy 恒 1                                |
| `totalNetUsd`    | number \| null | 总净买     | USD                                       |
| `entryPrice`     | number \| null | 纸面进场价 | 我们的模拟买入价                          |
| `sizeUsd`        | number \| null | 纸面额     | 默认 500                                  |
| `emittedAt`      | number         | 发布时刻   | 减 `formationTs` = 检测延迟               |

`entryPrice − referencePrice` = 追价成本（实测红线 10¢）。

### 8.2 `settled[]` 字段

| 字段           | 类型            | 中文名     | 说明                      |
| -------------- | --------------- | ---------- | ------------------------- |
| `id`           | number          | 事件 ID    | 与 active 同一台账        |
| `strategyId`   | number          | 档位 ID    | 部署本地，见 §8.3         |
| `strategyCode` | string \| null  | 档位码     | 跨部署稳定 ← 认档用它     |
| `strategyName` | string          | 档位名     | 中文展示名                |
| `conditionId`  | string          | 市场 ID    | —                         |
| `title`        | string          | 市场问题   | —                         |
| `outcome`      | string          | 买入方向   | —                         |
| `entryPrice`   | number \| null  | 进场价     | 纸面                      |
| `exitPrice`    | number \| null  | 退出价     | 结算价                    |
| `won`          | boolean \| null | 是否盈利   | null = 平局，不进胜率分母 |
| `realizedPnl`  | number \| null  | 已实现盈亏 | USD，纸面                 |
| `settledAt`    | number          | 结算时刻   | —                         |

**纸面口径**：以上是模拟跟单数字（真实数据 · 模拟策略），展示必须携带
「研究用途模拟信号 · 非投资建议 · 只读非托管」。

### 8.3 检测器族与 27 档

`strategy.source` = 档位所属检测器族：

| source          | 中文名     | 在检测什么                                 | `formationTs` 语义                  |
| --------------- | ---------- | ------------------------------------------ | ----------------------------------- |
| `consensus`     | 多钱包共识 | N 个白名单钱包净买同一结果                 | 第 N 人到位时刻                     |
| `heavy`         | 单笔巨额   | 单个白名单钱包单笔 BUY 达标                | 那一笔成交时刻                      |
| `lopsided`      | 一边倒分歧 | 有分歧但一边明显占优                       | 倾斜跨线时刻                        |
| `resolved`      | 分歧解除   | 少数边开始净卖（认输）                     | 识别到认输那一轮                    |
| `lone_wolf`     | 高分独狼   | 高评分钱包净买达标                         | 净买跨线时刻                        |
| `early_winner`  | 早期赢家   | 早期赢家渠道钱包净买达标                   | 净买跨线时刻                        |
| `confluence`    | 信号共振   | ≥2 个检测族、≥2 个不同钱包先后看多同一结果 | 条件补齐时刻的下界（第 N 个族到场） |
| `cohort_follow` | 同批新钱包 | ≥3 个同批出生的新钱包同向净买达标          | 组内最后一笔成交时刻                |
| `heavy_order`   | 合单巨额   | 单个白名单钱包一张合单的合计达标（影子档） | 合计过线那一笔的成交时刻            |
| `segment`       | 分段优选   | 单个白名单钱包一笔买入落在每周重推通过的分段 | 那一笔成交时刻                      |

| `code`（认档用它）             | 档名         | source          | 反向 |
| ------------------------------ | ------------ | --------------- | ---- |
| `conservative_consensus`       | 保守         | `consensus`     | —    |
| `aggressive_consensus`         | 激进         | `consensus`     | —    |
| `elite_consensus`              | 精英共识     | `consensus`     | —    |
| `heavy_consensus`              | 重仓共识     | `consensus`     | —    |
| `first_mover_consensus`        | 首发共识     | `consensus`     | —    |
| `whale_follow`                 | 巨鲸         | `heavy`         | —    |
| `mega_whale`                   | 超级巨鲸     | `heavy`         | —    |
| `elite_whale`                  | 巨鲸精英     | `heavy`         | —    |
| `lopsided_majority`            | 一边倒分歧   | `lopsided`      | —    |
| `standoff_resolved`            | 分歧解除     | `resolved`      | —    |
| `high_score_lone_wolf`         | 高分独狼     | `lone_wolf`     | —    |
| `early_winner_follow`          | 早期赢家跟投 | `early_winner`  | —    |
| `contrarian_minority`          | 逆势少数边   | `lopsided`      | 对照 |
| `inverse_whale_follow`         | 反巨鲸       | `heavy`         | ✓    |
| `inverse_mega_whale`           | 反超级巨鲸   | `heavy`         | ✓    |
| `inverse_elite_whale`          | 反巨鲸精英   | `heavy`         | ✓    |
| `inverse_standoff_resolved`    | 反分歧解除   | `resolved`      | ✓    |
| `inverse_high_score_lone_wolf` | 反高分独狼   | `lone_wolf`     | ✓    |
| `inverse_early_winner_follow`  | 反早期赢家   | `early_winner`  | ✓    |
| `relative_impact`              | 相对冲击     | `heavy`         | —    |
| `signal_confluence`            | 信号共振     | `confluence`    | —    |
| `fresh_wallet_cohort`          | 同批新钱包   | `cohort_follow` | —    |
| `whale_follow_pregame`         | 赛前巨鲸     | `heavy`         | —    |
| `whale_follow_inplay`          | 滚球巨鲸     | `heavy`         | —    |
| `skill_consensus`              | 技能共识     | `consensus`     | —    |
| `whale_follow_order_shadow`    | 巨鲸（合单影子） | `heavy_order`   | 影子 |
| `segment_pick`                 | 分段优选     | `segment`       | —    |

各档的**具体触发阈值不对外公开**（2026-09-14 起）。`source` 说明这一档属于
哪个检测器族、`reverse` 说明它是不是对照档。这些足够你把信号归类、把正向档与它的
对照档配对读；逐档门槛的确切数值不在对外契约内，也不会出现在任何响应里。
2026-09-23 新增的赛前 / 滚球巨鲸与技能共识各有一个身份字段——`phase`（`pregame`
开赛前 / `inplay` 滚球，按开赛时间切分）与 `pool`（`skill` = 只数技能池钱包）——
但 `phase` / `pool` **只出现在站内 `/api/follow` 的 `params` 里（不在本契约内）**；
契约消费方请用 `code`（`whale_follow_pregame` / `whale_follow_inplay` /
`skill_consensus`）识别这几档。

`反向 = 影子` 的「巨鲸（合单影子）」是**影子档**（2026-12-04 起，拆单聚合）：巨鲸档按合单
的版本——同一钱包、同一结果、同一方向，相邻成交间隔不超过合单引擎设的间隔（默认 120 秒）的
几笔并成一张，合计过线就算。它只做纸面记录，**不推送**：不会出现在 `GET /api/signals`、webhook、§4 实时状态表和
key 的信号目录里，`heavy_order` 这个 `source` 取值也就不会出现在任何响应里。列在这里只为
档位码登记完整。

`反向 = ✓` 的档与被它镜像的那档**共用同一套检测参数**，只是信号触发时买相反
一边——所以两者必须成对读：正向档显著而对照档不显著，结论才立得住。
`逆势少数边`（标「对照」）是 `一边倒分歧` 的对照组，跟的是同一批市场的少数边。

各档持仓会重叠，**战绩不可跨档相加**。当前对外放开的档见 §4 实时状态表。

**档位会自动退役**（2026-12-24 起）：一档的纸面跟单结算满 200 笔（近 30 天，不满就往前补到最近 200 笔）、赢的
次数不高于按买入价本来该赢的次数，就停止推送，一天判一次。停推之后不再有新的 `entry`；停推之前发出的信号照常有
`settle`，`GET /api/signals` 里再保留 14 天。§4 的实时状态表和 `/api/record` 的 `status` 会反映出来。运营方可以
重新打开，从那一刻重新攒样本。所以请按 `code` 处理某一档不再出现的情况，不要当成报错。

#### ⚠️ 认档请用 `code`，别用 `id`

三个字段能标识一档，但**只有 `code` 该被写进你的代码**：

| 字段     | 跨部署稳定 | 可硬编码        | 说明                                        |
| -------- | ---------- | --------------- | ------------------------------------------- |
| `code`   | ✅         | ✅ **就用它**   | ASCII、每档唯一、**冻结**（发布后永不改名） |
| `name`   | ✅         | ⚠️ 可但不建议   | 中文展示名；运营改一次文案你就断了          |
| `id`     | ❌         | ❌ **绝对不要** | 数据库自增行号，换个部署就是另一档          |
| `source` | ✅         | ❌ 不唯一       | 检测器族，一族挂多档（如 `heavy`）          |

`id` 为什么不能用：它是自增行号，取决于这个库在哪个种子版本上建起来的。
全新安装的库里「超级巨鲸」是 `7`；而从早期版本一路升级上来的库里，同一档
可能是 `9`，`7` 反倒是「首发共识」。硬编码 `strategyId === 7` 不会报错，
只会**静默地把另一档的信号当成你要的那档**——这两档分属不同检测器族
（`heavy` 与 `consensus`），触发条件毫不相干。

`id` 唯一的正当用途是**同一次响应内**的分组键（`recordByStrategy` 的键就是
它）；出了这次响应就别留着它。

`code` 可能为 `null`——那是运营手工建的、尚未登记档位码的档。此时只能退回
`name` 认，或干脆跳过：上表 27 档都有 `code`。

下面这张表是本部署此刻的 `id` ↔ `code` ↔ 档名对照，`/api-docs` 页面按当前库
实时生成（源文件里为空）。排查「我收到的 id 是哪一档」时看它：

```strategy_ids
（此表由 /api-docs 渲染时按当前库实时生成；直接阅读源文件时此处为空。）
```

### 8.4 `events[]` — 动作流（webhook 载荷的拉取镜像，2026-08-31 起）

量化信号流的铁律是「告诉订阅方我们刚做了什么」。买入与兑现在这里是
**一等对称动作**：策略开仓出一条 `event: "entry"`，市场结算平仓出一条
`event: "settle"`——同一台账行结算后就是两条事件，与 `/follow` 策略详情
「操作历史」的时间线同一语义。

**逐条结构 = §10「事件体」的 `SignalEventV1`，一字不差**（服务端就是同一个
构造函数产出）。webhook 与轮询因此可以共用同一套解析器与同一个幂等去重键
`(id, event)`；从轮询迁到 webhook（或反之）零改动。

| 口径     | 规则                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 窗口     | `entry` 按 `emittedAt`、`settle` 按 `settle.settledTs`，各取近 48h；无条数上限（窗口即上限，不做静默截断）                      |
| 排序     | 按事件自身时刻倒序；同刻 `settle` 排 `entry` 前（同刻时兑现在时间线上更「新」）；再按 `id` 倒序                                 |
| 延迟层   | `delayed` tier 整段时移：结算晚于时移后基准的兑现「尚未发生」，不出现（该信号在 `active[]` 里也仍是行动项——两个口径互洽）       |
| 档位     | 与 `active[]` 相同，只含运营已放开推送（`push_enabled`）的档                                                                    |
| 与推送异 | webhook 的 `settle` 只跟着「该通道发过的 `entry`」走；`events[]` 照的是台账，不看投递状态——新订阅方第一次轮询就能拿到完整近 48h |
| 前向兼容 | `event` 值域是**开放集**（将来可能新增动作种类，如卖出）：未知值跳过别报错，新值上线前先出现在名录 `events[]`——纪律全文见 §10   |

消费建议：用 `(id, event)` 做幂等去重后，`entry` 当开仓信号、`settle` 当
平仓/对账信号。老买入（超 48h）的新结算只出 `settle` 一条，`entry` 上下文
（进场价等）已内嵌在事件体的 `paper` 块里，不需要回查。

---

## 9. 视图（拉取展示，非信号）

对 ① 大额/共识事件的折叠与汇总。规则固定（非配置），数据请求时现算。

### 9.1 `active[]` — 进行中（折叠视图）

按市场×方向折叠：同一仓位多笔成交只出一条；共识升级原地更新金额但
`formationTs` 保持最初形成时刻；两侧都有聪明钱时合并为一条 `split`。

三种 `kind`：

| kind        | 判据（固定）                      | 读法                              |
| ----------- | --------------------------------- | --------------------------------- |
| `consensus` | ≥2 白名单钱包净买同一结果         | 最强方向                          |
| `split`     | 两个对立结果上都有白名单钱包      | 警告，无方向（`outcome` 恒 null） |
| `heavy`     | 单个白名单钱包单笔 ≥`heavyMinUsd` | 单人观点；已有共识时被抑制        |

| 字段           | 类型                         | 中文名   | 说明                                             |
| -------------- | ---------------------------- | -------- | ------------------------------------------------ |
| `key`          | string                       | 去重键   | `<conditionId>\|<outcome>`；split 为 conditionId |
| `kind`         | `SignalKind`                 | 种类     | 见上表                                           |
| `conditionId`  | string                       | 市场 ID  | —                                                |
| `title`        | string                       | 市场问题 | —                                                |
| `slug`         | string                       | 市场短名 | 缺失时空串                                       |
| `eventSlug`    | string                       | 事件短名 | 别拿它当市场链接                                 |
| `category`     | string \| null               | 一级分类 | —                                                |
| `subcategory`  | string \| null               | 二级分类 | —                                                |
| `formationTs`  | number                       | 形成时刻 | 判断新鲜度用它                                   |
| `outcome`      | string \| null               | 方向     | split 恒 null                                    |
| `outcomeIndex` | number \| null               | 方向序号 | —                                                |
| `asset`        | string \| null               | 代币 ID  | —                                                |
| `walletCount`  | number                       | 钱包数   | split 为两侧之和                                 |
| `netUsd`       | number                       | 净买入   | split 为两侧之和                                 |
| `avgPrice`     | number                       | 成本基准 | split 恒 0                                       |
| `wallets`      | `{wallet,netUsd,avgPrice}[]` | 钱包明细 | 按净买降序                                       |
| `sides`        | 数组（仅 split）             | 双边明细 | 每侧同 wallets 外加 outcome/asset                |

### 9.2 `settled[]` — 已结算（认账视图）

近 3 天，同一市场×方向取最新一条，最多 20 条。**与 `active[]` 同构**：
身份/仓位字段同名同义（可用 `key` 对上号、复用同一卡片组件），差别只在
末尾三项：

| 字段         | 类型    | 中文名   | 说明                      |
| ------------ | ------- | -------- | ------------------------- |
| `entryPrice` | number  | 进场价   | 等同 active 的 `avgPrice` |
| `won`        | boolean | 是否命中 | —                         |
| `settledAt`  | number  | 结算时刻 | —                         |

同一条信号可同时出现在 `active[]` 与 `settled[]`（窗口口径不同）——同
`key` 是同一笔仓位的两个阶段。

### 9.3 `record30d` — 30 天战绩（汇总视图）

⚠️ **五个字段全是「条数」量纲，不是百分比。**

| 字段      | 中文名           | 说明                                        |
| --------- | ---------------- | ------------------------------------------- |
| `settled` | 已判定条数       | 分母                                        |
| `wins`    | 命中条数         | 分子                                        |
| `implied` | 市场预期命中条数 | Σ 各信号赢面的隐含概率                      |
| `excess`  | 超额条数         | `wins − implied`                            |
| `sd`      | 噪音标准差       | `√Σ p(1−p)`，判断 excess 是否显著的唯一尺子 |

示例：`{"settled":1799,"wins":1066,"implied":1051.3,"excess":14.7,"sd":19.3}`
——市场预期中 1051.3 条，实际多中 14.7 条，噪音 σ=19.3，**在运气范围内**。

展示要求：命中数旁必印 `implied`；`|excess| < 2×sd` 必须写「仍在运气范围
内」；`settled < 5` 标「样本不足」；禁止单日胜率/连对天数类表述。

`recordByStrategy`（§8）量纲与展示要求同此。两份战绩口径不同
（①动向 vs ②各档纸面），**不可比也不可加**。

---

## 10. `POST <你的端点>` —— Webhook 推送（`realtime` tier 专属）

由运营者代为登记你的端点：接收 URL + ≥16 字符 HMAC secret + 勾选的推送
类型。规则：

- 不勾 = 仅 ② 策略事件（历史默认）；① 各类型须显式勾选：`large`、`consensus`、`discovery`，
  以及合单事件 `order`（§25，要 `large` 范围）；
- ① 类型可**按定义细分**订阅（如只订「巨额 ≥$500k」档），事件体不变、
  只是子集；
- 勾选须在 key 订阅范围内，越界登记当场被拒；
- ① 类型的全局开关（§4）仍是产出前提。

### 请求头

```http
POST <你的 URL>
content-type: application/json
x-signature: sha256=<hex hmac-sha256(secret, 原始 body)>
x-signal-id: <事件 id>
x-signal-event: entry | settle | bus
```

### 事件体

② 策略事件 `SignalEventV1`（`event: "entry" | "settle"`）：

```typescript
interface SignalEventV1 {
  v: 1;
  id: number; // strategy_signals.id
  event: "entry" | "settle";
  emittedAt: number;
  // 按 code 分派；id 是部署本地行号、name 是中文展示名（§8.3）
  strategy: {
    id: number;
    code: string | null;
    name: string;
    source: string;
  };
  market: {
    conditionId: string;
    title: string;
    slug: string;
    eventSlug: string;
    category: string | null;
    subcategory: string | null;
    outcome: string;
    outcomeIndex: number | null;
    asset: string | null;
  };
  signal: {
    formationTs: number;
    referencePrice: number | null;
    walletCount: number | null;
    totalNetUsd: number | null;
  };
  paper: {
    entryPrice: number | null;
    sizeUsd: number | null;
    chaseCents: number | null; // (entry − reference) × 100
    latencySec: number; // emittedAt − formationTs
  };
  record: SignalRecord | null; // 量纲见 §9.3
  settle: {
    settledTs: number;
    exitPrice: number | null;
    won: boolean | null;
    realizedPnl: number | null;
  } | null; // entry 时为 null
  notice: string;
}
```

⚠️ **前向兼容纪律：`event` 值域是开放集，未知值必须跳过，不能报错。**
今天是 `entry`/`settle`，将来可能新增动作种类（例如主动卖出 `exit`——届时
会带自己的数据块，模式同 `settle` 块的「非该事件时为 null」）。三条义务：

- **未知 `event` 值：跳过并记日志，别抛错。** 尤其 webhook 端：回 `4xx` =
  永久拒收（§「投递语义」，按毒消息处理不再重试）——用严格枚举校验未知值
  再拒收，等于让每一种未来动作对你**静默丢失**。
- **别把 `event` 写成硬闸。** 照抄本结构做校验时，`event` 请当 string 收、
  已知值分发、未知值走丢弃分支（与下方 `strategy.code` 的 `default` 分支
  同一纪律）；不要用 `z.enum(["entry","settle"])` 这类封闭枚举直接拒收。
- **新动作先进名录，再进通道。** 上新动作种类前，你名录里该档的
  `events[]`（§4.1）会先出现新值——想第一时间感知，diff 名录即可，
  不必盯公告。

⚠️ **handler 里请按 `strategy.code` 分派。** `strategy.id` 与 §8 的是同一个
值，同样是**部署本地**的自增行号——`switch (ev.strategy.id)` 写成数字的话，
换一个部署、或本部署重建过库，同一个 `case` 就会静默地接到另一档的信号。

```javascript
switch (ev.strategy.code) {
  case "mega_whale":
    /* 单笔 BUY ≥$150k */ break;
  case "inverse_mega_whale":
    /* 同一笔单，买对面 */ break;
  default: /* 未知档位码 = 我们新加了档；忽略即可，别抛错 */
}
```

连通性测试事件（§10 的 `action:"test"`）的 `id`、`strategy.id` 均为 `0`，
`strategy.code` 为 `null`——三个哨兵任取其一都能识别并丢弃。

① 原始事件 `BusEventV1`（`event: "bus"`）：

```typescript
interface BusEventV1 {
  v: 1;
  event: "bus";
  id: number; // bus_signals.id
  bus: BusSignal; // 与 §7 的 bus[] 单条完全同形
  notice: string;
  links?: { trade: string | null }; // 只发给挂了合作方的 key（2026-12-17）
}
```

**合作方的 `links`**（2026-12-17）：运营者可以给一把 key 挂一个合作方（下单机器人、交易终端），存它自己的
下单链接参数（builder 码或推荐参数）。挂了的 key 收到的每条事件多一个 `links.trade`：带它参数的 Polymarket
事件页链接，这件事没有事件 slug 时是 `null`。**没挂合作方的 key 收到的载荷逐字节不变**，这个字段根本不
出现。实时流（§24）的 `item`、`order` 同一条规矩。

「完全同形」不是承诺而是事实：推拉两条路径嵌的是**同一份** zod schema
（`lib/signalBus.ts` 的 `BusSignalSchema`），并有一条从真实数据现算字段集的
回归测试钉着 —— 给 `bus[]` 加字段而漏掉 webhook 这条路，测试会先红。

幂等去重键 `(id, event)`——两类事件 id 来自不同表，但 `event` 不同，
二元组永不碰撞。

### 验签（Node.js）

```javascript
import { createHmac, timingSafeEqual } from "node:crypto";

// 必须用原始 body 字符串验签，不能 parse 后再 stringify。
function verify(rawBody, header, secret) {
  const expected =
    "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(header ?? "");
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

### 投递语义

| 事项       | 行为                                             |
| ---------- | ------------------------------------------------ |
| 交付保证   | at-least-once，按 `(id, event)` 去重             |
| 超时       | 5 秒；请先回 2xx 再做重活                        |
| 成功       | 任意 2xx                                         |
| `4xx`      | 永久拒收，该条不再重试                           |
| `5xx`/网络 | 瞬态，30 秒节奏重试                              |
| 熔断       | 连续失败 10 次停用端点并通知运营者               |
| 补发窗口   | `entry` 6 小时 / `settle` 7 天 / `bus` 1 小时    |
| `bus` 特有 | 不回灌（只投登记后的事件）；每端点每轮最多 10 条 |
| 引擎停跳   | 投递整体冻结                                     |

---

## 11. 失败语义

服务端内部异常时不返回 5xx，而是 `200` + 空 feed + `healthy: false` +
`error` 字段。**字段集合与成功响应一致**，你不需要为失败分支准备另一套
类型。

`healthy === false` 时必须：顶部提示中断；冻结时间戳（「3 分钟前」改
「截至 HH:MM」）；隐藏「去交易」等行动入口。

---

## 12. 频率、拓扑与现价

- 每分钟拉 1 次即可（服务端缓存 30s）。
- 本服务不承接终端 App 直连。正确拓扑：

```
WhaleWatch ──1 次/分钟──▶ 你的后端（缓存+你的鉴权）──▶ 你的客户端
```

- key 放服务端，不下发客户端。
- **现价不从本接口取**：用 `asset` 直连
  `wss://ws-subscriptions-clob.polymarket.com`。本服务只给成本基准
  （`avgPrice` / `referencePrice`）；追高闸门 = 实时价 − 成本，红线 10¢。

---

## 13. 公开端点（无需 key）

### `GET /api/record`

已**公开发布**信号的战绩与存证（分母只含发过的信号，与 §8 的全量纸面
履历口径不同，不可混用）。

```typescript
interface RecordFeed {
  updatedAt: number;
  strategies: {
    id: number; // 部署本地自增行号，别硬编码（§8.3）
    code: string | null; // 跨部署稳定的档位码 ← 认档用它
    name: string;
    source: string;
    pushedCount: number; // 已发布总数（含未结算，全部时间；别和近 30 天的 record 放在一起读）
    record: SignalRecord; // 量纲见 §9.3
    realizedPnl: number | null; // 与 record 同一批行的纸面盈亏合计，美元
    //   ↑ 咬 record 的同一个行集合（30d 窗、已发布、已结算、有入场价）——
    //     两个数并排展示，出自不同分母就是两本账。
    //     null = 判不了，不是 0：行集合为空，或其中任一行缺 realized_pnl；
    //     少一行的和是错的和，不是「部分的和」。
    windows: {
      // 三段时间，顺序固定（2026-12-24 追加，additive）。
      key: "30d" | "90d" | "all";
      days: number | null; // 全部时间为 null
      pushed: number; // 这段时间里已发布的条数（含未结算）
      record: SignalRecord;
      realizedPnl: number | null; // 口径同外层
    }[]; // 一段里的几个数都按发出时刻框同一批信号；"30d" 就是外层的 record / realizedPnl
    settledRecent: {
      id: number;
      conditionId: string;
      title: string;
      outcome: string;
      entryPrice: number | null;
      exitPrice: number | null;
      won: boolean | null;
      realizedPnl: number | null;
      settledAt: number;
    }[]; // 最多 10 条
    status: "active" | "leading" | "retired" | "paused"; // 这一档现在的状态（2026-12-24 追加，additive）
    //   leading = 推送中，而且目前领先：结算满 100 笔、赢过买入价对应的预期、超出最多的一档，最多一个
    //   retired = 结算满 200 笔没有赢过预期，已自动停推，后台继续记；paused = 运营方关掉了推送
    retired: {
      at: number; // 停推时刻，unix 秒
      settled: number; // 停推时的读数（纸面跟单的结算，不是上面 record 的分母）
      wins: number;
      implied: number;
    } | null; // 没有退役是 null
  }[]; // 顺序：leading 在前，其余按 id，停推的在后
  digest: { day: string | null; tail: string | null }; // 存证链尾
  digests: {
    // 逐日存证行，最近 30 天，按 day 倒序（2026-09-07 追加，additive）。
    day: string; // 该批信号所属的 UTC 日
    digest: string; // 该日链式 sha256
    prev: string; // 该日复算的起点（= 表里上一条的 digest；首条为 "genesis"）
    count: number; // 进入该日摘要的已发布信号条数
    paramsDigest: string | null; // 规则集指纹，见下
    createdAt: number;
  }[];
}
```

`digest` 为每 UTC 日的链式 sha256 摘要链尾，可复算验证「先发布后结算、
未删改」。限流：每 IP 60 次/分钟，超限 `429`。

**怎么复算（2026-09-07 起真的可以执行了）。** 逐条 preimage 是
`前值|id|档名|市场|方向|发布时刻|入场价`（无入场价写字面量 `null`），按
`id` 升序链式 sha256，起点取该日的 `prev`。所需的 `id` 由
`/api/dataset/record.csv` 的 `signal_id` 列提供——那一列同批追加，**此前
公开导出里根本没有 id，于是那句「可复算验证」谁也执行不了**。

现成两条路：`npx tsx scripts/verify-digest.ts <baseUrl>`，或 `/record` 页
「自己验一遍存证链」折叠块（浏览器 WebCrypto，服务端零参与——由被验证方跑的
验证器证明不了任何事）。

**摘要在 06:00 UTC 结算**，不是零点：投递有延迟档，23:50 发出的信号可能在
次日 00:20 才 `sent`。过了 entry 补发窗口（6h）昨日成员集结构上冻结，复算
才是确定的。因此 `count` 与导出行数不一致时，**方向有意义**：导出行数少于
`count` = 有行被删（要报的那个方向）；多于 `count` = 摘要算完后才投递成功
（2026-09-07 之前的历史遗留，之后不该再出现）。

`paramsDigest` 是**规则集指纹**：全部档位参数 + 事件线阈值档 + 每一个进过
`config_history` 的运营设置，规范化后取 sha256。它**刻意不链式**——同一套
规则每天必须给出同一个值，读者才看得出「这天规则动过」。它能证明的只有
「参数在哪一天变过」；参数**是什么**不公开（阈值是一套知道了就能规避的规则集，
与可验证的战绩是两回事），完成核对需运营者出示原值。`null` = 该日无记录。

### `GET /api/health`

`200` = 全部引擎循环正常心跳；`503` = 有停跳。适合挂 uptime 监控。
返回 `{ok, nowSec, loops[], staleLoops[], startedAt}`。

### `GET /api/display-loops`

展示型循环（2026-11-04）：持仓快照、组合单收录、未平仓量快照、重仓市场结算进度、行情快照五条循环**刻意
不打心跳**——它们只喂展示页（§18 的持仓榜与它的 `settlement`、组合单雷达，§20 的持仓变动流，
`/api/pulse` 的 `oi`，站内的全市场总表 `/markets`），停了不该
让 `/api/health` 变 `503`、冻结对外投递。这里单独答它们的上一轮和数据时刻，`/status` 页「展示页
的数据」一块渲染的就是本响应。**不是存活探针**：有循环过期也答 `200`，判过期看 `stale` /
`staleLoops`。零上游调用。

```typescript
interface DisplayLoopsReport {
  nowSec: number;
  engineStartedAt: number | null; // 本次引擎进程的启动时刻；null = 引擎从没在这个库上跑过
  loops: DisplayLoopStatus[]; // 目前是这五条
  staleLoops: string[]; // 过期的 loop 名
}
interface DisplayLoopStatus {
  loop: "smart_positions" | "combos" | "oi_snapshot" | "settlement_watch" | "market_snapshot"; // 开放集
  lastOkAt: number | null; // 页面上的数据最近一次更新成功的时刻；null = 还没有过
  ageSec: number | null; // nowSec − lastOkAt
  dueBy: number | null; // 还不算过期的最后一刻；null = 判不了（引擎从没在这个库上跑过）
  stale: boolean; // nowSec > dueBy
  missing: boolean; // 这个库上还没有这条循环的任何记录（没跑完过一轮，也没有数据）
  run: {
    startedAt: number;
    finishedAt: number;
    unit: "wallets" | "lookups" | "markets"; // total / failed 的单位，开放集
    total: number;
    failed: number;
    wholeFailed: boolean; // 整轮没成（见下）
  } | null; // 上一轮；没跑完过一轮为 null
}
```

过期线就是各页面自己标「数据旧了」的那一条，不另立口径：

| `loop`             | `lastOkAt` 取的是                              | 过期线                | `run.unit` 数的是                     |
| ------------------ | ---------------------------------------------- | --------------------- | ------------------------------------- |
| `smart_positions`  | 最新一张持仓快照（池子空的那一轮算成了）       | 3 小时                | `wallets`：要拍的钱包（池子去掉做市） |
| `combos`           | 最近一次读到成交流                             | 15 分钟               | `lookups`：这一轮查腿和刷新的次数     |
| `oi_snapshot`      | 最新那天快照的读数时刻                         | 那天的下一天 UTC 4 点 | `markets`：这一天要读的市场           |
| `settlement_watch` | 最近一轮成功的查询（没有到点的那一轮也算成了） | 30 分钟               | `markets`：这一轮查的市场             |
| `market_snapshot`  | 全市场总表里最新一行的读数时刻（见下）         | 20 分钟               | `markets`：这一轮要读的 1,000 个市场  |

还没有过一次成功的（新库，或一直失败），从引擎这次启动算起，过了同样的宽限才判过期
（未平仓量等到启动那天的下一天 UTC 4 点）。`wholeFailed`：持仓一个钱包都没取到；组合单
这一轮没读到成交流（没收新的）；未平仓量这一天一个市场都还没存下；结算进度这一轮查的市场
一个都没查到；行情快照这一轮一行都没写进总表。上一轮有失败但数据
还没过期，`stale` 照样是 `false`。上一轮里给运维看的原始报错不出。

行情快照每 5 分钟一轮：把 Polymarket 上 24 小时成交最大的前 1,000 个开着的市场读一遍，
`run.total` 固定是 1,000。读完的一轮 `failed` 是 0（上游的列表不满 1,000 个也算读完）；读到
一半出错或超时的那一轮，已经读到的照样写进总表，`failed` 是到 1,000 还差的那部分。`lastOkAt`
是总表里最新一行的读数时刻，跟着写进去的行走，所以连着几轮都只读到一部分时 `stale` 仍是
`false`，要看 `run.failed`。

### `GET /api/continuity`

数据连续性 · 30 天起算时钟。逐 UTC 日重建监控的覆盖/断档史（60 天窗）并给出
当前不间断覆盖段的读数——README 路线图承诺「30 个不间断交易日后重推所有
阈值」，这条端点就是那口钟，**起算日由数据自己说话**（当前连续段的第一天），
不靠人工宣布。`/status` 页的连续性区渲染的就是本响应。

判定材料是共识循环逐轮落库的实测时间戳（每 5 分钟一轮，窗口拉取成功才计）。
相邻两轮间隔超过 `tolSec`（20 分钟，与 `/api/health` 判停跳同一把尺）记断档；
跨午夜的断档两天都不计入；记录起点日若从中途开跑记 `partial` 不计入。全部
判定取保守方向——这口钟宁可少计一天，不能多计一天。

```typescript
interface ContinuityReport {
  gateDays: number; // 30
  tolSec: number; // 1200 —— 断档容忍阈值（秒）
  recordStartDay: string | null; // 全表最早记录所在 UTC 日；null = 从未有记录
  days: {
    day: string; // UTC yyyy-mm-dd
    status: "covered" | "gap" | "partial" | "pre" | "pending";
    cycles: number; // 当日落库轮次（满覆盖 ≈ 288）
    maxGapSec: number; // 触碰本日的最长断档；0 = 无
  }[]; // 旧 → 新共 61 条，最后一条恒为今天（pending）
  streakDays: number; // 截至昨天的连续覆盖日数 = 时钟读数
  streakStartDay: string | null; // 起算日（UTC）
  streakClipped: boolean; // 连续段打满 60 天展示窗，真实值可能更长
  todayCoveredSoFar: boolean; // 今天到目前为止无断档
  gateReached: boolean; // streakDays ≥ gateDays
}
```

### `GET /api/dataset/record.csv`

已发布信号的**全量**结算台账 CSV（与 `/api/record` 同一分母：存在 sent entry
投递的信号；未结算行也导出，`won` 留空——分母诚实）。逐行字段：
`emitted_at_utc, formation_at_utc, strategy_code, strategy_name, condition_id,
outcome, title, entry_price, settled, won, exit_price, realized_pnl,
settled_at_utc, signal_id`。头三行是 `#` 注释（license / 生成时刻与行数 /
完整性说明），pandas 用 `pd.read_csv(url, comment="#")` 读。

`signal_id` 于 2026-09-07 **追加在末尾**（按位置解析的消费方不受影响）：
存证链以它为 preimage 输入，缺这一列时链无法复算。

许可 **CC BY 4.0**，署名 whalewatch.wired.fund。防篡改校验走 `/api/record` 的
逐日 sha256 存证链（`digests[]`，复算方法见 §13 那一节）——CSV 是便利导出，
不是存证载体。限流：每 IP 6 次/分钟。

### `GET /embed/record` · `GET /embed/status`

可嵌入 HTML 卡片（iframe 用）：`/embed/record` 是已发布信号记分卡（数据与
`/record` 页同源），`/embed/status` 是引擎状态 + 连续性时钟徽章。自包含
HTML、零脚本、60s 缓存、`noindex`，固定携带署名回链。`?theme=dark` 得深色版。
复制即用的嵌入代码在 `/record` 与 `/status` 页的「嵌入此卡」折叠块里。

```html
<iframe
  src="https://whalewatch.wired.fund/embed/status"
  width="360"
  height="96"
  style="border:0"
  loading="lazy"
  title="WhaleWatch status"
></iframe>
```

### `GET /embed/market/{cid}` · `GET /embed/oi`

2026-11-12 新增的两张可嵌入走势图卡（iframe 用），和上面两张同一套纪律：自包含 HTML、零脚本、
`noindex`、60s 缓存、固定携带署名回链，`?theme=dark` 得深色版。卡上的字是英文的。

- `/embed/market/{cid}`：一个市场第一个结果的价格走势。数据和 §23 的市场历史同源（本站自己攒的行情
  序列）：近 24 小时是 5 分钟快照，近 7 天、近 30 天是小时线，全部是日线。本站没记录的市场（不在 24h
  成交前 1,000 名，或者是短周期盘）回一张说明卡，不画图；`{cid}` 不是 `0x` 加 64 位十六进制回 `400`。
- `/embed/oi`：全站未平仓量。一条线是每 10 分钟的读数，下面的柱是每一段的净变化（近 24 小时按小时，
  别的按 UTC 日），和 `/oi` 页那张走势图同一份数。
- `?range=1d|7d|30d|all` 选区间，不给按记录长短挑：本站（或这个市场）记录不满 3 天看近 24 小时，不然
  看近 7 天。别的值当作没给。
- 画法：没读数的时段断开，不画成 0；本站开始记录之前那一段不画，卡上写从哪天开始记录。服务端不知道
  看的人在哪个时区，日子一律按 UTC。悬停一段，浏览器自己的提示框写这一段的读数（SVG `<title>`）。
- **零上游**：只读本地表，嵌入卡被看多少次都不打 Polymarket。限流和另外三张卡共用：每 IP 每分钟
  60 次、全站每分钟 300 次，超了回 `429`（纯文本）。
- 复制即用的嵌入代码在市场卡最底下和 `/oi` 页走势图下面的「嵌到别的网站」折叠块里。卡的高度是固定的，
  建议 iframe 宽 600、高 360（市场）/ 400（未平仓量）；窄于 600 时卡会跟着缩，字不会变小。

```html
<iframe
  src="https://whalewatch.wired.fund/embed/oi?range=30d&theme=dark"
  width="600"
  height="400"
  style="border:0;max-width:100%"
  loading="lazy"
  title="WhaleWatch · Polymarket open interest"
></iframe>
```

### `GET /api/dataset/index/{id}` · `GET /embed/index/{id}`

2026-12-17 新增：每日指数（站内 `/indices`，数据接口见 §23 的 `GET /api/data/index/{id}`）的公开数据集和
嵌入卡。`{id}` 是不带版本的短名：`smart-buy-share`（聪明钱买入占比）、`whale-net-inflow`（鲸鱼净流入）、
`wipeout-cost`（结算清零额，下限）、`fresh-longshot-bets`（新钱包押冷门数，运营者打开公开开关之前回
`404`）。

- `/api/dataset/index/{id}`（也可以写成 `{id}.csv`）：这个指数的全部定稿行，全站和品类都在，按日子、
  范围排。头四行是 `#` 注释（许可、指数和单位、口径、生成时刻），pandas 用 `comment="#"` 读。列是
  `day_utc`、`scope`（`site` 或 `cat:<品类>`）、`value`、各分项 `parts_<键>`（键见 §23）、`version`、
  `frozen_at_utc`。只列有值的天：没有值的天不写行，也不写成 0。许可 **CC BY 4.0**，署名 WhaleWatch 并附
  链接。限流和战绩台账 CSV 共用：每 IP 每分钟 6 次。
- `/embed/index/{id}`：一天一个点的走势卡，数和 `/indices/{id}` 那张图同一份。`?range=30d|90d|all`（默认
  `90d`，别的值当作没给），`?theme=dark` 深色版，`?category=<品类>` 看品类值（只有 `smart-buy-share` 有；
  不认识的品类回 `404`）。其余和上面两张走势卡一样：自包含 HTML、零脚本、`noindex`、60s 缓存、署名
  回链、零上游、同一份限流。建议 iframe 宽 560、高 300。

```html
<iframe
  src="https://whalewatch.wired.fund/embed/index/smart-buy-share?range=90d"
  width="560"
  height="300"
  style="border:0;max-width:100%"
  loading="lazy"
  title="WhaleWatch · Smart-money buy share"
></iframe>
```

### `GET /embed/smart-money/{cid}`

2026-12-17 新增，给合作方（下单机器人、交易终端）嵌进自己页面的小组件：一个市场的聪明钱两边（和市场卡
「筹码」那一格同一份：本站聪明钱池的持仓快照，一个钱包只算一边，两边都有仓的算对冲、不算），和这个市场近
7 天最近 5 笔大单。底下一个「Trade on Polymarket」按钮和「Data from WhaleWatch」署名。

- `?partner=<合作方编号>`：按钮带这个合作方自己的下单参数（运营者在管理页登记），署名旁边写它的名字。编号
  不对、不存在就用本站的链接参数，**不报错**。
- `?theme=dark` 深色版。其余和走势卡一样：自包含 HTML、零脚本、`noindex`、60s 缓存、署名回链、零上游、同一
  份限流。本站对这个市场什么读数都没有时给一张说明卡，不画按钮。建议 iframe 宽 420、高 360（宽 320 时高 400）。

```html
<iframe
  src="https://whalewatch.wired.fund/embed/smart-money/0x…?partner=3"
  width="420"
  height="360"
  style="border:0;max-width:100%"
  loading="lazy"
  title="WhaleWatch · smart money"
></iframe>
```

### `GET /api/pulse`

市场脉搏：`market_daily` 每日聚合（UTC 收盘后重建昨日 24h 窗口）之上的两份
读物——**异常市场日榜**（四个可解释分量：量能异动/单边度/鲸鱼占比/日内价移，
加权合成 0–100 分，分量逐项返回）与**小单 vs 鲸鱼方向分歧**（$2k–10k 桶与
≥$50k 桶的净买方向背离，双边材料性门槛 $5k/$50k）。`latestDay`/`dayCount`
自述数据新鲜度与底座厚度；`truncated` 为真时该日数字是下界。口径细节见
`/pulse` 页脚注。

2026-08-28 起 payload 追加 `conviction` 键（**确信指数**，additive，按
「忽略未知字段」纪律老消费方零影响）：品类×日的激辩度 0–100（高 = 激辩/恐慌，
低 = 确信，VIX 语义），`categories[]` 每项含 `key`（gamma 一级分类原值，空串 =
未分类桶）、`score`、四分量 `components`（`contest` 阵营对峙 / `divergence`
小单鲸鱼对立 / `priceMove` 价格动荡 / `volSurge` 量能异动，各 0–1）、
`volumeUsd`/`markets`、`volBaselineDays`（<3 = 量能分量用的是横截面分位）与
≤30 天的逐日 `series`。品类日总量 <$10k 不给分；服务端现算失败时该键为
`null`——消费方必须判空。

2026-11-13 起 `conviction` 里再追加 `site`（**全站确信指数**，additive）：同一个公式，
把所有品类的市场并成一桶——`score`、四分量 `components`、`volumeUsd`/`markets`、
`volBaselineDays`（全站自身基线不足 3 天时量能分量按 0.5 算）与最近 ≤90 个有日聚合的
日子的逐日 `series`（全站日总量 <$10k 的日子缺席）。最新日全站不过门槛时为 `null`；
2026-11-13 以前的缓存 payload 里没有这个键，消费方按缺席处理。`/pulse` 顶上的仪表和
90 天走势读它。

2026-08-28（同日第二批）再追加三处 additive：`top[]` 每行新增
`washRatio`（同钱包当日买卖配对量 ×2 ÷ 总量，判定材料上线前的日份为
`null`）；顶层新增 `ghosts[]`（**无鲸异动**：价移 ≥10¢ 且当日单笔最大
<$10k 的市场，含 `moveCents`/`maxFillUsd`/`washRatio`，材料未采集的老日份
永不进榜）与 `washTop[]`（**洗量榜**：`washRatio ≥ 0.2` 且量 ≥$10k，含
`washUsd` 单腿配对量——中性结构描述，非操纵指控）。

2026-11-03 再追加 `oi` 键（**未平仓量日增减**，additive，`/pulse` 的 06 标签页）：
引擎每天 UTC 0 点后给近 3 天有成交的市场各读一次未平仓量，相邻两天相减，再和那天
的成交比——同样 $100 万成交，分得出是新开了仓还是旧仓换了手。`status` 为
`none`（还没有快照）/ `waiting`（还没有相邻两天）/ `ok`；`day` 是增减覆盖的那个
UTC 日；`netChange` / `inflow` / `outflow` 是汇总；`rising[]`（涨得最多）与
`busiest[]`（那天成交最大）各最多 30 行，每行含 `conditionId` / `title` /
`category` / `oiStart` / `oiEnd` / `change` / `changePct` / `volumeUsd`（那天单笔
≥$2k 的成交合计；那天还没聚合为 `null` = 不知道，不是 0）/ `ratio`（增减 ÷ 成交）/
`reading`（`new_money` 新钱进场 / `mixed` / `turnover` 只是换手 / `outflow` 资金
撤出 / `null` 不判；开放集）。`stale` / `windowOff` / `volumeMissing` 自述读数可不
可信，`skippedNegRisk`（负风险盘的读数跟价格动，不排）/ `skippedUnknown` /
`noBaseline` 报没排进来的个数。**零上游**（读引擎拍的 `market_oi` 快照）；现算
失败降级 `null`，消费方须判空。只是展示，不进信号与战绩。

2026-11-04 起 `oi.rising[]` 与 `oi.busiest[]` 每行追加 `trend`（additive）：截至 `day` 的近
7 天走势——首尾差、涨跌平各几天、连涨 / 连跌几天、最大一天占多少，与 §21 `ranges[]` 的一项
同形同义（只是没有 `range`）。只给上榜的行；同样零上游。

### `GET /api/calibration`

市场校准研究：按 10¢ 赔率带对比「市场隐含概率」与「实际发生率」，整体 +
一级分类分组（样本 ≥30 才成组）。**这不是本站信号的战绩**——样本是 alert
时点的市场价格观察。置信区间按市场数聚簇（同市场多条 alert 是同一次随机
事件的复制品）。选择偏差声明见 `/calibration` 页——引用本数据请带上它。

### `GET /api/upstream`

上游健康度（2026-11-03）：Polymarket Data API 自报的数据延迟（`/v2/status`）。
页面数字看起来旧的时候，用它分清「上游慢了」与「本站的循环停了」——后者仍看
`/api/health`。全站共用一份读数，60 秒内不重问；状态接口没答上来也是一份读数
（`verdict: "unreachable"`），永不 5xx。

```typescript
interface UpstreamStatus {
  checkedAt: number; // 本站问上游的时刻
  verdict: "ok" | "slow" | "stale_snapshot" | "unmeasured" | "unreachable"; // 开放集
  error: string | null; // 没答上来时的原因
  freshness: {
    computedAt: number | null; // 上游快照的生成时刻（判断新旧一律用它）
    reportedAgeSec: number | null; // 上游自报的快照年龄，只作对照
    lagSec: number | null; // 各类数据里落后最多的那类
    worst: string | null;
    mechanisms: { name: string; ageSec: number | null; blocksBehind: number | null }[];
    cursors: number | null;
    maxSyncedBlock: number | null;
    minSyncedBlock: number | null;
    mostLagged: { source: string; behindMax: number | null } | null;
  } | null;
  thresholds: { slowLagSec: number; staleSnapshotSec: number }; // 120 / 600，本站定的线
}
```

`slow` = 上游落后超过 `slowLagSec`，告警与页面数字会跟着晚；`stale_snapshot` =
上游快照本身比 `staleSnapshotSec` 还旧，现在的延迟判不了。

### `GET /api/upstream/history`

上游延迟 · 近 24 小时（2026-11-04）：引擎每分钟问一次 `/v2/status`、按上一节同一套判断记一行，
这里读近 24 小时。上一节是「此刻」，这一节答「页面关着的时候上游慢没慢过、什么时候」。
读的是引擎记下的本地行，零上游调用；引擎没在跑的那几分钟没有行（记成 `missing`）。可缓存
60 秒。曲线是画图用的大块序列，不做成 MCP 工具。

```typescript
interface UpstreamLagHistory {
  nowSec: number;
  bucketSec: number; // 60：一分钟一行
  fromSec: number; // 窗口起点（含）：现在这一分钟往前 24 小时
  firstAt: number | null; // 窗口里最早 / 最新的一行；一行都没有时 null
  latestAt: number | null;
  thresholds: { slowLagSec: number; staleSnapshotSec: number }; // 与 /api/upstream 同一组线
  summary: {
    expected: number; // 从最早一行到现在应有的分钟数（这一分钟还没记的不算）
    recorded: number; // 记下了的分钟数 = ok + slow + unmeasured
    ok: number;
    slow: number;
    unmeasured: number; // 记下了但判不了：快照旧了、上游没报延迟、接口没答上来
    missing: number; // expected − recorded：引擎那一分钟没在问
    medianLagSec: number | null; // 只算量到了（ok / slow）的分钟
    maxLagSec: number | null;
    maxLagAt: number | null;
  };
  spans: {
    kind: "slow" | "unmeasured" | "missing"; // 开放集
    from: number; // 第一分钟和最后一分钟（分钟起点，两头都含）
    to: number;
    minutes: number;
    maxLagSec: number | null; // slow 才有
  }[]; // 连续的异常时段，新的在前，最多 8 段
  spanCount: number; // 一共几段
  points: {
    at: number; // 分钟起点
    verdict: "ok" | "slow" | "stale_snapshot" | "unmeasured" | "unreachable"; // 开放集
    lagSec: number | null; // 量到了（ok / slow）才有
    worst: string | null;
  }[]; // 旧 → 新，最多 1,440 个；没有行的分钟不出现
}
```

判不了与没记录的分钟没有延迟值，画图时请断开，别连线跨过去——那几分钟上游是什么样子，
本站不知道。

### `GET /api/record/radar`

结算雷达（2026-11-03）：已**公开发布**、还没结算的信号，所在市场走到 UMA 结算的
哪一步。全站一份，2 分钟缓存；每次最多查 60 个市场（每个 1 次 `/v2/resolutions`，
按阶段缓存）。限流：每 IP 30 次/分钟。

```typescript
interface SettlementRadar {
  updatedAt: number;
  pendingMarkets: number; // 有已发布未结算信号的市场数（含超出上限没查的）
  checkedMarkets: number;
  counts: Record<string, number>; // 按阶段计数，外加 missing（上游没记录）/ failed（没查到）
  upcoming: RadarRow[]; // 提议在挑战期内，按预计结算时间排
  contested: RadarRow[]; // 被质疑、等重新提议，或已交 UMA 投票
}
interface RadarRow {
  conditionId: string;
  title: string;
  phase: string; // 与 §19 结算进度同一套阶段，开放集
  status: string;
  verdictIndex: 0 | 1 | null; // 提议落在的结果下标；五五开或读不出为 null
  verdictSplit: boolean;
  verdictLabel: string | null;
  alignment: "with" | "against" | "split" | "mixed" | null; // 提议与本站信号押的那边比
  contested: boolean;
  extendedReview: boolean;
  expectedAt: number | null;
  updatedAt: number | null;
  signals: {
    outcome: string;
    strategies: string[]; // 档名（展示用，运营可改）
    codes: (string | null)[]; // 同序的档位码 ← 认档用它（§8.3）
  }[];
}
```

**只展示，不改战绩**：信号的结算仍只认 gamma，雷达上「上游已结算」的市场也只是
计数。上游出错时整个响应是 `500` + `{upcoming: [], contested: [], error}`。

### MCP Server（AI agent 接入）

仓库自带 MCP（Model Context Protocol）server，把上述端点暴露给 Claude Code /
Claude Desktop / 任何 MCP 客户端：

```bash
claude mcp add whalewatch -e WHALEWATCH_API_KEY=<你的key> -- npx -y whalewatch-mcp
```

公开工具（`get_health` / `get_continuity` / `get_record` / `get_pulse` /
`get_upstream_status` / `get_display_loops` / `get_settlement_radar`）无需 key；带 key 的工具
（`get_signals` / `list_signals` / `get_market_card` / `get_holdings_board` /
`get_holdings_moves` / `get_combo_radar` / `get_big_winners` / `get_market_oi_history` /
`get_market_holders` / `get_market_resolution` / `get_wallet_pnl`）读 `WHALEWATCH_API_KEY`。
自托管部署用 `WHALEWATCH_BASE_URL` 指向自己的基址。每个工具对应本文一个端点，
不发明新语义；复盘（`/api/market-card/{cid}/replay`）与上游延迟曲线（`/api/upstream/history`）
是画图用的大块序列，不做成工具。登记到 MCP 官方目录用的
名字是 `io.github.kydlikebtc/whalewatch`，登记文件是仓库里的 `mcp/server.json`。

---

## 14. `GET /api/market-card/{cid}` —— 按需查询 · 市场深度卡

**这是与「信号」并列的另一类端点**，不是 `/api/signals` 的一部分——它没有事件
id、不可被推送、也不是任何事件的折叠（§6 的判据）。你点名一个市场，我们现算一份
答案。路径里的 `{cid}` 就是市场的 `conditionId`（`0x…`）。

需 key 范围含 `market`，且 **`realtime` tier 专属**。回答的是「用户正要在这个
市场下单，此刻盘面长什么样」：谁在买、多强、成本多少、有没有分歧、我们历史上
在这里发过什么信号、准不准。

> **一张延迟 30 分钟的盘面回答不了「我现在该不该进」** ——所以延迟档拿不到它，
> 这是范围问题不是字段阉割（`delayed` key 的 `/api/signals` 字段仍一个不少）。

深度卡自身只读成交窗口。市场卡上另外三段——持有人名单、UMA 结算进度、复盘曲线——
是**点了才取**的子段，挂在 `/api/market-card/{cid}/holders`、`/resolution`、
`/replay`，同一个 `market` 范围，见 §19。

### 与「信号」类端点的根本差别（先读这一段）

|            | `/api/signals`                   | 本端点                       |
| ---------- | -------------------------------- | ---------------------------- |
| 数据来源   | 全部已持久化状态，**零上游调用** | **按需打上游**（成交窗口）   |
| 突发流量   | 永远挤不占引擎预算               | 受全局预算约束，会背压       |
| `429`      | 不会                             | **会，且是正常工作状态**     |
| 稳定性依赖 | 只依赖我们自己                   | 额外依赖 Polymarket 公开 API |

### 响应

```typescript
interface MarketCardResponse {
  card: MarketCard; // identity / meta / brief / freshFlow / history / window / pulse
  builtAt: number; // 本卡数据的基准时刻（unix 秒）
  staleSec: number; // 响应时刻 − builtAt
  live: boolean; // true = 新鲜期内；false = 预算耗尽，发的是陈旧窗口重算的卡
  healthy: boolean; // 引擎健康位，与 /api/signals 同义
  notice: string; // 研究用途 · 非投资建议 · 只读非托管
}
```

`card.brief` 三段：`classification`（`consensus` / `disagreement` / `none`，与
全站同一套判据与门槛）、`smartFlow`（按结果分组的聪明钱**留存**敞口，逐结果给
`totalExposureUsd` / `totalNetShares`，逐钱包给 `exposureUsd` / `netShares` /
`avgBuyPrice` / `scoreBand` / `winRate` / `isMarketMaker`）、`accum`（拆单建仓
组）。另有 `freshFlow`（≤7 天新钱包的大额买入）与 `history`（我们在这个市场发过
的告警 + 验证结论）。

> 逐结果的两个合计都在**截断之前**求和。`wallets` 每个结果最多给 8 个（按敞口
> 降序），但 `totalExposureUsd` / `totalNetShares` 始终是该结果**全部**聪明钱的
> 和 —— 一边超过 8 个钱包时，合计不会缩水成「你看到的这几行之和」。

### `card.pulse`：市场脉搏视角（2026-08-31 新增）

```typescript
interface MarketCardPulse {
  day: string; // 榜单判定覆盖的 UTC 日
  category: string | null; // Polymarket 分类（空串归一为 null）
  subcategory: string | null;
  boards: ("anomaly" | "divergence" | "ghost" | "wash")[]; // 该日上了哪些榜
  anomalyScore: number | null; // 0–100，仅进入当日异常日榜前 10 才有值
}
```

两类信息，分工是重点：`category` / `subcategory` 是 **Polymarket 对市场的分类**
（这是什么市场），`boards` 是 **我们在脉搏日榜上给它的评价**（我们发现它怎么
了），判定与 `/api/pulse`（§13）同一套门槛、同一个实现，两处不会给出不同答案。

`pulse` 为 `null` = `market_daily` 里没有这个市场的任何一天（底座还没覆盖到
它），不是「它很正常」。`boards` 为空数组才是「那天它一个榜都没上」。

> ⚠️ **时间口径与 `card` 其余字段不同，不要混读。** `brief` / `freshFlow` /
> `window` 说的是**此刻**那个成交窗口；`pulse` 说的是 `pulse.day` 那个**已收盘
> 的完整 UTC 日**。今天盘中刚异动起来的市场，今天不会有 `boards` —— 这是设计，
> 不是延迟。

> `anomalyScore` 只覆盖当日异常日榜**前 10**（榜在数据层就封了 10 条）。排到第
> 11 的市场拿到的是 `null`，含义是「我们没算到那么远」而不是「它不异常」。
>
> 本段全部来自本地 `market_daily`，**不打上游** —— 它不会让这个端点更容易吃到
> `429`。

### ⚠️ `brief.settled`：市场结算后敞口一律为 0

`brief.settled` 为 `true` 时，`smartFlow` 里所有 `exposureUsd` /
`totalExposureUsd` **都是 0**，这不是「没人押」而是「已经没有人还持有」。

> **这是一次可观察到的行为变更，我们主动讲明。** 本文开头承诺「字段只增不改」，
> `settled` / `totalNetShares` 是纯新增没有问题，但 `exposureUsd` 在已结算市场上
> 的取值确实变了（原先给的是结算前的水位）。我们把它算作**修正**而非重定义：这个
> 字段的定义一直是「留存敞口」，而旧行为并不满足这个定义——它在一个持仓为零的
> 钱包上报出过 $1,829,963。若你的系统把已结算市场的 `exposureUsd` 落库或用于
> 归因，请按下表重新对齐。

原因是上游的一个硬事实：Polymarket 的**赎回是 `/activity` 上的独立
`REDEEM` 事件，永远不出现在成交流水里**。所以「还持有多少」这个量，在市场结算
之后无法从买卖推算——净股数会永久冻结在结算前的水位。我们实测过它的代价：一个
钱包买入 3,339,219 股、卖出 139,219 股，随后一次性赎回 3,200,000 股，
Polymarket 自己的持仓接口返回空，而按买卖推算出来的敞口是 **$1,829,963**。输的
一边同理虚高（结算价 0，成本价照记）。

与其发一个我们知道是假的数字，不如归零并把 `settled` 明确告诉你。判据是
`closed` 且不在 UMA 争议中（争议期赎回被卡住，仓位可能真在，故不归零）。

**结算后仍然可用的字段**：`netShares` / `totalNetShares` / `avgBuyPrice` 照旧，
它们是窗口内的成交事实，结算改变不了；`classification` 的金额也照旧，它表达的是
「窗口内投入了多少」而非「现在还押着多少」。一句话分界：

| 口径                   | 含义       | 结算后 |
| ---------------------- | ---------- | ------ |
| `exposureUsd`（敞口）  | 现在还持有 | 归零   |
| `netShares` / 分类金额 | 窗口内投入 | 照旧   |

### 为什么给的是 `scoreBand` 而不是原始分

`scoreBand` 取值 `"high"` / `"mid"` / `"low"` / `null`（未知）。

原始评分是我们内部模型的输出，会随模型迭代漂移。把一个连续值写进对外契约，等于
承诺它的语义永不变——那样我们每调一次模型，对你就是一次无声的破坏性变更。分档是
**稳定语义**：模型怎么调，都不改变「这个钱包算强」这件事。分档边界的改动才算破坏
性变更，而那是件明确、罕见、会公告的事。

`winRate` 照给原值：它是实测统计（逐仓盈亏聚合，已处理持有到归零的幸存者偏差），
不是模型输出，没有随版本漂移的问题。

### 状态判据

| 情形                        | 返回                                      |
| --------------------------- | ----------------------------------------- |
| 数据在新鲜期内              | `200`，`live: true`，`staleSec` 很小      |
| 预算耗尽，但缓存窗口在闸内  | `200`，`live: false` + `staleSec`         |
| 预算耗尽且无缓存 / 超陈旧闸 | `429` + `Retry-After`                     |
| 引擎停跳                    | 预算归零 → 多为上面两行，`healthy: false` |

**`429` 是背压，不是故障。** 它意味着「此刻不能诚实地回答你」，请按
`Retry-After` 退避后重试——立刻重试只会把背压变成雪崩。429 的响应体**不含
`card`**，所以不会被误读成「这个市场没有信号」。

**超过陈旧闸我们宁可拒绝，也不发旧卡。** 卡片说「3 个聪明钱刚买了 YES」，若其中
2 个在这几分钟里已经卖了，那张卡不是「不够新」，是**错的**，而且错在会让人亏钱
的方向上。

### ⚠️ 这条端点的依赖风险，必须知道

`/api/signals` 只读我们自己的库；**本端点按需向 Polymarket 的公开 API 取数**，
而那些接口**无版本、会静默变更**。实测有过：`/activity` 的 `limit` 上限从 1000
悄悄降到 500，没有公告，直接把依赖它的页面全打挂。

所以：本端点的可用性含有一段我们控制不了的部分。把它接进你的关键路径前，请准备
好降级显示（例如仅用 `/api/signals` 的信号做提示），不要让一张卡片拿不到就阻断
用户的操作。

---

## 15. 常见问题

**`bus` 一直是空数组？** 看 §4 实时状态表——类型未开启就是预期行为，
不是故障。

**`active` 是空的？** 先看 `healthy`；为 true 且 `updatedAt` 新鲜就是窗口
内没有达标信号，放大 `windowHours` 再看。

**`implied` 是 1051.3，是百分比吗？** 不是，`record` 五件套全是条数
（§9.3）。

**`recordByStrategy` 用档名取不到？** 键是 strategy id 字符串。想按档位索引
就遍历一遍自己转成 `code → record`（值里有 `.code`）——**别把某个具体 id
数字写进代码**，它是部署本地的（§8.3）。

**想用 webhook 收聪明钱动向？** 订 ① 的 `consensus`/`large` 类型——
`active[]` 是折叠视图，没有稳定逐事件 id，不作为推送对象。

**能拿历史数据吗？** 只有滚动窗口与 30 天汇总；长期记录见公开页
`/record`。

**key 何时失效？** 仅运营者吊销时，立即 401，挂其上的 webhook 同时失效。

**持仓榜 / 持仓变动 / 组合单雷达里的钱包能当信号跟吗？** 不能当信号用：它们是读物
（§18、§20、§21），没有事件 id、不推送、没有验证期，`notice` 写的就是这句。要跟单信号请用
`strategies` 或 `bus[]`。

**延迟档 key 调 §18–§22 的端点得到 `403`？** 预期行为：这些端点都是此刻的快照，
回不到 30 分钟前，延迟档做不到就不给，而不是给一份实时的、名义上叫延迟的数据。

**钱包卡的 `economicPnl` 和 `reading.scoreBand` 对不上？** 两者口径不同，是故意并排给
的：评分按主页口径（`tradePnl`）评，`economicPnl` 还含返佣与奖励（§19）。

---

## 16. 变更记录

- **2026-12-24** 免费 key 开放领取（§26）：登录后在 `/developers/pricing` 或「我的 → API key」点「领免费 key」，一人一把
  Free 套餐的 key。所有免费 key 合起来每分钟最多 600 次，超了回 `429`，`error` 写明是合用的额度用完了（字段和原来的套餐 `429`
  一样）。套餐的取法改了一处：指定成 Free 的 key，主人买了 API 套餐以后按买的那个算（包括实时），到期回到 Free；以前会一直停在
  Free。别的 key 不变。
- **2026-12-24** 策略中心新增一档「分段优选」（`segment_pick`，新的 `source` 取值 `segment`，§8.3）：只跟落在特定品类、
  价格段、赛前赛中和金额上的聪明钱买入。规则每周用最近 50 天重推，前 35 天和后 15 天都成立才启用，会有进有出；没有合格的
  规则时不开仓。推送默认关，眼下不出现在 `GET /api/signals`。
- **2026-12-24** 策略档位会自动退役（§8.3）：纸面跟单结算满 200 笔、赢的次数不高于买入价对应的预期，就停止推送，
  后台继续记。`GET /api/record` 的每个档位新增 `status` 和 `retired`，顺序改成目前领先的在前、停推的在后；
  `GET /api/signals` 的 `strategies` 让退役的档再保留 14 天，只为走完已发出信号的结算，不再有新的 `entry`。旧字段不变
  （additive）。
- **2026-12-24** `GET /api/record` 的每个档位新增 `windows`（§13）：近 30 天、近 90 天、全部各一组发出条数、战绩和
  纸面盈亏，一组里框的是同一批信号。旧字段不变（additive）。
- **2026-12-24** 品类归并：所有端点的 `category` 只剩一级品类（Politics、Sports、World……）和没有品类的
  （`null` 或 `other`）。以前事件标签里没有一级品类时拿第一个标签当品类，于是有过 `Iran`、`Iran Regime`、`putin`、
  `Cuba`、`Trump`、`Oil`、`Geopolitics` 这样只有几个市场的品类；现在它们归到 `World`、`Politics`、`Finance`，主题写在
  `subcategory`（`World` / `Iran`）。`GET /api/data/categories` 的历史也按新的归法给，`?category=Iran` 这样的旧写法
  当作 `World`。字段和形状不变；按这些旧名字写死的代码要改。
- **2026-12-18** 数据接口新增四条端点（§28）：`GET /api/data/rewards`（此刻有流动性奖励的市场，按每天奖励排）、
  `GET /api/data/rewards/{cid}/history`（一个市场每天的奖励，只有日线）、`GET /api/data/perps/liquidations`（永续
  爆仓明细，下限，`before` 往回翻页）、`GET /api/data/perps/liquidations/history`（永续每小时或每天的主动买卖额、
  多空爆仓额）。key 可带可不带，分档、限流、缓存和报错同 §23；永续明细不带 key 往回 7 天，付费和 dev 90 天。MCP
  server 加两个只读工具 `get_rewards`、`get_perps_liquidations`（0.4.1）。additive，既有端点零变更。

- **2026-12-17** **合作方**（Builder 合作包）：运营者可以给一把 key 挂一个合作方，存它自己的下单链接参数。
  挂了的 key 收到的 webhook bus 事件（§10）和实时流的 `item`、`order`（§24）多一个 `links.trade`（带它参数的
  事件页链接，没有事件 slug 时是 `null`）；**没挂合作方的 key 收到的东西逐字节不变**。实时流 `order` 事件在
  机读版里改指 `StreamOrderEvent`（合单对象 + 可选的 `links`）。新增合作方小组件 `GET /embed/smart-money/{cid}`
  （§13）：聪明钱两边和最近大单，`?partner=` 让下单按钮带合作方的参数。

- **2026-12-17** 新增 `POST /api/wallets/intel`（§27，批量钱包情报）：一次最多 100 个地址，回本站本地库里
  的成绩、聪明钱池、标签、跟单结论、首次出现时间；本站没见过的地址回 `known: false`，不调上游。要 `wallet`
  范围、`realtime` 专属；有套餐的 key 要 Pro 及以上，没有套餐的 key 按主人的会员档折算（开发者档可用、付费档
  不可用）。计量和限速都按地址数扣。错误正文 `ApiError` 补写了套餐的门（§26）带的 `plan` / `requiredPlan` /
  `limitPerMin` / `retryAfterSec` 四个可选字段（T22 起就会出现，之前没写进机读描述）。MCP server 加一个只读工具
  `get_wallets_intel`（0.4.0，第一个发 POST 的工具）。additive，既有端点零变更。

- **2026-12-17** 新增 **API 套餐**（§26）：Free / Hobby / Pro / Business / Enterprise，每把 key 可以属于一个
  套餐（管理页指定，或主人买的 API 套餐）。有套餐的 key：所有带 key 的接口共用一个每分钟的总桶，超了回 `429`
  `{ error, plan, limitPerMin, retryAfterSec }`；套餐不含的能力回 `403` `{ error, plan, requiredPlan }`；数据接口
  的历史深度、信号实时与否、实时流和连接数、Webhook 都按套餐。新增 `GET /api/me/usage`（§17，本人最近 30 天的
  调用数）。**没有套餐的 key（今天所有的 key）一切照旧**：没有总桶，撞到的 `403` / `429` 正文不变。

- **2026-12-17** 新增**每日指数**：数据接口 `GET /api/data/index/{id}`（§23，key 可带可不带，只有日线，分档同
  其他数据端点）、公开数据集 `GET /api/dataset/index/{id}`（§13，CC BY 4.0）、嵌入卡 `GET /embed/index/{id}`
  （§13）。四个指数：聪明钱买入占比（有品类值）、鲸鱼净流入、结算清零额（下限）、新钱包押冷门数（公开开关
  打开之前回 `404`）。每天定稿一次、定稿后不改写，口径改了另起版本。MCP server 加一个只读工具 `get_index`
  （0.3.12）。additive，既有端点和字段零变更。

- **2026-12-17** 新增 `GET /api/market-card/{cid}/pretrade`（§19，市场卡「筹码」子段）：下单前的六个读数
  ——聪明钱两边、鲸鱼 24 小时净买入、前十大占未平仓量、每边水下占比、第一个结果上下 2¢ 的盘口深度、尾盘
  到期年化。范围 `market`，`realtime` 专属，每 key 每分钟 10 次。某一格读不到只空那一格，`unavailable`
  写原因。和 Kalshi 的价差不在对外接口里。MCP server 加一个只读工具 `get_market_pretrade`（0.3.11）。
  additive，既有端点和字段零变更。

- **2026-12-04** 策略中心新增一个**影子档**「巨鲸（合单影子）」（`whale_follow_order_shadow`，§8.3，
  拆单聚合）：巨鲸档按合单的版本，只做纸面记录、不推送。本契约内的端点与字段无任何变化：影子档不出现在
  `GET /api/signals`、webhook、`/api-docs` 的实时状态表和 key 的信号目录里；参数指纹（`/api/record` 的
  `paramsDigest`）不含影子档，部署前后不变。

- **2026-12-04** 新增**合单**（§25，拆单聚合）：同一个钱包在同一个市场的同一边拆成好几笔的成交合成一张
  合单，加码、撤退、反手连成一条跟进链。一个合单事件只有一种形状（合单对象 `OrderEvent`），四条路径
  逐字段相同：`bus[]` 新类型 `order`（默认关，门槛比链累计，§7）、webhook 可勾选 `order`（§10）、实时流
  `kind=order` 发 `order` 事件（§24，`kind=all` 不含它，已有的连接收到的不变）、新端点
  `GET /api/orders/{id}` 的 `events[]`。另一个新端点 `GET /api/orders` 列出合单现在的样子。不新增订阅
  范围，一律按 `large` 放行；两个端点 `realtime` 专属、按 key 限流、零上游。`GET /api/signals` 的
  `bus[]` 补上上界：延迟档的 key 不再看到晚于自己基准时刻的事件（§3 一直这么写，之前没做到）。
  additive，既有字段的名字、类型和含义零变更，不升版本号；`event`、`mode`、`role`、`source`、
  `kind`、`status` 是开放集。MCP server 加两个只读工具 `get_orders`、`get_order`（0.3.10）。

- **2026-12-04** `GET /api/market-card/{cid}/replay` 加参数 `markers`（§19）：`order` 时大单和聪明钱的
  告警按合单归并，一张合单一个标记，每个标记多出 `fills`、`durationSec`、`orderId` 三项（引擎没记过、
  在告警上现切的组 `orderId` 为 `null`；不是合单的标记三项都是 `null`）；`earlierMarkers` 数归并后的
  标记。不带或 `fill` 时响应逐字节不变，非法值回落 `fill`。additive，既有字段的名字、类型和含义零变更，
  不升版本号。MCP server 这次不改（复盘不是 MCP 工具）。

- **2026-11-13** `GET /api/pulse` 的 `conviction` 追加 `site`（§13）：全站确信指数，品类那份的同一个
  公式把所有品类并成一桶，带最近 ≤90 个有日聚合的日子的逐日 `series`；最新日全站不过 $10k 门槛时为
  `null`。additive，既有字段（品类那份的 30 天窗口、门槛、排序）零变更，不升版本号。MCP server 这次
  不改（`get_pulse` 原样透传）。

- **2026-11-12** 新增**实时流**（§24）：`GET /api/stream`，把首页「鲸鱼动作」那一栏（大单、共识、
  持仓变动、组合单、拆单过档、大赢家）用 Server-Sent Events 推给 `realtime` 档的 key，补在 webhook
  旁边。零上游：服务端每 5 秒读一次本地表，有新的就推。大单要 `large`、共识要 `consensus` 范围，和
  `bus[]`、webhook 同一道边界；另外四类不需要范围。key 只认请求头。断线带 `Last-Event-ID` 续传，服务端
  留最近 1 小时；不保证送达，要保证送达用 webhook。全站 50 条、每把 key 2 条连接，超了 `429` +
  `Retry-After`；每条最长 60 分钟。OpenAPI 里这条的 `200` 是 `text/event-stream`，`x-sse-events` 列出
  四种事件的 schema，标签是「实时流」。新路径，既有端点与字段零变更，不升版本号；`kind`、`move`、
  `bye.reason` 是开放集。MCP server 这次不加工具（MCP 的工具一问一答，接不了流）。

- **2026-11-12** 新增五条**数据接口**（§23）：`GET /api/data/markets`（总表）、
  `GET /api/data/markets/{cid}/history`（一个市场的日线 / 小时线 / 5 分钟快照：价格的开高低收、
  这一根里的成交、流动性、价差、未平仓量，日线和小时线带大单流向）、`GET /api/data/site`（全站
  未平仓量、PUSD、按单笔金额分档的大单）、`GET /api/data/categories`（分品类合计）、
  `GET /api/data/whales`（聪明钱池和四张官方盈利榜，评分只给档位）。全部读本站自己攒的表，零上游。
  key 可带可不带：不带是免费档（日线、往回 7 天），付费会员的 key 加小时线、往回 90 天，dev 的 key
  加 5 分钟快照、本站存着的全部；带错 key 回 `401`，不会悄悄降成免费档。不带 key 按 IP 每分钟 30
  次、带 key 按 key 每分钟 120 次，超了 `429` + `Retry-After`。OpenAPI 里这五条的 `security` 多一个
  空对象（不带 key 也行），标签是「数据」。新路径，既有端点与字段零变更，不升版本号；`plan`、
  市场历史的 `status` 和官方榜一行里的 `status` 是开放集。MCP server 这次不加工具。

- **2026-11-10** `GET /api/display-loops`（§13）多一条 `market_snapshot`：行情快照（每 5 分钟读
  一遍 24 小时成交最大的前 1,000 个市场，喂站内新的全市场总表 `/markets`），过期线 20 分钟，
  `run.unit` 是 `markets`、`total` 固定 1,000。`loop` 一直是开放集，既有四条和字段零变更，不升
  版本号。全市场总表自己的接口 `/api/markets` 只给本站页面用，不在本契约内，字段可能变。MCP
  server 0.3.9：`get_display_loops` 的说明写上这一条。

- **2026-11-06** 新增机读版接口描述 `GET /api-docs/openapi.json`（OpenAPI 3.1，公开、可跨域，
  §1）：本文 23 条 HTTP 端点和两类 webhook 的路径、参数、鉴权、状态码与响应字段。schema 从本站
  代码里的响应类型生成，测试里拿真实响应逐字段对过；标了 `x-extensible-enum` 的字符串是开放集，
  对象不封口，与「字段只增不改」一致。`GET /api/record`（§13）服务端内部异常时的降级响应
  补上 additive 的 `digests: []`（此前少这一个字段，与正常响应不同形）。既有字段零变更，不升版本号。
  MCP server 0.3.8：工具不变，`package.json` 加上 MCP 官方目录要求的 `mcpName`，
  仓库里加 `mcp/server.json`。

- **2026-11-05** 新增一个**按需查询**端点（§22）：`GET /api/event-card/{slug}`（一个事件的子市场
  并排：负风险事件的价格加总，含按卖一买齐、按买一卖齐两条可成交的；24 小时单笔 ≥$10k 的大额
  流向，每个子市场按结果分，再加每个钱包跨子市场的合计；本站聪明钱池的持仓；未平仓量；本站近
  30 天告警）。站内事件页 `/event/{slug}` 读同一个投影。现打 gamma 事件行，与 §19 同一类：范围
  `market`、`realtime` 专属、每 key 每分钟 60 次，全站上限与网页共用。新路径，既有端点与字段零
  变更，不升版本号；告警的 `type`、`byType` 的键与钱包读数的 `poolStatus` 是开放集。MCP server
  0.3.7：新增工具 `get_event_card`。

- **2026-11-04** `bus[]`（§7）加两个 additive 字段：`gamePhase`（体育 / 电竞市场的事件落在开赛
  之前是 `"pregame"`、之后是 `"inplay"`）与 `gameStartTs`（开赛时刻）。webhook 的 `bus` 事件体与
  `bus[]` 单条同形（§10），一并带上。只读本站已缓存的 gamma 市场资料（`gameStartTime`）和事件
  分类，零新增上游；非体育、没有开赛时刻、没缓存的一律 `null`，读的时候现判、不进台账。既有
  字段零变更，不升版本号；`gamePhase` 是开放集。MCP server 0.3.6：`get_signals` 的说明写上这两项。

- **2026-11-04** 新增一份**读物**（§21）：`GET /api/oi-history/{cid}`（一个市场的未平仓量走势：
  近 30 天每天一次的读数、逐日增减和那天的成交与价格，以及 7 / 14 / 30 天三档汇总：首尾差、涨跌平
  各几天、连涨连跌、最大一天占净增减的多少）。读引擎自己拍的快照，零上游；规则与 §18 相同：带
  key、`realtime` 专属、不需要范围、不限流。`GET /api/pulse`（§13）的 `oi.rising[]` 与
  `oi.busiest[]` 每行加 additive 的 `trend`（截至那一天的近 7 天，与 §21 `ranges[]` 同形）。新路径与
  additive 字段，既有字段零变更，不升版本号；`status`、`direction`、`streakDir`、`reading` 是
  开放集。MCP server 0.3.5：新增工具 `get_market_oi_history`。

- **2026-11-04** `GET /api/combo-radar`（§18）加 additive 的结算战绩 `record`：已经结算的组合单
  按腿数（2 / 3 / 4 / 5+）和同场 / 跨场 / 部分同场分组，给实际全中率和它的 95% 区间（按定输赢
  那天聚类）、平均成交价、成交后不久读到的平均腿价乘积，以及两个价格各落在区间的哪一边
  （`verdict`，定输赢不到 30 天一律 `thin`）；`counts` 写明没进统计的组合单各为什么。`rules` 多
  四个口径数字（`keepDays`、`recordGraceDays`、`recordWindowDays`、`recordMinDays`）。只读本地
  表，仍是零上游；任何参数都不动 `record`。既有字段零变更，不升版本号；`groups[].key` 与
  `verdict` 是开放集。MCP server 0.3.4：`get_combo_radar` 的说明写上这一块。

- **2026-11-04** `GET /api/holdings-board`（§18）加 additive 的结算进度：每个市场一个
  `settlement`（持仓榜前 50 个市场的 UMA 结算进度：阶段、提议落在哪一边、预计结算时间、本站
  第一次看到这个状态的时刻；不在前列或还没查到的为 `null`），顶层一个 `settlement` 总览，新参数
  `settlement=active` 只看挑战期或争议中的。引擎每 10 分钟查好存在本地，端点读它仍是零上游；
  既有字段零变更，不升版本号；`phase` 与 `counts` 的键是开放集。`/api/display-loops`（§13）多一条
  `settlement_watch`。MCP server 0.3.3：`get_holdings_board` 收 `settlement`，说明写上这一项。

- **2026-11-04** 公开端点（§13）加两条：`GET /api/display-loops`（持仓快照、组合单收录、
  未平仓量快照三条不打心跳的循环：上一轮、失败数、数据多旧、过没过各页面自己的过期线；
  **不是存活探针**，过期也答 `200`）与 `GET /api/upstream/history`（引擎每分钟记一行的上游
  延迟，近 24 小时：逐分钟读数、汇总和异常时段）。都是零上游的本地读，新路径，既有端点与
  字段零变更，不升版本号；`loop`、`unit`、`kind`、`verdict` 是开放集。`/api/health` 的判定
  不变。MCP server 0.3.2：新增公开工具 `get_display_loops`；延迟曲线是大块序列，不做成工具。

- **2026-11-04** `GET /api/big-winners`（§18）加三个 additive 字段：每行的 `backtrack`（本站在
  结算前有没有报过这个钱包在这个市场赢的那一边：告警、共识或持仓榜，提前多久、当时的价格），
  以及顶层的 `holdingsArchiveFrom` 与 `leads`（池外大赢家线索：记了几个，满 30 天的里几个自己
  进了池子）。只读本站记录，零上游；既有字段零变更，不升版本号。`status` 与 `source` 是开放集。
  MCP server 0.3.1：`get_big_winners` 的说明写上这两项。

- **2026-11-04** 新增一份**读物**（§20）：`GET /api/holdings-moves`（持仓变动流：每小时的持仓
  快照和每个钱包上一份比出来的新开、加仓、减仓、清仓）。规则与 §18 相同：带 key、`realtime`
  专属、不需要范围、零上游，钱包带 `reading`。新路径，既有端点与字段零变更，不升版本号。
  `kind` 是开放集；清仓在那个钱包下一次取到持仓以前是暂定的，可能被撤回（§20）。MCP server
  0.3.0：新增工具 `get_holdings_moves`。

- **2026-11-03** 对外 API 跟上站内 2026-11-03 那批新功能，**全部是新增路径与 additive 字段，
  既有端点与字段零变更，不升版本号**。① 新增三份**读物**（§18）：`GET /api/holdings-board`
  （聪明钱持仓榜）、`GET /api/combo-radar`（组合单雷达）、`GET /api/big-winners`（大赢家 ×
  本站读数）——带 key、`realtime` 专属、不需要范围，钱包一律带 `reading`（原始分换
  `scoreBand`）。② 新增四个**按需查询**端点（§19）：深度卡的三个子段
  `GET /api/market-card/{cid}/holders`、`/resolution`、`/replay`（范围 `market`），与钱包卡
  `GET /api/wallet-card/{address}/pnl`（**新范围 `wallet`**，`market` 不顶替它）——
  `realtime` 专属，按 key 限流（`429` + `Retry-After`，全站上限与网页共用），上游没答上来
  `502`。③ 自助 key 照旧不含 `market`，也不含 `wallet`（§17）；运营者签发的不限范围的
  存量 key 自动能用 `wallet`。

- **2026-11-03** 公开端点（§13）：`GET /api/upstream`（上游健康度）与 `GET /api/record/radar`
  （结算雷达）进本契约，后者的 `signals[]` 追加 `codes`（与 `strategies` 同序的档位码，认档
  用它）；`GET /api/pulse` 追加 `oi` 键（未平仓量日增减，零上游，现算失败为 `null`）。
  MCP server 0.2.0：新增 9 个工具（§13），`get_signals` 的 `windowHours` 改为只收 6 / 12 /
  24 / 48（此前收 1–24 的任意整数，非 6/12/24 的值被服务端静默回落成 24）。

- **2026-10-14** 涨跌模拟单每条策略露出开关：站内页面馈送 `GET /api/updown` 的响应追加 `visibleKeys`
  （本次响应实际包含的策略键：管理员 = 全部配置的策略；匿名 = 露出的策略）与 `hiddenKeys`（未露出的策略键，只对
  管理员给真实值，匿名恒 `[]`）；非管理员的 `GET /api/updown`、`GET /api/updown/cycle/[id]` 与
  `GET /api/updown/cycles.csv` 不再含未露出的策略（单轮详情 404、导出点名它 404）。导出的一处行为变化：匿名请求点名
  一个**不存在**的 `coin` + `duration`，过去得到只有表头的 200，现在与点名未露出的同样 404 `{visible:false}`；管理员
  不变。运营接口 `/api/admin/updown` 的设置追加 `hiddenKeys`（POST 可选，不带沿用库里的值）。四者与 `/api/updown`
  同款**不在本契约内**。本契约内的端点与字段无任何变化。

- **2026-10-14** 涨跌模拟单每条策略单独开关：站内页面馈送 `GET /api/updown` 的响应追加 `disabledKeys`
  （运营单独关闭的策略键，如 `btc_5m`；所有可见者都给），运营接口 `/api/admin/updown` 的设置追加同名字段
  （POST 可选，不带沿用库里的值）。二者与 `/api/updown` 同款**不在本契约内**。本契约内的端点与字段无任何变化。

- **2026-10-14** 涨跌模拟单新增站内导出 `GET /api/updown/cycles.csv`（逐轮明细 CSV，含首个止损触发在
  窗口内的秒数 `trigger_offset_sec` 等 28 列；参数 `coin / duration / days / status / variant`，单次最多
  50,000 行），同批 `GET /api/updown` 的响应追加 `triggerTiming`（止损时点分布：同时带 `coin` 与
  `duration` 时为 10 桶数组，否则为 `null`）、轮明细行追加 `triggerOffsetSec`。三者都与 `/api/updown` 同款**不在本契约内**
  （可见性随展示配置与管理令牌变化，不承诺列与字段稳定）。本契约内的端点与字段无任何变化。

- **2026-10-13** 涨跌模拟单（`/updown`）上线。站内页面馈送 `GET /api/updown`、
  `GET /api/updown/cycle/[id]` 与运营接口 `/api/admin/updown` **不在本契约内**（与 `/api/follow`
  同款：随展示配置与管理令牌变化，不承诺字段稳定）。本契约内的端点与字段无任何变化。

- **2026-09-23** 策略中心第五批（档位 19 → 25 个）：新增 6 档（`relative_impact` /
  `signal_confluence` / `fresh_wallet_cohort` / `whale_follow_pregame` /
  `whale_follow_inplay` / `skill_consensus`），全部推送关、目前未在公开页展示。
  本契约内可见的变化只有一处，为 additive：`strategy.source` 新增两个取值
  `confluence`、`cohort_follow`——按枚举写死 `source` 的客户端需要放行。
  `phase` / `pool` 两个身份字段只出现在站内 `/api/follow` 的 `params` 里（不在
  本契约内）；契约消费方请用 `code` 识别这几档。原有档位参数
  一个字节未改；但参数指纹（`/api/record` 的 `paramsDigest`）是对全部档的
  全局指纹，部署当天会与前一天不同——这表示「这一天新增了档」，不是老档被改了。

- **2026-09-17** 档位到期与权益配置表上线（§17）：`paid`/`dev` 现在可以带到期时刻，
  到期后系统自动降为 `free`；自助 key（`/api/me/keys`）与 webhook（`/api/me/webhooks`）
  的「本档是否提供」与数量上限，从硬编码常量改为运营者在 `/manage` 维护的档位权益表，
  **出厂值与旧常量逐项相等**（免费 0、付费 5、开发者 5）。**唯一不是零行为变化的例外**：
  此前 webhook 登记上限是不分档位的一刀切 5 个，现在免费档出厂上限为 0——任何「曾是付费/
  开发者、自助领过 key，后被降档（人工降级或到期）但 key 未吊销」的订阅方，从今天起无法
  再登记新端点；**已登记的端点不受影响，照常投递**。`/api/follow`（站内网页接口，不在本
  契约内）同批开始按登录身份裁剪仓位历史深度，与本文档覆盖的 API key 端点无关。

- **2026-09-15** 新增 `/api/me/webhooks`（§17）：webhook 端点自助登记，此前必须由管理员代配。**同时收紧自助 key 的默认范围**：此前不传 `bus_types` 落库成 NULL（= 全部），把唯一会打上游的 `market` 也默认发了出去；现在自助签发只授予可推送的事件类型，`market` 须由管理员显式发放。**已签发的存量 key 范围不变。**

- **2026-09-15** 新增 `/api/auth/telegram`（§17）：Telegram Login Widget 回调，网页端一次点击即可登录，不必切到 Telegram。**bot 的 `/login` 命令保留**为兜底（Widget 被扩展拦截、域名未绑、或用户本就在 Telegram 里时）。两条路径共用同一落点，同一个 Telegram 账号不会分裂成两个用户。

- **2026-09-15** 新增 self 端点 `/api/me/subscription`、`/api/me/keys`（§17）。订阅者用户体系批次 3：自助订阅与 API key 领取。**存量 key 的 tier、范围与行为均未变**，只是在库里多认了一个归属（迁到同名的开发者账号名下）。

- **2026-09-15** 新增账号端点 `/api/auth/login`、`/api/auth/logout`（§17）。订阅者用户体系批次 1：Telegram 登录。二者都不返回信号数据，现有 API key 鉴权与所有既有端点**行为不变**。

| 日期       | 变更                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-14 | **§8.3 的档位表删去「触发条件」列**：各档的具体触发阈值（钱包数 / 每钱包金额 / 单笔门槛 / 主导边占比 / $ per signal / 偏离护栏 / 退出规则）不再对外公开。同批把 `source` 表里「主导边占比 ≥70%」改为不含数值的描述。**对外字段与端点零变更**——本文件此前也从未在任何响应里下发这些阈值（`/api/signals`、`/api/record`、`/api/signals/list` 只从 `params_json` 取 `source`，每日参数指纹 `paramsDigest` 只发 sha256、不发原文），所以这一条只影响**文档可读到的内容**，不影响任何消费方的解析。归类与配对读法照旧靠 `source` + `reverse`，两者都保留                                                                       |
| 2026-09-07 | `GET /api/record` 追加 `digests[]`（§13）：逐日存证行（day/digest/prev/count/paramsDigest），最近 30 天。additive、零上游。配合同批给 `/api/dataset/record.csv` 末尾追加的 `signal_id` 列，「按 id 升序复算 sha256 即可验证」这句承诺**第一次可被执行**——此前公开导出里没有 id，历史摘要也只存在于 TG 频道消息里。同批把摘要结算时刻从 UTC 零点推迟到 **06:00**（过 entry 补发窗口，昨日成员集结构上冻结，复算才确定）。老消费方零影响                                                                                                                                                                                    |
| 2026-09-07 | `GET /api/dataset/record.csv` 末尾追加 `signal_id` 列（§13）：additive，列序不变，按列名解析的消费方零影响                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-09-04 | `GET /api/record` 的 `strategies[]` 追加 `realizedPnl`（§13）：该档 30d 窗内**已发布且已结算**信号的纸面盈亏合计（美元）。additive、零上游（与 `record` 同一条 SQL、同一批行取出）。⚠️ 口径咬死 `record`：同样只含有入场价的行（无价=无基准=不可评级，两边账都不进），所以它与 `record.wins/settled` 永远同分母。`null` = **判不了不是 0**——行集合为空，或其中任一行缺 `realized_pnl`；少一行的和是错的和，不是部分的和。老消费方零影响                                                                                                                                                                                   |
| 2026-09-04 | 文档编排：§5 / §10 / §14 的小节标题改为带端点写法（`GET /api/signals` / `POST <你的端点>` / `GET /api/market-card/{cid}`）——`/api-docs` 左栏「端点」索引只认标题里的端点写法，改后它自动收全主 feed、webhook 与市场深度卡，清单仍只有本文件这一份。端点总览表同步补上 `GET /api/pulse`（300s）与 `GET /api/calibration`（600s）两行。**端点、字段、语义零变更。**                                                                                                                                                                                                                                                         |
| 2026-08-31 | `GET /api/signals` 的 `strategies` 追加 `events[]`（§8.4）：买入+兑现**动作流**，逐条 = §10 `SignalEventV1`（服务端同一构造器产出——拉/推同构、同 `(id,event)` 幂等键），`entry` 按 `emittedAt`、`settle` 按 `settledTs` 各 48h 窗、无静默截断。此前只轮询的消费方拿不到与买入对等的兑现动作（`active[]` 结算后行消失、`settled[]` 是 3d/20 条战绩视图）。`GET /api/signals/list` 的 `strategy[]` 同步追加 `events: ["entry","settle"]` 声明事件种类。并立前向兼容纪律（§10）：`event` 值域为**开放集**（将来可能加卖出等动作），消费方须跳过未知值、不得用封闭枚举拒收，新值上线前先进名录。全部 additive，老消费方零影响 |
| 2026-08-31 | `GET /api/market-card/{cid}` 的 `card` 追加 `pulse` 键（§14）：该市场的分类与市场脉搏日榜身份（`boards[]` = 异常/分歧/无鲸/洗量，`anomalyScore`）——additive、**零上游**（纯 market_daily 本地读），底座未覆盖该市场时为 `null`。⚠️ 时间口径与 `card` 其余字段不同：其余是此刻的成交窗口，`pulse` 是 `pulse.day` 那个已收盘 UTC 日的判定                                                                                                                                                                                                                                                                                   |
| 2026-08-28 | `GET /api/pulse` 再追加 `ghosts[]`（无鲸异动）、`washTop[]`（洗量榜）与 `top[].washRatio`（§13）：全部 additive，判定材料（`wash_usd`/`max_fill_usd`）自当日起采集，老日份为 `null`/不进榜                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-08-28 | `GET /api/pulse` payload 追加 `conviction` 键（§13）：品类×日确信指数（激辩度 0–100，四分量逐项返回，≤30 天逐日序列）——additive 字段，老消费方按「忽略未知字段」零影响；现算失败降级 `null`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-08-27 | 新增公开端点 `GET /api/pulse` 与 `GET /api/calibration`（§13）：市场脉搏（异常日榜 + 小单vs鲸鱼分歧，market_daily 每日聚合）与市场校准（赔率带隐含 vs 实际，聚簇 CI）——零上游                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-08-27 | 新增公开数据集 `GET /api/dataset/record.csv`（§13）：已发布信号全量台账，CC BY 4.0，未结算行含（won 空）——分母与 `/api/record` 同一口径                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-08-27 | 新增可嵌入卡片 `GET /embed/record` `/embed/status`（§13）：自包含 HTML、零脚本、60s 缓存、noindex、带署名回链，`?theme=dark` 深色版                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-08-27 | 新增 MCP Server（§13）：`mcp/server.ts` 把全部端点 1:1 暴露给 MCP 客户端；公开工具免 key，信号工具读 `WHALEWATCH_API_KEY`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-08-27 | 新增公开端点 `/api/continuity`（§13）：数据连续性 · 30 天起算时钟——逐 UTC 日的覆盖/断档条带与当前连续覆盖读数，判定与 `/api/health` 停跳阈值同一把尺，零上游，起算日由数据自己说话                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-08-27 | 新增 `/api/signals/list` 信号名录（§4.1）：按 ①原始/②策略两大类列出**这把 key 实际收得到**的信号，全 ASCII（`type`+`threshold` / `code`+`source`），内部异常返 `503` 而非空名录                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-08-21 | ② `strategy` 增 **`code`**：跨部署稳定的 ASCII 档位码（如 `mega_whale`），认档改用它。`id` 是部署本地行号、`name` 是中文名，都别硬编码                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-08-21 | ② `strategy.id` 澄清为**部署本地**自增行号、跨部署会变：§8.3 删掉会被误读成 id 的行序号列并增实时对照表，§8.2/§10/§13/§15 同步补认档口径                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-08-21 | 新增 `/api/market-card/{cid}` 市场深度卡——本文首个**会打上游**的端点，自成「按需查询」一类（`realtime` + `market` 范围），含 `429` 背压语义                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-08-21 | ① `bus[]` 增 `wallets` 钱包明细（与 `active[]` 同名同义；`discovery` 恒 `null`）——webhook 同步生效                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-08-19 | 文档重写为使用者参考版（理由与修订史移至内部契约）。信号=事件（①原始/②策略）与视图分立为本文骨架                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-08-19 | ① 支持多档信号定义（同类型不同阈值），webhook 可按档订阅；`settled[]` 补齐与 `active[]` 同构字段；`active[]` 增 `slug`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-08-18 | webhook 支持 ① 类型；失败响应字段集合与成功一致；`record` 量纲修正（条数）；开放状态改实时生成                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-08-13 | `strategies` 段、`delayed` tier、多租户 key、webhook、`/api/record` 与存证链、`bus[]` 与订阅范围                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

---

## 17. 账号端点（Telegram 登录）

订阅者用 Telegram 登录本站网页，**与 API key 是两套独立凭证**：API key 用于程序化
拉取信号（§2），会话 cookie 只用于网页。持有其中一个不会自动获得另一个。

登录码由 **Telegram bot 签发**，只投递到本人私聊；网页侧不签发任何码。这个方向是
安全设计而非实现细节：反过来做（网页签发、任意点击者认领）存在会话固定攻击 ——
攻击者签发码并诱导受害者点击，即可换出受害者的会话。

### `GET /api/auth/login?c=<code>`

消费一次性登录码。成功 → `302` 到 `/me` 并下发 `HttpOnly` 会话 cookie；
失败 → `302` 回 `/login?e=<reason>`，`reason` 四种：

| reason     | 含义                   | 用户该做什么              |
| ---------- | ---------------------- | ------------------------- |
| `missing`  | 没带 `c` 参数          | 回 Telegram 发送 `/login` |
| `unknown`  | 码不存在               | 同上                      |
| `expired`  | 超过 10 分钟有效期     | 同上                      |
| `consumed` | 码已被使用过（一次性） | 同上                      |

码的有效期 10 分钟、一次性；同一 Telegram 账号再次 `/login` 会使旧码立即失效。

### `POST /api/auth/logout`

吊销当前会话并清 cookie，返回 `{"ok":true}`。未携带 cookie 也返回 `200`
（登出是幂等的）。**两件事都做**：只清 cookie 而不吊销，token 在服务端仍然有效。

### `GET|PUT|DELETE /api/me/subscription`

「我的」信号订阅。**归属只来自会话 cookie** —— 请求体里没有、也不接受任何用户 id。

`GET` 返回 `{ kinds, active, freeTierOpen }`；`PUT` 接受 `{ kinds: { <类型>: boolean } }`，
返回服务端**裁剪后**的实际结果（下述）；`DELETE` 退订（幂等）。

两道裁剪，任何写入路径都会过：

| 规则         | 作用范围     | 行为                                                           |
| ------------ | ------------ | -------------------------------------------------------------- |
| `ops` 封禁   | **所有档位** | 运维通知永不对外，请求体里带 `ops:true` 也会被剥掉             |
| 免费层白名单 | 仅 `free`    | 只有运营者在 `/manage` 打开的类型可订阅；默认全关 → 返回 `402` |

裁剪是**静默**的：越界项被丢弃而不报错（页面上根本看不到这些选项，
能提交上来的只有伪造请求）。因此请以 `PUT` 的返回值为准，而不是你提交的内容。

### `GET|POST|DELETE /api/me/keys`

自助 API key。能否领取、以及能同时持有几把有效 key，由**档位权益**决定——运营者在 `/manage` 维护，出厂值：
免费档 0 把（不发放）、付费档 5 把、开发者档 5 把，
随时可调，无需重新部署。`tier` 不可自选，当前自助签发一律为 `realtime`。本档不提供时返回 `403`；
已达上限时返回 `409`。

付费与开发者档可以带**到期时刻**：到期后系统自动降为免费档——零延迟私聊投递随之停止、
不能再申领新 key。**已签发的 key 不吊销**，与人工降级同一语义，续费或重新升级即可恢复。

`POST` 返回的明文 `key` **只显示这一次**。`DELETE?id=` 只能吊销自己名下的 key，
不属于自己时返回 `404`（不泄露「这个 id 存在」）。

### `GET /api/auth/telegram`

[Telegram Login Widget](https://core.telegram.org/widgets/login) 的回调端点。
用户在网页上点击授权 → Telegram 把带签名的参数重定向到这里 → 验签通过即置会话
cookie 并 `302` 到 `/me`。

**与 bot 发码是两条并存路径，不是替换**：

| 路径         | 适用                                                | 特点                       |
| ------------ | --------------------------------------------------- | -------------------------- |
| Login Widget | 生产（域名已在 BotFather `/setdomain` 绑定）        | 全程不离开浏览器，一次点击 |
| bot `/login` | 本地开发、Widget 被扩展拦截、用户本就在 Telegram 里 | 需在 TG 内点一次命令       |

两者共用 `upsertUserByTgChat` —— 回调里的 `id` 就是 `tg_chat_id`，同一个 Telegram
账号无论从哪条路径进来都是同一个用户。

验签遵循官方算法（`SHA256(bot_token)` 作密钥对排序后的字段串做 HMAC），并额外
要求 `auth_date` 在 **5 分钟**内。官方示例用 24 小时，那是给"验证身份"的宽松场景；
这里是登录，回调 URL 带着完整签名，会落进浏览器历史与日志，放一天等于给了一天的
重放窗口。

失败一律 `302` 回 `/login?e=…`，且只区分 `expired`（可重试）与 `unknown`——
不向可能的攻击者反馈"你差在哪一步"。

### `GET /api/me/usage`

登录后的本人用量（Y30）：本人没吊销的 key 各一行 —— `plan`（`{ id, source, until, ratePerMin, commercial }`，
`source` 是 `key` 管理页指定 / `grant` 购买 / `member` 老 key 按会员折算；没有就是 `null`）、`lastUsedAt`、
`calls30d`；加 `days[]`：最近 30 天（UTC，含今天）每天按五组（`signals` `market` `wallet` `data` `stream`）的
调用数，这些 key 合起来。计数在进程里攒一分钟才写库，最近一分钟还没算进来，服务重启时最多少记一分钟。

### `GET|POST|DELETE /api/me/webhooks`

自助管理 webhook 端点。端点挂在你自己的 API key 上，所以每个操作都会顺
「端点 → key → 归属」查回去；不属于你的一律 `404`（不透露该 id 是否存在）。

登记时的四道闸：

| 闸       | 规则                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| 传输     | 回调地址必须是 `https` —— 签名保护的是内容完整性，不是传输机密性，而事件体含市场、钱包与金额                      |
| key 归属 | 只能用自己名下、未吊销的 key                                                                                      |
| tier     | 仅 `realtime`（延迟数据请用拉取 API）                                                                             |
| 范围     | 端点勾选的类型必须落在该 key 的范围内，越界**当场报错**而不是静默丢弃——「登记成功、永远不投」是最难排查的配置错误 |

签名密钥由服务端生成（让调用方自定义等于允许弱密钥，而它是 HMAC 的全部强度来源），
**只在登记响应里出现一次**，列表接口不回显。丢了就删掉重建。

端点上限由**档位权益**决定（运营者在 `/manage` 维护，出厂值：付费档 5 个、开发者档 5 个、
免费档 0 个）。**已登记的端点不受降档或到期影响，照常投递**——投递只认端点与 key 自身状态，
从不查当前档位；但降为免费档后无法再登记新端点，即使名下仍有未吊销的 key，升级或续费即可
恢复登记权限。

### 自助 key 的范围

`POST /api/me/keys` 的 `scopes` 省略时授予**全部可推送事件类型**，但**永远不含
`market`**（市场深度卡及其子段）**与 `wallet`**（钱包卡）。这两项是会按需查询上游
Polymarket 的能力，自助发放等于把引擎自己依赖的共享调用预算敞开——需要它们请联系
管理员单独签发。§18、§20 的读物不需要范围，自助 key 就能拿。

---

## 18. 读物：持仓榜 · 组合单雷达 · 大赢家

2026-11-03 新增的三份**读物**：本站 `/holdings`、`/combos` 与发现页「大赢家」背后的
数据。它们**不是信号**——没有事件 id、不推送、不进策略、不改任何公开数字（响应里
的 `notice` 写的就是这句），是给你做研究或做展示的原料。

| 规则     | 说明                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 鉴权     | API key（§2），`401` / `403` 的响应体同为 `{error}`                                                                                                                                   |
| tier     | **`realtime` 专属**，延迟档 `403`：都是此刻的快照（持仓每小时一张、汇总只看最新那张，组合单的腿按最新状态查），回不到 30 分钟前——延迟档做不到就不给，而不是给一份名义上延迟的实时数据 |
| 范围     | 不需要（与 §4「视图不受范围约束」同一条纪律），任何有效的 `realtime` key 都能拿                                                                                                       |
| 参数     | 非法值静默回落默认值，并在响应里回显实际生效的值（与 `windowHours` 同一约定）；只有地址 / `conditionId` 格式不对回 `400`                                                              |
| 钱包读数 | 每个钱包带一个 `reading`（下），原始评分一律换成 `scoreBand`，理由同 §14                                                                                                              |
| 通用字段 | `updatedAt`（本次响应的生成时刻，unix 秒）与 `notice`                                                                                                                                 |

筛错了对象却静默给全量，比报错更难查——所以地址与 `conditionId` 是这条约定唯一的
例外。

```typescript
// 本站对一个钱包的读数。三份读物与钱包卡（§19）同形同义。
interface WalletReading {
  poolStatus: string; // whitelist / pool / candidate / none —— 开放集，未知值按 none 处理
  scoreBand: "high" | "mid" | "low" | null; // 同 §14；null = 未评分
  winRate: number | null; // 0–1，实测统计
  isMarketMaker: boolean; // 交易过 ≥1000 个市场：做市机器人，读数要打折看
}
```

`poolStatus`：`whitelist` 手工白名单，`pool` 自动入池的聪明钱，`candidate` 近 30 天
的发现候选，`none` 本站没在跟。

### `GET /api/holdings-board`

聪明钱**持仓**榜：引擎每小时把聪明钱池里每个钱包的未平仓位拍一次快照，按市场汇总
两边的人数、市值、建仓均价对比现价、浮盈亏和建仓时间。共识类信号从成交出发（谁刚
买），这里从持仓出发（谁押着不放）——最近没动过的仓也看得到。**零上游**。

| 参数          | 取值                     | 默认  | 说明                                                                     |
| ------------- | ------------------------ | ----- | ------------------------------------------------------------------------ |
| `hold`        | `all` / `fresh` / `long` | `all` | `fresh` = 这一边所有钱包都是 7 天内首次建仓；`long` = 都已拿了 30 天以上 |
| `minWallets`  | `1` / `2` / `3`          | `2`   | 至少有一边达到这么多个钱包                                               |
| `conditionId` | `0x…`                    | —     | 只看这一个市场；与其余筛选是「且」                                       |
| `settlement`  | `all` / `active`         | `all` | `active` = 只看前列市场里在挑战期、被质疑或交了 UMA 投票的（2026-11-04） |

```typescript
interface HoldingsBoard {
  updatedAt: number;
  snapshotAt: number | null; // 这份快照的时刻；null = 还没拍过
  stale: boolean; // 快照比 rules.staleAfterHours 还旧（引擎多半停过）
  run: {
    finishedAt: number;
    pool: number; // 这一轮要拍的钱包（池子去掉做市）
    skippedMm: number; // 判成做市、不拍的
    ok: number;
    failed: number; // 没取到的：沿用它上一两轮的仓，连着三轮取不到就不再算
    truncated: number; // 仓位多到只取了市值最大那 200 行的钱包
  } | null; // null = 引擎还没跑过
  hold: string; // 实际生效的参数（下同）
  minWallets: number;
  conditionId: string | null;
  total: number; // 符合筛选的市场数（markets 最多给 100 个）
  walletsInPlay: number; // 快照里至少在一个市场算了人头的钱包数
  rules: {
    walletFloorUsd: number; // 1000
    hedgeRatio: number; // 2
    rankCapUsd: number; // 100000
    freshDays: number; // 7
    longDays: number; // 30
    walletsPerSide: number; // 25
    snapshotEveryMin: number; // 60
    staleAfterHours: number; // 3
  };
  // 前列市场的 UMA 结算进度总览（2026-11-04）
  settlement: {
    filter: "all" | "active"; // 实际生效的 settlement 参数
    checkedAt: number | null; // 最近一轮成功查询的时刻；null = 还没查过
    stale: boolean; // checkedAt 比 staleAfterMin 还旧
    topMarkets: number; // 50：持仓榜（默认排序、不筛选）的前这么多个市场才查
    everyMin: number; // 10：引擎每隔多久看一轮
    quietEveryMin: number; // 60：还没到结束时间、没人提议的（和上游没有记录的）隔多久查一次
    staleAfterMin: number; // 30
    counts: Record<string, number>; // 前 topMarkets 个市场里各 phase 的个数，加 unchecked（还没查到过）；开放集
  };
  markets: {
    conditionId: string;
    title: string;
    slug: string;
    eventSlug: string;
    endDate: string | null;
    sides: {
      outcomeIndex: 0 | 1;
      outcome: string;
      walletCount: number; // 这一边的全部人头，不受 wallets 截断影响
      valueUsd: number;
      costUsd: number;
      shares: number;
      avgPrice: number | null; // Σ成本 ÷ Σ股数
      curPrice: number | null;
      unrealizedUsd: number;
      firstEntryMin: number | null;
      firstEntryMax: number | null;
      entryComplete: boolean; // 每个钱包都有建仓时间；缺一个，hold 筛选就不判这一边
      topShare: number; // 最大一户占这一边市值的比例
      wallets: {
        wallet: string;
        name: string | null;
        valueUsd: number;
        costUsd: number;
        shares: number;
        avgPrice: number | null;
        unrealizedUsd: number;
        firstEntryAt: number | null;
        lastEventAt: number | null;
        otherSideUsd: number | null; // 另一边也有仓、但小得多时的市值
        reading: WalletReading;
      }[]; // 按市值降序，最多 rules.walletsPerSide 个
    }[]; // 人多的一边在前
    hedged: { wallet: string; name: string | null; valueUsd: [number, number] }[]; // 两边差不多大，不算进任何一边
    settlement: HoldingsBoardSettlement | null; // 2026-11-04；不在前 topMarkets 个、或还没查到过的市场为 null
  }[];
  notice: string;
}

interface HoldingsBoardSettlement {
  phase: string; // pending / proposed / challenged / disputed / resolved / unknown / missing，开放集
  status: string | null; // 上游原样 status（小写，开放集）；missing 时 null
  verdict: // 挑战期、被质疑、争议中：当前那份提议；已结算：终局；其余 null
    | { kind: "outcome"; index: 0 | 1; outcome: string | null }
    | { kind: "split" }
    | null;
  contested: boolean; // 曾被质疑
  extendedReview: boolean; // 托管提议过了正常到期、还在复核
  expectedAt: number | null; // 上游预计结算时间：估计，不是保证的截止时间
  updatedAt: number | null; // 上游最近一次结算事件
  resolvedAt: number | null;
  wasArbitrated: boolean | null;
  phaseSince: number; // 本站第一次看到这个状态（阶段、提议、是否被质疑过）的那一轮
  checkedAt: number; // 本站最近一次查到它的时刻
}
```

口径：一个钱包在一边的仓（成本与现值取大的）不到 `walletFloorUsd` 不算人头；两边
都有仓时，大的一边市值 ≥ 小的一边 `hedgeRatio` 倍才算有方向，否则进 `hedged`；排序
时每个钱包最多计 `rankCapUsd`，一个大户撑不起一个市场。均价与浮盈亏都从上游的建仓
成本算（不含手续费）。持有时长按 `snapshotAt` 算：同一张快照什么时候拉，筛出来的都
一样。

`settlement`（2026-11-04）：持仓榜前 `topMarkets` 个市场的 UMA 结算进度，来自 Polymarket 的
`/v2/resolutions`，由引擎查好存在本地，这条端点读它**仍是零上游**。字段与 §19
`/api/market-card/{cid}/resolution` 同一套，多了 `phaseSince` 和 `checkedAt`；`phase` 多一个
`missing`（上游没有这个市场的结算记录）。引擎每 `everyMin` 分钟一轮：挑战期、被质疑、争议中、
没见过的状态，以及已过结束时间（或市场已关、已有 UMA 动静）还没人提议的，每轮都查；其余每
`quietEveryMin` 分钟查一次；已结算的不再查；每轮最多查 30 个，积压的下一轮接着查。所以一个
市场的状态最多晚一轮（还没到结束时间的最多晚一小时）。**只展示**：提议不是结果，挑战期内可被
质疑；本站的战绩与结算判定不看它（仍以 gamma 为准）。

### `GET /api/combo-radar`

组合单（多腿 parlay）雷达：引擎每分钟从成交流里收 ≥$1,000 的组合单成交，再查齐
每条腿。**零上游**。

| 参数          | 取值                       | 默认   | 说明                                                   |
| ------------- | -------------------------- | ------ | ------------------------------------------------------ |
| `status`      | `all` / `open` / `settled` | `all`  | `open` = 还有腿没结算；`settled` = 赢、输或部分作废    |
| `minUsd`      | `1000` / `5000` / `10000`  | `1000` | 单笔金额下限                                           |
| `wallet`      | `0x…`（40 位十六进制）     | —      | 只看这个钱包的成交                                     |
| `conditionId` | `0x…`                      | —      | 只看有一条腿押在这个市场上的成交；与 `wallet` 是「且」 |

`wallet` / `conditionId` 只筛 `fills` 与 `total`，不动 `day` 与 `markets`；`record`
（结算战绩，下）不受任何参数影响。

```typescript
interface ComboRadar {
  updatedAt: number;
  run: {
    finishedAt: number;
    lastOkAt: number | null; // 最近一次成功读到成交流的时刻
    gap: boolean; // 上一轮翻满页数还没接上：中间可能漏了一段组合单
  } | null;
  stale: boolean; // 最近一次成功读到成交流比 rules.staleAfterMin 还旧
  status: string; // 实际生效的参数（下同）
  minUsd: number;
  wallet: string | null;
  conditionId: string | null;
  day: {
    // 近 24 小时的买入（收录门槛以上，不受筛选影响）
    fills: number;
    wallets: number;
    usd: number;
    payout: number; // 全中时的赔付合计（股数之和）
    biggest: { usd: number; shares: number; wallet: string; ts: number } | null;
  };
  total: number; // 近 7 天符合筛选的笔数（fills 最多给 100 笔，新的在前）
  fills: {
    key: string;
    txHash: string;
    wallet: string;
    name: string | null;
    side: "BUY" | "SELL";
    shares: number;
    price: number;
    usd: number;
    ts: number;
    title: string;
    comboId: string; // 组合单自己的合成 id，没有市场卡可查
    pick: "yes" | "no" | null; // 买的哪边：yes = 全中才赔；no = 反过来；null = 还不知道
    result: "open" | "won" | "lost" | "partial" | null; // 按它买的那边算；卖出或腿未查到为 null
    legsResolved: number | null;
    legsAt: number | null; // 腿是什么时候读的（价格与状态都是那一刻的）
    legsProduct: number | null; // 腿价乘积：只给离成交 ≤ 30 分钟读到的、买入全中那边的
    legs: {
      index: number;
      conditionId: string | null; // 真市场才有
      outcome: string;
      outcomeIndex: number | null;
      question: string;
      slug: string;
      eventSlug: string;
      eventTitle: string;
      endDate: string | null;
      status: string; // 上游原样：OPEN / RESOLVED_WIN / RESOLVED_LOSS / RESOLVED_PARTIAL …（开放集）
      resolvedAt: number | null;
      price: number | null;
    }[] | null; // null = 腿还没查到
    reading: WalletReading;
  }[];
  markets: {
    // 近 7 天（按 minUsd 筛）被 ≥2 个组合单押到的市场，按组合单个数排
    key: string;
    conditionId: string | null;
    question: string;
    eventTitle: string;
    slug: string;
    eventSlug: string;
    endDate: string | null;
    combos: number;
    wallets: number;
    usd: number;
    topOutcome: string; // 被押得最多的结果
    topOutcomeCombos: number;
    topPrice: number | null;
    topStatus: string;
  }[];
  pendingLegs: number; // 近 7 天收录的成交里还没查到腿的笔数
  record: {
    // 结算战绩（2026-11-04）：收录的全部组合单（留 rules.keepDays 天），口径见下
    groups: {
      // 固定八组、固定顺序：all / legs2 / legs3 / legs4 / legs5plus / sameGame / crossGame / mixed（开放集）
      key: string;
      combos: number; // 进统计的组合单个数（赢 + 输）
      hits: number; // 其中全中的
      days: number; // 它们定输赢的不同日子数（UTC）= 区间用的有效样本量
      hitRate: number | null; // 0–1；combos 为 0 时 null（下同）
      lo: number | null; // 全中率的 95% 区间（按天聚类的 Wilson）
      hi: number | null;
      avgPrice: number | null; // 全中那边买入的均价（每个组合单先按股数加权，再一单一票平均）
      verdict: "thin" | "above" | "inside" | "below"; // avgPrice 在区间的哪一边；thin = days 不到 rules.recordMinDays
      product: {
        // 子样本：成交后 ≤ rules.productMaxLagMin 分钟读到腿价的组合单；一个都没有 = null
        combos: number;
        hits: number;
        days: number;
        hitRate: number;
        lo: number;
        hi: number;
        avgPrice: number; // 读腿价前后那几笔买入的均价（和腿价乘积同一时刻）
        avgProduct: number; // 平均腿价乘积
        verdict: "thin" | "above" | "inside" | "below"; // avgProduct 在这一批自己的区间的哪一边
      } | null;
    }[];
    counts: {
      // 收录了、没进统计的组合单，各自为什么
      counted: number; // 进了统计的（= all 组的 combos）
      partial: number; // 部分赔付
      pending: number; // 最晚那条腿结束还不满 rules.recordGraceDays 天
      overdue: number; // 过了宽限期还没结算完（争议、延期）
      unobservable: number; // 有腿没写结束时间，或结束得比「第一笔成交 + rules.recordWindowDays 天」还晚
      noYesBuy: number; // 没有买全中那边的成交（只有反方向的，或不知道买的哪边）
      noLegs: number; // 腿还没查到
    };
  };
  rules: {
    collectMinUsd: number; // 1000
    viewDays: number; // 7
    marketMinCombos: number; // 2
    productMaxLagMin: number; // 30
    staleAfterMin: number; // 15
    keepDays: number; // 90：成交留多少天，也是结算战绩看的范围
    recordGraceDays: number; // 2
    recordWindowDays: number; // 14：引擎只刷新这么多天内有成交的组合单
    recordMinDays: number; // 30
  };
  notice: string;
}
```

**结算战绩（`record`）怎么读。** 拿已经结算的组合单对一遍：实际全中率和成交价、
腿价乘积比。成交价就是市场给「全中」的概率，所以「`avgPrice` 高于区间」说的是这
一组的买家付多了；腿价乘积是假设各腿互不相关时的全中概率，「`product.avgProduct`
低于区间」说的是各腿常常一起中（同场的腿常这样）。口径的每一条都是为了不让样本
偏向一边：

- 一个组合单算一次，只看买全中那边的买入。不计手续费。
- 最晚那条腿结束满 `recordGraceDays` 天才进统计，**赢的输的一样等**。一条腿输了
  整单当场就输，全中却要等最后一条腿：按「已经有结果」挑样本，先输的先进来，
  全中率会被压低。
- 引擎只刷新最近 `recordWindowDays` 天里有成交的组合单。最晚那条腿结束得比「第一
  笔成交 + 这个窗口」还晚的，输了看得到、赢了未必看得到，不算（记进
  `unobservable`）。
- 区间按天聚类：同一天定输赢的组合单常押着同一批比赛，不是独立样本，有效样本量
  取 `days`。`days` 不到 `recordMinDays`，`verdict` 一律 `thin`——这时别拿
  `avgPrice` 和 `hitRate` 的差下结论。
- 定输赢的时刻：输了 = 最早输掉的那条腿结算的时刻，赢了 = 最后一条腿结算的时刻；
  上游没给就用读到结果的时刻。

### `GET /api/big-winners`

大赢家：上游 `/v2/biggest-winners`（单个仓位结算赚得最多的钱包）配同时段的盈利
榜，再补本站读数——一眼看出哪些大赢家已经在本站的池子里、榜上哪些是新面孔。上游
数据经**全站一份 10 分钟共享缓存**转述（键空间只有 2 个时段 × 3 个分类），订阅方
再多，对 Polymarket 的开销也不涨；本站读数每次现读。

| 参数       | 取值                             | 默认      |
| ---------- | -------------------------------- | --------- |
| `period`   | `day` / `week`                   | `day`     |
| `category` | `overall` / `esports` / `combos` | `overall` |

```typescript
interface BigWinners {
  updatedAt: number;
  period: string; // 实际生效的参数
  category: string;
  fetchedAt: number; // 上游数据的取数时刻（共享缓存，最多晚 10 分钟）
  winners: {
    rank: number;
    kind: "market" | "combo";
    wallet: string;
    name: string | null;
    pnlUsd: number;
    costUsd: number;
    payoutUsd: number;
    resolvedAt: number;
    conditionId: string | null; // 组合单是合成 id，给 null
    eventSlug: string | null;
    title: string;
    reading: WalletReading;
    backtrack: {
      // 本站在结算前有没有报过（2026-11-04 起）；组合单为 null
      status: "flagged" | "missed" | "unconfirmed"; // 开放集
      outcomeIndex: number | null; // 赢的那一边；本站还没读到结算时 null
      first: {
        source: "alert" | "consensus" | "holdings"; // 开放集
        at: number; // 本站报出来的时刻（秒）
        price: number | null; // 那一刻这一边的价格
      } | null; // 只有 flagged 有
      leadSec: number | null; // resolvedAt − first.at
      counts: { alert: number; consensus: number; holdings: number }; // 持仓榜按天数
    } | null;
  }[];
  droppedStale: number; // 上游给了、但结算时间不在时段内而被剔除的行数
  board: {
    size: number;
    inPool: number; // 榜上已在本站池子里的钱包数
    newFaces: {
      rank: number;
      wallet: string;
      name: string | null;
      pnlUsd: number;
      reading: WalletReading;
    }[];
  } | null; // 盈利榜拿不到时 null，大赢家照出
  holdingsArchiveFrom: string | null; // 持仓存档最早的一天（UTC，YYYY-MM-DD）
  leads: {
    // 池外大赢家线索的累计读数（全站，不随 period / category 变）；读不出来时 null
    logged: number;
    matured: number; // 第一次记下已满 checkDays 天的
    passed: number; // matured 里 checkDays 天内自己进了池子的
    since: number | null; // 最早一条线索记下的时刻
    checkDays: number; // 30
  } | null;
  notice: string;
}
```

限流：每 key 每分钟 30 次，全站上限与网页共用。上游没答上来回 `502` + `{error}`
——稍后重试即可，失败不缓存。

**`backtrack`：本站在结算前有没有报过**（2026-11-04 起）。只读本站自己的记录，零上游：

| 来源        | 算什么                                                                                      | 时刻                         | 价格                    |
| ----------- | ------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------- |
| `alert`     | 这个钱包在这个市场、赢的那一边的买入告警（大额 / 聪明钱成交告警），或它是成员的同批出生告警 | 告警入库（成交告警即成交时） | 成交价 / 该成员买入均价 |
| `consensus` | 它是成员的、这个市场赢的那一边的共识告警                                                    | 共识推出                     | 该成员买入均价          |
| `holdings`  | 这个市场赢的那一边进过持仓存档（每天最后一张快照里 ≥ 2 个池内钱包拿着），和赢家是谁无关     | 那天最后一张快照             | 快照里的现价            |

哪一边赢，读本站缓存的 gamma 结算（closed 且不在争议中，`outcomePrices` 里唯一 ≈1 的那一边）。
`flagged` = 结算前赢的那一边有记录；`missed` = 没有（本站不知道哪边赢、但哪一边都没有记录的，
也是它）；`unconfirmed` = 有记录，但本站还没读到这个市场的结算，不知道是不是赢的那一边，读到后
下一次请求就会判。时刻按入库或那天最后一张快照算，`leadSec` 只会少算。持仓存档从
`holdingsArchiveFrom` 那天才有，更早结算的市场在 `holdings` 一项上没得比。

**`leads`：池外大赢家线索。** 出现在大赢家里时还不在池子里的钱包（未收录或候选中，已知做市的
不记）记一行，之后每天对一次池子。`passed` 是第一次记下后 `checkDays` 天内**自己**进了池子的
（走原来的路：榜单播种，或发现渠道加准入闸——线索本身不写候选、不进漏斗）。只在有人取到
一份新的大赢家快照时记账，所以是样本、不是全量。

---

## 19. 按需查询：市场卡子段与钱包卡

与 §14 深度卡同一类端点：你点名一个市场或钱包，我们**现打上游**取一份答案
（2026-11-03 新增；筹码子段 2026-12-17 新增）。四个市场卡子段挂在 `/api/market-card/{cid}/` 下，与深度卡同一个
范围 `market`；钱包卡单开一个范围 `wallet`（钱包不是市场）。都是 **`realtime` 专属**，
都与本站网页共用同一份上游缓存——你和网页看同一个市场，上游只打一遍。

| 端点                                | 范围     | 一次的上游开销                           | 缓存                         | 每 key 每分钟             |
| ----------------------------------- | -------- | ---------------------------------------- | ---------------------------- | ------------------------- |
| `/api/market-card/{cid}/holders`    | `market` | `/v2/holders` + `/v2/oi`                 | 2 分钟                       | 15 次                     |
| `/api/market-card/{cid}/pretrade`   | `market` | 同持仓子段 + CLOB `/book` 1 次           | 持有人 2 分钟；盘口 15 秒    | 10 次                     |
| `/api/market-card/{cid}/resolution` | `market` | `/v2/resolutions` 1 次                   | 按阶段 10 / 5 / 1 分钟       | 30 次                     |
| `/api/market-card/{cid}/replay`     | `market` | 全程 1 次；近 7 天 4 段曲线 + 1–3 页成交 | 全程 10 分钟；近 7 天 2 分钟 | 全程 30 次，近 7 天 10 次 |
| `/api/wallet-card/{address}/pnl`    | `wallet` | `/v2/user-pnl` + `/v2/user-stats`        | 10 分钟                      | 15 次                     |

每 key 的预算之外还有一道全站上限，与网页上同一个功能**共用一个桶**：上游配额本来就
是同一份。`{cid}` 与 `{address}` 大小写不敏感，响应里一律小写。

| 状态                  | 含义                                               | 处理                                              |
| --------------------- | -------------------------------------------------- | ------------------------------------------------- |
| `400`                 | 地址或 `conditionId` 格式不对                      | 修参数                                            |
| `401` / `403`         | key 无效 / 范围没授予 / 不是 `realtime`            | 同 §2；`403` 的 `error` 写明是哪一条              |
| `429` + `Retry-After` | 超了这把 key 的每分钟预算，或全站上限              | **背压不是故障**，按 `Retry-After` 退避（同 §14） |
| `502`                 | 这次取数没成（上游没答上来或答得不对），失败不缓存 | 稍后重试；不是你的请求有问题                      |
| `500`                 | 本站内部异常                                       | 报给运营者                                        |

每个成功响应都带 `updatedAt` 与 `notice`（同 §18）。

### `GET /api/market-card/{cid}/holders`

持仓透视：这个市场两边的前列持有人（上游给的是持仓快照，不是成交），标出本站的
聪明钱，并算前 N 名占未平仓量的比例。

```typescript
interface MarketHolders {
  updatedAt: number;
  conditionId: string;
  closed: boolean;
  fetchedAt: number; // 上游快照的取数时刻（缓存，最多晚 2 分钟）
  limitPerSide: number; // 每边最多给几名
  topN: number;
  openInterestUsd: number | null;
  topShareOfOi: number | null; // 前 topN 名（两边合并、按钱包计现值）占未平仓量；两份快照对不上时 null
  bothSidesWallets: number; // 两边名单里都出现的钱包数
  burnAddressExcluded: boolean; // 名单里出现过负风险 No 的销毁地址（已剔除）
  sides: {
    asset: string; // 这一边的 CLOB token id，与 /api/signals 的 asset 同义
    outcomeIndex: number | null;
    outcome: string | null; // 结果名取不到时 null
    capped: boolean; // 上游这一边给满了：名单外还有人，下面的合计只是前 N 名的
    listedCount: number;
    listedValueUsd: number;
    smartCount: number; // 池内、非做市的聪明钱
    smartValueUsd: number;
    holders: {
      wallet: string;
      name: string | null;
      rank: number; // 这一边里的名次，按股数
      shares: number;
      avgPrice: number | null; // 建仓均价（不含手续费）
      valueUsd: number | null;
      unrealizedPnlUsd: number | null;
      bothSides: boolean;
      smart: {
        scoreBand: "high" | "mid" | "low" | null;
        winRate: number | null;
        isMarketMaker: boolean;
      } | null; // null = 不在本站聪明钱池里
    }[];
  }[];
  notice: string;
}
```

### `GET /api/market-card/{cid}/pretrade`

筹码：下单前要看的六个读数一次给齐（2026-12-17 新增）。四样读本站已有的数据——聪明钱池的
持仓快照、本站记的大单资金流、行情快照；两样打上游——持有人名单（与持仓子段同一份缓存）和第一个
结果的盘口。某一格读不到只空那一格，`unavailable` 写是哪一格、为什么，整个响应照常 `200`。
和 Kalshi 的价差只在网页上，不在这里。只是读数，不是信号。

```typescript
interface MarketPretrade {
  updatedAt: number;
  conditionId: string;
  closed: boolean;
  outcomes: string[];
  smartMoney: {
    snapshotAt: number; // 用的那张持仓快照的时刻（每小时一张）
    stale: boolean; // 快照比 3 小时还旧
    sides: {
      outcomeIndex: 0 | 1;
      outcome: string | null;
      wallets: number; // 一个钱包只算一边；两边市值差不到 2 倍算对冲，哪边都不算
      valueUsd: number;
    }[]; // 两边各一行，没人押的一边是 0
    valueShare0: number | null; // 第一个结果占两边市值；两边都是 0 时 null
    walletShare0: number | null;
    hedged: number; // 对冲、没算进两边的钱包数
  } | null; // null = 从没拍过快照；两边都是 0 = 池里没人持有
  whaleFlow24h: {
    minUsd: number; // 单笔下限，10000
    hours: number; // 算进来的整点小时数（最多 24，只算记录完整的小时）
    toward0Usd: number; // 押第一个结果：买第一个 + 卖第二个（主动成交一方）
    toward1Usd: number;
    netUsd: number; // toward0Usd − toward1Usd
    fills: number;
  } | null; // null = 这个市场不在资金流记录里，或近 24 小时没有完整的小时
  topHolders: {
    topN: number;
    shareOfOi: number; // 前 topN 名（两边合并、按钱包计现值）占未平仓量
    openInterestUsd: number;
  } | null;
  underwater: {
    outcomeIndex: number | null;
    outcome: string | null;
    share: number | null; // 有成本价的份额里，建仓均价高于这一边现价的占比（每边前 N 名）
    holders: number; // 水下的人数
    capped: boolean; // 名单只到前 N 名
  }[] | null; // 已结算的市场是 null
  depth: {
    outcomeIndex: number; // 读的是第一个结果的盘口
    outcome: string | null;
    range: number; // 0.02：中点上下 2¢
    mid: number | null; // 买一卖一的中点；只有一边有挂单时取那一边的最优价
    bestBid: number | null;
    bestAsk: number | null;
    bidUsd: number; // 价 × 份额
    askUsd: number;
    fetchedAt: number;
  } | null;
  yieldToEnd: {
    outcomeIndex: 0 | 1; // 领先的一边（到 90¢）
    outcome: string | null;
    entry: number; // 买进价 = 那一边的卖一
    feePerShare: number | null; // 一股的吃单手续费；费率读不懂时 null
    ret: number | null; // 拿到结算的收益率，扣过手续费
    apr: number | null; // 单利年化
    endTs: number; // 写明的结束时间
  } | null; // 与 /yield 尾盘表同一个算法；两边都不到 90¢ 时 null
  unavailable: { reading: string; reason: string }[];
  notice: string;
}
```

`unavailable[].reading` 是上面六个字段名之一；`reason` 是开放集，现有：`no_snapshot`、
`not_tracked`、`no_whole_hours`、`upstream_failed`、`no_open_interest`、`settled`、
`not_in_snapshot`、`no_end_time`、`not_tail`、`past_end`、`no_entry`。`404` = 不认识这个市场。

### `GET /api/market-card/{cid}/resolution`

结算进度：这个市场走到 UMA 结算的哪一步——还没人提议、提议在挑战期、提议被质疑、
交 UMA 投票、已结算。

```typescript
interface MarketResolutionResponse {
  updatedAt: number;
  conditionId: string;
  resolution: {
    status: string; // 上游原样（小写，开放集）
    phase: string; // pending / proposed / challenged / disputed / resolved / unknown（开放集）
    verdict:
      | { kind: "outcome"; index: 0 | 1; outcome: string | null } // 当前那份提议，或终局
      | { kind: "split" } // 五五开
      | null; // 还没有提议，或读不出
    contested: boolean; // 曾被质疑
    extendedReview: boolean; // 托管提议超过正常到期、还在复核
    expectedAt: number | null; // 预计结算；上游原话：不是保证的截止时间
    updatedAt: number | null; // 最近一次生命周期事件
    resolvedAt: number | null;
    wasArbitrated: boolean | null;
  } | null; // null = 上游没有这个市场的结算记录（多半还没走到这一步）
  notice: string;
}
```

> **只展示，不改本站的结算判定。** 战绩与 `settled[]` 的结算仍只认 gamma，这里读到
> `resolved` 不意味着 `/api/signals` 里会立刻出现那一条。`verdict.outcome` 取本地
> 缓存的结果名，没缓存时为 `null`，请按 `index` 读（0 = 第一个结果）。

### `GET /api/market-card/{cid}/replay`

复盘：价格曲线 + 本站在这个市场上发过的告警 +（近 7 天视图）大额成交，就是市场卡上
那张复盘图的数据。

| 参数      | 取值             | 默认                                                      |
| --------- | ---------------- | --------------------------------------------------------- |
| `view`    | `7d` / `full`    | `7d`；收盘早于 7 天前的市场没有 1 分钟数据，直接给 `full` |
| `markers` | `fill` / `order` | `fill`：每条告警一个标记，和以前一样                      |

非法值回落默认；实际给的是哪种视图看响应里的 `view`。

```typescript
interface MarketReplay {
  updatedAt: number;
  conditionId: string;
  outcome: string | null; // outcomeIndex 0 的结果名：曲线画的就是它
  binary: boolean;
  closed: boolean;
  resolutionPrice: number | null; // 已收盘时 outcomeIndex 0 的结算价
  fineAvailable: boolean; // 这个市场有没有近 7 天的 1 分钟数据
  view: "7d" | "full";
  fineError: string | null; // 要的近 7 天、但 1 分钟曲线没取到而退回全程时的原因
  bucketSec: number; // 60（近 7 天）或 600（全程；名义值，见下）
  startTs: number;
  endTs: number;
  series: { t: number; p: number }[]; // p 一律是 outcomeIndex 0 的价格
  seriesTruncated: boolean;
  markers: {
    ts: number;
    type: string; // 本站告警类型（开放集）
    side: "BUY" | "SELL";
    price: number; // 已映射到 outcomeIndex 0 的坐标
    usd: number;
    outcome: string | null;
    mappedFromOtherSide: boolean; // 二元市场另一边按 1 − p 映射过来的
    // 下面三项只在 markers=order 时有：
    fills?: number | null; // 这张合单的笔数；不是合单的标记（共识、同批新钱包等）为 null
    durationSec?: number | null; // 首末两笔相隔几秒
    orderId?: number | null; // 合单引擎里的编号；引擎没记过、在告警上现切的组为 null
  }[];
  earlierMarkers: number; // 近 7 天视图：比窗口更早、没画出来的标记个数
  markersCapped: boolean;
  trades: {
    ts: number;
    side: "BUY" | "SELL";
    price: number;
    usd: number;
    outcome: string;
    mappedFromOtherSide: boolean;
  }[] | null; // 大额成交；全程视图或没取到时 null
  tradesTruncated: boolean;
  tradesError: string | null;
  tradeFloorUsd: number | null;
  tradeTiersUsd: number[] | null;
  degraded: boolean; // 缺了一部分（曲线退回全程或缺了成交）：稍后重试能拿全
  notice: string;
}
```

**按合单画**（`markers=order`）：大单（`large`）和聪明钱（`smart`）的告警按合单归并，一张合单一个
标记。合单是同一钱包、同一结果、同一方向的连续成交，相邻两笔相隔不超过合单引擎配置的间隔（默认
120 秒），从首笔起最长不超过配置的时长（默认 600 秒）。合单引擎记过的，用它的合计（含抓取下限以下的
小单和点名补读补上的成交，不含挂单成交）、均价、笔数和首末时刻，`orderId` 是它的编号；引擎没记过的
（引擎上线之前、关着或出错的时段）在告警上现切，只看得到过告警门槛的成交，合计是下限，`orderId`
为 `null`。标记画在首笔成交的时刻，`price` 是按份额加权的均价（照旧换到 outcomeIndex 0 的坐标），
`usd` 是合计；有一笔来自聪明钱，`type` 就是 `smart`。`side`、`outcome`、`mappedFromOtherSide` 的含义
不变。只有一笔的合单和逐笔时那个标记相同，只多出三项（`fills` 为 1，`durationSec` 为 0）。别的类型的
告警不归并，三项都是 `null`。标记上限不变（200 个）：先读至多 2,000 行告警归并，再截断，读满了
`markersCapped` 为真；`earlierMarkers` 数的是归并后的标记。不带 `markers` 或 `markers=fill` 时，响应
和以前逐字节相同。

`markers[]` 是本站告警的**视图**（画在图上的点），不是事件：没有 id、不推送，与 §9
视图同一条纪律，不受事件范围约束。`404` = 拿不到这个市场的 token 元数据。曲线只用于
展示，告警成绩按本站另取的历史价算。

全程曲线 2026-12-11 之前取自 CLOB 的价格历史（10 分钟一个点）。那天 Polymarket 下线了这个接口，
之后取自 Data API 的 `/v2/prices-history`：曲线起点在 60 天以内时 10 分钟一个点，起点更早时整条
曲线 30 分钟（90 天以内）或 3 小时一个点（上游只把细粒度留这么久）。`bucketSec` 仍是 600，是要的
粒度，不一定是实际粒度；按 `series` 里相邻两点的间隔读实际粒度。

### `GET /api/wallet-card/{address}/pnl`

钱包盈亏拆解：Polymarket 自己记的全历史日线，拆成持仓盈亏（已实现 + 浮动）与钱包
收入（挂单 / 吃单返佣、流动性奖励、持仓收益、推荐收入），并排给「全口径」与「主页
口径」，再附本站对这个钱包的读数。

```typescript
interface WalletPnl {
  updatedAt: number;
  wallet: string;
  fetchedAt: number; // 上游取数时刻（缓存，最多晚 10 分钟）
  firstTs: number | null;
  asOf: number | null; // 最新一个点的时刻
  stale: boolean; // 最新的点比 2 天还旧：曲线没跟到今天
  pointCount: number;
  skipped: number; // 解析时跳过的坏点
  series: {
    t: number[];
    economic: (number | null)[]; // 全口径，累计值
    trade: (number | null)[]; // 主页口径，累计值
  };
  latest: {
    ts: number;
    realizedMarket: number | null;
    realizedCombo: number | null;
    realizedLp: number | null;
    unrealized: number | null;
    positionPnl: number | null; // 持仓盈亏 = 以上四项之和（手续费已在成本里）
    makerRebate: number | null;
    takerRebate: number | null;
    rewardIncome: number | null;
    yieldIncome: number | null;
    referralIncome: number | null;
    walletIncome: number | null; // 钱包收入 = 以上五项之和
    economicPnl: number | null; // 全口径 = positionPnl + walletIncome
    tradePnl: number | null; // 主页口径（Polymarket 主页上那个数）
    feesNet: number | null; // 手续费净支出（≥ 0）
    feesRefunded: number | null;
    deposits: number | null;
    withdrawals: number | null;
  } | null; // 各项 null = 上游没覆盖，不是 0
  drawdown: {
    amount: number; // 全口径曲线的最大回撤（美元）
    peakTs: number;
    peakValue: number;
    troughTs: number;
    troughValue: number;
    recoveredTs: number | null; // 之后第一次回到高点；还没回到为 null
  } | null;
  peak: { ts: number; value: number; below: number } | null; // 全口径历史最高点，以及现在离它多远
  pnlReading: "trading_led" | "incentive_led" | "incentive_rescued" | "losing" | null; // 开放集
  incentiveShare: number | null; // 返佣和奖励占全口径盈利的比例
  profile: {
    joinDate: number | null;
    biggestWin: number | null;
    views: number | null;
    marketsTraded: number | null;
  } | null; // 概况取不到只空着这一项
  reading: WalletReading; // 本站对这个钱包的读数，与 §18 同形
  notice: string;
}
```

`pnlReading`：`trading_led` 全口径赚钱、返佣和奖励不到一半；`incentive_led` 持仓也赚，
但一半以上来自返佣和奖励；`incentive_rescued` 持仓本身是亏的，靠返佣和奖励转正；
`losing` 全口径亏损；`null` 判不了（分项没覆盖不当 0）。

> **本站的钱包评分不因此改口径。** `reading.scoreBand` 仍按主页口径（`tradePnl`）评，
> 全口径是并排给你看的另一个数——例如一个做市钱包主页口径很好看，全口径的大头其实是
> 返佣。两组数字放在一起，差别由你自己判断。

---

## 20. 读物：持仓变动流

2026-11-04 新增：本站 `/holdings`「变动」页背后的数据。引擎每小时拍一次持仓快照（§18
持仓榜那一张），同时把池子里每个钱包的这一份持仓和它上一份比一次，记下**新开、加仓、
减仓、清仓**。与 §18 同一类读物，那张规则表原样适用：带 key、**`realtime` 专属**、不需要
范围、**零上游**、钱包带 `reading`；不是信号——没有事件 id、不推送、不进策略、不改任何
公开数字。

### `GET /api/holdings-moves`

| 参数          | 取值                                       | 默认   | 说明                                                 |
| ------------- | ------------------------------------------ | ------ | ---------------------------------------------------- |
| `kind`        | `all` / `open` / `add` / `reduce` / `exit` | `all`  | 只看一类：新开 / 加仓 / 减仓 / 清仓                  |
| `windowHours` | `24` / `168` / `720`                       | `24`   | 时间窗：从 `snapshotAt` 往回这么多小时（不是从此刻） |
| `minUsd`      | `1000` / `10000` / `50000`                 | `1000` | 单笔金额下限                                         |
| `wallet`      | `0x…`（40 位十六进制）                     | —      | 只看这个钱包                                         |
| `conditionId` | `0x…`                                      | —      | 只看这个市场；各个筛选之间都是「且」                 |

`summary` 跟着时间窗、`minUsd`、`wallet`、`conditionId` 筛，**不看 `kind`**：筛了一类，
另外三类的笔数照样给。时间窗从最近一次比过的快照往回算：引擎停了，`windowHours=24`
还是最后那 24 小时的变动，`stale` 会说出来。

```typescript
interface HoldingsMoves {
  updatedAt: number;
  snapshotAt: number | null; // 最近一次比过的快照时刻；null = 还没比过
  stale: boolean; // snapshotAt 比 rules.staleAfterHours 还旧（引擎多半停过）
  run: {
    finishedAt: number;
    pool: number; // 前六个字段同 §18 的 run
    skippedMm: number;
    ok: number;
    failed: number; // 没取到的钱包（含 held）：这一轮不比
    truncated: number;
    compared: number; // 和上一份比过的钱包
    moves: number; // 这一轮记下的变动
    held: number; // 读空了先不信的钱包（下一轮还是空才认）
    exitsUnconfirmed: number; // 市场关没关查不到、这一轮没记的清仓
    retracted: number; // 上一轮漏读、这一轮撤掉的清仓
    inconsistent: number; // 两份读得不一致、没记的变动
  } | null; // null = 引擎还没跑过
  kind: string; // 实际生效的参数（下同）
  windowHours: number;
  minUsd: number;
  wallet: string | null;
  conditionId: string | null;
  since: number; // 时间窗起点 =（snapshotAt ?? updatedAt）− windowHours × 3600
  firstTs: number | null; // 库里最早一笔变动的快照时刻，早于它的没有记录；null = 还没有任何记录
  total: number; // 符合筛选的笔数（moves 最多给 rules.maxMoves 笔）
  summary: Record<string, { moves: number; wallets: number; usd: number }>; // 按 kind 分的合计，键同 kind（开放集）
  rules: {
    moveFloorUsd: number; // 1000：不到这个金额的变动不记
    keepDays: number; // 30：变动记录留这么多天
    snapshotEveryMin: number; // 60
    staleAfterHours: number; // 3
    maxMoves: number; // 200
  };
  moves: {
    key: string; // 这一笔的稳定标识，拿来去重；别解析它
    ts: number; // 这一张快照的时刻：同一轮的变动同一个 ts
    prevTs: number; // 拿来比的上一份持仓的时刻（这个钱包上一次取到的快照）
    kind: string; // open / add / reduce / exit —— 开放集，未知值请跳过
    wallet: string;
    name: string | null;
    conditionId: string;
    outcomeIndex: 0 | 1;
    outcome: string;
    title: string;
    slug: string;
    eventSlug: string;
    endDate: string | null;
    sharesBefore: number; // 新开为 0
    sharesAfter: number; // 清仓为 0
    costBefore: number; // 上游的建仓成本（不含手续费），下同
    costAfter: number;
    price: number | null; // 这张快照里的现价；清仓给上一份里的
    usd: number; // 这笔变动的金额（见下）
    tradePrice: number | null; // 新开 / 加仓：加进来那部分的均价 = Δ成本 ÷ Δ股数；其余为 null
    bothSides: boolean; // 同一轮里这个钱包在这个市场的另一边也有变动（多半是换边或对冲）
    reading: WalletReading; // 同 §18
  }[]; // 新的快照在前，同一张快照里金额大的在前
  notice: string;
}
```

口径：一笔变动的金额是「变动股数 × 价格」与「成本的变化」两个里取大的，与 §18「成本
和现值取大的」同一个意思；不到 `rules.moveFloorUsd` 不记。只比池子里的钱包（与 §18
同一个池子，做市不拍）；新进池子的钱包第一轮只存不比。

**「不见了」不等于清仓。** 一个仓这一轮没出现，可能是卖了，也可能是这一轮没取到、只
取到一部分、市场结算后赎回了，或者上游这一次少给了行。逐条的处理：

| 情况                                               | 处理                                 | 计在 `run` 的      |
| -------------------------------------------------- | ------------------------------------ | ------------------ |
| 这一轮没取到这个钱包                               | 不比                                 | `failed`           |
| 这一轮只取到一部分仓位（上游还有下一页）           | 照常记新开、加仓、减仓，不推断清仓   | —                  |
| 上一份只取到一部分，这一轮多出一个仓               | 首次建仓晚于上一份才算新开           | —                  |
| 上游标成已结算、等赎回                             | 不算清仓                             | —                  |
| 其余清仓候选：市场已经关了                         | 是结算，不算清仓                     | —                  |
| 其余清仓候选：市场关没关这一轮查不到               | 这一轮不记                           | `exitsUnconfirmed` |
| 上一份 ≥3 个仓，这次读回来是空的                   | 先不信、行照旧保留，下一轮还是空才认 | `held`             |
| 一轮里一半以上（且 ≥5 个）这样的钱包都读空         | 这一轮的读空都不认                   | `held`             |
| 仓位变了，最近一次动作却早于上一份快照 15 分钟以上 | 两份读得不一致，不记                 | `inconsistent`     |

> ⚠️ **清仓是暂定的。** 这个钱包下一次取到的持仓里，那个仓要是又出现了、而且最近一次
> 动作早于上一份快照 15 分钟以上，说明上一份其实漏读了它：上一轮记下的那笔清仓会从库里
> 删掉（`run.retracted`），这次也不记新开。暂定到这个钱包下一次取到持仓为止，通常就是
> 下一轮，最晚 24 小时（取不到的钱包，行在库里只留 24 小时，之后再取到就当新钱包，不再
> 比）。要镜像这条流，每轮重读 `windowHours=24`、按 `key` 对账，库里没了的那笔也删掉。
> 新开、加仓、减仓不会被撤回，只会在 `rules.keepDays` 天后过期。

## 21. 读物：未平仓量走势

2026-11-04 新增：市场卡第 04 段「未平仓量走势」背后的数据。上游的 `/v2/oi` 只有此刻，没有
历史；这里读的是引擎每天 UTC 0 点后自己拍的未平仓量快照（§13 `/api/pulse` 的 `oi` 读的同一份，
留 `rules.keepDays` 天），给一个市场近 30 天的读数、逐日增减，叠上市场日聚合里那天的成交和
价格，再给 7 / 14 / 30 天三档汇总。要回答的是：钱是持续进来的，还是只有一天。

虽然是点名一个市场查，但不现打上游，所以归读物，不归 §19。与 §18 同一张规则表：带 key、
**`realtime` 专属**（汇总和 `stale` 都以最新一次快照为准）、不需要范围、**零上游**、不限流；
不是信号——没有事件 id、不推送、不进策略、不改任何公开数字。

### `GET /api/oi-history/{cid}`

没有参数。`cid` 格式不对回 `400`；这个市场一次读数都没有（没进过快照集合，或全站还没拍过）
不是错误，回 `200`、`status: "none"`，各个数组为空。

```typescript
interface OiHistory {
  updatedAt: number;
  conditionId: string; // 小写
  status: string; // none = 这个市场还没有任何读数 / ok —— 开放集
  title: string | null; // 近 30 天最近一天市场日聚合里的市场名；没有为 null
  negRisk: boolean | null; // 负风险盘；还没查到标记为 null
  outcome: string | null; // 价格写的是哪一边（见下）
  latestSnapDay: string | null; // 全站最近一次快照的 UTC 日 —— 区间的终点；全站还没拍过为 null
  stale: boolean; // 下一天 UTC 4 点过了还没有新快照（引擎多半停过），与 /api/pulse 的 oi.stale 同一个时刻判
  firstSnapDay: string | null; // 这个市场最早、最近一次读数的快照日（不限 30 天）
  lastSnapDay: string | null;
  points: {
    day: string; // 快照的 UTC 日
    value: number; // 未平仓量（美元）
    readAt: number; // 实际读数时刻（unix 秒）
  }[]; // 近 rules.maxDays 天的读数，按日子升序；缺的日子就是没有这一项
  days: {
    day: string; // 增减覆盖的 UTC 日：这天 0 点后读一次，次日 0 点后再读一次
    oiStart: number;
    oiEnd: number;
    change: number; // oiEnd − oiStart
    changePct: number | null; // change ÷ oiStart；oiStart 为 0 时为 null
    direction: string; // up / down / flat（见下）—— 开放集
    windowHours: number; // 两次读数相隔的小时数
    windowOff: boolean; // 不在 rules.windowMinHours–windowMaxHours 之间：这一格不像一天
    volumeUsd: number | null; // 那天单笔 ≥$2k 的成交合计；那天聚合过、这个市场没有为 0，还没聚合为 null（不知道）
    ratio: number | null; // change ÷ volumeUsd；成交不到 rules.minVolumeUsd 为 null
    reading: string | null; // 同 §13 /api/pulse 的 oi 行；负风险盘和还没查到标记的一律为 null
    priceFirst: number | null; // 那天第一笔、最后一笔 ≥$2k 成交的价，折到 outcome 那一边；没有为 null
    priceLast: number | null;
  }[]; // 相邻两天都有读数的才有一项，按日子升序
  ranges: {
    range: number; // 7 / 14 / 30
    fromDay: string; // 区间的第一个、最后一个交易日（UTC）；toDay 是 latestSnapDay 的前一天
    toDay: string;
    firstSnapDay: string | null; // 区间里第一次、最后一次读数的快照日（快照日取 fromDay … toDay + 1）
    lastSnapDay: string | null;
    oiFirst: number | null;
    oiLast: number | null;
    change: number | null; // oiLast − oiFirst；不到两次读数为 null
    changePct: number | null; // change ÷ oiFirst；oiFirst 为 0 时为 null
    measuredDays: number; // 区间里算得出增减的天数
    upDays: number;
    downDays: number;
    flatDays: number;
    streak: number; // 截至 toDay 连续同向的天数；toDay 那天没有增减或记平为 0
    streakDir: string | null; // up / down —— 开放集；streak 为 0 时为 null
    topDay: { day: string; change: number; share: number } | null; // 见下
  }[]; // status 为 none 时为空
  rules: {
    keepDays: number; // 35：快照留这么多天
    maxDays: number; // 30：points / days 只给这么多天
    ranges: number[]; // [7, 14, 30]
    setDays: number; // 3：近这么多天有单笔 ≥$2k 成交的市场才拍
    maxMarkets: number; // 4000：一次最多拍这么多个市场（成交大的优先）
    flatPct: number; // 0.01
    flatUsd: number; // 10000：一天的增减既不到前一天读数的 flatPct、也不到 flatUsd，记平
    minVolumeUsd: number; // 10000：ratio 的成交下限
    windowMinHours: number; // 21
    windowMaxHours: number; // 27
  };
  notice: string;
}
```

口径：

- **区间的终点是全站最近一次快照，不是这个市场自己最近一次读数。** 市场掉出快照集合（近
  `rules.setDays` 天没有单笔 ≥$2k 的成交）以后，最近几天就是空的，照实空着：`streak` 为 0。
- **首尾差照实算，逐日增减只算相邻两天都有读数的。** 未平仓量是存量，中间缺一天的读数不影响
  首尾，所以 `change` 不一定等于区间里各天 `days[].change` 之和。
- **记平：** 一天的增减既不到前一天读数的 1%、也不到 $10k（两条线取较低的），记 `flat`。大市场
  $10k 就算，所以 `/api/pulse` 的「涨得最多」榜上的行，那天一定是 `up`。记平的一天和缺读数的
  一天都会打断连涨。
- **`topDay`：** 净增减那个方向上最大的一天，`share` 是它占那个方向各天合计的比例。净增
  $1M、其中一天就是 $900k，说明钱是那一天进来的。区间里不到两天有增减、首尾持平，或那个方向上
  一天都没有（钱在缺读数的那几天里动的）时为 `null`；并列取更早的那天。
- **价格：** 市场日聚合只记那天成交最多的那个结果的第一笔、最后一笔 ≥$2k 成交的价，这个结果每天
  可能不同。二元市场一边的价约等于 1 − 另一边，所以统一折到 `outcome` 那一边：本地缓存的第一个
  结果名，没缓存时取最近一天成交最多的那边。对不上已知的两个结果名就不给。
- **负风险盘：** 读数跟着价格动（换成 No 的那部分会从未平仓量里出去），照给读数和增减，但
  `reading` 一律 `null`，与 `/api/pulse` 不排负风险盘同一个理由。
- **`windowOff`：** 读数时刻漂了（引擎停过、补拍），两次读数相隔不像一天，这一格的增减要打折看。

## 22. 按需查询：事件卡

2026-11-05 新增：站内事件页 `/event/{slug}` 背后的数据。选举、冠军盘这类多选项事件，一个事件下
有几个到几十个子市场；这里把它们并排给出：负风险事件的价格加总、24 小时单笔 ≥$10k 的大额流向
（每个子市场按结果分，再加每个钱包跨子市场的合计）、本站聪明钱池的持仓、未平仓量、本站近 30 天
的告警。网页与这条端点是同一个投影，同一个事件两边读到同一份东西。

点名一个事件、现打上游，所以归 §19 那一类：

| 规则     | 说明                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------- |
| 范围     | `market`（与 §14、§19 的市场卡同一项）                                                                     |
| tier     | **`realtime` 专属**，延迟档 `403`                                                                          |
| 上游开销 | gamma 事件行 1 次（进程内缓存 60 秒）+ 扫描器的 24 小时大额窗口（与站内扫描器共用 20 秒的缓存）            |
| 限流     | 每 key 每分钟 60 次；全站每分钟 300 次，与网页的事件页**共用一个桶**                                       |
| 本地读   | 持仓（每小时的持仓快照，与 §18 持仓榜同一张）、未平仓量（引擎每天的快照，与 §21 同一份）、本站告警：零上游 |
| 不是信号 | 没有事件 id、不推送、不进策略、不改任何公开数字                                                            |

### `GET /api/event-card/{slug}`

`slug` 是 `polymarket.com/event/` 后面那一段：小写字母、数字和连字符，最长 200，大写先转小写。
没有参数。

| 状态                  | 含义                                           | 处理                                    |
| --------------------- | ---------------------------------------------- | --------------------------------------- |
| `400`                 | `slug` 格式不对                                | 修参数                                  |
| `401` / `403`         | key 无效 / 范围没授予 / 不是 `realtime`        | 同 §2；`403` 的 `error` 写明是哪一条    |
| `404`                 | gamma 上没有这个事件（开着的和已结束的都查过） | 换 `slug`；查无结果也缓存 60 秒         |
| `429` + `Retry-After` | 超了这把 key 的每分钟预算，或全站上限          | **背压不是故障**，按 `Retry-After` 退避 |
| `502`                 | gamma 事件行这次没取到，失败不缓存             | 稍后重试                                |
| `500`                 | 本站内部异常                                   | 报给运营者                              |

**大额窗口没取到不算失败：** 照样 `200`，`flow` 与每个子市场的 `flow` 为 `null`，`flowError` 写
一句说明（上游的原始报错不外露），其余几块照给。

```typescript
interface EventCard {
  updatedAt: number;
  slug: string; // 小写
  event: {
    id: string | null; // gamma 的事件 id
    title: string;
    negRisk: boolean; // 负风险事件：结果互斥，至多一个是 Yes
    closed: boolean;
    endDate: string | null;
    category: string | null; // 与 bus[] 的分类同一条派生（gamma 事件标签）
    subcategory: string | null;
    volume24hUsd: number | null; // gamma 事件级读数（此刻）
    volumeUsd: number | null;
    liquidityUsd: number | null;
    openInterestUsd: number | null;
    marketCount: number; // markets[] 的条数
    openMarketCount: number; // 其中没结束的
    placeholderCount: number; // 列在事件里、还没有 conditionId 的占位结果（不在 markets[] 里）
    overflowCount: number; // 超过 rules.maxMarkets 没给的子市场
  };
  priceSum: {
    applicable: boolean; // 负风险事件、且至少两个没结束的子市场有价格才加总
    markets: number; // 进了加总的子市场数
    mid: number | null; // 各子市场第一个结果（Yes）中间价之和，1 = 100%
    ask: number | null; // 按卖一价把每个 Yes 各买一股的总价；有市场缺一边盘口为 null
    bid: number | null; // 按买一价把每个 Yes 各卖一股的总收入；同上
    missingQuotes: number; // 进了加总、但盘口缺买一或卖一的子市场数
  };
  markets: {
    conditionId: string; // 小写
    question: string;
    label: string; // 事件里这一档的短名（gamma groupItemTitle）；没有就是 question
    slug: string | null;
    closed: boolean;
    outcomes: string[];
    prices: (number | null)[]; // 与 outcomes 同序；gamma 的 outcomePrices
    bestBid: number | null; // 以下四项都是第一个结果（Yes）那本盘口的
    bestAsk: number | null;
    lastTradePrice: number | null;
    dayChange: number | null; // 24 小时价格变动
    volume24hUsd: number | null;
    volumeUsd: number | null;
    liquidityUsd: number | null;
    endDate: string | null;
    flow: {
      fills: number; // 窗口取到、这个市场没有大额成交时为 0
      buyUsd: number;
      sellUsd: number;
      outcomes: {
        outcome: string;
        outcomeIndex: number;
        fills: number;
        buyUsd: number;
        sellUsd: number;
        netUsd: number; // buyUsd − sellUsd
      }[]; // 按 |netUsd| 从大到小
    } | null; // null = 这次大额窗口没取到
    holdings: {
      sides: {
        outcomeIndex: number;
        outcome: string;
        walletCount: number; // 这一边算了人头的池内钱包（规则同 §18 持仓榜）
        valueUsd: number;
        avgPrice: number | null;
        curPrice: number | null;
        unrealizedUsd: number;
        wallets: {
          wallet: string;
          name: string | null;
          valueUsd: number;
          avgPrice: number | null;
          reading: WalletReading; // 同 §18
        }[]; // 市值最大的前 rules.holdersPerSide 个
      }[]; // 人多的一边在前
      hedgedWallets: number; // 两边仓位差不多大、不算进任何一边的钱包数
    } | null; // null = 池内没有钱包在这个市场算了人头
    openInterest: {
      snapDay: string; // 这个市场最近一次读数的快照日（UTC，近 7 天内）
      valueUsd: number;
      readAt: number;
      changeUsd: number | null; // 与前一天快照的差；前一天没有读数为 null
    } | null; // null = 本地快照里没有这个市场
    alerts30d: number; // 本站近 rules.alertDays 天在这个市场发过的告警条数
  }[]; // 没结束的在前，按第一个结果的价格从高到低
  flow: {
    hours: number; // 24
    minUsd: number; // 10000：单笔下限，与扫描器的抓取下限同一条线
    coveredFrom: number; // 窗口完整覆盖的起点（unix 秒）
    truncated: boolean; // 深扫碰到分页上限：合计是下界
    fills: number;
    buyUsd: number;
    sellUsd: number;
    walletCount: number;
    wallets: {
      wallet: string;
      fills: number;
      markets: number; // 碰了几个子市场
      buyUsd: number;
      sellUsd: number;
      netUsd: number; // buyUsd − sellUsd
      lastTs: number;
      legCount: number; // 一共几条腿（一个子市场的一个结果算一条）
      legs: {
        conditionId: string;
        outcome: string;
        outcomeIndex: number;
        fills: number;
        buyUsd: number;
        sellUsd: number;
        netUsd: number;
        lastTs: number;
      }[]; // 按 |netUsd| 从大到小，前 rules.walletLegs 条
      reading: WalletReading; // 同 §18
    }[]; // 按 buyUsd + sellUsd 从大到小，前 rules.flowWallets 个
  } | null;
  flowError: string | null; // flow 为 null 时的一句说明
  holdings: {
    snapshotAt: number | null; // 最近一次持仓快照；null = 还没拍过
    stale: boolean; // 同 §18
    walletCount: number; // 在这个事件里任一子市场任一边算了人头的池内钱包（去重）
    valueUsd: number;
  };
  openInterest: { latestSnapDay: string | null }; // 全站最近一次未平仓量快照的日子
  alerts: {
    days: number; // 30
    total: number;
    byType: Record<string, number>; // 键是告警类型，开放集
    recent: {
      id: number;
      type: string; // large / smart / consensus / cohort —— 开放集
      createdAt: number;
      conditionId: string;
      title: string;
      outcome: string;
      side: string; // BUY / SELL；共识与同批新钱包是 BUY
      usd: number; // 单笔是成交额；共识与同批新钱包是那一组的净买入
      price: number | null; // 单笔是成交价；共识与同批新钱包是那一组的买入均价
      wallet: string | null; // 单笔类的钱包；成组的为 null
      walletCount: number | null; // 成组的钱包数；单笔类为 null
    }[]; // 最新的在前，最多 rules.alertLimit 条
  };
  rules: {
    flowHours: number; // 24
    flowMinUsd: number; // 10000
    flowWallets: number; // 20
    walletLegs: number; // 6
    holdersPerSide: number; // 5
    alertDays: number; // 30
    alertLimit: number; // 30
    maxMarkets: number; // 300
  };
  notice: string;
}
```

口径：

- **价格加总只给负风险事件。** 负风险事件的结果互斥、至多一个是 Yes，各子市场 Yes 的价加起来应接近
  100%。按日期分档、同一场比赛的让分和大小分这类事件，子市场之间不互斥，加总没有意义，
  `applicable` 为 `false`。中间价加总偏离 100% 往往只是价差：`ask` 低于 1 或 `bid` 高于 1 才说明盘口
  此刻对不齐，而且还没扣手续费、没看深度。事件里有占位结果（`placeholderCount` 大于 0）时，还没开盘的
  结果没有价格，列出的子市场加起来本来就可能不到 100%，`ask` 低于 1 不能这样读。
- **大额流向是扫描器的窗口按事件切出来的。** 单笔 $10k 以下的成交不在里面，事件级的「拆单累计」只
  在这个尺度上成立；按市场看拆单仍用站内 `/accumulation`。`netUsd` 是现金流口径：买哪个结果都算买入，
  不按 Yes / No 互相对冲。
- **持仓只覆盖本站的聪明钱池**，与 §18 持仓榜同一张快照、同一套算人头的规则（小仓不算、两边差不多大
  的算对冲、做市机器人不计）。
- **未平仓量有两种读数：** `event.openInterestUsd` 是 gamma 的事件级读数（此刻）；每个子市场的
  `openInterest` 是引擎每天 UTC 0 点后拍的快照，`changeUsd` 和前一天比。负风险市场的读数跟着价格动，
  增减照给、不判读法（同 §21）。
- **本站告警**按告警里的 `conditionId` 落到子市场；`byType` 与 `total` 是全量，`recent` 只列最近
  30 条。

## 23. 数据接口：总表 · 市场历史 · 全站 · 品类 · 鲸鱼排行

2026-11-12 新增：本站自己攒下的行情序列——每 5 分钟一轮的前 1,000 个市场快照、由它卷出来的小时线和
日线、每 10 分钟一次的全站未平仓量、每小时的大单桶、每个整点的分品类合计——再加上鲸鱼排行。上游
大多只给此刻，这里给的是历史。全部读本地表，**零上游**；不是信号：没有事件 id、不推送、不进战绩。

**key 可带可不带**，带了按 key 主人此刻的会员档给历史深度：

| 档     | 怎么来                            | 粒度                          | 最多往回       |
| ------ | --------------------------------- | ----------------------------- | -------------- |
| `free` | 不带 key                          | 日线 `1d`                     | 7 天           |
| `paid` | 付费会员的 key                    | 日线、小时线 `1h`             | 90 天          |
| `dev`  | dev 的 key（或运营者的 env 令牌） | 日线、小时线、5 分钟快照 `5m` | 本站存着的全部 |

- **本站每种粒度留多久：** 5 分钟快照 14 天，小时线 400 天，日线一直留。所以 dev 的 5 分钟快照最多
  14 天、小时线最多 400 天；响应里的 `maxDays` 是这一档、这种粒度的上限。
- **本站从 2026-11 才开始记录**，「90 天」要等真攒够了天数。每个历史响应带 `recordedSince`：本站从
  什么时候开始有这种读数。在那之前的时段没有点，不是 0。
- **档位只管历史深度和粒度。** 总表和鲸鱼排行是此刻的快照，网站上本来就公开，各档一样。不分
  `realtime` / `delayed`、不看范围：这些是行情读数，延迟档要护着的是信号。
- **带了 key 就要对：** 错的、吊销了的、主人会员到期了的回 `401`，不会悄悄降成免费档（以为拿到的是
  90 天小时线、其实是 7 天日线，比报错更难查）。要了这一档拿不到的粒度回 `403`，`error` 写明要哪一档。
  参数不对一律回 `400`，不静默回落默认值。天数超过上限截到上限，响应里的 `days` 是实际给的天数。
- **限流：** 不带 key 按 IP 每分钟 30 次，带 key 按 key 每分钟 120 次；两种调用方各有一个全站上限
  （每分钟 600 次），一群匿名访客用完了自己的上限，挤不掉带 key 的。数据接口的各条端点共用这份预算。超了回
  `429` + `Retry-After: 60`。
- **缓存：** 同一份响应在服务端缓存 60 秒，`updatedAt` 是它生成的时刻。响应头
  `Cache-Control: private, max-age=60`，按 `Authorization`、`X-Feed-Token` 两个头 `Vary`（内容跟着
  档位走）；带 `ETag`，`If-None-Match` 对得上回 `304`。
- 每个响应都带 `updatedAt`、`plan`（这次按哪一档给的：`free` / `paid` / `dev`，开放集）和 `notice`。
- 网站上每张总表工具条里的「导出 CSV」（付费会员和 dev）导出的是那张表此刻的样子：页面上的筛选、排序
  和显示的列，在浏览器里生成。要按程序定时批量取数，走这里。

```bash
# 不带 key：总表前 10 行、一个市场近 7 天的日线
curl -s "https://whalewatch.wired.fund/api/data/markets?limit=10" | jq '.rows[] | {title, price, volume24h}'
curl -s "https://whalewatch.wired.fund/api/data/markets/0x…/history" | jq '.points[] | {ts, close, volume}'

# 付费会员的 key：近 30 天的小时线
curl -s -H "x-feed-token: $WHALEWATCH_KEY" \
  "https://whalewatch.wired.fund/api/data/markets/0x…/history?interval=1h&days=30" | jq '.points | length'
```

各条端点共用的口径（指数另有一段，见下面的 `GET /api/data/index/{id}`）：

- **只给已经过完的一根。** 市场的日线、小时线从小时线卷到的那一刻往前数（整点过后几分钟卷好上一个
  小时），日线要等那一天最后一个小时卷完；5 分钟快照到最近一轮写完了的为止。全站和品类到现在之前
  最后一个整点（日线是 UTC 0 点）为止。窗口是 `window.from` 到 `window.to`，含头不含尾。
- **时间都是 unix 秒，UTC。** 一根的 `ts` 是它的起点；日线的起点是 UTC 0 点。
- **价格是第一个结果的，0–1**（`outcome0` 是它的名字）；价差同样是 0–1。涨跌是价格差：`0.042` 是涨了
  4.2 个百分点。
- **「这一根里的成交」是累计成交和前一根相减。** 前一根没有（本站那会儿没拍到这个市场，或者它就是
  第一根）是 `null`，不是 0：一段空档里的量不能算到一根上。上游偶尔把累计成交往回改一点，减出负数记 0。
- **大单流向只加读全了的小时**（这一小时的成交窗口完整盖住了整个小时），每一根的 `flow.hours` 写明
  加了几个，一个都没有是 `null`。这个市场第一次进行情快照之前的那几个小时，它的成交合在「字典外合计」
  里分不出来，不算。买卖说的都是主动成交（吃单）那一方；`net` 朝第一个结果：买第一个、卖第二个算
  流进，反过来算流出。`smart`（聪明钱池里、不是做市商的钱包）和 `fresh`（第一笔活动距这笔成交不到
  7 天的钱包）是 `whale` 的两个子集，不能和它相加。
- **没有读数是 `null`，不是 0。**

### `GET /api/data/markets`

行情快照最新一轮的前 1,000 个市场（按 24 小时成交排），站内 `/markets` 读的同一份。

| 参数       | 说明                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| `category` | 只要这个一级品类的市场；不分大小写，没有品类的叫 `other`（1–80 个字）   |
| `limit`    | 最多给几行，1–1000，默认 100                                            |

```typescript
interface DataMarkets {
  updatedAt: number;
  plan: string; // free / paid / dev —— 开放集
  asOf: number | null; // 最新一轮快照的时刻；一轮都没有为 null
  stale: boolean; // 最新一轮超过 20 分钟没更新（引擎停着或上游出问题）
  partial: boolean; // 最近一轮没读完，表里可能缺一截
  recordedSince: number | null; // 本站从哪个小时开始有小时线
  priceRefs: {
    change5m: number | null; // 5 分钟、30 分钟、4 小时的涨跌各是和哪一轮快照比的
    change30m: number | null; // 那一轮没拍到为 null（这一列整列是 null）
    change4h: number | null;
  };
  whaleWindowHours: number; // 24：大单那几列看近几个整点小时
  whaleMinUsd: number; // 2000：单笔多少美元起
  whaleHoursRead: number; // 那几个整点小时里读全了几个
  smartAt: number | null; // 聪明钱持仓快照的时刻；没有或超过 3 小时没更新为 null
  total: number; // 符合 category 的市场一共几个（limit 截之前）
  category: string | null; // 回显
  limit: number; // 回显
  rows: {
    conditionId: string;
    rank: number; // 这一轮里按 24h 成交排第几（1 起）
    slug: string | null;
    title: string | null;
    eventSlug: string | null;
    eventTitle: string | null;
    category: string | null; // 一级、二级品类；没有为 null
    subcategory: string | null;
    outcome0: string | null;
    outcome1: string | null;
    price: number | null; // 第一个结果的价格
    spread: number | null;
    change5m: number | null; // 5 分钟、30 分钟、4 小时：本站两轮快照相减
    change30m: number | null;
    change1h: number | null; // 1 小时、24 小时、7 天：gamma 给的
    change4h: number | null;
    change24h: number | null;
    change7d: number | null;
    volume24h: number | null; // 美元
    volume7d: number | null;
    volumeTotal: number | null; // 累计成交
    liquidity: number | null;
    oi: number | null; // 这个市场的未平仓量（成交前 500 名每小时读一次）；读数超过 2.5 小时为 null
    oiAt: number | null;
    oiChange1h: number | null; // 相对 1、4、24 小时前那一根小时线上的读数（0.12 = +12%）
    oiChange4h: number | null;
    oiChange24h: number | null;
    eventOi: number | null; // 所属事件的未平仓量、24h 成交（gamma 给的）
    eventVolume24h: number | null;
    whaleNet24h: number | null; // 近 24 个整点小时单笔 ≥$2k 主动成交的净流向（正 = 流向第一个结果）
    whaleGross24h: number | null; // 同一批的买卖合计
    whaleFills24h: number | null; // 同一批的笔数
    whaleHours: number; // 上面三个数覆盖了几个整点小时；为 0 时三个都是 null
    smartWallets0: number | null; // 聪明钱池押第一个、第二个结果的钱包数和仓位市值
    smartUsd0: number | null; // 快照旧了为 null；两边仓位差不多大的对冲钱包不算
    smartWallets1: number | null;
    smartUsd1: number | null;
    endTs: number | null;
    startTs: number | null;
    negRisk: boolean;
    shortWindow: boolean; // 5 分钟、15 分钟、整点涨跌这类短周期盘：本站不存它们的历史
    umaStatus: string | null;
  }[];
  notice: string;
}
```

### `GET /api/data/markets/{cid}/history`

一个市场的 K 线：日线、小时线或 5 分钟快照。`cid` 格式不对回 `400`；本站没有这个市场的序列（从没进过
行情快照的前 1,000，或者是短周期盘）不是错误，回 `200`、`status: "none"`、`points` 为空。

| 参数       | 说明                                                                          |
| ---------- | ----------------------------------------------------------------------------- |
| `interval` | `1d`（默认）/ `1h` / `5m`；这一档拿不到回 `403`                               |
| `days`     | 往回几天，正整数，默认 7；超过这一档、这种粒度的上限截到上限（见上面的分档表） |

```typescript
interface DataMarketHistory {
  updatedAt: number;
  plan: string;
  interval: string; // 回显：1d / 1h / 5m
  days: number; // 实际给的天数
  maxDays: number; // 这一档、这种粒度最多几天
  conditionId: string; // 小写
  status: string; // ok / none —— 开放集
  title: string | null;
  slug: string | null;
  eventSlug: string | null;
  outcome0: string | null;
  outcome1: string | null;
  endTs: number | null;
  firstSeen: number | null; // 这个市场第一次进行情快照的时刻
  window: { from: number; to: number } | null; // 本站还没卷出过这种粒度为 null
  recordedSince: number | null; // 本站从什么时候开始有这种粒度（全站，不是这个市场）
  points: {
    ts: number; // 这一根的起点
    open: number | null; // 第一个结果的价格；5 分钟快照的四个价是同一个读数
    high: number | null;
    low: number | null;
    close: number | null;
    volume: number | null; // 这一根里的成交（美元）：累计成交和前一根相减；没有前一根为 null
    volumeTotal: number | null; // 这一根结束时的累计成交
    liquidity: number | null; // 这一根里最后一个读数
    spread: number | null;
    oi: number | null; // 未平仓量（美元，这一根里最后一次读数；只有成交前 500 名有）；5 分钟快照为 null
    readings: number; // 这一根里几个 5 分钟读数（小时线满 12，日线满 288，5 分钟快照是 1）
    flow: {
      hours: number; // 加了几个读全了的整点小时（小时线是 1，日线最多 24）
      whale: FlowSide; // 单笔 $2,000 以上的全部
      smart: FlowSide; // 其中聪明钱池里的钱包
      fresh: FlowSide; // 其中新钱包
    } | null; // 一个读全了的小时都没有，或 5 分钟快照，为 null
  }[]; // 按 ts 升序；本站没拍到这个市场的那几根没有这一项
  notice: string;
}

interface FlowSide {
  buy0: number; // 主动买入、卖出第一个结果（美元）
  sell0: number;
  buy1: number; // 主动买入、卖出第二个结果
  sell1: number;
  fills: number; // 笔数
  net: number; // buy0 + sell1 − sell0 − buy1：正 = 钱流向第一个结果
}
```

- **小时线的一根**是那个整点小时里的 5 分钟读数（满的是 12 个）；**日线的一根**是那一天的小时线卷起来的。
  `readings` 少，说明那段时间这个市场掉出了前 1,000，或者引擎停过。
- **未平仓量**是逐小时那条循环读的（成交前 500 名），小时线上是那个小时的读数，日线上是那一天最后一次。

### `GET /api/data/site`

全站读数：全站未平仓量（`/v2/oi` 的全站行）和 PUSD 总量，每 10 分钟读一次；全站大单按单笔金额分的
五条线（$2,000、$10,000、$50,000、$100,000、$1,000,000），和聪明钱、新钱包两层。大单是全部市场的，连
没进过前 1,000 的小市场和短周期盘都在。只有日线和小时线。

| 参数       | 说明                                            |
| ---------- | ----------------------------------------------- |
| `interval` | `1d`（默认）/ `1h`；`5m` 回 `400`               |
| `days`     | 同市场历史                                      |

```typescript
interface DataSite {
  updatedAt: number;
  plan: string;
  interval: string;
  days: number;
  maxDays: number;
  window: { from: number; to: number };
  recordedSince: { oi: number | null; flow: number | null }; // 本站从什么时候开始有全站读数、大单小时读数
  points: {
    ts: number;
    oi: number | null; // 全站未平仓量（美元）：这一根里最后一次读数
    pusd: number | null; // PUSD 总量（美元）：同上
    flow: {
      hours: number; // 加了几个读全了的整点小时
      lines: {
        minUsd: number; // 2000 / 10000 / 50000 / 100000 / 1000000
        fills: number | null; // 单笔不小于 minUsd 的主动成交笔数、金额（美元）
        usd: number | null;
        buy: number | null; // 其中主动买入的金额，卖出 = usd − buy；$100,000、$1,000,000 两条不记，为 null
      }[];
      smart: { fills: number | null; usd: number | null; buy: number | null }; // 聪明钱池里的钱包，单笔 ≥$2k
      fresh: { fills: number | null; usd: number | null; buy: number | null }; // 新钱包，单笔 ≥$2k
    } | null; // 一个读全了的小时都没有为 null
  }[]; // 按 ts 升序；未平仓量和大单都没有的那几根没有这一项
  notice: string;
}
```

- **一条线在某一根里是 `null`：** 这一根里有一个小时没分出这条线。$100,000、$1,000,000 两条是后来才加的，
  加之前的小时是 `null`（不知道，不是 0）。
- 全站的大单不分市场、不分结果，所以只有买入和金额，没有朝哪一边的净流向。

### `GET /api/data/categories`

每个整点拍的分品类合计：当时行情快照里的市场，一级品类下面的二级品类加在一起。日线读每一天最后拍的
那一张。

| 参数       | 说明                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `interval` | `1d`（默认）/ `1h`；**`1h` 要先给 `category`**（一次给全部品类的小时线太大） |
| `days`     | 同市场历史                                                                 |
| `category` | 只要这个一级品类；不分大小写，没有品类的叫 `other`                         |

```typescript
interface DataCategories {
  updatedAt: number;
  plan: string;
  interval: string;
  days: number;
  maxDays: number;
  category: string | null; // 回显
  window: { from: number; to: number };
  recordedSince: number | null; // 本站从什么时候开始拍分品类合计
  categories: {
    category: string; // 品类名；没有品类的市场合在 other 里
    points: {
      ts: number; // 这一根的起点
      at: number; // 读的是哪个整点拍的那一张
      markets: number;
      events: number;
      volume24h: number | null; // 24h 成交、流动性的合计（美元）
      liquidity: number | null;
      oi: number | null; // 事件未平仓量之和（同一个事件只算一次）；一个都没有读数为 null
    }[];
  }[]; // 按最后一个点的 24h 成交从大到小
  notice: string;
}
```

- 合计的是**那一刻在快照里的市场**：一个品类的市场掉出前 1,000，它的成交就不在里面了。和网站
  `/category` 页「较 24 小时前」比的是同一张表。
- 这个整点没拍到（那段时间一轮完整的快照都没有）就没有这一点，不拿晚了的读数补。

### `GET /api/data/whales`

聪明钱池里的钱包和四张官方盈利榜（日、周、月、全部），站内 `/whales` 读的同一份。评分只给档位（§14）。

| 参数    | 说明                                    |
| ------- | --------------------------------------- |
| `limit` | 池子和每张榜最多给几行，1–1000，默认 100 |

```typescript
interface DataWhales {
  updatedAt: number;
  plan: string;
  limit: number; // 回显
  poolTotal: number; // 池里一共几个钱包（limit 截之前）
  pool: {
    address: string; // 小写
    name: string | null;
    isWhitelist: boolean;
    scoreBand: string | null; // high ≥ 80 / mid ≥ 60 / low —— 开放集
    pnl7d: number | null; // 近 7 天、近 30 天的盈亏（美元）
    pnl30d: number | null;
    netPnl: number | null; // 已实现盈亏（按成交价，未扣手续费）
    economicPnl: number | null; // 全口径盈亏
    winRate: number | null;
    roi: number | null;
    settled: number | null; // 已结算的市场数；没有战绩读数为 null
    isMarketMaker: boolean;
    statsAt: number | null; // 盈亏、胜率那一次读数的时刻
    exposure: number | null; // 还开着的仓的现值合计；持仓快照里没有这个钱包为 null
    exposureFull: boolean; // false 时 exposure 是下限
    positions: number;
    mainCategory: string | null; // 现值最大的品类和它占的份额（0–1）
    mainCategoryShare: number | null;
    tags: string[]; // 标签的键：whitelist、bot、src:…、ch:… —— 开放集
    ranks: { day: number | null; week: number | null; month: number | null; all: number | null }; // 在官方榜上的名次
  }[]; // 按评分从高到低，同分按已实现盈亏
  boards: {
    day: WhaleBoard;
    week: WhaleBoard;
    month: WhaleBoard;
    all: WhaleBoard;
  };
  holdingsAt: number | null; // 持仓快照的时刻
  holdingsStale: boolean; // 持仓快照超过 3 小时没更新：敞口和主攻品类是旧的
  boardsOkAt: number | null; // 官方榜最近一次读到的时刻
  notice: string;
}

interface WhaleBoard {
  readAt: number | null; // 这张榜读到的时刻；还没读到过为 null
  stale: boolean; // 读到过，但超过 40 分钟没再读到
  rows: {
    rank: number;
    address: string;
    name: string | null;
    pnl: number; // 这段时间的盈亏（美元）
    volume: number | null; // 这段时间的成交，单位是份数，不是美元
    status: string; // 本站怎么看这个钱包：whitelist / pool / candidate / none —— 开放集
    scoreBand: string | null;
    isMarketMaker: boolean;
    exposure: number | null; // 池内钱包才有
    exposureFull: boolean;
    mainCategory: string | null;
  }[];
}
```

### `GET /api/data/index/{id}`

2026-12-17 新增：每日指数（站内 `/indices`），一个指数每个 UTC 日一个值，第二天固定时刻定稿一次，**定稿后
不再改写**。口径要改就另起一个版本（`indexId` 换成 `_v2`），短名指向新版本，旧版本的值留着。只有日线；
分档、限流、缓存和上面几条一样（不带 key 7 天、付费会员 90 天、dev 全部）。

| `{id}`                | 指数                                                                                     | 单位            | 几点定稿（UTC） |
| --------------------- | ---------------------------------------------------------------------------------------- | --------------- | --------------- |
| `smart-buy-share`     | 聪明钱买入占比：池内钱包单笔 ≥$2,000 的主动成交里，买入金额占买卖合计的比例；有品类值     | `share`（0–1）  | 00:20           |
| `whale-net-inflow`    | 鲸鱼净流入：全站单笔 ≥$10,000 的主动成交，买入减卖出                                     | `usd`，带正负号 | 00:20           |
| `wipeout-cost`        | 结算清零额：当天结算的市场输的一侧前 100 名持有人的建仓成本，**下限**                    | `usd`           | 08:10           |
| `fresh-longshot-bets` | 新钱包押冷门数：本站记下的大额、聪明钱买入里，≤20¢、钱包很新或做过的市场很少的笔数       | `count`         | 00:20           |

`fresh-longshot-bets` 在运营者打开公开开关之前不存在（回 `404`），不认识的短名也回 `404`。

| 参数       | 说明                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------- |
| `interval` | 只有 `1d`（默认）；别的回 `400`                                                           |
| `days`     | 同市场历史                                                                                |
| `category` | 只对 `smart-buy-share`：只要这个品类的值，不分大小写；别的指数给了回 `400`；本站没有过这个品类的值时每天都是 `null` |

```typescript
interface DataIndex {
  updatedAt: number;
  plan: string;
  interval: string; // 1d
  days: number;
  maxDays: number;
  category: string | null; // 回显
  index: {
    slug: string; // smart-buy-share
    indexId: string; // smart_buy_share_v1：口径换版本时换
    version: number;
    name: string; // 中文名
    nameEn: string;
    unit: string; // share / usd / count —— 开放集
    signed: boolean; // usd 带正负号
    lowerBound: boolean; // 值是下限
    byCategory: boolean;
    freezesAtUtc: string; // "00:20"：前一天的值在 UTC 几点定稿
    method: string; // 一句话口径，中英文各一份
    methodEn: string;
  };
  scope: string; // site 或 cat:<品类>
  window: { from: string; to: string }; // YYYY-MM-DD，含两头；to 是最晚能定稿的那天
  frozenThrough: string | null; // 定稿处理到哪天；比它晚的天是「还没定稿」
  recordedSince: string | null; // 这个范围第一次有值的那天
  points: {
    day: string; // YYYY-MM-DD（UTC）
    ts: number; // 这一天 0 点
    value: number | null; // 没有值是 null，不是 0
    parts: Record<string, number | boolean> | null; // 分项，见下表
    frozenAt: number | null; // 定稿的时刻
  }[]; // 一天一项，按日子升序
  notice: string;
}
```

- **一天是 `null`：** 那一天没读全（资金流 24 个整点小时缺了一个）、没有数（没有结算的市场），或者还没到
  定稿时刻（日子晚于 `frozenThrough`）。资金流的两个指数从本站开始记资金流的 2026-11-10 起才有。
- **分项（`parts`）的键：** `smart-buy-share` 全站是 `buy`、`total`（美元）和 `hours`，品类是 `buy`、
  `total`、`markets`；`whale-net-inflow` 是 `buy`、`sell`（美元）和 `hours`；`wipeout-cost` 是 `markets`、
  `capped`（持有人超过 100 名的市场）、`unread`（没读到持有人的市场）、`costHolders`（读到成本的持有人）和
  `lowerBound: true`；`fresh-longshot-bets` 是 `bets`、`wallets`、`markets`、`longshots`（全部 ≤20¢ 的
  买入）、`unknown`（钱包年龄没读到），首次回填的那几天多一个 `backfilled: true`。键是开放集。
- 品类值只加了快照里有品类的市场，短周期盘和快照外的成交只进全站，所以各品类加起来不等于全站。

## 24. 实时流：大单和鲸鱼动作

2026-11-12 新增：首页「鲸鱼动作」那一栏的同一份数据（大单、共识、持仓变动、组合单、拆单过档、
大赢家），用 Server-Sent Events 推给 `realtime` 档的 key，补在 webhook 旁边。服务端每 5 秒读一次
本地表，有新的就推，**零上游**。不是信号：这里的大单和共识是首页那一栏的读数，没有事件 id、不进
战绩；要签名、失败重试、按事件 id 去重的推送，用 webhook（§10）。2026-12-04 起还能点名要合单事件
（`kind=order`，见下面「合单事件」和 §25）。

| 规则     | 说明                                                                                                                                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 鉴权     | API key（§2），**只认请求头**（`X-Feed-Token` 或 `Authorization: Bearer`），不认查询参数：key 不进地址栏、访问日志和浏览器历史。所以浏览器里原生的 `EventSource` 连不上（它带不了请求头），请从你的服务端连                                          |
| tier     | **`realtime` 专属**，延迟档 `403`：推的是此刻，没有「晚 30 分钟的流」                                                                                                                                                                                |
| 范围     | 大单和合单事件要 `large`、共识要 `consensus`，和 `bus[]`、webhook 同一道边界（§4）；另外四类是读物，不需要范围。不点名（`kind=all`）时没有范围的那几类不推，`hello.kinds` 写着实际推哪几类；点名要了没有范围的那一类回 `403`，`error` 写明缺哪个范围 |
| 参数     | 认不出来回 `400`，不悄悄换成默认值：流一开就是一个小时，筛错了不容易发现                                                                                                                                                                             |
| 连接     | 全站最多 50 条、每把 key 最多 2 条，超了回 `429` + `Retry-After: 60`；每条最长 60 分钟，到点发 `bye` 再关，带上 `Last-Event-ID` 重连就接上                                                                                                           |
| 钱包读数 | 有钱包的每条带 `reading`（§18 同形）；共识是一批钱包，`reading` 是 `null`                                                                                                                                                                            |

```bash
# -N：来一行显示一行，不攒
curl -N -H "x-feed-token: $WHALEWATCH_KEY" \
  "https://whalewatch.wired.fund/api/stream?kind=trade,move&minUsd=25000"
```

### `GET /api/stream`

| 参数     | 取值                                                                              | 默认   | 说明                                                                             |
| -------- | --------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------- |
| `kind`   | `all`，或逗号隔开的几类：`trade` `consensus` `move` `combo` `accum` `win` `order` | `all`  | 只推这几类；`all` 是前六类，合单事件 `order` 要点名                              |
| `minUsd` | `2000`–`100000000`                                                                | `2000` | 金额不小于它（美元；每一类的金额是什么见下表；合单事件比的是事件那一刻的链累计） |
| `cat`    | 一个品类名，或 `other`                                                            | 全部   | 只推这个品类的市场上的；不带、空的、`all` 是全部                                 |
| `since`  | unix 秒                                                                           | —      | 连上时先补这个时刻以后的，最多往回 1 小时；写成毫秒（在未来）回 `400`            |

- **品类**和首页、`/markets` 的筛选同一个写法，来自行情快照（近 24 小时成交前 1,000 的市场）。不在
  快照里的市场说不出是哪个品类，选了品类就不推；组合单跨好几个市场，选了品类也不推。`other` 是在快照
  里、但没有品类的市场。
- 错误都是 `{error}` JSON，连接没开起来：`400` 参数不对，`401` 没带 key 或 key 不对，`403` 延迟档或
  缺范围，`429` 连接满了，`500` 服务端读库失败。

`item` 的六类（`kind` 是开放集，认不得的跳过；合单事件不是 `item`，见下面「合单事件」）：

| `kind`      | 是什么                                                                                                                          | `ts`             | `usd`                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------- | -------------------- |
| `trade`     | 大单：引擎按当时的告警门槛记下的大额成交，一行一笔                                                                              | 成交时刻         | 股数 × 价格          |
| `consensus` | 聪明钱共识和同批新钱包（`cohort`）。人数涨了是新的一条（新的 `key`），不是改旧的那条                                            | 记下的时刻       | 这批钱包的净买入     |
| `move`      | 池内钱包的持仓变动：新开、加仓、减仓、清仓（`move`），每小时比一次持仓得出（§20）。清仓要等下一次比过确认了才推，会晚一个多小时 | 那一次快照的时刻 | 变动的金额           |
| `combo`     | 组合单成交（§18 组合单雷达）                                                                                                    | 成交时刻         | 股数 × 价格          |
| `accum`     | 拆单累计过档：一个钱包在一个市场拆单买入的留存成本第一次过 $25k / $50k / $100k / $250k 里的一档（`tierUsd`）                    | 记下的时刻       | 过档那一刻的留存成本 |
| `win`       | 大赢家：本站第一次在大赢家榜上看到的一笔结算盈利                                                                                | 本站看到的时刻   | 盈利                 |

#### 事件

```text
retry: 5000

event: hello
data: {"run":"k3x9a0qz","nowSec":1794463200,"kinds":["trade","move"],"minUsd":25000,"cat":null,"backlog":{"by":null,"from":null,"items":0,"truncated":false},"limits":{…},"notice":"…"}

event: status
data: {"nowSec":1794463200,"polledAt":1794463198,"healthy":true,"staleLoops":[],"movesAt":1794459600,"movesStale":false,"lastItemAt":1794463190}

id: k3x9a0qz.418.1794463215
event: item
data: {"key":"trade:…","kind":"trade","ts":1794463211,"seenAt":1794463215,"usd":41250,…}

: ping
```

- 连上先是 `retry: 5000`（断了 5 秒后重连）、一条 `hello`、补发的几条 `item`、一条 `status`，然后有
  新的就推。每帧的 `data` 是一行 JSON。
- 只有 `item` 和 `order` 带 `id`：`Last-Event-ID` 总是指着你收到的最后一条。
- 15 秒没有别的东西就写一行 `: ping` 注释（标准客户端会忽略），每 60 秒一条 `status`。
- `bye` 是服务端要关这条连接了：`reason` 是 `max_age`（满 60 分钟）或 `access_changed`（每 5 分钟
  重新核一次 key：吊销了、主人会员到期了、不再是 `realtime`、范围变了）。开放集。`access_changed`
  之后重连拿到的是新的结论（多半是 `401` 或 `403`）。

```typescript
interface StreamItem {
  key: string; // 整条流里唯一：拿来去重，别解析它
  kind: string; // trade / consensus / move / combo / accum / win —— 开放集
  ts: number; // 这件事的时刻（见上表）
  seenAt: number; // 第一次出现在流里的时刻；流开起来时已经在表里的那些写它自己的 ts
  usd: number; // 见上表
  wallet: string | null; // 小写；共识没有
  name: string | null;
  reading: WalletReading | null; // §18；没有钱包是 null
  title: string; // 市场标题；组合单是各条腿连起来的标题
  outcome: string | null;
  conditionId: string | null; // 组合单和一部分大赢家没有
  eventSlug: string | null;
  category: string | null; // 行情快照里的一级品类；不在快照里或没有品类是 null
  side: "BUY" | "SELL" | null; // 大单、组合单
  price: number | null; // 成交价；共识、拆单是买入均价；新开、加仓是加进来那部分的均价
  smart: boolean; // 大单：出手的是不是聪明钱池里的钱包
  move: string | null; // open / add / reduce / exit —— 开放集
  wallets: number | null; // 共识：几个钱包
  cohort: boolean; // 共识：是不是「同批新钱包」
  tierUsd: number | null; // 拆单过档：过的是哪一档（美元）
}

interface StreamHello {
  run: string; // 服务端这一轮的编号（见续传）
  nowSec: number;
  kinds: string[]; // 实际推哪几类：kind=all 时去掉了没有范围的；order 要点名才在里面
  minUsd: number; // 回显
  cat: string | null;
  backlog: {
    by: "id" | "time" | null; // 怎么补的；null = 没补（没带 since 也没带 Last-Event-ID）
    from: number | null; // 按时间补时从这一刻（seenAt）起
    items: number; // 补了几条
    truncated: boolean; // 没补全：要的比服务端留着的早，或者超过 500 条只补了最新的
  };
  limits: {
    pollSec: number; // 5：多久读一次本地表
    maxAgeSec: number; // 3600：一条连接最长多久
    pingSec: number; // 15
    statusSec: number; // 60
    bufferSec: number; // 3600：服务端留多久，续传最多补到这么早
    backlogMax: number; // 500：一次最多补几条
    maxConnectionsPerKey: number; // 2
  };
  notice: string;
}

interface StreamStatus {
  nowSec: number;
  polledAt: number | null; // 服务端最近一次读本地表的时刻；老了是读库出错（它会接着试）
  healthy: boolean; // 引擎的心跳，和 /api/health 同一个判断
  staleLoops: string[]; // 心跳过期的循环
  movesAt: number | null; // 持仓变动最近一次比过的快照时刻；null = 还没比过
  movesStale: boolean; // 持仓快照超过 3 小时没更新：这段时间的持仓变动还没有
  lastItemAt: number | null; // 服务端这一轮最后一条 item 的 seenAt（不分过滤条件；合单事件不算）
}

interface StreamBye {
  reason: string; // max_age / access_changed —— 开放集
  nowSec: number;
}
```

#### 合单事件（`order`）

2026-12-04 起，`kind` 里点名 `order` 的连接还会收到 `order` 事件：`data` 是合单对象（§25），和 `bus[]`、
webhook、`/api/orders/{id}` 的 `events[]` 里的同一个事件逐字段相同（推送开着时原地换掉的加码是例外，
见 §25）。`kind=all` 不含它，已有的连接收到的东西不变。

```text
id: k3x9a0qz.421.1794463230
event: order
data: {"rootId":8123,"orderId":8131,"event":"add","seq":1,"at":1794463228,"mode":"live",…}
```

- 要 `large` 范围；`minUsd` 比的是事件那一刻的链累计（`chain.usd`），`cat` 比的是这个市场的品类。
- 服务端每 5 秒按事件的写入顺序往后读，五种事件（`open`、`add`、`exit`、`flip`、`final`，开放集）都推，
  影子期的也推（`mode` 写明）。按 `rootId`、`event`、`seq` 去重。
- 续传和 `item` 同一套：同一个 `id` 序列，断线带 `Last-Event-ID` 按序号接着补；服务端另外留最近 1 小时、
  最多 3,000 条合单事件，不和 `item` 挤。
- `status.lastItemAt` 只看 `item`，`backlog.items` 数的是补了几帧（`item` 和 `order` 都算）。

一段时间没有 `item` 不等于坏了，看 `status`：`healthy` 是 `true`、`polledAt` 是新的，就是这段时间没有
够你门槛的鲸鱼动作；`polledAt` 老了是服务端读库出错；`healthy` 是 `false` 是引擎停了，表里没有新东西。

#### 续传

- 事件 id 是 `<run>.<seq>.<seenAt>`：服务端这一轮的编号、这一轮里的序号、第一次出现在流里的时刻。
- 断线重连带 `Last-Event-ID` 请求头（标准的 SSE 客户端会自己带；自己写的记下最后一个 `item` 的 `id`）：
  - 同一轮、那个序号之后的都还在服务端留着（最近 1 小时、最多 3,000 条）：**按序号接着补，不丢不重**，
    `backlog.by` 是 `"id"`。
  - 不然（服务端重启过、没人连了两分钟停过、断得太久）：**按时间补**，从那个 `seenAt` 往前 5 分钟起，
    `backlog.by` 是 `"time"`。会有重复，按 `key` 去重。
- 第一次连想先补一段，带 `since`；两样都带时 `Last-Event-ID` 优先。按时间补比的是 `seenAt`，所以那段
  时间里才确认的清仓（`ts` 早一个多小时）也补得上。
- 一次最多补 500 条，多了只补最新的 500 条；要的比服务端留着的早也补不了。这两种情况
  `backlog.truncated` 是 `true`。更早的这条流给不了：持仓变动读 `/api/holdings-moves`（§20），组合单读
  `/api/combo-radar`（§18），大额成交和共识的信号走 `bus[]` 和 webhook。

#### 不保证送达

- 这条流是「连着就有」：连接期间不重发、不等你确认；断开期间的只能靠续传补，服务端只留最近 1 小时。
  要保证送达（签名、失败重试、按事件 id 去重）用 webhook（§10），它推的是信号。
- **读得太慢会被断开**：服务端给每条连接排着的最多大约 1 MiB，再多就不再往里写，排着的丢掉（不发 `bye`）。
  你那头关掉它之前，它照样算在每把 key 的 2 条里（最多算到开起来以后 60 分钟）。关掉、带 `Last-Event-ID`
  重连就补上。
- **中间有代理的**：确认它不攒包（响应头带了 `X-Accel-Buffering: no`，nginx 认这个），读超时不短于 60 秒
  （服务端至少每 15 秒写一行）。
- 机读版（§1）里这条的 `200` 是 `text/event-stream`，`x-sse-events` 把五种事件分别指到 `StreamHello`、
  `StreamItem`、`StreamOrderEvent`、`StreamStatus`、`StreamBye`（`StreamOrderEvent` 就是合单对象，加上
  合作方才有的 `links`）。
- **合作方的 `links`**（2026-12-17）：这把 key 挂了合作方（§10 末尾），`item` 和 `order` 的 data 多一个
  `links.trade`（带它自己下单参数的事件页链接，没有事件 slug 是 `null`）；补发的那几条也带。连上时读一次
  合作方的参数，运营者改了参数，重连后生效。没挂合作方的连接收到的和以前一样。

Node 18 以上，不用装包：

```typescript
// 断了就带上最后一个 id 重连；同一条可能来两次，按 key 去重。
let lastId: string | null = null;
const seen = new Set<string>();

async function connect(): Promise<void> {
  const res = await fetch(
    "https://whalewatch.wired.fund/api/stream?minUsd=10000",
    {
      headers: {
        "x-feed-token": process.env.WHALEWATCH_KEY!,
        ...(lastId ? { "last-event-id": lastId } : {}),
      },
    },
  );
  // 429：等 Retry-After 秒再连
  if (!res.ok) throw new Error(`${res.status} ${(await res.json()).error}`);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return; // 服务端关了（bye 之后）：重连
    buf += value;
    let end: number;
    while ((end = buf.indexOf("\n\n")) >= 0) {
      const lines = buf.slice(0, end).split("\n");
      buf = buf.slice(end + 2);
      const field = (k: string) =>
        lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
      if (field("event") !== "item") continue; // hello、status、bye、ping
      lastId = field("id") ?? lastId;
      const item = JSON.parse(field("data")!);
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      console.log(item.kind, item.usd, item.title);
    }
  }
}

for (;;) {
  await connect().catch((e) => console.error(e));
  await new Promise((r) => setTimeout(r, 5_000));
}
```

---

## 25. 合单：事件与状态查询

2026-12-04 新增（拆单聚合）：同一个钱包在同一个市场的同一边、几分钟里拆成好几笔的成交，本站合成一张
**合单**；之后这个钱包在这一边的加码、撤退（买入之后卖出）和反手（转去买同一个市场的另一边），连成
一条**跟进链**。逐笔的事件、字段和端点全部保留，大额成交仍然一笔一行；合单是新增的对象和事件。

一个合单事件只有一种形状（合单对象，OpenAPI 里叫 `OrderEvent`），从四条路径送出去：

| 路径     | 怎么拿                                                                               | 谁能用                                   |
| -------- | ------------------------------------------------------------------------------------ | ---------------------------------------- |
| 拉取     | `GET /api/signals` 的 `bus[]`：`sourceType` 是 `order`，`payload` 就是合单对象（§7） | `large` 范围；延迟档按自己的基准时刻晚到 |
| 推送     | webhook 勾选 `order`：事件体还是 `BusEventV1`，`bus.payload` 就是合单对象（§10）     | `realtime` + `large` 范围                |
| 实时流   | `GET /api/stream?kind=order`：SSE 事件 `order`，`data` 就是合单对象（§24）           | `realtime` + `large` 范围                |
| 状态查询 | `GET /api/orders/{id}` 的 `events[]`（下面两个端点）                                 | `realtime` + `large` 范围                |

- **不新增订阅范围。** 合单和大额成交是同一类事实，有 `large` 范围的 key 直接能用；没有 `large` 的
  key 哪条路径都看不到合单（点名要了回 `403`）。
- **同一个事件，四处逐字段相同。** 四条路径读的是同一条事件记录。`rootId`、`event`、`seq` 三个合起来
  是幂等键，`bus[]` 和 webhook 里的 `dedupKey` 就是 `order:<rootId>:<event>:<seq>`。投递至少一次，
  按它去重。
- **`bus[]` 和 webhook 默认没有。** 总线的 `order` 类型和其他类型一样，由运营者打开（§4 的状态表），
  门槛比的是事件那一刻的链累计（默认 $100,000）；只看最近一小时，不回灌历史。实时流和状态查询不看
  这个开关。两类都订的，同一次出手会同时收到逐笔的 `large` 和合单的 `order`。
- **影子期的合单也在。** 合单推送（Telegram、Discord）打开之前引擎也在合，`mode` 是 `shadow`；
  打开之后写下的是 `live`。全小单（没有一笔单独过门槛、合计才过的）的链也送，`order.smallOnly` 写明。
- **一个例外。** 推送开着时，一条加码事件还没推出去、累计又涨过一档，它会原地换成新的累计，幂等键
  不变，读者只收到一条。跟着换的是 `at`、`orderId`（记到这条链最新的那张合单上，`ruleVersion` 跟着
  它读）、`chain`、`order` 和 `tier`；`knownBefore` 不变，还是读者在这条加码之前已知的累计。推送的
  三条路径各自送第一次读到的那份，之后不再改：实时流几秒内就读到，`bus[]` 和 webhook 在下一次投影时
  读（大约每 5 分钟一次），所以同一个幂等键在实时流和 `bus[]` 里可能各是一份。`/api/orders/{id}` 的
  `events[]` 是最新的。

### 合单对象

```typescript
interface OrderEvent {
  rootId: number; // 这条链的根合单编号（开链那张）
  orderId: number; // 引起这次事件的那张合单
  event: string; // open / add / exit / flip / final —— 开放集，认不得的跳过
  seq: number; // 同一条链上同一种事件的序号，从 0 数起
  at: number; // 事件写下的时刻（unix 秒）
  mode: string; // shadow = 只记录、没有推送；live = 推送开着 —— 开放集
  ruleVersion: number | null; // 合单规则的版本，规则的含义变了就加一，可以按它分开统计
  wallet: string | null; // 小写
  side: string | null; // 这条链的方向：BUY / SELL。买入链上的卖出（exit）也写 BUY
  market: {
    conditionId: string | null;
    title: string | null;
    slug: string | null;
    eventSlug: string | null;
    outcome: string | null; // 买卖的那一边
    outcomeIndex: number | null;
    asset: string | null; // 那一边的代币 id
  };
  chain: {
    // 这条链在事件那一刻的合计；usd、shares、vwap、orders、fills 只算同向的成交
    usd: number | null;
    shares: number | null;
    vwap: number | null; // 均价，按份额加权
    orders: number | null; // 同向合单几张（根合单算一张）
    fills: number | null; // 同向成交几笔
    exitUsd: number | null; // 买入链上卖出的累计金额
    exitShares: number | null;
    firstTs: number | null; // 同向合单里最早、最晚一笔成交的时刻
    lastTs: number | null;
  };
  order: {
    // 引起这次事件的那张合单在事件那一刻的样子
    usd: number | null;
    shares: number | null;
    vwap: number | null;
    fills: number | null;
    firstTs: number | null;
    lastTs: number | null;
    role: string | null; // root 开链那张 / add 同向跟进 / exit 买入链上的卖出 —— 开放集
    state: string | null; // open 还在合 / closed 已收单
    smallOnly: boolean | null; // 全小单
  };
  knownBefore: number | null; // 加码：读者此前已知的链累计
  tier: number | null; // 加码：链累计到了哪一档（这一档的门槛金额，美元）
  flipOf: number | null; // 反手：原来那条链的 rootId
}
```

| `event` | 什么时候                                                                                                                 | `orderId` 是   |
| ------- | ------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `open`  | 一条链的第一张合单过了门槛                                                                                               | 根合单         |
| `add`   | 同向跟进让链累计比读者已知的多到值得再说一次：跨过下一档，或者翻倍且多出 $25,000；两次之间有最短间隔，压住的那次到点再发 | 这次跟进的那张 |
| `exit`  | 买入链上，同一边卖出的份额到了买入份额的 50%（撤退）或 90%（清仓）；清仓之后这条链结束                                   | 卖出的那张     |
| `flip`  | 有一条活跃的买入链时，同一个钱包转去买同一个市场的另一边：新开一条链，`flipOf` 指回原来那条                              | 新链的根合单   |
| `final` | 一张合单收单（合并的时间窗关了），数字定稿                                                                               | 收单的那张     |

- **档位**是 $25,000、$50,000、$100,000、$250,000、$500,000、$1,000,000，再往上每翻一倍一档；`tier` 是
  加码那一刻链累计所在那一档的门槛，不到第一档是 `null`。2026-12-04 之前写下的加码事件没有这个数，也是
  `null`。
- **取不到的一律是 `null`**，不用 0 代替。2026-12-04 之前写下的事件没有记下事件那一刻的 `chain` 和
  `order`，有的照给，缺的是 `null`，不按现在的库补算（现在的样子问 `/api/orders/{id}`）。
- `knownBefore`、`tier` 只有 `add` 有值，`flipOf` 只有 `flip` 有值。

### `GET /api/orders`

合单列表，按触发时刻倒序：事件说的是刚发生了什么，这里是每张合单现在的样子。**零上游**，读本地表；
`realtime` 专属、要 `large` 范围；每把 key 每分钟 60 次，超了 `429` + `Retry-After: 60`。

| 参数          | 取值                  | 默认      | 说明                                                                     |
| ------------- | --------------------- | --------- | ------------------------------------------------------------------------ |
| `since`       | unix 秒               | 24 小时前 | 触发时刻的下限；最早往回 30 天，更早的截到 30 天（回显）。在未来回 `400` |
| `minUsd`      | `0`–`100000000`       | `10000`   | 这条链此刻的同向累计不低于它（美元）                                     |
| `wallet`      | `0x` + 40 位十六进制  | —         | 只看这个钱包                                                             |
| `conditionId` | `0x` + 64 位十六进制  | —         | 只看这个市场                                                             |
| `state`       | `open` `closed` `all` | `all`     | 还在合的、已收单的                                                       |
| `limit`       | `1`–`200`             | `50`      | 一页几行                                                                 |
| `cursor`      | 上一页的 `nextCursor` | —         | 原样带回来接着翻，连同第一页回显的 `since`；别拼它                       |

- 参数认不出来一律回 `400`，不悄悄换成默认值（带了就要对，空字符串也算带了）。实际生效的参数在响应里
  回显。
- `minUsd` 比的是**链**的累计，所以一张小的加码单、撤退单会跟着它的链出现。
- 触发时刻是引擎看到这张合单过门槛的时刻，同一秒的按编号倒序。翻页时把第一页回显的 `since` 和
  `nextCursor` 一起带上，就不丢不重；不带 `since` 的话每一页各按自己的时刻算「24 小时前」，翻得慢了
  窗口往后挪，最早那头的几张会翻不到。

```jsonc
{
  "updatedAt": 1796262600,
  "since": 1796176200, // 回显（截过的话是截过之后的）
  "minUsd": 10000,
  "wallet": null,
  "conditionId": null,
  "state": "all",
  "limit": 50,
  "cursor": null,
  "orders": [
    {
      "id": 8131, // GET /api/orders/{id} 查它
      "rootId": 8123,
      "role": "add", // root / add / exit —— 开放集
      "firedAt": 1796262572, // 触发时刻
      "closedAt": null, // 还在合
      "mode": "live",
      "ruleVersion": 1,
      "wallet": "0x1234…abcd",
      "side": "BUY", // 链的方向
      "market": { "conditionId": "0x…", "title": "Kings vs. Suns", "outcome": "Suns", … },
      "chain": { "usd": 211140, "orders": 3, "fills": 4, "exitUsd": 0, … }, // 链现在的合计
      "order": { "usd": 143640, "fills": 2, "role": "add", "state": "open", "smallOnly": false, … },
      "flipOf": null
    }
  ],
  "nextCursor": "1796262401.8127", // 没有下一页是 null
  "rules": { "defaultSinceHours": 24, "maxBackDays": 30, "defaultMinUsd": 10000, "maxLimit": 200 },
  "notice": "…"
}
```

`market`、`chain`、`order` 和合单对象里的同名字段同一个形状，只是读的是现在：`chain` 是这条链此刻的
合计（撤退之后 `exitUsd` 跟着涨），`order.state` 收单之后是 `closed`。

### `GET /api/orders/{id}`

一张合单现在的样子，外加它的成交明细、它所在那条链的全部事件和它的盘口读数。`id` 是 `/api/orders` 的
`id`，或者合单事件里的 `rootId`、`orderId`。门和上面一样，每把 key 每分钟 120 次。`id` 不是正整数回
`400`，没有这张合单回 `404`。

```jsonc
{
  "updatedAt": 1796262600,
  "order": { … }, // 和 /api/orders 的一行同形
  "fills": [
    {
      "ts": 1796262568, // 成交时刻
      "usd": 71820,
      "shares": 94500,
      "price": 0.76,
      "tx": "0x…", // 读不到是 null
      "taker": true, // 吃单；挂单成交只在点名补读时记下，不计入合计
      "counted": true, // 计没计入这张合单的合计
      "source": "feed" // feed 逐笔成交流 / reread 点名补读 —— 开放集
    }
  ],
  "fillsTruncated": false,
  "events": [ … ], // 这条链的全部事件（合单对象），按写下的先后
  "quotes": [
    {
      "event": "add", // 为哪个事件读的，和 events[] 的 event、seq 对得上
      "seq": 0,
      "kind": "follow", // post 首发 / final 收单定稿 / follow 加码撤退清仓 / delayed 延迟出口定稿 —— 开放集
      "status": "ok", // ok / timeout / error / pending / expired —— 开放集
      "at": 1796262575,
      "lastFillTs": 1796262568,
      "vwap": 0.7568, // 拿来比的均价
      "bestAsk": 0.78,
      "bestBid": 0.77,
      "ask100": 0.7805, // 按卖盘吃 $100 的均价
      "retention": 0.874, // 回报保留率，只对买入有
      "stale": false // 「已跑远」
    }
  ],
  "rules": { "fillsKeepDays": 90, "maxFills": 1000 },
  "notice": "…"
}
```

- **成交明细只留 90 天。** 这张合单的第一笔过了 90 天，`fills` 是 `null`（明细可能已经清掉了一部分，
  不给一份残缺的）；合单和链的合计、事件一直在。明细最多给 1,000 笔，按成交时刻从早到晚，多了
  `fillsTruncated` 是 `true`。
- `events[]` 是这条链的，不只是这张合单的：一条链上的几张合单查到的是同一份。反手开出的新链只有它自己的
  事件，`flipOf` 指回原来那条。
- `quotes[]` 是合单推送读盘口的记录，推送打开之前没有。读不到的价格是 `null`。

## 26. API 套餐：限速、能力与用量

每把 key 可以属于一个 API 套餐。套餐从哪来，按顺序：管理页直接给这把 key 指定的（Free 除外）；否则 key 主人买的、还在
有效期里的 API 套餐（同时有几个取最高的）；再否则，自己领的或指定成 Free 的 key 就是 Free；都没有就是**没有套餐的 key**，
走本文前面写的每一条规则，下面这些都不适用。

**拿一把免费 key：** 登录后在 [价格页](https://whalewatch.wired.fund/developers/pricing) 或「我的 → API key」点「领免费 key」，
不用付款信息。一人一把，明文只显示一次；丢了就吊销再领，一天最多领 3 次。以后买了套餐，同一把 key 直接升级，到期回到 Free。

| 套餐 | 每分钟（所有接口合计） | 数据接口深度（§23） | 信号 | 实时流（§24） | Webhook（§10） | 商用 |
| ---- | ---- | ---- | ---- | ---- | ---- | ---- |
| Free | 30 | 免费档 | 延迟档 | — | — | 否，要署名 |
| Hobby | 120 | 付费档 | 实时 | — | — | 否，要署名 |
| Pro | 300 | 开发者档 | 实时 | 2 条连接 | 有 | 否，要署名 |
| Business | 1,200 | 开发者档 | 实时 | 5 条连接 | 有 | 可以 |
| Enterprise | 6,000 | 开发者档 | 实时 | 10 条连接 | 有 | 可以 |

这是出厂值，运营者可以改；以 `/developers/pricing` 上写的为准。

- **总桶。** 有套餐的 key，所有带 key 的接口（信号、市场卡和子段、钱包卡、读物、数据接口、实时流的建连）
  共用一个每分钟的桶，窗口 60 秒。各接口原来的限流（会打上游的接口每 key 的预算、数据接口和全站的上限）
  照旧叠在上面，那些护的是上游配额。超了回：

  ```json
  HTTP/1.1 429
  Retry-After: 37

  { "error": "rate limited — …", "plan": "hobby", "limitPerMin": 120, "retryAfterSec": 37 }
  ```

  所有 Free 套餐的 key 另外合用一个每分钟 600 次的桶。自己没超、合用的满了也回 `429`，`error` 里写着
  `all Free keys together`；等 `Retry-After` 秒再试。付费套餐不进这个桶。

- **套餐不含的能力**回 `403`，写明要哪个套餐（`requiredPlan` 是此刻第一个含这项能力的套餐，一个都没有时是
  `null`）：

  ```json
  { "error": "the live stream is not included in the Hobby plan — it needs Pro or above", "plan": "hobby", "requiredPlan": "pro" }
  ```

  Free 套餐的 key 拿信号按延迟档（`tier` 是 `delayed`），要实时的接口回这个 `403`（`requiredPlan: "hobby"`）；
  接口同时要一项能力的（比如钱包情报），`requiredPlan` 是实时和这项能力都有的第一个套餐（钱包情报是 `pro`）。
- **实时流**的每 key 连接数按套餐，`hello.limits.maxConnectionsPerKey` 写的是这把 key 的上限。套餐换成不含
  实时流的，已开的连接在下一次重新核对时断开（`bye`，`access_changed`）。
- **Webhook** 投递时看 key 的套餐：不含 Webhook 的跳过，端点的登记不删，换回含 Webhook 的套餐就接着投。
- **用量**按 key、按 UTC 日、按五组（`signals` `market` `wallet` `data` `stream`）计数，留 400 天；本人在
  `/me` 的 API key 一栏下面看，接口是 `GET /api/me/usage`（§17）。
- **钱包情报**（`POST /api/wallets/intel`，§27）要 Pro 及以上；没有套餐的 key 按主人的会员档折算（开发者档当
  Pro、付费档当 Hobby）。按地址数计量、按地址数扣总桶。

## 27. 钱包情报：一次查一批地址

### `POST /api/wallets/intel`

一次给最多 100 个钱包地址，回本站本地库里每个地址的读数。**零上游调用**：成绩是引擎定时从 Polymarket 读来存下
的，这次请求不去现取；本站没见过的地址回 `{ "address": "0x…", "known": false }`，不补。要现取一个钱包的盈亏
拆解，用钱包卡（§19）。

- **鉴权**：API key（`x-feed-token` 或 `Bearer`），要 `wallet` 范围，`realtime` 专属。
- **套餐**：有套餐的 key 要 Pro 及以上（套餐表的「钱包情报」一项，§26），不够回 `403`
  `{ error, plan, requiredPlan }`。没有套餐的 key 按主人的会员档折算：开发者档可用，付费档不可用（同样的
  `403`，`plan` 是 `hobby`、`requiredPlan` 是 `pro`）。运营者也可以直接给一把老 key 指定 Pro 套餐。
- **计量和限速按地址数**：去重后 n 个地址记 n 次（`wallet` 组），有套餐的 key 从总桶里扣 n 次，超了回 `429`
  `{ error, plan, limitPerMin, retryAfterSec }`；没有套餐的 key 每分钟最多 600 个地址，超了回 `429`（带
  `Retry-After`）。没带 key、key 不认得或已撤销回 `401`。
- **请求体**：`{ "addresses": ["0x…", …] }`。大小写不限，按小写去重后 1–100 个；有一个格式不对整批 `400`，
  `error` 写明是第几个（`addresses[3] is not a wallet address …`）。

```bash
curl -s -X POST "$BASE/api/wallets/intel" \
  -H "x-feed-token: $KEY" -H "content-type: application/json" \
  -d '{"addresses":["0x1111111111111111111111111111111111111111","0x2222222222222222222222222222222222222222"]}'
```

```json
{
  "updatedAt": 1766000000,
  "count": 2,
  "wallets": [
    {
      "address": "0x1111111111111111111111111111111111111111",
      "known": true,
      "stats": {
        "pnl": 412000, "economicPnl": 425300, "pnl7d": 18200, "pnl30d": 61000,
        "winRate": 0.64, "roi": 0.21, "settledMarkets": 182, "marketsTraded": 240,
        "fetchedAt": 1765990000
      },
      "smartMoney": { "inPool": true, "whitelist": false, "scoreBand": "high" },
      "labels": ["smart_money", "official_board"],
      "follow": { "verdict": "followable", "computedAt": 1765980000 },
      "firstActivityAt": 1701000000
    },
    { "address": "0x2222222222222222222222222222222222222222", "known": false }
  ],
  "notice": "研究用途读物 · 不是信号 · 非投资建议 · 只读非托管"
}
```

字段：

| 字段 | 说明 |
| ---- | ---- |
| `wallets[]` | 按请求里第一次出现的顺序，一个地址一行（小写）。 |
| `known` | `false` = 本站本地库里没有这个地址的任何读数；这一行只有 `address` 和 `known`。 |
| `stats` | 本站存下的成绩：`pnl`（已实现盈亏，主页口径，手续费前）、`economicPnl`（全口径，含返佣奖励）、`pnl7d` / `pnl30d`、`winRate`、`roi`、`settledMarkets`、`marketsTraded`、`fetchedAt`（读的时刻）。没读过是 `null`，单个字段读不到也是 `null`。 |
| `smartMoney` | `inPool` 在不在本站的聪明钱池，`whitelist` 运营者手加的，`scoreBand` 池里评分的分档 `high` / `mid` / `low`（原始分数不对外，不在池里是 `null`）。 |
| `labels` | 开放集，今天有：`smart_money`（在聪明钱池）、`whitelist`、`official_board`（上过 Polymarket 官方盈利榜）、`big_winner`（本站记下过它一笔大赢）、`winner_lead`（大赢家线索）、`fresh_wallet`（第一次活动在 7 天内）、`market_maker`（交易过 ≥ 1,000 个市场，多半是做市）。不认识的请忽略。 |
| `follow` | 跟单结论（钱包页「跟得上」那一块）：`verdict` 是 `followable` 跟得上 / `runsAway` 跑得快 / `unprofitable` 跟了不赚钱 / `thin` 样本不够（开放集），`computedAt` 是算的时刻（每 6 小时重算）。近 90 天没进任何一档提醒是 `null`。 |
| `firstActivityAt` | 第一次在 Polymarket 上有活动的时刻（Unix 秒）；本站没查过是 `null`。 |
| `sameEntity` | 疑似同一人：`{ wallets, strong }`，`wallets` 是同一组的其他钱包，`strong` = 有链上资金往来的证据（否则只是动作高度同步）。**站点没公开这项时整个字段不出现**；公开时不在任何组里是 `null`。 |

别把 `known: false` 读成「这个钱包没交易过」：它只说明本站没注意过它（没进过提醒、没上过榜、没被查过）。

## 28. 数据接口：流动性奖励与永续爆仓

2026-12-18 新增：两组本站自己攒下的读数，站内 `/rewards` 和 `/perps/liquidations` 读的同一份。全部读本地表，
**零上游**；不是信号：没有事件 id、不推送、不进战绩。key、分档、`401` / `403` / `400`、限流（和 §23 的各条
端点共用一份预算）、60 秒缓存、`ETag` 和每个响应都带的 `updatedAt` / `plan` / `notice`，规矩和 §23 一样。

- **流动性奖励：** 奖励循环每 30 分钟读一次 CLOB 的奖励列表，存下每天奖励不少于 $1 的市场（12 月中旬大约
  7,200 个，每天合计约 $94,000），每个市场每个 UTC 日再记一行。列表是此刻的快照，各档一样；历史只有日线。
- **永续爆仓：** 永续成交循环每 2 分钟读一次各品种的成交，上游标为爆仓的成交存 90 天，每个品种每小时的
  买卖额和爆仓额存 400 天。**每个爆仓数都是下限：** 上游只给保险基金接管（`method: "backstop"`）的成交打爆仓
  标记，在盘口里成交掉的强平单和自动减仓不标。被强平的是哪一方上游不给，本站按成交价和标记价推：成交价低于
  标记价是多头被强平，高于是空头。

各档能往回多远：

| 端点                                   | `free`（不带 key） | `paid`                 | `dev`                   |
| -------------------------------------- | ------------------ | ---------------------- | ----------------------- |
| `/api/data/rewards`                    | 此刻的快照         | 同左                   | 同左                    |
| `/api/data/rewards/{cid}/history`      | 日线 7 天          | 日线 90 天             | 日线 400 天（本站只留 400 天） |
| `/api/data/perps/liquidations`         | 7 天               | 90 天                  | 90 天（明细只留 90 天） |
| `/api/data/perps/liquidations/history` | 日线 7 天          | 日线、小时线 90 天     | 日线、小时线 400 天     |

- 免费档要小时线回 `403`；天数超过上限截到上限，响应里的 `days` 是实际给的天数、`maxDays` 是上限。
- 奖励和永续成交都是这一版上线才开始记的：「90 天」要等真攒够了天数。历史响应带 `recordedSince`，在那之前
  没有点，不是 0。

```bash
# 不带 key：每天奖励前 20 的市场、近 7 天的 BTC 爆仓（≥ $100k）
curl -s "https://whalewatch.wired.fund/api/data/rewards?limit=20" | jq '.rows[] | {question, ratePerDay, maxSpreadCents, minSize}'
curl -s "https://whalewatch.wired.fund/api/data/perps/liquidations?instrument=btc-usd&minUsd=100000" | jq '.rows[] | {ts, liquidated, notional}'

# 付费会员的 key：近 30 天全站每小时的多空爆仓额
curl -s -H "x-feed-token: $WHALEWATCH_KEY" \
  "https://whalewatch.wired.fund/api/data/perps/liquidations/history?interval=1h&days=30" | jq '.points[] | {ts, liqLongUsd, liqShortUsd}'
```

### `GET /api/data/rewards`

此刻有流动性奖励的市场，按每天奖励从高到低。站内 `/rewards` 上「$1,000 挂单的估算」不在这里：那是页面上的
读数，有自己的门槛。

| 参数            | 说明                                                                   |
| --------------- | ---------------------------------------------------------------------- |
| `limit`         | 最多给几行，1–1000，默认 100                                           |
| `minRatePerDay` | 只要每天奖励不少于它的市场（美元），0–1000000 的数，默认 0；不对回 400 |

```typescript
interface DataRewards {
  updatedAt: number;
  plan: string; // free / paid / dev —— 开放集
  limit: number; // 回显
  readAt: number | null; // 奖励列表最近一次读成功的时刻；还没读到过为 null
  stale: boolean; // 最近一次读成功超过 100 分钟（或从没读到过）
  markets: number; // 此刻有奖励的市场一共几个（不看 minRatePerDay）
  totalRatePerDay: number; // 它们每天的奖励合计（美元）
  minRatePerDay: number; // 回显
  matched: number; // 每天奖励不少于 minRatePerDay 的市场几个（rows 最多 limit 行）
  rows: {
    conditionId: string;
    rank: number; // 最近一次读到它时，按每天奖励排第几（1 起）
    question: string;
    groupItemTitle: string | null; // 多选事件里的这一项
    marketSlug: string | null;
    eventSlug: string | null;
    category: string | null; // 一级品类（按事件）；不知道为 null
    ratePerDay: number; // 每天的奖励（美元）
    maxSpreadCents: number; // 计分的最大价差（美分）：挂单离中间价不超过它才计分
    minSize: number; // 计分的最小份数
    competitiveness: number | null; // 上游给的 market_competitiveness（口径没公开，只作参考）
    spread: number | null; // 买一卖一价差（0–1）
    volume24h: number | null; // 美元
    price: number | null; // 第一个结果的价（0–1）
    outcome0: string | null;
    outcome1: string | null;
    marketEnd: number | null; // 市场的截止时刻
    firstSeen: number; // 本站第一次在奖励列表里见到它
    seenAt: number; // 最近一次见到它
  }[];
  notice: string;
}
```

- 上游的奖励列表里同额的市场每次排的顺序不一样，翻页时会重复、漏掉几个。本站去了重，一个市场连着两轮完整的
  读数都没出现才删，所以偶尔有一个刚结束奖励的市场多留一轮（`seenAt` 比 `readAt` 早）。
- 计分规则和每天怎么分钱见 Polymarket 的流动性奖励文档；本站只转述上游给的参数，不保证你挂单能拿到多少。

### `GET /api/data/rewards/{cid}/history`

一个市场每天的奖励：那个 UTC 日奖励循环最后一次读到的每天奖励、最大价差、最小份数。`cid` 格式不对回 `400`；
本站从没记到过这个市场的奖励不是错误，回 `200`、`points` 为空。

| 参数       | 说明                                                                           |
| ---------- | ------------------------------------------------------------------------------ |
| `interval` | 只有 `1d`（默认）；别的值回 400                                                |
| `days`     | 往回几天，正整数，默认 7；超过这一档的上限截到上限（见上面的分档表）           |

```typescript
interface DataRewardHistory {
  updatedAt: number;
  plan: string;
  interval: string; // 回显：1d
  days: number; // 实际给的天数
  maxDays: number; // 这一档最多几天
  conditionId: string; // 小写
  current: {
    question: string;
    groupItemTitle: string | null;
    marketSlug: string | null;
    eventSlug: string | null;
    rank: number;
    ratePerDay: number;
  } | null; // 它此刻在奖励列表里的样子；此刻没有奖励为 null
  window: { from: number; to: number } | null; // 只给过完的 UTC 日（今天不在里面）；从没记到过为 null
  recordedSince: number | null; // 本站第一次记到这个市场的奖励那天（这个市场的，不是全站）
  points: {
    ts: number; // 那一天 UTC 0 点
    day: string; // YYYY-MM-DD
    ratePerDay: number | null; // 那天没有读数为 null，不是 0
    maxSpreadCents: number | null;
    minSize: number | null;
  }[]; // 按天升序，一天一项；recordedSince 以前没有项
  notice: string;
}
```

- **那天没有读数是 `null`：** 那天它不在每天 ≥ $1 的列表里（奖励停了或者降到了 $1 以下），或者那天奖励循环
  一次都没读成。两种分不开，都不是 0。
- 一天里奖励改过的，这里是那天最后一次读到的；一天之内的变化不留。

### `GET /api/data/perps/liquidations`

永续爆仓明细：上游标为爆仓的成交，新的在前，一页最多 `limit` 行，用 `before` 往回翻。

| 参数         | 说明                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------- |
| `instrument` | 品种：小写的交易对，和 `/perps` 页地址里的一样（`btc-usd`），不分大小写；不给是全部品种；格式不对回 400，不认识的品种回 404 |
| `side`       | 被强平的一方：`long` / `short`；不给是两边                                                     |
| `minUsd`     | 名义额不少于它（美元），0–1000000000 的数，默认 0                                              |
| `days`       | 往回几天，正整数，默认 7；超过这一档的上限截到上限（不带 key 7 天，付费和 dev 90 天）          |
| `limit`      | 最多给几行，1–1000，默认 100                                                                  |
| `before`     | 翻页：上一页响应里的 `next`，原样放进来                                                       |

```typescript
interface DataPerpsLiquidations {
  updatedAt: number;
  plan: string;
  days: number; // 实际给的天数
  maxDays: number; // 这一档最多几天
  limit: number; // 回显
  instrument: string | null; // 回显（小写）；没筛为 null
  side: string | null; // 回显：long / short；没筛为 null
  minUsd: number; // 回显
  window: { from: number; to: number }; // from = 此刻往回 days 天，to = 此刻
  lowerBound: true; // 每个数都是下限
  rows: {
    tradeId: number; // 上游的成交编号（≤ 9e15，在 JS 安全整数以内）
    instrument: string; // 小写交易对：btc-usd
    display: string; // 页面上的名字：BTC-USD
    ts: number; // 成交时刻（unix 秒）
    tsMs: number; // 同一刻的毫秒
    liquidated: string; // 被强平的一方：long / short（按成交价和标记价推）
    takerSide: string; // 主动方：buy / sell
    price: number;
    quantity: number; // 合约数
    notional: number; // 价 × 数量（美元）
    mark: number | null; // 上游给的标记价
    method: string | null; // 上游给的接管方式（今天只有 backstop）
  }[]; // 新的在前
  next: string | null; // 还有更早的：下一页把它原样放进 before；这一页不满 limit 行为 null
  notice: string;
}
```

- **翻页：** 下一页带同样的参数，再加 `before=<next>`；`next` 是这一页最后一行的 `<毫秒>:<tradeId>`，只给比它早的。
  时间窗每次都从此刻往回算 `days` 天，翻到窗口的起点就没有下一页了。
- 一次大的强平在上游会切成好几笔成交：同一个品种、同一方向、相隔几秒的一串行。要按「一次爆仓」看，自己按
  时间把它们合起来（站内爆仓提醒的口径：同品种同方向、相邻两笔相隔不超过 60 秒算一串）。

### `GET /api/data/perps/liquidations/history`

永续每小时或每天的成交和爆仓汇总：主动买入额、主动卖出额、成交笔数、多头和空头被强平的名义额、爆仓笔数。
不给品种是全站合计。

| 参数         | 说明                                                                          |
| ------------ | ----------------------------------------------------------------------------- |
| `interval`   | `1d`（默认）/ `1h`；小时线要付费会员或 dev 的 key，免费档回 403               |
| `days`       | 往回几天，正整数，默认 7；超过这一档、这种粒度的上限截到上限（见上面的分档表） |
| `instrument` | 品种（同上）；不给是全站合计；格式不对回 400，不认识的品种回 404              |

```typescript
interface DataPerpsLiqHistory {
  updatedAt: number;
  plan: string;
  interval: string; // 回显：1d / 1h
  days: number;
  maxDays: number;
  instrument: { instrumentId: number; slug: string; display: string } | null; // 全站合计为 null
  window: { from: number; to: number } | null; // 本站还没读到过成交为 null
  readThrough: number | null; // 读到了哪一刻（窗口的终点由它往前取整）
  recordedSince: number | null; // 本站第一次读到成交的那个小时（给了品种是这个品种的）
  lowerBound: true; // 爆仓额、爆仓笔数是下限
  points: {
    ts: number; // 这一根的起点（日线是 UTC 0 点）
    hours: number; // 这一根里读到了几个小时（小时线 0 或 1，日线最多 24）
    buyUsd: number | null; // 主动买入额（美元）；hours 为 0 时这一项和下面几项都是 null
    sellUsd: number | null; // 主动卖出额
    trades: number | null; // 成交笔数（不含品种结算时的平仓）
    liqLongUsd: number | null; // 多头被强平的名义额（美元）
    liqShortUsd: number | null; // 空头被强平的名义额
    liqCount: number | null; // 爆仓笔数
  }[]; // 按 ts 升序；recordedSince 以前没有项
  notice: string;
}
```

- **只给过完、读全了的时段：** 窗口的终点是 `readThrough` 往前最后一个整点（日线是 UTC 0 点）。给了品种，
  `readThrough` 是这个品种最近一次读成功的时刻；全站是 15 分钟内读成功过的在线品种里最早的那一个（都落后了，
  按读到过的品种里最早的那个）——和 `/perps/liquidations` 页面上的柱子同一条。
- **`hours` 怎么数：** 给了品种，它第一次有成交以后、`readThrough` 以前的每个小时都算读到了，那一小时没有
  成交记 0；全站只有某个品种有成交行的小时才算读到了（最忙的 BTC 每分钟都有成交，一行都没有就是没读到）。
  `hours` 为 0 时各项是 `null`，不是 0。
- 买卖说的是主动成交（吃单）那一方；爆仓额是下限（见本节开头）。
