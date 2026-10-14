import { describe, expect, it } from "vitest";
import { lastCloseView, sessionMarketName } from "./updownSessionView";

// /manage 涨跌模拟「最近连接会话」表的纯展示逻辑(与渲染分开,才测得动 —— reconcileView 同一纪律)。
// 会话行来自 /api/admin/updown 的 overview.sessions:每个市场一条连接后行带 slug / last_close,旧版按窗口的行两者为 null。
describe("sessionMarketName", () => {
  it("slug → 大写币种 + 周期", () => {
    expect(sessionMarketName("btc-updown-5m-1800000000")).toBe("BTC 5m");
    expect(sessionMarketName("hype-updown-15m-1800000000")).toBe("HYPE 15m");
  });

  it("旧版按窗口的行(slug 为 null)或认不出的 slug → null,页面只显示窗口时间", () => {
    expect(sessionMarketName(null)).toBeNull();
    expect(sessionMarketName("not-a-market")).toBeNull();
  });
});

describe("lastCloseView", () => {
  it("1013 开头 = 服务端判定慢消费者:标红并带说明", () => {
    expect(lastCloseView("1013 slow consumer: send buffer full")).toEqual({
      text: "1013 slow consumer: send buffer full",
      slowConsumer: true,
    });
  });

  it("其它断线原样显示、不标红(判死写作 - silent)", () => {
    expect(lastCloseView("- silent")).toEqual({ text: "- silent", slowConsumer: false });
    expect(lastCloseView("1006 -")).toEqual({ text: "1006 -", slowConsumer: false });
    expect(lastCloseView("10130 x")).toEqual({ text: "10130 x", slowConsumer: false });
  });

  it("整段没断过线(null)→ null", () => {
    expect(lastCloseView(null)).toBeNull();
  });
});
