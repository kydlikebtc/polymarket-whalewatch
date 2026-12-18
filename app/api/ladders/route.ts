import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { readEventLadders } from "../../../lib/ladderBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 事件页的隐含分布图（Y12 / T35）的页面接口：?event=<事件短名> → 这个事件 30 分钟内读到的几条阶梯（区间、向上、
// 向下），每格的展示价、24 小时前的价、买一卖一，隐含中位数和倒挂（lib/ladderBoard.ts）。零上游；不是阶梯盘、
// 或者那条循环没读到，给空数组，页面就不出这一块。页面接口：不进契约文档、OpenAPI 和 MCP。
export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "ladders",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const event = (new URL(req.url).searchParams.get("event") ?? "")
    .trim()
    .toLowerCase();
  const nowSec = Math.floor(Date.now() / 1000);
  if (!/^[a-z0-9][a-z0-9._-]{0,199}$/.test(event))
    return Response.json({ nowSec, ladders: [] });
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    return Response.json(
      { nowSec, ladders: readEventLadders(db, event, nowSec) },
      { headers: { "Cache-Control": "public, max-age=60" } },
    );
  } catch (error) {
    console.error("[/api/ladders] failed:", error);
    return Response.json({ nowSec, ladders: [] });
  } finally {
    db.close();
  }
}
