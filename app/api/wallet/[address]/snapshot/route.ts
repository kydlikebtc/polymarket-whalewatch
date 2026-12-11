import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  diffSnapshotDays,
  isSnapshotDay,
  lastClosedDay,
  previousDay,
  readSnapshotDay,
  readSnapshotSummaries,
  SNAPSHOT_FIRST_DAY,
  SNAPSHOT_KEEP_ROWS,
  SNAPSHOT_MAX_PAGES,
  SNAPSHOT_PAGE_LIMIT,
  SnapshotQueue,
  type DayChange,
  type JobState,
  type SnapshotDay,
  type SnapshotSummary,
} from "../../../../../lib/positionSnapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包页的「持仓日历」(下一轮脑暴 W2,lib/positionSnapshot.ts)。站内专用,不进契约。
//   - 不带 date:只读本地,回这个钱包已经读过的日子(零上游)。
//   - date=YYYY-MM-DD:回那一天(本地有就给);compare=1 再带上前一天和两天的变化。
//   - fetch=1:本地没有的那一天(和前一天)排进全站一条队去问上游;页面每几秒再问一次,直到读到或
//     失败。不带 fetch 不碰上游:打开钱包页不会自己去问。
// 上游这条路由限流很紧(连问两次就 429),所以全站排队、一次一单;这里另按 IP 限每分钟次数。

export interface WalletSnapshotResponse {
  /** 能问的范围:2025-12-31 到昨天(UTC)。 */
  firstDay: string;
  lastDay: string;
  /** 这个钱包已经读过的日子(合计,从早到晚)。 */
  days: { date: string; summary: SnapshotSummary | null }[];
  date: string | null;
  day: SnapshotDay | null;
  dayState: JobState | null;
  /** compare=1 时:前一天。 */
  prevDate: string | null;
  prev: SnapshotDay | null;
  prevState: JobState | null;
  /** 两天都在时的变化(按约合金额从大到小)。 */
  changes: DayChange[] | null;
  /** 有一天被截掉了(只比了各自市值前 keepRows 个仓)。 */
  changesPartial: boolean;
  /** 全站队里还有几单。 */
  queueLength: number;
  /** 队满了,这次没排上。 */
  busy: boolean;
  rules: { keepRows: number; maxRows: number };
}

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

let queue: SnapshotQueue | null = null;
const getQueue = (): SnapshotQueue =>
  (queue ??= new SnapshotQueue({
    openDb: () => openDb(process.env.DASH_DB ?? "data.sqlite"),
  }));

export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: raw } = await params;
  const address = String(raw ?? "").toLowerCase();
  if (!ADDRESS_RE.test(address)) {
    return Response.json({ error: "bad address" }, { status: 400 });
  }
  const url = new URL(req.url);
  const nowSec = Math.floor(Date.now() / 1000);
  const date = url.searchParams.get("date");
  const compare = url.searchParams.get("compare") === "1";
  const fetchMissing = url.searchParams.get("fetch") === "1";
  if (date != null && !isSnapshotDay(date, nowSec)) {
    return Response.json(
      {
        error: `date must be a closed UTC day between ${SNAPSHOT_FIRST_DAY} and ${lastClosedDay(nowSec)}`,
      },
      { status: 400 },
    );
  }
  // 页面读到之前每 4 秒问一次:一分钟 15 次;两个钱包同时开着也够。
  const limited = guardExpensive(
    req,
    "wallet-snapshot",
    { perIp: 40, global: 400 },
    {},
  );
  if (limited) return limited;
  try {
    const q = getQueue();
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    let body: WalletSnapshotResponse;
    try {
      const prevDate = date != null && compare ? previousDay(date) : null;
      const day = date != null ? readSnapshotDay(db, address, date) : null;
      const prev =
        prevDate != null ? readSnapshotDay(db, address, prevDate) : null;
      let busy = false;
      if (fetchMissing) {
        if (date != null && !day && !q.enqueue(address, date)) busy = true;
        if (prevDate != null && !prev && !q.enqueue(address, prevDate)) {
          busy = true;
        }
      }
      const diff = day && prev ? diffSnapshotDays(prev, day) : null;
      body = {
        firstDay: SNAPSHOT_FIRST_DAY,
        lastDay: lastClosedDay(nowSec),
        days: readSnapshotSummaries(db, address),
        date,
        day,
        dayState: date != null && !day ? q.state(address, date) : null,
        prevDate,
        prev,
        prevState:
          prevDate != null && !prev ? q.state(address, prevDate) : null,
        changes: diff?.changes ?? null,
        changesPartial: diff?.partial ?? false,
        queueLength: q.length,
        busy,
        rules: {
          keepRows: SNAPSHOT_KEEP_ROWS,
          maxRows: SNAPSHOT_PAGE_LIMIT * SNAPSHOT_MAX_PAGES,
        },
      };
    } finally {
      db.close();
    }
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallet/snapshot] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
