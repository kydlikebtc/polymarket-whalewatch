# Architecture

WhaleWatch answers one question that Polymarket's own UI does not: _who is moving size, and were they right?_
A whale rarely announces themselves — they split a position into sub-threshold orders, trade from
freshly-created wallets, and enter at favorable odds. The system watches the public trade firehose for
those patterns, pushes what it finds to Telegram and X, and then keeps a permanent, auditable record of
whether each published signal actually paid.

The load-bearing architectural judgment is the split between **two paths that never call each other**:

- **The worker is the stateful alert path.** It polls Polymarket, decides what counts as a signal,
  writes to SQLite, and pushes to Telegram / X. It owns every side effect. Dedup and delivery use
  _claim-then-send_: the claim row is written first (`INSERT OR IGNORE` on a unique index), and only a
  successful claim earns the right to send — so a crash re-run or a second engine process cannot
  double-push (`lib/seen.ts`, `lib/signalDelivery.ts`).
- **The dashboard is the stateless exploration path.** `/`, `/accumulation`, `/consensus` and the market
  and wallet pages query Polymarket's public API _live_ on each request and filter in memory. They do not
  archive the trade flow and they do not write to the alert tables. The one deliberate exception is that
  read routes may _read_ engine-populated caches (e.g. `/api/scan` opens the db only to look up the
  `event_category` taxonomy and the kickoff times cached in `market_meta`).

`updown_sim` is the one loop that holds a long-lived upstream connection (the CLOB market WebSocket,
one connection per market (two tokens), see `lib/updown/recorder.ts`); it still only ever talks to the
dashboard through SQLite, and its live status is written to the `config` table each tick for the same
reason.

The two paths meet at exactly one place: **the SQLite file**. The worker writes it, the dashboard reads
it. That is the whole coupling contract — there is no queue, no IPC, no shared in-process state. This is
why the dashboard stays useful when the engine is dead (it just falls back to what is already on disk and
`/api/health` starts returning 503), and why the engine keeps working with the dashboard closed.

In production the worker is **not** a separate service. `instrumentation.ts` is auto-loaded once per Next
server process; when `NEXT_RUNTIME === "nodejs"` it dynamically imports `worker/embeddedEngine.ts` and
calls `startAlertEngine()`. So `npm run start` (and `npm run dev`) boots the dashboard _and_ the engine in
one process, against one db file, with zero extra configuration — the docker image is a single container.
`npm run worker` (`worker/index.ts`) is the same `startAlertEngine()` without Next, kept for headless
runs. `startAlertEngine` guards a module-level `started` flag, which is a **per-process** singleton only:
running Next and `npm run worker` at once gives you two engines on one db. Alert rows stay deduped and
Telegram pushes stay claim-locked, but the Telegram bot's `getUpdates` long-poll tolerates exactly one
consumer per token, so run one or the other.

## Data flow

```text
                       Polymarket public APIs (no auth, no keys)
   data-api /v2/trades · /v2/positions · /v2/activity · /v2/user-stats
            /v2/user-pnl · /v2/leaderboard
   gamma /markets/keyset · /events/keyset   clob /prices-history · /book
   Polygon public RPC (PUSD balance)
                                      │
              ┌───────────────────────┴────────────────────────┐
              │                                                │
     ╔════════▼═════════════════════════════╗        ┌─────────▼──────────────────┐
     ║  WORKER — stateful (embedded in the  ║        │  DASHBOARD read routes —   │
     ║  Next process via instrumentation.ts)║        │  stateless, live queries   │
     ║                                      ║        │  (/api/scan, /consensus,   │
     ║  alert 4s ── consensus 5m            ║        │   /accumulation, /market,  │
     ║  outcome-backfill 10m ── delivery 30s║        │   /wallet, /positions)     │
     ║  x-broadcast 60s ── bot 2s           ║        │  in-memory filtering,      │
     ║  evidence-backfill 6h ── health 60s  ║        │  short promise caches      │
     ║  market-daily 30m ── updown-sim 10s  ║        │                            │
     ╚════════╤═════════════════════════════╝        └─────────┬──────────────────┘
              │ writes                                         │ reads (caches, records)
              ▼                                                ▼
     ┌───────────────────────────────────────────────────────────────────────┐
     │  SQLite (WAL, better-sqlite3) — the ONLY coupling between the paths   │
     │  ledgers: alerts · seen_trades · strategy_signals · follow_positions  │
     │  credentials: api_keys · x_accounts · tg_targets · webhook_endpoints  │
     │  caches: market_meta · wallet_stats · wallet_age · alert_outcomes     │
     └──────┬─────────────────┬──────────────────┬───────────────┬───────────┘
            │                 │                  │               │
            ▼                 ▼                  ▼               ▼
     Telegram push      X (Twitter)        /api/signals     webhook POST
     (large / consensus (whale · pregame   feed, API-key    (HMAC-SHA256,
      / strategy /       / weekly /         tiered:          circuit-broken
      ops channels)      settled reply)     realtime|delayed after 10 fails)
            │                 │                  │               │
            ▼                 ▼                  └───────┬───────┘
     public + paid TG    growth channel                  ▼
        channels                                  subscriber backends
                                                  (they cache + fan out;
                                                   see "Design constraints")
```

## Subsystems

`lib/` holds 133 non-test TypeScript modules at the top level plus 15 in `lib/i18n/`. The top-level
modules group into eleven functional clusters (A–K); `lib/i18n/` is described separately as L, and the
theme, which is mostly `app/` code, as M.
Nearly every module has a pure-function core with I/O injected, which is why
the suite runs 2114 tests across 163 files in about three seconds with no network and no fixtures server.

### A. Upstream clients

`polymarket.ts` · `gamma.ts` · `gammaClient.ts` · `leaderboard.ts` · `priceHistory.ts` · `priceHistoryV2.ts` · `orderBook.ts` ·
`holdings.ts` · `walletProfile.ts` · `walletAge.ts` · `walletStats.ts` · `walletPnl.ts` · `pusdBalance.ts` ·
`chainFunding.ts` · `portfolioValue.ts` · `upstreamStatus.ts` · `fetchWithRetry.ts`

Every outbound request goes through here. `fetchWithRetry` owns the single backoff policy
(`TRANSIENT_STATUS` = 408/425/429/500/502/503/504) so no caller invents its own, and it waits out a
`Retry-After` hint (v2's documented busy signal; never shorter than its own backoff, capped at 10 s).
`polymarket.ts` parses
`/trades` **row by row** (`parseTradeRows`): one malformed row from upstream shape drift is dropped and
summarized in a warning rather than poisoning the page — the older all-or-nothing fallback returned raw
rows and let `NaN` notionals slip past every filter, because every `NaN` comparison is false, and fired
`$NaN` alerts.

Polymarket retired Data API v1 (old routes answer HTTP 410 from 2026-11-02), so every trade read goes to
`/v2/trades`, and `polymarket.ts` is the only place that knows its contract. `tradesPageUrl` builds each
page (snake_case filters, `condition` for one market, never `offset`, which v2 rejects with a 400), and
`parseTradesPage` reads the `{data, pagination}` envelope and maps the snake_case rows back to the
internal camelCase `Trade`, so dedup keys and stored rows did not change. Walks follow the opaque
`pagination.next_cursor` and stop only when it is `null`: on v2 a short or empty page is not the end of
the feed. Each walk keeps v1's reach of 3,000 rows (`MAX_TRADES_DEPTH`) by default even though v2 has no
offset cap: a cursor walk is sequential, so depth is latency for the scanner and the 5-minute loops. Only the
once-a-day market aggregate asks for more (`maxDepth`, 20,000 rows per side), because at its $2,000 floor a
day's BUY side runs past 3,000 rows (a live sample on 2026-11-03 extrapolates to about 4,000).

v2's feed also carries fills it cannot attribute to one labeled outcome (`outcome_index: 999`, "could not be
labeled"). Live on 2026-11-03 these were combo (parlay) fills: a `0x03…` combo condition, legs joined with
"AND" in the title, and no outcome, slug or event. Every consumer of the feed assumes one binary market —
settlement reads gamma's `outcomePrices[outcomeIndex]`, the reverse controls flip index 0↔1, consensus groups
by condition and outcome — so `parseTradeRows` skips them (`isUnlabeledTrade`) and logs the skip at most every
ten minutes. The dossier drops the same trades from `/v2/activity`, where they carry `is_combo: true`.

`getWalletTrades` (2026-12-03) reads one wallet's fills rather than the feed: `user` with `start` and `end` (the bare
feed ignores both), `condition` and `side` when given, and `taker_only=false` to add the wallet's own maker fills.
Rows carry no maker flag, so the order engine's reread asks twice and takes the difference. It sends no CASH floor,
reads 500-row pages, two at most (`truncated` past that), and throws on any page that fails.

The wallet routes moved with it: `/activity` → `/v2/activity`, `/positions` and `/closed-positions` →
`/v2/positions` (status `OPEN`, the default superset that still holds resolved-but-unredeemed rows, and
`CLOSED`), `/traded` → `/v2/user-stats` (`data.trades`). `dataApiV2.ts` is their shared plumbing:
`dataApiV2PageUrl` re-sends the same filters on every page (`limit` on the first, `cursor` after), `readV2Page`
applies the same next-cursor rule, and `positionRowToV1` / `activityRowToV1` map the snake_case rows back to the
v1 field names, so the parsers and the pure analysis code did not change. Two v2 defaults are overridden on
purpose: `/v2/activity` floors an omitted `start` to three years back, so activity reads send `start=1` (full
history); and v2's position dust floor is 0.1 share, so position reads send v1's 1-share floor. Each list keeps
its v1 row budget; v2's 1000-row pages just reach it in fewer requests.

Two more reads moved after an audit of every upstream on 2026-11-03. `leaderboard.ts` reads `/v2/leaderboard`
(`time_period` / `sort_by` / `category`, one 1000-row cursor page) because `/v1/leaderboard` is past its
retirement date and its ALL and MONTH boards already failed. Its rows map back to v1's names, but two fields
read differently: `volume` is traded shares, not USD, and `pnl` is the marked equity change net of flows on
day/week/month but the realized-only ledger on `all`. Net P&L comes from `/v2/user-pnl` (`trade_pnl`, the
curve a profile page draws) because the legacy host `user-pnl-api.polymarket.com` now answers fresh requests
with a client error (when it stopped is not known: the 2026-10-12 date first recorded here came through a
probe tool that serves cached copies). It carries a `_cb` cache-buster like the activity reads, so every
request is a URL no cache has seen. The rest were
checked and left alone at the time: CLOB `/prices-history` still
served full history (its documented successor, `/v2/prices-history`, buckets prices on its own grid and caps a
start-only window at 15 days, so switching could shift published markouts and needed a side-by-side check
first; `markoutCrosscheck.ts`, under F below, is that check), and CLOB `/book`, the market WebSocket and the PUSD contract are unchanged.
On 2026-12-11 Polymarket retired CLOB `/prices-history` and `/batch-prices-history` (HTTP 410), so `priceHistory.ts`
now reads `/v2/prices-history` with the same functions and pick rules. It picks the finest grid v2 still keeps for
the window (1 minute within 7 days, 5 minutes within 60, 30 minutes within 90, else the permanent 3 hours), splits
explicit windows into pieces of at most 15 days (up to 8; longer series take the whole 3-hour history in one
`interval=max` request), and asks the 3-hour grid once more before calling a series empty, because an empty path is
written as a permanent tombstone by the exit simulation. The route allows 200 requests per 10 seconds against
CLOB's 1,000, so the background backfills (alert outcomes, exit simulation, holdings check) share one paced lane of
at most one request every 120 ms (`createPriceReaders`); replay, current price and paper follow are not paced.

Every gamma list read goes through `gammaClient.ts`. Its first live run (2026-11-04) showed the canary that
every `/markets` and `/events` response carries `Deprecation: true`, `Sunset: Fri, 01 May 2026` and
`Warning: 299 - "use /markets/keyset"`: the routes were still answering half a year past their own shutdown
date. So each query now goes to `/markets/keyset` or `/events/keyset` first. Those answer an object
(`{markets | events: [...], next_cursor}`) rather than a bare array, carry the same rows, page by
`after_cursor` (an `offset` is refused with 422) and default to 20 rows, so lookups by identifier spell out
`limit=100` as well. When keyset answers non-2xx, cannot be reached or sends a shape the client does not
recognise, the same query goes to the old route instead and a warning is logged (at most once per caller
every ten minutes). A walk that has already handed out keyset pages throws rather than restart by offset,
because the pages would overlap. The callers are the metadata and neg-risk sweeps and the event
categories (`gamma.ts`), the evidence backfill (`discovery.ts`), the early-winner closed feed
(`earlyWinner.ts`), link resolution (`marketCard.ts`, which now also checks that the row it takes carries the
slug it asked for) and Up/Down discovery (`updown/discovery.ts`).

`upstreamStatus.ts` reads `/v2/status`, the Data API's report on its own freshness, for the upstream-lag tile
on `/status`: `serving.lag_seconds` is the worst age across three mechanisms (activity feed, custody balances,
PnL), each reported with its age and how many blocks it trails the ingestion tail. How old the snapshot is
comes from `computed_at` against our clock, never from its `age_seconds`, because a cached copy of a day-old
snapshot still says 7 seconds. Over 120 seconds of lag reads slow; a snapshot older than ten minutes reads as
no measurement; a status read that fails is a reading too (`unreachable`). Both lines are this site's own,
since the docs give no normal range. `/api/upstream` serves it from one site-wide 60-second promise cache, so
the page's live reading costs at most one request a minute however many people have it open; the engine asks
once a minute as well to record the 24-hour curve (`upstreamLag.ts`), so Polymarket sees at most two.

`priceHistoryV2.ts` reads `/v2/prices-history` for the market card's replay and nothing else: one point a
minute over the last seven days (`bucket_seconds=60`; one-minute rows are kept upstream for at least seven
days, five-minute rows for 60 and thirty-minute rows for 90). Seven days is 10,080 rows, just over the
10,000-row page, and the cursor follow-up could not be probed, so the window goes out as four parallel
requests of at most two days. A request that still reports another page follows the cursor with the same
filters, up to three pages, and is marked incomplete otherwise. Only the last row of the whole series may be
the off-grid latest trade (`resolution_seconds: 0`). Markouts and every published price come from
`priceHistory.ts`, CLOB until 2026-12-11 and `/v2/prices-history` since, as given above.

The clients also carry the field-tested facts that are easy to get wrong:

- `walletAge.ts` cannot just ask for the oldest activity. On v1 the sort was not trustworthy
  (`sortDirection` without `sortBy` was not time-ordered, and the CDN pinned mis-sorted pages), so it requests
  `sort_by=TIMESTAMP&sort_direction=ASC&limit=10` (plus `start=1`) for a _candidate_, then back-verifies with up
  to 8 `end` probes before accepting a first-seen timestamp. On v2 an empty page that still carries a cursor
  proves nothing, so the probes follow it.
- `orderBook.ts` re-sorts the CLOB `/book` response unconditionally: the live API returns bids/asks
  **outside-in, best level last**. Walking the array in the conventional order eats the worst level first.
- `walletStats.ts` reads the settled record with a ~1000-row budget per list (`/v2/positions?status=CLOSED`
  by realized PnL, highest first, plus the `OPEN` list for resolved positions that were never closed). That is
  one request each on v2, where v1 needed 20 pages of 50. It takes net P&L from the cumulative `/v2/user-pnl`
  series (`trade_pnl`) rather than summing positions, so the number matches what Polymarket's own profile
  shows. The same read gives `economic_pnl` (after fees, with rebates and rewards), cached beside it in
  `wallet_stats.economic_pnl` and shown next to the score on the dossier, the `/discovery` pool table and the
  whitelist dialog. Nothing that scores, gates or alerts reads it. The same point's `wallet_income` (rebates,
  rewards, yield and referrals inside that figure) is cached in `wallet_stats.wallet_income`, and `walletTags.ts`
  turns it into the 💸 靠返佣奖励 status tag when it is at least half of a positive all-in figure (the dossier
  breakdown's `INCENTIVE_LED_SHARE`). The tag is a marker only: the market-maker call still counts markets traded.
  The series is asked for with `interval=1m&fidelity=1d` since 2026-11-11 (one week before): about 31 daily
  points, each cumulative through its own `timestamp`, so the newest point, and every figure above, is the same
  whichever window is asked for. The longer window adds the change over 7 and 30 days (`pnlChangeOver`): the
  newest `trade_pnl` minus that of the last point at or before the boundary, or of the oldest point when the
  series starts within 36 hours after it; otherwise unknown, never the whole total. Both are cached in
  `wallet_stats.pnl_7d` / `pnl_30d` and shown on `/whales` only; a row cached before the columns existed reads
  unknown until its next refresh. The upstream canary's `user-pnl` probe warns when the curve spans less than 25
  days, which is what a dropped month window would look like.
  Since 2026-11-14 (charting item V23) the same read also keeps the month's points themselves (`pnlCurveOf`:
  `[timestamp, whole dollars]`, oldest first, at most 40) in `wallet_stats.pnl_curve` as JSON, for the 30-day
  sparkline on `/whales` (`lib/whalesBoard.ts` `pnlSparkSlots`: 31 daily slots counted back from the curve's own
  newest point). `getWalletStats` writes it and drops it from what it returns, so no API response carries it;
  display only, and a row cached before the column existed draws no line until its next refresh.
- `walletPnl.ts` backs the dossier's click-to-load P/L breakdown (`/api/wallet/[address]/pnl`): the whole
  `/v2/user-pnl` history in one request (`interval=all&fidelity=1d` gives daily points plus a last point at
  request time; `interval=max` returns the same series) and `/v2/user-stats` for the join date, biggest win
  and profile views. `/v2/user-stats` answers a client error to an unknown parameter, so that read is the one
  v2 read sent without `_cb`. On five wallets checked live the components add up:
  `position_pnl` = realized (market + LP + combo) + unrealized, `economic_pnl` = `position_pnl` +
  `wallet_income` (rebates, rewards, yield, referrals), and `trade_pnl` = `position_pnl` − realized LP −
  `fees_paid`. Fees sit in the cost basis and `fees_paid` is refunds minus charges, so `trade_pnl` — the
  dossier's net P&L and the score's input — is before fees and leaves rebates and rewards out. The breakdown
  shows both figures; the score is unchanged. A null amount means not covered yet and is never drawn as
  zero; deposits and withdrawals were null on every wallet checked. Views are cached per wallet for ten
  minutes, at most 300 wallets.
- `pusdBalance.ts` is the only non-Polymarket upstream: an `eth_call` of `balanceOf` on the PUSD
  collateral token via public Polygon RPCs, for the "idle cash" figure on the wallet dossier, and since
  2026-11-10 of `totalSupply` for the site-wide PUSD line the market snapshots keep.
