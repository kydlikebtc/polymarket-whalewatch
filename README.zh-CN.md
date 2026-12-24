<div align="center">

<a href="https://whalewatch.wired.fund">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.png">
    <img src="docs/brand/wordmark-light.png" alt="WhaleWatch" width="344">
  </picture>
</a>

<h3>跟着 Polymarket 上的大钱走。</h3>

<p>巨鲸成交、聪明钱持仓、资金流向、永续合约，都在一个开源看板里，<br>还有一份给自己每条信号打分的公开战绩。</p>

<p>
<a href="https://whalewatch.wired.fund"><b>官网</b></a> ·
<a href="https://whalewatch.wired.fund/docs">使用指南</a> ·
<a href="https://whalewatch.wired.fund/developers">API</a> ·
<a href="https://t.me/Polymarket_WhaleWatch">Telegram</a> ·
<a href="#-自己部署">自己部署</a> ·
<a href="README.md">English</a>
</p>

<p>
<a href="https://whalewatch.wired.fund"><img src="https://img.shields.io/badge/%E5%AE%98%E7%BD%91-whalewatch.wired.fund-081d35" alt="whalewatch.wired.fund"></a>
<a href="https://t.me/Polymarket_WhaleWatch"><img src="https://img.shields.io/badge/Telegram-%E5%AE%9E%E6%97%B6%E6%8F%90%E9%86%92-26A5E4?logo=telegram&logoColor=white" alt="Telegram"></a>
<a href="https://www.npmjs.com/package/whalewatch-mcp"><img src="https://img.shields.io/npm/v/whalewatch-mcp?label=MCP%20server&color=00a186" alt="whalewatch-mcp"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
</p>

<a href="https://whalewatch.wired.fund">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/zh/dashboard-dark.png">
    <img src="docs/screenshots/zh/dashboard.png" alt="WhaleWatch 总览页：未平仓量、成交量、大单资金流和市场热力图">
  </picture>
</a>

</div>

巨鲸很少大张旗鼓。它把一个大仓位拆成几十笔小单，用上周才开的钱包，趁赔率还好的时候买进去。**WhaleWatch 全天候盯着 Polymarket 的公开成交，把这些动作送到你眼前**：网站、Telegram、Discord 和浏览器都能收到。

它只读公开数据：不用 Polymarket 账户，不要私钥，不交易，不碰你的钱。

<div align="center">

