import { createPromiseCache } from "../../../lib/promiseCache";
import {
  readUpstreamStatus,
  type UpstreamStatusReport,
} from "../../../lib/upstreamStatus";
import type { UpstreamResponse } from "../../../lib/contractResponses";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 上游健康度(2026-11-03,公开,无鉴权 —— 与 /api/health 同一受众)。/status 页
// 拿它分清「上游慢了」和「本站的循环停了」:这里只说 Polymarket Data API 自报的
// 数据延迟,本站自己的心跳仍看 /api/health。
//
// 全站共用一份读数,60 秒内不重问:不管多少人开着 /status,这条路由对上游至多
// 每分钟一次(/v2/status 限 100 次 / 10 秒,远够;引擎另外每分钟问一次记延迟
// 曲线,见 lib/upstreamLag.ts,合起来每分钟至多两次)。没答上来也是一份读数
// (readUpstreamStatus 永不抛),同样留 60 秒 —— 上游出事时,页面的每次刷新
// 不会都变成一次新的上游请求。
const TTL_MS = 60_000;
const shared = createPromiseCache<UpstreamStatusReport>(TTL_MS, 1);

export async function GET() {
  const report = await shared("dataApi", () => readUpstreamStatus());
  return Response.json(report satisfies UpstreamResponse, {
    headers: { "Cache-Control": "public, max-age=30" },
  });
}
