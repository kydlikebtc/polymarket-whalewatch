import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 这一页自己的标题、描述和 canonical。页面本体(./page.tsx)的 metadata 只能从服务端
// 组件导出,所以放在这一层;内容在 app/pageMeta.ts。
// 这一页 2026-11-10 之前就是首页:搬过来之后要是还指回「/」,等于告诉搜索引擎它是
// 仪表盘的副本。
export const generateMetadata = () => langMetadata(pageMetadata("/trades"));

export default function TradesLayout({ children }: { children: ReactNode }) {
  return children;
}
