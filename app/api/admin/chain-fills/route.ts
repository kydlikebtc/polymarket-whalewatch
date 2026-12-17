import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { CHAIN_FILLS, readChainFillSummary } from "../../../../lib/chainFills";
import { openDb } from "../../../../lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 链上大额成交对账（Y4，ADMIN_TOKEN 后，非公开 API）：
//   GET   近 7 天（?days=1–90）的合计和结论（漏掉比例按金额算，过 1% 判「成交流漏大宗」），
//         加上最近 48 个小时的逐小时行。
//
// 只读不写，零上游：读引擎每小时算好存进 chain_fill_check 的行（lib/chainFills.ts），不在请求里现算。

const LIMITS = { perIp: 30, global: 60 };

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-chain-fills", LIMITS, {});
  if (limited) return limited;
  const raw = new URL(req.url).searchParams.get("days");
  const days = raw == null ? 7 : Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > CHAIN_FILLS.keepDays) {
    return Response.json(
      { error: `days 要是 1–${CHAIN_FILLS.keepDays} 的整数` },
      { status: 400 },
    );
  }
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    const nowSec = Math.floor(Date.now() / 1000);
    const hours = (
      db
        .prepare("SELECT * FROM chain_fill_check ORDER BY hour DESC LIMIT 48")
        .all() as Record<string, unknown>[]
    ).map((r) => ({
      ...r,
      sample: JSON.parse(String(r.sample ?? "[]")) as string[],
    }));
    return Response.json({
      rules: {
        minUsd: CHAIN_FILLS.minUsd,
        callBudget: CHAIN_FILLS.callBudget,
        missRateLine: CHAIN_FILLS.missRateLine,
      },
      summary: readChainFillSummary(db, nowSec, days),
      hours,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/chain-fills] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