- `chainFunding.ts` (2026-12-11, W18) reads collateral `Transfer` logs (PUSD, USDC.e, USDC) into a wallet through
  the same public Polygon RPCs, plus the helpers that resolve who sent the first one (block by time, contract or
  plain address, transactions sent, transaction sender, the receipt's collateral transfers). `eth_getLogs` starts at
  50,000 blocks and halves on a range error, remembering what each node accepted; every call is counted so callers
  stop on a budget. Measured by the PR canary on 12-11: publicnode serves logs 14 days back (HTTP 403 two months
  back) and accepts 1,000 to 6,250 blocks; 1rpc.io takes 50.
- `portfolioValue.ts` (2026-11-06) reads `/v2/value` for the dossier's current-holdings card: single-market
  positions at the current price plus unfinished combos at cost, one wallet per request, PUSD cash not
  included. The live-positions sum beside it leaves combos out. A comma-separated `user` still answers 200,
  with a value of 0 and the joined string as `proxy_wallet`, so a reply counts only when `proxy_wallet` is the
  wallet asked for; the `condition` filter drops the combo part and is not used. Cached 60 seconds like the
  holdings, failures not cached; the degraded dossier shows only a cached value. Display only.

### B. Alert engine

`alertEngine.ts` · `alertConditions.ts` · `alert.ts` · `alertHits.ts` · `poll.ts` · `seen.ts` ·
`trades.ts` · `types.ts` · `gamePhase.ts` · `gamePhaseRead.ts` · `hedgeLegs.ts` · `orders/`

The original product. Every cycle re-reads the user-editable conditions from the `config` table (so an
edit takes effect on the next 4-second tick), selects unseen trades, claims them in `seen_trades`, renders
HTML, and pushes. `seen_trades` is both the dedup ledger and the cross-process claim lock —
`INSERT OR IGNORE` returning `changes === 1` means _this_ process won the row, and `unmarkSeen` rolls the
claim back when the send fails.

Two defaults in `DEFAULT_CONDITIONS` exist because of measured production data, and they matter for
reading any hit-rate number: `maxPrice: 0.95` (28.6% of alerts landed at ≥0.90 — settlement-sweep fills on
near-certain outcomes that carry roughly zero information) and `cooldownMinutes: 30` (one wallet re-firing
on the same market was 14.2% of all pushes). So "every large fill gets pushed" is not true by default.

`gamePhase.ts` (pure, also used in the browser) and `gamePhaseRead.ts` tag sports and esports alerts 赛前 or
赛中 (pre-game or in-play): whether the fill (large and smart alerts) or the detection round (consensus and
cohort) came before or after the market's kickoff. The kickoff is gamma's market-level `gameStartTime` only,
cached in `market_meta` since 2026-09-23 (rows saved before `META_V` 4 have none). Unlike the pre-game and
in-play whale tiers (`marketStartTs`), it never falls back to `eventStartTime`: a futures market's event starts
with the season and would read as in-play for months. `gameStartTime` is not sports-only, so the market also
needs a sports or esports category (`event_category`, first or second level, league names included) or a gamma
`sports_` fee type. In-play means after kickoff. Upstream gives no end time, so a fill after the final whistle
and before settlement is still in-play, and every display says how long after kickoff. The Telegram large alert
judges from the meta the engine has just fetched; consensus, cohort, Discord, `/api/alerts`, `/api/scan` and the
bus read the local cache when they run and never call upstream for it, so an uncached market gets no tag. On the
bus it is computed on read and never stored (`gamePhase` and `gameStartTs`, api-access §7), so the immutable
ledger is unchanged. Display only: it filters nothing and reaches no score, strategy or record.

`hedgeLegs.ts` (2026-12-11, W20) tags a large or smart BUY 「可能是对冲腿」 (possible hedge) when the same wallet
already bet the opposite leg before it. Only two kinds count: the other outcome of the same market, and the Yes of
another option in the same neg-risk event (both legs Yes; options are found in `market_latest` by `event_slug` with
`neg_risk = 1`, so a market never snapshotted only gets the same-market check). Earlier legs come from the wallet's
large and smart BUY alerts in the 7 days before the fill (`idx_alerts_market`, LIKE probe, exact `proxyWallet` check,
fill time from the payload) and from `smart_positions` rows still held whose first entry came before it; a leg needs
at least $1,000 (alert notional or holding cost) and the largest wins. `/api/alerts` computes it on read per row
(`hedge`, cached 10 minutes by alert id) and `/alerts` shows an amber tag with the leg in its tooltip. The Telegram
large alert adds a 「⚖️ 可能是对冲腿」 line only when the `hedge_tag_push` config switch is on (default off; `/manage →
推送管道 → Telegram`, `/api/admin/hedge-tag`, which also samples the latest 300 buys of the week). The switch is not
part of `AlertConditions`, so the frozen params snapshot and its digest are unchanged. Display only: it filters
nothing and reaches no score, strategy or record.

`orders/` holds the split-order plan's order layer (`docs/plans/2026-12-03-split-order-aggregation-design.md`).
`tiers.ts` decides when a running total deserves another notice (`shouldNotifyAdd`: at least 25% more and the next
tier crossed, or doubled with $25,000 more); the per-fill path uses it for the 「加码」 inside the cooldown.
`sessionize.ts` merges fills into orders: same wallet, outcome token and side, each fill at most `gapSec` after the
previous one and at most `maxSpanSec` after the first, and fills in the same second always together. `replay.ts`
(2026-12-03) replays the last 30 days of the `alerts` ledger as orders for the 合单校准 card in `/manage`
(`/api/admin/order-replay`, zero upstream, read only): order counts and spreads at gaps of 30, 60, 120 and 300
seconds, the share of the ledger's dollars the notices spelled out under the current rules as first written (the
30-minute cooldown, each push carrying its own fill; without the later same-cycle totals and in-cooldown adds, so a
floor) and under the order rules (an opening notice per chain plus `shouldNotifyAdd` adds), and the hit rate counted
per fill and per order. The ledger holds only fills above the threshold, so the replay understates orders; it changes
no published number. `gapStats.ts` (2026-12-03) is the consensus loop's calibration consumer: over the 6-hour, $2,000
window it already fetched, it counts per UTC day how far each fill that could enter an order sits from the previous
fill of its key, and how many orders gaps of 60, 90, 120 and 180 seconds cut (all, reaching the alert threshold, with
or without a single fill that reaches it alone), each fill once through the `order_gap_through` marker in `config` and
each order once, in the round it closes. A fill needs 13 minutes of window before it; a window that lost one side is
skipped (the marker stays, so the next window counts that stretch), and a stretch no window can cover is recorded as a
gap, never as zero. A round claims its stretch with a compare-and-set on the marker inside an immediate transaction,
so the embedded engine and a standalone worker on one database never count it twice. The counts live in
`order_gap_stats` (400 days); the 成交间隔 card (`/api/admin/order-gaps`) reads the 7 full UTC days before today and
judges gate A's first and third criteria. `followReport.ts` (2026-12-03) is the 可跟性 card (`/api/admin/order-follow`,
zero upstream, read only): for the buy alerts of the large and smart kinds in the last 30 days it buys at the whale's
fill price and at the prices 1, 5, 10 and 15 minutes, 1 hour and 24 hours later (`alert_outcomes`), and gives per
delay the hit rate against the settlement, the average return per dollar (settlement over entry, less one, before
fees), the same rows bought at the whale's price beside them, and how the return retention spreads (the payout per
dollar left after the move: 90% and up, 70 to 90, 50 to 70, under 50, the last being what the order push will flag
as 已跑远). Under 30 decided rows a delay gives no hit rate or return. A row whose market had stopped trading by that
moment is left out of that delay (`closedBy`; the close is the window in a 5- or 15-minute up/down slug, else the
cached gamma `endDate` from `market_meta`, never for sports, whose `endDate` is the start). It changes no published
number. `accumEval.ts` (2026-12-03) is the 拆单累计评估 card (`/api/admin/accum-eval`, zero upstream, read only): every
split-buy tier crossing in `accum_alerts`, grouped by rule version and tier, with the hit rate (won against the
wallet's average buy price), the hits the market expected at the alert-time price (`price_at`), the excess and how
many standard deviations it is (alerts on one outcome of one market count as one draw), and the return per dollar at
the average price and at `price_at`; under 30 decided alerts a group gives none of these. A closing sentence on the
current rule version says whether there is an excess and what that means for the stage-4 position layer. It changes no
published number. `engine.ts` (2026-12-03) is the order engine, running in shadow: it rides the alert loop, and
`alertRound.ts` hands it the round's one fetch together with the per-fill rule, which reports every fill it records in
`alerts` through the `onMatched` callback of `runAlertCycle`. While it is on (`order_engine` in `config`, `config.ts`)
the fetch floor drops to the lower of the old floor and `floorUsd` ($2,000); the per-fill rule still filters at its
threshold. Fills of one key merge in memory under `sessionize.ts`'s rules (side and price band as in the alert
conditions, at least the lower of $2,000 and the threshold), and a session is written as an order once it holds a
recorded fill, or once its small fills reach the threshold together and the wallet and market conditions pass; fills
before the engine's start count toward totals but never trigger. The first order of a key opens a follow chain for
`trackHours`, and later fills of the key are written as they arrive. An order closes 15 seconds past its gap or span
and writes a `final` event. `store.ts` does every write in one immediate transaction (take over an open order that
fits, `open_key` unique, `INSERT OR IGNORE` fills with totals grown only by inserted rows, closing re-checked against
the stored times), so a restart and a second process never double count; on start, open orders and active chains
load, and one already past its time closes with the reason `restart`. Nothing is sent and `push_state` stays empty.
An engine error is only logged and never stops the per-fill rule or its `alert` heartbeat; the `orders` heartbeat
beats on every completed round. `shadow.ts` gives the readings for the 合单引擎 card (`/api/admin/order-engine`)
and gate A's second criterion: per UTC day the orders, new chains, all-small orders and fetch lag (fill time to the
round that caught it), and the notice coverage, which replays each chain under the order rules (an opening notice in
the root's trigger round, then `shouldNotifyAdd` with at least `followMinGapSec` between adds, timed by the caught
rounds) and divides the dollars of recorded fills the notices included by the large and smart `alerts` rows of the
same period (from `order_engine_since` in `config`), so it never exceeds 100%. It changes no published number.
`delivery.ts` (2026-12-03, S11) sends order pushes, off by default (`push` in `order_engine`, set on the
合单引擎 card or through `/api/admin/order-engine`). While the engine is on and `push` is `on`, the
engine writes chains in `live` mode and `alertRound.ts` hands the per-fill rule no push function, so it records
alerts without sending; the round after a flip ends the other mode's active chains with the reason `switch`, and so
does the first round with the engine switched off for the live ones (`OrderEngine.disable`: open live orders close
and their `final` events still go out, while shadow chains are left for the next start to close as `restart`),
`order_push_periods` in `config` keeps the times it was live, and `order_push_alert_ids` the `alerts` ids recorded
in rounds that did not push (written before each per-fill round, `markPushAlertIds`). After the engine's step each round, `delivery.ts`
claims the new `open` events, sends each to every Telegram target that takes large alerts now (`makeOrderSender`;
messages on paused or unsubscribed targets are left out of edits),
records the message ids in `order_messages` and edits the messages in place as the chain changes and when it closes.
`format.ts` renders a chain: one fill reads exactly like the per-fill large alert and is never edited unless its buy
chain sells (it then gains the 「已卖出 N%」 line, `isStaticRoot`), more fills show total, average price, fills,
duration and state. Sends and edits share one limiter (3.2 seconds between any
two calls, across rounds); a round sends at most 15 opens and folds the rest into one summary, then makes at most 5
closing and 5 in-progress edits. `view.ts` loads a chain and the extras its message needs, live for Telegram and
from caches only for Discord. `discord.ts` does the Discord side: `discordEvents.ts` emits the live `open` events
instead of the per-fill large rows in `order_push_alert_ids`, `discordDelivery.ts` renders them at delivery in the
style of the Discord large alert (`composeDiscordOrder`) and registers the message, and each Discord cycle edits the messages of chains that changed in the last 30 minutes,
never those of delayed routes.
`follow.ts` (2026-12-03, S12) decides a chain's follow-ups, each a reply to its root message, which take over from the
per-fill rule's 30-minute cooldown: an `add` event when the chain's same-side total passes `shouldNotifyAdd` against
`known_usd`, what readers were last told (the first add at once, later ones at least `followMinGapSec` after the last
notice, a held one firing when due or when the chain's orders all close, at the total of that moment); an `exit` event
on a buy chain once the shares sold reach 50% (撤退) or 90% (清仓, which ends the chain as `closed_out`) of the shares
bought, the sells joining the chain as `exit` orders that grow `exit_usd` and `exit_shares` (a sell caught while the
wallet's buy of that token is still a candidate session waits for the round's trigger step); and `flip`, the first
event `store.ts` writes for a chain opened on the other outcome while the wallet's buy chain on that market is active,
the two linked by `flip_of` and `flip_root_id`. Each chain is decided in one immediate transaction, `known_usd` moving
only from the value read; in live mode an unsent add is redecided against what readers knew before it and refreshed in
place. `delivery.ts` sends follow-ups in event order within the round's 15 sends, as replies to the chain's Telegram
root (`role = 'reply'` in `order_messages`, never edited), a flip's root as a reply to the old root; a follow-up waits
while its root is unsent and is `folded` when the root was not sent, went out after it, or a later exit supersedes it.
A transient add failure restores `known_usd` and marks the add pending, so the next round decides once more. On
Discord, a follow-up for a channel that has no root of the chain is a full card registered as the root (unless that
channel's root job is still queued, which goes out showing the chain as it stands); later ones reply with the
snapshot of their moment. The 合单引擎 card carries the push switch, behind a confirmation giving gate A's
first two readings, and the last 24 hours of deliveries (`readOrderPushStats`); the notice coverage counts a buy
chain's sells as covered when caught no later than its last exit event.
`quotes.ts` (2026-12-03, S13) adds the price block: a send or edit more than `quoteAfterSec` (60 seconds) after the
chain's last fill shows the best ask now, how much dearer than the chain's average, the return retained
(`((1 − p) / p) ÷ ((1 − avg) / avg)`, 「已跑远」 under `staleRetention`, a marker only) and what $100 would net now,
walking the asks with the taker fee per level; exits compare the best bid with the sell average. `delivery.ts` reads
CLOB `/book` (`fetchBook` in `lib/orderBook.ts`, both sides, best first) through one `OrderQuoteReader`: at most 8
reads a round, a token reused for 30 seconds (failures too), 1.5 seconds of waiting before a send, a closing edit or a
reply, after which the message goes without price lines. A late opening reads before sending; a closing edit reads
before editing and waits for a round with reads left, up to 5 minutes; replies read only when late; in-progress edits
only reuse a cached reading. Every opening sent leaves one `post` row in `order_quotes`: the reading it used, or a
`pending` row read at the end of the round from the reads left (later rounds when none are; `expired` after 5
minutes). Closing edits and replies that read leave `final` and `follow` rows. Readings never change what is stored,
triggered or scored.
`walletLookups.ts` (2026-12-03, S14) adds the wallet quality lines: the credentials block of a large alert and of an
order push ends with an off-list wallet's settled record (「钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K」, the win rate and count from
one `wallet_stats` row, the count alone when the record is truncated, 「胜率样本不足」 under 5 settled) and, for any wallet that
has traded at least 1,000 markets, 「做过 N 个市场，疑似做市」 (`walletQualityLines` in `lib/alert.ts`, the row read by
`readWalletRecordLabel`). The per-fill path reads the table only. With order pushes on, an opening sent for an off-list
wallet with no row from the last 24 hours queues the wallet in `WalletLookupQueue`, in memory: one lookup at a time
(`getWalletStats`, which writes the row), the queue looked at before every Telegram call and at the end of each delivery
round, at most 20 started per 5 minutes, a wallet queued for 30 minutes dropped, a lookup not back in 2 minutes passed
over, a wallet waiting for the line ahead of a refresh; the queue and the pending silent edits are dropped once pushes
are off. A wallet found moves every chain whose opening went out without the line up one `rev`, so an order still open
shows the line at its next edit; a closed order or a static root gets one silent edit, which shares the round's 5
closing edits and reads the book as a closing edit does, without an `order_quotes` row. A row that lands while the
opening is being sent hands the chain back without a lookup; a row older than 24 hours is shown and refreshed without an
edit, unless it gave no record line. A failed lookup is not retried. No row means no line, never 「未知」.
`reread.ts` (2026-12-03, S15) rereads orders by wallet. The feed carries taker fills at or above the fetch floor only,
so each new order (not a buy chain's `exit` orders) is read again from `/v2/trades` with `getWalletTrades`, for its
first fill to its last fill plus `gapSec`: once when it is written (`fire`) and once when it is due to close (`close`),
each a pair of requests, `taker_only=false` first and then the taker-only default. Taker rows under the floor, inside
the alert price band, join the order as `source = 'reread'` fills (`appendRereadFills` in `store.ts`: totals, average
and price range grow; first and last times, anchors and `alerts` do not); rows in the first answer and not the second
are the wallet's own maker fills, stored with `counted = 0` and shown as 「另有挂单成交 $X，未计入」 (`makerFillsText`, which
also lets a one-fill root be edited). `OrderRereads` keeps the queue in memory and one `order_rereads` row per reread
(the claim, its status `running`, `ok`, `error`, `timeout` or `dropped`, and what it added). The engine writes answers
at the start of a round and again before closing, holds an order due to close until its close reread is back (45
seconds at most, `mayClose`; closes by the push switch or a close-out do not wait), judges a chain that gained fills
for an add, and at the end of the round starts at most 6, close rereads first, never more than 6 in flight.
`rereadOnFire` switches it (on by default since the pull-request probe passed); off, nothing is requested and the
queue is dropped. A saved config holds every key at the default of when it was saved, so `normalizeOrderEngineConfig`
reads `rereadOnFire` only when `rereadSet` says the admin API set it. The shadow coverage replays counted fills only,
and the capture lag feed fills only.
`opening.ts` (2026-12-03, S16) decides what the outlets that cannot follow a chain are told. A Discord route with a
delay gets one card per order, after the order closes: `discordEvents.ts` lists the `final` events of live orders as
cards (`order:<root>:final:<seq>`, `routes: "delayed"`), due at the later of the trigger time plus the delay and the
close (`discordDueAt`), while the live events (`routes: "live"`) go to undelayed routes only. A chain's opening order
(`chainOpening`: the root, or for a small-only chain whose first event was held, the first order with an anchor fill)
gets the opening card; a later buy order gets a card only when it had an `add` event, in the add style with the chain
total (the plus measured from the chain's previous card, which a route with a minimum may not have had); sell orders and
orders before the opening get none. The route's minimum is compared with the chain total the
card shows. Cards render from `loadOrderChainView(db, root, { throughSeq })`, the chain as of that order, so a card
sent 30 minutes late shows the order's final numbers, with a price block (`discordPriceBlock`): the lag line and, when
the last fill is more than 60 seconds old and the market is open, a book read through the Discord loop's own
`OrderQuoteReader`, kept as a `delayed` row in `order_quotes` (one per order: the first route to send its card). With no reads left in the round the job waits, at most 5
minutes past due, then goes with the lag line only. Cards are never registered in `order_messages`, edited or sent as
replies. `order_delayed_since` in `discord_state`, set by the first Discord cycle of this version, splits by chain: a
chain whose root fired before it stays on the old path to its end (its events go to every route, no cards), so a deploy
sends no burst of old cards and a chain running across the deploy is neither repeated nor cut short. Personal rules and the inbox never see cards. X
(`xBroadcast.ts`) posts a chain once: large and smart rows recorded in push rounds wait until their chain's opening
order closes; then that order's rows make one post with the chain total through it and its average price (the
ledger row on the lowest alert id, the others `skipped` once the post has an outcome), and rows of later orders are
skipped. Quota, the same-market dedup and the 30-minute window are unchanged. `xSettled` takes the entry price of such
a post from the same average (`chainPostPriceCents`). Rows recorded with pushes off go out per fill as before.
Small-only orders (S17, 2026-12-03) are the ones no single fill triggered: every fill under the alert threshold, the
total over it. `smallOnlyPush` in `order_engine` (off by default; the 合单引擎 card flips it after a confirmation that
quotes gate A's third criterion, `gateThreeReading` in `gapStats.ts`) decides whether they are pushed. Off, they are
stored and their first event is held, so the chain opens only when an anchor fill joins; on, they go through the
normal order pipeline as `large`, headed 🧩 with 「每笔都低于 $10,000」 ending the status line, and an anchor fill
joining mid-order turns the message back to 💰 or 🐳 on the next edit. They have no `alerts` row, so their record is
kept apart: `closeOrderRow` writes an `order_outcomes` row for a root order still small-only when it closes (the
attribution is fixed at that moment), and `outcomes.ts` settles them on the outcome backfill loop the way
`accumOutcomes.ts` settles split-buy crossings (gamma metadata from the local cache, at most 200 markets a round,
won against the order's average price, buy and sell each in its own direction); its first run adds the small-only
roots closed before this version. `smallOnlyRecord.ts` is the 全小单战绩 card (`/api/admin/small-only-record`,
zero upstream, read only): orders, settled, hit rate and the hits the market expected at the average price, for all
of them and for the pushed ones; under 30 decided orders it says 「样本不足」. The record stays out of the per-fill
and per-order records, `/record` and the record line in pushes.

### C. Smart-money pool and discovery

`smartWallets.ts` · `admission.ts` · `admissionGate.ts` · `discovery.ts` · `earlyWinner.ts` ·
`discoveryView.ts` · `walletTags.ts` · `bigWinners.ts` · `winnerBacktrack.ts` · `winnerLeads.ts`

`smart_wallets` has exactly one entrance. Each UTC day the pool is seeded from the official leaderboard
plus six category boards; three discovery channels write _candidates_ to `wallet_candidates` (firehose
emergence — echo / splitter / insider; early winners found by sweeping settled markets for wallets that
bought early and cheap; category-board specialists). Candidates then face
`evaluateAdmission`: recurrence across ≥3 distinct markets in a 30-day window, plus a track-record check
(win rate ≥0.55 with ≥10 settled, or ROI ≥0.05 with ≥5 settled, and positive net P&L). A wallet with
≥1000 markets traded is classified as a market maker and rejected — its flow is inventory, not an opinion.

Since 2026-12-04 (P23 of the split-order plan, S25) each firehose round, after `recordEvidence`, judges the splitter
and insider channels a second time on the same window, by order (`compareSplitterByOrder`, `compareInsiderByOrder`,
grouped with `sessionize()` under the order engine's rule): splitter by order needs at least 3 orders each under
$10,000 and the same net-buy floor, insider by order one order totalling at least $5,000 at an average price of 50–90¢,
and neither half checks wallet age. Every (wallet, channel, market) that passes at least one way is upserted into
`discovery_order_compare` (flags only rise, counts and averages follow a strictly newer observation, rows whose last
buy is older than 30 days go in the same transaction). The step has its own try/catch and nothing in evidence or
admission reads the table, so `wallet_candidates` is what it was; `/api/admin/discovery-compare` serves the 发现通道
card under 合单校准.

`bigWinners.ts` backs the big-winners view on `/discovery` and is deliberately **not** an entrance. It reads
Data API v2 `/v2/biggest-winners` (the largest single-position wins settled in the last day or week, overall,
esports or combos) and the same period's profit board through `leaderboard.ts`, and joins each wallet with
the local reading: manual whitelist, pool, 30-day candidate, market maker. It never writes
`wallet_candidates` and never calls `evaluateAdmission`, because a single big win is mostly luck. The route
`/api/discovery/winners` caches each of the six views (two periods × three categories) site-wide for ten
minutes. Every request carries a `_cb` cache-buster, and rows that settled outside the window are dropped and
counted: a probe once got a stale week board, and which layer held it (Polymarket's edge or the probe tool's
own cache) is not settled.

`winnerBacktrack.ts` looks back at each big-winner row from local records only, with no upstream call: before
the market settled, did this site have an alert for that wallet on the winning side of that market (a large or
smart-money fill alert, or a cohort alert listing it), a consensus alert listing it, or the winning side of that
market in `smart_positions_daily`? The winning side comes from the gamma settlement cached in `market_meta`
(closed, not disputed, exactly one outcome price ≈1); the alert, consensus and holdings-validation loops all
ask gamma about the markets they touched, so a market with records is usually settled locally within an hour
or two. A row is `flagged` (with the earliest record, how long before settlement and the price then),
`missed`, or `unconfirmed` (there are records but the settlement has not been read yet, so the side is
unknown; it is judged on a later request). Alerts are found by market through `idx_alerts_market`, an
expression index on the payload's lower-cased `conditionId` (`ALERT_MARKET_EXPR` in `db.ts`, guarded by
`json_valid`); without it, a `LIKE` scan of 200,000 alerts took 0.4 s per wallet. Times are the alert's
storage time or the day's last snapshot, so a lead can only be understated.

`winnerLeads.ts` logs every big winner that is not in the pool (not tracked or a candidate, known market
makers excluded) into `winner_leads` the first time a winners snapshot shows it, and once a day, after seeding
and admission, records when a lead first appears in `smart_wallets`. The summary on `/discovery` and in
`/api/big-winners` says how many leads at least 30 days old joined the pool on their own within 30 days —
the number the "big winners into the candidate funnel" decision waits on. It still writes nothing to
`wallet_candidates`. Leads are logged only when someone fetches a new snapshot (no extra upstream calls), so
they are a sample, not a census.

### D. Consensus, disagreement, and market-flow analysis

`consensus.ts` · `disagreement.ts` · `marketSignals.ts` · `netPosition.ts` · `accumulate.ts` · `accumAlerts.ts` ·
`marketBrief.ts` · `marketCard.ts` · `marketHolders.ts` · `marketReplay.ts` · `replayOverlay.ts` ·
`marketCombos.ts` · `smartPositions.ts` · `positionsBoard.ts` · `walletTimeline.ts` · `walletCompare.ts` ·
`holdingsRules.ts` · `holdingsSettlement.ts` · `settlementAlign.ts` · `comboFills.ts` · `comboRules.ts` ·
`comboRecord.ts` · `walletCombos.ts` · `oiSnapshot.ts` · `oiRules.ts` · `oiTrend.ts` · `oiHistory.ts` · `cycleMetrics.ts` ·
`seriesSchema.ts` · `marketSnapshot.ts` · `seriesRollup.ts` · `seriesGlobal.ts` · `seriesOi.ts` ·
`flowBuckets.ts` · `settleWipeout.ts` · `seriesStatus.ts` · `marketsBoard.ts` · `overview.ts` ·
`overviewRules.ts` · `whaleFeed.ts` · `siteSearch.ts` · `searchRules.ts` · `siteFilterRules.ts` · `boardLists.ts` ·
`calendarRules.ts` · `calendarBoard.ts` · `categoryRules.ts` · `categoryBoard.ts` · `categoryMultiples.ts` ·
`heatmapRules.ts` · `heatmap.ts` ·
`yieldRules.ts` · `negRiskSums.ts` · `tailBooks.ts` · `yieldSweep.ts` · `yieldBoard.ts` · `eventsBoard.ts` ·
`officialBoards.ts` · `whalesBoard.ts` · `whaleFlowRules.ts` · `whaleFlow.ts` · `oiBoard.ts` · `flowRules.ts` ·
`flowBoard.ts` · `wipeoutRules.ts` · `wipeoutBoard.ts` · `volumeHistoryRules.ts` · `volumeHistory.ts` ·
`dataApiRules.ts` · `dataApi.ts` · `dataRoute.ts` · `kalshi.ts` · `kalshiPairing.ts` · `kalshiSweep.ts` ·
`compareRules.ts` · `compareBoard.ts` · `mmInventory.ts`

One deep trade window feeds three detectors. Consensus is _N_ whitelisted wallets net-buying the same
outcome; disagreement is smart money on both sides, quality-weighted by pool score;
`marketSignals.excludeContestedFromConsensus` keeps the two mutually exclusive at the market level, so a
contested market can never render as two independent consensus signals.
`netPosition.ts` defines net exposure by cost basis rather than raw `buyUsd − sellUsd` cash flow, which
was the fix that eliminated phantom "net buys". `marketCard.ts` is shared verbatim between
`/api/market/[conditionId]` and the Telegram bot's card reply, so the two surfaces cannot drift.
`marketHolders.ts` is the stock view beside that flow view: Data API v2's official holder list (top 100 per
side, with P&L) and open interest, loaded on click from the market card through
`/api/market/[conditionId]/holders`. It drops the neg-risk adapter's No-token burn address, which the
upstream lists as a zero-cost holder. Each side also carries its price from the same snapshot (the median of
value ÷ shares across the list), which the internal route returns and the contract view leaves out. The market
card draws that list as a cost distribution (step G8, 2026-11-11): `app/market/[conditionId]/costDistribution.ts`
buckets each side's shares by average entry (0.1¢ to 2¢ wide, at most 50 buckets), splits them at the price into
above and under water, and answers "what if the price got to this bucket" in the browser, with no new request.
`mmInventory.ts` (2026-12-11, W19) reads the same holder list once an hour for the 50 largest markets by 24-hour
volume (fresh in `market_latest`, not short-window; 25 a pass every ten minutes, two in flight, a market at most
twice an hour, a pass gives up after four failures) and stores one `mm_inventory` row per market and hour: how
many shares the recognised market makers among the top 100 on each side hold, where a market maker is a wallet
whose `wallet_stats.markets_traded` reached `MARKET_MAKER_MIN_MARKETS` (1,000), so wallets this site never
profiled are not counted and the figure is a lower bound. A market with none still gets a row. Net is outcome-0
shares minus outcome-1 shares (a Yes and a No together are $1), valued at the long side's price; under $1,000 it
reads as flat. The market card shows the latest reading of the last three hours against the hour a day earlier
(`/api/market/[conditionId]/mm-skew`, a page endpoint); `/manage → 阈值重推 → 持仓信号验证` looks back 30 days
(`/api/admin/mm-lead`): per market and UTC day the first hour with at least $5,000 net and a price between 3¢ and
97¢, and whether the price 24 hours later moved toward the market makers' side, against it, or stayed within
0.5¢, with a market-clustered interval. The loop reports on the series card, keeps rows 90 days and never
heartbeats. Display and research only.
`marketReplay.ts` builds the market card's click-to-load replay (`/api/market/[conditionId]/replay`). The
default view is the last seven days from `priceHistoryV2.ts` with every large fill on the market as a ring
(`fetchMarketWindow` at the site's large-trade floor, taker side) under this site's alert dots; the other
outcome's fills and alerts are drawn at 1 − p. The All view is the CLOB curve from four hours before the first
alert, and is the only view for a market that closed more than seven days ago. Both are display only.
`replayOverlay.ts` (2026-11-06) adds three strips under that chart, on its time axis with a scale each (never a
second y-axis on the price chart): the split track from `market_tilt_history` (the follow engine's snapshot of
every contested market each five-minute cycle over the six-hour, $2,000-floor consensus window, kept seven days
for the C2 detector), drawn as the curve side's share of the quality-weighted smart net buying (the lead side's
`tilt_pct`, or 1 − it when the curve side is the minority; non-binary markets and rows whose outcome names match
neither side are skipped, and two rows more than 15 minutes apart break the line); the pool's daily holdings per
side from `smart_positions_daily`; and `market_oi`. Holdings and open interest carry the reading just before the
window, so their step lines start at the left edge. The strips ride on the internal replay response as
`overlay`, which is null when the read fails and leaves the curve alone; the contract projection
`toMarketReplay` does not carry it. No upstream calls.
`resolutions.ts` reads Data API v2's UMA resolution lifecycle (posed, proposed, challenged, disputed,
resolved) one market per request — two-id lists were rejected live — with a per-market cache tiered by
phase. It is display only: settlement everywhere still keys off gamma's `closed` flag. The market card
shows it on click through `/api/market/[conditionId]/resolution`.
`smartPositions.ts` is the stock view of the pool itself, where consensus is the flow view. Once an hour it
reads every pool wallet's open positions (Data API v2 `/v2/positions`, one request per wallet, the 200 largest
by value) into `smart_positions` and aggregates them per market and side for `/holdings`, through
`/api/holdings`, which reads only that table. Market makers are left out, a wallet counts on a side from
$1,000, a wallet on both sides counts only where it holds at least twice the other side, and ranking caps
each wallet at $100,000. Those numbers live in `holdingsRules.ts`, which imports nothing, so the client page
prints the same values the server counts with. It is display only. Each snapshot also rewrites the day's rows
in `smart_positions_daily`, which exists so a later decision on publishing holdings as a signal has history to
validate against.
`holdingsMap.ts` (2026-11-13, charting item V24) turns that aggregate into the position map at the top of `/holdings`:
by category, one tile per market side with the side's value, cost, unrealized P&L and wallet count, grouped by the
event's `event_category` (no row is other), the 120 largest; by wallet, the 12 wallets holding the most with their 10
largest positions and the whole wallet's totals. It is the whole snapshot, not the page's filters, and is kept once
per aggregate (the same array `loadHoldingsAggregate` hands back until the snapshot changes), so the categories are
read once per snapshot. `/api/holdings` carries it as `map` (site only, not in the contract). Display only.
`positionsBoard.ts` (2026-11-11, G21) reads the same snapshot without summing it, for the By position view of
`/holdings` (`/api/holdings/positions`, site only, not in the contract): one row per wallet, market and side,
from the same 3-hour row window as the board, so a wallet missed this round keeps its last rows and each such
row says which snapshot it came from. A position is listed from one of four floors ($1k, the board's head-count
threshold, to $100k) on the larger of cost and value; it carries the wallet's value on the other side of the
market, and a pair within 2× is marked a hedge by `isHedge`, the rule the board uses to count neither side.
Rows are sorted by that amount once per snapshot (memoised like the board's aggregate), so each floor is a
prefix; a response carries at most 5,000 rows plus the floor's total, with markets and wallets listed once and
referenced by index. Average price, P&L, holding time, category, watchlist and search are worked out in the page.
Display only.
Since 2026-12-11 (W6) snapshot rows also keep `/v2/positions`' `event_title` and `group_item_title`, so the board,
By position and Longshots tables show a market inside a multi-outcome event as its option's short name with the
event below (the full question on hover). `cheapPositions.ts` feeds the Longshots view (`/api/holdings/cheap`, site
only, same response shape as By position): every 3 hours it asks each pool wallet for its open positions sorted by
average price, lowest first (`sort_by=AVG_PRICE`, at least 10,000 shares), stops at the first row above 5¢ (three
pages at most, else the wallet counts as truncated) and keeps positions at 5¢ or less that cost at least $500 in
`smart_cheap_positions`, replacing each wallet's rows when it is read. The hourly snapshot cannot stand in for it:
it keeps only each wallet's 200 largest positions by value, and cheap positions are small. Rows of a wallet missed
in a pass are carried for up to 7 hours and purged after 24. Display only.
`positionMoves.ts` turns consecutive snapshots into a feed of moves for the Moves view of `/holdings`
(`/api/holdings/moves`, and `/api/holdings-moves` in the contract). Before a wallet's rows are replaced,
its new read is compared with the previous one and each open, add, trim or exit of at least $1,000 goes into
`smart_position_moves` (kept 30 days); `smart_positions_wallets` records when each wallet's stored rows were
read and whether that read was the whole book. The hard part is a position that is missing: a failed fetch
is not compared; only a whole book (no next page) can produce an exit; a position the upstream marks as
settled or redeemable is not an exit, and the remaining exit candidates are checked against gamma's `closed`
flag (closed is a settlement; unknown is held back for the round); an empty read of a wallet that had three
or more positions is held for one round, and a round in which half the eligible wallets (at least five) read
empty is held entirely; and a change whose last activity predates the previous read by more than 15 minutes
means the two reads disagree, so it is not recorded. When a position reappears that way, the previous round
missed it and the exit recorded then is withdrawn. Wallets new to the pool are stored without a comparison.
An exit can only be withdrawn by the wallet's next compared read, so that read sets its `confirmed_at`; one
whose wallet leaves the pool or whose rows are purged after a day is confirmed then. Personal rules push an
exit only once it is confirmed. It is display only, like the board.
`walletTimeline.ts` (2026-11-06) reads the same table by wallet for the dossier's position timeline (the newest
60 moves of the last 30 days, grouped by snapshot), with the wallet's `smart_positions_wallets` row for when its
book was last read and whether that read was whole. A wallet with neither gets no block; one that has left the
pool keeps its moves until they age out. No upstream calls.
`walletCompare.ts` (2026-12-11, W16) backs `/wallet/compare?w=<2–3 addresses>` (`/api/wallet-compare`, a page endpoint
outside the contract; the dossier's 「对比」 button opens it with that wallet filled in). It lines up the wallets' live
positions by market (same `fetchCurrentHoldings` read as the dossier, 60-second cache) and lists markets at least two
of them hold, as same side, opposite, or hedged when one wallet holds both outcomes; puts their 30-day three-level
records side by side (`loadWalletRecordLayers`); and, from the wallets' large and smart BUY alerts of the last 90 days
(LIKE probe on the payload above `idx_alerts_created_at`, then an exact `proxyWallet` check), takes each wallet's
earliest buy per market and says who bought first and by how long, with buys in the same second counted as
together. It is "who bought big first": fills under the alert floors are not seen. The endpoint shares the dossier's
`wallet-profile` budget at one dossier per wallet; when that is spent it reads no upstream and returns positions as
null and the stats from cache.
`orders/walletOrders.ts` (2026-12-04, P18 of the split-order plan) reads the order engine's tables by wallet for the
dossier's entries block: the wallet's `order_chains` whose root fired in the last 90 days (the wallet prefix of
`idx_order_chains_key`), newest first, at most 100, each with its orders (`idx_orders_root`), its `add` events (how many,
and which order each went out on), the outcome it flipped to and a settlement price from the alert outcomes of its anchored fills (the alerts'
`(type, dedup_key)` index) or from `order_outcomes`. The wallet's large and smart rows in the same window that never
reached `order_fills` are read the way the dossier's alert history reads them (the `created_at` index and a `LIKE`
probe on the payload, at most 2,000, then an exact wallet match) and grouped with `sessionize()` as lower bounds. The
summary is computed from the listed rows. No upstream calls and nothing written; `/api/wallet/[address]` turns a
failed read into `orders: null`.
`orders/object.ts` (2026-12-04, P19 of the split-order plan, api-access §25) turns `order_events` rows into the
order object every outside path sends: the signal bus's `order` type and the webhooks that carry it, the live stream's
`order` kind and `events[]` of `/api/orders/{id}` all call `orderObjects()` on the same rows, so one event is the same
object field for field everywhere, keyed by `order:<rootId>:<event>:<seq>`. Since P19 each event's payload records the
chain's and the order's figures at that moment (`chain`, `order`, and an add's `tierUsd`); the object reads those and
the order's identity only, never today's totals, so an event written before then has `null` where it recorded nothing.
`orders/api.ts` reads `orders` joined to `order_chains` for the two state lookups: `/api/orders` walks
`idx_orders_fired` newest first with a `firedAt.id` keyset cursor and the chain's same-side total as the floor (a
closed-state filter must not use `idx_orders_state`, which is nearly the whole table); `/api/orders/{id}` adds the
order's fills while its first fill is inside the 90 days `order_fills` keeps (at most 1,000), the chain's events, and
its `order_quotes` (by `idx_order_quotes_root`) with the event each was read for. `orders/apiRules.ts` parses their
parameters and holds their limits. Zero upstream and nothing written.
`orders/personal.ts` (2026-12-04, P20 of the split-order plan, S22) is what a personal rule does with large trades by
order. The 30-second notification cycle lists the Discord channel's events with `fillStream`: the per-fill large rows
inside push ranges come back tagged `fill` (the channel skips them) and the order events tagged `order`, so a rule's
`matchOn` picks one stream, and rules saved before (by fill) receive what they did before whether pushes are on or off.
Before the enqueue transaction it reads the prices it needs: for a buy that a max-chase rule otherwise matches, this
chain's `order_quotes` within 60 seconds, else one CLOB `/book` read through the cycle's own `OrderQuoteReader` (8 a
round, 30-second reuse, 1.5 seconds; the worker keeps one across rounds), kept per event key for 10 minutes.
`noticePersonalizer` then writes each user's notice: full the first time the user meets a chain (no `order:<rootId>`
key of that chain yet), one short line after; on a delayed tier one notice keyed `order:<rootId>` whose `render_due`
keeps it out of the inbox and delivery until `renderDueOrderNotices` renders it as the chain then stands, or deletes it
when max chase blocks every matching rule. The tags and trade facts are stripped before `event_json` is written.
`holdingsValidation.ts` is the validation that archive was kept for: evidence for deciding whether the board
becomes a signal.
Each market side's first day in `smart_positions_daily` (completed UTC days only) is one event, entered at
that day's last snapshot at the last CLOB price at or before it (up to 6 hours back, never after; otherwise the
snapshot's own price). Sides already in the archive on its first day are counted but not used, and a side is
judged only once, so the 180-day rolling delete cannot make an old side appear again. An hourly loop asks gamma
for each market's token, taker fee rate and settlement and reads the price history once the 1-, 3- and 7-day
marks are due, into `holdings_signal_events`. The report in `/manage` (`/api/admin/holdings-validation`, zero
upstream) scores each event as the mark or settlement minus the entry minus taker fees (the sale is charged at
the marks, not at settlement), leaves out events whose fee rate is unknown, and clusters errors by market.
Only the hold-to-settlement 95% interval is read; the marks are supporting evidence, Bonferroni-corrected
together, and nothing is read below 30 markets. It changes no published number.
`consensusRetention.ts` checks each `/consensus` row against the same snapshot: how many of the group's
wallets still hold the side. The trade window only sees fills at the page's $2,000 floor, so a wallet that
sells in smaller pieces, merges or moves its shares out still reads as a member. A wallet holds if its
snapshot has at least $1,000 of the side (the board's head count), and has exited if a whole-book read taken
at least 15 minutes after its buy no longer has the side or has less. A buy newer than the wallet's read is
not snapshotted yet; no read, a read more than three hours old, a held-back empty read, or a partial book
without the side is unknown. Neither counts as an exit. Settled markets, whose positions leave the snapshot
while they wait to be redeemed, are not judged, and nothing is while the snapshot is more than three hours
old. `/api/consensus` reads it with primary-key lookups on `smart_positions` and `smart_positions_wallets`,
with no upstream call. It is display only.
`holdingsSettlement.ts` takes the settlement radar from the site's own signals to the markets the pool holds
most: the board's first 50 markets in its default order. Every 10 minutes the engine picks which of them to ask
`resolutions.ts` about (one market per request, through the cache the radar and the market card share). A
proposal in its challenge window, a challenge, a UMA vote, an unknown state, a market never checked, and a market
past its end time with no proposal yet (or one the local gamma cache reports closed or under UMA review) are
checked every round; a market not yet due, or one the upstream has no record of, is checked again after an hour;
a resolved market is not asked again. At most 30 markets are checked a round, the fastest-changing first, and
the rest wait for the next round. Each market's latest state goes into `settlement_watch`, which `/holdings` and
`/api/holdings-board` read with no upstream call. A change of phase, proposed outcome or re-proposal goes into
`settlement_changes` (kept 90 days); a market seen for the first time is logged only once it is past pending.
The board marks only challenge windows, challenges, UMA votes and on-chain resolution, and its 结算中 filter
keeps the first three. It is display only, like the radar: settlement still keys off gamma's `closed` flag, and
a proposal is not a result.
`comboFills.ts` collects the combo fills the alert path skips (`isUnlabeledTrade`: no single outcome to settle
against) for `/combos`. A combo row on `/v2/trades` has `outcome_index` 999, an empty outcome, a `0x03…`
condition id and the legs' titles joined by " AND ". Once a minute the engine reads the feed at a $1,000 cash
floor from the newest page back to the last fill it saw (at most four pages; running out of pages records a
gap) into `combo_fills`, with the fill's trade time and when the feed delivered it (`seen_at`). Legs can only be read per wallet, so each new combo is looked up through the wallet
that traded it, buyers first: `/v2/positions/combos` gives the wallet's side (all legs win, or not all) and
`/v2/activity/combos` the legs' real market ids. A combo has only those two sides, so one known position id
fixes the side of every fill. `combos` and `combo_legs` hold the result; an unsettled combo is looked up again
every three hours once an open leg is past its end time. `/api/combos` reads only these tables. The leg
product (leg prices multiplied when first read) is shown only on all-win buys read within 30 minutes of the
fill, and only as a reference, because legs from the same game are correlated. The page's thresholds live
in `comboRules.ts`, which imports nothing. Display only.
`comboRecord.ts` checks those prices against settled combos (the page's 结算战绩 card and `record` on
`/api/combo-radar`). Each combo counts once, using only its all-win buys at their share-weighted price, and is
grouped by leg count (2 / 3 / 4 / 5+) and by event (same game, different games, partly same). Because one losing
leg settles a combo at once while a win waits for the last leg, a combo enters only two days after its last leg
ends, won or lost; one whose last leg ends after its first fill plus the 14-day refresh window is left out,
since a loss there would be seen and a win might not. Combos decided on the same UTC day often share games, so
the Wilson range uses the number of such days as its sample size (`clusteredInterval`), and under 30 days every
verdict reads 样本不足. The leg product is compared on the subset whose legs were read within 30 minutes of a fill,
against that subset's own range. Fees are not counted. It reads the 90 days of local tables, memoised per
database head and hour, and is display only.
`marketCombos.ts` (2026-11-06) is the market card's section 08 (`/api/market/[conditionId]/combos`, read when the
card opens): the combos in those tables with a leg on this market, matched by the leg's real condition id, or by
the market slug for legs that came only from the positions API (`idx_combo_legs_condition`, `idx_combo_legs_slug`).
Each combo is one row with that leg's outcome and status, the other legs, and its collected buys split into the
all-win and not-all-win sides by `comboPick`. The per-outcome summary counts all-win buys only: a not-all-win buy
says nothing about which way this market goes. Display only.
`walletCombos.ts` (2026-11-06) reads the same tables by wallet for the dossier (`idx_combo_fills_wallet`): one
row per combo and side the wallet took, with the legs, its collected buys and sells, and the result for that
side (a not-all-win buy wins when the all-win side loses). It reads at most the wallet's newest 1,000 fills and
lists the 30 combos with the latest fills. Like the radar it sees only fills of $1,000 or more, so it is not all
of a wallet's combos; the total on the holdings card is. Display only.
`oiSnapshot.ts` adds open interest to `/pulse` (tab 06). The other pulse boards read trades only, which cannot
say whether money stayed in a market. Once a UTC day, after `market_daily` has the previous day (waiting at
most until 03:00 UTC, and skipping the day if no pass has started by 06:00, so the read time does not drift),
it reads `/v2/oi` for every market with a `market_daily` row in the three days before, largest first, up to
4,000. That is one request per market: the route has no history, and a list of ids answers with the
site-wide `GLOBAL` row. Failed reads are retried on up to two more passes. `market_oi` keeps one reading per
market per UTC day for 35 days. The board pairs the newest two consecutive days and divides the change by that
day's `market_daily` volume (fills ≥ $2,000, the basis of the other boards), so the ratio can pass 100%. On a
binary market open interest is the number of complete sets and does not move with price; on a neg-risk market
converted Noes drop out, so it does. Neg-risk markets (gamma's `negRisk`, read once per market through
`gamma.fetchNegRiskFlags`, kept out of the permanently cached `MarketMeta`, and carried forward) and markets
whose flag is still unknown are counted, not ranked. When the day's `market_daily` is missing, the board
leaves volume, ratio and reading blank rather than reading the change by its direction. The thresholds live in
`oiRules.ts`, which imports nothing. `/api/pulse` gains an additive `oi` key that reads only this table and
degrades to null on failure. Display only.
Since 2026-11-13 (charting item V15) the conviction index in `convictionIndex.ts` also returns `site`: the same
four components and weights with every category's `market_daily` rows pooled into one bucket per day, over the
newest 90 days with a daily aggregate (the categories keep their 30), a volume baseline of the site's own prior
14 days and 0.5 while it has fewer than 3, and `null` when the newest day's site total is under $10,000. It is an
additive field of `/api/pulse` in the contract; the page draws it as a gauge and a 90-day line above the boards.
`oiHistory.ts` reads the same table back over time for the market card's open-interest section (04, fetched when
the card opens through `/api/market/[conditionId]/oi`, and `/api/oi-history/{cid}` in the contract): one market's readings
over the last 30 days, the day-by-day changes beside that day's `market_daily` volume and prices, and summaries
over 7, 14 and 30 days. The window ends at the site's newest snapshot, not the market's own, so a market that
dropped out of the snapshot set shows its last days as empty. `market_daily` keeps only the first and last fill
≥ $2,000 of the day's busiest outcome, which can change from day to day, so prices are folded onto one side
(the first cached outcome name, else the latest day's busiest) as 1 − p; a name that matches neither cached
outcome gets no price. The summaries come from `oiTrend.ts`, which is pure and also gives each row of the
`/pulse` board a 7-day trend: change from first to last reading (open interest is a stock, so a missing day
does not break it), up, down and flat days (a change below both 1% and $10,000 is flat, so a $10,000 riser on
the board is always up), the streak ending on the last day, and the largest day's share of the moves in the net
direction, which tells one big day from money that kept coming. Day-by-day changes need two consecutive
readings. Neg-risk markets are drawn but get no reading. Display only.
`eventView.ts` builds the event page (`/event/[slug]` through `/api/event/[slug]`, and `/api/event-card/{slug}` in
the contract): every sub-market of one gamma event side by side. One `/events/keyset` lookup by slug, cached in
the process for 60 seconds (misses included), gives the sub-markets with their Yes-book midpoint, bid and ask,
and the event-level volume and open interest; placeholder outcomes with no conditionId are counted, not listed.
Neg-risk events get the sum of the open sub-markets' midpoints, plus the executable sums at the ask and at the
bid, because a midpoint sum off 100% is mostly the spread. The 24-hour large-fill flow is the scanner's window cut
to the event's sub-markets: the window moved from the `/api/scan` route into `scanWindow.ts`, so both share one
20-second cache and the event page adds no upstream request while the scanner's default tier is warm. Flow is
summed per sub-market and outcome, and per wallet across the event (cash flow: a buy of either outcome is a buy);
split buys under $10,000 stay on `/accumulation`. Holdings (the holdings board's aggregate), the engine's
open-interest snapshots and this site's alerts (through `idx_alerts_market`) come from local tables. When the
window fails the rest of the page still loads, with a fixed note where the flow would be; the upstream error goes
to the log only. `/v2/live-volume` is not used: it repeats gamma's all-time volume per market. Display only.
`eventTrend.ts` (2026-11-13, charting item V9) is the read layer of the outcome trend at the top of the event page
(`/api/event/[slug]/trend`, page-only, not in the contract): the last 168 hours of each open sub-market's first-outcome
price, one hourly close per hour. A sub-market the snapshot loop has stored reads the closes of `series_market_1h`
(rows with `n > 0`) up to `series_rolled_hour` and, after it, the last 5-minute snapshot of each hour. The others,
highest current price first (gamma's order), get one upstream `/v2/prices-history` read each, at most 8
(`EVENT_TREND_UPSTREAM`), through `priceHistoryV2.fetchHourlySeries` (one request with `bucket_seconds=3600`, rows
aligned to the hour) and a 10-minute per-token cache; a failed read is counted and left out. Lines are the first 10
open sub-markets, the rest counted as folded. A neg-risk event with two or more open sub-markets gets the sum per hour
over the sub-markets that have readings; an hour where one of them has no reading within the last three hours is left
out, and the sum is not drawn at all when the sub-markets without readings add up to more than 1% at current prices.
The event row is `fetchGammaEvent`'s 60-second cache; the route keeps one packed response per event for 5 minutes (128
at most), cacheable for 5 minutes, behind a per-visitor limiter (`event-trend`, 60 / 240 a minute, cost 2) because a
cold read is up to one gamma and eight upstream requests. About 29 KB (5 KB gzipped) for six outcomes. Display only.

`marketSnapshot.ts` (2026-11-10) starts the market-data series: this site's own history of readings gamma only
serves for now. Every 5 minutes, 20 seconds past the mark, it reads the 1,000 open markets with the most 24-hour
volume from `/markets/keyset` (`order=volume24hr`, 10 pages of 100, about 6.4 KB a row). No `closed` parameter is
sent: the route answers open markets by default, and a row that says `closed` is dropped. It keeps two things.
`market_latest` is one wide row per market with what the row carries (both outcome prices, bid, ask, spread, the
1-hour, 24-hour and 7-day price changes, 24-hour, weekly, monthly and all-time volume, liquidity, the event's open
interest, end time, neg-risk, fee schedule, UMA status); a market that has not been in the top 1,000 for a day is
dropped, so the table stays at a couple of thousand rows. Since 2026-11-11 it also keeps both outcomes' CLOB token ids
(`token0`, `token1`, from `clobTokenIds` when it lists exactly two) and five `book_*` columns that only the
endgame-yield loop writes (`tailBooks.ts`); the snapshot's upsert never touches them, so a book reading survives the
rounds between two reads. The columns are added to an older file in place when `seriesSchema.ts` opens it. `series_market_5m` is the history: one row per market per
round with the first outcome's price, the spread, liquidity and **cumulative** volume (`volumeNum`), kept 14 days.
The series tables (`seriesSchema.ts`) are laid out differently from the rest of the database, because they take
close to 300,000 rows a day in the same process and the same file as everything else. Markets are integer ids from
a dictionary (`series_market`), prices and spreads are integers in ten-thousandths, amounts are whole dollars, and
the tables are `WITHOUT ROWID` with no secondary index: clustered `(ts, market_id)` for the 5-minute rows, so a
round appends at the tail and pruning deletes from the head, and `(market_id, ts)` for the hourly and daily bars,
which are read one market at a time. Measured, a 5-minute row is 25 bytes and a bar 37, against 200 to 500 for the
usual layout. A reading the upstream did not give is NULL, never 0. Markets that expire within 2 hours (the
5-minute, 15-minute and hourly up/down series: a 5m/15m slug, or an `eventStartTime` at most 2 hours before the end
with no `gameStartTime`) go into `market_latest` only. Two to three thousand of them open every day, each alive
for minutes, and a dictionary row costs about 300 bytes. A round writes 250 markets per transaction and hands the
event loop back in between. A round whose walk stopped early (an upstream error, or 150 seconds spent) stores the
pages it read and goes into `series_sweep` as incomplete, with the error. After each round up to 40 events with no
cached category are asked from gamma, best rank first; the short-window markets are categorized once per series.
`seriesRollup.ts` rolls each finished hour of 5-minute rows into `series_market_1h` (open, high, low and close of
the first outcome's price, the last cumulative volume, liquidity and spread, and how many readings the hour had),
at most 6 hours a pass, and recomputes the touched markets' daily bars in `series_market_1d` from the hourly ones.
Volume stays cumulative in the bars: an hour's or a day's volume is the difference between two adjacent bars, and
a gap (the market left the top 1,000, or the engine was down) is unknown, not 0. The bars' `oi` column is left for
the hourly open-interest loop; the snapshot never writes it. On the hour, and only when a complete round landed
within 15 minutes after it, the same pass stores per-category totals of the snapshot in `series_cat_1h` (markets,
events, 24-hour volume, liquidity, and event open interest counted once per event). It also prunes: 5-minute rows
older than 14 days and already rolled, one clock hour per pass from the head of the table; hourly bars older than
400 days, a slice of the dictionary per rolled hour so every market is visited within 48 hours; the round log
after 90 days. Daily bars, the category totals, the hourly site volume and the site-wide readings are kept.
Each rolled hour also leaves one row in `series_vol_1h` (2026-11-13): the site's volume in that hour, each market's
cumulative volume minus its previous hourly bar, summed over the markets read at both ends whose volume did not go
backwards (`markets`), next to how many markets had a reading at all (`listed`). A market without the previous bar
(new to the top 1,000, or the engine was down) cannot be counted, so the sum is below Polymarket's site-wide volume
and an hour with far fewer `markets` than `listed` is a lower bound; `markets` = 0 means unknown, not 0. The first
pass after the table appeared filled every hour the hourly bars already held, once (`series_vol_backfilled` in
`config`).
`seriesGlobal.ts` stores one row per 10 minutes in `series_global`: site-wide open interest (the `GLOBAL` row
`/v2/oi` answers when no market is named) and the PUSD total supply (`totalSupply()` on the collateral token
through the public Polygon RPCs, `pusdBalance.fetchPusdSupply`). The two readings are independent: one that failed
is NULL, and a later pass in the same 10 minutes fills only what is missing.
`seriesOi.ts` (2026-11-10) fills the bars' `oi` column. A market's own open interest is not in the gamma row (only
its event's is), so it is asked one market at a time from `/v2/oi?condition=`, once per clock hour, for the markets
ranked in the top 500 of the latest rounds that keep a history. The work is spread over the hour: a pass every 5
minutes, 150 seconds past the mark, asks the 60 best-ranked markets not read yet this hour, 3 at a time (meter
label `hourlyOi`, no retry in place), so 9 passes cover the set and 3 are left for the ones that failed. A market
is asked at most 3 times an hour, and a pass stops after 8 failures or 90 seconds. A reading goes to
`market_latest.oi` / `oi_at` and to the `oi` of the hour bar it was read in: the bar is inserted with `n = 0` when
the rollup has not written it yet, the rollup later fills the other columns without touching `oi`, and the day
bar takes the last `oi` of its hourly bars. An answer without the market's row writes nothing. Neg-risk markets
are stored like the others although their reading moves with price (`oiSnapshot.ts` says why);
`market_latest.neg_risk` is there for a page to mark them.
`flowBuckets.ts` (2026-11-10) keeps the hourly whale-flow buckets as one more consumer of the consensus loop's
6-hour window of fills of $2,000 or more, with no upstream of its own. `series_flow_1h` has one row per hour,
market and bucket: four whole-dollar amounts (buys and sells of the first outcome, buys and sells of the second)
and the number of fills. The window holds taker-side rows only (`taker_only`), so a buy or a sell is what the
aggressor of the fill did. Buckets 1 to 3 split every fill by size ($2,000 to $10,000, $10,000 to $50,000, $50,000
and up) and add up to the hour's total. Bucket 4 (fills by pool wallets that are not market makers, the rule
consensus votes by) and bucket 5 (fills by wallets whose first activity is at most 7 days older than the fill,
from the local `wallet_age` cache only, so a lower bound) are overlays and must not be added to the first three.
Markets are the snapshot dictionary's ids, with two reserved ones: 0 sums the markets that were never in the top
1,000 and -1 sums the short-window markets, so an hour's total is whole without growing the dictionary. Nothing is
incremental: each round recomputes every hour the window covers from its start that is not final yet, and
rewrites it in one transaction, so no fill is counted twice. The current hour is rewritten every round, and an
hour becomes final with one more recomputation 10 minutes past its end, for fills that reach the upstream late.
An hour whose start the window does not cover (the window ran out of depth, or the engine was down for long) is
not written, and a round whose window lost its whole buy side or sell side (`sideFailed` on
`getTradesWindowDeep`'s result) writes nothing: half an hour is not passed off as an hour, and a missing side is
not 0. "Now" is the moment the window fetch started, not the moment this consumer runs. After a start the engine
runs the buckets only once the snapshot loop has made its first attempt (the consensus loop's first round comes
40 seconds before it), so the hours that round would finalize are not all filed under 0 on an empty dictionary.
`series_flow_hour` records per hour how far it was read, the fills, the dollars and the time of the last
recomputation. Since 2026-11-11 it also keeps four site-wide lines per hour, written by the same recomputation: the
fills and dollars of the hour's fills of at least $10,000, $50,000, $100,000 and $1,000,000 (`FLOW_HOUR_LINES`), so
a reader that wants the size split of the whole site reads one row an hour instead of every market's buckets. The
eight columns are added to an older file in place when `seriesSchema.ts` opens it, and in the same transaction the
$10,000 and $50,000 lines of the hours already stored are filled in from buckets 2 and 3 of `series_flow_1h` (the
same fills; an hour with no row in those buckets had none). The $100,000 and $1,000,000 lines stay NULL for those
hours, since nothing split there before; a reader treats a NULL line as not split, never as 0. An hour that is
already final is not recomputed, so after an upgrade the two upper lines start with the first hour the new code
recomputes (the hour in progress, or the one before it during the first 10 minutes of an hour). For the money-flow
page (step ⑧, the same day) each row also keeps the taker-buy dollars of the $2,000, $10,000 and $50,000 lines (`buy`,
`buy_10k`, `buy_50k`; the sells are the line's dollars minus its buys, not stored) and the site-wide fills, dollars
and buys of the smart-money and fresh-wallet overlays, buckets 4 and 5 (`smart_fills`, `smart_usd`, `smart_buy`,
`fresh_*` likewise), so the page's 30 days of hourly bars read one row an hour instead of every market's buckets.
These nine columns are added to an older file in place too, and the hours already stored get them in one pass over
`series_flow_1h`: the same fills, summed from rows rounded one by one, so a total can be a dollar or two off `usd`.
`series_flow_1h` is
clustered `(ts, market_id, bucket)` with no secondary index (a market's history is
one primary-key seek per hour), 22 to 28 bytes a row measured (fewer when most of the four amounts are 0), kept
400 days and pruned from the head, one day per round that finalizes an hour.
`settleWipeout.ts` (2026-11-10) keeps the settlement wipe-out record, the nearest thing a prediction market has
to a liquidation: when a market settles, what the losing side paid for its shares is gone. Every 10 minutes it
lists the markets gamma closed most recently
(`/markets/keyset?closed=true&order=closedTime&ascending=false&volume_num_min=100000`, the list early-winner
discovery already reads; meter label `wipeoutList`), from the cursor in `config.wipeout_cursor` and 2 hours
further back, because a market can enter the list some time after its `closedTime`. For each one not recorded
yet it asks `/v2/holders?condition=…&include_pnl=true&limit=100` once (label `wipeoutHolders`, 2 at a time, no
retry in place, at most 30 markets a pass, oldest first). It reads after the settlement on purpose. The plan had
holder snapshots taken before each settlement; a probe on 2026-11-10 showed that the upstream keeps listing a
resolved market's losing side with its entry cost (price and value 0) for weeks, since a loser has nothing to
redeem, and that gamma's `endDate` can be months away from the real settlement. One read afterwards gets exactly
the wallets that held to the end, with no guess at which market is about to settle. A market is recorded when it
has $100,000 or more of all-time volume, exactly one outcome settled at 1 and the other at 0 (prices that are only
near 1 and 0 are not a settlement), is not in a UMA dispute and is not a short-window market. `settle_wipeout`
gets one row per market: its own title, slug, event and outcome names (a settled market need not be in the
snapshot dictionary; `market_id` is filled when it is), which outcome lost, and over the losing side's listed
holders their number, their shares, their known entry cost, and how many holders and shares that cost covers.
`settle_wipeout_loser` keeps the 10 wallets with the most cost wiped, each flagged when it was also listed on the
winning side at that moment. A reader has to know four things. The list is the upstream's top 100 by shares, so
`capped = 1` means there were more holders and every figure is a lower bound. Cost is `entry_cost_usdc`, before
fees, and a holder without one (shares received by transfer, split or neg-risk conversion) counts in holders and
shares but not in cost. A wallet that held both sides and has redeemed had both balances burned and is no longer
listed, and the both-sides flag is a lower bound because the winning side drains as it redeems. `holders` NULL
means the list could not be read, not that nobody lost. The NegRiskAdapter's burn address is left out of a
neg-risk market's No side. Nothing is retried in place. A market the upstream did not answer for (timeout, 5xx,
429) waits for the next pass and holds the cursor, and a pass stops after 6 such failures. A market whose answer
cannot be used (no group at all, groups that contradict gamma's token order, a 4xx) is written as a row without
a list after 4 asks. A losing side still listed at more than half its shares in value (a surprise result the
holders endpoint has not marked to 0 yet, or sides the wrong way round) is not recorded and is asked again each
pass; that and an unanswered market get 36 asks (6 hours) before they too become a row without a list, so one
market cannot hold the cursor for ever. The record knows its own extent: `config.wipeout_since` is the
settlement time it starts from (the first pass reaches back 24 hours) and `config.wipeout_gaps` lists the
stretches the closed list could no longer reach after a long stop (a pass reads at most 10 pages of 100), which a
page that sums by day must mark as incomplete (`readWipeoutCoverage`). A market's row is kept; the wallet rows
are kept 400 days and pruned from the head, a day per pass. If the upstream stopped serving a resolved market's
losing side the loop would not fail, it would record zero holders, so the canary's `holders-resolved` probe runs
the same fetch and summary on markets settled in the last 12 hours, and the card warns when 10 or more markets
read in the last 24 hours all had nobody on the losing side.
`seriesStatus.ts` reads all of it back for the 行情快照 card on the `/manage` health tab (`/api/admin/series`, admin
token, zero upstream): the last round and whether it was complete, the share of complete rounds over the last 24
and 72 hours (only slots that are over count, and a slot with no row counts as missed), the last site-wide
reading, the loops' own upstream calls and 429s, how many of the top-500 markets have an open-interest reading
this hour and had one the hour before, the last final hour of the flow buckets and how many of the last 24 hours
that should be final were read whole, what the settlement wipe-out record took in over the last 24 hours with
where it starts and any stretch it could not list, the last pass of the endgame-yield loop (sets and books
read), and the first gate of the plan, 3 days of recording with at
least 99% of the rounds complete. The card warns when no complete round has landed for 20 minutes, when the
site-wide row is more than 40 minutes old, when no market has had an open-interest reading for 90 minutes although
the snapshot is running, when the flow buckets have not been recomputed for 30 minutes, when the wipe-out record
has not completed a pass for 40 minutes, when every market it read in the last 24 hours (10 or more) had an
empty losing side, and when the endgame-yield loop has not completed a pass for 40 minutes.
`marketsBoard.ts` (2026-11-10) is the first public reader of these tables and the read layer the market-data pages
share: `/markets` now, the dashboard, rankings and category pages of the plan after it. It returns every market of the
newest snapshot round (`market_latest`, at most 1,000) with this site's own readings beside gamma's: the hourly open
interest and its change against the bar 1, 4 and 24 hours back (no reading newer than 2.5 hours means none, never an
old one passed off as current); the net and gross of the large fills over the last 24 whole hours, summed from buckets
1 to 3 of `series_flow_1h` over the hours `series_flow_hour` marks as read in full, with how many hours each market's
number covers (since 2026-11-11 the caller picks the span, 1, 4, 24 or 168 whole hours, and the floor, $2,000, $10,000
or $50,000, which leaves out bucket 1 or buckets 1 and 2; the board returns the span and floor it used and how many of
those hours were read in full, and the page writes its header and coverage line from those, not from its own filter);
the pool's holdings on each side from the newest holdings snapshot, the whole column withheld once that snapshot is
over 3 hours old; and a 7-day sparkline of one hourly close every 4 hours, ending at the current price, with a gap
where no bar exists. Gamma gives price changes over 1 hour, 24 hours and 7 days; the changes over 5 minutes, 30
minutes and 4 hours are this site's own subtraction of two snapshot rounds (`series_market_5m`): the newest complete
round minus the round that long before, exactly for 5 and 30 minutes, within 10 minutes either way for 4 hours. A
reference round that was not taken makes the whole column `null`, and `priceRefs` says which round each window used. A
reading the site does not have is `null`. The whole board is built in about 70 ms from local tables (one pass over the
snapshot, the flow buckets and the holdings; per market, three primary-key reads for the open-interest bars and one
range scan of its hourly bars for the sparkline) and makes no upstream request. `/api/markets` serves it from a
30-second promise cache that holds the serialized and gzipped bytes (`packedJson.ts`), so a visitor's refresh costs
neither an upstream call nor a rebuild. It also says when the table is stale (newest row over 20 minutes old) and when
the last round was incomplete, and the page prints both. The page itself (`app/markets/`) filters, groups by event and
totals in the browser from that one response (`marketsView.ts`, pure and tested), keeps its filters and sort in the
URL, and keeps the watchlist in the visitor's `localStorage` only (`app/watchlist.ts`): no account, no server state.
The shared table component and its phone layout are described in DESIGN.md.
`overview.ts` (2026-11-10) is the read layer of the home page, which became a dashboard that day. One call returns
everything on the page except the feed. The site-wide strip: global open interest against the reading nearest 24 hours
back, the 24-hour volume of the markets in the newest round against the same total taken at the whole hour 24 hours
back, the large fills of the last 24 whole hours that were read in full, the pool's adds and cuts over 24 hours, how
many markets rose, fell and stayed flat, and how many end or start within 24 hours. Then the ten largest price moves
over 5 minutes, 30 minutes, 1 hour, 4 hours, 24 hours and 7 days; the volume-surge list (24-hour volume over the 7-day
daily average, ranked only above 1×, from $10,000 of 24-hour volume, and not for a market whose 7-day volume is 95% or
more of its lifetime volume, which is a new listing whose ratio would be inflated); the market count, volume and open
interest of each category; the eight largest events that end or kick off in the next 24 hours, with how many markets
sit in a UMA challenge window or are disputed; and the first 50 rows of the board with their sparklines, which the
heat map draws from as well. The 5 and 30-minute moves are this site's own subtraction of two snapshot rounds
(`series_market_5m`), and "the newest round" is the newest one with a `series_sweep` row, so a round still being
written is never read. A 1-hour or 24-hour mover also says whether the site read a large fill in that market over the
stretch; the answer is withheld when the fill reading is more than 10 minutes behind the snapshot, and for 24 hours
when under 20 of them were read in full. A comparison whose reference reading is missing is `null`, never a number
borrowed from another moment. The lists are ranked by `boardLists.ts` from the board's rows. Since 2026-11-11 a call
can be narrowed to one category (the lists, the calendar and the table preview; the site-wide strip and the category
totals stay whole) and given the span and floor of the preview's net flow. The build reuses `marketsBoard.ts` and
takes about 45 ms on a full table. `/api/overview` caches in two layers so that a category does not multiply the heavy
step: the database read (`readOverviewSource`) per span and floor, at most 12 of them, and the ranked, serialized and
gzipped answer (`overviewFromSource`, a few milliseconds) per span, floor and category, keyed by the time of the read
it came from. Both live 30 seconds, so the database is read at most a dozen times a minute whatever the parameters.
The constants the page needs too (windows, row counts, the flat band) live in `overviewRules.ts`, which imports
nothing, so the browser bundle does not pull in the database layer.
Since 2026-11-13 (charting item V7) two kinds of small trend ride along. Every mover gets `path`: the closes of its
last 24 whole hours from `series_market_1h` plus the current price, as ×10,000 integers. `overviewFromSource` reads
them only for the markets the lists show, one primary-key range per market, and keeps them on the cached read so
another category or another window does not read them again. Lists ranked in the browser for "watchlist only" carry
no `path`, since the watchlist never reaches the server. Every category row gets `week`: its 24-hour volume taken
from `series_cat_1h` on the board's sparkline grid (the last whole hour in each 4-hour slot over 7 days, subcategories
summed) plus the current round's figure. Both change only when the hour turns or a reading lands, so the ETag still
holds between polls. They add about 3 KB to the gzipped answer.
`kpiTrend.ts` (2026-11-13) reads the small 24-hour trends under five of the strip's figures into the same answer
(`trend`), each counted the way its figure is: the 10-minute site-wide open interest from `series_global`, the
per-category 24-hour volume captured at each clock hour from `series_cat_1h` summed, the hourly large-fill totals from
`series_flow_hour` (an hour whose `through` stops short of its end is a lower bound), the pool's moves of $1,000 or
more netted per hour over the same 24 hours as the figure (so the hours add up to it), and the markets ending or
starting in each hour ahead from the same rows the calendar counts. A slot or hour with no reading is `null`. It is
site-wide like the strip, so a category call carries the same series.
`siteTrend.ts` (2026-11-13) reads the dashboard's site-wide trend chart, its own route `/api/site-trend` (no
parameters, site-wide, 60-second cache, 304 between readings): up to 31 days of clock hours ending with the running
one and starting no earlier than the first of the three readings, so hours before the site began recording are not
sent. Open interest is the 10-minute and hourly-close series `/oi` draws (`readOiGlobal`). Volume is `series_vol_1h`;
the running hour, not rolled yet, is computed on read from the newest complete snapshot round in it minus the
previous hour's bars. That hour, and any hour where fewer than 80% of the markets with a reading were counted, are
lower bounds. Large-trade buys and sells are the $2,000 line of `series_flow_hour` (sell = `usd` − `buy`); an hour
whose `through` stops short of its end is a lower bound, and a row from before `buy` was split is treated as unread.
The browser cuts the hours into 24 or 168 one-hour slots or 30 days of the visitor's time zone, and works out per
slot which hours were read, which fell before recording began and which were partial (`app/home/siteTrendView.ts`,
pure and tested).
`whaleFeed.ts` (2026-11-10) merges six things the site already records into one time-ordered list, the dashboard's
feed: large fills and consensus rows from `alerts` (a consensus that grew is recorded again, so only the newest row
per market and side is kept), the pool's position changes from `smart_position_moves` (an exit only once the next
comparison has confirmed it), `combo_fills`, `accum_alerts` and `big_win_sightings`. Each kind keeps its own meaning
of time and amount, written in the file header. The feed filters by kind, by one of three amount floors ($2,000,
$10,000 and $50,000, the filter bar's minimum size; it offered $1,000, $10,000, $50,000 and $100,000 until 2026-11-11,
with $10,000 as the default) and by category, looks back 1, 4 or 24 hours or 7 days, and returns at most 60 rows, or
240 with `wide=1`, with a flag when older ones were left out. A category is known only for markets in the latest
snapshot, so a row on any other market, and every combo, is left out once a category is picked. Large trades are the
fills the engine recorded at its alert threshold (`LARGE_THRESHOLDS`, $10,000 by default), so a floor under that
threshold adds other kinds of action, not smaller fills, and the panel says so. Every row is already public on another
page. `/api/whale-feed` takes only the listed kinds, floors, windows and `wide=1` (anything else is a 400, not a
silent default) and caches each combination for 15 seconds, at most 64 of them, as packed bytes with a weak ETag
(`packedJson.ts`).
Since 2026-12-04 (P16 of the split-order plan) `view=order` on `/api/whale-feed` and `/api/scan` shows large trades
as orders, one row per wallet, outcome and direction run of fills (`lib/orders/feedOrders.ts`, rules in
`feedViewRules.ts`). The feed reads every large and smart row in the window, under the floor too (at most 20,000), and
matches each to its order through `order_fills.dedup_key`, taking the order's own total, average, fill count and span
(sub-floor and reread fills in, maker fills out); rows the engine never recorded are grouped on the spot with
`sessionize()` and the engine's gap and span, and flagged as lower bounds. The scanner groups its window per request
the same way from the same 20-second window cache and counts only fills at or above its floor. Both compare the
minimum amount with the total and write nothing; the feed's 15-second cache keys on the view, and without `view`
both answer exactly as before.
`siteSearch.ts` (2026-11-10) is the read layer of the top-bar search. `buildSearchIndex` reads the latest round of
`market_latest` (the 1,000 markets of the 5-minute snapshot), groups those markets by event, and lists the wallets
a search by the start of an address may name: the pool (`smart_wallets`, by score), then the candidates with
evidence in the last 30 days. `searchIndex` is a pure function over that index. Every word of the query has to
appear in a market's title, its event's title or one of the two slugs; a `0x` word of four or more digits may be
the start of a conditionId instead. The conditionId is not searched as text: it is 64 hex digits, and words such
as "fed" or "ace" turn up inside it by chance. That one rule is `marketMatchesTokens` in `searchRules.ts`, and the
filter box of `/markets` uses it too, so the panel's "see all N" row lands on N rows. Markets that are not
short-window rank first, then titles that hold the whole query as a phrase, then 24-hour volume. A search returns
at most 4 events (an event is listed only when the table holds two or more of its markets), 8 markets with the
total that matched, and 5 wallets. `/api/search` keeps one index in process for 30 seconds and answers each
keystroke from memory in about 5 ms: no database read per request and no upstream request, and the wallet list
never leaves the server except as the few addresses that matched.
`searchRules.ts` imports nothing and is shared with the browser. Besides the limits it holds
`classifySearchInput`, which decides, without any request, what a pasted string is: a wallet address, a
conditionId, a Polymarket event link, a link to this site, a Polymarket link to a single market (which carries only
a slug and needs one upstream lookup), a profile link that carries only a username, or search words. The page a
recognized string opens is always rebuilt from the recognized pieces, and an id that came back from an API is
validated again before it goes into a path. Pasted text is never used as an address.
`siteFilterRules.ts` (2026-11-11) holds every rule of the site-wide filter bar of the market-data pages (`/` and
`/markets`): category, window (1h, 4h, 24h, 7d), minimum size ($2,000, $10,000, $50,000, the three lines of
`flowBuckets.ts`) and watchlist only. It imports nothing, so the pages and the routes read the same choices, defaults
and parsers. Category and watchlist decide which markets are listed; the window decides how far back a change or a sum
looks; the minimum size is the per-fill floor of net flow and the floor of the feed. Readings that have one column per
period keep their own period, and site-wide figures do not follow the bar. The state is written to the URL (`cat`,
`win`, `min`, `watch`) and to `localStorage` (`ww.filter`, in `app/filters/siteFilterStore.ts`), and a page adopts it
once when it mounts: a URL with none of the page's filter parameters takes the remembered state, a URL with any of
them sets all of them, and `cat=all` is an explicit reset. The watchlist is applied in the browser only: no request
carries its market ids, so under it the dashboard fetches the whole board from `/api/markets` and ranks its lists
itself. A route that takes these parameters answers 400 to a window or floor it does not know; an unknown category is
an empty list, not an error.
`boardLists.ts` (2026-11-11) ranks the dashboard's lists from the board's rows: the movers of each window, the
volume-surge list, the next 24 hours and the table preview, for a scope of a category and an optional watchlist. It is
pure and imports only types and constants, so the server uses it for `/api/overview` and the browser uses the same
function under watchlist only. The lists rank the markets `/markets` shows by default (not short-window, $1,000 or
more of 24-hour volume); the calendar takes every market that is not short-window. It also counts markets per category
for the filter bar's dropdown, so the dashboard and `/markets` show the same count.
`calendarBoard.ts` (2026-11-11) is the read layer of `/calendar`, the settlement and game calendar (G25 of the plan).
It reads the board (`marketsBoard.ts`, without sparklines) and `settlement_watch`, makes no upstream request, and
returns three lists over the markets of the newest round that are not short-window. The first is every market that ends
or starts within the next 8 days, a day more than the page shows, so the seventh day in any time zone is whole: a game
at its start time (gamma's `gameStartTime`), any other market at its stated end time. The second is every market in a
UMA challenge window, challenged or at a UMA vote. Its stage comes from `settlement_watch` (the engine's 10-minute
check of `/v2/resolutions`, which tracks only the top of the holdings board and carries the proposal and upstream's
expected time) when that row was checked within the last 30 minutes, and otherwise from gamma's `umaResolutionStatus`
in the snapshot, which tells only "proposed" from "disputed"; the page shows gamma's "disputed" as challenged, since
gamma cannot tell a wait for a second proposal from a vote. A market the check has seen resolved is left out whatever
gamma says. The third, `wave` (charting item V13), is one small entry per market (time, event, category, market and
event open interest) over the next 31 days under the same time rule, for the settlement wave above the tables; the
page groups it per event and visitor day like the table and stacks it by category. Days, grouping by event, the
leading outcome and the sorting are done in the browser
(`app/calendar/calendarView.ts`, pure and tested), because a day is the visitor's own; the server deals in UTC seconds
only. `/api/calendar` takes no parameters, since the page applies category and watchlist only itself and no request
carries the watchlist, and serves one 30-second packed response whose ETag leaves out the time it was built, so an
unchanged calendar answers 304. `calendarRules.ts` holds what the page and the reader share and imports nothing.
All of it is display and research data: nothing here writes `alerts` or reaches `/record`, the score, the signal
bus or a push.
`categoryBoard.ts` (2026-11-11) is the read layer of `/category` and `/category/[slug]`, the category boards (G23 of
the plan). One pass over local tables builds the table of every category and the detail of each: market, event and
subcategory counts and 24-hour volume from the newest round (`readSweepRows` of `overview.ts`, every market including
short-window ones), event open interest counted once per event, both against the `series_cat_1h` hour 24 hours before
the round (not read when the round is partial); breadth, the top market and large fills from the board
(`marketsBoard.ts` at its default 24 hours and $2,000, buys and sells summed: net flow points at each market's own
first outcome, so it is never added across markets); the pool's holdings from `loadHoldingsAggregate`, by the
`event_category` of each position's event, when the snapshot is under 3 hours old; and the `settle_wipeout` rows of
the last 7 days joined to `event_category`, with the record's coverage (`readWipeoutCoverage`). A category belongs to
an event, so adding events over subcategories cannot count one twice. A market whose event has no `event_category`
row counts in no category; a row with no category is 其他. `categoryRules.ts` holds the address rules the page shares
(a slug is the name in lower case with dashes; when two names give one slug, the group without a category wins, then
the first name in order) and imports only `siteFilterRules.ts`. `/api/category` keeps one 30-second read for every
request and a packed response per slug (64 at most), so the table and a category page cost one database pass between
them; a `slug` that is empty or longer than 60 characters is a 400 and an unknown one returns `detail: null`. A
category page's movers, heat map, calendar and table preview come from `/api/overview?cat=` and its feed from
`/api/whale-feed?cat=`. Since 2026-11-13 each detail also carries the small 24-hour trends under three of its figures
(`readCategoryTrends` in `kpiTrend.ts`): the category's `series_cat_1h` volume and event open interest per clock hour
(subcategories summed), and its large fills per clock hour from `series_flow_1h` buckets 1 to 3 for the markets of the
current round, the same markets as the figure, so the whole hours add up to it; an hour the site did not read is
`null`, an hour read without a fill in the category is 0. Display and research data only, like the calendar.
`categoryMultiples.ts` (2026-11-13, charting item V14) adds `multiples` to the table's response only (not to a
category page): per category, the last 30 UTC days of `market_daily` volume from fills of $2k or more
(`readSiteVolume` with a 30-day window and `readCategoryVolumes` of `volumeHistory.ts`, the same counting as a
category page's volume history: a day without any aggregate is `null`, a category without fills that day is 0, a
day whose window did not cover it is partial) and the last 7 days of `series_cat_1h` event open interest per clock
hour up to the newest recorded one (subcategories summed; an hour with no row or no `oi` reading is `null`, a
category absent from a recorded hour is 0), both keyed like the table's rows (`filterCatKey`). It has its own
10-minute cache, since the daily aggregate grows once a day and the hourly totals once an hour, and the packed
response is keyed by both reads' times. Display data only.
`heatmap.ts` (2026-11-11) is the read layer of `/heatmap`, the market heat map and the category × time grid (G6 and
G7 of the plan). It reads local tables only and adds no table and no loop. The map is the board's default rows
(`marketsBoard.ts` without sparklines: not short-window, $1,000 or more of 24-hour volume), one tile per market with
its 24-hour volume, open interest (none for a neg-risk market, whose reading moves with its price), price changes over
the four windows and open-interest changes over three; for a category the response carries the top 150 by volume and
the top 150 by open interest, so the page switches the tile size without another request. The grid has two spans. Per
hour (the last 48 clock hours), volume is the difference in each market's cumulative volume between the first complete
`series_market_5m` round within 15 minutes after a clock hour and the one after the next, for markets in both rounds,
and large trades are buckets 1 to 3 of `series_flow_1h`, buys and sells summed, partial while `series_flow_hour.through`
has not reached the end of the hour. Per day (the last 30 UTC days, up to yesterday), volume is the difference of
`series_market_1d` bars, whole once the rollup has passed the day's last hour, and large trades are `market_daily`
(≥ $10k is the total less the $2k–10k bucket, ≥ $50k the whale bucket), a lower bound on a day whose window did not
reach midnight; short-window markets are recognized there by slug. A market belongs to the category of its event
through `series_market.event_slug` and `event_category`, as on `/category`, and one whose event has no row counts in
no category. The hourly large trades cover only markets in the dictionary while the daily ones also count small
markets that never entered the snapshot; the page says so. Hours and days that are over do not change, so the route
keeps a `HeatMemo` in the process: each finished hour's per-market figures (categories are looked up at read time,
so a late lookup reaches earlier hours too) and the daily grid, rebuilt when the day, the rollup or `market_daily`
moves on. A cold read of a 1,000-market snapshot with 30 days of bars takes about 200 ms and a warm one about 30 ms.
`/api/heatmap?cat=` serves one 30-second read and a packed response per category (64 at most); an unknown category is
`known: false`, not an error. The window and the minimum size are not parameters: tiles carry every window and the
grid every floor. Under watchlist only the page builds tiles from `/api/markets` with the same `tileOfRow`
(`heatmapRules.ts`, which imports only browser-safe rule modules). Display and research data only.
`yieldBoard.ts` (2026-11-11) is the read layer of `/yield`, endgame yield and set sums (G16 and G17 of the plan),
the prediction-market counterpart of a funding-rate table. Both tables come from local tables only. The endgame table
is computed at read time from the newest round of `market_latest` (rows seen within two rounds of the newest): a
market qualifies when its leading side shows 90¢ or more (the first outcome at `price` ≥ 0.9, the second when `price`
≤ 0.1), it is accepting orders, it is not short-window and it has an end time. The entry is the leading side's ask in
the snapshot (`ask`, or `1 − bid` when the second outcome leads); the fee is gamma's per-share taker fee, rate × p ×
(1 − p) (`feePerShare` in `yieldRules.ts`; null for any exponent but 1, the only one ever seen); the return is
(1 − entry − fee) ÷ (entry + fee) and the annualized rate is the return × 365 days ÷ the seconds to the stated end,
simple, and null once the end has passed. A market whose entry is missing, ≤ 0 or ≥ 1 is only counted
(`tailNoQuote`), and one whose return is not positive is left out. Resolution progress is the calendar's
(`settleOf` in `calendarBoard.ts`), with the proposal's outcome when `settlement_watch` has it, so the page can say
when a proposal names the other side. Ask depth comes from the `book_*` columns and is shown only when read within
30 minutes and for the side that leads now. The set-sums table reads the `neg_risk_sum` rows read within 30 minutes,
each event's category looked up in `event_category` at read time as on `/category`. A full set of Yes shares is worth
exactly $1 at resolution only when one of the listed outcomes wins, so an event that allows outcomes to be added later
(`negRiskAugmented`) is flagged. Buy all = $1 − ask sum, sell all = bid sum − $1, and the after-fee gap is the larger
of the two after each outcome's taker fee; the bid sum counts a missing bid as 0, so sell all is a lower bound, and
an ask sum with any ask missing is null. Only best prices are read, not the size behind them. The server sorts both
tables (annualized rate then return; after-fee gap with nulls last) and the page filters by time to end, category and
watchlist in the browser (`app/yield/yieldView.ts`). `/api/yield` takes no parameters and serves one 30-second packed
response; its ETag leaves out the build time, but seconds to the end and annualized rates move with every read, so a
304 is rare. Display and research data only: nothing here writes `alerts` or reaches `/record`, the score, the signal
bus or a push.
`eventsBoard.ts` (2026-11-11) is the read layer of `/events`, the events board (G24 of the plan): one row per event,
from local tables only. An event is listed when the newest round of `market_latest` (rows seen within two rounds of the
newest, short-window markets left out) holds at least one of its markets. Its 24-hour volume, open interest and
liquidity are gamma's figures for the whole event, which every snapshot row carries (`event_vol24`, `event_oi`,
`event_liq`, taken from the newest row); with no event figure the volume and the liquidity fall back to the sum of the
listed markets, but open interest does not, since a negative-risk market's own reading moves with its price. The
leader of a negative-risk event is the outcome with the highest displayed price: from the event's `neg_risk_sum` row
when one was read within 30 minutes (the group with the most outcomes when an event has more than one), and otherwise
from its listed markets only, flagged `partial`. Any other event's leader is the higher-priced side of its listed
market with the most 24-hour volume. The market count is the set's open outcomes when there is a set row (never less
than the listed markets) and the listed markets otherwise, so a quiet market outside the top 1,000 is not counted. The
set sum is passed through for the page to compute the after-fee gap with `sumEdges`, the same as `/yield`; a
non-negative-risk event never takes one. The earliest end among the listed markets is the event's end. Each row also
carries its markets' condition ids (watchlist only matches an event with any watched market, in the browser) and one
lower-cased string of the event title, its slug, the market titles and the leading outcome for the search box, which
uses the same token rule as `/markets`. `/api/events` takes no parameters and serves one 30-second packed response;
its ETag leaves out the build time and nothing else moves between snapshot rounds, so the page's 60-second polls get
304s. Display and research data only.

