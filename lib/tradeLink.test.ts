import { afterEach, describe, expect, it } from "vitest";
import { setReferralParams } from "./polymarketLinks";
import {
  cleanTradeLinkBase,
  getTradeLinkBase,
  setTradeLinkBase,
  tradeLinkFor,
} from "./tradeLink";

afterEach(() => {
  setTradeLinkBase("");
  setReferralParams(null);
});

describe("cleanTradeLinkBase", () => {
  it("只收 https 前缀", () => {
    expect(cleanTradeLinkBase(" https://t.example/trade?slug= ")).toBe(
      "https://t.example/trade?slug=",
    );
    expect(cleanTradeLinkBase("http://t.example/trade?slug=")).toBe("");
    expect(cleanTradeLinkBase("javascript:alert(1)//")).toBe("");
    expect(cleanTradeLinkBase("https://t.example/a b")).toBe("");
    expect(cleanTradeLinkBase(`https://t.example/${"x".repeat(600)}`)).toBe("");
    expect(cleanTradeLinkBase(undefined)).toBe("");
    expect(cleanTradeLinkBase(42)).toBe("");
  });
});

describe("tradeLinkFor", () => {
  it("配了前缀:前缀 + 编码后的 market slug,和以前写死的样子一致", () => {
    setTradeLinkBase(
      "https://onchain-dev.wired.fund/polymarket/trade-slug?slug=",
    );
    expect(getTradeLinkBase()).toBe(
      "https://onchain-dev.wired.fund/polymarket/trade-slug?slug=",
    );
    expect(tradeLinkFor("will-x-happy", "event-x")).toBe(
      "https://onchain-dev.wired.fund/polymarket/trade-slug?slug=will-x-happy",
    );
    expect(tradeLinkFor(null, "event x")).toBe(
      "https://onchain-dev.wired.fund/polymarket/trade-slug?slug=event%20x",
    );
    expect(tradeLinkFor(null, null)).toBeNull();
  });

  it("没配:有事件短名去 Polymarket 事件页,只有市场短名去 /market/,带推荐参数", () => {
    expect(tradeLinkFor("will-x", "event-x")).toBe(
      "https://polymarket.com/event/event-x",
    );
    expect(tradeLinkFor("will-x", null)).toBe(
      "https://polymarket.com/market/will-x",
    );
    setReferralParams({ prediction: [["via", "ww"]] });
    expect(tradeLinkFor("will-x", null)).toBe(
      "https://polymarket.com/market/will-x?via=ww",
    );
    expect(tradeLinkFor(undefined, undefined)).toBeNull();
  });

  it("坏的前缀当没配", () => {
    setTradeLinkBase("ftp://x.example/");
    expect(getTradeLinkBase()).toBe("");
    expect(tradeLinkFor("will-x", "event-x")).toBe(
      "https://polymarket.com/event/event-x",
    );
  });
});
