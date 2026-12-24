import type { ReactNode } from "react";
import { langMetadata } from "../../langMeta";
import { pageMetadata } from "../../pageMeta";

// 永续排行榜的标题、描述和 canonical（内容在 app/pageMeta.ts）。
export const generateMetadata = () =>
  langMetadata(pageMetadata("/perps/leaderboard"));

export default function PerpsLeaderboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
