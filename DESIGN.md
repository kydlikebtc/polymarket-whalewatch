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
  shadow (`--shadow-card`). Links are blue and tags are outlined. A link that sits inside running text
  (a paragraph, an empty state, a hint, a note strip, a callout, the developer steps) is also underlined,
  because blue next to grey text, or next to body text in the dark theme, is not enough on its own
  (WCAG 1.4.1). Links in the nav, on buttons and cards, and alone in a table cell stay plain. In the light theme the only dark surface
  is the code panel. The dark theme keeps the same structure with its own values (see Themes below).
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

Grey is also the color of a bar that shows a share and has no direction, such as each category's share
of 24h volume on the dashboard (`.cat-table__bar`: a `--ww-surface-sunken` track with a
`--ww-border-dashed` fill). Green and red mean up and down, so a bar that is neither stays grey.

## Themes (since 2026-11-10)

There are two themes, light and dark. A visitor picks one of three settings in the topbar: 跟随系统 (the
default), 浅色 or 深色.

- **Where the choice lives.** An explicit choice is the `ww_theme` cookie (`lib/theme.ts`). The root
  layout reads it on the server and renders `<html data-theme="light|dark">`, so the first frame is
  already right. There is no inline script and no flash. With no cookie there is no attribute, and a media
  query follows the system, also while the page is open. Another open tab picks up a new choice when it
  comes back to the foreground (`app/theme.tsx`).
- **Where the values live.** The light values are the `:root` block of `globals.css`. The dark values are
  the section after it, which redefines only colors and shadows. That block is written twice: once inside
  `@media (prefers-color-scheme: dark)` for `:root:not([data-theme="light"])`, and once for
  `:root[data-theme="dark"]`, because CSS cannot attach one list of declarations to both.
- **The test that keeps it whole.** `app/themeTokens.test.ts` fails when the two dark copies differ, when
  a light color token has no dark value and is not on the short shared list, and when a color literal
  appears outside the token blocks: in `globals.css`, in another stylesheet, or in a `.ts` / `.tsx` file
  under `app/`. Third-party brand colors (the Discord and Telegram buttons) are the listed exception.
- **Layers by lightness.** In dark the page (`--ww-canvas`) is the darkest layer. Cards and the topbar
  (`--ww-surface`) are one step lighter, table heads, tags and note strips (`--ww-surface-muted`) one
  more, and the current item of a segmented control (`--ww-surface-raised`) is the lightest. Shadows
  barely show on a dark page, so they are not what separates the layers there. In light, page and cards
  are both white.
- **Same meanings, brighter points.** Green, red, blue and amber keep the meanings in the table below.
  Each moves to a brighter point of the same hue, because the light values look dull on a dark card.
  Contrast against a dark card: body text 14.7, muted text 7.2, links 8.0, green 8.4, red 6.4, amber 8.7.
- **Light text colors meet WCAG AA (since 2026-12-18, Z12).** The Etherscan points were a little too light
  for text: the link blue had 4.1 on white and 3.6 on its selected tint, the tag green 2.9 on its own tint.
  Each moved deeper on the same hue: link `#0670a6` (5.4 on white, 4.7 on the selected tint), muted text
  `#636c74` (5.1 on `--ww-surface-muted`), green `#007a66` (4.7 on the green tag tint), red `#c82333`
  (4.9 on the red tag tint). The tints and borders are still computed from the old points, so tags and
  selected items keep their look; lines, bars and dots in charts are a shade deeper. `--ww-text-faint`
  stays light and is for icons and placeholders such as `—`, never for a sentence.
- **Solid fills do not brighten.** A primary or a danger button carries white text, so its fill has its
  own tokens (`--ww-link-solid`, `--ww-down-solid`, with `--ww-on-solid` for the text) that stay deep in
  both themes: `#0670a6` (white 5.4) and `#dc3545` (white 4.5). Use `--ww-link` for blue text and outlines, and the solid tokens under white text.
- **What does not follow the theme.** The embed cards (`/embed/*`) keep their own palette and their own
  `?theme=dark`, because they render on other people's pages.
- **Writing new styles.** Do not write a color literal. Use a token, and when none fits, add one to all
  three blocks. When something that is not a color has to depend on the theme, compute it from
  `--ww-is-dark` (0 or 1), as the sun and moon icons of the theme button do.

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

**The dashboard (`/`, since 2026-11-10).** The home page is a wide page made of panels instead of one
table card: a six-cell KPI strip (`kpi--six`), a row of two (the site-wide trend and the heat map), a row
of three panels, the next-24-hours calendar across the full width, then the first 50 rows of the
`/markets` table. Its parts are described under "The dashboard" below. Its skeleton passes
`kpi={6}` to `PageSkeleton` as well.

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

**Keep-stale-on-error** (the dashboard, `/trades`, `/markets`, consensus, accumulation, follow, updown):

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

**The topbar dot follows the same rule (since 2026-11-10).** It used to be green and pulsing next to
实时 whenever the browser's own clock was running, also with the engine stopped. Now the page reads
`/api/health` once a minute, and the dot has three states (`app/engineLive.ts`):

- **Green, pulsing, with the word 实时.** The last reading says the trade-scanning loop is on schedule.
- **Amber, no 实时.** The last reading says that loop is behind, or has never run.
- **Grey, no 实时.** There is no reading yet, or readings stopped arriving for two and a half minutes.

Only the scanning loop counts, because that is what 实时 claims. The clock is a link to `/status`, which
says which loop is doing what.

### Smaller pieces

- **`StatCard({ label, children })`.** A KPI cell, with no icon.
- **`.ds-linkbtn`.** The row action 详情 looks like a link on every page. It used to be a link on
  `/follow` and an outlined button on `/updown`.
- **Scanner filters (`/trades`).**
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
  column added later still gets its own default. The column the table is sorted by always shows, even a
  hidden one, so a link such as `/markets?sort=surge` opens with the column it sorts by in view. A page may
  move a column's default with its state: the change column of the window picked on the filter bar is
  shown by default (4h is otherwise hidden, 1h and 7 日 are otherwise off on a phone). What a visitor
  ticked still wins.
- **Row height.** 紧凑 (the default: 13px text, 5px cell padding) or 舒适, remembered on the device and
  shared by every such table (`ww.density`).
- **Many rows.** The first 100 rows are drawn; a button draws the rest. Sorting and the page's totals
  always cover every row. A page can draw fewer first rows on a phone (`capNarrow`: the dashboard's
  preview draws 10 of its 50, because fifty cards are more than ten screens of scrolling), and it can
  replace the sentence beside the button (`moreNote`) when it has no totals above the table.
- **Phones (≤640px).** No horizontal scrolling: each row folds into a card with three cells across, each
  cell a small label above its value. The header row is gone, so sorting moves into a dropdown, which
  shrinks with its row: an option can be longer than a 320px phone has room for. A column
  marked `minor` is off by default on a phone only, because every extra cell makes a thousand cards
  longer; 列 turns it back on. `card: "head"` makes a column the card's title, `card: "wide"` gives it two
  cells. Labels come from `menuLabel`, so keep those short (about 17 Latin characters) or they wrap.
- **Empty.** The `empty` prop is required and must say what is going on and offer a way out.

Two helpers go with it. `Sparkline` (`app/charts/Sparkline.tsx`, geometry in `sparkGeometry.ts`) is a
hand-written SVG line with no chart library: green or red by first against last point, grey inside a
dead band, and a gap where readings are missing. `app/format.ts` holds the number formats these pages
share (`usdShort`, `signedUsdShort`, `priceCents`, `centsChange`, `pctChange`, `count`); all of them print
"—" for a missing reading.

## Charts (`app/charts/`, since 2026-11-13)

The charts are hand-written SVG with no chart library, so the theme tokens and the color test reach every mark.
Each chart is a pure geometry module with tests (`*Geometry.ts`, `scale.ts`) and a component that only draws and
handles hover. The rules below come from the 2026-11-13 charting plan (items V1 and V2) and apply to every new chart.

- **Series colors are for identity only.** `--ww-series-1` to `--ww-series-4` (blue, orange, violet, magenta, each
  with a dark-theme value) answer "which one is this": a category, an outcome of an event, one of two wallet pools.
  They never mean up, down, good or attention, so the palette has no cyan, green, red or yellow. Hand them out in a
  fixed order and keep the color with the thing: filtering out one category does not repaint the others. The fifth
  and later series fold into a grey "other" (`--ww-series-other`). A scatter or bubble chart uses only the first two,
  because any two of its points can sit side by side and only blue and orange stay apart under color-vision
  deficiency (blue and violet are 4.5 apart there). The four were checked with the dataviz palette validator
  (OKLab ΔE × 100): on white the worst adjacent pair is 19.9 under color-vision deficiency and 28.1 for normal
  vision, on the dark card 16.0 and 19.7. Light magenta is only 2.69 against white, so a chart that uses it labels
  its series on the chart or has the same numbers in a table beside it.
- **Text wears text colors.** Axis labels, legends and direct labels are muted text; the series color goes on the
  mark beside them (a swatch, a short line), never on the words.
- **Amounts are grey, direction is green and red.** A bar of volume or of a share is grey (`.tp-bar`, the text
  color mixed 34% into the card); a net change, a net buy or a candle is green up and red down, and exactly zero is a
  short grey stub so that zero and "no reading" look different.
- **One axis per pane.** Two quantities of different scale go into two panes on one time axis
  (`TimePanes`), never onto two y-axes over one plot. A line's scale is padded around its own range and does not
  start at zero (non-negative readings never go below zero); a bar's scale starts at zero; a net scale is symmetric
  around zero. Ticks fall on round numbers (1, 2, 2.5 or 5 times a power of ten), at most two intervals in a pane
  under 72px, three under 150px and four above.
- **Missing is not zero.** A gap breaks a line, and a lone reading between gaps is a dot. A period with no reading
  has no bar or candle; a period nobody read at all can be marked `missing` and gets a sunken band across every
  pane. A period read only in part (an hour not read in full, the period still running) is drawn at 45% opacity
  (`PARTIAL_OPACITY`), and its tooltip says why it is a lower bound. Periods before the site began recording are not
  drawn.
- **Hover, tap and keys pick the same period** (`useChartCursor`, shared by `LevelChart`, `FlowBars` and
  `TimePanes`). The mouse follows the pointer and leaving the plot clears it; a tap keeps its reading until the plot
  loses focus; a scroll that starts on the chart clears it. Focus picks the newest period, the arrow keys move one
  period and Home and End jump to the ends. The picked period is shaded at 6% ink (a dashed line when it is under
  4px wide), each line's last reading inside it is enlarged, and the page writes the tooltip (`ChartTip`, kept inside
  the chart's width so it is never cut off on a phone). The table under a chart stays: hover is not the only way to
  read a number.
