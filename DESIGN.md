# Design

This file records the decisions behind WhaleWatch's interface: what each color means, where emoji are
allowed, how a page is laid out, and which shared component to reach for. The values themselves live in
[`app/globals.css`](app/globals.css), with the reasoning for each one in its comments; the shared
components live in [`app/ui.tsx`](app/ui.tsx). When this file and the code disagree, the code wins, and
this file is the one to fix.

Written on 2026-10-30, together with the UI pass that introduced `PageHead`, `CaveatChip`,
`RefreshControl`, `LoadError`, `StateBlock` and `StatusDot`.

## Who the interface is for

The site is an operating tool, so it should be precise and restrained rather than decorative. Three
visitors shaped the rules below:

- **A phone visitor arriving from the Telegram channel.** They need to see data on the first screen
  and should not have to learn our vocabulary first.
- **A daily watcher.** They rely on muscle memory, so the refresh control and row actions sit in the same
  place on every page, and numbers line up from row to row.
- **Someone deciding whether to trust the tool.** They read the status and error messages. These must
  be true (no green "OK" without a recorded success) and in plain words.

## Visual identity

- **Etherscan style.** The page is white. Cards are white with a 1px `--ww-border` frame and a soft
  shadow (`--shadow-card`). Links are blue and tags are outlined. The only dark surface is the code panel.
- **One font.** The font is the platform's UI font stack (`--ww-font`). Numbers use the body font at
  regular weight, with tabular figures (`.num`, `.mono`, KPI cards, tables, the topbar clock). That way
  digits line up without switching to a monospace face. JetBrains Mono appears only in code.
- **Tokens.** Use the `--ww-*` semantic colors, the `--t-*` type scale (11 / 12 / 13 / 14 / 16 / 20 / 24
  / 34px), the `--s-*` spacing scale (4px steps), the `--r-*` radii and the `--h-*` control heights. The
  `--n-*` and `--brand-*` families are a compatibility layer, so new code should use `--ww-*`.
- **A CSS gotcha.** Never write `*` directly against `/` inside a comment in `globals.css`. It closes the
  comment early, and the whole token table after it turns into invalid CSS.

## Color semantics

| Color | Means                                                                                                                                                                                                                                                                                 | Examples                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Blue  | Clickable                                                                                                                                                                                                                                                                             | links, primary buttons, the selected tab, `CaveatChip`                                  |
| Green | Buy, rising, profit, healthy                                                                                                                                                                                                                                                          | buy side, positive P&L, `StatusDot tone="ok"`                                           |
| Red   | Sell, falling, loss, error                                                                                                                                                                                                                                                            | sell side, negative P&L, `.ds-callout--error`, `LoadError`                              |
| Amber | Either a reading that needs attention or a runtime anomaly. Readings: a price gap that is too wide, suspected decay, a new wallet. Anomalies: a truncated look-back, rate-limit degradation, stale data still shown after a failed refresh, a failing push channel, a one-time secret | `.ds-tag--warn`, `.ds-callout--warn`, `LoadError tone="warn"` on `/status`              |
| Grey  | How to read the numbers                                                                                                                                                                                                                                                               | `.note-strip` legends ("— means undecidable, not 0"), `.ds-callout` methodology caveats |

The rule that changed on 2026-10-30 is that **a legend or a methodology caveat is grey, even when it
matters**. Before that, almost every table card ended in an amber strip. With amber everywhere, the strips
that reported something actually going wrong could no longer be told apart from the reading notes. Every
remaining `.ds-callout--warn` in `app/` (outside `/manage`) is now a runtime state or an error. The
`/glossary` entry "颜色语义" says the same thing to visitors.

## Emoji

Emoji carry meaning on this site, so they are kept where the meaning is the point, and removed where they
were only decoration. Decoration dilutes the meaning, and emoji render differently on every OS.

- **Allowed (identity and glossary symbols):**
  - strategy tier symbols (🛡️ ⚡ 🐳 …, the map in `app/follow/page.tsx`)
  - wallet style tags
  - the signal-type symbols defined in `/glossary` (💰 🐳 🧩 🏆 🔥 🐣)
  - settlement marks (✅ ❌ ➖)
  - the row-action glyphs (⧉ ↗ 🎯)
  - the watchlist star (☆ not starred, ★ starred) in front of a market name
- **Not allowed:**
  - above a page title (there are no eyebrows)
  - in KPI labels (`StatCard` no longer takes an `icon`)
  - in callouts and note strips
  - on buttons
  - in section headings (`.card-bar`, `.ds-label`)
- **State is shown with `StatusDot`**, not with ✅ / ❌ / ⏳.

## Page anatomy

1. **`PageHead`.** It holds the title, an optional `CaveatChip` in the title row, a one-sentence
   description, and the actions on the right (`RefreshControl`, exports, links). There is no eyebrow and no
   bottom border. The head and the content are separated by 20px of space.
2. **Anomalies, only when something is wrong.** A `LoadError`, or an amber callout for truncation or
   degradation.
