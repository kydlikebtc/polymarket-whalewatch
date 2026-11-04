"use client";

import { useCallback, useRef, useState } from "react";

// 按容器实测宽度画 SVG 的图表共用(/status 的上游延迟曲线、市场卡的未平仓量走势):
// 回调 ref 挂上就量一次,之后跟着 ResizeObserver 走;没有 ResizeObserver 的环境
// 只量一次。宽度没量到之前是 null,调用方给一个默认宽度。
export function useElementWidth() {
  const [width, setWidth] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.current.observe(el);
  }, []);
  return [ref, width] as const;
}
