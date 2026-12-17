import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  deletePartner,
  listPartners,
  partnerLinks,
  savePartner,
  type Partner,
} from "../../../../lib/partners";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 合作方(Builder 合作包,Y32,T25;ADMIN_TOKEN 后,非公开 API),管理页「下游管线 → 管线总览」的
// 「合作方」卡:
//   GET     全部合作方(连同 key 的名字、示例下单链接、小组件地址),和可以挂的 key(没吊销的)
//   POST    {id?, keyId, name, link, note}:新建或改一个。link 是一个 Polymarket 分享链接,只取其中的
//           查询参数(和推荐链接同一套校验);null 或空串 = 不带参数。不合规 400,key 不在 404,
//           这把 key 已经挂了别的合作方 409。
//   DELETE  ?id=:删掉一个(这把 key 的载荷从下一条起不再带 links)。
// 零上游。

const LIMITS = { perIp: 30, global: 60 };

const Body = z.object({
  id: z.number().int().positive().nullable().optional(),
  keyId: z.number().int().positive(),
  name: z.string().max(200),
  link: z.string().max(4096).nullable(),
  note: z.string().max(2000).nullable().optional(),
});

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function view(p: Partner, keyLabel: string | null) {
  return {
    id: p.id,
    keyId: p.keyId,
    keyLabel,
    name: p.name,
    params: p.params,
    source: p.source,
    note: p.note,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    example: partnerLinks("example-event", p).trade,
    widget: `/embed/smart-money/{conditionId}?partner=${p.id}`,
  };
}

function report(db: ReturnType<typeof openDash>) {
  const keys = db
    .prepare(
      "SELECT id, label FROM api_keys WHERE revoked_at IS NULL ORDER BY id",
    )
    .all() as { id: number; label: string }[];
  const label = new Map(keys.map((k) => [k.id, k.label]));
  return {
    partners: listPartners(db).map((p) => view(p, label.get(p.keyId) ?? null)),
    keys,
  };
}

function denied(req: Request): Response | null {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  return guardExpensive(req, "admin-partners", LIMITS, {});
}

export async function GET(req: Request) {
  const no = denied(req);
  if (no) return no;
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/partners] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

export async function POST(req: Request) {
  const no = denied(req);
  if (no) return no;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    const r = savePartner(db, {
      id: body.id ?? null,
      keyId: body.keyId,
      name: body.name,
      link: body.link,
      note: body.note ?? null,
    });
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
    return Response.json({
      ...report(db),
      saved: r.partner.id,
      dropped: r.dropped,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/partners] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}

export async function DELETE(req: Request) {
  const no = denied(req);
  if (no) return no;
  const raw = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[1-9][0-9]{0,9}$/.test(raw)) {
    return Response.json({ error: "id must be a partner id" }, { status: 400 });
  }
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    if (!deletePartner(db, Number(raw))) {
      return Response.json({ error: "没有这个合作方" }, { status: 404 });
    }
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/partners] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