3. **The KPI strip.** `.kpi` with `StatCard` cells.
4. **The table card.** In order: `.card-bar` title, an optional summary row, the table, then a grey
   `.note-strip` legend.

An empty state never renders `null`. It always says what is going on and offers a way out, using
`StateBlock` or `.ds-empty`.

`app/loading.tsx` draws the same shape as a skeleton, so the page does not jump when content arrives.

**Wide pages (since 2026-11-10).** A market-data page with a table of a dozen columns does not fit the
1120px content column. Its `<main>` takes `ds-main ds-main--wide`, which widens the content column and
the topbar together to 1400px (`body:has(.ds-main--wide)` sets `--content-max`). On such a page step 4 is
a `DataTable` (below) in place of the plain table card: its toolbar holds the page's filters, and the
legend goes into its footer. A skeleton for a wide page passes `wide` to `PageSkeleton`.

## Components (`app/ui.tsx`)

### `PageHead({ title, titleHint?, aside?, desc?, actions?, crumb?, children? })`

This is the only page header. `aside` sits next to the title (usually a `CaveatChip`). `crumb` is for a
clickable parent page only and is not a substitute for an eyebrow. `children` go under the description,
for the rare note that must be read before the data.

### `CaveatChip({ label, heading?, children })`

This chip replaces the amber "basis" box that used to sit under every page head. The label must carry the
core qualifier itself, for example 纸面模拟 · 不含执行成本 or 净买入是上界. The reason is the
CONTRIBUTING red line: track-record numbers keep their measurement qualifiers visible. The popover is a
white card with the full statement. It closes on an outside click or on Escape, and it is shifted to stay
inside the viewport with a 16px margin.

### `RefreshControl({ updatedAt, loading?, failed?, auto?, onAutoChange?, intervalLabel?, onRefresh?, title? })`

Every polling page has one refresh control, always in `PageHead` actions:

- It shows "{time} 更新", with the auto-refresh switch and its interval.
- Its button reads 重试 when the last load failed.
- Its state comes from `refreshState()` in `app/refreshState.ts`, in priority order: loading, failed,
  idle, live or paused.

### `LoadError({ error, staleAt?, retryInSec?, autoRetry?, onRetry?, tone? })`

This is what the visitor sees instead of a raw `fetch failed`:

- **Title.** It comes from `classifyLoadError()` in `app/loadError.ts`: network, timeout, upstream or
  unknown.
- **Second sentence.** It says whether old data is still on screen and what happens next: a countdown,
  "the next auto-refresh will retry", a 重试 button, or "reload later".
- **Raw error.** It sits under 技术细节.
- **`tone="warn"`.** Only `/status` uses it, where a network failure is amber and a stalled engine is red.

**Keep-stale-on-error** (home, consensus, accumulation, follow, updown):

- When a refresh fails, keep the previous rows if the filters still match, set `error`, and pass
  `staleAt` to `LoadError`.
- Update the "last refreshed" time only on success.
- Suppress the empty state while a load has failed, because "no data" and "could not load" are different
  statements.
- `useAutoRetryOnError` in `app/autoRetry.ts` retries only when there are no rows to show.

### `InlineLoadError({ error, onRetry?, center? })`

The one-line form of `LoadError`, for a section inside a card that loads on its own: the market card's
replay, holders, open-interest trend and combos, the wallet P&L breakdown and the self-test verdict.

- It has the same title and the same 技术细节 as `LoadError`, and no frame, because the section's card is
  already around it.
- Pass `onRetry` only when the section loads by itself when the page opens. A section with its own load
  button keeps that button as the retry.
- `center` is for placing it inside a centered empty state.

A test in `app/loadError.test.ts` fails when a public page prints a raw error after 「加载失败」.

### `StateBlock({ title, children?, actions? })`

Use this for an "all empty, and here is why" state inside a table card. For example, when no strategy
tier has a settled position yet, `/follow` and `/updown` show a `StateBlock` above a condensed table,
instead of a full table of "—".

### `StatusDot({ tone: "ok" | "bad" | "warn" | "idle" })`

A state needs evidence before it is shown as healthy. For example, the alerts push channel is green only
when a successful push has been recorded (`lastOkAt`). With no record it is 未验证, shown as idle, never
green.

### Smaller pieces

- **`StatCard({ label, children })`.** A KPI cell, with no icon.
- **`.ds-linkbtn`.** The row action 详情 looks like a link on every page. It used to be a link on
  `/follow` and an outlined button on `/updown`.
- **Scanner filters (home).**
  - Three primary filters sit in one row. The rest are behind 更多筛选 · N.
  - Active hidden filters show as removable chips, with a 全部清除 action.
  - A summary row inside the table card is computed over the displayed rows (`app/scanSummary.ts`), so
    the totals always match the table.

## The shared data table (`app/table/DataTable.tsx`)

