import { z } from "zod";
import { checkWriteAccess, guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  marketUrl,
  parseReferralLink,
  perpsUrl,
  profileUrl,
} from "../../../../lib/polymarketLinks";
import {
  readReferralStored,
  refreshReferralParams,
  writeReferral,
} from "../../../../lib/referral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 推荐链接（Y26，T5，ADMIN_TOKEN 后，非公开 API），管理页「下游管线 → 管线总览」的「推荐链接」卡：
//   GET   现在存的两组参数（预测盘、永续）、当初贴进来的链接、上次改动时间，和三条示例链接
//   POST  {kind: "prediction" | "perps", link: string | null}：贴一个分享链接，只取其中的查询参数存进
//         config 的 referral_params；link 为 null 或空串 = 清掉这一组。链接不合规回 400 和原因。
// 零上游。引擎最多 60 秒后读到新参数。

const LIMITS = { perIp: 30, global: 60 };

const Body = z.object({
  kind: z.enum(["prediction", "perps"]),
  link: z.string().max(4096).nullable(),
});

function openDash() {
  return openDb(process.env.DASH_DB ?? "data.sqlite");
}

function report(db: ReturnType<typeof openDash>) {
  refreshReferralParams(db, { force: true });
  const stored = readReferralStored(db);
  return {
    prediction: stored.prediction,
    perps: stored.perps,
    source: stored.source,
    updatedAt: stored.updatedAt,
    examples: {
      market: marketUrl("example-event"),
      profile: profileUrl("0x0000000000000000000000000000000000000000"),
      perps: perpsUrl(),
    },
  };
}

export async function GET(req: Request) {
  const access = checkWriteAccess(req);
  if (!access.ok) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  const limited = guardExpensive(req, "admin-referral", LIMITS, {});
  if (limited) return limited;
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    return Response.json(report(db));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/referral] failed:", message);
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
  const limited = guardExpensive(req, "admin-referral", LIMITS, {});
  if (limited) return limited;
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return Response.json({ error: "invalid body" }, { status: 400 });
  }
  const link = body.link?.trim() ?? "";
  let dropped: string[] = [];
  let pairs: readonly (readonly [string, string])[] = [];
  if (link !== "") {
    const parsed = parseReferralLink(link);
    if (!parsed.ok) {
      return Response.json({ error: parsed.error }, { status: 400 });
    }
    pairs = parsed.pairs;
    dropped = parsed.dropped;
  }
  let db: ReturnType<typeof openDash> | null = null;
  try {
    db = openDash();
    writeReferral(db, body.kind, pairs, link === "" ? null : link);
    return Response.json({ ...report(db), dropped });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/admin/referral] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  } finally {
    db?.close();
  }
}
