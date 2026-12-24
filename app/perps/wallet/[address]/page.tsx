import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { parsePerpsAddress } from "../../../../lib/perps/wallet";
import { PerpsWalletPage } from "./PerpsWallet";
import { langMetadata } from "../../../langMeta";

// 永续钱包页（Y10，T32）：/perps/wallet/<地址>，地址只收 0x + 40 位十六进制（大小写都认，一律按小写），别的是
// 404。服务端只认地址；持仓、事件、名次由页面拉 /api/perps/wallet/<地址>（按需读上游，5 分钟缓存，全站每分钟
// 30 次）。任意地址都能开，所以不进站点地图、不让搜索引擎收。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ address: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  const a = parsePerpsAddress(decodeURIComponent(address));
  if (!a) return { robots: { index: false, follow: false } };
  const short = `${a.slice(0, 6)}…${a.slice(-4)}`;
  return langMetadata({
    title: `${short} perpetuals wallet — 永续钱包`,
    description: `Polymarket perpetuals positions, equity, recent opens and closes and leaderboard rank of ${a}. 这个地址的永续持仓、权益、开平仓和排行榜名次。`,
    alternates: { canonical: `/perps/wallet/${a}` },
    robots: { index: false, follow: true },
  });
}

export default async function Page({ params }: Props) {
  const { address } = await params;
  const a = parsePerpsAddress(decodeURIComponent(address));
  if (!a) notFound();
  return <PerpsWalletPage address={a} />;
}
