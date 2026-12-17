// 指数页、嵌入卡和管理页「指数」卡共用的文字和几何（Y27，T16–T17）。纯函数、不引 db，测试在
// indexView.test.ts。值怎么写只有这一份：页面、嵌入卡写出来的同一天的值逐字相同。
import type { LevelPeriod, LevelPoint } from "../charts/levelGeometry";
import type { IndexDef, IndexUnit } from "../../lib/indexLabels";

export interface IndexValueStyle {
  unit: IndexUnit;
  /** 金额带正负号（净流入）。 */
  signed?: boolean;
  /** 金额写成 $1.2M、$430K（最近 14 天那一串、纵轴刻度用）。 */
  compact?: boolean;
}

function usd(abs: number, compact: boolean): string {
  if (!compact) return `$${Math.round(abs).toLocaleString("en-US")}`;
  // 先四舍五入到一位再写，免得 1.65 这种落在二进制半格上的数写成 1.6。
  if (abs >= 1e6) return `$${(Math.round(abs / 1e5) / 10).toFixed(1)}M`;
  if (abs >= 1e3) return `$${Math.round(abs / 1e3)}K`;
  return `$${Math.round(abs)}`;
}

/** 一个指数值按单位写：占比写百分数（一位小数），金额整美元（净流入带正负号），计数写整数。null 写「—」。 */
export function indexValueText(
  style: IndexValueStyle,
  value: number | null,
): string {
  if (value == null) return "—";
  if (style.unit === "share") return `${(value * 100).toFixed(1)}%`;
  if (style.unit === "usd") {
    const text = usd(Math.abs(value), style.compact ?? false);
    if (!style.signed) return value < 0 ? `−${text}` : text;
    return value < 0 ? `−${text}` : value > 0 ? `+${text}` : text;
  }
  return String(Math.round(value));
}

/**
 * 和前一天比：占比写百分点（「+1.2 个百分点」在页面上由调用方加单位，这里给「+1.2 pp」），金额写带号的
 * 简写，计数写带号的整数。前一天没有值给 null（不跨着缺的天比）。
 */
export function indexChangeText(
  unit: IndexUnit,
  value: number | null,
  prev: number | null,
): string | null {
  if (value == null || prev == null) return null;
  const d = value - prev;
  const sign = (x: number) => (x > 0 ? "+" : x < 0 ? "−" : "±");
  if (unit === "share") {
    const pp = Math.round(Math.abs(d) * 1000) / 10;
    return `${pp === 0 ? "±" : sign(d)}${pp.toFixed(1)} pp`;
  }
  if (unit === "usd") {
    if (Math.round(d) === 0) return "±$0";
    return `${sign(d)}${usd(Math.abs(d), true)}`;
  }
  const n = Math.round(d);
  return `${sign(n)}${Math.abs(n)}`;
}

/** 涨跌的颜色：0 和没有是灰。 */
export function changeTone(
  value: number | null,
  prev: number | null,
): "up" | "down" | "muted" {
  if (value == null || prev == null || value === prev) return "muted";
  return value > prev ? "up" : "down";
}

/** 「site」→ 全站；「cat:政治」→ 政治。 */
export function scopeName(scope: string, siteLabel: string): string {
  return scope.startsWith("cat:") ? scope.slice(4) : siteLabel;
}

export const INDEX_CHART_RANGES = ["30d", "90d", "all"] as const;
export type IndexChartRange = (typeof INDEX_CHART_RANGES)[number];

export function parseIndexChartRange(v: string | null): IndexChartRange | null {
  return INDEX_CHART_RANGES.find((r) => r === v) ?? null;
}

const DAY = 86_400;
const dayStart = (day: string) =>
  Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);

export interface IndexChartModel {
  from: number;
  to: number;
  /** 一天一个点，画在那一天的正中；缺的天断开（null）。 */
  line: (LevelPoint | null)[];
  /** 一天一段：change 是和前一天的差，两天有一天缺就是 null。 */
  periods: (LevelPeriod & { day: string; value: number | null })[];
  first: { day: string; value: number } | null;
  last: { day: string; value: number } | null;
  lo: number | null;
  hi: number | null;
}

/**
 * 一串按天的值 → 走势图要的线和段。range 截最后 30 天、90 天或全部；全部从第一个有值的天起画。
 * 点是升序、一天一项（lib/indexBoard.ts 给的就是这样）。
 */
export function indexChartModel(
  points: readonly { day: string; value: number | null }[],
  range: IndexChartRange,
): IndexChartModel | null {
  let pts = points;
  if (range === "30d") pts = points.slice(-30);
  else if (range === "90d") pts = points.slice(-90);
  else {
    const i = points.findIndex((p) => p.value != null);
    pts = i < 0 ? [] : points.slice(i);
  }
  if (pts.length === 0) return null;
  const from = dayStart(pts[0].day);
  const to = dayStart(pts[pts.length - 1].day) + DAY;
  const line: (LevelPoint | null)[] = [];
  const periods: IndexChartModel["periods"] = [];
  let prev: number | null = null;
  for (const p of pts) {
    const t0 = dayStart(p.day);
    if (p.value == null) {
      if (line.length > 0 && line[line.length - 1] != null) line.push(null);
    } else {
      line.push({ t: t0 + DAY / 2, v: p.value });
    }
    periods.push({
      t0,
      t1: t0 + DAY,
      day: p.day,
      value: p.value,
      change: p.value != null && prev != null ? p.value - prev : null,
    });
    prev = p.value;
  }
  while (line.length > 0 && line[line.length - 1] == null) line.pop();
  const have = pts.filter(
    (p): p is { day: string; value: number } => p.value != null,
  );
  const vals = have.map((p) => p.value);
  return {
    from,
    to,
    line,
    periods,
    first: have[0] ?? null,
    last: have[have.length - 1] ?? null,
    lo: vals.length ? Math.min(...vals) : null,
    hi: vals.length ? Math.max(...vals) : null,
  };
}

/** 引用格式一行（英文，和 CSV 的署名一致）。 */
export function indexCitation(
  def: Pick<IndexDef, "nameEn" | "slug" | "version">,
  origin: string,
  retrievedDay: string,
): string {
  const host = origin.replace(/^https?:\/\//, "");
  return `WhaleWatch, “${def.nameEn}” (${def.slug}, v${def.version}), ${host}/indices/${def.slug}, retrieved ${retrievedDay}. CC BY 4.0.`;
}
