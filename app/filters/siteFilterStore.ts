"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  clearFilterDims,
  DEFAULT_SITE_FILTER,
  FILTER_STORE_KEY,
  filterFromSearch,
  parseStoredFilter,
  sameFilter,
  storedFilter,
  type FilterDim,
  type SiteFilter,
} from "../../lib/siteFilterRules";

// 全局筛选在浏览器里的那一份状态(Coinglass 方向第二期 ⑤,2026-11-11)。
//
// 规则(有哪几档、默认值、地址栏和本机存的字怎么读怎么写)在 lib/siteFilterRules.ts;
// 这里只管「现在是什么」和「什么时候变」:
//
//   - 一个标签页里只有一份(模块里的一个变量),每一页读的都是它。站内换页不重新读,
//     所以从首页点到总表,筛选原样跟过去。
//   - 一页挂载的时候「认领」一次(adoptFilter):先读本机记着的,再看地址栏。地址栏里
//     带了这一页的筛选参数,就全听地址栏的,并且记下来;一样都没带,用记着的。
//   - 之后访客每改一样(patchFilter),立刻记到本机。屏幕上是什么,记着的就是什么。
//   - 别的标签页改了筛选,这个标签页不跟着变:筛选是「这一页现在在看什么」,不能在
//     访客眼皮底下换掉。下一次打开页面才读到。
//
// 把筛选写回地址栏是每一页自己的事(它还有自己的参数要一起写),见各页的 useEffect。

let state: SiteFilter = DEFAULT_SITE_FILTER;
/** 本机记着的读过没有(一个标签页只读一次)。 */
let loaded = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function persist(f: SiteFilter): void {
  try {
    const raw = storedFilter(f);
    if (raw == null) localStorage.removeItem(FILTER_STORE_KEY);
    else localStorage.setItem(FILTER_STORE_KEY, raw);
  } catch {
    // 存不下(隐私模式等)就只在这一次访问里生效
  }
}

function load(): void {
  if (loaded) return;
  loaded = true;
  let stored = DEFAULT_SITE_FILTER;
  try {
    stored = parseStoredFilter(localStorage.getItem(FILTER_STORE_KEY));
  } catch {
    // localStorage 不可用:从默认开始
  }
  if (!sameFilter(stored, state)) {
    state = stored;
    emit();
  }
}

function commit(next: SiteFilter): void {
  if (sameFilter(next, state)) return;
  state = next;
  persist(next);
  emit();
}

export function subscribeFilter(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const getFilter = (): SiteFilter => state;
const getServerFilter = (): SiteFilter => DEFAULT_SITE_FILTER;

/**
 * 一页挂载时认领筛选。dims 是这一页读的那几样,search 是地址栏的查询串。返回认领之后
 * 的状态。
 */
export function adoptFilter(
  dims: readonly FilterDim[],
  search: string,
): SiteFilter {
  load();
  const fromUrl = filterFromSearch(new URLSearchParams(search), dims);
  if (fromUrl) commit({ ...state, ...fromUrl });
  return state;
}

/** 访客改了一样或几样。 */
export function patchFilter(p: Partial<SiteFilter>): void {
  load();
  commit({ ...state, ...p });
}

/** 只给测试用:回到刚打开标签页的样子。 */
export function resetFilterStoreForTest(): void {
  state = DEFAULT_SITE_FILTER;
  loaded = false;
  listeners.clear();
}

/**
 * 一页用全局筛选。dims 是这一页读的那几样,要是模块里的常数(每次渲染同一个数组)。
 *
 * ready 之前 filter 是默认值:服务端渲染和首帧没有地址栏也没有 localStorage。页面等
 * ready 了再拉数据、再往地址栏回写,否则会先按默认值拉一次,还会把带来的参数抹掉。
 */
export function useSiteFilter(dims: readonly FilterDim[]): {
  ready: boolean;
  filter: SiteFilter;
  patch: (p: Partial<SiteFilter>) => void;
  /** 把这一页读的那几样放回默认。 */
  clear: () => void;
} {
  const filter = useSyncExternalStore(
    subscribeFilter,
    getFilter,
    getServerFilter,
  );
  const [ready, setReady] = useState(false);
  useEffect(() => {
    adoptFilter(dims, window.location.search);
    setReady(true);
  }, [dims]);
  const clear = useCallback(
    () => patchFilter(clearFilterDims(getFilter(), dims)),
    [dims],
  );
  return { ready, filter, patch: patchFilter, clear };
}
