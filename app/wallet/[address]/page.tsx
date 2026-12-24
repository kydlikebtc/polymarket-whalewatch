import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { openDb } from "../../../lib/db";
import { buildWalletSeoSummary, isValidWalletAddress } from "../../../lib/seo";
import { usdCompact } from "../../../lib/xComposer";
import { perpsKnowsAddress } from "../../../lib/perps/wallet";
import { walletFills } from "../../../lib/pageFacts";
import { langUrl } from "../../langMeta";
import { WalletFacts } from "../../PageFacts";
import { PerpsWalletLink } from "./PerpsWalletLink";
import WalletDossierClient from "./WalletDossierClient";

// 服务端 SEO 层(设计文档 2026-08-17-seo-geo-design.md):generateMetadata +
// 「已结算快照」摘要条,数据只读本地 SQLite —— 红线:此文件严禁触发上游
// 请求(实时档案由下方客户端组件照旧走 /api/wallet)。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ address: string }>;
}

function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

function signedUsd(n: number): string {
  return `${n >= 0 ? "+" : ""}${usdCompact(n)}`;
}

// 标题和正文各要一遍,一次请求只读一次库。onPerps:永续那边见过这个地址没有(T32,只读本地)。
const load = cache((address: string) => {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    return {
      s: buildWalletSeoSummary(db, address, nowSec),
      fills: walletFills(db, address, nowSec),
      onPerps: perpsKnowsAddress(db, address),
    };
  } finally {
    db.close();
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  if (!isValidWalletAddress(address)) {
    return { robots: { index: false, follow: false } };
  }
  const { s } = load(address);
  const bits: string[] = [];
  if (s.winRatePct != null)
    bits.push(`${Math.round(s.winRatePct)}% settled win rate`);
  if (s.realizedPnlUsd != null)
    bits.push(`${signedUsd(s.realizedPnlUsd)} realized PnL`);
  if (s.settledCount != null) bits.push(`${s.settledCount} settled positions`);
  if (s.alerts30d > 0) bits.push(`${s.alerts30d} whale alerts in 30d`);
  return {
    title: `Wallet ${shortAddr(s.address)} — Polymarket track record`,
    description:
      bits.length > 0
        ? `Polymarket wallet ${s.address}: ${bits.join(" · ")}. Live dossier with odds bands, category focus and split-buy tendency.`
        : `Polymarket wallet ${s.address}: live dossier with current holdings, odds bands, category focus and split-buy tendency.`,
    // 小写 canonical 收敛大小写重复收录;薄页(本地无数据)noindex。
    alternates: { canonical: `/wallet/${s.address}` },
    ...(s.hasData ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function Page({ params }: Props) {
  const { address } = await params;
  if (!isValidWalletAddress(address)) notFound();
  const { s, fills, onPerps } = load(address);
  const home = await langUrl("/");
  const url = await langUrl(`/wallet/${s.address}`);
  const breadcrumb = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "WhaleWatch", item: home },
      {
        "@type": "ListItem",
        position: 2,
        name: `Wallet ${shortAddr(s.address)}`,
        item: url,
      },
    ],
  });
  return (
    <>
      <script type="application/ld+json">{breadcrumb}</script>
      <WalletDossierClient />
      {onPerps ? <PerpsWalletLink address={s.address} /> : null}
      {/* 服务端读本地库写好的要点(R15),排在实时档案后面:页头之上不能先冒出一张卡。 */}
      {s.hasData ? <WalletFacts summary={s} fills={fills} /> : null}
    </>
  );
}
