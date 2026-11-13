"use client";

import {
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { stepCursor } from "./cursor";

// 图表共用的交互层:悬停、手指点按、方向键选中同一个下标(第几段、第几个点)。LevelChart、
// FlowBars、TimePanes 和后面的散点都用它,所以几张图的手感一样:
//   - 鼠标移动跟着选;移出图就收起。
//   - 手指点一下选中并留着读数(抬起手指也会触发 pointerleave,不能在那时收);点别处(失焦)
//     才收。手指按下去是要滚页面(浏览器接手,pointercancel):别留一个没人要的读数。
//   - 图拿到焦点(Tab 进来)先选最近的一段;左右方向键挪一格,Home、End 到两头。
//
// pick 把指针位置换成下标(没落在任何一格上是 null),由各张图自己给,因为「一格」在时间图里
// 是一段时间、在散点里是最近的那个点。

export interface ChartCursorHandlers {
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerLeave: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onFocus: (e: FocusEvent<HTMLElement>) => void;
  onBlur: (e: FocusEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

export function useChartCursor(
  n: number,
  pick: (clientX: number, clientY: number, el: HTMLElement) => number | null,
): {
  cursor: number | null;
  setCursor: (i: number | null) => void;
  handlers: ChartCursorHandlers;
} {
  const [cursor, setCursor] = useState<number | null>(null);
  const handlers: ChartCursorHandlers = {
    onPointerMove: (e) =>
      setCursor(pick(e.clientX, e.clientY, e.currentTarget)),
    onPointerDown: (e) =>
      setCursor(pick(e.clientX, e.clientY, e.currentTarget)),
    onPointerLeave: (e) => {
      if (e.pointerType === "mouse") setCursor(null);
    },
    onPointerCancel: () => setCursor(null),
    onFocus: () => setCursor((c) => c ?? (n > 0 ? n - 1 : null)),
    onBlur: () => setCursor(null),
    onKeyDown: (e) => {
      const next = stepCursor(e.key, cursor, n);
      if (next == null) return;
      e.preventDefault();
      setCursor(next);
    },
  };
  return {
    cursor: cursor != null && cursor < n ? cursor : null,
    setCursor,
    handlers,
  };
}
