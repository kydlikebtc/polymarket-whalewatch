import type { ReactNode } from "react";
import { langMetadata } from "../../langMeta";
import { pageMetadata } from "../../pageMeta";

// 资金费率看板的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const generateMetadata = () =>
  langMetadata(pageMetadata("/perps/funding"));

export default function PerpsFundingLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
