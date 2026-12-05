import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import {
  POSITION_BUILD_RULES,
  walletPassiveBuilds,
  type WalletPassiveBuilds,
} from "../../../../../lib/passiveBuilds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包页「被动建仓」那一行(拆单聚合 S32,P30)。站内专用,不进契约:/api/wallet 不动,页面另取,
// 失败只是不显示那一行。读法在 lib/passiveBuilds.ts:近 90 天持仓快照之间成本涨过 $1 万、看得到的
// 吃单不到一半的几次。零上游,按钱包缓存 60 秒;地址是公开可枚举的键,缓存设上限。

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const CACHE_TTL_MS = 60_000;

const cache = createPromiseCache<WalletPassiveBuilds>(CACHE_TTL_MS, 500);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: raw } = await params;
  const address = String(raw ?? "").toLowerCase();
  if (!ADDRESS_RE.test(address)) {
    return Response.json({ error: "bad address" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "wallet-passive-builds",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache(address, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return {
          rows: walletPassiveBuilds(db, address, Math.floor(Date.now() / 1000)),
          rules: POSITION_BUILD_RULES,
        };
      } finally {
        db.close();
      }
    });
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallet/passive-builds] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
