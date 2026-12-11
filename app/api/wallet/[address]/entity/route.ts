import { subjectFor } from "../../../../../lib/actorGuard";
import { guardExpensive } from "../../../../../lib/apiGuard";
import { createBoundedCache } from "../../../../../lib/boundedCache";
import { openDb } from "../../../../../lib/db";
import {
  type EntityCluster,
  type EntityRead,
  getEntityPublic,
  readEntityClusters,
} from "../../../../../lib/sameEntity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包页的「疑似同一人」(下一轮脑暴 W18,2026-12-11)。**零上游**:读引擎存下的链上入金
// (wallet_chain、chain_addresses)和同步出手(wallet_sync_pairs),打开钱包页就读。
// 管理页的开关(config same_entity_public)默认关:关着时只答 enabled=false,不给任何组。
// 站内专用,不在对外契约里。

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
/** 纯本地读,打开钱包页就读。 */
const LIMITS = { perIp: 60, global: 600, cost: 1 };

export interface WalletEntityResponse {
  wallet: string;
  /** 管理页打开了「钱包页显示」。 */
  enabled: boolean;
  /** 这个钱包所在的组;不在任何组里、或者开关关着是 null。 */
  cluster: EntityCluster | null;
}

// 聚类要把全部线索连一遍,每个打开钱包页的人都重算不值:整站一份,记 10 分钟。
const readCache = createBoundedCache<EntityRead>(10 * 60_000, 1);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: raw } = await params;
  const wallet = String(raw ?? "").toLowerCase();
  if (!ADDRESS_RE.test(wallet)) {
    return Response.json({ error: "bad address" }, { status: 400 });
  }
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "wallet-entity",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const enabled = getEntityPublic(db);
      let cluster: EntityCluster | null = null;
      if (enabled) {
        let read = readCache.get("all");
        if (!read) {
          read = readEntityClusters(db, Math.floor(Date.now() / 1000));
          readCache.set("all", read);
        }
        cluster = read.clusters.find((c) => c.wallets.includes(wallet)) ?? null;
      }
      const body: WalletEntityResponse = { wallet, enabled, cluster };
      return Response.json(body, {
        headers: { "Cache-Control": "private, max-age=60" },
      });
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallet/entity] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
