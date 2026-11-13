import type { ReactNode } from "react";
import { tipLeft } from "./scale";

// 图表的提示框:以 x 为中线放在 y 的上面(.lag-tip 往上挪自己的高度;y 缺省是图的上沿,
// 时间图都这样放;below 时放在 y 的下面,散点里靠上的点用),横向夹在整张图里(见 scale.ts
// 的 tipLeft)。写什么由页面给。
export function ChartTip({
  x,
  y,
  below = false,
  width,
  maxW = 240,
  children,
}: {
  /** 选中的那一段(那个点)的横坐标。 */
  x: number;
  /** 提示框的下沿落在哪(散点放在点的上面);缺省是图的上沿。 */
  y?: number;
  /** 放在 y 的下面(上沿落在 y)。 */
  below?: boolean;
  /** 整张图的宽度。 */
  width: number;
  /** 提示框最宽多少(.lag-tip--wide 是 240)。 */
  maxW?: number;
  children: ReactNode;
}) {
  return (
    <div
      className={
        below ? "lag-tip lag-tip--wide lag-tip--below" : "lag-tip lag-tip--wide"
      }
      role="status"
      style={{
        left: tipLeft(x, width, maxW),
        maxWidth: maxW,
        ...(y != null ? { top: y } : null),
      }}
    >
      {children}
    </div>
  );
}
