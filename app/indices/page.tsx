import { openDb } from "../../lib/db";
import { readIndexOverview } from "../../lib/indexBoard";
import { IndicesOverview } from "./IndicesView";

// 指数总览（Y27，T17）：每个公开指数一张卡。服务端读本地 index_daily，零上游。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function Page() {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return (
      <IndicesOverview
        summaries={readIndexOverview(db, Math.floor(Date.now() / 1000))}
      />
    );
  } finally {
    db.close();
  }
}