- **`TimePanes`** (`TimePanes.tsx`, geometry in `timePanesGeometry.ts`) stacks panes of six kinds on one time
  axis: `line` (one or more lines with their own timestamps, an optional dashed reference line, direct labels at the
  right end that move apart when they would touch and are dropped when they would take more than 30% of the width),
  `bars`, `diverging`, `updown` (two bars per period from one zero line, buys up in the up colour and sells down in
  the down colour, on one scale), `stack` (areas or bars in series colors, optionally as shares of 100%, separated by
  a 1px line of the card color; `signed` bars stack positive values up and negative values down from a drawn zero
  line, in the same series order) and `candles` (open, high, low and close per period). Each pane has its own height, a smaller
  one under 520px, and an optional label above it. With `onOpen` a click, Enter or a second tap on the same period
  hands that period to the page, as `ScatterChart` does with a point. `ChartLegend` draws the legend: a swatch (box,
  short line, dot or ring) and muted text per item, with an optional reading note on the right. Every chart with two or more series has
  one.
- **Sparklines** are `TimePanes` with `spark`: one pane, no ticks, no time labels and no axis gutter, under a
  figure on a stat card (`StatCard`'s `spark`, pinned to the card's bottom). The scale is tight (`tightDomain`): a
  line spans its lowest to highest reading with 10% room, and the tallest bar reaches the top, because the card
  already writes the number and the trend is there for its shape. Small multiples that must compare across cards
  pass the shared range instead: `max` on a bars pane, `min` and `max` on a line pane, used as given without
  rounding. A line can carry a 7% ink fill under it (`fill`),
  and its last reading gets a small dot. Gaps, partial periods, hover, tap and keys behave as in the big charts; the
  tooltip is at most 180px wide so it stays inside the card.
- **`ScatterChart`** (`ScatterChart.tsx`, geometry in `scatterGeometry.ts`) draws dots and bubbles. Each axis is
  `linear` (scaled to the readings and rounded out, or fixed with `min` and `max`), `log` (positive readings only,
  ticks on powers of ten, with 2 and 5 added when it spans under three decades), `symlog` (linear within `c` of zero
  and logarithmic beyond, so −$1M and +$4M fit on one axis) or `time` (seconds, not rounded out, ticks on whole
  minutes, hours or days). A bubble's area is proportional to its number (from `rMin` to `rMax` pixels); big bubbles
  are drawn first so small ones stay on top, and every bubble is 72% opaque with a thin card-colored edge. Points
  carry their own fill (series 1 and 2 for identity, green and red for direction, grey otherwise), an optional ring
  (amber for a point that needs attention; the legend's `ring` swatch), an optional direct label with a
  card-colored halo (placed in the points' order; one that would overlap an earlier label or leave the plot tries
  the other side and is otherwise dropped), and optional
  whiskers that stop at the plot's edge. The chart can add a grey band (a "just changing hands" strip), a dashed
  y = x line (calibration) and four corner notes (quadrants), which give way to a point's label, the x axis title
  and a corner already placed (on a narrow card the later of two colliding corners is dropped). Axis titles sit at
  the plot's top left (y) and bottom right (x). X tick labels at the ends move inward, and crowded ones are dropped
  (zero is kept first). Hover, tap and the arrow keys (left to right by x) pick a point: it gets a ring of text color
  and the tooltip sits above it, or below it when the point is near the top. With `onOpen`, a click or Enter opens
  the point; on a touch screen the first tap shows the reading and a second tap on the same point opens it. Under
  440px the chart is shorter and the bubbles smaller. `sizeRef` fixes the size scale (that number gets the largest
  bubble, bigger ones are drawn the same size) for a chart whose bubbles must not grow when the batch gets quieter;
  `xBand` shades a stretch of the x axis in the sunken grey, with a short label in its top left corner when it fits,
  for a stretch that was not read in full.
- **The large-trade bubble band** (`app/trades/TradeBubbles.tsx`, item V21) sits above the `/trades` table and draws
  the rows the table shows: time across, fill size up on a log axis that starts at the batch's amount floor, area on
  a fixed scale ($1M is the largest bubble), green for buys and red for sells, and the amount written beside the
  largest bubble only. Its axes come from the batch's own server filters, so while new filters load the chart and
  the table stay on the same batch. It draws at most the 600 largest fills (150 on a card under 480px), says in the
  card's bottom strip how many are only in the table, and shades the stretch the sweep could not read in full. A
  click (a second tap on a phone, or Enter) opens the market card in a new tab, like the table's 🎯.
- **The market card's candles** (`app/market/[conditionId]/KlineView.tsx`, item V8) are the default view of section 01
  (a switch on top goes back to the click-to-load price curve; a market never in the snapshot only has the curve).
  `TimePanes` with up to four panes: the first outcome's candles in cents (the axis never pads past 100¢: the candle
  pane takes `max`), volume as grey bars, large-trade net flow into the first outcome as a diverging pane on 1-hour
  and 1-day candles with a ≥ $2k / $10k / $50k floor switch, and open interest as a filled grey line when the market
  has hourly readings. A running candle and one with fewer than half its snapshots are drawn light; a candle with no
  snapshot is the sunken grey. Under the width where a candle gets 4px, only the latest candles are drawn and the
  note says how many. The candle pane carries the replay's markers (`marks`: the same colours and radii as on the
  price curve, from `replayMarks.tsx`, plus accumulation crossings in `--ww-series-3`) and UMA settlement changes
  (`flags`: a dashed vertical line, amber when challenged or in a vote, muted otherwise). The split track (share in
  percent, 0–100 with a dashed 50% reference, `--ww-link`) and smart-money holdings (first outcome solid in text
  colour, the other dashed and muted) are two more line panes, so one crosshair reads everything; open interest
  falls back to the once-a-day reading for markets outside the top 500 and the pane says so. A `ChartLegend` under
  the chart lists only what is drawn (it gained `dashed`, `vline` and a dot `size` that matches the marker radius).
  The tooltip is long here, so it sits inside the chart at the top, on the far side from the crosshair
  (`TimePanes` `tipInside`), instead of above the chart where it covered the switches.
- **The event page's outcome trend** (`app/event/[slug]/EventTrend.tsx`, item V9) sits between the readings and
  section 01: one line per outcome (its Yes price in cents, one reading an hour over 7 days) in `TimePanes`, the first
  four in the series colours in the event's order and the rest in `--ww-series-other` at 1.5px, drawn under the
  coloured ones. The column on the left (on top under 760px) is the legend and the current price at once: swatch,
  name, a grey `ShareBar` of the price (hidden under 480px so the name keeps its room), the price and the 24-hour
  change in cents with the half-cent dead band. Clicking a row picks its line out (2.5px, the others at 25%
  opacity, the other rows dimmed); clicking again restores. A neg-risk event gets a short second pane with the sum of
  all outcomes in percent against a dashed 100% reference, in text colour; it breaks wherever an outcome misses
  an hour. A line breaks at a gap of more than three hours. The tooltip sits inside the chart and lists every line
  plus the sum.
- **The open-interest quadrant** (`app/oi/OiQuadrant.tsx`, item V12) sits above the `/oi` market table and draws the
  table's own rows (window, category, watchlist and search): the 60 with the most volume in the window (30 under
  480px) as `ScatterChart` bubbles, the first outcome's price change in cents across, the open-interest change in
  percent up, area by the window's volume. Both axes are `symlog` (linear within ±1¢ and ±10%) with ranges symmetric
  around zero, so the four corner notes (money in or out, price up or down) sit on the four cases. The fill is the
  table's reading, not a direction: `--ww-series-1` for new money, `--ww-series-2` for money out and
  `--ww-series-other` for the rest. "Just changing hands" depends on volume, not on the vertical position, so there is
  no grey band. The three largest are named (22 characters at most); a click opens the market card in a new tab.
- **Open interest by category** (`app/oi/CatStackPanel.tsx`, item V17) is a `TimePanes` stacked-area pane on `/oi`
  under the site-wide charts: the four categories with the most open interest at the latest hour in series colours
  from the bottom up, the rest as grey "Other", each named at the right end (stacked areas now take end labels like
  lines; stacked bars do not). The layers are fixed by the latest hour, so the colours stay put across ranges. A
  switch shows amounts or shares (every cell stacked to 100%), the ranges are the site-wide charts' own, and the
  legend carries each layer's latest amount and share. The tooltip sits inside the chart.
- **Bars** (`Bars.tsx`, geometry in `barGeometry.ts`) are HTML blocks sized in percent, so they fit table cells and
  narrow cards without measuring. `AmountBar` is a grey bar for an amount in a table cell (at least 1.5% long when
  the amount is above zero, nothing when there is no reading); `SignedBar` grows right (green) or left (red) from a
  center line on one scale for both sides (grey on both sides with `neutral`, for a sign that is not a direction),
  and exactly zero is a short grey stub. `BarList` is a ranked list with a
  name (optionally linked, with a small second line), a bar and the formatted number; under 420px the name takes its
  own row. `Dumbbell` puts two readings of the same thing on one row (series 1 and 2, such as Polymarket and Kalshi)
  joined by a grey segment, with a shared axis above the rows; a missing reading is a single dot. Bars are
  `aria-hidden`: the number beside them is what a screen reader reads. On /compare (item V16) the dumbbell has a
  fixed 0–100¢ axis, so a 30¢ gap looks the same length wherever it sits, and its distribution beside it is a
  `TimePanes` bars pane over 1¢ bins rather than time, with both ends folded so one outlier cannot stretch the axis.
  `SegmentBar` (item V20) splits one whole into a few segments with 2px gaps: at most the 4 series colours, in
  ranked order, then one grey segment for everything folded (the same grey as "其他" in the category stack). Widths
  are shares of the true total, so a part that is not listed stays an empty sunken track instead of stretching the
  rest. On /wipeouts the table rows under it reuse their segment's colour on their thin share bar.
