import { describe, expect, it } from "vitest";
import {
  agoParts,
  centsChange,
  count,
  pctChange,
  priceCents,
  signedUsdShort,
  timesText,
  toneOf,
  untilParts,
  usdShort,
  utcStamp,
} from "./format";

describe("usdShort", () => {
  it("按量级换单位,进位的地方不写出 $1000、$1000K", () => {
    expect(usdShort(0)).toBe("$0");
    expect(usdShort(512.4)).toBe("$512");
    expect(usdShort(999.4)).toBe("$999");
    expect(usdShort(999.6)).toBe("$1K");
    expect(usdShort(2340)).toBe("$2.3K");
    expect(usdShort(9000)).toBe("$9K");
    expect(usdShort(84_300)).toBe("$84K");
    expect(usdShort(999_400)).toBe("$999K");
    expect(usdShort(999_600)).toBe("$1M");
    expect(usdShort(323_540_000)).toBe("$323.5M");
    expect(usdShort(1_254_000_000)).toBe("$1.25B");
    expect(usdShort(2_000_000_000)).toBe("$2B");
  });

  it("负数用 −,没有读数是 —", () => {
    expect(usdShort(-2340)).toBe("−$2.3K");
    expect(usdShort(-0.2)).toBe("$0");
    expect(usdShort(null)).toBe("—");
    expect(usdShort(undefined)).toBe("—");
    expect(usdShort(Number.NaN)).toBe("—");
  });
});

describe("signedUsdShort", () => {
  it("带正负号;收成 0 的不带号", () => {
    expect(signedUsdShort(38_200)).toBe("+$38K");
    expect(signedUsdShort(-1_230_000)).toBe("−$1.2M");
    expect(signedUsdShort(0)).toBe("$0");
    expect(signedUsdShort(-0.3)).toBe("$0");
    expect(signedUsdShort(null)).toBe("—");
  });
});

describe("priceCents", () => {
  it("0–1 的价格写成美分,留一位小数", () => {
    expect(priceCents(0.625)).toBe("62.5¢");
    expect(priceCents(0.005)).toBe("0.5¢");
    expect(priceCents(1)).toBe("100.0¢");
    expect(priceCents(0)).toBe("0.0¢");
    expect(priceCents(null)).toBe("—");
  });
});

describe("centsChange / pctChange", () => {
  it("价格差写成美分,带正负号", () => {
    expect(centsChange(0.042)).toBe("+4.2¢");
    expect(centsChange(-0.1234)).toBe("−12.3¢");
    expect(centsChange(0.0004)).toBe("0.0¢");
    expect(centsChange(-0.0004)).toBe("0.0¢");
    expect(centsChange(0)).toBe("0.0¢");
    expect(centsChange(null)).toBe("—");
  });

  it("金额的变化写成百分比:10% 以下留一位,以上取整,太大封顶", () => {
    expect(pctChange(0.1234)).toBe("+12%");
    expect(pctChange(0.034)).toBe("+3.4%");
    expect(pctChange(-0.5)).toBe("−50%");
    expect(pctChange(0.0002)).toBe("0.0%");
    expect(pctChange(12.5)).toBe("+999%+");
    expect(pctChange(null)).toBe("—");
  });

  it("倍数:2 倍以下留两位小数,以上留一位", () => {
    expect(timesText(1.04)).toBe("1.04×");
    expect(timesText(1.996)).toBe("2.00×");
    expect(timesText(2)).toBe("2.0×");
    expect(timesText(3.24)).toBe("3.2×");
    expect(timesText(7)).toBe("7.0×");
    expect(timesText(null)).toBe("—");
    expect(timesText(Number.NaN)).toBe("—");
  });
});

describe("count / toneOf", () => {
  it("count 加千分位", () => {
    expect(count(1234.4)).toBe("1,234");
    expect(count(0)).toBe("0");
    expect(count(null)).toBe("—");
  });

  it("toneOf:死区之内算持平,没有读数是 none", () => {
    expect(toneOf(0.01, 0.005)).toBe("up");
    expect(toneOf(-0.01, 0.005)).toBe("down");
    expect(toneOf(0.005, 0.005)).toBe("flat");
    expect(toneOf(-0.004, 0.005)).toBe("flat");
    expect(toneOf(0)).toBe("flat");
    expect(toneOf(1)).toBe("up");
    expect(toneOf(null)).toBe("none");
  });
});

describe("时间", () => {
  const NOW = Date.UTC(2026, 10, 10, 3, 5, 0) / 1000;

  it("utcStamp", () => {
    expect(utcStamp(NOW)).toBe("11-10 03:05");
  });

  it("untilParts:两天以上按天,两小时以上按小时,其余按分钟;过了的标 past", () => {
    expect(untilParts(NOW + 3 * 86_400, NOW)).toEqual({
      n: 3,
      unit: "d",
      past: false,
    });
    expect(untilParts(NOW + 30 * 3600, NOW)).toEqual({
      n: 30,
      unit: "h",
      past: false,
    });
    expect(untilParts(NOW + 12 * 60, NOW)).toEqual({
      n: 12,
      unit: "m",
      past: false,
    });
    expect(untilParts(NOW + 5, NOW)).toEqual({ n: 1, unit: "m", past: false });
    expect(untilParts(NOW - 5 * 3600, NOW)).toEqual({
      n: 5,
      unit: "h",
      past: true,
    });
    expect(untilParts(null, NOW)).toBeNull();
  });

  it("agoParts", () => {
    expect(agoParts(NOW - 45, NOW)).toEqual({ n: 45, unit: "s" });
    expect(agoParts(NOW - 7 * 60, NOW)).toEqual({ n: 7, unit: "m" });
    expect(agoParts(NOW - 5 * 3600, NOW)).toEqual({ n: 5, unit: "h" });
    expect(agoParts(NOW - 3 * 86_400, NOW)).toEqual({ n: 3, unit: "d" });
    expect(agoParts(NOW + 10, NOW)).toEqual({ n: 0, unit: "s" });
  });
});
