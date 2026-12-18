import type { DataMarketHistory } from "../../lib/dataApi";
import { DATA_INTERVAL_SEC, type DataInterval } from "../../lib/dataApiRules";
import {
  EMBED_PALETTE,
  embedShell,
  escapeHtml,
  type EmbedTheme,
} from "../../lib/embedCards";
import type { OiGlobal } from "../../lib/oiBoard";
import { OI_CHART_RANGES, type OiChartRange } from "../../lib/oiRules";
import {
  levelGeometry,
  tickEvery,
  xScale,
  type LevelGeometry,
  type LevelLayout,
  type LevelPoint,
} from "../charts/levelGeometry";
import {
  centsChange,
  pctChange,
  priceCents,
  signedUsdShort,
  usdShort,
} from "../format";
import {
  indexChangeText,
  indexChartModel,
  indexValueText,
  type IndexChartRange,
} from "../indices/indexView";
import { chartModel, chartSummary, type LocalDays } from "../oi/oiView";
import type { IndexDef } from "../../lib/indexLabels";

// 可嵌入的走势图卡(Coinglass 方向第四期 G31,2026-11-12):一个市场的价格走势
// (/embed/market/[conditionId])、全站未平仓量(/embed/oi)。和 lib/embedCards.ts 那三张卡
// 同一套纪律:自包含 HTML、内联样式、零脚本、英文、带署名回链、?theme=dark 是深色版。
//
// 画法:
//   - 线和柱的几何用站内同一份 levelGeometry(未平仓量页的两张走势图也是它);全站未平仓量
//     的线和柱直接用那一页的 chartModel,两处画的是同一份数。
//   - SVG 按 viewBox 横向铺满 iframe(preserveAspectRatio="none",线宽不跟着拉伸),
//     字都写在 SVG 外面的 HTML 里、按百分比定位:iframe 多宽字都不糊、不挤。
//   - 没读数的时段断开,不画成 0;本站开始记录之前那一段不画,卡上写从哪天开始记录。
//   - 悬停提示靠 SVG 的 <title>(浏览器自己的提示框),一段一个,不用脚本。
//   - 服务端不知道看的人在哪个时区:按天的柱和横轴的日子都按 UTC,卡上写着。
// 取数只读本地表(行情序列、全站未平仓量),一次都不打上游:嵌入卡每被看一次就是一个请求。

export type EmbedRange = OiChartRange;
export const EMBED_RANGES: readonly EmbedRange[] = OI_CHART_RANGES;

/** ?range= 的值;不认得或者没给是 null(由路由按记录长短挑默认那一档)。 */
export function parseEmbedRange(v: string | null): EmbedRange | null {
  return EMBED_RANGES.find((r) => r === v) ?? null;
}

const HOUR = 3_600;
const DAY = 86_400;
/** 行情快照和全站读数的最小格。 */
const SLOT = 300;

/** 按 UTC 分日子。 */
export const utcDays: LocalDays = {
  start: (ts) => Math.floor(ts / DAY) * DAY,
  add: (dayStart, n) => dayStart + n * DAY,
};

/** 市场卡的四档区间 → 读哪种粒度、读多少天。「全部」是日线,读数从第一根画起。 */
export function marketRangeQuery(range: EmbedRange): {
  interval: DataInterval;
  days: number;
} {
  if (range === "1d") return { interval: "5m", days: 1 };
  if (range === "7d") return { interval: "1h", days: 7 };
  if (range === "30d") return { interval: "1h", days: 30 };
  return { interval: "1d", days: 3650 };
}

/** 横轴上的一段(一小时或一个 UTC 日)和悬停时写的那句话。 */
export interface ChartSpan {
  t0: number;
  t1: number;
  tip: string;
}