- **Bars in table cells** (item V4) come from `DataColumn.bar` in `DataTable`: a 4px bar under the number, as wide
  as the column (as wide as its slot in a phone card). `amount` is grey and grows from the left; `signed` grows
  green to the right or red to the left of a center line; `share` is a grey 0–100% bar for a probability, a share or
  a 0–100 score, with a notch at 50% when crossing half means something; `split` is two parts with a 2px gap, how
  much is on each side, in series 1 and 2 for the two outcomes (the first outcome, the one in the price column, on
  the left) or green and red for buys and sells, and it is not drawn when both sides are zero. Amount and signed
  bars share one scale per column, the largest value (or absolute value) among all the filtered rows the table was
  given, not only the rows drawn so far, so changing the sort or showing the rest never changes a bar. A cell with
  no reading has no bar; a figure read only in part (a lower bound, written `≥` or "only N hours") gets a 45% bar;
  a value above zero is at least 3px long. Bars go on a table's headline columns only (size, net flow, profit and
  loss, the two sides), never on every number. A table with two-part bars puts a key under it (`SplitKey`: a
  sentence and one swatch per side) or a swatch before each side (`SplitSwatch`).
- **`RateBars`** (`RateBars.tsx`, geometry `rateBar` in `barGeometry.ts`, charting item V28) draws rates such as hit
  rates: one row per group (a month, an alert type) with one or more grey bars on a fixed 0–100% scale, always from
  zero so a bar's length is the rate. A whisker is the 95% interval, a short dark tick is the benchmark (the market's
  own expectation), and an optional dashed line runs down the whole column (50% for direction hits). Bars inside a
  group differ by shade only (light to dark for 10 minutes, 1 hour, 24 hours), never by series colour; a small sample
  is drawn faint and says so in words. The text column on the right has one width for the axis and every row, so
  the tracks line up; on a phone the group name takes its own line.
- **The record curve on `/record`** (`app/record/RecordCurve.tsx`, model in `recordCurveView.ts`, item V28) is a
  `TimePanes` line per tier with the event page's legend-and-picker list on the left. Lines start at 0 on the left
  edge of the range, so the 90-day view shows what those 90 days made; colours follow the all-time signal count,
  so changing the range never repaints a tier. The monthly `RateBars` below belong to the picked tier only: the page
  never adds tiers together.
- **The calibration curve on `/calibration`** (`app/calibration/CalibrationChart.tsx`, item V29) is a
  `ScatterChart` with both axes fixed at 0–100% and the `diag` line, one dot per odds band in the first series colour
  (one series, so no identity colours), whiskers for the clustered 95% interval and an amber ring on a significant
  band, the same ring the tail-yield curve uses for "look at this". The plot stops at 620px wide so the diagonal stays
  close to 45°; the space beside it lists the significant bands in words.
- **Both sides and concentration on the market card** (`app/market/[conditionId]/HolderConcentration.tsx`, item
  V10) uses `SplitBar` at 10px for the two outcomes (identity colours, the same as the table bars) and a `TimePanes`
  line pane whose slots are ranks, not time: tick labels are rank numbers and the legend note says "横轴是名次". No end
  labels, because every line ends at 100%; the legend carries the top-10 reading instead.
- **`Waterfall`** (`Bars.tsx`, geometry `waterfallRows`, item V30) is a horizontal waterfall in HTML rows: label,
  track, exact amount. Steps are green or red by sign and start where the previous one ended; totals are grey from
  zero and reset the running sum, so a total always shows the upstream figure even when its items do not add up. Under
  480px the track drops below the label. The wallet dossier also reuses `Treemap` for positions (holdings-map colour
  scale) and `SegmentBar` for focus categories (four series colours, then grey).
- **The tier timeline on `/accumulation`** (`app/accumulation/AccumTimeline.tsx`, item V27) reuses the `/trades`
  bubble band's recipe (time across, log amount up, area by amount on a fixed scale) with the tier values as the only
  y ticks, so the grid lines are the thresholds. Colour is identity (wallet standing), so it uses series colours, not
  up/down. **Combo buys per day on `/combos`** (`ComboDailyPanel.tsx`) is two grey `TimePanes` bar panes, count over
  amount, one axis each; partial first and last days are drawn at the partial opacity.
- **The divergence bar on `/consensus`** (`BalanceBar` in `app/DisagreementSection.tsx`, item V26) is an 8px
  `SplitBar` with `mid`: a 2px tick in text colour at 50%, taller than the bar, so the distance from an even split is
  the reading. The sides keep outcome order and identity colours (never "lead on the left"), and the lead is marked
  in the end labels by weight and text colour instead.
- **`DepthChart`** (`DepthChart.tsx`, geometry in `depthGeometry.ts`, item V11) is an order book depth chart: price
  across in cents, cumulative resting order value up from zero. Bids are a step line in the up colour going left from
  the best bid, asks a step line in the down colour going right from the best ask (buy and sell, as in the large-trade
  bars), each over a 14% area of its own colour. The spread is a sunken grey band with its width written above it and
  the midpoint dashed. Both steps start at zero at the best price, so the first vertical is the best level itself.
  The tooltip sits inside the plot, under its top edge, so it never covers the tools above.
- **`Gauge`** (`Gauge.tsx`, geometry in `gaugeGeometry.ts`) is a half circle for one 0–100 reading: a sunken track,
  a grey fill, a short needle in text color, the reading in large type at the center and the meaning of each end
  below it. It has no red, amber and green zones, because the reading is neither good nor bad. With no reading it
  draws the track and a grey dash. It shrinks with a card narrower than its width.
- **The conviction index on `/pulse`** (`app/pulse/ConvictionPanels.tsx`, model in `convictionView.ts`, charting
  item V15) sits under the four headline readings in two panels side by side (stacked under 1100px). The site panel
  has the `Gauge` (确信 on the left, 激辩 on the right) beside its band (很确信 to 很激辩 in steps of 20), the change
  against the day before and 7 days earlier in plain text with no up/down color, and the four component bars; under
  them a 90-day `TimePanes` line from 0 to 100 with a dashed 50. The category panel is a grid of small cards, each
  with its score, band and a 30-day sparkline on the same fixed 0–100 range. A day without a score is a gap.

### Chart panel actions (`PanelActions.tsx`, `panelExport.ts`, charting item V5)

- **A panel that draws a chart passes `actions`** to `Panel` and gets two or three small icon buttons at the far right
  of its title bar, in the tools cell after the switches (they wrap with them on a phone and sit right): download PNG,
  full screen, and copy embed code when the site has an embed card for that chart (`actions={{ embed }}`; today the
  site-wide open interest chart, `/embed/oi`). List and table panels do not get them. Faint icon colour, text colour on
  hover; the full-screen button is left out where the browser has no element full screen (iPhone Safari).
- **The PNG is the panel as it looks**, theme and switches included, drawn at 2× with a footer strip: WhaleWatch · 研究读数，
  不是信号 on the left, the host and the local export time on the right. The buttons themselves are left out
  (`data-export-skip`). File names are ASCII (`whalewatch-<page>-<ASCII words of the title>-<yyyymmdd-hhmm>.png`).
- **Full screen fills the screen with the panel**; fixed-height charts sit in the middle, grown ones (heat maps, the
  position map) fill it.

## The dashboard (`app/home/`)

The home page answers "what is moving on Polymarket right now" on one screen. Every number on it comes
from the site's own tables, through three page endpoints: `/api/overview` for everything except the feed
and the trend chart, `/api/whale-feed` for the feed and `/api/site-trend` for the trend chart. Nothing on it enters alerts, track records, scores or the signal bus.

- **A panel** is `Panel` (`app/home/Panel.tsx`): the white card, a title bar with the panel's own
  switches on the right (`.ov-panel__tools`), the content, and an optional `.note-strip` at the bottom.
  When a panel has nothing to list, `PanelEmpty` says why in one sentence.
- **Definitions go behind a 口径 chip beside the title**, not into a strip under the panel. Five panels
  that each end in a paragraph push the numbers off the first screen. The bottom strip is kept for what
  the panel is missing right now (a sweep that was not read in full, no reading to compare with, older
  rows that are not listed) and for legends. The page's own chip still carries the qualifier in its
  label (研究读数 · 不是信号), as the `CaveatChip` rule asks. A panel's chip can be the plain word 口径
  because no panel shows a track-record number.
- **The row of three has one height (560px)**, and each panel scrolls inside its own frame. The first
  rows of all three are on the first screen, and a long panel does not push the others down.
- **A KPI value's definition is its tooltip.** The line under the value carries the comparison ("vs 24
  hours ago") or says what is missing ("no reading from 24 hours ago to compare with"). A reading that
  has stopped arriving is written in amber, with the time it stopped at.
- **The site-wide trend** (`SiteTrendPanel.tsx`; the slots are cut by `siteTrendView.ts`, with tests) is
  the first chart under the strip: a `TimePanes` of three panes on one axis, open interest as a line over a
  grey fill with its latest reading at the end, volume as grey bars, and large-trade net buying as green and
  red bars around zero. Its range (24 hours / 7 days / 30 days) is the panel's own switch and is not written
  to the URL; it is site-wide like the strip. It takes three fifths of the row, and the heat map beside it
  stretches to its height. On a phone the trend stays and the heat map goes.
- **The calendar** spans the whole width under the row of three. On a wide screen its list runs in two
  columns, the left one filled first, so time still reads from top to bottom.
- **The heat map** (`app/charts/Treemap.tsx`; the layout is `treemapLayout.ts`, with tests) is one link
  per market. Area is 24h volume and color is the price change over the window picked on the filter
  bar. The fill is the up or down token mixed into the card color with `color-mix()`, from 12% to 50%,
  on a square-root scale that reaches its top at ±3¢ for 1h, ±5¢ for 4h, ±10¢ for 24h and ±20¢ for
  7 日: a longer window moves more, and one fixed top would paint a 1-hour map all pale and a 7-day map
  all dark. The scale is a square root because most markets move a cent or two in a day, and on
  a straight scale they would all get the same palest color. The top is 50% because above about 52% the
  dark theme's text on a green tile falls under 4.5 contrast. A flat market and a market with no reading
  are grey tiles (`--ww-surface-sunken`), one step darker than the card, so a large flat tile does not
  look like a hole.
- **A heat-map tile carries its name only when the name fits** (`treemapLabel`). A name cut to "Will
  the…" says nothing, so a small tile shows only its number, or only its color. The full name and the
  numbers are in the tooltip, and the tile opens the market card.
- **The table preview** is the same `DataTable` as `/markets`, with the same columns
  (`app/markets/marketColumns.tsx`) and the same table id, so the columns a visitor picked there apply
  here too. Its sort stays on the page and is not written to the URL.
- **One panel, two lists.** The movers panel switches between 异动 and 放量 in its title bar. Movers has
  its own row of windows under it: 5 分, 30 分 and the window of the filter bar. The two short ones are a
  local choice, not written anywhere, and a change of the bar's window drops it. The surge list (24h
  volume over the 7-day daily average) has one fixed definition and follows only category and watchlist.
