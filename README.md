<div align="center">

<a href="https://whalewatch.wired.fund">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.png">
    <img src="docs/brand/wordmark-light.png" alt="WhaleWatch" width="344">
  </picture>
</a>

<h3>Follow the big money on Polymarket.</h3>

<p>Whale trades, smart-money positions, money flow and perpetuals on one open-source dashboard,<br>with a public track record that grades every signal it sends.</p>

<p>
<a href="https://whalewatch.wired.fund"><b>Website</b></a> ·
<a href="https://whalewatch.wired.fund/docs">User guide</a> ·
<a href="https://whalewatch.wired.fund/developers">API</a> ·
<a href="https://t.me/Polymarket_WhaleWatch">Telegram</a> ·
<a href="#-self-hosting">Self-hosting</a> ·
<a href="README.zh-CN.md">中文</a>
</p>

<p>
<a href="https://whalewatch.wired.fund"><img src="https://img.shields.io/badge/website-whalewatch.wired.fund-081d35" alt="whalewatch.wired.fund"></a>
<a href="https://t.me/Polymarket_WhaleWatch"><img src="https://img.shields.io/badge/Telegram-live%20alerts-26A5E4?logo=telegram&logoColor=white" alt="Telegram"></a>
<a href="https://www.npmjs.com/package/whalewatch-mcp"><img src="https://img.shields.io/npm/v/whalewatch-mcp?label=MCP%20server&color=00a186" alt="whalewatch-mcp"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
</p>

<a href="https://whalewatch.wired.fund">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/en/dashboard-dark.png">
    <img src="docs/screenshots/en/dashboard.png" alt="The WhaleWatch overview: open interest, volume, whale flow and a market heat map">
  </picture>
</a>

</div>

A whale rarely announces itself. It splits one big position into dozens of small orders, trades from a wallet opened
last week, and buys while the odds are still good. **WhaleWatch watches Polymarket's public trades around the clock and
puts those moves in front of you**: on the site, in Telegram, in Discord and in your browser.

It reads public data only. No Polymarket account, no private keys, no trading, no custody.

<div align="center">

