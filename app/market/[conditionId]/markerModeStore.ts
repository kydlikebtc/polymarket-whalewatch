"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  MARKERS_STORE_KEY,
  PAGE_MARKER_MODE,
  parseStoredMarkers,
  type MarkerMode,
} from "../../../lib/markerModeRules";

// 市场卡 01 复盘的标记画法在浏览器里的那一份（拆单聚合 S19，P17）。规则在 lib/markerModeRules.ts；
// 做法照「按成交、按订单」（app/filters/feedViewStore.ts），只是不进地址栏：
//
//   - 一个标签页里只有一份，K 线和价格曲线读的是同一个，换一个市场不重新读。
//   - 第一次用到时读本机记着的；访客每切一次，立刻记到本机。页面的默认（按合单）不记，切回默认时
//     删掉那一项。记着的值读坏了按默认。
//   - 别的标签页切了不跟着变，下一次打开页面才读到。

let state: MarkerMode = PAGE_MARKER_MODE;
let loaded = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function persist(v: MarkerMode): void {
  try {
    if (v === PAGE_MARKER_MODE) localStorage.removeItem(MARKERS_STORE_KEY);
    else localStorage.setItem(MARKERS_STORE_KEY, v);
  } catch {
    // 存不下（隐私模式等）就只在这一次访问里生效
  }
}

/** 第一次用到时读本机记着的。返回读完之后的画法。 */
export function loadMarkerMode(): MarkerMode {
  if (loaded) return state;
  loaded = true;
  let stored: MarkerMode = PAGE_MARKER_MODE;
  try {
    stored = parseStoredMarkers(localStorage.getItem(MARKERS_STORE_KEY));
  } catch {
    // localStorage 不可用：从默认开始
  }
  if (stored !== state) {
    state = stored;
    emit();
  }
  return state;
}

/** 访客切了一次。 */
export function setMarkerMode(v: MarkerMode): void {
  loadMarkerMode();
  if (v === state) return;
  state = v;
  persist(v);
  emit();
}

export function subscribeMarkerMode(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const getMarkerMode = (): MarkerMode => state;
const getServerMarkerMode = (): MarkerMode => PAGE_MARKER_MODE;

/** 只给测试用：回到刚打开标签页的样子。 */
export function resetMarkerModeStoreForTest(): void {
  state = PAGE_MARKER_MODE;
  loaded = false;
  listeners.clear();
}

/**
 * 市场卡用这份画法。ready 之前是页面的默认（服务端渲染和首帧读不到 localStorage）：等 ready 了
 * 再拉数据，否则记着「按成交」的访客会先按合单白拉一次。
 */
export function useMarkerMode(): {
  ready: boolean;
  mode: MarkerMode;
  setMode: (v: MarkerMode) => void;
} {
  const mode = useSyncExternalStore(
    subscribeMarkerMode,
    getMarkerMode,
    getServerMarkerMode,
  );
  const [ready, setReady] = useState(false);
  useEffect(() => {
    loadMarkerMode();
    setReady(true);
  }, []);
  return { ready, mode, setMode: setMarkerMode };
}