- **Marks in the lists** (charting item V7). Under each move sits a 64px `SignedBar` centred on 0, scaled
  to the largest move in that list; right of the name a 64×24 `Sparkline` of the last 24 hours (hourly
  closes plus the current price, green or red by its own first and last point, flat within 0.5¢, its
  scale opened to at least 2¢ so a quiet market draws flat). The trend is the same 24 hours whatever the
  window, and lists ranked in the browser for the watchlist have none, so that column is left out there;
  it is also left out under 360px, where the name needs the room. Under each surge multiple sits a grey
  `AmountBar` on a fixed 0–7× scale (7× is the ceiling of the ratio), so a bar never rescales between
  sets of markets. The category table gains a 近 7 天 column: a grey (`tone="neutral"`) 72×22 line of the
  category's 24-hour volume, each row scaled to itself with at least a quarter of its peak as range.
- **The category table is also a way into the filter.** A category's name is a button: it sets the bar's
  category, the picked row is marked, and a second click goes back to all categories. The table itself
  always lists every category.

## The site-wide filter bar (`app/filters/`)

Since 2026-11-11 the market-data pages (`/`, `/markets`, `/events`, `/calendar`, `/heatmap`, `/yield` and a category page) share
one filter bar under the top bar: 品类, 时间窗 (1h / 4h / 24h / 7 日), 最小金额 (≥ $2K / $10K / $50K) and 只看自选
(`/events`, `/calendar` and `/yield` show only the first and the last, a category page only the window and the minimum size). The rules are
`lib/siteFilterRules.ts` (pure, with tests), the state in the browser is `app/filters/siteFilterStore.ts`,
and `FilterBar.tsx` only draws.

- **One meaning per control, on every page.** Category and watchlist decide which markets are listed. The
  window decides how far back "how much did it change" and "how much was added up" look. The minimum size
  is the per-fill floor of whale net flow and the amount floor of the feed; its three choices are the
  three lines the flow buckets are stored at, so each one is a recorded figure, not an estimate. A reading
  with one column per period (the change columns of the table) keeps its own period; only which of them
  shows by default follows the window. Site-wide figures (the KPI strip, the site-wide trend, money by
  category) do not follow the bar. Each page lists what follows and what does not in the bar's 筛选管什么 chip.
- **What is on screen is what is remembered.** The state is written to the URL (`cat`, `win`, `min`,
  `watch`; a default is left out) and to `localStorage` (`ww.filter`). A page adopts it once when it
  mounts: a URL with none of the page's filter parameters gets the remembered state; a URL with any of
  them defines all of the page's controls (a missing one is its default), and that becomes the remembered
  state. `cat=all` is the explicit reset a link can carry. A change made in another tab does not reach a
  page that is already open; it is read on the next page load.
- **The watchlist never leaves the browser.** 只看自选 is applied in the browser on every page, and no
  request carries the watchlist's market ids. Under it the dashboard fetches the whole board
  (`/api/markets`) and ranks its lists with the same function the server uses (`lib/boardLists.ts`).
- **Old numbers are dimmed, not hidden.** While the answer for a changed filter is on its way, the panels
  that follow the bar keep the previous numbers at 45% opacity (`aria-busy`); their title bars stay live.
  Headers and totals are written from what the data says it covers (`flowWindowHours`, `flowMinUsd`), not
  from the bar, so a header never names the new span before its numbers arrive.
- **Coverage is said beside the number.** When the window holds hours of large-trade flow that were not
  read in full (the site started recording less than 7 days ago, or an hour was missed), the total says
  "read in full: k of h hours" and the table's legend repeats it.
- **Not sticky.** The top bar already is; a second sticky row would take a third of a phone screen.
- **Phones.** The bar folds into one row: a 筛选 button, with a count of the controls that are not at
  their default, and a line saying what is picked. The controls open under it. On wide pages the loading
  skeleton keeps a row of the bar's height, so the page head does not jump when the page arrives.

## The settlement and game calendar (`app/calendar/`)

`/calendar` lists what ends and which games start over the next 7 days, and which markets are being
resolved. The data comes as UTC seconds from `/api/calendar`; everything that depends on the visitor is
done in the browser (`calendarView.ts`, pure and tested).

- **The settlement wave sits above the tables** (`CalendarWave.tsx`, model in `calendarWave.ts`, charting item V13).
  A `TimePanes` stack of bars, one per visitor day over the next 30 days: the open interest of the events ending (or
  starting, for games) that day, grouped per event and day exactly like the table's 未平仓量 column, in series colours
  1–4 for the 4 largest categories over the span and grey 其他 for the rest. The legend gives each layer's total, the
  note how many events have no reading. A click (a second tap on a phone, Enter from the keyboard) on one of the first
  7 days sets the table's day; later bars only show their tooltip, which says the table lists 7 days. It does not
  follow the filter bar.
- **Days are the visitor's own.** The page splits days in the browser's time zone and names it (with
  its UTC offset) in the table's 口径 chip. 今天 is only the rest of today. A date strip under the table
  title has one button per day with its row count, plus 7 天 for all of them; it wraps on a narrow screen
  and sits on a row of its own (`.cal-days`).
- **One row per event per day.** Markets of one event that end or start on the same day share a row at
  the earliest of their times. The default sort is by day and, within a day, by open interest: the page
  sorts the rows by open interest first and relies on the table's sort being stable.
- **Two tables, two cards.** Each table is a `DataTable` with its title in the toolbar. A `DataTable` is
  a card itself, so it is never put inside a `Panel` (that would draw two borders).
- **The event name is the first column**, as on every `DataTable`: it is the sticky column on a narrow
  screen and the card head on a phone. Day and time come after it.
- **Resolution stages use the holdings page's tags**: 挑战期 is a plain tag, 被质疑 · 等重新提议 and
  UMA 投票中 are amber. A stage read from gamma says so in its tooltip, because it cannot tell the last two
  apart and carries no proposal.
- **Two lines in a left-aligned cell** (a time over "in 4 hours", a price over the leading outcome) use
  `cell-stack cell-stack--start`; plain `cell-stack` is for right-aligned numbers.
- **The filter bar** shows only category and watchlist only here: the calendar looks ahead, so a window
  that looks back and a per-fill minimum do not apply.

## The category boards (`app/category/`)

`/category` is a table of every category; `/category/<slug>` is one category's page. The numbers come from
`/api/category` (`lib/categoryBoard.ts`); what the pages do with them is `categoryView.ts` (pure and tested).

- **The table is a `DataTable`** whose first column is the category name: the sticky column and the phone card head.
  Under the name, the market and event counts, then the three largest subcategories on a line of their own, so the
  two never break into each other. The share column has the dashboard category table's grey bar (`.cat-share` sets
  its width). The top market is a minor column, hidden on a phone; its second line has two parts that do not break
  inside (`.cat-nowrap`).
- **Category trends sit above the table** (`CategoryMultiples.tsx`, model in `multiplesView.ts`, charting item V14):
  small multiples, one card per category in the table's order, in a grid of cards at least 196px wide (two per row
  on a phone). Each card has two sparklines: daily volume from fills of $2k or more over 30 UTC days as bars in
  `--ww-series-1`, and event open interest at each clock hour over 7 days as a filled `--ww-series-3` line, each
  under a row with its figure (the 30-day total; the latest open interest and its 7-day change in the up/down tone).
  The default 同一刻度 gives every card the same scale per figure (bars from 0 to the largest day, the line from 0 to
  the largest hour), so heights compare across cards; 各自刻度 lets each card fit its own readings for the shape.
  Days the site did not aggregate and hours it did not record get the sunken band; partial days are light.
- **A category page reuses the dashboard's panels.** Movers, the whale feed, the heat map, the next 24 hours and the
  table preview are the components in `app/home/`, given a `scope` (`PanelScope` in `overviewView.ts`). Their links
  then carry the category with the window and the minimum size (`scopedHref`), and their 口径 notes say "this
  category" where the dashboard says "follows the filter bar's category". Without a scope they are the dashboard's
  panels, unchanged.
- **The category comes from the address**, not from the filter bar. The page reads only the window and the minimum
  size (`CATEGORY_PAGE_DIMS`), and a row of links under the page head (`.cat-switch`, `aria-current="page"` on the
  current one) switches pages without touching the remembered filter. The bar's 筛选管什么 chip says so.
- **Three panels of its own** (`CategoryPanels.tsx`): smart-money holdings (the movers panel's `mv-list` rows: the
  side with more wallets and its value on the right, the other side and the hedged wallets under the name), recent
  settlements (`mv-row--norank`, a row without a rank column: the losing side's cost on the right, `≥` when it is a
  lower bound and 成本不明 when it is not known) and subcategories (the dashboard's `cat-table`). Each has a 口径 chip,
  and the ones that do not follow the filter bar say so in it.
- **The loading skeleton is per path** (`app/category/loading.tsx`). The table page has no filter bar, so it gets
  `PageSkeleton` with `filterBar={false}`; a category page gets the bar and the six-figure strip.
- **Phones.** The heat map, the 24-hour calendar and the subcategories are desktop only (`ov-desktop`), as on the
  dashboard, and the six figures fold into two columns.

## The heat map page (`app/heatmap/`)

`/heatmap` is the market heat map at full size, with a category × time grid under it. The numbers come from
`/api/heatmap` (`lib/heatmap.ts`); what the page does with them is `heatmapView.ts` (pure and tested). The dashboard
and category pages link to it from their heat map's title bar (完整热力图 →), a category page with its category.

- **The map is grouped** (`app/charts/GroupedTreemap.tsx`; the layout is `groupedTreemapLayout.ts`, with tests). The
  groups split the space by their totals, then each group lays out its own tiles with the same squarified layout and
  the same `TreemapCell` as the dashboard's map. A group is a block in the border color with its tiles inset by 1px,
  so the gap between two groups shows as a line. A group at least 72 × 52 px gets a 20px title strip with its name
  and total; here the strip is a button that picks the category (by subcategory once one is picked). A smaller group
  has no strip, and its name is in each tile's tooltip.
- **How many tiles depends on the space**: one tile per 4,000 px² on average, from 12 up to 150, largest first
  across all groups (`cutGroups`); a phone gets about 40. The map is taller than the dashboard's (620px, 520px under
  1100px, 440px on a phone), because the page has two panels only.
