import type { Metadata } from "next";
import { GroupShareClient } from "./GroupShareClient";

// 公开分享的钱包分组（Y17 / T40）。链接只靠随机 token，不进站点地图，也不让搜索引擎收。
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  return {
    title: "Shared wallet group — 钱包分组",
    alternates: { canonical: `/groups/${encodeURIComponent(token)}` },
    robots: { index: false, follow: false },
  };
}

export default async function GroupSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <GroupShareClient token={token} />;
}
