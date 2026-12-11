import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { createBoundedCache } from "../../../../../lib/boundedCache";
import { openDb } from "../../../../../lib/db";
import {
  mmLeadReport,
  readMmSkew,
  type MmLeadReport,
  type MmSkew,
} from "../../../../../lib/mmInventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 市场卡的「做市商库存」(下一轮脑暴 W19,2026-12-11)。**零上游**:读引擎每小时存下的
// mm_inventory(lib/mmInventory.ts),打开市场卡就读。站内专用,不在对外契约里。
//   skew  这个市场最近 3 小时里的读数和 24 小时前那一小时;不在前 50 名、没读过、旧了是 null
//   lead  全站回看的结论(最近 30 天,做市商偏向一边以后 24 小时价格往哪走);样本不够是 null

const CID_RE = /^0x[0-9a-fA-F]{64}$/;
/** 与结算说明同一档:纯本地读,打开市场卡就读。 */
const LIMITS = { perIp: 60, global: 600, cost: 1 };

export type MmLeadSummary = Pick<
  MmLeadReport,
  "days" | "markets" | "readings" | "hitRate" | "interval" | "minUsd"
>;

export interface MarketMmSkewResponse {
  conditionId: string;
  skew: MmSkew | null;
  lead: MmLeadSummary | null;
}

// 回看扫一个月的表,每个打开市场卡的人都重算不值:整站一份,记 10 分钟。
const leadCache = createBoundedCache<{ lead: MmLeadSummary | null }>(
  10 * 60_000,
  1,
);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const { conditionId: raw } = await params;
  const conditionId = String(raw ?? "").toLowerCase();
  if (!CID_RE.test(conditionId)) {
    return Response.json({ error: "bad conditionId" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "market-mm-skew",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const nowSec = Math.floor(Date.now() / 1000);
      const skew = readMmSkew(db, conditionId, nowSec);
      let lead: MmLeadSummary | null = null;
      if (skew && skew.wallets > 0) {
        const hit = leadCache.get("lead");
        if (hit) {
          lead = hit.lead;
        } else {
          const r = mmLeadReport(db, nowSec);
          lead = r.enough
            ? {
                days: r.days,
                markets: r.markets,
                readings: r.readings,
                hitRate: r.hitRate,
                interval: r.interval,
                minUsd: r.minUsd,
              }
            : null;
          leadCache.set("lead", { lead });
        }
      }
      const body: MarketMmSkewResponse = { conditionId, skew, lead };
      return Response.json(body, {
        headers: { "Cache-Control": "public, max-age=300" },
      });
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/market/mm-skew] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
