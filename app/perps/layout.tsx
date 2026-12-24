import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 永续总表的标题、描述和 canonical（内容在 app/pageMeta.ts）。品种页 [symbol] 自己出 metadata。
export const generateMetadata = () => langMetadata(pageMetadata("/perps"));

export default function PerpsLayout({ children }: { children: ReactNode }) {
  return children;
}