Holding rewards on `/yield` (2026-12-11, W5 of the next brainstorm): in markets with Holding Rewards, Polymarket
samples each position's value at the midpoint at a random moment every hour and pays a yearly rate on it, daily, with
no minimum (5% since 2026-12-09 00:00 UTC per the changelog, 3.25% before; `HOLDING_REWARD_RATE` and
`HOLDING_REWARD_RATE_SINCE` in `yieldRules.ts`). Which markets qualify comes from gamma's `holdingRewardsEnabled` on
each market row (seen by the PR canary of #206: true on the 18 events of Polymarket's help article, false on a control),
stored by the 5-minute snapshot in `market_latest.holding_rewards` (1, 0, or NULL when the row has no such field; a
later round overwrites it). The endgame rows carry `holdingRewards` and `reward` = rate × leading price ÷ (entry +
fee), shown beside the annualized rate with their sum. `readRewardRows` lists the accepting markets of the newest
round that have rewards on, by 24h volume, and `rewardSides` works out each side: buy at its ask, sell at its bid
(the second outcome at 1 − bid and 1 − ask), taker fees both ways, the reward rate on the entry and the days of
rewards a round trip takes to earn back (cost ÷ (rate × midpoint ÷ 365)). `rewardKnown` is false while no row of the
newest round carries the flag, so the page can tell "not read yet" from "none". The daily canary's top-list check warns
when fewer than half the rows carry the flag. Estimates from the published rules, not payouts; display only.

`officialBoards.ts` and `whalesBoard.ts` (2026-11-11) are the two halves of `/whales`, the whale ranking (G19 of the
plan). `officialBoards.ts` is the engine's half: every 10 minutes it reads Polymarket's own profit boards from
`/v2/leaderboard` (site-wide, ordered by P&L) for the day, the week, the month and all time, the first 100 rows of
each, one request a board with a cache-buster (meter label `officialBoards`), and replaces a board's rows in
`official_board` in one transaction, each row carrying the time it was read. A board that errors or comes back empty
keeps its previous rows. A row's P&L is the board's own figure: the marked change net of flows on day, week and month,
the realized ledger on all time; its volume is shares. The run is kept in `config` (`official_boards_run`).
`whalesBoard.ts` is the read layer, local tables only, in two parts. The pool view has one row per `smart_wallets`
wallet (an address stored twice in different case is kept once, the whitelist row first): the score from the pool,
and net P&L, win rate, ROI and the settled count from the wallet's `wallet_stats` reading when there is one, with
its time so the page can mark a reading older than 36 hours, and the pool's stored figures otherwise; the 7- and
30-day changes come from that reading only. Exposure is the current value of the wallet's open positions in the
hourly holdings snapshot (the same 3-hour row window as `loadLatestSnapshot`): $0 for a wallet the snapshot read and
found empty, unknown for one it never read (market makers are not read), and a lower bound when the read was not whole
(`smart_positions_wallets.complete`). The main category is the one holding the most of that value (by event, through
`event_category`, the same rule as `/category`), with its share of the whole value. The ranks list the official
boards the wallet is on. Each board view lists one stored board with what this site makes of each wallet
(`bigWinners.lookupWallets`: whitelist, pool, candidate or not tracked, its score, a market-maker flag), and pool and
whitelist wallets also get their exposure and main category; a board is stale when its rows are more than 40 minutes
old. Since 2026-11-13 (charting item V22) a board row also carries this site's win rate and settled count
(`winRate`, `settled`): the pool row's figures for a pool wallet, otherwise the wallet's `wallet_stats` reading when
the site has read it (a candidate, a dossier someone opened), else null; the wallet map on the page uses them for
its y-axis. Only real names are shown: an auto-generated one is dropped (`bigWinners.displayName`). `/api/whales` takes no
parameters and serves one 30-second packed response; its ETag leaves out the time of the read, so the page's 60-second
polls get 304s until a board, a stats reading or the holdings snapshot changes. Display and research data only:
nothing here writes candidates, touches admission or reaches the score, the signals or a push.

Since 2026-12-04 (P22 of the split-order plan, S24) `series_flow_hour` also keeps the hour's large trades by order,
thirteen `ord_*` columns written by the same recomputation and in the same `INSERT OR REPLACE` (the statement replaces
the whole row, so a column left out of it would be wiped to NULL). Each round groups the whole window once with
`sessionize()` under the order engine's rule (`orderRuleOf`: gap and longest span from its config), keyed by lower-case
wallet, asset and side, without reading the `orders` table, so orders that never triggered count too. An order is
filed whole under the hour of its first fill, also when later fills land in the next hour, so one hour's total can
differ between the two bases; `ord_n` and `ord_usd` count all orders, `ord_n_*` and `ord_usd_*` the orders whose
total reaches $10,000, $50,000, $100,000 and $1,000,000 (an order is the sum of its fills of $2,000 or more, the only
fills the window holds), and `ord_buy`, `ord_buy_10k` and `ord_buy_50k` their buys (sells are the line minus its buys,
as for fills). The hour becomes final 10 minutes past its end like the rest of the row, when every order it started
is closed (the longest span is 10 minutes by default). Fills before the window's start are not seen, so an order
starting within one longest span after `effectiveSinceSec` may have lost its head: hours starting before that point
get NULL order columns while the per-fill columns are written as usual. NULL means not split by order, never 0. An
older file gets the columns appended in place (NULL for every stored hour); the first round after the upgrade fills
them for the final hours its window covers fully and past that margin, with an `UPDATE` of the order columns only
(`updated_at` and the per-fill columns untouched, `WHERE ord_n IS NULL` so a second engine does not fill twice), which
reaches about five hours back; older hours stay NULL. The same catch-up heals an hour left NULL by a truncated window.
One limit is known: a continuous stream of one wallet's same-side fills, spaced within the gap for longer than the
window reaches back, is cut into orders from where the window starts, so its cut points can shift between rounds until
the hour is final. A replay (`lib/orders/fixtures/flowRun.ts`, 52 rounds) proves the per-fill columns byte-identical to
the code before. The readers pick the columns by `basis`: `whaleFlow.ts` adds `flow.order` (the rule, the first hour
split by order and the five-tier windows from the order lines, an unsplit hour under `before` or `missing` as for the
$100,000 and $1,000,000 lines) and `flowBoard.ts` adds `order` (the window's site-wide large trades by order on the
chosen line, and hourly and daily cells aligned to the per-fill ones), only when `/api/whales` or `/api/flow` is asked
with `basis=order` (`lib/flowBasisRules.ts`; anything but `fill` or `order` answers 400, and without the parameter the
responses are byte-identical). Everything else, the hours grid, the overlays, the category and market tables, stays
per fill. Display and research only.

`whaleFlow.ts` (2026-11-11) is the read layer of the two large-trade panels at the top of `/whales` (G22 and G9 of
the plan), and `whalesBoard.ts` hands its result on as `flow`. It reads at most 672 rows of `series_flow_hour` and no
other table: site-wide totals, every market included (the ones outside the dictionary and the short-window ones
too), the same source as the home page's 大单成交 24h. Both panels end at the newest hour read in full (`through` at
or past the hour's end), so they cover whole clock hours and the page says which; the reading is stale when that end
is more than 90 minutes old. The size split (G22) is computed for each window of the site filter (1, 4 and 24 hours,
7 days): five tiers, $2,000 to $10,000, $10,000 to $50,000, $50,000 to $100,000, $100,000 to $1,000,000 and
$1,000,000 and up, each the difference of two adjacent lines (a tier with no fill is $0, since a backfilled line can
be a dollar off the row's total). An hour not read in full, or not split, is left out and counted, under `before`
when it is older than the first split hour and `missing` otherwise, so the page can print lower bounds and say why.
The hours grid (G9) gets one dollar figure an hour over the 4 weeks for each minimum size of the site filter
($2,000, which is the row's own total, $10,000 and $50,000), null for an hour not read in full. The server does
not fold them into weekdays: the browser does, in the visitor's own time zone (`app/whales/whaleFlowView.ts`), as
the mean of the hours read in full per weekday and hour over 4 weeks, or the last 168 hours one by one, so a
daylight-saving week needs no special case. The constants live in `whaleFlowRules.ts`, which imports nothing, so
the page can use them without pulling the database code into the browser bundle.

`oiBoard.ts` (2026-11-11) is the read layer of `/oi`, the open-interest page (G10, G11 and G12 of the plan), local
tables only, in two parts. The site-wide part reads `series_global`, the site-wide open interest and PUSD supply the
engine stores every 10 minutes, each column on its own since either can be missing: its newest reading (stale after
40 minutes); its change over each window of the site filter (1, 4 and 24 hours, 7 days) against the reading nearest
that time within 30 minutes either way, and no change when there is none; and three aligned series for the charts,
the 144 ten-minute slots of the last 24 hours, the last reading of each clock hour for 30 days and the last reading of
each UTC day since recording began, with nothing sent for the slots before the first reading. The browser turns the
hourly closes into the visitor's own days for the 7- and 30-day views (`app/oi/oiView.ts`); "All" uses the UTC days
and appears once there are more than 30 days of readings; the charts open on 24 hours until there are 3 days. The
bucket step in those GROUP BY queries is written into the SQL as a checked integer, because better-sqlite3 binds a
JavaScript number as REAL and `(ts / ?) * ?` would divide in floating point and give every row a bucket of its own.
The market part lists the binary markets the hourly open-interest loop (`seriesOi.ts`, the 500 most traded) has read
within the last 2.5 hours, the same freshness as `/markets`, in snapshot rank order. Negative-risk markets are only
counted and summed: their readings move with the price, so a change would mix price and money. For each window a
market gets the `series_market_1h` reading from that many hours before the hour of its latest reading, and the volume
over the same span, the snapshot's cumulative volume (Polymarket's figure, every trade) at the reading minus at the
start, each from the nearest 5-minute slot within 10 minutes; a missing end, or a volume that went down, is null.
The first outcome's price change over the same span (`dp`, for the page's quadrant chart, charting item V12) comes
from the snapshot prices the same way, each end the nearest slot within 10 minutes that has a price.
`oiCatStack.ts` (charting item V17) adds the board's `cats`: the hourly `series_cat_1h` totals summed per category,
the open interest of the events behind the market snapshot, each event once. The four categories with the most at
the newest hour are layers, everything else (and no category) one more; the last 30 days hour by hour (an hour with
no row is null, a category missing from a recorded hour is 0) and every UTC day's last recorded hour since the
first, one index lookup per day rather than a scan. The newest hour's total goes out with the site-wide reading
nearest it within 30 minutes, so the page can say how much of the site the layers cover. About 36 KB (10 KB
gzipped) at 30 days; it changes once an hour, so the 60-second polls still get 304s in between.
Each market also carries a 24-hour path for the table's small trend (`oiPath`): the `series_market_1h` reading at
each of the 24 clock hours before the hour of its latest reading, then the latest reading, sent as basis points of
that latest reading because the trend only shows a shape; an hour with no reading is null and the hours before the
site first read the market are left out.
The browser reads each pair with the same `oiReading` lines as Market Pulse's daily board (new money, mixed, changing
hands, money out), adds them up by category and applies the category and watchlist filters. `/api/oi` takes no
parameters and serves one 30-second packed response; its ETag leaves out the time of the read, so the page's
60-second polls get 304s until a reading changes. Display and research data only.