export interface MarketLine {
  from: number;
  to: number;
  line: (LevelPoint | null)[];
  spans: ChartSpan[];
  unit: "hour" | "utcDay";
  first: LevelPoint | null;
  last: LevelPoint | null;
  lo: number | null;
  hi: number | null;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** 「Nov 12」(UTC)。 */
export function utcDayText(sec: number): string {
  const d = new Date(sec * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** 「Nov 12, 2026」(UTC)。 */
export function utcDateText(sec: number): string {
  return `${utcDayText(sec)}, ${new Date(sec * 1000).getUTCFullYear()}`;
}

/** 「03:00」(UTC)。 */
export function utcClockText(sec: number): string {
  const d = new Date(sec * 1000);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function rangeText(range: EmbedRange, from: number): string {
  if (range === "1d") return "last 24 hours";
  if (range === "7d") return "last 7 days";
  if (range === "30d") return "last 30 days";
  return `since ${utcDateText(from)}`;
}

/**
 * 一个市场的价格线:按这一档的粒度一格一格走,没读数的格把线断开。小时线、日线的收盘
 * 画在这一根最后一个 5 分钟格上,5 分钟快照画在它自己那一格上。
 */
export function marketLine(
  h: DataMarketHistory,
  range: EmbedRange,
  interval: DataInterval,
): MarketLine | null {
  if (!h.window) return null;
  const step = DATA_INTERVAL_SEC[interval];
  const to = h.window.to;
  const from =
    range === "all"
      ? Math.max(h.window.from, h.points[0]?.ts ?? to - step)
      : h.window.from;
  const byTs = new Map(h.points.map((p) => [p.ts, p.close]));
  const drawAt = (ts: number) =>
    interval === "5m" ? ts : Math.min(ts + step - SLOT, to - SLOT);

  const line: (LevelPoint | null)[] = [];
  for (let t = from; t < to; t += step) {
    const v = byTs.get(t) ?? null;
    if (v == null) {
      if (line.length > 0 && line[line.length - 1] != null) line.push(null);
      continue;
    }
    line.push({ t: drawAt(t), v });
  }
  while (line.length > 0 && line[line.length - 1] == null) line.pop();
  const pts = line.filter((p): p is LevelPoint => p != null);

  const unit = range === "1d" ? "hour" : "utcDay";
  const spanStep = unit === "hour" ? HOUR : DAY;
  const spans: ChartSpan[] = [];
  let prev: number | null = null;
  for (let s = Math.floor(from / spanStep) * spanStep; s < to; s += spanStep) {
    const t0 = Math.max(s, from);
    const t1 = Math.min(s + spanStep, to);
    let close: number | null = null;
    for (const p of pts) if (p.t >= t0 && p.t < t1) close = p.v;
    const when =
      unit === "hour"
        ? `${utcDayText(s)} ${utcClockText(s)}–${utcClockText(s + HOUR)} UTC`
        : `${utcDayText(s)} (UTC)`;
    const change =
      close != null && prev != null ? ` · ${centsChange(close - prev)}` : "";
    spans.push({
      t0,
      t1,
      tip:
        close == null
          ? `${when} · no reading`
          : `${when} · ${priceCents(close)}${change}`,
    });
    // 和未平仓量的柱同一条:变化只跟紧挨着的前一段比,前一段没读数就不写。
    prev = close;
  }

  const vals = pts.map((p) => p.v);
  return {
    from,
    to,
    line,
    spans,
    unit,
    first: pts[0] ?? null,
    last: pts[pts.length - 1] ?? null,
    lo: vals.length > 0 ? Math.min(...vals) : null,
    hi: vals.length > 0 ? Math.max(...vals) : null,
  };
}

/* ---------------------------------------------------------------- 画 */

/** viewBox 的宽(横向会被拉伸到 iframe 的宽,只是个比例尺)。 */
const VIEW_W = 1000;
/** 估计的画图区宽度(像素):只用来挑横轴隔几段写一个字。 */
const ASSUMED_PLOT_PX = 480;
const MIN_TICK_GAP_PX = 72;
const HOUR_TICK_STEPS = [1, 2, 3, 6, 12];
const DAY_TICK_STEPS = [1, 2, 7, 14, 30, 60, 91, 182, 365];

function layout(withBars: boolean): LevelLayout {
  return {
    width: VIEW_W,
    lineH: 120,
    barH: withBars ? 44 : 0,
    gap: withBars ? 14 : 0,
    padL: 0,
    padR: 0,
    padT: 8,
    axisH: 4,
  };
}

/** 走势图卡多出来的样式(接在 embedShell 的共用样式后面)。 */
function chartCss(theme: EmbedTheme): string {
  const p = EMBED_PALETTE[theme];
  return `
  .head{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;margin:0 0 8px}
  .big{font-size:20px;font-weight:600;line-height:1.2}
  .chart{margin-right:52px}
  .plot{position:relative}
  .plot svg{display:block;width:100%;overflow:visible}
  .hv{fill:transparent}
  .hv:hover{fill:${p.hover}}
  .ylab{position:absolute;left:100%;margin-left:6px;transform:translateY(-50%);font-size:11px;white-space:nowrap;color:${p.muted}}
  .xaxis{position:relative;height:16px;margin-top:4px;font-size:11px;color:${p.muted}}
  .xlab{position:absolute;top:0;transform:translateX(-50%);white-space:nowrap}
  .xlab.l{transform:none}
  .xlab.r{transform:translateX(-100%)}
  .cap{font-size:11px;margin-top:6px}`;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;
const pct = (x: number): string => `${r1((x / VIEW_W) * 100)}%`;

interface PlotSpec {
  geo: LevelGeometry;
  from: number;
  to: number;
  spans: readonly ChartSpan[];
  unit: "hour" | "utcDay";
  /** 上格纵轴写字的两个读数(最高、最低)。 */
  hi: { v: number; text: string } | null;
  lo: { v: number; text: string } | null;
  /** 下格的刻度(有柱的时候)。 */
  barText: ((v: number) => string) | null;
  ariaLabel: string;
}

function plotHtml(spec: PlotSpec, theme: EmbedTheme): string {
  const p = EMBED_PALETTE[theme];
  const g = spec.geo;
  const H = g.height;
  const x = xScale(spec.from, spec.to, g.x0, g.x1);
  const yOf = (v: number) =>
    g.lineBottom - ((v - g.lo) / (g.hi - g.lo)) * (g.lineBottom - g.lineTop);
  const parts: string[] = [];
  const labels: string[] = [];
  const grid = (y: number) =>
    `<line x1="0" x2="${VIEW_W}" y1="${r1(y)}" y2="${r1(y)}" stroke="${p.border}" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
  const ylab = (y: number, text: string) =>
    `<span class="ylab" style="top:${r1((y / H) * 100)}%">${escapeHtml(text)}</span>`;

  // 上格:最高、最低两个读数各一条淡线和一个字(挨得太近只写最高)。
  if (spec.hi) {
    const yHi = yOf(spec.hi.v);
    parts.push(grid(yHi));
    labels.push(ylab(yHi, spec.hi.text));
    if (spec.lo) {
      const yLo = yOf(spec.lo.v);
      if (yLo - yHi >= 16) {
        parts.push(grid(yLo));
        labels.push(ylab(yLo, spec.lo.text));
      }
    }
  }
  // 下格:零线和对称刻度,柱涨绿跌红,0 是灰。
  if (spec.barText && g.bars.length > 0) {
    parts.push(grid(g.barMid));
    labels.push(ylab(g.barTop, spec.barText(g.barMax)));
    labels.push(ylab(g.barBottom, spec.barText(-g.barMax)));
    for (const b of g.bars) {
      const fill = b.sign > 0 ? p.up : b.sign < 0 ? p.down : p.muted;
      parts.push(
        `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${fill}"/>`,
      );
    }
  }
  // 点很密(近 30 天的小时线有 720 个点)时线细一点,窄的 iframe 里不糊成一团。
  const points = g.paths.reduce((n, d) => n + d.split(" ").length, 0);
  const stroke = points > 300 ? 1.5 : 2;
  for (const d of g.paths) {
    parts.push(
      `<path d="${d}" fill="none" stroke="${p.fg}" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
    );
  }
  for (const d of g.dots) {
    parts.push(
      `<path d="M${d.x},${d.y}h0" fill="none" stroke="${p.fg}" stroke-width="5" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`,
    );
  }
  // 悬停:一段一块透明的竖条,提示框是浏览器自己的(<title>)。
  for (const s of spec.spans) {
    const x0 = x(s.t0);
    const w = Math.max(0, x(s.t1) - x0);
    parts.push(
      `<rect class="hv" x="${r1(x0)}" y="0" width="${r1(w)}" height="${H}"><title>${escapeHtml(s.tip)}</title></rect>`,
    );
  }

  // 横轴:从最后一段往前数,每隔几段写一个字;小时写整点,日子写在那一天中间。
  const n = spec.spans.length;
  const every = tickEvery(
    n,
    ASSUMED_PLOT_PX,
    MIN_TICK_GAP_PX,
    spec.unit === "hour" ? HOUR_TICK_STEPS : DAY_TICK_STEPS,
  );
  const ticks: string[] = [];
  spec.spans.forEach((s, i) => {
    if ((n - 1 - i) % every !== 0) return;
    // 第一段可能被区间起点截掉一头:按它所在的那个整点、那一天写字。
    const at =
      spec.unit === "hour"
        ? Math.floor(s.t0 / HOUR) * HOUR
        : Math.floor(s.t0 / DAY) * DAY;
    const t = spec.unit === "hour" ? at : (s.t0 + s.t1) / 2;
    if (t < spec.from || t > spec.to) return;
    const px = x(t);
    const side = px < VIEW_W * 0.06 ? " l" : px > VIEW_W * 0.94 ? " r" : "";
    const text = spec.unit === "hour" ? utcClockText(at) : utcDayText(at);
    ticks.push(
      `<span class="xlab${side}" style="left:${pct(px)}">${escapeHtml(text)}</span>`,
    );
  });

  return `<div class="chart"><div class="plot" style="height:${H}px">
<svg viewBox="0 0 ${VIEW_W} ${H}" preserveAspectRatio="none" height="${H}" role="img" aria-label="${escapeHtml(spec.ariaLabel)}">${parts.join("")}</svg>${labels.join("")}
</div><div class="xaxis">${ticks.join("")}</div></div>`;
}

function toneOf(v: number | null): "up" | "down" | "muted" {
  return v == null || v === 0 ? "muted" : v > 0 ? "up" : "down";
}

/* ---------------------------------------------------------------- 市场 */

export interface MarketEmbedInput {
  history: DataMarketHistory;
  range: EmbedRange;
  interval: DataInterval;
}

/** /embed/market/[conditionId] —— 一个市场第一个结果的价格走势。 */
export function renderMarketChartEmbed(
  input: MarketEmbedInput,
  opts: { theme: EmbedTheme; baseUrl: string },
): string {
  const host = new URL(opts.baseUrl).host;
  const h = input.history;
  const name = h.title || h.slug || h.conditionId;
  const href = `${opts.baseUrl}/market/${h.conditionId}`;
  const outcome = h.outcome0 || "First outcome";
  const m =
    h.status === "ok" ? marketLine(h, input.range, input.interval) : null;

  let inner: string;
  if (h.status === "none") {
    inner = `<p class="title">WhaleWatch · market price</p>
<p class="muted">This market is not in this site's records: only the top 1,000 Polymarket markets by 24-hour volume are recorded, and short-window markets are not.</p>`;
  } else if (!m || m.last == null || m.first == null) {
    inner = `<p class="title">${escapeHtml(name)}</p>
<p class="muted">No price readings in this range yet.</p>`;
  } else {
    const geo = levelGeometry(m.from, m.to, m.line, [], layout(false));
    const change = m.last.v - m.first.v;
    const what =
      input.interval === "5m"
        ? "5-minute snapshots"
        : input.interval === "1h"
          ? "hourly closes"
          : "daily closes";
    // 不晚于画出来的第一个点:线比「开始记录」还早的话(日线桶从 UTC 零点算,或者库里有
    // 补进来的老数据),这句话就和图对不上了。
    const since = Math.min(
      Math.max(h.firstSeen ?? 0, h.recordedSince ?? 0),
      m.first.t,
    );
    // 区间左边至少空出一段(一小时或一天)才写:不然和标题里的区间是一回事。
    const spanSec = m.unit === "hour" ? HOUR : DAY;
    const recorded =
      since >= m.from + spanSec
        ? ` · Recorded since ${utcDateText(since)}`
        : "";
    const plot = plotHtml(
      {
        geo,
        from: m.from,
        to: m.to,
        spans: m.spans,
        unit: m.unit,
        hi: m.hi == null ? null : { v: m.hi, text: priceCents(m.hi) },
        lo: m.lo == null ? null : { v: m.lo, text: priceCents(m.lo) },
        barText: null,
        ariaLabel: `${outcome} price, ${rangeText(input.range, m.from)}: from ${priceCents(m.first.v)} to ${priceCents(m.last.v)} (${centsChange(change)})`,
      },
      opts.theme,
    );
    inner = `<p class="title">${escapeHtml(name)}</p>
<div class="head"><span class="muted">${escapeHtml(outcome)}</span><span class="big">${priceCents(m.last.v)}</span><span class="${toneOf(change)}">${centsChange(change)}</span><span class="muted">${escapeHtml(rangeText(input.range, m.from))}</span></div>
${plot}
<div class="cap muted">Price of “${escapeHtml(outcome)}” on Polymarket (0–100¢ is the market's probability), from this site's ${what}. Gaps are times with no snapshot, not zero${recorded} · Data through ${utcClockText(m.to)} UTC, ${utcDateText(m.to)}.</div>`;
  }
  return embedShell(
    opts.theme,
    `WhaleWatch · ${name}`,
    inner,
    href,
    host,
    chartCss(opts.theme),
  );
}

/* ---------------------------------------------------------------- 全站未平仓量 */

/** /embed/oi —— 全站未平仓量:一条线是读数,下面的柱是每一段的净变化(和 /oi 页同一份)。 */
export function renderOiChartEmbed(
  g: OiGlobal,
  opts: {
    theme: EmbedTheme;
    baseUrl: string;
    range: EmbedRange;
    nowSec: number;
  },
): string {
  const host = new URL(opts.baseUrl).host;
  const model = chartModel(g, "oi", opts.range, opts.nowSec, utcDays);
  const s = chartSummary(model);
  const title = "WhaleWatch · Polymarket open interest";

  let inner: string;
  if (s.first == null || s.last == null) {
    inner = `<p class="title">${title}</p>
<p class="muted">No open-interest readings in this range yet.</p>`;
  } else {
    const geo = levelGeometry(
      model.from,
      model.to,
      model.line,
      model.periods,
      layout(true),
    );
    const vals = model.line
      .filter((p): p is LevelPoint => p != null)
      .map((p) => p.v);
    const hi = Math.max(...vals);
    const lo = Math.min(...vals);
    const hourly = model.unit === "hour";
    const spans: ChartSpan[] = model.periods.map((p) => {
      const when = hourly
        ? `${utcDayText(p.t0)} ${utcClockText(p.t0)}–${utcClockText(p.t1)} UTC`
        : `${utcDayText(p.t0)} (UTC)`;
      const change = p.change == null ? "" : ` · ${signedUsdShort(p.change)}`;
      return {
        t0: Math.max(p.t0, model.from),
        t1: Math.min(p.t1, model.to),
        tip:
          p.close == null
            ? `${when} · no reading`
            : `${when} · ${usdShort(p.close)}${change}${p.open ? " (so far)" : ""}`,
      };
    });
    const plot = plotHtml(
      {
        geo,
        from: model.from,
        to: model.to,
        spans,
        unit: hourly ? "hour" : "utcDay",
        hi: { v: hi, text: usdShort(hi) },
        lo: { v: lo, text: usdShort(lo) },
        barText: (v) => signedUsdShort(v),
        ariaLabel: `Polymarket open interest, ${rangeText(opts.range, model.from)}: from ${usdShort(s.first.v)} to ${usdShort(s.last.v)} (${signedUsdShort(s.change)})`,
      },
      opts.theme,
    );
    const pctText = s.pct == null ? "" : ` (${pctChange(s.pct)})`;
    const recorded =
      g.since != null && g.since >= model.from + (hourly ? HOUR : DAY)
        ? ` · Recorded since ${utcDateText(g.since)}`
        : "";
    const level = g.oi
      ? ` · Last reading ${utcClockText(g.oi.at)} UTC, ${utcDateText(g.oi.at)}${g.oi.stale ? " (stale)" : ""}`
      : "";
    inner = `<p class="title">${title}</p>
<div class="head"><span class="big">${usdShort(s.last.v)}</span><span class="${toneOf(s.change)}">${signedUsdShort(s.change)}${pctText}</span><span class="muted">${escapeHtml(rangeText(opts.range, model.from))}</span></div>
${plot}
<div class="cap muted">Total open interest across Polymarket, read every 10 minutes. Bars are the net change per ${hourly ? "hour" : "UTC day"}; gaps are times with no reading, not zero${recorded}${level}.</div>`;
  }
  return embedShell(
    opts.theme,
    "WhaleWatch · Polymarket open interest",
    inner,
    `${opts.baseUrl}/oi`,
    host,
    chartCss(opts.theme),
  );
}

/* ---------------------------------------------------------------- 指数 */

function indexRangeText(range: IndexChartRange, from: number): string {
  if (range === "30d") return "last 30 days";
  if (range === "90d") return "last 90 days";
  return `since ${utcDateText(from)}`;
}

/**
 * /embed/index/[id] —— 一个指数每天定稿的值（Y27，T17）。一天一个点，缺的天断开；值和指数页、CSV、
 * 数据接口读同一个函数（lib/indexBoard.ts readIndexDetail），写法和指数页同一份（indexValueText）。
 */
export function renderIndexChartEmbed(
  input: {
    def: IndexDef;
    /** 范围的名字：全站是 null，品类写品类名。 */
    scopeName: string | null;
    points: readonly { day: string; value: number | null }[];
  },
  opts: { theme: EmbedTheme; baseUrl: string; range: IndexChartRange },
): string {
  const host = new URL(opts.baseUrl).host;
  const def = input.def;
  const name = input.scopeName
    ? `${def.nameEn} · ${input.scopeName}`
    : def.nameEn;
  const title = `WhaleWatch · ${name}`;
  const m = indexChartModel(input.points, opts.range);
  const style = { unit: def.unit, signed: def.signed };
  const compact = { ...style, compact: true };

  let inner: string;
  if (!m || m.first == null || m.last == null) {
    inner = `<p class="title">${escapeHtml(title)}</p>
<p class="muted">No values in this range yet. Each day is frozen once, the next day at ${pad2(Math.floor(def.freezeAtMin / 60))}:${pad2(def.freezeAtMin % 60)} UTC.</p>`;
  } else {
    const geo = levelGeometry(m.from, m.to, m.line, [], layout(false));
    const byDay = new Map(input.points.map((p) => [p.day, p.value]));
    const dayBefore = new Date(
      Date.parse(`${m.last.day}T00:00:00Z`) - DAY * 1000,
    )
      .toISOString()
      .slice(0, 10);
    const prev = byDay.get(dayBefore) ?? null;
    const change = indexChangeText(def.unit, m.last.value, prev);
    const spans: ChartSpan[] = m.periods.map((p) => {
      const when = `${utcDayText(p.t0)} (UTC)`;
      const delta = indexChangeText(
        def.unit,
        p.value,
        p.change == null || p.value == null ? null : p.value - p.change,
      );
      return {
        t0: p.t0,
        t1: p.t1,
        tip:
          p.value == null
            ? `${when} · no value`
            : `${when} · ${indexValueText(style, p.value)}${delta ? ` · ${delta}` : ""}`,
      };
    });
    const plot = plotHtml(
      {
        geo,
        from: m.from,
        to: m.to,
        spans,
        unit: "utcDay",
        hi:
          m.hi == null
            ? null
            : { v: m.hi, text: indexValueText(compact, m.hi) },
        lo:
          m.lo == null
            ? null
            : { v: m.lo, text: indexValueText(compact, m.lo) },
        barText: null,
        ariaLabel: `${name}, ${indexRangeText(opts.range, m.from)}: from ${indexValueText(style, m.first.value)} to ${indexValueText(style, m.last.value)}`,
      },
      opts.theme,
    );
    const tone =
      prev == null || m.last.value === prev
        ? "muted"
        : m.last.value > prev
          ? "up"
          : "down";
    const bound = def.lowerBound
      ? " A lower bound (top 100 holders only)."
      : "";
    inner = `<p class="title">${escapeHtml(title)}</p>
<div class="head"><span class="big">${escapeHtml(indexValueText(style, m.last.value))}</span>${change ? `<span class="${tone}">${escapeHtml(change)} vs day before</span>` : ""}<span class="muted">${escapeHtml(utcDateText(dayStartOf(m.last.day)))} · ${escapeHtml(indexRangeText(opts.range, m.from))}</span></div>
${plot}
<div class="cap muted">${escapeHtml(def.nameEn)} v${def.version}: one value per UTC day, frozen once and never rewritten.${bound} Gaps are days with no value, not zero · CC BY 4.0.</div>`;
  }
  return embedShell(
    opts.theme,
    title,
    inner,
    `${opts.baseUrl}/indices/${def.slug}`,
    host,
    chartCss(opts.theme),
  );
}

const dayStartOf = (day: string) =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
