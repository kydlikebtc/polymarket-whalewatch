import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { openDb } from "../../../lib/db";
import { buildMarketSeoSummary, isValidConditionId } from "../../../lib/seo";
import { usdCompact } from "../../../lib/xComposer";
import { marketFills, marketQuote } from "../../../lib/pageFacts";
import { langMetadata, langUrl } from "../../langMeta";
import { MarketFacts } from "../../PageFacts";
import MarketCardClient from "./MarketCardClient";

// 服务端 SEO 层 —— 与 /wallet/[address]/page.tsx 同构(红线同:只读本地
// SQLite,实时市场卡由客户端组件照旧走 /api/market)。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ conditionId: string }>;
}

function shortCid(c: string): string {
  return `${c.slice(0, 10)}…`;
}

// 标题和正文各要一遍,一次请求只读一次库。
const load = cache((conditionId: string) => {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const quote = marketQuote(db, conditionId);
    const s = buildMarketSeoSummary(db, conditionId, nowSec);
    return {
      s: {
        ...s,
        title: s.title ?? quote?.title ?? null,
        hasData: s.hasData || quote != null,
      },
      quote,
      fills: marketFills(db, [conditionId], nowSec),
    };
  } finally {
    db.close();
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { conditionId } = await params;
  if (!isValidConditionId(conditionId)) {
    return { robots: { index: false, follow: false } };
  }
  const { s } = load(conditionId);
  const name = s.title ?? `Market ${shortCid(s.conditionId)}`;
  const bits: string[] = [];
  if (s.alerts30d > 0) {
    bits.push(
      `${s.alerts30d} whale/consensus alerts totaling ${usdCompact(s.alertUsd30d)} in 30d`,
    );
  }
  if (s.outcomes.length > 0 && s.outcomePrices.length > 0) {
    bits.push(
      `current odds ${s.outcomes[0]} ${Math.round(s.outcomePrices[0] * 100)}¢`,
    );
  }
  if (s.consensus.length > 0) {
    bits.push(
      `smart-money consensus on ${s.consensus[0].outcome} (${s.consensus[0].walletCount} wallets)`,
    );
  }
  return langMetadata({
    title: `${name.length > 70 ? `${name.slice(0, 69)}…` : name} — smart-money flow`,
    description:
      bits.length > 0
        ? `Smart-money view of "${name}" on Polymarket: ${bits.join(" · ")}.`
        : `Smart-money view of "${name}" on Polymarket: whale fills, consensus state and flow leaderboard.`,
    alternates: { canonical: `/market/${s.conditionId}` },
    ...(s.hasData ? {} : { robots: { index: false, follow: true } }),
  });
}

export default async function Page({ params }: Props) {
  const { conditionId } = await params;
  if (!isValidConditionId(conditionId)) notFound();
  const { s, quote, fills } = load(conditionId);
  const home = await langUrl("/");
  const url = await langUrl(`/market/${s.conditionId}`);
  const name = s.title ?? `Market ${shortCid(s.conditionId)}`;
  const breadcrumb = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "WhaleWatch", item: home },
      {
        "@type": "ListItem",
        position: 2,
        name,
        item: url,
      },
    ],
  });
  return (
    <>
      <script type="application/ld+json">{breadcrumb}</script>
      <MarketCardClient initialTitle={s.title} />
      {/* 服务端读本地库写好的要点(R15),排在实时卡片后面:页头之上不能先冒出一张卡。 */}
      {s.hasData ? (
        <MarketFacts summary={s} quote={quote} fills={fills} />
      ) : null}
    </>
  );
}
