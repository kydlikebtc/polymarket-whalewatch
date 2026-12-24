"use client";

import { useState, useSyncExternalStore } from "react";

// 一张表先画几行、点一下再添几行(下一轮优化 R13,2026-12-24)。
//
// 手机上一行折成一张卡片,300 行有七万多像素高。这里定一条规矩,所有长列表共用:手机先画 30 行,
// 点一次再添 30 行;桌面先画 cap 行,点一次全部画出来。排序、筛选和合计都还是按全部的行算。

export const NARROW_QUERY = "(max-width: 640px)";
export const PHONE_ROWS = 30;
/** 两张扫描表在桌面先画几行:低门槛的 24 小时扫描能有六千行。 */
export const SCAN_ROWS = 300;

/** 窄屏(表折成卡片的那个宽度)。服务端和首帧一律当宽屏。 */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(NARROW_QUERY);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
}

/** 点了 clicks 次以后画几行。 */
export function rowLimit(
  total: number,
  o: { narrow: boolean; clicks: number; cap: number; first?: number },
): number {
  if (o.narrow) {
    const first = Math.min(o.first ?? PHONE_ROWS, o.cap);
    return Math.min(total, first + o.clicks * PHONE_ROWS);
  }
  return o.clicks > 0 ? total : Math.min(total, o.cap);
}

export interface RowPager {
  /** 画前几行。 */
  limit: number;
  /** 还有几行没画;0 就不放按钮。 */
  hidden: number;
  /** 再点一次会多出几行。 */
  step: number;
  more: () => void;
}

export function useRowPager(
  total: number,
  o: { cap?: number; first?: number } = {},
): RowPager {
  const narrow = useNarrow();
  const [clicks, setClicks] = useState(0);
  const cap = o.cap ?? total;
  const at = (n: number): number =>
    rowLimit(total, { narrow, clicks: n, cap, first: o.first });
  const limit = at(clicks);
  return {
    limit,
    hidden: total - limit,
    step: at(clicks + 1) - limit,
    more: () => setClicks((n) => n + 1),
  };
}
