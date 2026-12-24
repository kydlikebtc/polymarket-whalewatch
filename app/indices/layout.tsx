import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 指数总览的标题、描述和 canonical（内容在 app/pageMeta.ts）。详情页 [id] 自己出 metadata。
export const generateMetadata = () => langMetadata(pageMetadata("/indices"));

export default function IndicesLayout({ children }: { children: ReactNode }) {
  return children;
}
