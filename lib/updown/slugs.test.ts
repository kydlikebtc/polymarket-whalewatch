import { describe, expect, it } from "vitest";
import {
  DURATION_SEC,
  marketTypeKey,
  parseSlug,
  slugFor,
  windowEnd,
  windowStart,
} from "./slugs";

describe("updown slugs", () => {
  it("窗口对齐到 300 / 900 秒整数倍(实测 1791878400 同时是 5m 与 15m 边界)", () => {
    expect(windowStart(1791878470, "5m")).toBe(1791878400);
    expect(windowStart(1791878470, "15m")).toBe(1791878400);
    expect(windowStart(1791879299, "15m")).toBe(1791878400);
    expect(windowStart(1791879300, "15m")).toBe(1791879300);
    expect(windowEnd(1791878400, "5m")).toBe(1791878700);
    expect(windowEnd(1791878400, "15m")).toBe(1791879300);
    expect(DURATION_SEC["5m"]).toBe(300);
    expect(DURATION_SEC["15m"]).toBe(900);
  });

  it("slug 往返(gamma 实测形状 <coin>-updown-<5m|15m>-<窗口起始秒>)", () => {
    expect(slugFor("btc", "5m", 1791878400)).toBe("btc-updown-5m-1791878400");
    expect(parseSlug("btc-updown-5m-1791878400")).toEqual({
      coin: "btc",
      duration: "5m",
      windowStart: 1791878400,
    });
    expect(parseSlug("eth-updown-15m-1791963900")).toEqual({
      coin: "eth",
      duration: "15m",
      windowStart: 1791963900,
    });
  });

  it("不对齐 / 形状不对的 slug 返回 null", () => {
    expect(parseSlug("btc-updown-5m-1791878401")).toBeNull();
    expect(parseSlug("btc-updown-15m-1791878700")).toBeNull();
    expect(parseSlug("bitcoin-up-or-down-october-5-10pm-et")).toBeNull();
    expect(parseSlug("")).toBeNull();
  });

  it("市场类型键", () => {
    expect(marketTypeKey("btc", "5m")).toBe("btc_5m");
  });
});
