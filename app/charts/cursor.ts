// 图表的「选中哪一格」的键盘规则(纯函数,有测试)。鼠标、手指、方向键都落到同一个下标上,
// 组件里的 useChartCursor 只负责把事件接过来。

/**
 * 按了 key 之后选中第几个(一共 n 个)。还没选中时从最后一个(最近的那一段)算起。
 * 不是方向键、Home、End 就返回 null(这一下不归图管,别 preventDefault)。
 */
export function stepCursor(
  key: string,
  cursor: number | null,
  n: number,
): number | null {
  if (n <= 0) return null;
  const base = cursor ?? n - 1;
  const next =
    key === "ArrowLeft"
      ? base - 1
      : key === "ArrowRight"
        ? base + 1
        : key === "Home"
          ? 0
          : key === "End"
            ? n - 1
            : null;
  if (next == null) return null;
  return Math.min(n - 1, Math.max(0, next));
}

/** 指针在元素里的横坐标换成 SVG 里的横坐标(SVG 按 width 像素画,元素可能被 CSS 缩放)。 */
export function svgX(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  width: number,
): number {
  return ((clientX - rectLeft) / Math.max(1, rectWidth)) * width;
}
