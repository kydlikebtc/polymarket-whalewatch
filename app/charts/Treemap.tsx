"use client";

import { SiteA } from "../Link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Tone } from "../format";
import { treemapLabel, treemapLayout } from "./treemapLayout";

// 方块树图(热力图):一块一个链接,面积是它的数,颜色是涨跌和深浅。摆法在
// ./treemapLayout(纯函数,有测试),这里量出容器的大小、把块画出来。
//
// 画成一个个绝对定位的块,不用 SVG:块里的字要跟着块的大小换行、截断,SVG 的文字做不到。
// 块太小放不下字的时候只留颜色(写不写、写几行在 treemapLabel),完整的内容在悬停说明里
// (调用方给的 title),点进去也看得到。
// 颜色只用涨跌两个令牌往卡面色里掺(globals.css 的 .heat__cell),深浅由 pct 定。

export interface TreemapItem {
  key: string;
  /** 面积;不是正数的不画。 */
  value: number;
  tone: Tone;
  /** 颜色掺几成(0–100);持平和没有读数是 0。 */
  pct: number;
  href: string;
  /** 悬停说明:这一块完整的名字和数。 */
  title: string;
  /** 块里的两行字:名字、数。 */
  label: string;
  sub: string;
}

export function Treemap({
  items,
  ariaLabel,
}: {
  items: readonly TreemapItem[];
  /** 给读屏的图名(已经过 t())。 */
  ariaLabel: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setBox((prev) =>
        prev && prev.w === w && prev.h === h ? prev : { w, h },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rects = box
    ? treemapLayout(
        items.map((i) => i.value),
        box.w,
        box.h,
      )
    : [];

  return (
    <div ref={ref} className="heat" role="list" aria-label={ariaLabel}>
      {rects.map((r) => (
        <TreemapCell key={items[r.index].key} item={items[r.index]} rect={r} />
      ))}
    </div>
  );
}

/** 一块:绝对定位的链接,位置和大小是摆法算好的。分组的那一种(./GroupedTreemap)也用它。 */
export function TreemapCell({
  item: it,
  rect: r,
}: {
  item: TreemapItem;
  rect: { x: number; y: number; w: number; h: number };
}) {
  const label = treemapLabel(it.label, r.w, r.h);
  const style: CSSProperties & Record<"--heat", string> = {
    left: r.x,
    top: r.y,
    width: r.w,
    height: r.h,
    "--heat": `${it.pct}%`,
  };
  return (
    <SiteA
      role="listitem"
      className="heat__cell"
      data-tone={it.tone}
      href={it.href}
      target="_blank"
      rel="noreferrer"
      title={it.title}
      aria-label={it.title}
      style={style}
    >
      {label.nameLines > 0 ? (
        <span className="heat__name" data-lines={label.nameLines}>
          {it.label}
        </span>
      ) : null}
      {label.sub ? <span className="heat__sub">{it.sub}</span> : null}
    </SiteA>
  );
}
