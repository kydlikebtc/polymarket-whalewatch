import type { ReactNode } from "react";
import { pageMetadata } from "../pageMeta";

// 流动性奖励看板的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const metadata = pageMetadata("/rewards");

export default function RewardsLayout({ children }: { children: ReactNode }) {
  return children;
}
