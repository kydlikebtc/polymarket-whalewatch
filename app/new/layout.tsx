import type { ReactNode } from "react";
import { pageMetadata } from "../pageMeta";

// 新盘雷达的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const metadata = pageMetadata("/new");

export default function NewMarketsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
