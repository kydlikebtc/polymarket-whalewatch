import { openDb } from "../../lib/db";
import { listRecaps } from "../../lib/eventRecap";
import { RecapIndexView } from "./RecapView";

// 事件复盘列表（Y28，T18）：定稿过的每个事件一行，按结算时间从新到旧。服务端读本地库，零上游。
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function Page() {
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return <RecapIndexView items={listRecaps(db)} />;
  } finally {
    db.close();
  }
}
