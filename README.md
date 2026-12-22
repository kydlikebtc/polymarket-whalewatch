<div align="center">

<img src="docs/logo.png" alt="WhaleWatch" width="96" height="96">

# WhaleWatch

**The open-source whale tracker and market dashboard for [Polymarket](https://polymarket.com).**

Large trades, split-buy accumulation, fresh wallets, smart-money consensus, open interest, money flow and perpetuals,
with a public record that grades every signal it sends.

[**Website**](https://whalewatch.wired.fund) · [User guide](https://whalewatch.wired.fund/docs) ·
[API](https://whalewatch.wired.fund/developers) · [Telegram channel](https://t.me/Polymarket_WhaleWatch) ·
[Self-hosting](#-self-hosting) · [中文](README.zh-CN.md)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![CI](https://github.com/kydlikebtc/polymarket-whalewatch/actions/workflows/ci.yml/badge.svg)](https://github.com/kydlikebtc/polymarket-whalewatch/actions/workflows/ci.yml)
[![Node 22](https://img.shields.io/badge/Node-22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js%2016-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Telegram](https://img.shields.io/badge/Telegram-channel-26A5E4?logo=telegram&logoColor=white)](https://t.me/Polymarket_WhaleWatch)

</div>

![WhaleWatch large-trade scanner](docs/dashboard.png)

<sub>The large-trade scanner (now at <code>/trades</code>), captured in July 2026. The live site has a dashboard home
page, a bilingual interface and a dark theme since then: see it at
<a href="https://whalewatch.wired.fund">whalewatch.wired.fund</a>.</sub>

---

A whale on Polymarket rarely announces itself. It splits a large position into many small orders, trades from fresh
wallets and buys at favorable odds. WhaleWatch watches the public trade feed around the clock, surfaces exactly those
patterns, pushes them to Telegram, Discord and the browser within seconds, and keeps score of how each kind of signal
actually did. Around that sits a market dashboard for the whole of Polymarket: price moves, volume, open interest,
whale flow, settlement wipe-outs, a calendar, rankings, perpetuals and a comparison with Kalshi.

It reads **public data only**: no Polymarket account, no keys, no trading, no custody of funds.

## 🌐 The website and this repository

|                   | [whalewatch.wired.fund](https://whalewatch.wired.fund)                    | This repository                                        |
| ----------------- | ------------------------------------------------------------------------- | ------------------------------------------------------ |
| What it is        | The official instance, run by the maintainer since June 2026              | The complete source of that site                       |
| Data              | Everything its engine has recorded since it started                       | Code only; a new deployment records from its first day |
| Cost              | Free to browse; membership and API plans for alerts, history and realtime | Free under [AGPL-3.0](LICENSE); you run the server     |
| Accounts, billing | Telegram or Discord sign-in, Stripe checkout                              | The same code, switched on by your own keys            |

Nothing the site runs is kept in a private fork: the pages, the engine, member accounts, billing, the data API and
the MCP server are all here. What is not here is the official site's database, its secrets and its name (see
[TRADEMARKS.md](TRADEMARKS.md)).

## ✨ Features

**Whales and signals**

|     | Feature                    | What it does                                                                                                    |
| :-: | :------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| 🔔  | Large-trade alerts         | Executed fills above a size floor, pushed within seconds and tiered by USD size                                 |
| 🧩  | Split-buy detection        | Orders that together build a large position, grouped into one order and followed as it grows                    |
| 🆕  | Fresh wallets              | Verified address age on every row; new wallets buying at favorable odds stand out                               |
| 🏆  | Smart-money pool           | Seeded daily from Polymarket's profit boards plus wallets that are skilled but small, scored on settled results |
| 🔥  | Consensus and disagreement | Several pool wallets buying the same outcome, or splitting across opposite ones                                 |
| 📐  | Validation loop            | 1h/24h follow-through and the settlement result recorded for every alert                                        |
| 🧾  | Strategy centre            | 26 paper strategies, reverse controls included, filled against real order books                                 |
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
| 📈  | Daily indices and recaps      | Frozen daily readings with fixed methods, and a page for every big settled event                |

**For members and developers**

- Personal alert rules (price lines, moves, volume, open interest, whales, wallets you follow) delivered to Telegram,
  Discord or browser push.
- A data API with tiers, an SSE stream of whale moves, HMAC-signed webhooks, CSV export, chart embeds and an
  [MCP server](mcp) for AI assistants. Reference: [`docs/api-access.md`](docs/api-access.md), also served at
  [`/api-docs`](https://whalewatch.wired.fund/api-docs) with an OpenAPI document.
- A Discord bot with slash commands and member roles, and a Telegram bot for sign-in and personal pushes.

Every page is explained in the site's own [user guide](https://whalewatch.wired.fund/docs).

## 🧪 What the numbers say, and what they don't

Monitoring tools usually show signals and let you assume they work. This one grades its own and publishes the result.
[`scripts/edge-audit.ts`](scripts/edge-audit.ts) re-scores every settled alert against the price paid, after fees and
with alerts in one market counted as one event. On the August 2026 run, **none of 60 tested groupings showed an edge
that survives multiple-testing correction**; "bigger fill means smarter money" was refuted outright, and "fresh wallet
means insider" remains unproven for lack of sample. The paper strategies keep reverse controls (same detector, opposite
side) for the same reason.

Treat WhaleWatch as an instrument for **finding things to look at**, not as a source of trade signals. The record that
keeps this honest is public on [`/record`](https://whalewatch.wired.fund/record), and
[`scripts/verify-digest.ts`](scripts/verify-digest.ts) recomputes its digest chain against any deployment.

## 🚀 Self-hosting

The canonical setup is one small always-on server running Docker Compose: the site and the engine in one container,
SQLite on a named volume. The engine is a 7×24 recorder; gaps in uptime are gaps in its history.

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
cp .env.example .env        # set PUBLIC_URL and ADMIN_TOKEN at least
docker compose up -d --build
# site → http://<server>:61001 (the host port is set in docker-compose.yml)
docker compose logs -f      # engine heartbeat lines
```

No API keys are needed to start: it reads Polymarket's public endpoints. Before opening it to others:

- Set `PUBLIC_URL` to the site's https origin and `ADMIN_TOKEN` to a long random string; `/manage` and every write
  route need that token, and without it remote writes stay disabled.
- Put a TLS-terminating reverse proxy in front of the port.
- The image runs with `NODE_ENV=production`. Never expose `npm run dev` or any non-production mode: outside production
  every request is treated as the admin.
- The engine snapshots the database daily onto the same volume. Copy those snapshots off the host.

Optional integrations, each off until its keys are set (all documented in [`.env.example`](.env.example)):

| Integration                           | Settings                                                             | More                                                       |
| ------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------- |
| Telegram channel, bot, sign-in        | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL_ID`, `TELEGRAM_BOT_USERNAME` | `npx tsx scripts/test-telegram.ts` sends a test            |
| Discord bot, roles, sign-in           | `DISCORD_*`                                                          | [docs/discord-setup.md](docs/discord-setup.md)             |
| Membership billing                    | `STRIPE_*`, `BILLING_MANUAL_ENABLED`                                 | [docs/membership-services.md](docs/membership-services.md) |
| Browser push                          | `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`                        | `npm run web-push-keys` prints a key pair                  |
| Auto-posting to X                     | `X_API_KEY`, `X_API_SECRET`, `X_MONTHLY_BUDGET_USD`                  | posting accounts are authorized in `/manage`               |
| AI explanations                       | `ANTHROPIC_API_KEY`                                                  | off with `AI_EXPLAIN=0`                                    |
| Trade link next to markets            | `TRADE_LINK_BASE`                                                    | unset opens the market on Polymarket                       |
| Older wallets in linked-wallet groups | `ENTITY_RPC_URLS`                                                    | Polygon nodes that serve older logs                        |

### Local development

Requires **Node 22**, the version the image builds and ships on.

```bash
npm install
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

| Document                                                   | What's in it                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)                         | Data flow, subsystems, engine loops, request paths               |
| [CHANGELOG.md](CHANGELOG.md)                               | What shipped when, including corrections to reported numbers     |
| [DESIGN.md](DESIGN.md)                                     | UI rules: colors, page anatomy, shared components                |
| [docs/README.md](docs/README.md)                           | Index of design and implementation documents                     |
| [docs/api-access.md](docs/api-access.md)                   | Data API and signals reference (served at `/api-docs`)           |
| [docs/membership-services.md](docs/membership-services.md) | Membership, website services, billing and personal notifications |
| [docs/discord-setup.md](docs/discord-setup.md)             | Discord application, bot, roles, channels and commands           |

## 📄 License

WhaleWatch is open source.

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
