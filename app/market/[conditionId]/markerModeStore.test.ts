import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARKERS_STORE_KEY } from "../../../lib/markerModeRules";
import {
  getMarkerMode,
  loadMarkerMode,
  resetMarkerModeStoreForTest,
  setMarkerMode,
  subscribeMarkerMode,
} from "./markerModeStore";

// 市场卡标记画法在浏览器里的那一份（拆单聚合 S19，P17）：默认按合单，切回逐笔记在本机，不进地址
// 栏。测试跑在 node 里，localStorage 用一个假的顶上。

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
  resetMarkerModeStoreForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("读本机记着的", () => {
  it("没记过：按合单，什么都不写", () => {
    expect(loadMarkerMode()).toBe("order");
    expect(store.map.size).toBe(0);
  });

  it("记着逐笔：读出来是逐笔", () => {
    store.map.set(MARKERS_STORE_KEY, "fill");
    expect(loadMarkerMode()).toBe("fill");
    expect(getMarkerMode()).toBe("fill");
  });

  it("读坏了按默认（按合单）", () => {
    for (const bad of ["{bad", "orders", "", "FILL"]) {
      resetMarkerModeStoreForTest();
      store.map.set(MARKERS_STORE_KEY, bad);
      expect(loadMarkerMode(), bad).toBe("order");
    }
  });

  it("只读一次：同一个标签页里别处改了 localStorage 不跟着变", () => {
    expect(loadMarkerMode()).toBe("order");
    store.map.set(MARKERS_STORE_KEY, "fill");
    expect(loadMarkerMode()).toBe("order");
  });

  it("localStorage 不可用：从默认开始，切换照样生效", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(loadMarkerMode()).toBe("order");
    setMarkerMode("fill");
    expect(getMarkerMode()).toBe("fill");
  });
});

describe("访客切换", () => {
  it("切回逐笔记下来；再切回按合单删掉那一项", () => {
    setMarkerMode("fill");
    expect(store.map.get(MARKERS_STORE_KEY)).toBe("fill");
    setMarkerMode("order");
    expect(store.map.has(MARKERS_STORE_KEY)).toBe(false);
    expect(getMarkerMode()).toBe("order");
  });

  it("切换前先读记着的：记着逐笔时点一下逐笔什么都不变", () => {
    store.map.set(MARKERS_STORE_KEY, "fill");
    const seen: string[] = [];
    subscribeMarkerMode(() => seen.push(getMarkerMode()));
    setMarkerMode("fill");
    // 读到「逐笔」通知一次，点的那一下和读到的一样，不再通知。
    expect(seen).toEqual(["fill"]);
    expect(store.map.get(MARKERS_STORE_KEY)).toBe("fill");
  });

  it("订阅的人每切一次收到一次，退订之后收不到", () => {
    const seen: string[] = [];
    const off = subscribeMarkerMode(() => seen.push(getMarkerMode()));
    setMarkerMode("fill");
    setMarkerMode("fill");
    setMarkerMode("order");
    off();
    setMarkerMode("fill");
    expect(seen).toEqual(["fill", "order"]);
  });
});
