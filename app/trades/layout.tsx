import type { Metadata } from "next";
import type { ReactNode } from "react";

// 大单流(/trades)自己的标题和 canonical。
//
// 页面本体(./page.tsx)是客户端组件,metadata 只能从服务端组件导出,所以放在这一层。
// 不写的话它会沿用根布局的 canonical「/」:这一页 2026-11-10 之前就是首页,搬过来之后
// 首页换成了仪表盘,再指回「/」等于告诉搜索引擎它是仪表盘的副本。
export const metadata: Metadata = {
  title: "Large trades — 大单流",
  description:
    "Every large Polymarket fill in a rolling 24-hour window, filterable by amount, side, price band, wallet age and category, with each wallet's age and settled record beside it. Polymarket 滚动 24 小时内的每一笔大额成交,带钱包年龄和已结算战绩。",
  alternates: { canonical: "/trades" },
};

export default function TradesLayout({ children }: { children: ReactNode }) {
  return children;
}
