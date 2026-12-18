import { pageMetadata } from "../pageMeta";

// /developers 这一层的标题和 canonical;价格、更新日志、条款三页自己导出 metadata。
export const metadata = pageMetadata("/developers");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
