import type { ReactNode } from "react";
import { tipLeft } from "./scale";

// 图表的提示框:以 x 为中线放在图的上沿外面(.lag-tip 往上挪自己的高度),横向夹在整张图
// 里(见 scale.ts 的 tipLeft)。写什么由页面给。
export function ChartTip({
  x,
  width,
  maxW = 240,
  children,
}: {
  /** 选中的那一段(那个点)的横坐标。 */
  x: number;
  /** 整张图的宽度。 */
  width: number;
  /** 提示框最宽多少(.lag-tip--wide 是 240)。 */
  maxW?: number;
  children: ReactNode;
}) {
  return (
    <div
      className="lag-tip lag-tip--wide"
      role="status"
      style={{ left: tipLeft(x, width, maxW) }}
    >
      {children}
    </div>
  );
}
