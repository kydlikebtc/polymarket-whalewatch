import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { createPromiseCache } from "../../../../lib/promiseCache";
import { readLatency, type LatencyReport } from "../../../../lib/alertLatency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /record 的「提醒延迟」卡（Y25，T8）。站内专用，不进契约：最近 7 天从成交到提醒发出的中位数和 90 分位，
// 按大额、聪明钱、合单三类分开，有意延后的 Discord 频道单独一行（lib/alertLatency.ts）。零上游，只读本地
// alert_latency，整份缓存 60 秒。按出口拆开的读数只给管理页（这里不带 byOutlet）。

const CACHE_TTL_MS = 60_000;
type PublicLatency = Omit<LatencyReport, "byOutlet">;
const cache = createPromiseCache<PublicLatency>(CACHE_TTL_MS);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "record-latency",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache("record-latency", async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const { byOutlet: _drop, ...rest } = readLatency(
          db,
          Math.floor(Date.now() / 1000),
        );
        void _drop;
        return rest;
      } finally {
        db.close();
      }
    });
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/record/latency] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
