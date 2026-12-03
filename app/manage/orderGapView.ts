import type {
  CandidateReading,
  GapBucketReading,
  GapStatsReport,
  GateVerdict,
  ShareReading,
  Tally,
} from "../../lib/orders/gapStats";
import type { Tone } from "./bits";
import { count, money, pct } from "./orderCalibrationView";

// 「合单校准」分区「成交间隔」卡片的纯展示逻辑（和渲染分开，才测得动）。读数照报告给；
// 报告里的 null 由调用方画成灰色的「—」，不当 0。

/** 「2026-12-05」→「12-05」。 */
const md = (day: string): string => day.slice(5);

/** 时长：不到 1 小时写分钟（不到 1 分钟写秒），否则写到 0.1 小时。 */
export function durationText(sec: number): string {
  if (sec < 60) return `${count(Math.round(sec))} 秒`;
  if (sec < 3_600) return `${count(Math.round(sec / 60))} 分钟`;
  return `${(sec / 3_600).toFixed(1)} 小时`;
}

/** 缺口占比：不是 0 但不到 0.1% 时写「不到 0.1%」，免得有缺口却写成 0.0%。 */
export function missingPct(v: number | null): string {
  if (v != null && v > 0 && v < 0.0005) return "不到 0.1%";
  return pct(v) ?? "—";
}

/** 表里一行都没有：卡片只写这句话，不画一表的 0。 */
export const isEmptyGaps = (r: GapStatsReport): boolean =>
  r.window.kind === "empty";

export function gapEmptyText(r: GapStatsReport): string {
  return `还没有数据：引擎的共识循环每 5 分钟攒一轮计数，部署后几分钟就有第一批读数；满 ${r.rules.days} 个记全的 UTC 日才判闸门 A。`;
}

/** 读的是哪几天。 */
export function windowText(r: GapStatsReport): string {
  const days = r.window.days;
  if (days.length === 0) return "还没有读数";
  const span =
    days.length === 1
      ? `${md(days[0])}`
      : `${md(days[0])} 到 ${md(days[days.length - 1])}`;
  if (r.window.kind === "full") {
    return `读 ${span}（UTC）${days.length} 个记全了的整天`;
  }
  return `还不满 ${r.rules.days} 个记全了的整天（目前 ${r.coverage.fullDays} 个），先读已有的 ${span}（UTC，今天还没记完）`;
}

/** 覆盖那一行：处理了多久、缺口多久、几轮、几轮窗口被截断。 */
export function coverageText(r: GapStatsReport): string {
  const c = r.coverage;
  const share = missingPct(c.missingShare);
  // 数字前空一格，「不到 0.1%」前不空。
  const gap =
    c.missingSec > 0
      ? `缺口 ${durationText(c.missingSec)}（占${share.startsWith("不到") ? "" : " "}${share}）`
      : "没有缺口";
  const truncated =
    c.truncatedRounds > 0
      ? `，其中 ${count(c.truncatedRounds)} 轮窗口被截断`
      : "";
  return `处理了 ${durationText(c.processedSec)}的成交，${gap}；共 ${count(c.rounds)} 轮${truncated}。`;
}

/** 有缺口的日子；没有缺口是 null。 */
export function missingDaysText(r: GapStatsReport): string | null {
  const days = r.coverage.missingDays;
  if (days.length === 0) return null;
  return `有缺口的日子：${days
    .map((d) => `${md(d.day)} 缺 ${durationText(d.sec)}`)
    .join(
      "、",
    )}。缺口是窗口没盖住、或者往前看不够的那段时间，不当成 0；占比超过一成时闸门 A 不下结论。`;
}

/** 读数不够下结论时的说明；够了是 null。 */
export function gateReasonText(r: GapStatsReport): string | null {
  switch (r.gateA.reason) {
    case "ok":
      return null;
    case "empty":
      return "还没有读数，三条都先不下结论。";
    case "under-7-days":
      return `还不满 ${r.rules.days} 个记全了的整天（目前 ${r.coverage.fullDays} 个），第 1、3 条先写「数据不足」；下面的读数只是参考。`;
    case "too-many-gaps":
      return `缺口占（处理加缺口）时长的 ${missingPct(r.coverage.missingShare)}，超过 ${Math.round(r.rules.maxMissing * 100)}%，第 1、3 条先写「数据不足」。`;
  }
}

export function verdictLabel(v: GateVerdict): string {
  switch (v) {
    case "pass":
      return "过";
    case "fail":
      return "不过";
    case "insufficient":
      return "数据不足";
    case "pending":
      return "还没有读数";
  }
}

export function verdictTone(v: GateVerdict): Tone {
  return v === "pass" ? "up" : v === "fail" ? "down" : "muted";
}

/** 第 1 条的读数：按笔数、按金额各自最小的 g，取较大的那个。 */
export const c1Text = (r: GapStatsReport): string =>
  c1Reading(r.gateA.c1, r.gaps.total.n);

/** 同上，只给第 1 条和成交笔数（合单引擎卡片的推送确认框也用）。 */
export function c1Reading(
  c1: GapStatsReport["gateA"]["c1"],
  fills: number,
): string {
  if (fills === 0) return "还没有成交";
  const { byCount, byUsd, gapSec } = c1;
  const one = (g: number | null) => (g == null ? "四个都不满足" : `${g} 秒`);
  const take = gapSec != null ? `，取 ${gapSec} 秒` : "";
  return `按笔数 ${one(byCount)}，按金额 ${one(byUsd)}${take}`;
}

/** 第 3 条的读数：全小单合单 / 含过门槛单笔的合单。 */
export const c3Text = (r: GapStatsReport): string => c3Reading(r.gateA.c3);

