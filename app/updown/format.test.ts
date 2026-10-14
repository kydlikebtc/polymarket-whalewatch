import { describe, expect, it } from "vitest";
import {
  fmtClock,
  fmtOffset,
  fmtPct,
  fmtPrice,
  fmtSignedUsd,
  fmtUsd,
  polymarketHref,
  toneOf,
} from "./format";

describe("updown format", () => {
  it("美元:负号用 U+2212,带号版本正数带 +", () => {
    expect(fmtUsd(-1.5)).toBe("−$1.50");
    expect(fmtUsd(2, 3)).toBe("$2.000");
    expect(fmtSignedUsd(1.874)).toBe("+$1.87");
    expect(fmtSignedUsd(-18.126)).toBe("−$18.13");
  });
  it("百分比与价格:null → —", () => {
    expect(fmtPct(0.0937)).toBe("9.4%");
    expect(fmtPct(null)).toBe("—");
    expect(fmtPrice(0.1)).toBe("0.100");
    expect(fmtPrice(undefined)).toBe("—");
  });
  it("色调:±0.005 内 faint", () => {
    expect(toneOf(0.004)).toBe("faint");
    expect(toneOf(1)).toBe("up");
    expect(toneOf(-1)).toBe("down");
    expect(toneOf(null)).toBe("faint");
  });
  it("窗口内偏移:fmtClock 写刻度「m:ss」,fmtOffset 写触发列「+m:ss」;向下取整到秒(与止损时点分布的分桶一致)", () => {
    expect([0, 30, 90, 300, 810, 900].map(fmtClock)).toEqual([
      "0:00",
      "0:30",
      "1:30",
      "5:00",
      "13:30",
      "15:00",
    ]);
    expect(fmtOffset(261.321)).toBe("+4:21");
    expect(fmtOffset(29.999)).toBe("+0:29");
    expect(fmtOffset(0)).toBe("+0:00");
    expect(fmtOffset(-1.5)).toBe("−0:01");
  });
  it("Polymarket 事件链接", () => {
    expect(polymarketHref("btc-updown-5m-1791878400")).toBe(
      "https://polymarket.com/event/btc-updown-5m-1791878400",
    );
  });
});
