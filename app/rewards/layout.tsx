import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 流动性奖励看板的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const generateMetadata = () => langMetadata(pageMetadata("/rewards"));

export default function RewardsLayout({ children }: { children: ReactNode }) {
  return children;
}
