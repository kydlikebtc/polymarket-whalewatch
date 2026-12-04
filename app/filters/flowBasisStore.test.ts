import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLOW_BASIS_STORE_KEY } from "../../lib/flowBasisRules";
import {
  adoptFlowBasis,
  getFlowBasis,
  resetFlowBasisStoreForTest,
  setFlowBasis,
  subscribeFlowBasis,
} from "./flowBasisStore";

// 浏览器里的那一份「按单笔、按合单」(拆单聚合 S24,P22):认领(本机记着的 + 地址栏)、切、
// 记下来。测试跑在 node 里,localStorage 用一个假的顶上。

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
  resetFlowBasisStoreForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("一页挂载时认领", () => {
  it("本机没记、地址栏也没带:按单笔,什么都不写", () => {
    expect(adoptFlowBasis("")).toBe("fill");
    expect(adoptFlowBasis("?win=7d&min=10000")).toBe("fill");
    expect(store.map.size).toBe(0);
  });

  it("地址栏没带:用本机记着的", () => {
    store.map.set(FLOW_BASIS_STORE_KEY, "order");
    expect(adoptFlowBasis("?win=7d")).toBe("order");
    expect(getFlowBasis()).toBe("order");
  });

  it("地址栏带了就听地址栏的,并且记下来(换一台设备打开链接,下次还是它)", () => {
    expect(adoptFlowBasis("?basis=order")).toBe("order");
    expect(store.map.get(FLOW_BASIS_STORE_KEY)).toBe("order");
  });

  it("地址栏说按单笔、本机记着按合单:听地址栏的,本机的跟着改", () => {
    store.map.set(FLOW_BASIS_STORE_KEY, "order");
    expect(adoptFlowBasis("?basis=fill")).toBe("fill");
    expect(store.map.has(FLOW_BASIS_STORE_KEY)).toBe(false);
  });

  it("地址栏的值认不出来:按默认", () => {
    store.map.set(FLOW_BASIS_STORE_KEY, "order");
    expect(adoptFlowBasis("?basis=orders")).toBe("fill");
    expect(store.map.has(FLOW_BASIS_STORE_KEY)).toBe(false);
  });

  it("本机记着的读坏了:按默认", () => {
    store.map.set(FLOW_BASIS_STORE_KEY, "{bad");
    expect(adoptFlowBasis("")).toBe("fill");
  });

  it("「按成交、按订单」的 view 参数不算数", () => {
    expect(adoptFlowBasis("?view=order")).toBe("fill");
    expect(store.map.size).toBe(0);
  });

  it("localStorage 用不了:按默认,不抛错", () => {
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
    expect(adoptFlowBasis("")).toBe("fill");
    expect(adoptFlowBasis("?basis=order")).toBe("order");
    setFlowBasis("fill");
    expect(getFlowBasis()).toBe("fill");
  });

  it("同一个标签页里第二页认领不重新读本机(站内换页沿用此刻的选择)", () => {
    store.map.set(FLOW_BASIS_STORE_KEY, "order");
    expect(adoptFlowBasis("")).toBe("order");
    store.map.delete(FLOW_BASIS_STORE_KEY);
    expect(adoptFlowBasis("")).toBe("order");
  });
});

describe("访客切换", () => {
  it("切到按合单就记下;切回默认把记着的删掉", () => {
    adoptFlowBasis("");
    setFlowBasis("order");
    expect(getFlowBasis()).toBe("order");
    expect(store.map.get(FLOW_BASIS_STORE_KEY)).toBe("order");
    setFlowBasis("fill");
    expect(store.map.has(FLOW_BASIS_STORE_KEY)).toBe(false);
  });

  it("变了才通知订阅者;退订之后不再通知", () => {
    adoptFlowBasis("");
    const fn = vi.fn();
    const off = subscribeFlowBasis(fn);
    setFlowBasis("fill");
    expect(fn).not.toHaveBeenCalled();
    setFlowBasis("order");
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    setFlowBasis("fill");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("刷新之后保持:记下的选择下一次打开页面读回来", () => {
    adoptFlowBasis("");
    setFlowBasis("order");
    resetFlowBasisStoreForTest();
    expect(adoptFlowBasis("")).toBe("order");
  });
});
