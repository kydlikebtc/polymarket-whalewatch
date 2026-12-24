import type { Metadata } from "next";
import { openDb } from "../../lib/db";
import { listWeeklyArchives } from "../../lib/weeklyArchive";
import { WeeklyIndexView } from "./WeeklyView";
import { langMetadata } from "../langMeta";

// 周报列表(下一轮脑暴 W15):冻结过的每一周一行。服务端读本地库,零上游。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return langMetadata({
    title: "Weekly reports — 周报",
    description:
      "Every week's scorecard of this site's paper strategies tracking Polymarket smart money: positions settled, win rate, paper P&L and the biggest trades, frozen each Monday. 本站纸面策略每周的成绩单。",
    alternates: { canonical: "/weekly" },
  });
}

export default function Page() {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return <WeeklyIndexView weeks={listWeeklyArchives(db)} />;
  } finally {
    db.close();
  }
}
