import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openDb } from "../../../lib/db";
import {
  getWeeklyArchive,
  listWeeklyArchives,
  parseWeekSlug,
  TOP_POSITIONS,
  type WeeklyArchive,
} from "../../../lib/weeklyArchive";
import { WeeklyWeekView } from "../WeeklyView";
import { siteBase } from "../../../lib/seo";
import { langMetadata } from "../../langMeta";

// 一周的周报(下一轮脑暴 W15):地址是那一周周一的日期,内容是周一冻结的存档(lib/weeklyArchive.ts)。
// 服务端读本地库,零上游;分享图是 /api/og/weekly?week=<日期>。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ week: string }>;
}

function load(
  slug: string,
): { archive: WeeklyArchive; prev: number | null; next: number | null } | null {
  const start = parseWeekSlug(slug);
  if (start == null) return null;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const archive = getWeeklyArchive(db, start);
    if (!archive) return null;
    const weeks = listWeeklyArchives(db).map((w) => w.weekStart);
    const older = weeks.filter((w) => w < start);
    const newer = weeks.filter((w) => w > start);
    return {
      archive,
      prev: older.length ? Math.max(...older) : null,
      next: newer.length ? Math.min(...newer) : null,
    };
  } finally {
    db.close();
  }
}

const signed = (n: number) =>
  `${n >= 0 ? "+" : "−"}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { week } = await params;
  const found = load(week);
  if (!found) return { robots: { index: false, follow: false } };
  const r = found.archive.report;
  const win =
    r.winRatePct == null ? "" : `, ${Math.round(r.winRatePct)}% win rate`;
  const og = `${siteBase()}/api/og/weekly?week=${week}`;
  return langMetadata({
    title: `Weekly report ${r.weekLabel} — 周报 ${week}`,
    description: `Paper strategies tracking Polymarket smart money, week of ${week}: ${r.settled} positions settled${win}, paper P&L ${signed(r.pnlUsd)}. 本站纸面策略这一周的成绩单。`,
    alternates: { canonical: `/weekly/${week}` },
    openGraph: { images: [{ url: og, width: 1200, height: 675 }] },
    twitter: { card: "summary_large_image", images: [og] },
  });
}

export default async function Page({ params }: Props) {
  const { week } = await params;
  const found = load(week);
  if (!found) notFound();
  return (
    <WeeklyWeekView
      archive={found.archive}
      prev={found.prev}
      next={found.next}
      topLimit={TOP_POSITIONS}
    />
  );
}