/** 同上，只给第 3 条（合单引擎卡片的全小单推送确认框也用）。 */
export function c3Reading(c3: GapStatsReport["gateA"]["c3"]): string {
  const ratio = c3.ratio != null ? ` = ${pct(c3.ratio)}` : "，算不出比例";
  return `按 ${c3.gapSec} 秒：全小单 ${count(c3.smallOnly)} 张，含过门槛单笔 ${count(c3.anchored)} 张${ratio}`;
}

/** 第 3 条按哪个间隔算的说明。 */
export function c3Basis(r: GapStatsReport): string {
  return r.gateA.c1.verdict === "pass"
    ? "间隔取第 1 条的结果"
    : `第 1 条没有结论，间隔按默认的 ${r.rules.defaultGapSec} 秒`;
}

/** 占比两行：「笔数 90.0%」「金额 70.0%」；没有读数写「—」。 */
export function shareLines(s: ShareReading): [string, string] {
  return [`笔数 ${pct(s.shareN) ?? "—"}`, `金额 ${pct(s.shareUsd) ?? "—"}`];
}

/** g 到 2g 那格：两行之外，再标出哪一样不到门槛。 */
export function betweenLines(
  c: CandidateReading,
  r: GapStatsReport,
): { lines: [string, string]; under: [boolean, boolean] } {
  const max = r.rules.betweenMax;
  return {
    lines: shareLines(c.between),
    under: [
      c.between.shareN != null && c.between.shareN < max,
      c.between.shareUsd != null && c.between.shareUsd < max,
    ],
  };
}

/** 过门槛的合单：「5,284 张」「$260,002,254」。 */
export function qualifiedLines(c: CandidateReading): [string, string] {
  const t = c.sessions.qualified;
  return [`${count(t.n)} 张`, money(t.usd)];
}

/** 全小单：「1,269 张」「全小单 / 含过门槛单笔 = 31.6%」（分母为 0 时算不出比例）。 */
export function smallOnlyLines(c: CandidateReading): [string, string] {
  const p = pct(c.smallOnlyRatio);
  return [
    `${count(c.sessions.small_only.n)} 张`,
    p == null
      ? "含过门槛单笔 0 张，算不出比例"
      : `全小单 / 含过门槛单笔 = ${p}`,
  ];
}

/** 数和它的占比写在一行：「4,136 · 21.0%」；占比没有读数就只写数。 */
export function withShare(text: string, share: number | null): string {
  const p = pct(share);
  return p == null ? text : `${text} · ${p}`;
}

/** 间隔桶的名字：「同一秒」「1–5 秒」「3,601 秒以上」「窗口里没有上一笔」。 */
export function gapBucketLabel(b: Pick<GapBucketReading, "lo" | "hi">): string {
  if (b.lo == null) return "窗口里没有上一笔";
  if (b.lo === 0 && b.hi === 0) return "同一秒";
  if (b.hi == null) return `${count(b.lo)} 秒以上`;
  return `${count(b.lo)}–${count(b.hi)} 秒`;
}

export interface DistributionRow {
  key: string;
  label: string;
  n: number;
  usd: number;
  shareN: number | null;
  shareUsd: number | null;
  /** 间隔不超过这一档上界的累计占比；「没有上一笔」那行是 null。 */
  cumN: number | null;
  cumUsd: number | null;
}

/** 分布表：每个桶一行（0 也照列，有读数时 0 就是 0），最后一行是「窗口里没有上一笔」。 */
export function distributionRows(r: GapStatsReport): DistributionRow[] {
  const total = r.gaps.total;
  const of = (part: number, whole: number) => (whole > 0 ? part / whole : null);
  let n = 0;
  let usd = 0;
  const rows: DistributionRow[] = r.gaps.buckets.map((b) => {
    n += b.n;
    usd += b.usd;
    return {
      key: b.key,
      label: gapBucketLabel(b),
      n: b.n,
      usd: b.usd,
      shareN: of(b.n, total.n),
      shareUsd: of(b.usd, total.usd),
      cumN: of(n, total.n),
      cumUsd: of(usd, total.usd),
    };
  });
  rows.push({
    key: "none",
    label: gapBucketLabel({ lo: null, hi: null }),
    n: r.gaps.none.n,
    usd: r.gaps.none.usd,
    shareN: of(r.gaps.none.n, total.n),
    shareUsd: of(r.gaps.none.usd, total.usd),
    cumN: null,
    cumUsd: null,
  });
  return rows;
}

/** 卡片标题下那句话。 */
export function gapHeadline(r: GapStatsReport): string {
  const t = r.gaps.total;
  const c1 = r.gateA.c1;
  const c120 = r.candidates.find((c) => c.gapSec === r.rules.defaultGapSec);
  const alertable = c120?.sessions.alertable_fills.n ?? 0;
  const lead =
    `${count(t.n)} 笔能进合单的成交，${money(t.usd)}` +
    (alertable > 0 ? `，其中 ${count(alertable)} 笔单独过提醒门槛。` : "。");
  if (t.n === 0) return lead;
  const within =
    c120 != null
      ? `间隔不超过 ${c120.gapSec} 秒的占 ${pct(c120.within.shareN) ?? "—"}（按金额 ${pct(c120.within.shareUsd) ?? "—"}）。`
      : "";
  const verdict =
    c1.verdict === "pass"
      ? `闸门 A 第 1 条：过，间隔取 ${c1.gapSec} 秒。`
      : c1.verdict === "fail"
        ? "闸门 A 第 1 条：不过，四个候选间隔都不满足。"
        : "闸门 A 第 1 条：数据不足。";
  return `${lead}${within}${verdict}`;
}