The table for market-data pages: `/markets` first, then the rankings, category pages and event tables of
the Coinglass-direction plan. Its model (sorting, which columns show, row height) is pure functions in
`app/table/tableModel.ts`, with tests. The page keeps what is its own: fetching, filtering, the URL and
the legend.

- **One card.** A toolbar (the page's filters on the left; sort, 列 and row height on the right), the
  table in its own scroll box, an optional "show the other N rows" strip, then the page's legend.
- **Sorting.** Click a header. The sort is page state, and the page writes it to the URL, so a link opens
  the same table. Rows with no reading always sort last, in both directions: "—" is not the smallest
  number. The sorted header is blue, and its arrow floats beside the label without changing the column
  width. A new sort scrolls the box back to its top.
- **Sticky header and first column.** The table scrolls inside its box, not with the page, so the header
  and the market name stay in view. When columns are hidden to the right, the right edge of the box fades
  out (`data-more`); without that, a half-cut last column does not look scrollable.
- **Columns.** 列 opens a two-column checklist. A column marked `defaultHidden` starts off. What a visitor
  changes is remembered on the device, per table (`ww.cols.<id>`), and only the changes are stored, so a
  column added later still gets its own default.
- **Row height.** 紧凑 (the default: 13px text, 5px cell padding) or 舒适, remembered on the device and
  shared by every such table (`ww.density`).
- **Many rows.** The first 100 rows are drawn; a button draws the rest. Sorting and the page's totals
  always cover every row.
- **Phones (≤640px).** No horizontal scrolling: each row folds into a card with three cells across, each
  cell a small label above its value. The header row is gone, so sorting moves into a dropdown. A column
  marked `minor` is off by default on a phone only, because every extra cell makes a thousand cards
  longer; 列 turns it back on. `card: "head"` makes a column the card's title, `card: "wide"` gives it two
  cells. Labels come from `menuLabel`, so keep those short (about 17 Latin characters) or they wrap.
- **Empty.** The `empty` prop is required and must say what is going on and offer a way out.

Two helpers go with it. `Sparkline` (`app/charts/Sparkline.tsx`, geometry in `sparkGeometry.ts`) is a
hand-written SVG line with no chart library: green or red by first against last point, grey inside a
dead band, and a gap where readings are missing. `app/format.ts` holds the number formats these pages
share (`usdShort`, `signedUsdShort`, `priceCents`, `centsChange`, `pctChange`, `count`); all of them print
"—" for a missing reading.

## Responsive behavior

| Width   | Change                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------- |
| ≤1060px | The topbar clock is hidden                                                                                          |
| ≤900px  | The topbar becomes one 56px row (`--h-nav`), and navigation moves into a bottom sheet (`NavSheet`) opened from 菜单 |
| ≤640px  | The page title drops to `--t-xl`                                                                                    |
| ≤640px  | Tables fold into one card per row. A cell is a label and value on one line; `col-block` puts the label above        |
| ≤640px  | `kpi--fill-odd`: an odd last KPI cell spans the row instead of leaving an empty grey cell                           |
| ≤860px  | `kpi--four`: a strip of exactly four KPI cells is 2 × 2 (from 641px) instead of wrapping 3 + 1 with a grey hole     |
| ≤640px  | `DataTable` rows fold into cards of three cells across, label above value, and `minor` columns are off by default   |
| ≤640px  | Filter-bar dividers (`.filter-bar__divider`) are hidden; market card section notes take their own line              |

## Copy

- **Plain words.** Speak to visitors plainly. Internal terms and raw error strings belong in popovers,
  tooltips or 技术细节.
- **"—" means undecidable, never zero.** Every table that prints it has a grey legend that lists each
  cause.
- **Qualifiers stay next to the numbers.** The chip label carries the core qualifier, and the popover
  carries the rest.
- **A price change is written in cents, an amount change in percent.** A price here is a probability, so
  "+4.2¢" (4.2 percentage points) is the honest unit: a move from 2¢ to 4¢ is +2¢, not "+100%". Percent is
  for dollar amounts only (open interest, volume). Within ±0.5¢ a price change is grey.
- **i18n.** `t("中文原文")` uses the Chinese text as the key, and the English lives in
  `lib/i18n/dict/*.ts`. The coverage test only sees string literals. A key passed as a variable (for
  example `t(LOAD_ERROR_TITLE[kind])`) must be added to the dictionary by hand.

## Known debt

These were left out of the 2026-10-30 pass on purpose.

- **Inline styles.** `app/` still has about 1,075 inline `style={{…}}` objects (1,127 before the pass).
  They bypass the component layer, and they include about twenty hand-written font sizes outside the
  `--t-*` scale. Converting them all was out of scope. For new code, use the tokens and the components
  above. When you touch a block, move its inline styles into a class if that is cheap.
- **Functional icons.** These are still glyphs (⧉ ↗). A single line-icon set was proposed but not
  adopted.
- **The impeccable detector.** Its deterministic rules have not been run against this repository yet,
  because the cloud environment could not download its binary. Run it locally before the next design
  review.
