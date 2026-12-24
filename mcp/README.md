# whalewatch-mcp

MCP (Model Context Protocol) server for **[WhaleWatch](https://whalewatch.wired.fund)** — a 7×24
Polymarket whale & smart-money monitor with a public, hash-chained track record.

Gives any MCP client (Claude Code, Claude Desktop, or your own agent) direct tools over the
WhaleWatch read-only API: live whale fills and the orders they merge into, smart-money consensus,
per-strategy paper records, the data-continuity clock, what the smart-money pool is holding, large
combo (parlay) fills, the biggest winners, and on-demand market and wallet cards.

## Quick start

```bash
claude mcp add whalewatch -- npx -y whalewatch-mcp
```

With an API key (unlocks the signal tools). Sign in on the
[pricing page](https://whalewatch.wired.fund/developers/pricing) to get a free one; its signals are 30 minutes late:

```bash
claude mcp add whalewatch -e WHALEWATCH_API_KEY=<your-key> -- npx -y whalewatch-mcp
```

## Tools

| Tool                     | Key required         | What it returns                                                                            |
| ------------------------ | -------------------- | ------------------------------------------------------------------------------------------ |
| `get_health`             | no                   | Engine liveness: per-loop heartbeats, stale flags                                          |
| `get_continuity`         | no                   | Day-by-day data coverage, the 30-day uninterrupted streak and its start day                |
| `get_record`             | no                   | Published-signal scorecard per strategy + the sha256 digest-chain tail                     |
| `get_pulse`              | no                   | Daily market-pulse boards, incl. day-over-day open-interest changes (`oi`)                 |
| `get_upstream_status`    | no                   | How far behind Polymarket's Data API says its own data is                                  |
| `get_display_loops`      | no                   | Display-only loops (holdings, combos, OI, UMA, market snapshot): last run, failures, age   |
| `get_settlement_radar`   | no                   | UMA resolution progress for markets with published, unsettled signals                      |
| `get_index`              | no, key = more days  | One daily index (smart-money buy share, whale net inflow, wipe-out cost), frozen per day   |
| `get_rewards`            | no, key = more days  | Markets paying liquidity rewards now; with `conditionId`, that market's daily history      |
| `get_perps_liquidations` | no, key = more days  | Perpetuals liquidation fills (a lower bound), or hourly / daily buy, sell and liq totals   |
| `get_signals`            | yes                  | Main machine feed: raw events, folded views, per-strategy paper entries                    |
| `list_signals`           | yes                  | What THIS key actually receives (enabled definitions + strategy codes)                     |
| `get_holdings_board`     | yes, realtime        | Markets ranked by what the smart-money pool holds now, with UMA progress on the top 50     |
| `get_holdings_moves`     | yes, realtime        | Opens, adds, trims and exits between hourly holdings snapshots                             |
| `get_combo_radar`        | yes, realtime        | Large combo (parlay) fills of the last 7 days with legs and results, plus a settled record |
| `get_market_oi_history`  | yes, realtime        | One market's daily open interest over 30 days: day changes, streaks, the biggest day       |
| `get_big_winners`        | yes, realtime        | Biggest single-position winners + profit leaderboard, tagged with our reading              |
| `get_orders`             | yes, `large` scope   | Orders (one wallet's split fills merged into one) and their chains as they stand now       |
| `get_order`              | yes, `large` scope   | One order: its fills, every event of its chain (the bus[] / webhook / stream object)       |
| `get_market_card`        | yes, `market` scope  | On-demand depth snapshot for one market (hits upstream; 429 = retry later)                 |
| `get_market_holders`     | yes, `market` scope  | Top holders on both sides of one market, smart money tagged                                |
| `get_market_pretrade`    | yes, `market` scope  | Six pre-trade readings of one market: smart money, whale flow, holders, depth, yield       |
| `get_market_resolution`  | yes, `market` scope  | Where one market stands in UMA resolution                                                  |
| `get_event_card`         | yes, `market` scope  | Every sub-market of one event side by side: price sum, 24h large fills, holdings, alerts   |
| `get_wallet_pnl`         | yes, `wallet` scope  | One wallet's PnL history split into positions vs rebates/rewards, all-in vs profile figure |
| `get_wallets_intel`      | yes, plan with intel | Up to 100 wallets at once: stats, smart-money band, labels, follow verdict (POST)          |

Keyed tools without a key answer with instructions instead of disappearing — "you lack the
key" and "the capability does not exist" are different facts. The holdings / combo / winners /
open-interest reads and the order, market, event and wallet tools serve realtime-tier keys only; a delayed key gets a 403
explaining why. The market-replay endpoint (`/api/market-card/{cid}/replay`) and the 24-hour
upstream-lag curve (`/api/upstream/history`) are large chart series and are deliberately not tools.

## Configuration

| Env var               | Default                         | Meaning                                                 |
| --------------------- | ------------------------------- | ------------------------------------------------------- |
| `WHALEWATCH_API_KEY`  | _(unset)_                       | API key issued by the operator (sent as `x-feed-token`) |
| `WHALEWATCH_BASE_URL` | `https://whalewatch.wired.fund` | Point self-hosted deployments at their own base         |

API tiers, scopes and field semantics: <https://whalewatch.wired.fund/api-docs>. The same API as a
machine-readable OpenAPI 3.1 document: <https://whalewatch.wired.fund/api-docs/openapi.json>.

## Notes

- Read-only by design: this package holds no keys of its own, places no orders, and every
  tool maps onto one documented endpoint (`get_rewards` and `get_perps_liquidations` switch to
  the matching history endpoint with one argument).
- 0.4.1: `get_rewards` (markets paying Polymarket liquidity rewards now, highest daily rate first;
  with `conditionId`, that market's daily history) and `get_perps_liquidations` (perpetuals fills flagged
  as liquidations, paged back with `before`; `view: "history"` for hourly or daily totals). Every
  liquidation figure is a lower bound. No key needed: without one, 7 days of history; a paid key 90 days.
- 0.4.0: `get_wallets_intel`, the first tool that sends a POST: up to 100 wallets in one call, each with
  its stats, smart-money pool membership and score band (never the raw score), labels, follow verdict and
  same-entity wallets when that view is public; unknown wallets come back as `known: false`. Needs a key whose
  API plan includes wallet intel; every address counts against the plan's per-minute limit.
- 0.3.12: `get_index`, the daily indices (smart-money buy share, whale net inflow, settlement wipe-out cost;
  fresh-wallet longshot bets once public). One value per UTC day, frozen once and never rewritten; a missing day
  is null. No key needed: without one you get the last 7 days, a paid key 90 days, a developer key everything.
- 0.3.11: `get_market_pretrade`, the six pre-trade readings of one market (smart-money holdings per side,
  whale net buying over 24 h, top-10 share of open interest, holders underwater, book depth within 2¢,
  yield to end for markets at 90¢ or more). Needs a realtime key with the `market` scope.
- 0.3.10: `get_orders` and `get_order`, the order lookups. This site merges one wallet's fills on the same
  side of one market within a few minutes into one order and links its later adds, exits and flips into a
  chain; `get_order` also returns the fills (kept 90 days), every event of the chain (the same object that
  `bus[]` events of sourceType `order`, webhooks and the live stream carry) and the order-book readings.
  Both need a realtime key with the `large` scope. `get_signals` describes the `order` events on `bus[]`.
- 0.3.9: no tool changes. `get_display_loops` describes the fifth loop, `market_snapshot`: the 5-minute
  snapshot of the top 1,000 markets by 24-hour volume behind the site's all-markets table.
- 0.3.8: no tool changes. `package.json` carries `mcpName` (`io.github.kydlikebtc/whalewatch`) and
  this folder has the `server.json` the official MCP registry lists the server from.
- 0.3.7: `get_event_card`, the event page's data: every sub-market of one event side by side, with the
  price sum of negative-risk events (midpoints plus the executable sums at the ask and the bid), the last
  24 hours of fills of $10k or more per sub-market and per wallet across the event, smart-money holdings,
  open interest and this site's alerts. Needs a realtime key with the `market` scope.
- 0.3.6: `get_signals` describes the two new fields on sports and esports `bus[]` events: `gamePhase`
  (`pregame` or `inplay`, the event before or after kickoff) and `gameStartTs` (the kickoff).
- 0.3.5: `get_market_oi_history`, the open-interest trend behind section 04 of the market card: up to
  30 daily readings from this site's own snapshots, each day's change next to that day's volume and
  price, and 7 / 14 / 30-day summaries (streak, up and down days, the biggest day's share).
- 0.3.4: `get_combo_radar` describes the new `record` block: settled combos' actual all-win rate against
  the average fill price and leg product, by leg count and same-game vs cross-game, with 95% ranges
  clustered by decision day (`verdict` reads `thin` under 30 days).
- 0.3.3: `get_holdings_board` takes `settlement=active` and describes the new per-market `settlement`
  field (UMA resolution progress of the top 50 markets); `get_display_loops` lists the fourth loop.
- 0.3.2: `get_display_loops`, the status page's display-only loops (holdings snapshot, combo intake,
  open-interest snapshot) — deliberately outside `get_health`.
- 0.3.1: `get_big_winners` describes the new `backtrack` (did this site flag the win before settlement, and
  how early) and `leads` (out-of-pool winners, and how many joined the pool on their own) fields.
- 0.3.0: `get_holdings_moves`, the position-moves feed behind the holdings page's Moves view.
- 0.2.0: nine new tools (above); `get_signals.windowHours` now only accepts the values the API
  serves (6 / 12 / 24 / 48) instead of any integer up to 24.
- Source lives in the [polymarket-whalewatch](https://github.com/kydlikebtc/polymarket-whalewatch)
  repository under `mcp/`.

## License

MIT, see [LICENSE](LICENSE). The rest of the polymarket-whalewatch repository, including the
site this server talks to, is AGPL-3.0.