- **Two switches in the map's title bar**: size by 24h volume or open interest, color by price or open-interest
  change. Open-interest change is a direction too (money in is green, money out is red), capped at ±4% for 1h, ±8%
  for 4h and ±20% for 24h and flat within ±0.5%. A neg-risk market has no open interest here, because its reading
  moves with its price: it is left out when tiles are sized by open interest and is grey when they are colored by
  its change. 7 日 has no open-interest change, so it colors by 24 hours and the bottom strip says so.
- **The grid has no direction, only amounts, so it is grey** (`HeatGrid.tsx`): a cell is the text color mixed into
  the card color, 3% for zero and 8% to 64% in proportion to the row's own largest cell. Not on a square-root scale
  like the map: the cells of one row are mostly within a few times of each other, and a square root would push them
  all to the dark end and flatten the day's rhythm. Each row is compared with itself, so the color shows when a
  category is busy; the totals on the right compare categories. A cell with no reading is hatched, a cell read only in part has an amber
  inset outline and is a lower bound (its total gets ≥), and the bottom strip counts both.
- **A cell is too small for text or a focus stop** (48 columns by up to 12 rows). Its figure is in the tooltip, a
  screen reader reads one sentence per row (the total and the largest cell), and the total column is plain text. A
  category name is a button that picks the category, like the map's group titles.
- **Axis labels** start at their column and run to the next one: every 6 local hours (the date at midnight) for
  hours, every 5th day from the first for days, and none within 5 columns of the right edge (a phone column is under
  7px, and 18:00 needs 5), so a label never runs past the grid. Hours are the visitor's local time; days are UTC days and say so.
- **The filter bar's four controls all apply.** Category picks the map's markets and the grid's rows (its
  subcategories once a category is picked); watchlist only applies to the map alone, since a grid cell covers a
  whole category; the window colors the map; the minimum size is the grid's large-trade floor.
- **Phones.** Unlike the dashboard's heat map this page works on a phone: a grid row puts the name and the total on
  one line and the cells under them across the full width.

## Endgame yield and set sums (`app/yield/`)

`/yield` has two tables. 尾盘年化 lists the markets whose leading side shows 90¢ or more, with what buying that side
at the ask and holding to resolution pays after the taker fee, as a simple annual rate. 加总偏离 lists the
negative-risk events, with what buying or selling one Yes share of every outcome comes to against $1. The numbers
come from `/api/yield` (`lib/yieldBoard.ts`); the page's filtering, figures, number formats and address are
`yieldView.ts` (pure and tested).

- **No direction colors.** A yield or a gap is not a move up or down, and green would read as "buy". The figures
  that matter are bold in the text color (`.yd-strong`: an annualized rate of 10% or more, a positive after-fee
  gap) and a gap that fees eat is muted (`.yd-faint`). Amber is kept for warnings: a proposal that names the other
  side, an event that can still add outcomes, a contested stage of resolution. The after-fee gap's cell bar is a
  `SignedBar` in grey on both sides (`neutral`), centred on 0.
- **The yield curve sits above the endgame table** (`YieldCurve.tsx`, model in `yieldCurve.ts`). A `ScatterChart` of
  the table's rows (it follows the time to end, category and watchlist): days to end across and the after-fee
  annualized rate up, both logarithmic, each range padded a little past its points so none sits on an axis line.
  Points are grey; area is the money within 1¢ of the best ask (no book read is the smallest dot), and an amber ring
  marks what the table tags in amber (a challenged or disputed stage, a proposal for the other side). Names go next
  to the 4 highest rates among points with at least $1K on offer, so a rate propped up by a few dollars is not
  named. Rows past their end time or without a positive rate are counted in the note, not drawn. A click opens the
  market card in a new tab.
- **研究读数 · 不是建议 sits in the title row.** Its `CaveatChip` says what the annualized rate leaves out (a late
  resolution, losing the stake) and that only best prices are read, not the size behind them.
- **The default view hides what tells nothing.** The endgame table lists only markets at least a day from their end
  (a segmented control in its title bar: 1 天以上 / 7 天以上 / 全部): closer than that, a spread of a cent
  annualizes into thousands of percent. 全部 adds the markets past their end, which have no annualized rate and sort
  after the rest. A rate of 10,000% or more prints as ≥10,000%.
- **A second line explains the first**: the return over the fee per share, the ask depth over the dollars at the
  best ask, the ask sum over the buy-all gap, the after-fee gap over the side it comes from. `—` is no reading (a
  book not read in the last 30 minutes, an incomplete set of quotes), and the cell's tooltip says which.
- **Resolution stages use the calendar's tags**, plus 提议五五开 (plain) and 提议的是另一边 (amber) when this site's
  own UMA record says what the proposal names.
- **The filter bar shows category and watchlist only.** Category applies to both tables and the figures above
  them; watchlist only applies to the endgame table, since a set sum covers an event, not a market. The time to end
  and both sorts are this page's own address parameters (`end`, `sort` / `dir`, `ssort` / `sdir`).
- **Phones.** Both tables fold into cards like every `DataTable`; liquidity, the displayed-price sum, open interest
  and the end time are minor columns, off by default.

## All events (`app/events/`)

`/events` lists one row per event: its number of markets, the leading outcome and its price, the set-sum gap of a
negative-risk event, and the whole event's 24-hour volume, open interest and liquidity, with the earliest end. The
numbers come from `/api/events` (`lib/eventsBoard.ts`); the page's filtering, figures and address are `eventsView.ts`
(pure and tested).

- **An event's own figures, not the table's sums.** Volume, open interest and liquidity are gamma's numbers for the
  whole event. The 按事件 view of `/markets` sums the markets in that table, with the event's volume and open interest
  beside them but no leader or set sum. The market count is complete only for a negative-risk event with a set reading; otherwise it counts the
  markets of the snapshot, and when the two differ a second line says how many are in the table (表里 N 个).
- **The leader cell has up to three lines**: the price, then the outcome (a negative-risk event) or the side, and for
  an event with several markets the market it comes from, linked to its market card (muted like the event link under
  a market name, the link color on hover). Each name line clamps at two lines (`.ev-lead`) with the full text in the
  tooltip; a leader picked from the listed markets only says so in its tooltip.
- **Set sums borrow `/yield`'s rules and look.** The after-fee gap is bold in the text color when positive
  (`.ev-strong`) and muted when fees eat it (`.faint`), with 买齐 or 卖齐 under it, and no direction colors. A `—`
  has a tooltip that names the reason: not a negative-risk event, not among the 150 sets read in the last 30 minutes,
  or incomplete quotes.
- **Tags under the name** are `/yield`'s: 负风险 (plain) and 可再加选项 (amber).
- **The filter bar shows category and watchlist only.** Watchlist only lists an event when any of its markets is
  watched, and the category menu counts events. The search box (the same token rule as `/markets`, a `0x` prefix
  matching a market id) and the sort are this page's own address parameters (`q`, `sort` / `dir`).
- **Phones.** The table folds into cards like every `DataTable`; liquidity is a minor column, off by default on a
  phone.

## Whale rankings (`app/whales/`)

`/whales` has five views behind one segmented control: 池内钱包, every wallet in this site's smart-money pool, and
Polymarket's own 日榜 / 周榜 / 月榜 / 总榜, the first 100 of each. The numbers come from `/api/whales`
(`lib/whalesBoard.ts`); the page's filtering, figures, sorts and address are `whalesView.ts` (pure and tested).
Above the views sit two site-wide large-trade panels (`FlowPanels.tsx`, page model `whaleFlowView.ts`, data
`lib/whaleFlow.ts`).

- **The two panels are about the whole site, not the pool.** 大单金额分档 (two fifths of the width) and 鲸鱼时段热力
  (three fifths) sit side by side between the page head and the views, one above the other under 1,100 px. The filter
  bar carries 时间窗 and 最小金额 on this page for them alone: the window sets the span of the size split, the minimum
  size the floor of the grid. 品类 does not reach them, and each panel's tools say which span or floor it shows.
- **The size split is a table with grey share bars**, the way the category tables draw shares: tier, fills,
  dollars, share, and the total in the footer. When the window holds an hour that was not read in full or not
  split, every figure prints with `≥`, and the note under the table says why (the hours before the split began, or
  the hours not read in full) and which local hours it covers.
- **The hours grid is the heat-map page's grey grid** (`HeatGrid` with `gridInk`): a row per weekday from Monday, 24
  columns, colour against the largest cell, hatched where no hour was read, and the day's sum on the right (an
  average day in the 4-week view, `≥` when a cell has no reading). Weekday names come from `Intl`, the fold is the
  visitor's own time zone and the note names it. 4 周平均 / 近 7 天 is a segmented control in the panel, kept in
  component state and not in the URL. A cell's tooltip gives its hour, its figure and how many hours it averages
  (or the date, in the 7-day view).
- **Stale and empty say so.** When the newest whole hour is more than 90 minutes old, an amber callout above the
  panels says when the readings stopped. With no hour at all both panels say there is nothing yet; right after an
  upgrade, the size table waits for its first split hour while the grid already reads the lines filled in for the
  older hours.
- **The wallet map sits under the panels** (`WalletScatter.tsx`, model `walletScatter.ts`, charting item V22): one
  dot per wallet, P&L over 30 (or 7) days across on a symmetric log axis (linear within ±$10k), win rate up the side,
  area for current exposure. Blue (`--ww-series-1`) is the pool and orange (`--ww-series-2`) the official monthly or
  weekly board, the only two categorical hues a scatter uses; a wallet on both is drawn once, blue. Board wallets
  outside the pool have no exposure and take the smallest dot (8 px across, still easy to hit). The axis stops at
  zero on a side with no dots, so the board alone does not leave half the plot empty. Two segmented controls in the
  panel head pick the wallets (池内 / 官方榜 / 两个都看, default both) and the span (default 30 days); component
  state, not the URL. Names go beside the two dots furthest from zero on each side (one each under 440 px), the
  note counts the wallets left out for want of a P&L or a win rate, and a click opens the dossier in a new tab. It
  draws the whole pool and board and follows neither the filter bar nor the search.

- **Green and red are P&L only.** The 7-day, 30-day, net, all-in and board P&L columns use `Toned` (a change
  under 50¢ is flat). The score, win rate, ROI, exposure and main category stay in the text color.
- **This site's view of a board wallet is a name tag, not a state.** 白名单, 池内 and 候选 are grey `Tag`s and 没跟踪 is
  muted text, with this site's score under the tag. Amber is kept for 做市 (a wallet that traded 1,000 or more
  markets), which says its figures are not a directional call, and for the callouts when a board or the holdings
  snapshot has stopped updating.
