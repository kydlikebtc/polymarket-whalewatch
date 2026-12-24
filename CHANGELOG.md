# Changelog

1.0.0 is the first version. Until then nothing was versioned or tagged, so entries are grouped into
**functional batches**: a coherent piece of work, the date range of its commits, and the short
hashes to `git show`. Newest first. Batches go on under a version's heading from here on; how a
version is made is in [docs/releasing.md](docs/releasing.md).

Two habits borrowed from [Keep a Changelog](https://keepachangelog.com): entries describe the
user-visible effect rather than the file diff, and corrections get the same billing as features.
Corrections matter more here than in most repositories, because this one publishes numbers — hit
rates, P&L, edge — and several of those numbers were wrong before they were right. The table below
indexes every fix that changed a published figure.

Scope: 2026-06-23 → 2026-09-07. Test suite at the end of that range: 2114 tests across
163 files (`npm test`).

## 1.0.0 (2026-12-24)

The first version with a tag and a ready container image. It is the code the official site is deployed from.

**What it does.** Watches public Polymarket data around the clock, merges split orders, says who is behind a large
trade, sends alerts to Telegram, Discord and browsers, and grades every published signal after its market settles.
64 pages in Chinese and English, a REST and streaming API, and an MCP server.

**Try it.** `npm install && npm run demo` fills every main page with invented data, offline and without keys. With the
image: `docker run --rm -p 3000:3000 -e WHALEWATCH_DEMO=1 ghcr.io/kydlikebtc/polymarket-whalewatch:1.0.0`

**Run it.** See [Self-hosting](https://github.com/kydlikebtc/polymarket-whalewatch#-self-hosting). An existing
deployment needs no change: the service, volume and default image names in `docker-compose.yml` are the same, and the
database migrates itself on start.

**Not in it.** No trading, no custody and no copying of trades. Following whales has shown no edge in our own audits;
the record page says so with numbers.

License: AGPL-3.0. The API examples and the MCP server are MIT.

## Corrections that changed reported numbers

| Date       | Commit     | What was wrong                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-24 | `7feebca4` | The "after costs" P&L on `/follow` subtracted the chase cost from a realised P&L that was already computed at our own entry price, so the premium over smart money was charged twice. When the entry sat far below the smart-money average the sign flipped and money was added: 一边倒分歧 read **+$12,426,870** after costs against a realised **−$36,067**. The figure is now realised P&L with the entry repriced at the order-book snapshot, minus the protocol fee; one position's chase cost is bounded by its stake. |
| 2026-11-03 | `dd8a481`  | Net P&L came from the undocumented `user-pnl-api` host, which now answers fresh requests with a client error, so net P&L on the dossier, in the smart-money score and in the admission check stopped moving, or read `—`. When it stopped is not known: the date first given here, 2026-10-12, came through a probe tool that serves cached copies. It now reads the newest `trade_pnl` of `/v2/user-pnl`, with a cache-buster.                                                                                              |
| 2026-08-21 | `cba1193`  | "Retained exposure" was inferred from buys and sells alone, but a Polymarket redemption is a separate `REDEEM` activity event that never appears in the trade feed — so once a market settled, net shares froze at the pre-settlement level forever. One wallet that had redeemed all 3,200,000 of its shares was still shown holding **$1,829,963**; its real position was zero. The losing side was inflated the same way, at cost basis against a settlement price of 0. Exposure is now zeroed on settled markets.       |
| 2026-08-18 | `58c6b16`  | 95% intervals were computed per alert, but 3852 settled alerts sat in only 669 markets (one held 201) — alerts in one market are copies of a single random event, which understated the error by ~1.9x. Now clustered by market; the point estimate still counts alerts.                                                                                                                                                                                                                                                     |
| 2026-08-18 | `524d682`  | X posts read the category from `market_meta.category`, empty for all 745 cached markets; the real data was in `event_category`. Every post shipped with only `#Polymarket`.                                                                                                                                                                                                                                                                                                                                                  |
| 2026-08-04 | `80d2d34`  | The implied-probability baseline summed the raw fill price for SELL rows while `settleWon` scores a SELL as won when price _falls_. Ten zero-edge SELLs at 0.20 that all went to zero were graded 6.3σ alpha; corrected to 1.58σ, inside noise.                                                                                                                                                                                                                                                                              |
| 2026-08-04 | `bb4fe4f`  | Consensus upgrade rows counted one consensus event several times in the record.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-08-04 | `0e52e33`  | Protocol fees were never booked. P&L split into three explicit tiers, subtractable only within a tier (`fd6c3f4`).                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-08-04 | `bbc2b61`  | Settlement was pinned on prices a UMA dispute could still overturn; disputed markets are now held.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-07-28 | `e9c658e`  | The ε "tie" dead-band was applied to binary 0/1 settlements, making it one-sided: a 0.997 alert could only lose, a 0.001 alert could only win.                                                                                                                                                                                                                                                                                                                                                                               |
| 2026-07-28 | `d04e08b`  | "At least X% after removing luck" was a Wilson lower bound on the _raw_ hit rate — it removed sampling luck but never the market baseline, i.e. it silently used 50% as the yardstick. Replaced with hits vs. implied expectation plus σ.                                                                                                                                                                                                                                                                                    |
| 2026-07-26 | `f7bdc01`  | Net position was `buyUsd − sellUsd` cash flow, which labels round-trips as net buying. Replaced with share-based cost exposure across consensus, disagreement, accumulation and discovery.                                                                                                                                                                                                                                                                                                                                   |
| 2026-07-26 | `1d6eb0b`  | Market-maker flow was counted as directional opinion in consensus and disagreement.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-07-07 | `42af83b`  | Net P&L summed `/closed-positions`, which is sorted by `realizedPnl` descending under a page cap — so it only ever saw the winning slice. One wallet displayed **+$22.96M** against a true **−$6.14M**. Now uses the official user-pnl endpoint.                                                                                                                                                                                                                                                                             |
| 2026-07-07 | `d1b5f69`  | Truncated samples still produced a win rate; bot wallets showed fake 100%. Truncated now renders `—`, and wallets trading ≥1000 distinct markets are classified as market makers with no win rate at all.                                                                                                                                                                                                                                                                                                                    |
| 2026-07-02 | `163dcb5`  | Positions held to zero produce no closing transaction, so they never reach `/closed-positions` — wallets that rode losers to zero showed fake perfect records. One wallet went from `100% · +$56.6m` to `91.1% · +$55.1m` over 439 settled.                                                                                                                                                                                                                                                                                  |
| 2026-07-02 | `f302050`  | `/activity` sorting is unreliable and Cloudflare caches the mis-sorted payload per URL, so a _wrong_ first-activity timestamp was cached permanently. Now the sorted query is only a candidate, verified with an end-filter probe.                                                                                                                                                                                                                                                                                           |
| 2026-07-02 | `cf13665`  | Gamma `/markets` silently returns nothing for settled markets unless `closed=true` is passed, so settlement backfill never fired in production — unit tests mocked the call and hid it.                                                                                                                                                                                                                                                                                                                                      |

## Batches

### 2026-12-24 — Free API keys are open

- Anyone who signs in can claim one Free-plan API key, on `/developers/pricing` or under My account → API key: signals 30
  minutes late, 7 days of daily history, 30 requests a minute. The switch `api_free_keys_open` is now on by default; turning
  it off stops new keys and leaves claimed ones working.
- **Fixed before it could cost anyone money:** a claimed Free key stayed on Free after its owner bought a plan, because a
  plan set on the key won over a purchase. The same key now moves up to what was bought, realtime signals included, and
  goes back to Free when the plan ends. A Free key does not use up one of a member's key slots.
- All Free keys together share 600 requests a minute, and one account can claim at most three times a day, so free use
  cannot crowd out paying customers. When the shared limit is reached the 429 says so.
- `/manage → 会员账单 → API 套餐` shows whether the $29 plan is ready to sell: free keys open for 14 days, a median alert
  delay of 15 seconds or less over 7 days, and three free keys in steady use. The first day all three hold, the operator
  gets one message with the two steps left. Selling stays a manual step.
- The API customer table names owners by Discord name or email when there is no label or Telegram name.

### 2026-12-24 — Sign in with an email code

- People without Telegram or Discord can sign in: enter an email address, get six digits, type them in. The first
  sign-in creates a free account, like the other two ways. The option appears once the site has `RESEND_API_KEY` and
  `EMAIL_FROM`; until then the sign-in page looks as before.
- A code works for ten minutes, once, for five tries, and only in the browser that asked for it. One address gets an
  email a minute and five an hour, and the whole site stops at `EMAIL_DAILY_LIMIT` in 24 hours (90 by default).
- An email can also be linked to an existing account under My account → Connections. Discord can now be disconnected when
  an email is linked; before, only Telegram counted as another way in.
- Email is for signing in only. No alerts are sent to it. The operator sees it in the subscriber table on `/manage`.

### 2026-12-24 — One whale story a day

- Once a day, after 01:00 UTC, the engine looks for one large buy worth telling in the last 24 hours. It reads the fills
  of the best five again from Polymarket, recounts amount, number of buys and average price, and takes the one that is
  best after the recount. A day without a good one has no story.
- Each story has a page at `/story/<date>` that lists every fill, a share image and a ready post in Chinese and English.
  It starts as a draft that opens only with a preview key. The operator gets it on Telegram (targets that receive 运维
  messages) and decides under `/manage → 对外产出 → 鲸鱼故事`. The site never posts it anywhere by itself.
- Stories are picked by size, by how many pieces the buy was split into and by how unlikely the bet was. Whether it won
  plays no part, and the page says so: showing only winners would make following whales look profitable. Market makers,
  hedged or half-sold buys and five-minute crypto markets are left out.
- Published stories are listed above the event recaps on `/recap` and in the sitemap.
- Gains and losses in the big figures of the wallet and recap pages are now green and red. A later CSS rule had painted
  them all in the text colour.

### 2026-12-24 — A demo with data, and ready images

- `npm run demo` serves the whole site on invented data. A new checkout used to open on empty panels, and most of them
  stayed empty for a day. The demo has some 230 markets, 170 wallets, a week of whale fills and 90 days of graded
  alerts; market, wallet and event pages work too. The image does the same with `WHALEWATCH_DEMO=1`.
- The demo cannot touch real data or reach anyone. It has its own database file and refuses to replace one it did not
  make, the engine does not start, requests to anything but this machine are refused, every page says that the data is
  invented, and search engines are told to stay out.
- On a deployment's first day the home page says which numbers are still missing and when they will appear.
- A Release workflow builds the image for amd64 and arm64, starts the demo in it to see that it works, and publishes
  tag, notes and image when a maintainer starts it by hand. `WHALEWATCH_IMAGE` in `.env` makes Docker Compose use a
  published image instead of building one.
- `package.json` says 1.0.0, and so does the page footer.

### 2026-12-24 — English pages with their own address

- Every public page now has an English address: `/en/markets` beside `/markets`. A page under `/en` is English for
  everyone, and the links on it stay under `/en`. The language button in the top bar switches between the two addresses
  without a reload, so a copied address opens in the language it was copied in. An address without `/en` still follows
  the visitor's choice and browser.
- A browser that lists neither Chinese nor English now gets English; until now it got Chinese.
- Search engines were sent Chinese only, and a market page reached them with 223 characters of text. Each page now names
  its other language, the title and description under `/en` are English only, and market, wallet and event pages end with
  "Key facts" that the server writes into the page: price, volume, open interest, the wallet's record, and up to ten of
  the latest large trades recorded here in the past 30 days. The page header shows the market's name at once instead of
  after loading.
- Event pages may now be indexed when the event is in the current market snapshot.
- The sitemap listed 9,464 addresses, most with a line or two of text. It now lists whitelisted wallets, other wallets
  and markets with at least three alerts in 180 days (at most 1,000 and 1,500), the 300 busiest events and the fixed
  pages, each in both languages. A page that is not listed still opens and may still be indexed.
- Share images under `/api/og/` are allowed in `robots.txt`; they were blocked together with the API.

### 2026-12-24 — Counting which pages are opened

- The menu has some forty pages and nothing said which of them are read. The site now adds one to a daily counter when a
  page is opened. After two weeks `/manage → 对外产出 → 页面访问` names the menu pages below 1% of all visits, the
  candidates for merging into five main lines. The menu itself is unchanged until then.
- The counter holds a date, a kind of page and a number. A wallet page is sent as `/wallet/[address]`: the address stays
  in the browser. There is no cookie, no visitor id and no stored IP address. Automated browsers, and a browser that
  holds the admin token, are not counted.

### 2026-12-24 — Lists a phone can scroll

- Long lists on a phone now start with 30 rows and add 30 per tap. `/trades` was 78,000 pixels tall on a phone and is
  now about 7,700; `/discovery`, `/combos`, `/alerts`, `/new`, `/markets`, `/holdings`, `/accumulation`, `/voices` and
  `/recap` follow the same rule, and so does every page built on the shared table. Sorting, filters and totals still use
  all rows, and the lists are unchanged on a desktop.
- A row folded into a card puts three short fields side by side instead of one per line, with the market name on top.
  Fields that have nothing to show are left out on `/new`.
- `/record` opens with one table: every public strategy on a line, its hit rate for 30 days and for all time against the
  market baseline, and its paper P&L. On a phone each strategy below it is folded to its name until opened.

### 2026-12-24 — Pages that load less than half as much script

- Every page downloaded the whole site's text in both languages, about 750 kB of compressed script before anything
  could be clicked. A page now carries only its own text: 180 to 300 kB on most pages, 350 kB on the two heaviest
  (`/whales`, `/guide`).
- `/discovery` recomputed its scorecard, hall of fame and trading styles from every alert on each visit, which took
  three to four seconds, and sent 1.7 MB. Those three parts are now computed every half hour, the lists every minute,
  and visitors get the last result at once while a new one is being made. The evidence behind a wallet is fetched
  when a row is opened or a search is typed. The list itself is 63 kB compressed instead of 393 kB.
- The hourly heat map on `/perps/funding` drew one element per hour and market, 15,900 on the page. Each row is now one
  element; the colours and the hover text are the same readings, in eight steps per direction.
- `/record`, `/accumulation` and `/discovery` hold the space of their tables while loading, so the footer no longer
  jumps.

### 2026-12-24 — A first screen that says what this is

- The home page opened with a sign-up guide and a strip of figures, and nowhere said what the site does. Visitors who are
  not signed in now see three things first: one sentence, the biggest whale bet of the past 24 hours, and a button to the
  public Telegram channel.
- The bet says who, what they bought, how much and whether it is up or down now, or how it settled. A bet is one order
  (consecutive buys of the same outcome by the same wallet) of $10,000 or more at an average price between 5¢ and 95¢.
  Market makers are left out, and so is a wallet that also bought the other side or has already sold half. The gain or
  loss is shares × price now minus cost, as if still held, before fees; without a price it shows "—".
- It is rendered on the server, so it is in the first response and does not wait for scripts.
- Signed-in visitors keep the bet only. The three-step guide now appears after signing in, not before.

### 2026-12-24 — Switches that open and close themselves

- Features that ship switched off waited for someone to read the numbers, and most never got turned on. The engine now
  opens a switch once its daily gate has passed three days in a row, at most one a day, and closes it again when
  something goes wrong: its loop stops, a third of order pushes fail while Telegram itself is up, coverage stays under
  the bar for two days, one person gets hundreds of messages. Every change sends an operations message with the reason,
  and a closed switch stays closed for 14 days.
- Covered: order pushes, small-order-only pushes, same-event merging, slow build-ups in split-order totals, smart alerts
  by skill list, Segment Pick pushes (new gate: 100 settled paper trades, 2 standard deviations above the prices paid),
  smart-money exit, new-market, ladder, perps funding, perps whale and perps liquidation alerts.
- Anything about charging, public statements, naming wallets or spending money stays manual, and the board says why.
- A switch the operator closed is never reopened, and one the operator opened is never closed: it only sends a warning.
  Nothing opens without a Telegram target for operations messages, in the engine's first hour, or while a loop is
  stalled. `/manage` → 开关总表 shows what each switch will do next, with "只手动" per switch and "暂停自动" for all.
- Strategy push changes made by hand are now in the switch log too.

### 2026-12-24 — The alert record at the price a reader could get

- `/record` scored alerts at the whale's own fill price, which nobody reading the alert can get. "Following when the
  message arrives" now opens with a table for per-fill alerts: for each large and smart-money buy alert of the last 30
  days, the best ask read right after it went out, the hit rate against what that ask implied, and the return per $1 at
  the ask next to the return at the whale's price. The difference is the cost of following.
- The readings were already being collected for the follow verdicts, so the table has data from the first day. The
  existing record is unchanged. Fewer than 30 decided alerts shows a count, not a rate.

### 2026-12-24 — A strategy whose rules are re-derived every week

- A new paper strategy, 分段优选 (Segment Pick), follows smart-money buys only in the slices where they have actually won
  more often than their entry prices said: a slice is a category, a price band, pre-game or in-play, and a minimum size.
- The slices are found again every week from the last 50 days. Hundreds are tried on the first 35 days, with the expected
  share of lucky finds held at 10%, and a slice is used only if the last 15 days agree and it wins at least 1¢ more per
  bet in both. Bets in one event are counted as one when judging luck. A slice in use is dropped after 100 settled bets
  that did not beat their entry prices. With no slice in use the strategy opens nothing.
- The card under Manage → 阈值重推 → 信号健康度 lists every slice near the top, passed or not, and always shows 70–80¢, the
  band the calibration page pointed at.
- The strategy is paper only and its alerts are off, like every new one. API: new strategy code `segment_pick` and source
  `segment`.

### 2026-12-24 — Strategies that do not beat their entry prices stop sending alerts

- Once a day every strategy that sends alerts is checked: with 200 or more settled paper trades (last 30 days, or the
  latest 200 if there were fewer) and no more wins than the entry prices implied, its alerts stop. It keeps recording in
  the background, and signals it had already sent still get their settlement message.
- `/record` marks such a strategy "Retired" with the numbers at that moment and lists it last. The strategy furthest
  ahead of its entry prices, with at least 100 settled, is marked "Leading now" and comes first. `/follow` marks retired
  ones too.
- Operators get one message naming what was stopped, and can turn a strategy back on under Manage; it then needs 200 new
  settlements before it is judged again.
- API: `/api/record` gains `status` and `retired` per strategy; `/api/signals` keeps a retired strategy for 14 days so
  its open signals can settle.

### 2026-12-24 — A second smart-money list, chosen by skill and run next to the current one

- The current pool is picked mostly by profit, and 30 days of its alerts won exactly as often as their entry prices said
  they should (3,764 of 7,105 against an expected 3,762.5). A new list picks wallets whose results are hard to explain by
  luck. For each wallet the last year of positions is re-run up to 10,000 times, once with the sign of every event's P&L
  flipped at random and once with every settled bet redrawn at its entry price; the real result has to beat both. Because
  many wallets are tested at once, the cut-off keeps the expected share of lucky accounts on the list at 10% or less.
- Candidates are the current pool plus wallets that made buys of $2,000 or more on at least three days. Twelve wallets are
  tested every ten minutes and re-tested weekly.
- Both lists are recorded side by side: the first buy of $2,000 or more per wallet and outcome, at the price paid, and
  whether it won. The card is under Manage → 阈值重推 → 信号健康度.
- Nothing published changes. One switch, off by default, makes smart-money alerts use the new list; its gate asks for 30
  days, 30 settled events on each list and a lead larger than luck explains. Consensus, strategy signals and scores keep
  using the current pool either way.

### 2026-12-24 — Opportunities and Movers list live markets only, and categories are the main ones

- Movers and Volume surge (home and category pages, and the 4-hourly overview) only rank markets priced between 5¢ and
  95¢, and list one market per game or event. All ten 24-hour movers used to sit at 0.05¢ or 99.95¢: finished games
  travelling from even money to their result, four of them from the same game.
- `/opportunities` applies the same two rules to every table except near-resolution yield. "Smart money buying, price
  hasn't run" also gets a floor: a side trading more than 10¢ below the smart-money average is mostly losing, not cheap
  (19 of 40 rows were that far below, the worst by 82¢). Markets missing from the latest snapshots are dropped. Each row
  says how many more markets of the same event qualified and links to the event.
- An event whose tags hold no main category used to take its first tag as its category, so `/category` listed Iran, Iran
  Regime, putin, Cuba, Trump and Oil next to Sports. Those tags now map to a main category and stay as the subcategory
  (World · Iran). Unknown tags go to Other, and the original tag is kept in `event_category.category_raw`. Stored history
  is regrouped once when the database opens; totals per hour do not change. Old links such as `/category/iran` open the
  category the tag now belongs to.
- Category filters in personal rules and Discord routes now ignore case and accept the old tag names. The rule form
  suggests typing `politics,sports`, which never matched anything before because events carry `Politics` and `Sports`.

### 2026-12-24 — One set of numbers per strategy on /record and /follow

- Every strategy card on `/record` now has one row each for the last 30 days, the last 90 days and all time, and every
  figure in a row covers the same signals. The card used to put an all-time count of published signals next to a 30-day
  hit rate, so one strategy read "170 published, 100% hit rate" when the 100% was 13 out of 13.
- Below 30 settled signals the card shows a count ("13/13 hit, small sample") instead of a percentage.
- The list of settled signals under each card starts closed, which makes the page a fraction of its old length on a phone.
- `/follow` no longer annualises returns: a few weeks stretched to a year read +843% and −630%. The slot shows the
  P&L after costs instead, with how many positions it covers. The account table shows the plain return for the period.
- The after-costs P&L was wrong and has been corrected; see the table above.
- "Large alerts" in the three-layer record never had a sample because the alert engine only pushes listed wallets, and
  those are filed as smart-money alerts. The group is now called "large trades by unlisted wallets" and only appears when
  such alerts exist. The latency table files Discord alerts the same way Telegram does.
- `GET /api/record` gains `strategies[].windows` with the three periods. Existing fields are unchanged. The embeddable
  record card counts published signals over the same 30 days as the record next to it.

### 2026-12-24 — Alerts read a live trade feed again

- Large and smart-money alerts were reaching readers a median of about two minutes after the fill (121 s and 110 s over
  seven days), and nearly all of it was spent before the site had even read the trade. The same `/v2/trades` URL kept
  answering from one frozen copy for up to about five minutes, and the alert loop asks one identical URL every four
  seconds. Every read of the trade feed now carries a value nobody has used before, as the other Data API reads already
  did, so it cannot be served an old copy.
- If the feed ever refuses that extra parameter, the read falls back to the plain URL instead of failing.
- The alert-latency table on `/record` shows the last 24 hours next to the seven-day figures, so a change in speed is
  visible the next day.
- The daily upstream canary reports how old the newest fill is with and without the parameter, and warns when the
  live read is more than 90 seconds behind.

### 2026-12-23 — Source link and version in the page footer

- Every page ends with a small footer: a link to the source code, the licence, and the version that is running. The main
  program is AGPL-3.0, which asks a public site to offer its users the source of the version they are using.
- `SOURCE_CODE_URL` points the link at another repository, for sites that run a modified version. When the image is
  built with `GIT_COMMIT=$(git rev-parse HEAD) docker compose up -d --build`, the footer shows that commit and the
  link opens it.

### 2026-12-23 — README with live screenshots and the site's own logo

- Both READMEs lead with the site's top-bar wordmark (`docs/brand/`, light and dark) and a screenshot of the live
  overview page, then say why to use it, show ten pages with links to each, and give three ways to start: the official
  site, a server of your own, or the data API and MCP server.
- New tables: where to go on the official site, website or self-hosted, and the API plans as the pricing page lists them.
  The full feature list, the optional integrations and the document index are folded.
- `scripts/readme-screenshots.mjs` takes the 24 screenshots (12 per language) from any deployment. The five PNGs from
  June and July and `docs/logo.png` are gone.
- `.dockerignore` leaves `docs/screenshots` and `docs/brand` out of the image; no page reads them.

### 2026-12-22 — README rewritten for the open-source release

Both READMEs are rewritten as the front page of an open-source project with an official site: links to the site, the
user guide, the API and the Telegram channel up top; what the official site has that a fresh deployment doesn't; a
short feature overview (each page is explained in the site's own `/docs` guide); the edge-audit findings in brief;
self-hosting with a production checklist and a table of optional integrations; how it works; contributing; the
license. The long per-page descriptions, the done-items roadmap and the July screenshot gallery are gone from the
README (the guide and this changelog carry them). New `docs/logo.png` is the WW mark.

### 2026-12-22 — Docker files and favicon rewritten

The files that still came from an early outside contribution are written afresh, so the whole repository can be
relicensed by its maintainer:

- `Dockerfile`: same base image (`node:22-bookworm-slim`, now one `NODE_IMAGE` build argument for both stages), same
  build steps and the same runtime file set. Files are owned by `node` as they are copied (`COPY --chown`) instead of a
  recursive `chown` afterwards, which duplicated every file in a second layer. Stages are named `build` and `runtime`.
- `docker-compose.yml`: new comments; the resolved configuration (`docker compose config`) is identical, including the
  service, container, image and volume names and host port 61001.
- `.dockerignore`: same entries, grouped and commented.
- `app/favicon.ico`: the WW mark from the home-screen icon (`/api/pwa-icon`) at 16, 32, 48 and 64 px, replacing the
  blue chart icon. The hand-written `<link rel="icon">` in `app/layout.tsx` is gone: Next adds it from
  `app/favicon.ico`.

### 2026-12-22 — Security pass before open-sourcing

- Outbound webhooks no longer reach private networks (`lib/webhookTarget.ts`). Members have registered their own
  endpoints since `/api/me/webhooks`, and deliveries leave from inside the server's network. Registration (member and
  admin) refuses localhost names, private, link-local and reserved IP literals and URLs with a user name or password;
  every delivery also resolves the host and refuses a private answer, and asks fetch not to follow redirects. A 3xx or
  a refused address counts as a permanent failure; the admin test button says which. `WEBHOOK_ALLOW_PRIVATE=1` turns
  the check off for self-hosted receivers on the same network.
- Telegram sign-in compares the hash only when it is 64 hex characters, so a crafted non-hex value is refused instead
  of throwing (500).
- The weekly gate-readings workflow skips itself in a public repository (forks included) unless the repository
  variable `OPS_REPORTS_IN_PUBLIC` is `true`: its summary and the weekly ops issue carry production readings.
- `SECURITY.md` describes the member side (Telegram and Discord sign-in, Stripe, self-service webhooks, push), the
  extra secrets and the personal data in the database, and says plainly that outside production mode every request is
  admin.

Behaviour change: a webhook URL that answers with a redirect, or that points at a private address, stops receiving
deliveries. After deploying, check that the registered endpoints still succeed (the test button on `/manage` shows
why one is refused).

### 2026-12-22 — Site details come from configuration

A copy of the code no longer names the official site unless it is told to.

- `PUBLIC_URL` defaults to `http://localhost:3000` (it was `https://whalewatch.wired.fund`); the engine warns at start when
  `NODE_ENV=production` and `PUBLIC_URL` is unset. Share images and the CSV attribution lines name the host taken from
  `PUBLIC_URL` (`lib/siteDefaults.ts`), so the official site's output is unchanged when it is set; the record page's
  licence chip reads "credit this site".
- The ↗ trade link on market rows comes from the new optional `TRADE_LINK_BASE`; unset, it opens the market on
  Polymarket. The official site keeps its old target with
  `TRADE_LINK_BASE=https://onchain-dev.wired.fund/polymarket/trade-slug?slug=`.
- The web-push contact falls back to the repository URL; the upstream `User-Agent` and the package name are now
  `polymarket-whalewatch` (were `polymarket-monitor`).

Deploy note: set `PUBLIC_URL` and `TRADE_LINK_BASE` in the production `.env` before this reaches production.

### 2026-12-22 — Open source license

The repository moves from the personal-and-research source-available license to open source licenses:
AGPL-3.0-only for the site and the engine, MIT for `mcp/` (the `whalewatch-mcp` npm package) and `docs/examples/`.

- `LICENSE` is the unmodified AGPL-3.0 text, so GitHub detects it; `mcp/LICENSE` and the new `docs/examples/LICENSE`
  are MIT. `package.json`, the lockfile's root entry and `mcp/package.json` carry the SPDX names.
- New `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `TRADEMARKS.md` (the name and logo are not covered by the
  license) and `DISCLAIMER.md` (the old license's not-financial-advice section, kept as its own page).
- Both READMEs: the badge, and a license section that says which folder carries which license, what AGPL asks of a
  modified version that others use over a network, and what the license does not cover (Polymarket and Kalshi data,
  the published figures under CC BY 4.0 for the site's own computed values, the name).
- `CONTRIBUTING.md` gains "License of contributions"; the issue chooser's commercial-licensing link now points to the
  README's license section.

No code, route, API field or published number changes.

### 2026-12-18 — Accessibility and size check (Z12)

`scripts/a11y/axe-pages.mjs` (`npm run a11y`) runs axe-core in Chromium on 15 main pages (`scripts/a11y/pages.mjs`), each in
Chinese and English, light and dark, against a running server; serious and critical findings fail it. Before the fixes the
two Chinese themes had 1,190 serious findings, nearly all contrast in the light theme; after them all 60 page views have no
finding of any level.

- Light theme text colors, a shade deeper on the same hue (WCAG AA, 4.5:1): `--ww-link` `#0784c3` → `#0670a6`,
  `--ww-text-muted` `#6c757d` → `#636c74`, `--ww-up` `#00a186` → `#007a66` (and `--ww-up-strong`), `--ww-down` `#dc3545` →
  `#c82333`. Tints and borders are still computed from the old points. `--ww-link-solid` is `#0670a6` in both themes (white
  text 5.4; it was 4.1).
- Links inside running text (paragraphs, empty states, hints, note strips, callouts, the developer steps) are underlined.
- The language button's accessible name includes its visible label (「EN · 切换语言」).
- The onboarding footnote and the record table's 「还没有结算的样本」 use the muted grey instead of the faint one; the
  instrument cell of the liquidation ranking keeps link and tag apart; the site filter bar is a named region.

`scripts/perf-budget.mjs` (`npm run perf:budget`, run after a build, and in CI after the webpack build) reads each page's
first-load JS from the build manifests (root main files plus the chunks of the client components the page uses, gzip level
9, polyfills and lazy chunks left out) and compares it with `docs/perf-budget.json`, which holds one budget per bundler
(webpack for CI, Turbopack for the Docker image). A page more than 10% over its budget, or a page without one, fails;
`--update` rewrites the current bundler's budget. 64 pages measure 670–890 kB; about 500 kB of every page is the site-wide
translation dictionary.

### 2026-12-18 — API playground (Z11)

New page `/developers/playground` (tab 试用台 in the API pages' bar, linked from the overview): every operation of the
OpenAPI table (`lib/openapi/operations.ts`) as a form. The server page folds the table into form descriptions
(`lib/openapi/playground.ts`: path and query parameters with their enums, ranges and defaults, an example body for the
POST) and picks real path ids from the local database (`lib/openapi/playgroundSamples.ts`: the top market, the top
rewards market, a wallet, an event, the newest order; fixed fallbacks when a table is empty). The browser sends the
request same-origin with the key typed into the page (cookies omitted, so the call behaves like a program's) and shows
the status, timing, `content-type` / `cache-control` / `etag` / `retry-after` and the formatted JSON (first 60,000
characters). The live stream is not sent from the page; its curl uses `-N`. Under the form, the same call as curl,
TypeScript (fetch) and Python (requests), regenerated as the form changes: the key is always the environment variable
`WHALEWATCH_API_KEY` (optional-key endpoints send it only when set), never the key typed into the page, which lives only
in the component's state. Values are percent-encoded strictly enough to sit inside shell quotes. A unit test generates
the three snippets for every operation (TypeScript parsed, Python checked by the acceptance kit with `ast.parse`); the
acceptance script ran every generated curl against a local server with a developer key: 33 answered locally, the 6
on-demand lookups that need Polymarket's Data API answered their documented upstream failure from the container, and
every keyed endpoint refused the same call without the key; with a stand-in for the Data API and gamma in front of the
server, all 39 answered 2xx.

### 2026-12-18 — Rewards and perps liquidations in the data API (Z10)

Four read-only data endpoints over tables the Z3 and Z5 loops already fill, under the same rules as the other
`/api/data/*` endpoints (API reference §28): key optional, depth by the key owner's plan, 401 on a bad key instead of a
silent downgrade, 400 on any bad parameter, 60-second cache with ETag, and one shared per-minute budget. Zero upstream,
not a signal.

- `GET /api/data/rewards` (`lib/dataRewards.ts`): the markets paying liquidity rewards now, highest daily rate first, with
  the scoring max spread and min size, upstream competitiveness, price and 24 h volume, plus the count and daily total of
  every rewarded market. The same for every plan; the /rewards page's $1,000 estimate is not included.
- `GET /api/data/rewards/{cid}/history`: the last reading of each finished UTC day from `rewards_day`; a day with no
  reading is null, not zero, and there are no points before the market's first recorded day. Daily only: 7 days without a
  key, 90 with a paid key, 400 with a developer key (the table keeps 400 days, pinned by a test).
- `GET /api/data/perps/liquidations` (`lib/perps/dataLiq.ts`): fills upstream flagged as liquidations, newest first,
  filtered by instrument, liquidated side and size, paged back with `before` set to the previous page's `next`
  (`<ms>:<trade id>`). 7 days without a key, 90 with a paid or developer key (the table keeps 90 days). An unknown
  instrument answers 404.
- `GET /api/data/perps/liquidations/history`: hourly or daily taker buys, sells, trade count and long/short liquidations
  from `perps_trade_hour`, per instrument or site-wide, only for finished hours read in full: the window ends at the last
  whole hour before the instruments were read through (site-wide, the earliest read time of the instruments that are not
  lagging, the same rule as the /perps/liquidations bars). Each point says how many hours were read; an instrument counts
  every hour from its first fill as read (no row means no trades, 0), the site total only the hours with a row (null
  otherwise). Hourly needs a paid or developer key.

Every liquidation figure is a lower bound: upstream only flags the fills its insurance fund took over. OpenAPI gains four
operations and four response types; the MCP server goes to 0.4.1 with `get_rewards` (a `conditionId` switches to the
history) and `get_perps_liquidations` (`view: "history"` switches to the totals). The perps pages, the guide and the docs
stopped saying perps data stays out of the data API: their own figures still do, the liquidations are in.

### 2026-12-18 — My alert record on /me (Z9)

The /me 监控规则 tab gains “My alert record (last 30 days)” under the rule list (`app/me/RuleRecordPanel.tsx`), read
from the new session endpoint `/api/me/rule-record` (`lib/ruleRecord.ts`). One row per rule: how many notifications it
sent over the last 30 days (every kind counts) and, for rules that include large trades, smart consensus or new wallet
cohorts, the median move in cents in the alert's direction 1 hour and 24 hours later, the settled win rate (draws left
out, the same `settleWon` rule as /record) and, when the rule has a stake, the P&L of following each alert at its price
with that stake until settlement (fees and slippage left out). The inbox stores one row per event and not which rule
matched it, so each rule is matched again against the stored events with `matchWatchRule`, the same check delivery
makes: order notices go only to order rules, per-fill rows from rounds with order pushes on only to fill rules, as at
enqueue time; the maximum chase cannot be checked again, so a count can be slightly wider than what was received. A rule
counts from its last save. Grades come from `alert_outcomes`; an order chain counts once, through its first fill that
has an alert, and a consensus that grows counts its first alert only (folded per cell after picking the gradable rows).
A cell under 10 samples shows 「样本不足（n 条）」. No new table, zero upstream, cached a minute per user and recomputed
as soon as the rules change; the block is hidden when the user has no rules.

### 2026-12-18 — Perps order-book depth chart (Z8)

Each perpetual's page gains “Order-book depth (last 7 days)” (`app/perps/PerpsDepth.tsx`): resting bids (up, green)
and asks (down, red) within ±5, ±20 or ±100 bp of the mid, one bar per hour, with the best bid–ask spread in a pane
below, and a line above the chart giving the latest full hour's bids, asks and spread against the median of both sides
over the hours read. The figures are upstream's hourly averages of book snapshots taken every 30 seconds, read on demand
from `info/book-depth` (`interval=1h`, 168 full hours plus the current one in one request) when the page opens, through
the new page endpoint `/api/perps/depth/{symbol}` (`lib/perps/depth.ts`). Nothing is stored: each instrument's reading is
cached in the process for 30 minutes, several people opening the same instrument share one read, and the site reads at
most 6 times a minute (60 of upstream's 1,000 weight a minute) through the same 250 ms gate as the collector. When the
budget is spent, the collector is backing off, or upstream answers 429 (the page then pauses 60 seconds), the endpoint
answers 429 with Retry-After and the panel says to try again later, with a Retry button and no automatic retry.
Instruments not open yet are not read. Like the other perpetuals data, the endpoint stays out of the contract, OpenAPI
and MCP.

### 2026-12-18 — Perps liquidation alerts (Z7)

After each trades round (`lib/perps/liqAlerts.ts`, rules and copy in `lib/perps/liqChannel.ts`), liquidations on one
instrument and side less than 60 seconds apart are chained into a run, since liquidations have been sliced into blocks
of at most $100K since 11-13 and a single fill almost never reaches the threshold. A run reaching $250,000, or
$1,000,000 on one instrument and side within 5 minutes, is recorded in `perps_liq_alerts` with a 15-minute cooldown
per instrument and side counted by trade time; a cascade that keeps going gets one alert every 15 minutes with the
whole run so far. Both amounts are set on the new /manage card, which also shows a dry run: what the current amounts
would have sent over the last 7 days and the largest runs. Telegram targets that tick 「永续爆仓」 get one message a
round (at most 10 runs, largest first); Discord routes of kind `perps_liquidation` get one message a run. Paid users
can set their own alert on /me (minimum per run, instruments, the side liquidated, channels), with their own
cooldown and at most 10 a round. Every alert gives the trade times in UTC and says the figures are a lower bound.

The site switch `perps_liq_alerts` is off by default and joins the switch board with its gate (a week of production
trade data, then a look at the dry run). While it is off, the cursor (`perps_liquidations.seen_at`, new: the round a
liquidation was read in) moves on and nothing is recorded or sent; liquidations traded before it was turned on are
never sent; and queued notices and Discord jobs are dropped once it is turned off. `/perps/liquidations` says whether
the alerts are open and links to the /me panel.

### 2026-12-18 — Perps liquidations page (Z6)

`/perps/liquidations` shows what the Z5 trade tape holds, read only from local tables (`lib/perps/liqBoard.ts`,
`/api/perps/liquidations`, cached 60 seconds per filter, gzip and ETag through `lib/packedJson.ts`). The title says
「上游标出的永续爆仓」 and the header chip says why every figure is a lower bound: upstream flags only fills taken over by
the insurance fund, the liquidated side is read from the fill price against the mark, liquidations are sliced at
$100K since 11-13, and trades are read every 2 minutes (every 10 for the quieter instruments).

Four tiles (longs and shorts liquidated over 24 hours with the 7-day figure under each, the count and the largest, and
when trades were last read); 7 days of long-up / short-down bars from `perps_trade_hour`, 1, 4 or 24 hours each in the
visitor's own time zone; each instrument's last 24 hours, flagging instruments not read for 15 minutes; the latest 50
liquidations with fill price and mark; and fills of $50,000 and up, filterable by instrument, taker side, size and 24
hours or 7 days, 100 a page. Only that last table follows the filters. Each instrument page gets
「实际爆仓（近 24 小时）」 right under the estimated liquidation map, with the instrument's hourly bars and latest 10.

Unread is kept apart from zero: before the first hour read there is no bar; a site-wide hour with no row from any
instrument has no bar; for one instrument, hours up to its last successful read with no trades are 0 and hours after it
have no bar; a bar is lighter while its hours are still running or not read to the end (site-wide, by the earliest read
among instruments that are not lagging). With nothing read at all the page and the panel say 「还没有记录」. The tests
check that the 24-hour figures, the ranking and the hourly bars add up to the liquidation rows.

### 2026-12-18 — Perps trades and liquidations (Z5)

The perps collector gains a third step: every 2 minutes it reads the public trade tape (`info/trades`) forward from the
last millisecond it read, `sort=asc` and following `cursor`, 100 rows a page. The endpoint weighs 10 against the
1,000-a-minute IP budget, so the 8 instruments with the most 24-hour volume are read every round and the others every
10 minutes, at most 5 pages an instrument and 30 requests a round; an instrument that hits the cap or is left over goes
first next round. On 12-18 BTC-USD, the busiest by far, printed about 5 trades a minute.

Three tables: `perps_liquidations` (every fill upstream flags with `liquidation_details`; 90 days),
`perps_big_trades` (fills of $50,000 and up; 90 days) and `perps_trade_hour` (taker buys and sells, trade count and
long and short liquidations per instrument and hour; 400 days). Upstream flags only insurance-fund backstop fills (its
8-24 changelog says ordinary order-book liquidations do not carry the details yet, nor does auto-deleveraging), so the
liquidation figures are a lower bound. The liquidated side is read from the fill price against the mark (below the
mark = a long), with the taker side kept too. Settlement rows are not trades and stay out. The last millisecond read and
its trade ids are kept per instrument (config `perps_trades_cursor`), so re-reading that millisecond never counts a trade
twice; the detail rows, the hourly sums and the cursor move in one transaction. A 429 stops the round and puts the whole
perps collector into its back-off. `/manage` shows the round on the market-snapshot card, a PR-only canary probe
(`perps-trades`) reads two pages of BTC, and the tests replay the two pages read on 12-18 (162 fills, one backstop
liquidation). Phase-C refinement: `docs/plans/2026-12-18-z-series-phase-c.md`.

### 2026-12-18 — Liquidity rewards board (Z4)

`/rewards` lists every market that pays a liquidity reward (from Z3's 30-minute reading), $10 a day and up by default
($1, $50 or $100 to choose): daily reward, maximum spread, minimum size, upstream's competitiveness, category, price,
spread, 24-hour volume and end, sortable, with a CSV export for paid keys. Each market card shows the same terms in a
block above the order book when the market pays.

For the 200 markets that pay the most, the engine now reads one side's order book per market after each rewards round
(`POST /books`, 50 tokens a request; the other token's book is its mirror) and scores every resting order with
Polymarket's published formula (size × ((v − s) / v)² within the maximum spread v of the size-cutoff midpoint, both
sides, the single-sided rule outside 10–90¢) into `rewards_latest.book_*`. From that score the page estimates what
$500 a side at the midpoint ± 1¢ would earn a day and what that is a year on $1,000. The estimate is shown only while
the book scores rank the top 100 markets the way upstream's competitiveness does (Spearman 0.6 or more on at least 30
markets, checked every round and at most 100 minutes old; 0.946 on 12-18) and only for books read in the last 70
minutes; it leaves out other makers moving, fills, fees and the $1 minimum payout, and says so. Up to 100 events a round
get their category looked up so the filter bar's category works on markets outside the 5-minute snapshot. `/manage`
shows the book step's last round on the market-snapshot card.

### 2026-12-18 — Liquidity rewards data (Z3)

Polymarket pays makers a daily reward per market for resting orders near the midpoint. The engine now reads the CLOB's
public rewards list (`/rewards/markets/multi`, 500 rows a page, highest daily reward first) every 30 minutes and stops
after the page whose last row pays under $1 a day: on 12-18 that was 15 pages in under 16 seconds and about 7,250
markets paying some $94,000 a day. Each market's reward terms (daily amount, maximum spread, minimum size), upstream's
competitiveness figure, spread, 24-hour volume and both tokens go into `rewards_latest`, one row per market; each UTC
day's reading per market goes into `rewards_day` (kept 400 days, pruned one slice of condition ids per round).

Upstream's order among markets with the same daily amount is not stable between requests (over 800 markets pay exactly
$5, over 1,800 exactly $1), so paging by offset repeats or skips a few rows at page edges. Rows are de-duplicated, and a
market drops out of `rewards_latest` only after two complete rounds without it; a round that fails part-way writes what
it read and counts no misses. `/manage` shows the loop's last round on the market-snapshot card, and a daily canary
probe (`clob-rewards`) checks the first page's fields, order and cursor. No page yet: Z4 adds `/rewards`. Phase-B
refinement: `docs/plans/2026-12-18-z-series-phase-b.md`.

### 2026-12-18 — Clarifications matched to markets by gamma's id

The clarifications loop (W3, 12-11) first tried to match each note's gamma market id against
`market_latest.market_id`, but that column holds the site's own dictionary id (`series_market.id`), not gamma's.
The two ranges never overlapped, so the local step matched nothing and every note waited for the by-id gamma lookup
(20 a round); had the dictionary ever grown into gamma's range, a note could have been attached to the wrong market.
The market snapshot now stores gamma's id in a new `market_latest.gamma_id` column and the local step matches on it.

### 2026-12-18 — Perps: opening soon, biggest wins, funding history (Z2)

Polymarket lists some perpetuals a few hours before they open (`opens_at` on `info/instruments`, since 12-15; orders
are refused with `instrument_not_open` until then). Read live on 12-18: H200-USD carried `opens_at` 17:00 UTC and was
already in `tickers` with zero open interest, so it sat in the `/perps` table as an ordinary row. Instrument info is
now read every hour instead of once a day (and within 5 minutes when `tickers` brings an instrument with no info yet),
`perps_instruments` keeps `opens_at`, and an instrument whose opening time is still ahead is listed above the table
under 「即将开盘」 with its category, maximum leverage, opening time and a live countdown. It is left out of the
instrument count, the open-interest total, the category tabs and the funding rankings, and it moves into the table on
the first refresh after the opening time; its own page says it is not open yet.

`/perps/leaderboard` gains a fifth tab, 「单笔盈利」, from `leaderboard/wins`: one row per close (address, instrument,
side, profit, the leverage when the closing fills executed, and when), the same address can hold several rows, and
upstream gives at most the top 100 (`limit` 1–100, no `offset`) for day, week, month or all. Cached 5 minutes and
sharing the leaderboard's back-off after a 429.

The first time the collector sees an instrument it backfills 30 days of upstream funding settlements from
`info/funding` (paged back by `end_timestamp`; a `cursor` is refused) into a new table, `perps_funding_hour` (one row
per instrument and settled hour, 400 days), at most 3 instruments a minute and never while a positions round is
running. The funding grid on `/perps/funding` and the funding curves use the site's own hourly reading where it has
one and the settlement record otherwise; the notes say when earlier cells come from upstream. `/manage` shows when
instrument info was last read and how many instruments have their history. The upstream route registry now lists the
perps routes the site calls (instruments, statistics, portfolio, leaderboard wins, funding).

Correction: a funding rate below 0.001% (an hourly settlement of 2.2e-9, seen in the backfilled record) was printed in
exponent form, `+2.2e-7%`. Tiny rates now print as plain decimals with two significant digits (`+0.00000022%`), and a
rate that rounds to nothing prints `0.0000%`.

### 2026-12-18 — Directional markets read the way upstream labels them (Z1)

Protocol V2 directional events (`moduleType: "directional"` on the gamma event) mark each market as a threshold line,
a bucket or a void (`instrumentKind`, with `instrumentIndex`, 1 = lowest), per the official market-details page. The
ladder reader (T34) now takes that structure when it is there: threshold lines become an "at or above" ladder ordered
by `instrumentIndex` (values still read from the titles, such as "$100,000 or higher"; if they do not rise with the
index, no ladder is drawn), buckets become a range ladder whose edges come from the lines (n lines cut n + 1 buckets;
titles are the fallback), and void markets stay out. Events without the field are read exactly as before. On the
wallet page, a holding in a directional market shows which bucket or line it is, from the `metadata.instrument` that
`/v2/positions` rows carry since 12-15. The `gamma-ladder` probe also counts directional events and instrument kinds
(folded into that probe rather than a new one). None of the bitcoin ladders read on 12-18 carried these fields yet.

### 2026-12-18 — Discord services menu: page links in a grouped card (Y-series follow-up)

`/services` (and `/help`) used to list every page as one line of the reply text, which Discord cuts at 1,900 characters
here. It was full: three entries had already been dropped to make room for new pages (the system status page, the
feature guide `/guide`, and the 聪明钱分歧 line). Bot-answered services still sit in the text with their command; the
page entries now go in one card (embed) under the text, one field per site-navigation group (总览, 市场, 资金, 鲸鱼,
信号与战绩, 帮助, 账户), each page a link. The text is now about 820 characters and the card about 1,500 of Discord's 6,000,
so new pages no longer push old ones out. `/guide` and 聪明钱分歧 are back, and the four perps sub-pages (funding board,
whale positions, open/close flow, leaderboard) have their own links. A test keeps each entry in the same group as on
the site navigation. The status page stays out (it is not in the navigation or the sitemap).

### 2026-12-18 — US-site probe: slug prefixes seen on the live gateway (Y-series follow-up)

A web-fetch read of `gateway.polymarket.us/v1/events` on 2026-12-18 showed older sports events with a product prefix
(`aec-nfl-phi-gb-2025-11-10`, where the international site has `nfl-phi-gb-2025-11-10`). The `us-gateway` probe now also
tries each slug without an `aec-` / `tec-` prefix before matching; a hit still needs the title and date to agree. The probe
remains PR-only and the site still does not use this source.

### 2026-12-18 — Perps fixes after reading the live API (Y-series follow-up)

The perps routes that phase 4 wrote from the documentation alone (`info/instruments`, `info/statistics`,
`info/portfolio`, the leaderboard's `roi` / `notional` / `account_value` sorts and `offset`) were read once through a web
fetch on 2026-12-18 (the GitHub runner is still down). Four things differed from the docs and are fixed:

- **Pre-IPO instruments were filed under 「其他」.** Upstream has a fifth category, `pre_ipo` (8 instruments such as
  OpenAI and Stripe, all isolated-only); it now maps to Pre-IPO, and the prediction × perps pairing (T33) uses it, so
  Pre-IPO perps can pair with listing and valuation markets (the name list it relied on was empty).
- **Delisted instruments would stay on /perps with frozen numbers.** Delisted instruments simply vanish from
  `info/instruments` (none carries `settlement`). An instrument missing from a full daily list whose ticker has not
  updated for an hour is now marked delisted and leaves the board; it comes back if it reappears. A short list (under 10
  rows or under half the listed instruments) delists nothing.
- **The perps wallet page now shows leverage and an estimated liquidation price.** `info/portfolio` positions carry
  `leverage` after all. The estimate uses the T31 formula and carries its caveats (without the top-1,000 line, which
  does not apply to one account's full portfolio).
- **Gate P2 no longer counts an incomplete answer as a confirmed close.** The portfolio answer has a `coverage` object
  (`metadata_available`, `missing_instrument_ids`). A false-close sample whose instrument the answer left out is now
  recorded as failed (outside the denominator) instead of "close confirmed", which would have flattered the false-close
  rate. The wallet page says which instruments were not read.

Comments that said "not tested" on these routes now say what the live read showed.

### 2026-12-18 — AI explainers, admin preview only (AI 解读, Y18)

With `ANTHROPIC_API_KEY` set and the new switch `ai_explain` on (off by default, logged in the switch log), the engine
writes a short Chinese explainer every 10 minutes for up to 5 big moves (top 200 markets by open interest, price moved at
least 15 points in an hour, each market at most once per 6 hours) and once per frozen weekly report. The model only gets
this site's numbers (price, 24 h volume, open interest, the last 2 hours of big trades) plus quoted third-party material
(clarifications from the last 7 days, holder comments from the last 24 hours) wrapped in `<material>` and marked as not
instructions. Every number in the output must appear in the facts (rounding, cents/percent and k/M forms allowed);
anything else is stored as `rejected` and never shown as good. Daily caps: 300 calls and a USD cap (config
`ai_explain_daily_usd`, default $5); the pass stops before a call whose worst-case cost would cross it. Errors store only
the HTTP status. Without a key there is no entry point at all: the admin API answers 404 and the /manage card is hidden.
Output is only previewed on /manage (signal health → 「AI 解读」, labelled 「AI 生成」, plain text); nothing public reads it
yet. Model from `AI_EXPLAIN_MODEL` (default `claude-opus-5-5`, effort `AI_EXPLAIN_EFFORT`, default low), with the
server-side refusal fallback on. New dependency `@anthropic-ai/sdk`. Table `ai_explains`, 90 days.

### 2026-12-18 — Wallet groups (钱包关注夹, Y17)

Signed-in users can build up to 5 wallet groups of up to 50 wallets each on /me (monitoring tab): create, rename, add
(paste several addresses at once), remove, delete. Each group has a view read from local tables only: combined holdings
from the position snapshot (which only covers smart-money pool wallets; others read 「没拍到」 and stay out of the totals),
markets where two or more of the group's wallets hold the same side, and the last 7 days of big trades (large / smart
alerts, one per fill). Monitoring rules gain an optional `walletGroupId`: any wallet in the group triggers the rule. Rules
hold the field in their stored definition; on rollback older code drops it and the rule works as if it had no group
(wider), which is tested. A group a rule points at cannot be deleted until the rule changes. Public sharing is a per-group
switch, off by default: turning it on issues a fresh random token for a read-only page `/groups/<token>` (noindex, not in
the sitemap or nav, owner and group id not exposed); turning it off kills the link. Tables `user_wallet_groups`,
`user_wallet_group_members` (permanent, capped). APIs `/api/me/groups`, `/api/groups/{token}`.

### 2026-12-18 — Scores × big trades (比分 × 大单, Y14)

Sports markets get a score timeline at the bottom of the market card's replay section: the recorded score changes and the
site's big (large / smart) trades from an hour before to an hour after the game, in one list by time. A trade made 0–30 s
after a score change is tagged 「比分变化后 N 秒」 (the change time is the feed's `last_update`, falling back to when the
site received it; the same fill alerted as both large and smart counts once). The tag marks timing only — it does not
claim anyone knew in advance and feeds no signal, score, record or push; the official caveat sits under the list. Page
API `/api/market/{conditionId}/scores` (local reads only, cached 30 s). New /manage card 「赛中快手」 under signal health
(`/api/admin/live-edge`): over the last 30 days (scores are kept 30 days), wallets with at least 10 tagged trades, their
hit rate against the price the market gave (buy = price, sell = 1 − price), excess, and a market-clustered interval;
under 20 markets reads 「样本不足」. Review only, like the fresh-wallet longshot card.

### 2026-12-18 — Sports score recorder (比分流录制, Y14)

The engine opens one more WebSocket, to Polymarket's sports feed `wss://sports-api.polymarket.com/ws` (no subscription;
the server pings every 5 s and the engine answers `pong`), and stores a game's score timeline in `sports_scores` (kept 30
days): one row when a game is first seen and one each time the score or the state (`status`, `live`, `ended`, `period`)
changes — the clock (`elapsed`) alone writes nothing. Only games whose `slug` matches an event slug the site knows (seen in
the market snapshot within two days, or in the new-markets table) are recorded; the rest are only counted, with up to five
examples in the status (`config sports_scores_ws`). The two official pages disagree on the identifier (`slug` vs
`gameId`); both are parsed. Polymarket says the scores are informational only and may be delayed or wrong, so every place
that shows them carries that sentence (`SPORTS_CAVEAT`). Display only: nothing here feeds a signal, record, score or push.
Built from the docs, not tested live (the host is unreachable from development and the runner is down): PR-only canary
probe `ws-sports` (`CANARY_SPORTS_PASS`) listens for 30 s and checks fields and how many slugs match gamma events. Route
registered in `lib/upstreamRoutes.ts`. `SPORTS_SCORES=0` turns the connection off.

### 2026-12-18 — Holder comments (持仓者发言, Y15)

New page `/voices` and a market-card block: what holders say themselves. Every 10 minutes (the market-maker inventory
cadence) the engine reads up to 25 events per pass, each once an hour: the events behind the top 50 fresh, non-short
markets by open interest. Comments come from gamma `GET /comments?parent_entity_type=Event&parent_entity_id=…&get_positions=true&holders_only=true`
(read live 12-18: comments hang on events — asking by market answers 4xx — the author's trading wallet is
`profile.proxyWallet`, positions are `profile.positions[{tokenId, positionSize}]` with `positionSize` a 6-decimal integer
string). Event numeric ids are looked up by slug on gamma `/events/keyset` and cached in `holder_comment_events`. A comment
is kept when its author is in the smart-money pool or holds at least $1,000 in one of the event's markets (shares × the
snapshot price; it hangs on the author's largest market); dropped when under 12 characters, carrying a link, repeating a
stored text (any author, 90 days), reported 3+ times, or without a trading wallet; text is cleaned and cut at 500
characters. Table `holder_comments` (90 days). Comments are third-party content: rendered only as React text nodes, links
stripped again on read, and both the page and the card say 「来自 Polymarket 评论区，不代表本站观点」. Page APIs
`/api/voices`, `/api/market/{conditionId}/voices`. `HOLDER_COMMENTS=0` turns the loop off.
The alert 「持仓者发言」: paid members set a minimum author position (default $10,000) or smart money only; after each
pass over comments stored after a cursor, one message per user per pass (up to 5 quoted as plain text, Discord copy
escaped). Site switch `holder_comment_alerts` defaults off (GATES row, manual); own rule table
`holder_comment_alert_rules`. APIs `/api/me/holder-comment-alerts`, `/api/admin/holder-comment-alerts` (/manage card
「持仓者发言」). Daily canary probe `gamma-comments`; route registered in `lib/upstreamRoutes.ts`. The Discord services
reply drops the /disagreement line (`inMenu: false`; the command still answers and /consensus stays listed) to make room.

### 2026-12-18 — New markets radar (新盘雷达, Y13)

New page `/new`: markets that just went live on Polymarket and who got in first. The engine opens one more market
WebSocket (its own connection, not the up/down recorder's) subscribed to one or two low-traffic seed assets with
`custom_feature_enabled: true` and `initial_dump: false`. Each `new_market` is stored in `new_markets` (kept 90 days) with
the moment the site saw it; short up/down markets (5m/15m/hourly/4h, over a thousand a day) are only counted. The first
outcome of each stored market is subscribed for an hour (at most 100 at a time) and its mid between best bid and best ask
(spread ≤ 10¢, else the last trade) is kept per minute as the first-hour price path. Each `market_resolved` records the
result, sets the market's next check in `settlement_watch` to now and wakes the resolution tracker, and, for markets with
$100,000+ lifetime volume, wakes the wipe-out pass 3 minutes later (both loops now run on `lib/loopTimer.ts`: never woken
while running, at least 2 / 5 minutes between starts). Same PING / silent-close / backoff rules as the recorder; any
failure only counts in the connection's own status (`config new_markets_ws`, shown on the new /manage 「新盘雷达」 card)
and never touches trade collection; `NEW_MARKETS_WS=0` turns the connection off. The page lists each new market's earliest
big trades (large/smart alerts within 24 h of launch, smart money and new wallets tagged), new wallets among the wallets
behind them (a lower bound), the first-hour sparkline (falling back to the snapshot's 5-minute line), the current price
and 24 h volume; 24 or 6 hours, all or with big trades only. Page API `/api/new-markets`.
The alert 「新盘首批大单」: paid members set a minimum per trade (default $10,000); checked every 5 minutes over alerts after
a cursor, one message per user per pass, one alert per new market per user. Site switch `new_market_alerts` defaults off
(GATES row, manual; while off the pass only moves the cursor, and queued alerts are not delivered); own rule table
`new_market_alert_rules` as T28/T30/T35. APIs `/api/me/new-market-alerts`, `/api/admin/new-market-alerts`.
The fields follow the docs page read 12-18; this container cannot reach the WebSocket host and the GitHub runner is down,
so the PR-only canary probe `ws-market-features` (`CANARY_NEW_MARKETS_PASS`) is the first live check — including whether
`new_market` arrives regardless of the subscribed assets. The Discord services menu drops 功能说明书 (/guide, outside the
nav and sitemap, linked from every /docs section) to make room for the page.

### 2026-12-18 — Ladder pages and the ladder inversion alert (阶梯盘页面, Y12)

T34's ladder readings become visible. Event pages that are ladders get an "隐含分布" block per family: range ladders as
price bars per bin, threshold ladders as each rung's price now vs 24 h ago (Dumbbell, 0–100¢), with the implied median
and the median 24 h ago tagged on their rung and up to five book inversions listed; when T33 pairs a perpetual with the
event and its mark price is on the same scale as the rungs, the nearest rung is tagged "永续现价". /yield gets a fourth
table, 「阶梯倒挂」: one row per threshold ladder with an inversion (widest pair after both taker fees, number of pairs,
24 h volume, end), with an empty state that says an empty table is normal. /opportunities gets a "阶梯倒挂" column on all
four presets (a market's widest inversion as either leg, linking to the event page). All of it reads `ladder_latest`
rows from the last 30 minutes; new page API `/api/ladders?event=`.
The alert: a paid member can switch on 「阶梯倒挂提醒」 under 监控规则 (threshold in cents per share after fees, default
1¢; channels inbox / Telegram / Discord); checked after every 10-minute yield pass, one message per user per pass, the
same ladder at most once every 3 hours. Site switch `ladder_alerts` defaults off (GATES row, manual; /manage card under
信号健康度); queued alerts are not delivered while it is off. The spec put this kind into `lib/marketAlertRules.ts`, whose
rules live in `watch_rules`; an unknown kind there would make old code fail to read the whole rule table on rollback,
so the rule lives in its own table `ladder_alert_rules` (one per user, deleted with the account), as T15/T28/T30 did.
New APIs `/api/me/ladder-alerts`, `/api/admin/ladder-alerts`.

### 2026-12-18 — Ladder readings (阶梯盘读数, Y12)

The 10-minute yield loop now also reads "ladder" events — one question asked at several thresholds or ranges ("BTC above
↑ 90,000 / ↑ 95,000 / ↑ 100,000", "<82,000 / 82,000-84,000 / >100,000"). Rungs are parsed from gamma's
`groupItemTitle` only (`groupItemThreshold` is a display-order index, not the value); an event can hold an up family, a
down family and a range family, each needs at least three rungs, duplicate thresholds drop both rows and overlapping
ranges skip the ladder. For each ladder the loop stores the implied median (range: the bin where the cumulative mid
crosses 50%; threshold: interpolated where the curve crosses 50%, or "below/above every rung"), the same median 24 h
ago from `oneDayPriceChange`, the range sum's distance from 100%, and book inversions: a dearer-in-logic rung whose best
bid exceeds a cheaper rung's best ask by more than both taker fees (fee unknown → counted separately, never as an
inversion). Neg-risk range ladders reuse the rows the neg-risk sum step already fetched; up to 60 non-neg-risk events
with ≥ 2 markets in the snapshot are read in chunks of 10. Table `ladder_latest` (one row per event and family, deleted
after 2 h without a read), a line on /manage 数据序列, and canary probe `gamma-ladder` that warns if the title format,
the threshold field or the quotes change. Display-only, no page yet (Y12's page and alert follow).

### 2026-12-18 — Prediction-market ↔ perpetuals links (预测盘和永续联动, Y11)

Prediction-market event pages whose title names an asset that also trades as a Polymarket perpetual get a strip
"同一标的的永续" with the perp's mark price and funding rate (per period and annualized); perp instrument pages get
"相关的预测盘事件", up to 12 events. Pairs come from title keywords in three classes — crypto (Bitcoin/BTC, Ethereum/ETH,
Solana/SOL with a price word), macro (oil, gold but not medals or Golden Gloves, the S&P, with a price word) and Pre-IPO
(the company name with a listing word, only for instruments marked Pre-IPO) — against events in the latest market
snapshot and perps that are not delisted. An admin card on /manage (信号健康度 → 预测盘和永续配对) lists every pair and
lets an admin add or remove one by hand (config `perps_pairs_override`, changes logged in `config_history`); a removal
beats the rule, and a hand-added pair shows only while both sides exist. The same card reports how many perps whale
accounts (latest positions round ∪ latest weekly board) also appear in the prediction wallet table and the smart-money
pool, as counts and ratios only: the same address is not proof of the same person. New page API `/api/perps/pairs` and
admin API `/api/admin/perps-pairs`; no new table, no upstream calls.

### 2026-12-18 — Perpetuals leaderboard and wallet pages (永续排行榜、永续钱包页, Y10)

New page `/perps/leaderboard` (nav 资金 → 永续排行榜): the official Polymarket perpetuals leaderboard for day, week,
month and all time, ranked by P&L, return, volume or account value, top 100 each (four pages of 25), read on demand and
cached 10 minutes per window and sort; a failed read shows the last copy, marked. The weekly board ranked by P&L adds
the rank 7 days ago from a new daily copy: the collector now reads the weekly P&L board's top 500 (20 pages through
the same 250 ms gate) once a day into `perps_leaderboard_day` (kept 400 days), alongside the total it already stored.
New page `/perps/wallet/<address>` for any 0x address (others 404, the API answers 400): equity and current positions
read on demand from `info/portfolio`, cached 5 minutes and charged to the shared 30-a-minute budget the P2 check also
uses; past the budget, or while upstream is rate-limiting, the API answers 429 with `Retry-After` and the page still
shows the site's own records — the address's opens and closes over 90 days and its weekly rank over 60 days. The public
portfolio has no leverage or liquidation price, so neither column exists; notional is size × the site's latest mark,
labelled as the site's own figure. Addresses on the perps whale pages link to the wallet page, and the perps and
prediction-market wallet pages link to each other when the other side knows the address. Web reads and the collector
now share one request gate per process. The sort values other than P&L and the `offset` paging follow the docs and are
untested from here; the perps canary probe now tries each once. Page APIs `/api/perps/leaderboard` and
`/api/perps/wallet/<address>` stay out of the contract doc, OpenAPI and MCP.

### 2026-12-18 — Perpetuals liquidation map (清算地图, Y9)

Each instrument page (`/perps/<symbol>`) gains a liquidation map: every whale position of the latest round gets an
estimated liquidation price, stacked into 0.5% bins within 15% either side of the mark price, longs green and shorts
red, with a table of the 20 largest positions whose estimate sits within 5% of the mark. `/perps/whales` gains an
estimated liquidation price column (with its distance from the mark). The estimate (`lib/perps/liquidation.ts`):
maintenance margin = 0.5 ÷ maximum leverage, where the maximum comes from the risk tier the position's notional falls
in, else the instrument's maximum, else 20×; long = entry × (1 − 1/leverage + margin), short = entry × (1 + 1/leverage
− margin). A position with no leverage or entry reading is left out and the page counts them. The three sentences the
spec requires sit beside every estimate: this is an estimate; it covers only the top 1,000 positions per instrument;
a cross-margin account's real liquidation price depends on its whole equity and will differ. No new table, no new
upstream read.

### 2026-12-17 — Perpetuals whale flow and whale-move alerts (永续大户开平仓流, Y8)

New page `/perps/flow` (nav 资金 → 永续大户开平仓流): every perpetuals position event, newest first, 100 a page over
24 hours or 7 days, filterable by instrument, side, move, minimum notional (any, ≥$250K, ≥$1M) and account, with
totals by move and the notional opened plus added against trimmed plus closed. Page API `/api/perps/flow` (60 s per
filter, zero upstream). Whale-move alerts go three ways, all behind site switch `perps_whale_alerts` (off by
default; turning it on records the moment, and nothing older is ever sent; turning it off stops queued items too):
a personal rule on /me 监控规则 (its own one-per-user table `perps_whale_rules`, kept out of `watch_rules` so older
code still parses every rule; paid tier; minimum notional, instruments, sides and moves; at most 10 per round), the
Telegram kind `perps_whale` (default unticked) and the Discord route kind `perps_whale`; channels get the 10 largest
events of at least $250,000 a round. A Discord route of a kind the code does not know is skipped, not an error, so
rolling back is safe. Gate P2 (`lib/perps/falseCheck.ts`, `perps_false_checks`, 30 days): up to 2 closes a round
and 20 an hour are sampled; 10 minutes after each, `info/portfolio?address=` is read (one budget of 30 a minute,
shared with the wallet page to come; the check takes at most 20); still holding the same instrument on the same side
is a false alarm; failed reads and samples given up an hour past due stay out of the denominator. The new
/manage card shows 7-day samples and the false-alarm rate, and the daily gate report reads ready at 200 samples
under 2%. The portfolio endpoint is written from the official docs and not yet seen from this container.

### 2026-12-17 — Perpetuals whale positions and position events (永续大户仓位, Y8)

New page `/perps/whales` (nav 资金 → 永续大户仓位): the latest round of largest perpetual positions across every
instrument, largest notional first (up to 300 rows), with account, instrument, side, leverage, entry and mark price,
notional and contracts, unrealized P&L and its share of notional; filters for instrument, side and minimum leverage
(≥5×, ≥10×, ≥20×) in the URL, and totals of long and short notional. Below, the last 24 hours of position events. The
collector now records, for every positions round and instrument, whether it was read in full, upstream's total and
the rows kept (`perps_position_reads`, latest two rounds), and after each round compares it with the previous one
into `perps_events` (kept 90 days): open, add (≥10% more on the same side), trim (≥10% less), close and flip (one
row, no separate close and open), on net contracts per account. An instrument not read in full in either round
gets no events that round, so a failed read is never taken for a close; when upstream has more positions than were
kept, opens and closes count only at $50,000 or more and at least twice the last kept position's notional (opens
against the previous round's edge, closes against this round's). Page API `/api/perps/whales` (60 s per filter,
zero upstream). The perpetuals pages stay at the end of 资金: a seventh top-bar dropdown does not fit the English
bar at any width (DESIGN.md).

### 2026-12-17 — Perpetuals funding board and funding alerts (资金费率看板, Y7)

New page `/perps/funding` (nav 资金 → 资金费率看板): the 10 most positive and 10 most negative perpetual funding rates
now, with annualized rate and open interest; an instrument × hour heat grid over the last 7 days (or 48 hours), green
for positive and red for negative, deeper for larger absolute rates up to the grid's 95th percentile, with hours this
site did not read hatched rather than drawn as zero; and one instrument's hourly funding curve (click a name on the
grid). The grid reads this site's own hourly table and says when that record starts. New personal alert
`perps_funding` under 监控规则 on /me: when an instrument's funding rate per period (hourly) passes the user's
threshold either way (default ±0.05%, 0.01–1%), optionally for up to 20 picked instruments, checked hourly, at most
once per instrument every 6 hours, to inbox/Telegram/Discord. Paid tier only; site switch `perps_funding_alerts`
starts off (/manage card, switch board row). The rule lives in its own one-per-user table `perps_funding_rules`
rather than in the monitoring rules, so older code that does not know the kind simply never sees it, and a queued
alert is dropped if the rule is gone. Page API `/api/perps/funding` (60 s cache, zero upstream). The heat grid gained
an optional up/down tone for signed values.

### 2026-12-17 — Perpetuals board and instrument pages (永续总表, Y6)

New page `/perps` (nav 资金 → 永续总表): every Polymarket perpetual in one table with mark price, 1h and 24h change,
open interest and its 24h change, 24h volume, funding per period and annualized (rate × periods per year, from the
instrument's funding interval; hourly assumed and marked * when unread), long and short accounts, whales long vs short
(latest round of largest positions) and the mark-to-index gap, with category tabs (crypto, US equities, Pre-IPO,
commodities, index, other). Four figures on top: 24h volume, total open interest, one day's exchange fees and the
number of accounts on upstream's weekly P/L board. Each instrument has a page `/perps/<symbol>` with mark price, open
interest and funding history in three panes (7 days, 30 days, all) and the 20 largest positions; unknown or delisted
symbols are a 404. Changes are computed from this site's own minute readings, so they read `—` for the first 24
hours. The collector now also reads, per the official API docs and not yet probed from here, instrument info and the
weekly board total once a day and 24h statistics each positions round. Perpetuals data stays on the page: no alerts,
no data API, no CSV. The Pre-IPO list is empty until a real instrument list can be checked; the /manage 行情快照 card
lists instruments that fall under Other. /status left the Discord services menu to make room (it was already out of
the nav and sitemap).

### 2026-12-17 — MCP 0.4.0 and the Nansen migration page (Y30)

The MCP server gains `get_wallets_intel`, its first tool that sends a POST: up to 100 wallets per call against
`POST /api/wallets/intel`, needing a key with the `wallet` scope whose API plan includes wallet intel. Version 0.4.0
in `mcp/package.json`, `mcp/server.json` and the server itself; publishing it to npm (`cd mcp && npm publish`) is the
owner's step. New page `/developers/migrate`: the 12 prediction-market endpoints Nansen retired on 2026-12-04, as
listed in Nansen's own changelog, each next to the closest endpoint here with a link to its section of the reference,
or a plain "none". Five have an equivalent, two a partial one and five none (event list, full order book, per-market
PnL leaderboard, position detail, trades by address; the event and order-book rows point at the nearest single-item
read).

### 2026-12-17 — Builder partner kit (合作方, Y32)

A new `partners` table lets the operator attach one partner (a trading bot or terminal) to an API key and store the
partner's own Polymarket link parameters (its builder or referral code), pasted as a share link and checked by the
same rules as the site's referral links. The card sits under 推荐链接 on /manage → 下游管线 → 管线总览. Webhook bus
events and live-stream `item`/`order` events sent to that key gain `links.trade`, the event page with the partner's
parameters (`null` when there is no event slug); keys without a partner receive byte-identical payloads, and the
site's own links never change. New widget `/embed/smart-money/{conditionId}`: the market's smart-money split and
its last five large trades in 7 days, a "Trade on Polymarket" button and a "Data from WhaleWatch" credit;
`?partner=<id>` puts the partner's parameters on the button, and an unknown id falls back to the site's own without
an error. Zero upstream calls. In the OpenAPI document the stream's `order` event now points at `StreamOrderEvent`
(the order object plus the optional `links`).

### 2026-12-17 — Batch wallet intel (批量钱包情报, Y31)

New `POST /api/wallets/intel` (API reference §27): up to 100 addresses per call, deduplicated in lower case. Each
address gets what the local database already holds: the stored record (realized and all-in PnL, 7- and 30-day change,
win rate, ROI, market counts), whether it is in the smart-money pool (score as a band only, never the raw score), open-set
labels (`smart_money`, `whitelist`, `official_board`, `big_winner`, `winner_lead`, `fresh_wallet`, `market_maker`),
the follow verdict and the first activity time. An address the site has never seen comes back `known: false`; nothing
is fetched from Polymarket. The 「疑似同一人」 field only appears while the `same_entity_public` switch is on. Needs the
`wallet` scope and the realtime tier; keys with a plan need Pro or above, keys without one count their owner's
membership (dev yes, paid no, with a 403 naming Pro). Usage and the plan bucket are charged per address; keys without
a plan have a 600-addresses-a-minute budget. The OpenAPI document now supports a POST operation with a request body,
and `ApiError` lists the four optional fields the plan gate has sent since T22 (`plan`, `requiredPlan`,
`limitPerMin`, `retryAfterSec`).

### 2026-12-17 — API pages: overview, pricing, changelog, draft terms (API 介绍页, Y30)

New `/developers` (Help menu, "API 与价格"): what the API offers, three steps to connect, and three examples each in
TypeScript and Python read live from `docs/examples/`. `/developers/pricing` shows the five plans from the admin plan
table; a buy button appears only when the matching API product is on sale with a working payment method. Business
stays "contact us" until the new switch `api_business_open` is on (default off; orders for it are refused
server-side too), and "Get a free key" (one Free-plan key per account, `POST /api/me/keys/free`) waits for
`api_free_keys_open` (default off). Both switches are on the switch board (20 rows). `/developers/changelog` reads
§16 of the API reference; `/developers/terms` is a draft with a banner saying so.

### 2026-12-17 — Per-plan limits and the usage panel (API 分档与用量面板, Y30)

Keys with an API plan now share one per-minute bucket across every keyed endpoint (the plan's rate); over it they
get `429 { error, plan, limitPerMin, retryAfterSec }` with `Retry-After`. A capability the plan lacks answers
`403 { error, plan, requiredPlan }`. Free-plan keys get delayed signals; data API depth, live-stream access and
connections per key, and webhook delivery follow the plan (a webhook on a plan without webhooks is skipped, not
deleted). Keys without a plan, which is every key today, see no change. `/me` shows the last 30 days of calls per
day in five groups plus one row per key (`GET /api/me/usage`); /manage 账单 lists API customers. API reference §26.

### 2026-12-17 — API plans and per-key usage metering (API 套餐与计量, Y30)

Five API plans (Free, Hobby, Pro, Business, Enterprise) are defined in one table, editable on /manage under 账单
(config `api_plans`, every save in the config history). A key can carry its own plan, or take the plan an owner bought
as an API product (`billing_products.kind = 'api'`, a payment adds a row to the new `billing_api_grants`, a full refund
revokes it). Keys with no plan and no grant behave exactly as before: same tier, same data depth, same responses.
Every keyed request is now counted per key, per UTC day and per route group (signals, market, wallet, data, stream) in
the new `api_usage_day` table, flushed once a minute and kept 400 days. Nothing is limited yet; per-plan limits come
next.

### 2026-12-17 — English check for weekly reports and indices; llms.txt entries (英文化二, Y29)

The weekly report pages and the index pages were already bilingual; checked on a seeded database in English at 1440
and 390 px with no untranslated interface text (market titles are data and stay as they are). `llms.txt` now lists
Daily indices and Event recaps, plus the index data endpoint and CSV under API.

### 2026-12-17 — English for the record page and the API reference (英文化一, Y29)

`/record` is fully bilingual: strategy cards, the record curve (English tier names, same as pushes), settlement
radar, the self-check block and the 30-day record line (`formatRecordLine(label, r, "en")`; `recordLineGraded` keeps
the gate on the Chinese line). `/api-docs` picks the language from the `ww_lang` cookie or Accept-Language: the page
head, status cards, id table, section headings and contents list are translated, and English readers get a "Start
here" card with the essentials and an endpoint table read from `OPERATIONS` / `WEBHOOKS` (the same list as
`openapi.json`, which is unchanged). The body (`docs/api-access.md`) stays Chinese by design; field names, paths and
JSON are the same in both languages. New dictionary shards `recordPage` and `apiDocs`, plus a test that every
endpoint summary and every section heading has an English value. The guide's English no longer says these pages are
Chinese-only. Long unbreakable runs like "$25,000、$50,000、…" no longer push `/api-docs` wider than a 390px screen.

### 2026-12-17 — Event recaps (事件复盘, Y28)

New `/recap` and `/recap/<event>`: once every market of an event with at least $5M of volume (summed over the
settlement wipe-out record, so a lower bound) has settled, the engine freezes a recap 24 hours after the last one
(`lib/eventRecap.ts`, checked every 10 minutes, at most 5 a round, events settled in the last 30 days; new table
`event_recaps`, kept forever, never rewritten). A page holds how each market settled, the 10 biggest winners and
losers (lower bounds), pool wallets' share of entry cost on the winning side, alerts that bought the winner 24 h+
before settlement with wallet age, the alerts and public strategy signals sent at the time with that day's
attestation digest, and the winning side's daily price with key moments. Share image `/api/og/recap?slug=` (no
emoji, so it renders without fetching a font). New X kind `recap` (off by default, no link, at most 2 a day, only
recaps frozen in the last 3 days). Registered in nav (信号与战绩 → 事件复盘), guide, docs, sitemap, page metadata and
the Discord menu; bilingual from day one. The line chart takes an optional `maxValue` so prices stop at 100¢.

### 2026-12-17 — Daily index pages, API, CSV and embed (每日指数, Y27)

`/indices` lists the public indices, one card each with the latest day, the change from the day before and a
30-day sparkline; `/indices/<short name>` has the chart (30 days, 90 days, all, one point per UTC day with the
day-over-day change below), that day's breakdown, method and version, a CSV of every frozen row
(`/api/dataset/index/<name>`, CC BY 4.0), an API example, embed code (`/embed/index/<name>`) and a citation line.
Smart-money buy share switches category with `?category=`. New data endpoint `GET /api/data/index/{id}`: daily
only, tiered like the other data endpoints (7 days without a key, 90 for paid members, everything for
developers), a missing day is null, `frozenThrough` tells a day not yet frozen from a day with nothing. The fresh-
wallet count stays out of every one of these (404, not in the sitemap) while `index_fresh_public` is off. Pages
are bilingual from day one (names and methods in `lib/indexLabels.ts`, the rest in a new `indices` dictionary
shard). Contract doc §13 and §23, OpenAPI and MCP 0.3.12 (`get_index`) updated; nav 资金 gains 每日指数. The
line chart geometry no longer clamps the bottom of a line that goes negative to zero.

### 2026-12-17 — Four daily indices, engine and admin card (指数引擎, Y27)

Four indices are computed once per UTC day and frozen into the new permanent table `index_daily` (157 tables);
a frozen row is never rewritten, and a day that cannot be read gets no row rather than a zero. 聪明钱买入占比:
smart-money taker buys over buys plus sells, site-wide from `series_flow_hour` and per category from the smart
bucket of `series_flow_1h` (markets outside the snapshot dictionary and short-window markets count only
site-wide). 鲸鱼净流入: buys minus sells of $10k-plus taker fills. Both need all 24 hours whole and final. 结算清零额:
the losing side's top-100 holder cost of markets settled that day, a lower bound, frozen at 08:10 UTC the next day
because settled markets are read for hours afterwards. 新钱包押冷门数: large and smart-money buys at 20¢ or less from
new or short-history wallets, the same cut as the 事件前异常押注 card (its query is now shared). The rest freeze at
00:20 UTC from the engine's 30-second loop; the first run backfills from the earliest data, up to 120 days a round.
The name 聪明钱多空比 from the brainstorm became 聪明钱买入占比, because Yes sides of different markets cannot be
added. New card under 信号健康度 and `/api/admin/indices`; switch `index_fresh_public` (default off, a manual row in
the switch table) gates the fresh-wallet count for the public pages that come next. Refinements to the phase-2
plan are in `docs/plans/2026-12-17-y-series-phase2.md`.

### 2026-12-17 — My positions check-up (我的持仓体检, Y16)

New 我的持仓 tab on `/me`: a signed-in user pastes up to three wallet addresses (public data only, no signature;
the page says anyone can look up any address) and sees each open position with readings beside it, stated, not
advised: which side smart money holds and the 24-hour change in the pool's shares on the user's side (rebuilt from
recorded moves of $1k or more, confirmed exits only), the 7-day net of taker fills of $10k or more toward the user's
side, where the user's average sits among the top-100 holders' costs (read for the five largest positions only),
the settlement-risk tier once public, and time to the end date. Holdings are read on page open, cached 10 minutes,
and charged to the wallet-profile budget at 3 points a wallet; when rate-limited only cached wallets are shown.
Smart-money exit alert (`my_position_exit`): notifies when smart money's shares on the side the user holds fall by at
least the chosen share (default 30%, 10–90) within 24 hours, that side having held at least $1,000; one per market
side per day; paid tier; inbox, Telegram, Discord. The rule lives in its own table, not in `watch_rules`, so code
from before this change never sees it and every existing rule still parses; a queued delivery whose rule is gone is
cancelled. An hourly engine pass reads the wallets of users with the alert on, at most 200 a round, the rest queued in
the order alerts were switched on. Site switch `my_position_exit` (default off, in the switch table and a card under
信号健康度): while off the pass does not run and the alert cannot be switched on. New tables `user_wallets` and
`position_exit_rules` (156 tables), deleted with the account, registered as permanent. Holdings rows now carry
`outcomeIndex`; the pretrade whale-flow reader takes a window.

### 2026-12-17 — Saved screens (保存筛选, Y23)

Signed-in users can save an Opportunities preset with its filter bar (category, minimum amount, watchlist) from a
"保存这组筛选" button next to the preset tabs; signed out, the button is a link to the login page. New table
`saved_screens` (154 tables), at most 10 per user (the eleventh is refused with a message), deleted with the account
by a trigger on `users`; registered as permanent in the storage ledger. `GET/POST /api/me/screens` (session, origin
and JSON checks as on the monitoring-rule endpoint). The account page gains a 保存的筛选 tab: open, rename, delete,
and 变成提醒, which opens the monitoring form prefilled from the screen: "smart money buying" maps to large trades
plus smart consensus, "high yield near resolution" to 1h drops, both with the screen's category and minimum amount;
nothing is saved until the user presses Save. The other two presets show the button greyed out with the reason.

### 2026-12-17 — Opportunities page (机会榜, Y23)

New page `/opportunities` (in the 市场 menu, first): "what to look at today", as four presets with one table each.
Smart money buying with the price not run: over the last 24 complete hours, pool wallets' taker fills of $2,000 or
more net toward one side, and that side's price is no more than 3¢ above the smart-money average in the holdings
snapshot. Smart money vs holders outside the pool: the holdings snapshot's net position and that of the top-100
holders who are not in the pool point opposite ways, both at least $1,000; the outside figure is a lower bound,
recorded by the settlement-risk loop when it reads exit depth (two new columns, `settle_risk.out_usd0/out_usd1`,
added in place on existing databases) and used for 8 hours. High yield near resolution: the `/yield` endgame table
by annual rate, with high settlement risk removed and tiers shown only while `settle_risk_public` is on. Most
followable alerts: Follow checks per market over 24 hours. Category, minimum amount (first two tables only) and
watchlist come from the site-wide filter bar; the preset is in the URL. `GET /api/opportunities` is a page
endpoint (60-second packed cache, no upstream calls). Guide, docs, sitemap, page metadata and the Discord services
menu carry the page, in both languages. Display only: no alerts, no record, no pushes.

### 2026-12-17 — Settlement risk score, admin only until its back-test holds (结算风险分, Y24)

Every 30 minutes the engine scores the 500 open markets with the most open interest low, mid or high for "will
settlement go wrong", with the reasons: how often the rules were clarified (0 / 1 / 2 points), whether the market is
under challenge or dispute now (which makes it high on its own), how often markets in the same category were
contested since November (1 point at 1.25× the overall rate, 2 at 2×, nothing under 20 settled markets), how close
the end time is (2 points within 24 hours, 1 within 72), and exit depth — bids within 5¢ below the price on each
side against that side's median top-100 holder (2 points under 1×, 1 under 5×; read from the book and the holder
list for at most 60 markets a round, kept for 6 hours). 0–1 is low, 2–3 mid, 4 or more high. The latest score per
market goes in `settle_risk`, a daily copy in `settle_risk_day` (kept 400 days). A back-test card on /manage
「阈值重推 → 信号健康度」 takes the scored markets that have since settled and shows, per tier, how many "went wrong"
(contested, a clarification in the last 24 hours before resolution, or the side at 90¢ or more lost) against the
overall rate; under 30 such markets it says the sample is too thin. Nothing public changes yet: the score reaches the
market card's strip and the follow check (high risk → 「别追」) only once the new switch `settle_risk_public`
(default off, logged in the switch log, one more row in the daily gate reading) is turned on, and with it off the
site response carries no field for it. The external contract is unchanged. Two new tables (153).

### 2026-12-17 — Pre-trade readings on the market card (市场筹码, Y22)

The market card gains a strip under the prices, 「下单前看一眼」, with the readings to check before trading: smart money
by side (wallets and value on each side in the pool's latest hourly holdings snapshot, the holdings board's rules:
one side per wallet, hedged wallets on neither), whale net buying over the last 24 complete hours (taker fills of
$10,000 or more from the flow buckets; buying the first outcome and selling the second both count toward the first),
the top-10 holders' share of open interest, the share of each side's top-100 holders underwater (the cost
distribution's rule), book depth within 2¢ of the mid on the first outcome, and the yield to end when the leading
side is at 90¢ or more (the /yield function, taker fee included). Markets paired with Kalshi get one more cell for
the gap (quotes from the last 30 minutes). Opening the card stays free of upstream calls: holders and the book are
read only on 「读持有人和盘口」, through the same shared caches as sections 03 and 10. A reading that cannot be read
shows a dash and the reason, never 0; settled markets show no underwater, depth or yield cells. New keyed endpoint
`GET /api/market-card/{cid}/pretrade` (scope `market`, realtime only, 10 per key per minute, shared global bucket
`market-pretrade`) returns the same readings minus Kalshi, with `unavailable` naming each empty reading and why;
documented in api-access.md §19 and OpenAPI, and MCP server 0.3.11 adds `get_market_pretrade`. No new tables, loops
or pushes; display only.

### 2026-12-17 — Follow check in pushes, default off (跟单参考进推送, Y21)

A new switch, config `verdict_push` (default off; flipped on a card under /manage 下游管线 → 合单引擎 via
`POST /api/admin/follow-verdict`, logged in `switch_log`), adds one line to pushes: 「🧭 跟单参考：可跟 · 现价比鲸鱼均价贵
1¢」, stating the call and the chase only; 不评 gets no line. Telegram large and smart-money alerts: the alert cycle asks
the verdict pass for the group (same book reader and budget as the verdict loop, read in parallel with the wallet-age
wait, so at most 1.5 s more) and records the call for each fill once the alert rows exist; a failed or skipped read
sends the alert without the line. Order roots: the line comes from the chain's call (`order:<root>`) and is added on
the next edit of the root message; single-fill roots are never edited, so they stay without it. Discord large cards
and personal-rule notices (and web push, which renders the same content) carry the line when the alert already has a
call. Personal rules gain `verdictFollowOnly` (「只收可跟」 on /me): only large events whose call is 可跟 pass; events
without a call yet don't, and the notification cycle's two-minute look-back picks them up once the call exists. Old
code ignores the new rule field. The switch board and the daily gate reading gain a row 「跟单参考进推送」: ready when
the 可跟 group has 30 settled markets and a mean return above 别追. With the switch off every message is byte for byte
unchanged (all golden files pass untouched), and alert parameters and their digest are unchanged.

### 2026-12-17 — Follow check on alerts (跟单参考, Y21)

Each large or smart-money buy alert, and each order root sent in push mode, gets one call within 10 minutes of the
alert: 可跟 (followable), 贵了 (pricey), 别追 (don't chase) or 不评 (no call). A separate engine loop every 15 s reads
the best ask once (its own book reader: 8 reads a round, 30 s reuse, 1.5 s timeout; a pushed order uses its existing
post quote) and applies rule v1 (`lib/followVerdict.ts`): no book, no frozen limits, or fewer than 30 markets of
similar alerts → no call; chase above the upper limit, ask ≥ 97¢, a wallet that runs away or loses when followed, or
high settlement risk (from T12) → don't chase; chase above the lower limit → pricey; otherwise followable when the
wallet is followable, or its sample is thin and similar alerts' 90-day net return when followed 5 minutes later is
positive. The two chase limits are derived once from the last 90 days of alerts (chase = 5-minute price − whale
price, net of taker fees, buckets of whole cents; upper = the lower edge of the first bucket with ≥ 10 markets and a
negative mean, lower = the top of the run of buckets above the overall mean) and frozen in config
`follow_verdict_v1`; until 30 settled markets exist every call is 不评. Sells and possible hedge legs get no call.
Calls are stored in `follow_verdicts` (400 days) and graded at settlement at the recorded ask, all four kinds. `/alerts`
shows a 「跟单参考」 tag per row (`/api/alerts` rows gain `verdict`); `/manage` 信号健康度 gains a 「结论战绩」 card
(`/api/admin/follow-verdict`) with count, win rate, mean return and a market-clustered interval per call, flagging it
when 别追 out-earns 可跟. Not in pushes, the record page, the evidence chain or the keyed API; alert parameters and
their digest are unchanged. Database: 151 tables.

### 2026-12-17 — Perps data collection (永续数据采集, Y5 collection)

The engine now stores Polymarket perps public market data locally, from `api.perpetuals.polymarket.com/v1/info`. Each
minute (second 20) it reads `tickers` for every instrument into `perps_instruments` (latest row per instrument) and
`perps_series_1m` (14 days), and rolls each finished hour into `perps_series_1h` (mark open/high/low/close, open
interest in USD, funding, long/short counts, minutes seen; 400 days). Every 5 minutes it reads the top positions of
every instrument (`largest-positions`, 100 per page by offset, up to 1,000) into `perps_positions`, keeping the last
two rounds. Once a UTC day it reads the previous day's `exchange-stats` into `perps_stats_day` (kept permanently).
Requests go through one queue 250 ms apart; a 429 stops the round and backs off from 60 s doubling to 30 minutes.
/manage 健康度 → 行情序列 shows the last round, rows and errors, and turns red after 10 minutes without a ticker read. No page,
API or push reads these tables yet. Config `perps_collect` = `0` stops collection. Database: 150 tables.

### 2026-12-17 — Alert latency, measured and published (提醒延迟, Y25)

How long from a trade to the alert leaving this site. Each successful send writes one `alert_latency` row (90 days):
Telegram large and smart-money alerts from the alert cycle (trade time = the group's last fill, the same basis as the
message's 「成交于」 line; read time = when the cycle finished reading the trade feed), Telegram order roots (the
order's last fill at send time), and Discord large and order jobs (the event's time; read time = when the job was
queued; a route whose due time is later than its queue time is marked delayed). `/api/record/latency` (public,
cached 60 s) and a /record card give the 7-day median and 90th percentile per type, split into trade→read and
read→sent, with the delayed Discord tier on its own row; /manage 健康度 splits the same numbers by outlet. Trade
times are whole seconds, so figures carry about one second of error. Measurement only: nothing about collection or
delivery changed.

### 2026-12-17 — Polymarket links from one place, with optional referral parameters (推荐链接, Y26)

Every link to polymarket.com (market and profile links on 18 pages, Telegram alerts, consensus, the bot's market and
wallet cards, Discord wallet links) now comes from `lib/polymarketLinks.ts` (`marketUrl`, `profileUrl`, `perpsUrl`). A
「推荐链接」 card on /manage 管线总览 (`/api/admin/referral`) takes a Polymarket share link and keeps only its query
parameters, one set for prediction markets and one for perps, in config `referral_params`; names and values must be
letters, digits, `_` or `-`, at most 64 characters, other parameters are dropped, and links with angle brackets,
quotes, whitespace, another host, `http`, a port or credentials are refused. The engine rereads the setting every 60
seconds; pages get it from the root layout. With nothing set every message and page link is byte-identical to before
(the existing message tests pass unchanged); the evidence-chain preimage contains no links. A test fails on any new
hand-built `polymarket.com/event|profile|perps` link in `lib/`, `app/` or `worker/`.

### 2026-12-17 — On-chain large fill check (链上大额成交对账, Y4)

Answers whether block trades that never touch the order book are missing from the trade feed. Each hour, 10 minutes
after the hour, the engine reads exchange `OrderFilled` events for one 300-block slice of the previous hour from the
public Polygon nodes (the slice rotates through 8 positions; a PR-only canary run read 300,000 logs in 2,000 blocks, so a
whole hour is too heavy for the engine), at most 10 node calls. The V2 event data is [side, token, maker amount, taker
amount, fee, …]; three BUY fills matched the feed to the cent. Taker fills per transaction and wallet of $10,000 or more
are checked against `seen_trades`, then up to 5 against `/v2/trades?condition=`. Rows in `chain_fill_check` (90 days),
`/api/admin/chain-fills`, and a /manage 健康度 card with the 7-day miss rate by amount: above 1% reads 「成交流漏大宗」,
otherwise 「没有发现漏」, under 24 hours or 20 fills 「样本不足」. A node failure records the hour as `na`. Read-only.

### 2026-12-17 — Upstream changes: book sequence numbers, 100 ms control, position metadata (Y3)

Three upstream changes, each checked first by a PR-only canary run (`CANARY_Y3_PASS`) because the container cannot reach
the hosts. Market WebSocket messages now carry `epoch` + `seq` on every `price_changes` entry and on live `book`
messages (the runner saw 25,772 consecutive +1 steps per asset, no gaps, live book seq equal to the last change, the
subscribe-time book without numbers); `hash` becomes an empty string on 12-29. The up/down recorder follows the numbers
per asset, prefiltered frames included: a skipped number, a new epoch, or a change without a number after numbered ones
counts as a missed update, drops that asset's local book and sends unsubscribe + subscribe, ignoring changes until the
fresh book arrives (retried after 5 s); stale numbers are dropped. Counts are saved per connection
(`updown_sessions.seq_gaps / seq_stale / resync_ms`) and shown on /manage 涨跌模拟. The up/down simulator also runs a
control variant `stop10_keep_d100` at the 100 ms crypto taker delay that starts 12-18; it is not primary, so public
readings and the 250 ms setting are unchanged. `/v2/positions` rows carry `metadata.module` since 12-15; it is read
only, compared with the existing combo inference, and the mismatch share is shown on /manage 健康度
(`position_meta_day`, 90 days).

### 2026-12-17 — Switch board (开关总表)

The first sub-tab of 阈值重推 on /manage (and its default) lists every default-off switch and pending decision from the
same registry as the daily gate readings: what it changes, the basis, the latest reading and verdict with a 14-day trend,
the last change, and a button to the card where it is flipped. No flip button on the page. Changes are now recorded in
`switch_log` (permanent, a few rows) by the writers themselves: order engine config (order push, small-only push,
same-event merge, main basis, build layer), hedge tag, same owner, and the Telegram targets and Discord routes that make
up the overview outlets. Changes before this release show 「没有记录」.

### 2026-12-17 — Daily switch and gate readings (开关与闸门每日读数)

The weekly Gate readings workflow has skipped every run since 12-07 because its two repository secrets are unset, so
nobody saw whether the default-off switches could be turned on. The engine now reads them itself once a UTC day
(`lib/gateDaily.ts`): 13 switches and decisions plus one research line, each from the function its /manage card already
uses, local tables only, each read on its own (an error or a read over 20 seconds marks that row 读不到 and leaves the
rest). Rows are kept 400 days in `gate_daily` (`/api/admin/gate-daily`) and appended to the daily 🩺 self-check; a
switch or decision that becomes ready gets one 「可以开了」 ops message, sent again only if it drops back and returns.
Items a person has to judge (hedge tag, same owner, web push, overview outlets, winner leads, price source) say
「读数齐了」 and never send that message. Read-only: no switch changes.

### 2026-12-11 — Wallets that may be one person (疑似同一人)

`/manage → 阈值重推 → 合单 · 研究读数` gains a card that groups wallets which may belong to one person, with the
evidence: their first deposit came from the same plain address, or they traded the same outcome within two seconds at
least three times across two markets in 30 days (synced trades alone are a weak lead). The engine reads first deposits
from public Polygon nodes on a small budget; those keep a few weeks of logs, so only wallets that started trading in
the last 12 days are read unless `ENTITY_RPC_URLS` points at a node with older logs. A switch on the card, off by
default, shows the group on the wallet page too. Where money is sent out is not used: withdrawals go through a bridge
contract, so the recipient never shows on Polygon.

### 2026-12-11 — Longshots by new wallets, looked back (事件前异常押注回看)

`/manage → 阈值重推 → 信号健康度` gains a lookback card: of the last 90 days' large and smart-money buys at 20 cents
or less, how many came from new or short-history wallets, and how often those were followed by a price jump of 15
cents or more or won at settlement, next to seasoned wallets and the price the market gave, with market-clustered
intervals and the largest examples. It only looks back; nothing names a wallet in real time.

### 2026-12-11 — Market-maker inventory (做市商库存偏斜)

For the 50 largest markets, the engine reads the official holder list once an hour and counts how many shares
the recognised market makers among the top 100 on each side hold. The market card gets a 「做市商库存」 box below
Holders: which side they are net long, by how many shares and roughly how much money, the same a day earlier, and
the market makers with the largest net positions. `/manage → 阈值重推 → 持仓信号验证` gains a lookback card: over
the last 30 days, after market makers leaned one way, did the price move toward their side within 24 hours or
against it. Display and research only.

### 2026-12-11 — Possible hedge tag (可能是对冲腿)

On `/alerts`, a large or smart-money buy gets an amber 「可能是对冲腿」 tag when the same wallet had already bet the
opposite leg: the other side of the same market, or the Yes of another option in the same mutually exclusive event,
from its large buys of the previous 7 days or the smart pool's current holdings, at least $1,000. The tooltip names
the leg. `/manage → 推送管道 → Telegram` gains a card with a switch that adds the line to Telegram large alerts (off
by default) and a sample of how many of the week's latest 300 buys it would tag. Display only.

### 2026-12-11 — Wallet compare (钱包对比)

`/wallet/compare` puts two or three wallets side by side: the markets they hold in common now (same side, opposite
or hedged, with each wallet's side, value and average price), their 30-day record at three levels, and, in markets
they both bought big in over the last 90 days, who bought first and by how long. The wallet page has a 「对比」 button
that opens it with that wallet filled in. Display only; nothing is stored.

### 2026-12-11 — Weekly report pages (周报公开页 + 分享图)

Every Monday at 01:00 UTC the past week's paper-strategy scorecard is frozen, and each week gets its own page at
`/weekly/<Monday's date>`: settled count, win rate, paper P&L, the per-strategy table and the ten biggest trades, with
a share image. `/weekly` lists the weeks (the first run fills in the last eight). The Telegram and X weekly posts now
use the frozen week, so the numbers match the page, and link to it. A frozen week is never changed afterwards.

### 2026-12-11 — Three steps for first visits (首访三步引导)

The home page shows new visitors a 「三步用起来」 card above the strip: add markets to the watchlist, create a personal rule,
connect Telegram or browser push. Each step links to where it is done and is crossed out once done; the card goes away
after all three or on 「不再显示」. `/manage → 订阅者` gains an activation card: per signup cohort and for accounts that saw
the card, the share that created a rule, connected a push channel, did both, and set a rule to push outside the site.
Only signed-in accounts are counted; nothing is recorded for anonymous visitors.

### 2026-12-11 — Browser push and home-screen install (浏览器推送 + PWA)

Personal rules gain a third private channel next to Telegram and Discord DMs: browser push. A member turns it on per
browser under `/me → 账号连接` (phones too; iPhone and iPad after adding the site to the home screen) and ticks
「浏览器推送」 on a rule; every device that turned it on pops up when the rule matches, even with the browser closed.
The site gains a web app manifest and icons, so 「添加到主屏幕」 opens it like an app. Encryption (RFC 8291) and the
server identity (VAPID, RFC 8292) are built in with no new dependency; the encryption matches the RFC's test vector byte
for byte. Members only, like the other private channels. Off until the operator sets `WEB_PUSH_PUBLIC_KEY` and
`WEB_PUSH_PRIVATE_KEY` (`npm run web-push-keys`).

### 2026-12-11 — Holding rewards on /yield (尾盘年化计入持仓奖励)

Since 12-09 Polymarket pays 5% a year on positions in markets with Holding Rewards (sampled hourly at the midpoint,
paid daily). `/yield` now reads which markets qualify from gamma's `holdingRewardsEnabled` (stored by the market
snapshot in `market_latest.holding_rewards`). The endgame table gains a 「持仓奖励」 column, the reward rate taken on
the entry price with the total under it, and a new 「持仓奖励」 table lists the qualifying markets of the snapshot with
their price, spread and, for each outcome, how many days of rewards a round trip (spread plus taker fees) takes to
earn back. The daily canary warns if the flag disappears from gamma's rows. Estimates from the published rules, not
payouts; display only.

### 2026-12-11 — Holdings by day on the wallet page (钱包持仓日历)

Since 12-04 Polymarket's `/v2/positions/snapshot` answers what a wallet held at the close of any closed UTC day from
2025-12-31. The wallet page gains a 「持仓日历」 block: pick a day to see the wallet's positions, value, cost and
unrealized P&L that day (value split by closing price, settlement price and cost), its largest positions, and with
「和前一天比」 what it opened, added to, reduced or closed since the day before. The PR canary found the route tightly
rate-limited (about one call per 30 seconds), so the page never reads it on its own: a day is read when someone clicks,
one at a time across the site with at least 30 seconds between calls (`lib/positionSnapshot.ts`), and stored in
`wallet_snapshot_days` for 30 days (500 largest positions plus Polymarket's totals). A daily canary probe guards the
row and summary fields; a PR-only probe measures page size, order and the rate limit. Display only.

### 2026-12-11 — Signal health and threshold suggestions (信号健康度和阈值建议)

Nothing told the operator when a kind of alert quietly stopped working. `lib/signalHealth.ts` grades each alert kind
(large, smart, consensus, cohort) over the last 30 days with the push footer's price-adjusted record and the
directional 1-hour markout, and compares it with the 90 days before. A kind turns red when it is at least 2 luck-SDs
below the market's own pricing, or when its per-signal excess or its markout drops more than 2 standard errors below
its baseline; fewer than 30 rows decide nothing. The engine judges every 6 hours and sends the ops route one message
when a kind drops (a reminder every 7 days while it stays down) and one when it recovers. `/manage` gains 阈值重推 →
信号健康度 (`/api/admin/signal-health`): the table, plus a threshold card that splits the last 90 days of settled large
alerts by fill size and by price and suggests a higher minimum or a price bound only when the lowest tiers or an edge
band are significantly negative. It suggests; no setting changes.

### 2026-12-11 — Followable wallets (钱包「跟得上」评分)

A wallet with a great record is only worth following if a follower who sees its buy a few minutes later still makes
money. `lib/walletFollow.ts` answers that per wallet from readings the site already keeps: its large and smart buy
alerts of the last 90 days that have settled, bought at the prices recorded 1, 5 and 15 minutes after the fill (P6),
and, once order pushes are on, at the best ask read when the push went out (P24). Each is charged the market's taker
fee (rows in markets that charge at an unknown rate are left out and counted). The verdict is 跟得上 (the follower's
average return after fees is positive), 跟不上 (the wallet made money, the follower did not), 本身不赚 or 样本不够 (under
10 alerts or 5 markets). The engine rebuilds `wallet_follow_scores` every 6 hours. `/whales` gains a 「跟得上」 column,
the wallet page a 「跟得上吗」 block with each delay (`/api/wallet/{address}/follow`, site only), and personal rules a
「只推跟得上的钱包」 option for large trades, off by default and read as off for existing rules. Display only: the
score, signals, channel pushes and the record do not change.

### 2026-12-11 — Clarifications reach markets the id lookup misses (结算说明对市场补查)

The live canary on 12-11 found that the newest clarifications name gamma market ids that `/markets` does not return
by id, open or closed (0 of 5), so those notes never reached a market card or a rule. `lookupMarketIds` now asks
gamma `/events` for the event id the note carries (open, then closed) and takes the market from the event's own
market list. The canary probe reports how many came from each path. The same run found nothing through `/events`
either, while an earlier run had found some of the same ids, so gamma seems to list new markets late: a note still
unmatched after its first three tries (half an hour) is now asked about again every 6 hours for its first 7 days
(`market_clarifications.lookup_at`) instead of being given up on.

### 2026-12-11 — Multi-outcome market names and the Longshots view (多结果市场名 + 低价埋伏)

Since 12-04 `/v2/positions` rows carry `event_title` and `group_item_title`. The hourly holdings snapshot now keeps
both (`smart_positions` gains two columns), and the `/holdings` tables (By market, By position and the new view) show
a market inside a multi-outcome event as its option's short name with the event name below, the full question on
hover; search matches both. A fourth view, 「低价埋伏」 (Longshots), lists pool wallets' positions bought at an
average of 5¢ or less: the snapshot keeps only each wallet's 200 largest positions by value and misses most of
them, so `lib/cheapPositions.ts` asks every pool wallet again every 3 hours with `sort_by=AVG_PRICE` (lowest first,
at least 10,000 shares, stop at the first row above 5¢, three pages at most) and stores positions costing at least
$500 in `smart_cheap_positions`. The view reuses the By position table: cost floors $500 / $2k / $10k, biggest stake
first, a 「押中能拿」 (pays if right) total of shares. `GET /api/holdings/cheap` serves it (site only). A daily
canary probe (`positions-cheap`) checks the sort is still ascending and the title fields are still there. Display
only: nothing is pushed and no record changes.

### 2026-12-11 — UMA rounds of new-version markets (V2 市场结算进度)

Since 12-04 `/v2/resolutions` rows of Protocol V2 markets that resolve through UMA carry a `uma` object for the
current round (`state` requested / proposed / disputed / settled, `cycle`, proposal and dispute counts, the open
`proposal` with `expires_at`, the open `dispute`, `settled_price`), while the top-level `status` stays the market's own
state (`active` and the like) until UMA settles. The site read only `status`, so a V2 market in its challenge window
showed as 「待提议」 on the market card, the holdings board marks, the calendar and the resolution radar, and personal
rules never heard of its proposal. `lib/resolutions.ts` now parses the object (`ResolutionState.uma`) and, when the
top-level status says nothing yet (pending or unknown), takes the phase and proposal from it: proposed → 挑战期
(contested from round 2), disputed → 被质疑 or, at two disputes, UMA 投票, requested after a dispute → 被质疑,
settled → 已结算 at the settled price. A top-level `resolved` or `arbitration` still wins. The challenge window's end
is stored on `settlement_watch` (`challenge_ends_at`) and shown on the market card's resolution line, with the round
and the proposal and dispute counts once disputed, and in the calendar's settling table. The docs list no bond field,
so none is shown. A daily canary probe (`resolutions-uma`) asks for up to 12 markets settled in the last day and checks
the object still parses. Display only: settlement and the record still follow gamma; contract endpoints keep their
fields (their phases get more accurate for V2 markets).

### 2026-12-11 — Resolution clarifications (结算说明提醒)

Since 11-25 gamma lists the notes Polymarket posts on a market after trading starts to spell out how it settles
(`GET /market-clarifications`, no auth). A note can change what counts as a win, and holders should hear of it first.
The engine now reads the newest notes every 10 minutes (`lib/clarifications.ts`: newest first by id, 100 a page, stops
at the first page with nothing new, usually one request) into `market_clarifications`. Gamma's numeric market id is
matched to a condition id through the market snapshot, and the rest by id on gamma `/markets` (at most 20 a round,
three tries). The first round only primes: notes posted before the site started reading are stored but never pushed,
and so are late arrivals with an id below the newest one. A note counts once its state is `success` (or missing)
and `showInFrontend` is not false. Where it shows: the market card gets a 「结算说明」 box under the header when the
market has notes (`/api/market/[cid]/clarifications`, local read only); personal rules gain the research kind
「结算说明」 (`clarification`), pushed only for markets the site follows (in the market snapshot within the hour, on the
holdings board, or named by an active rule), and on by default when a rule is started from a market page; /manage's
market-snapshot card gets a status line and an amber note after 40 minutes without a reading. Kept 365 days. The daily
canary checks the route (fields, newest-first order, the id lookup) and logs how many notes a day are posted. Research
reading only: no alert, signal, record or settlement change. Rolling back to older code makes rules that include this
kind unreadable (the same as every new rule kind): remove the kind from those rules first.

### 2026-12-11 — Weekly ops issue (每周运行周报)

The readings an operator should look at once a week were spread over /manage's tabs, the canary issue and the Gate
readings job summary. The weekly Gate readings run (Monday 01:23 UTC) now ends by opening a 「运行周报 YYYY-MM-DD」
issue labelled `weekly-ops` and closing last week's: health and stale loops, the last 24 hours of upstream calls (with
429 and 4xx counts, and each call site the 4xx alarm has flagged), storage (file size, growth, disk room, tables past retention, the permanent
order tables), the gate A/B readings with the same advice the job summary gives, and the state of the open canary
issue (`lib/weeklyOps.ts`, `scripts/weekly-ops.ts`, `npm run weekly-ops`). Each section starts with what needs a look.
Without the two repository secrets it still opens the issue, with the canary section and a line saying the secrets are
missing. Only runs on `main` touch issues. Reads the admin API only; changes no setting.

### 2026-12-11 — Upstream sunset registry (上游停用登记)

Two upstream retirements caught the site off guard in different ways: CLOB's price history had a successor announced
on 09-04 with no date and answered 410 on 12-11, migrated the same day (#194); gamma's old `/markets` and `/events`
have answered with `Sunset: 2026-05-01` for over 200 days and are still the fallback. Who had announced what, and what
was still unmigrated, lived only in code comments and canary issues. `lib/upstreamRoutes.ts` now registers every
upstream route the site calls (and the `hash` field of the CLOB market websocket, blank from 12-29): who uses it, its
state (current / deprecated / retired), whether the site has migrated (done / fallback only / pending), the successor,
and the announcement and sunset days. The daily canary report gains a 「停用登记」 section listing the rows that need a
look, deprecation notices seen on routes the registry calls current, and routes the run hit that are not registered.
/manage's health tab adds a card with the rows that need a look (today: gamma's old `/markets` and `/events`, kept as
fallback, sunset passed). A test runs the canary against the fake upstream and requires every route it touches to be
registered. Ops only: nothing is fetched differently.

### 2026-12-11 — Daily one-minute retention check (一分钟价保留期每天验)

Since price history moved to the Data API's `/v2/prices-history` (PR #194), two things assume v2 keeps the one-minute
grid for 7 days, as its docs say: the 1/5/15-minute marks of result backfill retry until 7 days after the fill, and
`V2_PRICE_GRIDS` picks the one-minute grid for windows inside 7 days. Only the PR-only probe measured that. The daily
upstream canary now runs `prices-history-1m-retention`: three requests (the market snapshot's first page to pick an
older market, then the one hour 6.75 days back on the one- and ten-minute grids) and warns `minute_retention_short`
when that hour is no longer at one-minute grain, so a shorter retention shows in that day's canary issue instead of as
marks that quietly stay empty. An hour with no points on either grid is only noted. Canary only: no site change.

### 2026-12-11 — Permanent tables in the storage ledger (存储台账登记永久表)

The order engine keeps six tables for good by design (`orders`, `order_chains`, `order_events`, `order_quotes`,
`order_outcomes`, `order_params`): the three-layer record, gate B, follow-on-sight and the small-only record read their
whole history, and each grows by a few hundred to a few thousand rows a day. The storage ledger treated them like
tables nobody had registered, so "kept on purpose" and "forgot the retention" looked the same. They are now listed in
`PERMANENT_TABLES` (each with what it holds and who reads all of it; a test keeps the list disjoint from the retention
rules and checks every table exists). /manage's storage ledger (健康度 → 存储台账) adds a table of them with rows,
size, growth over the ledger's window and a rough size a year out at that pace, and the all-tables list marks them
「有意永久」. Ledger readings only: nothing is pruned or kept differently.

### 2026-12-11 — No-trade rows on the official boards (官方榜未交易行)

Since 12-10 the top of Polymarket's week profit board is mostly wallets that traded nothing that week (13 of the top
20 have volume 0; the first shows $7,035,000 from positions bought in 2021–23 at an average price of 0): the profit is
redemptions or transfers in, not calls made that week. `/whales` listed them first, so they read as the week's biggest
whales. On the day, week, month and all-time boards a row whose volume is 0 (not unknown) is now tagged 「未交易（赎回或
转入）」 and listed after the rows that traded, whatever the sort; within each group the chosen sort still applies.
「未交易的按名次排」 in the toolbar (shown only when the board has such rows; `idle=rank` in the address) restores the
official order. The board's first figure says how many rows traded nothing, and a footer line explains the tag. The
shared table gets a `sinkRow` option for this. Pool seeding already skipped these rows; the stored board, the API and
the scatter are unchanged.

### 2026-12-11 — Upstream 4xx alarm (上游故障告警)

The engine now notices on its own when Polymarket changes or retires a route it calls. The 12-11 price-history
retirement answered every request with 410 and the engine stayed quiet (warnings in the log, empty readings that
looked like a backfill still to come); the GitHub canary reported it the next day. The upstream meter now counts 4xx
answers other than 429 per call site and minute (`client_errors`, plus the last such status), and a new engine loop
reads the last 60 minutes every 5 minutes (first run 10 minutes after start; local table only, no upstream calls). A
call site with at least 10 such answers making up at least half its requests is marked failing: one ops notice lists
every call site that turned failing that round (requests, 4xx count and share, the last status), a reminder follows
every 24 hours while it lasts, and one notice when it recovers (at least 5 requests in the window, under a fifth of
them 4xx). Too few requests changes nothing either way, since callers back off after errors. Without an ops route the
state is still kept, so /manage shows it, and the first notice goes out once a route is configured. /manage's
upstream card (健康度) shows the hour's 4xx count, a red line per failing call site, and turns red while any is
failing. Sporadic 404s (a book pulled from a market that just settled) stay far under the share line.

### 2026-12-11 — Price history moves to Data API v2 (价格历史迁到 v2)

Polymarket retired CLOB's price history on 2026-12-11 (`GET /prices-history` and `POST /batch-prices-history` answer
410 and point to Data API `/v2/prices-history`; the daily upstream canary passed on 12-10 10:52 UTC and failed on
12-11 11:49 UTC). Everything that read it went dark or fell back: an alert's 10-minute, 1-hour and 24-hour prices and
the 1-, 5- and 15-minute prices of the followability card stayed empty, paper follow opened at the window's last trade
instead of the price history's point and checked the entry guard against the smart-money average instead of the
formation price, follow markouts, the 持仓中 「当前价」 column, the exit simulation, the holdings check and the market card's
All replay view failed. `lib/priceHistory.ts` now reads `/v2/prices-history` with the same functions and pick rules
(nearest point within 30 minutes either side, formation price only at or before): the finest grid v2 still keeps for
the window (1 minute within 7 days, 5 within 60, 30 within 90, else the permanent 3 hours), explicit windows in pieces
of at most 15 days (up to 8, else the whole 3-hour history in one request), and a second ask on the 3-hour grid before
a series is called empty. The background backfills share one paced lane (at most one request every 120 ms; the route
allows 200 per 10 seconds, CLOB allowed 1,000). Missed readings come back on the next lookups: the 1-, 5- and
15-minute prices and follow markouts are retried for 7 days after the fill, so alerts and positions from 12-10 onward
recover only if this is deployed before about 12-17; the other marks have no deadline. Within 7 days an alert's prices
now come from 1-minute points instead of CLOB's 10-minute grid. The replay's All view keeps reporting `bucketSec` 600
(nominal: a curve that starts more than 60 days back comes at 30 minutes or 3 hours). `/api/current-price` asks 4
tokens at a time instead of 6, since the new route's limit is a fifth of CLOB's. The method notes of the holdings
check, the followability card and the markout cross-check say which source a reading came from. The canary's price
probes now test the v2 path, and its wallet probes sample the first leaderboard row that traded: since 12-10 the week
board's top rows have volume 0 (pnl from transfers or redemptions) and `/v2/user-stats` knows nothing of them, which
read as a broken route.

### 2026-12-06 — /manage layout (管理页排版)

Long admin pages no longer run straight down. 阈值重推 (one 11,500-pixel column of about twenty cards) is split into
seven sub-tabs in the sidebar: backtest, holdings check, settlement check, markout check, and the order calibration in
three groups (gates: gate A, gate B, ledger replay; push effect; research readings). 健康度 gets three sub-tabs
(engine and delivery, market series, storage ledger). The order engine has its own 合单引擎 sub-tab under 下游管线
instead of sitting under the Telegram rules, and its four switches (order push, small-only push, same-event merge,
main basis) are a 2 × 2 grid of boxes, one column on a phone. The 𝕏 copy templates and Discord's add-channel form and
channel list sit two across on wide screens. Saved sub-tab choices carry over; no reading or behaviour changes.

### 2026-12-07 — Build layer into accumulation pushes (建仓层并进拆单累计)

The item P25 left for the operator (`docs/plans/2026-12-07-split-order-build-accum.md`): a switch `buildAccum` in the
order engine config, off by default, flipped on the /manage order engine page behind a confirm dialog that quotes the
accumulation evaluation's conclusion. When on, each 5-minute accumulation round also looks at wallets with an engine
buy order in the last 30 minutes and chains their builds (48-hour gaps, 14 days, broken by selling half): a build of at
least two orders, longer than the 6-hour window, with no single fill of $10,000 or more, still adding, whose retained
cost crosses an accumulation tier is recorded and pushed like a window accumulation (same tiers, rearm, market-maker
filter and push cap), tagged 「跨天建仓」. `accum_alerts` gains `source` (`window` or `build`); the accumulation
evaluation and the build comparison card read window rows only, and build rows get their own line under the
evaluation's conclusion. `/accumulation` tags such rows. With the switch off, records, pushes and the page endpoint are
byte-identical to before.

### 2026-12-05 — Main basis switch (主口径切换)

The last switch of the split-order plan (`docs/plans/2026-12-05-split-order-main-basis.md`): which basis the published
record uses. The order engine config gains `mainBasis` (`fill` by default, or `order`), flipped on the /manage order
engine card behind a confirm dialog that quotes the three gate B readings. On `order`, the push footer line
「📐 该钱包 30d 信号」 (per-fill and order pushes, Telegram and Discord) reads the order layer instead and is labelled
「该钱包按合单」; the wallet page and /record three-layer tables mark the order row as 主口径. All three layers stay side
by side and the switch flips back at any time. The public contract (`/api/record` hit rates), the consensus type record
and the flow pages' default basis are unchanged. With the default `fill`, pushes and both page endpoints are
byte-identical to before.

### 2026-12-05 — Weekly gate readings (每周闸门读数)

After the split-order plan: a weekly GitHub workflow (`.github/workflows/gate-readings.yml`, Monday 01:23 UTC, also by
hand) reads gate A (`/api/admin/order-gaps`) and gate B (`/api/admin/orders/gate-b`) from the live site, writes them to
the run summary with advice on which switch may be turned on (`lib/orders/gateReadings.ts`, `npm run gate-readings`),
then runs the order hash calibration so the chain is read on the runner, not the server. Needs two repository secrets,
`WHALEWATCH_URL` and `WHALEWATCH_ADMIN_TOKEN`; without them the run only says so. Read-only for the gates: it never flips
a switch. Advice follows the gate rules: order push after gate A criteria 1 and 2, small-only push after 3 as well,
same-event merge after order push is on, main basis after all three gate B checks.

### 2026-12-05 — On-chain order hash calibration (链上订单哈希校准)

Item P33 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S35). A research reading on
`/manage` only.

- **Probe first (`lib/orderHash.ts`, canary probe `chain-order-hash`, PR-only opt-in `CANARY_ORDER_HASH_PASS`).** On a
  GitHub runner, four known large fills were read back with `eth_getTransactionReceipt` from the public Polygon nodes.
  The exchange's fill event has four indexed topics (signature, order hash, maker, taker); ERC-1155 `TransferSingle` has
  the same shape and is told apart by its second topic being an address. Result: 4/4 receipts read, one fill-event
  signature left (`0xd543adfd…`, 40 events, emitted by `0xe1111800…` and `0xe3333700…`), and in 4/4 the wallet's own
  order hash sits in the maker slot while the resting orders it took name it in the taker slot. The probe held, so the
  calibration was built.
- **Calibration (`lib/orders/hashCalibration.ts`, `scripts/order-hash-calibrate.ts`).** The research script runs on a
  runner or a laptop, never on the production server: it takes a sample from `GET
/api/admin/orders/hash-calibration?sample=1` (closed orders from the last 7 days, newest first, at most 200, with their
  taker fills and transaction hashes), reads each receipt, groups fills by the wallet's own order hash and posts the
  counts back. An order is consistent when all its fills carry one hash and no other order of the same wallet and token
  carries it; split when its hash shows up on another such order; merged when it carries two or more hashes; unknown when
  a receipt is missing or names no order of the wallet. One order can be both split and merged.
- **`/manage`.** 「合单校准」 gains a 「链上订单哈希校准」 card listing the last 10 runs (`order_hash_calibration`, one row per
  run, kept 90 days), shares out of the orders that could be read. Orders outside the sample are not seen, so split is a
  lower bound.
- Tests: the three cases on a fixture (consistent, split, merged) plus an unreadable receipt, a receipt with only the
  orders it took, an order both split and merged, the sample query (7 days, closed only, taker fills with a hash,
  lowercase), the admin route (token, sample, POST checks) and the card copy.
- Rollback: older code ignores the table; the script and route go away with it.

### 2026-12-05 — Wallet sync (多钱包同步)

Item P32 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S34). A research reading on
`/manage` only: no wallet page, push or public endpoint reads it, and nothing says two wallets are the same person.

- **Record (`lib/orders/walletSync.ts`, `WALLET_SYNC_RULES`).** A new consumer of the consensus loop's trade window (no
  new upstream calls) records a pair when two different wallets trade the same token in the same direction at most 2
  seconds apart with amounts within 10%. Market makers are left out. Daily counts per pair and market go to
  `wallet_sync_pairs` (30 days, in the storage ledger).
- **Counted once.** A `config` marker (`wallet_sync_through`) is claimed in an immediate transaction, the same way as the
  gap statistics, and a pair counts in the stretch holding its later fill; overlapping windows and two engine processes
  on one database do not double count. A window missing one side is skipped.
- **`/manage`.** 「合单校准」 gains a 「多钱包同步」 card (`GET /api/admin/orders/wallet-sync`): pairs with at least 3 syncs
  across at least 2 markets in the last 7 days, by count, up to 20, with pool-member marks and a line saying a pair may be
  one person, copy-trading or chance.
- Tests: two wallets syncing three times over two markets give one pair, 3 syncs, 2 markets; a 15% gap, 3 seconds apart,
  opposite sides and market makers do not count; overlapping rounds, a repeated window and a lost claim count nothing
  twice; card thresholds and pruning; the admin route and the copy.
- Rollback: older code ignores the table and the marker.

### 2026-12-05 — Probe radar (试单雷达)

Item P31 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S33). A research reading on
`/manage` only: pushes, public pages, the guide and the contract are unchanged.

- **Record (`lib/orders/probes.ts`, `PROBE_RULES`).** For an opening order of a smart-money pool wallet in a market it
  had not touched in the previous 30 days (no alert, no other order), the reread done when the order fires reads 5
  minutes further back in the same request. Taker fills of the same token and side under $2,000 in those 5 minutes are
  written to `probe_fills` with how many seconds they came before the order's first fill (90 days, in the storage
  ledger).
- **Reread unchanged.** Requests, the per-round budget and the timeout stay as they were; the reread's own rows
  (`order_rereads`, the fills it counts, the maker fills) only look at the original window and are byte-identical.
- **`/manage`.** 「合单校准」 gains a 「试单雷达」 card (`GET /api/admin/orders/probes`): 30-day counts, lead-time median and
  quartiles, the share of opening orders with probes, one row per order, and a note on the bias (only probes followed by
  a large order can be seen).
- Tests: the case-E shape priced under 95¢ records two probes 39 s and 13 s ahead; a market touched within 30 days, a
  wallet outside the pool, a non-opening order and fills of $2,000 or more record nothing; reread rows byte-identical
  with and without the extra window and without the new table; the admin route and the copy.
- Rollback: older code ignores the table.

### 2026-12-05 — Passive builds (被动建仓)

Item P30 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S32). A smart-money pool
wallet whose position cost rose by $10,000 or more between two holdings snapshots, while the trade stream shows less
than half of that as taker fills, most likely built it with resting orders. Display only: pushes, triggers, scoring,
the contract and every published number are unchanged.

- **Record (`lib/passiveBuilds.ts`, `POSITION_BUILD_RULES`).** The smart-positions snapshot compares each wallet's
  (market, outcome) cost with its previous snapshot before replacing it and writes one `position_builds` row per rise of
  ≥ $10,000, with the visible taker fills (order-engine `order_fills` with `taker = 1` plus `large`/`smart` alerts not
  already in them) and the maker fills from the targeted reread, both in (previous, this] snapshot. First snapshots are
  not compared. Kept 90 days, in the storage ledger. A failed write or prune only logs.
- **Dossier.** A 「被动建仓」 block (90 days, passive only: taker under half the rise) from the page-only
  `/api/wallet/{address}/passive-builds`; nothing shown when there are none.
- **`/manage`.** 「合单校准」 gains a 「被动建仓」 card (`GET /api/admin/orders/passive-builds`): 7-day counts, the passive
  share and up to 50 passive rows by cost rise.
- Tests: $40,000 with $5,000 taker is passive, with $30,000 is not; the threshold and share boundaries; two snapshot
  rounds whose existing tables and readings are byte-identical with and without the new table; both routes and the copy.
- Rollback: older code ignores the table; it is pruned by age.

### 2026-12-05 — Execution style tags (执行方式标签)

Item P29 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S31). Each order gets a
descriptive tag for how it filled. Display only: pushes, triggers, scoring, the contract and every published number are
unchanged, and nothing is stored.

- **Rule (`lib/orders/execStyle.ts`, `EXEC_STYLE_RULES`).** Checked in order, first match wins: mostly maker (maker
  fills found by the wallet reread are over half of taker + maker; orders without a finished reread are never put
  here), one sweep (at most 2 taker fills, or first and last at most 5 seconds apart), even slices (at least 4 taker
  fills, coefficient of variation of the amounts at most 0.2 and of the gaps at most 0.5), otherwise mixed. An order
  whose fills were pruned (90 days) gets no tag.
- **Dossier.** A new `exec=1` parameter on `/api/wallet/{address}` adds `orders.rows[].exec` (the chain's opening order)
  and `orders.exec` (shares over the wallet's orders in the last 90 days). The 「出手记录」 tags each engine chain, with a
  question mark that opens the rules, and writes the shares under the summary. Without the parameter, or with another
  value, the response is byte-identical.
- **`/trades` by order.** Opening an order shows its tag, worked out in the browser from the fills listed (taker fills
  above the floor only, so never mostly maker; not shown when the list is cut short).
- **`/manage`.** 「合单校准」 gains an 「执行方式分布」 card (`GET /api/admin/orders/exec-styles`): the four counts over all
  orders in the last 7 days, how many could not be judged, how many had a finished reread, and the thresholds.
- Tests: case A (4 fills over 42 s, mixed), the first order of case C (1 fill, one sweep), an even five-fill order, an
  order 70% maker, no reread never maker, a failed reread, the boundaries, the dossier rows and shares, and the card
  against the fixture table; the admin route and the copy.
- Rollback: nothing stored; older code ignores the parameter.

### 2026-12-05 — Same-event merging (同事件合并)

Item P28 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S30). When one wallet buys
two or three neighbouring markets of one event within seconds (two spread lines of one match, or a spread and a total),
the Telegram order push can now send them as one message. Off by default: with the switch off, pushes, Discord, X and
personal notices are byte-identical to before.

- **Rule (`lib/orders/eventMerge.ts`).** Orders join when all hold: same wallet, same non-empty `event_slug`, both buys,
  first fills at most 10 seconds apart, neither market `neg_risk` in the market snapshot (a market missing from the
  snapshot does not join), at most 3 per event. Only openings join; a flip's opening does not. Multi-outcome events
  are left out because buying 「A wins」 and 「B wins」 are opposite bets.
- **Push.** With the switch on, the second and third openings are not sent on their own: the first message is edited
  into the merged copy (title: wallet and event, then one line per market, the total in dollars only). Each chain
  keeps its own adds, exits and finals; their replies go under the merged message, and later edits re-render the
  whole group. A failed edit sends nothing and leaves the opening to go out alone. Scope is the Telegram order push
  only: Discord, delayed outlets, X and personal notices stay one card per order. New table `order_event_merges`
  (one row per joined chain, kept 30 days like `order_messages`).
- **Switch.** `eventMerge` in the order-engine config, flipped on `/manage` 「同事件合并」 with a confirmation, or
  through `POST /api/admin/order-engine`. It only takes effect while the engine and the order push are on.
- **Pages.** A new `merge=1` parameter on `/api/scan` and `/api/whale-feed` (by order only) adds `group` (the key of the
  group's first order) to orders that would merge; `/trades` and the home whale stream by order send it and indent the
  group (「↳ 同事件」 on `/trades`, a grey line in the stream), whatever the switch. Without it, with another value, or by fill, responses are byte-identical.
- Tests: case D merged with the switch on and two messages with it off (byte-identical to no flag), 11 seconds apart,
  `neg_risk`, a missing snapshot, the fourth order sent alone, the second chain's add replying under the merged
  message, the final edit, the pure rules, the config, and both endpoints with and without the parameter. A
  fake-Telegram engine run with the switch off and on (`run-p28-live.sh` in the build kit).
- Rollback: older code ignores `eventMerge` and the table; merged messages stay as they are.

### 2026-12-05 — Relative order size (相对大小)

Item P27 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S29). Each order now shows
how big it is for this wallet and for this market. Display only: pushes, triggers, scoring, the contract and every
published number are unchanged.

- **Reading (`lib/orders/relativeSize.ts`).** Two multiples per order. Relative to the wallet: the order's amount over
  the median of the wallet's order-engine orders in the last 90 days (shadow and live, buys and sells), not counting
  this one; under 5 such orders it is 「—」. 「Not counting this one」 drops the order by its id, a whole chain on the
  dossier, and, for orders grouped on the page (`/trades`), the engine orders on the same market that overlap it in time.
  Relative to the market: the amount over `market_latest.vol24`, written as a percent (「< 0.1%」 below 0.1%); a
  snapshot older than 30 minutes or a market missing from it is 「—」. Bold at ten times or more, no colour. Order-book
  depth is not used (only pushed orders have a book read). No new table: a wallet's order amounts are read on demand and
  cached in the process for 10 minutes.
- **Endpoints.** A new `relative=1` parameter on `/api/scan` and `/api/whale-feed` (by order only) and on
  `/api/wallet/{address}` adds `order.relative` / `orders.rows[].relative`. Without it, with another value, or by
  fill, the responses are byte-identical to before. A failed read leaves the field out and the rest of the response
  as it was.
- **Pages.** `/trades` by order and the dossier's 「出手记录」 gain a 「相对大小」 column (wallet multiple on top, market
  share below; a labelled cell on narrow screens); the home whale stream by order shows one small line per order. The
  reason for each 「—」 is in the tooltip. Guide and docs describe all three.
- Tests: the pure functions (median, fewer than five, exclusion by id, root and overlap, stale and missing snapshots,
  below 0.1%), the three endpoints with and without the parameter on the seeded feed database, the 10-minute cache and
  the cell text.
- Rollback: nothing stored; older code ignores the parameter.

### 2026-12-05 — Order counterparties (对手盘读数)

Item P26 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S28). Opening an order now
shows who it filled against. Display only: pushes, the contract, the order object and every published number are
unchanged.

- **Probe first (PR #182).** An opt-in canary probe (`CANARY_COUNTERPARTY_PASS`, pull requests only) read three real
  markets with `/v2/trades?condition=…&taker_only=false`. All three conditions held: the 618 maker rows all carried a
  wallet, all shared a transaction hash with a taker row, and each picked trade was reached within the page budget (a
  busy market's 500-row page spans about an hour).
- **Reading (`lib/orders/counterparty.ts`, `getMarketTrades`).** On first open, the market's fills are read back from the
  newest until the order's first fill (at most 6 pages); counterparties are the other wallets in the transactions of the
  order's own taker fills, summed per wallet. The top three show amount and share, the rest fold into 「其他 N 个钱包」,
  concentration is the top three's share; smart-money list tags and the market-maker mark are as of the read. Orders
  still filling, with pruned fills (90 days), with no taker fills, or older than the pages reach say so instead.
- **Storage.** `order_counterparty_reads` and `order_counterparties`, both 90 days in the storage ledger, pruned with the
  order fills. A second open reads the database, never the upstream.
- **Endpoint.** `GET /api/orders/{id}/counterparty`, a page endpoint outside the contract. Upstream reads share a
  site-wide budget of 30 requests a minute; when it is spent the endpoint answers 429 and the page says 「稍后再试」 with a
  retry button.
- **Pages.** The dossier's 「出手记录」 gains a 「对手盘」 button on rows the order engine recorded (the chain's opening
  order); the home whale stream by order shows the block inside an opened multi-fill engine order. `/trades` by order is
  grouped on the page from the trade feed and carries no engine order id, so it has no counterparty block. Guide and
  docs describe both.
- Tests: the probe's pure checks and four failure modes; the reading against a fixture (a three-fill order, two wallets
  plus a market maker, shares and tags, a row with a foreign hash, another market and the wallet's own maker fill not
  counted); stored reads not calling the upstream; the budget and the 429; the route's 400, 404 and 502.
- Rollback: older code ignores the two new tables, which are pruned on their own schedule only by this version; they can
  be dropped by hand.

### 2026-12-05 — Position builds (建仓层)

Item P25 of the split-order plan (`docs/plans/2026-12-05-split-order-aggregation-phase4.md`, S27), the first of its
phase 4. An order is one entry over a few minutes; a build is one position taken over days. The wallet page can now
show a wallet's buy orders chained into builds, and `/manage` compares builds with the split-accumulation alerts.
Display only: the accumulation rules, pushes and evaluation card, `/api/wallet` and every published number are
unchanged.

- **Rule (`lib/orders/builds.ts`, `BUILD_RULES`).** Same wallet, same outcome token, buys only. Consecutive orders
  chain while the next order's first fill is at most 48 hours after the previous order's last fill and the build stays
  within 14 days of its first fill. Sells on the token count toward the build, and once they reach 50% of the shares
  bought (P10's retreat line) the build ends there and later buys start a new one. The average is dollars ÷ shares;
  「还在加」 is a last order within 48 hours and no retreat. Orders are the engine's (shadow and live, with or without
  alert rows) plus stretches of large and smart alerts the engine never recorded, cut with the three-layer record's join
  rule; a build with such a stretch is a lower bound and carries 「≥」.
- **Wallet page.** 「出手记录」 gains a switch 「按合单 / 按建仓」 at the top right, shown only when there are entries.
  By order is the default and renders as before. By build reads `GET /api/wallet/{address}/builds` (90 days by last
  fill, at most 100 builds, cached 60 seconds, zero upstream, not in the contract) on first switch and lists one build
  per row: market and outcome, total, average and number of orders (click to see each order), first and last time with
  the span, and the state (还在加, 停了, 撤退 with the share sold).
- **`/manage` → 阈值重推 → 合单校准: 「建仓层和拆单累计」**, right after the accumulation evaluation card, from
  `GET /api/admin/orders/build-compare` (admin only, zero upstream, with a JSON download). Each accumulation alert of
  the last 30 days is matched to the build of the same wallet and outcome whose span, widened by 48 hours, overlaps
  the alert's window, and counted as mixed (the build has a fill of $10,000 or more), small-only or no build; then the
  builds of $25,000 or more that no alert matched. The evaluation card's conclusion is quoted beside it as it stands.
- **`lib/orders/recordLayers.ts`.** `readWalletFoldedOrders` exposes the existing fold (engine orders, loose stretches,
  the join rule) with each order's token, alert rows and largest alerted fill; the three-layer readings are unchanged.
- **Guide, docs and glossary.** The wallet sections of `/guide` and `/docs` describe the switch; the glossary gains
  「建仓」 (zh and en).
- Tests: the acceptance items (case C as one build of $211,140 at 75.7¢ over 3 orders, split in two by a 60% sale and
  not by 40%; a 49-hour gap and a 15-day span break, 48 hours joins; the comparison counts against a fixture table;
  the engine-off case as a lower bound), both endpoints and the card and page texts in zh and en. At 110k alerts over 91
  days the busiest wallet reads in about 230 ms and the card in about 740 ms.
- Rollback: nothing to undo. No table, column or `config` key was added; older code has no switch, endpoint or card.

### 2026-12-04 — Following at the best ask the message saw (看到消息时跟单)

Item P24 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase3.md`, S26), the last of its
phase 3. Each opening an order push sends has read the order book once since P11 and kept the reading as a `post` row
in `order_quotes`; this report buys at that best ask and holds to settlement. It is a new reading on `/record` and a
download under `/manage`; nothing published before changes, and order pushes are still off in production, so the panel
says so until they are switched on.

- **Report (`lib/orders/followLive.ts`).** The sample is one `post` row per chain, buy chains only. A row whose read
  came back `ok` with a best ask enters the hit rate; a timeout, an error, an expired queue or an empty ask side counts
  only toward read coverage, and a row still queued for its background read counts toward neither. The settlement is
  the alert outcome of the root order's anchored fills (`order_fills` → `alerts` → `alert_outcomes`); after the root's
  fills are pruned at 90 days, the large and smart alerts of the root's wallet, token and side between its first and
  last fill are read instead; a small-only root reads `order_outcomes`; anything else is unsettled. Four readings, with
  the 可跟性 card's rules (`settleWon`, return per dollar = settlement ÷ entry − 1, no hit rate or return under 30
  decided rows, intervals clustered by market): at the best ask; the same rows at the chain's average price recorded
  with the reading, and the difference, the cost of following; four groups by the retention recorded with the reading
  (90% and up, 70 to 90, 50 to 70, under 50); and read coverage, read openings over all openings. The window is every
  `post` row; the first and last are named. The 可跟性 card's `sideReading` and its entry type are exported for this,
  unchanged.
- **`/record` panel 「看到消息时跟单」**, after the three-layer panel and before the settlement radar: the three price
  rows (best ask, the whale's average, the cost of following), the four retention groups, read coverage with the
  reasons a read failed, and a note that it is bought at the best ask when the message went out, before fees and
  slippage, and counts only openings since order pushes were switched on. With no opening yet it says 「合单推送打开之后
  才有读数」. Its own page endpoint `GET /api/record/follow` (the summary only, no rows; cached 60 seconds, zero
  upstream, not in the contract), answering 200 on an empty database.
- **`/manage` → 阈值重推 → 合单校准**: a 「↓ 下载看到消息时跟单 JSON」 button beside the 可跟性 card's download, from
  `GET /api/admin/orders/follow-live` (admin only, zero upstream; the full report with every opening, why it was or was
  not read, its group, its settlement and where that came from, and the declarations).
- **Guide and docs.** The record sections of `/guide` and `/docs` say what the panel reads and what it leaves out (zh
  and en).
- Tests: the five acceptance items (each of the four readings, coverage kept out of the hit-rate denominator, 「样本不足」
  under 30 decided rows in any group, the panel's basis note, and the empty database answering 200 with
  「合单推送打开之后才有读数」), the settlement lookups (anchor alert, small-only root, pruned fills, unsettled, sell
  chains and non-`post` rows left out, one row per chain), the query plans, both endpoints and the panel's texts in zh
  and en.
- Rollback: nothing to undo. No table, column or `config` key was added; older code simply has no panel, endpoint or
  button.

### 2026-12-04 — The whale tier by order as a shadow tier, discovery and style side by side (巨鲸合单影子档、发现通道和风格并列读数)

Item P23 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase3.md`, S25). Three readings by
order beside the per-fill ones, none of which changes a published number: a 26th strategy tier that judges the whale
tier by order and only keeps a paper record, the splitter and insider discovery channels judged a second time by order,
and the pool's 重锤 style tag judged a second time by order. The whale tiers and confluence produce the same
candidates, the evidence table and admission are what they were, and the style tags and `/api/wallet` do not move.

- **Shadow tier 「巨鲸（合单影子）」 (`lib/sourceHeavy.ts`, `lib/shadowStrategy.ts`, seed version 6).** Code
  `whale_follow_order_shadow`, source `heavy_order`, a ninth detector: the strategy window's whitelist buys (the whale
  tier's gate: in the pool, not a market maker, the score floor when set) are grouped into orders with the order
  engine's rule, and the fill at which one order's running total reaches $50,000 opens a $500 paper position, with the
  order's average price up to that fill as the reference price. `detectHeavyCandidates` is untouched and confluence does not call the new
  detector. `params.shadow === true` makes a tier a shadow tier: it opens, settles and is scored like any other, but
  `/api/admin/signals` answers 400 to turning its push on, and every outlet checks again before it sends (the Telegram
  signal channels and webhooks, Discord, personal notifications, the X weekly), so a row edited by hand to
  `push_enabled = 1` still sends nothing. It is left out of `/record` (only signals with a sent delivery count), the
  public `/follow` reading, the `strategies` segment of `/api/signals`, the signal catalog, the docs status table, the
  subscription choices, the follow-display list and the Discord route picker. The admin views list it with a 「影子档」
  tag; the strategy table reads 「影子档 · 只做纸面记录」 instead of a push switch, and the push counts leave it out.
- **Discovery channels by order (`lib/discovery.ts`, table `discovery_order_compare`).** Each firehose round, after
  the evidence is written, the splitter and insider channels are judged again on the same 6-hour window: by fill as
  before (both halves equal the existing detectors round by round) and by order (splitter: at least 3 orders each under
  $10,000 and the same net-buy floor; insider: one order totalling at least $5,000 at an average price of 50–90¢;
  neither checks wallet age). Every (wallet, channel, market) that passes at least one way is upserted: the flags only
  rise, the fill and order counts and average sizes follow a strictly newer observation, and rows whose last buy is
  older than 30 days are pruned in the same transaction. The step has its own try/catch, and nothing in evidence or
  admission reads the table; a 31-row golden replay captured on the code before this change pins the evidence table.
- **Style tags by order (`lib/walletFingerprint.ts`, `lib/orders/recordLayers.ts`).** `buildPoolOrderStyles` folds the
  rows the style table reads (pool wallets, 90 days, large and smart alerts) into orders with the three-layer record's
  fold (`foldOrders`, now shared through `readFoldedOrders`: engine orders at their recorded total, loose rows cut on
  the spot and joined to an engine order they touch) and judges 重锤 (a median of $50,000 or more) by order beside the
  per-fill tag, which stays as it was.
- **Two cards under `/manage` → 阈值重推 → 合单校准**, read from `/api/admin/discovery-compare` and
  `/api/admin/style-compare` (admin only, zero upstream, `?download=1` for the JSON): per channel the (wallet, market)
  pairs passed by fill, by order and both, with the 20 that pass only by fill and split the most; and 重锤 by fill and
  by order, the wallets judged differently and the wallets whose alerts fold into the fewest orders.
- **Glossary** gains 「影子档」 (zh and en); `docs/api-access.md` §8.3 lists the shadow code and says it never appears in
  a response.
- Tests: the five acceptance items (the whale tiers and confluence give the same candidates, round by round, on a
  fixed window captured before the change; three $20k buys inside the order gap open only the shadow tier; the shadow tier's push API answers
  400 and nothing is sent even with push forced on; the style tags and `/api/wallet` unchanged; the evidence golden, and
  a $30k buy in five fills that passes by fill, fails by order and is listed under 「只有按单笔才过」), every outlet's
  gate (seven tests fail when the gates are removed), the compare table's sticky flags, stats and pruning, and both
  cards' readings and endpoints. The registry tests now count 26 tiers.
- Rollback: before reverting the code, save `/manage` → 策略中心展示 → 逐档露出 as an explicit list (untick and
  retick any tier, then save; that list has no shadow tier). Code from before this change takes the shadow row for an
  ordinary tier: with the default 「全部露出」 it would list it, paper record and all, on the public `/follow` and in
  the weekly report (Telegram, X, Discord and the share image), and its admin page would offer a working push switch
  for it, which should stay off. The row also enters that code's parameter fingerprint, so the first daily digest
  after a rollback records a parameter change and the first one after rolling forward again records another; only
  deleting the row would avoid that. The old strategy loop cannot parse `heavy_order` and skips the tier, whose paper
  rows stay; older code does not read `discovery_order_compare`. After rolling forward, press 「全部露出」 there again.

### 2026-12-04 — Large trades by size and money flow by order (资金流分档按合单)

Item P22 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase3.md`, S24). The hourly whale-flow
buckets also count the hour's large trades by order, and the size tiers on `/whales` and the large-trade readings on
`/flow` get a 「按单笔、按合单」 switch, by fill by default. Every per-fill column is written byte for byte as before,
both endpoints answer byte for byte as before without the new parameter, and the existing tests pass untouched.

- **Order columns (`lib/flowBuckets.ts`, `lib/seriesSchema.ts`).** Thirteen `ord_*` columns on `series_flow_hour`: the
  orders started in the hour and their dollars, the same four lines as the per-fill columns ($10k, $50k, $100k, $1M, by
  order total) and the buys of three of them. Each round groups the whole 6-hour window once with the order engine's
  rule and files an order whole under the hour of its first fill. An hour the window may have cut an order's head off
  (starting before the window's start plus the longest span) gets NULL, not 0. Older files get the columns appended;
  the first round after the upgrade fills them for the final hours its window covers (about five hours back), touching
  nothing else in those rows. A 52-round replay against a fixed stream of fake fills, captured on the code before this
  change, proves the per-fill columns and the per-market rows unchanged.
- **`basis` on `/api/whales` and `/api/flow` (`lib/flowBasisRules.ts`).** `fill` or `order`, default `fill`; anything
  else answers 400. `order` adds one block and changes nothing else: `flow.order` on `/api/whales` (the rule, the first
  hour split by order, the five tiers by order total for each window) and `order` on `/api/flow` (the window's site-wide
  large trades by order total on the chosen minimum, and hourly and daily cells aligned to the per-fill ones). Hours not
  split by order are counted under before or missing, so the pages print lower bounds and say from which hour.
- **Pages.** `/whales`: the size-tier panel gets the switch at its top right; by order its columns read order size and
  orders, and the foot of the panel gives the basis label 「合单：…间隔不超过 N 秒；合单按首笔归到小时」. `/flow`: the switch
  sits above the figures strip; by order the first two cards (large trades bought and sold, buy share) and the chart's
  large-trade layer use the order figures, counts read as orders, and the smart-money and fresh-wallet layers, the
  category table and the market table stay per fill. The hours grid on `/whales` has no order basis. The choice is one
  for the site, kept in the address (`basis=order`) and on the device (`ww.basis`), the same way as the site filter.
- **Guide and docs** for `/whales` and `/flow` (zh and en).
- Tests: the five acceptance items (the per-fill replay; NULL before the upgrade and for the truncated hour, a value
  once the window covers it; four $30k fills in one order are out of the $50k line by fill and in it by order, end to
  end from the buckets to both readers; an order starting at 59:30 counts whole in its starting hour and stays the same
  after the hour is final; both endpoints byte-identical without `basis`), the catch-up (only the order columns, once,
  not inside the truncation margin, the log line), the rule from the engine config, the readers' before and missing
  hours and line choice, and the switch's address and device storage.

### 2026-12-04 — The alert record side by side by fill, by order and by market (战绩按合单并排)

Item P21 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase3.md`, S23), the first of its
phase 3. The record of large-trade and smart-money alerts is scored three ways from the same rows: per fill, per order
and per market. Every published per-fill reading is unchanged (the record line in pushes and Discord, the P12 quality
line, the consensus type record, the strategy cards on `/record`), and the existing tests pass untouched.

- **Three layers (`lib/orders/recordLayers.ts`).** The large and smart rows created in the last 30 days, joined to their
  settled outcomes. Per fill calls the existing functions as they are (`walletSignalRecord` for a wallet,
  `typeSignalRecord('large' | 'smart')` for `/record`; only their price and side SQL is now exported for reuse). Per
  order is one sample per order: an order the engine recorded at its average price (`orders.vwap`, with fills under
  the fetch floor and reread fills, without maker fills), the rest grouped on the spot from the alert rows, a fill
  alerted as both large and smart counted once. Won or lost is judged again with `settleWon` at that average; pushes
  leave the denominator. Per market is one sample per wallet per market, its earliest order, the principle the
  consensus escalation fold already uses. An order with any row inside the 30 days counts, at the whole order's
  average.
- **Before and after the engine started.** Rows the engine never recorded are grouped with the engine's own rule, and
  a group that lies within the gap and the longest span of an engine order of the same wallet, outcome and side joins
  it, so one entry with two fills before the engine started and two after is one sample.
- **Wallet dossier.** A three-row table at the top of 「本工具历史命中」: sample unit, samples, hits, what the market
  expected at the same prices, excess and verdict; the per-fill row says it is the number pushes use. Its own page
  endpoint `GET /api/wallet/[address]/record` (cached 60 seconds, zero upstream); `/api/wallet` is unchanged.
- **`/record`.** A panel 「大额提醒战绩 · 三层并排」 after the strategy cards and before the settlement radar, one table
  each for large-trade and smart-money alerts, with a 口径 chip: alerts, not strategy signals; the last 30 days; the
  per-fill row is the number pushes use. It shows whenever the window holds alerts, published strategy signals or not.
  Its own page endpoint `GET /api/record/alerts` (cached 60 seconds, zero upstream).
- **Gate B (`/manage` → 阈值重推 → 合单校准, `GET /api/admin/orders/gate-b`).** Three criteria, each with its reading and
  passed or not: 30 days side by side, counted from `order_record_since` (a new `config` key written once when this
  version first opens the database); at least 100 distinct settled markets on the order layer; and the 20 wallets whose
  two layers' excess differs most all explainable (every fill sample lands in a graded order with the same result), the
  ones that are not listed. All three passing only says the order layer could serve as the main measure; switching is
  the operator's call and is not in this version. The report downloads as JSON; an empty database reads 「还没有数据」.
- **Glossary and docs.** 「三层战绩」 in the glossary; the wallet and record sections of `/guide` and `/docs` (zh and
  en).
- Tests: the six acceptance items (case A's wallet: 4 samples per fill, 1 per order, 1 per market; an entry straddling
  the engine start is one sample; three orders on one market are 3 samples per order and 1 per market at the first
  order's price; the push record line unchanged; gate B's readings, each criterion failing alone, and the empty
  database), the joining rule's limits, malformed payloads, the three endpoints' caches, address check and admin gate,
  and the table and card texts.

### 2026-12-04 — Personal rules can match large trades by order (个人规则按合单)

Item P20 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase2.md`, S22). A personal
monitoring rule gains three optional fields that apply to large trades only: `matchOn` (`fill` or `order`, default
`fill`), `maxChaseCents` (an integer 1–99) and `stakeUsd` (1–1,000,000). A rule saved before reads as by fill, no chase
limit, no stake, and receives what it received before, byte for byte, with order pushes off and on. Rolling back drops
the fields on parse and the rules keep working.

- **Two streams (`listDiscordEvents(…, { fillStream: true })`, `matchWatchRule`).** The notification loop lists both the
  per-fill large rows, including those inside a push range that the Discord channel leaves to order events (tagged
  fill), and the order events open, add, exit and flip (tagged order; held ones stay out). A by-fill rule sees fill and
  untagged rows, a by-order rule order and untagged ones; `minUsd` on an order event is the chain's total at that
  moment. With order pushes off there are no order events and both kinds of rule get the per-fill events. Correction:
  since P9 personal rules read the Discord channel's list, so with pushes on an old rule would have got order events
  instead of fills; pushes have never been on in production and nobody received one. The tags and the trade facts used
  for matching are stripped before an event is stored.
- **Full first, short after (`lib/orders/personal.ts`).** The first order notice a user gets on a chain is full: market,
  side and outcome, running total, average price, entries, fills, span and wallet, plus the current-price line of the
  order-push quote section when a buy's price was read. Later events on the chain are one line (「加码到 $259,307，4
  笔」, 「撤退：已卖出 52%」, 「反手到 Suns，买入 $40,000」), judged per user across rules.
- **Max chase.** Buys only: the ask against the event's average price (the chain's for an order event, the fill price
  for a per-fill one); dearer by more than `maxChaseCents` at the 0.1¢ display precision drops the match, exactly equal
  passes. The price comes from this chain's `order_quotes` readings within 60 seconds, else from the loop's own book
  reader (8 reads a round, 30-second reuse, 1.5-second timeout), read only when a max-chase rule otherwise matches; an
  unread price still notifies, with 「现价未读到」. A price is kept per event for 10 minutes, so the loop's two-minute
  overlap neither reads again nor flips a decision.
- **Stake line.** Buys only, on full and per-fill notices: 「按你的单注 $50 → 若中净赚 $38」 at the read price, else at
  the average price with 「按其均价」, and 「未计手续费」 when the market's fee terms are unknown. With an inbox delay a
  per-fill notice keeps its delay and its chase check at enqueue, so its price and stake lines read 「当时现价 …」 and
  「按当时现价」: the reading is from when the fill came in, not from when the notice shows.
- **Delayed tiers.** With an inbox delay (free: 30 minutes) a by-order rule gets one notice per chain, key
  `order:<rootId>`, timed at the first matched event. It stays out of the inbox and delivery until due (a new nullable
  column `user_notifications.render_due`), is then rendered once as the chain stands (total, average, entries, fills,
  adds, retreat or close-out, flip, still open or closed, 「截至 …」) and fixed. Max chase is judged then: when every
  matching rule has one and all are exceeded, the notice and its jobs are deleted. Hourly caps and rule limits are
  unchanged, and full and short notices both count.
- **`/me` monitoring and `/docs`.** A rule with large trades shows 按合单 / 按成交 (new rules default to by order), max
  chase and stake inputs; the rule card gets a two-way switch and the note that order rules match fill by fill until
  order pushes are switched on. The monitoring section of `/docs` gains a paragraph and a tip (zh and en).
- Tests: the old-rule scenario recorded on the code before this change (`lib/orders/fixtures/personal-golden.json`:
  notices, jobs and Telegram messages) and compared byte for byte with pushes off and on; the six acceptance items (case
  D's $40,515 order is not sent and case A's is; 2¢ passes, 5¢ does not, an unread book notifies; the stake line; the
  free tier's one notice per chain with the at-due chase check and the hourly cap; with pushes on a by-fill rule gets
  every fill and a by-order user one full notice per chain); the stream matching matrix; the field bounds; and that the
  schema check takes no write lock on a database that already has the column.

### 2026-12-04 — Order events reach the bus, webhooks and the live stream; two order lookups (合单事件)

Item P19 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase2.md`, S21; `docs/api-access.md`
§25). An order event (open, add, exit, flip, final) now leaves the site as one object, field for field the same on four
paths: `bus[]` of `/api/signals`, webhooks, the live stream and the new `/api/orders/{id}`. No new scope: the `large`
scope covers orders, and a key without it sees them on no path. Per-fill events, fields and endpoints are unchanged.

- **The order object (`lib/orders/object.ts`, `OrderEvent` in OpenAPI).** `rootId`, `orderId`, `event`, `seq`, `at`,
  `mode` (shadow or live), `ruleVersion`, `wallet`, `side` (the chain's side, so an exit on a buy chain says BUY),
  `market`, `chain` and `order` (their figures at the event's moment), `knownBefore` and `tier` (adds, the tier as its
  dollar threshold), `flipOf` (flips). `order:<rootId>:<event>:<seq>` is the idempotency key. Each event's payload now
  records the chain's and the order's figures at that moment and an add's tier in dollars (`tierUsd`); an event written
  before then gives `null` for what it did not record, never today's figures.
- **Signal bus and webhooks.** A new bus type `order`, off by default and switched on in `/manage` like the others, with
  a floor on the chain total at the event (default $100,000); shadow and live events alike, small-only chains included,
  the last hour only, no backfill. Webhooks can subscribe to it, the body still `BusEventV1` with the object as
  `bus.payload`; the admin and `/me` subscription checks know the type. Fix for every type: a delayed key could see bus
  rows emitted after its own lagged moment, because `getBusSignals` had no upper bound on `emitted_at`; it has one now.
- **Live stream.** `kind=order` sends an `order` event whose data is the object, only when named (`kind=all` is the six
  item kinds as before; `all,order` is a 400). Order events share the item numbering, buffer and resume rules, are
  counted apart in the buffer (3,000) so they never push items out, and are read by id, so an unsent add rewritten in
  place goes out once. `status.lastItemAt` still counts items only.
- **State lookups (`app/api/orders/route.ts`, `app/api/orders/[id]/route.ts`, `lib/orders/api.ts`,
  `lib/orders/apiRules.ts`).** `GET /api/orders` lists orders as they stand now, newest trigger first, filtered by
  `since` (default 24 hours, at most 30 days back, clamped and echoed), `minUsd` on the chain's total (default $10,000),
  `wallet`, `conditionId` and `state`, paged by a `nextCursor` (with the first page's echoed `since` passed along, or
  the default window moves between pages); `GET /api/orders/{id}` gives one order with its fills
  (kept 90 days, `null` after; at most 1,000 with `fillsTruncated`), every event of its chain and its order-book
  readings. Realtime keys with the `large` scope; rate-limited per key (60 and 120 a minute, no site cap); any bad
  parameter is a 400, never a silent default; zero upstream. Both are in the OpenAPI document (tag 合单).
- **MCP server 0.3.10.** `get_orders` and `get_order`; `get_signals` describes the `order` events on `bus[]`.
- **Docs.** `docs/api-access.md` gains §25 (the four paths, the object, the event table, both endpoints) and the
  overview rows, the `large` scope's line, the bus type and its threshold (§4, §4.1, §7), the webhook types (§10), the
  stream's `order` event (§24) and a change-log line (§16).
- Tests: the object from each event kind and from events written before the snapshots; the bus type's floor, scope,
  dedup key and delay; webhook subscription and delivery of the type; the stream's `kind=order` (named only, buffer
  count, resume, `kind=all` unchanged); every parameter rule of both endpoints, paging without loss or repeats across a
  same-second tie, the 90-day and 1,000-fill rules, quotes joined to their events; the contract gate for both routes
  (tier, scope, rate limit), the OpenAPI and MCP pins; and that every lookup query walks an index.

### 2026-12-04 — The wallet dossier lists the wallet's entries by order (出手记录)

Item P18 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase2.md`, S20). The wallet dossier
gains a block after the position timeline: one row per follow chain the order engine recorded for the wallet in the last
90 days (shadow and live alike), newest root first, at most 100 rows. Display only: nothing is written, no push, score
or published figure changes, and the wallet-card contract endpoint is unchanged.

- **Reader (`lib/orders/walletOrders.ts` `loadWalletOrders`).** A row is an `order_chains` row joined to its root order:
  market, outcome and side; the running total, average price, entries (the chain's orders, exits excluded) and fills;
  adds (the chain's `add` events, so a small top-up that never met the add rule counts as an entry but not as an add),
  retreat at 50% and close-out at 90% sold (`exit_level`), and the outcome it flipped to (`flip_root_id`). Each entry is
  listed in sequence, exits included, at most 20, marked when one of the chain's add alerts went out on it (the event
  names the chain's newest non-exit order at that moment, often the opening order while it is still filling).
  Settlement comes from the `alert_outcomes` of the alert rows behind the chain's anchored fills, or from
  `order_outcomes` for an all-small root. A buy shows its profit if right while unsettled (shares still held + what
  selling brought back − the total) and its realized result once settled (hit, miss or push by `settleWon`), all before
  fees; a sell shows only the amount sold. The wallet's large and smart alert
  rows that never reached `order_fills` (before the engine, or while it was off or failing) are grouped with
  `sessionize()` and the engine's gap and span, one row per order with size and settlement only, as lower bounds; a
  trade's large and smart rows count once. The summary (entries, the order hit rate per settled buy order, the average
  per entry, the multi-fill share) is computed from the listed rows only (`summarizeWalletOrders`).
- **Endpoint.** `/api/wallet/[address]` adds `orders` on both the live and the degraded path; a failed read is `null`
  and the rest of the dossier is unchanged. The order engine's start (`order_engine_since`) comes along as `since`.
- **Page (`app/wallet/[address]/WalletOrdersBlock.tsx`, `walletOrdersView.ts`).** A line at the top says from which day
  the records are complete (or that the engine is off); then the summary line and a table of market, size (a row with
  several entries opens to list them as 首发, 加单 or 卖出, with a 加码 mark on each entry that carried an add
  alert), follow-up and settlement. The order hit rate reads small sample under 10 orders and carries
  「并排口径，不进战绩」. An empty wallet gets an empty state; the section nav gains 「出手记录」.
- Guide and getting-started paragraphs for the dossier, Chinese and English.
- Tests: the spec's five acceptance items (case C's wallet from the Dec 3 fixture is one row of three entries,
  $211,140, with the add marked; the summary reconciles with the rows of an engine run that has an add, a retreat, a
  flip, a sell chain, a miss, an all-small root settled through `order_outcomes` and pre-engine rows; pre-engine history
  matches `sessionize()` and the start date is given; an empty wallet; a failed read is `null` on both paths), plus the
  window, the row and entry caps, and every cell's wording.

### 2026-12-04 — The market card draws large-trade and smart-money marks by order (标记按合单画)

Item P17 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase2.md`, S19). On the market card's
replay, both the candles and the price curve, large-trade and smart-money alerts are drawn one dot per order by
default: consecutive fills by one wallet on one outcome in one direction, no more than 120 seconds apart (the order
engine's own setting). A switch at the top of the replay, 「标记画法」 按成交 / 按订单, turns it back to one dot per
alert. Display only: nothing is written, no push, score or published figure changes, and without `markers` the two
internal endpoints and the public replay answer byte for byte as before.

- **Merging (`lib/marketReplay.ts` `mergeOrderMarkers`, `collectOrderMarkers`).** Large and smart alert rows find their
  order through `order_fills.dedup_key`, and the marker takes the order's own total (fills under the fetch floor and
  reread fills in, maker fills out), average price, fill count, span and id. Rows the engine never recorded are grouped
  with `sessionize()` and the engine's gap and span; their total is a lower bound and `orderId` is null. A marker sits
  at the order's first fill with the average price, mapped to the first outcome as before (the second outcome of a
  binary market at 1 − p, other outcomes of a multi-outcome market still dropped); it is `smart` when any fill came
  from smart money. A one-fill order is the fill's own marker plus the three fields. Consensus, same-batch fresh
  wallet and accumulation marks are unchanged and carry the three fields as null.
- **Caps (`lib/replayService.ts`, `lib/marketKline.ts`).** Unchanged at 200 on the replay and 300 on the candles. The
  readers fetch up to ten times as many alert rows (`MARKER_READ_FACTOR`), merge, then cap, so the same cap covers a
  longer stretch; reading the full ten times sets `markersCapped` / `marksCapped`. The replay's `earlierMarkers`
  counts merged markers.
- **Endpoints.** `/api/market/[cid]/replay` and `/kline` take `markers=fill|order` (an unknown value answers 400; the
  K-line cache keys on it) and add `orderRule` when drawing by order. The public `GET /api/market-card/{cid}/replay`
  takes the same parameter (an unknown value falls back to `fill`, as `view` does); by order each marker adds
  `fills`, `durationSec` and `orderId`, and nothing else changes. OpenAPI regenerated, contract date 2026-12-04,
  `docs/api-access.md` §19 and §16. MCP unchanged (the replay is not an MCP tool).
- **Page (`app/market/[conditionId]/orderMarks.ts`, `markerModeStore.ts`).** By order is the page default (S19's
  intent); choosing by fill is remembered in this browser (`ww.markers`), never in the address. By order, a dot's size
  follows its total (radius 4 at $10K and under, 2 more per tenfold, at most 9) and bigger dots are drawn first;
  hovering a multi-fill order adds 「4 笔 · 均价 57¢ · 42 秒」 with the order's own-side average; a grouped lower-bound
  total reads 「≥」. The legend and the reading notes say so and give the rule; one-fill hovers read as before.
- **Guides.** The market card sections of the guide and the how-to page, in both languages.
- **Tests.** P17's five checks: case A of the Dec 3 fixture, run through the engine, is one 5-minute candle mark of 4
  fills, 57¢ and 42 seconds with that hover line (four marks by fill); by fill, the K-line reader at all three
  intervals, both internal endpoints and the public replay answer byte for byte what the code before this change
  answered on a seeded database (golden file recorded from it); the caps hold with ten times the rows and
  `earlierMarkers` drops from 2 to 1 on the seed; by order the public replay adds exactly the three fields per marker
  and the OpenAPI file is current; with the engine off, marks equal `sessionize()` over the same rows. Plus the merge's
  edge cases, the gap following the engine's config, the browser store and the hover, radius and draw order rules.
- Rollback: revert. Nothing was stored.

### 2026-12-04 — Large trades and the whale feed can show orders instead of fills (「按订单」视图)

Item P16 of the split-order plan (`docs/plans/2026-12-04-split-order-aggregation-phase2.md`, S18), the first of
phase 2. `/trades` and the whale feed (home and category pages) get a 按成交 / 按订单 switch, by fill by default. By
order, a row is one order: consecutive fills by one wallet on one outcome in one direction, no more than 120 seconds
apart (the order engine's own setting, read from its config). Display only: nothing is written, no push, score or
published figure changes, and without `view` both endpoints answer byte for byte as before.

- **The switch (`lib/feedViewRules.ts`, `app/filters/feedViewStore.ts`).** 视图 on the `/trades` filter bar and
  按成交 / 按订单 beside the whale feed's type picker. One choice for both, kept in the address (`view=order`; the
  default is not written) and in this browser (`ww.view`). The address wins; a value that cannot be read means by
  fill.
- **`/api/whale-feed?view=order` (`lib/orders/feedOrders.ts`).** Reads every large and smart alert row in the window,
  including those under the minimum amount (at most 20,000; past that `more` is set), and finds each row's order
  through `order_fills.dedup_key`. A row is then the order's own total, average price, fill count and first and last
  fill: fills under the fetch floor and fills the targeted reread added count, maker fills do not, as in the pushes.
  Rows the engine never recorded (before it ran, while it was off or failing) are grouped on the spot with
  `sessionize()` and the engine's gap and span; they only see fills that passed the alert threshold, so their total is
  a lower bound (`atLeast`, shown 「≥」). The minimum amount is compared with the total, rows sort by their last fill,
  and each carries up to 30 fills (`order.items`, with `order.more` for the rest). The response adds `view` and
  `orderRule`. Other kinds are unchanged. An unknown `view` answers 400, and the 15-second cache keys on it.
- **`/api/scan?view=order`.** Same scan floor as before (the smaller of the minimum amount and $10K, on its ladder),
  filtered by side, then grouped per request with the same rule and never stored. Totals count only fills at or above
  the floor, which the response gives as `floorUsd`; the minimum amount is compared with the total. A row's amount is
  the total, its price the average, its time the last fill, and `order` carries its fills with their transaction
  hashes.
- **`/trades`.** By order: two more columns, 笔数 and 时长; 「N 笔」 opens the fills under the row (time, amount, price,
  Polygonscan link); the summary counts orders and names the largest, with the rule and 「合计只含 $10K 以上的成交」
  under it; the bubble strip draws one bubble per order, sized by its total. A one-fill order reads like a fill: its
  duration is blank and phone cards leave out both cells.
- **Whale feed.** By order: 「N 笔 · 42 秒」 under a multi-fill row opens its fills; a lower-bound total reads
  「≥$41K」; the rule line under the picker gives the gap.
- **Glossary and guides.** Six terms (合单, 加码, 撤退, 反手, 已跑远, 回报保留率); the overview and `/trades` sections of
  the guide and the how-to page, in both languages.
- **Tests.** P16's six checks: without `view`, and with `view=fill`, both endpoints answer byte for byte what the code
  before this change answered on a seeded database (golden file recorded from it); case A of the Dec 3 fixture, run
  through the engine, is one row of $259,307, 4 fills and 42 seconds that opens to its four fills; an order of fills
  each under $50K that add up to more shows at a $50K minimum, on both endpoints; rows from before the engine group
  exactly as `sessionize()` groups them and read 「≥」; the choice survives a reload and an unknown `view` answers 400;
  the live stream's `item` events match a golden file recorded before this change.
- Rollback: revert. Nothing was stored.

### 2026-12-04 — Switching the order engine off while order pushes are on ends the live chains (阶段 1 验收 F1)

Found by the phase-1 stage run of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-implementation.md`,
阶段验收: three engines side by side against the fake upstream). Switching `order_engine.enabled` off stopped the
engine and left the database alone. That is right in shadow mode, but with order pushes on the open live orders never
closed: their Telegram root messages stayed at 进行中, and delayed Discord routes, which send one final card per order
once it closes (P14), never got one. Switching the engine off now ends the live chains in that round, the way switching
order pushes off does: open live orders close with the reason `switch`, the delivery that runs after the engine step
edits their roots to 已收单, delayed routes get their card at the later of fire time plus delay and close time, and
per-fill pushes resume in the same round. Shadow chains are still left for the next start to close as `restart`. A
process that starts with the engine off and finds live chains left by one that stopped with pushes on closes them in
its first round. No schema or config change.

- **`OrderEngine.disable(nowSec)` (`lib/orders/engine.ts`).** Stops the engine if it runs, then, once per spell of
  being off, `endOtherModeChains(db, "shadow", now)`. A failure throws and the next round tries again.
- **`runAlertRound` (`lib/orders/alertRound.ts`).** Every round with the engine off calls it. The round's `orders` is
  `{ status: "disabled", switched }` when it ended something and `{ status: "error" }` when it threw; the per-fill
  rule runs either way and the `orders` heartbeat skips an error round. `worker/embeddedEngine.ts` logs
  `[orders] engine switched off: …`.
- Tests for the round, a process that starts with the engine off, a failing close, the Telegram edit to 已收单 and the
  delayed Discord card; two READMEs and `ARCHITECTURE.md`.

### 2026-12-03 — Small-only orders can be pushed, with a record of their own (全小单合单开推送)

Item P15 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S17). One new table
(`order_outcomes`), one new config key (`order_outcomes_seeded`, the moment the first run added the small-only orders
closed before this version) and one new admin endpoint (`/api/admin/small-only-record`). `smallOnlyPush` has been in
`order_engine` since P8; it now has a switch on `/manage` and stays off by default, so nothing a reader sees changes
until it is turned on. No alert row, score or `/record` figure changes.

- **The switch (`app/manage/OrderEngineSection.tsx`, `app/api/admin/order-engine/route.ts`).** Under 合单推送 on the
  合单引擎 card: 全小单推送 with its state and a button. Flipping it asks first; turning it on quotes gate A's third
  criterion (small-only orders against orders with an over-threshold fill, at most 30%) with its reading, the gap it
  used and the verdict, and says so when it has not passed or when order pushes or the engine are off (the switch
  only takes effect with both on). The admin API takes `smallOnlyPush` alone and returns `gate3` for the dialog.
- **What turning it on changes.** Small-only orders (every fill under the alert threshold, the total over it) go
  through the order push like any other order, kind `large`: headed 🧩, with 「每笔都低于 $10,000」 ending the status
  line, on Telegram and Discord. An over-threshold fill joining mid-order turns the message back to 💰 or 🐳 on the
  next edit and drops that line. Off, they are stored and their first event held, as since P9. Chains already held stay
  held when it is turned on; small-only orders already sent keep their edits and replies when it is turned off. X
  never posts them (they have no alert row).
- **Their record (`lib/orders/outcomes.ts`, `lib/orders/store.ts`).** A root order still small-only when it closes
  gets an `order_outcomes` row at that moment; one whose small-only flag was cleared before the close does not, and
  one cleared after the close stays (the attribution is fixed at the close). The outcome backfill loop settles them
  the way it settles split-buy crossings: the cached gamma metadata, at most 200 markets a round, rechecking open
  markets hourly, won against the order's average price (a sell wins when the outcome settles below it), a 50/50
  settlement a push. Its first run adds the small-only orders closed before this version, by their current flag.
- **The 全小单战绩 card (`lib/orders/smallOnlyRecord.ts`, `app/manage/SmallOnlyRecordCard.tsx`).** In 合单校准, after
  拆单累计评估: for all small-only orders and for the pushed ones (triggered with both switches on), the orders, how
  many settled, the hit rate with its 95% band by market, the hits the market expected at the average price (one
  minus it for sells) and the excess. Under 30 decided orders a row reads 「样本不足」. Pushed or not, every small-only
  order counts, shadow runs included; the record stays out of the per-fill and per-order records, `/record` and the
  record line in pushes.
- **Tests.** P15's four checks: with the switch off a small-only order is stored and held, with it on it is sent
  headed 🧩 and ending 「每笔都低于 $10,000」 through the final edit; an over-threshold fill joining edits it to 💰, drops
  the line, leaves `small_only` 0 and keeps it out of `order_outcomes`; settled small-only orders get their result
  (buy, sell, push, open, disputed, an upstream failure, the market budget, the one-time seed) and the card gives the
  sample and hit rate or 「样本不足」; the switch defaults to off and its dialog quotes criterion 3.
- Rollback: the switch off returns small-only orders to held from the next round. Reverting the code needs no
  migration; `order_outcomes` and the config key are then ignored.

### 2026-12-03 — Delayed outlets send final orders only (延迟出口只发定稿)

Item P14 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S16). No new tables or
config keys; one new `discord_state` key (`order_delayed_since`) and one new `order_quotes` kind (`delayed`). It changes
what Discord routes with a delay and the X broadcast send while order pushes are on. With pushes off both work exactly as
before; no alert row, score or `/record` figure changes.

- **Discord routes with a delay (`lib/discordEvents.ts`, `lib/discordDelivery.ts`, `lib/orders/discord.ts`).** Such a
  route now gets one card per order, after it closes, due at the later of the trigger time plus the delay and the
  close. The chain's opening order (the root, or for a held small-only chain the first order with an anchor fill) gets
  the opening card; a later buy order gets a card only when it had an add event, in the add style with the chain total
  (「加码 +$152.6K · 累计 $211.1K」, the plus counted from the chain's previous card, which a route with a minimum may not have
  had); sells and the 9,000-dollar middle order of case C get none. The route's minimum is compared with the chain total on the card. A card shows the order as it closed (the
  chain through that order), with the price block: 「成交于 N 前」 and, when the last fill is more than 60 seconds old, the
  price lines from a book read by the Discord loop (one `delayed` row in `order_quotes` per order; with no reads left it
  waits up to 5 minutes, then goes without them). No message id is registered, nothing is edited or sent as a reply. Routes without
  a delay keep the live events (open, edits, replies). Chains opened before the first Discord cycle of this version stay
  on the old path to their end, so deploying sends no burst of old cards and a chain running across the deploy is
  neither repeated nor cut short. Cards are not offered to personal rules or the inbox.
- **X (`lib/xBroadcast.ts`, `lib/xSettled.ts`).** Large and smart alerts recorded while pushes were on are posted per
  chain: once the chain's opening order closes, its alerts make one post with the chain total through it and the
  average price (case A: 「🚨 WHALE: $259K says Knicks @ 57¢」, where per fill it was the $138K fill), and alerts of the
  chain's later orders are skipped. The ledger row sits on the lowest alert id; the others are written `skipped` once
  the post has an outcome. Quota, the same-market dedup and the 30-minute window are unchanged (an order lasts at most
  600 seconds). The settled reply takes its entry price from the same average, so it matches the post.
- **Readings taken.** 「发卡片时的链累计」 is the total the card shows, through its order, so a card never shows an amount under
  the route's minimum; X's 「合计」 is the total through the opening order, the number the post was waiting for. X's minimum
  is compared with that total too, so a chain of fills each under the minimum whose total passes it now gets one post.
- **Tests.** P14's four checks: a 30-minute route gets one card for case A, $259,307, at fire + 30 minutes with the
  price block; a 1-minute route sends after the order closes; case C gets two cards (root, third order's add) and the
  9,000-dollar order none; X posts once each for case A and case C. Also: a $100,000 route takes only case C's add, the
  read budget running out, undelayed routes unchanged, pushes off unchanged on Discord and X, a held small-only chain
  opening at its released order on Discord and X, the as-of chain view, the settled reply's entry price, and two chains
  running across the deploy (acceptance F1: an add decided after it, a held chain released after it).
- Rollback: turning order pushes off returns both outlets to per-fill sends from the next round. Reverting the code
  needs no migration; the `discord_state` key and `delayed` quote rows are then ignored.

### 2026-12-03 — Orders reread the wallet's own fills (合单的点名补读)

Item P13 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S15). One new table
(`order_rereads`) and one new config key (`rereadSet`, beside `rereadOnFire`, which `order_engine` has stored since P8).
The switch `rereadOnFire` is on by default: the pull request's canary pass confirmed the time window and the maker
parameter (below). An order's total can now grow by fills under the fetch floor, which moves the order totals on the
合单引擎 card and in order pushes; no alert row, score or published figure outside the order engine changes. Switched
off, the engine sends no extra request and nothing changes.

- **What it reads (`lib/polymarket.ts`, `lib/orders/reread.ts`).** The trade feed gives taker fills at or above the
  fetch floor only, so an order's total missed the wallet's smaller fills around it. Each new order (not the sells on
  a buy chain) is read again by wallet: `getWalletTrades` asks `/v2/trades` for the wallet's fills on that market and
  side from the order's first fill to its last fill plus one merge gap, once with `taker_only=false` and once with the
  default, taker fills only. Rows carry no maker or taker flag, so a row in the first answer and not in the second is
  the wallet's own maker fill. At most two rereads an order: when it is written (`fire`) and when it is due to close
  (`close`).
- **What it writes (`lib/orders/store.ts`).** Taker fills under the fetch floor, in the window and inside the alert
  price band, join the order (`order_fills.source = 'reread'`): the order and chain totals, fill count, average and
  price range grow; the first and last fill times, the anchors and the alert ledger do not change. Fills at or above
  the floor are the feed's and are skipped, so the feed's own copy, when it comes, still moves the last fill time.
  Maker fills are stored and not counted (`counted = 0`); an answer cut short by the page budget (two pages of 500)
  writes none. A fill already stored, by the feed or by the other reread, is skipped by its dedup key.
- **When (`lib/orders/engine.ts`).** Rereads run in the background: started at the end of a round and written at the
  start of a later one, so a round never waits on them. At most 6 start in a round and at most 6 are in flight; the
  rest wait, close rereads first. An order due to close waits for its close reread (or its failure, or 45 seconds) and
  closes in the round after, so the final total has the small fills; a close by the push switch or by a close-out does
  not wait, and a restart close keeps its reason. A chain that gained fills is judged for an add again, like a chain
  with new feed fills. A failed or timed-out reread is recorded and changes nothing. Switching it off drops the queue,
  and an answer still in flight is not written (`dropped`). Two processes on one database claim each reread once
  (`order_rereads` primary key), and a close waits for the other process's reread while it runs. The worker's
  `[orders] round:` line counts the rereads started and done, and what they added.
- **Messages (`lib/orders/format.ts`, `lib/orders/view.ts`, `lib/discordMessages.ts`).** An order with maker fills shows
  「另有挂单成交 $1,840，未计入」 in the context block, before 「已卖出」 (on Discord 「$1.8K」); a one-fill root that gains the
  line is edited like a multi-fill one. Under $1, no line.
- **Shadow readings (`lib/orders/shadow.ts`).** The notice coverage replays counted fills only, so maker fills never
  move it; reread fills do (they change the total, and so when a notice fires). The capture lag counts feed fills
  only: a reread's catch time is when it read, not the feed's delay.
- **The switch (`lib/orders/config.ts`, `/api/admin/order-engine`).** `rereadOnFire` is set through the admin API
  (`{"rereadOnFire": false}`), which also stores `rereadSet: true`. A saved config holds every key at the default of
  the moment it was saved, so without `rereadSet` the stored `rereadOnFire` is ignored and the code's default applies:
  a row saved before P13 does not pin the old default.
- **Probe first.** A canary probe that runs only on pull requests (`data-wallet-trades-reread`, switched on by
  `CANARY_REREAD_PASS=1` in the workflow) takes up to five wallets from the large-trade feed and checks that a reread
  stays inside its window and wallet, returns the feed's fill with the same dedup key, keeps the taker answer inside
  the other one, loses the fill once the window moves past it, and that `taker_only=false` adds maker fills for at
  least one wallet (over the last 24 hours when the order's own window has none). It then matches those maker rows by
  transaction against the market's taker feed (`makerSideAgreement`): on the same token the taker's side must be the
  opposite, on the complementary token (a mint or a merge) the same, so a maker row's `side` is the wallet's own. It
  passed twice on this item's pull request (five wallets each time; maker rows for one wallet, then for three; 13 maker
  rows matched to their takers, all on the wallet's own side; a reread took about 0.4 seconds), so the switch is on
  by default.
- **Tests.** P13's five checks: case B gains its three small fills ($76,898 → $77,321) with its times unchanged and no
  alert rows; case A stores 17 maker fills ($1,840) uncounted and shows the line; answers that repeat rows add nothing
  twice; at most two rereads an order and six a round, and none with the switch off (orders identical to a run
  without rereads). Also: eight orders due to close in one round (six closed after their rereads, then two), a
  timeout at 45 seconds with the late answer ignored, the switch turned off while a close waits, a restart close, a
  failed reread, another process's reread still running, the maker line on Telegram and Discord, the shadow
  readings with reread and maker rows, and the probe's side check.
- Rollback: `{"rereadOnFire": false}` through the admin API: from the next round no reread starts, the queue is dropped
  and an answer in flight is not written. Orders already grown keep their reread fills, marked `source = 'reread'`.
  Nothing to migrate.

### 2026-12-03 — An off-list wallet's record and the market-maker line (合单推送和大额提醒：名单外钱包的质量行)

Item P12 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S14). No new tables or
config keys. The two lines come from `wallet_stats`, the cache the wallet pages already fill; no score, alert row or
published number changes.

- **Two lines (`lib/alert.ts`).** The credentials block ends with two more lines, after the 🆕 line. A wallet that is not
  on the smart-money list gets its settled record, 「钱包战绩 · 胜率 64%（36 场）· 盈 $32.7K」: win rate and count from the same
  `wallet_stats` row (under 5 settled 「胜率样本不足（3 场）」, a truncated record 「已结算 1,000+ 场」 with no win rate), and the net
  P/L to one decimal (「亏 $5.1K」 on a loss). A wallet on the list gets no such line, its tag already carries the win rate
  and P/L. A wallet that has traded at least 1,000 markets gets 「做过 1,240 个市场，疑似做市」, on the list or not; a market
  maker's record line has no win rate. No row, or nothing to show, means no line: never 「未知」.
- **Per-fill large alerts (`lib/alertEngine.ts`).** The Telegram large alert shows both lines when the wallet has a
  `wallet_stats` row, whatever its age, read from the table only. This is the one change while order pushes stay off: an
  off-list wallet with a cached record, or a market maker, gets the lines on its large alert. The per-fill path never
  looks a wallet up.
- **Order pushes (`lib/orders/walletLookups.ts`, `lib/orders/delivery.ts`).** The root message reads the same row. When
  an opening goes out for an off-list wallet with no row from the last 24 hours, the wallet is looked up in the
  background with `getWalletStats` (the result is written to `wallet_stats`, which the next 24 hours reuse): one wallet
  at a time, the next one started as soon as the last is back (delivery looks at the queue before every Telegram call
  and at the end of each round), at most 20 started per 5 minutes, and one queued for 30 minutes is dropped until the
  wallet's next opening. A wallet whose opening went out without the line goes before one that is only being refreshed.
  A lookup not back in 2 minutes gives up its place. Once found, every chain whose opening went out without the line
  moves up one version, so an order still in progress shows the line at its next edit and at its close. An order already
  closed, or a root that never changes (one fill, nothing sold), gets one silent edit, which shares the 5 closing edits
  a round and, like a closing edit, reads the book first when the last fill is more than 60 seconds old (no
  `order_quotes` row). A row that lands between the opening's render and its send (a wallet page, or the wallet's
  previous lookup) is used at once, without a lookup. A row older than 24 hours is shown on the opening and refreshed in
  the background; that refresh edits no message, unless the old row gave no record line (a market maker whose P/L was
  unknown). A lookup that fails, comes back empty or throws changes nothing and is not retried. The delivery log line
  counts the lookups started and the silent edits.
- **Tests.** P12's five checks: a cached record on the opening, no row (the opening without it, the lookup after the
  send, then the next edit of an order in progress, or one silent edit of a closed order or of a one-fill root), the
  budget (one at a time, 20 per 5 minutes, dropped after 30 minutes), the list wallet without the line and the
  1,240-market wallet with the market-maker line, and a failed lookup (the push unchanged, no 「未知」). Also: the silent
  edit waits a round when the closing edits used the budget, a late one-fill opening keeps its price lines and loses
  「成交于」 on that edit, a row written while the opening was being sent still reaches the message, a refresh of a row older
  than 24 hours edits nothing, one whose old row gave no record line adds it with one silent edit, the 5-minute window
  counts from the moment a lookup starts (not the round's own time), a busy round keeps starting lookups while its sends
  wait on the rate limit (not one at its end), a wallet waiting for the line goes before a refresh, and switching pushes
  off drops the queue and the pending silent edits.
- Rollback: switch pushes off for the lookups and the silent edits (from the next round nothing new starts, the queue
  and the pending silent edits are dropped, and a lookup in flight changes no message); the lines on large alerts go
  with a revert of this change. Nothing to migrate: the rows written to `wallet_stats` are the same as a wallet page
  writes.

### 2026-12-03 — Order pushes show the price now (合单推送：现价、追价成本和「已跑远」)

Item P11 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S13). One new table
(`order_quotes`); no new config keys (it uses `quoteAfterSec`, 60 seconds, and `staleRetention`, 0.5, stored in
`order_engine` since P8). Pushes stay off by default; while they stay off the engine reads no order book, and no push,
alert row, score or published number changes.

- **When it reads (`lib/orders/quotes.ts`, `lib/orders/delivery.ts`).** One test decides: a send or edit more than
  `quoteAfterSec` after the chain's last fill carries a price block, since the fill price is no longer today's price. An
  opening sent within 60 seconds has no price lines; its book is read after the send, in the background, from the
  round's leftover budget (the next round's when none is left; given up as `expired` after 5 minutes). An opening sent
  later reads the book first; when the book is not back it goes out without price lines. Every read, a background one
  too, waits at most 1.5 seconds, since the alert loop's next fetch waits with it, and its time is the moment it was
  read, not the start of the round. A multi-fill order's closing edit reads before editing; with no reads left it waits
  for the next round, and from 5 minutes after closing it edits without price lines. Add, exit and close-out replies
  read only past 60 seconds and show the lines only when they read. In-progress edits never read; they reuse a reading
  from the last 30 seconds. At most 8 reads a round, a token read once per 30 seconds (a failed read too), and a read
  with a reader waiting goes before a background one. The delivery log line counts the reads.
- **What it shows (`lib/orders/format.ts`).** On a buy, the price is the best ask: 「现价 59¢ · 比其均价贵 2¢ · 回报保留 92%」 over
  「现在跟 $100 → 若中净赚 $69」. Retention is `((1 − price) / price) ÷ ((1 − avg) / avg)`, the share of the whale's return
  per dollar a reader buying now keeps; following $100 walks the asks level by level, net of the taker fee per level
  (「· 未计手续费」 when the market's fee is unknown). Retention under `staleRetention` adds 「· 已跑远」, a marker only: the
  push goes out, the order is stored and counted as before. A cheaper ask reads 「比其均价便宜 2¢」 and the same price at
  the 0.1¢ shown 「与其均价持平」; no asks reads 「现在没有卖单」, a book short of $100 「盘口只够跟 $64」. Sells (a sell chain's adds,
  a buy chain's 撤退 and 清仓) compare the best bid with the sell average in one line, 「现价 41¢ · 比其卖出均价低 3¢」. A
  closed market, or a read that timed out or failed, gets no price lines. Sends keep 「成交于 N 前」 at the top of the block
  and edits leave it out; a reply shows it only with price lines. A one-fill opening reads like the per-fill large
  alert plus these lines (`formatLargeTradeAlert` takes `quoteLines`; the per-fill path never passes them). Discord is
  unchanged; its delayed cards get the block in P14.
- **`order_quotes`.** One row per reading: `kind` (`post` for an opening, `final` for a closing edit, `follow` for a
  reply), `status` (`ok`, `timeout`, `error`, or `pending` and `expired` for a background read), the best ask and bid,
  the average price of following $100, retention and the 已跑远 flag, with nulls for a side nobody quotes and for a
  read that failed, so a later report can tell its coverage and never reads a gap as 0. Every Telegram opening sent
  leaves a `post` row, whether or not the message used it, for the followability statistics of S26. Kept for good:
  a past book cannot be read again. Losing it changes no message already sent and no published number.
- **The book (`lib/orderBook.ts`).** `parseBook` and `fetchBook` read both sides of CLOB `/book`, best level first (asks
  ascending, bids descending, whatever order they arrive in); `fetchAskBook` is unchanged. The upstream canary's
  `clob-book` probe now also reads both sides and reports the raw order of each. One empty side is a note, not a
  warning (a market about to settle often quotes one side only); a best bid at or above the best ask is a warning.
- **Tests.** P11's six checks: every row of the spec's two tables (when to read, what to show), an opening within 60
  seconds (no price lines, one `post` row read after the send), a book not back in 1.5 seconds (sent without price
  lines, the row with null prices), the budget (ten late openings in one round make 8 reads and 2 background reads in
  the next; two wallets on one token make one read), retention under 0.5 (「已跑远」, the order and alert rows stored as
  before), and `fetchAskBook` (same URL, headers and result).
- Rollback: switch pushes off (`POST /api/admin/order-engine` with `{"push":"off"}`, or the button). No opening goes
  out from the next round; the messages already sent still read for their closing edits, and queued background reads
  finish or expire, so reads stop within 5 minutes. Nothing to migrate.

### 2026-12-03 — Order pushes follow up: adds, exits, flips, and the switch on /manage (合单推送：加码、撤退、反手，开关上管理页)

Item P10 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S12). No new tables or
config keys. Pushes stay off by default; while they stay off, no push, alert row, score or published number changes,
and the shadow events now include the follow-ups a live run would send.

- **Follow-ups (`lib/orders/follow.ts`).** After its opening notice a chain notifies readers again for three things
  only, each a reply to its root message, replacing the per-fill rule's 30-minute cooldown. An `add` event when the
  chain's same-side total passes `shouldNotifyAdd` (the per-fill path's add test, P1) against `known_usd`, what
  readers were last told: the chain's first add goes at once, later ones at least `followMinGapSec` (60 seconds) after
  the previous notice, and a held one (`pending_add`) fires when due or when the chain's orders all close, at the
  total of that moment. An `exit` event on a buy chain when the shares sold of the same token reach 50% of the shares
  bought (撤退) or 90% (清仓; a round that jumps past 90% sends only 清仓). 清仓 ends the chain (`closed_out`) and closes its
  open orders, so a later buy by the wallet opens a new chain. Sells on an active buy chain join it as orders with the
  role `exit` and grow `exit_usd` and `exit_shares`, not its buy total; a sell caught while the wallet's buy of that
  token still sits in a candidate session (the same round, or waiting for its anchor) waits for the round's trigger
  step and joins the chain it opens, or else is routed as before in that same round. A `flip` event is the first event of a chain
  opened on the other outcome of a market where the wallet's buy chain is still active (`flip_of` on the order,
  `flip_root_id` and `flip_asset` on the old chain). Each chain is decided in one immediate transaction and
  `known_usd` moves only from the value read, so two engine processes on one database write one event. Shadow and live
  use the same decisions.
- **Telegram replies (`lib/orders/delivery.ts`, `lib/orders/format.ts`).** Adds, exits and flips share the round's 15
  sends with opens, in event order. A follow-up replies to the chain's live root on each target
  (`reply_to_message_id`, only in the chat that root is in; standalone where the target has none) and is registered as
  `role = 'reply'` in `order_messages`, never edited; a flip's root replies to the old chain's root. A follow-up waits
  while its root is unsent or claimed. It is dropped (`folded`) when the root was not sent (failed, or folded into a
  summary), when the root went out after the event was decided (it already shows that total), or when a later exit on
  the chain supersedes it; one older than 30 minutes (by the earlier of the event and its last fill) is given up as
  `failed`. A transient add failure puts the event back, restores `known_usd` and `last_notify_at` and marks the add
  pending, so the next round decides again: in live mode an unsent add is redecided against what readers knew before
  it and refreshed in place (amount, payload, time), and readers get one message with the latest total. A transient
  exit failure is retried; a permanent failure is recorded. Copy: 「🐳 🟢加码 +$152,640 · 累计 $211,140」 over 「第 3 次出手 ·
  距首次提醒 26 分钟」 and the return line; 「🔴撤退 · 已卖出 $34,200，约占买入份额的 57%」 with the sell and buy average prices, 「🔴清仓 …」 from
  90%; 「💰 🟢反手买入 $40,000 · No @ 40¢」 with 「此前买入 Yes $50,000」. A buy chain's root gains an 「已卖出 N%」 line once it has
  sold (an edit), an order of one fill too: it keeps the per-fill alert's text and adds the line at the end of the
  context block, where a longer order has it (`isStaticRoot`: only a one-fill root with no sells is never edited).
- **Discord (`lib/orders/discord.ts`, `lib/discordDelivery.ts`, `lib/discordMessages.ts`).** Channel routes take the
  live `add`, `exit` and `flip` events too (key `order:<root>:<kind>:<seq>`, the route minimum against the chain total
  when the event happened). Per channel: a flip replies to the old chain's root in that channel; an add or exit with
  no root in that channel (the opening was under the route's minimum) goes out as a full card of the chain and becomes
  its root, edited from then on; otherwise it is a reply (`message_reference`) with the snapshot of its moment, never
  edited (「🐳 **加码 +$111.4K · 累计 $259.3K**」). A follow-up whose channel root went out after it, or that a later exit
  supersedes, is `cancelled` with the reason in `last_error`; so is one whose channel root is still queued (an opening
  and a follow-up decided in the same round), since that root renders the chain as it stands when it goes out.
- **The switch on `/manage`.** The 合单引擎 card (管线 → Telegram) has a 合单推送 button, apart from 保存设置. It asks first:
  switching on, the confirmation gives gate A's first criterion (the merge gap by count and by dollars, with its
  verdict, and why there is none yet) and second (the shadow notice coverage, the days it reads, its verdict), and
  says so when the two have not both passed; switching off, it says per-fill pushes come back and the chains being
  followed end. It posts only `push`, leaving unsaved form edits alone. `/api/admin/order-engine` returns `gate1` for
  the confirmation. The card's title and note follow the state (关着, 影子运行, 合单推送开着), and a new row counts the last 24
  hours (`readOrderPushStats`): Telegram opens sent, folded, failed, waiting and held as all-small; replies sent,
  superseded, failed and waiting; messages edited; Discord order jobs sent, cancelled, failed and queued, or 没开 with
  no channel.
- **Coverage.** The shadow notice coverage leaves a buy chain's sells out of the replay and counts one as covered when
  it was caught no later than the chain's last exit event (the 撤退 or 清仓 reply told readers of every sell so far); the
  已卖出 line on the root is an edit and notifies nobody. A flip chain's opening counts as an open. Over the 12-03
  fixture the notices cover 95.8% of the ledger, shadow or live with delivery, as in P4's replay.
- **Tests.** P10's eight checks: case C (one 加码 reply at 26 minutes, 第 3 次出手), case A at 4-second rounds (one add to
  $259,307, nothing more), three crossings in 60 seconds (two follow-ups, the second at the total then), 57% then 91%
  sold (撤退, 清仓, chain over, a new opening), a flip (reply under the old root, chains linked), the switch both ways
  (`lib/orders/alertRound.test.ts`: per-fill pushes stop and resume, the cooldown reads the ledger, every fill
  recorded), a transient reply failure (one reply), and the whole fixture at 95.8%.
- Rollback: `POST /api/admin/order-engine` with `{"push":"off"}`, or the button. Per-fill pushes resume in the next
  round and live chains end with the reason `switch`; nothing to migrate.

### 2026-12-03 — Order pushes: send once, then edit in place (合单推送：先发后改)

Item P9 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S11). One new table and
three new config keys. Off by default; while it stays off, no push, alert row, score or published number changes.

- **The switch.** `push` in `order_engine` (`config`) is `off` by default and, for now, set only through
  `POST /api/admin/order-engine`; the `/manage` switch with its confirmation comes with P10. Order pushes are live
  while the engine is on and `push` is `on`. In the first round after that flips, the active chains of the other mode
  end and their open orders close (reason `switch`), so later fills open chains in the new mode (`shadow` or
  `live`) and the two rules never each push half. The times it was live are kept in `order_push_periods`
  (`config`), and the 合单引擎 card says since when. Before each per-fill round, `order_push_alert_ids` (`config`)
  notes whether that round pushes, as a range of `alerts` ids, so Discord splits exactly where Telegram does.
- **Telegram (`lib/orders/delivery.ts`, `lib/orders/format.ts`).** While live, the per-fill rule gets no push
  function: it still records every alert, so its cooldown and the ledger carry on, but it sends nothing. After the
  engine's step, each round sends the new `open` events of live chains to every target subscribed to large alerts
  (`makeOrderSender` in `lib/tgTargets.ts`: failures isolated per target as in `makeKindSender`, all failing throws),
  records each message id in `order_messages`, and edits the message in place as fills join the chain
  (`editMessageText`; edits notify nobody). An order of one fill reads exactly like the per-fill large alert and is
  never edited; a longer one shows its total, average price, fills, duration and 进行中, and 已收单 after its
  `final` event. The 「成交于 … 前」 line is on the send only. Only targets that take large alerts now (subscribed,
  not paused, not deleted) are sent to or edited; with none, the round does nothing and the events wait (opens
  still go out within their 30 minutes once a target is back), and a resumed target's message catches up with the
  chain while it is followed.
- **One limiter, three budgets.** Sends and edits share one limiter: at least 3.2 seconds between any two Telegram
  calls, across rounds too (a fan-out to several targets is one action, as for per-fill pushes). Each round sends at
  most 15 opens, marking the rest `folded` in one 「📦 本轮另有 N 张合单」 summary; then makes at most 5 closing edits
  (the rest wait for the next round, given up 30 minutes after the close); then at most 5 in-progress edits, the
  same message at most every `editMinGapSec` (10 seconds), not carried over.
- **Failures.** An open is claimed before it is sent. A transient failure puts the claim back and ends the round's
  sends, so the next round sends it again and only one goes out; a permanent one marks the event `failed` and keeps
  the order. 「message is not modified」 counts as done; a message that is gone or can no longer be edited is marked
  `dead` and left alone. An open whose chain's last fill is more than 30 minutes old is given up as `failed` (the
  per-fill path never backfills further either). With all-small pushes off, an all-small root waits as `held` and
  goes out as the opening message when a recorded fill joins its chain.
- **Discord (`lib/orders/discord.ts`).** `listDiscordEvents` no longer emits the per-fill large and smart rows
  recorded in rounds that did not push them (ids in `order_push_alert_ids`), not by fill time: fills arrive 3 to 9
  seconds late, so a flip would otherwise lose a Discord alert or send it twice. It lists the live `open` events
  instead (kind `large`, key `order:<root>:open:0`, a route's minimum compared with the chain total when the event
  happened). Events queued before keep going out as they were. The copy follows the Discord large alert: an order
  of one fill reads exactly like it; more fills put the total and average price on the first line (K/M amounts),
  add a state line under the market title, and use 🧩 and 「拆单买入」 when every fill is small; no return line,
  wallet record or 「成交于」, as the Discord large alert has none. Content is rendered at delivery from the chain as
  it stands, from the database and caches only, and the message id goes into `order_messages`. The delivery loop then edits the messages of chains
  that changed in the last 30 minutes (at most 5 a cycle; 404 and 403 mark the row `dead`, 429 waits as deliveries
  do). Delayed routes are never edited: they keep the numbers they were delivered with. `sendDiscordMessage` can
  send a reply (`message_reference`, `fail_if_not_exists: false`) for P10's follow-ups.
- **Retention.** `order_messages` keeps 30 days, pruned once a UTC day in the alert loop's prune slot.
- Rollback: `POST /api/admin/order-engine` with `{"push":"off"}`. Per-fill pushes resume in the next round and live
  chains end with the reason `switch`; opens already written still go out within their 30 minutes, and the closing
  edits run as usual.

### 2026-12-03 — The order engine, running in shadow (合单引擎影子运行)

Item P8 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S10). Five new tables,
three new config keys and one more heartbeat; no push, alert row, score or published number changes.

- **Merging fills into orders (`lib/orders/engine.ts`, `lib/orders/store.ts`).** The engine rides the 4-second alert
  loop, and each round fetches once: the same fills go to the per-fill rule and to the engine
  (`lib/orders/alertRound.ts`). Fills of one wallet, outcome token and side merge in memory when each is at most 120
  seconds after the previous one (`gapSec`) and at most 600 seconds after the first (`maxSpanSec`); fills in the same
  second always merge. A fill can enter when its side and price fit the alert conditions (above 95¢ never, as for
  alerts) and it is worth at least the lower of $2,000 and the alert threshold. A session becomes an order, and only
  then is written, when it holds a fill the per-fill rule recorded in `alerts` (the rule reports each one through a
  new `onMatched` callback where it records the row), or when no fill reaches the threshold alone but the total does
  and the wallet and market conditions pass the same checks as for alerts (smart money only, wallet age, hours to
  the end; an answer that is not in yet waits a round). Fills before the engine started count toward totals but
  never trigger. The first order of a key opens a follow chain for 24 hours (`trackHours`): later fills of that key
  are written as they arrive, as more orders on the same chain. An order closes in the first round at least 15
  seconds past its gap after the last fill, or past its span after the first, and writes a `final` event; sessions
  that never triggered are dropped. This version writes only `open` and `final` events; adds, exits and flips come
  with P10.
- **Fetch floor.** While the engine is on, the alert loop fetches fills down to the lower of its floor and `floorUsd`
  ($2,000); the per-fill rule still filters at its threshold in memory, so alerts and pushes are as before. With the
  engine off the floor is the old `min(minUsd, $10,000)` and the engine reads and writes nothing.
- **Kept apart.** When the per-fill rule throws after the fetch, the engine still finishes its round with the fills,
  and the `alert` heartbeat behaves as before (none for that round). An engine error is only logged. The new `orders`
  heartbeat (stale after 5 minutes) beats on every completed round, rounds with the engine switched off included, so
  a missing beat is a real fault.
- **Restarts and two processes on one database.** Every write is one immediate transaction: an order is taken over
  when an open order of the key fits the fills, `open_key` is unique as a second guard, fills go in with
  `INSERT OR IGNORE` and totals grow only by the rows inserted, and closing checks the stored times again. On start
  the engine loads open orders and active chains, and an order already past its time closes in the first round with
  the reason `restart`. The startup fetch reaches `maxSpanSec` further back so the sessions lost with memory refill;
  those fills count toward totals only, and they never join an active chain (the previous process saw them and
  they triggered nothing then).
- **Shadow readings (`lib/orders/shadow.ts`).** Notice coverage replays each chain under the order rules: the opening
  notice in the round the root order triggered, then another notice whenever `shouldNotifyAdd` holds (the first at
  once, later ones at least 60 seconds apart, a held one at its time or when its order closes), all timed by the round
  each fill was caught. The numerator is the dollars of fills the per-fill rule recorded that some notice included;
  the denominator is the large and smart rows of `alerts` in the same period, so the two are the same fills and the
  reading never exceeds 100%. An all-small root while all-small pushes are off is not a notice; such a chain speaks
  first when a recorded fill joins it. On the full December 3 fixture the engine gives 23 opening notices and 95.8%,
  the same as the P4 ledger replay. The period starts when the engine was switched on (`order_engine_since` in
  `config`; switching it off and on starts again).
- **`/manage`.** 管线 → Telegram has a 合单引擎 card below the alert conditions (`/api/admin/order-engine`, admin
  only, zero upstream): the switch, gap, maximum span and fetch floor (saved to `order_engine` in `config`, journaled
  in `config_history`, read by the next round), and the readings: active chains, open orders, today's orders, and for
  each of the last 8 UTC days the orders, new chains, all-small orders, large alerts, notice coverage and fetch lag.
  Gate A's second criterion reads the 7 full days before today and passes at 90%; 合单校准 → 成交间隔 now shows it
  too. The health tab has a 合单 · 抓取延迟 card for the last 24 hours (fill time to the round that caught it; the
  close waits only 15 seconds past the gap). Fills that happened before the engine started polling (the startup
  look-back, a restart's catch-up) carry no catch time and stay out of the lag: they would measure the downtime.
- **Retention.** `order_fills` keeps 90 days, pruned once a UTC day in the alert loop's prune slot; orders, chains,
  events and trigger snapshots are kept.
- Rollback: switch the engine off on `/manage`; the fetch floor goes back and the tables stay, unused.

### 2026-12-03 — Order calibration: did split-buy alerts beat the market (「合单校准」「拆单累计评估」)

Item P7 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S9). Four new columns on
`accum_alerts`; no push, score, accumulation rule or published number changes.

- **Settlement for split-buy tier crossings (`resolved`, `resolution_price`, `won`, `checked_at` on `accum_alerts`,
  `lib/accumOutcomes.ts`).** The outcome backfill loop runs one more step each round, with its own try/catch. It
  settles the way large alerts are settled: from the cached gamma market metadata (`getMarketMeta`: closed markets are
  cached for good, open ones for an hour), and once a market is closed and not under a UMA dispute it writes that
  outcome's settlement price and the win or loss against the wallet's average buy price (`settleWon`; a ruling near
  50¢ is a push and leaves `won` NULL). Every row since the feature went live is filled, not only new ones, so the
  backlog clears a few rounds after deploy. Budget: at most 200 markets a round, rows never checked first, then those
  checked longest ago; an unsettled market is checked again after an hour. Uncached markets are looked up 20 at a time
  (an open sweep, then a closed sweep for the rest), so a round makes at most 20 lookups every 10 minutes; a lookup
  that hits errors is retried and falls back to the legacy route under the shared gamma client (at most 8 requests),
  so the worst round is 160 requests, still far under gamma's 300 per 10 seconds on `/markets`; cached markets cost
  nothing. `getMarketMeta` turns upstream errors into missing markets rather than throwing, so the step reads through
  `accumMetaReader`: a round whose lookups bring back none of the markets they asked for (gamma down) writes nothing
  and the next round asks again; a market that does not come back while others do is stamped like an open one and
  waits the hour, so a market gamma does not know cannot take a slot every round.
- **The 「拆单累计评估」 card in 合单校准 (`/api/admin/accum-eval`, admin only, zero upstream).** For every split-buy tier
  crossing on record, grouped by rule version and tier ($25K, $50K, $100K, $250K, then all tiers): the alerts and
  their markets, how many settled (and how many the loop has not checked yet), the hit rate with a 95% interval
  clustered by market, the hits the market expected at the alert-time price (the sum of each alert's price when it was
  recorded, the last fill of that outcome in the round's window), the excess in alerts and percentage points with how
  many standard deviations it is (alerts on one outcome of one market share a settlement, so they count as one draw:
  √Σ k²·p̄(1−p̄)), and the average return per dollar bought at the wallet's average price and at the alert-time price.
  Under 30 decided alerts a group reads 「样本不足」 and carries no hit rate, expectation, excess or return. The card ends
  with one sentence on the current rule version: whether there is an excess beyond 2 standard deviations, whether the
  sample is enough to say, and what that means for the stage-4 position layer under the plan (merged into split-buy
  alerts only with an excess, otherwise display only). The rules behind the numbers fold under the card.
- No switch: rollback is a revert (the columns stay behind, unused).

### 2026-12-03 — Order calibration: how much is left when following late (「合单校准」「可跟性」)

Item P6 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S8). Three new columns on
`alert_outcomes` and one new config key; no push, score or published number changes.

- **Probe first.** A canary probe that runs only on pull requests (`clob-prices-history-1m`, switched on by
  `CANARY_PRICE_1M_PASS` in the workflow) reads one hour of CLOB `prices-history` at one-minute and ten-minute fidelity
  on the market with the most trading history, 0, 1, 3, 7, 14, 30, 60 and 90 days back. On this pull request it found
  one-minute points at every age (60 an hour, a median step of 59 to 61 seconds), so one-minute history reaches back
  at least 90 days. The daily canary run does not change.
- **Prices 1, 5 and 15 minutes after the fill (`price_1m`, `price_5m`, `price_15m`).** The outcome lookup fills them
  (the backfill loop, or the alerts page when it gets there first) for buy alerts of the large and smart kinds created
  after the columns were added (`outcome_minute_since` in `config`, written once by the migration); older rows stay
  empty and nothing is filled backwards. One request at one-minute fidelity covers the three, once the 15-minute mark
  is 5 minutes past: each mark takes the last point at or before it and at most 2 minutes old, and all three stay
  empty when that stretch is not at one-minute grain, so a coarser candle never stands in and a missing price is never
  written as 0. A missing mark is retried every 6 hours until 7 days after the fill. That is one more request per such
  alert, from either lookup (each runs at most 4 at a time), far under CLOB's 1,000 requests per 10 seconds on
  `/prices-history`.
- **The 「可跟性」 card in 合单校准 (`/api/admin/order-follow`, admin only, zero upstream).** For the buy alerts of the
  large and smart kinds in the last 30 days, it buys at the whale's fill price and at the prices 1, 5, 10 and 15
  minutes, 1 hour and 24 hours later, and gives per delay: the alerts with a price, the hit rate against the settlement
  (the same rule as the per-fill record), the average return per dollar (settlement over entry, less one, before fees),
  the same alerts bought at the whale's price beside them and the difference (what following late costs), the median
  return retention, and how retention spreads over four groups (90% and up, 70 to 90, 50 to 70, under 50, the last
  being what the order push will flag as 已跑远) with each group's hit rate and return. Under 30 decided alerts a delay
  or group reads 「样本不足」 and the report carries no hit rate or return for it. An alert whose market had stopped
  trading by that moment is left out of that delay and counted beside it (「另有 N 条已收盘」): 5- and 15-minute up/down
  markets close at the window in their slug, other markets at the cached gamma `endDate`, except sports, whose
  `endDate` is the start. Sports close times are therefore unknown, so the 1-hour and 24-hour prices are mostly from
  after the game and stay in the table as reference; the headline sentence stops at 15 minutes. The rules behind the
  numbers fold under the card.
- No switch: rollback is a revert (the columns and the config key stay behind, unused).

### 2026-12-03 — Order calibration: the 7-day gap measurement (「合单校准」「成交间隔」)

Item P5 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S7). One new table of
daily counts and one new config key; no push, score or published number changes.

- **Daily counts from the consensus window (`lib/orders/gapStats.ts`).** The consensus loop's 6-hour, $2,000-floor
  window gets one more consumer, with its own try/catch and no extra request. Fills that could enter an order (side
  and price band as in the alert conditions) are keyed by wallet, outcome token and side. Each round takes the fills
  from where the last round stopped (`order_gap_through` in `config`) to 10 minutes before the window was fetched, so
  every fill counts once, and records per UTC day how far each fill sits from the previous fill of its key (`gap`: 15
  buckets from the same second to over an hour, plus no earlier fill in the window) and the orders that gaps of 60,
  90, 120 and 180 seconds cut (`sess60` to `sess180`), each counted once, in the round its close falls in: all orders,
  those whose total reaches the alert threshold, of those how many hold a fill that reaches it alone and how many are
  all small fills, and the alertable fills inside them. A fill is counted only with 13 minutes of window before it
  (the 600-second span plus the largest candidate). A round whose window lost one side writes nothing and leaves the
  marker where it was, so the next round's window counts that stretch; a stretch no window can cover, because the
  window was truncated or the engine (or the lost side) stayed out longer than the window reaches back, is recorded as
  a gap (`cover`), never as zero. Each round claims its stretch by comparing and setting the marker in one immediate
  transaction, so the embedded engine and a standalone worker on one database never count a stretch twice. Counts
  only, no fills stored, kept 400 days in `order_gap_stats` (registered in the storage ledger). The spec's 181 to 300
  and 301 to 600 second buckets are each split in two, so the share between g and 2g is exact at 120 and 180 seconds.
- **The 「成交间隔」 card in 合单校准 (`/api/admin/order-gaps`, admin only).** It reads the 7 UTC days before today once each is
  fully recorded (processed plus gap at least a day less 30 minutes), and until then the days it has, saying so. Gate
  A criterion 1: the smallest candidate g for which fills more than g and at most 2g after the previous one are under
  5%, by count and by dollars, taking the larger. Criterion 3: all-small orders over orders holding an above-threshold
  fill at that g (120 seconds when criterion 1 has no result), passing at 30% or less. Criterion 2 waits for the order
  engine. With under 7 full days, or gaps over 10% of the time, criteria 1 and 3 read 「数据不足」. The card also lists the
  days with gaps, the share of fills within each candidate gap, the order counts per candidate, the whole spread and
  the rules behind the numbers; an empty table shows 「还没有数据」, not zeros.
- No switch: rollback is a revert (the table and the config key stay behind, unused).

### 2026-12-03 — Order calibration: the ledger replayed as orders (「合单校准」「账本回放」)

Item P4 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S6). A read-only report:
no table, push or published number changes.

- **Merging fills into orders (`lib/orders/sessionize.ts`).** `sessionize(fills, { gapSec, maxSpanSec })` groups fills
  by wallet, outcome token and side, sorts them by time, and keeps a fill in the current order while it is at most
  `gapSec` after the previous fill and at most `maxSpanSec` after the first; fills in the same second are always in
  the same order. The ledger replay, the gap measurement and the order engine share this one function.
- **Ledger replay (`lib/orders/replay.ts`, `GET /api/admin/order-replay`, admin only).** Reads the large and smart
  rows of `alerts` from the last 30 days with their backfilled settlement results, never calls upstream, and merges
  them at gaps of 30, 60, 120 and 300 seconds (600 seconds at most per order). For each gap: the order count, how many
  orders hold more than one fill, how fill counts and durations spread, and the hit rate counted per order. The
  current rules are replayed once, as per-fill pushes were written before P1 (a 30-minute cooldown per wallet and
  market, each push carrying only its own fill; no same-cycle totals or in-cooldown adds, so their coverage is a floor
  for what goes out today), as is the hit rate counted per fill. The order rules send one opening notice per wallet,
  token and side and then a 「加码」 whenever `shouldNotifyAdd` says so, the first at once and later ones at least 60
  seconds apart; coverage is the share of the ledger's dollars the notices spelled out. On the 12-03 sample (fixture
  in `lib/orders/fixtures/`, wallets and transaction hashes replaced) the 35 alertable fills make 28 orders at 30
  seconds and 25 at 60, 120 and 300; the order rules send 23 openings and 5 adds covering 95.8%, the current rules 23
  pushes covering 61.3%. Sixty thousand ledger rows replay in about 0.6 seconds.
- **「合单校准」 on the 阈值重推 tab of `/manage`.** A new group whose first card is 「账本回放」: the current rules and
  each gap side by side, the fill-count and duration spreads, and the rules behind the numbers. An empty ledger shows
  「还没有数据」, not zeros, and a hit rate under 30 decided samples shows 「样本不足」. The card says that the ledger
  only holds fills above the threshold, so orders read fewer, shorter and smaller than they are; the 7-day gap
  measurement (P5) gives the full picture.
- No switch: rollback is a revert.

### 2026-12-03 — Smart-money tags show their sample size; new wallets are labelled (「胜率68%（41 场）」「🆕 新钱包」)

Item P3 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S4 and S5). Push copy only:
the `alerts` ledger, its payloads and every published number are unchanged.

- **Win rate with its sample (S4).** When a pushed smart wallet has a `wallet_stats` row, the 🏆 tag takes both the win
  rate and the settled count from that one row: 「胜率68%（41 场）」 from 5 settled markets up, 「胜率样本不足（3 场）」 below,
  and 「已结算 1,000+ 场」 (the count read, plus "+") when the record was truncated and has no win rate. Without a row, or
  when the row is a market maker's, the tag reads as before. The push path only reads the table; it never calls
  upstream for this.
- **「🆕 新钱包 · 首笔成交 3 天前」 (S5).** A wallet whose first trade is at most 30 days old gets this line after the
  smart tag and the 📐 record. When the alert's age condition already looked the wallet up, that answer is reused;
  otherwise only wallets that actually push are looked up, once per cycle, and a push waits at most 1.5 seconds for
  the answer (the lookup starts before the gap between pushes). A failed, late or empty lookup leaves the line out.
- After a full-width bracket the dot separator drops its leading space, as the spec writes it: 「（41 场）· 盈$1.2M」,
  and the return line from P2 now ends 「（+75%）· 未计手续费」.
- No switch: rollback is a revert.

### 2026-12-03 — Large-trade pushes spell out the payoff and say when a fill is old (「若中净赚」「成交于 N 前」)

Item P2 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S3). Push copy only: the
`alerts` ledger, its payloads and every published number are unchanged.

- **Return line on buys.** Under the market title a buy push now reads 「投入 $147,933 → 若中净赚 $111,598（+75%）」: the
  cost, what the position nets if it wins (shares − cost − taker fees, since a winning share pays $1) and that net over
  the cost. A same-cycle group is priced on its total cost and shares, with each fill's taker fee worked out at its own
  price. Markets without fees count no fee; when a market charges fees but its schedule is unknown, or its metadata
  could not be read, no fee is taken off and the line ends 「 · 未计手续费」. Amounts round to whole dollars; the rate is
  a whole percent, with one decimal under 10% (「+5.3%」 for a buy at 95¢). Sells get no such line: their profit
  depends on a purchase price the push does not know. The conversion is `buyReturn` in `lib/alert.ts`, which the order
  messages and the 「现在跟 $100」 line will reuse.
- **「成交于 3 分钟前」.** When a push goes out more than 60 seconds after the fill (the last fill of a group), a block of
  its own between the credentials and the market context says how long ago it traded. The send moment counts the
  time the cycle spent on upstream calls and the waits between pushes.
- The standalone 「加码」 push from P1 is unchanged.
- No switch: rollback is a revert.

### 2026-12-03 — Large-trade pushes stop understating split orders (「同轮合计」「冷却期内的加码」)

Item P1 of the split-order plan (`docs/plans/2026-12-03-split-order-aggregation-design.md`, S1 and S2). Push copy only:
the `alerts` ledger, its payloads and every published number are unchanged.

- **One push per same-cycle group (S1).** Fills caught in the same poll for the same wallet, outcome token and side
  push as one message: the head carries the total, the average price (total ÷ shares) and the fill count, e.g.
  「🐳 🟢买入 $148,000 · Yes 均价 56.9¢ · 2 笔」, and the 🐳 tier follows the total. 占24h量 uses the total, 赛前/赛中 and the
  tx link use the first fill. Each fill still claims and records its own row; a transient send failure rolls the whole
  group back so it retries as one push. A single fill reads exactly as before.
- **The cooldown note counts only the fills outside the group**: 「⏳ 该钱包本轮在此市场另有 1 笔，冷却 30 分钟内仅入库」.
  The per-cycle push cap counts messages; the folded summary counts fills and names the largest group total.
- **「加码」 inside the cooldown (S2).** When the cooldown holds a group back, the engine replays that wallet's rows on the
  same outcome and side from the last 6 hours (rows in one second as one step) to infer what readers already saw; if
  the group takes the total past the next tier ($25k, $50k, $100k, $250k, $500k, $1M, then every doubling), or doubles
  it by at least $25k, with at least 25% growth either way, it pushes a standalone 「🟢加码 +$15,000 · 近 6 小时累计
  $27,000」 (「🔴继续卖出」 for sells), with the average price over the total and the time since the previous fill. Best
  effort: it takes a slot of the push cap, is dropped when the cap is used up, and a failed send rolls nothing back.
  The tier rule lives in `lib/orders/tiers.ts` (tested) and is the one the order engine will share.
- No switch: rollback is a revert.

### 2026-11-14 — P/L waterfall, holdings treemap and category bar on the wallet dossier

Item V30 of the charting plan, the last of the five phases.

- **The P/L breakdown becomes a waterfall** (`Waterfall` in `app/charts/Bars.tsx`, geometry `waterfallRows` in
  `barGeometry.ts`, tested): one row per item, each step starting where the last one ended (green adds, red
  subtracts), the trading subtotal, the rebates-and-rewards subtotal and the all-in P/L as grey bars from zero, with
  the exact amounts at the right. Items without a reading show 「—」 and draw nothing. It replaces the two columns of
  rows; the fee and homepage-basis notes stay.
- **A treemap above the current positions table**: one tile per position, area by current value, colour by unrealized
  P/L % on the holdings map's scale (±50% cap); the largest 40 are drawn and the rest are counted. A tile opens the
  market card.
- **Focus categories become a segmented bar**: the top four categories in series colours, the rest folded into grey
  「其他」, with a legend of names and shares (`app/wallet/[address]/walletCharts.ts`, tested).
- Nothing new is requested: all three draw what the dossier already loads. Display only.

### 2026-11-14 — Tier timeline on /accumulation and daily combo bars on /combos (「过档时间轴」「每天的组合单买入」)

Item V27 of the charting plan.

- **/accumulation gets a bubble timeline above 「引擎推过的过档」**: every tier crossing the engine recorded in the last
  7 days (the table below still lists the latest 50), across by when it was recorded, up by retained cost on a log
  scale whose four grid lines are the four tiers, area by retained cost on a fixed scale ($250K largest). Colour is
  the wallet's standing (whitelist, pool, candidate in series colours 1–3, grey for none). Hover, tap or arrow keys
  read one; a click opens the market card in a new tab. `readAccumTimeline` in `lib/accumAlerts.ts` (tested, at most
  1,000 points, `timelineTruncated` beyond) feeds the new `timeline` field of `/api/accumulation/pushes`.
- **/combos gets 「每天的组合单买入」 under the stat strip**: two bar panes, buys per UTC day and their dollar total,
  from the oldest stored fill (at most the 90 kept days) to today. Same basis as the 24-hour stat cards (buys of
  $1,000 or more), not the filters. The first day and today are partial and drawn lighter. `lib/comboDaily.ts`
  (tested, cached on the combo table head) feeds the new `daily` field of `/api/combos`.
- Both are page endpoints; the API contract, OpenAPI and MCP are unchanged. Display only.

### 2026-11-14 — Divergence bars on /consensus (「质量加权天平」)

Item V26 of the charting plan.

- **Each row of the 分歧 tab gets a divergence bar** in place of the grey balance bar: each side's quality-weighted
  share, the first outcome on the left in series colour 1 and the second on the right in colour 2 (the colour follows
  the outcome, not who leads, like the two-sided bars elsewhere), with a tick at 50% so the distance from an even
  split reads at a glance. Both ends keep the outcome name and weighted amount, the leading side in bold; the tooltip
  adds each side's raw net buy. A legend line under the table explains it. Markets with more than two sides (rare)
  draw a segmented bar without the tick.
- `SplitBar` gains a `mid` option for the tick. Same rows as before: no new request, no change to the API.

### 2026-11-14 — Smart-money exposure by category on /holdings (「聪明钱敞口 · 按品类」)

Item V25 of the charting plan.

- **/holdings gets a stacked-area panel below the position map**: the daily holdings archive (each UTC day's last
  snapshot, market sides held by at least 2 pool wallets, kept 180 days) added up by the market's event category,
  one cell per day. The 4 largest categories on the last day get a series colour each, from the bottom up; other
  categories, markets without one and unknown events fold into a grey 「其他」. A 金额 / 占比 switch fills each day to
  100%; a day without archive is a gap. It does not follow the filters, like the map above it.
- The archive learned each row's event: the new `smart_positions_daily.event_slug` column is written with every
  snapshot and filled once on upgrade from the tables that already map a market to its event (`smart_positions`,
  `smart_position_moves`, `token_map`, `market_daily`; `backfillDailyEventSlugs`). Rows it cannot place stay NULL and
  count as 其他. The reader is `lib/holdingsCatTrend.ts` (tested), cached per archive tip and served as `catTrend` in
  `/api/holdings`. Display only: no signal, alert or record reads it.

### 2026-11-14 — 30-day P/L sparkline on /whales (「30 日走势」)

Item V23 of the charting plan.

- **The pool table on /whales gets a 「30 日走势」 column** after 近 30 天: each wallet's cumulative net P/L over the
  last 30 days, one point a day, green when it ends higher than it starts and red when lower. Each line has its own
  scale (shape only), missing days break the line, and a wallet without a stored curve shows 「—」. Not in the CSV.
- The curve comes from the `/v2/user-pnl` month window the track record already reads (`interval=1m&fidelity=1d`):
  no extra request. It is cached as JSON in the new `wallet_stats.pnl_curve` column (`pnlCurveOf`, at most 40
  points) and laid out by `pnlSparkSlots` in `lib/whalesBoard.ts` (both tested). `getWalletStats` drops the curve
  from what it returns, so no API response grows. Display only: the score, admission and alerts never read it.
  Rows cached before the column draw no line until their next refresh (within a day).

### 2026-11-14 — Category segments and loser bars on /wipeouts (「按品类」「单笔最大的清零」)

Item V20 of the charting plan.

- **「按品类」 gets a segmented bar above its table**: the 4 categories with the most cost wiped out get a segment each
  in the series colours, and the rest, with 「其他」, fold into one grey segment. Widths are shares of the site total,
  so when the market list is truncated the bar does not fill and the remainder stays empty. A legend gives each
  segment's share, and each table row's thin bar now has its segment's colour (grey for the folded ones).
- **「单笔最大的清零」 gets a bar per row** under the cost, scaled to the largest of the 20 (the same grey amount bar
  as the table cells of item V4), so the first ten keep their lengths after 「显示其余」.
- New primitive `SegmentBar` in `app/charts/Bars.tsx`; the segments come from `categorySegments` in
  `app/wipeouts/wipeoutView.ts` (tested). Display only, from the same board: no route, table or upstream change.

### 2026-11-14 — Widest gaps and the gap distribution on /compare (「价差最大的 15 对」「价差分布」)

Item V16 of the charting plan.

- **/compare gets two charts between the figures and the table**, both following the table's filters (gap tier,
  both sides quoted, category, watchlist). On the left, the 15 outcome pairs with the widest gap (absolute value; ties
  by event volume) as a dumbbell: one row per pair, a blue dot for the Polymarket midpoint and an orange one for
  Kalshi's on a fixed 0–100¢ axis, Kalshi − Polymarket on the right, rows with an indicative price marked `*`, and
  the event name opens the market card. On the right, the gap distribution: pairs counted in 1¢ bins of
  Kalshi − Polymarket from −10¢ to +10¢, with everything beyond folded into one bin at each end; hover, tap or the
  arrow keys read one bin. Readings in `app/compare/compareCharts.ts` (tested).
- Display only, from the same board the table reads: no new route, table or upstream call. A gap trend would need a
  new stored table and is not built.

### 2026-11-14 — Order book depth on the market card (「10 盘口深度」)

Item V11 of the charting plan.

- **The market card gets a tenth section, 盘口深度**, between volume history and the embed snippet. Nothing is read
  until the visitor clicks 「读一次盘口」: then one CLOB `/book` for the first outcome (the outcome switch reads the
  other one on demand, and 「再读一次」 reads again). The chart is a depth chart: bids step out to the left and asks
  to the right, each the resting order value (price × shares) added up outward from its best price, with the spread
  shaded grey and the midpoint dashed. View 5¢ or 10¢ either side of the midpoint, or 0–100¢; levels outside the
  window are counted under the chart. Hover, tap or the arrow keys read one level. Settled markets do not show the
  section.
- Page-only route `/api/market/[conditionId]/book?outcome=i` (`lib/marketBook.ts`): 15-second cache per token, rate
  limited like the holders route, best levels first whatever order CLOB sends, nothing stored. Display only: no
  alerts, records or scores read it, and order-wall history is still not built. New primitive
  `app/charts/DepthChart.tsx` with geometry in `depthGeometry.ts` (tested).

### 2026-11-14 — Both sides and concentration on the market card (「两边对比和集中度」)

Item V10 of the charting plan, the first of phase 5.

- **Section 03 持仓透视 gets a block above the cost distribution**, read from the same holders list (no extra upstream
  call). Two split bars compare the two outcomes' top-100 value and shares, in the outcomes' identity colours. Value is
  at each side's own price, so the cheaper side is worth less for the same shares; both sides have the same total
  shares, so the side whose top 100 hold more shares is the side whose shares sit in fewer hands. Holders with no
  price are counted under the bars, not in the value.
- Beside them, one line per side adds shares up by rank: the reading at rank k is the share of that side's listed
  shares held by its top k, and the legend gives the top-10 reading (or says the list is shorter). Hover, tap or the
  arrow keys read a rank. With only one side on the list the comparison is left out and the line takes the row.
  Settled markets are not drawn, as with the cost distribution.
- Display only: `app/market/[conditionId]/holderConcentration.ts` (tested) and `HolderConcentration.tsx`; no route or
  contract change.

### 2026-11-14 — Calibration curve on /calibration (「校准曲线」)

Item V29 of the charting plan.

- **/calibration draws its table as a calibration curve** above it: one dot per odds band, the band's mean implied
  probability across and the realized rate up, a dashed y = x line for perfect calibration, a whisker for the 95%
  interval clustered by market and dot area for the number of observations. A band whose implied mean falls outside
  its interval (the table's 「显著」, same test) gets an amber ring and its name beside the dot, and the bands with a
  significant gap are listed beside the chart (under it on a phone) with their readings. The chart follows the
  page's 总体 / category switch. Hover, tap or the arrow keys read one band.
- Display only: the same `/api/calibration` readings, no change to `lib/calibration.ts` or the contract. The table's
  percent, gap and significance helpers moved to `app/calibration/calibrationView.ts` so table and chart share them.

### 2026-11-14 — Record curve on /record and hit-rate bars on /alerts (「每档累计纸面盈亏」「告警命中率」)

Item V28 of the charting plan.

- **/record opens with a record curve**: one line per published tier, the cumulative paper P&L of its settled
  signals with every signal counted at $100 (paper P&L ÷ position size × $100, so a large position does not drag a
  line), over the last 90 days or all time. The four tiers with the most signals get colours, the rest are grey.
  Click a tier on the left and the bars below show its hit rate per settlement month against the market's own
  expectation at those entry prices (the same `gradeRows` grading as the tier cards). Tiers are drawn separately and
  never summed, as the page's 口径 already says. Data comes from a new page-only route, `/api/record/history`
  (zero upstream, 5-minute cache); the `/api/record` contract is unchanged.
- **/alerts gets hit-rate bars** under the validation strip: the same sample and the same method, split by alert
  type, one grey bar each for 10 minutes, 1 hour and 24 hours with a 95% interval clustered by market, against a
  dashed 50% line. Fewer than 10 markets is drawn faint.
- New chart part `RateBars` (0–100% fixed scale, bar from zero, whisker, benchmark tick, reference line).
- Display only.

### 2026-11-13 — Download, full screen and embed on chart panels

Item V5 of the charting plan.

- **Every chart panel gets small buttons in its title bar**: download the panel as a PNG (at 2×, with a WhaleWatch
  credit, the address and the export time underneath), full screen, and, for the site-wide open interest chart, copy
  its embed code. About twenty panels across the home page, /trades, /oi, /flow, /yield, /calendar, /category,
  /heatmap, /pulse, /whales, /holdings, /wipeouts and the market card's volume history.
- No library: the panel is copied with its computed styles into an SVG `foreignObject` and drawn on a canvas.

### 2026-11-13 — Smart-money position map on /holdings (「聪明钱仓位地图」)

Item V24 of the charting plan, the counterpart of an exchange's liquidation heat map.

- **A grouped treemap at the top of the by-market view**: one tile per side of a market, its area the smart money's
  current value there and its colour the unrealized P&L % (green gains, red losses, capped at ±50%), grouped by
  category. Switch to by wallet for the 12 wallets holding the most, each with its largest positions; a tile opens
  the market card and a wallet heading the dossier.
- It draws the whole latest snapshot, not the page's filters. `/api/holdings` gains `map` (site only). Display only.

### 2026-11-13 — Wallet map on /whales (「钱包分布」)

Item V22 of the charting plan.

- **One dot per wallet under the two large-trade panels**: P&L over the last 30 or 7 days across (symmetric log),
  this site's win rate up the side, current exposure as the area. Blue for the smart-money pool, orange for the
  official monthly or weekly board; a wallet on both is drawn once, blue. Switch between pool, board or both and
  between 7 and 30 days; a click opens the wallet dossier.
- `/api/whales` board rows gain `winRate` and `settled` (internal endpoint; the data API maps its own fields, so it
  does not change). Display only.

### 2026-11-13 — Conviction gauge on /pulse (「确信指数」)

Item V15 of the charting plan, the counterpart of an exchange's fear and greed index.

- **A site-wide conviction index.** The category index's formula, with every category pooled into one, gets a
  half-circle gauge from conviction to contention, its band, the change against the day before and a week
  earlier, its four components, and a 90-day line underneath.
- **Category cards on one scale.** Beside it, a small card for each of the largest categories with its last 30
  days on the same 0–100 scale, so they compare at a glance.
- `/api/pulse` adds `conviction.site` (additive, in the contract and its OpenAPI description). Display only.

### 2026-11-13 — Category trends on /category (「各品类走势」)

Item V14 of the charting plan, the counterpart of an exchange's per-coin small cards.

- **One small card per category above the table**, in the table's order: bars of each UTC day's volume from fills
  of $2k or more over the last 30 days, and a line of event open interest at every clock hour over the last 7 days,
  with the 30-day total, the current open interest and its 7-day change written on the card.
- **One scale per figure across every card** by default, so a category's height compares directly with the
  others; 各自刻度 stretches each card to its own readings to show the shape. Days the site did not aggregate and
  hours it did not record are shown as gaps, not zeros. Display only, from the daily aggregate and hourly
  by-category totals the site already keeps.

### 2026-11-13 — Settlement wave on /calendar (「结算潮」)

Item V13 of the charting plan, the counterpart of an exchange's options expiry chart.

- **Thirty days of open interest coming due.** Above the calendar's tables, one bar per day (in your own time zone)
  over the next 30 days: the open interest of the events ending or starting that day, stacked by category, counted
  the same way as the table's open-interest column.
- **Click a bar to jump the table to that day** (a second tap on a phone); the table still lists 7 days, so later
  bars are for reading only. Display only, from the snapshot the page already reads.

### 2026-11-13 — Yield curve on /yield (「尾盘收益曲线」)

Item V19 of the charting plan, the counterpart of an exchange's funding-rate and yield views.

- **A curve above the endgame table.** Each market in the table is a point: days to its end across, the
  annualized return after fees up, both on log scales, so the usual line from short-dated high rates to long-dated
  low ones shows at a glance. Area is how much is offered within 1¢ of the best ask, an amber ring marks a challenged
  or disputed resolution or a proposal for the other side, and a click opens the market card.
- **Grey bars under the set-sum gaps.** The after-fee gap column gets a bar centred on 0, grey on both sides: a gap
  is not a price move.
- Direct labels on any scatter chart now give way to each other instead of overlapping. Display only, from the data
  the page already had.

### 2026-11-13 — Running net buying and daily flow by category on /flow (「累计净买入」「每天净流」)

Item V18 of the charting plan, the counterpart of an exchange's taker buy/sell volume with its cumulative line and
of daily fund flows by issuer.

- **Running total under the bars.** The site-wide buys and sells on the money-flow page now have a second, shorter
  panel: each period's buys minus sells added up from the left, so a line above 0 means the span has bought more
  than it sold so far. An hour not read in full is not added, and where a whole period has no reading the line
  breaks. The tooltip gives the running total up to the period.
- **Daily net buying by category at the bottom.** One bar per UTC day over the last 30 days: the 4 categories with
  the most large-trade buying and selling in a colour each and grey "Other" for the rest, each day's net buying
  stacked up when positive and down when negative, so the layers add up to the site at the chosen minimum size.
- The bars themselves read the same; the chart moved onto the shared time-axis chart, which gained a buys-up,
  sells-down pane and signed stacked bars for this. Display only, from the hourly totals the site already keeps.

### 2026-11-13 — Open interest by category on /oi (「未平仓量按品类」)

Item V17 of the charting plan, the counterpart of an exchange's open interest by venue: a stacked area of open
interest by category on the open-interest page.

- **Four categories and the rest.** The four largest categories at the latest hour get a coloured layer each and
  everything else is grey "Other", named at the right end. Switch between amounts and shares, over 24 hours, 7 days,
  30 days or (after 30 days of records) everything.
- **What it covers.** It adds up the open interest of the events behind the market snapshot (the 1,000 most traded
  markets), each event once, so it is less than the site-wide reading; the note under the chart says how much of it
  the latest hour covered.
- Hourly from the totals the site has recorded since 11-10, no upstream request. Display only.

### 2026-11-13 — Price × open-interest quadrant on /oi (「未平仓量四象限」)

Item V12 of the charting plan: the open-interest page gets a bubble chart above its market table.

- **Where each market sits.** Across is the first outcome's price change over the chosen window, up is the change in
  open interest, and a bubble's area is the volume traded in the window. The four corners name the four cases: money
  in with the price up or down, money out with the price up or down.
- **The table's reading as colour.** Blue is new money, orange is money out, grey is changing hands, mixed or too
  little volume to judge, the same rule as the table's Reading column.
- **The table's own markets.** It draws the 60 rows with the most volume in the window (30 on a phone) and follows the
  window, category, watchlist and search; hover for the figures, click to open the market card.
- The `/oi` response now carries each market's price change per window. Display only.

### 2026-11-13 — Outcome trend on the event page (「事件页结果走势」)

Item V9 of the charting plan: the event page opens with a chart of how every outcome's price moved over the last
7 days, above the sub-market table.

- **One line per outcome.** Each open sub-market's Yes price, one reading an hour (that hour's close). The first four
  outcomes are coloured, the rest grey, up to ten lines; the page says how many more are not drawn.
- **A legend that is also the current board.** The column beside the chart lists each outcome's current price as a
  bar with its 24-hour change; click a row to pick its line out and dim the others.
- **The price sum over time.** For a negative-risk event, a second pane adds every outcome's price up per hour against
  a dashed 100% line. It breaks in an hour that misses one outcome's reading and is not drawn when the outcomes
  without readings are worth more than 1% between them.
- **Where the readings come from.** Outcomes in this site's market snapshot read the snapshot; the rest get up to 8
  upstream reads per event, highest price first, cached for 10 minutes. Display only.

### 2026-11-13 — Alerts and overlays on the market card's candles (「K 线叠告警和窄带」)

Item V8 of the charting plan, second part: everything the price curve showed is now on the candles too, under one
crosshair.

- **Marks on the candles.** This site's alerts on the market (large trade, smart money, consensus, fresh-wallet cohort)
  in the same colours as on the price curve, plus accumulation tier crossings, placed at the first outcome's price
  (the other side mapped as 1 − p). A change in UMA settlement progress, for markets the holdings board tracks, is a
  dashed vertical line. The tooltip lists the alerts inside a candle.
- **Two more panes.** The split track (smart money's share on the first outcome while both sides have smart-money
  net buying) and smart-money holdings on both sides, the same readings as the strips under the price curve.
- **Open interest for every market.** Markets outside the 500 largest have no hourly reading, so the pane uses the
  once-a-day reading instead and says so.
- The long tooltip now sits inside the chart, on the far side from the crosshair. A legend under the chart lists what
  is drawn. Still no upstream request and display only.

### 2026-11-13 — Candles on the market card (「市场卡 K 线」)

Item V8 of the charting plan, first part: section 01 of the market card opens on candles instead of a button. The
price curve with this site's alerts and large trades is still one switch away and behaves as before.

- **Candles from the site's own snapshots.** 5-minute (last 12 hours), 1-hour (last 7 days) and 1-day (last 90
  days, UTC) candles of the first outcome's price, built from the market snapshot taken every 5 minutes. The last
  candle runs up to the newest snapshot. They load with the card and make no upstream request; a market that has
  never been among the 1,000 largest has no candles and keeps the price curve only.
- **Three panes under them on the same time axis.** Each candle's volume, the large-trade net flow into the first
  outcome (fills of ≥ $2k, $10k or $50k, your pick; hourly and daily candles only) and the market's open interest
  (top-500 markets, read hourly). Hover, a tap or the arrow keys read a candle's open, close, high, low, volume, flow
  in and out and open interest.
- **Honest about gaps.** A running candle or one with fewer than half its snapshots is drawn light, a candle with no
  snapshot is grey, an unknown volume is not shown as 0, and flow hours that were not read in full make the reading a
  lower bound. Under the chart a note says the high and low come only from the snapshots, so a spike between two of
  them does not show. New page endpoint `/api/market/[conditionId]/kline`; the candle pane gains a top limit so a
  price axis stops at 100¢. The user guide and docs explain how to read it.

### 2026-11-13 — A bubble chart of large trades on /trades (「大单气泡带」)

Item V21 of the charting plan, the counterpart of Coinglass's large-trade bubbles: `/trades` gets a chart above its
table. Display only: the table, its summary line and every filter behave as before.

- **One bubble per fill.** Time across, fill size up on a log axis, area proportional to size, green for buys and
  red for sells. The bubble sizes are on a fixed scale (a $1M fill is the largest bubble), so a quiet window looks
  quiet instead of being stretched to fill the chart. The largest fill has its amount written beside it.
- **The same batch as the table.** It draws the rows the table shows after every filter, including price, type and
  wallet age, and makes no request of its own. Hover, a tap or the arrow keys show a fill's time, side, outcome,
  price, size, market and wallet (marked when it is a smart-money wallet); a click, a second tap on a phone or Enter
  opens the market card in a new tab.
- **Honest when it cannot draw everything.** Above 600 fills (150 on a phone) only the largest are drawn and the
  card says how many are only in the table. When the scan runs out of lookback depth, the stretch it could not read
  in full is shaded grey. `/api/scan` now returns `sinceSec` and `coveredFrom` for this; `ScatterChart` gains a
  fixed size scale and a shaded stretch of the x axis. The user guide and docs explain how to read it.

### 2026-11-13 — Bars and small trends in the home lists (「榜单小图」)

Item V7 of the charting plan: the three lists under the trend chart get small marks, so a move or a surge can be
compared at a glance. Display only: every number, ranking and definition stays as it was.

- **Movers.** Each change gets a bar under it, centred on 0 (green to the right, red to the left), scaled to the
  largest move in that list. Right of the name is the market's price over the last 24 hours: the close of each
  clock hour plus the current price, green or red by its own start and end, broken where an hour was not read. It
  is the same 24 hours whatever window is picked. Lists ranked in the browser for "Watchlist only" have no trend,
  because the watchlist never reaches the server; the narrowest phones (under 360px) leave it out for the names.
- **Surge.** A grey bar under each multiple on a fixed scale: a full bar is 7.0×, the most a 24-hour volume can be
  against its own 7-day average, so the bars never rescale between sets of markets.
- **Money by category.** A new 7-day column: the category's 24-hour volume every 4 hours (the last whole hour
  captured in each), ending at the current round's figure, drawn as a grey line.
- The same movers panel on the category pages gets the same marks. `/api/overview` gains `path` on each mover and
  `week` on each category row (about 3 KB more gzipped); `Sparkline` gains a neutral grey tone for amounts. The user
  guide and docs explain how to read them.

### 2026-11-13 — A site-wide trend chart on the home page (「全站走势」)

Item V6 of the charting plan: the home page gets its first full-size chart, under the figures and beside the heat
map. Display only: no published number changes, and nothing here feeds alerts, records, scores or pushes.

- **Three panes on one time axis.** Site-wide open interest as a line (the series `/oi` draws), volume as grey bars,
  and large-trade net buying as green and red bars around zero: taker buys minus taker sells on fills of $2,000 or
  more, the same fills as the "Large trades" figure. One hover line, a tap or the arrow keys read all three for a
  slot, and the line above the chart gives the period's change in open interest, its volume and its net buying.
- **24 hours, 7 days or 30 days.** One slot per clock hour for the first two and one per day for 30 days, split by
  the visitor's time zone. Like `/oi` and `/flow` it opens on 24 hours while the site has less than three days of
  history, then on 7 days. All three are site-wide and do not follow the filter bar.
- **Hourly site-wide volume is new.** The rollup now writes `series_vol_1h` as it rolls each hour: every market's
  cumulative volume minus its previous hourly bar, added up; its first run filled in every hour the hourly bars
  already held. The running hour is worked out on read from the newest complete snapshot. Only the snapshot's 1,000
  markets count, so the figure is below Polymarket's site-wide volume. The running hour, and an hour where fewer than
  80% of the markets could be counted, are lower bounds, drawn light and marked "≥".
- **Missing is not zero; before is not missing.** A slot where nothing was read is shaded grey and breaks the line;
  slots before the site began recording are left blank, not shaded, and a note says when recording began.
- **The home layout moved.** The trend and the heat map share the row under the figures, Movers, Money by category
  and the whale feed follow, and the next-24-hours calendar now spans the full width (two columns on wide screens).
  Phones show the trend and still leave out the heat map and the calendar.
- New page route `/api/site-trend` (`lib/siteTrend.ts`; the slots are cut in the browser by
  `app/home/siteTrendView.ts`). It is not part of the public data API. The user guide and docs describe the panel.

### 2026-11-13 — Bars inside the tables (「表格内嵌图」)

Item V4 of the charting plan: the big tables on six pages now draw a thin bar under their headline numbers, so a
column can be compared at a glance. Display only: the numbers, sorting, CSV export and every API stay as they were,
except that `/api/oi` gains each market's 24-hour path.

- **Four kinds of bar**, one option on a table column (`DataColumn.bar` in `app/table/DataTable.tsx`): grey amounts,
  green and red net figures around a center line, grey 0–100% shares with a notch at half, and two-part splits (blue
  for the first outcome and orange for the other, or green buys and red sells). The scale is every filtered row, so
  sorting never changes a bar; a cell with no reading has no bar, and a lower bound is drawn light.
- **Where.** `/markets` (24-hour volume, open interest, large-trade net flow, smart money's two sides; by event:
  volume, event open interest, large trades) and the market table on the home page; `/events` (the leader's price
  as a probability, volume, open interest); `/oi` (open interest, change); `/flow` (the three net flows, large-trade
  total, buy share in green and red; in the long/short view smart-money holdings, smart-money share, large-trade
  flow share and the top-100 holders once read); `/whales` (score, the four profit-and-loss columns, exposure, a
  light bar when it is a lower bound; on the official boards profit and exposure); `/holdings` (by position: value
  and unrealised profit; by market: a two-part bar of the two sides' market value under that column, with a matching
  swatch before each outcome).
- **A 24-hour trend on `/oi`.** The market table's last column draws each market's open interest at the last 24
  clock hours and its latest reading (`oiPath` in `lib/oiBoard.ts`), green when it went up and red when it went
  down, broken where an hour was not read.
- Tables with two-part bars carry a key under them. DESIGN.md describes the rules; the user guide and docs explain
  how to read the bars.

### 2026-11-13 — Small 24-hour trends on the category pages and /oi (「KPI 小走势」, part two)

Item V3 of the charting plan, second part: the trends now also sit under the figures of a category page and of
`/oi`. Display only, as before.

- **Category page.** 24-hour volume and open interest: the category's totals captured at each clock hour, then the
  current snapshot's figure. Large trades: one grey bar per clock hour for the category's markets in the current
  round, lighter for an hour not read in full; the whole hours add up to the figure. Market count, up/down and
  smart-money holdings keep no history, so they get no trend.
- **`/oi`.** Site-wide open interest and PUSD supply: the 10-minute readings of the last 24 hours that the page
  already loads for its charts. The two filtered market figures get no trend.
- **Not on `/flow`, `/wipeouts` and `/whales`.** The first two already open with a full chart of the same hourly or
  daily series right under their figures, and the pool figures on `/whales` keep no history.
- `/api/category`'s `detail` gains `trend` (`readCategoryTrends` in `lib/kpiTrend.ts`). The home page's sparkline
  components became generic (`LevelSpark`, `WhaleSpark`) so the three pages share them. The user guide and docs
  describe the new trends.

### 2026-11-13 — Small 24-hour trends under the home figures (「KPI 小走势」)

Item V3 of the charting plan, first part: five of the six figures on the home page get a small trend of the last 24
hours under them. Display only: no number on the page changes, and nothing here feeds alerts, records, scores or
pushes.

- **What each trend draws.** Site-wide open interest: the 10-minute readings as a line. Total 24-hour volume: the
  total captured at each clock hour (the same per-category sums the "vs 24h ago" figure compares with), plus the
  current round's total. Large trades: one grey bar per clock hour. Smart-money net change: one green or red bar per
  hour, the recorded moves of $1,000 or more netted, counted over the same 24 hours and threshold as the figure, so
  the bars add up to it. Next 24 hours: one bar per hour ahead for the markets ending or starting in it, the same
  markets the calendar counts. Up/down keeps its split bar.
- **Missing is not zero.** A 10-minute slot or clock hour with no reading leaves a gap; an hour not read in full
  (including the one still running) is a lighter bar and its tooltip says it is a lower bound. A smart-money hour
  with no recorded move is empty, because the site keeps no record of which hours were compared without a change.
- **Reading one hour.** Hover, tap or the arrow keys pick an hour; the tooltip gives its reading in the visitor's
  local time.
- `/api/overview` gains a `trend` object with these series (`lib/kpiTrend.ts`). `TimePanes` gains a `spark` mode
  (one pane, no ticks, a tight scale, a dot on the line's last reading) and line fills; `StatCard` takes a `spark`.
  The user guide and docs describe the trends.

### 2026-11-13 — Chart base, part two: scatter, bars, dumbbell and gauge (「图表底座」)

The second half of item V1 of the charting plan: the remaining chart shapes the later items need. Still no page
changes, and nothing here changes a published number.

- **`ScatterChart`.** Dots and bubbles on linear, log, symlog (−$1M to +$4M on one axis) or time axes, bubble area
  proportional to the number, big ones drawn first. Optional whiskers, direct labels, an attention ring, a grey band,
  a y = x line and quadrant notes that give way to point labels. Hover, tap and the arrow keys pick a point; with an
  open action a click or Enter opens it, and on a phone the first tap shows the reading and the second opens it.
  This is what the price × open-interest quadrants, the whale-trade bubble band, the wallet map and the calibration
  curve will use.
- **Bars.** `AmountBar` (grey, for amounts in table cells), `SignedBar` (green right, red left from a center line,
  zero a grey stub), `BarList` (a ranked list of name, bar and number) and `Dumbbell` (two readings of one thing,
  such as the Polymarket and Kalshi price, joined by a segment). They are HTML sized in percent, so they fit table
  cells and narrow cards.
- **`Gauge`.** A half circle for one 0–100 reading, grey with a needle and no colored zones.
- `scale.ts` gains time ticks (whole minutes, hours and days) and tick-label placement (labels at the ends move in,
  crowded ones are dropped). DESIGN.md's Charts section describes the new parts.

### 2026-11-13 — Chart base, part one: series colors and a multi-pane time chart (「图表底座」)

Items V2 and the first half of V1 of the charting plan (「图表化升级」, 2026-11-13), which answers "the site is mostly
text next to Coinglass" by drawing the data the site already keeps. This batch is the base the later items draw with;
no page changes yet, and nothing here changes a published number.

- **Four series colors.** `--ww-series-1` to `--ww-series-4` (blue, orange, violet, magenta) in all three token
  blocks, plus `--ww-series-other` for the fifth series and up. They mark identity only (a category, an outcome, a
  wallet pool), never direction. Checked with the dataviz palette validator against white and against the dark card;
  scatter charts use only the first two. DESIGN.md gains a Charts section with the rules.
- **One interaction layer.** `useChartCursor` (hover, a tap that keeps its reading, arrow keys, Home and End) and
  `ChartTip` (a tooltip kept inside the chart's width) are shared by `LevelChart` (`/oi`), `FlowBars` (`/flow`,
  `/wipeouts`, volume history) and the new chart. `LevelChart` picks up the touch behaviour `FlowBars` already had: a
  tap on a phone now keeps the reading instead of dropping it when the finger lifts.
- **`TimePanes`.** Panes on one time axis, each with its own scale: lines (gaps break them, direct labels at the
  right end), grey amount bars, green and red net bars, stacked areas or bars in series colors (also as shares of
  100%) and candles. Partial periods are lighter, unread periods get a grey band, ticks fall on round numbers, and
  each pane is shorter under 520px. `ChartLegend` draws the legends.

### 2026-11-12 — Polymarket vs Kalshi (「跨平台价差」)

Step G18 of the Coinglass-direction plan, and with it the plan's last item: the same question on Polymarket and on
Kalshi side by side, the prediction-market counterpart of an exchange-price comparison. Same machine, same process,
same SQLite file: one new table, one new engine loop and one new upstream, Kalshi's public market-data API (no key).
Nothing here changes a published number, and nothing in it is a signal.

- **Gate C first.** The development containers cannot reach Kalshi, so the plan's gate was a live probe from the
  upstream canary on a GitHub runner (`d0ed311`): the API answers without a key, lists over 20,000 open events
  (far-dated first) and answers unpaced paging with 429s. Matching the snapshot's busiest events by title paired 126
  of 438 Polymarket events; over the 154 outcome pairs quoted, the median gap was 0.5 points and 94% were within 5.
- **The loop.** `cross-platform compare`, every 10 minutes (500 s past the mark), at most 270 seconds a pass and 400 ms
  between Kalshi requests, in three steps that fail separately. The catalog of open events lives in process memory
  only: listed 200 a page, up to 200 seconds and 300 pages a pass, resumed from its cursor on the next pass and
  listed again every 6 hours. Nothing pairs before the first listing completes, so a restart costs a pass or two.
  Pairing takes the 500 Polymarket events with the most 24-hour volume in the snapshot and matches events, then their
  outcomes, by IDF-weighted title similarity, one to one, with a minimum score and a lead over the runner-up; combo
  events never match, an "above" outcome never matches a "below" one, and when both names carry numbers, each
  outcome's own numbers must appear in the other name (a price band never matches a threshold, and "by November 30"
  never matches "Before Nov 1, 2027"). Quotes are read for the 200 matched events with the most volume, 20 to a
  request. A full
  listing is about 120 requests and a quote step about 10.
- **`cross_pair`.** One row per Polymarket market side: the Kalshi market it matched, both scores and the last quote
  (bid, ask, last price, 24-hour volume and open interest in contracts, close time, when it was read). A batch where
  none of the asked events came back keeps the old rows, the rows of an event that no longer matches are deleted, and
  rows not quoted for a day are pruned. Rebuildable: a pass or two after a listing fills it again.
- **The page, `/compare`**, in the 市场 group after 市场脉搏. Each row is an outcome pair: one side of a Polymarket
  market (Yes for a Yes/No market, each outcome of a market with two named outcomes) against the Yes of its Kalshi
  match, with both midpoints (the middle of bid and ask when both are quoted, otherwise the displayed price or the last
  trade, marked 参考价), the gap in cents (Kalshi minus Polymarket), the event's and the market's 24-hour volume on
  Polymarket, Kalshi's 24-hour volume and open interest in contracts, and Kalshi's close when it is a day or more from
  Polymarket's end. Four figures: matched events and pairs, the median gap, the share within 5¢ and the pairs more
  than 10¢ apart. A gap over 10¢ is marked 先核对规则: matching is by name, and a wide gap usually means the two are
  not asking quite the same question. Filters for a smallest gap (2, 5 or 10¢), both books quoted, category
  (Polymarket's) and the watchlist, applied in the browser and kept in the address bar. Quotes older than 30 minutes
  are not shown, and a market that left the snapshot's top 1,000 or stopped taking orders drops out. `/api/compare`
  reads local tables only and serves one 30-second packed response, behind the 60 / 600 limiter.
- **Kalshi's data stays on the page.** No license text for redistributing Kalshi's data was found, so the page names
  the source and links every row back to its Kalshi page, the table has no CSV export (`DataTable` gains
  `exportable`, on by default), and Kalshi data stays out of the data API, the embeds, the OpenAPI document and the
  MCP server.
- **Operations.** No heartbeat, like the other display-only loops. The 行情快照 card in `/manage` gains a line for
  the loop (the catalog, the pairing, the quotes, the requests and megabytes it used) and turns amber after 40 minutes
  without a stored quote.
- **Canary.** The daily run keeps five light Kalshi probes (the status route, the alternative host, the event list,
  the market list and the batched event read the loop uses), 41 probes in all; the pairing probe written for the gate
  is gone. A pull request that touches the Kalshi loop also follows a row's link back to Kalshi and runs the loop for
  real, up to two passes from the market snapshot to the page's read layer, and logs the gap figures, sample pairs
  and the ten widest gaps with their titles in full.
- **Docs.** `/docs` and `/guide` (with English), ARCHITECTURE.md (modules, the loop and cache tables, the limiter
  list), both READMEs (where the table count, last right at #98, now reads 111), the sitemap, llms.txt and the
  Discord services menu.

**One new table, loop, upstream and route.** The suite is now 5547 tests across 435 files.

### 2026-11-12 — A live stream of whale moves (「实时流」)

Step G32 of the Coinglass-direction plan, and the last of phase four: the home page's whale-moves column (G20) pushed
to realtime keys as Server-Sent Events, next to the webhooks. Same machine, same process, same SQLite file: no new
table, column, loop or upstream request. Nothing here changes a published number, and nothing in it is a signal.

- **`GET /api/stream`.** Large trades, consensus, position changes, combos, split-buy tiers and big winners, the
  same items as the column (`readWhaleFeed`), each with the site's wallet reading, the market's category and the
  time the stream first saw it. Filters: `kind` (`all` or a comma list), `minUsd` (from $2,000), `cat` (as on the
  home page's filter bar) and `since` (replay from a moment, up to an hour back). A value it cannot read is a 400, not
  a silent default, since a stream runs for an hour and a wrong filter is hard to notice.
- **One hub, however many listeners.** While anyone is connected the server reads the feed's last 10 minutes every 5
  seconds and the position changes of the last 3 hours once a minute (an exit appears only once the next snapshot
  confirms it), numbers what it has not seen, encodes each item once and writes it to every connection whose filters
  match. A new item reached a client about 4 seconds after its row was written. The hub stops two minutes after the
  last listener leaves.
- **Resume.** Event ids are `<run>.<seq>.<seenAt>`. A reconnect with `Last-Event-ID` from the same run resumes by
  sequence with nothing lost or repeated, from a buffer of the last hour (3,000 items at most); otherwise it replays
  by first-seen time from 5 minutes before, so an exit confirmed while the client was away still comes back, and the
  client dedupes by key. At most 500 items a reconnect; `hello.backlog` says how, from when, how many and whether
  that was everything.
- **Events.** `hello` (what the connection gets, limits, the notice), `item`, `status` every minute (engine
  heartbeat, the last poll, whether position snapshots are stale), `bye` at 60 minutes or when the key, re-checked
  every 5 minutes, is revoked, lapsed, no longer realtime or differently scoped, and a `: ping` after 15 idle seconds.
- **Gate and limits.** Realtime keys only (delayed is a 403), sent in a header, never the query string. Large trades
  need the `large` scope and consensus `consensus`, the boundary of the signal bus and the webhooks; a kind named
  without its scope is a 403 that names it, and `kind=all` leaves it out (`hello.kinds` says what is sent). 50
  connections site-wide and 2 per key, beyond which a 429 with Retry-After. A connection more than 1 MiB behind is
  dropped and its queue freed, and keeps its slot until the client really closes it, so a client that connects and
  never reads cannot pile up open sockets.
- **Not guaranteed delivery.** The stream is there while you are connected; what it missed it can only replay from
  the last hour. Guaranteed delivery, signed and retried, stays with the webhooks.
- **OpenAPI.** The operation's 200 is `text/event-stream`, with `x-sse-events` pointing each event name at its schema
  (`StreamHello`, `StreamItem`, `StreamStatus`, `StreamBye`), under a new 实时流 (stream) tag. No MCP tool: MCP tools
  answer once.
- **Docs.** `docs/api-access.md` §24 (and the overview, the endpoint classes, §4's scope notes and §16), `/docs` and
  `/guide` (with English), ARCHITECTURE.md, both READMEs.

**No new table, column, loop or upstream request; one new route.** The suite is now 5473 tests across 429 files.

### 2026-11-12 — CSV export and embeddable charts (「导出 CSV」「嵌入图卡」)

Step G31 of the Coinglass-direction plan: every table can be taken away as a spreadsheet, and two charts can be put
on someone else's page. Both build on what was there: the tables' own rows and columns, and the embed-card
discipline of `/embed/record` and `/embed/status`. Same machine, same process, same SQLite file: no new table,
column, loop or upstream request. Nothing here changes a published number, and nothing in it is a signal.

- **Export CSV on every table.** The sixteen tables on `/`, `/markets` (by market and by event), `/events`, `/yield`
  (both), `/calendar` (both), `/category`, `/oi`, `/flow` (both views), `/wipeouts`, `/holdings` (by position) and
  `/whales` (the pool and the official boards) get an Export CSV button next to Columns. It exports the table as it
  stands: every filtered row (not only the ones drawn so far), in the current sort, with the visible columns. A cell
  that is a picture or a formatted string is written as the readings behind it: a market as its name, conditionId,
  category and event; a price with the outcome it belongs to; a wallet as its address and name; a "≥" as a
  separate lower-bound flag. Values are raw (prices and ratios as decimals, amounts in dollars, times in UTC ISO
  8601, an empty cell for no reading, non-integers trimmed to 12 significant digits), the file starts with a BOM
  so Excel reads the Chinese headers, and text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a
  leading apostrophe, since market and wallet names are written by strangers. The file is built in the browser from
  what the page already holds, so the watchlist filter, which never leaves the device, applies too.
- **Who can export.** Paid and dev members, decided on the server: the root layout resolves the session's effective
  tier (a lapsed membership counts as free) and passes the answer down. Anonymous and free visitors see the button and get
  a short note with the way in (sign in, or the membership tab). Everything in a table is already on a public page,
  so this is a membership perk, not access control; scheduled bulk pulls belong to the data API (§23).
- **Two chart embed cards.** `/embed/market/{conditionId}` draws one market's price (its first outcome) and
  `/embed/oi` site-wide open interest with the net change per hour or UTC day as bars, from the same local series as
  the data API and `/oi`. `?range=1d|7d|30d|all` picks 5-minute snapshots, hourly closes or daily closes; without it,
  a series recorded for under 3 days shows a day and anything else a week. Gaps are drawn as gaps, the card says
  when recording began if that is inside the range, days are UTC (the server cannot know the reader's time zone),
  and hovering a stretch shows its reading through SVG `<title>`, with no script. English text, light or dark
  (`?theme=dark`), an attribution link to the market card or `/oi`, 60 seconds of cache, `noindex`, and the limiter
  the other embed cards use (60 a minute per IP, 300 site-wide). An unknown market gets a card that says so; a
  malformed id is a 400.
- **Where to copy them.** A folded "Embed … on another site" block at the bottom of the market card and under the
  chart on `/oi` holds the iframe snippet (600 × 360 for a market, 600 × 400 for open interest) and a preview link.
- **Docs.** `docs/api-access.md` §13 (the two cards) and §23 (CSV versus the data API), `/docs` and `/guide` (with
  English), ARCHITECTURE.md, both READMEs.

**No new table, column, loop or upstream request; two new embed routes.** The suite is now 5429 tests across 426 files.

### 2026-11-12 — A tiered data API (「数据接口」)

Step G30 of the Coinglass-direction plan: the prediction-market counterpart of an exchange data platform's history
API. Five endpoints serve what the site has been collecting since phase 1 (the 5-minute snapshot of the top 1,000
markets, the hourly and daily bars rolled from it, site-wide open interest every 10 minutes, the hourly large-trade
buckets and the hourly category totals) plus the whale rankings. Upstream mostly answers with the present; these
answer with history. Same machine, same process, same SQLite file: no new table, column or loop, and no upstream
request. Nothing here changes a published number, and nothing in it is a signal.

- **Five endpoints.** `/api/data/markets`: the board's top 1,000 by 24-hour volume, one row a market with price and
  its changes, volume, liquidity, open interest and its changes, the 24-hour whale flow and smart money on each side
  (`category`, `limit` 1–1000). `/api/data/markets/{conditionId}/history`: one market's bars, with open, high, low and
  close, the bar's volume, liquidity, spread, open interest and readings, and on hourly and daily bars the large-trade
  flow with its smart-money and new-wallet layers. `/api/data/site`: site-wide open interest and PUSD supply, the
  five fill-size lines and the same two layers. `/api/data/categories`: markets, events, 24-hour volume, liquidity and
  open interest per category, daily for all of them or hourly for one. `/api/data/whales`: the pool with score bands,
  tags and ranks, and the four official boards.
- **Plans.** The key is optional and decides the depth, read from its owner's membership at the moment of the
  request. No key is free (daily bars, the last 7 days); a paid member's key adds hourly bars for 90 days; a dev key or
  the operator's env token adds 5-minute snapshots and everything the site keeps (5-minute rows 14 days, hourly bars
  400 days, daily bars for good). The board and the rankings are the same for every plan, since the site shows them
  publicly. Key scopes and the realtime/delayed tier do not apply: these are market readings, not signals.
- **Errors, never a silent fallback.** A wrong, revoked or lapsed key is a 401 rather than a quiet free plan; an
  interval the plan does not include is a 403 that names the plan it needs; a bad parameter is a 400. `days` above the
  cap is cut to the cap and the response says so (`days`, `maxDays`).
- **What a bar means.** Finished bars only: market bars up to the hour the roll-up last finished, 5-minute rows up to
  the newest round, site and category points up to the last whole hour or UTC day. A bar's volume is its cumulative
  volume minus the previous bar's, `null` (not 0) when that bar is missing; the flow adds whole hours only and says
  how many. `recordedSince` says when the site began recording each reading, since recording began in November 2026
  and "90 days" fills up over time. A missing reading is `null`, not 0.
- **Limits and caching.** 30 requests a minute per IP without a key and 120 per key with one, each kind with its own
  site-wide 600, shared by the five endpoints; a 429 carries `Retry-After: 60`. Responses are cached on the server for
  60 seconds, say `Cache-Control: private, max-age=60`, vary on the two key headers and answer an unchanged body
  with a 304.
- **Docs.** `docs/api-access.md` §23 (also at `/api-docs`), with the endpoints in the OpenAPI document under a new
  数据 (data) tag; the MCP server gets no tools this time. `/docs` and `/guide` (with English) for the API, ARCHITECTURE.md,
  both READMEs.

**No new page, table, column or loop; five new endpoints.** The suite is now 5400 tests across 424 files.

### 2026-11-12 — A market overview every four hours (「全站总览」)

Step G29 of the Coinglass-direction plan: the prediction-market counterpart of an exchange's scheduled market
summary. Every four hours one post folds the top of the home dashboard into a message: the site-wide figures, the
five biggest 4-hour moves and the five largest net flows of large trades. It can go to Telegram targets, Discord's
daily-brief channel and personal rules, and every outlet starts off. Same machine, same process, same SQLite file:
no new table, column, loop or endpoint, and no upstream request. Nothing here changes a published number, and
nothing in it is a signal.

- **When.** UTC 00, 04, 08, 12, 16 and 20, ten minutes past the hour, by when the hour just ended has normally been
  read in full and a new snapshot round is in. A slot that cannot go out within the hour after that (the engine
  stopped, the snapshot is stale) is skipped, not sent late: an old "now" is worse than none.
- **What.** Three blocks. 全站指标 (Site-wide figures): the home KPI strip's numbers, that is open interest against
  24 hours earlier, 24-hour volume, large trades in the last 24 hours, smart money's adds and trims, how many markets
  went up, down or stayed flat, and how many end or start in the next 24 hours. 4 小时异动前五 (Top five 4-hour
  moves): the binary markets with $10,000 or more of 24-hour volume whose price moved most between the board's two
  snapshots 4 hours apart, with price, change and volume (the home movers' ranking; the floor is $1,000 there, raised
  because a channel post names markets to everyone). 大单净流向前五 (Top five net large-trade flows): `/flow`'s 4-hour
  reading for fills of $2,000 and over, the site-wide buy and sell totals and the markets with the most net money
  toward one outcome; when one of the four hours is not fully read the block says so and its numbers are a lower
  bound. A block whose reading is stale or missing says so instead of listing.
- **One build per slot.** Whichever outlet asks first builds the slot from local tables and freezes it, so the
  channel post, the Discord message and the personal copies carry the same numbers. A stale snapshot is not built
  and is looked at again a minute later.
- **The outlets.** A Telegram switch 🛰 全站总览 (Market overview) on each delivery target in `/manage`; a Discord
  kind `overview`, whose route the guild setup adds, paused, in the 每日简报 channel; and a kind personal rules can
  pick in `/me` (a rule with categories or a minimum amount never receives it, since the overview has neither).
  Every copy says 「行情总览，不是信号」 and ends with the research footer. The Telegram copy links to the home
  overview and to `/flow`'s 4-hour view, the others to the home page; the Discord and plain copies cut long titles,
  so a slot never loses a block to the length limit.
- **Docs.** `/docs` (with English) for monitoring rules, Telegram and Discord, `docs/discord-setup.md`,
  `docs/membership-services.md`, ARCHITECTURE.md, both READMEs.

**No new page, loop, table or endpoint.** The suite is now 5335 tests across 421 files.

### 2026-11-12 — Open-interest change alerts (「未平仓量变化」)

Step G28 of the Coinglass-direction plan: a fourth market-alert kind in personal monitoring rules. 未平仓量变化
(OI changes) fires when a market's open interest rises or falls by N% against 1, 4 or 24 hours earlier. It rides
the machinery of the price, move and volume alerts below (state, priming, cooldown, one message per rule, kind and
round) and reads the hourly open-interest readings phase 1 started collecting: no new table, column or loop.
Nothing here changes a published number, and nothing in it is a signal.

- **The reading.** The newest hourly reading against the hourly bar 1, 4 or 24 hours before it, the arithmetic of
  the OI 1h / 4h / 24h columns on `/markets`. Only binary markets the hourly loop reads (the top 500 by 24-hour
  volume) have one; negative-risk markets (their readings move with the price) and short-window markets are left
  out, and a change under $10,000 never counts, however large the percentage (the floor of Market Pulse's
  open-interest board). The threshold is 5–100% (default 20), up, down or either way; the window defaults to 24 hours.
- **Scope and timing.** Without a market ID the rule scans the same pool as the 1h move and the volume surge. A
  named market outside the top 500 has no reading and never alerts: gamma's market rows carry no open interest, so
  rules with only this kind cause no by-id lookups. A market's reading changes once an hour, so its alert goes out
  in the first snapshot round after the reading that crosses the threshold. Until the site has 1 hour, 4 hours or a
  day of hourly bars there is nothing to compare with, and nothing fires.
- **The message.** 「【未平仓量变化 · 行情提醒，不是信号】」 and one line per market, largest change first
  (「未平仓量 24 小时 +35.2%（$740,000 → $1,000,000），Yes 57¢」). A one-market message adds the 24-hour volume and
  the reading's time; a message about several markets links to `/oi`.
- **Where to start.** The rule editor's 行情提醒的门槛 fieldset gains the window, the percentage and the direction,
  with a note on the scope; the rule list shows 「未平仓量变化 24h ±20%」. `/oi` has an 未平仓量提醒 (OI alert)
  button in its header that opens a prefilled rule. The save-time error for a wallet or strategy now reads
  「行情提醒按市场算，…」 for all four kinds.
- **Docs.** `/docs` (with English) for monitoring rules and `/oi`, `/guide` for `/oi`, ARCHITECTURE.md, both READMEs.

### 2026-11-11 — Price, move and volume alerts (「行情提醒」)

Step G27 of the Coinglass-direction plan, the first of phase 4: the prediction-market counterpart of an exchange's
price alerts. Personal monitoring rules (`/me` → 监控规则) gain three kinds whose threshold belongs to the rule, so
there is no site-wide event to filter: the engine checks each rule against every 5-minute market snapshot. Same
machine, same process, same SQLite file: two new tables and one more step in the market snapshot loop, no new loop.
Nothing here changes a published number, and nothing in it is a signal.

- **Three kinds.** 价格穿越 (Price crosses): one named market's price for the chosen outcome rises above or falls
  below a line in cents (0.5–99.5¢), up, down or either way. 1 小时异动 (1h moves): gamma's one-hour change of the
  first outcome's price (the 1h column on `/markets`) reaches N percentage points (1–50, default 10), up, down or
  either. 成交放量 (Volume surges): 24-hour volume reaches N times the 7-day daily average (1.5–7×, default 3), with
  the home surge board's floors ($10k of 24-hour volume, listed 7 days). The last two watch one named market or the
  whole snapshot: the top 1,000 by 24-hour volume minus short-window markets and anything under $10k, then the
  rule's categories and minimum amount, which for these kinds means the market's 24-hour volume.
- **When a message goes out.** Only on a change, per rule and market: the price crosses the line, or the reading
  newly reaches the threshold, not every round it stays there. The first round after a rule is saved, edited or
  resumed only records where things stand, and a market that fired stays quiet for an hour, so a price hovering at
  the line does not flood anyone. A market a rule names outside the top 1,000 is asked from gamma by id (at most
  100 a round within 20 seconds, taking turns past that); a market the round could not read keeps its state.
- **The message.** One per rule, kind and round, listing up to 10 markets largest first with the reading
  (「Yes 涨破 55¢：现价 57¢（上一轮 52¢）」, 「1 小时 +12.4 个百分点」, 「24h 成交 $36,984,047，7 日日均的 4.4 倍」),
  the snapshot time, a link to the market card or `/markets`, and the rule's name. It goes the ordinary way (inbox,
  Telegram and Discord DMs, the plan's rule count, hourly cap and free inbox delay) and to that rule only. Every
  copy says 「行情提醒，不是信号」 and carries the research footer; channel routes, `/record`, the scorecard and
  signals never see these.
- **Where to start.** The rule editor gets a 行情提醒的门槛 (Market alert thresholds) fieldset: price line, outcome,
  cross direction, move size and direction, surge multiple. A price cross needs a market ID, and a rule with any of
  the three cannot also name a wallet or a strategy (the save answers with the reason). The rule list shows each
  threshold (「价格穿越 ↑60¢」, 「1 小时异动 ±10pp」, 「成交放量 3×」). The market card's header has a 价格提醒 (Price
  alert) button that opens a prefilled price-cross rule; settled markets have none.
- **Under it.** `lib/marketAlertRules.ts` holds the pure rules (readings, filters, the state step, validation);
  `lib/marketAlerts.ts` reads the round, asks for the missing markets, steps every state in one transaction and
  queues the events (`market_alert:<kind>:<rule>:<round>`, carrying `ruleId`). New tables `market_alert_state` (one
  row per rule, kind and market plus a marker row per rule; a row not read for 7 days is dropped, and a row of the
  two threshold kinds goes once it is under the threshold and past the cooldown) and `market_alert_quotes` (the
  by-id readings, kept a day and only while a rule names the market). Old rules read the new fields as defaults.
- **Docs.** `/docs` (with English) for monitoring rules, `/guide` for the market card, ARCHITECTURE.md (the
  paragraph, the snapshot loop row, the module list, the table count), both READMEs.

**No new page, loop or endpoint; two new tables.** The suite is now 5316 tests across 420 files.

### 2026-11-11 — Smart-money positions table (「按仓位」)

Step G21 of the Coinglass-direction plan (phase 3): the prediction-market counterpart of an exchange's position
table of large traders. `/holdings` has taken an hourly snapshot of every pool wallet's open positions since
2026-11-03, but only showed it summed per market and side. The new third view lists it one position at a time.
Same machine, same process, same SQLite file: no new table, column or loop, and no upstream request. Nothing here
changes a published number, and nothing in it is a signal.

- **One row per position.** 按仓位 (By position) sits beside 按市场 (By market, the old summed view, renamed from
  持仓) and 变动 (Moves). Each row is one wallet's holding on one side of one market: the market with its category
  and end date, the side, the wallet with its name, value, average entry (cost ÷ shares, fees excluded) against the
  current price, unrealized P/L with its share of cost, and days held since the first entry. Last action, score and
  category are off on phones until switched on; return, cost and shares are off everywhere until switched on.
  Largest first; every column sorts.
- **Floors and filters.** An amount floor of $1k, $10k (the default), $50k or $100k on the larger of cost and value;
  $1k is the threshold By market counts wallets by. Holding time (just entered within 7 days, held 30 days or more),
  a search over market, outcome, wallet name and `0x` prefixes, and the filter bar's category and watchlist apply in
  the browser. The floor, holding time, search and sort live in the URL with `view=positions`. Four figures above
  the table: positions (wallets and markets), total value (cost), total unrealized P/L (how many up and down) and
  positions entered in the last 7 days.
- **Said, not implied.** A wallet that holds both sides shows its value on the other side under the outcome; when
  the larger side is under 2× the smaller one the row is marked as a hedge (By market counts that wallet on neither
  side; here it is listed). A wallet the latest round could not fetch keeps its rows from an earlier snapshot (at most
  3 hours old), and those rows say so. A price or entry time the upstream did not give is `—`, not 0. At most 5,000
  rows a floor, largest first; when a floor has more, a note gives the total and the smallest listed, and says the
  filters and figures cover only those rows.
- **Under it.** `lib/positionsBoard.ts` reads the same snapshot as By market (`loadLatestSnapshot`), pairs both sides
  of each wallet and market with the board's hedge rule (`isHedge`, now shared), adds each event's category, and
  sends each market and wallet once with rows pointing at them (about 1.1 MB, 200 KB gzipped, for 5,000 rows). It
  keeps the sorted list in memory until the snapshot changes, so each floor is a prefix of it.
  `/api/holdings/positions?min=` takes only the four floors (400 otherwise), keeps a 60-second read per floor,
  answers packed with a weak ETag (304 when unchanged), and has its own limiter (60 a minute per IP, 600 globally).
- **Docs.** `/guide` and `/docs` (with English) for `/holdings`, the page description, ARCHITECTURE.md (the read
  layer, the size note, the limiter list, the module list), both READMEs.

**No new page, loop or table; one new endpoint.** The suite is now 5292 tests across 418 files.

### 2026-11-11 — Volume history (「成交额历史」)

Step G13 of the Coinglass-direction plan (phase 3): the prediction-market counterpart of an exchange's daily volume
bars split by order size. Since late August 2026 the engine has rolled up every fill of $2,000 or more into one row per
market and UTC day (`market_daily`, the base of `/pulse`), with its $2k–10k and ≥ $50k parts, but no page showed that
history. Same machine, same process, same SQLite file: no new table, column or loop, and no upstream request. Nothing
here changes a published number, and nothing in it is a signal.

- **Three places.** `/pulse` gains a site-wide chart under its four headline readings, each category page one for
  the category above its recent settlements, and the market card a last section, 09 成交额历史, read as soon as the
  card opens.
- **One bar a day, three tiers.** Each bar is a UTC day of fills of $2,000 or more, stacked from the bottom: ≥ $50k
  (whales), $10k–50k and $2k–10k, in three greys because volume has no direction. Above it: the range's total, the
  daily average (for a market, the days with fills), the ≥ $50k share and the latest day against the average of the 7
  days before it. 近 30 天, 近 90 天 and 全部 when the history is longer than the range; it opens on the shortest range
  with any fill.
- **Unknown is not zero.** A day the engine did not roll up has no bar and its tooltip says unknown; a day whose
  window did not cover the whole day is drawn lighter and its amounts are lower bounds; the note under the chart
  counts both. A day with a roll-up and no such fill has no bar either, and its tooltip says that instead. The caveat
  says this is fills of $2,000 or more, not all volume.
- **What it counts.** 5- and 15-minute up/down markets are included, with their own line in the tooltip. A category
  follows the event, as on the category pages, so a market whose event has no category yet counts in none. A
  market's chart starts on its first day with such a fill.
- **Under it.** `lib/volumeHistory.ts` reads `market_daily` only. `/api/volume` (the site, or `?cat=`) and
  `/api/market/[conditionId]/volume` keep 10-minute reads and packed responses (about 10.6 KB, 2.3 KB gzipped, for 77
  days), cacheable for 5 minutes, with the dashboard routes' limiter (60 a minute per IP, 600 globally) and the market
  card's per-subject one. `FlowBars` gains stacked segments in its one-sided mode.
- **Phones.** On `FlowBars` a tap's reading now stays until focus leaves the chart instead of vanishing as the finger
  lifts, and a scroll that starts on the chart clears it; the tooltip is kept inside the whole chart rather than the
  plot, so on a 320 px screen it no longer runs out of the card. This applies to `/flow` and `/wipeouts` too. On
  `/pulse`, the "Data through … accumulated" tag in the header wraps instead of widening the page at 320 px in English,
  which it did before.
- **Docs.** `/guide` and `/docs` (with English) for `/pulse`, the category pages and the market card (now nine
  sections), the `/pulse` page description, ARCHITECTURE.md (the read layer, the size note, the limiter list, the
  module list, the dictionary shard count), DESIGN.md (a section on the chart), both READMEs.

**No new page, loop or table; two new endpoints.** The suite is now 5264 tests across 415 files.

### 2026-11-11 — Holder cost distribution on the market card (「持有人成本分布」)

Step G8 of the Coinglass-direction plan (phase 3): the prediction-market counterpart of an exchange's liquidation
heat map. There is no leverage and nobody is liquidated, but every holder has a price at which their position turns
from profit to loss, and the market card already loads the official top 100 holders per side with their entry cost.
This draws that list. Same machine, same process, same SQLite file, and no new upstream request: the chart reads the
list the 03 section loads on click. Nothing here changes a published number, and nothing in it is a signal.

- **One histogram per side.** Between the 03 section's figures and its holder table, each outcome gets a chart on its
  own price: bars are the shares whose average entry (entry cost ÷ shares, fees excluded, the same basis as the P/L
  column) falls in each bucket, the current price is a line, green bars are above water and red ones under. Buckets
  are as fine as the spread allows, from 0.1¢ for an endgame market to 2¢ for one spread across 0–100¢.
- **What is underwater.** Above each chart: the price, the share of the listed shares with a cost basis that is
  underwater with how many holders, and their paper loss. Holders without a cost basis (shares from transfers,
  splits or negative-risk conversions) are counted under the chart, not drawn.
- **What if the price got there.** Hover, tap or arrow-key to a bucket: left of the price it reads as the price
  falling to the bucket's lower edge, right of it as rising to its upper edge. The tooltip gives the bucket's
  holders and shares, the underwater share, holders, shares and paper loss at that price, and how many more or fewer
  than now.
- **Said, not implied.** The note strip says the chart covers only the list (so the underwater share is the top
  100's, not the market's) and only holders with a cost basis. A settled market draws no chart.
- **Under it.** The holder view's sides carry their price from the same snapshot (the median of value ÷ shares
  across the list) on the internal route; the contract endpoint `/api/market-card/{cid}/holders` is unchanged.
- **Docs.** `/guide` and `/docs` (with English), ARCHITECTURE.md, DESIGN.md (a section on the chart), both READMEs.

### 2026-11-11 — Settlement wipe-outs (「结算清零」)

Step G26 of the Coinglass-direction plan (phase 3): the prediction-market counterpart of an exchange's liquidations
page. A prediction market has no leverage and nothing is liquidated; the nearest thing is a settlement, when the
losing side's shares go to zero and what its holders paid for them is gone. The engine has kept that record since
2026-11-10 (one row per settled market with $100,000 or more of lifetime volume, the losing side's top 100 holders),
but no page read it. Same machine, same process, same SQLite file: no new table, column or loop. Nothing here
changes a published number, and nothing in it is a signal.

- **Four figures.** `/wipeouts` opens with the entry cost the losing side of the window's settled markets had paid,
  against the span of the same length before it; how many markets settled (and how many lists were never read); how
  many holders were wiped out (and how many markets had a full list of 100); and the largest single loss, with the
  wallet and the market. The window is measured by settlement time and ends at the record's latest pass, so the
  figures hold still between two 10-minute passes; an amber callout says when the record has not completed a pass for
  40 minutes.
- **Lower bounds are said.** A full list counts only its 100 holders, a holder without a known cost (shares from a
  transfer, split or negative-risk conversion) adds no cost, a window can reach back before recording began or across
  a stretch the engine never listed, and markets after the record's cursor are still being read. Each makes a figure
  a lower bound, marked `≥`, and the page says which. A market whose list was never read is unknown, not zero.
- **Over time.** One chart of the cost wiped out, per hour over the last 24 hours or 7 days, per day over 30 days and
  per UTC day over all of it once there are 30 days, in red; spans only partly recorded are lighter. `FlowBars` gained
  a one-sided mode for it (`/flow` is unchanged).
- **By category, and the largest losses.** The window's markets added up by their event's category with the site
  total underneath (clicking a category filters the market table, as on `/flow`), and the 20 largest losses one
  wallet took in one market across the site, the first 10 shown, with a grey 两边都有 tag when the wallet also held
  the winning side.
- **The markets.** One row per market that settled in the window: when, which outcome lost and which won, the cost
  wiped out (and for how many holders the cost is known), holders and shares, the largest loser and the lifetime
  volume; sorted by the cost, with the sort and search in the address.
- **What the filter bar does.** The window governs everything except the chart, which has its own control; category
  and the watchlist narrow the market table only; the minimum size is about fills and the page has none, so it is not
  read.
- **No upstream cost per visitor.** `/api/wipeouts` reads local tables and serves one packed 30-second response per
  window (about 22 KB gzipped for the 24-hour window over 151 markets and 33 days of records in a seeded database), with
  the dashboard routes' limiter (60 a minute per IP, 600 globally). Its ETag keeps the stale flag, so a stopped engine
  reaches the page.
- **Around it.** The page is the fourth in the 资金 menu, and joins the sitemap, `llms.txt`, the page metadata and the
  Discord services menu. That menu now lists page entries one line each, label and link, in a section of their own,
  with the bot-answered services and their commands above: with two lines a page it would have run past the 1,900
  characters a reply is cut at. `/docs` and `/guide` have a section for it, with English, and the docs' 按目标找页面
  list points to it.
- **Docs.** ARCHITECTURE.md (the read layer, the size note, the limiter list, the module list, the dictionary shard
  count), DESIGN.md (a section on the page), both READMEs, `docs/discord-setup.md`.

### 2026-11-11 — A 资金 group in the top bar (「资金」导航组)

Step ⑧b of the Coinglass-direction plan: the nav the plan drew, 总览 then 市场, 资金, 鲸鱼, 信号与战绩 and 帮助. The
three money pages went up one at a time today (尾盘年化与加总偏离, 未平仓量, 资金流向) and sat in the 市场 menu,
because one more dropdown did not fit the English top bar at the widths it used then. Now they have their own group.
No route, page or number changes.

- **The group.** 资金 (Money in English) sits between 市场 and 鲸鱼 with 未平仓量, 资金流向 and 尾盘年化与加总偏离, in
  the plan's order. 市场 keeps 全市场总表, 事件总表, 品类看板, 热力图, 结算与开赛日历 and 市场脉搏.
- **The drawer takes over earlier.** The nav is 60px wider in Chinese (391px) and 78px in English (528px). Measured on
  an ordinary page, a signed-in 12-character name was cut at the old breakpoints from 901px to 925px in Chinese and
  from 1041px to 1095px in English, where at 1041px even Sign in was cut. The drawer now takes over at 940px in
  Chinese and 1110px in English; at 941px and 1111px the name is whole and the search entry has 47px for its
  magnifier.
- **One more step for the search entry.** Before it shrinks to the magnifier it now drops the `/` key and keeps the
  word: 搜索 from 72px, Search from 90px. On an ordinary page at desktop widths that is what a signed-in Chinese
  visitor (82px) and a signed-out English visitor (98px) see; without it both would have had the magnifier alone.
- **The drawer.** It lays out at most one column per group, so from 896px the five groups fill one row instead of
  leaving an empty sixth column, and a link whose English name wraps gets 6px above and below, so two wrapped names
  no longer read as one. On a phone the sheet is still two columns and is four rows of links taller (17 instead of
  13); it scrolls as before.
- **/docs** lists the three pages under a 资金 heading of their own, in the top bar's order.
- **Docs.** DESIGN.md (the search entry's steps, the responsive table, the top-bar measurements redone with the new
  nav), both READMEs.

### 2026-11-11 — Money flow (「资金流向」)

Step ⑧ of the Coinglass-direction plan (phase 3, G14 and G15): the prediction-market counterpart of an exchange's
taker buy/sell volume and its long/short ratio. The site has counted every fill of $2,000 or more per hour, market and
size since #88, with smart money and fresh wallets as overlays, but only per market and with buys and sells summed
into one figure; no page showed which way the site's large-trade money went, or which side the pool and the large
holders were on. Same machine, same process, same SQLite file: nine new columns on one table and no new loop or
table. Nothing here changes a published number, and nothing in it is a signal.

- **Four figures.** `/flow` opens with the window's large-trade buys plus sells (the filter bar's minimum size and
  up), the share of them that were buys, and the net buys of smart money and of fresh wallets (fills of $2,000 or
  more). An hour not read in full makes them lower bounds, and the page says how many hours are missing.
- **Which way the money went.** One chart of taker buys up and sells down, per hour over the last 24 hours or 7 days,
  per day over 30 days, and per UTC day over all of it once there are 30 days, for large trades, smart money or
  fresh wallets. A period that is only a lower bound (an hour not read in full, a part before recording began, a day
  not over yet) is drawn lighter.
- **By category.** The listed markets added up by category, with what the market table leaves out (markets that fell
  out of the top 1,000, the smaller markets outside the snapshot dictionary, the short-window markets) and the site
  total underneath, so the rows add up to the site. Clicking a category is the same as picking it in the bar.
- **Two views of the markets.** 资金流向: the net flow toward each market's first outcome, the large trades and their
  buy share, and the two overlays' net flow. 多空比: the pool's holdings on each side, its share on the first outcome
  by value and by wallets, the large-trade flow's share toward it, and the top 100 holders on each side, read from
  Polymarket only when the visitor asks for that row (the market card's holders read: two requests, its cache and
  limiter).
- **What the filter bar does.** The window governs everything except the chart, which has its own control; the
  minimum size governs the large-trade layer, the chart included; category and the watchlist narrow the market table
  only.
- **The columns.** `series_flow_hour` keeps, per hour, the taker buys of the $2,000, $10,000 and $50,000 lines and the
  site-wide fills, dollars and buys of the smart-money and fresh-wallet overlays, written by the same recomputation
  as the rest of the row. An older file gets the nine columns when it is opened, and the hours already stored are
  filled in from the per-market buckets in the same pass, so the chart has the whole history from the start.
- **No upstream cost per visitor.** `/api/flow` reads local tables and serves one packed 30-second response per
  window and minimum size (about 88 KB gzipped for the 24-hour window over 940 markets and 35 days of hours in a
  seeded database), with the dashboard routes' limiter (60 a minute per IP, 600 globally).
- **Around it.** The page joins the 市场 menu after 未平仓量, the sitemap, `llms.txt`, the page metadata and the
  Discord services menu. `/docs` and `/guide` have a section for it, with English, and the docs' 按目标找页面 list
  points to it.
- **Docs.** ARCHITECTURE.md (the read layer, the new columns, the size note, the limiter list), DESIGN.md (a section
  on the page), both READMEs.

### 2026-11-11 — Open interest (「未平仓量」)

Step ⑦ of the Coinglass-direction plan (phase 3, G10, G11 and G12): the prediction-market counterpart of an exchange's
open-interest page and its ETF flow chart. The site has stored Polymarket's site-wide open interest and the PUSD
supply every 10 minutes, and each of the 500 most traded markets' open interest every hour, but no page showed the
site-wide figures over time or compared the markets' hourly readings across the site. Same machine, same process, same SQLite file: no new table, column or
loop, one new read layer. Nothing here changes a published number, and nothing in it is a signal.

- **Four figures.** `/oi` opens with site-wide open interest and the PUSD supply, each against the reading one window
  back (1 hour, 4 hours, 24 hours or 7 days, from the filter bar), the binary markets listed with their share of the
  site, and their combined change with how many read as new money, money out or changing hands.
- **The site-wide trend.** Two charts, open interest and PUSD: the reading as a line, the net change of each hour or
  day as bars under it (the period's last reading minus the previous one's), over the last 24 hours, 7 days or 30
  days, and all of it once there are 30 days. Days are the visitor's own, except in 全部 (UTC). The upstream gives only
  the present, so the trend starts when this site started recording, and the page says when; until there are 3 days
  of readings the charts open on 24 hours.
- **Which markets take money in.** One row per binary market among the 500 most traded with a reading from the last
  2.5 hours: open interest, its change in dollars and percent against the hourly reading one window back, the volume
  over the same span (the snapshot's cumulative volume, every trade) and change ÷ volume, read as new money, mixed,
  changing hands or money out on the same lines as Market Pulse's daily board. A table by category adds them up.
  Negative-risk markets are counted but not listed: their readings move with the price.
- **What the filter bar does.** The window governs every change on the page except the charts; category and the
  watchlist narrow the market table and its figures only. Clicking a category in the table is the same as picking it
  in the bar.
- **No upstream cost per visitor.** `/api/oi` reads local tables once every 30 seconds and serves one packed response
  (about 35 KB gzipped for 300 markets and 40 days of readings in a seeded database), with the dashboard routes'
  limiter (60 a minute per IP, 600 globally).
- **Around it.** The page joins the 市场 menu after 尾盘年化与加总偏离, the sitemap, `llms.txt`, the page metadata and the
  Discord services menu. `/docs` and `/guide` have a section for it, with English, and the docs' 按目标找页面 list
  points to it.
- **Docs.** ARCHITECTURE.md (the read layer, the size note, the limiter list), DESIGN.md (a section on the page), both
  READMEs.

### 2026-11-11 — Large trades by size and by hour of the week (「大单金额分档、鲸鱼时段热力」)

The second half of step ⑥ of the Coinglass-direction plan (phase 3, G22 and G9): the prediction-market counterpart
of an exchange's order-size split and its trading-hours heat map. The site already counted every large fill per hour,
but only split it at $10,000 and $50,000, per market, and nothing showed when in the week large trades happen. Same
machine, same process, same SQLite file: eight new columns on one table and no new loop or table. Nothing here
changes a published number, and nothing in it is a signal.

- **Four more lines per hour.** The hourly whale-flow record (`series_flow_hour`) now keeps, for the whole site, the
  fills and dollars of the hour's trades of at least $10K, $50K, $100K and $1M, written by the same recomputation as
  the hour's total. An older database gets the columns when it is opened: the $10K and $50K lines of the hours
  already stored are filled in from the per-market buckets of the same fills, and the $100K and $1M lines stay empty
  for them, since nothing split there before.
- **Large trades by size.** A panel at the top of `/whales` splits taker fills of $2,000 or more across every market
  into five tiers ($2K–10K, $10K–50K, $50K–100K, $100K–1M, ≥ $1M), with the fills, the dollars and the share of
  each, over the 1-hour, 4-hour, 24-hour or 7-day window of the filter bar. It is the same source as the home page's
  大单成交 24h.
- **Whale hours.** Beside it, the 7 days × 24 hours of a week in the visitor's own time zone, each cell the dollars
  of large trades in that hour from the filter bar's minimum size ($2K, $10K or $50K): the average of the last 4
  weeks, or the last 168 hours one by one. The browser folds the hourly figures, so a daylight-saving week needs no
  special case.
- **Whole hours, honest bounds.** Both panels end at the newest clock hour read in full and say which, so "1h" is
  that hour, not a rolling 60 minutes. An hour that was not read in full is never passed off as one or as 0: the
  figures become lower bounds (`≥`) and the note says how many hours are missing, or from which hour the five tiers
  began. When the newest whole hour is more than 90 minutes old, an amber callout says when the readings stopped.
- **Cheap to serve.** The reader takes at most 672 rows of one table and adds about 8 KB to the gzipped `/api/whales`,
  which keeps answering polls with 304s between whole hours.
- **Around it.** The filter bar on `/whales` gains 时间窗 and 最小金额 for the two panels (品类 still governs the pool
  view only). `/docs`, `/guide`, the page description and `llms.txt` mention the panels, with English.
- **Docs.** ARCHITECTURE.md (the four lines and how an older file gets them, the reader, the size note, the module
  list), DESIGN.md (the panels), both READMEs.

**No new page, endpoint, loop or table; eight new columns.** The suite is now 5058 tests across 399 files.

### 2026-11-11 — Whale rankings (「鲸鱼排行」)

The first half of step ⑥ of the Coinglass-direction plan (phase 3, G19): the prediction-market counterpart of a
trader leaderboard. The site follows a pool of smart-money wallets, but no page listed them side by side with how they
did lately, what they hold now and where they stand on Polymarket's own boards. Same machine, same process, same SQLite
file: one new table, two new columns and one new loop in the engine process. Nothing here changes a published number,
and nothing in it is a signal.

- **The pool, side by side.** `/whales` lists every wallet in the smart-money pool with this site's score, its P&L
  over the last 7 and 30 days, net and all-in P&L, win rate (with the settled count) and ROI, its current exposure
  (the value of its open positions in the hourly holdings snapshot, with the position count), the category holding
  most of it (with its share) and its ranks on the official boards. By default it sorts by score.
- **7 and 30 days.** The wallet-stats read now asks `/v2/user-pnl` for a month of daily points instead of a week
  (`interval=1m`), still one request a wallet. Every point is cumulative through its own time, so the net P&L, the
  all-in P&L and the income tag read the same as before. The change over 7 and 30 days is the newest point minus the
  last point at or before the boundary (or the curve's first point when it starts within 36 hours after it), cached in
  `wallet_stats.pnl_7d` / `pnl_30d`. A wallet whose curve does not reach that far back reads `—`, and so does a row
  cached before this change until its next refresh. Stats are refreshed on several paths, not on a timer, so a
  reading more than 36 hours old says when it was taken. The upstream canary's user-pnl probe now warns when the
  curve spans less than 25 days, which is what a dropped month window would look like.
- **Polymarket's own boards.** A new engine loop reads Polymarket's daily, weekly, monthly and all-time profit boards
  every 10 minutes, the first 100 rows of each (four requests a pass), into `official_board`; a board that fails to
  read keeps its previous rows. The other four views of `/whales` list them, each wallet marked with how this site
  sees it (whitelist, pool, candidate or not tracked) and its score, market makers tagged, and pool wallets with
  their exposure and main category. A board's P&L is Polymarket's: the marked change net of flows on the daily,
  weekly and monthly boards, the realized ledger on the all-time one; volume is in shares. A board not read for 40
  minutes is marked on the page, and the 行情快照 card on `/manage` shows each pass and turns amber.
- **Honest blanks.** Exposure is `—` when the snapshot never read the wallet (market makers are not read, and a new
  pool wallet waits for the next hour), $0 when it read the wallet and found nothing, and a lower bound (`≥`) when only
  the 200 largest positions were read. Auto-generated names are not shown.
- **No upstream cost per visitor.** `/api/whales` reads local tables once every 30 seconds and serves one packed
  response (about 21 KB gzipped for 100 pool wallets and the four boards in a seeded database, 34 KB for a
  300-wallet pool), with the dashboard routes' limiter (60 a minute per IP, 600 globally). Category (pool view only,
  by main category) comes from the filter bar; the view, the search box and the sort live in the URL.
- **Around it.** The page joins the 鲸鱼 menu right after 组合单雷达, the sitemap, `llms.txt`, the page metadata and
  the Discord services menu. `/docs` and `/guide` have a section for it, with English, and the docs' 按目标找页面 list
  points to it.
- **Docs.** ARCHITECTURE.md (the stats read's window, both modules, the loop, the table, the size note, the limiter
  list), DESIGN.md (a section on the page), both READMEs.

**One new page, one new endpoint, one new loop and one new table (108 now).** The suite is now 5036 tests across
397 files.

### 2026-11-11 — An events board (「事件总表」)

The fifth topic page of the Coinglass-direction plan (phase 3, G24). `/markets` lists markets, and its 按事件 view
adds up the markets in that table, with the event's volume and open interest beside them; nothing showed which outcome
leads an event, how many outcomes a negative-risk event really has, or how far its set lands from $1 next to its
volume. Same machine, same process, same SQLite file. No new
table, no new loop and no new upstream request: the page reads the 5-minute snapshot, whose rows already carry their
event's figures, and the set sums the endgame-yield loop reads every 10 minutes. Nothing here changes a published
number, and nothing in it is a signal.

- **One row per event.** `/events` lists every event with at least one market in the latest snapshot (short-window
  markets left out): its number of markets, the leading outcome and its price, the set-sum gap, and Polymarket's own
  24-hour volume, open interest and liquidity for the whole event, which count markets outside the top 1,000 too,
  with the earliest end. By default it sorts by the event's 24-hour volume.
- **Who leads.** For a negative-risk event, the outcome with the highest displayed price, picked from the whole set
  when the loop read it in the last 30 minutes (the 150 negative-risk events with the most volume) and from the
  snapshot's markets otherwise, which the tooltip says. For any other event, the higher-priced side of its busiest
  market in the snapshot; when the event has several markets, the cell names that market and links to its card.
- **Market count.** A negative-risk event with a set reading counts the set's open outcomes, with how many are in the
  snapshot underneath when the two differ; any other event counts only its markets in the snapshot, so a quiet market
  outside the top 1,000 is not counted, as the column's tooltip says.
- **Set sums.** The larger of buying every outcome's Yes at the ask and selling every one at the bid, against $1 and
  after each outcome's taker fee: the same reading and the same rules as `/yield`, with the same tags (负风险,
  可再加选项). A `—` says in its tooltip whether the event is not negative-risk, was not read, or has incomplete
  quotes.
- **No upstream cost per visitor.** `/api/events` reads local tables once every 30 seconds and serves one packed
  response (about 79 KB gzipped for 594 events in a seeded database with random market ids), 304 between snapshot
  rounds, with the dashboard routes' limiter (60 a minute per IP, 600 globally). Category and watchlist only come
  from the filter bar (an event is watched when any of its markets is), and the table has its own search box with
  the `/markets` rule; all of it is applied in the browser, and the search and the sort live in the URL.
- **Around it.** The page joins the 市场 menu right after 全市场总表, the sitemap, `llms.txt`, the page metadata and
  the Discord services menu. `/docs` and `/guide` have a section for it, with English, and the docs' 按目标找页面 list
  points to it.
- **Docs.** ARCHITECTURE.md (the reader, the size note, the limiter list), DESIGN.md (a section on the page, the
  filter bar's page list), both READMEs.

**One new page and one new endpoint; no new table (still 107).** The suite is now 4978 tests across 393
files.

### 2026-11-11 — Endgame yield and set sums (「尾盘年化与加总偏离」)

The fourth topic page of the Coinglass-direction plan (phase 3, G16 and G17): the prediction-market counterpart of a
funding-rate table. Nothing on the site said what a nearly decided market still pays, or whether the prices of a
negative-risk event's outcomes add up to $1. Same machine, same process, same SQLite file: one new table and one new
loop in the engine process; the endgame yields themselves are computed from the 5-minute snapshot at read time.
Nothing here changes a published number, and nothing in it is a signal or advice.

- **Endgame yield.** `/yield` lists the snapshot's markets whose leading side shows 90¢ or more, that are accepting
  orders and have a stated end time: the entry (the leading side's ask), the return after the taker fee (rate × p ×
  (1 − p) a share, from gamma's fee schedule), the time to the end and the simple annual rate, the dollars offered
  within 1¢ of the best ask, whether it is a negative-risk market, and its resolution stage as on the calendar, with a
  warning when the proposal names the other side. By default only markets at least a day from their end are listed
  (1 天以上 / 7 天以上 / 全部): closer than that, a cent of spread annualizes into thousands of percent. Markets with
  no usable ask are counted, not listed. The page says what the rate leaves out: a resolution later than the end, and
  losing almost the whole stake if the leading side loses.
- **Set sums.** For the 150 negative-risk events with the most volume, what buying one Yes share of every outcome at
  the ask costs and what selling one of each at the bid brings in, against $1, and the larger of the two gaps after
  each outcome's taker fee. A missing bid counts as 0, so the sell side is a lower bound; a set with any ask missing
  has no buy side; events that can still add outcomes are flagged, since a full set there is not guaranteed to be
  worth $1. Only best prices are read, not the size behind them.
- **A new loop and table.** Every 10 minutes (350 seconds past the mark, at most 270 seconds a pass) the engine asks
  gamma's `/events/keyset` for those 150 events, ten at a time, into `neg_risk_sum`, and reads CLOB `/book` for the
  leading side of the 300 endgame markets with the highest annual rate into five new `book_*` columns of
  `market_latest` (50 ms apart, far under the route's 1,500 per 10 seconds). The snapshot now also stores both
  outcomes' CLOB token ids (`token0`, `token1`). The columns are added to an existing database in place. No heartbeat,
  like the other display loops: the 行情快照 card in `/manage` shows the last pass and turns amber after 40 minutes
  without one, and the page stops listing books and sums older than 30 minutes.
- **No upstream cost per visitor.** `/api/yield` reads local tables once every 30 seconds and serves one packed
  response (about 21 KB gzipped in a seeded database), with the dashboard routes' limiter (60 a minute per IP, 600
  globally). The filter bar's category applies to both tables and watchlist only to the endgame table, in the
  browser.
- **Around it.** The page joins the 市场 menu after 结算与开赛日历, the sitemap, `llms.txt`, the page metadata and the
  Discord services menu. `/docs` and `/guide` have a section for it, with English, and the docs' 按目标找页面 list
  points to it.
- **Two fixes at 320px.** On a 320px phone the top bar (wordmark, clock, search and menu buttons) was 12px wider than
  the screen, so every page scrolled sideways; up to 340px the wordmark is now a size smaller and the gaps 6px. And a
  table's sort dropdown on a phone did not shrink with its row, so `/markets` and the dashboard's market table, whose
  量比 option is long, made the page another 25px wider; it shrinks now.
- **Docs.** ARCHITECTURE.md (the reader, the loop and its schedule, the new columns and table, the size note, the
  limiter list, the table count), DESIGN.md (a section on the page, the 340px row, the phone sort dropdown), both
  READMEs.

**One new page, one new endpoint, one new loop and one new table (107).** The suite is now 4949 tests across 390
files.

### 2026-11-11 — A heat map page (「热力图」)

The third topic page of the Coinglass-direction plan (phase 3, G6 and G7). The dashboard's heat map showed the
largest markets by 24-hour volume colored by price change, and nothing showed when each category trades. Same
machine, same process, same SQLite file. No new table and no new loop: the page reads what the first batch of this
plan records (the 5-minute snapshot with its cumulative volume, the daily bars, the flow buckets, the hourly open
interest) and the daily market aggregate. Nothing here changes a published number, and nothing in it is a signal.

- **A grouped heat map.** `/heatmap` draws up to 150 markets, one tile each, grouped by category (by subcategory once
  a category is picked); each group's title carries its total and picks the category. Tiles are sized by 24-hour
  volume or open interest and colored by the price change over the filter bar's window or by the change in open
  interest (money in is green, money out red). A neg-risk market has no comparable open interest, so it is left out
  when sizing by it and grey when coloring by it; open interest has no 7-day change, so 7 日 colors by 24 hours and
  says so. How many tiles are drawn depends on the space: about 40 on a phone.
- **When each category trades.** Under the map, a grid with a row per category (per subcategory once one is picked)
  and a column per clock hour of the last 48 hours or per UTC day of the last 30, showing volume or large trades at
  the filter bar's minimum size. Each row is shaded against its own largest cell, in grey since an amount has no
  direction; the totals on the right compare categories, and categories past the eleventh fold into a last row.
  Hourly volume is the difference in cumulative volume between the snapshot rounds at two clock hours and daily
  volume the difference of daily bars; hourly large trades come from the flow buckets and daily ones from the daily
  aggregate, which also counts small markets, and the page says the two spans do not measure the same thing.
- **Honest about coverage.** A column with no reading is hatched, not 0: the engine was down, that snapshot round did
  not finish, or the site had not started recording (the strip under the grid says since when). A column read only in
  part (an hour of flow not read to its end, a day whose window missed midnight) has an amber outline, and it and the
  totals are lower bounds (≥). A market whose event this site never looked up counts in no category.
- **The filter bar** applies in full: the category picks the map's markets and the grid's rows, watchlist only
  narrows the map alone (the watchlist stays in the browser: the page then builds tiles from `/api/markets`), the
  window colors the map and the minimum size sets the grid's large-trade floor.
- **No upstream cost.** `/api/heatmap?cat=` reads the database once every 30 seconds and serves a packed response per
  category (7 to 19 KB gzipped), 304 while nothing changed, with the dashboard routes' limiter (60 a minute per IP,
  600 globally). Finished hours and days are kept in the process, so a warm read takes about 30 ms.
- **Around it.** The page joins the 市场 menu after 品类看板, the sitemap, `llms.txt`, the page metadata and the
  Discord services menu; the heat maps on the dashboard and the category pages link to it (完整热力图 →), a
  category page with its category. `/docs` and `/guide` have a section for it, with English, and the docs'
  按目标找页面 list points to it.
- **Docs.** ARCHITECTURE.md (the reader, the route, the size note, the limiter list), DESIGN.md (a section on the
  page: the grouped map and the grey grid), both READMEs.

**One new page and one new endpoint, no new table (still 106).** The suite is now 4885 tests across 382 files.

### 2026-11-11 — Category boards (「品类看板」)

The second topic page of the Coinglass-direction plan (phase 3, G23). The dashboard's money-by-category table showed
how much each category traded against a day earlier, and clicking a name narrowed the dashboard to it; there was no
place for everything about one category at once. Same machine, same process, same SQLite file. No new table and no
new loop: both pages read what the first batch of this plan records (the 5-minute snapshot, the hourly category
totals, the flow buckets, the settlement wipe-out record) and the holdings snapshot. Nothing here changes a published
number, and nothing in it is a signal.

- **Every category in one table.** `/category` lists the categories of the newest snapshot round with their market
  and event counts, 24-hour volume and its share of the total, and open interest (counted once per event), each
  against the clock hour 24 hours earlier; how many markets rose and fell over 24 hours (±0.5¢ is flat); large fills
  over the last 24 whole hours, buys and sells added together, since net flow points at each market's own first
  outcome and does not add up across markets; the smart-money pool's holdings; and the category's top market. The
  three largest subcategories are named under each category.
- **A page per category.** `/category/<name>` (the category in lower case with dashes, so `/category/pop-culture`)
  has six figures and then, for that category only: movers and volume surge, the markets the pool holds most heavily
  (the holdings page's ranking), the whale feed, the heat map, the next 24 hours, the markets settled in the last 7
  days with the losing side's holders and entry cost, its subcategories against a day earlier, and its rows of the
  all-markets table. A row of categories under the heading switches between them. An address that names no category
  gets a page that says so, not a 404, since categories come and go.
- **Honest about coverage.** A market's category is its event's; a market whose event this site never looked up
  counts in no category. Holdings older than 3 hours are not used, and the page says so. A loser count or cost taken
  from a full top-100 list is marked ≥, and so is a cost some holders lacked. The settlement record's start and the
  spans it missed within the week are named under the list.
- **The filter bar** gives a category page only the window and the minimum size, for the movers, the heat map, the
  feed and the table. The category comes from the address: switching it on that page does not change the category
  remembered for the other pages, and the panels' "see all" links carry the category, window and minimum size to
  `/markets` and `/calendar`.
- **No upstream cost.** `/api/category` reads the database once every 30 seconds for all categories and serves a
  packed response per category (2 to 3 KB gzipped), 304 while nothing changed, with the same limiter as the
  dashboard's routes (60 a minute per IP, 600 globally). The category page's movers, heat map, calendar and table
  come from `/api/overview?cat=`, the dashboard's own cached route.
- **Around it.** The pages join the 市场 menu after 全市场总表, the sitemap (the table only, since categories come and
  go), `llms.txt`, the page metadata (each category page has its own title and canonical) and the Discord services
  menu; the dashboard's money-by-category panel links to it. `/docs` and `/guide` have a section for it, with
  English, and the docs' 按目标找页面 list points to it.
- **Docs.** ARCHITECTURE.md (the reader, the route, the limiter list), DESIGN.md (a section on the category pages,
  with the dashboard panels reused under a scope), both READMEs.

**Two new pages and one new endpoint, no new table (still 106).** The suite is now 4849 tests across 378 files.

### 2026-11-11 — A settlement and game calendar (「结算与开赛日历」)

The first topic page of the Coinglass-direction plan (phase 3, G25). The dashboard already showed the next 24 hours;
there was no place to see the week ahead, or every market that is stuck between a proposal and a result. Same
machine, same process, same SQLite file. No new table and no new loop: the page reads the 5-minute snapshot that the
first batch of this plan fills and the resolution check the holdings page has run since round two. Nothing here
changes a published number, and nothing in it is a signal.

- **The next 7 days.** `/calendar` lists the markets that end and the games that start over the next 7 days, one row
  per event per day: a game at its start time, any other market at its stated end time. Each row has the time, how
  long until then, the leading outcome (the higher-priced side, or the highest-priced outcome of a neg-risk event),
  the event's 24-hour volume and its open interest. Sorted by day and, within a day, by open interest; a date strip
  picks one day and a switch shows only ends or only game starts. Days follow the visitor's own time zone, which the
  page names.
- **What is being resolved.** A second table lists every market of the snapshot that sits in a UMA challenge window,
  has been challenged, or has gone to a UMA vote, by open interest. For the markets this site tracks (the top of the
  holdings board, checked every 10 minutes) it adds the proposed outcome and upstream's expected resolution time;
  for the rest it shows gamma's status, which tells only proposed from challenged. A check over 30 minutes old is not
  used, and the table says so. A market the check saw resolved is dropped even while gamma still says proposed.
- **The filter bar** gives this page category and watchlist only, applied in the browser: the calendar looks ahead,
  so the window and the minimum size do not apply. The day, the switch and both sorts are written into the URL.
- **No upstream cost.** `/api/calendar` takes no parameters and serves one cached, gzipped response for 30 seconds,
  with an ETag that does not change while the calendar does not, so the page's minute-by-minute refresh is usually a 304. Same limiter as the dashboard's routes (60 a minute per IP, 600 globally).
- **A proposal is not the result.** Nothing on the page enters alerts, the track record, scores or the signal bus,
  and the page says so.
- **Around it.** The page joins the 市场 menu after 全市场总表, the sitemap, `llms.txt`, the page metadata and the
  Discord services menu; the dashboard's next-24-hours panel links to it. `/docs` and `/guide` have a section for it,
  with English, and the docs' 按目标找页面 list points to it.
- **Docs.** ARCHITECTURE.md (the reader, the route, the limiter list), DESIGN.md (a section on the calendar, and the
  left-aligned two-line cell), both READMEs.

**One new page and one new endpoint, no new table (still 106).** The suite is now 4812 tests across 374 files.

### 2026-11-11 — One filter bar for the market pages, and a volume-surge list (「全局筛选条、放量榜」)

The fifth and last page-layer step of the Coinglass-direction plan (phase 2). The dashboard and the all-markets table
each had their own idea of a window and an amount: the feed looked back 24 hours from $10,000, the table's net flow 24
hours from $2,000, and a category picked on one page was gone on the next. They now share one bar under the top bar,
written into the URL and remembered on the device. Same machine, same process, same SQLite file. No new table, no new
loop and no new page: every new reading is computed from tables the first batch of this plan fills. Nothing here
changes a published number, and nothing in it is a signal.

- **One bar, four controls.** 品类 (category), 时间窗 (window: 1h, 4h, 24h, 7 日), 最小金额 (minimum size: $2,000, $10,000 or
  $50,000 per fill, the three lines the flow buckets are stored at, so each choice is a recorded figure) and 只看自选
  (watchlist only). Category and watchlist decide which markets are listed; the window decides how far back a change
  or a sum looks; the minimum size is the floor of net flow and of the feed. Site-wide figures (the six KPI cells,
  money by category) do not follow it. A chip on the bar lists, page by page, what follows it and what does not.
- **It stays put.** The state is in the URL (`cat`, `win`, `min`, `watch`), so a link opens the same view, and in
  `localStorage`, so it survives a page change and a return visit. A link with filter parameters sets the whole
  filter; `cat=all` clears it. On a phone the bar folds into one row with a 筛选 button.
- **The watchlist still never leaves the browser.** Watchlist only is applied in the browser on both pages; no request
  carries the watchlist's market ids. Under it the dashboard fetches the whole board and ranks its lists itself, with
  the same function the server uses.
- **On the dashboard** the movers, the heat map, the calendar, the whale feed and the table preview follow the bar.
  Movers gained 4-hour and 7-day windows (the bar's window, beside the panel's own 5 and 30 minutes), and the heat map
  colors by the bar's window with a scale that widens with it (±3¢ for 1h up to ±20¢ for 7 days). Clicking a
  category's name in the category table sets the bar's category. Panels whose numbers belong to the previous filter
  are dimmed until the new ones arrive.
- **Volume surge (G4).** A second list in the movers panel: 24-hour volume as a multiple of the 7-day daily average,
  from gamma's `volume24hr` and `volume1wk`. Ranked only above 1×, from $10,000 of 24-hour volume, and not for new
  listings (7-day volume at 95% or more of lifetime volume), whose ratio says nothing. The most it can be is 7×.
  `/markets` has the same ratio as a 量比 column (hidden by default, shown when the table is sorted by it), greyed and
  unsorted where it is not ranked.
- **On `/markets`** category and watchlist pick the rows, and window and minimum size set what the net-flow column and
  the large-trades total add up; the header says which span is in use, and when that span holds hours not read in full
  (the site has recorded less than 7 days, or an hour was missed), the total says how many were. New 4-hour change
  column from this site's own snapshots; the change column of the picked window shows by default, and the column being
  sorted always shows. The category dropdown counts the same markets on both pages.
- **Changed: the whale feed's floors.** They are now the bar's three ($2,000, $10,000, $50,000); $1,000 and $100,000
  are gone, and the default moved from $10,000 to $2,000 with the bar's default. Large trades in the feed are still
  only the fills the engine recorded at its alert threshold ($10,000 by default), so a lower floor adds other kinds of
  action, not smaller fills, and the panel now says so.
- **No upstream cost.** `/api/overview` takes `cat`, `win` and `min`, `/api/markets` takes `win` and `min`, and
  `/api/whale-feed` takes `win`, `cat` and `wide`; an unknown window or amount is a 400. The overview caches its
  database read per window and amount, and the ranking per category on top of it, so a category never costs a second
  read. The feed is now packed and gzipped once per combination, like the other two.
- **Docs.** ARCHITECTURE.md (the filter rules, the list module, the routes' parameters and caches), DESIGN.md (a
  section on the filter bar, the heat-map scale, the table's column defaults), both READMEs, and the `/docs` and
  `/guide` sections for the dashboard and the all-markets table, with English.

**No new page, no new table (still 106) and no new endpoint.** The suite is now 4771 tests across 371 files.

### 2026-11-11 — Search in the top bar, and a title for every page (「顶栏搜索」)

The fourth page-layer step of the Coinglass-direction plan (phase 2). Until now a visitor who held a Polymarket link
or a wallet address had to know which page takes it: the market card's paste page for a link, the address bar for a
wallet. Search is now in the top bar of every page and takes any of them. Same machine, same process, same SQLite
file. No new table and no new loop: name search reads the snapshot table that the first batch of this plan fills.
Nothing here changes a published number, and nothing in it is a signal.

- **Search is in the top bar of every page.** An entry between the brand and the nav opens a panel on a click, on `/`,
  or on `Ctrl+K` (`⌘K` on a Mac). On a phone it is a magnifier button beside the menu.
- **Paste, and go straight there.** A wallet address, or a block explorer's address page link, opens the wallet
  dossier. A conditionId, or a link to this site's market card, opens the market card. A Polymarket event link opens
  the event page. All of these are recognized in the browser with no request. A Polymarket link to a single market
  carries only a slug, so it asks Polymarket once, when Enter is pressed; when the answer is an event with several
  markets, the panel lists them to pick from. A profile link that carries only a username cannot be resolved, and the
  panel says so and asks for the address.
- **Or type a name.** The words are searched in the 1,000 markets of the latest snapshot round, in the market name,
  the event name and the two slugs, and every word has to appear. Events come first (an event is listed when the table
  holds two or more of its markets), then markets with the price of their first outcome and their 24-hour volume: at
  most 4 events and 8 markets, with a row that opens `/markets` on the same words when more matched. Short-window
  markets rank last. `0x` followed by four or more hex digits also lists up to 5 wallets, from the smart-money pool
  and its candidates, whose address starts that way.
- **What it cannot find, it says.** A market outside the 1,000 cannot be found by name. The empty state, the footer
  and the "nothing found" line all name that scope, and the last one says that the market's Polymarket link still
  opens it. Market names are in English, as Polymarket publishes them.
- **Typing costs Polymarket nothing.** `/api/search` keeps one index in process for 30 seconds and answers each
  request from memory in about 5 ms, with no database read per keystroke. It is the page's own endpoint (240 requests
  a minute per IP, 2,400 globally) and is not part of the keyed contract. `/api/market/resolve` now sets `notFound`
  when Polymarket answered and has no such market, so the panel offers a retry only when the lookup itself failed.
- **Pasted text is never used as an address.** The page a recognized string opens is rebuilt from the recognized
  pieces, and an id returned by an API is checked again before it goes into a path.
- **The paste page left the nav.** `/market` did the same job from one page. It keeps its address and still works. The
  市场 group now holds 全市场总表 and 市场脉搏.
- **Every page has its own title, description and canonical address.** Twenty pages render in the browser and could
  not declare them, so they shared the home page's title and its canonical `/`, which tells a search engine that each
  of them is a copy of the home page. Each now gets them from a small layout file, with the text in `app/pageMeta.ts`,
  and a test walks `app/` and fails when a page has neither. `/manage`, `/me` and `/updown` are marked noindex. Every
  page's `og:url` named the home page as well, and no longer does.
- **The top bar was measured again with the search entry in it.** The entry takes the gap between the brand and the
  nav and shows what fits: the full label, a short one, or the icon alone, chosen by its own width. Nav entries have
  8px of side padding in both languages, the clock gives way at 1,079px (1,060px before), and the English drawer
  starts at 1,040px (1,110px before). Checked in both languages, signed in and out, with a 24-character account name,
  on ordinary and wide pages: nothing overlaps.
- **Fixed: the `/markets` filter box matched letters inside a conditionId.** Typing "fed" listed more than a dozen
  unrelated markets whose 64-digit id happened to contain those three letters. The box now follows the same rule as
  the top-bar search: an id matches only from its start, as `0x` and four or more digits. The bug shipped with the
  table on 2026-11-10.
- **Fixed: opening search from the phone's menu sheet could leave the page unable to scroll.** The sheet and the panel
  each saved and restored the page's `overflow`, and undid each other in the wrong order. They now share one counted
  lock.
- **Fixed: a test that only passed on 2026-11-10.** The in-process storage measurement ignored the injected clock, so
  its test compared a fixed date with the real one and went red when the UTC date changed. Production used the system
  clock on both sides and behaves as before.
- **Docs.** ARCHITECTURE.md (the search read layer and its rules, the route's limiter, page metadata), DESIGN.md (a
  section on search, and the top bar's widths and breakpoints), both READMEs, and `/docs` and `/guide` sections for
  search with English.

**One new page endpoint, no new page and no new table (still 106).** The suite is now 4647 tests across 368 files.

### 2026-11-10 — The home page becomes a dashboard (「首页仪表盘」)

The third page-layer step of the Coinglass-direction plan (phase 2: items G1, G3, G5 and G20, with previews of G2,
G6 and G25). Until now the home page was the large-trade scanner, a table that starts from one fill. It now answers
a wider question first: what is moving on Polymarket right now. Same machine, same process, same SQLite file. No
new table and no new loop: every figure is read from tables the last batches already fill. Nothing here changes a
published number, and nothing on the page is a signal.

- **`/` is a dashboard.** Six figures across the top: site-wide open interest with its change over 24 hours; the
  24-hour volume of the markets in the table (the 1,000 most traded) against the same total 24 hours earlier; large
  fills over the last 24 whole hours ($2,000 or more each); what the smart-money pool added and cut in 24 hours;
  how many markets rose, fell and stayed flat; and how many end or start within 24 hours. Under them, three panels
  side by side (price movers, money by category, a whale feed), then a market heat map beside the next 24 hours,
  then the first 50 rows of the all-markets table with a link to the rest.
- **Price movers (异动榜).** The ten largest price moves over 5 minutes, 30 minutes, 1 hour or 24 hours, in cents.
  The two short windows are this site's own reading: the price in the newest snapshot round minus the price one
  round, or six rounds, earlier. The 1-hour and 24-hour figures are Polymarket's. A 1-hour or 24-hour mover is
  tagged 无大单 when the site read no fill of $2,000 or more in that market over the stretch: a price that moved
  with no size behind it. No tag does not mean there was a large fill. The tag is also left off when the fill
  reading is behind the snapshot or covers too little of the window.
- **Money by category (品类资金分布).** Markets, 24-hour volume and event open interest per category, each one's
  share of volume as a bar, and its volume against the whole hour 24 hours earlier. A row opens `/markets` filtered
  to that category.
- **Whale feed (鲸鱼动作流).** One list, newest first, of six things the site already records on separate pages:
  large fills, smart-money consensus, the pool's position changes (opened, added, cut, exited), combo fills,
  split-order accumulation crossing a tier, and large settled wins. Filter by kind and by amount (from $1,000,
  $10,000, $50,000 or $100,000). It reloads every 30 seconds, with an optional chime on a new row. Each row links to
  its market and its wallet, where it has them, and to the page that holds the full record of its kind.
- **Heat map (市场热力图).** The 40 markets with the most 24-hour volume. Area is volume. Color is the 24-hour
  price change: green up, red down, deeper for a larger move up to ±10¢, grey within ±0.5¢ or with no change from
  upstream. A tile carries its name only when the name fits; the full name and the numbers are in the tooltip.
- **Next 24 hours (未来 24 小时).** The eight largest events that end or kick off, each with its time and how long
  is left, plus how many markets sit in a UMA challenge window and which are disputed.
- **Definitions one click away.** Each panel has a 口径 chip beside its title that opens what its numbers count and
  what they leave out. The strip under a panel is kept for what is missing right now. The page's own chip reads
  研究读数 · 不是信号.
- **When a reading is missing.** A figure the site does not have prints "—", never 0. A comparison with no reading
  24 hours back says so instead of showing a change; a short window whose earlier round was not recorded says so; a
  reading that stopped arriving is marked in amber with the time it stopped at. When the snapshot is stale,
  incomplete or not there yet, a line above the figures says which.
- **On a phone** the page keeps the six figures, the movers, the feed and the table, which draws ten cards first
  with the other forty one tap away. The category panel, the heat map and the next 24 hours are left to wider
  screens.
- **The scanner moved to `/trades`** and is now called 大单流 (Large trades). The page itself did not change. A
  saved or shared link to the old home page that carries a filter (`/?minUsd=50000&hours=6`) is redirected to the
  same filter on `/trades` with a 307; `/` with no scanner filter is the dashboard. The redirect is sent before the
  page starts to render (`proxy.ts`), because a redirect raised inside a streamed page reaches a crawler as a 200
  with a one-second meta refresh.
- **The top bar was regrouped.** One direct link, 总览, then four groups: 市场 (全市场总表, 市场脉搏, 市场卡), 鲸鱼
  (大单流, 拆单累计, 组合单雷达, 聪明钱持仓, 共识 / 分歧, 聪明钱发现, 聪明钱自测), 信号与战绩 (实时告警, 策略中心,
  信号战绩, 市场校准) and 帮助 (使用指南, 说明, API 文档). No page was removed. 使用指南 and 说明 moved from direct
  links into 帮助, and the API reference is in the nav for the first time. The bar is one entry shorter than before,
  which leaves 133px to 185px spare signed out (12px to 48px before) for the search box that comes next.
- **No upstream cost.** `/api/overview` builds everything except the feed from local tables in about 45 ms, caches
  it for 30 seconds and sends it gzipped with a weak ETag (about 70 KB of JSON, 17 KB on the wire), as
  `/api/markets` does. `/api/whale-feed` caches each of its 28 filter combinations for 15 seconds and answers an
  unknown kind or amount with a 400. A visitor's refresh makes no request to Polymarket.
- **Contract.** None of this is part of the keyed contract: both routes are the page's own endpoints, so
  `docs/api-access.md`, the OpenAPI file and the MCP server are unchanged. The Discord `/services` menu lists 总览
  and points 大单流 at `/trades`. `/sitemap.xml` and `/llms.txt` list `/trades`, which has its own title and
  canonical address.
- **Not touched.** The top bar's breakpoints, and the clock that the English bar shows only in its drawer, were set
  for the old nav and stay until the search box is in. The other pages that render in the browser still share the
  site's default title and canonical address. `/trades` is the only one corrected here, because it used to be the
  home page and would otherwise tell search engines it is a copy of the dashboard. The screenshot at the top of
  the README still shows the scanner as the home page, and its caption now says so.
- **Docs.** ARCHITECTURE.md (the two read layers under subsystem D, the two routes and the old-link redirect under
  request paths), DESIGN.md (a section on the dashboard's panels and heat-map colors, the phone rule of the shared
  table, the top bar measured again), both READMEs, `/docs` and `/guide` sections for 总览 and 大单流 with English,
  and the glossary lines that named the scanner.

**The home page is new and the scanner has a new address; no new table (still 106).** The suite is now 4548 tests
across 362 files.

### 2026-11-10 — Dark theme, and a "live" dot that needs evidence (「深色主题」)

The second page-layer step of the Coinglass-direction plan (phase 2, the section on the dark theme and density). A
market-data site is read for hours at a time, often at night, and until now this one had a single look: white. Same
machine, same process, same SQLite file. No new table, no new endpoint, and nothing here changes a published number.

- **Light and dark.** Every color token has a dark value, and the site follows the system by default. A sun / moon
  button at the right of the top bar opens three settings: 跟随系统, 浅色, 深色. On a phone they are a row at the
  bottom of the 菜单 sheet. The light values are unchanged.
- **No flash, no script.** An explicit choice is a `ww_theme` cookie that the server renders as
  `<html data-theme>`, so the first frame is already in the right theme. Following the system is a media query, so
  the page changes with the system while it is open. Another open tab picks up a new choice when it comes back to
  the foreground. In a browser that refuses cookies the choice lasts until the page is reloaded.
- **What the dark values keep.** Green is up, red is down, blue is clickable, amber is an anomaly or a reading
  that needs attention, grey is how to read the numbers: the same meanings at brighter points of the same hues.
  Layers are told apart by lightness (the page darkest, cards a step up, table heads and note strips another),
  because a shadow barely shows on a dark page. Buttons with white text keep their deep fill in both themes.
- **Kept whole by a test.** `app/themeTokens.test.ts` compares the two copies of the dark block (CSS needs one
  for the system setting and one for the explicit choice), checks that every light color has a dark value or is
  listed as shared, and fails on a color literal anywhere outside the token blocks: the stylesheets and every
  `.ts` / `.tsx` file under `app/`. The audit behind it found the site almost fully tokenized already: ten
  literals in `globals.css`, nine dead `var(--x, #hex)` fallbacks in chart components and three literals in the
  account stylesheets. Discord's and Telegram's brand colors stay as they are and are the listed exception.
- **The dot beside the clock tells the truth.** It was a green, pulsing dot next to 实时 that only meant the
  browser's clock was running: with the engine stopped it stayed green. Now the page reads `/api/health` once a
  minute while its tab is visible. The dot is green, with the word 实时, only while the trade-scanning loop is on
  schedule; amber, without 实时, when that loop is behind or has never run; grey, without 实时, before the first
  reading and after two and a half minutes without one. A network failure on the visitor's side therefore ends
  grey, never amber. The clock is now a link to `/status`.
- **Room in the top bar.** The bar was full, and it is as wide as the page's content column, not the window: on
  an ordinary page it never has more than 1080px, however wide the window is. One more 32px button did not fit
  there in either language. Items in the bar now sit 8px apart (12px before) and its three text buttons have 8px
  of side padding (12px before). Spare room measured afterwards, signed out, on an ordinary page: Chinese 21px
  at 901px, 37px at 1061px, 29px at 1101px and 48px from 1120px up; English 12px at 1111px and 21px from 1120px
  up. Each is a few pixels more than before the button went in.
- **A long account name no longer pushes the nav onto the buttons.** Signed in, the account button shows the
  account name, up to 32 characters. It is now the first thing to give way: the name is cut with an ellipsis,
  and the full name is in the tooltip. Before, the nav was squeezed and its last items ran into the clock.
- **Short pages.** The faint gradient at the top of the page background ended where the content ended, which
  left a line across a short page (visible in dark, all but invisible in light). The body is now at least one
  screen tall.
- **Not touched.** The embed cards keep their own palette and their own `?theme=dark`. Density is unchanged: the
  compact default and the 舒适 switch came with the table component in the previous batch, and older tables keep
  their rows until their pages move to it.
- **Docs.** DESIGN.md (a Themes section, the dot under `StatusDot`, the measured top-bar widths), ARCHITECTURE.md
  (subsystem M, the health reading under request paths), both READMEs, a `/docs` tip and a `/guide` line with
  English.

**No new page, no new table (still 106).** The suite is now 4465 tests across 354 files.

### 2026-11-10 — All markets in one table (「全市场总表」)

The first page of the Coinglass-direction plan (phase 2, item G2), and the first public reader of the tables the
last three batches started filling. Until now the site had no place to see the whole market at once: every page
started from a fill, a wallet or one market. Same machine, same process, same SQLite file. Nothing here changes a
published number, and nothing on the page is a signal.

- **`/markets`.** The 1,000 markets with the most 24-hour volume, one row each, from the newest 5-minute snapshot:
  price; its change over 1 hour, 24 hours and 7 days; 24-hour volume; liquidity; open interest and its 24-hour
  change; the net of large fills over the last 24 hours; which side the smart-money pool's holdings lean to; time
  to the end date; and a 7-day sparkline. Six more columns sit behind a 列 menu (7-day and all-time volume, spread,
  open-interest change over 1 and 4 hours, the event's open interest). Four totals above the table (markets shown,
  24-hour volume with up / down / flat counts, open interest, large-fill volume) are computed over the rows the
  table is showing, so they always match it.
- **This site's readings beside Polymarket's.** Price, change, volume, liquidity and spread are gamma's figures
  from that snapshot round. Open interest is the hourly reading, only for the top 500 by volume, and not shown at
  all once it is over 2.5 hours old. Net flow counts fills of $2,000 or more over the last 24 whole hours, only
  hours that were read in full, and each row knows how many hours its number covers. Smart money is the pool's
  holdings on each side from the newest hourly snapshot, withheld once that is over 3 hours old. The sparkline is
  one hourly close every 4 hours, ending at the current price, with a gap where the site has no bar and nothing
  before it started recording.
- **Cents for prices, percent for amounts.** A price here is a probability, so a change is written as a price
  difference: +4.2¢ is 4.2 percentage points. A move from 2¢ to 4¢ reads +2¢, not "+100%". Only dollar amounts
  (open interest) change in percent.
- **"—" is not zero.** A reading the site does not have prints "—" and sorts last in both directions. The legend
  under the table lists every cause: the upstream sent none; the market is outside the top 500; it entered the
  table less than a whole hour ago; it is a short-window market; the holdings snapshot is missing or old; fewer
  than two hourly bars. A neg-risk market's open interest moves with price, so it is printed in grey, left out of
  sorting and out of the total.
- **Finding a market.** Sort by any column. Filter by category, search by words in the market name, event name or
  slug, keep a watchlist (☆), or switch to one row per event. Markets with under $1,000 of 24-hour volume and the
  up/down markets that run for a few minutes are hidden by default; two buttons bring them back. Filters and sort
  are written into the URL, so a copied link opens the same table. The watchlist lives in the browser's
  `localStorage` only: no account, no server state, no notifications.
- **A table component for the pages that follow.** `app/table/DataTable.tsx`: click-to-sort headers, a sticky
  header and first column inside the table's own scroll box, a fade on the right edge while more columns are
  hidden to the right, a column menu and two row heights remembered on the device, the first 100 rows drawn with
  the rest one click away. On a phone each row becomes a card of three cells across and sorting moves to a
  dropdown; four of the default columns are left off the card by default, because every extra cell makes a
  thousand cards longer. Pages of this kind are 1400px wide (`ds-main--wide`), topbar included. The sparkline is
  hand-written SVG; there is still no chart library.
- **No upstream cost, one response for everyone.** `/api/markets` builds the whole board from local tables in
  about 70 ms and caches it for 30 seconds. The response is about 1 MB of JSON, and `next start` turned out not to
  compress route-handler responses at all (Next 16.2.9 stores a handler's `Content-Type` as an array, which its
  own compression filter does not recognize; pages and static files are compressed, `/api/*` is not). So the
  route gzips its own response once per cache window, 215 KB, and sends a weak ETag that ignores the build time:
  the page polls once a minute, the data changes every 5 minutes, and the polls in between get a 304
  (`lib/packedJson.ts`).
- **When the snapshot stops.** If the newest row is over 20 minutes old the page says which moment its numbers are
  from; if the last round did not finish it says some markets may be missing; with no snapshot at all it says when
  the first is due. `/status` lists the snapshot as a fifth display-only loop (行情快照): how old the table is
  against the same 20 minutes, the last round, and how many of its 1,000 markets were not refreshed.
- **Contract.** `/api/display-loops` gains the loop value `market_snapshot` (unit `markets`). Both fields were
  documented as open sets, so this is additive; `docs/api-access.md` §13, the OpenAPI file and the MCP server's
  tool description (0.3.9, description only) say so. `/api/markets` itself is the page's own endpoint and is not
  part of the keyed contract.
- **Not signals.** Research and display readings. Nothing on this page writes `alerts` or reaches `/record`, the
  score, the signal bus or a push.
- **Docs.** ARCHITECTURE.md (the read layer, response packing, request paths), DESIGN.md (wide pages, the table
  component, cents against percent), both READMEs, `/docs` and `/guide` sections with English, the Discord
  services menu.

**One new page, no new table (still 106).** The suite is now 4430 tests across 351 files.

### 2026-11-10 — What a settlement wiped out (「结算清零记录」)

The third build step of the Coinglass-direction plan (phase 1, item ③), the last of the storage steps before the
pages. A prediction market has no leverage and so no liquidations. The nearest thing is a settlement: everything
the losing side paid for its shares is gone. The site kept nothing about that until now. Same machine, same
process, same SQLite file. No public page reads these tables yet and no published number changes.

- **One row per settled market.** Every 10 minutes the engine lists the markets gamma closed since its last pass
  and reads the holders of each one's losing outcome once: how many wallets were still holding, how many shares,
  and what they had paid for them. That is one row in `settle_wipeout`, with the market's own title, event and
  outcome names. The 10 wallets that lost the most are kept beside it in `settle_wipeout_loser`.
- **Read after the settlement, not before.** The plan had a holder snapshot taken before each settlement. Two
  probes on 2026-11-10 changed that. `/v2/holders` keeps answering for a resolved market, and the losing side's
  holders are still listed with their entry cost (price and value 0) four weeks later, because a loser has
  nothing to redeem. And gamma's `endDate` can be months away from the real settlement, so "the markets about to
  settle" cannot be picked. One read afterwards gets the wallets that held to the end, at one request per market,
  instead of a snapshot round every few hours that nothing reads. The upstream does not document this behaviour,
  so the canary has a new probe for it (`holders-resolved`, 36 probes now); if it ever fails, the fallback is the
  plan's snapshot before settlement.
- **Which markets.** $100,000 or more of all-time volume (about ten of those settle an hour, measured), exactly
  one outcome settled at 1 and the other at 0, not in a UMA dispute. Markets resolved 50/50 or refunded are left
  out, and so are prices that are only near 1 and 0, which can be a closed market still waiting for its result.
  Short-window markets (the 5-minute, 15-minute and hourly up/down ones) are left out as everywhere else in this
  plan.
- **What the numbers are, and are not.** The list is the upstream's top 100 holders by shares. A full list is
  marked (`capped`) and its totals are a lower bound. Cost is the upstream's entry cost, before fees; a holder
  without one (shares that came by transfer, split or neg-risk conversion) counts in the holders and the shares
  but not in the cost, and the row says how many holders and shares the cost covers. Only the losing side is
  read: a wallet can have won on the other side, and one still listed there is flagged, which is a lower bound
  because winners leave the list as they redeem. A wallet that held both sides and already redeemed is not
  listed at all. A row whose `holders` is empty (NULL) is a market whose list could not be read, not a market
  where nobody lost.
- **When the upstream does not cooperate.** Nothing is retried in place. A market that got no answer (a timeout,
  a 5xx, a 429) waits for the next pass, and a pass stops after 6 of those. An answer that cannot be used (no
  holders on either side, sides that contradict gamma's token order, a 4xx) is written as a row without a list
  after 4 asks. A losing side still listed at more than half its shares in value, which is what a surprise result
  looks like until the holders endpoint marks it to 0, is not recorded; it is asked again each pass for up to 6
  hours, so a wrong side is never written down as wiped out.
- **The record knows where it starts and what it missed.** The first pass reaches back 24 hours. If the engine is
  down for days, the closed list (10 pages of 100 a pass) no longer reaches back to where it stopped, and the
  stretch in between is recorded as a gap. A page that sums by day has both to mark the days that are not whole.
- **Storage and retention.** Roughly 200 to 250 market rows a day at the measured rate, kept. The wallet rows are
  clustered by settlement time, kept 400 days and pruned from the head of the table, a day at a time. The storage
  ledger lists them among the archives (six now).
- **Where it shows.** One more line on the 行情快照 card of the `/manage` 健康度 tab: the settled markets recorded
  in the last 24 hours, the cost wiped on their lists, how many had no list, and where the record starts. The
  card turns amber when no pass has completed for 40 minutes, and when 10 or more markets read in the last 24
  hours all had nobody on the losing side (which would mean the upstream stopped listing losers).
- **Upstream cost.** Usually one list request and one or two holder requests every 10 minutes (meter labels
  `wipeoutList`, `wipeoutHolders`). While catching up, at most 10 list pages and 30 holder requests a pass, 2 at a
  time.
- **Not signals.** Research and display readings: nothing here writes `alerts` or reaches `/record`, the score,
  the signal bus or a push. The loop sends no heartbeat.
- **Docs.** ARCHITECTURE.md (the module, the loop table, the data model, the canary), the table and probe counts
  in both READMEs, and the `/manage` part of the feature guide.

**Storage only, no public page yet.** Two new tables (now 106); the suite is now 4333 tests across 343 files.

### 2026-11-10 — Each market's open interest by the hour, and whale flow in hourly buckets (「逐小时未平仓量、大单资金流」)

The second build step of the Coinglass-direction plan (phase 1, item ②). Two more histories the upstream does not
keep: what a single market's open interest was an hour ago, and how much money moved through a market in large
fills, by size, in a given hour. The open-interest page, the flow page and the charts on the market card need
both. Same machine, same process, same SQLite file. No public page reads these tables yet and no published number
changes.

- **Open interest per market, once an hour.** A market's own open interest is not in the gamma row the snapshot
  reads (only its event's is), so it is asked one market at a time from `/v2/oi?condition=`. Each clock hour the
  markets ranked in the top 500 by 24-hour volume that keep a history get one reading: 60 markets every 5 minutes,
  best-ranked first, 3 requests at a time, so the set is done about 40 minutes into the hour and the remaining
  passes ask again for the ones that failed. A market is asked at most 3 times an hour, a pass gives up after 8
  failures, and nothing is retried in place, so a rate-limited upstream is not pushed. The reading goes to
  `market_latest.oi` (with the time it was read) and into the `oi` column of the market's hourly bar; the daily bar
  takes the day's last. An answer with no row for the market stores nothing: unknown, not 0. Neg-risk markets are
  stored like the rest; their reading moves with price, which the pages will have to mark.
- **Whale flow by the hour.** The consensus loop already reads, every 5 minutes, the last 6 hours of fills of
  $2,000 or more, and until now kept none of them. They are summed into `series_flow_1h`: per hour, market and
  bucket, the dollars bought and sold on each outcome and the number of fills (the window holds the taker's side of
  each fill, so a buy or a sell is what the aggressor did). Three size buckets ($2,000 to
  $10,000, $10,000 to $50,000, $50,000 and up) hold every fill once. Two more are layers on top of them and must
  not be added to them: fills by smart-money wallets (pool members that are not market makers, the rule consensus
  votes by) and fills by new wallets (first activity at most 7 days before the fill). The new-wallet layer counts
  only wallets whose first activity is already in the local cache, so it is a lower bound. No new upstream
  request.
- **An hour is counted once.** Nothing is added up incrementally. Every round recomputes each hour the window
  covers from its first second and rewrites it: the current hour every 5 minutes, and a finished hour one last
  time 10 minutes after it ends, for fills that reach the upstream late. An hour the window cannot cover from its
  start (trading too dense for the window's depth, or the engine was down for hours) is not written, and a round
  whose window is missing its whole buy side or sell side writes nothing, because a missing side is not zero
  selling. `getTradesWindowDeep` now says so in its result (`sideFailed`); before, that case looked the same as a
  window that had only run out of depth. `series_flow_hour` records how far each hour was read.
- **Small markets and short-lived ones.** Flow rows use the snapshot's integer market ids. Markets that never made
  the top 1,000 are summed under id 0, and short-window markets under id -1 (the 5-minute and 15-minute up/down
  markets by their slug, the rest when the snapshot has flagged them), so an hour's total is whole and the
  dictionary does not grow by thousands of entries a day. After a start the buckets wait for the snapshot's first
  attempt, which fills that dictionary: the consensus loop's first round comes 40 seconds before it.
- **Storage and retention.** A flow row is 22 to 28 bytes (measured; fewer when most of its four amounts are 0),
  clustered by hour, market and bucket with no second index. Rows are kept 400 days and pruned from the head of
  the table, a day at a time. The storage ledger lists both new tables, the buckets among the archives (five now).
- **Where it shows.** Two more lines on the 行情快照 card of the `/manage` 健康度 tab: how many of the markets due
  have an open-interest reading this hour and had one the hour before, and the last finished hour of the flow
  buckets with how many of the last 24 hours were read whole. The card turns amber when no market has had a reading
  for 90 minutes while the snapshot is running, and when the buckets have not been recomputed for 30 minutes.
- **Upstream cost.** About 500 `/v2/oi` requests an hour (meter label `hourlyOi`), against the Data API's published
  general limit of 800 requests per 10 seconds. The flow buckets add none.
- **Not signals.** Research and display readings: nothing here writes `alerts` or reaches `/record`, the score, the
  signal bus or a push. The hourly open-interest loop sends no heartbeat. The flow buckets run inside the consensus
  loop in their own try/catch, after consensus, the strategies and the other consumers, so a failure there cannot
  disturb them.
- **Docs.** ARCHITECTURE.md (the modules, the loop table, the data model), the table counts in both READMEs, and
  the `/manage` part of the feature guide.

**Storage only, no public page yet.** Two new tables (now 104); the suite is now 4266 tests across 342 files.

### 2026-11-10 — The top 1,000 markets every five minutes, and two site-wide readings (「行情快照」)

The first build step of the Coinglass-direction plan (phase 1, item ①). Gamma answers only for now: what a market's
price, spread, liquidity or volume was an hour or a month ago cannot be asked later, and neither can site-wide open
interest. Every page of the plan (the market table, the heat map, the calendar, the charts) needs that history, so
the site starts keeping it. Same machine, same process, same SQLite file, as decided on 2026-11-10: no architecture
change and no new backup. No public page reads these tables yet; the only new screen is a card on `/manage`. No
published number changes.

- **The snapshot.** Every 5 minutes, 20 seconds past the mark, the engine reads the 1,000 open markets with the
  most 24-hour volume from gamma's keyset list (10 requests of 100 rows) and stores them twice. `market_latest`
  holds the newest row of each market with what the list carries: both prices, bid, ask and spread, the 1-hour,
  24-hour and 7-day price changes, volume over 24 hours, a week, a month and all time, liquidity, the event's open
  interest, the end time, neg-risk, the fee schedule and the UMA status. `series_market_5m` holds the history, one
  compact row per market per round: the first outcome's price, the spread, liquidity and cumulative volume. A
  reading gamma did not send is stored as unknown, never as 0.
- **Compact tables.** Close to 300,000 rows a day go in, so the series tables do not use the layout of the rest of
  the database (a 66-character condition id, floats and a secondary index: 200 to 500 bytes a row). Markets are
  integer ids from a dictionary, prices are integers in ten-thousandths, amounts are whole dollars, and the tables
  are clustered on their key with no second index. Measured: 25 bytes per 5-minute row and 37 per hourly or daily
  bar. From those sizes, the 5-minute rows take about 7 MB a day, so roughly 100 MB once their 14 days are full,
  and the hourly bars a little under 1 MB a day.
- **Hourly and daily bars.** Each finished hour is rolled into `series_market_1h` (open, high, low and close, the
  last cumulative volume, liquidity and spread, and how many readings the hour had), and the day's bar in
  `series_market_1d` is recomputed from the hourly ones. Volume stays cumulative, so the volume of an hour or a day
  is the difference between two adjacent bars and a gap stays a gap. On the hour the snapshot's per-category
  totals (markets, events, 24-hour volume, liquidity, event open interest) go into `series_cat_1h`.
- **Retention, in batches.** 5-minute rows are kept 14 days and deleted from the head of the table one hour at a
  time, only after their hour has been rolled. Hourly bars are kept 400 days and pruned a slice of markets at a
  time. The log of rounds is kept 90 days. Daily bars, category totals and the site-wide readings are kept. The
  storage ledger now lists these three periods, with the hourly bars among the archives.
- **Short-lived markets stay out of the history.** The 5-minute, 15-minute and hourly up/down markets are in
  `market_latest` while they trade but get no dictionary entry and no history. A couple of thousand new ones open
  every day and each lives for minutes: stored, they would be thousands of one-point series a day and close to
  300 MB of dictionary a year.
- **Site-wide readings.** Every 10 minutes one row in `series_global`: Polymarket's total open interest (the row
  `/v2/oi` answers when no market is named) and the PUSD total supply (read from the token contract through the
  public Polygon RPCs). One failing does not block the other, and a failed reading is stored as unknown.
- **Where it shows.** A 行情快照 card on the `/manage` 健康度 tab (`GET /api/admin/series`, admin token, local reads
  only): the last round and whether it was complete, the share of complete rounds over the last 24 hours and 3
  days, the two site-wide readings, how far the bars have been rolled, and this loop's upstream calls and 429s. It
  also reads the first gate of the plan: 3 days of recording with at least 99% of the rounds complete. A round that
  could not read all 10 pages stores what it read and counts as incomplete, with the upstream's error.
- **Upstream cost.** 10 gamma requests per 5 minutes (2,880 a day), one `/v2/oi` request and one RPC call per 10
  minutes, and up to 2 category lookups a round while events new to the cache keep appearing.
- **Canary.** Three new probes read what the snapshot reads, through the snapshot's own code: the volume-sorted
  list (its order, its cursor, that it still answers open markets only, and how many rows carry each field), the
  site-wide open-interest row and the PUSD supply. 35 probes now. The job's log also ends with one line per probe:
  the report sits above two to three thousand lines of JSON detail, out of reach wherever only the tail of a log
  can be read.
- **Not signals.** These are research and display readings. Nothing here writes `alerts`, and nothing reaches
  `/record`, the score, the signal bus or a push. The loop sends no heartbeat, so a stopped snapshot cannot freeze
  signal delivery; the card turns amber after 20 minutes without a complete round.
- **Docs.** ARCHITECTURE.md (the modules, the loop table, the data model), the table and probe counts in both
  READMEs, and the `/manage` part of the feature guide.

**Storage only, no public page yet.** Eight new tables (now 102); the suite is now 4201 tests across 340 files.

### 2026-11-10 — Before the market snapshots: storage measured out of process, a disk alert, a log cap

The next batches store a snapshot of the top markets every five minutes, a few hundred thousand rows a day, on the
same machine, in the same process and the same SQLite file as everything else. That was the choice made on
2026-11-10: no architecture change and no new backup. Three things on the box had to be true first, and this batch
does them. No published number changes; nothing new is fetched.

- **The storage ledger measures in a child process.** Counting a table's rows and sizing it with `dbstat` both walk
  the whole B-tree, and better-sqlite3 is synchronous: once a table is a few hundred megabytes, the daily
  measurement would freeze the 4-second alert loop, Telegram sends and every page for seconds. The engine now
  spawns `npx --no-install tsx scripts/measure-storage.ts <db>` (`lib/storageLedgerRun.ts`; the same shape as the
  walk-forward button), which opens its own connection, writes the day into the ledger and exits. If the child
  cannot start, the engine measures in-process as before; if it starts but does not finish (killed, or still
  running after 10 minutes), the next hourly check tries again, and after three failures in one day the engine
  measures in-process so the ledger never skips a day. The script can also be run by hand.
- **Disk alert.** After each hourly check the engine reads the newest measurement: when under 20% of the disk is
  free it sends one ops notification per measurement (so at most one a day) with the free space, the size of the
  database and of the daily backups, which sit on the same disk, and the average daily growth. The `/manage` card
  now turns amber at the same 20% (it was 10%). With no ops target configured nothing is sent and nothing is marked
  as sent.
- **Log cap.** `docker-compose.yml` now caps the container log at 5 files of 20 MB. Docker's default keeps the log
  forever, on the same disk as the database. It applies when the container is recreated, which
  `docker compose up -d` does once the file changes.

**Ops only.** No new table (still 94); the suite is now 4126 tests across 334 files.

### 2026-11-06 — How big the database is, and whether old rows get cleared (「存储台账」)

Round two added three archives that keep history the upstream does not (the daily holdings board for 180 days,
combo fills for 90, open interest for 35), and whether to archive the whole trade stream is waiting on numbers for
how fast the database grows. Nothing showed those numbers, or whether the pruning each loop does actually runs.
This batch measures the database once a day and shows it on `/manage`. Local reads only, zero upstream; no
published number changes and no pruning changes.

- **Measurement.** `lib/storageLedger.ts` measures once per UTC day: rows per table (`COUNT(*)`), bytes per table
  together with its indexes (the page sizes SQLite's `dbstat` gives for each B-tree), the oldest row of each table
  that has a retention period, page size, page count and free pages, the size of the main file and of the WAL, the
  daily backups (how many, how big) and free disk space. The engine asks every hour, the first time about 6 minutes
  after it starts, and hands the event loop back between tables, as the site runs in the same process. A table that
  fails to measure is recorded with its error and the others go on.
- **Ledger.** Two new tables, `storage_ledger` (one row per table per day) and `storage_ledger_runs` (one per day),
  kept 90 days. Growth is measured against the run 7 days earlier, or the earliest one while the ledger is younger,
  and only once two runs are at least 12 hours apart; a table that did not exist then counts from zero.
- **Retention.** Twelve tables with a retention period, the three archives first, each named with the loop that
  prunes it. The age of the oldest row reads as filling (with a rough size for when the period is full), full (95%
  of the period or more), or overdue, in amber, once it is more than 3 days past the period.
- **Where it shows.** A 存储台账 card on the `/manage` 健康度 tab, read through `GET /api/admin/storage` (admin token).
  The route only reads the ledger and never measures. The card says so when the ledger is more than 36 hours old.
  Nothing public, and no alert, signal or record reads it.
- **Docs.** ARCHITECTURE.md (the module, the loop table, the data model), the table count in both READMEs, and the
  `/manage` part of the feature guide.

**Report only.** Two new tables (now 94); the suite is now 4109 tests across 333 files.

### 2026-11-06 — The new pages on a phone, and when they fail (「新页面体验统一」)

The screens added since 11-03 (holdings board and moves, combo radar, the open-interest board, the settlement
radar, upstream freshness on `/status`, big winners, the market card's new sections, the wallet P&L breakdown)
were checked at phone width (390px) with an empty database, with the upstream offline, with data, and with stale
data. None of them scrolled sideways, and every stale state already said so in amber. What needed fixing was the
API reference, and what the pages say when a load fails. Display only: no data, endpoint or published number
changes.

- **`/api-docs` on a phone.** Doc tables fold into cards there, and a card cell was a "label | content" flex row
  that could not wrap a sentence with code in it, so the page was 988px wide on a 390px screen. The label now
  sits above the content and the text wraps.
- **Market card, whole page.** A failed load showed one red line with the raw error ("加载失败：upstream budget
  exhausted — retry shortly"), no retry and no way back. It now has the page head with the link back to the
  market card, the site's failure bar (a plain title, 技术细节 for the raw string) and 重试.
- **Sections that load on their own.** The market card's price replay, holders, open-interest trend and combos,
  the wallet P&L breakdown and the self-test verdict printed "加载失败：fetch failed". They now show the same
  plain title as the failure bar with the raw string under 技术细节 (`InlineLoadError` in `app/ui.tsx`); the two
  that load when the page opens (open-interest trend, combos) get a 重试, the others keep their own button. The
  `/selftest` page uses the failure bar too. A test fails if a public page prints a raw error after 「加载失败」
  again (`/manage` is left alone: operators want the original).
- **Settlement radar (`/record`).** "结算进度暂时查不到(fetch failed)" becomes a plain sentence, 技术细节 and a 重试;
  before, only a page reload tried again.
- **`/status`.** When Polymarket's status endpoint does not answer, the raw reason moves under 技术细节. The
  "updated at" time is 24-hour like the clock in the top bar (it was "9:36:31 AM" on an English system).
- **Small things at phone width.** The market card's KPI rows no longer leave an empty grey cell when they have
  three cells; its section headings put the description on its own line instead of starting the second line
  with an orphan "·"; the divider before the big-winners filters on `/discovery` is hidden where the filter bar
  wraps; the holdings moves amount filter reads ≥$1k / ≥$10k / ≥$50k (it said ≥$1.0k).

**Display only.** No new tables (still 92); the suite is now 4084 tests across 330 files.

### 2026-11-06 — OpenAPI 3.1 for the API, MCP registry listing (「OpenAPI 和 MCP 目录」)

The API contract lived only in prose (`docs/api-access.md`), so a subscriber or an agent had to hand-write a
client for every endpoint added since 11-03. This batch publishes the same contract as a machine-readable
OpenAPI 3.1 document and prepares the MCP server for the official registry. Apart from one field a degraded
response was missing (below), no endpoint changes, and no published number changes.

- **`GET /api-docs/openapi.json`.** Public, open to cross-origin reads, cached for an hour. It covers the 23 HTTP
  endpoints of the contract and both webhook bodies: paths, parameters and their allowed values, both ways of
  sending the key, every status code a route can return, and the response shapes. Each operation links back to
  its section of `/api-docs`, whose header gets an "OpenAPI 3.1" button. The account endpoints (§17, browser
  session) and the HTML embeds are left out.
- **Shapes come from the code.** `lib/contractResponses.ts` names each endpoint's response body, and every
  documented route now checks its body against that type with `satisfies`. `scripts/openapi/schemaGen.ts` turns
  the types into JSON Schema with the TypeScript type checker (`npm run openapi` writes
  `lib/openapi/schemas.generated.json`, 142 schemas); paths, parameters, auth and status codes are a hand-written
  table (`lib/openapi/operations.ts`) that takes parameter values from the routes' own constants. String value
  sets go out as `x-extensible-enum` and objects are left open, as the contract only ever adds fields; only the
  JSDoc of the contract files becomes field descriptions, not the maintainers' notes on internal types.
- **Kept in step by tests.** The committed schemas must equal a fresh generation; each path needs a route file
  whose query parameters are exactly the documented ones and whose body `satisfies` the named type; the overview
  table in `api-access.md`, the section anchors and every path the MCP server calls must match the table. The
  route tests now check every response they see against the document with a strict checker (an unknown field or
  a value outside a set fails), so code that grows a field the types do not have fails them.
- **One fix it found.** `/api/record`'s degraded response (on an internal error) had no `digests`, so it was not
  the shape of a normal one; it now carries `digests: []`.
- **MCP registry.** `mcp/server.json` describes the server for the official MCP registry as
  `io.github.kydlikebtc/whalewatch`, and `mcp/package.json` carries the matching `mcpName` (0.3.8, tools
  unchanged). A test keeps the name, the four version strings, the environment variables and the base-URL
  default in step. Publishing is the maintainer's step and has not been done: npm still serves 0.1.0, so
  `npm publish` from `mcp/` comes first, then `mcp-publisher login github` and `mcp-publisher publish`.
- **Pointers.** `/llms.txt` gains an API section (reference, OpenAPI, MCP); the feature guide and the user guide
  mention the OpenAPI document.

**Docs and tooling only.** No new tables (still 92); the suite is now 4081 tests across 330 files.

### 2026-11-06 — How pool wallets make their money (「池内赚钱方式标记」)

The pool table showed the all-in P/L beside the net P/L but not what the gap means: some wallets make most of
their money from rebates and rewards rather than from calling direction. This batch marks them. It sends no new
upstream request, and no published number changes.

- **Data.** The `/v2/user-pnl` read that already gives the net and all-in P/L also carries `wallet_income` (maker
  and taker rebates, liquidity rewards, holding yield and referrals inside the all-in figure). `lib/walletStats.ts`
  takes it off the same point as `economic_pnl`, so the share is never a ratio of two dates, and caches it in a new
  column, `wallet_stats.wallet_income`, under the same 24-hour cache. Rows cached before the column read unknown
  until their next refresh; no version bump, so the pool does not refetch at once.
- **Tag.** `lib/walletTags.ts` adds a status tag, 💸 靠返佣奖励 (amber, like 🤖), when the all-in P/L is positive
  and that income is at least half of it. That is the dossier P/L breakdown's line (`INCENTIVE_LED_SHARE`), so a
  wallet whose positions lose and that only turns positive through rebates and rewards is tagged too. It sits right
  after 🤖, so the two amber caveats lead, and before 🏆 and the source, the same order as the tag dialog. It
  shows wherever wallet tags do: the `/discovery` pool and candidate tables (where it can be filtered on), the
  dossier header, the tag dialog and `/glossary`.
- **Only a marker.** Market makers usually look like this, so the tag is side evidence for the 🤖 call, but that
  call still counts markets traded, and the score, admission and alerts never read the tag.
- **Guide.** The feature guide and the user guide describe the tag in their discovery sections. A new glossary
  test fails when a wallet-tag entry has no English.

**Display only.** No new tables (still 92); the suite is now 4041 tests across 327 files.

### 2026-11-06 — Wallet dossier: total value, combos, position timeline (「档案补齐」)

The dossier's current-holdings card summed only the live single-market positions, so a wallet with money in
combos looked smaller than it is, and the dossier showed neither those combos nor how a pool wallet's positions
had moved. This batch adds all three; only the first makes an upstream call, and no published number changes.

- **Total value.** `lib/portfolioValue.ts` reads Data API v2 `/v2/value`: single-market positions at the current
  price plus unfinished combos at cost, PUSD cash not included. The card now leads with that total, marked as
  including combos, and keeps the live-positions sum on the line below. Checked live on 2026-11-06: one wallet per
  request; a comma-separated `user` still answers 200, with a value of 0 and the joined string as `proxy_wallet`,
  so a reply counts only when `proxy_wallet` is the wallet asked for; the `condition` filter drops the combo part,
  so it is not used. One request per dossier view, sent with a cache-buster and cached 60 seconds like the
  holdings; a failure falls back to the old 总市值 line and is not cached, and the degraded dossier shows only a
  cached value.
- **Position timeline.** `lib/walletTimeline.ts` reads `smart_position_moves` by wallet: the opens, adds, trims
  and exits of $1,000 or more from the pool's hourly snapshots over the last 30 days, newest 60 listed, grouped
  by snapshot, with the same cells as the Moves view of `/holdings` (moved to `app/holdings/moveCells.tsx` so both
  use them). The block says when the wallet's book was last read, whether that read was whole, when the snapshot
  is more than three hours old, and when the wallet has left the pool; it links to the Moves view searched by the
  address. A wallet with no snapshot row and no moves gets no block.
- **Combos.** `lib/walletCombos.ts` reads the combo radar's own tables by wallet (a new index,
  `idx_combo_fills_wallet`): one row per combo and side the wallet took, with up to four legs, its collected buys
  (fills, amount, average price, and the payout if it wins unless it has also sold) and sells (fills, amount,
  average price), and the result for that side — a not-all-win buy wins when the all-win side loses; a wallet that
  only sold, or whose side or legs are not known yet, gets no result. It reads the newest 1,000 fills and lists the 30 combos with the latest fills. The radar collects only
  fills of $1,000 or more, so the block says it is not all of the wallet's combos and points to the total above;
  it links to `/combos` searched by the address.
- **Canary.** A new probe, `value`, reads `/v2/value` for the weekly profit board's top wallet and fails when the
  reply cannot be read or names another wallet (32 probes).
- **Guide.** The feature guide and the user guide describe the total and the two blocks in their wallet sections.

**Display only.** The score, admission, alerts, signals and the record read none of it. No new tables (still 92);
the suite is now 4036 tests across 327 files.

### 2026-11-06 — Market card replay overlay and combos (「市场卡复盘叠层」)

The market card's replay showed the price with this site's alerts and the market's large fills, but not what smart
money was doing around those moves, and nothing showed which combos had a leg on the market. This batch adds both
from tables the engine already keeps; it makes no upstream calls and changes no published number.

- **Three strips under the replay chart.** They share the chart's time axis (the same width, margins and ticks, in
  `app/market/[conditionId]/replayLanes.ts`) with a vertical scale each, so the price chart never gets a second
  y-axis. The split track reads `market_tilt_history`, the snapshot the follow engine writes for every contested
  market each five-minute cycle (both sides net-bought ≥ $5,000 by smart money over the six-hour, $2,000-floor
  consensus window, kept seven days for the C2 detector), drawn as the share of the quality-weighted smart net
  buying on the curve side, with a dashed 50% line; a gap of more than 15 minutes breaks the line, because the
  market was not split then. Non-binary markets, and rows whose outcome names match neither side, are not drawn
  and are counted in a note. The holdings strip reads `smart_positions_daily`: a step line per side (solid for the
  curve side, dashed for the other), one reading per day, broken when a day is missing or a side drops under two
  pool wallets. The open-interest strip reads `market_oi` as a step line. Holdings and open interest carry the
  reading just before the window, so the lines start at the left edge, and every strip says why it is empty when
  it is.
- **One cursor.** Hovering or tapping the price chart or a strip moves one vertical line across all four, with the
  price, split share (and the leading side and the minority side's net buy), each side's value, cost and wallets,
  and the open-interest reading at that moment; the readings row takes focus and steps with the arrow keys, and
  announces the readings to a screen reader only when moved by key. 「逐日读数」 opens the same data as a table,
  one row per UTC day.
- **Data path.** `lib/replayOverlay.ts` reads the three tables for the replay's own window, on both views, and the
  internal `/api/market/[conditionId]/replay` returns them as `overlay`, null when the read fails (the curve is
  unaffected). The contract projection (`/api/market-card/{cid}/replay`, `toMarketReplay`) copies fields one by
  one and does not carry it; a test pins that.
- **Section 08, combos.** `lib/marketCombos.ts` and `/api/market/[conditionId]/combos` (read when the card opens,
  like section 04) list the combos collected by the combo radar (90 days) with a leg on this market, matched by
  the leg's real condition id, or by the market slug for legs that came only from the positions API; two new
  indexes on `combo_legs` serve the lookup. Each combo is a row with the outcome that leg backs and its status,
  up to three other legs, the collected buys on the all-win and not-all-win sides (amount, wallets and payout),
  and the combo's result; a summary above counts the combos backing each outcome on the all-win side, since a
  not-all-win buy says nothing about this market's side. It links to `/combos` with the market's question as the
  search.
- **Guide.** The feature guide and the user guide describe the strips, the cursor and section 08 in their market
  card sections, and the guide's old line that the disagreement track is never stored now says where the split
  track comes from and how long it is kept.

**Display only.** Nothing here feeds alerts, signals or the record. No new tables (still 92); the suite is now
4014 tests across 324 files.

### 2026-11-05 — Markout price-source cross-check (「markout 价格源核对」)

Every markout this site publishes is a CLOB `/prices-history` price: an alert's 10-minute, 1-hour and 24-hour
prices (behind the hit rates on `/alerts`, the price impact on wallet pages and the bot's market card) and a follow
position's formation price and its 30-minute and 2-hour markouts (behind the delay cost and markout on `/follow`).
Polymarket names `/v2/prices-history` as that endpoint's successor, without a retirement date, and v2 buckets
prices on its own grid, so switching could move published numbers. This batch measures how far, as a report; it
changes no markout.

- **What is compared.** Each stored reading against v2's reading of the same token by the same rule: the point
  nearest the target within ±30 minutes (the formation price only at or before the target, so nothing looks
  ahead), on v2's 1-minute grid. This site's side is the price stored at the time, not a new CLOB read, because
  that is the number that was published. Beside the v2 price the check keeps v2's price range within 5 minutes of
  the target (where CLOB's grid of roughly 10 minutes can put its nearest point; the 10 minutes before for the
  formation price) and across the whole window, so a real difference can be told from a grid or timing effect.
- **Engine.** A new loop every 10 minutes reads up to 100 items (alerts or follow positions; positions first, then
  the newest), one request per item where its windows touch, three items at a time with requests at least 150 ms
  apart (the replay chart reads the same route), and stores the answers in a new `markout_crosscheck` table (rows
  kept 90 days). A reading is asked once its window has closed plus 5 minutes
  and never again once read; a failed read is retried after an hour, up to four tries. v2 keeps its 1-minute grid
  for about 7 days 22 hours, so a reading whose window started more than 7 days ago cannot be checked; the report
  counts those apart, and most of them predate this check.
- **Report.** `/manage` → 阈值重推 gains a 📐 markout 价格源核对 card under the settlement cross-check: one line on
  how many readings were checked, how many agree (under half a cent, the hit rates' own dead zone), how many
  CLOB's grid or timing explains and how many do not match, and how many verdicts would change; the count in each
  bucket for each mark; the median, 90th percentile, maximum and mean signed difference for each mark; the alert
  hit rate at 10 minutes, 1 hour and 24 hours on both prices (with `summarizeOutcomes`, as `/alerts` does), with
  the hits and misses that flip and the pushes that change; the follow delay cost and 2-hour markout averaged both
  ways, with the positions whose up, flat or down tone (the ±0.5-cent dead zone of `/follow`) changes; and folded
  lists, up to 50 rows each, of mismatches, changed verdicts, differences of half a cent or more that the grid or
  timing explains, readings v2 has no data for, and readings this site never got that v2 can fill.
  `/api/admin/markout-crosscheck` serves the same report behind the admin token with zero upstream calls, and
  downloads it as JSON.
- **Guide.** The feature guide's 运营管理 section lists this as the third read-only report in `/manage`.

**Report only.** Alert outcomes, follow markouts and every published number still come from CLOB. Whether to
switch the markout source is decided by a person from this report (the round-two plan's Gate 2). One new table
(`markout_crosscheck`, now 92); the suite is now 3966 tests across 320 files.

### 2026-11-05 — Settlement source cross-check (「结算口径核对」)

Every settled result this site publishes comes from gamma: a market counts as settled when gamma closes it outside
a UMA dispute, and the winner is read from its outcome prices. Polymarket's Data API v2, the documented successor,
can say the same thing two ways, and switching to it is only safe once it is known to agree. This batch builds
that check as a report; it changes no settlement.

- **What is compared.** Every market where this site settled a strategy signal or an alert outcome, against
  `/v2/resolutions` (the on-chain resolution: phase, `payouts`, `resolved_at`) and `/v2/tokens` (each token's
  `resolved` and `final_price`, CLOB pair only). This site's side is the settlement price it stored at the time
  (the signal's exit price, the alert's resolution price), not a new gamma read, because that is the result that
  was published. Markets with open signals are checked too, to count the ones v2 settled before this site did.
- **Engine.** A new loop every 10 minutes asks both endpoints about up to 60 due markets, one market per request
  each (the documented ten-condition form of `/v2/tokens` was not probed, so it is not used), and stores the
  answers in a new `settlement_crosscheck` table. Markets never checked go first, those with published open
  signals ahead of the rest. A market both endpoints call resolved is not asked again; an unresolved one is asked
  again after 6 hours, a failed lookup after an hour, and a market this site settled that v2 has no record of is
  dropped after four tries. Combo markets' synthetic condition ids are left out.
- **Report.** `/manage` → 阈值重推 gains a 结算口径核对 card under the holdings signal validation: one line on how
  many settled markets agree and how many do not; the count in each bucket (both agree, a mismatch, unresolved,
  missing or unreadable on v2, not yet checked, this site's own records disagreeing or unreadable); each endpoint's
  standing on its own; the delay from v2's `resolved_at` to this site's first settled signal (median, 90th
  percentile, maximum, how many were earlier, how many more than 2 hours late, since the gamma cache alone explains
  about an hour); and folded lists of every mismatch, unresolved, missing and locally inconsistent market, the
  markets v2 settled first and the slowest ones. `/api/admin/settlement-crosscheck` serves the same report behind
  the admin token with zero upstream calls, and downloads it as JSON.
- **Guide.** The feature guide's 运营管理 section now lists the holdings signal validation and this cross-check
  as the two read-only reports in `/manage`, and says that both only report.

**Report only.** Settlement, the record, alert outcomes and every published number still come from gamma.
Whether to switch the settlement source is decided by a person from this report (the round-two plan's Gate 2):
mismatches at zero, or each one explained. One new table (`settlement_crosscheck`, now 91); the suite is now
3939 tests across 317 files.

### 2026-11-05 — Split-buy accumulation pushes (「拆单累计过档」)

The README roadmap's oldest open item was "Accumulation → Telegram alerts": `/accumulation` only worked out split
buys when someone opened the page, so a wallet building a position in pieces under the $10k alert line reached
nobody. The engine now looks every round, on the trades it already fetches.

- **Detection.** Each consensus round (every 5 minutes) runs the board's own aggregation
  (`lib/accumulate.aggregate`) over the round's 6-hour, $2k-floor window, so it adds no upstream request. A wallet,
  market and outcome qualifies with at least 3 buys, each under $10k, buys at least 1.5 times its sells, and a
  retained cost (retained net shares × average buy price, the board's 净买入) of $25k or more. Suspected hedges,
  suspected market making and wallets that traded 1,000 or more markets are left out.
- **Tiers and dedup.** The tiers are $25k, $50k, $100k and $250k. A crossing is recorded once in a new
  `accum_alerts` table; within 24 hours the same wallet, market and outcome is recorded again only at a higher
  tier. The check and the insert share one IMMEDIATE transaction, so the embedded engine and a separate worker on
  the same database cannot both record it. Each row keeps what the engine saw (retained cost, buys, average price,
  the last fill price in the window, the wallet's standing, the window's coverage, the rule version), kept 180 days.
- **Telegram.** A new delivery kind, 🧩 拆单累计 (`accumulation`), off by default, on `/manage`'s targets and in
  the kinds an admin can open to the free plan. Each message opens with 「研究读数，不是信号」 and names the market and outcome,
  the buys and the largest one, the retained cost, average price and last fill price, the wallet's standing
  (whitelist, pool or candidate) and, for sports, the 赛前 / 赛中 line; it warns when the window walk was cut short,
  links the market card and the wallet dossier, and ends with the $2k-floor caveat and 不进战绩. At most 8 go out
  one by one a round; the rest are recorded and summed up in one message linking to `/accumulation`. A transient
  send failure deletes the row so the next round retries it; a permanent one keeps it.
- **Personal rules.** 拆单累计 is a fifth research reading for personal rules, read from the same rows, and the
  follow-this-wallet and follow-this-market presets on `/me` include it. Discord channel routes do not carry it.
- **On the page.** `/accumulation` gains a 引擎推过的过档 card under the board: the last 7 days (up to 50 rows,
  newest first) from `/api/accumulation/pushes`, which reads `accum_alerts` only. The board is computed live
  from the reader's filters and the card is what the engine recorded at the time, so their numbers can differ;
  the card says so. The page header gains the 订阅通知 button the consensus page has, opening a personal rule set
  to 拆单累计.
- **Guides.** The feature guide's 拆单累计 section explains the push and how to read it. The user guide (`/docs`)
  adds it to its 拆单累计 section, lists it among the research readings under 账户与推送, and its Telegram section
  says that messages labelled 研究读数，不是信号 (the daily smart money digest, split-buy tier crossings) are
  posted only when the operator turns them on, carry no hit rate and stay out of the record.

**Research reading only.** It is not written to `alerts`, so nothing reaches `/record`, the scorecard, the
signal bus, the hashed digest or the alert ledger's readers. Whether it becomes a signal is decided after 30
days of forward records. One new table (`accum_alerts`, now 90); the suite is now 3914 tests across 314 files.

### 2026-11-05 — User guide (「使用指南」)

The feature guide (`/guide`) explains how every number is computed and where its red lines are, but nothing told a
first-time visitor where to start or which button does what. `/docs` is that manual, written for users rather than
for auditing the numbers.

- **27 sections in six groups.** Start (a three-minute start, a 16-question "find a page by goal" table, the
  controls every page shares), market, smart money, signals and record, account and push, and more (glossary,
  status, embeds and an 11-question FAQ). Every page in the top bar and the sitemap has a section with what it
  does, numbered steps and tips, plus a link back to its `/guide` section for the method. The event page from the
  batch below is in, and the market card section points to it.
- **Layout.** The `/api-docs` and `/guide` skeleton: a sticky contents column grouped like the sections, with the
  current one lit, and one card per page. At 900px and below the contents fold into a `<details>` at the top so
  27 rows don't push the text off the first screen. FAQ answers stay open so the browser's find still reaches them.
- **English.** Every line goes through `t()`, with 306 entries in a new `docs` shard. Button names quote each
  page's English interface; `/record`, `/api-docs` and `/manage` are still Chinese-only, so the English text keeps
  their Chinese button label with a gloss in brackets.
- **Gate.** `app/docs.test.ts` fails when a page in the top bar or the sitemap has no section, a link points at a
  route with no `page.tsx` or at an anchor that is not on the page, an outside link is not https, the Telegram
  channel address differs from the top bar's, or a Chinese line has no English. The `/guide` coverage test skips
  `/docs`.
- **Ways in.** 使用指南 joins the top bar (before 说明), the sitemap, `llms.txt`, the Discord `/help` reply and the
  Discord services menu, where the feature guide now has its own line as 功能说明书 (it was listed as 使用指南).
- **Top bar.** A sixth direct link did not fit: in Chinese the last link ran into the buttons at 901–960px, and by
  3px at 1061px once the clock is back. The English bar already overlapped the buttons at 901–1156px, and on wide
  screens with the clock showing. Links now tighten to 8px padding at 1100px and below, and the English bar drops the
  clock and switches to the drawer at 1110px and below. Measured at 17 widths in both languages: the last link
  clears the buttons by at least 12px, or the drawer is showing.
- **Deep links.** Opening an address with an anchor (`/docs#telegram`) left the page at the top: the root
  `loading.tsx` streams each page through Suspense, and the section is still in the hidden placeholder when the
  browser looks for it. `DocScrollSpy` (shared with `/api-docs`) now scrolls there once, on the document's first
  mount and only while the page is still at the top. In-site `<Link>` jumps were already fine.
- **Corrections.** `/guide` no longer says `/pulse` pages through dates (it shows the latest complete UTC day), or
  that alert conditions sit on a token panel on `/alerts`: the operator sets them on the ops page and the engine
  applies them on its next round. The `llms.txt` note said the site has no user accounts; it now says browsing
  needs none and sign-in is only for personal alerts, membership and API keys.

**Display only.** No API, table, signal or published number changes (still 89 tables); the suite is now 3894 tests
across 312 files.

### 2026-11-05 — Event page (「事件页」)

Election and championship events are split into many sub-markets, and the site showed them one market card at a
time. The README roadmap's "event-level accumulation across correlated sub-markets" needed a page that puts them
side by side. `/event/[slug]` does that from data the site already reads: one gamma event call (cached 60 seconds)
plus local tables.

- **Price sum.** Only for neg-risk events (at most one outcome resolves Yes) with two or more open, priced
  sub-markets: the sum of the Yes midpoints, plus what buying every outcome at the ask and selling every outcome
  at the bid adds up to. A 盘口加总跨过 100% tag shows when the ask sum is under 100% or the bid sum over it; fees
  and depth are not counted. Placeholder outcomes that have not opened carry no price, so with any of them the
  sum can fall short of 100% by design: the KPI says so and the ask side never raises the tag.
- **01 Sub-markets side by side.** Price and 24-hour change, bid / ask, 24h volume, large net flow (the outcome
  with the largest net), pool holdings, open interest with its change against the day before (`market_oi`), and
  this site's alert count over 30 days. Ended sub-markets fold behind a toggle; placeholders and anything past
  300 sub-markets are counted under the table, not listed.
- **02 24-hour large-fill flow.** The scanner's 24-hour window of fills of $10k or more, cut to this event's
  sub-markets. The window cache moves from `app/api/scan/route.ts` to `lib/scanWindow.ts` so both share one
  20-second cache: with the scanner's default view warm, opening an event page adds no upstream call. Each row is
  one wallet's total across the event, cash-flow basis (buying any outcome counts as a buy, Yes and No are not
  netted), with up to six legs and a whitelist / pool / candidate / market-maker tag. The 20 wallets with the
  largest buy plus sell are listed. This is event-level accumulation at $10k a fill; split buys under $10k stay
  per market on `/accumulation`. If the window cannot be fetched the page still answers, with a fixed
  "large-fill window unavailable" message; the raw upstream error goes to the log only.
- **03 Smart-money holdings and 04 site alerts.** The holdings board's hourly snapshot cut to the event (one
  side per wallet per market, hedged wallets left out, five largest holders per side), and this site's alerts on
  the event over the last 30 days with counts by type and the latest 30.
- **Ways in.** The market card header gains a 事件页 button when the market belongs to an event, and pasting an
  event link on `/market` that resolves to several markets now offers 并排看整个事件 → beside the candidates
  (`/api/market/resolve` returns `eventSlug`). The guide gains an 事件页 section.
- **Contract.** `/api/event/[slug]` serves the page (bucket `event`, 60 a minute per IP, 300 site-wide). Keyed
  callers get `/api/event-card/{slug}` (scope `market`, api-access §22), the same projection without the display
  extras: wallet readings carry the pool status, score band, win rate and market-maker flag, never the raw score.
  MCP server 0.3.7 adds `get_event_card`.
- The wallet dossier's English 卖出 column header reads "Sell" instead of "Sells", matching "Buy".

**Display only.** The page sends no alert, feeds no signal, consensus, strategy or scorecard, and nothing reaches
`/record` or the hashed digest. No new tables (still 89); the suite is now 3883 tests across 311 files.

### 2026-11-04 — Pre-game / in-play tag (「赛前 / 赛中」)

Sports were 78% of the August audit sample, and a fill an hour before kick-off says something different from one
in the second half. gamma's market metadata has carried the kick-off time (`gameStartTime`) since 2026-09-23, so
the tag costs no new upstream call.

- **Where it shows.** Every row of the alert feed (`/alerts`) and the scanner gets a grey 赛前 2.5 小时 or
  赛中 40 分钟 tag (`app/GamePhaseTag.tsx`), with the kick-off in local time on hover. Telegram large, consensus
  and cohort alerts and their Discord copies gain a line of its own before the market numbers,
  🏟 赛前 2.5 小时 · 开赛 11-04 19:00 UTC (Discord shows the kick-off as a local timestamp). Large and smart alerts
  are judged at the fill time, consensus and cohort alerts at the round that found them.
- **What counts.** Kick-off is the market's own `gameStartTime` only. Unlike the pre-game and in-play whale tiers,
  it never falls back to `eventStartTime`: a championship-winner market's event starts with the season and would
  read as in-play for months, so a few markets those tiers split get no tag here. `gameStartTime` is not
  sports-only (38 non-sports markets among the top 500 active ones carried it on 2026-09-24), so the market also
  needs a sports or esports category, league names included, or a gamma `sports_` fee type. In-play means after
  kick-off. Upstream gives no end time, so a fill after the final whistle and before settlement is in-play too,
  and every display says how long since kick-off.
- **Local cache only.** `lib/gamePhaseRead.ts` reads `market_meta` and `event_category` and never calls
  upstream; the Telegram large alert uses the meta the engine has just fetched. A market with no cached meta, or
  one cached before `META_V` 4 (settled markets saved before 2026-09-23), gets no tag.
- **Contract.** `bus[]` events, and the webhook `bus` body built from the same schema, gain additive `gamePhase`
  and `gameStartTs` (api-access §7, §16). They are computed when read and never stored, so a later read can fill a
  null or follow a rescheduled game. They are bus-only: an `active[]` row folds several event times into one, and
  `lib/busFeedParity.test.ts` lists them as such. MCP server 0.3.6 describes them on `get_signals`.

**Display only.** No alert is filtered out, and no signal, consensus, strategy or scorecard changes; nothing
reaches `/record` or the hashed digest. No new tables (still 89); the suite is now 3841 tests across 308 files.

### 2026-11-04 — Open interest trend (「未平仓量走势」)

`/pulse` tab 06 compares one day's open-interest change with that day's volume, which tells new money from
turnover for that day only. Whether money kept coming into a market, or came on a single day, needs the days in
a row. Polymarket's `/v2/oi` has no history; the engine's own daily snapshots (`market_oi`, kept 35 days) do.

- **Market card section 04.** Every market card gains a 未平仓量走势 section
  (`app/market/[conditionId]/OiTrendSection.tsx`, from `lib/oiHistory.ts`), fetched on its own through
  `/api/market/[conditionId]/oi` when the card opens. It shows the last 7, 14 or 30 days of readings as a line,
  that day's price move in a pane below on the same day axis (two panes, never two scales on one chart), and a
  table of each day's change, volume, reading and prices. The summary gives the change from the first reading to
  the last, how many days rose, fell or stayed flat, the streak ending on the last day, and how much of the move
  came on the biggest day. Hover and the arrow keys step through the days. The later sections are renumbered
  05–07.
- **One basis in two places.** The summaries come from `lib/oiTrend.ts`, which is pure, and every row of the
  `/pulse` open-interest board gains a 近 7 天 column from the same function: the 7-day change, with the streak
  (or the up and down days) beneath it. A day's change below both 1% of the previous reading and $10,000 counts
  as flat, so a $10,000 riser on the board is always up. The change from first to last reading ignores missing
  days (open interest is a stock); day-by-day changes need two consecutive readings, and a flat or missing day
  breaks a streak.
- **What the chart does not pretend.** The window ends at the site's newest snapshot, not the market's own, so a
  market that left the snapshot set (no fill of $2,000 or more in three days) shows its last days as empty.
  `market_daily` keeps only the first and last large fill of the day's busiest outcome, which can change from day
  to day, so prices are folded onto one outcome as 1 − p, and a name that matches neither cached outcome gets no
  price. A stale snapshot gets the amber note; neg-risk markets are drawn without a reading; readings taken
  outside 21–27 hours apart are flagged.
- **Contract.** `GET /api/oi-history/{cid}` (api-access §21) is a new read: key, `realtime` only, no scope, no
  rate limit, zero upstream, built from a named projection. `/api/pulse` rows gain an additive `trend`. MCP
  server 0.3.5 adds `get_market_oi_history`.

**Display only.** No alert, signal, consensus or scorecard changes; nothing reaches `/record` or the hashed
digest. Zero upstream: both routes read local tables only. No new tables (still 89); the suite is now
3806 tests across 304 files.

### 2026-11-04 — Combo settled record (「结算战绩」)

`/combos` showed each combo's leg product (the leg prices multiplied, the all-win chance if the legs were
independent) and the fill's premium over it, labelled unvalidated: nothing compared either price with how often
combos actually won. The settled record does, from the 90 days of combo tables the engine already keeps.

- **The card.** A 结算战绩 card at the bottom of `/combos` (`lib/comboRecord.ts`). Settled combos grouped by leg
  count (2 / 3 / 4 / 5+) and by event (same game, different games, partly the same), each with the actual all-win
  rate and its 95% range, the average fill price, and the average leg product. Each price gets a reading: above
  the range, inside it, or below it. The card ignores the page's filters, and lists why every other collected
  combo was left out.
- **Chosen so the sample cannot lean.** Each combo counts once, using only its all-win buys at their
  share-weighted price; combos with only against-side buys, or an unknown side, are left out. One losing leg
  settles a combo at once while a win waits for the last leg, so picking whatever already has a result would let
  early losses in first. A combo therefore enters only two days after its last leg ends, won or lost. The engine
  stops refreshing a combo 14 days after its fills, so one whose last leg ends after its first fill plus that
  window is left out too: its loss would be seen, its win might not. Past-due combos that have not settled
  (disputes, delays) and partial payouts are counted apart.
- **Honest ranges.** Combos decided on the same UTC day often bet on the same games, so the Wilson range uses the
  number of such days as its sample size (`clusteredInterval`, the same correction the alert scorecard uses for
  markets). Under 30 days every reading is 样本不足 — which is what the card will say for its first month. The leg
  product is compared on the combos whose legs were read within 30 minutes of a fill, against that subset's own
  range. Fees are not counted.
- **Contract.** `/api/combo-radar` (api-access §18) gains an additive `record` block through a named projection,
  untouched by any parameter, and four more `rules` numbers (`keepDays`, `recordGraceDays`, `recordWindowDays`,
  `recordMinDays`). MCP server 0.3.4 describes it on `get_combo_radar`. The page's leg-product notes and the
  guide now point at the card instead of saying "unvalidated".

**Display only.** No alert, signal, consensus or scorecard changes; nothing reaches `/record` or the hashed
digest. It reads local tables only, memoised per database head and hour. No new tables (still 89); the suite is
now 3774 tests across 300 files.

### 2026-11-04 — Telegram bot: wallet cards and the holdings top five

The bot answered market links and nothing else. Someone who saw a wallet on Polymarket had to open the site to
ask what this site thinks of it, and the holdings board had no Telegram view at all.

- **Wallet cards.** DM the bot a wallet address, a `polymarket.com/profile/0x…` link, or `/wallet 0x…`, and it
  answers with a card (`lib/botWallet.ts`): the wallet's standing here (whitelist, pool or candidate, score and
  band, market maker), the settled record (settled markets, win rate, ROI, net P&L on the profile basis the score
  uses), the P&L breakdown from the official curve (all-in and profile P&L, trading against rebates and rewards,
  fees, the reading, the largest drawdown), and the three largest open positions linked to their market pages. A
  `polymarket.com/@name` link gets a reply saying how to find the address: turning a name into an address would
  be one more upstream request.
- **Same services, same budget as the dossier.** The settled record comes through `getWalletStats` and its
  24-hour cache, the breakdown through `getWalletPnlView` and its 10-minute cache, the positions from one
  `/v2/positions` page cached for 60 seconds. Each card charges the `wallet-profile` and `wallet-pnl` buckets the
  web pages charge, both tiers. A chat linked to a site account spends that account's budget at its plan's
  multiplier; any other chat spends its own at the anonymous one (seven breakdowns a minute). When a bucket is
  spent, or the engine is unhealthy, those sections make no upstream request: the card shows the local cache and
  the hourly pool snapshot instead and says so. Wallet cards count against the bot's per-cycle card cap.
- **No alert hits on the card.** The bot does not know the reader's plan, so listing this site's alerts on the
  wallet could get round the free tier's public delay. The card links to the full dossier instead.
- **`/holdings` (or `/top`).** The holdings board's top five under the page's default filter (at least two pool
  wallets on the same side, ranked by wallets, then value), with the other side and the resolution progress, from
  local tables only (`lib/botHoldings.ts`).
- **Menu.** The bot registers `/wallet` and `/holdings` beside `/login`, `/connect`, `/card` and `/help`, and
  `/help` describes both.
- **One limit for the wallet bucket.** The dossier, the self-test, the Discord `/wallet` query and the bot now
  read the `wallet-profile` limits from one constant (`WALLET_PROFILE_LIMITS` in `lib/walletStats.ts`) instead of
  three copies of `{ perIp: 120, global: 400, cost: 3 }`.

**Display only.** No alert, signal, consensus or scorecard changes; nothing reaches `/record` or the hashed
digest. No new tables (still 89); the suite is now 3761 tests across 299 files. No contract endpoint: the card's
data is already served by `/api/wallet-card/{address}/pnl` and `/api/holdings-board`, and the settled record and
open positions are the dossier's.

### 2026-11-04 — Daily smart-money digest (「聪明钱动向」)

The holdings moves, open-interest readings, combos and big-winner backtrack each had a page, and personal rules
could pick them one event at a time, but nothing summed up a day of them. The digest is that summary: one
message a day on Telegram and Discord, and a second image on the X weekly post. It is a research reading like
the personal ones, labelled the same way, and nothing reaches `/record`.

- **Four sections, local tables only** (`lib/smartMoneyDigest.ts`). For the previous UTC day: the market sides
  pool wallets added to and trimmed most, with how many wallets (exits only once confirmed; unconfirmed ones are
  counted apart); markets where open interest grew with new money, the `/pulse` reading over the day's two
  snapshots, binary markets only, or a line saying the snapshots or volume are not complete yet; the largest
  combo fill with its legs and the day's combo total; and the big wins settled that day, each checked against this
  site's own earlier records the way `/discovery` does (flagged and how early, not flagged, not yet judged). A
  section that fails is logged and left out; a day with nothing in any section is not posted.
- **Telegram.** A new `moves` switch per target (③ 🧭 聪明钱动向), off by default, posted at 14:00 UTC with
  the other content posts, once a day. The message has a link to each page it draws on.
- **Discord and personal rules.** A new `moves` kind. Channel routes are the tenth kind; the guild setup creates
  the route in the daily-brief channel paused, to be resumed in `/manage` → Discord. Personal rules can pick it
  in `/me`. Discord gets a shorter copy (top two per section, the page link at the end) under the event key
  `moves:<day>`, so a late day is still delivered once.
- **X weekly post, second image.** `/api/og/weekly-moves` draws the seven-day version in English (1200×675,
  204 when the week is empty). With the new `weeklyMoves` switch on (off by default), the weekly post carries it
  as a second image: still one post, at the same cost, and a 204 or a failed fetch posts the report card alone.
- **Big winners read for the digest too.** The 30-minute read of today's big-winners board now also runs while
  a digest outlet is on, so the backtrack section has the day's wins on a quiet site. Still at most 48 requests a
  day, and none while nothing wants them.
- **Fix: Telegram switches that did not save.** The `/manage` route that saves a target's switches checked them
  against a hand-written list missing cohort, pulse, scorecard and weekly, so ticking those did nothing. It now
  uses a list built from the defaults (`TgKindsPatch`), and the X switches the same way (`XKindsPatch`).

**Display only.** No alert, signal, consensus or scorecard changes; nothing reaches `/record` or the hashed
digest. No new tables (still 89); the suite is now 3723 tests across 297 files. No contract endpoint: each
section's data is already served by `/api/holdings-moves`, `/api/pulse` (its `oi` block), `/api/combo-radar` and
`/api/big-winners`.

### 2026-11-04 — Personal rules: four research readings

Personal watch rules could only follow what the channels already carried: large fills, consensus, discovery,
strategy events and the daily reports. Holding moves, the resolution progress of the top holdings, combos and
big winners were on their pages and nowhere else. Display-only data in a personal push was a decision for the
owner first; the answer was yes, labelled 「研究读数，不是信号」, and nothing into `/record`.

- **Four new event kinds, personal rules only.** 持仓变动 (an open, add, trim or exit of $1,000 or more by a pool
  wallet), 结算进度 (one of the board's top 50 markets entering its challenge window, challenged, at a UMA vote,
  or resolved on-chain, with both sides of the board; a market this site first checks when it is already
  resolved is not pushed), 组合单 (a combo fill of $1,000 or more, with its legs) and
  大赢家 (a big win the first time this site saw it on a winners board). They are built from local tables in
  `lib/personalEvents.ts`; the Discord channel routes keep their nine kinds and never receive them.
- **Labelled on every message.** Each opens with the kind and 「研究读数，不是信号」 and closes with 不进战绩 ·
  非投资建议 · 只读非托管. Telegram and the inbox get a plain copy (no Markdown asterisks); a Discord DM gets its
  own copy, escaped, with times in the reader's zone and links that do not unfurl.
- **An exit waits until it cannot be withdrawn.** An exit is provisional until the wallet's next compared read,
  which can still show that the previous read missed the position. `smart_position_moves` gains `confirmed_at`,
  set by that read, or when the wallet leaves the pool or its rows are purged after a day; exits are pushed then,
  about an hour after the snapshot. Exits already in the table were marked confirmed at their own snapshot, so
  the first round after the upgrade pushes none of them.
- **Pushed when this site learned of it.** The notification cursor looks back two minutes, so an event stamped
  with an upstream time that arrived late would fall behind it. A combo fill is pushed once its legs are known,
  at the later of when the trade feed delivered it (new `combo_fills.seen_at`, existing rows set to their trade
  time) and when the legs were first read. A rule's market id matches any of a combo's legs, and market ids now
  match regardless of letter case.
- **Big winners logged when first seen.** A new `big_win_sightings` table keeps each big win the first time a
  winners snapshot shows it, with the board and rank, for 30 days. Snapshots the pages and `/api/big-winners`
  compose are logged as before (no extra request); while an active rule picks big winners, the engine also
  reads today's site-wide board itself every 30 minutes, at most 48 requests a day, so a quiet site misses none.
  The big-winner leads are still logged from page views only, so the share the early-December funnel decision
  reads keeps the same sampling.
- **On `/me`.** The four kinds appear in the rule editor with a note on what they are and their delays. Following
  from a wallet page now ticks holding moves and big winners too; from a market page, holding moves, resolution
  progress and combos.

**Display only.** No alert, signal, consensus or scorecard changes; nothing reaches `/record` or the hashed
digest. One new table, `big_win_sightings` (89 in all), two new columns; the suite is now 3691 tests across 296
files.

### 2026-11-04 — Holdings board: where the top markets stand in UMA settlement

The settlement radar on `/record` follows only the markets behind this site's published signals. The markets
the pool holds most were not followed at all: a market at the top of `/holdings` could be in its challenge
window, or at a UMA vote, with nothing on the board to say so.

- **An engine loop for the top 50.** Every 10 minutes the engine takes the holdings board's first 50 markets in
  its default order and picks which of them to ask `/v2/resolutions` about, through the per-market cache the
  radar and the market card already share. A proposal in its challenge window, a challenge, a UMA vote, a state
  this site does not recognise, a market never checked, and a market past its end time with no proposal yet
  (or one the local gamma cache reports closed or under UMA review) are checked every round. A market not yet
  due, or one the upstream has no record of, is checked again after an hour. A resolved market is not asked
  again. At most 30 markets are checked a round, the fastest-changing first, and the rest wait for the next.
- **Stored, so the pages stay zero-upstream.** Each market's latest state goes into `settlement_watch`, which
  `/holdings`, `/api/holdings` and `/api/holdings-board` read locally. Every change of phase, proposed outcome
  or re-proposal goes into `settlement_changes` with when this site saw it, kept 90 days, so personal-rule
  settlement events can be built on it next. A market seen for the first time is logged only once it is past
  pending.
- **Marks on the board.** A market in its challenge window shows the proposed outcome; a challenge and a UMA
  vote show in amber; a re-proposal and an extended review get a tag of their own; a market resolved on-chain
  shows the result as plain text. The hover gives the expected settlement time (an upstream estimate, not a
  deadline), whether the proposal falls on the side with more wallets (not said when both sides have as many),
  and since when this site has seen the state. Markets with no proposal yet carry no mark: that is most of the
  board. A new 结算进度 filter (全部 / 结算中) keeps only the markets in a challenge window, challenged or at a
  UMA vote. A note under the table counts each state and when it was checked, and an amber strip appears when
  no round has succeeded for 30 minutes.
- **External API and MCP.** `/api/holdings-board` gains, additively, a `settlement` object on each market
  (named fields: phase, upstream status, the proposed or final outcome with its name, re-proposal, extended
  review, expected, updated and resolved times, whether a vote decided it, since when and when it was
  checked), a `settlement` overview at the top (counts, last check, stale, cadence), and a `settlement=active`
  filter that falls back to `all` silently, like the other parameters; `conditionId` and the filter combine
  (api-access §18, §16). MCP server 0.3.3 adds the filter to `get_holdings_board`.
- **On the status page.** The loop sends no heartbeat, for the same reason as the holdings snapshot, so it is
  the fourth loop in the display-page block on `/status` and in `/api/display-loops`, stale after 30 minutes
  without a successful round. A round with nothing due counts as one; a round in which every lookup failed
  does not.

**Display only.** Signals, alerts and the record still settle on gamma's `closed` flag, and nothing this loop
reads is written back; a proposal is not a result. Polymarket sees at most 30 `/v2/resolutions` requests every
10 minutes: 4,320 a day at the cap, and about 2,400 when ten of the 50 are checked every round and the other 40
hourly. Two new tables, `settlement_watch` and `settlement_changes` (88 in all); the suite is now 3668 tests
across 294 files.

### 2026-11-04 — Status page: display-only loops and a 24-hour upstream-lag curve

`/status` answered two questions: are this site's loops beating, and is Polymarket's own data behind right
now. Three loops could not be seen there at all. The holdings snapshot, combo intake and open-interest
snapshot deliberately send no heartbeat, so a page could sit on old data while the status page said all
systems were operational. And the upstream reading only covered the moment the page was opened.

- **Display-page data.** A new block under the heartbeat table lists the three loops with their cadence and
  page, a green, red or grey status, how old the page's data is against how old it may get, when the last run
  finished, and how much of it failed (wallets for holdings, leg lookups for combos, markets for open
  interest; a run that got nothing at all says so). Stale is the line each page already uses to call itself
  stale: a holdings snapshot older than 3 hours, 15 minutes without reading the combo feed, no open-interest
  day by 04:00 UTC the day after. A loop with no success yet stays grey ("awaiting first cycle") for the same
  grace from the engine start, then turns red ("never succeeded"). Nothing shows green without a success on
  record, and a failed last run does not turn the row red while the data is still inside its line.
- **Kept out of the overall status.** The three loops still send no heartbeat and stay out of `/api/health`:
  when they stop, alerts, signals and delivery carry on, and the badge colour still mirrors `/api/health`.
  The headline no longer says all systems are operational while one is stale ("core loops operational · n
  display feeds stale"), and a red strip names them.
- **Upstream lag, last 24 hours.** The engine now asks `/v2/status` once a minute and records the minute's
  verdict and lag (one row a minute, kept 24 hours). Under the live reading, a line chart shows the day's lag
  with the slow threshold dashed and slow minutes in red, over a status band (normal, slow, can't tell, no
  record). Minutes that could not be measured or were not recorded break the line instead of being bridged.
  A crosshair, or the arrow keys, reads any minute. A summary row gives the median, the maximum and when, and
  how many minutes were slow, unmeasured or missing; a table lists the latest eight runs of them.
- **Three small fixes on the same page.** Two heartbeat rows (daily market aggregation and 𝕏 auto-posting)
  had no English and showed Chinese on the English page; `app/loopRegistry.test.ts` now checks every loop name.
  Lag values keep their seconds below an hour, so a slow 2 minutes 44 seconds no longer reads "2m", the same as
  the red line. And on phones, "age / threshold" in the heartbeat table stays together instead of splitting
  to either side of the card.

Display only: detection, signals and every published number are unchanged. Two public endpoints,
`GET /api/display-loops` (always 200; staleness is in the body) and `GET /api/upstream/history`, both local
reads with no upstream call (api-access §13, §16); MCP server 0.3.2 adds `get_display_loops`. Polymarket now
sees up to two `/v2/status` requests a minute instead of one (1,440 more a day, far inside the route's 100 per
10 seconds). One new table, `upstream_lag` (86 in all); the suite is now 3645 tests across 292 files.

### 2026-11-04 — Big-winner backtrack: did this site flag it first?

The big-winners view on `/discovery` showed who won big and whether the wallet was in the pool, but not
whether this site had said anything about that bet before it paid. This batch looks back at every row from
local records, and keeps a log of the winners the pool does not have yet.

- **The "flagged here first?" column.** Before the market settled, did this site have an alert for that wallet
  on the winning side of that market (a large or smart-money buy, or a cohort alert listing it), a consensus
  alert listing it, or the winning side of that market on the holdings board? A row that did shows how long
  before settlement the earliest record was, which kind it was and the price then; the hover gives the count
  of each kind. A row that did not says so plainly. Combos are not a single market and are not judged.
- **Which side won.** Read from the gamma settlement already cached locally (closed, not disputed, exactly one
  outcome price at 1). The loops that ask gamma about a market are the ones that left records on it, so a
  market with records is usually settled locally within an hour or two. Until then a row with records reads
  "pending" and is judged on a later visit, never guessed.
- **Out-of-pool leads.** A big winner that is not in the pool (not tracked or a candidate, known market makers
  left out) is logged the first time a winners snapshot shows it. Once a day, after seeding and admission, the
  log checks who has joined the pool since. A line under the table says how many leads are logged and, of
  those at least 30 days old, how many joined on their own within 30 days: the share the "big winners into the
  funnel" decision waits on (around early December). Nothing is written to the candidate funnel.
- **An index on alerts by market.** Alerts are found by an expression index on the payload's market id
  (`idx_alerts_market`). A `LIKE` scan took 0.4 s per wallet on 200,000 alerts; the index answers 50 rows in a
  few milliseconds. It is built once, the first time the database opens after the upgrade.

Display only: alerts, consensus, the pool and every published number stay as they were, and none of it calls
upstream. `GET /api/big-winners` gains `backtrack` on each row and `holdingsArchiveFrom` and `leads` at the
top, all additive (api-access §18, §16); MCP server 0.3.1 describes them. One new table, `winner_leads` (85 in
all); the suite is now 3622 tests across 287 files.

### 2026-11-04 — Consensus retention: are those wallets still holding?

A consensus row says which pool wallets net-bought one outcome inside the window. It could not say whether
they still hold it: the window only sees fills at the page's $2,000 floor, so a wallet that sells in smaller
pieces, merges its shares or moves them out still reads as a member. The hourly holdings snapshot already reads
every pool wallet's open positions, so this batch checks each member against it.

- **The 还拿着 (still holding) column.** Each row on `/consensus` gains a count of holders over holders plus
  exits. A wallet holds if its snapshot still has at least $1,000 of that side (cost or value, whichever is
  larger, the line the holdings board counts a holder by). It has exited if a whole-book read taken at least
  15 minutes after its buy no longer has the side, or has less than that.
- **What is not counted as an exit.** A wallet whose buy is newer than its latest read is "not snapshotted
  yet". A wallet with no read, a read more than three hours old, an empty read held back for confirmation, or
  a book too large for one page that does not show the side is "unknown". Both are counted on their own lines
  under the fraction, not in it. A settled market is not judged, since positions waiting to be redeemed leave
  the snapshot, and nothing is judged while the snapshot is missing or more than three hours old.
- **Per wallet.** The expanded row gains an "in snapshot" column naming each wallet's state, with the reason
  and the read's time on hover. The live "current position" column beside it wins when the two differ.

Display only: consensus detection, alerts and published numbers do not change, and the column reads the local
snapshot with no upstream call. `/api/consensus` is a site route, so the contract gains no field: consensus
reaches subscribers as signals, which are frozen when sent, and the snapshot itself is already served by
`/api/holdings-board`. No new tables (still 84); the suite is now 3605 tests across 285 files.

### 2026-11-04 — Holdings signal validation: would following the board have paid?

The holdings board is display only, and the plan's first gate (around 11-17) decides whether it becomes a
signal. This batch builds the evidence for that decision, with the rules fixed before any result is seen.

- **The events.** Each market side's first day in the daily archive (`smart_positions_daily`: sides held by
  two or more pool wallets at the day's last snapshot, completed UTC days only) is one event, entered at that
  snapshot. Sides already in the archive on its first day are counted but not used, since nobody knows when
  they formed. An event that follows a day with no archive at all is kept and counted. A side is judged only
  once, so the archive's 180-day rolling delete cannot make an old side appear again.
- **The prices.** An hourly engine loop asks gamma for each market's token, taker fee rate and settlement,
  and reads the CLOB price history once the 1-, 3- and 7-day marks are due (up to 200 markets and 120 series
  a pass; a backlog drains on later passes). The entry is the last price at or before the snapshot, up to 6
  hours back and never after it, and otherwise the snapshot's own price. A mark is the last price at or before
  it; a market that stopped trading before the mark and has since settled marks at its settlement price.
  Settlement is gamma's `closed` outside a UMA dispute. The rows live in `holdings_signal_events`.
- **The report.** `/manage` → 阈值重推 gains a holdings signal validation card
  (`/api/admin/holdings-validation`: admin token, no upstream call, downloadable as JSON). Each event scores
  the mark or settlement minus the entry minus the taker fee, rate × p × (1 − p): the buy is always charged,
  a sale at a mark is charged too, and holding to settlement is not, since redemption is free. Events whose
  fee rate is unknown are left out rather than priced at zero, and the spread is not modelled. Errors are
  clustered by market. Only the hold-to-settlement 95% interval is read; the three marks are supporting
  evidence, Bonferroni-corrected together, and nothing is read below 30 markets. Breakdowns by wallet count,
  entry price and whether the latest wallet entered within 48 hours are shown without a verdict. The card's
  first line says what the reading means under the plan's rule: publish only if the interval is above zero.

Research only: nothing is pushed, scored or published, and no published number changes. The database has one
more table (84), and the suite is now 3592 tests across 283 files.

### 2026-11-04 — Holdings moves: what the pool opened, added, trimmed and exited

`/holdings` showed who is holding; nothing showed who just moved. The hourly snapshot already reads every
pool wallet's open positions, so this batch compares each read with that wallet's previous one and keeps the
differences.

- **The Moves view.** `/holdings` gains a Holdings / Moves switch. Moves lists the opens, adds, trims and
  exits of $1,000 or more, grouped by snapshot, newest first, with filters for the kind of move, the window
  (24 hours, 7 days, 30 days), the size ($1k, $10k, $50k) and a search over markets and wallets. Each move
  shows the shares before and after, its size in dollars (shares moved times price, or the change in cost,
  whichever is larger, as on the board), and for opens and adds the average price of what was added. Moves
  are kept 30 days in `smart_position_moves`.
- **A missing position is not an exit until the other explanations are ruled out.** A wallet whose fetch
  failed is not compared. Only a whole book (no next page) can produce an exit, and a book that was partial
  last time counts a new position as an open only if it was entered after that read. A position the upstream
  marks as settled or redeemable is not an exit; the remaining candidates are checked against gamma's
  `closed` flag, so a settlement is not an exit and an unknown state is held back for the round. An empty
  read of a wallet that had three or more positions is held for one round, and a round in which half of those
  wallets (at least five) read empty is held entirely. A change whose last activity predates the previous
  read by more than 15 minutes means the two reads disagree, and is not recorded. When a position comes back
  that way, the previous read missed it, and the exit recorded then is withdrawn. Wallets new to the pool
  are stored first and compared from their second read. The page says when exits were held back or a
  wallet's empty read was not believed.
- **In the API and MCP.** `GET /api/holdings-moves` (`docs/api-access.md` §20) serves the same feed to
  realtime keys, with no scope needed and no upstream call: filters `kind`, `windowHours`, `minUsd`, `wallet`
  and `conditionId`, a per-kind summary, the run's counters, and each wallet's reading as a score band.
  `kind` is an open set, and an exit stays provisional until that wallet's next read (at most 24 hours).
  MCP server 0.3.0 adds `get_holdings_moves`.

Display only: nothing is pushed, scored or published, and the board's numbers do not change. Later
personal-rule alerts and daily digests can read their events from this table. The database has two more
tables (83), and the suite is now 3571 tests across 280 files.

### 2026-11-04 — gamma: keyset routes first, the deprecated ones only as a fallback

The canary's first live run (the batch below) found that gamma's `/markets` and `/events` are past their own
shutdown date: every response carries `Deprecation: true`, `Sunset: Fri, 01 May 2026 00:00:00 GMT` and
`Warning: 299 - "use /markets/keyset"`. Market metadata, settlement, early-winner discovery, link resolution,
event categories and Up/Down discovery all read those two routes, so switching them off would have stopped all
of these at once.

- **One client for every gamma list read.** `lib/gammaClient.ts` asks `/markets/keyset` or `/events/keyset`
  first. They serve the same rows, but answer `{markets | events: [...], next_cursor}` instead of a bare array,
  page by `after_cursor` (an `offset` is refused with 422) and return 20 rows unless told otherwise, so lookups
  by id or slug now send `limit=100`. Checked live on 2026-11-04: lookups by slug, with and without `closed`,
  the closed feed's `order=closedTime` and `volume_num_min`, and the Up/Down window times, which match the old
  route character for character. The canary run on this pull request then sent the same queries from a GitHub
  runner: a batch of five condition ids came back as the same five markets from both versions, with no field
  differences, and so did two event slugs and the closed feed's first page of 100. An earlier check through a
  web-fetch tool had got only the first of two repeated `condition_ids` keys back from either version; the
  runner's plain HTTP client gets them all, so that was the tool.
- **The old routes stay as a fallback while they answer.** When keyset answers non-2xx, cannot be reached or
  sends a shape the client does not recognise, the same query goes to the old route, with a log line at most
  every ten minutes per caller. The early-winner closed feed walks keyset by cursor. If its first keyset page
  fails, the whole walk uses the old route's offset paging. A keyset failure after the first page throws
  rather than restart by offset, because the pages would overlap.
- **Two small differences.** Event-category lookups now go through the shared retry, as the other gamma calls
  already did, and show up in the upstream meter as `eventCategories`. Link resolution only takes a row whose
  slug matches the one asked for, so an upstream that stopped honouring the filter reads as "not found"
  instead of returning some other market.
- **The canary watches the switch.** The seven gamma probes now ask keyset, and fail when a fetcher had to fall
  back, even though the data arrived. A new probe, `gamma-keyset-diff`, sends the same queries to both versions
  while the old one still answers: a batch of condition ids, a settled market, a market slug, a batch of event
  slugs, and the closed feed with its second keyset page. It compares the rows on the fields the parsers read
  and that do not move between two requests. Keyset missing a row the old route returned fails; other
  differences warn. The deprecation headers it meets are expected and only noted. When the old routes stop
  answering it warns, which is the cue to delete the fallback and this probe.

Nothing on the site changes: the same rows and, while keyset answers, the same number of requests. The suite
is now 3537 tests across 277 files.

### 2026-11-04 — Upstream canary: a daily check that the site can still read Polymarket

Until now an upstream change showed up as a broken page or a figure that stopped moving. Net P&L kept reading
the undocumented `user-pnl-api` host for an unknown length of time after it began refusing fresh requests (see
the corrections table). Data API v1 was retired on 2026-11-02, and gamma's `/markets` and `/events` are
announced for deprecation with no date. This batch adds a job that reads every route the site depends on once
a day and opens an issue when one changes.

- **What it checks.** 30 probes call the site's own fetchers, the same functions the pages and loops use: 18
  on the Data API v2, 7 on gamma, 3 on the CLOB (one of them the market WebSocket), 1 on the Polygon RPCs and
  1 on the official changelog. A recorder in place of `fetch` keeps each exchange's status, deprecation
  headers, raw row count and first raw row. A probe fails when its fetcher can no longer read the route: a
  final non-2xx after the retries, a field gone, rows the parser dropped, or units that moved (a price outside
  0–1, a timestamp not in seconds, a `$5,000` cash filter answering smaller fills). It warns when the route
  still reads but someone should look: a deprecation header, a feed that stopped moving, a silent WebSocket,
  one of the two RPCs down, or a changelog entry about something the site reads.
- **Samples come from the live feed.** The market and wallet come from the large-trade feed, a second wallet
  from the weekly profit board, a settled market from big winners, a token from the BTC Up/Down discovery. When
  one cannot be fetched, the probes that need it are skipped with the reason, so one outage is reported once.
- **Where it runs.** GitHub Actions, daily at 22:47 UTC (06:47 in Beijing), about 40 requests a run. Not in the
  engine: it spends none of the site's upstream budget and still reports when the site itself is down.
  `npm run canary` runs the same thing anywhere that can reach Polymarket.
- **The issue.** Runs on `main` keep one issue labelled `upstream-canary` in step with the report. The first
  failure or warning opens it. Each later run replaces its body, and adds a comment only when the set of
  findings changes, so an unchanged problem does not ping anyone every day. The first clean run closes it. A
  run that crashes before writing a report counts as a problem. Failures turn the run red; warnings alone keep
  it green but still open the issue.
- **Pull requests and hand runs.** Pull requests that change the canary itself run it, to show the live
  result before merging. A run by hand on another branch checks a fetcher change against live data. Neither
  touches the issue.
- **The changelog.** It reads `docs.polymarket.com/changelog.md` and warns about entries newer than
  2026-11-02 (the last one read, "Data API v1 retirement") that are at most a week old and name something the
  site reads. Unrelated entries are listed without a warning.

- **What the first live run found.** On this pull request, 23 probes passed and 7 warned, and no finding was a
  false alarm. All 7 warnings are gamma: every `/markets` and `/events` response carries
  `Deprecation: true`, `Sunset: Fri, 01 May 2026 00:00:00 GMT` and `Warning: 299 - "use /markets/keyset"` (on
  `/events`, `"use /events/keyset"`). The sunset date has already passed and both routes still answer, so they
  could be switched off without further notice. The report lists such headers once per route, under their own
  heading, with how long ago a sunset date passed.

Nothing on the site changes: no page, number or API field. `lib/pusdBalance.ts` now exports its RPC list so
the probe reads the same two endpoints. The suite is now 3505 tests across 276 files.

### 2026-11-03 — External API: endpoints for the new features

The nine features shipped earlier the same day (the batches below, from the market card's holders to the
open-interest tab) were pages only: a key holder could read signals, views and the market card, and none of
these. This batch adds them to the API contract (`docs/api-access.md` §18 and §19). Every change is a new path
or an added field. No existing path, field or default changed, so there is no version bump.

- **Three reads (§18).** `GET /api/holdings-board` is the hourly holdings snapshot behind `/holdings` (filters
  `hold`, `minWallets`, `conditionId`). `GET /api/combo-radar` is what `/combos` shows: the collected combo
  fills with their legs, the 24-hour figures and the markets combined most often (filters `status`, `minUsd`,
  `wallet`, `conditionId`). `GET /api/big-winners` is `/v2/biggest-winners` with the same period's profit board,
  as on `/discovery` (`period`, `category`). The first two read only this site's tables. Big winners relays the
  site's 10-minute shared cache, so more subscribers do not mean more upstream requests. None needs a scope,
  under the rule that already exempts views (§4).
- **Four lookups on demand (§19).** Three sections of the market card under `/api/market-card/{cid}/`:
  `holders` (each side's top holders, smart-money tags, the top holders' share of open interest), `resolution`
  (the UMA phase, the outcome proposed or settled, the expected and actual settlement time) and `replay` (the
  price path with this site's alert markers, `view=7d` or `full`). They take the existing `market` scope. The
  wallet card, `GET /api/wallet-card/{address}/pnl`, takes a new `wallet` scope, which `market` does not cover.
  Operator-issued keys with no scope list get it automatically; self-serve keys get neither. Each lookup uses
  the same upstream cache as the web page, so a market read through both costs one upstream request.
- **Realtime only.** All seven answer a delayed key with `403`. Each is a reading of now (the holdings figures
  use only the newest snapshot, combo legs are read in their latest state, lookups query upstream on the spot),
  and none can be rebuilt as of 30 minutes ago, so a copy labelled delayed would be the realtime one.
- **Rate limits and errors.** Each endpoint that reads upstream has a budget per key per minute: holders 15,
  resolution 30, replay 30 for `full` and 10 for `7d`, wallet P&L 15, big winners 30. On top of that it counts
  against the site-wide cap of the web page that does the same thing, since both spend one upstream quota. Over
  either limit the answer is `429` with `Retry-After: 60`. A failed upstream read is `502` and is not cached;
  `500` means a fault in this site. An invalid filter falls back to its default, and the response echoes the
  value used. Only a malformed address or `conditionId` is a `400`, because quietly answering for everything
  is harder to notice than an error.
- **What is sent.** Each response is built from a named list of fields (`lib/contractViews.ts`), so a field
  added to a page does not reach the API by accident. Raw scores never appear: every wallet carries a `reading`
  (`poolStatus`, `scoreBand`, `winRate`, `isMarketMaker`). A few names differ from the site's internals:
  `size` is `shares`, `tokenId` is `asset`, and the wallet P&L's label is `pnlReading`, so that `reading` is
  the same object on every endpoint. Every response carries `updatedAt` and a `notice` that it is a research
  read, not a signal.
- **The score is unchanged.** The wallet card returns the whole breakdown: `tradePnl` (the profile-page figure,
  which the smart-money score uses) next to `economicPnl` (position P&L plus wallet income: rebates, rewards,
  yield and referrals). The score still reads `trade_pnl`; the API only shows the other figure beside it.
- **Public endpoints (§13).** `GET /api/upstream` (upstream health) and `GET /api/record/radar` (the settlement
  radar) are now documented. The radar's `signals[]` gains `codes`, the tier codes in the same order as
  `strategies`, so a client can match a tier without parsing its display name. The `oi` key of `/api/pulse` is
  documented too.
- **MCP server 0.2.0.** Nine new tools, three public (`get_pulse`, `get_upstream_status`,
  `get_settlement_radar`) and six that need a key (`get_holdings_board`, `get_combo_radar`, `get_big_winners`,
  `get_market_holders`, `get_market_resolution`, `get_wallet_pnl`). Replay has no tool, because its price path
  is for drawing. `get_signals` now takes only 6, 12, 24 or 48 for `windowHours`. It used to take any whole
  number from 1 to 24, and the API quietly answered anything but 6, 12 or 24 with the 24-hour window.

On the site nothing changes. The web routes for holders, replay, wallet P&L and big winners now take their
upstream caches from shared modules (`lib/*Service.ts`) so that the API can use the same ones, and the
taxonomy on `/manage` no longer calls the market card the only endpoint that queries upstream.
`docs/signals-api.md` records the design choices, and a new test fails if the doc's endpoint table names a
path that has no route.

The suite is now 3467 tests across 274 files.

### 2026-11-03 — All-in P/L beside the score

The net P/L the score reads is Polymarket's profile figure (`trade_pnl`): before fees, without maker rebates
or liquidity rewards. The dossier's P/L breakdown already showed the all-in figure (`economic_pnl`), but for one
wallet at a time and only after a click. kyd decided the two coexist: the score keeps its basis, and the all-in
figure is shown next to it wherever the pool is listed.

- **Where.** The dossier's 净盈亏 card gains a last line, 全口径 (all-in). The pool table on `/discovery` and the
  whitelist dialog on `/consensus` gain a 全口径盈亏 (all-in P/L) column after 净盈亏, coloured by sign like it,
  with a note that the score uses the column to its left. The tooltip on a wallet's track-record badge gains one
  line with the all-in figure.
- **No extra request.** `economic_pnl` comes from the same `/v2/user-pnl` read as the net P/L, and the cached
  track record (`wallet_stats`) keeps it in a new column, `economic_pnl`. Rows cached before the column show `—`
  until their next refresh, within 24 hours; there is no version bump, so the pool is not refetched all at once.
  Each figure is the newest number in the series on its own. A value the series has not covered yet is never
  read as zero, and there is no fallback to the settled sum, which is neither after fees nor inclusive of
  rebates.

**Display only.** The score, the admission check, consensus votes, alerts and pushes still read the net P/L, so
no published number changes. The suite is now 3376 tests across 264 files.

### 2026-11-03 — Market pulse: open interest, and whether the money stayed

A sixth tab on `/pulse`: 06 未平仓量 · 钱有没有留在市场里 (open interest · did the money stay in the market).
The other pulse boards read trades only, and trades cannot say whether money stayed: $1M of volume can open
$1M of new positions or just move old ones to new owners. This tab compares one day's change in each market's
open interest with that day's volume.

- **What is read.** Once a UTC day the engine reads open interest from `/v2/oi` for every market with at least
  one fill of $2,000 or more in the three days before, largest volume first, up to 4,000 markets. The route
  has no history, only the figure now, and it takes one market per request: a list of ids answers with the
  site-wide `GLOBAL` row. The engine waits for the previous day's trades to be aggregated, so markets that
  first traded that day are in the set, but not past 03:00 UTC; if no pass has started by 06:00 UTC it skips
  the day rather than let the reading time drift. A failed read is retried 10 and 20 minutes later; a market
  the route has no row for is skipped. Every read in a pass carries the same `_cb` cache-buster.
- **Neg-risk markets are not ranked.** On a binary market open interest is the number of complete sets (one Yes
  plus one No, worth $1), so it does not move with price. On a neg-risk market (several mutually exclusive
  outcomes in one event, gamma's `negRisk: true`) converted Noes drop out of the figure, so it moves with
  price. The engine asks gamma for each new market's flag once and carries it forward. Neg-risk markets, and
  markets whose flag is still unknown, are counted at the foot of the card instead of ranked.
- **The tab.** It uses the newest two consecutive days of readings. For each binary market: open interest at the
  later reading with the earlier one in grey, the change in dollars and percent, the day's volume (fills of
  $2,000 or more, the same basis as the other boards), change ÷ volume, and a reading: 新钱进场 (new money)
  at 50% or more, 只是换手 (changing hands) within ±10%, 资金撤出 (money out) at −50% or less, 两者都有 (mixed)
  in between. A market with no such fills that day shows $0 of volume; with under $10,000, a change of at
  least $10,000 is read by its direction alone. Two views of up to 30 rows: 涨得最多 (the largest increases, at
  least $10,000) and 成交最大 (the most traded, at least $10,000). A summary line gives the day, how many
  binary markets have both readings, and the net, total increase and total decrease.
- **How to read it.** Change ÷ volume can pass 100%: volume counts only fills of $2,000 or more, and a match
  that opens a new position is booked once at the taker's price while open interest grows by $1 a set.
  Inventory that market makers split from collateral counts as open interest too, so a rise says money stayed,
  not that anyone took a side. The card says both, gives the two reading times, and calls the reading lines
  this site's own.
- **Stale and empty states.** Amber lines when the newest pair of days is older than expected (a later snapshot
  is missing), when the two readings are not 21 to 27 hours apart, and when the day's trades are not
  aggregated yet. In the last case volume, ratio and reading are left blank: without the day's volume the
  change cannot be told apart, so it is not read by direction. Before the first snapshot, and with only one
  day, the tab says which it is and when the next reading comes.

**Display only.** Nothing is pushed, and no alert, signal, score or record reads this table.

Storage: `market_oi`, one reading per market per UTC day (the value, when it was read, the neg-risk flag), kept
35 days. `/api/pulse` gains an additive `oi` key that reads only this table and degrades to `null` if it fails,
so the other boards still load. The loop checks every 10 minutes and has no heartbeat, like the holdings
loop; the tab judges staleness from the snapshot days. Upstream cost is the engine's alone: up to 4,000
`/v2/oi` requests a day, four at a time, plus gamma lookups in chunks of 20 for markets new to the table.

Checked live before building on it: `/v2/oi?condition=<id>` returns `{"data":[{"condition_id": …, "value":
…}]}`; with the id repeated only the first comes back, and the comma-separated list in the docs returns only
the `GLOBAL` row. Gamma's `negRisk` was `false` on a binary esports match and `true` on an outcome of the
"Balance of Power" event. The tests use those bodies verbatim.

The suite is now 3369 tests across 263 files.

### 2026-11-03 — Combo radar: the combo fills the scanner skips

A new page, `/combos` (nav: 组合单雷达, after 市场脉搏). A combo bundles several legs, each one outcome of an
ordinary market, into one position that pays only if every leg wins. The v2 trade feed carries combo fills
among ordinary ones, and the scanner and the alerts skip them because there is no single outcome to settle
against. This page collects them separately and fills in each leg.

- **What is collected.** Every combo fill of at least $1,000 (shares × price) from the trade feed the scanner
  reads (`/v2/trades`, taker side, cash floor $1,000). A new engine loop reads it once a minute from the newest
  page back to the last fill it saw, at most four pages of 250. If the backlog runs past four pages, the pass
  records a gap and the page says a stretch of combos may be missing. On its first run it reads only the
  newest page, so it does not backfill history.
- **Legs come from the wallet that traded.** A fill names only the combo's position id and its legs' titles
  joined by " AND ", and the API has no lookup by combo or by market. So for each new combo the engine asks the
  trading wallet's combo positions and combo activity (`/v2/positions/combos` and `/v2/activity/combos`, one
  request each). Positions say which side the wallet holds: all legs win, or not all. Activity gives each leg's
  real market id, so a leg links to this site's market card. A combo has only those two sides, so one known
  position id fixes the side of every fill on it. The latest buyer is asked first, since it most likely still
  holds the position. When neither id is known (the wallet has already sold, for example), the fill reads
  方向未知 (side unknown) and gets no result.
- **Refreshes.** An unsettled combo with a fill in the last 14 days is looked up again every three hours, once
  one of its open legs is past its end time. Each pass handles at most 30 new combos and 15 refreshes, three at
  a time. A lookup that fails is tried up to five times in all, 10, 20, 30 and 40 minutes apart.
- **The page.** Four figures for the last 24 hours: combo buys and their wallets, staked, the payout if each
  fill's side wins, and the largest fill. Filters: minimum size ($1k / $5k / $10k), result (all / open /
  settled) and a search over the legs' markets and outcomes and the wallet, all kept in the URL. Each row shows
  up to three legs (more on expanding), the wallet with this site's status and score, buy or sell, the price,
  staked, payout, result and time. The result follows the side the fill bought: ✅ 赢, ❌ 输, ➖ 部分赔付 (a
  voided leg), 进行中 k/n while legs are open, 查腿中 before the legs are known. A sell gets no result.
  Expanding a row lists every leg with its market, picked outcome, price, status and end date, when the legs
  were read, and the transaction on Polygonscan.
- **Leg product, not validated.** Under the price, in grey: the leg prices multiplied together when the legs
  were read, which is the chance of every leg winning if the legs were independent, and the fill's premium over
  it. It is shown only on a buy of the all-win side whose legs were read within 30 minutes of the fill. Legs
  from the same game are often correlated, so it is not a fair price, and the page says the premium is a
  reference only.
- **Markets combined most often.** Over the last seven days, markets that at least two combos (with known legs)
  picked, ranked by how many: combos, wallets, the total of those fills (a fill counts toward each of its
  legs), and the outcome picked most often with how many combos picked it and its latest price. Only buys at or
  above the chosen minimum count.
- **Stale and empty states.** If the trade feed has not been read for 15 minutes, an amber line says so above
  what was collected until then. Before the first run, and when the last seven days hold no combo, the page
  says which it is: combos are much rarer than ordinary fills, so quiet spells are normal.

The biggest settled combo wins were already on `/discovery` (big winners, Combos category), and the page links
there.

**Display only.** Nothing is pushed, and no alert, signal, score or record reads these tables.

Storage: `combo_fills` (one row per fill, kept 90 days), `combos` (one row per combo: both position ids, the
leg product and when it was read, status, legs settled, lookup attempts) and `combo_legs` (one row per leg).
`/api/combos` reads only these, with no upstream request, and is cached for 60 seconds. Like the holdings loop,
the combo loop has no heartbeat: it is display only, and the page judges staleness from the last read itself.
Upstream cost is the engine's alone: one trade-feed page a minute (up to four after a pause), plus two requests
per new combo and per refresh.

Checked live before building on it: combo rows on `/v2/trades` carry `outcome_index` 999, an empty outcome and
slug, a `0x03…` condition id and the legs' titles joined by " AND ", with the combo's position id as
`token_id`. Both sampled fills resolved to their legs through the trading wallet. The positions route labels
legs with team names but gives a zero-padded leg condition id; the activity route gives the real market id
but labels outcomes only Yes / No. The two are joined on the leg's position id and market id.

The suite is now 3333 tests across 260 files.

### 2026-11-03 — Market replay: one point a minute, with every large fill

The market card's replay (section 01) drew CLOB prices every 10 minutes and marked only this site's alerts. It
now opens on the last seven days at one point a minute, and also draws every large fill on the market in that
time, whoever made it.

- **Four ranges.** 6 小时 / 24 小时 / 7 天 / 全程 (6h, 24h, 7d, All). The first three are one fetch of Data API
  v2 `/v2/prices-history` with `bucket_seconds=60`, zoomed in the browser with the right edge on the latest
  point. 全程 is the old view, CLOB every 10 minutes from four hours before the first alert, and it is where
  alerts older than seven days are: the 7-day view counts them and points there. A market that closed more
  than seven days ago has no one-minute prices upstream, so it opens on 全程 with no range control and a line
  saying why.
- **Rings are the market, dots are this site.** A hollow ring is a fill on the market at or above this site's
  large-trade floor (the alert conditions' minimum, $10k by default), taker side, from `/v2/trades`. Rings at
  $50k and up, the 🐳 cutoff, are larger. They sit under the price line in the faintest grey, and this site's
  alert dots stay on top. A fill on the other outcome is drawn at 1 − p, as the alert dots are, and its tooltip
  gives the price it traded at, the plotted price, the amount and the time. The legend counts the rings in the
  range shown.
- **Four requests instead of a cursor walk.** Seven days at one minute is 10,080 rows, just over the
  10,000-row page, and the cursor follow-up could not be probed (the probe tool rejects URLs that long). So
  the window goes out as four parallel requests of at most two days, 2,880 rows at most. If one still reports
  another page, it follows the cursor with the same filters, up to three pages, and otherwise the card says the
  curve may have a gap. Only the last row of the whole series may be the off-grid latest trade
  (`resolution_seconds: 0`); such rows at the end of the earlier requests are dropped.
- **Failures degrade separately.** If the curve cannot be read, the route serves 全程 and says why. If the
  fills cannot be read, the curve is shown without rings and says why. The browser keeps neither response, so
  the next click retries. The curve and the fills are each cached two minutes per market (at most 32 and 64
  markets); 全程 keeps its ten minutes.
- **Budget.** The 7-day view costs 6 units of the replay route's per-minute budget (four curve requests and
  usually one to three pages of fills), 全程 still 2. The per-visitor budget went from 30 to 60 a minute, so an
  anonymous visitor, on half budget, can still open five 7-day replays a minute. The route-wide ceiling went
  from 120 to 240.
- **The latest alerts in the 7-day view.** Alert dots are capped at 200 per market. 全程 keeps the earliest
  200, since it is drawn from the first alert. The 7-day view keeps the latest 200.
- **Time labels in local time.** The axis follows the browser's time zone like the rest of the site (the old
  date labels were UTC) and switches to hours for short ranges. Alert dot tooltips now include the time.

**Display only.** The 1h / 24h prices in the alert history, the markouts and every published number still read
CLOB prices.

Checked live before building on it: the 60-second grid came back contiguous, one row a minute with no gaps;
one-minute rows reached back about seven days and 22 hours; and a page cut short with `limit` answered
`has_more: true` with a signed cursor.

The suite is now 3301 tests across 258 files.

### 2026-11-03 — Status page: is it upstream or us?

`/status` gets a fourth tile, 上游数据延迟 (upstream data lag), and a card under the heartbeat table. When the
site's numbers look stale, the heartbeat table already says whether a loop here stopped. The new tile says
whether Polymarket's Data API is behind.

- **What it reads.** Data API v2 `/v2/status`, the API's report on its own freshness: the worst lag across its
  three mechanisms (activity feed, custody balances, PnL), each with its age and how many blocks it trails the
  chain tail. The tile shows the worst lag and the card lists each mechanism.
- **Green, red or grey, like the rest of the page.** Up to 120 seconds behind is green. More is red, with a red
  strip above the data that names the slowest mechanism and, when every loop here is beating, says the delay
  is upstream. A snapshot older than ten minutes, a snapshot with no lag reading and a status read that failed
  are all grey: "can't tell" is neither healthy nor broken. The docs give no normal range, so both lines are
  this site's own, and the card says so.
- **The snapshot's age is computed here.** It comes from `computed_at` against this site's clock, never from
  `age_seconds`: a cached copy of a day-old snapshot, read today, still said 7 seconds.
- **At most one request a minute.** `/api/upstream` is public like `/api/health` and answers from one
  site-wide 60-second cache, failed reads included, so Polymarket sees at most one `/v2/status` request a
  minute however many people have the page open. A failed read still answers 200, with
  `verdict: "unreachable"` and the reason, because the route reports on upstream rather than on itself. The
  page fetches it alongside its own reads and does not hold the refresh indicator for it.

**Display only.** No signal, score or published number reads it.

**Corrections to earlier entries.** Several upstream facts recorded earlier today came from probes through a
fetch tool that, it turned out, drops `_cb`, `_`, `t` and `ts` from URLs and serves cached copies. Probes that
`_cb` never reached were read as "the CDN pins this URL". Re-checked with a parameter the tool passes through:

- `/v2/user-pnl` with `interval=max` returns the same series as `all`. "`max` ended nine days early" was a
  cached copy.
- The legacy `user-pnl-api` host answers fresh requests with a client error. The "froze on 2026-10-12" date
  came through the same tool, so when it really stopped is not known. Moving net P&L to `/v2/user-pnl` stands
  either way.
- Whether Polymarket's edge pins stale copies per URL is not settled. The stale reads (a month-old P&L series,
  September rows among the week's big winners, the day-old status snapshot) all came through the tool. The
  `_cb` cache-buster and the out-of-window filter on big winners stay, because they are cheap and guard
  against either layer. The note on the big-winners view no longer says "CDN cache".
- `/v2/user-stats` refuses an unknown parameter: with `nocache` it answered a client error twice, and the same
  URL without it answered 200. The other v2 routes used here (activity, positions, leaderboard, user-pnl,
  biggest-winners, status) ignore one. So the P/L breakdown's profile read no longer sends `_cb`. The
  dossier's own `/v2/user-stats` read never sent one.

The entries below, ARCHITECTURE, the READMEs and the code comments are corrected in place, and the
corrections-table row for `dd8a481` no longer gives a freeze date.

The suite is now 3272 tests across 256 files.

### 2026-11-03 — Wallet dossier: where the net P/L came from

The dossier gets a click-to-load section under the overview, 盈亏拆解 (P/L breakdown), also in the section nav.
It answers the question the single net P/L figure cannot: did the wallet make its money by calling direction,
or from maker rebates and liquidity rewards, which is what the whitelist most wants to exclude.

- **Four figures.** All-in P/L, with the profile figure beside it. The max drawdown on the all-in curve, with
  peak and trough dates, whether and when it recovered, and how far the wallet is below its peak now.
  Rebates and rewards, with their share of the profit. Net fees paid.
- **One sentence of reading.** The profit comes mainly from trading, more than half of it comes from rebates
  and rewards, trading lost money and rebates and rewards pulled it positive, or the wallet is down all-in. A
  market maker's spread still counts as trading. Only what Polymarket lists separately can be split out, and
  the section says so.
- **The curve.** Cumulative P/L over the wallet's whole history, all-in and profile basis, with the max
  drawdown shaded.
- **The breakdown.** Trading and positions after fees: realized on single markets, realized on combos,
  realized from AMM liquidity when there is any, and unrealized. Then rebates and rewards: maker and taker
  rebates, liquidity rewards, holding yield and referral income. Both subtotals add up to the all-in figure.
- **The profile line.** Join date, biggest single win, profile views, markets traded, and deposits and
  withdrawals.

The data is Data API v2 `/v2/user-pnl` (`interval=all&fidelity=1d`, the whole history in one request) and
`/v2/user-stats`, two requests per view. Each view is cached per wallet for ten minutes, at most 300 wallets,
under the same rate limit as the market card's holder list. If the profile read fails, only the profile line
is left out.

**Display only.** Nothing here feeds the score, the admission check or the signals.

Checked live on five wallets before building on it:

- **The components add up.** `position_pnl` = realized (market + LP + combo) + unrealized. `economic_pnl` =
  `position_pnl` + `wallet_income`. `wallet_income` = maker rebate + taker rebate + rewards + yield +
  referrals. These held on all five wallets. Fees are already inside the cost basis, so the trading figure is
  after fees.
- **The dossier's net P/L is before fees, and leaves rebates and rewards out.** That figure, and the
  smart-money score's P/L input, is `trade_pnl` = `position_pnl` − realized LP − `fees_paid`. `fees_paid` is
  refunds minus charges, never positive, so `trade_pnl` adds the net fees back. On the wallet in the tests
  the all-in P/L is $11,494,946 and the profile figure $11,142,789. That is $157,320 of fees added back and
  $509,477 of rebates and rewards left out. It is the number Polymarket's own profile page shows, so the
  dossier keeps it. The 净盈亏 tooltip and the guide now say what it includes and point to the breakdown.
  Scoring on the all-in figure instead would change published numbers, so that is left as a separate
  decision.
- **`interval=all`.** With `fidelity=1d`, `all` returns one point per day from the first day to today, plus a
  last point at the moment of the request. This entry first said `max` ended nine days earlier. That came from
  a probe tool serving a cached copy; fresh reads of `max` and `all` return the same series.
- **Deposits and withdrawals are not provided yet.** `deposits`, `withdrawals` and `cashflow_net` were null
  on every wallet checked, so the page says the official API does not provide them rather than showing $0. A
  null amount anywhere means not covered yet. The curve breaks there instead of drawing zero.
- `user-stats` also carries an `all_time_pnl`, a single P/L point whose copies read here were days to over a
  month old. It is not used. That route also refuses an unknown parameter, so the profile read sends no
  cache-buster (see the H batch).

`promiseCache` gained an optional size bound, oldest key evicted first, for caches keyed by something anyone
can enumerate, such as wallet addresses.

The suite is now 3253 tests across 254 files.

### 2026-11-03 — Smart-money holdings: what the pool is holding now

A new page, `/holdings` (nav: 聪明钱持仓), starts from what the smart-money pool holds rather than from what
it just traded. Consensus reads a six-hour trade window, so a position nobody has touched for weeks never
shows there; here it does. Each market is one row with both sides: how many pool wallets hold the side, their
value, the average entry price against the current price, unrealized P/L, and how long they have held it.
Expanding a row lists the wallets with this site's score, a 🏆 for the manual whitelist, the first entry and
the latest activity. Filters: 刚建仓 (every counted wallet on the side first bought within 7 days), 拿了很久
(every one has held for 30 days or more), at least 1, 2 or 3 wallets (default 2), and a search on title or
slug.

Once an hour the engine reads each pool wallet's open positions from Data API v2 `/v2/positions` (one request
per wallet, its 200 largest by value, three requests at a time) and stores the snapshot. The page reads only
that snapshot and makes no upstream request. The counting rules are written on the page:

- The pool is the one consensus uses, minus market makers (≥1000 markets traded).
- A wallet counts on a side only with at least $1,000 there, taking the larger of cost and current value.
- A wallet on both sides counts on the larger side only if that side is at least twice the other. Otherwise
  it is a hedge, counts on neither side, and is listed under the market as hedged.
- Markets are ranked by the number of wallets, then by value with each wallet capped at $100,000, so one
  large holder cannot carry a market.
- The average entry is cost ÷ shares and the P/L is value − cost, both from `entry_cost_usdc`, so they agree.

A wallet the last snapshot could not fetch keeps its previous rows for up to three hours, and the page says
how many were missed. Wallets that left the pool or became market makers drop out at the next snapshot. When
a wallet has more than 200 open positions and the 200th is still above the $1,000 floor, the page says its
smaller positions may be missing. When the newest snapshot is more than three hours old the page turns amber.

**Display only.** Nothing here feeds signals, alerts, strategies or the record. Each snapshot also rewrites
the day's rows in a new table, `smart_positions_daily` (market sides held by two or more wallets, kept 180
days), so whether this becomes a signal can be decided on two weeks of data, after a validation period like
the one consensus had. That table cannot be rebuilt, because past positions cannot be read back upstream.

The snapshot loop has no heartbeat on purpose. A loop that beats but has no threshold of its own falls back to
the one-hour default, so a single slow pass would make `/api/health` return 503 and freeze signal delivery
over a display page. The page judges staleness from the snapshot time instead.

Checked live before building on it:

- **`status=OPEN` still returns settled positions.** Rows waiting for redemption come back with status
  `REDEEMABLE`, `redeemable: true` and zero value. They are left out.
- **One cost basis.** On `/v2/positions`, `avg_price` equals `entry_cost_usdc / current_size` and
  `unrealized_pnl` equals `current_value − entry_cost_usdc`. In the tests, the P/L of each side built from
  verbatim live rows matches the upstream `unrealized_pnl` of those rows.
- `mergeable` marks a position that holds both outcomes. Whether a wallet is hedged is judged from the value
  on each side instead; `mergeable` is stored but not used.

Also corrected: ARCHITECTURE.md and the English README said the database has 38 tables, and the Chinese
README said 31. `lib/db.ts` now creates 45 itself, and the five schema modules `openDb` calls (identity,
Discord, billing, notifications, Up/Down) add 32 more, for 77 in one file. ARCHITECTURE.md also said the
bilingual dictionary was 15 files; it is 21 with the new holdings shard.

The suite is now 3235 tests across 252 files.

### 2026-11-03 — Discovery: big winners and new faces on the profit board

`/discovery` gets a fifth view, 大赢家 (big winners), with two tables. Both switch between the last 24 hours
and the last 7 days, and between all markets, esports and combos. 大赢家 lists the largest single-position
wins that settled in the window: the market (or a combo's legs), the wallet, the win with cost → value at
settlement, and how this site reads the wallet: manual whitelist, in the pool, a candidate with evidence in
the last 30 days, or not tracked, plus its score and a market-maker flag. 榜单新面孔 lists the wallets in
the top 100 of the same period's and category's profit board that the pool has not taken in yet, with the
same reading.

The data is Data API v2 `/v2/biggest-winners` and `/v2/leaderboard`, one request each per view. There are
six views (two periods × three categories) and each is cached site-wide for ten minutes, so upstream
traffic does not grow with visitors. The site's own reading is local and is read fresh on every request.
If the board fails, the big winners still show and the board card says it did not load.

**Leads only.** A single big win is mostly luck. Nothing in this view writes `wallet_candidates` or
touches the admission gate, so the pool, the signals and the record are unchanged. Feeding these wallets
into the candidate funnel would change who gets admitted, so it is left as a separate decision.

The brainstorm also asked for the wallets that climbed the day and week boards fastest. No rank history is
stored, so that cannot be computed yet; the view shows the board wallets the pool has not taken in instead.

Checked live before building on it:

- **Stale rows can turn up.** A probe of `/v2/biggest-winners?time_period=week&limit=3` got rows that settled
  in mid-September, 47 days earlier, while the same board at `limit=40` was current. This entry first blamed
  Polymarket's CDN, but the probe tool keeps cached copies itself, so which layer held the old rows is not
  known. Both guards are cheap and stay: every request carries a `_cb` cache-buster, and rows that settled
  outside the window are dropped and counted; the view says so in an amber strip. The board read here sends the same cache-buster through a new opt-in on
  `fetchLeaderboard`; the daily pool seeding does not use it and is unchanged.
- **Combo rows are not markets.** A combo row has `event_id` 0, an empty slug, a synthetic `0x03…`
  condition id and its legs joined with " / " in the title. The view lists the legs and links no market card.
- **Names are often addresses.** `user_name` is frequently an auto name: the address with a millisecond
  suffix, the bare address, a truncated address, or even a different address from the wallet's. These are
  shown as the address only.
- `/v2/leaderboard` answers the `esports` and `combos` categories on both the day and the week board.

The suite is now 3216 tests across 250 files.

### 2026-11-03 — Settlement radar: where the unsettled published signals stand

The public record only counts signals that have settled, so a published signal whose market is in the middle
of resolution, or stuck in a dispute, is simply not on the page yet. A new 结算雷达 card on `/record` lists
the markets behind published, unsettled signals in two lists. 即将结算 holds proposals in their challenge
window, sorted by Polymarket's expected settlement time, with whether the proposal matches the side the
signal took. 争议中 holds markets whose first proposal was challenged and is waiting for a new one, and
markets whose second proposal was disputed and went to a UMA vote. A summary line counts the other phases:
no proposal yet, and resolved upstream but not yet backfilled here. The market card shows the same reading
in its header: for a market past its end date or with UMA activity, one click shows the phase, the proposed
outcome and the expected settlement time.

The data is Data API v2 `/v2/resolutions`, one request per market. The radar has its own route, so a slow
upstream only affects that card and the record feed stays zero-upstream. One site-wide copy is cached for
two minutes, at most 60 markets are checked per refresh (markets past their end date first), and each
market is cached by phase: one minute in a challenge window or dispute, five minutes before any proposal,
ten minutes once resolved. The market-card lookup is one request per click under the replay's rate limit
and shares that cache.

**Display only.** Signals and alerts still settle on gamma's `closed` flag, exactly as before. Nothing the
radar reads is written back, and no published number changes.

Checked live before building on it:

- **One market per request.** The docs allow a comma-separated list of up to 20 condition ids, but
  two-id requests failed twice (once with a literal comma, once encoded), while every single-id request
  answered.
- **Prices are strings.** `"69"` means no proposal, `"0"` is the second outcome and `1e18` the first (the
  UMA CTF adapter's convention). Four row shapes were seen: posed, proposed (with `expected_settlement_time`,
  two hours after the proposal), challenged, and resolved. A resolved row comes either as a UMA row with a
  final price or as a CTF row with `payouts` and no question id. `last_update_timestamp` is epoch seconds on
  the first kind and RFC 3339 on the second.
- **`was_disputed` does not mean what its name suggests.** A market whose proposal was challenged in March
  2026 and is still waiting for a new one reports `was_disputed: false`, while gamma calls the same market
  `disputed`. The radar marks a market as challenged from the lifecycle itself (a challenged, reproposed or
  disputed status, or a reproposal price), not from that flag.

The suite is now 3200 tests across 248 files.

### 2026-11-03 — Market card: who holds the market, and whether they are up or down

The market card's retained exposure (section 02) is inferred from the last 24 hours of trades, so it only
sees wallets that traded in that window. A new section 03 shows the official holder list instead, from Data
API v2: the top 100 holders on each side by shares, with entry price, value and unrealized P/L, tags for
members of the smart-money pool (score and win rate; market makers labelled and left out of the smart-money
totals), a flag for wallets that hold both sides, and the market's open interest with the share held by its
ten largest holders. Like the replay, it loads only when clicked: one `/v2/holders` and one `/v2/oi` request
per view, shared for two minutes per market, under the replay's rate limit. The sections after it are
renumbered 04–06, and the `/market` landing page lists it.

Checked live before building on it:

- **Only the `include_pnl=true` variant is used.** Its amounts matched `/v2/positions` for every wallet
  compared. The default variant returned different amounts and display names for the same wallets (one:
  62,344 shares, against 396,552 in both other reads). With P&L the amounts are per-side gross balances, so a
  hedged wallet is listed on both sides; the table flags it instead of netting it.
- **The neg-risk burn address is not a holder.** On neg-risk markets the largest "No holder" was
  `0xa5ef…2966`, at zero cost, with 13.2 million shares in one market. That is the neg-risk adapter's
  `NO_TOKEN_BURN_ADDRESS` (`bytes20(keccak256("NO_TOKEN_BURN_ADDRESS"))`, recomputed locally): converted No
  shares are sent there to be voided. Shown as served, every neg-risk market would have had a phantom holder
  with millions in paper profit, and the top-10 share would have passed 100%, because open interest leaves
  that address out (one market's open interest was $3,918 while the address held $13.2 million of its No
  shares). It is dropped, and the section says so.
- **One cost basis per row.** The upstream `avg_price` includes fees; `entry_cost_usdc` and `unrealized_pnl`
  do not. The average shown is `entry_cost_usdc / shares`, so price and P/L agree. A zero cost shows `—`
  rather than a profit equal to the whole value.
- `/v2/oi` answers for a single `condition`. A two-id list silently returned only the global figure, so the
  route asks for one market.

Also fixed: the P/L column of the dossier's holdings table was meant to be green or red but rendered in the
body colour, because the colour class sat on the table cell, where `.ds-table td` overrides it. It now sits on
the text, as in the new table.

The suite is now 3168 tests across 244 files.

### 2026-11-03 — Feature review against v2: combo fills stay out of the signals, 429s are waited out, the daily aggregate covers the whole day

With every route on v2, each feature that reads Polymarket was checked against the v2 reference and the live
responses: the scanner, accumulation board, alerts, consensus and disagreement, the strategy centre, the
validation loop, discovery (firehose, early winners, category boards), the whitelist seed and score, the
dossier, the market card and Telegram bot, and `/pulse`. Three things needed changes.

- **Combo fills in the trade feed.** `/v2/trades` also serves combo (parlay) fills. Live, they came with
  `outcome_index: 999` (the reference's "could not be labeled"), a `0x03…` combo condition, the legs joined
  with "AND" in the title, and no outcome, slug or event: 1 in 40 fills of $10k or more, 1 in 40 of $500 or
  more, none in 40 of $2k or more. Nothing downstream can use such a row. A $10k one could fire an alert with
  no outcome that never settles (gamma has no market for a combo condition, and there is no
  `outcomePrices[999]`). The scanner listed it with no outcome or category, consensus could group it, and the
  early-winner channel counted it as a buy of "another outcome". These rows are now skipped where every
  `/v2/trades` read is parsed, and the skip is logged at most every ten minutes. The dossier drops the same
  trades from `/v2/activity`, where they carry `is_combo: true`, so they no longer enter its odds bands,
  market focus, categories or split-buy share.
- **Rate limits.** v2 publishes per-route limits (`/v2/trades` 300 requests per 10 s, `/v2/activity` and
  `/v2/positions` 200, other routes 800) and answers a burst with 429 and `Retry-After`. `fetchWithRetry`
  now waits for that hint, never less than its own backoff and at most 10 s. The wallet-age probe, the
  dossier holdings and the resolved-but-unredeemed read used a bare `fetch` with no retry, so one 429 failed
  the lookup and left the age badge blank. The dossier's trade-history read had its own second try, made at
  once, so a 429's `Retry-After` went unread there too. All four now use the shared retry (the trade-history
  read keeps its two attempts and 15 s timeout, and no longer spends the second one on a 4xx), and their
  requests appear in the upstream meter.
- **The daily market aggregate reads the whole day.** v1's `offset` stopped at 3,000 rows, and every sweep
  kept that reach on v2. At the aggregate's $2,000 floor a day's BUY side runs past it: a live sample (40
  fills of $2k or more in 12.5 minutes, 36 of them buys) extrapolates to about 4,000 buys a day. The walk
  runs newest-first from just after midnight, so on such a day it stopped before the day's first UTC hours
  and the day was stored truncated. The once-a-day sweep now has a 20,000-row budget per side
  (`getTradesWindow`'s new `maxDepth`; the page guard is sized from it). The scanner, accumulation board
  and consensus loop keep 3,000 rows, because a cursor walk is sequential and they run on demand or every
  five minutes. Days already stored are not re-read and keep their truncated flag, which `/pulse` shows as
  a lower-bound notice. Its volume-surge baseline averages a market's last 14 days without looking at that
  flag, so for up to two weeks after deploying, a complete day can be measured against truncated ones and
  its surge can read high.

Checked and left as they are: the leaderboard and net P&L reads from the previous batch; the `1970-01-01` end
date v2 sends on a position when gamma has none (no screen shows it); and the v1-era low fetch floor. That
floor was set because v1 timed out on high amount filters. v2 answered a $1,000,000 floor in one request (13
rows, the whole window), so the time-out is gone, but the floor stays because it also makes amount and side
changes instant.

Not changed yet, both unmeasured:

- v2 documents an empty `title` for fills it has not enriched, which would leave an alert headline blank. None
  appeared at the alert floors when checked.
- `/v2/positions` leaves out positions on archived markets unless `include_archived=true` is sent. The
  resolved-but-unredeemed read behind the win rate does not send it, so a loser held to zero on an archived
  market would not count.

The suite is now 3139 tests across 242 files.

### 2026-11-03 — Upstream audit: the leaderboard and net P&L move to v2 as well; gamma, CLOB and RPC are unchanged

After the wallet routes, every other upstream was checked against Polymarket's changelog and reference, and
live. Two of them had broken quietly:

- **The leaderboard.** `/v1/leaderboard` is past its documented retirement date (2026-10-24). On 2026-11-03
  its ALL and MONTH boards already failed with a client error while WEEK still answered. The daily seed merges
  WEEK, MONTH and ALL, so it had been running on one board, and the category sweep (WEEK and MONTH) on half
  of its boards.
- **Net P&L.** The legacy host `user-pnl-api.polymarket.com` was never in Polymarket's docs, and on 2026-11-03
  fresh requests to it got a client error. So the net P&L on the dossier, in the smart-money score and in the
  admission check had stopped moving, or read `—`. This entry first said the host froze on 2026-10-12. That
  date came through a probe tool that serves cached copies, so when it really stopped is not known.

Both now read Data API v2:

- **Leaderboard → `/v2/leaderboard`.** It takes `time_period` (day / week / month / all), `sort_by` (PNL /
  VOLUME) and `category`. One cursor page holds up to 1000 rows, so a 100-row board is one request where v1
  needed two 50-row pages. Rows map back to v1's field names, so the seeding code did not change.
- **Net P&L → `/v2/user-pnl`.** The value is the newest `trade_pnl` of the cumulative series. The v2 reference
  calls `trade_pnl` the compatibility series, the `p` of the bare user-pnl route. On the same dates it matched
  the legacy `p` to the dollar on a $22.05M wallet and within $30 on a $408.6k one. A one-week window on a
  daily grid (about 8 points) replaces the legacy month, because every point is cumulative. The call carries
  the `_cb` cache-buster the activity reads already use. This entry first said the CDN pins this route; the
  month-old series behind that came through the same probe tool, so which layer held it is not known.

What reads differently on v2:

- **Leaderboard `volume` is traded shares, never USD.** v1's `vol` was USD. The seed still drops `vol = 0`
  rows and still pairs each wallet's pnl with the volume from the same board. But the score's efficiency
  fallback, `pnl / vol`, now reads PnL per share instead of PnL per dollar. It is used whenever settled ROI is
  unknown: a truncated record, a market maker, or a wallet that could not be enriched. PnL per share is lower
  by about the wallet's average fill price (0.42 to 0.53 on the three wallets checked), so those wallets'
  efficiency points roughly halve, and fewer of them clear the 80 and 90 score gates. Wallets with a complete
  record score efficiency on their settled ROI, as before.
- **Leaderboard `pnl` depends on the window.** On week and month it is the marked equity change net of
  deposits and withdrawals; on all it is the realized-only lifetime ledger, where v1's ALL board was
  mark-to-market. Board membership moved with it: of the top five on v1's WEEK board and on v2's week board,
  fetched minutes apart, one wallet was on both.
- Leaderboard ranks are numbers, and tied wallets share one.

Checked and left as they are:

- **Gamma `/markets` and `/events`.** Every param and field used here is still documented and served.
  Polymarket's 2026-04-10 changelog says both will be deprecated in a future release in favour of
  `/markets/keyset` and `/events/keyset` (cursor paging, `limit` at most 100, `offset` rejected), with no date
  yet. Since 2026-04-09 `closed` on `/markets` defaults to false; every caller that needs settled markets
  already passes `closed=true`.
- **CLOB `/prices-history`.** It still serves full history: a 2026-10-20 window came back with points. Its
  documented successor, `/v2/prices-history` (2026-09-04), is not a drop-in. It has different params, its own
  bucket grid and a 15-day cap on a start-only window. Published markouts are cached permanently, so switching
  needs a side-by-side check first. The CLOB route also appends the current price as one point past `endTs`.
  `fetchPriceAt` only lands on it when no in-window point is nearer the target, and `simulatePosition` filters
  by entry and exit.
- **CLOB `/book`, the market WebSocket and PUSD.** No changes. The WebSocket still takes the same subscribe
  message, and the client already sends the 10-second PING the docs ask for. The contracts page lists PUSD at
  the address this code uses, with 6 decimals. `1rpc.io/matic` still answers as a JSON-RPC endpoint, and
  PublicNode still lists `polygon-bor-rpc.publicnode.com` as its Polygon endpoint.

The suite is now 3128 tests across 242 files.

### 2026-11-03 — The wallet routes move to Data API v2 too: dossier, wallet age, holdings, track record

The other retired v1 routes answer HTTP 410 as well, so everything built on them had stopped working:

- `/activity` feeds the wallet dossier and the wallet-age lookup. The dossier fell back to its local-only view
  on every load. Age lookups all failed, so a trade the new-wallet condition had to check was deferred for five
  cycles and then dropped.
- `/positions` feeds the holdings on the dossier and each wallet's current position on the market card.
- `/closed-positions` and `/traded` feed the win rate, ROI and market-maker label. A wallet's record went to `—`
  once its 24-hour cache expired.

This batch moves all of them to v2. **No computation changed, and each list keeps the rows and the budget it had
on v1.** Three upstream fields mean something slightly different on v2. They are listed at the end.

- **Routes.**
  - `/activity` → `/v2/activity`.
  - `/positions` → `/v2/positions` with status `OPEN`. That is v2's default, and like v1's list it still holds
    resolved-but-unredeemed rows.
  - `/closed-positions` → `/v2/positions?status=CLOSED`, still sorted by realized PnL, highest first.
  - `/traded` → `/v2/user-stats`, where `data.trades` is the distinct-market count.
  - One market's position uses `condition` where v1 used `market`.
- **Shared plumbing.** `lib/dataApiV2.ts` builds the cursor pages: the same filters on every page, `limit` on
  the first and `cursor` after, never `offset`. It reads the `{data, pagination}` envelope with the trade feed's
  rule: only a `null` cursor ends a walk. It maps the snake_case rows back to v1's names (`current_size` →
  `size`, `entry_cost_usdc` → `initialValue`, `unrealized_pnl` → `cashPnl`, `total_size` → `totalBought`, …), so
  the parsers, `analyzeTrades` and `computeWalletStats` did not change.
- **Two v2 defaults are overridden on purpose.**
  - `/v2/activity` serves only the last three years unless `start` is set. Both activity reads send `start=1`
    (full history). Without it, any wallet older than three years would read as exactly three years old.
  - v2's position dust floor is 0.1 share. Position reads send v1's 1-share floor.
- **Same budgets, fewer requests.** v2 serves up to 1000 rows a page.
  - The track record's ~1000-row budget per list is one request. v1 needed 20 pages of 50.
  - Holdings keep 400 rows in one request. v1 needed 8 pages of 50.
  - The dossier keeps its last 2000 trades. That takes two cursor pages, one after the other, where v1 fired four
    500-row pages at once. A wallet with more than 1000 trades therefore waits for two round trips. Not measured.
  - `truncated` is now exact: it means the cursor reported more rows past the budget. v1 inferred it from a full
    last page.
- **Wallet age.** The sorted candidate is still checked with `end` probes. On v2 an empty page that still
  carries a cursor proves nothing, so the probes follow the cursor.
- **Holdings order.** Holdings now come back largest current value first. v1 sorted them by share count. The row
  set is the same and the dossier re-sorts by value anyway. Only a book of more than 400 positions is affected:
  it now keeps the largest ones.

What reads differently on v2 (checked live on 2026-11-03):

- `realized_pnl` on closed positions appears to be **net of buy fees**. A resolved position with no sells showed
  `realized_pnl` equal to minus its entry fees. The docs do not say either way. On fee-bearing markets this can
  turn a marginal winner into a loss in the win rate and lower ROI slightly. Unrealized PnL and cost basis are
  fee-exclusive, as on v1.
- `usdc_size` on activity is the cash that actually moved. It was about 2% above size × price on BUYs (the fee
  is included) and slightly below on SELLs. The dossier's buy and sell totals and its $1k small-clip line use it
  as is. Whether v1's `usdcSize` already included fees is not known.
- `/v2/user-stats` answers `data: null` for an unknown wallet. That reads as unknown; a wallet that never traded
  reads as 0.

Not verified live: the follow-up cursor pages. The fetch tool used for the live checks refuses URLs over about
250 characters, and v2 cursors are longer. The walks follow the documented contract and are covered by tests.
`/v1/leaderboard` moves in the next batch.

The suite is now 3124 tests across 242 files.

### 2026-11-03 — Polymarket retired Data API v1: the trade feed moves to `/v2/trades`

From 2026-11-02 the retired Data API v1 routes answer HTTP 410 Gone. Polymarket's
[migration guide](https://docs.polymarket.com/migrate/data-api-v1-to-v2) had set the retirement for 2026-10-24.
The scanner showed "getTradesWindow 410" and kept its last good snapshot. The same fetch feeds the alert loop,
consensus, the firehose discovery pass, the paper follow engine, the daily market aggregation, `/accumulation`,
the market card and the early-winner sweep, so all of them stopped seeing new trades. **No published figure or
computation changed.** This batch only changes how trades are fetched.

- **New route, same filters.** Every `/trades` read now calls `/v2/trades` with the same filters in v2's
  spelling: `filter_type=CASH`, `filter_amount`, `taker_only`, `side`. Market sweeps use `condition` in place of
  v1's `market`, which v2 rejects with a 400.
- **Cursor paging.** v2 also rejects `offset` with a 400. Walks follow the opaque `pagination.next_cursor` and
  stop only when it is `null`. On v2 a short or empty page is not the end of the feed, so the old "short page =
  last page" test is gone.
- **Same rows downstream.** v2 rows are snake_case inside a `{data, pagination}` envelope. `parseTradesPage`
  maps them back to the internal `Trade` (`token_id` → `asset`, `condition_id` → `conditionId`, and so on), so
  dedup keys, stored rows and every consumer are unchanged. Malformed rows are still dropped one by one.
- **Same reach.** v2 has no offset cap, but each walk keeps v1's 3,000-row reach (`MAX_TRADES_DEPTH`; 13 pages
  of 250 for the per-market sweeps). Going deeper would change both what a truncated window covers and the
  request bill, so it is left for a separate decision.
- **Retries.** The first page still shrinks on a persistent timeout (250 → 125 → 60). A later page can no
  longer shrink, because its cursor fixes the page size, so it degrades to the fetched prefix as before. A
  cursor the server rejects mid-walk, or one that does not advance, also ends the walk as a truncated window.
- **Checked live on 2026-11-03:** `/v2/trades` is newest-first, every row clears the CASH floor
  (size × price ≥ `filter_amount`), wallets come back lowercase, and camelCase params are also accepted.

Not in this batch: `/activity` (wallet dossier, wallet age), `/positions` and `/closed-positions` (holdings,
wallet stats) and `/traded` (market-maker classification) are retired v1 routes too and are not migrated here.
`/v1/leaderboard` (the daily seed) is on the guide's retirement list as well, but it still answered HTTP 200 on
2026-11-03, so it is left as it is.

The suite is now 3096 tests across 241 files.

### 2026-10-30 — UI pass: shorter page heads, one refresh control, errors that say what happened

A pass over every public page, following a heuristic review of the interface (Nielsen's ten heuristics,
24/40). It found three problems. Page heads and stacked amber boxes pushed the first row of data 230–300px
down on desktop and almost a full screen down on a phone. The same action looked different on different
pages: there were three refresh controls, and the "详情" action was a link on one page and a button on
another. And status and errors were not always true or readable: `/alerts` showed a green "推送正常" with
no successful push on record, and `/consensus` printed `fetch failed` with no way to retry. **No published
figure, API response or computation changed.** This pass only changes what is shown and where.

What changes:

- **Page heads.** Every page now uses one `PageHead`:
  - The emoji eyebrow above the title is gone, and so is the bottom rule.
  - The amber "basis" box under the head became a blue chip next to the title. The chip's label carries
    the core qualifier, such as "纸面模拟 · 不含执行成本" or "净买入是上界", so the red line still holds.
    The full statement opens on click.
  - Actions are top-aligned with the title.
  - The loading skeleton has the same shape.
- **One refresh control** on the seven polling pages (home, `/alerts`, `/status`, `/consensus`,
  `/accumulation`, `/follow`, `/updown`). It shows "HH:MM:SS 更新", the auto-refresh switch with its
  interval, and a secondary 刷新 button that turns into 重试 after a failure. It always sits at the
  right of the page head.
- **Honest status and errors.**
  - The Telegram push channel on `/alerts` now has three states: 推送正常 (a success is on record),
    连续失败 N 次 (consecutive failures) and 未验证 (nothing has been pushed successfully yet). The last one
    used to show a green 推送正常.
  - A failed load now shows a plain-language title: can't reach the data source, timed out, upstream
    error, or didn't load. It says whether the rows still on screen are stale, and from when, and what
    happens next. The raw error string moved under 技术细节.
  - On home, `/consensus`, `/accumulation`, `/follow` and `/updown`, a failed refresh keeps the previous
    rows instead of blanking the page. "No data" empty states no longer appear when the truth is "could not
    load", and on `/consensus` and `/accumulation` the KPI row is not drawn at all when there is nothing to
    keep, rather than showing zeros.
  - On `/status`, a loop that has not sent its first heartbeat yet (still inside its start-up grace period)
    reads 等待首轮 instead of a green 正常.
- **Scanner (home).**
  - Three primary filters sit in one row. Price, type and wallet age moved under "更多筛选 · N", with
    removable chips and 全部清除.
  - The four KPI cards became a summary row inside the table card, computed from the rows actually
    displayed. Before, the cards used the server's totals. The server only applies size, side and window,
    so the cards also counted trades that the price, type or wallet-age filters had hidden.
- **Strategy tables before anything settles.** When no tier on `/follow`, and no strategy on `/updown`,
  has settled yet, the page explains why in one block (how many are waiting for a market to settle versus
  a first signal, and whether the recorder is live). It then shows a condensed table without the empty
  record columns, instead of rows of "—".
- **Amber means something is wrong.**
  - "—" legends and methodology caveats are now grey.
  - Amber is kept for a truncated look-back, rate-limit degradation, stale data after a failed refresh, a
    failing push channel and one-time secrets.
  - The `/glossary` entry 颜色语义 says so.
- **Fewer emoji.** They were removed from eyebrows, KPI labels, callouts, buttons and section headings.
  They stay on strategy symbols, wallet style tags and the signal-type symbols defined in `/glossary`.
  State is shown with a status dot.
- **Numbers line up.** Tables, KPI cards and the topbar clock use tabular figures, in the same font as
  before. Digits align from row to row, and the clock no longer shifts the buttons beside it every
  second.
- **Phones.** At 900px and below, the topbar is a single 56px row with a 菜单 button that opens the
  navigation as a bottom sheet; previously the nav wrapped onto extra rows. The clock is hidden below
  1060px, and the caveat popover stays inside the viewport.
- **[`DESIGN.md`](DESIGN.md)** records the decisions: color meaning, emoji rules, page anatomy, and when to
  use each shared component. Both READMEs link to it.

Not in this pass: converting inline styles. 1,075 `style={{…}}` objects remain in `app/` (1,127 before).
This is listed under "Known debt" in `DESIGN.md`, together with running the impeccable detector locally.

New pure helpers, each with tests: `app/loadError.ts` (error classification), `app/refreshState.ts`
(refresh-control state) and `app/scanSummary.ts` (summary row and active-filter chips). The suite is now
3086 tests across 241 files.

### 2026-10-14 — Up/Down sim: every strategy gets a public-display switch

The recording switch decides whether a strategy runs; nothing decided whether the public sees it. Each
strategy (coin × duration) now also has a **display** switch, independent of recording and modelled on
the strategy centre's per-tier display: a strategy switched off there disappears from the public
`/updown` completely, while the admin preview still shows everything and marks it. Everything starts
visible.

What changes:

- **`hiddenKeys` in the `updown_sim` config**: the strategies kept from the public, with the same
  `<coin>_<duration>` keys and the very same normalisation as `disabledKeys` (now one shared function);
  config rows written before this change read as all visible. The engine ignores it. A `hiddenKeys` or
  `disabledKeys` that is present but not an array still reads as empty, and now logs
  `[updown] settings: <field> malformed, treating as []` (a missing field stays silent).
- **The public API strips hidden strategies; the page does not have to.** For anyone without the admin
  token, `GET /api/updown` filters the daily rollups before aggregating, so the strategy cells, the
  per-variant totals and the KPI summary (windows recorded, settled · voided, cumulative net P&L,
  reversal rate), the equity curves, the cycle list and the stop-timing distribution contain only visible
  strategies. The response gains `visibleKeys` (the strategies it actually contains) and `hiddenKeys`
  (always `[]` for anonymous callers); `disabledKeys` lists only visible keys, and `coins` omits a coin
  whose two strategies are both hidden, since subtracting would otherwise reveal what is hidden. Naming a
  hidden coin + duration falls back to "all visible". `GET /api/updown/cycle/[id]` answers 404 for a
  cycle of a hidden strategy, and `GET /api/updown/cycles.csv` leaves its cycles out and answers 404
  `{visible:false}` when the request names it — the same answers as for a strategy that does not exist
  (and a hidden cycle id costs the same lookup as a missing one: the visibility check is part of the
  query). With the admin token nothing changes. One exception: the response's whole `recorder` block
  (connections, markets recording, messages per second, last-message age, pending settlement, stuck,
  discovery stall) is recorder-wide and still counts hidden strategies' markets; on the page that is the
  "录制状态" card.
- **A coin removed from the coin list is not public either**: its history no longer counts in the public
  KPI summary or export (the page already had no row for it); admins still see it.
- **`/api/admin/updown`** takes an optional `hiddenKeys` (valid keys only, at most 80, otherwise 400;
  leaving it out keeps the stored value, `[]` shows everything); the save log adds `hidden=[…]`.
- **`/manage → 涨跌模拟`**: every cell of the "策略开关" matrix now has two checkboxes, 录制 and 露出;
  each row has 录制全开 / 录制全关 and 露出全开 / 露出全关; the header counts both; and a second note
  spells out exactly what a hidden strategy loses in public, including the `recorder` exception.
- **`/updown`**: rows come from `visibleKeys`, so the "n 条" group counts follow; a group whose strategies
  are all hidden is not drawn, and with nothing visible the page says "暂无公开的策略". In the admin
  preview a hidden strategy gets a grey "未露出" tag in the list, on its card and in the detail title, and
  does not compete for "领先", so the preview's leader is the one the public sees. The recorder card is
  now judged from the rows on the page: "全部策略已关闭" when every row is switched off, and a neutral "—"
  when there are no rows at all (never "全部策略已关闭", which would say the hidden ones are off too, and
  never a red "离线"). A detail modal whose strategy was hidden after the page loaded gets back a response
  that has fallen back to "all visible"; it now shows the "not public" message instead of other
  strategies' cycles under its title.

After deploying: everything is visible, so the public page only changes once a 露出 box is cleared in
`/manage` — with one exception: if a coin was removed from the coin list earlier, its history leaves the
public KPI summary. Changes apply on the next request, not the next engine tick. Design:
`docs/plans/2026-10-13-updown-sim-design.md` §18.2.

Commits: `57586c4`, `82363d3`, `bf437b1`, `3a4f03f`, plus the review follow-up that hardens the edges.

### 2026-10-14 — Up/Down sim: every strategy gets its own switch

Until now `/updown` recording had one switch and a coin list. The 5m and 15m strategies of a coin could
not be separated, and there was no way to stop a single strategy — say the BTC 5m market the server kept
dropping with `1013` — without stopping all sixteen. Each strategy (coin × duration) now has its own
switch, and the existing switch stays on top as the master, the same shape as the strategy centre's
per-tier enable.

What changes:

- **`disabledKeys` in the `updown_sim` config**: the strategies switched off, keyed `<coin>_<duration>`
  (`btc_5m`); empty means all on. It is normalised on read and on write — lower-case, de-duplicated, only
  keys whose coin is still in the coin list, stored in coins × [5m, 15m] order so re-saving the same set
  is not an audit change — and config rows written before this change read as all on. With the master
  switch off, everything stops whatever the per-strategy switches say.
- **The engine honours it every tick.** A switched-off strategy is no longer discovered. Its windows that
  were already discovered are closed out at arming time without opening cycles, so they do not count as
  voided. A window it is still recording (including one armed just before it starts) has its connection
  closed and is voided whole as `disabled`, as with the master switch; a window that has already ended and
  is only waiting out its tail check (15–25 s after the end) finishes normally and counts with its real
  coverage. Other strategies are untouched, and a coin removed from the list counts as switched off.
  Switching a strategy back on re-records nothing: windows closed out or voided while it was off stay that
  way, the next tick's discovery adds the windows it never saw, and recording resumes from the first window
  that was not closed out or voided (a window already under way is armed late and, as always, voided if
  more than 2 s of it was missed). Each change logs one line (`[updown] strategy btc_5m disabled` /
  `enabled`), skips and voids log their own; the tick summary gains `strategiesOff` and the status row
  `disabledKeys`. With every strategy switched off the discovery stall resets, as with the master off, so a
  stale gamma outage cannot turn the loop red.
- **`/api/admin/updown`** takes an optional `disabledKeys` (valid keys only, at most 80, otherwise 400).
  Leaving it out keeps the stored value, so an older client cannot silently switch everything back on;
  sending `[]` turns everything on.
- **`/manage → 涨跌模拟`** has a "策略开关" matrix under the switches: one row per coin (it follows the coin
  field as you type, and new coins start on), a 5m and a 15m checkbox, "全开 / 全关" per row, saved with
  the existing button, and a note that says exactly what switching off does. With every strategy off
  (master still on) the section header reads a neutral "全部策略已关闭" instead of the red "已启用但无连接".
- **`/updown`**: `GET /api/updown` carries `disabledKeys` for everyone who can see the page. A
  switched-off strategy gets an amber "已停用" tag, as in the strategy centre, in the list, on its card
  and in the detail modal's title, keeps its record, and no longer competes for "领先". With every strategy
  off the recorder card says "全部策略已关闭" rather than "离线", and the "剔除" hover now names all three
  causes: more than 2 s of downtime, an engine restart, or the strategy switched off.

After deploying: every strategy starts switched on, so nothing changes until a switch is flipped in
`/manage`; the engine picks a change up on its next tick. Design:
`docs/plans/2026-10-13-updown-sim-design.md` §18.

Commits: `8c34d43`, `9b3f7b1`, `0f08f87`, `a6ef908`, `89d728f`, plus the follow-up that aligns the copy
with the behaviour.

### 2026-10-14 — Up/Down sim: when the stop fired, as a statistic and as an export

The reversal rate on `/updown` said how often the stop hit the eventual winner, but not _when_ in the window
stops fire — and the strategy question is exactly that: does a stop at 0:20 mean something different from
one at 4:40? Every cycle now records the second inside its window at which its first stop triggered, and
that number becomes a chart in the strategy detail modal and a column in a new CSV export.

What changes:

- **`trigger_offset_sec` on every cycle**: seconds from window start to the first stop trigger (three
  decimals, NULL = never triggered; the trigger, not the fill, which comes `execDelayMs` later). It is
  written together with the triggers; existing databases get the column from the column guard plus a
  one-time backfill from the stored triggers on first open, logged as
  `[updown] schema: backfilled trigger_offset_sec for N cycles`. Because that check runs on every
  database open, a partial index and a read-only probe keep it constant-time and free of write locks.
- **"止损时点分布" in the detail modal**: settled, triggered cycles in ten equal buckets (30 s each for 5m,
  90 s for 15m), each bar stacked by outcome in the same colours as the outcome mix, with cycles ·
  reversal rate on top and the counts and net P&L on hover. Reversals use the reversal rate's own rule —
  the winner side was actually sold — and the window is aligned to UTC days like the daily rollups, so
  the buckets add up to the card's triggered cycles, reversals and net P&L (once the window reaches the
  90-day cycle retention, the oldest day is partly pruned: roughly 0.5–1% short).
- **Trigger column as `side +m:ss`** (for example `down +4:21`) in the cycles table and in the replay's
  fill table, floored to the second like the buckets, instead of rounded seconds.
- **`GET /api/updown/cycles.csv`**: one row per cycle, 28 fixed columns (window, outcome, flags, the first
  trigger's side and offset plus each side's own offset, the first fill's bids, price and shares, and the
  cycle's slippage, fee, proceeds, redemption, gross and net P&L and winner). Filters `coin / duration /
days` (default 30, max 365) `/ status` (`settled|void|all`, default `all`) `/ variant`; at most 50,000
  rows, newest first, with `X-Truncated: 1` when cut; same visibility rules as `/api/updown`; rate-limited
  to 6 requests a minute per IP and 30 overall; plain numbers with an ASCII minus. The modal's cycles tab
  has an "导出 CSV" button for the strategy on screen. It is a site export, not part of the API contract
  (`docs/api-access.md` §16).

After deploying: the first start logs the added column and the backfill count once; later starts log
neither. Design: `docs/plans/2026-10-13-updown-sim-design.md` §3 and §17.

Commits: `1a3c0c8`, `826e781`, `c399a01`, `2eb258e`.

### 2026-10-14 — Up/Down recorder: one WebSocket per market

The first week of `/updown` recording in production was almost entirely voided: of 328 windows in seven
days, 8 settled and 320 were voided, overwhelmingly for `downtime`. The recorder opened one CLOB market
WebSocket per 5-minute window and subscribed all 16 live markets (32 tokens) on it — about 2,500
messages and 1 MB per second — and the server kept dropping that connection with `1013 slow consumer`.
Each reconnect left a gap of about a second, so a window collected 4–20 seconds of downtime, well past
the 2-second rule that voids a window rather than guessing. The signature was unambiguous: the eight
coins of one window always reported the _same_ `downtimeSec`, and the per-second paths of BTC, ETH and
SOL went silent in the same seconds. The subscription parameters (`level`, `custom_feature_enabled`,
`initial_dump`) do not reduce the volume, per the official docs, the AsyncAPI contract and our own
measurements; splitting the connection is the only lever (a single connection held 1,700 msg/s in the
stress test, while 32 tokens on one connection were kicked within 3 seconds).

What changes:

- **One connection per market (two tokens), living and dying with the market.** It opens when the
  market is armed (≈25 s before its window, including re-arming after an engine restart) and closes as
  soon as the window has been evaluated, instead of lingering 30 s; disabling recording and engine
  shutdown close them all. Steady state is 16 connections (8 coins × 5m/15m), up to 32 for the 30–50 s
  around a boundary where the outgoing and incoming markets overlap.
- **Coverage only looks at the market's own connection**: the gap before it was armed plus that
  connection's downtime inside the window. Another market's outage no longer voids it; a market with no
  connection record is still voided whole.
- **Faster reconnects.** The default backoff is now 0 / 0.5 / 1 / 2 / 4 / 8 s, so the first reconnect is
  immediate, and the backoff only resets after a connection has stayed up for 5 seconds — a connection
  that keeps getting kicked within seconds backs off, a long-lived one that drops once comes straight
  back. The subscription frame and PING/PONG are unchanged.
- **Visibility.** `updown_sessions` gains `condition_id` and `last_close` (`"<code> <reason>"`, `- silent`
  for a silence timeout; added to existing databases by the column guard, old rows stay NULL). The
  status row lists each connection with its market; the message rate now sums per-connection increments,
  so the tick in which a connection closes no longer reads zero; a single connection above 1,500 msg/s
  logs one `[updown] ws rate … (slow-consumer risk)` line per market per minute. `/manage → 涨跌模拟`
  shows the last 40 sessions by market with a new "最近关闭" column (`1013` in red).

A 23-minute real-network run before deploying (through a local proxy, so slower than the server)
recorded 32 complete market windows, every one under 2 s of downtime: 29 at zero, and the three BTC 5m
windows at about 1.1 s each from a single reconnect apiece (two `1013`, one `1006`) — the busiest market
can still be kicked on its own, but the gap now costs about a second instead of the window.

After deploying: the "最近关闭" column should no longer fill up with `1013`, the void rate on `/updown`
should fall back to genuine >2 s outages, and `grep "ws closed"` in the logs shows the close-code mix.
Design: `docs/plans/2026-10-13-updown-sim-design.md` §16.

Commits: `c202de3`, `ec70a99`, `32eab63`, `b189418`.

### 2026-10-13 — Up/Down sim (`/updown`): a paper batch-simulator for the crypto 5m / 15m "Up or Down" markets

A new subsystem, deliberately separate from the strategy centre: it does not follow wallets. Every
5-minute and 15-minute "Up or Down" window on eight coins by default (BTC/ETH/SOL/XRP/DOGE/BNB/HYPE/ZEC, editable in `/manage`) is
simulated as one cycle of a mechanical strategy — split a fixed notional into equal Up and Down shares
before the window, arm a stop on each side at window start (best bid ≤ 0.10 ⇒ sell at market), redeem
whatever is left at resolution, repeat. Fills walk the **real** bid ladder observed over the CLOB
market WebSocket 250 ms (default, adjustable in `/manage`) after the trigger and pay the market's own
`crypto_fees_v2` taker fee; slippage versus the stop price is recorded per fill. Windows with more than
two seconds of recorder downtime are voided whole rather than guessed. Phase one runs the single
variant `stop10_keep` ($20 per 5m cycle, $60 per 15m, both adjustable in `/manage`) and shows 16
equity curves; the variant grid (four stop levels × keep/cancel second stop) is phase two. New loop
`updown_sim` (10 s), four tables (`updown_markets` / `updown_cycles` / `updown_daily` /
`updown_sessions`), page `/updown` (not in the nav, hidden from the public until the `/manage` toggle
is flipped), `/manage → 对外产出 → 涨跌模拟`. Design: `docs/plans/2026-10-13-updown-sim-design.md`.

### 2026-09-28 — Settlement stalls made visible: closed-market positions can no longer sit open silently

Reported on `cs2-eye-k271-2026-09-26` (Counter-Strike, EYEBALLERS vs K27): the whale tier's K27 position
never settled, although the question had resolved on-chain at 14:45:48Z on the 26th, gamma and the local
`market_meta` cache both carried `closed:true` with final payouts, and the early-winner tier's position on
the _same_ market settled at 15:32:02Z that day. The public dataset (`/api/dataset/record.csv`) showed the
same shape on ten more markets since 2026-08-27 (whale, mega-whale and early-winner signals on
Alexandrova, Diamondbacks–Giants, Zverev, Nationals, …). The settlement loop had two `continue`s that
discarded a row without a single log line — no meta, or an unusable `outcomePrices[outcome_index]` — so
nothing in the logs, `/manage` or any API could say _why_ a position stayed open.

What changes:

- **Every non-settlement in the follow loop now has a named reason.** The per-row decision moved into a pure function
  (`lib/settlementExit.resolveSettlementExit`): `hold` (no meta / market open / UMA dispute), `stuck`
  (market closed but `outcome_index` unusable or the payout at that index is not a finite number) or
  `settle`. A cycle with stuck rows prints one `[follow] 结算滞留` line naming position id, condition id,
  index, outcome and the first detail; rows whose market gamma cannot return print one `[follow] meta 缺失`
  line. Both are capped at eight ids per group so a bad day is one line, not a flood.
- **`outcome_index` fallback by outcome name.** When the stored index is NULL or out of range of gamma's
  `outcomes`, the outcome string is looked up in `outcomes` and settlement proceeds on that index, with a
  warning naming the position. A usable index still wins even if it disagrees with the name (a note is
  logged; the existing semantics are unchanged), and an index that is valid but has no finite payout at
  that position is reported as stuck rather than re-resolved by name. A payout outside [0, 1] is treated
  as a bad shape, not a price. Because the cache never refreshes a closed market, a bad payout does not
  heal by itself; the log line and the audit script both print the one-line remedy (`DELETE FROM
market_meta WHERE condition_id = …`, refetched on the next cycle).
- **Combo ("A AND B") markets are no longer opened.** Their condition ids are synthetic
  (`0x…0000000000`), gamma never returns them, and a position on one can never settle through this path.
  New candidates on such ids are skipped; the existing four are named in a `[follow] 组合盘仓位` line at
  most once an hour and need manual settlement or deletion.
- **`FollowCycleResult` gains `stuck` and `metaMissing`**; the engine-level `[engine] follow cycle` line
  now opens its mouth whenever either is non-zero, so a persistent stall shows up in a plain `grep`.
- **`/manage` health: "结算对账" card gains a third reading, 结算滞留** — open positions whose cached
  meta has been closed and undisputed for more than 15 minutes (the cache is also written by the alert
  tick, the outcome backfill and the consensus route, so a freshly closed row is given one follow cycle
  before it counts). It should be 0; the line turns red when it is not, with the log line and the audit
  script named in the caption. The card's main figure (stray rows) keeps its own colour.
- **New read-only audit, `scripts/settle-audit.ts`**: runs the same verdict over every open position and
  prints the row (`outcome_index`, cached meta, verdict and reason). Inside the container:
  `docker exec polymarket-whalewatch npx tsx scripts/settle-audit.ts` (`--all`, `--refresh`, `--cid`).
  Also flags synthetic "A AND B" combo-market condition ids (`0x…0000000000`), which gamma never returns
  and which therefore can never settle through this path.

Not changed: settlement semantics for rows with a valid index; the UMA dispute gate; the permanent cache
for closed markets; `lib/alertOutcomes`, whose resolution gate has the same silent shape and is left for a
separate change. The root cause of the reported row is deliberately not guessed at — the audit output is
the next step, and whichever branch it lands in is now visible.

Commits: `2d096d9`, `8116810`.

### 2026-09-23 — Strategy centre batch 5: six new tiers (19 → 25), two new detector families, a skill pool

Six paper tiers join the strategy centre, each built to answer one question the 2026-09-23 public-data
review left open: does _relative_ size matter when absolute size does not (Relative Impact)? Are two
independent sources agreeing better than one (Signal Confluence)? Do wallets born together and betting
together carry information (Fresh-Wallet Cohort)? Does the whale family's edge come from before or after
kick-off (Pre-game / In-play Whale)? Does picking wallets by price-calibrated skill beat picking them by
P&L (Skill Consensus)? Design: `docs/plans/2026-09-23-strategy-tiers-batch5-design.md`.

What changes for real users:

- **No new cards, curves, params or positions on the public `/follow` page.** All six tiers ship with
  push off and outside the saved visibility whitelist; `/manage` and the admin preview show all 25.
  Exposing them is a `/manage` toggle. The public family descriptions do mention the new tiers by name,
  as they already do for the hidden reverse-control tiers.
- **API: `strategy.source` gains two values, `confluence` and `cohort_follow`.** Additive, but clients
  that hard-code the source enum must allow them. The two new identity fields, `phase` and `pool`, appear
  only in the `params` of the site-internal `/api/follow`, which is outside the API contract; contract
  consumers should identify those tiers by `code`.
- **The weekly report now counts only tiers shown on the public `/follow` page.** The OG weekly card,
  the TG weekly and the X weekly all read one aggregate, which used to include every tier — so a hidden
  tier could be named publicly ("Best: Fresh-Wallet Cohort") next to a `/follow` link that doesn't show
  it. It now uses the same visibility whitelist as the public page and drops hidden tiers from both the
  per-tier rows and the headline totals (settled, wins/losses, P&L). This also removes the tiers that
  were already hidden in production before this batch, so from the first weekly after deploy the totals
  cover the visible tiers only and are not comparable with earlier weeks' posts.
- **The daily params digest changes once, on deploy day.** It fingerprints every strategy row, so six new
  rows change it even though none of the original 19 rows changed by a byte.
- **One-time gamma refetch.** `META_V` 3 → 4 adds kick-off times; every cached market is refetched once
  when next touched, then cached as before.
- **`/manage` health page gains a skill-pool card**, red when the snapshot is older than 48 hours (the
  Skill Consensus tier stops opening positions at that point).

Commits: `1f8b576`, `458e647`, `db8bcdf`, `e9b3b71`, `d3fd8be`, `b58dbd1`, `979d993`, `b177957`,
`322445e`, `53f76df`, `937172a`, `483d61b`, `3ff09e2`, `26147ba`, `3c2f914`, `ed199bb`, `2a384ca`,
`51a3cc5`, `3eb1551`, `d31e2d1`, `932a94c`, `c38ac2e`, `1abf2b5`, `4f5fe28`, `c3b2dc5`, `ddaefa8`,
`c2adfbc`, `0149e60`, `b8e5590`, `e573859`, `d1a9900`.

### 2026-09-17 — Paid-tier plumbing, batch 1: expiry, ledger, entitlements — and the strategy centre starts checking who's asking

This is not invisible infrastructure. Four things change for real users the moment it ships
(`docs/plans/2026-09-17-monetization-design.md` §8), and all four are reversible from `/manage`
without a redeploy:

- **Anonymous visitors lose the edge matrix and the position list on the strategy centre.**
  `/api/follow` used to serve every strategy's full position history with no authentication; an
  anonymous caller's `open[]`/`settled[]` arrays are now empty, and the page swaps those two
  panels for an upgrade notice. This is the largest visible change in the batch. An operator
  undoes it by setting `anon.historyDays` back to unlimited.
- **Signed-in free-tier readers keep those two panels but lose history past 30 days.** The
  strategy detail dialog now explains the split: net P&L, ROI, win rate, cost totals and
  counterfactual-exit totals are server-aggregated over the full history and unaffected by the
  window; the delay/slippage averages, the position rows, the entry/exit records and the
  depth-analysis tab's per-position chart are computed live off the trimmed arrays and only cover
  the last 30 days. An operator widens or removes the window via `free.historyDays`.
- **A subscriber downgraded to free while still holding an unrevoked API key can no longer
  register a new webhook endpoint.** Registration used to be a flat cap of 5 regardless of plan;
  the new entitlements table's factory `free.webhookLimit` is 0, so anyone already sitting in that
  state — demoted by hand, or now by expiry — gets a 403 on the next attempt. Already-registered
  endpoints keep delivering: the delivery query only reads endpoint and key status, never plan. An
  operator restores it for that one subscriber by upgrading or renewing their plan; raising
  `free.webhookLimit` is a separate, global knob that lifts the cap for every free-tier subscriber
  at once, not just this one.
- **Anonymous visitors get half the old per-IP budget on the four upstream-heavy routes** — wallet
  profile (the bucket the wallet-stats batch endpoint also shares), self-test, the market-card web
  view, and the replay time machine. The old limiter gave anonymous callers the same per-IP
  ceiling as everyone else; identity-keyed limiting now treats anonymous as its own tier at half
  that ceiling, while signed-in free readers keep the old ceiling and paid/dev accounts get
  double. Using wallet profile as the example (`perIp: 120`, `cost: 3`), an anonymous visitor's
  wallet-profile lookups drop from 40/minute to 20/minute. An operator restores the old ceiling by
  setting `anon.budgetMultiplier` back to 1.

The infrastructure behind those four, and the rest of what a paywall will need:

- **Plans can expire.** `users.plan_until` plus an `expirePlans` sweep riding the engine's
  existing prune slot (next to `pruneSessions`) writes expired `paid`/`dev` rows back to `free`
  and logs each one; `isDeliverable` independently re-checks the timestamp, so a sweep that throws
  (caught, logged, non-fatal) still can't let delivery reach an expired user.
- **Every plan change is a ledger row** (`plan_grants`, insert-only, `grantPlan` the one write
  path). Renewing an unexpired plan extends the existing expiry instead of overwriting it;
  switching plans starts the clock from now; `free` is never given an expiry.
- **Per-tier quotas moved from hardcoded constants into a `plan_entitlements` config row** — key
  limit, webhook limit, strategy-history depth, and a rate-limit budget multiplier, all editable
  on `/manage` with no redeploy. Key-limit factory values equal the constants they replace on all
  three tiers. Webhook-limit factory values equal the old constant only on `paid`/`dev` (5 each):
  the code they replace enforced a single flat cap of 5 for every tier with no plan check at all,
  so `free`'s factory value of 0 is a real drop from that flat 5 — the downgraded-holder effect
  already described above, not a re-encoding of unchanged behavior.
- **Wallet profile, self-test and the wallet-stats batch endpoint now share one identity-keyed
  rate-limit budget**, and the market-card web view and the replay time machine each get their
  own. All three of the first group drive the same expensive per-wallet upstream fanout, so
  leaving any one of them on the old IP-only limiter would have let a caller dodge the other two's
  ceiling by hitting it instead — a gap a follow-up commit closed after review caught it. Anonymous
  callers are keyed by IP at half the old per-IP budget; signed-in callers by user id at the budget
  the old flat limit gave everyone; paid/dev accounts get double. The global per-route ceiling is
  untouched.

Documentation drift closed alongside this: `docs/api-access.md` §17 told subscribers the free
tier receives a `delayed`-tier key. It never has — free-tier key issuance has returned 403 since
before this batch — and the check now reads the entitlements table instead of testing the plan
name, so the wording needed fixing either way.

60 tests added (2350 → 2410 across 185 files) — 2350 is this branch's own base (`3d44146`), not
the previous entry's closing figure; the subscriber-user-system batches landed on main between
them have no changelog entry of their own yet.

### 2026-09-07 — Four debts paid: the meter, the heartbeat, the verifier, and the channel that was never used

Not features — four things the project had already promised, or already depended on, without the tooling
to back them up. Picked out of a fresh audit of the code against the deployment
(`docs/plans/2026-09-07-iteration-brainstorm-round4.md`).

- **The scarcest resource finally has a gauge** (`lib/upstreamMeter.ts`). Rate limiting has always been
  denominated in _upstream requests_ rather than HTTP requests — `guardExpensive` charges batch size
  because one wallet-stats lookup costs ~42 calls. That "~42" had been an estimate since July, and every
  "should this ship with a budget gate" decision cited it. `fetchWithRetry` now records every **attempt**
  (retries included — they are what actually spends the budget) into an in-memory counter keyed by minute
  bucket and the `label` the function already took; the alert loop flushes it every 30s with an additive
  upsert, so two processes writing one bucket still sum correctly. 24h retention, hourly prune, bounded
  in-memory map that refuses to grow (the rate limiter's `MAX_BUCKETS` discipline). `/manage` health gains
  calls/min, 429 share, retries, errors, 24h total and the top five labels. Stated limitation: only the
  engine flushes, so a standalone `npm run worker` deployment does not meter its separate Next process.
- **`market_daily` was the one loop that could die silently.** It is the sole base for `/pulse`, the
  conviction index and the daily pulse posts, and it shipped in August with a comment explaining why it
  deliberately did _not_ beat: "a daily cadence against a 1h default threshold would false-alarm". That
  reasoning read `beat()` as "the aggregation ran" when it means "a cycle completed" — and cycles are the
  30-minute polls. It now beats on any cycle that did not throw, with a 3h threshold (six missed polls),
  so repeated aggregation failure turns `/api/health` red instead of leaving `/pulse` quietly frozen on an
  old day. `x_broadcast` also gained a display name; it had been beating without one, which is exactly the
  bug `app/loopMeta.ts` was created to prevent. Both registries are now locked by
  `app/loopRegistry.test.ts`, which scans the engine for `beat(db, "…")` and fails when a loop is missing
  from either table.
- **The digest chain became verifiable by someone other than us.** Every daily digest message ended with
  "recompute sha256 over each signal in id order to verify" — and no one could: the public CSV had **no
  `signal_id` column**, and historical digests existed only as Telegram messages. Three changes close it:
  `signal_digests` persists one row per day, `/api/record` serves the last 30 as `digests[]`, and the CSV
  gains `signal_id` (appended last, so positional consumers are untouched). The chain's preimage moved to
  a zero-import module (`lib/digestPreimage.ts`) so the same function drives generation, the CLI
  (`scripts/verify-digest.ts`) and a browser recompute on `/record` — a verifier run by the party being
  verified proves nothing, so that button does its WebCrypto work client-side. Verification distinguishes
  the directions that matter: fewer rows in the export than the digest counted means rows were **removed**;
  more means a signal was delivered after the digest ran. That benign case is now structurally impossible
  going forward, because the digest settles at **06:00 UTC** instead of midnight — past `ENTRY_MAX_AGE_SEC`,
  yesterday's membership can no longer change.
- **The rule set is now committed to daily** (`lib/paramsDigest.ts`). The chain covered published signals
  but never the parameters that produced them, so "the thresholds were not quietly moved" rested on
  trusting the operator. The daily message now carries a fingerprint over every strategy's parameters,
  every event-line threshold, and the current value of every key that has ever hit `config_history` — that
  last rule is self-maintaining, since journaling to `config_history` is precisely what makes a setting
  operator-editable. The fingerprint is deliberately **not** chained: the whole point is that an unchanged
  rule set yields the same value two days running, which is what makes "the rules changed on this day"
  visible. Values stay private (thresholds are a rule set that can be evaded once known — the reason
  `GET /api/alert-config` sits behind `ADMIN_TOKEN`), so this is a commitment, not a disclosure, and the
  copy says so. A day with zero signals but a changed fingerprint now breaks its silence.
- **The best content was only ever posted to the worst channel** (`lib/tgContent.ts`). The daily pulse
  board, the daily scorecard and the weekly report card went to X only — the account measured on 2026-08-31
  at 8.3 views per post and 0 likes, a 0.17% reach. Telegram has no character limit, no algorithmic gate,
  allows links, and costs nothing. Three new delivery kinds (`pulse`, `scorecard`, `weekly`, all default
  off) ride the delivery loop with the same claim-first day gate as the existing digest. Differences from
  the X versions are deliberate: pulse and divergence are one message rather than two (no 280-char
  constraint, and message count is the reader's cost), every row links out, and the daily scorecard counts
  the **alert ledger** rather than posts published to X — copying that denominator would leave the
  Telegram card permanently silent on deployments where X is off. Both denominators are honest and the
  message states which one it uses.
- Found in passing and fixed: the `cohort` delivery kind shipped on 2026-08-28 but was never added to the
  `/manage` checkbox list, so for ten days an implemented, tested, deployed capability could not be turned
  on. The manage page now imports the `TgKinds` type instead of mirroring it, and
  `app/manage/kindsParity.test.ts` fails the build if a kind is missing from the operator UI.

56 tests added (2058 → 2114 across 163 files).

### 2026-08-31 — X broadcast: measured the live account, then cut the volume it was drowning in

The `@PolyWhaleFeedHQ` timeline was read post-by-post for the first time since it went live, and the
numbers were bad in a specific, fixable way: **56 posts over 14 hours drew 466 views, 0 likes, 0
reposts and 0 bookmarks** — a 0.17% reach against 4,820 followers. Three causes, all of them ours:

- **Duplicate posts.** The ledger de-duplicated on `alert:<id>`, so one market taking several whale
  fills produced several near-identical posts — $284K / $121K / $107K on the same outcome at the
  same price inside five minutes, and one settled market posting its result four times. About a
  fifth of the sample. The dedup anchor moved up to **market + side + 5¢ price band + hour bucket**;
  suppressed alerts still get a `skipped` ledger row, because the cycle's rescan guard keys on
  `alert_id`, not on the dedup key. Missing `conditionId` falls back to per-alert dedup — a dirty
  payload must never collapse two unrelated markets into one post.
- **Volume.** Factory caps were whale 20 and consensus **uncapped** ("consensus is naturally rare"),
  which in production meant ~96 posts/day. That assumption was about signal quality, not post count,
  and the data killed it: caps are now whale 6, consensus 8, pre-game 3, settled 5 — 22/day, with a
  test pinning the sum ≤25. `SETTLED_PER_CYCLE` dropped 3 → 1: at a 60-second cycle it was posting
  three replies a minute, and the live account showed 17 of them inside six minutes.
- **Invisible receipts.** Settlement reports post as self-replies, and self-replies get essentially
  no distribution on X — 17 of them drew **13 views between them**. "We grade our own calls" is the
  pinned tweet's whole pitch and it was reaching nobody. New post kind **📋 每日战报榜**
  (`lib/xScorecard.ts`): once a day, one top-level post aggregating the previous UTC day's
  settlements — `12 settled · 8 hit · 67%` plus representative lines picked so that **a losing day
  always shows a loss** (sorting by magnitude would let wins take every slot, which is exactly how
  "just the record" stops being true). The self-reply layer stays — it is the receipt you can check
  by opening the thread; the card is the layer that gets seen. Nominal return uses the same formula
  as the self-reply, including its refusal to invent a return for SELL wins, so the thread and the
  card can never show two different numbers for one trade.

Off by default, like every new post kind. `scorecardUtcHour` is tunable in `/manage`, and the
scorecard template is title-less like the weekly one — but the link ban had to be hoisted out of the
"has a `{title}`" branch first, or it would have inherited weekly's $0.20 link licence by accident.

### 2026-08-31 — Market pulse: five boards become five tabs, and our own verdicts become tags

`/pulse` stacked all five boards vertically in the order they shipped rather than the order they
should be read, and the cost was measurable: 6143px, 5.3 screens. The budget was inverted — ghost
moves (26 rows, 1756px) and the wash board (35 rows, 2318px), the two least important sections, ate
66% of the page, while the anomaly board the page exists for took 12.9%. The root cause sat in the
data layer, where `buildPulse` caps `top` at 10 rows and leaves the other three boards uncapped.

The boards are now a segmented tab strip rendering one at a time, ordered as a funnel: conviction
index (category-level — which category the mood landed in) → anomaly board → small-vs-whale split →
ghost moves (market-level — what actually moved) → wash board (data quality — how much of that
volume to discount). The page is 1163–1338px depending on tab. Each board caps at 10 rows behind an
explicit "show all N rows (M more)" toggle rather than a silent truncation, the selected tab syncs
to `?board=` (shareable; `replaceState`, so switching tabs never buries the back button), and a
board with no rows today hides its tab instead of offering an empty one. The KPI strip stays above
the tabs — with one board visible at a time it is the page's only global view — and it is computed
client-side from the payload already being fetched, so `/api/pulse` is untouched.

Two kinds of tag now sit on every market row, and keeping them apart is the point. Category tags
(`体育` `电竞`) are Polymarket's classification: what kind of market this is. Board tags (`异常`
`分歧` `无鲸` `洗量`) are this site's own verdict: what we found wrong with it. Because a market
often charts on several boards at once — 27 of one day's 57 ghost moves were also on the wash board
— and tabs would otherwise hide exactly that, each row carries the _other_ boards it appears on.
The three tag colours are kept disjoint deliberately: brand for classification, amber for our
verdicts, and green/red untouched because they mean BUY/SELL everywhere else on the site. The
`异常` tag covers only the top 10, because that is where the data layer caps the anomaly board; a
market ranked 11th carries no tag, and that limit is stated rather than papered over.

Both tag kinds now also ride on the market signal card (`/market/{cid}`, and the public
`/api/market-card/{cid}` as an additive `card.pulse` key), so a market carries the same badges
wherever you meet it. That data is a pure local `market_daily` read reusing `buildPulse` verbatim —
no upstream call, so the card's `429` budget is untouched, and the two surfaces cannot disagree
about whether a market charted. Its time basis is deliberately different from the rest of the card
and says so: everything else is the live window, `pulse` is the last closed UTC day. Rows on
`/pulse` also gained the 🎯 signal-card link every other list already had — `MarketSlugActions`
renders it whenever it is handed a `conditionId`, and `/pulse` was the one caller that never passed
one, so the boards most worth drilling into were the only place you could not.

Per-board methodology moved out of the three-paragraph block at the page foot into a `口径`
disclosure under each board, so "how is this score computed" is answerable without leaving the
table; only the two rulers the whole page shares (small order = $2k–10k, whale = ≥$50k) stay at the
foot. The divergence board's own definition — the two buckets' top net-bought outcomes must differ,
both sides must clear their floors, and strength is the weaker side — had existed only as a comment
in `lib/marketPulse.ts` and is now on the page. The conviction-index formula text lost its "same
floors as the table above" pointer, which the reordering had made false; it names the tab instead,
since layout changes and tab names do not.

### 2026-08-28 — Feature guide: the per-section manual, with honesty machine-checked

A public `/guide` page documenting all 17 sections of the site — what it is, how to use it, how to
read it (`docs/plans/2026-08-28-feature-guide-design.md`). The reading blocks are the point: every
section carries its basis, sample and a "don't read it this way", and a test enforces that (a
section whose reading block contains no basis/red-line language fails the suite). Two coverage
gates keep the manual from rotting: NAV ⊆ guide and sitemap ⊆ guide (adding a page without
documenting it turns the build red), plus a translation gate that closes the dynamic-`t()`
blind spot the site-wide i18n coverage scan can't see. Content follows the glossary pattern —
Chinese single-source data (`app/guide.ts`), rendered through `t()`, fully translated. The page
stays out of NAV and the sitemap for now; its entry points sit on `/manage` (both locked and
unlocked states, the `/status` precedent). NAV itself moved to a pure-data module (`app/nav.ts`)
so tests can consume it.

### 2026-08-28 — Smart-money self-test: hand the visitor their own verdict

Round-3 brainstorm #9 (`docs/plans/2026-08-28-smart-money-selftest-design.md`), the outreach hook
the cost table filed under "ship with a budget gate": paste any wallet address on `/selftest` and
get a verdict against the exact pool-admission gate (`evaluateAdmission` reused verbatim —
recurrence evidence stays a discovery-channel candidacy requirement, explicitly out of scope and
said so on the page), three midrank percentiles against the current pool (win rate / net P/L /
score, the score on the same vol-free construction the admission path uses), and a shareable
zero-JS embed card (`/embed/selftest`). "Below bar" and "unjudgeable" are strictly separate
verdicts: a truncated record (win rate/ROI already null by walletStats discipline) degrades to
unjudgeable rather than showing a wrong number, as do sub-5-market samples and unavailable net
P/L. The wallet dossier gains a click-to-load verdict block (the market-replay precedent — no
budget spent on passive page views).

The cost gates shipped with the feature, not after it: a 24-hour per-address verdict cache above
getWalletStats's own 24h SQLite layer; the same "wallet-profile" rate-limit bucket as the wallet
dossier (cost 3 — a separate bucket would hand enumerators a way around that budget); rate-limit
and upstream failures return the locally cached verdict instead of an error; and the embed card
never touches upstream (cached rows only — an untested address gets a "not tested yet" card
instead of costing ~42 upstream calls per iframe impression).

### 2026-08-28 — Tier-two octet: the wallet becomes a character, the market gets a risk layer

All eight tier-two items from the round-3 brainstorm, in one batch
(`docs/plans/2026-08-28-tier2-octet-design.md`). Six are pure projections of existing data; the
two bounded exceptions are declared: `price_10m` costs one extra immutable prices-history point
per alert (drip-filled through the existing 500-per-cycle backfill budget), and the replay curve
is fetched only when a user clicks.

- **Ghost moves + wash board** (`/pulse`, additive `ghosts[]`/`washTop[]`/`top[].washRatio` on
  `/api/pulse`). `market_daily` gains `wash_usd` (per-wallet matched buy/sell volume, one-leg
  stored, both-legs displayed) and `max_fill_usd` — the precise material for "the price moved
  ≥10¢ and nobody paid ≥$10k for it". Old days stay `null` and never chart: not knowing is not
  the same as no whale. Wash copy is pinned as structure, not accusation.
- **Price-impact persistence** (`alert_outcomes.price_10m` + `/alerts` fourth strip +
  wallet dossier "价格影响" block). Per wallet: did the market keep the 10-minute move his
  alerts caused? Retention rate with market-clustered CI, consensus members priced at their own
  entry, verdicts `followed/faded/mixed/insufficient` (<8 markets). Descriptive statistics of
  the market's reaction — the copy never suggests following anyone.
- **Smart-money exits** (`/consensus` third tab). Sell-side mirror of the consensus accounting
  (net-sold shares × avg sell price; window buy-backs cancel out; MMs don't vote), riding the
  route's existing two-sided window — zero worker changes, zero new alert types. The window
  limitation is stated on the page: trimming old positions is exactly the point, but
  profit-taking and stop-outs look identical.
- **Behavioral fingerprints, pool-only** (`/discovery` member rows + dossier "交易风格" block).
  Rule-based style tags (odds band / clock / size / direction) that each fit in one sentence —
  deliberately not clustering — plus z-scored nearest-neighbour "similar pool wallets".
- **Hall of fame + fade list** (`/discovery` fourth tab). The scorecard's per-wallet forward
  experiments regrouped by wallet under the same CRVE + fee + nc≥10 discipline; fade = upper
  bound < 0, turning the lone contrarian tier into a category. Departed wallets stay listed
  (survivorship line held); deterministic codenames are hash-fun only; the footer discloses the
  number of wallets tested with no Bonferroni correction — leads, not conclusions.
- **Replay** (`/market/[id]` 🕰 section). Price curve × this site's alert markers × settlement
  line; binary other-side alerts map exactly via 1−p, non-binary sides are omitted rather than
  faked. Click-to-load with a 10-minute per-market cache.

36 tests added (1922 → 1958 across 153 files). Same-day design correction: the impact metric
tightened from |m10m| to m10m ≥ +2¢ — the retention question is ill-posed for moves that were
immediately faded.

### 2026-08-28 — Tier-one quintet: capacity, conviction, decay, calendar, cohort

Five features from the round-3 brainstorm's user verdict
(`docs/plans/2026-08-28-tier1-quintet-design.md`), picked for one shared property: **zero new
upstream calls and KB-scale storage** — each one is existing data asked a new question.

- **Capacity gauge** (`/follow`). The ask-book snapshot already taken at paper entry now also
  yields the +1¢/+3¢ in-band depth in USD — how much follower money fits before the fill is
  pushed past best ask. Stored per position (`book_cap_1c/3c`, attribution-only, same red line
  as `exec_*`), surfaced as per-tier medians with an `n=` coverage badge. A real signal that is
  only $3k deep is something the site now says out loud.
- **Conviction index** (`/pulse`, additive `conviction` key on `/api/pulse`). Per-category
  daily contention 0–100 (VIX semantics: high = contested/fearful) from four `market_daily`
  components — volume-weighted 1−one-sidedness, small-vs-whale opposition share, price churn,
  volume surge (cross-sectional percentile fallback under 3 baseline days). Computed on read,
  never stored; ≤30-day per-category series with inline trend lines.
- **Decay sentinel** (`/follow`). Per-tier sequential monitoring: settled positions fold into
  market-level observation points (one settlement = one observation, the clustering lesson
  again), the earliest stretch forms a self-baseline, and a one-sided CUSUM watches for
  downward drift — 2.5σ watch line, 4σ alarm line, per-position contribution in the
  walk-forward `(realized − fee) / shares` currency. Badges only raise flags; nothing is ever
  auto-disabled.
- **Walk-forward calendar** (`/manage` 🧪). A monthly due line (30 days, matching the
  in-product "节律:月度" note — the design doc's quarterly 90d was corrected same-day) and a
  structural diff between the latest two reports: survivor-set and watchlist changes plus
  thin-tier flips count as reversals, point drift deliberately does not. `?list=1` and
  `?diff=1` on the admin route; runs stay operator-triggered.
- **Cohort-birth detector**. N freshly-created wallets (verified age ≤7d, births within a 48h
  window) net-buying the same outcome — the coordination fingerprint no single-fill alert can
  see. Runs as the consensus loop's fifth deep-window consumer; ages come strictly from the
  `wallet_age` cache (unknown = not counted, and every push carries an "ages known M/N" line,
  because cache coverage is the honest limit of this detector). New `cohort` alert type reuses
  the consensus payload shape, so `/alerts`, validation backfill and escalation folding share
  the same branches; the Telegram kind ships default-OFF; the signal bus registers it
  `available: false` pending its own projection batch.

Also fixed in passing: the i18n cross-shard collision gate had never covered the `pulse` and
`calibration` dictionaries (born 2026-08-27); adding them immediately caught a real
"样本不足" value conflict. 50 tests added (1872 → 1922 across 148 files).

### 2026-08-28 — The discovery channels get their report card

The wallet-discovery program has been feeding the smart-money pool since early July — global
leaderboards, category boards, four behavioral channels (echo, splitter, insider, early winner)
— with first-discoverer attribution recorded in `smart_wallets.source`, and nobody had ever
checked which channel's wallets actually win going forward. This batch closes that loop with
zero new data: smart and consensus alerts only fire for pool members, so every graded alert in
the ledger is by construction a forward experiment made while the wallet was in the pool.
Consensus alerts expand into per-member rows, each priced at that member's own average entry
(the payload already carries it), and the whole thing joins to the source column.

The yardstick is the house standard, reused not reinvented: per-row contribution =
settlement result − entry implied − protocol fee (fee-unpriceable rows are dropped and counted,
never guessed as zero), intervals are market-clustered robust via the walk-forward batch's
CRVE, and a multiplicity footer states the actual group count. One bucket exists specifically
to fight survivorship bias: 30-day aging and purges delete wallet rows, so alerts from departed
wallets land in an explicit "source lost" bucket instead of silently vanishing — the bucket's
size is itself the blind-spot reading. A market-maker split of the global board finally gives
the "should the 72 bots stay" question a number instead of an opinion.

It ships as a third tab on /discovery (fully bilingual, 23 new dictionary entries), an additive
`scorecard` key on the discovery view, and — deliberately — no buttons: verdicts trigger no
automatic purges; curation still goes through the existing admission gate and re-audit paths.

**Scope**: `lib/channelScorecard.ts` (+9 tests), `DiscoveryView.scorecard` wiring (+1),
/discovery 渠道记分卡 tab.

### 2026-08-28 — Signals start remembering who triggered them (walk-forward v2 groundwork)

The walk-forward batch had to drop its score-floor dimension and approximate per-wallet
minimums with an average, for one reason: the facts were never recorded. A position knows its
wallet count and total, but not _which_ wallets, _how much each_, or _what score the engine saw
at detection time_ — and `smart_wallets.score` is a moving value, so backfilling from it would
be look-ahead. Those facts can only be recorded forward; every day without them is a day the
next re-derivation permanently cannot replay.

This batch adds exactly that recording and nothing else. `FollowCandidate` gains an optional,
attribution-only `wallets` snapshot (`{wallet, netUsd, score}` — score as visible in that
cycle's smart-wallet map, `null` stays `null`), all six detectors fill it from data they
already held, and the open path writes it through to a new `strategy_signals.wallets_json`
column. No cap, no re-sorting: truncation would recreate the very "necessary but not
sufficient" problem this exists to solve. Old rows stay `NULL`, which doubles as the coverage
marker — the next walk-forward run can split its replay window on `wallets_json IS NOT NULL`
without any bookkeeping.

Nothing is exposed. Every outbound surface (strategy feed, webhook events, TG templates, CSV
export, admin overview) was audited as an explicit projection, and two leak-guard tests pin it:
a sentinel wallet planted in the column must never appear in the feed or in a webhook body —
a future spread-style refactor goes red on the spot (mutation-verified). Publishing per-wallet
data to subscribers is a separate product decision with its own doc obligations, deliberately
not taken here.

**Scope**: `wallets_json` column + `recordStrategySignal`, `CandidateWallet` on the candidate
contract, six detector fills, open-path wiring, two leak guards (+10 tests).

### 2026-08-28 — The thresholds face their first re-derivation (walk-forward, recommendations only)

Every detection parameter across the 19 strategy tiers was a design-day gut call, and the 8-18
edge audit proved the data was not yet qualified to correct them. With the 30-day continuity gate
reached, this batch ships the promised re-derivation as `scripts/walkforward.ts` + a pure-function
layer in `lib/walkforward.ts` — and it changes **nothing** by itself: the output is a report row in
the new `walkforward_reports` table plus a 🧪 summary card on /manage. Tier parameters are a public
track record's definition; adopting a suggestion means manually creating a challenger tier that
runs forward next to the original.

The method is grid × subset selection under the observable cone: the raw trade stream is
deliberately not archived, so only tightening/shifting variants can be replayed — each variant is a
filter over settled paper positions whose real execution facts (`exec_price`, `fee_usd`,
`formation_price`) are already on disk, zero new simulation. Exit variants are lookups into the
nine-rule `position_exit_sims` table. Facts that were never recorded stay honest: the score-floor
dimension is unreplayable (no per-position wallet/score snapshot) and is substituted by a
net-buy-floor with a fixed disclosure; per-wallet minimums degrade to an average-basis superset,
declared in every report.

Evaluation is weekly expanding walk-forward — train ranks, validate scores, and a train-rejected
variant's validate numbers are never even published. Survival takes three gates at once:
cluster-robust CI (CRVE, markets as clusters), Bonferroni over the count of cells that actually
received a validate score, and a market-level direction randomization (10,000 seeded draws;
same-market positions share one draw, opposite sides anti-correlated — per-position redraws would
repeat the exact independence mistake the clustered intervals fixed). Calibration tests pin ~5%
false-positive rate on known-no-edge synthetic sets and guaranteed survival on constructed strong
edge. One premise correction surfaced during implementation: 2026-07-28 (the gate start) is a UTC
Tuesday, not the Monday the design assumed, so the clean window currently yields two validate folds
(08-10, 08-17), not three — a test now pins the real calendar.

The report is operable from /manage without a shell: 🧪 阈值重推 is its own top-level tab with a
run button (the server spawns the exact same `npx tsx scripts/walkforward.ts` a shell operator
would run — a child process, never in-request compute that would freeze the 4s alert loop; a mutex
rejects concurrent runs and the card polls until the new row lands), a full-report JSON download
(config manifest + every cell's detail, served as an attachment), and a five-point usage guide
(what it is / how to run / how to read / how to adopt via a challenger tier / red lines).

**Scope**: `lib/walkforward.ts` (+ 31 tests), `lib/walkforwardRun.ts` (+ 6), `walkforward_reports`
table, `scripts/walkforward.ts`, `/api/admin/walkforward` (GET/POST/download), /manage 🧪 tab
(+ 8 view tests). Thin tiers (settled too sparse for two valid folds) are skipped whole-tier and
reported as such — "not enough data" is a conclusion, not an obstacle.

### 2026-08-27 — The pulse boards learn to tweet (default off)

The content engine's deliberately-deferred X wiring, now wired: two new broadcast kinds —
`pulse` (yesterday's most abnormal market, with its component breakdown) and `divergence`
(the day's strongest small-orders-vs-whales split) — as their own switches, templates and
knobs. **Both default OFF**, the same discipline as `settled` and the signal bus: a new
capability must never start posting to a public timeline before the operator flips it on.

They are time-driven daily posts modeled line-for-line on the weekly report card, behind
three gates. A clock gate (a shared `pulseUtcHour`, factory 14:00 UTC — the data is ready
just after midnight, but a dead-zone post burns budget for nobody). A data-readiness gate:
`buildPulse().latestDay` must be exactly yesterday — a late aggregation just waits for the
next tick, and a missed day is never back-posted as stale news (the same philosophy as the
30-minute freshness window on whale posts). And one-post-per-day-per-kind enforced by the
ledger dedup key itself rather than a `DAILY_CAP` entry — a structurally-once thing needs no
second throttle, while the day/week/month spend fuses still apply through `quotaDecision`
unchanged. A no-divergence day is silence, not a failure.

Copy stays honest to the /pulse page: the anomaly post must carry its component breakdown
("10.7× its volume baseline · 70% one-sided · whales 56% of flow") because an unexplainable
composite can't hold up a single tweet, and the divergence post says **small orders**, never
"retail" — below the fetch floor true retail is invisible. Both kinds join the template
system with their own vocabularies; the 280-weighted-char and no-URL invariants hold through
the same renderCustom safety net. /manage grew the two kind cards (hints generated from live
params, so the page can never say stale numbers), the shared post-hour field, and two
template editors with placeholder legends — verified live with both cards showing 已关闭 out
of the box.

### 2026-08-27 — The content engine: a daily aggregation base and three readings of it

Everything here talks about the MARKET's own facts, not this site's edge — which is exactly why
none of it waits for the 30-day gate. One new base, three products on top, and on its very first
real day the divergence detector produced the kind of line this batch exists for: small orders
buying Under +$33.7k while whales bought Over +$473k on the same Real Madrid total.

**The base: `market_daily`.** A new engine loop rebuilds yesterday's 24h deep window once after
UTC close ($2k floor, the scanner's own fetch) and aggregates per market: volume, wallet count,
top outcome, one-sidedness, size-bucket flows (small $2k–10k / whale ≥$50k, the whale line pinned
to `HEAVY_MIN_USD` by a test), first→last price on the top outcome. Deliberately NOT an
accumulator on the 5-minute consensus cycle — overlapping windows demand cross-cycle dedup that
dies on every restart; a once-daily rebuild is idempotent by construction. Truncation honesty
travels with each row (`covered_from_sec`), and a failed fetch does NOT claim the day marker —
the opposite of Telegram's claim-first, because here retrying beats "one failure silences a day
forever". History is not back-filled: the board thickens from deploy day and says so.

**`/pulse` — anomaly board + small-vs-whale divergence.** Scores are computed at read time (the
formula will evolve; persisting it would mean backfills) from four inspectable components —
volume surge (own 14-day baseline when ≥3 days, else cross-sectional percentile, labeled),
one-sidedness, whale share, intraday move — because a composite score that cannot be unfolded is
exactly what the strategy roadmap forbids. A $10k materiality floor keeps one-fill markets out.
Divergence rows demand a positive net direction on BOTH buckets ($5k/$50k floors) and never say
"retail": below the fetch floor true retail is invisible, so the copy says "small orders".

**`/calibration` — is Polymarket itself well-priced?** Per 10¢ band: market-implied mean vs
realized frequency, overall and per category, with intervals from the existing
`clusteredInterval` — one market's many alerts are copies of one random draw, the August
correction's lesson reused wholesale (the demo showed it live: 8 observations on 1 market got a
21–100% interval). The selection-bias disclosure is rendered as a standing callout, not a
footnote: observations are alert moments on covered markets, and conclusions extend exactly that
far. This page states plainly it is NOT the site's signal record.

Both pages are bilingual, sit in the 市场 nav group and the sitemap, and are served by two new
public zero-upstream endpoints (`/api/pulse`, `/api/calibration`). X-broadcast wiring for the
board is deliberately a separate batch — a new post kind touches quota, templates and /manage at
once.

### 2026-08-27 — Three new outlets: an MCP server, embeddable cards, a public dataset

No new data, no new claims — the same persisted state pushed through three new doors, each a
distribution channel this product did not have yesterday. All three inherit the /api/record
posture: zero upstream calls, rate limits, caching.

**MCP server** (`mcp/`, `npm run mcp`). The read-only API wrapped as a Model Context Protocol
server, so Claude Code / Claude Desktop / any MCP client can query whale data directly —
`claude mcp add whalewatch -- npx tsx mcp/server.ts`. Deliberately a stdio process talking to
the public HTTPS API rather than an in-app `/api/mcp` endpoint: protocol session management
inside the monitoring process would put the collection loops one SDK upgrade away from an
outage, for no gain. Tool surface is the existing endpoints 1:1 (three public, three keyed via
`WHALEWATCH_API_KEY` → `x-feed-token`); a keyed tool without a key answers with instructions
instead of vanishing — "you lack the key" and "the capability does not exist" are different
facts. `WHALEWATCH_BASE_URL` points self-hosters at their own deployment. Smoke-tested
end-to-end against production over raw JSON-RPC.

**Embeddable cards** (`/embed/record`, `/embed/status`). The scorecard and the status badge as
self-contained iframe HTML — every embed is attributed distribution (fixed backlink), script-
free, 60s-cached, `noindex` so fragments never outrank the pages they excerpt. Served from
route handlers rather than app pages because the root layout force-wraps every page with
nav/providers; a handler returns clean HTML and full header control. Data comes from the same
`buildRecordFeed` / `readContinuity` the real pages use — one source, two skins, no drift.
Copy-paste snippets live behind an「嵌入此卡」fold on /record and /status.

**Public dataset** (`GET /api/dataset/record.csv`). The full published-signal ledger as CSV,
CC BY 4.0: every signal that ever went out through a sent entry delivery, including unsettled
rows with an empty `won` — the honest denominator is the product. Silent paper trades are
excluded by the same `signal_deliveries` gate as /api/record, and a test pins that exclusion
by name, because leaking the private ledger into the public dataset would be soft-form social
proof. Tamper-evidence is not reinvented: the daily sha256 digest chain remains the carrier,
and the CSV says so in its own header comments. One test-driven discovery along the way:
`openDb(":memory:")` seeds the 19 production tiers, so a fixture selecting strategies by name
prefix quietly binds to a seeded tier — exact-name selection only.

### 2026-08-27 — The 30-day clock goes public, and the bus[] whitelist gets its lock

Two pieces, one theme: promises that used to live in someone's head now live in tests and on a
public page.

**The continuity clock.** The README has long carried one unchecked item ahead of all others:
"30 uninterrupted trading days of data, then re-derive every threshold". The August edge audit
showed why it gates everything — two months live, yet only ~10 usable trading days around a
43-day outage. But the clock itself was invisible: its start date would have had to be announced
by hand, an outage left no public trace, and /status refused on principle to draw an uptime bar
("one invented number poisons every real one on the page") because heartbeats only keep same-day
counters. The unlock was noticing that `cycle_metrics` — the P0.9 signal-density dial — already
IS a real cross-day series: one timestamped row per consensus cycle, every 5 minutes, written
only when the trade-window fetch succeeded, never pruned.

New public endpoint `GET /api/continuity` plus a continuity section on /status: a 61-day strip
(green covered · red interrupted · grey not counted · dashed today), headlined by the streak of
complete covered UTC days — the clock's reading. The start date is **derived** (first day of the
current unbroken run), never declared. Verdict rules are deliberately conservative and reuse the
exact /api/health stall yardstick (20 min): a within-tolerance restart leaves no trace; a gap
crossing midnight disqualifies both days it touches; the first recorded day only counts if it
started within tolerance of midnight; today never counts until it is over. The query carries a
two-day margin plus a synthetic boundary pair, so an outage longer than the fetch window cannot
masquerade as coverage on the strip's left edge. `docs/api-access.md` picked the endpoint up in
all three places, and the /status footnote that used to say "no cross-day series exists" now
says why every cell is backed by raw rows.

**The parity lock.** `bus[]` projects alerts through a field whitelist — the right lock (it keeps
`ConsensusWallet` internals out of the public contract), but one that had missed fields three
batches running: categories (2026-08-19), `wallets` (`73c3abd`), `avgPrice` (`0edf02f`). Nothing
compared the two schemas, so nothing went red. `lib/busFeedParity.test.ts` now pins them from
both ends: `Signal`'s keys sit in a runtime list whose completeness tsc itself enforces
(`Record<Exclude<keyof Signal, listed>, never>`), the shared set must equal `BusSignalSchema`
minus an explicitly documented diff, and a fully-rich fixture is projected then swept
field-by-field for null — the exact shape of the `avgPrice` miss, which schema comparison alone
would not have caught. Counterfactual check: reintroducing that bug fails the guard by name;
adding a field to `Signal` without deciding its `bus[]` fate no longer compiles.

### 2026-08-26 — Every broadcast knob moves behind /manage

`626ff1c` `90f559f` (PR #4)

The 𝕏 broadcast section could already toggle its five content kinds from /manage, but every
number governing them was frozen elsewhere: daily caps (20/3/5) in `lib/xQuota.DAILY_CAP`, the
pregame window (1–6h) and the weekly post hour (13:00 UTC) as module constants, and the monthly
budget and whale floor in `.env` — where a change means rebuilding the container. That broke the
promise the page itself makes ("switch accounts, next cycle ≤60s, no restart") for exactly the
values an operator most wants to tune on a big sports day.

One batch moves all of it into the `config`-table discipline the kind switches already use: one
JSON row per concern, per-key validation with fall-back-to-default on bad values, `config_history`
only on real change, engine re-reads every cycle. `lib/xParams` carries the numbers — daily caps,
whale floor, the 🚨 siren tier, the pregame window (inverted windows are a 400 on write and a
both-ends fallback on read, because an empty window silently kills the pregame line), the weekly
hour, and a new day/week/month spend-cap trio where day and week are optional gates under the
mandatory monthly fuse, all three sharing one ledger query with the week bounded at UTC Monday
like the weekly report's dedup. `.env` keeps supplying the defaults, so a deployment that never
touches the new UI behaves byte-for-byte as before.

Copy went configurable too, without surrendering either hard invariant. `lib/xTemplates` stores
one optional `{placeholder}` template per kind; the vocabulary lives in a single exported table in
the composer, values are pre-formatted fragments that render empty (and collapse) when data is
missing. The write side rejects unknown placeholders, templates without exactly one `{title}`
(the anchor `fitPost` truncates through), any URL outside weekly, and bases that can't fit 280
weighted chars. The runtime keeps its own net: a structurally broken template, one that renders a
URL, or one that still overflows falls back to the built-in copy and posts anyway — a template can
change how a post reads, never make it fold, cost $0.20 by accident, or go silent. The drift
guard is the interesting test: `renderTemplate` blanks unknown keys silently, so vocabulary drift
is asserted per-token against rich inputs rather than by eyeballing whole renders.

The history panel gained a day × UTC-hour × kind heat grid (posted only — skipped and failed are
gate and failure stories, and mixing them in just blurs the picture), and the budget figure in
its header now shows the effective value instead of parroting `.env`.

One regression class got retired on the way. The route's params merge was a hand-copied
key-by-key whitelist, and adding the spend-cap keys missed one — the same disease as the `bus[]`
projection dropping fields, caught this time by the new route test. The merge is now a generic
`Object.entries` loop over the zod-validated body; a whitelist that has to be maintained by hand
in step with a schema has no reason to exist.

### 2026-08-21 — A position that had already been cashed out

`cba1193` `1e2907f` `531d151`

A user compared one wallet's exposure against Polymarket's own page and found the two disagreed.
Reconciling them turned up three separate defects, only one of which was the one being reported.

The real one: the market card claimed a wallet was holding **$1,829,963** in a Dota 2 market it had
completely exited. `exposureUsd` is `(buyShares − sellShares) × avgBuyPrice`, and its only inputs
are buys and sells. But Polymarket settles by **redemption**, and a redemption is a distinct
`REDEEM` event on `/activity` that never appears in the trade feed at all. The wallet had bought
3,339,219 shares, sold 139,219, then redeemed the remaining 3,200,000 in a single event at 13:58.
Net shares therefore froze at the pre-settlement level and stayed there permanently. No amount of
trade data can express "this is gone" — the fact lives in a feed the calculation never reads. The
losing side of the same market was wrong in the mirror image: shares carried at cost basis against
a settlement price of zero.

The fix costs nothing upstream, because the answer was already in hand: `buildMarketCard` fetches
gamma metadata, which carries `closed` and `outcomePrices`. A settled market now zeroes exposure.
The gate reuses the discipline settlement already follows elsewhere — closed **and** not under UMA
dispute, since redemption is blocked during a dispute and the position may genuinely still be
there.

What made this more than a one-line change is that `exposureUsd` has five consumers. The line drawn
here is between two things the interface had been conflating: **exposure** means _still held_ and
becomes false at settlement, while **net bought** means _deployed during the window_ and stays true
forever. So net shares and average buy price survive settlement untouched, the disagreement banner
and split-buy table were renamed rather than zeroed, and the detectors feeding the alert path were
left alone — they need their own risk assessment, not a drive-by edit.

Rendering the page is what caught the rest. Unit tests were green and the type-checker was happy
while the most prominent element on the card still printed the phantom figure, directly above a
table announcing that exposure had been zeroed. Zeroing one consumer of a shared primitive leaves
every other consumer lying. Two second-order breaks came from the same place: the Telegram card
weighted its average entry price by exposure, which collapses to a fabricated "0¢" once exposure is
zero, and the outcome subtotal was summing the eight displayed wallets rather than all of them.

The second defect explains what was actually reported. Holdings were cached for ten minutes,
bundled into the same entry as the wallet profile. That was backwards on both axes: the profile is
a multi-page 2000-trade pull while holdings are a single request, and holdings are the one number on
that page that moves tick by tick. The wallet in question went from 231,026 shares to 416,835 in
seventeen minutes — the two figures the user saw. Holdings now hold their own 60-second TTL,
matching `/api/positions`, so the dossier and the market card can no longer disagree about the same
wallet. Extracting the cache also fixed an inverted eviction: `Map.set` on an existing key keeps its
original slot, so the most frequently refreshed address was the first one evicted.

The third is unfixed and stated here rather than quietly carried: the trade window is collected with
a USD floor and `takerOnly=true`, so exposure is a filtered approximation by construction — measured
at 3.7% below the true position for this wallet. That is defensible for a whale monitor, but the
column is labelled "exposure" with no indication that it is a filtered one.

### 2026-08-21 — One function was answering two different questions

Renaming `busTypeAllowed` would have been the obvious follow-up to moving the market card out of the
signal namespace. It would also have been the wrong fix, because the name was not the problem.

That one function answered two questions that happen to share an implementation: what may this API
key access, and what does this webhook endpoint push. A list-contains check serves both, so both had
used it for months. But the domains had already diverged. A key can be granted the market card,
which is a capability with no events to push; an endpoint cannot push it, because there is nothing
to push. That divergence is exactly what made adding `market` feel awkward, and exactly why the
grantable-scope list in `/manage` had to be split into two hand-maintained copies.

Splitting it into `keyAllows` and `endpointPushes` is not cosmetic. With one function, "check
whether `market` is a pushable type" is a sentence you can write. With two, it stops looking right
at the call site.

The duplicated list in `/manage` had already drifted once, in the way duplicated lists always do:
`market` existed in the API and was missing from the key-issuing UI, so the scope was real and
ungrantable. Both sides now read one zero-dependency definition — the client component could not
import the server module because it pulls in node's crypto, but the correct response to that
constraint was to extract the data, not to copy it. A guard test pins the two domains apart and
their difference against the webhook layer's own list.

The database column keeps the name `bus_types`, which has been inaccurate since the day `strategy`
was first stored in it. Renaming a column requires a migration, and the column is visible only to
maintainers; it was the concept that was lying, not the storage.

Commits: this batch.

### 2026-08-21 — The market card was never a signal

The endpoint shipped at `/api/signals/market/{cid}`, which put it inside a namespace whose defining
property it violates. Everything under `/api/signals` reads only our own database; the market card
reaches upstream on demand. That contradiction had already forced three separate patches, and it
took someone else reading the result to notice they were three symptoms of one mistake.

The subscriber doc had to carve an exception into the reliability promise — "zero upstream calls,
except for this one endpoint." A member that breaks the namespace's defining property is not an
exception; it is filed in the wrong place. The grantable-scope list had to be split in two, because
a card does not fit inside "event types you can subscribe to push for." And the `/manage` taxonomy
table, which states the classification model in three rows, had nothing to say about it at all.

The card is a third kind. It has no event id, cannot be pushed, and is not a fold of any event. You
name a market and we compute an answer. It now lives at **`/api/market-card/{cid}`**, the doc states
reliability per category rather than as one promise with a hole in it, and the `/manage` overview
grew a fourth row so the operator can see the whole surface at once.

The original choice was made because authentication could be reused from the signal feed. That was a
convenience, not a taxonomy — and the difference between those two is the whole lesson here.

Commits: this batch.

### 2026-08-21 — Making the market card survivable in production

Four pieces of follow-up, none of them new capability. All of them are what the endpoint needed to
be operable by someone who is not the person who wrote it.

A **billing defect surfaced during the first live smoke test**. The token bucket is meant to
approximate upstream requests, but a cold start and a warm refresh both cost exactly one token —
while a cold start pages one to thirteen times and a warm refresh pages exactly once. On a freshly
restarted process, where the working set is empty by definition, a hundred cold starts a minute
would have spent up to thirteen hundred upstream requests against a hundred-request ceiling. The
page count turned out to be derivable from the rows returned, so the gate now charges one to let the
request through and settles the difference once the fetch lands. The settlement ignores its own
verdict: the money is already spent, and a ledger that refuses to record it is worse than useless.

The **window is now archived to SQLite**, for exactly one reason: a restart should not force the
entire working set through a cold start at once. Two things keep it cheap. An archive does not need
to be current, only recent — reading back a five-minute-old window means the incremental refetch
starts from that window's newest trade, and five minutes of $500+ fills on a single market is
nowhere near a page, so the catch-up is still one request. That in turn allows throttling writes to
once per market per five minutes, which drops write amplification by an order of magnitude against
the thirty-second refresh cycle. And an archive older than the window span is discarded on read
rather than trusted, because by then the entire window has rolled out from under it. Pruning runs in
the engine's own loop: the archive table is not bounded by the in-memory LRU, so it grows with every
market ever queried, and cleanup is an operations cost that should not land on whichever user
request happens to trigger it.

The **four tuning parameters moved from constants into the config table** — budget, freshness
window, staleness ceiling, working-set cap. Not environment variables, deliberately: these are
numbers you can only choose after watching real traffic, and if changing one requires a redeploy
then nobody changes it, and a knob nobody turns is not a knob. They clamp, and they enforce one
cross-field invariant — the staleness ceiling must exceed the freshness window. That is not
aesthetics. A window only triggers a refetch once it reaches the freshness limit, at which point its
age already equals that limit; a ceiling below it would send every single degradation straight to a
429, and the entire "serve an older card, labelled" path would be dead code that never once ran.

**Per-wallet scores are bucketed on the subscriber endpoint** into high/mid/low. The design document
had filed this under secrecy, and that reasoning was wrong: the raw score has been public on the
unkeyed dashboard route all along, so masking only the keyed one is theatre. The real problem is
contract stability. A raw score is the output of an internal model that drifts as the model
improves, and publishing it promises subscribers that a continuous value's meaning will never
change — which turns every model adjustment into a silent breaking change. A band survives model
changes; only moving the band boundaries breaks anything, and that is a rare, deliberate,
announceable act. Win rate stays raw, because it is a measurement rather than a model output.

The `/manage` panel shows five counters, the working set, the archive size, and — the one that
matters — the budget actually in force right now. The configured number is only a ceiling; engine
health decides what is really allowed. Showing only the configured value would leave an operator
staring at a rising refusal count with no way to see why.

One gap closed on the way through: the `market` scope existed in the API but appeared nowhere in the
key-issuing UI, which meant nobody could actually grant it. Adding it revealed that the scope list
was shared with the webhook push-type list, where a market card — having no events to push — has no
business appearing. The two are now separate lists.

Commits: this batch.

### 2026-08-21 — A market card you can call while you trade

Subscribers wanted the thing a trader actually needs in the seconds before placing an order: who is
buying this market right now, how strongly, at what cost, whether the smart money disagrees, and
what we ourselves have called here before and how those calls turned out. The 🎯 card behind the
dashboard and the Telegram bot already computed all of it. It just had no keyed way out.

The obvious safe design was to let the engine compose a card when a signal fires and serve it from
the database — zero upstream, the same discipline every other endpoint here follows. It was
rejected, correctly. A snapshot answers "what did this market look like when the signal formed",
which is an evidence question. Deciding whether to enter is a _now_ question, and a forty-minute-old
order book cannot answer it.

That meant confronting concurrency honestly, and three things fell out.

The existing rate limiter was **guarding the wrong dimension**. It caps requests per minute, but
upstream cost tracks the number of _distinct markets_ — concurrent callers on one market already
collapse into a single fetch, so the expensive case is three hundred people each opening a different
market. A limiter counting requests stops the abuse that was free anyway and waves through the abuse
that costs money. The budget now counts refetches.

Freshness and capacity looked like a zero-sum trade, and weren't. Refetching a 24-hour window every
thirty seconds re-pays for twenty-three hours and fifty-nine minutes that did not change. The alert
loop stopped doing that long ago — it stops paginating the moment a page touches something already
seen. Applying the same trick here (remember the newest trade seen, and `fetchMarketWindow` halts on
page zero) turns a warm refresh into exactly one request, against one to thirteen for a cold start.
Same budget, eight times the capacity, at a fresher setting rather than a staler one.

And "within what the server can take" did not have to be a number someone guessed. The heartbeat
table already records every loop's age against its own staleness threshold. The budget now reads the
worst loop — not the average, since one loop gasping is enough — cuts to a quarter past sixty
percent drift, and drops to zero the moment any loop goes stale. Continuing to spend upstream while
the engine is falling behind deepens the failure, because the likely cause of it falling behind is
upstream contention in the first place.

Where the budget runs out, a card is rebuilt from the stale window and labelled with its age, up to
a ninety-second ceiling; past that the endpoint returns 429 with a `Retry-After` rather than a card.
This is deliberate and it is not politeness. A card reporting "three smart wallets just bought YES"
when two of them have since sold is not stale, it is wrong, and wrong in the direction that costs
the reader money. Handing over `staleSec` and trusting the client to judge does not work — clients
render rather than show a blank.

The web and bot route now share the same working set and the same bucket. The upstream budget is one
budget; splitting it in two only halves the same ceiling, and the hot markets a human browses are
the hot markets a subscriber queries, so sharing warms both. That route's own sixty-second cache is
gone, because two cache layers make "how old is this card" a question with two answers.

The subscriber-facing doc gained the caveat that matters most: every other endpoint here reads only
our own database, and this one does not. Polymarket's public API is unversioned and has changed
under us before — `/activity`'s limit silently dropped from 1000 to 500 and took a page down with
it. Anyone wiring this into a critical path needs to know that, and needs a fallback.

Commits: this batch.

### 2026-08-21 — the cost basis a `consensus` event never had

Two batches in a row closed the gap between `bus[]` and `active[]` one field at a time, and both
times the field that got left behind was the one a follower actually acts on. This time it was
`avgPrice`.

The read side recognised exactly one key, `payload.price`, which only a `large` event writes. A
`consensus` event's projected payload had never carried a price of any kind — so every consensus
row on the bus reported `avgPrice: null`, forever, by construction. Nothing was lost in transit:
`ConsensusGroup` has always computed a group-level `avgBuyPrice`, the source alert flattens the
whole group into its payload, and `active[]`'s `foldConsensus` has been reading that exact field
the entire time. The projection's whitelist skipped it, the same way it had skipped `wallets`.

The stakes are higher than a missing number. `avgPrice` is documented as the denominator of the
chase gate — current price minus cost basis, don't follow past 10¢ — and `consensus` is the signal
that gate exists for. A consumer holding a consensus event could see who bought and how much, but
not what they paid, which is the one input the gate needs.

The fix is the same shape as last time: the projection now carries the source's `avgBuyPrice`, and
the read side falls back to it when `price` is absent. Order matters — `price` stays first, because
a single fill's actual execution price is a stronger fact than an aggregate, and a future type
carrying both should not silently switch to the derived one.

Consumers should not compute this themselves, and the docs now say so outright. The group figure is
**USD-weighted by shares** (`totalNetUsd / Σ(netUsd / avgBuyPrice)`), not the arithmetic mean of the
per-wallet averages that `wallets[]` now makes so easy to reach for. On a representative group the
two differ by close to a cent against a 10¢ red line — a 7% divergence in the gate, arrived at
silently. A test pins the difference so the distinction can't quietly erode.

Events booked before this change still read `null`. Projection is a one-shot snapshot; no amount of
cleverness on the read side reconstructs a field the payload never held, and returning `0` would
report a sub-penny cost basis rather than an unknown one. The 48h window clears them within a day.

Commits: `0edf02f`, plus the wrap-up commit.

### 2026-08-21 — `bus[]` finally says who bought

The parity pass two days earlier aligned identity, direction and money, and stopped one field short
of the interesting one. `active[]` has carried `wallets` — who bought, how much each, at what cost —
since long before the bus existed; `bus[]` offered a single `walletCount` integer, so a consumer who
wanted the names had to go ask somewhere else. The data was never missing: a `large` event has
carried `payload.wallet` since the bus shipped, and a `consensus` alert's payload is the whole
`ConsensusGroup` flattened, wallet list included. The projection's field whitelist simply never
picked it up.

`wallets` now sits at the top level with the same three keys `active[]` uses. A `large` event
synthesises the single element its `walletCount: 1` already implied, so the number and the list
can't disagree. A `consensus` event carries every participant in the source's net-buy-descending
order, since the order is itself information. `discovery` reports `null`: a wallet entering the pool
has no position, no net buy and no cost basis, and inventing a two-null entry to keep the shape
uniform would be inventing meaning — the address stays in `payload.address`, as before. `null`
rather than `[]` throughout, because an empty array claims zero wallets where the truth is that we
don't know; consensus events booked before this change read `null` and the 48h window flushes them
within a day.

One thing got tightened on the way in. The obvious projection is to copy the source list verbatim,
and the first cut did — which would have shipped `score`, `winRate`, `buyCount` and `qualifiedTs` to
subscribers as a side effect, and would have shipped every future field of an internal type the same
way. The projection layer whitelists fields precisely so that internal changes don't silently become
API changes; that whitelist is what dropped `wallets` in the first place, and adding the field is no
reason to remove the lock. Three keys go in, pinned by a test.

The webhook needed no work: `BusEventV1` embeds the same zod schema and passes the row through, so
the field appeared on both routes at once — the payoff from collapsing three hand-copied field lists
into one definition in the previous batch.

Commits: `73c3abd`, plus the wrap-up commit.

### 2026-08-19 — `bus[]` reaches parity with `active[]`

`bus[]` used to be six top-level fields plus a `payload: Record<string, unknown>` whose shape
changed with `sourceType`. The same question — how much money is this — was `usd` on a `large`
event and `totalNetUsd` on a `consensus` one, so every consumer had to branch on the type before it
knew which key to read. Category and subcategory were absent entirely, which made filtering bus
events by track impossible even though `active[]` had carried both for months.

The normalised fields now sit at the top level under the same names `active[]` uses: market
identity (`slug`, `eventSlug`, `category`, `subcategory`), direction (`outcome`, `outcomeIndex`,
`asset`) and money (`netUsd`, `avgPrice`, `walletCount` — 1 for a `large` fill, because one fill is
one wallet and consumers shouldn't special-case it). One parser now reads both feeds. `payload` is
untouched, so anything already reading `payload.usd` keeps working; `outcomeIndex` and `asset` are
new to the projected payload and read `null` on events booked before this change, which the 48h
window flushes within a day. Category comes from the same `categoriesFor` lookup `active[]` uses —
lifted out of `signalFeed` into `lib/eventCategory.ts`, because two implementations of the same
lookup means one event can be classified two ways and nobody finds out.

"Push and pull are the same fact by two routes" had been a comment above two hand-copied field
lists — `BusSignalRow` as an interface, `BusEventV1Schema` as a zod object, and `buildBusEvent`
enumerating the fields a third time. Adding a field meant editing three places and silently
diverging if you missed one. The zod schema is now the single definition, the type derives from it,
the webhook embeds it, and a regression test computes the expected field set from real data rather
than hardcoding a list.

Commits: `c088be2`, plus the wrap-up commit.

### 2026-08-19 — /manage: what it says is what's true now, and the switches are within reach

Three defects, each found by running the page rather than reading it.

The routing matrix was reading a config that had been retired. Its "bus[]/总线 on/off" columns came
from the legacy `config.bus_signal_settings`, but the source of truth since the taxonomy rework is
`bus_defs` — and the new UI's `defAction` create/update/delete paths never write back to the legacy
key. Enabling a definition through the UI left the matrix reading `false` forever. Confirmed live:
`busDefs.large.enabled` went true while the legacy blob still said false. The predicate now reads
`bus_defs` with the exact expression `EventsSection` uses, and the legacy key has no reader left in
the frontend.

The token gate had two verdicts. `authGate` says only the server decides, but `EventsSection`,
`TgTargetsSection` and `XAccountsSection` each tested a local `!token` string — so on a deployment
with no `ADMIN_TOKEN` (local development included) the header read 已验证 while those three blocks
read 填入管理令牌后加载 and issued no request at all. The replacement predicate has no `token`
parameter; a block cannot consult the token because it isn't given one. Its ready branch carries the
data, which also retired a row of `data!` assertions.

Telegram's last error was cut at 60 characters, which landed inside the prefix: the real failure
read `…downgrade: telegram sendMessage failed permanently (status 401): {"ok":false,…}` and the
operator saw it end at `telegr`. Now 160 characters inline with the full text in the title.

Layout followed. The two concept tables fold away by default — showing a live status line while
collapsed, since folding a dashboard is not the same as folding a lesson — the routing matrix stays
open but can be collapsed, and the verified token field collapses into a chip in the header. First
actionable control: 1082 → 762px on 🧭 信号, 1164 → 908px on 🚚 下游管线 (696px with the matrix
collapsed), against a 900px viewport. `KeysSection` at 795 lines, up against the 800-line ceiling in
CLAUDE.md, split into 375 + 480 with endpoint registration and operations moving out; the data is
still fetched once by the parent, since two components fetching separately would double the request
count against a 30/min per-IP limit.

Commits: `9600b64`.

### 2026-08-19 — Webhook endpoints: test before you trust, restore without relapse

A burnt-out webhook endpoint used to be a dead end. The row showed `已停用 10(transient)` and the
only control was a `停用` button it had already outlived — restoring meant registering a second
endpoint, and the operator had no way to tell whether the subscriber's server was fixed except to
register one and watch. The row now carries the same three controls the TG targets table has had
all along: 测试 / 停用↔恢复 / 删除.

**Test** posts a real `SignalEventV1` through the real delivery path — same `buildDeliveryHeaders`,
same HMAC — because a probe that takes a side road can pass while live delivery keeps failing. The
payload is shaped like a signal and empty like nothing: `id` and `strategy.id` are `0` (real ids
autoincrement from 1), every price, size and wallet count is `null`, `notice` says outright that
this is not a signal and must not be followed, and an extra `X-Signal-Test: 1` header gives
subscribers a second way to drop it. Shaping it as a valid `SignalEventV1` is deliberate: a minimal
`{event:"ping"}` would fail the subscriber's own schema check, return 4xx, and report a healthy
channel as broken. The probe is read-only — it never touches `consecutive_failures` or `active`,
so a manual test cannot nudge an endpoint toward the breaker.

**Restore** clears `consecutive_failures` and `last_error` along with setting `active = 1`. The
breaker fires on `>= WEBHOOK_DISABLE_AFTER`, not `==`, so the counter parks on the threshold: flip
only the flag and the next single failure reads as 11 and trips it again — the button would have
done nothing. Endpoints hanging off a revoked or non-realtime key are refused server-side, not
merely greyed out in the UI, because the delivery query filters them anyway and a restored one
would sit there reading 活跃 while delivering nothing.

**Delete** is a hard delete, secret and all, behind a confirm that says so; 停用 stays for the
reversible case. All of it rides the existing `POST /api/admin/webhooks` with an **optional**
`action` field — omitting it still means register, so the contract published in `docs/signals-api.md`
and any operator `curl` script keeps working.

One diagnosis fix fell out of testing it live. undici packs every network failure into
`TypeError: fetch failed` with the real reason in `cause` — and for the most common case, a closed
port, that cause is an `AggregateError` whose own `message` is empty and whose sub-errors carry the
`ECONNREFUSED ::1:PORT / 127.0.0.1:PORT` text. Reading `cause.message` alone yielded an empty
string, leaving the operator with a bare "fetch failed"; the failure detail now falls through
`cause.message` → sub-errors → `cause.code`.

Commits: `9ee7419`, plus the wrap-up commit.

### 2026-08-19 — X post copy v2: posts measured by X's own ruler, filled to the fold

All five X templates were rewritten against the 280 _weighted_-character fold. Length is now
measured by `weightedLength` (twitter-text v3 weighting: emoji, `└` and `…` count 2) instead of
code points, which under-measured every post by 3–5 — exactly the margin that decides whether a
maxed-out post collapses behind "Show more". Overflow degrades through an explicit `fitPost`
variant ladder: optional lines (promise, evidence row, receipts) are dropped first, and the market
title — the reader's only way to judge relevance — is truncated only as a last resort, inverting
the old truncate-the-title-first behaviour.

The copy moved from category labels to assertions. Whale posts open with a position
(`🐳 WHALE: $200K says NO @ 80¢`; SELL says `sells` — selling is not a directional call), and a
trade bigger than the market's entire 24h volume says so in the headline. Consensus posts carry
per-wallet receipts (`🏆 $12.5K @ 64¢ · 74% win rate`) straight from the alert payload. Pregame
posts tell one of three stories — X-to-1 (floored, never rounded up), every-signal, or SPLIT —
with both sides' money. Settlement posts lift the arithmetic into the headline
(`✅ CALLED IT · 40¢ → $1.00 (+150%)`), and losses — only losses — carry "We post every result,
wins and losses." Two recoveries shipped alongside: `type='smart'` whales regained their 🏆
identity plus a locally-queried Track record line (the broadcast loop had been collapsing smart
and large into identical posts), and crypto entity tags became cashtags (`$BTC`), the stream
traders actually monitor. A settlement promise line prints only behind a double gate — settled
loop on × settlement within 144h — so the account never promises a follow-up it cannot deliver.

Commits: `7849dc9`, `2d9ca62`, `221da64`, `cf92be1`, `1c72a3c`, `756b007`, `d2ea1fb`, `0b1497b`,
`bd1c1db`, `403abea`, `ff6cca2`, plus the wrap-up commit; design and plan under
`docs/plans/2026-08-19-x-post-copy-density*`

### 2026-08-18 — Access boundaries: token-gated operator page, public status page

`/manage` now renders nothing but a token field until `GET /api/admin/signals` returns 200. The
server-side `ADMIN_TOKEN` gate was always in place, but the tab labels and KPI skeletons were
themselves intelligence: which loops run, how many delivery channels exist, how many API keys, how
far the digest chain goes. Engine health moved out to `/status`, a token-free public page reading
the already-public `/api/health`, and was then pulled back out of the top nav — a permanently green
ops light does not belong on a trader's main path, so the entry point is `/manage`. `/api/alert-config`
GET moved behind the same token: thresholds are a rule set that can be evaded, not a record that can
be verified, and the verifiable part lives at `/record`.

Commits: `bff2709`, `c2d9bfc`, `492cdd7`, `11d0580`

### 2026-08-18 — Edge audit script and clustered confidence intervals

`scripts/edge-audit.ts` scores alert conditions against the settled history the validation loop had
already accumulated. It applies three corrections, and the same data changes sign depending on which
are applied: price calibration (`edge = P(won) − implied`; without it you are ranking who bought the
safer ticket — old wallets averaged 0.708, new wallets 0.577), fees from `lib/fees`, and
cluster-robust standard errors, with Bonferroni over 60 groups.

The most useful output is the representativeness header, and it is negative: the local database holds
10 trading days, 95% of alerts inside 6 of them, 78% from one batch of events, and a 43-day gap. No
edge conclusion drawn from it extrapolates, and the script says so before printing any table.

Commits: `688cd5d`, `58c6b16`

### 2026-08-17 → 2026-08-18 — Subscriber API documentation and contract calibration

`docs/api-access.md` is the subscriber-facing contract: every endpoint, every field with its unit and
type, and what a webhook receiver must implement. `/api-docs` renders that same file at runtime
through a zero-dependency CJK-aware markdown renderer rather than duplicating it into JSX, so page
and document cannot drift. A follow-up pass corrected three places where the document would have made
an integrator compute the wrong number. Fixed in the same batch: `/api/signals` advertised a
"structurally complete empty feed" on failure but omitted `heavyMinUsd` and `staleLoops`, so the
promise was false exactly when it mattered.

`docs/signals-api.md` remains the internal contract (design tradeoffs, revision history, and the rule
that app clients must not connect to this service directly). When the two disagree, `api-access.md`
wins and the other is corrected.

Commits: `b76b1c2`, `d50a24e`, `c69bc3f`, `2ab963e`

### 2026-08-17 → 2026-08-18 — Unified signal bus and manageable delivery targets

"Pushable signal" previously meant strategy-tier signals only; every other type had its own ad-hoc
path or none. Batch A projects site-wide signal types into `bus_signals` from the source tables —
projection, not recomputation, and a disabled type is never written rather than written and filtered.
API keys now carry a subscription scope chosen at issue time and enforced server-side, with the scope
included in the cache key so a restricted key cannot be handed a full-scope cached payload. Telegram
delivery targets became database rows an operator can add, pause and delay per signal type, replacing
a single bot+channel pair in `.env` (the env pair remains the fallback when the table is empty, so
upgrading does not stop delivery).

Commits: `d54ba36`, `814bcf7`, `8994711`, `dc3e6f0`

### 2026-08-16 → 2026-08-18 — 𝕏 auto-broadcast account

An English-language X account as an acquisition channel, built as a pure consumer of the `alerts`
table: an independent 60s loop claims a row then posts, so the Telegram path is untouched and X
failures are physically isolated from it. Four content types (whale trade, consensus, pre-game
aggregate, weekly report card rendered through `ImageResponse`), with a local fail-closed budget
ledger — $15/month, both claimed and posted rows count against it, per-kind daily caps — because a
post with a link costs $0.20 against $0.015 without one, which is also why every template except the
weekly one is forbidden from containing a URL. Three-legged OAuth replaced the single `.env` token
pair: accounts are authorized in `/manage`, credentials re-resolve every loop, so switching accounts
takes effect in ≤60s with no restart. Settled recaps self-reply to the original signal post with the
result, win or lose (off by default).

Fixed: category hashtags never worked (see the corrections table). Also fixed: `next dev --webpack`,
documented as the fallback for running from a git worktree, had been broken since the X code landed —
`twitter-api-v2` pulls in `https` and `zlib`, and the webpack externals list was hand-maintained with
three entries; it now enumerates all Node builtins, which removes the whole failure class.

Commits: `2f3c28e`, `1337db4`, `f44fbe2`, `acef223`, `5a43879`, `905b2cc`, `e984119`, `c75ee81`,
`524d682`, `8485313`

### 2026-08-17 — Bilingual UI (Chinese / English, manual switch)

Client-side language context plus a cookie, chosen over per-language routes so the just-built SEO
layer did not need rerouting. Chinese source strings are the dictionary keys: `zh` returns the key
verbatim, `en` looks it up, and a missing translation falls back to Chinese rather than rendering a
key. The dictionary is sharded per page so translation could proceed in parallel, with two quality
gates in the test suite (coverage, duplicate-key conflicts). First visit with no cookie picks a
language from `Accept-Language`.

Commits: `6611f35`, `c963a44`, `1c837c0`, `9602c7e`

### 2026-08-17 — Programmatic SEO and GEO (`llms.txt`)

Wallet and market pages rendered entirely on the client, so crawlers saw a loading placeholder. A
server-rendered SEO layer now emits metadata, JSON-LD, and a short factual snapshot for both, joined
by `robots.ts`, `sitemap.ts`, English metadata and `/llms.txt`. The architectural constraint, enforced
in `lib/seo.ts`: this layer reads local SQLite only and must never trigger an upstream request —
crawler traffic cannot be allowed to spend the engine's Polymarket API budget. Pages with no local
data are `noindex` rather than thin.

Commits: `f44247f`, `62169ff`

### 2026-08-17 — Navigation information architecture and operator page tabs

The top nav went from a flat list to two direct links around three grouped dropdowns, ordered by the
product's own argument: market facts → the actors we identify → our own output → after-the-fact
accounting. Alert-condition editing moved off `/alerts` into `/manage`, which was itself split into
functional tabs. A perceived slowness when switching pages turned out to be disabled nav prefetching;
restoring it plus route skeletons and client-side route caching fixed it.

Commits: `ebc5deb`, `5c5767c`, `095ab84`, `b39f7e3`

### 2026-08-16 — Counterfactual exit analysis

Answers "what if these strategies took profit, cut losses, or timed out" by replaying the immutable
price path of already-settled positions against a nine-rule grid, offline. It rides the existing
10-minute backfill carrier with a capped number of upstream calls per round, stores conclusions
rather than paths, and covers every tier's full history at once with no standing load. The design
document opens with a rejection record: a live-exit strategy tier was implemented the same day and
rolled back in full after review.

Commits: `0f7dacf`, `516ae98`

### 2026-08-15 — `/manage` operator console

An operator console with no navigation entry: alert rules, engine health, API key issuance, and
per-type push switches. Later passes added a status strip, delivery backlog counters, auto-refresh,
and confirmation on destructive actions; the presentation layer was then rewritten against the v3
design system with no logic change.

Commits: `ff04efb`, `b125ce5`, `c966567`

### 2026-08-13 → 2026-08-15 — External signal system (ledger, dual channel, multi-tenant, webhook)

Four batches turned strategy buy triggers into durable, immutable signal facts that fan out through a
delivery bus. `strategy_signals` is an append-only ledger wired into the open/settle path;
`runDeliveryCycle` became the seventh worker loop, idempotent on `(signal_id, event, channel)`;
Telegram gained a paid realtime channel and a public delayed one, where the only difference is delay
and no fields are stripped; `api_keys` adds lightweight multi-tenancy (sha256 storage, realtime or
delayed tier) without building a user system; webhooks are HMAC-SHA256 signed with a circuit breaker
after repeated failures. A daily digest chains sha256 over the day's published signals into the public
channel as a timestamp, and `/record` publishes only signals that were actually broadcast —
deliberately not the full paper history, because the two are different claims.

Commits: `90f5cbd`, `2467e89`, `61b2256`, `0d126b8`, `076a2d6`

### 2026-08-13 — Reverse control strategies (mirrors of the negative-EV tiers)

Live data showed several tiers with low hit rates and deeply negative ROI, which left one question
untested: was the signal worthless, or was the direction backwards? Six negative-EV tiers each got a
mirror that takes the same signal and buys the opposite outcome. The mechanism is one generic
transform rather than six special cases: `MarketMeta` gained `clobTokenIds` (META_V 2→3) to locate
the opposite token of a binary market, and the pure `reverseCandidate` flips a candidate fail-closed
with a stated reason before it re-enters the existing guard chain, so nothing downstream branches on
it. Seed v4 only inserts the 6 new rows, bringing the total to 19; existing tiers are byte-for-byte
untouched, because a tier's recorded history is only meaningful against the parameters that produced
it.

Commits: `72ec34e`, `ea47844`, `d472acb`, `9b1fd83`, `91954cc`

### 2026-08-13 — Track × strategy edge matrix, defect diagnosis, chart interaction

A track × strategy edge matrix aggregated across tiers, intended as the selection pool for designing
new tiers, plus segment-level defect diagnosis on three dimensions (track, holding duration, odds
band) with counterfactual removal, to locate where a given tier actually loses money. Same batch on
the presentation side: the strategy page's three data regions collapsed into sub-tabs, the
deep-analysis comparison table became a bubble quadrant (region shading, adaptive domains, label
collision avoidance), every chart gained a selected-point readout, and the equity curve moved to a
13-hue palette because a dozen similarly-colored lines were unreadable.

Commits: `4930ac0`, `bc95124`, `5b3249d`, `f4ecd80`, `02bc196`, `4603f46`

### 2026-08-13 — Event subcategory (sports split by league)

Once deep analysis shipped, a single "Sports" bucket mixing NBA, NFL, soccer and tennis had no
explanatory power. Gamma's `tags` array already carried the second level; the original implementation
read the first tag and discarded the rest, and tag order alone is not reliable. A whitelist × tag-order
derivation now produces `{category, subcategory}` with lazy backfill into the cache, every market
surface shows the finer label, and the public feed gained `subcategory`. First-level semantics are
unchanged everywhere, so no existing statistic shifted.

Commits: `6704c76`, `3e365fd`, `77fa1fd`, `665e0ae`

### 2026-08-13 — Strategy deep-analysis panel (six dimensions)

Six views over all historical paper bets, aimed at three questions the existing tabs could not answer:
where the money came from, whether the wins are skill or luck, and whether any edge is decaying.
Odds-band calibration edge, P&L scatter, weekly bars, first-half vs. second-half decay, losing-streak
concentration, and holding duration by track. Reachable both as a tab inside a tier's detail modal and
as an all-tier aggregate.

Commits: `74275a2`, `01eda0c`

### 2026-08-12 → 2026-08-13 — Follow page redesign and rename to "Strategy Center"

With 12 tiers, "12 flat cards × 14 metrics each" had become counterproductive. Cards were cut to a
few numbers plus a mini equity curve, detail moved into a modal (later tabbed: overview / deep
analysis / cost breakdown / account simulation / action history / positions), the large charts became
interactive, and a card/list toggle was added with list as the default. The product was renamed from
"paper follow" to "Strategy Center", with "real data · simulated strategy" stated on the first screen
so the rename could not be read as a promotion to something live.

Commits: `f347727`, `6dd6d90`, `213b63d`, `b23dcab`, `5311a9c`, `a06eab0`

### 2026-08-11 → 2026-08-12 — Strategy tiers: 2 → 13, and the detector registry

The two original strategies differed only in a consensus threshold, using about one and a half layers
of the available strategy space. This batch extracted a `FollowCandidate` contract and a detector
registry: six detectors (`consensus`, `heavy`, `lopsided`, `resolved`, `lone_wolf`, `early_winner`),
all pure functions, so adding a signal source is one function plus one registry line and no change to
the open/settle code. Seed v2 added 10 tiers at once without touching the existing two; a 13th
("contrarian minority side") followed as the control for the lopsided tier.

Fixed during the batch: the "disagreement resolved" criterion used `netShares × avgBuyPrice`, which is
blind to capitulation (a zero-buy full exit contributes exactly 0) and sign-flipped on profitable
exits (buy 100 @ 0.5, sell 150 @ 0.9 scored −25). It now uses realized cash flow.

Commits: `37a4c72`, `db70ef4`, `3598c24`, `f594a59`, `af79a1c`, `c77838c`

### 2026-08-04 — Record-correctness quartet

A review of the published performance numbers found four systematic biases, and all four flattered
the result. The SELL-side implied baseline had the wrong sign; consensus upgrade rows double-counted;
protocol fees were never booked; settlement was pinned on prices a UMA dispute could overturn. All
four are in the corrections table. Supporting work: gamma fee-schedule and UMA dispute-status
collection with zero additional upstream calls, and P&L split into three explicit tiers (paper / after
chase cost / after fees) that may only be subtracted from one another within the same tier.

Commits: `80d2d34`, `bb4fe4f`, `0e52e33`, `bbc2b61`, `fd6c3f4`, `ebfb275`, `3fb9377`

### 2026-07-31 — Execution modelling and account simulation

The follow page gained a position tab switch, per-strategy filtering, a fund-style profile, an account
simulation modal (suggested bankroll = peak exposure × 1.25), a dated equity curve, and an
action-history timeline. Then a user pointed out that the column labelled "slippage" was not execution
slippage at all — it was the cost of chasing the smart-money entry price — and that the paper entry
price is not even a fillable price, but a ~10-minute-granularity trade snapshot from CLOB price
history. The column was renamed "chase cost" and the paper caveat disclosed site-wide; execution was
then modelled for real by taking a CLOB `/book` snapshot at open and simulating an aggressive fill.
That work also pinned down a counter-intuitive upstream fact now encoded in `lib/orderBook.ts`:
`/book` levels are sorted outside-in, so the best ask is at the **end** of the array.

Commits: `d43660d`, `b4f5252`, `62102c9`, `2c7e7b6`, `7be0ff1`

### 2026-07-29 — Read-only signal feed (S1–S3)

The first read-only feed for an external consumer. S1 added caching and rate limiting to the expensive
routes as a precondition for exposure, S2 folded the alert stream into consumable cards in
`lib/signalFeed`, S3 shipped `GET /api/signals` with a written contract. The contract also fixes the
topology: app clients must not connect to this service directly — it is a single-process Next + SQLite
research service whose rate limiter is an in-process `Map`, so the consumer's backend polls once a
minute and does its own caching.

Commits: `9b37957`, `85354ef`, `c402653`

### 2026-07-28 — Ops hardening: deployment gate, daily backup, dead-man's switch

Three prerequisites before opening the deployment. Writes require `ADMIN_TOKEN` under a public
deployment, and an unset token disables remote writes rather than opening them; expensive fan-out
routes get two-layer rate limiting priced in _upstream requests_ rather than HTTP requests, because
one wallet-stats call can cost up to ~42 upstream calls (`/traded` + `user-pnl` + up to 20 pages each
of `/closed-positions` and `/positions`). SQLite takes a daily online snapshot (7 kept) so
the record stops being a single point of failure. `/api/health` plus an external ping that only fires
when all loops are fresh makes "no signals today" distinguishable from "the engine died", and makes a
silently hung loop trigger the same external alarm as a dead process.

Two measurement fixes shipped alongside: the asymmetric ε dead-band and the retired "at least X% after
removing luck" phrasing — both in the corrections table.

Commits: `b846a8e`, `a698ae9`, `6d4b991`, `e9c658e`, `d04e08b`

### 2026-07-27 — Credibility groundwork: parameter snapshots, self-carried record, resident engine

Parameter snapshots plus `config_history` make every signal attributable to the rule version that
produced it, and each push carries its own 30-day hit rate rather than a site-wide claim. The
server-resident engine became the default form, with a daily heartbeat self-check. Admission gained a
`netPnl > 0` requirement, so a 58%-win-rate, −$87k "small wins, big losses" wallet can no longer enter
the pool, plus a one-time re-audit that expelled existing members admitted under the looser rule.

One entry here was reversed the next day and is worth knowing about: `6ca04fa` rewrote the Wilson
lower bound as "at least X% after removing luck", which reads well and is wrong, and `d04e08b` retired
it (corrections table).

Commits: `007e3e7`, `f3030a7`, `13fe579`, `0714c21`, `6ca04fa`, `9e252cf`

### 2026-07-27 — Single-market signal card, bot queries, signal-density dashboard

`/market/[conditionId]` is the "ten seconds to a conclusion" exit, reachable from every market row via
a ⧉↗🎯 trio, from a paste box at `/market` that accepts a URL, slug or conditionId, and from a
Telegram DM — the bot answers with the same card built by the same `lib/marketCard` implementation, so
the two surfaces cannot drift. `cycle_metrics` records per-cycle signal density, which is the only
thing that distinguishes "the market cooled off" from "our thresholds drifted".

Commits: `4395a28`, `216417c`, `8fd9fa4`, `b8a7b4b`, `b5eb8b6`

### 2026-07-26 — Validation loop moves into the worker; adversarial review

Outcome backfill moved from on-demand (something had to open a page) to a standing worker loop, so the
hit-rate denominator is the full alert history rather than the alerts somebody happened to look at. A
19-agent, three-perspective adversarial review followed and 11 confirmed defects were fixed; three of
them were measurement-level and are in the corrections table. Also in this batch: upstream silently
lowered the `/activity` limit from 1000 to 500, which took the wallet dossier page down entirely until
pagination was reworked.

Commits: `a2b3140`, `b37e670`, `1d6eb0b`, `f7bdc01`, `06415e1`, `93e6321`

### 2026-07-08 → 2026-07-10 — Smart-money discovery channels and the admission gate

The whitelist stopped being leaderboard-only. Three discovery channels write evidence rows into
`wallet_candidates`: trade-flow emergence (echo / splitter / insider sub-signals), early winners found
by replaying settled markets for wallets that bought correctly, early and cheap, and category-leaderboard
specialists. One admission gate is the only path from candidate to whitelist — win rate ≥0.55 with ≥10
settled, or ROI ≥0.05 with ≥5, positive net P&L required in both, and ≥1000 distinct markets classified
as a market maker and rejected — and `/discovery` shows both funnel levels with the underlying evidence.

A 28-finding adversarial review then fixed a coverage collapse worth stating plainly: gamma's settlement
stream is flooded by 15-minute micro-markets at roughly 700/hour, so the default 500-row window covered
about 45 minutes and silently missed an estimated 97% of eligible settlements. The same review closed a
hole where category-leaderboard rows entered the pool without passing the gate, with a migration that
purged the rows already admitted that way.

Commits: `039fa57`, `fc3e5f3`, `6bdb2bf`, `21c772f`, `a3e94cb`, `4f5a55e`, `64608f4`

### 2026-07-08 — Follow guardrails, three-stage cost attribution, signal-ledger design

Guardrails against the two ways a paper follow flatters itself. It now only follows consensus formed
within the last 30 minutes, skips settled markets, excludes contested (disagreement) markets, and
refuses entry beyond a price-deviation guard (10¢ default, per strategy). Triggering was re-anchored on
`formationTs` with three prices recorded at open and markout backfilled later, which lets the page split
the gap between the smart-money price and ours into delay cost / formation price / markout. The same
day's system-level design document names the underlying coupling — collection, detection, execution and
presentation all live in one Node process — and stages the decomposition.

Commits: `902e5b1`, `ebad7af`, `cf4e3fd`, `6efcf2f`, `26127ec`, `c51d770`

### 2026-07-07 — Paper follow engine (`/follow`) v1

A paper-trading layer on top of read-only consensus detection: when a consensus forms, open a virtual
position at the current price, hold to settlement, aggregate into per-strategy equity curves so strategy
variants run A/B in parallel. Implemented as pure functions (single-position P&L, threshold filtering,
nearest price in window, equity / drawdown / Wilson / per-track metrics) plus an injected
`runFollowCycle` hung off the existing 5-minute consensus loop, two new tables, a read-only `/api/follow`,
and the board itself. Nothing is ever ordered.

Commits: `a014fcb`, `102dd94`, `c57312c`, `0196f4a`, `b347184`

### 2026-07-06 → 2026-07-07 — Disagreement detection, wallet UX, mobile, Docker

Smart-money disagreement joined consensus as its mutually exclusive counterpart on a single page.
Wallet surfaces gained a clickable whitelist dialog, current holdings and new-tab detail; the site lost
horizontal scrolling on mobile; `Dockerfile` and `docker-compose.yml` landed. Three accounting
corrections shipped here: consensus now excludes hedgers, because a wallet holding both outcomes used to
leak into two opposing "consensus" groups; high-frequency market makers are identified by distinct
markets traded (the measured separation was clean — directional traders ≤192, bots ≥1077) and get no win
rate; and net P&L switched off `/closed-positions` summation (corrections table).

Commits: `ba36e97`, `e54b419`, `d1b5f69`, `42af83b`, `dd5f56e`, `8d2cb4f`

### 2026-07-02 → 2026-07-03 — Reliability, noise reduction, and upstream reality

Mostly a batch about upstream behaving differently than documented. Restart no longer misses alerts (a
bounded 30-minute backfill window recovered from `MAX(seen_trades.ts)`) and two processes no longer
double-post: `seen_trades` doubles as a cross-process claim lock via `INSERT OR IGNORE`, claim-then-send,
with the claim rolled back if sending fails. Also shared retry with per-row salvage in the fetch layer,
warn-and-default config validation, default noise reduction on the alert stream, and a hardened Telegram
send chain (encoding, retries, poison-message isolation, throttling) with channel self-diagnosis.

Three upstream facts were established the hard way and are now encoded with regression tests: `/trades`
hard-caps `offset` at 3000 and returns 400 past it (dense windows used to fail outright), gamma
`/markets` omits closed markets unless asked, and `/activity` sorting cannot be trusted (all three in
the corrections table).

Commits: `e94380e`, `8a878c5`, `ccb72d1`, `5521680`, `cf13665`, `d890317`, `f302050`, `ac6e358`

### 2026-07-02 — Smart-money suite: track record, whitelist, consensus, dossier, validation

The project's second pillar landed in one day: a wallet track-record engine with badges on the scanner
and accumulation views, a leaderboard-seeded smart-money whitelist that tags live alerts, gamma market
context (impact ratio, pre-settlement rush), consensus detection with its own board and pushes, the
`/wallet/[address]` dossier, and an on-demand validation loop (follow-through plus settlement backfill)
so alerts are graded after the fact. A 14-finding adversarial review followed; the most consequential
was survivorship bias in the win rate (corrections table). A glossary page with hover tooltips for every
symbol shipped alongside, on the theory that a symbol nobody can decode is not a signal.

Commits: `3f50dc4`, `e52c2b3`, `d19b7d0`, `38e6baf`, `6ed7e2b`, `163dcb5`, `97d31a9`, `f01a679`

### 2026-06-30 — Design system v3, new-record chime, configurable port

Adopted the MM Manage v3 (light) design system across the dashboard, added an optional chime for new
records shared between the alerts page and the 24h scanner, and made the dashboard port configurable via
`PORT` with `.env` support.

Commits: `a95085f`, `3c867eb`, `4687eb3`, `0fc0f7a`

### 2026-06-24 → 2026-06-25 — 24h scanner, accumulation ranking, address age

The dashboard grew from an alert list into a research tool. The 24h large-trade scanner filters by
amount, side, odds and address age with sortable time and amount columns. The split-buy accumulation
ranking aggregates by (wallet, market, outcome) to catch positions assembled from many orders each
sitting under the single-trade alert threshold. Address age is annotated to the exact day under 30 days
and to hours and minutes under one. The embedded alert engine, configurable from the dashboard with
Telegram optional, closed the batch.

Commits: `8e84728`, `2efc9ca`, `3a61426`, `1bca73d`, `481baa0`

### 2026-06-23 → 2026-06-24 — Foundation: large-trade monitor, Telegram push, read-only dashboard

Design document and phased TDD plan first, then a minimal ESM TypeScript skeleton: env-validated config,
a SQLite layer with migrations, a Telegram client that honours `retry_after`, the large-trade client, the
alert formatter, and the pure dedup and poll-selection logic. The resident worker followed, including
silent cold-start seeding so a first run does not fire a storm of alerts for history it has just
discovered, plus process guards and start retry. The read-only Next.js dashboard closed the phase. No
Polymarket authentication anywhere — everything reads public endpoints.

Commits: `e15888c`, `cf8e2d0`, `9ae8bd4`, `4b62c89`, `d9af8e2`, `5b6113a`

## Before this changelog

Nothing precedes it: the first batch above is the first commit. But this file was written after the
fact, on 2026-08-18, by reading `git log`, and it is deliberately lossy — 341 commits compressed into
33 batches, with individual UI fixes, test additions and merge commits omitted.

For anything not here:

- `git log --date=short --pretty=format:'%h %ad %s'` for the full sequence.
- Commit bodies, which are the real record. Most fixes cite the measurement that motivated them
  (live wallet addresses, sample sizes, before/after figures) and the regression test that pins the
  behaviour down.
- `docs/plans/` — 24 design and implementation documents, one pair per major batch, including
  rejection records for approaches that were built and then removed.
- `docs/api-access.md` (subscriber-facing API contract) and `docs/signals-api.md` (internal contract
  and revision history).
