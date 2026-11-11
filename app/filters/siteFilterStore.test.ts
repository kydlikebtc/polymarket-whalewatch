import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SITE_FILTER,
  FILTER_DIMS,
  FILTER_STORE_KEY,
  type FilterDim,
} from "../../lib/siteFilterRules";
import {
  adoptFilter,
  getFilter,
  patchFilter,
  resetFilterStoreForTest,
  subscribeFilter,
} from "./siteFilterStore";

// 浏览器里的那一份筛选状态:认领(本机记着的 + 地址栏)、改、记下来。测试跑在 node 里,
// localStorage 用一个假的顶上。

class FakeStorage {
  readonly map = new Map<string, string>();
  reads = 0;
  getItem(k: string): string | null {
    this.reads += 1;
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
const stored = (): unknown => {
  const raw = store.map.get(FILTER_STORE_KEY);
  return raw == null ? null : JSON.parse(raw);
};
const remember = (v: unknown): void => {
  store.map.set(FILTER_STORE_KEY, JSON.stringify(v));
};

beforeEach(() => {
  store = new FakeStorage();
  vi.stubGlobal("localStorage", store);
  resetFilterStoreForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("一页挂载时认领筛选", () => {
  it("本机没记、地址栏也没带:就是默认,什么都不写", () => {
    expect(adoptFilter(FILTER_DIMS, "")).toEqual(DEFAULT_SITE_FILTER);
    expect(getFilter()).toEqual(DEFAULT_SITE_FILTER);
    expect(store.map.size).toBe(0);
  });

  it("地址栏没带筛选:用本机记着的", () => {
    remember({ cat: "Sports", win: "4h", min: 10_000, watch: true });
    expect(adoptFilter(FILTER_DIMS, "?q=fed&sort=vol24")).toEqual({
      cat: "Sports",
      win: "4h",
      min: 10_000,
      watch: true,
    });
  });

  it("地址栏带了筛选:全听地址栏的(没写的是默认),并且记下来", () => {
    remember({ cat: "Sports", win: "4h", min: 10_000, watch: true });
    expect(adoptFilter(FILTER_DIMS, "?win=7d")).toEqual({
      cat: null,
      win: "7d",
      min: 2000,
      watch: false,
    });
    expect(stored()).toEqual({
      cat: null,
      win: "7d",
      min: 2000,
      watch: false,
    });
  });

  it("这一页不读的那几样,留着本机记着的", () => {
    remember({ cat: "Sports", win: "4h", min: 10_000, watch: true });
    const dims: FilterDim[] = ["cat", "watch"];
    expect(adoptFilter(dims, "?cat=Politics")).toEqual({
      cat: "Politics",
      win: "4h",
      min: 10_000,
      watch: false,
    });
    // 地址栏里只有这一页不读的参数:等于没带。
    resetFilterStoreForTest();
    remember({ cat: "Sports", win: "4h", min: 10_000, watch: true });
    expect(adoptFilter(dims, "?win=1h&min=50000")).toEqual({
      cat: "Sports",
      win: "4h",
      min: 10_000,
      watch: true,
    });
  });

  it("cat=all:明说不带筛选,记着的那一份也清掉", () => {
    remember({ cat: "Sports", win: "4h", min: 10_000, watch: true });
    expect(adoptFilter(FILTER_DIMS, "?q=fed&thin=1&short=1&cat=all")).toEqual(
      DEFAULT_SITE_FILTER,
    );
    expect(store.map.has(FILTER_STORE_KEY)).toBe(false);
  });

  it("本机存的字坏了:从默认开始,不出错", () => {
    store.map.set(FILTER_STORE_KEY, "{not json");
    expect(adoptFilter(FILTER_DIMS, "")).toEqual(DEFAULT_SITE_FILTER);
    store.map.set(FILTER_STORE_KEY, JSON.stringify({ win: "2h", min: 5 }));
    resetFilterStoreForTest();
    expect(adoptFilter(FILTER_DIMS, "")).toEqual(DEFAULT_SITE_FILTER);
  });

  it("一个标签页里本机记着的只读一次:站内换页,筛选原样跟过去", () => {
    remember({ cat: "Sports", win: "24h", min: 2000, watch: false });
    adoptFilter(FILTER_DIMS, "");
    patchFilter({ win: "1h" });
    // 别的标签页这时候改了记着的那一份:这个标签页不跟着变。
    remember({ cat: "Crypto", win: "7d", min: 50_000, watch: true });
    const reads = store.reads;
    expect(adoptFilter(FILTER_DIMS, "")).toEqual({
      cat: "Sports",
      win: "1h",
      min: 2000,
      watch: false,
    });
    expect(store.reads).toBe(reads);
  });
});

describe("访客改筛选", () => {
  it("改一样:立刻记到本机,别的不动", () => {
    adoptFilter(FILTER_DIMS, "");
    patchFilter({ cat: "Sports" });
    expect(getFilter()).toEqual({ ...DEFAULT_SITE_FILTER, cat: "Sports" });
    expect(stored()).toEqual({
      cat: "Sports",
      win: "24h",
      min: 2000,
      watch: false,
    });
    patchFilter({ min: 50_000, watch: true });
    expect(stored()).toEqual({
      cat: "Sports",
      win: "24h",
      min: 50_000,
      watch: true,
    });
  });

  it("改回全是默认:本机那条记录删掉", () => {
    adoptFilter(FILTER_DIMS, "?cat=Sports");
    expect(store.map.has(FILTER_STORE_KEY)).toBe(true);
    patchFilter({ cat: null });
    expect(getFilter()).toEqual(DEFAULT_SITE_FILTER);
    expect(store.map.has(FILTER_STORE_KEY)).toBe(false);
  });

  it("还没认领就改:先读本机记着的,再在它上面改", () => {
    remember({ cat: "Sports", win: "4h", min: 2000, watch: false });
    patchFilter({ watch: true });
    expect(getFilter()).toEqual({
      cat: "Sports",
      win: "4h",
      min: 2000,
      watch: true,
    });
  });

  it("变了才通知;没变不通知,也不换对象(页面不会白白重画、重拉)", () => {
    adoptFilter(FILTER_DIMS, "");
    const fn = vi.fn();
    const off = subscribeFilter(fn);
    const before = getFilter();
    patchFilter({ win: "24h" });
    patchFilter({});
    expect(fn).not.toHaveBeenCalled();
    expect(getFilter()).toBe(before);
    patchFilter({ win: "4h" });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(getFilter()).not.toBe(before);
    off();
    patchFilter({ win: "7d" });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("认领时读到了记着的筛选:通知已经在听的页面", () => {
    remember({ cat: "Sports", win: "24h", min: 2000, watch: false });
    const fn = vi.fn();
    subscribeFilter(fn);
    adoptFilter(FILTER_DIMS, "");
    expect(fn).toHaveBeenCalledTimes(1);
    // 地址栏和记着的一样:不再通知第二次。
    resetFilterStoreForTest();
    const again = vi.fn();
    subscribeFilter(again);
    adoptFilter(FILTER_DIMS, "?cat=Sports");
    expect(again).toHaveBeenCalledTimes(1);
  });
});

describe("localStorage 用不了(隐私模式等)", () => {
  it("读和写都出错:这一次访问里照常能筛,只是不记住", () => {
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
    expect(adoptFilter(FILTER_DIMS, "?win=4h")).toEqual({
      ...DEFAULT_SITE_FILTER,
      win: "4h",
    });
    patchFilter({ cat: "Sports" });
    expect(getFilter()).toEqual({
      cat: "Sports",
      win: "4h",
      min: 2000,
      watch: false,
    });
    patchFilter({ cat: null, win: "24h" });
    expect(getFilter()).toEqual(DEFAULT_SITE_FILTER);
  });

  it("根本没有 localStorage(服务端渲染):不出错", () => {
    vi.unstubAllGlobals();
    expect(adoptFilter(FILTER_DIMS, "")).toEqual(DEFAULT_SITE_FILTER);
    patchFilter({ watch: true });
    expect(getFilter().watch).toBe(true);
  });
});
