import type { ReactNode } from "react";
import { langMetadata } from "../../langMeta";
import { pageMetadata } from "../../pageMeta";

// 永续爆仓页的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const generateMetadata = () =>
  langMetadata(pageMetadata("/perps/liquidations"));

export default function PerpsLiquidationsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
