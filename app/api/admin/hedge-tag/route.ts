import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  getHedgeTagPush,
  sampleHedgeTags,
  setHedgeTagPush,
} from "../../../../lib/hedgeLegs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「推送管道 → Telegram」里的「对冲腿」卡片(下一轮脑暴 W20,ADMIN_TOKEN 后,非公开 API):
//   GET   推送开关 + 最近 7 天最新 300 笔大额、聪明钱买入的抽查(多少会被标、哪一类、几条样例)
//   POST  {push: boolean} 大额推送里加不加「可能是对冲腿」一行(默认关)
// 零上游:读 alerts、market_latest、smart_positions、config。

const LIMITS = { perIp: 30, global: 60 };
const SAMPLE_SIZE = 300;

const Body = z.object({ push: z.boolean() });

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function report(db: ReturnType<typeof openDash>) {
  return {
    push: getHedgeTagPush(db),
    sampleSize: SAMPLE_SIZE,
    sample: sampleHedgeTags(db, Math.floor(Date.now() / 1000), SAMPLE_SIZE),
  };
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-hedge-tag", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/hedge-tag] failed:", message);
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
  const limited = guardExpensive(req, "admin-hedge-tag", LIMITS, {});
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
    setHedgeTagPush(db, body.push);
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/hedge-tag] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
