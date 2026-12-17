import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import {
  issueApiKey,
  listApiKeys,
  revokeApiKey,
} from "../../../../lib/apiKeys";
import { API_PLAN_IDS } from "../../../../lib/apiPlans";
import { openDb } from "../../../../lib/db";
import { ensureDevUser } from "../../../../lib/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 对外信号批次 2:api key 管理(签发/列表/吊销)。
// 全部动作走 ADMIN_TOKEN(x-admin-token)—— 这是运营者的写凭证,与订户的
// 只读 feed 凭证是两个世界;公开部署未配置 ADMIN_TOKEN 时 fail-closed。
// 明文 key 只出现在 POST 响应里一次,库中只有 sha256(泄库不泄 key)。

const IssueBody = z.object({
  label: z.string().min(1).max(64),
  tier: z.enum(["realtime", "delayed"]).default("delayed"),
  // 订阅范围:该 key 能拿到哪些信号类型。省略/空 = 不限(既有行为)。
  busTypes: z.array(z.string().min(1)).optional(),
  // API 套餐(Y30 / T21):签发时直接指定。省略 = 不指定(老规则)。
  apiPlan: z.enum(API_PLAN_IDS).optional(),
});

const LIMITS = { perIp: 30, global: 60 };

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

export async function POST(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-keys", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof IssueBody>;
  try {
    body = IssueBody.parse(await req.json());
  } catch (e) {
    return Response.json(
      { error: `请求体不合法:${e instanceof Error ? e.message : String(e)}` },
      { status: 400 },
    );
  }
  const db = openDash();
  try {
    // 每个 key 必有主(2026-09-15 批次 3)。admin 手工发 key = 发给某个程序化
    // 消费者,于是按 label 取/建一个 dev 用户作为归属 —— 与存量 key 迁移
    // 共用 ensureDevUser,两条路径对「同 label 是否复用同一账号」答案一致。
    const owner = ensureDevUser(db, body.label, Math.floor(Date.now() / 1000));
    const issued = issueApiKey(db, { ...body, ownerUserId: owner.id });
    return Response.json({
      id: issued.id,
      key: issued.key,
      label: body.label,
      tier: body.tier,
      ownerUserId: owner.id,
      busTypes: body.busTypes?.length ? body.busTypes : null,
      ...(body.apiPlan ? { apiPlan: body.apiPlan } : {}),
      notice: "明文 key 只显示这一次,库中仅存哈希 — 请立即保存",
    });
  } finally {
    db.close();
  }
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-keys", LIMITS, { keys: [] });
  if (limited) return limited;
  const db = openDash();
  try {
    return Response.json({ keys: listApiKeys(db) });
  } finally {
    db.close();
  }
}

export async function DELETE(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-keys", LIMITS, {});
  if (limited) return limited;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "缺少合法的 ?id=" }, { status: 400 });
  }
  const db = openDash();
  try {
    return Response.json({ id, revoked: revokeApiKey(db, id) });
  } finally {
    db.close();
  }
}
