import { subjectFor } from "../../../../lib/actorGuard";
import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  publicWalletGroup,
  readWalletGroupView,
  type WalletGroupView,
} from "../../../../lib/walletGroups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 公开分享的钱包分组（Y17 / T40）：分组的主人在个人页打开了分享才有，关掉后这个链接 404。只读本地库，不写是谁建的。
// 站内专用，不在对外契约里。

const LIMITS = { perIp: 30, global: 300, cost: 1 };

export interface PublicGroupResponse {
  view: WalletGroupView;
  wallets: string[];
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const limited = guardExpensive(
        req,
        "public-group",
        LIMITS,
        {},
        undefined,
        subjectFor(req, db, LIMITS),
      );
      if (limited) return limited;
      const group = publicWalletGroup(db, String(token ?? ""));
      if (!group)
        return Response.json(
          { error: "分组不存在或没有公开" },
          { status: 404 },
        );
      const view = readWalletGroupView(
        db,
        group,
        Math.floor(Date.now() / 1000),
      );
      // 分组编号不出去：公开链接只认 token。
      const body: PublicGroupResponse = {
        view: { ...view, group: { ...view.group, id: 0 } },
        wallets: group.wallets,
      };
      return Response.json(body, {
        headers: { "Cache-Control": "private, max-age=60" },
      });
    } finally {
      db.close();
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/groups] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
