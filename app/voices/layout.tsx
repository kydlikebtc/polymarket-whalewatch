import type { ReactNode } from "react";
import { pageMetadata } from "../pageMeta";

// 持仓者发言的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const metadata = pageMetadata("/voices");

export default function VoicesLayout({ children }: { children: ReactNode }) {
  return children;
}
