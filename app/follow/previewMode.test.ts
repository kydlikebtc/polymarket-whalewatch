import { describe, it, expect } from "vitest";
import {
  DISPLAY_FALLBACK,
  effectiveDisplay,
  isPreviewRequested,
  previewGate,
  type DisplayFlags,
} from "./previewMode";

const CONFIGURED: DisplayFlags = {
  cards: false,
  curve: false,
  matrix: true,
  positions: true,
  showParams: false,
};

describe("isPreviewRequested", () => {
  it("只认 ?preview=admin", () => {
    expect(isPreviewRequested("?preview=admin")).toBe(true);
    expect(isPreviewRequested("?a=1&preview=admin&b=2")).toBe(true);
  });

  it("其它值一律不是预览 —— 不给任何「猜对了就进」的余地", () => {
    expect(isPreviewRequested("")).toBe(false);
    expect(isPreviewRequested("?preview=1")).toBe(false);
    expect(isPreviewRequested("?preview=true")).toBe(false);
    expect(isPreviewRequested("?preview=Admin")).toBe(false);
    expect(isPreviewRequested("?admin=1")).toBe(false);
  });
});

describe("previewGate · 令牌不生效要明确拒绝", () => {
  it("没请求预览 = off(公众的普通页面)", () => {
    expect(previewGate(false, false)).toBe("off");
    // 开发态服务端恒放行(admin=true),但没请求就仍是普通页面。
    expect(previewGate(false, true)).toBe("off");
  });

  it("请求了且服务端确认全量 = granted", () => {
    expect(previewGate(true, true)).toBe("granted");
  });

  it("请求了但令牌没生效 = denied,不是「退回公开视图」", () => {
    // 静默降级是这个页面最不该有的行为:它的用途就是核对「藏对了没有」,
    // 如果分不清此刻站在谁的视角,核对本身就失去意义。
    expect(previewGate(true, false)).toBe("denied");
  });
});

describe("effectiveDisplay", () => {
  it("off:一律按配置渲染", () => {
    expect(effectiveDisplay(CONFIGURED, "off")).toEqual(CONFIGURED);
  });

  it("granted:四块全开 + 显示参数", () => {
    expect(effectiveDisplay(CONFIGURED, "granted")).toEqual({
      cards: true,
      curve: true,
      matrix: true,
      positions: true,
      showParams: true,
    });
  });

  it("denied:不放开(页面另有一道门,不会走到渲染内容那一步)", () => {
    expect(effectiveDisplay(CONFIGURED, "denied")).toEqual(CONFIGURED);
  });

  it("配置本身全开时,off 与 granted 看起来一样(但来源不同)", () => {
    const allOn: DisplayFlags = {
      cards: true,
      curve: true,
      matrix: true,
      positions: true,
      showParams: true,
    };
    expect(effectiveDisplay(allOn, "off")).toEqual(allOn);
    expect(effectiveDisplay(allOn, "granted")).toEqual(allOn);
  });
});

describe("DISPLAY_FALLBACK", () => {
  it("旧响应兜底:四块照画,但参数不画", () => {
    // 兜底绝不能比配置更宽松 —— 一次响应降级就把刚藏起来的阈值画出来,
    // 是最糟的失效方式。
    expect(DISPLAY_FALLBACK.cards).toBe(true);
    expect(DISPLAY_FALLBACK.showParams).toBe(false);
  });
});
