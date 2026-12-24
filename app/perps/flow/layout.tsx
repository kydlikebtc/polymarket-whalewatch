import type { ReactNode } from "react";
import { langMetadata } from "../../langMeta";
import { pageMetadata } from "../../pageMeta";

// 永续大户开平仓流的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const generateMetadata = () => langMetadata(pageMetadata("/perps/flow"));

export default function PerpsFlowLayout({ children }: { children: ReactNode }) {
  return children;
}