**[打开官网 →](https://whalewatch.wired.fund)** &nbsp;&nbsp;·&nbsp;&nbsp; **[在 Telegram 收提醒 →](https://t.me/Polymarket_WhaleWatch)** &nbsp;&nbsp;·&nbsp;&nbsp; **[自己部署一套 →](#-自己部署)**

</div>

## 💡 为什么用 WhaleWatch

- **看得穿拆单。** 同一个钱包在一个市场同一边的连续成交会合成一张单，加仓、减仓、反手一路跟下去。分四十笔买进的 20 万美元，不会再当成四十笔小单漏过去。
- **知道是谁在买。** 每笔大单旁边都有钱包年龄、已结算胜率、真实盈亏和做市商识别。陌生钱包的大单和老手的大单，看上去就不一样。
- **公开给自己打分。** 每条公开发出的信号结算后都会评分，并写进每天追加、不可改写的哈希链。没中的也留在页面上。
- **不只看巨鲸。** 每 5 分钟读一次最活跃的 1,000 个市场，外加未平仓量、资金流向、结算日历、流动性奖励、永续合约，以及同一个问题在 Kalshi 上的价格。
- **程序也能用。** REST、SSE 实时流、带签名的 Webhook、CSV 导出、图表嵌入，还有给 AI 助手用的 [MCP 服务](mcp)。
- **全部都在这里。** 页面、引擎、账户、付费、机器人和 API，官网跑的就是这份代码，没有另藏一个更好的私有版本。

## 🖼️ 先看看长什么样

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/trades"><img src="docs/screenshots/zh/trades.png" alt="大单流"></a>
      <br><b>大单流</b><br>每一笔大单落地就能看到，旁边直接标出钱包年龄、已结算胜率、盈亏和标签。
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/whales"><img src="docs/screenshots/zh/wallet.png" alt="钱包档案"></a>
      <br><b>钱包档案</b><br>持仓、已结算胜率、净盈亏和全口径盈亏、赔率分布，以及它触发过的全部提醒。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/whales"><img src="docs/screenshots/zh/whales.png" alt="鲸鱼排行"></a>
      <br><b>鲸鱼排行</b><br>本站名单和官方盈利榜放在一起看：胜率、7 天和 30 天盈亏、在场资金。
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/holdings"><img src="docs/screenshots/zh/holdings.png" alt="聪明钱持仓"></a>
      <br><b>聪明钱持仓</b><br>名单里的钱包此刻拿着什么、加了什么、撤了什么。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/markets"><img src="docs/screenshots/zh/market.png" alt="市场卡"></a>
      <br><b>市场卡</b><br>一个市场的价格、未平仓量、巨鲸买卖点、持有人和成本分布，都在一页里。
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/flow"><img src="docs/screenshots/zh/flow.png" alt="资金流向"></a>
      <br><b>资金流向</b><br>按小时、按市场看大单买卖，聪明钱和新钱包单独拆出来。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/heatmap"><img src="docs/screenshots/zh/heatmap.png" alt="热力图"></a>
      <br><b>热力图</b><br>钱在哪里、价格往哪边走，按品类和时段一眼看完。
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/perps"><img src="docs/screenshots/zh/perps.png" alt="永续合约"></a>
      <br><b>永续合约</b><br>Polymarket 永续的价格、资金费率、大户仓位、开平仓流和爆仓。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/record"><img src="docs/screenshots/zh/record.png" alt="公开战绩"></a>
      <br><b>公开战绩</b><br>每条公开发出的信号都在结算后打分，命中、没中和背后的哈希链都能查。
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/developers"><img src="docs/screenshots/zh/developers.png" alt="数据 API"></a>
      <br><b>数据 API</b><br>REST、SSE 实时流、带签名的 Webhook 和 MCP 服务，和网站用的是同一份数据。
    </td>
  </tr>
</table>

截图都来自线上站点，拍于 2026 年 12 月 23 日。支持中文和英文、浅色和深色，可以装到手机主屏幕。每个页面怎么看，[使用指南](https://whalewatch.wired.fund/docs)里都有。

<details>
<summary><b>完整功能列表</b></summary>

**巨鲸与信号**

|     | 功能       | 做什么                                                                       |
| :-: | :--------- | :--------------------------------------------------------------------------- |
| 🔔  | 大单提醒   | 超过金额门槛的成交，几秒内推送，按金额分档                                   |
| 🧩  | 拆单识别   | 把凑成一个大仓位的多笔小单合成一张单，并跟踪后续加仓                         |
| 🆕  | 新钱包     | 每一行都标出核实过的地址年龄，新钱包低价买入一眼可见                         |
| 🏆  | 聪明钱名单 | 每天从官方盈利榜取种子，再加上榜单漏掉的小而准的钱包，按已结算战绩打分       |
| 🔥  | 共识与分歧 | 名单里多个钱包买同一结果，或分别押在对立结果上                               |
| 📐  | 验证闭环   | 每条提醒都记下 1 小时、24 小时走势和最终结算                                 |
| 🧾  | 策略中心   | 27 档模拟策略（含反向对照），按真实盘口成交                                  |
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
| 📈  | 每日指数和事件复盘   | 每天定格的读数；大事件结算后的复盘页；每天一个鲸鱼故事         |

**提醒和机器人**

- 个人提醒规则：价格线、涨跌、成交量、未平仓量、巨鲸、关注的钱包，推到 Telegram、Discord 或浏览器。
- Discord 机器人带斜杠命令和会员身份组；Telegram 机器人收到市场链接或钱包地址，会回一张卡片。

</details>

## 🏁 开始使用

### 1. 直接用官网（推荐）

[**whalewatch.wired.fund**](https://whalewatch.wired.fund) 是维护者自己运营的官方站点，2026 年 6 月上线。浏览不用注册；用 Telegram 或 Discord 登录会自动建一个免费账户，可以存自选、设第一批提醒规则。

| 去哪里                                                 | 能看到什么                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| [总览](https://whalewatch.wired.fund)                  | 一页看完整个市场                                                                  |
| [大单流](https://whalewatch.wired.fund/trades)         | 刚刚成交的大单                                                                    |
| [全市场总表](https://whalewatch.wired.fund/markets)    | 最活跃的 1,000 个市场，可排序、可筛选                                             |
| [信号战绩](https://whalewatch.wired.fund/record)       | 每一类信号事后到底准不准                                                          |
| [使用指南](https://whalewatch.wired.fund/docs)         | 每个页面展示什么、怎么读                                                          |
| [API 与价格](https://whalewatch.wired.fund/developers) | 套餐、在线调试、更新记录和条款                                                    |
| [API 文档](https://whalewatch.wired.fund/api-docs)     | 全部接口，另有 [OpenAPI 3.1](https://whalewatch.wired.fund/api-docs/openapi.json) |
| [Telegram 频道](https://t.me/Polymarket_WhaleWatch)    | 实时提醒，每条附这类信号近 30 天的命中率                                          |

### 2. 自己部署一套

一台装了 Docker 的小服务器就够，启动不需要任何 API 密钥。见[自己部署](#-自己部署)。

### 3. 用它的数据做东西

当前的总表和近 7 天的日线，不用 key 就能取：

```bash
curl -s "https://whalewatch.wired.fund/api/data/markets?limit=10" | jq '.rows[] | {title, price, volume24h}'
```

也可以通过 MCP 把同一份数据交给 AI 助手：

```bash
claude mcp add whalewatch -- npx -y whalewatch-mcp
```

TypeScript 和 Python 示例在 [`docs/examples/`](docs/examples)，MIT 许可。npm 上的包目前还是 0.1.0，[`mcp/`](mcp) 里较新的工具随下一次发布上线。

## ☁️ 用官网还是自己部署？

|              | [whalewatch.wired.fund](https://whalewatch.wired.fund)                                  | 自己部署                                                                    |
| ------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **准备工作** | 不用，打开就能看                                                                        | 一台常开的服务器，跑 Docker Compose                                         |
| **历史数据** | 上线以来记下的全部，其中行情序列从 2026 年 11 月开始                                    | 从部署那天开始记                                                            |
| **功能**     | 所有页面免费浏览，会员权益更多                                                          | 全部功能，谁能用什么由你定                                                  |
| **提醒**     | 免费：3 条规则，站内收，晚 30 分钟；会员：更多规则，即时推到 Telegram、Discord 或浏览器 | 用你自己的机器人和额度                                                      |
| **更新**     | 不用管                                                                                  | `git pull && docker compose up -d --build`                                  |
| **费用**     | 浏览免费；会员和 API 套餐收费                                                           | 按 [AGPL-3.0](LICENSE) 免费，服务器自付                                     |
| **求助**     | [Telegram](https://t.me/Polymarket_WhaleWatch)                                          | [GitHub issues](https://github.com/kydlikebtc/polymarket-whalewatch/issues) |

**官网的 API 套餐**

|                           | Free       | Hobby       | Pro          | Business     | Enterprise   |
| ------------------------- | ---------- | ----------- | ------------ | ------------ | ------------ |
| 每月价格                  | $0         | $29         | $99          | $299 起      | 面议         |
| 每分钟请求数              | 30         | 120         | 300          | 1,200        | 6,000        |
| 历史数据                  | 7 天日线   | 90 天小时线 | 全部，5 分钟 | 全部，5 分钟 | 全部，5 分钟 |
| 信号                      | 晚 30 分钟 | 实时        | 实时         | 实时         | 实时         |
| 实时流、Webhook、钱包情报 | –          | –           | ✓            | ✓            | ✓            |
| 商业使用                  | –          | –           | –            | ✓            | ✓            |

免费 key 登录后就能领，不用付款信息；Hobby 和 Pro 即将开卖，以后买了，同一把 key 直接升级。Business 和 Enterprise 通过 [Telegram](https://t.me/Polymarket_WhaleWatch) 联系。以[价格页](https://whalewatch.wired.fund/developers/pricing)为准。

## 🧪 说实话的数字

多数工具只给你信号，让你默认它有用。这个项目会去查。2026 年 8 月的审计里，**60 个分组没有一个的优势经得起多重检验校正**，「单子越大越聪明」被直接否定，我们照样公布了。策略中心按真实盘口跑 27 档模拟策略，里面留着反向对照，也是这个原因。

所以请用 WhaleWatch **找值得看的东西**，别当成告诉你买什么的机器。结果公开在 [`/record`](https://whalewatch.wired.fund/record)，审计脚本是 [`scripts/edge-audit.ts`](scripts/edge-audit.ts)，[`scripts/verify-digest.ts`](scripts/verify-digest.ts) 能对任何一个部署重算哈希链。

## 🚀 自己部署

### 先看有数据的样子

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
npm install && npm run demo   # → http://localhost:3000，主要页面都有内容
```

演示里的市场、钱包和成交全是虚构的，不联网，用自己单独的数据库文件。需要 Node 22，不用任何密钥。

### 记录真实数据

网站和引擎在同一个容器里，SQLite 放在命名卷上。引擎全天候记录，停机多久，历史就缺多久。

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
cp .env.example .env        # 至少填 PUBLIC_URL 和 ADMIN_TOKEN
docker compose up -d --build
# 网站 → http://<服务器>:61001（宿主机端口在 docker-compose.yml 里改）
docker compose logs -f      # 看引擎心跳
```

新部署的站点一开始是空的：价格、成交额和大额成交几分钟内就有，24 小时涨跌要等满一天，信号战绩要等市场结算。

从 1.0.0 版起，每个[发布版本](https://github.com/kydlikebtc/polymarket-whalewatch/releases)还带现成的镜像（amd64 和 arm64）。在 `.env` 里写 `WHALEWATCH_IMAGE=ghcr.io/kydlikebtc/polymarket-whalewatch:1`，再运行 `docker compose pull && docker compose up -d --no-build`，就不用自己构建。

给别人用之前：

- `PUBLIC_URL` 设成站点的 https 地址，`ADMIN_TOKEN` 设成足够长的随机串；`/manage` 和所有写操作都要这个令牌，不设的话远程写入一律关闭。
- 端口前面放一个负责 TLS 的反向代理。
- 镜像以 `NODE_ENV=production` 运行。不要把 `npm run dev` 或任何非生产模式暴露出去：非生产模式下每个请求都被当成管理员。
- 引擎每天把数据库快照到同一个卷上，请再拷一份到别的机器。
- 公开运营的站点请另起名字，见 [TRADEMARKS.md](TRADEMARKS.md)。

<details>
<summary><b>可选的对接</b>：Telegram、Discord、Stripe、浏览器推送、X、AI 解读</summary>

没填密钥就不开，全部写在 [`.env.example`](.env.example) 里。

| 对接                         | 设置项                                                               | 说明                                                       |
| ---------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| Telegram 频道、机器人、登录  | `TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHANNEL_ID`、`TELEGRAM_BOT_USERNAME` | `npx tsx scripts/test-telegram.ts` 发一条测试消息          |
| Discord 机器人、身份组、登录 | `DISCORD_*`                                                          | [docs/discord-setup.md](docs/discord-setup.md)             |
| 邮箱验证码登录               | `RESEND_API_KEY`、`EMAIL_FROM`                                       | [docs/membership-services.md](docs/membership-services.md) |
| 会员付费                     | `STRIPE_*`、`BILLING_MANUAL_ENABLED`                                 | [docs/membership-services.md](docs/membership-services.md) |
| 浏览器推送                   | `WEB_PUSH_PUBLIC_KEY`、`WEB_PUSH_PRIVATE_KEY`                        | `npm run web-push-keys` 生成一对密钥                       |
| 自动发 X                     | `X_API_KEY`、`X_API_SECRET`、`X_MONTHLY_BUDGET_USD`                  | 发帖账号在 `/manage` 里授权                                |
| AI 解读                      | `ANTHROPIC_API_KEY`                                                  | `AI_EXPLAIN=0` 关闭                                        |
| 市场旁的交易链接             | `TRADE_LINK_BASE`                                                    | 不设就打开 Polymarket 的市场页                             |
| 页脚的源代码链接             | `SOURCE_CODE_URL`                                                    | 改过代码就填你自己的仓库地址                               |
| 「可能是同一人」里的老钱包   | `ENTITY_RPC_URLS`                                                    | 能查较早日志的 Polygon 节点                                |

</details>

### 本地开发

需要 **Node 22**，镜像构建和运行用的都是这个版本。

```bash
npm install
npm run demo              # 虚构数据，不联网 → http://localhost:3000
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

<details>
<summary><b>仓库里的文档</b></summary>

| 文档                                                       | 内容                                        |
| ---------------------------------------------------------- | ------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)                         | 数据流、子系统、引擎循环、请求路径          |
| [CHANGELOG.md](CHANGELOG.md)                               | 每次上线了什么，包括对已公布数字的更正      |
| [DESIGN.md](DESIGN.md)                                     | 界面规则：颜色、页面结构、共用组件          |
| [docs/README.md](docs/README.md)                           | 设计和实现文档索引                          |
| [docs/api-access.md](docs/api-access.md)                   | 数据 API 和信号接口文档（站内 `/api-docs`） |
| [docs/membership-services.md](docs/membership-services.md) | 会员、网站服务、付费和个人通知              |
| [docs/discord-setup.md](docs/discord-setup.md)             | Discord 应用、机器人、身份组、频道和命令    |

</details>

## 📄 许可证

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
