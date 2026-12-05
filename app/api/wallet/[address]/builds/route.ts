import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import {
  readWalletBuilds,
  type WalletBuilds,
} from "../../../../../lib/orders/builds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包页「出手记录」按建仓的一行一行(拆单聚合 S27,P25)。站内专用,不进契约:/api/wallet 不动,
// 出手记录切到「按建仓」时才来取,失败只影响那一块。读法在 lib/orders/builds.ts:同一钱包、同一
// 结果代币的买入合单,间隔 ≤ 48 小时、从首笔起 ≤ 14 天串成一次建仓,卖出过半断开。零上游,只读
// 本地台账,按钱包缓存 60 秒;地址是公开可枚举的键,缓存设上限。

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<WalletBuilds>(CACHE_TTL_MS, 500);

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
    "wallet-builds",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache(address, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return readWalletBuilds(db, address, Math.floor(Date.now() / 1000));
      } finally {
        db.close();
      }
    });
    return Response.json(body, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[/api/wallet/builds] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
