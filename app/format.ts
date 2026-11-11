// 行情类页面(全市场总表、首页仪表盘、榜单)共用的数字写法。纯函数,有测试。
//
// 规矩(方案「表格」一节):
//   - 没有读数一律是「—」,不是 0。
//   - 价格的变化写价格差,单位是美分(价格从 40¢ 到 44.2¢ 是「+4.2¢」,也就是概率涨了
//     4.2 个百分点);金额的变化写百分比(「+12%」)。两种不混用,单位都跟在数后面。
//   - 负号用「−」(U+2212),和全站已有的金额写法一致,数字列里和「+」等宽。

export const DASH = "—";
const MINUS = "−";

const trimZero = (s: string): string => s.replace(/\.0+$/, "");

// 分档的线取在「四舍五入之后会进位」的地方,免得写出「$1000」「$1000K」。
function usdBody(a: number): string {
  if (a < 999.5) return String(Math.round(a));
  if (a < 9950) return `${trimZero((a / 1e3).toFixed(1))}K`;
  if (a < 999_500) return `${Math.round(a / 1e3)}K`;
  if (a < 999_950_000) return `${trimZero((a / 1e6).toFixed(1))}M`;
  return `${trimZero((a / 1e9).toFixed(2))}B`;
}

/** 美元:「$1.25B」「$323.5M」「$84K」「$2.3K」「$512」;负数「−$2.3K」;没有读数「—」。 */
export function usdShort(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const body = usdBody(Math.abs(v));
  return v < 0 && body !== "0" ? `${MINUS}$${body}` : `$${body}`;
}

/** 带正负号的美元:「+$38K」「−$1.2M」;四舍五入后是 0 的写「$0」。 */
export function signedUsdShort(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  const body = usdBody(Math.abs(v));
  if (body === "0") return "$0";
  return `${v < 0 ? MINUS : "+"}$${body}`;
}

/** 0–1 的价格 → 「62.5¢」。 */
export function priceCents(p: number | null | undefined): string {
  if (p == null || !Number.isFinite(p)) return DASH;
  return `${(p * 100).toFixed(1)}¢`;
}

/** 价格差(0.042)→「+4.2¢」(1¢ 就是 1 个百分点);不到 0.05¢ 写「0.0¢」。 */
export function centsChange(d: number | null | undefined): string {
  if (d == null || !Number.isFinite(d)) return DASH;
  const cents = Math.round(d * 1000) / 10;
  if (cents === 0) return "0.0¢";
  return `${cents < 0 ? MINUS : "+"}${Math.abs(cents).toFixed(1)}¢`;
}

/** 比例(0.12)→ 百分比「+12%」;不到 10% 留一位小数「+3.4%」;超过 999% 封顶。 */
export function pctChange(f: number | null | undefined): string {
  if (f == null || !Number.isFinite(f)) return DASH;
  const pct = f * 100;
  const a = Math.abs(pct);
  if (a >= 999.5) return `${pct < 0 ? MINUS : "+"}999%+`;
  const body = a >= 10 ? String(Math.round(a)) : a.toFixed(1);
  if (Number(body) === 0) return "0.0%";
  return `${pct < 0 ? MINUS : "+"}${body}%`;
}

/** 倍数(3.2)→「3.2×」;不到 2 倍留两位小数「1.04×」,不然 1.04 倍会写成「1.0×」。 */
export function timesText(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  return `${v < 2 ? v.toFixed(2) : v.toFixed(1)}×`;
}

/** 整数加千分位:「1,234」。 */
export function count(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return DASH;
  return Math.round(n).toLocaleString("en-US");
}

export type Tone = "up" | "down" | "flat" | "none";

/**
 * 涨跌的颜色:高于 dead 是涨,低于 −dead 是跌,中间是持平(灰),没有读数是 none。
 * 价格差的 dead 取 0.005(全站的 ±0.5¢ 死区)。
 */
export function toneOf(v: number | null | undefined, dead = 0): Tone {
  if (v == null || !Number.isFinite(v)) return "none";
  if (v > dead) return "up";
  if (v < -dead) return "down";
  return "flat";
}

export const TONE_COLOR: Record<Tone, string> = {
  up: "var(--ww-up)",
  down: "var(--ww-down)",
  flat: "var(--ww-text-muted)",
  none: "var(--ww-text-faint)",
};

/**
 * 距某个时刻还有多久,拆成数和单位,文案由页面过 t():
 * { n: 3, unit: "d" } / { n: 5, unit: "h" } / { n: 12, unit: "m" };已经过了是 past。
 */
export function untilParts(
  ts: number | null | undefined,
  nowSec: number,
): { n: number; unit: "d" | "h" | "m"; past: boolean } | null {
  if (ts == null || !Number.isFinite(ts)) return null;
  const diff = Math.abs(ts - nowSec);
  const past = ts < nowSec;
  if (diff >= 2 * 86_400)
    return { n: Math.round(diff / 86_400), unit: "d", past };
  if (diff >= 2 * 3600) return { n: Math.round(diff / 3600), unit: "h", past };
  return { n: Math.max(1, Math.round(diff / 60)), unit: "m", past };
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** unix 秒 → 「11-10 03:05」(UTC)。 */
export function utcStamp(sec: number): string {
  const d = new Date(sec * 1000);
  return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 数据是多久以前的:{ n, unit }(秒、分钟、小时、天),文案由页面过 t()。 */
export function agoParts(
  ts: number,
  nowSec: number,
): { n: number; unit: "s" | "m" | "h" | "d" } {
  const d = Math.max(0, nowSec - ts);
  if (d < 90) return { n: d, unit: "s" };
  if (d < 2 * 3600) return { n: Math.round(d / 60), unit: "m" };
  if (d < 2 * 86_400) return { n: Math.round(d / 3600), unit: "h" };
  return { n: Math.round(d / 86_400), unit: "d" };
}
