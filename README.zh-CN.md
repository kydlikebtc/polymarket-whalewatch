<div align="center">

<img src="docs/logo.png" alt="WhaleWatch" width="96" height="96">

# WhaleWatch

**开源的 [Polymarket](https://polymarket.com) 巨鲸监控与市场看板。**

大单、拆单建仓、新钱包、聪明钱共识、未平仓量、资金流向、永续合约，外加一份给自己每条信号打分的公开战绩。

[**官网**](https://whalewatch.wired.fund) · [使用指南](https://whalewatch.wired.fund/docs) · [API](https://whalewatch.wired.fund/developers) · [Telegram 频道](https://t.me/Polymarket_WhaleWatch) · [自己部署](#-自己部署) · [English](README.md)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![CI](https://github.com/kydlikebtc/polymarket-whalewatch/actions/workflows/ci.yml/badge.svg)](https://github.com/kydlikebtc/polymarket-whalewatch/actions/workflows/ci.yml)
[![Node 22](https://img.shields.io/badge/Node-22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js%2016-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Telegram](https://img.shields.io/badge/Telegram-%E9%A2%91%E9%81%93-26A5E4?logo=telegram&logoColor=white)](https://t.me/Polymarket_WhaleWatch)

</div>

![WhaleWatch 大单流](docs/dashboard.png)

<sub>大单流页面（现在在 <code>/trades</code>），2026 年 7 月截图。之后首页换成了总览看板，界面有了中英文切换和深色主题，
最新样子请看 <a href="https://whalewatch.wired.fund">whalewatch.wired.fund</a>。</sub>

---

Polymarket 上的巨鲸很少大张旗鼓：大仓位拆成很多小单，用新开的钱包，挑赔率合适的时候买。WhaleWatch 全天候盯着公开成交，把这些模式找出来，几秒内推到 Telegram、Discord 和浏览器，并记下每类信号事后到底准不准。围绕它的是一整套 Polymarket 市场看板：涨跌、成交量、未平仓量、巨鲸资金流、结算清零、日历、排行、永续合约，以及和 Kalshi 的比价。

它**只读公开数据**：不需要 Polymarket 账户和密钥，不交易，不托管资金。

## 🌐 官网和这个仓库

|            | [whalewatch.wired.fund](https://whalewatch.wired.fund) | 这个仓库                                    |
| ---------- | ------------------------------------------------------ | ------------------------------------------- |
| 是什么     | 维护者自己运营的官方站点，2026 年 6 月上线             | 这个站点的完整源代码                        |
| 数据       | 引擎上线以来记下的全部数据                             | 只有代码；新部署从上线那天开始记录          |
| 费用       | 浏览免费；会员和 API 套餐提供提醒、历史数据和实时数据  | 按 [AGPL-3.0](LICENSE) 免费使用，服务器自备 |
| 账户和付费 | Telegram 或 Discord 登录，Stripe 付款                  | 同一套代码，填上你自己的密钥就能开          |

官网运行的东西没有另藏一个私有版本：页面、引擎、会员账户、付费、数据 API 和 MCP 服务都在这里。不在这里的是官网的数据库、密钥和名称（见 [TRADEMARKS.md](TRADEMARKS.md)）。

## ✨ 功能

**巨鲸与信号**

|     | 功能       | 做什么                                                                       |
| :-: | :--------- | :--------------------------------------------------------------------------- |
| 🔔  | 大单提醒   | 超过金额门槛的成交，几秒内推送，按金额分档                                   |
| 🧩  | 拆单识别   | 把凑成一个大仓位的多笔小单合成一张单，并跟踪后续加仓                         |
| 🆕  | 新钱包     | 每一行都标出核实过的地址年龄，新钱包低价买入一眼可见                         |
| 🏆  | 聪明钱名单 | 每天从官方盈利榜取种子，再加上榜单漏掉的小而准的钱包，按已结算战绩打分       |
| 🔥  | 共识与分歧 | 名单里多个钱包买同一结果，或分别押在对立结果上                               |
| 📐  | 验证闭环   | 每条提醒都记下 1 小时、24 小时走势和最终结算                                 |
| 🧾  | 策略中心   | 26 档模拟策略（含反向对照），按真实盘口成交                                  |
| 📜  | 公开战绩   | 每条公开发出的信号都打分，并写进每天追加、不可改写的哈希链                   |
| 🔍  | 钱包档案   | 持仓、已结算胜率、净盈亏和全口径盈亏、赔率分布、闲置资金、它触发过的全部提醒 |

**市场数据**，全部读引擎自己记的表，访客刷新不会多请求 Polymarket 一次

|     | 功能                 | 展示什么                                                       |
| :-: | :------------------- | :------------------------------------------------------------- |
| 📊  | 总览、市场、事件     | 每 5 分钟读一次成交最活跃的 1,000 个市场，按市场、事件、品类看 |
| 🗺️  | 热力图和日历         | 钱在哪里、往哪里走；未来 7 天结束或开赛的事件和结算进度        |
| 💰  | 未平仓量和资金流     | 全站和单个市场的未平仓量；大单买卖，分出聪明钱和新钱包         |
| 💥  | 结算清零             | 市场结算时输的一方当初投进去多少                               |
| ⏳  | 尾盘收益             | 快定局的市场还能赚多少（年化）；负风险组合加总偏离 $1 的地方   |
| 📉  | 永续合约             | Polymarket 永续的价格、未平仓量、资金费率、巨鲸持仓和爆仓      |
| 🎁  | 流动性奖励           | 每个市场给做市挂单的奖励，前 200 个附按盘口估算的收益          |
| 🔀  | Polymarket 对 Kalshi | 同一个问题在两个平台上的价格                                   |
| 📈  | 每日指数和事件复盘   | 方法固定、每天定格的读数；每个大事件结算后的复盘页             |

**给会员和开发者**

- 个人提醒规则（价格线、涨跌、成交量、未平仓量、巨鲸、关注的钱包），推到 Telegram、Discord 或浏览器。
- 分档的数据 API、巨鲸动向的 SSE 实时流、带 HMAC 签名的 Webhook、CSV 导出、图表嵌入，以及给 AI 助手用的[MCP 服务](mcp)。接口文档在 [`docs/api-access.md`](docs/api-access.md)，站内 [`/api-docs`](https://whalewatch.wired.fund/api-docs) 也有，附 OpenAPI 文档。
- Discord 机器人（斜杠命令、会员身份组），Telegram 机器人（登录和个人推送）。

每个页面怎么看，站内的[使用指南](https://whalewatch.wired.fund/docs)都有说明。

## 🧪 数字说明了什么，没说明什么

监控工具一般只给信号，默认它们有用。这个项目给自己的信号打分，并公开结果。[`scripts/edge-audit.ts`](scripts/edge-audit.ts) 按买入价、扣掉手续费、把同一市场的多条提醒算作一件事，重新给每条已结算的提醒打分。2026 年 8 月那一轮，**60 个分组里没有一个的优势经得起多重检验校正**；「单子越大越聪明」被直接否定，「新钱包就是内幕」因为样本太少还证明不了。模拟策略里留着反向对照（同一个探测器，押相反一边）也是这个原因。

请把 WhaleWatch 当成**帮你找值得看的东西**的工具，不要当成交易信号来源。让它保持诚实的战绩公开在[`/record`](https://whalewatch.wired.fund/record)，[`scripts/verify-digest.ts`](scripts/verify-digest.ts) 能对任何一个部署重算它的哈希链。

## 🚀 自己部署

推荐的部署是一台常开的小服务器跑 Docker Compose：网站和引擎在同一个容器里，SQLite 放在命名卷上。引擎是 7×24 的记录器，停机多久，历史就缺多久。

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
cp .env.example .env        # 至少填 PUBLIC_URL 和 ADMIN_TOKEN
docker compose up -d --build
# 网站 → http://<服务器>:61001（宿主机端口在 docker-compose.yml 里改）
docker compose logs -f      # 看引擎心跳
```

启动不需要任何 API 密钥，读的都是 Polymarket 的公开接口。给别人用之前：

- `PUBLIC_URL` 设成站点的 https 地址，`ADMIN_TOKEN` 设成足够长的随机串；`/manage` 和所有写操作都要这个令牌，不设的话远程写入一律关闭。
- 端口前面放一个负责 TLS 的反向代理。
- 镜像以 `NODE_ENV=production` 运行。不要把 `npm run dev` 或任何非生产模式暴露出去：非生产模式下每个请求都被当成管理员。
- 引擎每天把数据库快照到同一个卷上，请再拷一份到别的机器。

可选的对接，没填密钥就不开（全部写在 [`.env.example`](.env.example) 里）：

| 对接                         | 设置项                                                               | 说明                                                       |
| ---------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| Telegram 频道、机器人、登录  | `TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHANNEL_ID`、`TELEGRAM_BOT_USERNAME` | `npx tsx scripts/test-telegram.ts` 发一条测试消息          |
| Discord 机器人、身份组、登录 | `DISCORD_*`                                                          | [docs/discord-setup.md](docs/discord-setup.md)             |
| 会员付费                     | `STRIPE_*`、`BILLING_MANUAL_ENABLED`                                 | [docs/membership-services.md](docs/membership-services.md) |
| 浏览器推送                   | `WEB_PUSH_PUBLIC_KEY`、`WEB_PUSH_PRIVATE_KEY`                        | `npm run web-push-keys` 生成一对密钥                       |
| 自动发 X                     | `X_API_KEY`、`X_API_SECRET`、`X_MONTHLY_BUDGET_USD`                  | 发帖账号在 `/manage` 里授权                                |
| AI 解读                      | `ANTHROPIC_API_KEY`                                                  | `AI_EXPLAIN=0` 关闭                                        |
| 市场旁的交易链接             | `TRADE_LINK_BASE`                                                    | 不设就打开 Polymarket 的市场页                             |
| 「可能是同一人」里的老钱包   | `ENTITY_RPC_URLS`                                                    | 能查较早日志的 Polygon 节点                                |

### 本地开发

需要 **Node 22**，镜像构建和运行用的都是这个版本。

```bash
npm install
npm run dev               # 网站 + 内嵌引擎 → http://localhost:3000
npm test                  # 约 8,700 个测试，不联网，几分钟
npm run typecheck
npx tsx scripts/dry-run.ts  # 不需要任何密钥，把整条流程实跑一遍
```

约定、PR 要跑的检查和不收的改动见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 🧠 工作原理

- **上游：** Polymarket 的 Data API v2、Gamma API、CLOB 盘口和市场 WebSocket、永续接口（`api.perpetuals.polymarket.com`），以及一个公共 Polygon RPC；比价页另读 Kalshi 的公开市场数据。全部公开、只读。
- **引擎：** [`worker/`](worker) 里自调度的循环，在 Next.js 进程里启动（[`instrumentation.ts`](instrumentation.ts)），也可以用 `npm run worker` 单独跑。负责轮询、识别、记录、推送和打分。
- **存储：** 一个 SQLite 文件。大部分是可以重建的缓存；提醒台账、已发布信号、会员、API 密钥（只存 sha256）和推送目标不是，请备份。
- **网站：** Next.js 16 和 React 19。市场数据页只读引擎写好的表，访客再多也不增加上游请求；大单流、钱包档案和市场卡的一部分读实时接口，前面有缓存和请求预算。

带图的完整说明见 [ARCHITECTURE.md](ARCHITECTURE.md)。

```
app/        Next.js 网站：64 个页面，227 个路由处理器（217 个在 /api 下）
lib/        上游客户端、识别、打分、市场数据序列、推送、付费、中英文词典
worker/     引擎循环
mcp/        MCP 服务，以 whalewatch-mcp 发布在 npm（MIT）
scripts/    审计、金丝雀、运维和配置工具
docs/       API 文档、配置指南、设计文档、示例代码（MIT）
```

TypeScript · Next.js 16 · React 19 · better-sqlite3 · zod · vitest

## 🤝 参与和社区

- 提问、建议、报 bug：[issues](https://github.com/kydlikebtc/polymarket-whalewatch/issues)。
- 提交代码：先看 [CONTRIBUTING.md](CONTRIBUTING.md)；PR 会跑类型检查和全部测试。
- 安全问题：按 [SECURITY.md](SECURITY.md) 私下报告，不要发公开 issue。
- 行为准则：[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
- 公告和实时提醒：[Telegram 频道](https://t.me/Polymarket_WhaleWatch)。

| 文档                                                       | 内容                                        |
| ---------------------------------------------------------- | ------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)                         | 数据流、子系统、引擎循环、请求路径          |
| [CHANGELOG.md](CHANGELOG.md)                               | 每次上线了什么，包括对已公布数字的更正      |
| [DESIGN.md](DESIGN.md)                                     | 界面规则：颜色、页面结构、共用组件          |
| [docs/README.md](docs/README.md)                           | 设计和实现文档索引                          |
| [docs/api-access.md](docs/api-access.md)                   | 数据 API 和信号接口文档（站内 `/api-docs`） |
| [docs/membership-services.md](docs/membership-services.md) | 会员、网站服务、付费和个人通知              |
| [docs/discord-setup.md](docs/discord-setup.md)             | Discord 应用、机器人、身份组、频道和命令    |

## 📄 许可证

WhaleWatch 是开源项目。

| 部分                                                     | 许可证                                          |
| -------------------------------------------------------- | ----------------------------------------------- |
| 除下面两个目录外的整个仓库                               | [GNU AGPL-3.0](LICENSE)（SPDX `AGPL-3.0-only`） |
| [`mcp/`](mcp)：发布在 npm 上的 MCP 服务 `whalewatch-mcp` | [MIT](mcp/LICENSE)                              |
| [`docs/examples/`](docs/examples)：API 调用示例          | [MIT](docs/examples/LICENSE)                    |

AGPL-3.0 在这里的意思：你可以使用、研究、修改、自己部署这些代码，也可以拿它提供服务，包括商业服务。如果你修改了代码，并通过网络让别人使用你的版本，就必须向这些用户提供你那个版本的完整源代码，许可证不变。MCP 服务和 API 示例是 MIT，可以直接放进你自己的产品，没有这个条件。

许可证只管代码，不管：

- **市场数据。** 软件从 Polymarket（以及 `/compare` 页上从 Kalshi）读到的数据归它们所有，受它们的条款约束。自己部署，就要自己遵守这些条款和请求频率限制。
- **已公布的数字。** 官网公布的战绩和指数 CSV 里 WhaleWatch 自己算出的部分按 CC BY 4.0 提供；底下的市场数据仍受来源方条款约束。
- **名称和标志。** 见 [TRADEMARKS.md](TRADEMARKS.md)。

这里的任何内容都不是投资建议，见 [DISCLAIMER.md](DISCLAIMER.md)。Copyright (C) 2026 kydlikebtc and contributors.

<div align="center">
<sub>与 Polymarket、Kalshi 无关 · 只用公开数据 · 不交易、不托管、不构成投资建议</sub>
</div>