`flowBoard.ts` (2026-11-11) is the read layer of `/flow`, the money-flow page (G14 and G15 of the plan), local tables
only: the hourly whale-flow buckets and the newest smart-money holdings snapshot. It takes the site filter's window
(1, 4 or 24 hours, 7 days) and minimum size ($2,000, $10,000 or $50,000; the route answers 400 to anything else)
and ends at the newest hour read in full, like `whaleFlow.ts`; the reading is stale when that end is more than 90
minutes old. The site-wide part reads `series_flow_hour` once, every hour since recording began (one row an hour,
under 10,000 for the 400 days kept), and sums three things from it: the window's taker buys, sells and fills for the large
trades of the chosen line and for the two overlays, which always count fills of $2,000 or more, with the window's
hours split into read, `before` (older than the first stored hour) and `missing` (not read in full), so the page
prints lower bounds; the last 30 days hour by hour (720 cells) for the chart; and every UTC day since recording
began, each with how many of its hours were read in full. The browser folds the hourly cells into the visitor's own
days for the 30-day view (`app/flow/flowView.ts`); a period with an hour not read in full, a part before recording
began, or not over yet is drawn lighter as a lower bound, and `cumulativeNet` adds the periods' buys minus sells
from the left for the running-total pane under the bars (a period with no reading is skipped and breaks the line).
The market part lists the newest snapshot round's markets
(short-window ones excepted, the 1,000 most traded), each with the buys and sells of both outcomes in the window
for the three layers from `series_flow_1h` (hours read in full only, buckets from the chosen line up, 4 and 5) and
its two sides in the holdings snapshot (`readBoardSmart`, shared with `/markets`; null when the snapshot is more than
3 hours old); a market with neither is left out. A market's fills from before its dictionary `first_seen` sit in the
outside-the-dictionary row (id 0) and cannot be told apart, so each row carries how many of the window's hours it
covers. What the list leaves out is summed into three groups, dictionary markets no longer in the round, id 0 and
the short-window markets (id -1), which close the category table to the site-wide total. Buy and sell are what the
taker did; buying the first outcome and selling the second count as flow toward the first. Category and the
watchlist are applied in the browser, and the watchlist is never sent. The 多空比 view's top-100 holders column is
the one upstream read on the page, on demand per row through the market card's holders route (two requests, its
2-minute cache and its limiter). `/api/flow` serves one 30-second packed response per window and minimum (12 at
most); its ETag leaves out the time of the read, so the page's 60-second polls get 304s between recomputations of
the buckets. Display and research data only: nothing here writes alerts or reaches the score, the signals or a push.

`lib/flowCatDaily.ts` adds the page's last panel, daily large-trade net buying by category, to the same response as
`cats`: `series_flow_1h` over the last 30 UTC days, buckets from the chosen minimum up to 3, whole hours only, summed
per day and market first and then joined to `series_market.event_slug` → `event_category` (no row, no category);
the 4 categories with the most buying and selling over those days get a layer each and everything else, including
ids 0 and −1, is the null layer, so the layers add up to the site at that size. Each day carries how many hours were
read; a day with none is null. The route caches it 10 minutes per minimum size and newest whole hour, apart from
the 30-second board cache, because it is the heaviest read on the page.

`wipeoutBoard.ts` (2026-11-11) is the read layer of `/wipeouts`, the settlement wipe-out page (G26 of the plan), the
nearest thing a prediction market has to an exchange's liquidations: it reads only the record `settleWipeout.ts`
keeps, no upstream. It takes the site filter's window (1, 4 or 24 hours, 7 days; the route answers 400 to anything
else) by settlement time and ends at the record's latest pass (`config.wipeout_run_at`, or the clock before the first
pass), so the figures do not move between two 10-minute passes and freeze, flagged stale after 40 minutes, when the
engine stops. For the window and the span of the same length before it, it sums the markets, the holders, shares
and entry cost of the losing side's top 100, and counts the markets whose list was never read (`holders` NULL:
unknown, not zero), whose list was full and where some holder has no known cost, with the record's extent
(`readWipeoutCoverage`: whether the span starts before `wipeout_since`, which unlisted gaps it touches); each of these
makes a total a lower bound, and the page says which. It lists the window's markets (5,000 at most, newest first,
flagged when cut), each with its event's category from `event_category` and its largest loser from
`settle_wipeout_loser`; the 20 largest single losses of the window across the site; the last 30 days hour by hour
(720 cells, one `GROUP BY closed_at / 3600`) and every UTC day since the first record for the chart. The cursor goes
to the page too: markets that settled after it may still be waiting for their holder list, so the newest periods are
drawn as lower bounds. Category sums, the category filter and the watchlist are applied in the browser
(`app/wipeouts/wipeoutView.ts`), and the watchlist is never sent. `/api/wipeouts` serves one 30-second packed
response per window (4 at most); its ETag leaves out the time of the read but keeps the stale flag, so the page's
60-second polls get 304s between passes and a fresh 200 when the record stops. Display and research data only:
nothing here writes alerts or reaches the score, the signals or a push.
`marketKline.ts` (2026-11-13, charting item V8; constants, types and reading rules in `marketKlineRules.ts`) is the
read layer of the replay section's candle view, which is the section's default view for a market the snapshot loop
has ever stored and loads with the card (`/api/market/[conditionId]/kline?interval=5m|1h|1d`, no upstream request).
Candles come from the market's own series: 5-minute candles are the snapshots themselves (open = the previous
snapshot's price, close = this one), hourly ones are `series_market_1h` and daily ones `series_market_1d` (UTC days).
The hours after `series_rolled_hour` are rolled on the fly from the 5-minute rows with the roll-up's own
`aggregateHour`, and a daily candle takes them in, so the last candle runs up to the newest snapshot. A candle's volume
is the cumulative volume minus the previous candle's (`null` when that one is missing). Large-trade flow is read per
hour from `series_flow_1h` buckets 1 to 3, split into flowing in (buying the first outcome, selling the second) and
out; each candle says how many hours it should have (from the market's first hour in the dictionary and the first
`series_flow_hour` row), how many were read and how many of those were whole, and a candle with no hour read has no
flow. 5-minute candles have none. Open interest is the hourly `oi` of the hour bars (top 500 only), one point per day
on daily candles. The response also carries what the replay draws (V8's second part): this site's alerts on the market
(`alerts` through `idx_alerts_market`, turned into markers by `marketReplay.alertToMarker`, the price mapped to the
first outcome) and accumulation tier crossings (`accum_alerts` through its `created_at` index, priced at `price_at`,
mapped the same way, none without a price), the newest 300 of both together with a `marksCapped` flag; UMA settlement
progress changes from `settlement_changes` (only markets the holdings board tracks, timed at the check that saw
them); and the replay overlay (`replayOverlay.loadReplayOverlay` over the same window, the split track trimmed to
time and share), `null` when it fails to read. The page draws the overlay's daily open interest when a market has no
hourly reading. The window ends at the snapshot the market was last stored in (`market_latest.seen_at`, or the
last hour bar once that row is gone), 144, 168 or 90 candles back, never before the market entered the dictionary.
A read is a few milliseconds (90 daily candles are about 2,200 point reads of the flow table); the route keeps a
packed response per interval and market for 60 seconds (256 at most) behind the market card's per-subject limiter
(60 / 600), cacheable for 60 seconds. With a week of split track, about 72 KB (13 KB gzipped) for 168 hourly
candles, 19 KB (4 KB) for 5-minute and 56 KB (12 KB) for daily. Display only.
Since 2026-12-04 (P17 of the split-order plan) the replay and the candle view take `markers=order`
(`markerModeRules.ts`; the market card asks for it by default, the endpoints still default to one marker per alert).
Large and smart alerts are then merged by order (`marketReplay.mergeOrderMarkers`): each row finds its order through
`order_fills.dedup_key` and the marker takes the order's total, average price, fill count, span and id; rows the engine
never recorded are grouped with `sessionize()` and the engine's gap and span, as a lower bound with a null `orderId`.
A marker sits at the first fill, and other kinds pass through with the three fields null. The readers fetch up to ten
times the marker cap of alert rows, merge, then cap at the same 200 and 300, so the capped flags cover both limits and
the replay's `earlierMarkers` counts merged markers. Without `markers` both answer as before; by order the internal
responses add `orderRule`, which the contract projection drops, so the public replay adds only `fills`,
`durationSec` and `orderId` per marker. The K-line cache keys on the mode.
`volumeHistory.ts` (2026-11-11) is the read layer of the volume history (G13 of the plan): one bar a UTC day of the
fills of $2,000 or more, for the site on `/pulse`, for a category on `/category/[slug]` and for one market in the
market card's section 09. It reads `market_daily` only, the deep-window roll-up `/pulse` is built on, which has no
retention rule (about 770 rows a day, kept since late August 2026), so the history is as long as the roll-up. The site
read is one `GROUP BY day` over the last 400 days up to the newest (`VOLUME_HISTORY_MAX_DAYS`): the total, the $2k–10k
(`small_usd`) and ≥ $50k (`whale_usd`) tiers with the $10k–50k tier as the rest, fills, markets, the 5- and 15-minute
up/down markets' part (`MARKET_DAILY_SHORT_SQL`, now shared with `heatmap.ts`) and whether the day was cut at the page
limit or its window started after midnight. Every day between the first and the last is listed: a day without rows is
`null`, unknown and not zero, because the aggregation only ever builds yesterday and a day missed while the engine was
down stays missing. Categories come from one more `GROUP BY day, category` joined to `event_category`, keyed by
`filterCatKey` (NULL and the empty string are 其他; a market whose event has no row is in no category, as on
`/category`); a category's day is 0 when the site has the day and the category had no fill, and inherits the site's
lower-bound flag. A market's history starts on its first row and reads its rows by primary key; a day it did not trade
is 0 with no wallets and no largest fill, and a day the site has no roll-up for is `null`. `volumeHistoryRules.ts` holds
the response shape and the tier lines (pinned to `SMALL_MIN_USD`, `SMALL_MAX_USD` and `WHALE_MIN_USD` by a test) and
imports nothing. `/api/volume` (`?cat=`; empty or over 60 characters is a 400, an unknown category is `category: null`
with no days) keeps one 10-minute read of the site and every category and a packed response per category (64 at
most); `/api/market/[conditionId]/volume` keeps the site read for 10 minutes and a packed response per market (256 at
most), with the market card's per-subject limiter (60 / 600, anonymous visitors half). Both are cacheable for 5
minutes, since the roll-up changes once a day. Display only.
`dataApi.ts` (2026-11-12, pure rules in `dataApiRules.ts`, response helpers in `dataRoute.ts`) is the read layer of
the data API, `/api/data/*` (G30 of the plan, api-access §23): the series the snapshot loop and the hourly loops have
been storing, served as history, plus the board and the whale rankings. Local tables only, five reads.
`readDataBoard` is `buildMarketsBoard` without sparklines, projected field by field into `DataMarketRow` (prices and
spreads back from the 1/10,000 integers, 4 digits) and kept 60 seconds by the route; `sliceDataBoard` applies the
category (case-insensitive; NULL and the empty string are `other`) and the limit. `readMarketHistory` reads one
market's `series_market_1d` or `series_market_1h` rows by primary key, and 5-minute rows with one point lookup a slot
(the table is clustered by `(ts, market_id)`), with one bar before the window: a bar's volume is its cumulative volume
minus the previous consecutive bar's, `null` when that bar is missing (a gap's volume cannot be put on one bar) and 0
when upstream revised the cumulative figure down. Hourly and daily bars carry the large-trade flow, one point lookup
an hour on `series_flow_1h` for buckets 1–3 (whale), 4 (smart) and 5 (fresh), counting only the hours
`series_flow_hour.through` covers completely and the hours from the market's `first_seen` hour on (before that its
fills sit in the out-of-dictionary totals). `readSiteHistory` buckets `series_global` (the last open-interest and PUSD
reading in each bar) and `series_flow_hour` (the five size lines, with no buy total on the $100k and $1m lines, and the
smart and fresh layers; a sum with a `null` hour in it is `null`, since those lines were split later).
`readCategoryHistory` sums `series_cat_1h` over subcategories, an hour at a time or each UTC day's last snapshot, and
hourly points need one category. `readDataWhales` projects `readWhalesBoard` with score bands, tag keys and ranks.
Every window ends at the last finished bar: market bars at the rolled hour plus one (`series_rolled_hour`), so a daily
bar waits for its day's last hour; 5-minute rows at the newest round in `series_sweep`, which is included; site and
category points at the last whole hour or UTC day before now. `recordedSince` is when the site started having the
reading (`series_first_hour`, the first 5-minute row, the first global, flow-hour or category row), so a caller can
tell a stretch nobody recorded from a quiet one. `dataApiRules.ts` holds the plans (free: daily bars, 7 days; paid:
hourly too, 90 days; dev: 5-minute rows too, up to what is kept, `DATA_KEEP_DAYS` being the prune rules' own
constants), the parameter parsing that answers 400 instead of falling back to a default, the 403 for an interval the
plan does not include and the windows; it imports nothing but those constants. Display and research data only: no
event ids, nothing reaches the score, the signals or a push.

