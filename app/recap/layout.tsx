import type { ReactNode } from "react";
import { pageMetadata } from "../pageMeta";

// 事件复盘列表的标题、描述和 canonical（内容在 app/pageMeta.ts）。一页复盘 [slug] 自己出 metadata。
export const metadata = pageMetadata("/recap");

export default function RecapLayout({ children }: { children: ReactNode }) {
  return children;
}
