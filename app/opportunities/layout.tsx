import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 这一页自己的标题、描述和 canonical。页面本体(./page.tsx)的 metadata 只能从服务端
// 组件导出,所以放在这一层;内容在 app/pageMeta.ts。
export const generateMetadata = () =>
  langMetadata(pageMetadata("/opportunities"));

export default function OpportunitiesLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
