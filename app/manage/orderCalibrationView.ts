import type {
  CountBucket,
  GapReading,
  HitRateReading,
  OrderReplayReport,
} from "../../lib/orders/replay";

// 「合单校准」分区的纯展示逻辑（和渲染分开，才测得动）。读数照报告给；报告里的 null
// 由调用方画成灰色的「—」，不当 0。

const pad = (n: number) => String(n).padStart(2, "0");

/** unix 秒 → 「12-03 07:05」（UTC）。 */
export function utcStamp(sec: number): string {
  const d = new Date(sec * 1000);
  return (
    `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  );
}

export const count = (n: number): string => n.toLocaleString("en-US");
export const money = (n: number): string =>
  `$${Math.round(n).toLocaleString("en-US")}`;

/** 比例：0.9582 → 「95.8%」；null → null。 */
export const pct = (v: number | null): string | null =>
  v == null || !Number.isFinite(v) ? null : `${(v * 100).toFixed(1)}%`;

const share = (part: number, whole: number): string | null =>
  whole > 0 ? pct(part / whole) : null;

/** 空账本：卡片只写这句话，不画一表的 0。 */
export const isEmptyReplay = (r: OrderReplayReport): boolean =>
  r.ledger.fills === 0;

export function emptyText(r: OrderReplayReport): string {
  return `还没有数据：近 ${r.window.days} 天的账本里没有大额行。告警引擎记下大额成交之后，这里才有读数。`;
}

/** 用时：不到 1 秒写毫秒，否则写到 0.1 秒。 */
export const tookText = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`;

/** 账本概况那一行。 */
export function ledgerLine(r: OrderReplayReport): string {
  const l = r.ledger;
  const span =
    l.firstTs != null && l.lastTs != null
      ? `，${utcStamp(l.firstTs)} 到 ${utcStamp(l.lastTs)} UTC`
      : "";
  const skipped =
    l.skipped > 0 ? `另有 ${count(l.skipped)} 行缺字段，没算进来。` : "";
  const took = r.elapsedMs != null ? `这次算了 ${tookText(r.elapsedMs)}。` : "";
  return (
    `近 ${r.window.days} 天的账本：${count(l.fills)} 笔，${money(l.usd)}，` +
    `${count(l.wallets)} 个钱包、${count(l.markets)} 个市场${span}。${skipped}${took}`
  );
}

/** 卡片标题那句话用哪一档：默认间隔，报告里没有就用第一档。 */
export function headlineGap(r: OrderReplayReport): GapReading | null {
  return (
    r.gaps.find((g) => g.gapSec === r.rules.headlineGapSec) ?? r.gaps[0] ?? null
  );
}

/** 卡片标题那句话：默认间隔下的合单数，两种规则的通知覆盖率。 */
export function replayHeadline(r: OrderReplayReport): string {
  const g = headlineGap(r);
  const legacy = `现有规则 ${pct(r.legacy.coverage) ?? "—"}（${count(r.legacy.pushes)} 条推送）`;
  if (g == null) return `通知覆盖率：${legacy}。`;
  const rules = g.orderRules;
  return (
    `按 ${g.gapSec} 秒间隔，${count(r.ledger.fills)} 笔合成 ${count(g.orders)} 张合单，` +
    `其中 ${count(g.multiOrders)} 张不止一笔。通知覆盖率：合单规则 ${pct(rules.coverage) ?? "—"}` +
    `（${count(rules.opens)} 条首发、${count(rules.adds)} 条加码），${legacy}。`
  );
}

/** 间隔那一格：「120 秒」，默认那档加「（默认）」。 */
export function gapLabel(g: GapReading, r: OrderReplayReport): string {
  return `${g.gapSec} 秒${g.gapSec === r.rules.headlineGapSec ? "（默认）" : ""}`;
}

/** 多笔合单：「4 张 · 16.0%」（占合单张数）。 */
export function multiText(g: GapReading): string {
  const s = share(g.multiOrders, g.orders);
  return s == null
    ? `${count(g.multiOrders)} 张`
    : `${count(g.multiOrders)} 张 · ${s}`;
}

/** 多笔合单里的成交：「14 笔 · 40.0%」（占账本笔数），金额另起一行给。 */
export function multiFillsText(g: GapReading, r: OrderReplayReport): string {
  const s = share(g.multiFills, r.ledger.fills);
  return s == null
    ? `${count(g.multiFills)} 笔`
    : `${count(g.multiFills)} 笔 · ${s}`;
}

/** 多笔合单的金额：「$514,761 · 55.4%」（占账本金额）。 */
export function multiUsdText(g: GapReading, r: OrderReplayReport): string {
  const s = share(g.multiUsd, r.ledger.usd);
  return s == null ? money(g.multiUsd) : `${money(g.multiUsd)} · ${s}`;
}

/** 合单规则的通知条数：「23 条首发 + 5 条加码」。 */
export function noticesText(g: GapReading): string {
  return `${count(g.orderRules.opens)} 条首发 + ${count(g.orderRules.adds)} 条加码`;
}

/**
 * 命中率格子：第一行是读数，下面每行一件事（表格不折行，所以拆短）。分出输赢的样本
 * 不到门槛写「样本不足」，一个都没有写「还没有结算的」；还在等的另起一行。
 */
export function hitText(
  h: HitRateReading,
  minSample: number,
  unit: "笔" | "张",
): { main: string; lines: string[] } {
  const waiting = h.pending > 0 ? [`还在等 ${count(h.pending)} ${unit}`] : [];
  if (h.n === 0) return { main: "还没有结算的", lines: waiting };
  const sample = `${count(h.n)} ${unit} · ${count(h.markets)} 个市场`;
  if (h.n < minSample || h.rate == null) {
    return { main: "样本不足", lines: [`分出输赢的 ${sample}`, ...waiting] };
  }
  const band =
    h.lo != null && h.hi != null ? [`区间 ${pct(h.lo)}–${pct(h.hi)}`] : [];
  return { main: pct(h.rate) ?? "—", lines: [sample, ...band, ...waiting] };
}

/** 笔数桶：「1 笔」「3–5 笔」「11 笔以上」。 */
export function fillBucketLabel(b: CountBucket): string {
  if (b.hi == null) return `${b.lo} 笔以上`;
  return b.lo === b.hi ? `${b.lo} 笔` : `${b.lo}–${b.hi} 笔`;
}

/** 时长桶：「同一秒」「31–60 秒」「301 秒以上」。 */
export function durationBucketLabel(b: CountBucket): string {
  if (b.lo === 0 && b.hi === 0) return "同一秒";
  if (b.hi == null) return `${b.lo} 秒以上`;
  return `${b.lo}–${b.hi} 秒`;
}

/** 分布写成一行，只列有合单的桶：「1 笔 21 · 2 笔 1 · 3–5 笔 3」；一张都没有是 null。 */
export function bucketsText(
  buckets: readonly CountBucket[],
  label: (b: CountBucket) => string,
): string | null {
  const parts = buckets
    .filter((b) => b.orders > 0)
    .map((b) => `${label(b)} ${count(b.orders)}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}