`kalshiSweep.ts` and `compareBoard.ts` (2026-11-12) are the two halves of `/compare`, the cross-platform gaps (G18 of
the plan): the same question on Polymarket and on Kalshi side by side, the prediction-market counterpart of an
exchange-price comparison, and the only venue besides Polymarket the site reads. `kalshi.ts` is the client for Kalshi's public
market-data API (`external-api.kalshi.com/trade-api/v2`, no key; meter label `kalshi`, 15-second timeout, the shared
`fetchWithRetry` policy): `/events?status=open` by cursor, `/events?tickers=…&with_nested_markets=true` (up to 20
events with their markets in one request, only the asked events kept) and `/markets?event_ticker=`, with prices read
from the dollar strings (or the older integer cents) and counts from the fixed-point strings. Gate C of the plan was a
live probe from a GitHub runner on 2026-11-12, since the development containers cannot reach Kalshi: over 20,000 open events,
listed far-dated first, and unpaced paging draws 429s. `kalshiPairing.ts` matches by name: titles are tokenized
(lower case, accents and punctuation off, a few number and word forms joined, stop words dropped) and compared by
IDF-weighted cosine. Events first: the 500 Polymarket events with the most 24-hour volume in the snapshot (short-window
and non-accepting markets left out), each against an index of the Kalshi catalog (IDF over the Kalshi documents only,
cached until the catalog changes; candidates only from tokens in at most max(200, 1% of the catalog) documents, the
cosine exact over all shared tokens; the scan yields every 50 events), kept at a score of 0.5 with a 0.05 lead over the
runner-up, then made one-to-one greedily. Multivariate (combo) events are never matched. Then outcomes inside each
matched event: a Yes/No market is one leg (its Yes), a market with two named outcomes is two; a lone leg against a
lone open Kalshi market is matched directly (`single`, the event's score) once direction and numbers agree; otherwise
each side's template words (in at least 60% of its labels, and every label when there are two or three) are removed,
a lone Polymarket question also loses the words both event titles share, and legs are matched one-to-one at 0.5 with
a 0.1 lead among the pairs whose direction and numbers agree (`legsAgree`, added after the live runs on PR #114). An
"above" name never matches a "below" one ("less than $68,000" asks the opposite of "$68,000 or above"). When both
names carry numbers, each leg's own numbers (what the template left) must appear in the other name, so a price band
never matches a threshold and a number the template removed still counts ("by November 30" never matches "Before
Nov 1, 2027"); a lone Polymarket question, which usually adds a date, needs only one of its own numbers in the Kalshi
name. Legs with the same label are reduced to the one whose market title is closest to the event title, and a tie
drops them all. Loose matches remain possible ("cut rates in December" against "Cut 25bps"); team nicknames against
city names and three-way soccer markets do not match.
`kalshiSweep.ts` is the engine's loop, one pass every 10 minutes in three steps that fail separately, at most 270
seconds a pass, 400 ms between Kalshi requests. The catalog of open events lives in process memory only (titles and
tokens by ticker): a listing starts when there is none or the last one finished 6 hours ago, takes up to 200 seconds
and 300 pages a pass and resumes from its cursor on the next pass, drops events it did not see once it reaches the end,
and starts over after three passes that end in an error; nothing pairs before the first listing completes, so a
restart costs a pass or two. Pairing then reads the 500 events from `market_latest`, and quotes are read for the 200
matched events with the most volume, 20 to a request; a batch where none of the asked events comes back counts as
failed and keeps the old rows, an asked event missing from a good batch is deleted, and up to 10 events a pass that came
back without markets are read through `/markets`. `cross_pair` holds one row per Polymarket market side (`condition_id`,
`side`): the Kalshi market it matched, both scores and the last quote (bid, ask, last price, 24-hour volume and open
interest in contracts, close time, when read). Rows of an event that no longer matches are deleted, rows not quoted for
a day are pruned every pass. The run is kept in `config` (`kalshi_sweep_run`).
`compareBoard.ts` is the read layer, local tables only: `cross_pair` rows quoted within 30 minutes joined to the
market's `market_latest` row from the newest two rounds that is still accepting orders, so a market that left the top
1,000 drops out. Both prices are midpoints, the bid–ask middle when both are there (Polymarket's second side is 1 − the
first's) and otherwise the displayed price or last trade (Polymarket) or the last price (Kalshi), flagged as not two
sided; the gap is Kalshi − Polymarket, 4 digits. The label and the category are read live from the snapshot, and the
event's 24-hour volume is the snapshot sum over all its markets, which is also the default order. `/api/compare` takes no
parameters and serves one 30-second packed response; the page filters by gap, both books, category and watchlist in
the browser (`app/compare/compareView.ts`). Display and research data only: nothing writes `alerts` or reaches
`/record`, the score, the signal bus or a push. No license text was found for redistributing Kalshi's data, so the page
names the source and links every row back to Kalshi, the table has no CSV export, and Kalshi data stays out of the data
API, the embeds, the OpenAPI document and the MCP server.

`whaleStream.ts` (2026-11-12, rules and constants in `streamRules.ts`) is the push layer of the live stream,
`GET /api/stream` (G32 of the plan, api-access §24): the home page's whale feed (`readWhaleFeed`) sent to realtime
keys as Server-Sent Events, next to the webhooks. One hub per process (kept on `globalThis`, so a hot reload or a
bundle that copies the module still counts one set of connections) runs only while someone is connected. Every 5
seconds it reads the feed's last 10 minutes, all six kinds at the $2,000 floor, and once a minute the position changes
of the last 3 hours, because a change carries its snapshot's time and an exit appears only once the next comparison
confirms it. A key it has not seen is new: new items are numbered in time order, encoded once and written to every
connection whose kinds, floor and category match, so one read and one encode serve any number of connections. A start
takes a new 8-character run id and primes a 1-hour, 3,000-item buffer from the database without pushing it; the hub
stops 120 seconds after the last connection leaves. Event ids are `<run>.<seq>.<seenAt>`: a `Last-Event-ID` from the
same run whose sequence is still buffered resumes by sequence, with nothing lost or repeated; any other resumes by
time from its seenAt minus 5 minutes (or from `since`), comparing first-seen times rather than event times so an exit
confirmed while the client was away still comes back, and the client dedupes by key; at most 500 items. Each
connection gets `: ping` after 15 idle seconds, a `status` every minute (engine heartbeat, last poll, holdings
staleness), a `bye` and a clean close at 60 minutes, and its key re-checked every 5 minutes (`getApiKeyAccessById`,
which does not touch `last_used_at`; revoked, lapsed, no longer realtime or a different scope set is
`bye access_changed`). Memory is bounded by 50 connections site-wide and 2 per key, the buffer's 3,000 items, and
`streamBody`, which errors a connection whose unread backlog passes 1 MiB and so drops its queue. A connection
dropped that way keeps its slot until its socket really closes (the route sees the request's abort signal), and at
most until 60 minutes after it opened: the route cannot close the socket itself, since `next start` waits for the
client to drain what was already written, and without the slot a client that connects and never reads could pile up
open sockets. Since 2026-12-04 (P19 of the split-order plan) each round also reads the `order_events` rows past the
last id it read and sends each as an `order` event whose data is the order object (`orders/object.ts`), only to
connections that named `kind=order`; `kind=all` stays the six item kinds. Order events share the item numbering, the
buffer and the resume rules, and are counted apart in the buffer (`STREAM_ORDER_BUFFER_MAX`, 3,000), so they never
push items out; a start primes the last hour of them. Read by id rather than time, an unsent add rewritten in place
(same id, later time) goes out once, as first read. `status.lastItemAt` still counts items only. Local tables only,
zero upstream; it writes nothing. Display only: no signal-bus event ids, nothing reaches `/record`, the scorecard or a
signal.

`accumAlerts.ts` (2026-11-05) is the engine's half of `/accumulation`. Each consensus round it runs
`accumulate.aggregate` over the round's own 6-hour, $2k-floor window, so it adds no upstream request, and keeps
the wallet, market and outcome groups with at least 3 buys, each under $10,000, whose retained cost (retained net
shares × average buy price) crosses $25k, $50k, $100k or $250k. Suspected hedges, suspected market making and
wallets that traded 1,000 or more markets are left out. A group is recorded in `accum_alerts` once per tier: within
24 hours the same wallet, market and outcome is recorded again only at a higher tier, and the check and the insert
share one IMMEDIATE transaction, so two engine processes cannot both record it. Each row keeps what the engine
saw (retained cost, buys, average price, the last fill price in the window, the wallet's standing in the pool, the
window's real coverage when the walk was cut short, and the rule version), so judging the record later needs no
backfill. New rows go to the Telegram targets with the `accumulation` switch (off by default), at most 8 one by
one a round and the rest as one summary; a transient send failure deletes the row so the next round retries it,
a permanent one keeps it. Personal rules read the same rows, and `/api/accumulation/pushes` lists the last 7 days
under the board. It has its own table rather than `alerts`, so nothing reaches `/record`, the scorecard, the
signal bus or the readers of the alert ledger. Research reading only: whether it becomes a signal is decided after
30 days of forward records. `accumOutcomes.ts` (2026-12-03) settles those records: one step of the outcome
backfill loop reads the cached gamma metadata for at most 200 markets a round (never-checked rows first, an
unsettled market again after an hour) and, once a market is closed and not disputed, writes `resolved`,
`resolution_price`, `won` (`settleWon` against the average buy price) and `checked_at` on its rows, those recorded
before the columns existed included. A round whose gamma lookups bring back none of the markets they asked for
writes nothing (`accumMetaReader`: `getMarketMeta` reports upstream errors as missing markets, not by throwing).
`cycleMetrics.ts` records per-cycle signal density — the only thing that distinguishes "the market cooled
off" from "our thresholds drifted".

### E. Strategy simulation (paper trading)

`follow.ts` · `followCandidate.ts` · `sourceConsensus.ts` · `sourceHeavy.ts` · `sourceLopsided.ts` ·
`sourceResolved.ts` · `sourceWallet.ts` · `reverse.ts` · `followAnalysis.ts` · `followInsights.ts` ·
`followCardView.ts` · `exitCounterfactual.ts` · `fees.ts`

The largest subsystem, and the one the README under-describes. 27 seeded strategies (26 tiers and, since P23 of the
split-order plan, one shadow tier) open paper positions when their detector fires and hold to settlement.
`followCandidate.DETECTORS` is a registry mapping a strategy's `source` field to one of ten pure detector functions
(`consensus`, `heavy`, `lopsided`, `resolved`, `lone_wolf`, `early_winner`, `confluence`, `cohort_follow`, `segment` and, for
the shadow tier only, `heavy_order`); adding a signal source is one
function plus one registry line, with zero changes to the entry/guard/fee/execution code. Six of the 26
are **reverse controls**: `reverse.ts` flips a candidate to the opposite binary outcome (using
`MarketMeta.clobTokenIds`) so a negative-EV tier gets a same-signal, buy-the-other-side mirror. That
exists because several tiers measured negative, and "would fading this have worked?" is otherwise
unanswerable.

`segment` (2026-12-24) is the one tier whose rules are not in its row. Once a week `segmentPass.ts` re-derives them from
50 days of smart-money buys (category × price band × pre-game or in-play × size): found on the first 35 days with a 10%
false-discovery rate, kept only if the last 15 days agree, stored in `segment_rules`, dropped after 100 settled bets that
did not beat their entry prices. With no live rule the tier opens nothing.

Batch 5 (2026-09-23) added four generic strategy params, all no-ops when absent so the original 19
rows are unchanged: `phase` (`pregame`/`inplay` by gamma `gameStartTime`) and `minImpact24h` (trigger
notional ÷ gamma `volume24hr`, the same ratio the alert cards show) are checked in the entry loop right
after market meta is fetched and before any price fetch; `minPrice` (entry floor) is checked beside
`maxPrice`, against the fetched entry price rather than before it. `pool: "skill"` swaps `ctx.smart` for
the daily skill-pool snapshot (`lib/skillPool.ts`, table `skill_pool_daily`: current pool ∩ wallets whose
fee-adjusted, price-calibrated edge survives shrinkage). `confluence` re-runs the other families'
detectors with frozen reference params instead of reading `strategy_signals`, because signals blocked by
a tier's own guards never reach that table.

Since 2026-12-04 (P23 of the split-order plan, S25) a 26th row is the shadow tier 「巨鲸（合单影子）」
(`whale_follow_order_shadow`, seed version 6) with a ninth detector, `heavy_order` (`detectHeavyOrderCandidates` in
`sourceHeavy.ts`): the window's whitelist buys pass the whale tier's gate, are grouped into orders under the order
engine's rule (`ctx.orderRule`, read from its config once a cycle) and open at the fill where one order's running total
reaches `minOrderUsd` ($50,000), with the order's average price up to that fill as the reference price. The
strategy window only carries fills of $2,000 and up, so an order's total there is a lower bound.
`detectHeavyCandidates` is untouched and confluence's reference families do not include it. `params.shadow === true`
marks a shadow tier (`shadowStrategy.ts`: `isShadowParams` in code, `shadowSql` and `pushableSql` in queries). It opens,
settles and is scored like any other tier, but nothing goes out: `/api/admin/signals` answers 400 to turning its push
on, and every outlet checks again before sending (signal delivery to the Telegram channels and webhooks, Discord
strategy events, personal notifications, the X weekly), so a row edited by hand to `push_enabled = 1` still sends
nothing. Public readings drop it (`/record`, which only counts signals with a sent delivery, the public `/follow`
reading, the strategy feed, the signal catalog, the docs status table, subscription choices), and so do the admin
follow-display list and the Discord route picker; the admin overview lists it with `shadow: true`.

`fees.ts` is where an early assumption got falsified. "Polymarket has no fees" was true when this project
started and is not true now — verified live against gamma on the top 100 markets by 24h volume: 72 carry
`feesEnabled`, covering 57.8% of volume, across seven fee categories. On a live $500 fill the order-book
slippage measured $0.00 while the taker fee was about 2.5% of notional, making the protocol fee the single
largest cost term. `orderBook.ts` supplies the execution-layer attribution (a book snapshot at entry,
simulated as a market take) and `follow_positions` stores `formation_*`, `markout_*`, `exec_*` and
`fee_usd` as **attribution-only** columns — a hard line: they are displayed, never folded into
`realized_pnl`. `exitCounterfactual.ts` replays a nine-rule take-profit / stop-loss / time-exit grid over
the immutable price paths of already-settled positions.

### F. Validation loop and statistics

`alertOutcomes.ts` · `outcomeBackfill.ts` · `outcomeStats.ts` · `signalRecord.ts` · `settlementCrosscheck.ts` ·
`markoutCrosscheck.ts` · `signalHealth.ts` · `freshLongshots.ts`

The subsystem that lets the project make falsifiable claims. `alertOutcomes` fetches 10-minute, 1h and 24h
follow-through prices and the final settlement for each alert; because historical prices are immutable, results are
cached permanently and a cold alert costs one `prices-history` call per mark. `outcomeBackfill` runs
this on a worker cadence rather than on page view, so the win-rate denominator is _all_ alerts, not just
the ones somebody happened to open.

Since 2026-12-03 (split-order plan P6, for the 可跟性 card) it also stores the prices 1, 5 and 15 minutes after the
fill (`price_1m`, `price_5m`, `price_15m`), only for buy alerts of the large and smart kinds created after the columns
were added (`outcome_minute_since` in `config`, written once by the migration); older rows stay empty, nothing is
filled backwards. The three come from one price-history request on the one-minute grid (`fetchMinuteMarks`; CLOB
until 2026-12-11, `/v2/prices-history` since, which keeps one-minute rows at least 7 days: the retry window below),
made once the 15-minute mark is 5 minutes past: each mark takes the last point at or before it and at most 2 minutes
old, and all three stay empty when that stretch is not at one-minute grain, so a coarser candle never stands in. A
missing mark is retried every 6 hours until 7 days after the fill, and the backfill counts such a row as unfinished
only within those 7 days. That is one extra request per qualifying alert, from whichever lookup gets there first (the
backfill loop or `/api/alert-outcomes`, each at most 4 at a time; the backfill loop's reads go through the paced
lane). A PR-only canary probe (`clob-prices-history-1m`, now `prices-history-1m` on v2) checked on 2026-12-03 that
CLOB's one-minute history reached back at least 90 days; on v2 it measures how far the one-minute grid reaches. Since
2026-12-11 the daily canary also checks the one hour 6.75 days back on the one- and ten-minute grids
(`prices-history-1m-retention`, three requests with the market pick) and warns when it is no longer at one-minute
grain, since both this retry window and `V2_PRICE_GRIDS` assume v2 keeps 7 days of it.

`signalHealth.ts` (2026-12-11, item W8 of the 12-11 brainstorm) watches the loop's own output. For each alert kind
(large, smart, consensus, cohort) it grades the last 30 days with `gradeRows` (the push footer's price-adjusted record,
consensus escalations folded) and averages the directional 1-hour markout, then compares both with the 90 days before.
A kind is "below baseline" when its excess is at least 2 luck-SDs below the market's own pricing, or its per-signal
excess or its markout is more than 2 standard errors below its baseline (30 settled or 30 marked rows each side, fixed
in `HEALTH_RULES`); too few rows decide nothing and leave the state alone. The engine judges every 6 hours (a display
loop without a heartbeat), keeps the state in `config` (`signal_health_state`) and sends the ops route one message when
a kind drops, a reminder every 7 days while it stays down, and one when it recovers. `/manage` 阈值重推 → 信号健康度
(`/api/admin/signal-health`) shows the table with the red rows and a threshold card: the last 90 days of settled large
alerts by fill size and by price band, suggesting a higher minimum or a price bound only when the lowest tiers or an
edge band are significantly negative. It suggests; it never changes `alert_conditions`.

`freshLongshots.ts` (2026-12-11, W21) is the "did someone know before the news" lookback. It takes the last 90 days
of large and smart BUY alerts at 20 cents or less and splits them by wallet as of the fill: new or short-history (first
activity in `wallet_age` under 7 days before the fill, or at most 5 markets in `wallet_stats.markets_traded`, which
only grows), seasoned (age or market count read and neither), and unknown. For each group it counts bets, markets and
wallets, the jump rate (the `alert_outcomes` 1-hour or 24-hour price at least 15 cents above the fill, only for fills
at least a day old), the win rate among settled bets and its excess over the average fill price, both with
market-clustered intervals and a 20-market floor, plus the new group's weekly counts and its largest bets that jumped
or won. `/manage` 阈值重推 → 信号健康度 shows it (`/api/admin/fresh-longshots`, cached 10 minutes). It looks back
only: no alert, push or public page names anyone in real time.

`outcomeStats.ts` is the single source of truth for win/loss and for uncertainty. It carries an
`OUTCOME_EPSILON = 0.005` dead zone, settles against the executed price rather than a fixed 0.5, and
exposes both `wilsonInterval` and `clusteredInterval`. The clustered form is the one used for published
conclusions: many alerts on one market are N copies of a single random event, and treating them as
independent understates the error by roughly 1.9×.

`settlementCrosscheck.ts` (2026-11-05) checks the settlement source itself. Every settled result this site has
published comes from gamma (`closed`, not disputed, the outcome's price): strategy signals settle in the follow
cycle and alert outcomes in `alertOutcomes`. Data API v2 can say the same thing two ways: `/v2/resolutions` (the
on-chain resolution, with `payouts` and `resolved_at`) and `/v2/tokens` (each token's `resolved` and
`final_price`, read for the CLOB pair only, `module` `v1_ctf`). Every 10 minutes the engine asks both about up to
60 markets, one market per request each (the documented ten-condition form of `/v2/tokens` was not probed, so it
is not used): every market with a settled strategy signal or a settled alert outcome, plus markets with open
signals, to count the ones v2 settled first. Answers go into `settlement_crosscheck`. A market is not asked again
once both endpoints say resolved; an unresolved one is asked again after 6 hours, a failed lookup after an hour,
and a market this site settled that v2 has no record of is dropped after four tries. The gamma side is not asked
again: it is the settlement price stored when the result was recorded, because that is the result that was
published. The report in `/manage` (`/api/admin/settlement-crosscheck`, zero upstream) puts each settled market in
one bucket (both agree, a mismatch, unresolved, missing or unreadable on v2, or this site's own records disagree),
counts each endpoint separately, and measures the delay from v2's `resolved_at` to this site's first settled
signal. Gamma metadata for open markets is cached for an hour, so up to about 65 minutes of delay is this site's
own cadence. It changes no published number: whether to switch the settlement source is decided from it by a
person (the round-two plan's Gate 2).

`markoutCrosscheck.ts` (2026-11-05) does the same for the price source behind every published markout. Until
2026-12-11 all of them came from CLOB `/prices-history` through `fetchPriceAt` (the point nearest the target within
±30 minutes, on CLOB's grid of roughly 10 minutes; since then the same rule on v2's grid, so later readings share the
cross-check's source): an alert outcome's 10-minute, 1-hour and 24-hour prices (read by the hit rates
on `/alerts`, the price impact on wallet pages and the bot's market card) and a follow position's formation price
(only points at or before the target, so nothing looks ahead) and its 30-minute and 2-hour markouts (read by the
delay cost and markout on `/follow`). Polymarket names `/v2/prices-history` as the successor. Every 10 minutes the
engine reads up to 100 items again from v2 by the same rule (the same window, the nearest point, at or before the
target for the formation price) on its 1-minute grid, one request per item where its windows touch, and stores in
`markout_crosscheck` the v2 price, its time, and v2's price range near the target (±5 minutes, where CLOB's
nearest point can fall; the 10 minutes before for the formation price) and across the whole window. A reading is
asked once its window has closed plus 5 minutes, never again once read (historical prices do not change), and a
failed read again after an hour, up to four tries. Follow positions go first, then the newest. v2 keeps its
1-minute grid for about 7 days 22 hours, so a reading whose window started more than 7 days ago cannot be checked
and is counted apart (most of them predate this check). This site's side is not asked again: it is the price that
was published. The report in `/manage` (`/api/admin/markout-crosscheck`, zero upstream, the last 90 days) puts
each reading in one bucket (under half a cent apart, the same 0.005 as the hit-rate dead zone; this site's price
inside v2's range near the target, a grid difference; inside v2's range across the window, a timing difference;
a mismatch, where v2 never traded at this site's price in the window; v2 empty; or a reading this site never got,
which v2 can or cannot fill), gives the size of the differences for each mark, recomputes the alert hit rates
(with `summarizeOutcomes`, as `/alerts` does) and the follow delay cost and 2-hour markout on v2's prices, and
counts and lists the verdicts that would change. It changes no published number either: switching the markout
source is Gate 2's call too.

### G. Signal bus and outbound delivery

`signalBus.ts` · `strategySignals.ts` · `signalDelivery.ts` · `signalPush.ts` · `signalDigest.ts` ·
`signalFeed.ts` · `strategyFeed.ts` · `recordFeed.ts` · `settlementRadar.ts` · `webhookDelivery.ts` ·
`apiKeys.ts` · `feedAuth.ts` · `adminOverview.ts` · `personalEvents.ts` · `bigWinSightings.ts` ·
`smartMoneyDigest.ts` · `overviewDigest.ts` · `researchCopy.ts` · `marketAlerts.ts` · `marketAlertRules.ts`

Production of a signal is fully decoupled from its distribution. `strategy_signals` is an immutable fact
ledger; `signalBus` projects other site-wide signal types into `bus_signals` (reading local tables only —
never recomputing); `signalDelivery` fans out with `signal_deliveries (signal_id, event, channel)` as the
idempotency primary key and a per-channel `minEmitAgeSec` that implements the free/paid tiering as a pure
_delay_, not a field-stripped payload. Webhooks are HMAC-SHA256 signed and trip a circuit breaker after 10
consecutive failures. `apiKeys` stores only a sha256 of each key with a `realtime | delayed` tier and an
optional bus-type subscription scope.
The `order` type (2026-12-04, P19 of the split-order plan) projects `order_events` rows of the last hour whose chain
total at that moment reaches its floor (default $100,000), shadow and live alike, with the order object as payload and
the outside idempotency key as dedup key; it is off by default and independent of the order push switch, and the
`large` scope covers it. A delayed key reads the bus at its own lagged moment, so `getBusSignals` bounds
`emitted_at` from above as well as below.

`signalDigest.ts` is the credibility artifact: once per UTC day it chains a sha256 over the previous day's
_published_ signals — previous digest included — and posts the digest to the public Telegram channel.
Telegram timestamps it and channel history is not editable, so any third party can recompute and compare.
Chaining rather than per-day independence means rewriting one historical day breaks every digest after it.

`settlementRadar.ts` is the one part of `/record` that calls upstream, so it has its own route
(`/api/record/radar`) and the record feed stays zero-upstream. It takes the published, unsettled signals
from `recordFeed.listPendingPublishedSignals` (the same `PUSHED_EXISTS` admission rule as the record),
asks `resolutions.ts` where each market stands, and splits them into proposals in their challenge window
and challenged or disputed markets. One site-wide copy is cached for two minutes and at most 60 markets are
checked per refresh, so its upstream cost does not grow with traffic. It never writes back.

`recordHistory.ts` (2026-11-14, charting item V28) feeds the record curve at the top of `/record`
(`/api/record/history`, page-only, not in the contract, zero upstream, one 5-minute packed copy). It reads the
same published, settled signals (`PUSHED_EXISTS`) and sums, per tier and per UTC settlement day, an equal-stake
paper P&L (`realized_pnl ÷ size_usd × $100`; rows missing either are counted in `skipped`), plus per UTC settlement
month the `gradeRows` record (last 12 months). Tiers stay separate: nothing sums across them.

`orders/recordLayers.ts` (2026-12-04, P21 of the split-order plan, S23) scores the large and smart alert rows of the
last 30 days three ways for the three-layer record. The per-fill layer calls the existing functions unchanged
(`walletSignalRecord` for the dossier, `typeSignalRecord('large' | 'smart')` for `/record`), so it is the number in
pushes. The order layer is one sample per order: rows the order engine recorded (`order_fills.dedup_key`) take the
order's `vwap` (sub-floor taker fills and reread fills in, maker fills out); the rest are deduplicated by dedup key
(a fill alerted as both large and smart counts once) and grouped with `sessionize()` under the engine's rule, and a
loose group within the gap and span of an engine order of the same wallet, asset and side joins it, at the combined
dollars ÷ shares. Won or lost is judged again with `settleWon` against that average and the alert's settlement price;
pushes leave the denominator. The market layer is the earliest graded order per wallet and market, the same principle
as the consensus escalation fold. Rows are read from 30 days plus the longest order span back (the `created_at` index
with `+a.type`, malformed payloads skipped by `json_valid`), and a sample counts when any of its rows is inside the 30
days. Gate B (`loadGateB`, `/api/admin/orders/gate-b`) reads the days since `order_record_since` in `config` (written
once by `openDb`, read first so a steady-state open writes nothing), the distinct markets among graded order samples,
and the 20 wallets whose two layers' excess differs most, each explainable when every fill sample lands in a graded
order sample with the same result. The dossier block and the `/record` panel read the page endpoints
`/api/wallet/[address]/record` and `/api/record/alerts` (not in the contract, cached 60 seconds, zero upstream).
Display only: nothing reaches pushes, the score or the signal bus, until the operator flips the main basis.

`orders/mainBasis.ts` (2026-12-05, after the split-order plan) is that switch: `mainBasis` in the order engine config,
`fill` by default. `pushRecordLine` builds the push footer record line for both the per-fill alert path and the order
push view: on `fill` it is the old `walletSignalRecord` call verbatim; on `order` it is `walletOrderSignalRecord` (the
order layer alone) labelled 「该钱包按合单」, falling back to the per-fill line if that read throws. The two page
endpoints add `mainBasis: "order"` only when switched, so the default responses are byte-identical; the tables then
move the 「推送里用的就是这个数」 hint to the order row and tag it 主口径. The public contract keeps per-fill.

Since P23 the fold itself is `foldOrders`, and `readFoldedOrders` gives it to the style comparison:
`walletFingerprint.buildPoolOrderStyles` folds the rows `buildPoolStyles` reads (pool wallets, 90 days, large and smart
alerts) into orders and judges 重锤 (a median of $50,000 or more) by order beside the per-fill tag, which stays as it
was; `/api/admin/style-compare` serves the 风格标签 card under 合单校准. Read only, zero upstream.

`orders/followLive.ts` (2026-12-04, P24 of the split-order plan, S26) is the followability report at the best ask the
message saw. Its sample is the `post` row each opening sent leaves in `order_quotes`, one per chain, buy chains only
(joined to the root in `orders`, read through the `(kind, at)` index). A row whose read is `ok` with a best ask enters
the hit rate; `timeout`, `error`, `expired` and an empty ask side count only toward read coverage (read ÷ all openings,
leaving out the `pending` rows still queued). The settlement is the alert outcome of the root order's anchored fills
(`order_fills.anchored` → `alerts` by `(type, dedup_key)` → `alert_outcomes`); once the root's fills are pruned at 90
days, the large and smart alerts of the root's wallet, token and side between its first and last fill (by
`idx_alerts_market`); a small-only root reads `order_outcomes`; anything else is unsettled. The four readings follow the
可跟性 card's rules (`sideReading`: `settleWon`, the return per dollar, no hit rate or return under 30 decided rows,
intervals clustered by market): at the best ask; the same rows at the chain's average price recorded with the reading,
and the difference, the cost of following; four groups by the recorded retention; and read coverage on its own line.
`/api/admin/orders/follow-live` serves the full report with every row and the declarations (the download beside the
可跟性 card); the `/record` panel 「看到消息时跟单」 reads the summary from `/api/record/follow` (no rows, not in the
contract, cached 60 seconds, zero upstream) and says 「合单推送打开之后才有读数」 until an opening has been sent. Read
only; nothing reaches pushes, notifications, the signal bus or the contract.

`walletFollow.ts` (2026-12-11, item W7 of the 12-11 brainstorm) turns those two readings into a per-wallet verdict: can a
follower still make money after seeing this wallet's large buys? Its rows are the wallet's large and smart buy alerts of
the last 90 days that have settled and carry at least one of the P6 minute marks (`alert_outcomes.price_1m/5m/15m`, read
through the `created_at` index like the P6 report), plus the P24 `post` readings at the best ask once order pushes are
on. Each row is bought at each delay's price and pays `resolution ÷ entry − 1` per dollar, minus the taker fee
`rate × (1 − entry)` from the cached `market_meta` (`feesEnabled` false is 0; a market that charges at an unknown rate is
left out and counted); a delay that falls after the market stopped trading (`closedBy`) is left out of that delay. The
verdict uses the push reading once it has 10 rows across 5 markets, otherwise 5 minutes later: followable (the
follower's average after fees is above 0), runs away (the wallet's own average at its fill price is above 0, the
follower's is not), not profitable, or too few samples. The engine rebuilds `wallet_follow_scores` every 6 hours (a
display loop without a heartbeat; the run sits in `config` as `wallet_follow_run`); `/whales` adds a column from it,
the wallet page a block (`/api/wallet/{address}/follow`, site only, cached 60 seconds), and a personal rule can tick
「只推跟得上的钱包」 (`followableOnly`, default off): the notification cycle marks large events whose wallet is
followable, only when some active rule asks for it, and the mark is stored with the notice so the check before delivery
sees it. Nothing reaches the score, signals, channel pushes or the record.

`positionSnapshot.ts` (2026-12-11, W2 of the next brainstorm) is the wallet page's holdings by day. Polymarket's
`/v2/positions/snapshot` (since 12-04) answers a wallet's positions at the close of one closed UTC day (2025-12-31 to
yesterday; a closed day never changes): the first page carries `summary` (positions, value, cost basis, value by price
source: settlement, mark, basis), rows are not ordered by value, and the PR canary on 12-11 measured about one call
per 30 seconds (a 429 with a counting-down `retry-after` otherwise; 4–6 seconds an answer). So nothing reads it on its own: the page endpoint
(`/api/wallet/{address}/snapshot`, site only) reads only the local table unless asked with `fetch=1`, and then puts the
day (and, when comparing, the day before) on one in-process queue for the whole site (`SnapshotQueue`: one job at a
time, at least 30 seconds between upstream calls or the `retry-after` hint if longer, one retry after a 429, failures
remembered for 5 minutes, at most 10 jobs). A job reads up to 3 pages of 1,000 rows, keeps the 500 largest positions by
value with Polymarket's own totals, and stores them in `wallet_snapshot_days`, a cache cleared 30 days after it was read
(on write). `diffSnapshotDays` matches two days by outcome token into opened, added, reduced and closed (a share change
under 1% is ignored; `partial` when either day was cut to its top 500). Display only.

`orders/builds.ts` (2026-12-05, P25 of the split-order plan, S27) is the position-build layer: a wallet's buy orders on
one outcome token across hours and days, chained into one build. Orders are the engine's `orders` rows (shadow and live)
plus the loose stretches of large and smart alerts the engine never recorded, folded with the three-layer record's join
rule (`readWalletFoldedOrders` in `orders/recordLayers.ts`, which now also carries each order's asset, alert rows and
largest alerted fill); engine orders with no alert rows (small-only roots, exits, sub-floor add-ons) are read from
`orders` directly (`fired_at` index, then `last_ts`). `buildPositions` is pure: per wallet and token, by first fill, a
buy joins the current build when its first fill is within `gapSec` (48 hours) of the build's last fill and the build
stays within `maxSpanSec` (14 days) of its first fill; sells on the same token add to the build's sold shares, and once
they reach `exitPct` (50%, P10's retreat line) of the shares bought the build is broken and the next buy starts a new
one. The average is dollars ÷ shares; "still adding" is a last fill within 48 hours and no retreat; a build with a loose
stretch is a lower bound (`atLeast`). Names come from the newest engine order of that wallet and token
(`idx_orders_key`), else from one of the build's alert rows by id. The dossier reads `/api/wallet/[address]/builds`
(90 days by last fill, 100 builds, not in the contract, cached 60 seconds, zero upstream) only when 「出手记录」 is switched
to 「按建仓」; by order stays the default and `/api/wallet` is unchanged. `loadBuildCompare`
(`/api/admin/orders/build-compare`, the 合单校准 card 「建仓层和拆单累计」) folds every wallet over 30 days plus 14 + 2
days back, matches each `accum_alerts` row of the 30 days to the build of the same wallet and outcome (token when
recorded, else market and outcome index) whose span widened by 48 hours overlaps the alert's window, nearest first fill
first, and counts mixed builds (a fill of $10,000 or more), small-only builds and no build; then builds of $25,000 or
more (the first accumulation tier) that no alert matched. The card quotes the accumulation evaluation's conclusion
(`accumConclusion`) as it stands. At 110k alerts over 91 days, the dossier read of the busiest wallet takes about
230 ms and the card about 740 ms. Read only; nothing reaches pushes, the record, the signal bus or the contract, and
the accumulation rules, pushes and evaluation are untouched.

`orders/buildAccum.ts` (2026-12-07) merges that layer into accumulation pushes behind `buildAccum` in the order engine
config (off by default; the /manage confirm quotes `accumConclusion`). When on, the engine's accumulation step passes
`detectBuildAccumCandidates` to `runAccumCycle`: wallets with an engine buy order whose last fill is within 30 minutes
(100 a round, newest first), each folded with `readBuildOrders` and `buildPositions`; a build counts when it is still
adding, has at least two orders, spans longer than the 6-hour consensus window, has no fill of $10,000 or more, has no
overlapping build on another outcome of the same market (hedge), and its retained cost ((shares bought − shares sold
before the break) × vwap) reaches an accumulation tier. The candidates are judged after the window ones with the same
rearm, market-maker filter, claim-then-send and push cap, and are written with `accum_alerts.source = 'build'`
(`buy_count` = orders, `window_sec` = span). Copy says 「跨天建仓」. The accumulation evaluation and the build comparison
read `source = 'window'` only; `/api/admin/accum-eval` adds a separate `build` report when such rows exist, and
`/api/accumulation/pushes` adds `source: "build"` only on those rows, so with the switch off every output is
byte-identical.

`orders/counterparty.ts` (2026-12-05, P26 of the split-order plan, S28) answers who an order filled against. It reads
upstream only when a visitor opens an engine order: the dossier's 「出手记录」 (the opening order of a recorded chain) and
the home whale stream by order (a multi-fill engine order). `getMarketTrades` in `polymarket.ts` reads one market's
`/v2/trades` with `taker_only=false`, which adds the maker side's rows, each with its own wallet and the taker's
transaction hash (probed on a runner 12-05 in PR #182: 618 maker rows over 3 markets, all with a wallet, all sharing a
taker's hash). The bare market feed ignores start/end, so the read pages back from the newest row until it passes the
order's first fill, at most 6 pages of 500 rows; a busy market's page spans about an hour, so an older order there is
stored as `out_of_reach`. Counterparties are the other wallets' rows on the same market in the transactions of the
order's own taker fills (`order_fills.taker = 1`, `tx`), summed per wallet (shares × price), top three with shares and
the rest folded; smart-money list tags come from `smart_wallets` and the market-maker mark from `wallet_stats`
(`MARKET_MAKER_MIN_MARKETS`), as of the read. The result goes into `order_counterparty_reads` (one row per order) and
`order_counterparties` (one per wallet), both kept 90 days like the fills, so a second click reads the database. An
order still filling, one whose fills were pruned, or one with no taker fills is answered without an upstream call.
`/api/orders/[id]/counterparty` is a page endpoint, not in the contract; upstream reads share a process-wide budget of
30 requests a minute, reserved per read before it starts, and an empty budget answers 429 「稍后再试」. Pushes, the
contract, the order object and every published number are unchanged.

`orders/relativeSize.ts` (2026-12-05, P27 of the split-order plan, S29) gives each order two display-only multiples.
Relative to the wallet: the amount over the median of the wallet's `orders` rows in the last 90 days (shadow and live,
both sides), leaving out the order itself (by id), the whole chain on the dossier (by root) or, for orders grouped on
`/trades`, the engine orders on the same market that overlap it in time; fewer than 5 left is 「—」. Relative to the
market: the amount over `market_latest.vol24`, 「—」 when the snapshot row is older than 30 minutes or missing. No table:
a wallet's order amounts are read with one indexed query (`idx_orders_key` starts with the wallet) and cached in the
process for 10 minutes, at most 2,000 wallets. Order-book depth is left out on purpose, since only pushed orders have a
book read. The three readers attach it only behind `relative=1` (`/api/scan` and `/api/whale-feed` by order,
`/api/wallet/{address}`), so responses without it stay byte-identical; a failed read drops the field, not the response.

`orders/eventMerge.ts` (2026-12-05, P28 of the split-order plan, S30) merges one wallet's openings in one event into one
Telegram order push. Off by default (`eventMerge` in the order-engine config). Two orders join when they share the wallet
and a non-empty `event_slug`, both buy, their first fills are at most 10 seconds apart and neither market is `neg_risk` in
`market_latest` (missing counts as no); at most 3 per event, openings only. In `orders/delivery.ts` a joining opening is
claimed and budgeted like any other, then `mergeOpening` edits the leader's message instead of sending: the joined chain
gets copies of the leader's `order_messages` rows (same chat and message id), so replies, finals and live edits keep
working per chain, and every edit of a merged message re-renders the whole group (`formatOrderMerged`) and stamps all the
group's rows. `order_event_merges` records each joined chain and its leader. A failed edit undoes the merge and the
opening goes out alone. Discord, delayed outlets, X and personal notices never merge. Pages group the same way for display
only: `pageMergeKeys` behind `merge=1` on `/api/scan` and `/api/whale-feed` by order, whatever the switch.

`orders/execStyle.ts` (2026-12-05, P29 of the split-order plan, S31) tags each order with how it filled, display only:
mostly maker (over half maker fills by the finished reread's `maker_usd`, the largest of its `ok` rows), one sweep (≤ 2
taker fills or ≤ 5 s span), even slices (≥ 4 taker fills, amount CV ≤ 0.2, gap CV ≤ 0.5), else mixed, checked in that
order (`EXEC_STYLE_RULES`). Taker fills come from `order_fills` (`taker = 1`, reread additions included); nothing is
stored. The dossier gets it behind `exec=1` (`withExecStyles`: the chain's opening order, plus 90-day shares), `/trades`
works it out in the browser from the listed fills, and `/manage` reads a 7-day distribution from
`/api/admin/orders/exec-styles`.

`passiveBuilds.ts` (2026-12-05, P30 of the split-order plan, S32) records passive builds, display only. Before the
smart-positions snapshot replaces a wallet, `recordPositionBuilds` compares each (market, outcome) cost with the previous
snapshot and writes a `position_builds` row (90 days) when it rose by ≥ $10,000, with the taker and maker fills visible
in (previous, this] snapshot: `order_fills` joined to BUY `orders` (`taker` splits the two) plus `large`/`smart` alerts
whose dedup key is not among those fills. A wallet's first snapshot is never compared. Passive (taker < half the rise) is
decided on read. Writes and prune are wrapped so a failure only logs; the loop's own tables and readings are unchanged.
The dossier reads `/api/wallet/{address}/passive-builds` (page-only); `/manage` reads `/api/admin/orders/passive-builds`.

`orders/probes.ts` (2026-12-05, P31 of the split-order plan, S33) is the probe radar, a research reading on `/manage`
only. When the targeted reread starts the `fire` read of an opening order (`role = 'root'`) whose wallet is in
`smart_wallets` and has touched the market in the 30 days before (no alert whose payload timestamp is earlier, no other
order), `probeFrom` moves the query start 5 minutes earlier. It is still one read: same requests, per-round budget and
timeout. On settle, taker rows of the same wallet, token and side under $2,000 in those 5 minutes go to `probe_fills`
(pruned with `order_fills`); everything else the reread records is computed from the rows inside the original window,
so `order_rereads` and `order_fills` are byte-identical. `/api/admin/orders/probes` gives the 30-day counts, lead-time
quartiles and the share of opening orders with probes.

`orders/walletSync.ts` (2026-12-05, P32 of the split-order plan, S34) counts wallet pairs that trade together, a
research reading on `/manage` only. It is the ninth consumer of the consensus loop's 6-hour window (no new upstream
calls): same token and side, two different wallets, at most 2 s apart, amounts within 10% of the larger, market makers
(`wallet_stats.markets_traded` at the market-maker line) excluded. The `wallet_sync_through` marker in `config` is
claimed in a `BEGIN IMMEDIATE` transaction like `order_gap_through`, and a pair counts in the stretch that holds its later
fill, so overlapping windows and two engines on one database never count twice. `wallet_sync_pairs` holds daily counts
per pair and market for 30 days; `/api/admin/orders/wallet-sync` lists pairs with ≥ 3 syncs across ≥ 2 markets in the
last 7 days and never says two wallets are one person.

`sameEntity.ts` and `sameEntityChain.ts` (2026-12-11, W18) group wallets that may be one person and show the evidence,
never a verdict. Evidence is either a shared first-deposit address or synced trades (`wallet_sync_pairs`, ≥ 3 syncs
across ≥ 2 markets in 30 days, weak on its own). The engine's ten-minute pass (offset 450 s, at most 60 RPC calls and
two minutes, no heartbeat) reads the first deposit of candidate wallets (both sides of qualifying sync pairs, then the
300 wallets with the most large or smart-money volume in 7 days): the first collateral transfer in from one day before
the wallet's first activity to an hour after; its sender if that is a plain address, else a plain-address sender of
another collateral transfer in the same transaction, else the transaction sender. Rows go to `wallet_chain` (365 days)
and `chain_addresses` (contract flag and transactions sent, 30 days). With the public nodes only wallets whose first
activity is within 12 days are read; older ones are marked `old` without a call. `ENTITY_RPC_URLS` (comma-separated
https nodes that serve old logs) lifts that limit and re-reads `old` rows. A funder counts only if it is a plain
address with at most 2,000 transactions sent and funded at most 8 of the wallets read (more is a service: exchange,
bridge, relayer). Wallets join by connected components; groups over 12 wallets are not shown. Transfers out were
dropped: the canary saw every destination was a contract (exchanges, proxies, the withdrawal bridge). `/manage →
阈值重推 → 合单 · 研究读数` lists the groups with evidence and totals (`/api/admin/same-entity`) and holds the
`same_entity_public` switch, off by default; when on, the wallet dossier shows the wallet's group above the PnL
breakdown (`/api/wallet/[address]/entity`, a page endpoint, groups cached ten minutes). Nothing reaches alerts,
pushes or records.

`orderHash.ts` and `orders/hashCalibration.ts` (2026-12-05, P33 of the split-order plan, S35) check the order engine
against on-chain order hashes. The exchange's fill event carries the order hash, maker and taker as indexed topics; for a
wallet's taker fill its own order is the event that names it as maker. Reading the chain is not done on the server: the
research script `scripts/order-hash-calibrate.ts` pulls a sample from `/api/admin/orders/hash-calibration?sample=1`
(≤ 200 closed orders from the last 7 days with their taker fills), reads receipts from public Polygon nodes, counts orders
that are consistent, split across orders of the same wallet and token, merged from several order hashes, or unknown, and
posts the counts back into `order_hash_calibration` (one row per run, 90 days) for a `/manage` card.

`marketBook.ts` (2026-11-14, charting item V11) is the market card's section 10, order book depth
(`/api/market/[conditionId]/book?outcome=i`, page-only, not in the contract). Like section 03 it reads upstream only
when the visitor clicks: one CLOB `/book` for that outcome's token (looked up in `market_meta`), cached 15 seconds per
token, parsed with best levels first whatever order CLOB sends, same prices merged, at most 400 levels a side. A
settled market is not read. Nothing is stored, so there is no history of order walls.

`personalEvents.ts` gives personal watch rules (`notifications.ts`, the 30-second notification cycle in
`notificationDelivery.ts`) five research readings from the display-only pages, and only them: Discord channel
routes do not carry these five (their research kinds are the daily digest, `moves`, and the market overview, `overview`, both below). Each is built from local tables by the time this site learned
of it, so the cycle's cursor (looking back 120 seconds, deduplicated by event key) never skips one. Holding
moves come from `smart_position_moves`: opens, adds and trims at their snapshot, exits only once
`confirmed_at` is set. Settlement progress comes from `settlement_changes`, pushing challenge windows,
challenges, UMA votes and on-chain resolution with the board's two sides (not a resolution this site first saw
already done). A combo fill is pushed once its legs
are known, at the later of when the trade feed delivered it (`combo_fills.seen_at`) and when its legs were first
read, and a rule's market id matches any leg. A big win is pushed when this site first saw it on a winners board
(`big_win_sightings`). A split-buy tier crossing is pushed when the engine records it in `accum_alerts`. Every message opens with 「研究读数，不是信号」 and ends with 不进战绩, has a plain copy
for Telegram and the inbox and a Discord copy (escaped, links without previews, local times), and nothing
reaches `/record`, the scorecard or any signal.
`bigWinSightings.ts` keeps that first sighting: each winners snapshot the pages and `/api/big-winners` compose
logs its wins (`lib/winnersService.ts`, no extra upstream call), and while anyone wants big-winner readings
(an active rule picking big winners or the daily digest, or a digest outlet that is on) the engine reads today's
site-wide board itself every 30 minutes, so a quiet site misses none. The leads of `winnerLeads.ts` are still
logged from page views only, so their sampling does not change mid-study.

`smartMoneyDigest.ts` is the daily summary of the same display-only data, 「聪明钱动向」 (kind `moves`): for
the previous UTC day, the market sides pool wallets added to and trimmed most (`smart_position_moves`, exits
only once confirmed), the markets where open interest grew with new money (the `/pulse` tab 06 reading over
that day's two snapshots, binary markets only; a day whose snapshots or volume are incomplete says so instead),
the largest combo fill with its legs, and the big wins settled that day checked against this site's own earlier
records (the `/discovery` backtrack). It reads local tables only; a section that fails is logged and left out,
and a day with nothing in any section is not posted. Telegram targets with the `moves` switch get it at
14:00 UTC with the other content posts (`tgContent.ts`, one claim per day); Discord channel routes of kind
`moves` and personal rules that pick it get the same day under the event key `moves:<day>`, as a shorter copy
(top two per section, links only at the end). Its seven-day version is the X weekly post's second image
(`/api/og/weekly-moves`, English, 204 when the week is empty). Every outlet starts off: the Telegram switch,
the route the Discord guild setup creates in the daily-brief channel (paused), and the X `weeklyMoves` switch.
Every copy opens with 「研究读数，不是信号」 and ends with 不进战绩 (`researchCopy.ts`, shared with the personal
readings), and nothing reaches `/record`, the scorecard or any signal.

`overviewDigest.ts` (2026-11-12) is the market overview, 「全站总览」 (kind `overview`): one post every four hours
(UTC 00, 04, 08, 12, 16 and 20, sent 10 minutes past the hour, once the hour just ended has been read in full) that
folds the top of the home dashboard into a message. It holds the KPI strip as `overview.ts` reads it, the five binary
markets with $10,000 or more of 24-hour volume whose price moved most over the board's 4-hour change (`rankMovers`,
the home movers' ranking with a higher floor, since a channel post names markets to everyone), and the five markets
with the largest net flow toward one outcome among fills of $2,000 and over in the last four whole hours (`/flow`'s
4-hour reading, said to be a lower bound when an hour is not fully read). It reads local tables only. A slot is built
once, by whichever outlet asks first, and frozen in `config` (`overview_digest`), so the Telegram post, the Discord
event and the personal rules carry the same numbers and the Discord pass does not reread a thousand markets every
few seconds. A stale snapshot (20 minutes without a complete round) is not built and is looked at again a minute
later; a slot that cannot be posted within the hour after its time is skipped, never sent late. Telegram targets with
the `overview` switch get it from `tgContent.ts` (claimed once per slot); Discord channel routes of kind `overview`
(the guild setup adds one, paused, in the daily-brief channel) and personal rules that pick it get the event
`overview:<slot>`, a shorter copy with titles cut to fit. A rule with categories or a minimum never matches it, since
the overview has neither. Every outlet starts off. Every copy opens with 「行情总览，不是信号」 and ends with the
research footer, and nothing reaches `/record`, the scorecard or any signal.

`marketAlerts.ts` (2026-11-11, pure rules in `marketAlertRules.ts`) is the one kind of personal rule whose
threshold belongs to the rule, so there is no site-wide event to filter: price crosses (one outcome's price above
or below a line, for one named market), 1-hour moves (gamma's one-hour change of the first outcome's price, in
percentage points, up, down or either) and volume surges (24-hour volume over the 7-day daily average, with the home
surge board's ratio and floors). Right after each market snapshot round the engine reads that round's
`market_latest` rows (seen since the round's `series_sweep.started_at`) and, for markets a rule names that are not
in the round, asks gamma by id (`/markets/keyset?condition_ids=`, 20 at a time, at most 100 a round within 20
seconds, taking turns past the cap; meter label `marketAlerts`), keeping those readings in `market_alert_quotes`
for a day. Each rule, kind and market has one edge-triggered row in `market_alert_state`: above or below the line
(or over the threshold or not), the last reading, when it last fired. The first round after a rule is saved,
edited or resumed only records (a marker row holds the rule's `startsAt`); a price cross needs a previous reading;
a market that fired stays quiet for an hour. Rules without a market scan the round minus short-window markets and
anything under $10k of 24-hour volume, then apply the rule's categories and minimum (24-hour volume). The markets one
rule hits for one kind in one round become one event (`market_alert:<kind>:<rule>:<round>`, up to 10 listed) that
carries `ruleId`, so `matchWatchRule` gives it to that rule only, and from there it takes the ordinary path
(`enqueueNotifications`: plan limits, the free inbox delay, Telegram and Discord DMs). Channel routes, `/record`,
the scorecard and signals never see these; every copy says 「行情提醒，不是信号」 and ends with the research footer.

The fourth kind, open-interest changes (2026-11-12), uses the same state, priming, cooldown and message path. Its
reading is the hourly open-interest loop's newest `market_latest.oi` (fresh within `BOARD_OI_FRESH_SEC`, as on
`/markets`) against `series_market_1h.oi` 1, 4 or 24 hours before the reading's hour, the arithmetic of the board's
OI change columns; the hourly bars are read only when some rule has this kind. Only binary markets the hourly loop
reads (the top 500) have one: negative-risk and short-window markets are skipped, a change under $10,000 never
counts, and a market a rule names outside the top 500 has no reading. Gamma's market rows carry no open interest,
so a rule with only this kind causes no by-id lookups. A message about several markets links to `/oi`.

`webPush.ts` (2026-12-11, W14 of the 12-11 brainstorm) is the third private channel, next to Telegram and Discord DMs:
browser push. A member turns it on per browser under `/me → 账号连接` (`WebPushCard.tsx` registers `/sw.js` and
subscribes with the server's VAPID public key; `/api/me/push` stores the subscription in `push_subscriptions`, up to 10
devices an account, endpoints only on the push services' own https hosts, so the server can never be pointed at an
internal address). A rule opts in with its own `webPush` boolean, not a `channels` value, so code from before this
change still parses every rule (it drops the field and keeps the rule's other channels). `enqueueNotifications` adds a
`webpush` job when a matching rule has it; the drain's recipient is the user id, and `sendWebPushToUser` encrypts the
payload per device (RFC 8291 aes128gcm; the module matches the RFC's appendix A vector byte for byte) and signs a
VAPID ES256 token (RFC 8292). No npm dependency. One device accepting counts as sent; 404/410 deletes that device,
three 401/403 in a row delete it too (the server's keys changed), 429/5xx retry on the push service's `retry-after`.
A repeated push shows once: the notification's `tag` is the event key. Off unless `WEB_PUSH_PUBLIC_KEY` and
`WEB_PUSH_PRIVATE_KEY` are set (`npm run web-push-keys`). The Docker runner copies no `public/`, so the worker
(`/sw.js`, source in `webPushWorker.ts`), the manifest (`app/manifest.ts`) and the icons (`/api/pwa-icon`) are routes.

`onboarding.ts` (2026-12-11, W17) backs the home page's 「三步用起来」 card (`app/home/OnboardingCard.tsx`, rules in
`onboardingView.ts`): add a market to the watchlist, create a personal rule, connect a push channel. Step one is read in
the browser (the watchlist never leaves it); steps two and three come from `/api/me/onboarding` (rules on the account;
Telegram linked, a Discord identity or a browser-push device). The card hides once dismissed or after showing 「都做完了」
once (`ww.onboarding` in localStorage). Nothing is recorded for visitors who are not signed in. For signed-in accounts
the card records, once each, that it was shown, that the browser had a watchlist, and a dismissal (`user_onboarding`, one
row per account, account state). `/manage → 订阅者` reads the activation rates from that table and the account tables
(`/api/admin/activation`): per signup cohort (7 days, 30 days, all) and for accounts that saw the card, how many created
a rule, connected a channel, did both (activated), and have an active rule that pushes outside the site.

`pageVisits.ts` (2026-12-24, R14) counts how often each kind of page is opened: `app/VisitCounter.tsx` (in the root
layout) turns the pathname into a route pattern with `routeOf` (`pageRoutes.ts`, a client-safe list of every page except
`/manage`, held to the files under `app/` by a test) and posts that pattern alone to `/api/visit` one second after the
page opens. `page_visits` has a UTC day, a route and a number, nothing about the visitor. `/api/visit` always answers 204
and ignores patterns it does not know. `/manage → 对外产出 → 页面访问` (`/api/admin/page-visits`) sums the last 14 finished
days and, once 14 full days exist, marks menu pages below 1% of all visits. A new page needs an entry in `PAGE_ROUTES`.

**Whale stories (`lib/story.ts`).** Once a day after 01:00 UTC the delivery loop calls `maybeDailyStory()`: candidates
come from the order engine's tables (`storyCandidates`, no upstream), the best five are recounted from `/v2/trades` for
that wallet and market (`storyNumbers`; fills below the feed's floor only show up there), and the one that scores
highest after the recount is frozen in `whale_stories` as a draft. A draft opens only with its `preview_key`, on `/story/<date>` and `/api/og/story` alike.
The operator's message goes out through the `ops` kind; `/manage` publishes, skips or withdraws. The outcome plays no
part in the score. `settleStories()` fills in the result once an hour for unsettled ones. Wording lives in
`lib/storyText.ts`; the share image (`lib/storyImage.tsx`) uses a cut of Noto Sans SC in `lib/storyFonts/` so that it
renders without fetching a font, and `scripts/story-font.py` cuts it again when new Chinese text is added.

### H. Telegram

`telegram.ts` · `tgFormat.ts` · `tgTargets.ts` · `telegramHealth.ts` · `botCommands.ts` · `botWallet.ts` ·
`botHoldings.ts`

`telegram.ts` classifies failures: a 4xx that is not 429 becomes a `TelegramPermanentError`, so one poison
message cannot wedge the queue behind infinite retries. `tgTargets.ts` promotes the old single
env-configured bot+channel into manageable rows (per-kind switches, per-target delay, pause flag) and
falls back to env when the table is empty — that fallback is a production safety line, because an upgrade
must never silently stop the push. `telegramHealth.ts` counts consecutive failures in `config`, pushes a
self-diagnosis at 3, and **rethrows the original error** so upstream claim-rollback semantics survive.
Order pushes (S11) add `sendMessageWithId`, which returns the message id and can reply to a message, and
`editMessageText`, which answers `ok`, `unchanged` or `gone`; both keep `sendMessage`'s retries, rate-limit waits
and error classes. `makeOrderSender` posts to every target subscribed to large alerts (resolved on every call) and
edits the messages registered in `order_messages`, marking one `dead` when it is gone.
The admin route checks the switches against `TgKindsPatch`, built from `DEFAULT_TG_KINDS`, so a new kind's
switch cannot be stripped silently (a hand-written list dropped the cohort, pulse, scorecard and weekly
switches until 2026-11-04; X's switches are checked the same way).
`botCommands.ts` makes the bot bidirectional: DM a market link, slug, or conditionId and get a card back.
Since 2026-11-04 a wallet address works too (bare, as a `polymarket.com/profile/0x…` link, or after `/wallet`):
`botWallet.ts` answers with a wallet card: the wallet's standing here (whitelist, pool or candidate, with the
score and its band, as the dossier shows them), the settled record, the P&L breakdown and the largest open
positions. It reads through the dossier's shared services (`getWalletStats` and its 24-hour cache,
`getWalletPnlView` and its 10-minute cache, one `/v2/positions` page cached for 60 seconds) and charges the same
two buckets, `wallet-profile` and `wallet-pnl`, both tiers, always on. A chat linked to a site account spends that
account's budget at its plan's multiplier, shared with the web and Discord; any other chat spends `tg:<chatId>` at
the anonymous multiplier. When a bucket is spent, or the engine is unhealthy, the sections behind it make no
upstream request: the card reads the local caches and the pool snapshot instead and says which sections are not
live. The card never lists the site's alerts on that wallet: the bot does not know the reader's plan, and the
free tier's public delay has to hold. `/holdings` (`botHoldings.ts`) answers with the holdings board's top five
under the page's default filter, with their resolution progress, from local tables only. A wallet card counts
against the per-cycle card cap like a market card; `/holdings` does not.

### I. X (Twitter) broadcast

`xBroadcast.ts` · `xComposer.ts` · `xPublisher.ts` · `xOauth.ts` · `xAccounts.ts` · `xQuota.ts` ·
`xSettings.ts` · `xPregame.ts` · `xSettled.ts` · `xWeekly.ts` · `weeklyArchive.ts`

A pure _consumer_ of the `alerts` table, physically isolated from the Telegram path — any X failure is
logged and dropped, never propagated. `xComposer` is template-only and enforces two hard invariants: ≤280
characters, and no URL except in the weekly post, because a link post costs $0.20 against $0.015 for text.
`xQuota` is a local fail-closed ledger where both `claimed` and `posted` rows count against the budget
(an orphaned claim should over-charge, never under-charge). `xAccounts` / `xOauth` implement 3-legged
OAuth 1.0a with credentials re-resolved every cycle, so switching the broadcast account in `/manage` takes
effect within 60s and never requires a restart. `xSettled` replies to the project's own earlier signal
posts with the settled result — wins and losses both. The weekly post can carry a second image, the seven-day
smart-money digest (`weeklyMoves`, off by default), fetched after the report card: a 204 (nothing that week) or
a failure posts the report card alone, and either way it is one post at the same cost.

`weeklyArchive.ts` (2026-12-11, W15) freezes each Monday-to-Sunday (UTC) week of the weekly report into
`weekly_reports` (one row a week, permanent) after Monday 01:00 UTC, on the engine's 30-second delivery loop; the
first run backfills eight weeks, weeks with nothing settled get no row, and a frozen week is never rewritten. Each
row holds the same scorecard as the Telegram and X weekly posts plus the week's ten biggest settled positions by
absolute P&L, both limited to tiers shown on the strategy center and never shadow tiers. `/weekly` lists the weeks
and `/weekly/<Monday's date>` shows one (server-rendered, in the sitemap); `/api/og/weekly?week=<date>` draws its
share image and answers 404 for a week that is not frozen. The Telegram and X weekly posts read the frozen week when
it exists, so all three outlets show the same numbers, and link its page; without it they compute the past seven
days as before.

### J. Operations and hardening

`heartbeat.ts` · `health.ts` · `displayLoops.ts` · `upstreamLag.ts` · `dbBackup.ts` · `storageLedger.ts` ·
`storageLedgerRun.ts` · `storageRules.ts` · `apiGuard.ts` · `upstreamCanary.ts` · `upstreamCanaryProbes.ts`

`beat(db, loop)` is called after a cycle _completes_, not when it is scheduled, and rolls counters by UTC
day. `evaluateHealth` marks a loop stale past its own threshold (alert 300s, consensus 1200s,
outcome_backfill 2100s, delivery 600s, market_daily 10800s, updown_sim 300s, everything else 3600s) and — importantly — also fails when an
expected loop has _never_ beaten and the process has been up longer than that loop's threshold. That third
condition is the one that catches the worst failure mode: a loop that throws on every single pass writes
no heartbeat row at all, so "the rows we have are fresh" would otherwise rate a total outage as healthy.
`delivery` is in `CONDITIONAL_LOOPS` and exempt from the never-beaten check, because an install without
Telegram credentials legitimately never starts it.

`displayLoops.ts` covers the loops that deliberately have no heartbeat because they feed display pages only
(holdings snapshot, combos, open-interest snapshot, settlement progress of the top holdings, the 5-minute market
snapshot): for each, the last run from its own `config` row (the market snapshot's from the newest
`series_sweep` row), how much
of it failed (wallets, leg lookups or markets), and when the data behind its page last updated. Stale uses
the line each page already uses to call itself stale (3 hours of holdings snapshot, 15 minutes without a
combo feed read, no open-interest day by 04:00 UTC the day after, 30 minutes without a settlement round that
succeeded, 20 minutes since the newest `market_latest` row was read); a loop with no success yet gets the same
grace from the engine start, and none at all if the engine has never run on this database.
`/api/display-loops` serves it and `/status` shows it as its own block. It is not in `/api/health` and does
not change the badge: a stale display loop freezes a page, not delivery. The holdings validation loop is left
out because its report lives behind the operator token, which already flags it after 3 hours.
`upstreamLag.ts` keeps the 24-hour history behind the upstream-lag curve: the engine asks `/v2/status` once
a minute (5 seconds past the minute) and writes one row per minute into `upstream_lag` with the same verdict
`upstreamStatus.ts` gives, storing the lag only when it was measured; rows older than 24 hours are deleted as
new ones arrive. `/api/upstream/history` reads it back with a summary (median and maximum over measured
minutes only) and the runs of slow, unmeasured and missing minutes, where missing means no row: the engine
was not asking.

`dbBackup.ts` uses better-sqlite3's online backup API (WAL-safe, non-blocking) once per UTC day, writes to
`${dest}.tmp` and renames, keeps the newest 7, and only marks the day _after_ a successful snapshot. No
cron, no sidecar — deploying the image is enough to have backups.

`storageLedger.ts` (2026-11-06) is the storage ledger on the `/manage` health tab. Once per UTC day (the first
hourly check that finds the day unmeasured; the first check runs six minutes after start) each table's rows are
counted (`COUNT(*)`) and its size measured with SQLite's `dbstat` virtual table, one B-tree at a time by name, the
table together with its indexes. It also records the page size, page count and free pages, the main file and the
WAL, the daily backups and the free space on the volume, and keeps it all in `storage_ledger` and
`storage_ledger_runs` for 90 days. A failure that stops the whole run (no `dbstat`) does not mark the day; one table
that fails is recorded as unmeasured and the rest go on.

Since 2026-11-10 the measuring runs in a child process (`storageLedgerRun.ts`, `scripts/measure-storage.ts`):
counting rows and `dbstat` both walk a whole B-tree, better-sqlite3 is synchronous, and the engine shares the web
process, so one table of a few hundred megabytes would stall the 4-second alert loop and every page for seconds.
The engine spawns `npx --no-install tsx scripts/measure-storage.ts <db>` (the same shape as the walk-forward
button), which opens its own connection, writes the day into the ledger and exits; the engine waits for it (10
minutes at most) and logs its last line. If the child cannot start at all the engine measures in-process as it did
before; if it starts but does not finish, the next hourly check tries again, and after three such failures in one
day the engine measures in-process so the ledger never skips a day. After each check the engine also looks at the
newest measurement's free disk space: under 20% (`DISK_LOW_RATIO` in `storageRules.ts`, the same line the card
turns amber at) it sends one ops notification per measurement, with the free space, the database and backup sizes
and the recent daily growth. The report (`/api/admin/storage`, zero upstream, read-only: opening the page never starts a scan) lists
the tables by size with their change since the measurement at least 7 days earlier (or the earliest one, labelled
with the real span; a table that did not exist then counts from zero), and checks every table with a retention rule.
There are eighteen, the archives first (`smart_positions_daily` 180 days, `combo_fills` 90, `market_oi` 35, and
since 2026-11-10 the hourly market bars, `series_market_1h`, the hourly whale-flow buckets, `series_flow_1h`, and
the wallet rows of the settlement wipe-out record, `settle_wipeout_loser`, 400 each); each keep comes from its
owning module's constant. A table reads as filling, as full, or,
once its oldest row is more than 3 days past its keep, as overdue (the prune runs on that table's own loop, which
the card names); for one still filling, the report extrapolates its size at full retention from its average daily
intake so far.
Display only: it changes no prune and no published number.

The upstream contract canary (`upstreamCanary.ts` for the verdict and the report, `upstreamCanaryProbes.ts`
for the probes) asks one question every day: can this site's own code still read each Polymarket route it
depends on? It runs in GitHub Actions (`.github/workflows/upstream-canary.yml`, `npm run canary`), not in the
engine, so it spends none of the site's upstream budget and still reports when the site itself is down. Its
36 probes call the site's own fetchers rather than a second copy of the schemas, while a recorder stands in
for the global `fetch` and keeps each exchange's status, deprecation headers, raw row count and first raw row.
A probe **fails** when a fetcher can no longer read its route: a final non-2xx or network error after the
retries, a required field gone, rows the upstream sent that the parser dropped, or units that moved (a price
outside 0–1, a timestamp that is not in seconds, a `$5,000` cash filter answering smaller fills). A gamma
probe also fails when its fetcher had to fall back to a deprecated route, even though the data arrived. It **warns**
when the route still reads but someone should look: a `Deprecation`, `Sunset` or `Warning` header, a feed
that stopped moving, a WebSocket that stays silent, one of the two Polygon RPCs down, or an entry in the
official changelog that names something this site reads (or says deprecate, retire, sunset, breaking), is
newer than the last one reviewed (`CHANGELOG_SEEN_THROUGH`) and is at most a week old.
Probes take their samples from earlier probes (a market and a wallet from the large-trade feed, a wallet
from the weekly profit board, a settled market from big winners, a token from the BTC Up/Down discovery),
so when a sample is missing the probes that need it are skipped with the reason instead of failing twice.
One probe, `gamma-keyset-diff`, asks the deprecated gamma routes on purpose while they still answer: the
same five kinds of query go to both versions (a batch of condition ids, a settled market, a market slug, a
batch of event slugs, the closed feed plus its second keyset page) and the rows are compared on the fields
the parsers read and that do not move between two requests. Keyset missing a market or an event the old
route returned fails; extra rows, differing fields, a closed feed whose first pages overlap less than 80%, or
a second page that repeats or is newer than the first warn. Spellings the parsers read the same (a
stringified array, either timestamp format, key order) are not differences. The deprecation headers it meets
are expected and only noted, and when the old routes stop answering it only warns: that is the cue to delete
the fallback and the probe.
Three probes (2026-11-10) cover what the market snapshots read. `gamma-top-list` walks two pages of the
volume-sorted keyset list through the snapshot's own reader and fails when the walk errors, when closed markets
come back without being asked for, when over 10% of the rows repeat an earlier page or sit out of descending
order, or when price, 24-hour volume, cumulative volume, event or outcome names read on under 90% of the rows;
thin liquidity, spread, end time, event open interest, 24-hour change, UMA status or fee rates only warn.
`oi-global` reads the site-wide row of `/v2/oi`, and `rpc-supply` the PUSD total supply from each Polygon RPC
(one RPC down warns, all of them down fails).
The report goes to the run summary; runs on `main` also keep one issue labelled `upstream-canary` in step
with it — opened on the first failure or warning, rewritten every day, commented on only when the set of
finding codes changes, closed by the first clean run. The pull-request trigger runs only on changes to the
canary itself and never touches the issue.

### K. Infrastructure and utilities

`db.ts` · `config.ts` · `mapLimit.ts` · `promiseCache.ts` · `packedJson.ts` · `scanFloor.ts` · `scanWindow.ts` ·
`categoryLabel.ts` · `markdownDoc.ts` · `seo.ts`

`db.ts` is the single entry point for creating and migrating the schema: `openDb` runs its own 57
`CREATE TABLE` statements plus version-gated `ALTER`/re-seed steps keyed off `config` markers, then the five
schema modules for identity, Discord, billing, notifications and Up/Down (34 more tables). `config.ts` parses env with zod and
_warns and defaults_ on bad values instead of throwing — with a floor of 1000ms on `POLL_INTERVAL_MS`,
because a `NaN` there turns a 4-second poll into a ~1ms busy loop against the trade API.
`promiseCache.ts` caches the in-flight promise, not just the result, so a cold cache under concurrency
collapses to one upstream fetch instead of a stampede. An optional size bound evicts the oldest key first,
for caches keyed by something anyone can enumerate, such as wallet addresses.
`packedJson.ts` is for a large JSON response that many visitors poll: serialize once, gzip once, then answer every
request from those bytes, with a weak ETag so an unchanged body costs a 304. The route compresses its own response
because `next start` does not: Next 16.2.9 appends a route handler's headers to the Node response one by one,
which stores `Content-Type` as an array, and its bundled compression middleware only recognizes a string there,
so pages and static files are compressed and every `/api/*` response goes out as is. Whether a compressing proxy
sits in front of the container is not something this repository controls. A response that already carries
`Content-Encoding` passes through both untouched. Twelve routes use it so far: `/api/markets` (about 1 MB of
JSON, 215 KB gzipped), `/api/overview` (about 70 KB, 17 KB gzipped), `/api/whale-feed` (about 34 KB, 6 KB
gzipped, polled every 30 seconds), `/api/calendar` (about 190 KB, 23 KB gzipped, for
400 markets in the window), `/api/category` (6 to 12 KB, 2 to 3 KB gzipped: small, but polled by every open
category page), `/api/heatmap` (about 85 KB, 19 KB gzipped for all categories; 40 to 65 KB, 7 to 13 KB gzipped
for one), `/api/yield` (about 115 KB, 21 KB gzipped, for 184 endgame markets and 26 sets in a seeded database:
roughly 0.55 KB a row), `/api/events` (about 410 KB, 79 KB gzipped, for 594 events over 964 markets in a seeded
database with random condition ids; the ids, which barely compress, are about a third of the gzipped bytes) and
`/api/whales` (about 152 KB, 29 KB gzipped, for 100 pool wallets, the four 100-row boards and 4 weeks of whale-flow
hours in a seeded database: roughly 0.45 KB a pool wallet, 0.22 KB a board row and 17 KB, 8 KB gzipped, for the
flow, whose 3 × 672 hourly figures barely compress; with a 300-wallet pool it measured 223 KB, 34 KB gzipped,
before the flow was added), `/api/oi` (about 164 KB, 35 KB gzipped, for 300 binary markets and 40 days of site-wide readings in a seeded database: roughly 0.48 KB a market with its four windows, plus 20 KB, 8 KB gzipped, for the site-wide part and its three chart series), `/api/flow` (about 565 KB, 88 KB gzipped, for the 24-hour window over 940 markets and 35 days of hours in a seeded database: roughly 0.56 KB, 74 bytes gzipped, a market with its three layers and holdings, plus 40 KB, 17 KB gzipped, for the 720 hourly cells and the daily series; 276 KB, 48 KB gzipped, for 1 hour and 596 KB, 105 KB gzipped, for 7 days) and `/api/wipeouts` (about 117 KB, 22 KB gzipped, for the 24-hour window over 151 settled markets and 33 days of records in a seeded database: roughly 0.6 KB, 98 bytes gzipped, a market with its largest loser, plus 9 KB, 1.4 KB gzipped, for the 20 largest losses and 14 KB, 5.5 KB gzipped, for the 720 hourly cells and the daily series; 694 KB, 109 KB gzipped, for 7 days over 1,092 markets), `/api/volume` (about 10.6 KB, 2.3 KB gzipped, for 77 days of the site in a seeded database: roughly 137 bytes a day, so about 55 KB, 12 KB gzipped, at the 400-day cap; a category's is the same size), `/api/market/[conditionId]/volume` (the same per day, from the market's first fill) and `/api/holdings/positions` (about 1.1 MB, 200 KB gzipped, at the 5,000-row cap for the $1k floor over 288 wallets and 399 markets in a seeded database: roughly 0.22 KB, 39 bytes gzipped, a position, with random wallet addresses that barely compress; 609 KB, 108 KB gzipped, for the 2,255 positions of the default $10k floor), and the five data API routes, which
keep their packed responses in `createPackedCache`, a 60-second cache bounded in bytes (raw plus gzipped) that drops
the oldest entries first and never stores one larger than the bound: `/api/data/markets` (about 96 KB, 15 KB gzipped,
for the default 100 rows and 959 KB, 118 KB gzipped, for 1,000 in a seeded database: roughly 0.96 KB, 118 bytes gzipped,
a row; 4 MB), `/api/data/markets/{cid}/history` (about 0.41 KB, 54 bytes gzipped, an hourly bar with its flow, so about
0.9 MB, 117 KB gzipped, for paid's 90 days and 4 MB, 0.5 MB gzipped, for dev's 400; 16 MB), `/api/data/site` (about
0.4 KB, 76 bytes gzipped, an hourly point, so about 3.8 MB, 0.7 MB gzipped, for dev's 400 days; 16 MB),
`/api/data/categories` (2.3 KB, 0.7 KB gzipped, for 7 daily points of 8 categories; 4 MB) and `/api/data/whales`
(about 136 KB, 20 KB gzipped, for 100 pool wallets and the four 100-row boards; 4 MB). `seo.ts` carries an architectural red line stated in its header: the SEO layer
reads local SQLite only and must never trigger an upstream request, because a crawler taking thousands of pages a
day would otherwise exhaust the same API budget the engine runs on. `pageFacts.ts` (2026-12-24, R15) follows the same
rule: it reads the "Key facts" at the end of market, wallet and event pages (`app/PageFacts.tsx`) from the alerts of the
last 30 days and the latest market snapshot, so the numbers are in the first response without scripts. Wallet lookups
use `idx_alerts_wallet`, an index on the `ALERT_WALLET_EXPR` expression.

**Demo mode (`lib/demo/`).** `WHALEWATCH_DEMO=1`, or `npm run demo`, serves an invented world instead of recording the
real one. `scripts/dev-server.mjs` points `DASH_DB` at `whalewatch-demo.sqlite` before Next starts, and
`instrumentation.ts` calls `startDemo()` in place of the engine. `world.ts` is a pure function of the start time (events,
markets, wallets; every slug starts with `demo-`, every address with `0xde30`), `seed.ts` writes it into the tables the
engine would have written, and a one-minute tick keeps heartbeats and snapshots fresh. `offlineFetch.ts` sits in front of
the global `fetch`: requests to Polymarket are answered from the same world (`upstream.ts`), every other host is refused.
A database without the demo marker in `config` is never replaced.

### L. Bilingual dictionary

`lib/i18n/core.ts` · `lib/i18n/paths.ts` + `lib/i18n/dict/*` (one shard per page and the `index.ts` merge point)

Isomorphic, dependency-free zh/en layer where the **Chinese source string is the key**: `t("已结算胜率")`
returns itself in zh, looks up the dictionary in en, and falls back to Chinese for a missing translation.
Dictionaries are sharded per page so translation work parallelizes; `dict/index.ts` is the single merge
point.

The server renders with the whole dictionary (`fullDict.ts`); the browser does not get it. In browser builds
`scripts/i18n/client-dict-loader.cjs` (registered in `next.config.mjs` for webpack and Turbopack) looks up the
Chinese literals of each module in the dictionary and appends their English to that module as a
`registerText({…})` call into `registry.ts`, so a translation is split exactly the way the code is and is there
before the first render. Only literals can be found: a file that shows Chinese coming from an API names the
file holding it (`// @i18n-from ../lib/walletTags.ts`), and one that shows composed labels names their beginning
(`// @i18n-prefix 🏅 分类榜·`). A line the loader missed is not shown untranslated for long: the first miss fetches the
whole dictionary as a separate chunk and re-renders, and `next dev` prints
`[i18n] not in this page's dictionary: …` in the console.

**English addresses (2026-12-24, R15).** `/en/markets` is served by the page at `/markets`: `proxy.ts` rewrites it and
puts the language and the path without `/en` in two request headers (`x-ww-lang`, `x-ww-path`; both are overwritten on
every request, so a visitor cannot set them). `requestLang` gives such a request English whatever the cookie says. The
rules are in `paths.ts`; `/api`, `/me`, `/login`, `/manage`, `/embed` and a few files have no English address and
`/en/…` redirects to the plain one. Code writes links without `/en`: `Link` and `SiteA` in `app/Link.tsx` add it when the
open page is under `/en`, `localPath` from `useLang()` does the same for `router.push` and `window.open`, and
`useSitePath()` gives the pathname without it. `app/siteLink.test.ts` fails on `next/link` or a plain `<a href="/…">`
outside those files. For search engines the root layout sets `metadataBase` to `…/en`, so a page's relative canonical
becomes its own English address, and writes the `hreflang` links; `app/langMeta.ts` keeps the English half of a title
and description. A share image needs a full address, or it would be joined to `/en` too.

### M. Theme

`lib/theme.ts` · `app/theme.tsx` · the token blocks of `app/globals.css`

Light and dark, with "follow the system" as the default. The server knows a visitor's theme the same way it
knows their language: a cookie read in the root layout. `ww_theme` holds `light` or `dark` and is rendered as
`<html data-theme>`; no cookie means no attribute, and a `prefers-color-scheme` media query decides. That
keeps the first frame right with no inline script, and costs nothing new, since the layout already reads
cookies for the language and the session (every page is dynamic anyway). All colors are `--ww-*` custom
properties, so switching re-renders nothing: the attribute changes and the page repaints. The dark values exist
twice in `globals.css` (media query and attribute); `app/themeTokens.test.ts` keeps the two copies identical
and fails on any color literal outside the token blocks. The rules for choosing values are in
[DESIGN.md](DESIGN.md). The embed cards (`lib/embedCards.ts`) have their own palette and are not part of this.

## Worker loops

The loops in `worker/embeddedEngine.ts` self-schedule with `setTimeout` (not `setInterval`), so a
slow cycle delays the next one instead of stacking. First runs are staggered to avoid a startup thundering
herd against the shared upstream budget.

| Loop                | First run | Cadence                                       | Responsibility                                                                                                                                                                                                                                                                                                                                                                 | Heartbeat          |
| :------------------ | :-------- | :-------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------- |
| `alert`             | immediate | `POLL_INTERVAL_MS`, default 4s (min 1s)       | Fetch `/trades` at `min(minUsd, $10k)` (with the order engine on, at most `floorUsd`, $2,000) — 250 rows × up to 4 pages, stopping early once a page contains already-seen rows — run `runAlertCycle`, push, persist; hand the same fills to the order engine (heartbeat `orders`), then send and edit order pushes when they are on (`lib/orders/delivery.ts`; the per-fill rule then pushes nothing). Also carries the day-gated daily leaderboard seed, discovery run, `seen_trades`, `order_fills` and `order_messages` prune, and 🩺 self-check.                                                                                                       | `alert`            |
| `consensus`         | 30s       | 5 min                                         | One 6-hour, $2k-floor deep trade window shared by seven consumers: consensus detection + push, firehose evidence collection (and, since P23, the order comparison in `discovery_order_compare`), `runFollowCycle` (all 27 strategies open/settle, the shadow tier included), `runCohortCycle` (new-wallet cohorts), `runAccumCycle` (split-buy tier crossings, `accum_alerts`), `runFlowBuckets` (hourly whale-flow buckets in `series_flow_1h`, display only) and `runGapStats` (daily fill-gap counts in `order_gap_stats`, calibration only); then `projectBusSignals`.                                                                                         | `consensus`        |
| `evidence backfill` | 60s       | 6 h                                           | Fill in gamma market context for candidate evidence rows written before the columns existed. A free no-op in steady state; the slow cadence exists only to retry transient gamma failures.                                                                                                                                                                                     | none               |
| `outcome backfill`  | 90s       | 10 min                                        | Rotate through non-terminal alerts filling 10-minute, 1h and 24h follow-through and settlement, and for buy alerts of the large and smart kinds since 2026-12-03 the 1, 5 and 15-minute prices (one request for the three). Same carrier also settles split-buy tier crossings in `accum_alerts` (at most 200 markets a cycle from cached gamma metadata), runs the exit-counterfactual backfill (≤5 upstream calls per cycle) and the daily SQLite snapshot.                                                                                                                                                                          | `outcome_backfill` |
| `bot`               | 10s       | 2s gap (20s long-poll)                        | Telegram `getUpdates`; replies to a pasted link/slug/conditionId with a market card. Only starts when Telegram creds are present. Single-consumer per bot token.                                                                                                                                                                                                               | none               |
| `x broadcast`       | 45s       | 60s (pregame every 10 min, weekly on Mondays) | Consume `alerts` as a post queue; re-resolve X credentials each cycle. Only starts when `X_API_KEY` + `X_API_SECRET` are set.                                                                                                                                                                                                                                                  | `x_broadcast`      |
| `market daily`      | 150s      | 30 min                                        | Poll "has yesterday been aggregated yet"; at most one deep 24h fetch per UTC day builds `market_daily`, the sole base for /pulse, the conviction index and the daily pulse posts. Beats only on a cycle that did not throw, so repeated aggregation failure turns the loop red instead of failing silently.                                                                    | `market_daily`     |
| `smart positions`   | 200s      | 10 min check; a snapshot every hour, or 10 min after a pass that fetched no wallet | One `/v2/positions` request per pool wallet (market makers excluded, three at a time) into `smart_positions`; the day's market sides held by ≥2 wallets are rewritten into `smart_positions_daily`; each wallet's read is diffed against its previous one into `smart_position_moves` (`lib/positionMoves.ts`). Feeds `/holdings` only. Deliberately has no heartbeat: it is display only, and a beating loop without a threshold of its own falls back to the 1-hour default, so one slow pass would fail `/api/health` and freeze signal delivery. The page judges staleness from the snapshot time, and `/status` shows the last run and the data age (`lib/displayLoops.ts`). | none               |
| `combos`            | 220s      | 60s                                           | Read the trade feed's new combo fills (≥$1,000, newest page back to the last fill seen, at most 4 pages of 250) into `combo_fills`; look up the legs of up to 30 new combos and refresh up to 15 unsettled ones through the trading wallet (`/v2/positions/combos` + `/v2/activity/combos`, three at a time); purge rows older than 90 days hourly. Feeds `/combos` only. No heartbeat, for the same reason as `smart positions`; the run state is kept in `config` (`combo_poll`) and the page calls itself stale after 15 minutes without a feed read; `/status` shows the same. | none               |
| `oi snapshot`       | 240s      | 10 min check; one snapshot per UTC day         | After `market_daily` has yesterday (at most until 03:00 UTC; skipped if no pass has started by 06:00): read `/v2/oi` for up to 4,000 markets that traded in the three days before (four at a time, one `_cb` per pass) into `market_oi`; retry only the failures on up to two more passes; look up gamma's `negRisk` for markets new to the table (at most 1,000 a pass, while lookups make progress, up to six passes a day); purge snapshots older than 35 days. Feeds `/pulse` tab 06 and the market card's open-interest section only. No heartbeat, for the same reason as `smart positions`; the run state is kept in `config` (`oi_snapshot`) and the tab calls itself stale when the newest pair of days is older than expected; `/status` shows the same. | none               |
| `holdings validation` | 260s | 1 hour | Record each market side that appeared in `smart_positions_daily` on the last completed UTC day as an event in `holdings_signal_events`; ask gamma for the token, taker fee rate and settlement of up to 200 markets (unsettled ones again every 6 hours); read the CLOB price history of up to 120 events whose 1-, 3- or 7-day mark is due (four at a time, oldest due first; a failed read waits 6 hours). Feeds the holdings signal validation report in `/manage` only. No heartbeat, for the same reason as `smart positions`; the run state is kept in `config` (`holdings_validation_run`) and the report turns amber after 3 hours without a run. | none               |
| `settlement watch`  | 280s      | 10 min                                        | Ask `/v2/resolutions` (one market per request, through `lib/resolutions.ts`'s cache) about the board's first 50 markets: every round for proposals, challenges, UMA votes, unknown states, markets never checked and markets past their end time with no proposal yet; hourly for markets not yet due or with no upstream record; never again once resolved; at most 30 a round. Writes each market's latest state into `settlement_watch` and each change into `settlement_changes` (kept 90 days; watch rows not checked for 30 days are dropped). Feeds the settlement marks and 结算中 filter on `/holdings` and the `settlement` fields of `/api/holdings-board` only. No heartbeat, for the same reason as `smart positions`; the run state is kept in `config` (`settlement_watch_run`) and the board's note turns amber after 30 minutes without a successful round (one with nothing due counts, one in which every lookup failed does not); `/status` shows the same. | none               |
| `big-win sightings` | 300s      | 5 min check; a read at most every 30 min       | Only while big-winner readings are wanted (an active personal rule picking big winners or the daily smart-money digest; a Telegram target with the `moves` switch; an enabled Discord `moves` route on a channel that is not paused; or the X weekly post with its second image): read today's site-wide `/v2/biggest-winners` (one request) and log each win not seen before into `big_win_sightings` (`lib/bigWinSightings.ts`; kept 30 days). With none of these it makes no request; the pages' own snapshots are logged either way. A failed read waits the full 30 minutes. Feeds the personal-rule big-winner readings and the digest's big-winner section only. No heartbeat, for the same reason as `smart positions`. | none               |
| `settlement crosscheck` | 320s | 10 min | For up to 60 markets this site settled (or with signals still open) whose turn has come, ask `/v2/resolutions` (through `lib/resolutions.ts`'s cache) and `/v2/tokens`, one market per request each, four at a time, and write the answers into `settlement_crosscheck` (`lib/settlementCrosscheck.ts`). Markets never checked go first (those with published open signals, then those with signals, then alert-only ones); a market is not asked again once both endpoints say resolved, an unresolved one again after 6 hours, a failed lookup after an hour. Feeds the settlement cross-check report in `/manage` only. No heartbeat, for the same reason as `smart positions`; the run state is kept in `config` (`settlement_crosscheck_run`) and the report turns amber after 30 minutes without a run. | none |
| `markout crosscheck` | 340s | 10 min | For up to 100 alerts and follow positions with a published markout reading whose turn has come (window closed plus 5 minutes, window start still inside v2's 7-day 1-minute retention; follow positions first, then the newest), read `/v2/prices-history` at 1-minute buckets, one request per item where its windows touch, three items at a time with requests at least 150 ms apart (the route is shared with the replay chart), and write each reading's v2 price and nearby price range into `markout_crosscheck` (`lib/markoutCrosscheck.ts`; rows kept 90 days). A reading is not asked again once read; a failed read again after an hour, up to four tries. Feeds the markout cross-check report in `/manage` only. No heartbeat, for the same reason as `smart positions`; the run state is kept in `config` (`markout_crosscheck_run`) and the report turns amber after 30 minutes without a run. | none |
| `storage ledger`    | 360s      | 1 hour check; one measurement per UTC day     | Count every table's rows and measure its size with `dbstat` (the table and its indexes, one B-tree at a time), plus the free pages, the main file, the WAL, the daily backups and the free disk, into `storage_ledger` and `storage_ledger_runs` (`lib/storageLedger.ts`; kept 90 days). The measuring runs in a child process (`scripts/measure-storage.ts`, spawned by `lib/storageLedgerRun.ts`) so a large table cannot stall this process; in-process only when the child cannot start or failed three times that day. Local reads only, zero upstream. A run that fails as a whole does not mark the day and is tried again the next hour. Then, if the newest measurement shows under 20% of the disk free, one ops notification per measurement. Feeds the storage ledger in `/manage` only. No heartbeat, for the same reason as `smart positions`; the card turns amber when the newest measurement is more than 36 hours old. | none |
| `market snapshot`   | 70s       | 5 min, 20s past the 5-minute mark             | Read the 1,000 open markets with the most 24-hour volume from gamma (`/markets/keyset?order=volume24hr`, 10 pages of 100, meter label `marketSnapshot`) into `market_latest` (one row per market) and `series_market_5m` (compact history, kept 14 days; markets expiring within 2 hours stay out of it) and log the round in `series_sweep` (`lib/marketSnapshot.ts`); ask gamma for the category of up to 40 events new to the cache; once per 10 minutes store site-wide open interest and the PUSD supply in `series_global` (`lib/seriesGlobal.ts`, meter label `globalOi`); roll finished hours into `series_market_1h` / `series_market_1d` and the hourly site volume into `series_vol_1h`, store the hourly category totals in `series_cat_1h`, and prune (5-minute rows after 14 days once rolled, hourly bars after 400 days, the round log after 90; `lib/seriesRollup.ts`); then check the personal market-alert rules against the round and the newest hourly open-interest readings (`lib/marketAlerts.ts`; markets a rule names outside the round are asked by id, at most 100 a round, meter label `marketAlerts`), whose messages go only to the rules' owners. The five steps fail separately. A round that could not read every page stores what it read and is logged as incomplete. Research and display data only: nothing here reaches alerts, signals or `/record`. No heartbeat, for the same reason as `smart positions`; the 行情快照 card in `/manage` turns amber after 20 minutes without a complete round, and `/status` lists the loop among the display-only ones (stale once `/markets` has had no new row for 20 minutes). | none |
| `hourly open interest` | first mark 100s after start | 5 min, 150s past the 5-minute mark | Ask `/v2/oi?condition=` for the 60 best-ranked markets of the top 500 in `market_latest` that have no reading yet this clock hour, 3 at a time (meter label `hourlyOi`, no retry in place; at most 3 asks per market per hour; a pass stops after 8 failures or 90 seconds), and write each reading to `market_latest.oi` / `oi_at` and to the `oi` of that hour's bar in `series_market_1h` (`lib/seriesOi.ts`). Nine passes cover the set; the rest of the hour is for the ones that failed. Research and display data only. No heartbeat, for the same reason as `market snapshot`; the 行情快照 card in `/manage` shows how many markets were read this hour and turns amber after 90 minutes without a reading while the snapshot is running. | none |
| `settlement wipe-out` | first mark 130s after start | 10 min, 270s past the 10-minute mark | List the markets gamma closed since the cursor, and for 2 hours before it, that have $100,000 or more of all-time volume (`/markets/keyset?closed=true&order=closedTime`, meter label `wipeoutList`), and for up to 30 not recorded yet, oldest first, read `/v2/holders?include_pnl=true` once each, 2 at a time (label `wipeoutHolders`, no retry in place; a pass stops after 6 unanswered requests or 120 seconds). One row per market goes to `settle_wipeout` (holders, shares and entry cost of the losing side's top 100) and its 10 biggest losers to `settle_wipeout_loser` (`lib/settleWipeout.ts`). A pass is usually one list request and one or two holder requests. Research and display data only. No heartbeat, for the same reason as `market snapshot`; the 行情快照 card in `/manage` shows what the last 24 hours recorded and turns amber after 40 minutes without a completed pass. | none |
| `endgame yield` | first mark 160s after start | 10 min, 350s past the 10-minute mark | Two steps that fail separately, at most 270 seconds a pass (`lib/yieldSweep.ts`). First ask gamma `/events/keyset?slug=` ten events at a time (meter label `negRiskSums`, 20-second timeout) for the 150 negative-risk events with the most 24-hour volume among the snapshot's markets, and store each group of mutually exclusive outcomes in `neg_risk_sum`: the ask sum, the bid sum, the displayed-price sum, the taker fees of buying and selling the set, the leading outcome, the event's volume and open interest (`lib/negRiskSums.ts`; closed and not yet active outcomes are left out, a group whose closed outcome settled Yes is skipped, rows not read for 2 hours are dropped). Then read CLOB `/book` once for each of the 300 endgame markets with the highest annualized rate, 50 ms apart (the leading side's own token, from `market_latest.token0` / `token1`; meter label `tailBooks`), and write the best ask, the dollars offered at it and the dollars within 1¢ of it into the `book_*` columns of `market_latest` in one transaction (`lib/tailBooks.ts`). A pass is 15 gamma requests and up to 300 book reads. The run is kept in `config` (`yield_sweep_run`). Feeds `/yield` only. Research and display data only. No heartbeat, for the same reason as `market snapshot`; the 行情快照 card in `/manage` shows the last pass and turns amber after 40 minutes without one, and `/yield` drops books and sums older than 30 minutes. | none |
| `official boards` | first mark 60s after start | 10 min, 100s past the 10-minute mark | Read Polymarket's four profit boards from `/v2/leaderboard` (site-wide, ordered by P&L: day, week, month and all time, the first 100 rows of each, one request a board with a cache-buster; meter label `officialBoards`) and replace each board's rows in `official_board` in one transaction (`lib/officialBoards.ts`); a board that errors or comes back empty keeps its previous rows. A pass is 4 data-api requests, a second or two, so it does not compete with the gamma reads around it. The run is kept in `config` (`official_boards_run`). Feeds `/whales` only. Research and display data only: nothing writes candidates or touches admission. No heartbeat, for the same reason as `market snapshot`; the 行情快照 card in `/manage` shows the last pass and turns amber after 40 minutes without a board read, and `/whales` marks a board older than 40 minutes. | none |
| `cross-platform compare` | first mark 180s after start | 10 min, 500s past the 10-minute mark | Three steps that fail separately, at most 270 seconds a pass, 400 ms between requests (`lib/kalshiSweep.ts`, meter label `kalshi`). List Kalshi's open events into an in-memory catalog (`/events?status=open`, 200 a page, up to 200 seconds and 300 pages a pass, resumed from its cursor next pass; re-listed every 6 hours, unseen events dropped). Once the catalog has been listed whole: match the 500 Polymarket events with the most 24-hour volume in `market_latest` to Kalshi events and then outcomes by name (`lib/kalshiPairing.ts`), read quotes for the 200 matched events with the most volume (`/events?tickers=…&with_nested_markets=true`, 20 a request; `/markets?event_ticker=` for up to 10 events that came back without markets) and rewrite each quoted event's rows in `cross_pair` in one transaction; prune rows not quoted for a day. A full listing is about 120 requests and a quote step about 10. The run is kept in `config` (`kalshi_sweep_run`). Feeds `/compare` only. Research and display data only. No heartbeat, for the same reason as `market snapshot`; the 行情快照 card in `/manage` shows the last pass and turns amber after 40 minutes without a stored quote, and `/compare` drops quotes older than 30 minutes. | none |
| `signal delivery`   | 45s       | 30s                                           | Rebuild the channel list each pass (Telegram targets flagged for strategy signals + active webhook endpoints), fan out `strategy_signals`, run the daily digest and the Telegram content posts (pulse / scorecard / weekly / smart-money digest / the 4-hourly market overview). Freezes delivery while any loop is stale — silence beats misleading output — but beats unconditionally so a frozen cycle is not misread as death. | `delivery`         |
| `updown sim`        | 20s       | 10s                                           | Up/Down paper simulator (`lib/updown/loop.ts`): discover upcoming 5m/15m markets via gamma, hold one CLOB market WebSocket per market (two tokens, opened when the market is armed and closed once its window is evaluated), run the split-and-stop cycles against the recorded ladder, settle and prune. Always ticks; the `/manage` toggle only decides whether connections are opened. Writes its live status to `config` each tick. Withholds the heartbeat only when discovery has stalled ≥ 600 s, so a dead upstream turns the loop red while gamma hiccups and pending resolutions stay warnings.                                                                                                                                             | `updown_sim`       |
| `upstream lag`      | next minute + 5s | 60s, aligned to the minute             | Ask `/v2/status` once and write the minute's verdict and lag into `upstream_lag` (kept 24 hours) for the curve on `/status` (`lib/upstreamLag.ts`); logs only when the verdict changes. No heartbeat, for the same reason as `smart positions`; a stopped loop shows as a run of minutes with no record on the curve. | none               |
| `health ping`       | 120s      | 60s                                           | Dead-man's switch. Evaluates health locally and pings the external URL **only when everything is fresh**, so a silently hung loop and a dead process trip the same external alarm. Only starts when `HEALTHCHECK_PING_URL` is set.                                                                                                                                             | none               |

On startup the engine resumes from `MAX(seen_trades.ts)` clamped to at most 30 minutes back
(`BACKFILL_CAP_SEC`): a restart gap is backfilled, but a long outage does not replay hours of history and
a cold database starts at "now" rather than firing a storm of historical alerts.

## Data model

SQLite in WAL mode, one file (`DASH_DB`, default `data.sqlite`), 108 tables, all created and migrated when
`lib/db.ts` opens the file (63 in `db.ts` itself, 45 in the six schema modules it calls). The README's older claim that the database "holds only rebuildable caches — delete it and the
system rebuilds itself" **was true early on and is not true now**. The honest split:

### Rebuildable caches — deleting costs time and API budget, not information

| Table                                       | Rebuild path                                                                                                                                          |
| :------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `market_meta`, `event_category`             | Re-fetched from gamma on demand; until then the 赛前 / 赛中 tags of those markets are blank.                                                          |
| `wallet_age`, `wallet_stats`                | Lazily re-probed; both have been purged wholesale by version-gated migrations when their semantics changed.                                           |
| `alert_outcomes`                            | Recomputable from immutable historical prices + gamma settlement (expensive, but exact).                                                              |
| `position_exit_sims`, `position_path_stats` | Replayable from `prices-history`.                                                                                                                     |
| `market_tilt_history`                       | Snapshots with an explicit 7-day prune, for C2 and the market card's split track; deleting loses at most that week of the track.                     |
| `smart_positions`                           | Only the latest positions of each pool wallet; the next hourly snapshot refills it.                                                                   |
| `smart_positions_wallets`                   | When each wallet's rows were read, and if whole; without it, the next diff counts a new position as an open only if entered after that read.          |
| `holdings_signal_events`                    | Re-extracted from `smart_positions_daily` while it still holds those days (180), prices and settlement fetched again.                                 |
| `combos`, `combo_legs`                      | Looked up again from the trading wallet for every combo still in `combo_fills`.                                                                       |
| `settlement_watch`                          | Read again from `/v2/resolutions` within a few rounds; only when this site first saw each state (`phase_since`) is lost.                              |
| `settlement_crosscheck`                     | Asked again from `/v2/resolutions` and `/v2/tokens`, 60 markets a round; nothing is lost.                                                             |
| `markout_crosscheck`                        | Read again from `/v2/prices-history`, 100 items a round, but only while a window is inside v2's 7-day 1-minute retention: older comparisons are lost. |
| `market_latest`                             | The latest snapshot row of each market in gamma's top 1,000; the next round refills it in 5 minutes, the hourly loop its `oi` within the hour.        |
| `neg_risk_sum`                              | The next 10-minute pass of the endgame-yield loop reads the 150 events again; the `book_*` columns of `market_latest` the same.                       |
| `official_board`                            | The next 10-minute pass reads the four official boards again; nothing is lost.                                                                        |
| `cross_pair`                                | The cross-platform loop matches and quotes again within a pass or two after the catalog is listed; nothing is lost (the catalog itself is memory only). |
| `bus_signals`                               | Projected from source tables, but only within a 1-hour projection window — older signals are not re-projected, so this is _time-limited_ rebuildable. |

### Non-rebuildable state — deleting is permanent loss

- `alerts` — the alert fact ledger. It is simultaneously the X broadcast queue, the denominator of every
  validation statistic, and the raw material for `scripts/edge-audit.ts`. Nothing regenerates it.
- `seen_trades` — dedup ledger and claim lock; also the restart resume point via `MAX(ts)`. Pruned at 7
  days, which is far wider than any fetch window, so pruning cannot resurrect a duplicate.
- `strategy_signals`, `signal_deliveries`, `follow_positions` — the published-signal evidence chain. The
  delivery key includes `channel`, so rotating a key re-delivers every historical signal to it.
- `api_keys` (sha256 only — the plaintext key is shown exactly once at issue), `x_accounts` (OAuth access
  tokens), `tg_targets` (bot tokens), `webhook_endpoints` (shared secrets). These are credentials and
  subscriber assets. Losing them means re-issuing to every subscriber and re-authorizing every X account.
- `config` — user-edited settings plus day-gate markers plus migration version markers; `config_history`
  is the change audit trail that makes "the thresholds were not quietly moved mid-record" checkable.
- `follow_strategies` — the 27 strategy definitions (since P23, one of them the shadow tier). Seeds are version-gated and only ever `INSERT`, never
  `UPDATE`, because each tier's historical record is bound to the exact parameters that produced it.
- `skill_pool_daily` — one row per (UTC day, wallet) of the skill-pool snapshot; append-only.
- `smart_positions_daily` — one row per (UTC day, market, side) of the pool's holdings, kept 180 days. Past
  positions cannot be read back upstream, and this is the history any later holdings signal would be
  validated on. Each row carries the market's `event_slug` (since 2026-11-14; older rows were filled once from
  the local tables that know it, the rest stay NULL), which the /holdings exposure-by-category chart groups by.
- `smart_position_moves` — the opens, adds, trims and exits found between hourly snapshots, kept 30 days.
  Each one is a diff against rows that the next snapshot replaces, so deleted moves cannot be recomputed.
  Display only: losing them empties the Moves view, not a published number.
- `combo_fills` — the combo fills the trade feed carried, kept 90 days. The feed is read forward only, so
  deleted rows do not come back. Display only: losing them empties `/combos`, not a published number.
- `market_oi` — one open-interest reading per market per UTC day, kept 35 days. `/v2/oi` has no history, so
  a lost day cannot be read back. Display only: losing it empties `/pulse` tab 06 until two new consecutive
  days are read, and the market card's open-interest section for up to 30 days, and changes no published
  number.
- `winner_leads` — one row per big winner first seen outside the pool, with when it was seen and when it
  later joined the pool. The first sighting cannot be recovered, so deleting it restarts the 30-day clock.
  Display only: losing it resets the leads line, not a published number.
- `upstream_lag` — one row a minute of the upstream lag Polymarket reported, kept 24 hours. `/v2/status` only
  answers for now, so a lost minute cannot be read back. Display only: losing it empties the curve on
  `/status` until new rows arrive.
- `settlement_changes` — each change in the resolution progress of the board's first 50 markets, with when this
  site saw it, kept 90 days. `/v2/resolutions` gives only the current state, so a lost change cannot be read
  back. Display only: losing it changes no published number; the personal-rule settlement readings read it.
- `big_win_sightings` — one row per big win (wallet, position, settlement time) the first time this site saw
  it on a winners board, with that board and rank, kept 30 days. The upstream boards cover only today and this
  week, so a lost sighting cannot be read back. Display only: losing it can only repeat a personal-rule big-winner
  reading, never change a published number.
- `accum_alerts` — one row per split-buy tier crossing the engine recorded, with what it saw then and, since
  2026-12-03, its settlement, kept 180 days.
  The 6-hour window it came from is gone hours later, so a lost row cannot be rebuilt, and these rows are the
  forward record the decision on making it a signal waits on. Display only: losing them empties the card under
  `/accumulation` and can repeat a push, never changes a published number.
- `order_gap_stats` — the split-order calibration's daily counts of fill gaps and of the orders each candidate gap
  cuts, with how much of each day was processed and how much was a gap, kept 400 days; how far it has counted is
  `order_gap_through` in `config`. The trade window they come from reaches back 6 hours at most, so a lost day cannot
  be counted again. Calibration only: losing them restarts the 7 days gate A waits for, and changes no published
  number.
- `orders`, `order_fills`, `order_chains`, `order_events`, `order_params` — the order engine's orders, their fills
  (kept 90 days, pruned once a UTC day by the alert loop; `source` says whether the feed or a reread brought a fill,
  `counted = 0` marks a maker fill kept out of the totals), the follow chains, the events every outlet will read once
  order pushes are on, and the trigger snapshots they point to. The feed they come from is gone within the hour and
  sub-threshold fills are stored nowhere else, so a lost order cannot be rebuilt. While the engine runs in shadow,
  losing them empties the 合单引擎 card and restarts the 7 days of gate A's second criterion, and changes no
  published number.
- `order_messages` — the id of each order message in each outlet (a Telegram target or a Discord channel), with the
  chain version and text hash it last showed, kept 30 days, pruned once a UTC day by the alert loop. Only the
  outlet knew the id, so it cannot be rebuilt. Losing it stops the edits of messages already sent (they keep the
  numbers they last showed) and changes no published number.
- `order_quotes` — one reading of an order book per row, taken for an order push's price block: an opening's (`post`,
  one for every opening sent), a closing edit's (`final`), a reply's (`follow`) or a delayed Discord card's
  (`delayed`, S16), with its status (`ok`,
  `timeout`, `error`, `pending`, `expired`), the best ask and bid, the price of following $100, the retention and the
  已跑远 flag; prices are null when a side was empty or the read failed. Kept for good: a past book cannot be read
  again, and the followability report (S26, `/record` → 看到消息时跟单) reads its `post` rows. Losing it changes no
  message already sent; that panel would start over from the next opening.
- `order_rereads` — one row per reread of an order by wallet (S15: `fire` when the order is written, `close` when it
  is due to close), with its window, status, the rows each answer had, and the fills and dollars it added and stored
  as maker fills; kept 90 days like `order_fills`, pruned once a UTC day by the alert loop. It is the claim that keeps
  two processes from reading one order twice, and the record of what the reads added. Losing it changes no order
  (the fills it added stay in `order_fills` as `source = 'reread'`) and no published number.
- `order_outcomes` — the settlement of each small-only order (S17): one row per root order still small-only when it
  closed, written at the close, with `resolved`, `resolution_price`, `won` (against the order's average price, null
  for a push) and `checked_at` filled by the outcome backfill loop. Kept for good. The settlement itself could be read
  again, but which orders were small-only at the close could not (a later anchor clears `small_only`). Losing it
  empties the 全小单战绩 card and changes no published number.
- `discovery_order_compare` — the splitter and insider discovery channels judged by fill and by order (S25): one row
  per (wallet, channel, market) that passed at least one way, with both flags, the fill and order counts and average
  sizes, kept 30 days by the last buy and pruned by the firehose round that writes it. The window it came from is gone
  hours later, so a lost row cannot be rebuilt. Calibration only: losing it empties the 发现通道 card under 合单校准
  and changes no evidence, admission or published number.
- `storage_ledger`, `storage_ledger_runs` — one measurement per UTC day of each table's rows and bytes, and of the
  file, WAL, backups and disk, kept 90 days. A past size cannot be measured again. Display only: losing them restarts
  the growth figures on the `/manage` health tab, nothing else.
- `series_market`, `series_market_5m`, `series_market_1h`, `series_market_1d`, `series_cat_1h`, `series_vol_1h`,
  `series_global`, `series_sweep` — the market-data series: the dictionary of market ids, the 5-minute snapshots
  (kept 14 days), the hourly bars (400 days), the daily bars, the hourly category totals, the hourly site volume and
  the 10-minute site-wide readings (all four kept), and the log of every snapshot round (90 days). Gamma and `/v2/oi`
  answer only for now, so a lost reading cannot be read back; a 5-minute row matters only until its hour is rolled
  into the bars, and the hourly site volume is worked out from the hourly bars. The dictionary
  is what the integer ids in the other tables point to, so it goes with them. Display and research only: losing
  them empties what is drawn from them and restarts the 3-day gate on the `/manage` health tab, and changes no
  published number.
- `series_flow_1h`, `series_flow_hour` — the hourly whale-flow buckets (kept 400 days) and the record of how far
  each hour was read, with the site-wide lines above $10,000, $50,000, $100,000 and $1,000,000, the taker buys of the
  three filter lines, the smart-money and fresh-wallet totals and, since P22, the same lines by order (`ord_*`). The trade window they are computed from reaches back 6 hours at most, so an older hour cannot
  be computed again. Display and research only: losing them empties what is drawn from them and changes no
  published number.
- `settle_wipeout`, `settle_wipeout_loser` — the settlement wipe-out record: one row per settled market with what
  the losing side's listed holders had paid (kept), and the 10 wallets that lost the most in each (kept 400 days).
  The upstream lists a resolved market's losing side for weeks, not for ever, and has no list of past settlements
  with these figures, so an old row cannot be read back. `config` holds its cursor, where the record starts and
  the stretches it could not list. Display and research only: losing them empties what is drawn from them and
  changes no published number.
- `consensus_state`, `x_posts`, `heartbeats`, `cycle_metrics`, `wallet_candidates`, `early_winner_scans`,
  `pool_purges` — dedup/spend/observability state. `x_posts` doubles as the local spend ledger, so
  deleting it disables the budget circuit breaker.
- `smart_wallets` is mixed: `is_whitelist = 1` manual marks are not rebuildable; automatic rows are.

Practical consequence: the daily backup (7 rotating snapshots) is what makes the record survivable, and it
writes to `backups/` **next to the database**, i.e. inside the same docker volume. That protects against
corruption and bad migrations, not against volume loss. Copy snapshots off-host for real disaster cover.

## Request paths

Three entrances, three different gates. `lib/apiGuard.isPublicDeployment` decides whether guards are
active at all: `PUBLIC_READONLY` forces it either way, otherwise `NODE_ENV === "production"` — and the
docker image sets that, so a compose deploy is guarded with zero configuration while local development
stays friction-free.

### 1. Public read-only pages

`/`, `/markets`, `/trades`, `/accumulation`, `/consensus`, `/holdings`, `/combos`, `/discovery`, `/alerts`, `/follow`,
`/record`, `/glossary`, `/market`, `/market/[conditionId]`, `/event/[slug]`, `/wallet/[address]`, plus `/status`.

No token. The gate is a two-tier fixed-window rate limiter whose unit is the **upstream request budget**,
not request count: `guardExpensive` charges `cost` = batch size, because these routes fan out per wallet
or per asset (30 requests × 200 wallets is 6000 upstream calls, and a request-counting limiter would wave
that through). The per-IP tier derives its key from `cf-connecting-ip` / `x-forwarded-for`, which are
client-settable if someone reaches the origin port directly — it is explicitly best-effort _attribution_.
The global tier, keyed by route alone, is the real ceiling. Representative budgets per minute
(per-IP / global): `wallet-age` 600/3000, `current-price` 600/3000, `alert-outcomes` 400/1500,
`wallet-stats` 120/400, `market-card` 120/600, `scan`, `event`, `consensus` and `record` 60/300.

Several read routes touch only local SQLite with zero upstream calls (`/api/alerts`, `/api/follow`,
`/api/discovery`, `/api/discovery/evidence`, `/api/holdings`, `/api/holdings/moves`, `/api/combos`, `/api/cycle-metrics`, `/api/whitelist`,
`/api/health`, `/api/display-loops`, `/api/upstream/history`) and are
deliberately ungated —
`/api/record` in particular is left open on purpose, since a publicly verifiable track record that readers
cannot fetch is not a track record; it defends itself with rate limiting, a 60s cache, and zero upstream
fan-out. `/api/upstream` is ungated too although it does reach upstream: its single shared 60-second cache,
failures included, caps it at one `/v2/status` request a minute site-wide (the engine's own once-a-minute
read for the curve is separate). `/api/markets` reads local tables only as well but keeps a limiter (60 a minute
per IP, 600 globally): it is the largest response on the site, and the limiter bounds the bandwidth a loop of
uncached requests could take. The dashboard's two routes are the same kind, local tables only with a limiter for
bandwidth: `/api/overview` (60 / 600) and `/api/whale-feed` (120 / 1,200, because the page reads it twice as
often). `/api/calendar`, `/api/category`, `/api/heatmap`, `/api/yield`, `/api/events`, `/api/whales`, `/api/oi`, `/api/flow`, `/api/wipeouts`, `/api/volume`, `/api/holdings/positions`, `/api/holdings/cheap`, `/api/compare` and `/api/site-trend` are the same kind again (60 / 600 each). `/api/search` is local too and its responses are
small, but one visitor typing sends a request at every pause, so its limiter is wider: 240 a minute per IP, 2,400
globally.

`/` is the dashboard since 2026-11-10, and the large-trade scanner that used to be the home page is `/trades`. A
link to the old home page that carries a scanner filter (`/?minUsd=50000&hours=6`) is answered with a 307 to the
same query on `/trades`; `/` with no scanner filter, tracking parameters included, is the dashboard. The redirect
is sent by `proxy.ts` (Next 16's name for middleware), not by the page: `app/loading.tsx` makes every page stream,
and a `redirect()` thrown while streaming goes out as a 200 with a one-second `<meta http-equiv="refresh">`, which
a crawler or a link preview does not follow. Which parameters count is one rule in `app/home/legacyScanLink.ts`,
with a test that fails when the scanner gains a URL parameter the rule does not know. `proxy.ts` runs for every page
(not for `/api/*` or build files) since the English addresses need it (section L); on `/me/*` it is the fast path that
sends a visitor without a session cookie to `/login`.

Since 2026-11-13 (charting item V21) `/trades` draws a large-trade bubble band above its table
(`app/trades/TradeBubbles.tsx`, pure parts in `tradeBubblesView.ts`): one bubble per fill of the rows the table
shows after every filter, so it adds no request. `/api/scan` also returns the window it read: `sinceSec` (when the
cached window was read, minus the hours) and `coveredFrom` (where both sides were read in full, later than
`sinceSec` only when the sweep ran out of depth). The time axis runs over that window, and the stretch that was not
read in full is shaded. At most 600 fills are drawn (150 on a card under 480px), the largest first, and the bubble
area is on a fixed scale ($1M is the largest bubble). Display only.

Every page also reads `/api/health` once a minute while its tab is in the foreground (`app/useEngineLive.ts`).
That reading is the evidence behind the top-bar dot: green only while the trade-scanning loop (`alert`) is on
schedule, amber when it is behind, grey when there is no fresh reading (`app/engineLive.ts`). It is one point
read of the heartbeat table per visitor per minute, and a hidden tab does not ask.

Search is in the top bar of every page since 2026-11-10 (`app/search/`): a button shaped like an input that opens
a panel on a click, on `/` or on `Ctrl+K`. What the visitor pastes or types is classified in the browser
(`lib/searchRules.ts`). A recognized address, conditionId or event link opens its page with no request at all;
search words go to `/api/search`, debounced, and the panel keeps the last 60 answers for 30 seconds; a link to a
single market calls `/api/market/resolve` once, and only when the visitor presses Enter. That route says
`notFound: true` when Polymarket answered and has no such market, so the panel can tell "no such market" from "the
lookup failed" and offer a retry only for the second. The paste page `/market` is no longer in the nav, since
search does the same job from every page, but it keeps its address.

Every page has its own title, description and canonical (2026-11-10). Most page bodies are client components and
cannot export metadata, so until then 20 pages shared the root layout's title and its canonical `/`, which tells a
search engine that each of them is a copy of the home page. Each such page directory now holds a `layout.tsx` that
only exports `pageMetadata("/path")`, with the text in one file, `app/pageMeta.ts`. `app/pageMeta.test.ts` walks
`app/` and fails when a page has neither its own metadata (with a canonical) nor that layout, when a sitemap page
has no entry or is marked noindex, or when an entry is unused. `/manage`, `/me` and `/updown` are noindex. Two
details of Next's shallow metadata merge shaped it. A layout that sets `title` as a plain string replaces the root
layout's title template for the routes below it, so `pageMetadata` returns the title with the template
(`/market/[conditionId]` sits below `/market`). And the root layout's `openGraph` is inherited by every page, so
it no longer carries `url`: with it, every page's `og:url` named the home page, and a scraper that treats `og:url`
as the canonical address fetched the home page's card instead.

The embed cards (`/embed/record`, `/embed/status`, `/embed/selftest`, and since 2026-11-12 the chart cards
`/embed/market/[conditionId]` and `/embed/oi`) are route handlers that answer a self-contained HTML page: inline
styles, no script, English text, an attribution link back to the page it came from, `?theme=dark`,
`Cache-Control: public, max-age=60` and `X-Robots-Tag: noindex`. `lib/embedCards.ts` holds the shell and the
palette, `app/embed/chartCards.ts` the two charts. All five read local tables only (the chart cards
`readMarketHistory` and `readOiGlobal`, the same reads as the data API and `/oi`), keep each rendered page for 60
seconds in process, and share one limiter (`embed`, 60 a minute per IP, 300 globally). A chart is an SVG drawn
with `preserveAspectRatio="none"` and `vector-effect: non-scaling-stroke`, so one drawing fits any iframe width;
the axis labels are HTML laid over it, and the hover readings are `<title>` elements on transparent bands, which
needs no script. `?range=1d|7d|30d|all` picks 5-minute snapshots, hourly closes (7 and 30 days) or daily closes;
without it, a market or a site-wide series recorded for under 3 days shows a day and anything else a week. The
copy-paste snippets sit at the bottom of the market card and under the chart on `/oi` (`app/EmbedSnippet.tsx`).

The CSV export on every table (2026-11-12) is built in the browser from the rows and columns the table already has
(`csvMatrix` in `app/table/tableModel.ts`, the format in `lib/tableCsv.ts`: BOM, CRLF, RFC 4180 quoting, a guard
against formula injection, raw values, UTC times, an empty cell for no reading), so the server sends nothing new
and a filter that only the browser knows (the device's watchlist) is applied too. A column can name its own CSV
fields (`csv` on `DataColumn`) where the cell is a picture or a formatted string. Who may export is still the
server's call: the root layout resolves the session's effective tier and puts `csvExport` into the session
context, true for paid and dev members and on a non-public deployment. Everything in a table is on a public page
already, so this is a membership perk, not access control; bulk access goes through the data API.

`/status` is a third state — public, no token, but removed from the site navigation and the sitemap. The
one way in from every page is the top-bar clock, which links to it (2026-11-10).
"Is the engine alive" is something every subscriber has a right to check without asking; "which tiers are
pushing, how many keys exist, where the digest chain is" is internal.

### 2. `ADMIN_TOKEN` operator surface

`/manage` and `/api/admin/{keys,signals,webhooks,tg-targets,x-accounts}`, plus **both** methods of
`/api/alert-config`.

`checkWriteAccess` requires an `x-admin-token` header, compared by hashing both sides with sha256 and then
`timingSafeEqual` (hashing first equalizes lengths, and the length itself must not leak). With no
`ADMIN_TOKEN` configured at all, remote writes are disabled entirely — 403, fail closed, not open.

`GET /api/alert-config` moved behind the same gate: thresholds are a rule set that can be evaded once
known, which is a different thing from a track record that can be verified. Transparency lives in
`/record` and the daily digest chain, not in the threshold panel.

`/manage` renders nothing before verification — not even tab labels or KPI skeletons, since the labels
themselves disclose which loops, channels, and strategy tiers exist. The gate's only source of truth is
the status code of `GET /api/admin/signals` (`app/manage/authGate.ts`); anything that is not `ok` —
including a network error or a 500 — is `locked`, so a broken probe can never read as "passed".

### 3. API-key feed and webhooks

`GET /api/signals` accepts either `SIGNAL_FEED_TOKEN` from env (v1 compatibility path, always `realtime`)
or a key from the `api_keys` table (`realtime` or `delayed`), via `x-feed-token` or `Authorization:
Bearer`. On a public deployment with neither configured the feed is closed with 403; configured but wrong
gives 401; local development is always open.

Three properties are load-bearing:

- **Zero upstream calls.** Every field comes from already-persisted state, so a burst of feed traffic can
  never eat into the engine's Polymarket budget.
- **Server-side scope filtering.** A key's `busTypes` are applied on the server, and the cache key
  includes the scope — otherwise a restricted key and an unrestricted key would share a cache entry and
  leak across tenants.
- **`healthy` is evaluated against real `now`.** A `delayed` tier shifts the _data_ timeline by
  `SIGNAL_PUBLIC_DELAY_MIN`; it does not delay the fact that the engine is down. On failure the route
  returns a structurally complete empty feed with `healthy: false`, so a consumer can never misread an
  outage as "no signals today".

Webhooks are registered by the operator (not self-service) against a `realtime` key, so the SSRF and abuse
surface stays inside the trust boundary; revoking the key kills its endpoints.

The same keys read the rest of the contract (`docs/api-access.md` §14, §18–§22), through one gate
(`lib/contractAccess.ts`) and outside the zero-upstream promise above. The market card's three sections
(`/api/market-card/{cid}/holders`, `/resolution`, `/replay`), the event card (`/api/event-card/{slug}`) and the
wallet card (`/api/wallet-card/{address}/pnl`) are lookups on demand: they query upstream, so each takes a scope
(`market`, or `wallet`), answers only `realtime` keys, and charges a per-key budget plus the same
`guardExpensive` global bucket as the web route that does the same thing. Whichever door a request comes
through, it spends one upstream quota, and the two doors share one cache (`lib/*Service.ts`). The market card
itself keeps its own token bucket (`lib/cardBudget.ts`). The reads (`/api/holdings-board`,
`/api/holdings-moves`, `/api/combo-radar`, `/api/big-winners`, `/api/oi-history/{cid}`) need no scope; all but
big winners touch only SQLite, and big winners relays the site's 10-minute shared cache. The open-interest
history names one market, but it reads only local snapshots, so it is a read, not a lookup on demand. Every one of these responses is built from a named list of fields
(`lib/contractViews.ts`) rather than by spreading an internal shape, and gives a score band, never a raw
score.

The data API (`/api/data/*`, §23) goes through its own gate in the same module, because there a key is optional and
decides depth rather than access. `gateData` makes no key the free plan; a key it cannot verify (wrong, revoked, or
its owner's membership lapsed) is a 401 instead of a silent downgrade, since a caller who believes it has 90 days of
hourly bars and gets 7 days of daily ones has a harder bug to find than an error; a key is read as its owner's
effective tier at the time of the request (`apiKeyOwnerPlan`: paid, or dev for the operator's dev account), the env
token and a non-public deployment are dev. Key scopes and the realtime/delayed tier are not read: these are market
readings, and the delay protects signals. `limitData` charges keyed callers per key (120 a minute) and anonymous ones
per IP (30), each kind against its own site-wide bucket (600), so a crowd of anonymous callers cannot starve the keyed
ones; the five routes share the budget. The order is gate, parameters, limit, then the cache, so a bad request costs
no read. Responses say `Cache-Control: private, max-age=60` and vary on `Authorization` and `X-Feed-Token`, because
the body follows the plan; their ETag leaves out `updatedAt`, so an unchanged body is a 304.

The live stream (`/api/stream`, §24) passes `gateContract` like the reads (realtime only, delayed is a 403), then the
signal bus's scope boundary per kind: trade items and order events need `large` and consensus items `consensus`; a
kind named without its scope is a 403 and `kind=all` leaves it out. The two order lookups (`/api/orders`,
`/api/orders/{id}`) take the same gate with the `large` scope and a per-key rate limit (60 and 120 a minute, no site
cap). Bad parameters are a 400 and a full house a 429 with Retry-After. The
key is read from the headers only, never the query string, so it stays out of URLs and logs, and a browser
`EventSource`, which cannot set headers, cannot connect. `next start` passes the response through as it is written,
uncompressed and with backpressure: on the built app the first frames arrive with the headers, a new item within one
poll, and a client that stops reading is dropped once 1 MiB is queued. The response says `X-Accel-Buffering: no` for
nginx, and the server writes at least every 15 seconds, so a proxy read timeout of 60 seconds or more holds.

The same contract is published machine-readable at `/api-docs/openapi.json` (OpenAPI 3.1), and the response
shapes in it are not written a second time. `lib/contractResponses.ts` names each endpoint's body as a TypeScript
type and every documented route `satisfies` it; `scripts/openapi/schemaGen.ts` turns those types into JSON Schema
with the type checker (`npm run openapi` writes `lib/openapi/schemas.generated.json`, and a test fails when the
committed file is stale). Paths, parameters, auth and status codes are a hand-written table
(`lib/openapi/operations.ts`), pinned by tests to the route files, the overview table in `api-access.md` and the
paths the MCP server calls; `lib/openapi/document.ts` joins the two. String value sets go out as
`x-extensible-enum` and objects stay open, because the contract only ever adds. The tests read the document the
other way round: `scripts/openapi/contractCheck.ts` validates the responses the route tests see with every set
closed and every object sealed, so a field the code adds without the type, or a value outside a documented set,
fails the route tests that see it.

## Design constraints

These are the decisions that shaped the system, with the reasons that made them non-negotiable.

**Query public APIs only; do not archive the trade flow.** No authentication, no API keys, no trading.
The dashboard queries live and filters in memory; nothing persists the raw firehose. This keeps the
project unambiguously a research tool and keeps the storage footprint tiny — but it is also a real
limitation, and it is why backtesting-based threshold calibration is still open on the roadmap: honest
backtesting needs a trade archive the project has deliberately not built.

**Fetch low, filter in memory — because a high `filterAmount` times out.** The Data API's server-side
amount filter is fast when matches are dense and times out around 5.75 seconds (408) when they are sparse,
because it scans deep history to fill a page. (Measured on v1. On 2026-11-03 `/v2/trades` answered a
$1,000,000 floor in one request: 13 rows, the feed's whole month-plus window, `has_more` false. The floor
stays because it is also what makes amount and side changes instant.) So both `/api/scan` and the alert
loop always fetch at a
`SAFE_FLOOR` of $10,000 and apply the user's higher threshold and side filter in memory. The low-floor
result is a strict superset, so the filtered output is exact — and changing amount or side is instant with
no refetch. `scanFloor.quantizeFloor` snaps the floor to fixed steps so the cache key space stays bounded.
The window's cache lives in `scanWindow.ts`, keyed by floor and hours, so the event page's 24-hour flow reads
the same fetch as the scanner's default tier.

**Single-box SQLite is not built to serve app traffic.** The rate limiter is a process-local `Map`; there
is no shared store and no horizontal scaling story. `docs/signals-api.md` states the required topology
explicitly: WhaleWatch → a consumer backend (polling roughly once a minute, doing its own caching and
JWT) → end-user clients. Pointing an app's clients directly at this service is not supported.

**Signal production is decoupled from distribution.** `strategy_signals` records immutable facts;
channels are adapters. This is what allows a paid realtime channel and a free delayed channel to differ
only by delay rather than by payload, and what makes a per-channel idempotency key possible.

**Attribution columns never enter P&L.** `formation_*`, `markout_*`, `exec_*` are computed and displayed,
but excluded from `realized_pnl` by design, because a cost model is an estimate and a track record must be
reproducible from executed facts.

**Statistical claims use the clustered interval, never the naive one.** Alerts cluster by market;
`clusteredInterval` is the only form used for published conclusions. `scripts/edge-audit.ts` encodes the
three corrections that must all be applied together — price calibration (`edge = P(won) − implied`, since
old wallets averaged 0.708 entry against new wallets' 0.577 and raw win rate therefore measures who bought
safer tickets, not who is smarter), fee deduction, and market clustering — and applies a Bonferroni
correction over 60 groups. On the same dataset, different combinations of these corrections produce
results with **opposite signs**. The first run of that script contradicted two of the project's own
headline assumptions; that outcome is documented rather than buried.

**The engine and the dashboard share one process but not one failure mode.** X broadcasting is a pure
consumer of `alerts` and its failures are logged and dropped, never propagated to the Telegram path.
Delivery freezes itself when health is degraded. Telegram permanent errors are classified so one bad
message cannot block a queue. The intent throughout is that a partial failure degrades to silence with a
visible red indicator, never to wrong output presented as right.

One loop registration lesson is baked into a test rather than a paragraph: `app/loopRegistry.test.ts`
scans the engine source for `beat(db, "…")` and fails the build when a beating loop is missing from either
`app/loopMeta.ts` (display name) or `LOOP_STALE_AFTER_SEC` (stale threshold, unless explicitly listed as
untracked). Both registries had already drifted twice — `delivery` once showed as a raw key, and
`market_daily` ran for a month with no heartbeat at all, so its total failure would have read as healthy.
The same test checks the display loops' names in `DISPLAY_LOOP_META` have English, since they reach `t()` as
variables the i18n coverage scan cannot see, and that none of them also beats.

**Known gaps, stated plainly.** `/status` shows per-loop heartbeats but no uptime timeline, because
`heartbeats` is keyed by loop and stores same-day counters only — there is no cross-day time series, and
drawing one would mean inventing numbers. The upstream-lag curve is the one exception and only goes back 24
hours; the display-loop block shows each loop's last run, not its history. `token_map` has exactly one reader (`lib/seo.ts`) and no writer
found in the repository; it may be a leftover. `package.json` declares no `engines` field, so the only
version actually exercised is the Dockerfile's `node:22-bookworm-slim`. Backups sit on the same volume as
the database. The upstream canary checks that each route still answers in the shapes and units the parsers
read, not that its numbers are right: a route that starts answering well-formed wrong numbers passes it. And
the whole project runs as a single container with the dashboard and the engine in one
Node process — sufficient for its current load, and the first thing that would have to change if it were
not.

## Further reading

- [`README.md`](./README.md) — features, screenshots, quick start, environment variables.
- [`docs/plans/`](./docs/plans/) — 24 design and implementation documents, filename-dated, covering every
  major batch: the original monitor design, paper-trading strategy tiers, the record-correctness fixes,
  the external signal system, reverse controls, exit counterfactuals, the signal bus, SEO/GEO, i18n, and
  X multi-account OAuth. Several of them record decisions that were implemented and then **rejected** —
  `2026-08-16-exit-counterfactual-design.md` opens with the reasons a live-exit strategy tier was reverted.
- [`docs/api-access.md`](./docs/api-access.md) — the subscriber-facing API contract (also rendered in-app
  at `/api-docs`). Field semantics are authoritative here; when it disagrees with anything else, this file
  is the one to fix first.
- [`docs/signals-api.md`](./docs/signals-api.md) — the internal contract for `/api/signals`: design
  trade-offs, the history of definition changes, and the topology constraint.

- [`docs/README.md`](./docs/README.md) — index of the `docs/` tree: all 24 design documents summarised
  one line each, the split between the two API documents, and what every screenshot shows.
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — development commands, test conventions, what is out of scope.
- [`SECURITY.md`](./SECURITY.md) — reporting channel, and which secrets live in the SQLite file.
- [`CHANGELOG.md`](./CHANGELOG.md) — what shipped when, including the corrections that changed
  previously reported numbers.
