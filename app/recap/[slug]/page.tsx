import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openDb } from "../../../lib/db";
import {
  getRecap,
  parseRecapSlug,
  recapHeadline,
  type EventRecap,
} from "../../../lib/eventRecap";
import { RecapView } from "../RecapView";
import { recapUsd } from "../recapView";
import { siteBase } from "../../../lib/seo";
import { langMetadata } from "../../langMeta";

// 一个事件的复盘（Y28，T18）：地址是事件短名，内容是定稿时的存档（lib/eventRecap.ts），之后不改。
// 服务端读本地库，零上游；分享图是 /api/og/recap?slug=<事件>。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ slug: string }>;
}

function load(raw: string): EventRecap | null {
  const slug = parseRecapSlug(raw);
  if (slug == null) return null;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return getRecap(db, slug);
  } finally {
    db.close();
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const recap = load(slug);
  if (!recap) return { robots: { index: false, follow: false } };
  const b = recap.body;
  const h = recapHeadline(b);
  const title = b.title ?? b.eventSlug;
  const bits = [
    h.winnerUsd != null ? `biggest winner +${recapUsd(h.winnerUsd)}` : null,
    h.loserUsd != null ? `biggest loser −${recapUsd(h.loserUsd)}` : null,
    h.smartPct != null
      ? `smart money ${Math.round(h.smartPct)}% on the winning side`
      : null,
  ].filter(Boolean);
  const og = `${siteBase()}/api/og/recap?slug=${recap.eventSlug}`;
  return langMetadata({
    title: `Recap: ${title} — 事件复盘`,
    description:
      `How "${title}" settled on Polymarket${bits.length ? `: ${bits.join(", ")}` : ""}. Who won, who lost, who got in early and what this site flagged at the time. 大事件结算后的复盘。`.slice(
        0,
        300,
      ),
    alternates: { canonical: `/recap/${recap.eventSlug}` },
    openGraph: { images: [{ url: og, width: 1200, height: 675 }] },
    twitter: { card: "summary_large_image", images: [og] },
  });
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const recap = load(slug);
  if (!recap) notFound();
  return <RecapView recap={recap} />;
}
