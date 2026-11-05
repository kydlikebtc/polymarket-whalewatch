import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { normalizeEventSlug } from "../../../lib/eventView";
import EventPageClient from "./EventPageClient";

// 事件页的服务端外壳(第二轮 N3)。只校验短名、给元数据,不读库、不打上游:实时
// 内容全在客户端组件里走 /api/event/[slug]。这一页每次打开都要现打 gamma,内容随
// 盘口变,所以不进索引(noindex、follow),也不进 sitemap。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug: raw } = await params;
  const slug = normalizeEventSlug(raw);
  if (!slug) return { robots: { index: false, follow: false } };
  return {
    title: `Event ${slug.length > 60 ? `${slug.slice(0, 59)}…` : slug} — sub-markets side by side`,
    description: `Every sub-market of the Polymarket event "${slug}" side by side: price sum, 24h large-fill flow, smart-money holdings, open interest and this site's alerts. Display only, not a signal.`,
    alternates: { canonical: `/event/${slug}` },
    robots: { index: false, follow: true },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  if (!normalizeEventSlug(slug)) notFound();
  return <EventPageClient />;
}
