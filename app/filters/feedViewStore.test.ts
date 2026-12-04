import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FEED_VIEW_STORE_KEY } from "../../lib/feedViewRules";
import {
  adoptFeedView,
  getFeedView,
  resetFeedViewStoreForTest,
  setFeedView,
  subscribeFeedView,
} from "./feedViewStore";

// 浏览器里的那一份「按成交、按订单」（拆单聚合 S18，P16 验收 5 的浏览器这一半）：认领（本机
// 记着的 + 地址栏）、切、记下来。测试跑在 node 里，localStorage 用一个假的顶上。

class FakeStorage {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

let store: FakeStorage;

beforeEach(() => {
  store = new FakeStorage();
  vi.stubGlobal("localStorage", store);
  resetFeedViewStoreForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("一页挂载时认领", () => {
  it("本机没记、地址栏也没带：按成交，什么都不写", () => {
    expect(adoptFeedView("")).toBe("fill");
    expect(adoptFeedView("?minUsd=50000&side=BUY")).toBe("fill");
    expect(store.map.size).toBe(0);
  });

  it("地址栏没带：用本机记着的", () => {
    store.map.set(FEED_VIEW_STORE_KEY, "order");
    expect(adoptFeedView("?minUsd=50000")).toBe("order");
    expect(getFeedView()).toBe("order");
  });

  it("地址栏带了就听地址栏的，并且记下来（换一台设备打开链接，下次还是它）", () => {
    expect(adoptFeedView("?view=order")).toBe("order");
    expect(store.map.get(FEED_VIEW_STORE_KEY)).toBe("order");
  });

  it("地址栏说按成交、本机记着按订单：听地址栏的，本机的跟着改", () => {
    store.map.set(FEED_VIEW_STORE_KEY, "order");
    expect(adoptFeedView("?view=fill")).toBe("fill");
    expect(store.map.has(FEED_VIEW_STORE_KEY)).toBe(false);
  });

  it("地址栏的值认不出来：按默认", () => {
    store.map.set(FEED_VIEW_STORE_KEY, "order");
    expect(adoptFeedView("?view=orders")).toBe("fill");
    expect(store.map.has(FEED_VIEW_STORE_KEY)).toBe(false);
  });

  it("本机记着的读坏了：按默认", () => {
    store.map.set(FEED_VIEW_STORE_KEY, "{bad");
    expect(adoptFeedView("")).toBe("fill");
  });

  it("localStorage 用不了：按默认，不抛错", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
      removeItem() {
        throw new Error("denied");
      },
    });
    expect(adoptFeedView("")).toBe("fill");
    expect(adoptFeedView("?view=order")).toBe("order");
    setFeedView("fill");
    expect(getFeedView()).toBe("fill");
  });

  it("同一个标签页里第二页认领不重新读本机（站内换页沿用此刻的选择）", () => {
    store.map.set(FEED_VIEW_STORE_KEY, "order");
    expect(adoptFeedView("")).toBe("order");
    store.map.delete(FEED_VIEW_STORE_KEY);
    expect(adoptFeedView("")).toBe("order");
  });
});

describe("访客切换", () => {
  it("切到按订单就记下；切回默认把记着的删掉", () => {
    adoptFeedView("");
    setFeedView("order");
    expect(getFeedView()).toBe("order");
    expect(store.map.get(FEED_VIEW_STORE_KEY)).toBe("order");
    setFeedView("fill");
    expect(store.map.has(FEED_VIEW_STORE_KEY)).toBe(false);
  });

  it("变了才通知订阅者；退订之后不再通知", () => {
    adoptFeedView("");
    const fn = vi.fn();
    const off = subscribeFeedView(fn);
    setFeedView("fill");
    expect(fn).not.toHaveBeenCalled();
    setFeedView("order");
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    setFeedView("fill");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("刷新之后保持：记下的选择下一次打开页面读回来", () => {
    adoptFeedView("");
    setFeedView("order");
    resetFeedViewStoreForTest();
    expect(adoptFeedView("")).toBe("order");
  });
});
