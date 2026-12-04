"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  basisFromSearch,
  DEFAULT_FLOW_BASIS,
  FLOW_BASIS_STORE_KEY,
  parseStoredBasis,
  type FlowBasis,
} from "../../lib/flowBasisRules";

// 大单资金流「按单笔、按合单」在浏览器里的那一份选择(拆单聚合 S24,P22)。规则在
// lib/flowBasisRules.ts;做法照「按成交、按订单」(./feedViewStore.ts)和全站筛选:
//
//   - 一个标签页里只有一份,鲸鱼排行页和资金流向页读的是同一个;站内换页不重新读。
//   - 一页挂载时认领一次(adoptFlowBasis):先读本机记着的,地址栏里带了 basis 就听地址栏
//     的,并且记下来。
//   - 访客每切一次,立刻记到本机。别的标签页切了不跟着变,下一次打开页面才读到。
//
// 写回地址栏是每一页自己的事(和它的筛选参数一起写),见各页的 useEffect。

let state: FlowBasis = DEFAULT_FLOW_BASIS;
let loaded = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function persist(v: FlowBasis): void {
  try {
    if (v === DEFAULT_FLOW_BASIS) localStorage.removeItem(FLOW_BASIS_STORE_KEY);
    else localStorage.setItem(FLOW_BASIS_STORE_KEY, v);
  } catch {
    // 存不下(隐私模式等)就只在这一次访问里生效
  }
}

function load(): void {
  if (loaded) return;
  loaded = true;
  let stored: FlowBasis = DEFAULT_FLOW_BASIS;
  try {
    stored = parseStoredBasis(localStorage.getItem(FLOW_BASIS_STORE_KEY));
  } catch {
    // localStorage 不可用:从默认开始
  }
  if (stored !== state) {
    state = stored;
    emit();
  }
}

function commit(next: FlowBasis): void {
  if (next === state) return;
  state = next;
  persist(next);
  emit();
}

export function subscribeFlowBasis(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const getFlowBasis = (): FlowBasis => state;
const getServerFlowBasis = (): FlowBasis => DEFAULT_FLOW_BASIS;

/** 一页挂载时认领选择。search 是地址栏的查询串。返回认领之后的选择。 */
export function adoptFlowBasis(search: string): FlowBasis {
  load();
  const fromUrl = basisFromSearch(new URLSearchParams(search));
  if (fromUrl != null) {
    // 地址栏说了算,并且记下来(和此刻一样也记:换一台设备打开链接,下次还是它)。
    if (fromUrl === state) persist(fromUrl);
    else commit(fromUrl);
  }
  return state;
}

/** 访客切了一次。 */
export function setFlowBasis(v: FlowBasis): void {
  load();
  commit(v);
}

/** 只给测试用:回到刚打开标签页的样子。 */
export function resetFlowBasisStoreForTest(): void {
  state = DEFAULT_FLOW_BASIS;
  loaded = false;
  listeners.clear();
}

/**
 * 一页用这份选择。ready 之前是默认值(服务端渲染和首帧没有地址栏也没有 localStorage):页面等
 * ready 了再拉数据、再往地址栏回写,否则会先按默认值拉一次,还会把带来的参数抹掉。
 */
export function useFlowBasis(): {
  ready: boolean;
  basis: FlowBasis;
  setBasis: (v: FlowBasis) => void;
} {
  const basis = useSyncExternalStore(
    subscribeFlowBasis,
    getFlowBasis,
    getServerFlowBasis,
  );
  const [ready, setReady] = useState(false);
  useEffect(() => {
    adoptFlowBasis(window.location.search);
    setReady(true);
  }, []);
  return { ready, basis, setBasis: setFlowBasis };
}
