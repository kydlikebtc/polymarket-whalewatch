<div align="center">

# 🐳 Polymarket WhaleWatch

**A 7×24 monitor for large fills, split-buy accumulation, fresh-wallet activity and smart-money consensus on [Polymarket](https://polymarket.com) — with a validation loop that grades its own signals, and a public record of how badly some of them did.**

[![CI](https://github.com/kydlikebtc/polymarket-whalewatch/actions/workflows/ci.yml/badge.svg)](https://github.com/kydlikebtc/polymarket-whalewatch/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js%2016-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![Node 22](https://img.shields.io/badge/Node-22-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Telegram](https://img.shields.io/badge/Telegram-%E9%A2%91%E9%81%93-26A5E4?logo=telegram&logoColor=white)](https://t.me/Polymarket_WhaleWatch)
[![License: source-available](https://img.shields.io/badge/license-source--available-blue)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/kydlikebtc/polymarket-whalewatch?color=blue)](https://github.com/kydlikebtc/polymarket-whalewatch/commits/main)

**English** · [中文](README.zh-CN.md)

![Polymarket WhaleWatch dashboard](docs/dashboard.png)

<sub>The 24h scanner with the amount floor at <code>$10,000</code> — 1,911 matching fills across markets, each row carrying a live address-age badge (<code>🆕</code> flags fresh wallets, some only days old), settled track record, and per-row odds. Raise the floor, or layer on the insider-hunt combo (price <code>0.5–0.9</code> + address age <code>≤7天</code>), to collapse the firehose. <em>Screenshot captured 2026-07-08, when this scanner was the home page. It now lives at <code>/trades</code> (大单流) and the home page is a dashboard; the top bar has since been reorganised into one direct link plus four dropdown groups, with a 中/EN toggle and a theme switch added.</em></sub>

</div>

---

A whale on Polymarket rarely announces themselves. They split a big position into many small orders, use freshly-created wallets, and buy at favorable odds. **WhaleWatch surfaces exactly that** — a worker that pushes large fills to Telegram within seconds, a dashboard for hunting the patterns single-trade alerts miss, and a paper-trading ledger that keeps score in public.

> ⚠️ **Research and monitoring tool only.** It reads **public** Polymarket data — no authentication, no keys, no trading, no custody of funds. Nothing here is financial advice. Read [What we actually know](#-what-we-actually-know--and-what-we-dont) before you treat any signal as tradeable.

---

## ✨ At a glance

|     | Capability                 | What it catches                                                                                  |
| :-: | :------------------------- | :----------------------------------------------------------------------------------------------- |
| 🔔  | **Large-trade alerts**     | Big executed fills, pushed to Telegram in seconds, tiered by USD size                            |
| 🧩  | **Split-buy detection**    | Positions built from many sub-threshold orders — invisible to single-fill monitors               |
| 🆕  | **Fresh-wallet flagging**  | Verified address lifespan + new-wallet badges on every row                                       |
| 🎯  | **Insider-hunt filters**   | New wallet **＋** favorable odds **＋** pre-settlement rush                                      |
| 🏆  | **Smart-money whitelist**  | Auto-seeded daily from the official profit leaderboards, 🏆-tagged live                          |
| 🔭  | **Discovery channels**     | Skilled-but-small wallets the boards structurally miss, behind an admission gate                 |
| 🔥  | **Consensus detection**    | ≥N whitelist wallets independently buying the SAME outcome                                       |
| ⚖️  | **Disagreement detection** | Smart money split across OPPOSING outcomes — a quality-weighted balance                          |
| 📈  | **Track records**          | Settled win-rate · authoritative net PnL on every wallet, plus a full dossier                    |
| 📐  | **Validation loop**        | 1h/24h follow-through + settlement result on **every** alert it fired                            |
| 🧾  | **Strategy centre**        | 25 paper strategies incl. 6 reverse controls, executed against real order books                  |
| 📜  | **Public scorecard**       | Signals actually published, hashed into a daily append-only digest chain                         |
| 🔌  | **Signals API**            | Machine feed with realtime/delayed tiers, per-key scoping, HMAC webhooks                         |
|  𝕏  | **Auto-broadcast**         | Whale fills, consensus, pre-game roundups, a daily settlement card and a weekly report card to X |
| 🩺  | **Ops hardening**          | Read-only public guard, rate limits, daily snapshots, dead-man's switch                          |

---

## 🚀 What it does

### Layer 1 — the firehose, made searchable

- **Dashboard** (`/`) — the home page: one screen of what Polymarket is doing right now. Six site-wide figures (total open interest and its 24-hour change, 24-hour volume across the snapshot's markets, large fills over the last 24 whole hours, what the smart-money pool added and trimmed, how many markets rose and fell, what closes or kicks off in the next 24 hours); the biggest price moves over 5 minutes, 30 minutes and the window picked on the filter bar (1 hour, 4 hours, 24 hours or 7 days), marked when this site read no large trade behind them, with a volume-surge list on the same panel (24-hour volume against the 7-day daily average); money by category against 24 hours earlier; a whale feed that merges large trades, consensus, pool position changes, combos, accumulation tiers and big wins into one stream; a heat map of the largest markets; the next 24 hours' closes and game starts with settlement progress; and the first 50 rows of the all-markets table. A filter bar under the top bar (category, window, minimum size, watchlist only) narrows the lists, the heat map, the calendar, the feed and the table together; it is written into the URL, remembered on the device and shared with All markets. Everything is read from tables this site keeps itself, so a visitor's refresh costs Polymarket nothing, and a reading the site does not have prints `—`. Display only: research readings, not signals.
- **Large trades** (`/trades`, 大单流) — the 24h scanner: every large fill in a rolling window. Filter by **amount**, **side**, **window** (1h/6h/24h), **price band**, **address age**, and **event category** (sports drilled down to league level, e.g. `体育·NBA`). Filters apply client-side, so switching them is instant; the trade feed itself is never archived. This page was the home page until 2026-11-10: an old link that carries its filters (`/?minUsd=50000&hours=6`) redirects to `/trades` with the query intact.
- **All markets** (`/markets`) — the 1,000 markets with the most 24-hour volume in one sortable table: price with its 1-hour, 24-hour and 7-day change, volume, liquidity, open interest and its 24-hour change, the net of large fills (over the window and from the fill size picked on the filter bar: the last 24 hours and $2,000 by default), which side the smart-money pool's holdings lean to, time to the end date and a 7-day sparkline, with more columns (4-hour change, volume ratio and others) behind a column menu. Category and watchlist only are picked on the site-wide filter bar (the watchlist lives in the browser); the table has its own search and can be grouped by event. Everything is read from tables this site keeps itself (a snapshot every 5 minutes, open interest every hour), so a visitor's refresh costs Polymarket nothing. A reading the site does not have prints `—`, and the legend under the table lists each reason. Display only: research readings, not signals.
- **Category boards** (`/category`, `/category/<name>`) — where the money on Polymarket sits, by category. One table lists every category of the latest snapshot with its market and event counts, 24-hour volume and its share, open interest (both against the clock hour 24 hours earlier), how many markets rose and fell, large fills over the last 24 whole hours, the smart-money pool's holdings and its top market. Each category has a page of its own: six figures, its movers and volume surge, the markets the pool holds most heavily, the whale feed, a heat map, the next 24 hours, the markets settled in the last 7 days with how much entry cost the losing side's top 100 holders held to zero, its subcategories and its rows of the all-markets table. On a category page the filter bar's window and minimum size apply to the movers, the heat map, the feed and the table; the category comes from the address, so switching it there does not change the one picked on other pages. Everything is read from tables this site keeps itself, so a visitor's refresh costs Polymarket nothing. Display only: research readings, not signals.
- **Heat map** (`/heatmap`) — where the money is and which way it moves. Up to 150 of the snapshot's markets, one tile each, grouped by category (by subcategory once one is picked) with each group's total; tiles are sized by 24-hour volume or open interest and colored by the price change over the filter bar's window or by the change in open interest. Under it, a grid of each category's volume or large trades per clock hour over the last 48 hours or per UTC day over the last 30, each row colored against its own busiest cell, with the totals on the right. A cell with no reading is hatched and one read only in part is marked as a lower bound. All four filter-bar controls apply (watchlist only to the map alone). Everything is read from tables this site keeps itself, so a visitor's refresh costs Polymarket nothing. Display only: research readings, not signals.
- **Settlement & game calendar** (`/calendar`) — what ends and which games start over the next 7 days, one row per event per day in the visitor's own time zone, by day with the most open interest first, each with its time, the leading outcome, 24-hour volume and open interest; a date strip and an ends/starts switch narrow it. Below it, every market of the snapshot that sits in a UMA challenge window, has been challenged or has gone to a UMA vote, sorted by open interest, with the proposed outcome and upstream's expected resolution time where this site tracks the market. Category and watchlist only come from the site-wide filter bar. Everything is read from tables this site keeps itself (the 5-minute snapshot and the site's own 10-minute resolution check), so a visitor's refresh costs Polymarket nothing. A proposal is not the result. Display only: research readings, not signals.
- **Endgame yield & set sums** (`/yield`) — what a nearly decided market still pays. Every market of the snapshot whose leading side shows 90¢ or more, with the entry (the leading side's ask), the return after the taker fee, the time to the stated end and the simple annual rate, the dollars offered near the best ask, and the resolution stage; by default only markets at least a day from their end, since closer in a cent of spread annualizes into thousands of percent. Below it, for the 150 negative-risk events with the most volume, what buying one Yes share of every outcome at the ask costs and what selling one of each at the bid brings in, against $1, after fees; events that can still add outcomes are flagged. The page says what the rate leaves out (a late resolution, losing the stake) and that only best prices are read. Category and watchlist only come from the site-wide filter bar. Everything is read from tables this site keeps itself (the 5-minute snapshot and a 10-minute read of gamma events and CLOB books), so a visitor's refresh costs Polymarket nothing. Display only: research readings, not advice.
- **Search** (top bar, every page; press `/` or `Ctrl+K`) — paste a Polymarket market or event link, a wallet address (or a block explorer's address page link) or a conditionId and go straight to the market card, the event page or the wallet dossier; or type a name to search the 1,000 markets of the latest snapshot round by market name, event name and slug, with events listed before markets. The start of an address (`0x` followed by four or more hex digits) lists the matching wallets in the smart-money pool and among its candidates. Name search reads this site's own tables through a 30-second in-process index, so typing costs Polymarket nothing; only a link to a single market asks the upstream once, when Enter is pressed. A market outside the 1,000 cannot be found by name, and the panel says so; its link still opens.
- **Split-buy accumulation board** (`/accumulation`) — aggregates trades by `(wallet, market, outcome)` and ranks by **net buy-in**, catching wallets that build a large position through many sub-threshold orders. Every counted fill is below the single-fill alert threshold, so nothing double-counts against an alert that already fired. The engine also runs the same rules on its own 6-hour window every 5 minutes and records a line when one wallet's retained cost crosses $25k, $50k, $100k or $250k; those go to a default-off Telegram kind and to personal rules, labelled as research readings, and the page lists the last 7 days of them.
- **Event page** (`/event/<slug>`) — election and championship events split into many sub-markets, each with its own market card. This page puts them side by side: for neg-risk events (at most one outcome resolves Yes) the price sum, with what buying every outcome at the ask or selling every one at the bid comes to; the last 24 hours of fills of $10k or more per sub-market, with each wallet's total across the event; pool holdings, open interest and this site's alerts. Reached by pasting an event link into the top-bar search, from a search result, or from a market card's header. Display only.
- **Combo radar** (`/combos`) — combos (several legs bundled into one position that pays only if every leg wins) are skipped by the scanner and the alerts, because there is no single outcome to settle against. This page collects every combo fill of $1k or more once a minute and looks up its legs through the wallet that traded it: which legs, each leg's price and settlement, the fill's result, and the markets combined most often. The leg product beside the price is a reference only, since legs from one game are correlated; the settled record at the bottom checks both against how often settled combos actually won, by leg count and same game or not. Display only.
- **Alert engine + history** (`/alerts`) — the worker records every match to SQLite and optionally pushes it to Telegram. Defaults are calibrated, not guessed: 28.6% of raw alerts landed at a price ≥0.90 — settlement-sweep fills on near-certain outcomes carrying almost no information — so `maxPrice` defaults to `0.95` to keep that tail out; and a single wallet re-firing on the same market accounted for 14.2% of all pushes, so a 30-minute per-wallet-per-market cooldown folds them.

### Layer 2 — who is worth watching

- **Smart-money whitelist** — seeded daily from the official profit leaderboards (WEEK/MONTH/ALL merged), enriched with a settled track record, and scored 0–100 on an explainable split (profit 40 + capital efficiency 30 + win rate 30). Market-maker bots (≥1000 markets traded) are labelled 🤖 rather than quietly counted as skill.
- **Discovery channels** (`/discovery`) — the leaderboards rank by **size**, so they structurally miss skilled-but-small wallets. Three channels widen the funnel — firehose emergence (consensus echo · clean splitter · insider signature), early winners in freshly-settled markets, and category-board specialists — and every candidate must clear the same **admission gate** on track record: a settled win rate ≥55% over ≥10 markets **with positive net PnL**, _or_ ROI ≥5% over ≥5 settled markets — deliberately not the 0–100 score, whose profit axis would re-import the size bias. Wallets surfaced from the firehose and early-winner channels must additionally recur across ≥3 distinct markets within 30 days before they are even evaluated; category-board specialists arrive pre-filtered by their own board and go straight to the track-record gate. Membership ages out after 30 days without re-qualifying.
- **Wallet dossier** (`/wallet/<address>`) — current holdings, verified address age, settled win rate / ROI / authoritative net PnL, odds-band histogram, category focus, split-buy tendency, idle on-chain cash, and this tool's own alert history for that wallet. A click-to-load P/L breakdown adds the equity curve with its max drawdown, and splits the profit into trading versus rebates and rewards, with fees shown separately. The holdings card also shows Polymarket's own total value, combos included; pool wallets get an hourly position timeline, and wallets the combo radar has seen get their combos.

### Layer 3 — consensus, disagreement, and keeping score

- **Consensus** (`/consensus`) — a 5-minute loop scans a 6h window and fires `🔥 聪明钱共识` when ≥N whitelist wallets each net-buy ≥$X of the same outcome, alerting only on **formation and escalation**, never on repeats. Each group also shows how many of its wallets still hold the side, from the hourly holdings snapshot taken after their buy; wallets not snapshotted yet or not readable in full are listed apart rather than counted as exits.
- **Disagreement** — when smart money piles into _opposing_ outcomes, the naive view reports two contradictory "consensuses". Disagreement detection collapses that into one honest signal: a **quality-weighted balance** (net buy × wallet score) that leans 一边倒 or 势均力敌. Same-wallet-both-sides hedgers are dropped as fake opposition, and the two states are **mutually exclusive** — a contested market can never masquerade as consensus.
- **Smart-money holdings** (`/holdings`) — consensus sees who just bought; this page sees who is still holding. An hourly snapshot of every pool wallet's open positions is summed per market and side: wallets, value, average entry against the current price, unrealized P/L and how long they have held, with "just entered" and "held for long" filters. Market makers and hedged wallets are left out, and each wallet's weight in the ranking is capped at $100k. A Moves view compares each snapshot with every wallet's previous one and lists the opens, adds, trims and exits of $1k or more, with the price paid for what was added. A position that only vanished from a read (a failed or partial fetch, a settled market, a book that came back empty) is not called an exit. The 50 markets at the top also show where their UMA resolution stands (a proposal in its challenge window, challenged, at a UMA vote, resolved on-chain), checked every 10 minutes, with a Resolving filter; a proposal is never read as the result. Display only: it feeds no signal.
- **Validation loop** (📐) — every fired alert gets its 1h/24h price follow-through and final settlement result backfilled on a 10-minute cadence, whether or not anyone looked at it. Confidence intervals are computed **per market, not per alert**, because many alerts in one market are copies of a single random outcome.
- **Strategy centre** (`/follow`) — 25 paper strategies across 8 detector families, including **6 reverse controls** that take the opposite side of the same signal. Entry uses a real CLOB order-book snapshot walked level by level, so modelled slippage is execution cost rather than a guess, and protocol taker fees are charged (Polymarket is _not_ fee-free: 72 of the top 100 markets have fees enabled, covering 57.8% of 24h volume). Zero real capital, at every step.
- **Public scorecard** (`/record`) — only counts signals that were actually **published** through a delivery channel, not the full paper history. Each UTC day of published signals is hashed into an append-only digest chain posted to the public Telegram channel, so the record cannot be quietly edited after the fact.

### Layer 4 — getting signals out

- **Telegram** — tiered large-fill alerts enriched with market context (`占24h量 18% · 流动性 $229k · 距结算 5h`), consensus pushes, a daily 🩺 self-check, and an interactive bot: DM it a market link and it replies with a signal card, a wallet address for a wallet card, or `/holdings` for the holdings board's top five. Delivery targets are managed in the console, with a paid realtime channel and a public delayed channel carrying the _same fields_ — only the delay differs.
- **Signals API** (`/api/signals`) — a machine feed serving only already-persisted state, so consumer traffic can never eat into the engine's upstream budget. Keys are issued per subscriber (stored as sha256, revocable individually), scoped to signal types server-side, and tiered `realtime` / `delayed`. Failures degrade to a **structurally complete empty feed flagged unhealthy**, so a consumer can never mistake an outage for a quiet day. Contract: [`docs/api-access.md`](docs/api-access.md), rendered in-app at `/api-docs`; the same contract as a machine-readable OpenAPI 3.1 document at `/api-docs/openapi.json`, generated from the response types the routes are checked against (`npm run openapi`).
- **Webhooks** — HMAC-signed (`X-Signature: sha256=…`) push for realtime-tier keys, with 4xx treated as permanent failure and 5xx retried.
- **𝕏 auto-broadcast** — whale fills, consensus, pre-game roundups, a Monday report-card image, self-replies posting the settled result of earlier posts (wins _and_ losses), and a daily card that aggregates the day's settlements into one top-level post. The two settlement layers are deliberate: the self-reply is the receipt anyone can check by opening the thread, the daily card is what actually reaches a timeline — self-replies get almost no distribution on X. Posts are de-duplicated per market, side and price band per hour, so a market taking three whale fills at the same price produces one post, not three. The `alerts` table doubles as the post queue, so an X outage can never touch the Telegram path.

### Layer 5 — running it 7×24

- **Public read-only guard** — under `NODE_ENV=production` the dashboard is read-only for visitors: writes require `ADMIN_TOKEN`, and expensive fan-out routes are rate-limited in _upstream requests_ rather than HTTP requests (one wallet-stats lookup can cost ~42 upstream calls). Override with `PUBLIC_READONLY=1|0`.
- **Operations console** (`/manage`) — token-gated _before render_: until the token verifies, the page shows nothing but the input box, because even the tab labels leak operational structure. Behind it: alert rules, delivery targets, engine health, API keys, and X accounts.
- **Public status page** (`/status`) — per-loop heartbeats with plain-language consequences ("what you'll stop seeing"), plus the data lag Polymarket's Data API reports for itself, now with a 24-hour curve the engine records every minute, so numbers that look stale can be pinned on a slow upstream or on a stalled loop here. The five display-only loops that send no heartbeat (holdings snapshot, combos, open interest, resolution progress of the top holdings, the market snapshot) get their own block with their last run, failures and data age, outside the overall status. Deliberately kept out of the site nav: a green light does not deserve a slot on a trader's main path.
- **Durability** — daily SQLite online backup (WAL-safe, newest 7 kept), `GET /api/health` returning 503 the moment any loop stops beating (wired to the Compose healthcheck), and an optional `HEALTHCHECK_PING_URL` dead-man's switch that alerts you through a channel independent of this host.
- **Upstream canary** — once a day a GitHub Actions job reads every Polymarket route the site depends on through the site's own fetchers (36 probes across the Data API v2, gamma, the CLOB including its WebSocket, and the Polygon RPCs; one of them compares gamma's keyset routes with the deprecated ones the site falls back to) and checks the official changelog. A route that no longer parses, changed units or carries a deprecation header, or a changelog entry about something the site reads, opens an issue; the first clean run closes it. It runs outside the site, so it costs no upstream budget and still reports when the site is down.

---

## 🧪 What we actually know — and what we don't

Most monitoring tools show you signals and let you assume they work. This one ran the audit and publishes the result, including the parts that hurt.

**The audit.** [`scripts/edge-audit.ts`](scripts/edge-audit.ts) re-scores every settled alert under three corrections, any one of which flips the conclusion on the same data:

1. **Price calibration** — `edge = P(won) − implied probability`. Without it you are measuring who bought safer tickets, not who was smarter (old wallets averaged 0.708, new wallets 0.577).
2. **Fees** — charged with the same `rate × p × (1−p)` formula the app uses. About 1.2 points at mid-range prices, enough to turn any thin edge into an illusion.
3. **Market clustering** — many alerts in one market share a single settlement, so they are N copies of one random event. Ignoring this understates the error bar by ~1.9×.

**What it found**, as of the 2026-08-18 run:

- **Zero of 60 tested groupings survive Bonferroni correction** (critical |z| = 3.34). Full-sample baseline net edge: `−0.87 ± 3.04` — not significant.
- **"Bigger fill = smarter money" is refuted.** All 7 size tiers show no edge, and the `$200k+` tier is the _worst_ (−5.3). This one has no sampling bias; the evidence is strong.
- **"Fresh wallet = insider" is unproven, not refuted** — only 22 alerts across 12 markets, and address age is resolved for just 43% of wallets, non-randomly.
- Post-signal 1h price reaction predicts settlement strongly, but that is **hindsight**: chasing at the actual 1h price scores −3.9, not significant. No tradeable directional edge was found.

**The strategy centre agrees.** Recorded live paper performance (2026-08-13) for six tiers, the three size-driven ones first: 巨鲸 37% / −33.9% · 超级巨鲸 40% / −29.8% · 巨鲸精英 10% / −82% — then 分歧解除 33% / −32.7% · 高分独狼 0% / −100% · 早期赢家跟投 48% / −18.7%, which key off disagreement resolution, wallet score and early-winner status rather than fill size. That is why 6 **reverse control** tiers exist — same detector, same parameters, opposite side — and why 逆势少数边 (+38.9%) is kept as the counter-example rather than quietly dropped.

**The limitation that outranks every number above.** The dataset is **10 effective trading days, not 52**: 95% of it lands in a six-day window in late June 2026, 78% is sports (many "distinct markets" are different lines on the same match), and there is a **43-day outage from 2026-06-30 to 2026-08-12** during which nothing was recorded. The stall alarm that would have caught it was built but not yet deployed. Any hit-rate you read on the site rests on that base.

**What this means for you.** Treat this as an instrument for _finding things to look at_, not a source of trade signals. The validation loop works; what it lacks is enough validated sample. Thresholds will be re-derived only after 30 real trading days of uninterrupted data.

---

## ⚡ Quick start

### Production (the default) — Docker Compose

This is a 7×24 monitor: signals fire around the clock, the validation statistics assume no blind windows, and — as the section above shows — a coverage gap silently poisons months of conclusions. **The canonical deployment is a small always-on server** (any $5 VPS) running the bundled Compose setup: dashboard + embedded engine in one container, SQLite on a named volume, `restart: unless-stopped`.

```bash
git clone https://github.com/kydlikebtc/polymarket-whalewatch && cd polymarket-whalewatch
cp .env.example .env       # optional: add TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID
docker compose up -d --build
# dashboard → http://<server>:61001  (host port set in docker-compose.yml)
docker compose logs -f     # engine heartbeat: [engine] starting · [consensus] window …
```

Set `ADMIN_TOKEN` in `.env` before exposing the port publicly — without it, remote writes are disabled entirely, which is safe but leaves you unable to manage the instance from the browser.

### Local development

Requirements: **Node 22** (what the Docker image builds and ships on; `package.json` declares no `engines` floor, and older majors are untested).

```bash
npm install

npm run dev            # dashboard + embedded engine → http://localhost:3000
npm run test           # 2114 tests across 163 files, no network, ~3s
npm run typecheck      # tsc --noEmit
npm run worker         # optional: run the engine as a standalone process instead

npx tsx scripts/dry-run.ts       # zero-credential live smoke test of the whole pipeline
npx tsx scripts/edge-audit.ts    # re-run the three-layer edge audit against your own db
npx tsx scripts/verify-digest.ts # recompute the public digest chain — works against ANY deployment
```

### Enable Telegram alerts

```bash
# in .env:
#   TELEGRAM_BOT_TOKEN=...               (from @BotFather)
#   TELEGRAM_CHANNEL_ID=@yourchannel     (bot must be an admin of the channel)

npx tsx scripts/test-telegram.ts   # send a test message
```

Leave both blank to run in record-only mode — matches still land in SQLite and on `/alerts`.

### Enable 𝕏 auto-broadcast (optional)

Only the **app-level** key pair is required; the posting account is authorized separately through `/manage → 𝕏 播报账号` (3-legged OAuth, multiple accounts, one active at a time, switching takes effect within a cycle without a restart). Register `<PUBLIC_URL>/api/x-callback` as the app's callback URI first.

```bash
# in .env:
#   X_API_KEY=...             # developer.x.com app (pay-per-use plan), OAuth 1.0a
#   X_API_SECRET=...
#   X_MONTHLY_BUDGET_USD=15   # local fail-closed spend fuse (default 15)
#   X_MIN_TRADE_USD=50000     # whale-post floor — X quota is scarce, Telegram isn't
#   X_OG_ORIGIN=http://127.0.0.1:3000   # where the worker fetches /api/og/weekly (and /api/og/weekly-moves)
```

2026 pay-per-use pricing: $0.015 per text post, $0.20 per link post (only the weekly report card carries a link), so $15/month ≈ 33 posts/day. Daily caps: whale 6, consensus 8, pre-game 3, settled self-replies 5 — 22/day across the four. Set the same cap in the X developer dashboard as a platform-side backstop.

Those caps were re-cut on 2026-08-31 after measuring the live account: the first-generation defaults (whale 20, consensus **uncapped** on the assumption that consensus is naturally rare) produced ~96 posts/day, which drew 466 views, 0 likes and 0 reposts across a 56-post sample — a 0.17% reach against 4,820 followers, with about a fifth of the posts near-duplicates of each other. Posting less is not the trade-off it looks like: per-post reach is the thing the duplicate volume was suppressing.

Every environment variable is documented in [`.env.example`](.env.example).

---

## 🧠 How it works

- **Upstream** — Polymarket Data API v2 (`data-api.polymarket.com/v2`: trades, positions, activity, user stats, the PnL series and the leaderboard; the combo (parlay) fills v2 mixes into the trade feed are skipped, since every signal here is about one market), Gamma API (`gamma-api.polymarket.com`), CLOB price history _and_ order-book snapshots (`clob.polymarket.com`), and public Polygon RPC for on-chain idle balances. No auth, no keys, no writes.
- **Scanner fetch strategy** — the v1 API timed out (HTTP 408, ~5.75s) on expensive high-`filterAmount` queries, so the dashboard always fetches at a **low floor** and applies the higher amount / side / price / age filters client-side. v2 answered a $1M floor in one request when re-measured, and the low floor stays because it also makes amount and side changes instant.
- **Address age** — one `/v2/activity?sort_by=TIMESTAMP&sort_direction=ASC&start=1` probe yields a _candidate_ first-activity timestamp, which is then verified by walking backwards (up to 8 probes) before it is trusted. `start=1` matters: without it v2 serves only the last three years, and every older wallet would read as exactly three years old. Only verified timestamps are cached permanently; unverified ones are retried.
- **Net PnL (authoritative)** — the newest `trade_pnl` of the cumulative `/v2/user-pnl` series (the curve a profile page draws; the legacy `user-pnl-api` host now answers with a client error). This is the exact figure Polymarket shows on a profile, and it correctly **nets** held-to-zero losers. It replaced a `/closed-positions` sum that was sorted by `realizedPnl` DESC and row-capped, feeding high-volume wallets a winners-only slice (one live sample read +$22.96M when the true net was −$6.14M).
- **All-in PnL (shown beside it)** — `economic_pnl` from the same read: after fees, plus maker/taker rebates and rewards. It is cached with the track record and shown next to the score on the dossier, the `/discovery` pool table and the whitelist dialog. Display only: the score, admission and alerts keep the net PnL above.
- **Win rate / ROI** — from `/v2/positions?status=CLOSED` (`total_size` is lifetime **shares** bought, so cost basis is `total_size × avg_price`), merged with resolved-but-unclosed losers from the `OPEN` list to fix survivorship. Each list reads up to ~1000 rows (one v2 page); when the cursor says more exist, the record is flagged `truncated` and win rate / ROI are **withheld entirely** (rendered as `—`) rather than shown as a wrong number — the true values are unrecoverable from a capped, PnL-sorted slice, so an honest "unknown" beats a confident lie.
- **Leaderboard (verified live, v2)** — one cursor page holds up to 1000 rows; `volume` is traded **shares**, not USD; `pnl` is the marked equity change net of flows on day/week/month but the realized-only ledger on `all`; tied wallets share a rank. The walk stops only on a null cursor, with wallet-dedup as the guard against a page that makes no progress.
- **Validation** — past prices are immutable, so follow-through is fetched once and cached permanently; settlements come from Gamma closed-market metadata, which never expires.
- **Worker ≠ dashboard** — the worker is the _stateful, alerting_ path (writes SQLite, pushes Telegram/X); the dashboard is the _stateless, exploratory_ path (reads the live API). They are decoupled through SQLite. In the Docker image the worker runs embedded in the Next.js process; `npm run worker` runs it standalone.

Full subsystem walkthrough, data-flow diagram, request paths and design constraints: **[ARCHITECTURE.md](ARCHITECTURE.md)**.

---

## 🗂️ Repository layout

```
lib/           133 modules — upstream clients, alert engine, smart-money scoring,
                consensus/disagreement, strategy simulation, validation stats,
                signal bus & delivery, Telegram/X publishing, ops health
  i18n/         bilingual dictionaries + two test gates (coverage, term conflicts)
worker/         the engine — self-scheduling loops, embedded in Next or standalone
app/            Next.js dashboard: 14 pages, 27 API route handlers
scripts/        dry-run · edge-audit · verify-digest · watch · test-telegram · issue-key
docs/           API contracts, design and implementation documents, screenshots  → docs/README.md
```

Stack: TypeScript · Next.js 16 · React 19 · better-sqlite3 · zod · vitest. 2114 tests across 163 files, no network and no fixture server — nearly every module is a pure core with I/O injected.

State lives in one SQLite file (107 tables). Most of it is **rebuildable cache** — delete it and prices, ages and market metadata refill themselves. Some of it is **not**: the alert ledger, published-signal records, issued API keys (stored only as sha256), authorized X tokens and delivery targets are gone for good. Back it up; the engine already snapshots daily, but only off-host copies survive losing the host.

---

## 🗺️ Roadmap

- [x] Large-trade Telegram alerts, tiered and context-enriched
- [x] 24h scanner with amount / side / window / price / address-age / category filters
- [x] Split-buy accumulation detection
- [x] Verified wallet-age annotation with fresh-address badges
- [x] Smart-money whitelist — daily leaderboard seed → settled scoring → live 🏆 tagging
- [x] Consensus detection, and disagreement as a mutually-exclusive quality-weighted balance
- [x] Discovery channels behind a recurrence + track-record admission gate
- [x] Wallet dossier with live holdings, odds-band histogram and on-chain idle cash
- [x] Validation loop: 1h/24h follow-through + settlement backfill on every alert
- [x] Strategy centre: 25 tiers, order-book execution modelling, protocol fees, 6 reverse controls
- [x] Event sub-categories (sports drilled to league level)
- [x] Deep analysis panel + track×strategy edge matrix + exit counterfactuals
- [x] Signal bus, subscriber API keys, HMAC webhooks, daily digest chain, public scorecard
- [x] 𝕏 auto-broadcast with settled self-replies and a weekly report card
- [x] Bilingual UI (中/EN) with coverage and term-conflict test gates
- [x] Ops hardening: read-only guard, rate limits, daily snapshots, dead-man's switch
- [x] Three-layer edge audit codified as a re-runnable script
- [x] New outlets: MCP server (`npm run mcp`), embeddable record/status cards (`/embed/*`), public CSV dataset (CC BY 4.0)
- [x] Content engine: daily market aggregates → anomaly board + small-vs-whale divergence (`/pulse`) + market calibration study (`/calibration`), with opt-in daily 𝕏 posts (default off)
- [x] **30 uninterrupted trading days of data** (gate reached 2026-08-27), then re-derive every threshold — walk-forward machinery live: grid × subset selection under three significance gates, run/download from /manage 🧪, recommendations only (production parameters are never auto-modified)
- [x] Channel effectiveness scorecard — every graded smart/consensus alert is a forward experiment by a pool member; per-source net edge with market-clustered CIs, an explicit departed-wallet bucket against survivorship bias, and a market-maker split of the global board, on /discovery
- [x] Tier-one quintet (zero new upstream, KB-scale storage): per-signal book capacity (+1¢/+3¢ in-band depth medians on /follow), per-category conviction index on /pulse, per-tier CUSUM decay sentinel, walk-forward monthly due + structural report diff on /manage, and a cohort-birth detector (fresh wallets born together buying together) riding the consensus window
- [x] Tier-two octet: ghost-move + wash boards on /pulse (`market_daily` gains matched-volume and max-fill columns), per-wallet price-impact persistence (10-minute mark + dossier verdicts), smart-money exit tab on /consensus, pool-only behavioral fingerprints with similar-wallet lookup, hall-of-fame + fade list on /discovery (per-wallet CRVE with multiplicity disclosure), and a click-to-load market replay (curve × alerts × settlement)
- [x] Smart-money self-test (`/selftest`): any visitor wallet judged against the exact admission gate ("below bar" and "unjudgeable" strictly separate), pool percentiles, a click-to-load dossier block, and a zero-upstream shareable embed card — shipped behind a 24h verdict cache and the dossier's rate-limit budget
- [x] Verifiable digest chain: per-day rows on `/api/record`, a `signal_id` column in the public CSV, a rule-set fingerprint, and a one-click recompute on `/record` (the "recompute it yourself" line was previously impossible to act on — the export had no ids)
- [x] Content engine reaches Telegram: daily pulse board, daily scorecard and the weekly report card as opt-in delivery kinds, alongside the upstream-call meter and a heartbeat for the market-daily loop
- [x] Market-card holders view on Data API v2: the official top 100 holders per side with entry price, value and unrealized P/L, smart-pool tags, a flag for wallets on both sides, and the top-10 share of open interest — click-to-load, two upstream requests per view
- [x] Settlement radar on Data API v2 `/v2/resolutions`: `/record` shows how far UMA resolution has got on the markets behind published signals that have not settled — proposals in their challenge window with the expected settlement time, and markets whose proposal was challenged or went to a UMA vote; the market card header shows the same reading on click. Display only: the record is unchanged
- [x] Big winners on `/discovery` (Data API v2 `/v2/biggest-winners` + `/v2/leaderboard`): the largest single-position wins settled in the last 24 hours or 7 days (all, esports, combos), and the same board's wallets the pool has not taken in yet, each marked with its status here, score and market-maker flag. Leads only: nothing is written to the candidate funnel
- [x] Smart-money holdings (`/holdings`, Data API v2 `/v2/positions`): an hourly snapshot of every pool wallet's open positions, summed per market and side with average entry against the current price, unrealized P/L and holding time, plus fresh-entry and long-hold filters. Market makers and hedged wallets are left out and one wallet's weight in the ranking is capped. Display only; a daily table keeps the history for a later decision on publishing it as a signal
- [x] Wallet P/L breakdown on the dossier (Data API v2 `/v2/user-pnl` + `/v2/user-stats`): the full-history equity curve with max drawdown, P/L split into trading and positions versus maker/taker rebates and rewards, net fees, join date, biggest win and profile views — click-to-load, two upstream requests per view. Display only: the score still uses the profile figure
- [x] Market replay at one point a minute (Data API v2 `/v2/prices-history`): the market card's replay opens on the last 7 days, zooms to 24h and 6h, and draws every large fill on the market (at the site's large-trade floor) as rings under this site's alert dots; the CLOB 10-minute All view stays for older alerts and for markets that closed more than 7 days ago. Display only: alert scores still read CLOB prices
- [x] Combo radar (`/combos`, Data API v2 `/v2/trades` + `/v2/positions/combos` + `/v2/activity/combos`): combo fills of $1k or more from the trade feed, with each leg looked up through the trading wallet (market, picked outcome, price, settlement), the fill's result on the side it bought, an unvalidated leg-product premium, and the markets combined most often over 7 days. Display only: nothing is pushed or scored
- [x] Open interest on `/pulse` (tab 06, Data API v2 `/v2/oi`): once a day, after the previous day's trades are aggregated, the engine reads open interest for every market that traded in the last 3 days; the tab ranks binary markets by the day's change or by volume, with change ÷ volume read as new money, changing hands, money out or mixed. Neg-risk markets, whose open interest moves with price, are counted and left out. Display only: nothing is pushed or scored
- [x] All-in PnL beside the score: the dossier's net PnL card, the `/discovery` pool table and the whitelist dialog show `economic_pnl` (after fees, with rebates and rewards) next to the net PnL the score uses. Same upstream request, display only
- [x] Holdings moves (`/holdings` → Moves, `/api/holdings-moves`): every hourly snapshot is compared with each pool wallet's previous one, and opens, adds, trims and exits of $1k or more are kept for 30 days. Failed, partial or emptied reads, settled markets and reads that disagree with each other are not counted as exits, and an exit the next read shows was missed is withdrawn. Display only: nothing is pushed or scored
- [x] Holdings signal validation (`/manage` → 阈值重推): each market side's first day with two or more pool wallets in the daily archive is entered at that snapshot and followed to 1, 3 and 7 days and to settlement, after taker fees, with errors clustered by market. Only the hold-to-settlement 95% interval counts toward deciding whether the board ever becomes a signal; the report publishes nothing
- [x] Consensus retention (`/consensus` → Still holding): each consensus group's wallets are checked against the hourly holdings snapshot. $1k or more of the side still held counts as holding, and a whole-book read after the buy without it (or under $1k) as an exit; wallets not snapshotted yet or not readable in full are listed apart, and settled markets are not judged. Display only: detection, alerts and published numbers are unchanged
- [x] Big-winner backtrack (`/discovery` → Big winners → Flagged here first?): each big win is checked against this site's own records from before settlement — an alert or consensus for that wallet on the winning side, or the winning side on the holdings board — and shows how early and at what price, or says plainly it was not flagged. Big winners outside the pool are logged as leads, and after 30 days the page shows how many joined the pool on their own. Local records only, nothing written to the candidate funnel
- [x] Status page, display-only loops and upstream history (`/status`): the holdings snapshot, combo intake and open-interest snapshot, which send no heartbeat, get their own block with the last run, its failures and how old each page's data is, judged by the line each page already uses for stale. They stay out of `/api/health` and the badge; the headline just stops saying "all". The engine records Polymarket's self-reported lag once a minute for a 24-hour curve that breaks wherever a minute could not be measured or was not recorded
- [x] Resolution progress of the top holdings (`/holdings`, `/api/holdings-board`): every 10 minutes the engine checks where UMA settlement stands for the board's 50 largest markets (live states every round, markets not yet due hourly, at most 30 lookups a round) and keeps each change for 90 days. The board marks challenge windows, challenges, UMA votes and on-chain resolution, a Resolving filter keeps the first three, and the loop shows on `/status` with the other display-only loops. Display only: settlement still keys off gamma, and a proposal is not a result
- [x] Research readings in personal rules (`/me` → monitoring): holding moves, resolution progress of the top holdings, combo fills and big winners can be picked in a personal rule and arrive in the inbox, Telegram or a Discord DM, each labelled 「研究读数，不是信号」. Exits wait until the next snapshot confirms them, combos until their legs are known, and big winners are logged the first time this site sees them. Display only: nothing reaches `/record`, the scorecard or any signal
- [x] Daily smart-money digest (Telegram, Discord, personal rules, X weekly second image): one message a day summing up the previous UTC day — the market sides pool wallets added to and trimmed most, new money in open interest, the largest combo fill and its legs, and whether this site flagged the day's big winners before settlement — labelled 「研究读数，不是信号」. Every outlet starts off: a per-target Telegram switch, a paused Discord route in the daily-brief channel, and the X switch for a second image on the weekly post (same post, same cost). Display only: nothing reaches `/record`, the scorecard or any signal
- [x] Telegram bot wallet cards and `/holdings`: DM the bot a wallet address (or its Polymarket profile link) for this site's standing and score, the settled record, the P&L breakdown and the largest open positions, through the dossier's shared services and the same per-account query budget; `/holdings` returns the holdings board's top five with their resolution progress, from local tables. No alert hits on the card, so the free tier's public delay holds. Display only
- [x] Combo settled record (`/combos`, `record` on `/api/combo-radar`): settled combos grouped by leg count (2 / 3 / 4 / 5+) and by same game, different games or partly the same, with the actual all-win rate and its 95% range against the average fill price and the leg product. A combo counts two days after its last leg ends, won or lost, so early losses cannot crowd in first; ranges are clustered by the day combos were decided and read 样本不足 under 30 days. Fees not counted. Display only
- [x] Open interest trend on the market card (section 04, `/api/oi-history/{cid}`): the last 7, 14 or 30 days of the engine's own daily open-interest readings as a line, that day's price move in a pane below on the same day axis, and each day's change against volume; the summary gives the change from the first reading to the last, up, down and flat days, the streak and the biggest day's share, so one big day reads differently from money that kept coming. The `/pulse` open-interest board gains the same 7-day column. Zero upstream; neg-risk markets are drawn without a reading. Display only
- [x] Pre-game / in-play tag for sports and esports (alert feed, scanner, Telegram and Discord alerts, `gamePhase` and `gameStartTs` on `bus[]`): whether the fill, or the round that found a consensus or cohort, came before or after the market's own kick-off time, with how long before or after. Kick-off is gamma's market-level `gameStartTime` only, never the event start, so championship-winner markets are not tagged in-play all season; in-play means after kick-off, final whistle included until settlement. Reads only the local market cache, zero new upstream; uncached markets get no tag. Display only
- [x] Event page (`/event/{slug}`, `/api/event-card/{slug}`): every sub-market of an event side by side. Neg-risk events get the price sum, plus what buying every outcome at the ask or selling every outcome at the bid adds up to; 24-hour large-fill flow ($10k or more a fill, cut from the scanner's shared window) per sub-market and outcome, with each wallet's total across sub-markets; pool holdings, open interest and this site's alerts from local tables. This is event-level accumulation at the $10k-a-fill scale; split buys under $10k stay per market on `/accumulation`. Linked from the market card header and the landing page's candidate list. Display only
- [x] User guide (`/docs`): a visitor-facing manual for every page, in Chinese with English — where to start, a "find a page by goal" table, what each page does, step-by-step use, tips, and an FAQ (investment advice, sign-in, how smart money is picked, update delays, membership and more). It sits beside the feature guide (`/guide`, how the numbers are computed) and links each section back to it. `app/docs.test.ts` fails the build when a page in the top bar or the sitemap has no section, a link points at a page that does not exist, or a line has no English
- [x] Accumulation → Telegram alerts (Telegram kind `accumulation`, default off; personal-rule kind 拆单累计; the 引擎推过的过档 card on `/accumulation`): every 5 minutes the engine applies the board's rules to the consensus loop's 6-hour, $2k-floor window (zero new upstream) and records a wallet whose split buys of one outcome, at least 3 and each under $10k, reach a retained cost of $25k, $50k, $100k or $250k. Within 24 hours the same wallet, market and outcome records again only at a higher tier; suspected hedges, suspected market making and wallets that have traded 1,000 or more markets are left out; at most 8 messages a round, the rest in one summary. Research reading, not a signal: rows go to their own table (`accum_alerts`, kept 180 days), never to `alerts`, so nothing reaches `/record`, the bus or any scorecard; whether they should is decided after 30 days of forward records
- [x] Settlement source cross-check (`/manage` → 阈值重推, `/api/admin/settlement-crosscheck`): every market this site settled from gamma — strategy signals and alert outcomes — is compared with Data API v2's `/v2/resolutions` (on-chain resolution and `resolved_at`) and `/v2/tokens` (each token's final price), one market per request, 60 markets every 10 minutes. The report counts agreements and mismatches per endpoint, lists every mismatch, unresolved or missing market, and measures how long after the on-chain resolution this site settled. Report only: settlement and every published number still come from gamma; switching the source is decided from this report
- [x] Markout price-source cross-check (`/manage` → 阈值重推, `/api/admin/markout-crosscheck`): every published markout reading — an alert's 10-minute, 1-hour and 24-hour prices and a follow position's formation price and 30-minute and 2-hour markouts, all read from CLOB `/prices-history` — is read again from Data API v2's `/v2/prices-history` by the same rule (nearest point within ±30 minutes, formation price only at or before) on v2's 1-minute grid, 100 items every 10 minutes while the window is inside v2's 7-day 1-minute retention. The report sorts each reading into agreeing (under half a cent), explained by CLOB's coarser grid or by timing, or a mismatch, gives the size of the differences, recomputes the alert hit rates and the follow delay cost and 2-hour markout on v2's prices, and lists every mismatch and every verdict that would change. Report only: every published markout still comes from CLOB; switching the source is decided from this report
- [x] Market card replay overlay and combos (three strips under section 01, and section 08): three strips under the replay chart share its time axis, each with its own vertical scale — the split track (while smart money net-buys ≥ $5k on both sides, the share of its quality-weighted net buying, among fills of ≥ $2k over the last 6 hours, that sits on the curve side; one row every 5 minutes, kept 7 days), smart-money holdings (the daily archive, a step line per side, drawn only for a side held by ≥ 2 pool wallets) and open interest (read daily); hover, tap or use the arrow keys to read one moment across all of them, with a daily table below. Section 08 lists the combos collected by the combo radar with a leg on this market: the outcome that leg backs, the other legs, the amount and wallets on the all-win and not-all-win sides, and the combo's result. Everything is read from tables this site already keeps, with no upstream calls; display only, not part of signals or the record
- [x] Wallet dossier: total value, combos and position timeline (Data API v2 `/v2/value`, plus tables this site already keeps): the current-holdings card shows Polymarket's own total value — single-market positions at the current price plus unfinished combos at cost, PUSD cash not included — above the sum of the live positions listed. A pool wallet gets a position timeline: the opens, adds, trims and exits of $1,000 or more from its hourly snapshots over the last 30 days, grouped by snapshot. A wallet the combo radar has collected gets its combos: the side it took, the legs, its collected buys and sells, and the result for that side. Only fills of $1,000 or more are collected, so that list is not all of a wallet's combos. One `/v2/value` request per dossier view, cached 60 seconds; display only, not part of the score, signals or the record
- [x] How a pool wallet makes its money (💸 Mostly rebates & rewards, in the `/discovery` pool table and the wallet dossier): when, in one `/v2/user-pnl` read, the all-in P/L is positive and maker / taker rebates, liquidity rewards, holding yield and referral income make up at least half of it (wallets whose positions lose and only turn positive through them included), the wallet gets the 💸 tag — the same line as the dossier P/L breakdown's "mostly rebates and rewards". Market makers usually look like this, so it is side evidence for the 🤖 market-maker call; it is only a marker: that call still looks only at the number of markets traded, and the score, admission and alerts never read it. The income figure is cached with the track record (`wallet_stats.wallet_income`, 24 hours), no new requests
- [x] All-markets table (`/markets`, `/api/markets`): the 1,000 markets with the most 24-hour volume from the 5-minute snapshot, each with this site's own readings beside Polymarket's — hourly open interest and its change over 1, 4 and 24 hours, the net and gross of fills of $2,000 or more over the last 24 whole hours, the pool's holdings on each side, and a 7-day sparkline from the hourly bars. Sort by any column, filter by category, search or a browser-only watchlist, hide thin and short-window markets (the default), group by event; filters and sort live in the URL. A shared table component with a sticky header and first column, a column menu and two row heights; on a phone each row is a card. Zero upstream: one cached response, gzipped by the route, 304 when nothing changed. The snapshot loop shows on `/status` with the other display-only loops. Display only: nothing is pushed or scored
- [x] Dark theme and an honest "live" dot: light and dark, following the system by default, with a three-way switch at the right of the top bar. The choice is a `ww_theme` cookie that the server renders as `<html data-theme>`, so the first frame is right with no script. Every color is a token, and a test fails on a color literal outside the token blocks or on a color with no dark value. The green dot beside the top-bar clock now needs evidence: it is green, with the word 实时, only while a once-a-minute reading of `/api/health` says the trade-scanning loop is on schedule; amber when that loop is behind, grey when there is no fresh reading
- [x] Dashboard home page (`/`, `/api/overview`, `/api/whale-feed`): six site-wide figures; movers over 5 minutes and 30 minutes (two of this site's own snapshot rounds subtracted) and over 1 hour and 24 hours (Polymarket's own change), the last two marked "no large trades" when this site read no fill of $2,000 or more in that market over the span and can say so; money by category against the same total taken 24 hours earlier; the whale feed (large trades, consensus, pool position changes, combos, accumulation tiers, big wins, filtered by kind and amount, with an optional chime); a heat map of the 40 largest markets (area is 24-hour volume, color is the 24-hour price change); the next 24 hours' closes and game starts with how many markets are in the challenge period or disputed; and the first 50 rows of the all-markets table. The scanner moved to `/trades` (大单流) and old filtered links to `/` redirect there with the query intact; the top bar is now Overview plus four groups (Markets, Whales, Signals & record, Help). Zero upstream: the page reads two cached responses built from local tables. On a phone only the figures, the movers and the feed stay, and the table becomes cards. Display only: nothing is pushed or scored
- [x] Top-bar search (`app/search/`, `/api/search`): an entry in the top bar of every page that opens a panel on a click, `/` or `Ctrl+K`. A pasted wallet address, block explorer link, conditionId or Polymarket event link is recognized in the browser and opens its page with no request; a link to a single market carries only a slug and asks the upstream once, on Enter; anything else is searched in the latest snapshot round by market name, event name and slug, and a `0x` prefix also lists pool and candidate wallets. Zero upstream: one index held in process for 30 seconds. The paste page `/market` left the nav and keeps its address. In the same change, every page got its own title, description and canonical (20 pages had shared the home page's, and every page's `og:url` named the home page), the top bar was measured again (nav padding 8px in both languages, the clock gives way at 1,079px, the English drawer starts at 1,040px), and the `/markets` filter box stopped matching words inside a conditionId
- [x] Site-wide filter bar and volume-surge list (`app/filters/`, `lib/siteFilterRules.ts`, `lib/boardLists.ts`): one bar under the top bar on `/` and `/markets` with category, window (1h / 4h / 24h / 7d), minimum size ($2,000 / $10,000 / $50,000, the three lines the flow buckets are stored at) and watchlist only. The state lives in the URL (`cat`, `win`, `min`, `watch`) and in the browser's `localStorage`, so it survives a page change and a return visit; a link carries it, and `cat=all` clears it. On the dashboard the movers, the surge list, the heat map (its color follows the window), the calendar, the whale feed and the table preview follow the bar, while the six figures and money by category stay site-wide; on `/markets` category and watchlist pick the rows, window and minimum size set what the net-flow column adds up (the header names the span in use), and the change column of the picked window shows by default. Watchlist only is applied in the browser: the watchlist's market ids are never sent to the server, so the dashboard then ranks its lists locally from the all-markets response. New readings: a 4-hour price change from this site's own snapshots, and the volume-surge list (G4), 24-hour volume over the 7-day daily average, ranked only above 1×, from $10,000 of 24-hour volume, and not for new listings (7-day volume at 95% or more of lifetime volume). `/api/overview` takes `cat`, `win` and `min`, `/api/markets` takes `win` and `min`, `/api/whale-feed` takes `win`, `cat` and `wide`; one cached response per combination. The whale feed's default floor moved from $10,000 to $2,000 with the bar's default. Display only: nothing is pushed or scored
- [x] Settlement & game calendar (`/calendar`, `/api/calendar`, `lib/calendarBoard.ts`): the next 7 days of ends and game starts from the 5-minute snapshot (a game at gamma's start time, any other market at its stated end, short-window markets left out), grouped by event and day in the visitor's time zone in the browser and sorted by day, then open interest; the day, the ends/starts switch and both sorts live in the URL. Below it, the snapshot's markets in a UMA challenge window, challenged or at a vote: the stage comes from the site's own `/v2/resolutions` check when that is under 30 minutes old (with the proposal and the expected time) and from gamma's status otherwise, and a market the check saw resolved is dropped. Category and watchlist only from the filter bar, applied in the browser. Zero upstream: one 30-second packed response, 304 when nothing changed. The dashboard's next-24-hours panel links to it. Display only: nothing is pushed or scored
- [x] Category boards (`/category`, `/category/[slug]`, `/api/category`, `lib/categoryBoard.ts`, `lib/categoryRules.ts`): a table of every category of the newest snapshot round and a page per category. One reader builds both from local tables in one pass: market, event and subcategory counts and 24-hour volume from the snapshot, event open interest counted once per event, both against the `series_cat_1h` hour 24 hours earlier (not compared when the round is partial); breadth and the top market over the markets `/markets` shows by default; large fills summed over the fully read hours of the flow buckets (buys and sells added, never net flow across markets); the holdings snapshot by event category (when under 3 hours old); and the settlement wipe-out record of the last 7 days with the record's coverage. A category's address is its name in lower case with dashes (`/category/pop-culture`); an unknown name gets a page that says so. The category page reuses the dashboard's panels, with links that carry the category, the window and the minimum size, and reads `/api/overview?cat=` for them. Zero upstream: one 30-second read shared by every request and a packed response per category, 304 when nothing changed. Display only: nothing is pushed or scored
- [x] Heat map page (`/heatmap`, `/api/heatmap`, `lib/heatmap.ts`, `lib/heatmapRules.ts`): a grouped treemap of up to 150 markets of the newest snapshot (by category, or by subcategory for one category), sized by 24-hour volume or open interest (neg-risk markets left out) and colored by the price change over the window or the open-interest change (7d falls back to 24h); and a category × time grid of 48 clock hours or 30 UTC days showing volume (the difference in cumulative volume between the snapshot rounds at two clock hours, or between daily bars) or large trades (the flow buckets per hour, the daily market aggregate per day, at the filter bar's floor), with each column's coverage marked. A market's category is its event's, through `event_category`. Finished hours and days are kept in the process. Zero upstream: one 30-second read and a packed response per category, 304 when nothing changed. The heat maps on the dashboard and the category pages link to it. Display only: nothing is pushed or scored
- [x] Endgame yield and set sums (`/yield`, `/api/yield`, `lib/yieldBoard.ts`, `lib/yieldRules.ts`, `lib/yieldSweep.ts`): the endgame yield of every snapshot market whose leading side is at 90¢ or more, computed at read time (the entry is the leading side's ask, the return is after the per-share taker fee, the annual rate is simple to the stated end; markets with no usable ask are counted, not listed), with the resolution stage as on the calendar and the ask depth that a new 10-minute loop reads from CLOB `/book` for the 300 highest rates (`book_*` columns of `market_latest`, which now keeps both token ids too); and the set sums of the 150 negative-risk events with the most volume, read from gamma `/events/keyset` by the same loop into `neg_risk_sum` (ask sum, bid sum with a missing bid as 0, displayed-price sum, taker fees both ways, leading outcome). The time to end (1 day+ by default) and both sorts live in the URL; category and watchlist only from the filter bar, in the browser. One 30-second packed response. Display only: nothing is pushed or scored

---

## 📸 More views

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/discovery.png" alt="Smart-money discovery funnel">
<br><sub><b>Discovery funnel (<code>/discovery</code>)</b> — 30-day evidence → candidate wallets → admission gate → whitelist pool, with real counts. Rows carry behaviour tags (🔁 echo · 🧩 splitter · 🕵️ insider · 🎯 early winner) and expand into the full evidence detail. <em>2026-07-08.</em></sub>
</td>
<td width="50%" valign="top">
<img src="docs/discovery-pool.png" alt="Whitelist pool with wallet tags">
<br><sub><b>Whitelist pool, in full</b> — every member with source attribution, derived behaviour tags, score / settled win-rate / net PnL. Honest by construction: market-maker bots are labelled 🤖 rather than counted as skill. <em>2026-07-08.</em></sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/accumulation.png" alt="Split-buy accumulation board">
<br><sub><b>Split-buy accumulation board</b> — wallets ranked by <b>net buy-in</b>, with size-weighted average odds and address age. Expand any row to see the sub-threshold orders that built the position. <em>2026-06-30.</em></sub>
</td>
<td width="50%" valign="top">
<img src="docs/alerts.png" alt="Alert history with validation">
<br><sub><b>Alert history + validation</b> — every fired alert with its 1h/24h follow-through and settlement result. <em>2026-06-30; alert-rule editing has since moved to <code>/manage</code>, and the confidence interval is now computed per market.</em></sub>
</td>
</tr>
</table>

---

## 📚 Documentation

| Document                                   | What's in it                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)         | Data flow, all subsystems, worker loops, request paths, design constraints  |
| [CHANGELOG.md](CHANGELOG.md)               | What shipped when — including the corrections that changed reported numbers |
| [CONTRIBUTING.md](CONTRIBUTING.md)         | Dev commands, test conventions, commit format, what is out of scope         |
| [DESIGN.md](DESIGN.md)                     | UI decisions: color meaning, emoji rules, page anatomy, shared components   |
| [SECURITY.md](SECURITY.md)                 | Private reporting channel, and which secrets live in the SQLite file        |
| [docs/README.md](docs/README.md)           | Index of design and implementation documents, screenshots, and the two API contracts        |
| [docs/api-access.md](docs/api-access.md)   | Subscriber-facing Signals API reference (also served in-app at `/api-docs`) |
| [docs/signals-api.md](docs/signals-api.md) | Internal contract for `/api/signals` — trade-offs and definition history    |
| [docs/membership-services.md](docs/membership-services.md) | Unified membership, website services, billing and personal notifications |
| [docs/discord-setup.md](docs/discord-setup.md) | Discord application, bot, roles, channels, commands and delivery setup |

---

## 📄 License

Source-available for **personal and research use** — read it, audit it, learn from it, self-host it. Commercial use and redistribution are not granted; see [LICENSE](LICENSE). This is deliberately not an OSI-approved open source license, so GitHub displays it as "Other".

<div align="center">
<sub>Not affiliated with Polymarket · Public data only · No trading, no custody, not financial advice</sub>
</div>
