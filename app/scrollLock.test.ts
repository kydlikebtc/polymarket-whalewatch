import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockPageScroll } from "./scrollLock";

// 测试环境是 node,没有 document:给一个只有 body.style.overflow 的替身就够了。
const style = { overflow: "" };

beforeEach(() => {
  style.overflow = "";
  vi.stubGlobal("document", { body: { style } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lockPageScroll", () => {
  it("锁上是 hidden,松开还原成原来的值", () => {
    style.overflow = "clip";
    const release = lockPageScroll();
    expect(style.overflow).toBe("hidden");
    release();
    expect(style.overflow).toBe("clip");
  });

  it("两层叠着,先开的先关:还锁着,最后一层松开才还原(抽屉开着时打开搜索就是这个顺序)", () => {
    const sheet = lockPageScroll();
    const palette = lockPageScroll();
    sheet();
    expect(style.overflow).toBe("hidden");
    palette();
    expect(style.overflow).toBe("");
  });

  it("两层叠着,后开的先关:也一样", () => {
    const a = lockPageScroll();
    const b = lockPageScroll();
    b();
    expect(style.overflow).toBe("hidden");
    a();
    expect(style.overflow).toBe("");
  });

  it("同一层松开两次只算一次(React 开发模式下清理函数会多跑一遍)", () => {
    const a = lockPageScroll();
    const b = lockPageScroll();
    a();
    a();
    expect(style.overflow).toBe("hidden");
    b();
    expect(style.overflow).toBe("");
  });

  it("全松开以后再锁,记的是这一次来之前的值", () => {
    lockPageScroll()();
    style.overflow = "auto";
    const release = lockPageScroll();
    expect(style.overflow).toBe("hidden");
    release();
    expect(style.overflow).toBe("auto");
  });
});
