import type { ReactNode } from "react";
import { pageMetadata } from "../../pageMeta";

// 永续大户仓位的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const metadata = pageMetadata("/perps/whales");

export default function PerpsWhalesLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