**[Open the live site →](https://whalewatch.wired.fund)** &nbsp;&nbsp;·&nbsp;&nbsp; **[Get alerts on Telegram →](https://t.me/Polymarket_WhaleWatch)** &nbsp;&nbsp;·&nbsp;&nbsp; **[Run your own →](#-self-hosting)**

</div>

## 💡 Why WhaleWatch

- **It sees through split orders.** Fills from one wallet on one side of a market are merged into one order and followed
  as it grows, trims or flips. A $200K position built in forty pieces doesn't slip by as forty small trades.
- **It knows who is trading.** Address age, settled win rate, true PnL and market-maker checks sit next to every large
  trade. A big number from an unknown wallet and one from a proven wallet do not look the same.
- **It grades itself in public.** Every published signal is scored after settlement and hashed into a daily append-only
  chain. The misses stay on the page.
- **It covers the whole market.** The 1,000 busiest markets every 5 minutes, open interest, money flow, a calendar,
  liquidity rewards, perpetuals, and the same questions priced on Kalshi.
- **It is built for programs too.** REST, an SSE stream, signed webhooks, CSV export, chart embeds and an
  [MCP server](mcp) for AI assistants.
- **It is all here.** Pages, engine, accounts, billing, bots and API: the official site runs this code. There is no
  private edition with the good parts in it.

## 🖼️ Take a tour

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/trades"><img src="docs/screenshots/en/trades.png" alt="Whale trades"></a>
      <br><b>Whale trades</b><br>Every large fill as it lands, with the wallet's age, settled win rate, PnL and labels next to it.
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/whales"><img src="docs/screenshots/en/wallet.png" alt="Wallet dossier"></a>
      <br><b>Wallet dossier</b><br>Holdings, settled win rate, net and all-in PnL, odds profile, and every alert this wallet set off.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/whales"><img src="docs/screenshots/en/whales.png" alt="Whale leaderboard"></a>
      <br><b>Whale leaderboard</b><br>The tracked pool and Polymarket's own profit boards, by win rate, 7 and 30-day PnL and money at stake.
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/holdings"><img src="docs/screenshots/en/holdings.png" alt="Smart-money positions"></a>
      <br><b>Smart-money positions</b><br>What the tracked pool holds right now, what it added to and what it left.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/markets"><img src="docs/screenshots/en/market.png" alt="Market card"></a>
      <br><b>Market card</b><br>Price, open interest, whale marks, holders and cost distribution of one market on one page.
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/flow"><img src="docs/screenshots/en/flow.png" alt="Money flow"></a>
      <br><b>Money flow</b><br>Large buys against large sells by hour and by market, with smart money and fresh wallets split out.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/heatmap"><img src="docs/screenshots/en/heatmap.png" alt="Heat map"></a>
      <br><b>Heat map</b><br>Where the money sits and which way prices moved, by category and by hour.
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/perps"><img src="docs/screenshots/en/perps.png" alt="Perpetuals"></a>
      <br><b>Perpetuals</b><br>Prices, funding, whale positions, flow and liquidations on Polymarket's perpetuals.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/record"><img src="docs/screenshots/en/record.png" alt="Public record"></a>
      <br><b>Public record</b><br>Every published signal, graded after settlement. Hits, misses and the hash chain behind them.
    </td>
    <td width="50%" valign="top">
      <a href="https://whalewatch.wired.fund/developers"><img src="docs/screenshots/en/developers.png" alt="Data API"></a>
      <br><b>Data API</b><br>REST, an SSE stream, signed webhooks and an MCP server on the same data the site shows.
    </td>
  </tr>
</table>

All screenshots are from the live site on December 23, 2026. It comes in English and Chinese, light and dark, and
installs to a phone's home screen. Every page is explained in the [user guide](https://whalewatch.wired.fund/docs).

<details>
<summary><b>Everything it does</b></summary>

**Whales and signals**

|     | Feature                    | What it does                                                                                                    |
| :-: | :------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| 🔔  | Large-trade alerts         | Executed fills above a size floor, pushed within seconds and tiered by USD size                                 |
| 🧩  | Split-buy detection        | Orders that together build a large position, grouped into one order and followed as it grows                    |
| 🆕  | Fresh wallets              | Verified address age on every row; new wallets buying at favorable odds stand out                               |
| 🏆  | Smart-money pool           | Seeded daily from Polymarket's profit boards plus wallets that are skilled but small, scored on settled results |
| 🔥  | Consensus and disagreement | Several pool wallets buying the same outcome, or splitting across opposite ones                                 |
| 📐  | Validation loop            | 1h/24h follow-through and the settlement result recorded for every alert                                        |
| 🧾  | Strategy centre            | 27 paper strategies, reverse controls included, filled against real order books                                 |
| 📜  | Public record              | Every published signal graded and hashed into a daily append-only digest chain                                  |
| 🔍  | Wallet dossier             | Holdings, settled win rate, net and all-in PnL, odds profile, idle cash and every alert it set off              |

**Market data**, read from tables the engine keeps itself, so a visitor's refresh costs Polymarket nothing

|     | Feature                       | What it shows                                                                                   |
| :-: | :---------------------------- | :---------------------------------------------------------------------------------------------- |
| 📊  | Dashboard, markets and events | The 1,000 busiest markets every 5 minutes, by market, event and category                        |
| 🗺️  | Heat map and calendar         | Where money sits and moves; what closes or kicks off in the next 7 days, with settlement status |
| 💰  | Open interest and flow        | Site-wide and per-market open interest; large-fill buys and sells with smart-money layers       |
| 💥  | Settlement wipe-outs          | What the losing side had paid when a market settled                                             |
| ⏳  | Endgame yield                 | What a nearly decided market still pays, annualized; negative-risk sets that sum away from $1   |
| 📉  | Perpetuals                    | Prices, open interest, funding, whale positions and liquidations on Polymarket's perpetuals     |
| 🎁  | Liquidity rewards             | What each market pays makers, with an order-book estimate for the top 200                       |
| 🔀  | Polymarket vs Kalshi          | The same question priced on both venues                                                         |
| 📈  | Daily indices and recaps      | Frozen daily readings, a page for every big settled event, and a whale story a day              |

**Alerts and bots**

- Personal rules on price lines, moves, volume, open interest, whales and wallets you follow, delivered to Telegram,
  Discord or browser push.
- A Discord bot with slash commands and member roles, and a Telegram bot that answers with a card when you send it a
  market link or a wallet address.

</details>

## 🏁 Get started

### 1. Use the website (recommended)

[**whalewatch.wired.fund**](https://whalewatch.wired.fund) is the official site, run by the maintainer since June 2026. Browsing needs no
account. Signing in with Telegram or Discord creates a free one, with a watchlist and your first alert rules.

| Where to go                                                 | What you'll find                                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [Overview](https://whalewatch.wired.fund)                   | The whole market on one page                                                            |
| [Whale trades](https://whalewatch.wired.fund/trades)        | Large fills as they land                                                                |
| [Markets](https://whalewatch.wired.fund/markets)            | The 1,000 busiest markets, sortable and filterable                                      |
| [Public record](https://whalewatch.wired.fund/record)       | How every kind of signal has actually done                                              |
| [User guide](https://whalewatch.wired.fund/docs)            | What each page shows and how to read it                                                 |
| [API and pricing](https://whalewatch.wired.fund/developers) | Plans, a live playground, changelog and terms                                           |
| [API reference](https://whalewatch.wired.fund/api-docs)     | Every endpoint, plus [OpenAPI 3.1](https://whalewatch.wired.fund/api-docs/openapi.json) |
| [Telegram channel](https://t.me/Polymarket_WhaleWatch)      | Live alerts, each with that signal type's 30-day hit rate                               |

### 2. Run your own

One small server with Docker, no API keys needed to start. See [Self-hosting](#-self-hosting).

### 3. Build on the data

No key needed for current tables and the last 7 days of daily history:

```bash
curl -s "https://whalewatch.wired.fund/api/data/markets?limit=10" | jq '.rows[] | {title, price, volume24h}'
```

Give an AI assistant the same data over MCP:

```bash
claude mcp add whalewatch -- npx -y whalewatch-mcp
```

TypeScript and Python examples are in [`docs/examples/`](docs/examples), MIT licensed. The npm package is still at
0.1.0; the newer tools in [`mcp/`](mcp) ship with its next release.

## ☁️ Website or self-hosted?

|              | [whalewatch.wired.fund](https://whalewatch.wired.fund)                                                 | Self-hosted                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| **Setup**    | None, open the page                                                                                    | One always-on server with Docker Compose                                    |
| **History**  | Everything recorded since launch; market series since November 2026                                    | Starts the day you deploy                                                   |
| **Features** | All pages are free to browse; members get more                                                         | All of them, and you decide who gets what                                   |
| **Alerts**   | Free: 3 rules, on-site, 30 minutes late. Members: more rules, instant, to Telegram, Discord or browser | Your own bots and limits                                                    |
| **Updates**  | Handled for you                                                                                        | `git pull && docker compose up -d --build`                                  |
| **Cost**     | Free to browse; paid membership and API plans                                                          | Free under [AGPL-3.0](LICENSE); you pay for the server                      |
| **Help**     | [Telegram](https://t.me/Polymarket_WhaleWatch)                                                         | [GitHub issues](https://github.com/kydlikebtc/polymarket-whalewatch/issues) |

**API plans on the official site**

|                                | Free         | Hobby          | Pro            | Business       | Enterprise     |
| ------------------------------ | ------------ | -------------- | -------------- | -------------- | -------------- |
| Price per month                | $0           | $29            | $99            | from $299      | custom         |
| Requests per minute            | 30           | 120            | 300            | 1,200          | 6,000          |
| History                        | 7 days daily | 90 days hourly | full, 5-minute | full, 5-minute | full, 5-minute |
| Signals                        | 30 min late  | realtime       | realtime       | realtime       | realtime       |
| Stream, webhooks, wallet intel | –            | –              | ✓              | ✓              | ✓              |
| Commercial use                 | –            | –              | –              | ✓              | ✓              |

Sign in to get a free key; no payment details needed. Hobby and Pro go on sale soon, and the same key is upgraded when you
buy one. Business and Enterprise go through [Telegram](https://t.me/Polymarket_WhaleWatch). The [pricing page](https://whalewatch.wired.fund/developers/pricing) is always the
current version.

## 🧪 Honest numbers

Most tools show you signals and let you assume they work. This one checks. In the August 2026 audit, **none of 60 tested
groupings had an edge that survived multiple-testing correction**, and "bigger trade means smarter money" was refuted
outright. We published that. The strategy centre runs 27 paper strategies against real order books, reverse controls
included, for the same reason.

So use WhaleWatch to **find things worth looking at**, not as a machine that tells you what to buy. The results are on
[`/record`](https://whalewatch.wired.fund/record), the audit is [`scripts/edge-audit.ts`](scripts/edge-audit.ts), and
[`scripts/verify-digest.ts`](scripts/verify-digest.ts) recomputes the hash chain of any deployment.

## 🚀 Self-hosting

### See it with data first

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
npm install && npm run demo   # → http://localhost:3000, every main page filled
```

The demo invents its markets, wallets and trades, makes no network requests and keeps to its own database file. Needs
Node 22 and no keys.

### Run it on real data

The site and the engine run in one container, with SQLite on a named volume. The engine records around the clock; time
it is off is a gap in your history.

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
cp .env.example .env        # set PUBLIC_URL and ADMIN_TOKEN at least
docker compose up -d --build
# site → http://<server>:61001 (the host port is set in docker-compose.yml)
docker compose logs -f      # engine heartbeat lines
```

A new deployment starts empty. Prices, volume and large trades appear within minutes, 24-hour changes after a day, and
the signal record once markets settle.

From version 1.0.0 on, each [release](https://github.com/kydlikebtc/polymarket-whalewatch/releases) also has a ready
image for amd64 and arm64. Set `WHALEWATCH_IMAGE=ghcr.io/kydlikebtc/polymarket-whalewatch:1` in `.env`, then run
`docker compose pull && docker compose up -d --no-build` instead of building.

Before opening it to others:

- Set `PUBLIC_URL` to the site's https origin and `ADMIN_TOKEN` to a long random string; `/manage` and every write
  route need that token, and without it remote writes stay disabled.
- Put a TLS-terminating reverse proxy in front of the port.
- The image runs with `NODE_ENV=production`. Never expose `npm run dev` or any non-production mode: outside production
  every request is treated as the admin.
- The engine snapshots the database daily onto the same volume. Copy those snapshots off the host.
- Give a public deployment its own name: see [TRADEMARKS.md](TRADEMARKS.md).

<details>
<summary><b>Optional integrations</b>: Telegram, Discord, Stripe, browser push, X, AI explanations</summary>

Each is off until its keys are set. All of them are documented in [`.env.example`](.env.example).

| Integration                           | Settings                                                             | More                                                       |
| ------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| Telegram channel, bot, sign-in        | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL_ID`, `TELEGRAM_BOT_USERNAME` | `npx tsx scripts/test-telegram.ts` sends a test            |
| Discord bot, roles, sign-in           | `DISCORD_*`                                                          | [docs/discord-setup.md](docs/discord-setup.md)             |
| Sign-in with an email code            | `RESEND_API_KEY`, `EMAIL_FROM`                                       | [docs/membership-services.md](docs/membership-services.md) |
| Membership billing                    | `STRIPE_*`, `BILLING_MANUAL_ENABLED`                                 | [docs/membership-services.md](docs/membership-services.md) |
| Browser push                          | `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`                        | `npm run web-push-keys` prints a key pair                  |
| Auto-posting to X                     | `X_API_KEY`, `X_API_SECRET`, `X_MONTHLY_BUDGET_USD`                  | posting accounts are authorized in `/manage`               |
| AI explanations                       | `ANTHROPIC_API_KEY`                                                  | off with `AI_EXPLAIN=0`                                    |
| Trade link next to markets            | `TRADE_LINK_BASE`                                                    | unset opens the market on Polymarket                       |
| Source link in the footer             | `SOURCE_CODE_URL`                                                    | set it to your own repository if you changed the code      |
| Older wallets in linked-wallet groups | `ENTITY_RPC_URLS`                                                    | Polygon nodes that serve older logs                        |

</details>

### Local development

Requires **Node 22**, the version the image builds and ships on.

```bash
npm install
npm run demo              # invented data, offline → http://localhost:3000
npm run dev               # site + embedded engine → http://localhost:3000
npm test                  # about 8,700 tests, no network, a few minutes
npm run typecheck
npx tsx scripts/dry-run.ts  # live smoke test of the pipeline, no credentials
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the conventions, the checks a pull request runs and what is out of scope.

## 🧠 How it works

- **Upstream:** Polymarket's Data API v2, Gamma API, CLOB order books and market WebSocket, the perpetuals API
  (`api.perpetuals.polymarket.com`), and a public Polygon RPC; Kalshi's public market data for the comparison page. All public, all read-only.
- **Engine:** self-scheduling loops in [`worker/`](worker), started inside the Next.js process
  ([`instrumentation.ts`](instrumentation.ts)) or standalone with `npm run worker`. They poll, detect, record, deliver
  and grade.
- **Storage:** one SQLite file. Much of it is rebuildable cache; the alert ledger, published-signal records, members,
  API keys (stored as sha256) and delivery targets are not, so back it up.
- **Site:** Next.js 16 and React 19. The market-data pages read only what the engine wrote, so visitors add no upstream
  requests; the scanner, wallet dossier and parts of the market card read the live API behind caches and a request
  budget.

Full walkthrough with diagrams: [ARCHITECTURE.md](ARCHITECTURE.md).

```
app/        Next.js site: 64 pages, 227 route handlers (217 under /api)
lib/        upstream clients, detection, scoring, market-data series, delivery, billing, i18n
worker/     the engine loops
mcp/        MCP server, published to npm as whalewatch-mcp (MIT)
scripts/    audits, canaries, ops and setup tools
docs/       API reference, setup guides, design documents, examples (MIT)
```

TypeScript · Next.js 16 · React 19 · better-sqlite3 · zod · vitest

## 🤝 Contributing and community

- Questions, ideas and bug reports: [issues](https://github.com/kydlikebtc/polymarket-whalewatch/issues).
- Code: read [CONTRIBUTING.md](CONTRIBUTING.md) first; pull requests run type checks and the full test suite.
- Security problems: report privately as described in [SECURITY.md](SECURITY.md), never in a public issue.
- Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Announcements and live alerts: the [Telegram channel](https://t.me/Polymarket_WhaleWatch).

<details>
<summary><b>Documents in this repository</b></summary>

| Document                                                   | What's in it                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)                         | Data flow, subsystems, engine loops, request paths               |
| [CHANGELOG.md](CHANGELOG.md)                               | What shipped when, including corrections to reported numbers     |
| [DESIGN.md](DESIGN.md)                                     | UI rules: colors, page anatomy, shared components                |
| [docs/README.md](docs/README.md)                           | Index of design and implementation documents                     |
| [docs/api-access.md](docs/api-access.md)                   | Data API and signals reference (served at `/api-docs`)           |
| [docs/membership-services.md](docs/membership-services.md) | Membership, website services, billing and personal notifications |
| [docs/discord-setup.md](docs/discord-setup.md)             | Discord application, bot, roles, channels and commands           |

</details>

## 📄 License

| Part                                                                | License                                        |
| ------------------------------------------------------------------- | ---------------------------------------------- |
| Everything in this repository except the two folders below          | [GNU AGPL-3.0](LICENSE) (SPDX `AGPL-3.0-only`) |
| [`mcp/`](mcp) — the MCP server published to npm as `whalewatch-mcp` | [MIT](mcp/LICENSE)                             |
| [`docs/examples/`](docs/examples) — API client examples             | [MIT](docs/examples/LICENSE)                   |

What AGPL-3.0 means here: you may use, study, modify and self-host the code, and run services on it, commercial ones
included. If you modify it and let other people use your version over a network, you must offer those people the
complete source of your version under the same license. The MCP server and the API examples are MIT, so they can go
into your own products without that condition.

The license covers code. It does not cover:

- **Market data.** What the software reads from Polymarket (and from Kalshi on `/compare`) belongs to them and is
  governed by their terms. Running a deployment makes you responsible for following those terms and their rate limits.
- **Published figures.** The graded record and the index CSVs published by the official site are offered under
  CC BY 4.0 for WhaleWatch's own computed values; the market data underneath stays under its source's terms.
- **The name and logo.** See [TRADEMARKS.md](TRADEMARKS.md).

Nothing here is financial advice: see [DISCLAIMER.md](DISCLAIMER.md). Copyright (C) 2026 kydlikebtc and contributors.

<div align="center">
<sub>Not affiliated with Polymarket or Kalshi · Public data only · No trading, no custody, not financial advice</sub>
</div>
