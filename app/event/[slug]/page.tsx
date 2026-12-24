import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { openDb } from "../../../lib/db";
import { normalizeEventSlug } from "../../../lib/eventView";
import { readEventFacts } from "../../../lib/pageFacts";
import { EventFactsCard } from "../../PageFacts";
import EventPageClient from "./EventPageClient";

// 事件页的服务端外壳(第二轮 N3)。校验短名、给元数据、读本地库写一份要点(R15),不打上游:
// 实时内容全在客户端组件里走 /api/event/[slug]。行情快照里有这个事件才请搜索引擎收录;没有的
// (不活跃、早就结算的)网页里只有脚本,照旧 noindex、follow。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ slug: string }>;
}

const load = cache((slug: string) => {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return readEventFacts(db, slug, Math.floor(Date.now() / 1000));
  } finally {
    db.close();
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug: raw } = await params;
  const slug = normalizeEventSlug(raw);
  if (!slug) return { robots: { index: false, follow: false } };
  const facts = load(slug);
  const name = facts?.title ?? slug;
  return {
    title: `${name.length > 60 ? `${name.slice(0, 59)}…` : name} — odds and whale money`,
    description: `Every market of the Polymarket event "${name}" side by side: price sum, 24h large-fill flow, smart-money holdings, open interest and this site's alerts. Display only, not a signal.`,
    alternates: { canonical: `/event/${slug}` },
    ...(facts ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function Page({ params }: Props) {
  const { slug: raw } = await params;
  const slug = normalizeEventSlug(raw);
  if (!slug) notFound();
  const facts = load(slug);
  return (
    <>
      <EventPageClient initialTitle={facts?.title ?? null} />
      {facts ? <EventFactsCard facts={facts} /> : null}
    </>
  );
}
