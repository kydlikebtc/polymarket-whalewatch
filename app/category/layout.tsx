import type { ReactNode } from "react";
import { langMetadata } from "../langMeta";
import { pageMetadata } from "../pageMeta";

// 这一页自己的标题、描述和 canonical。页面本体(./page.tsx)的 metadata 只能从服务端
// 组件导出,所以放在这一层;内容在 app/pageMeta.ts。下面的品类页(./[slug]/page.tsx)
// 自己按品类写 generateMetadata,盖掉这里的标题和 canonical。
export const generateMetadata = () => langMetadata(pageMetadata("/category"));

export default function CategoryLayout({ children }: { children: ReactNode }) {
  return children;
}
