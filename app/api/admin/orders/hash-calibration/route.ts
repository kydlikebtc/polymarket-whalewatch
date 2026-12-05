import { checkWriteAccess, guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import {
  loadHashCalibrationCard,
  loadHashSample,
  parseCalibrationRun,
  recordCalibration,
} from "../../../../../lib/orders/hashCalibration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// /manage「阈值重推」页「合单校准」的「链上订单哈希校准」卡片(拆单聚合 S35,P33;ADMIN_TOKEN 后,
// 非公开 API)。零上游:读链的是研究脚本 scripts/order-hash-calibrate.ts,不在服务器上。
// - GET:卡片,最近几次的结果。
// - GET ?sample=1:给脚本的样本,近 7 天最多 200 张收了单的合单和它们的吃单成交。
// - POST:脚本把比出来的结果写回来(先过 parseCalibrationRun)。

const LIMITS = { perIp: 30, global: 60 };

function withDb<T>(fn: (db: ReturnType<typeof openDb>) => T): Response {
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    return Response.json(fn(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/orders/hash-calibration] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(
    req,
    "admin-order-hash-calibration",
    LIMITS,
    {},
  );
  if (limited) return limited;
  const sample = new URL(req.url).searchParams.get("sample") === "1";
  const nowSec = Math.floor(Date.now() / 1000);
  return withDb((db) =>
    sample
      ? { sample: loadHashSample(db, nowSec) }
      : { report: loadHashCalibrationCard(db) },
  );
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(
    req,
    "admin-order-hash-calibration",
    LIMITS,
    {},
  );
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "不是 JSON" }, { status: 400 });
  }
  const run = parseCalibrationRun(body);
  if (!run) {
    return Response.json({ error: "结果的数不对" }, { status: 400 });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  return withDb((db) => {
    recordCalibration(db, run, nowSec);
    return { ok: true };
  });
}