- **`—` is no reading, and the tooltip says which.** A 7- or 30-day change that the cached reading does not have
  yet, or a curve shorter than 30 days; no exposure because the snapshot never read the wallet (market makers are
  not read, a new pool wallet waits for the next hour) or because it is not in the pool. An exposure read from only
  the 200 largest positions is a lower bound and prints with `≥`.
- **An old reading says how old it is.** A wallet's stats are refreshed on several paths, not on a timer, so when a
  reading is more than 36 hours old the 7- and 30-day cells carry a second line (N 天前读的) and a tooltip with the
  time; the changes run to that moment, not to now.
- **The category filter governs the pool view only.** It matches the main category (the one holding the most of the
  wallet's current value, its share on a second line), and a wallet with no positions is in no category; the menu
  counts wallets. The official boards are site-wide, so on those views the filter does nothing, and the caveat says
  so. There is no watchlist filter: the watchlist lists markets, not wallets. The view, the search box (a word that
  starts with `0x` matches the start of an address, any other word the name) and the sort are this page's own
  address parameters (`v`, `q`, `sort` / `dir`); a view change resets the sort, since the two tables have different
  columns.
- **KPIs follow the view.** The pool view counts the wallets shown, the whitelist among them, their summed exposure
  (`≥` when any part is a lower bound), how many are up and down over 7 days and how many are on an official board;
  a board view counts its rows, how many are in this site's pool or whitelist, the candidates and the summed profit.
- **Phones.** Five buttons do not fit 320 px in one row, so the control wraps (`ds-segmented--wrap`, with narrower
  padding under 400 px). Both tables fold into cards; the all-in P&L, ROI and official-board ranks of the pool view
  and the board volume are minor columns, off by default on a phone.

## Smart-money position map (`app/holdings/HoldingsMap.tsx`)

Charting item V24, at the top of the 按市场 view of `/holdings`, model `holdingsMapView.ts`, data `lib/holdingsMap.ts`.

- **The heat map page's grouped treemap, with a different colour.** Area is the smart money's current value; colour
  is unrealized P&L % (value ÷ cost − 1, the table's cost basis), drawn with `heatTone` at a cap of ±50% and a flat
  band of ±1%: green gains, red losses, grey for flat or no cost. The legend under the map is the heat map page's
  seven swatches with ±50% at the ends.
- **按品类 / 按钱包 in the panel head**, component state only. By category a tile is one side of a market (Yes and No
  holders are separate tiles), grouped by the event's category, up to the 120 largest; by wallet a group is one of the
  12 wallets holding the most (6 under 640 px, so the heading has room for the name), with its 10 largest positions,
  and its heading gives the whole wallet's total and P&L % and opens the dossier.
- **The whole snapshot, not the filters.** It sits under the filter bar but follows none of 持有时长, 最少钱包, 结算进度
  or the search, and its caveat says so; the note counts what was drawn against what the snapshot holds. Tiles open
  the market card in a new tab, with the full name and figures in the tile's title.

## Open interest (`app/oi/`)

`/oi` is the money still sitting in Polymarket, top to bottom: four figures, the site-wide trend (two charts), a table
by category and a table of markets. The numbers come from `/api/oi` (`lib/oiBoard.ts`); the windows, sums, sorts,
address and chart periods are `oiView.ts` (pure and tested), and the chart is `app/charts/LevelChart.tsx` with its
geometry in `levelGeometry.ts` (tested).

- **Four figures.** 全站未平仓量 and PUSD 总量 each carry their change against the reading one window back (the
  window of the filter bar), with a tooltip naming the ten-minute slot compared with; an amber `· 读数停在 HH:MM`
  joins the line once the newest reading is more than 40 minutes old. 列出的二元市场 counts the markets in the table
  (`（筛过的）` when the category or watchlist filter is on), their open interest and its share of the site, and the
  negative-risk markets left out. 这些市场 {w} 增减 is the sum of their changes, with how many read as new money, money
  out and changing hands.
- **A chart is a line over bars, one scale each, no second axis.** The line is the reading in the text colour (75 %
  opacity), its scale padded around its own range rather than starting at zero, broken where a slot has no reading;
  a single reading is a dot. The bars under it are each period's net change, the period's last reading minus the
  previous period's last reading, green up and red down from a zero line, on their own symmetric scale with their
  own label (每小时净变化 / 每天净变化 / 每天净变化（UTC）). A period missing either end has no bar. The two charts
  share one segmented control in the section head (近 24 小时 / 近 7 天 / 近 30 天, plus 全部 after 30 days of
  readings), kept in component state and not in the URL; it opens on 近 24 小时 until there are 3 days of readings,
  then on 近 7 天, so a new install does not show a short stub at the right of a week. Days are the visitor's own
  (the note names the time zone) except in 全部, which uses UTC days and says so in the bar label.
- **Hover and keys pick a period.** Moving over the plot, or the arrow keys once it has focus, shades that period at
  6 % ink, enlarges the dot on its last reading and shows a tooltip: the period (到现在 for the current one), its last
  reading and the change from the period before, or why there is none. The summary above each chart gives the
  span's first and last reading, the change and how many periods rose and fell.
- **The category table is the dashboard's category table.** `.cat-table` with the blue category name that filters
  the page (the same as picking it in the bar; again to clear), a grey share bar of the listed markets' open
  interest, the market count (`N 个市场，M 个可比` when only M have a reading from one window back), the change, and the
  number of markets reading new money and money out (those two columns go under 640 px). It does not follow the
  category or watchlist filter itself.
- **The market table is the shared `DataTable`.** Market (sticky, star, card head), price (minor), open interest,
  change in dollars and percent (toned, flat under 50¢ and 0.05 %), volume over the same span, change ÷ volume
  (minor) and the reading as plain text: readings are words, not colours, since the same rise means different things
  in a thin and a busy market. Sorted by the change, largest first; the reading sorts from new money down to money
  out. `—` is no reading, and the footer says what was missing. The search box and the sort are this page's
  own address parameters (`q`, `sort` / `dir`).
- **What the filter bar does here.** 时间窗 sets the window of every change on the page except the charts, which have
  their own control; 品类 and 只看自选 narrow the market table and the market figures only, never the two site-wide
  figures or the category table. There is no 最小金额: open interest is not split by trade size. The caveat on the
  table says all of this.
- **Stale and empty say so.** An amber callout over the figures when site-wide readings are more than 40 minutes
  old, another when the newest market reading is more than 90 minutes old (markets older than 2.5 hours drop out).
  With no reading at all, the figures print `—` with the reason and each chart and table says what it is waiting
  for.

## Money flow (`app/flow/`)

`/flow` is where large-trade money goes, top to bottom: four figures, the site-wide buys and sells (one chart), a
table by category and a table of markets with two views. The numbers come from `/api/flow` (`lib/flowBoard.ts`);
the sums, shares, sorts, address, chart periods and running total are `flowView.ts` (pure and tested), and the
chart is `TimePanes`: an `updown` pane over a `line` pane.

- **Four figures.** 大单买卖 {w} is the window's taker buys plus sells of the filter bar's minimum size and up, with
  the floor and the fill count under it; 大单买入占比 {w} is the buys' share of that, with the gap in dollars
  (买入比卖出多 / 卖出比买入多); 聪明钱净买入 {w} and 新钱包净买入 {w} are buys minus sells of the two overlays, toned
  green or red (flat under 50¢), with their buys, sells and fills under them. A window with an hour not read in
  full prints `≥` on the dollar figures, and an amber callout says how many hours are missing; another amber
  callout says when the newest whole hour is more than 90 minutes old, and a neutral one when the window starts
  before this site began recording.
- **The chart is buys up, sells down, one scale.** Each period is one bar pair from a zero line: buys in the up
  green above, sells in the down red below, on one symmetric scale (the larger of the two sides), with the pane label 主动买入（往上）· 主动卖出（往下）
  above it. Under it a shorter pane draws the span's running net buying: each period's buys minus sells added up
  from the left, a dashed 0 line, in the text colour, broken where a period has no reading (that period is not added
  either), and the tooltip adds 这一段累计 to the period's rows. Two
  segmented controls in the section head pick the layer (大单 / 聪明钱 / 新钱包; the title names the layer and its
  floor, the minimum size for 大单 and $2,000 for the overlays) and the span (近 24 小时 and 近 7 天 an hour a bar,
  近 30 天 a day a bar in the visitor's own days, 全部 a UTC day a bar once there are more than 30 days), kept in
  component state and not in the URL; it opens on 近 24 小时 until there are 3 days of records, then on 近 7 天. The
  7-day view labels each local midnight, skipping one that would sit closer than 48 px to the next. An hour not read
  in full has no bar (a gap, not 0); a period that is only a lower bound, with an hour not read in full, a part
  before recording began or not over yet, is drawn at 45 % opacity and the legend says what lighter means. The
  summary above the plot gives the span's buys and sells, the buy share, fills, the gap, how many periods had more
  buying than selling and how many hours are missing.
- **Hover and keys pick a period.** Moving over the plot, or the arrow keys once it has focus, shades that period at
  6 % ink and shows a tooltip: the period (到 HH:MM for the last day), buys and sells, the gap, the buy share and
  fills, and why it is a lower bound when it is one; a period with no reading says whether recording had not begun
  or its hours were not read in full.
- **The category table is the dashboard's category table, closed to the site total.** `.cat-table` with the blue
  category name that filters the page (again to clear), the market count and a grey bar of the category's share of
  the site's large trades; then 大单买卖 {w} with that share under it, 买入占比, 净买入 and the two overlays' net buys
  (those two go under 640 px; under 400 px the headers wrap and the cell padding narrows so the four columns fit
  320 px). The footer, in muted text above a rule, adds what the market table does not list: markets that fell out
  of the top 1,000, the smaller markets outside the snapshot dictionary and the short-window markets, then 全站 in
  regular weight, so the rows add up to the site. The table does not follow the category or watchlist filter
  itself.
- **The market table has two views.** A segmented control above it switches 资金流向 and 多空比 (`view=ls` in the
  address; switching resets the sort). 资金流向 lists the markets with fills in the window: price, 大单净流 (flow
  toward the first outcome minus toward the second, toned, the tooltip giving both sides), 大单买卖 with fills (and
  只算了 N 小时 for a market that joined the dictionary inside the window), 买入占比, buys and sells (off by default)
  and the two overlays' net flow; sorted by 大单买卖, largest first. 多空比 lists every market with fills or
  smart-money holdings: the pool's holdings on each side with wallet counts, the share on the first outcome by
  value (by wallets under it), the large-trade flow's share toward the first outcome, and the top 100 holders on
  each side, which is read only when the visitor presses 读取 on that row (读取中…, 读得太勤了 when rate-limited, 没读到
  with 重试 otherwise); a read stays on the page until it is reloaded. Shares are percentages of the first outcome
  (the one in the price column), never colours. `—` is no reading, and the footer says what was missing.
- **What the filter bar does here.** 时间窗 sets the window of the figures, the category table and the market table,
  not the chart, which has its own control; 最小金额 sets the large-trade layer everywhere, the chart included, but
  not the two overlays, which always count fills of $2,000 or more; 品类 and 只看自选 narrow the market table only.
  The caveat on the bar says all of this.
- **Daily net buying by category closes the page.** Under the market table, a `Panel` (大单每天净买入 · 按品类, with the
  minimum size) draws the last 30 UTC days as signed stacked bars (`FlowCatDailyPanel.tsx`): the 4 categories with
  the most large-trade buying and selling over those days in series colours 1–4 and grey 其他 for the rest, each
  layer that day's buys minus sells. The legend gives each layer's total over the days with the sum as its note; a
  day with an hour not read in full is lighter (the note says so), a day with none read is a grey gap, and the
  tooltip lists every layer, the day's total and, on a lighter day, how many of its 24 hours were read. It follows
  最小金额 only.
- **Empty says so.** With no hour read in full, the figures print `—` with 还没有读全的小时 and the chart and the
  market table say what they are waiting for; the 多空比 view still lists the holdings.

## Settlement wipe-outs (`app/wipeouts/`)

`/wipeouts` is the counterpart of an exchange's liquidations page. A prediction market has no leverage and nothing
is liquidated; the nearest thing is settlement, when the losing side's shares go to 0 and the money spent building
those positions is gone. Top to bottom: four figures, the wipe-outs over time (one chart), the category table and
the largest single wipe-outs side by side, and a table of markets. The numbers come from `/api/wipeouts`
(`lib/wipeoutBoard.ts`, local tables only); the lower bounds, sorts, address, category sums and chart periods are
`wipeoutView.ts` (pure and tested), and the chart is `FlowBars` in its one-sided mode.

- **Four figures.** 清零的建仓成本 {w} is the losing side's known entry cost over the window, with the previous span
  of the same length under it (前一段 {v}, or 前一段本站还没开始记录); 结算的市场 {w} counts the markets that settled,
  with the volume floor and how many have no holder list; 被清零的人数 {w} counts the losing holders, with how many
  markets had a full list; 单笔最大的清零 {w} is the largest loss one wallet took in one market, with the wallet and
  the market under it in two lines at most. The window is measured by settlement time and ends at the latest pass
  of the record, not at the visitor's clock, so the figures do not move between two 10-minute passes.
- **`≥` is said, never implied.** A figure is a lower bound when a market's list was full (only the top 100 are
  counted), a market's list was never read, some holders have no known cost (shares from transfers, splits or
  negative-risk conversions), the window reaches back before recording began or across a stretch the engine never
  listed, or markets after the record's cursor are still being read. Each case has its own sentence: an amber
  callout when the record has not completed a pass for 40 minutes and when the window has an unlisted stretch, a
  neutral one when it starts before recording, and the table's footer for the rest. `—` is no reading, not 0: a
  market whose list was never read shows 名单没读到 in its cost cell, not $0.
- **The chart is one-sided and red.** `FlowBars` gained `oneSided`: the zero line sits at the bottom, each period
  is one bar going up, there is no second series and no axis label under the plot. The bars are the down red
  because the money was lost; nothing else on the page is red. 近 24 小时 and 近 7 天 are an hour a bar, 近 30 天 a
  day a bar in the visitor's own days and 全部 a UTC day a bar once there are more than 30 days, all ending at the
  latest pass; it opens on 近 24 小时 until there are 3 days of records, then on 近 7 天. A period before recording
  began, or wholly in an unlisted stretch, has no bar; one only partly recorded (it straddles the start, touches a
  gap, is after the cursor or is not over yet) is drawn lighter, and the tooltip says which. The summary above
  the plot gives the span's total, its markets and holders, and its largest period.
- **Two panels side by side, stacked under 1100 px.** 按品类 is the dashboard's category table (`.cat-table`): the
  blue category name filters the market table (again to clear), with the market count and a grey share bar; then
  清零成本 {w} with its share of the site, 人数 and 没读到名单 (that column goes under 640 px), and the site total in
  the footer above a rule. 单笔最大的清零 lists the 20 largest losses across the site: the wallet (with a grey 两边都有
  tag when it also held the winning side when the list was read), the market with the losing outcome and how long
  ago it settled, and the cost with the shares; the first 10, about the height of the category table, with a button
  for the rest. Under 640 px the wallet column goes and the wallet leads the line under the market name. Neither
  panel follows the category or watchlist filter.
- **The market table** lists every market that settled in the window: the market (star, category, negative-risk,
  event and slug actions as on `/markets`), 结算 (time and how long before the latest pass), 结果 (输：… above,
  赢：… under it), 清零成本 (with 97/100 人有成本 when some costs are unknown), 人数 with the shares under it, 清零最多的
  钱包 (the largest loser and their cost), 份额 (off by default) and 累计成交 (minor). Sorted by 清零成本, largest
  first; the sort and the search are in the address.
- **What the filter bar does here.** 时间窗 sets the window of the figures, both panels and the market table, not the
  chart; 品类 and 只看自选 narrow the market table only; 最小金额 is about the size of a fill and this page has no
  fills, so it is not read. The caveat on the bar says all of this.

## Holder cost distribution on the market card (`app/market/[conditionId]/`)

The market card's 03 持仓透视 section draws the holder list it has already loaded as a cost distribution, the
prediction-market counterpart of an exchange's liquidation heat map (step G8). It sits between the section's
figures and the holder table and reads nothing new from upstream: `costDistribution.ts` holds the buckets, the
what-if and the geometry (pure and tested), and `CostDistribution.tsx` draws a hand-written SVG.

- **One histogram per side, on that side's own price.** The x axis is the outcome's price; each bar is the shares
  whose average entry (entry cost ÷ shares, fees excluded, the P/L column's basis) falls in the bucket. The bucket
  width is the finest of 0.1¢, 0.2¢, 0.5¢, 1¢ and 2¢ that keeps the axis to 50 buckets, so an endgame market at
  97¢ still separates 97.2¢ from 98.6¢ and a spread across 0–100¢ fits; one empty bucket pads each end. The two
  sides sit side by side with a rule between, stacked at 760 px and under.
- **Green above water, red under.** A dark line marks the current price from the same snapshot (the median of
  value ÷ shares across the list), labelled at its top. Bars left of it are green (average at or below the price)
  and bars right of it red (above it); the bucket that holds the price is split, red on top. Text stays in text
  colours: only the bars are red and green.
- **The summary says what is underwater.** The outcome, 现价, 水下 {p} 的份额 · {n} 人 (a share of the listed shares
  that have a cost basis) and 浮亏 (the paper loss at the price). Holders without a cost basis are counted under the
  chart, not drawn.
- **Picking a bucket answers "what if the price got there".** Hover, tap, or focus the chart and use the arrow
  keys. A bucket left of the price reads as the price falling to its lower edge, one right of it as rising to its
  upper edge, and the one holding the price as now. The tooltip gives the bucket's holders and shares, then the
  underwater share at that price, its holders, shares and paper loss, and how many more or fewer than now; a dashed
  line marks the price it assumes.
- **What it is not.** There is no leverage, so nobody underwater is liquidated, and the list is the top 100 per
  side, so the underwater share is the list's, not the market's; the note strip says both. A settled market draws
  no chart: winners redeem and leave the list, so what remains says nothing (the losing side is on `/wipeouts`).

## Volume history (`app/volumeHistory/`)

One chart in three places (step G13): the site-wide one on `/pulse` under the four headline readings, one per
category on `/category/[slug]` above the recent settlements, and the market card's last section, 09 成交额历史. Each
bar is one UTC day of the fills of $2,000 or more that the daily roll-up counted (`market_daily`, the base `/pulse`
reads), so the title, the caveat and the summary all say 单笔 ≥$2k: it is not all of the volume. The numbers come from
`/api/volume` (the site, or `?cat=`) and `/api/market/[conditionId]/volume`; the ranges, the summary and the bars are
`volumeView.ts` (pure and tested), and the chart is `FlowBars` in its one-sided mode with stacked segments.

- **Three greys, whales at the bottom.** Volume has no direction, so the tiers are grey and never red or green: the
  text colour mixed into the surface at 90 % for ≥ $50k, 70 % for $10k–50k and 50 % for $2k–10k, darker for bigger
  fills, in both themes. A browser without `color-mix` draws all three in the dashed-border grey and the figures are
  still in the tooltip. The whale tier sits on the baseline so its share compares from day to day. Segments split the
  bar by their dollars, with a 1 px gap under every one but the top one when it is taller than 2 px. A legend sits
  under the summary, and the tooltip repeats the tiers with the same swatches.
- **The summary.** {range}单笔 ≥$2k 的成交 with the range's total (`≥` when a day is missing or partial); 日均 over the
  days with a reading for the site and a category, 有成交的天 for a market; ≥$50k 占; and 最近一天 {date} with its
  amount and how it compares with the average of the 7 days with a reading before it (only when at least 3 of them
  have one and their average is above 0).
- **Ranges.** 近 30 天, 近 90 天 and 全部, each offered only when shorter than the history, so three weeks of history
  shows no switch. It opens on the shortest range with any fill, so a market quiet for a month does not open on a
  row of empty days. The switch is in the panel's head on `/pulse` and the category page and on a row of its own
  above the chart on the market card; it is component state, not in the address.
- **Unknown is not zero.** A day with no roll-up (the engine was down: the daily aggregation only ever builds
  yesterday, so a missed day stays missing) has no bar, and its tooltip says 这一天没有汇总（引擎停过），不知道. A day
  with a roll-up and no such fill has no bar either, and says 这一天没有单笔 ≥$2k 的成交. A day whose window did not
  cover the whole day (cut at the page limit, or not reaching midnight) is drawn at the partial opacity and its
  amounts carry `≥`. The note under the chart counts both in the range, and a market's 全部 says which day it starts
  from: the first day the market had such a fill, or the first day of the roll-up.
- **The tooltip.** The UTC date with its weekday; the day's total; the three tiers with amount and share; fills with
  markets (fills with wallets, then the largest fill, for a market); for the site and a category, the part from 5-
  and 15-minute up/down markets, which are counted here; and the lower-bound line.
- **A tap keeps the reading.** `FlowBars` now sets the cursor on pointer down and clears it on pointer leave only
  for a mouse, as the cost distribution already did, so on a phone a tap's tooltip stays until focus leaves the
  chart; a pointer cancel (the finger started a scroll) clears it, in both charts. This applies to `/flow` and
  `/wipeouts` too.
- **A category follows the event,** as on the category pages: a market whose event has no `event_category` row is in
  no category and a row without one is 其他, so the categories can add up to less than the site. The caveat says so,
  and the panel does not follow the filter bar.

## Search (`app/search/`)

Search is in the top bar of every page. It answers one request, "take me to this market, event or
wallet", from a pasted link or address or from a name.

- **The entry is a button that looks like an input** (`SearchEntry`, `.search-pill`), between the brand
  and the nav. It takes whatever room that gap has, up to 320px, and picks its label by its own width
  with a container query, not by the window's. The gap depends on the language, on whether the visitor
  is signed in, on how long the account name is and on whether the page is wide. From 200px it reads
  搜索市场、事件、钱包, from 96px 搜索 with the `/` key, from 72px 搜索 without the key, and under that it
  is a 32px square with the magnifier. English switches at 272px, 114px and 90px. Each threshold is the
  width the label needs plus at least 6px. The tier without the key came with the 资金 nav group
  (2026-11-11): on an ordinary page at desktop widths it is what a signed-in Chinese visitor and a
  signed-out English visitor see. A browser without container queries shows the square, which still
  opens the panel.
- **Three ways to open the panel**: a click, `/` (not while the cursor is in a field), and `Ctrl+K`,
  which also closes it. On a Mac only `⌘K` counts, because `Ctrl+K` there deletes to the end of the line
  inside a field. The rule is `shortcutAction` in `searchView.ts`.
- **The panel** (`SearchPalette`) is drawn in a portal on `<body>` at `z-index: 1100`, above `Modal`
  (1000). On a desktop it sits 12vh from the top and is 640px wide at most. On a phone it sits against
  the top edge and leaves the lower half of the screen to the keyboard. The input is 16px, because iOS
  zooms the page when a smaller field takes focus.
- **Keyboard and focus.** The input is a `combobox` that controls a `listbox`. The arrow keys move the
  selected row and wrap around, Enter opens it and Esc closes the panel. Tab stays inside the panel and
  stops only at the input, the close button and a 重试 button when there is one. Focus returns to the
  entry when the panel closes. The page behind does not scroll: `lockPageScroll` in `app/scrollLock.ts`
  is one counted lock shared with `NavSheet`, because two locks that each save and restore `overflow`
  undo each other in the wrong order when the sheet and the panel overlap.
- **Every row is a link** built from the pieces this site recognized (`searchInputHref` and the
  validators in `lib/searchRules.ts`). Pasted text, and an id that came back from an API, never becomes
  an address as it arrived. A plain click closes the panel. Ctrl-click and middle-click open a new tab
  and leave the panel open.
- **Row order**: the page a pasted string names, then events, markets (with a "see all N" row into
  `/markets` when more matched than are listed), wallets, and last the row that asks Polymarket about a
  slug. When Polymarket's answer arrives under a list of local results, the selection moves to its first
  row and the list scrolls to it. Without that the answer lands below the fold and the click looks as if
  it did nothing.
- **While the next result is on its way, the previous rows stay** and fade to 55% after 200ms. Clearing
  the list on every keystroke makes it flicker.
- **The copy names the scope.** Name search covers the 1,000 markets of the latest snapshot round. The
  empty state, the footer and the "nothing found" line all say "the 1,000 largest markets by volume",
  and the last one adds that a market outside them still opens from its link. A profile link that
  carries only a username gets a sentence that says so, not an empty list.
- **Color.** The selected row is `--ww-link-bg-active`. A matched word is bold and keeps its color: a
  highlight color would give blue or amber a third meaning.
- **On a phone** the key hints in the footer are hidden, the footer collapses when it has nothing to
  say, and the placeholder is a shorter sentence. A focused input cuts a long placeholder in the middle
  of a character: browsers add the ellipsis only after the field loses focus.

## Responsive behavior

| Width   | Change                                                                                                                                                                                                                                                                            |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ≤1079px | The topbar clock and the separator before it are hidden (the English topbar shows the clock only in its drawer row)                                                                                                                                                               |
| ≤940px  | The topbar becomes one 56px row (`--h-nav`), and navigation moves into a bottom sheet (`NavSheet`) opened from 菜单. English does this from ≤1110px. The search entry becomes a 36px square to the left of the menu button. The theme setting is a row at the bottom of the sheet |
| ≤340px  | The topbar wordmark drops to 16px and the gaps between topbar items to 6px, so the drawer row fits a 320px phone (it was 12px too wide, so every page scrolled sideways)                                                                                                          |
| ≤640px  | The page title drops to `--t-xl`                                                                                                                                                                                                                                                  |
| ≤640px  | Tables fold into one card per row. A cell is a label and value on one line; `col-block` puts the label above                                                                                                                                                                      |
| ≤640px  | `kpi--fill-odd`: an odd last KPI cell spans the row instead of leaving an empty grey cell                                                                                                                                                                                         |
| ≤860px  | `kpi--four`: a strip of exactly four KPI cells is 2 × 2 (from 641px) instead of wrapping 3 + 1 with a grey hole                                                                                                                                                                   |
| ≤640px  | `DataTable` rows fold into cards of three cells across, label above value, and `minor` columns are off by default                                                                                                                                                                 |
| ≤640px  | Filter-bar dividers (`.filter-bar__divider`) are hidden; market card section notes take their own line                                                                                                                                                                            |
| ≥1240px | `kpi--six`: six KPI cells in one row. From 641px to 1239px they are 3 × 2, and on a phone 2 × 3                                                                                                                                                                                   |
| ≤1099px | Dashboard: the row of three panels becomes two, with the feed across the full width under them. The row of two stacks                                                                                                                                                             |
| ≤640px  | The site-wide filter bar folds into one row: a 筛选 button with a count and a summary line; the controls open under it                                                                                                                                                            |
| ≤640px  | Dashboard: one column. The category, heat-map and next-24-hours panels (`.ov-desktop`) are hidden. Panels lose their fixed height, and only the feed keeps a scroll frame (460px). The table preview draws its first 10 cards                                                     |

**The topbar's spare room belongs to the search entry.** The bar's width follows the content column,
not the window: 1080px of content on an ordinary page at any window width from 1120px up, and up to
1360px on a wide page. So an ordinary page is the tight case at every width.

The nav has had six entries since 2026-11-11: 总览 as the only direct link, then the groups 市场, 资金,
鲸鱼, 信号与战绩 and 帮助 (`app/nav.ts`; 资金 joined the 2026-11-10 five once 未平仓量, 资金流向 and
尾盘年化与加总偏离 were up, and 结算清零 became its fourth page the same day, which changes only the
dropdown). Each entry has 8px of side padding in both languages, which makes the nav
391px wide in Chinese and 528px in English. The gap between the brand and the nav goes to the search
entry (see Search above), which shows as much of itself as fits. The room it gets and the label that
fits, measured on 2026-11-11 on an ordinary page (`/trades`) with the dot green and 实时 showing, which
is the widest the clock gets:

| Language | Window                     | Signed out           | Signed in, a 12-character name |
| -------- | -------------------------- | -------------------- | ------------------------------ |
| Chinese  | 941px                      | 105px, 搜索          | 47px, icon only                |
| Chinese  | 1000px                     | 164px, 搜索          | 106px, 搜索                    |
| Chinese  | 1079px                     | 243px, long label    | 185px, 搜索                    |
| Chinese  | 1080px (the clock appears) | 101px, 搜索          | 42px, icon only                |
| Chinese  | ≥1120px                    | 141px, 搜索          | 82px, 搜索, no key             |
| English  | 1111px                     | 89px, icon only      | 47px, icon only                |
| English  | ≥1120px                    | 98px, Search, no key | 56px, icon only                |

On a wide page (`/markets`) the entry shows the long label from a 1240px window in Chinese and from
1340px in English, signed in (signed out a little earlier), and reaches its 320px cap from 1400px in
both languages, signed in or out.

The breakpoints were set from these numbers:

- **8px of nav padding in both languages.** Chinese had 12px above 1100px. The 40px this freed let a
  signed-out Chinese visitor read the long label from 1120px up while the nav had five entries; with
  资金 it reads 搜索 there.
- **The clock gives way at 1079px** (it was 1060px). The clock and its separator take 143px. It was set
  for the five-entry nav, where a signed-in visitor's entry at 1080px was 97px, one pixel more than 搜索
  needs. With 资金 it is 42px there: the icon, with the 12-character name whole.
- **The Chinese drawer starts at 940px** (it was 900px). With 资金 a signed-in visitor's name is cut from
  901px to 925px. At 941px a 12-character name is whole and the entry has 47px for its icon.
- **The English drawer starts at 1110px**: it was 1110px for the six direct links before 2026-11-10,
  1040px for the five-entry nav, and is 1110px again with 资金 (Money, about 78px). At 1041px even
  Sign in was cut, and a 12-character name stays whole only from 1096px. At 1111px a signed-in visitor
  with a 12-character name has 47px for the entry's icon. The English bar has no clock: its nav is 137px
  wider than the Chinese one, and the clock does not fit beside it.
- **No seventh top entry** (2026-12-17, T29). The perpetuals pages were to get their own group once there
  were three. The English bar's content is capped at 1080px, and at 1111px a signed-in visitor already has
  only 47px for the search entry, so one more dropdown (Perps, about 70px) fits at no window width. The
  perpetuals pages sit at the end of 资金 instead.

What gives way, in order: the search entry (long label, short label, short label without the `/` key,
icon, never under 32px), then the account button. Signed in, that button shows the account name, which
can be 32 characters long. When the row is short the name is cut with an ellipsis (the full name is in
the tooltip) before the nav is squeezed. With a 24-character name the entry on an ordinary page is the
icon at nearly every width (in Chinese 搜索 shows just before the clock appears), and the button is cut
to between 113px and 180px. Anything added to the topbar has to be measured at these widths, in both
languages, signed in and signed out, on an ordinary page.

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
- **Functional icons.** The row actions are still glyphs (⧉ ↗). A single line-icon set was proposed but
  not adopted. The theme button (2026-11-10) is the first control drawn with line icons: sun, moon and
  monitor, as inline SVG with `stroke="currentColor"` in `app/theme.tsx`. A new icon-only control should
  follow that form.
- **The impeccable detector.** Its deterministic rules have not been run against this repository yet,
  because the cloud environment could not download its binary. Run it locally before the next design
  review.
