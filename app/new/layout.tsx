import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 新盘雷达的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const generateMetadata = () => langMetadata(pageMetadata("/new"));

export default function NewMarketsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
