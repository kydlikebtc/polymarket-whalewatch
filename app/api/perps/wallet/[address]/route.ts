import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { fetchPerpsPortfolio } from "../../../../../lib/perps/client";
import { perpsGatedFetcher, readPerpsRun } from "../../../../../lib/perps/loop";
import {
  parsePerpsAddress,
  readPerpsWallet,
} from "../../../../../lib/perps/wallet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 永续钱包页（/perps/wallet/<地址>，Y10 / T32）的页面接口。地址只收 0x + 40 位十六进制，别的回 400。
// 当前仓位和权益按需读上游 info/portfolio（lib/perps/wallet.ts：5 分钟缓存，全站每分钟 30 次预算，过进程共用的
// 250 毫秒闸门）；拿不到预算或者上游在限流时回 429 和 Retry-After，正文照样带本站已有的事件和名次。
// 永续数据这一期只在页面上：这条接口不进契约文档、OpenAPI 和 MCP。
export async function GET(
  req: Request,
  ctx: { params: Promise<{ address: string }> },
) {
  const limited = guardExpensive(
    req,
    "perps-wallet",
    { perIp: 20, global: 300 },
    {},
  );
  if (limited) return limited;
  const { address: raw } = await ctx.params;
  const address = parsePerpsAddress(decodeURIComponent(raw));
  if (!address)
    return Response.json(
      { error: "地址格式不对：要 0x 开头加 40 位十六进制" },
      { status: 400 },
    );
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const view = await readPerpsWallet(db, address, {
      read: (a) => fetchPerpsPortfolio(a, { fetcher: perpsGatedFetcher() }),
      engineNextAllowedAt: readPerpsRun(db)?.nextAllowedAt ?? null,
    });
    const busy =
      view.unavailable === "budget" || view.unavailable === "backoff";
    return Response.json(view, {
      status: busy ? 429 : 200,
      headers: {
        "Cache-Control": "no-store",
        ...(busy && view.retryAfterSec != null
          ? { "Retry-After": String(view.retryAfterSec) }
          : {}),
      },
    });
  } catch (error) {
    console.error("[/api/perps/wallet] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  } finally {
    db.close();
  }
}
