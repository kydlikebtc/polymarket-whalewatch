import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  ENTITY_RULES,
  getEntityPublic,
  readEntityClusters,
  setEntityPublic,
} from "../../../../lib/sameEntity";
import {
  ENTITY_CHAIN,
  readEntityChainRun,
} from "../../../../lib/sameEntityChain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推 → 合单 · 研究读数」里的「疑似同一人」卡片(下一轮脑暴 W18,ADMIN_TOKEN 后,非公开 API):
//   GET   全部的组(钱包、线索、合计)、链上读数到哪了、钱包页开关
//   POST  {public: boolean} 钱包页显不显示「疑似同一人」(默认关)
// 零上游:读 wallet_chain、chain_addresses、wallet_sync_pairs、wallet_stats、alerts、config。

const LIMITS = { perIp: 30, global: 60 };

const Body = z.object({ public: z.boolean() });

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function report(db: ReturnType<typeof openDash>) {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    public: getEntityPublic(db),
    read: readEntityClusters(db, nowSec),
    run: readEntityChainRun(db),
    rules: {
      ...ENTITY_RULES,
      passCalls: ENTITY_CHAIN.passCalls,
      stepSec: ENTITY_CHAIN.stepSec,
    },
  };
}

export type SameEntityAdminResponse = ReturnType<typeof report>;

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-same-entity", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/same-entity] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-same-entity", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    setEntityPublic(db, body.public);
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/same-entity] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
