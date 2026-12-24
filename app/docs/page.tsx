import type { Metadata } from "next";
import DocsView from "./DocsView";
import { langMetadata } from "../langMeta";

// /docs 使用指南。页面本体是客户端组件(双语切换走 useLang),metadata 只能
// 从服务端组件导出,所以这里只包一层。内容在 app/docs.ts,版式见 DocsView。
export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "User guide — 使用指南",
    description:
      "How to use every WhaleWatch page: where to start, which page answers which question, step-by-step usage, tips and FAQ. WhaleWatch 每个页面能做什么、怎么用。",
    alternates: { canonical: "/docs" },
  });
}

export default function DocsPage() {
  return <DocsView />;
}
