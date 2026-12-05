import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import {
  loadWalletRecordLayers,
  type WalletRecordLayers,
} from "../../../../../lib/orders/recordLayers";
import { mainBasisField } from "../../../../../lib/orders/mainBasis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包页的三层战绩(拆单聚合 S23,P21)。站内专用,不进契约:/api/wallet 不动,档案页「本工具
// 历史命中」区块顶上的小表自己单独来取,失败只影响那一块。逐笔层就是推送页脚用的数
// (walletSignalRecord),合单层、市场层在 lib/orders/recordLayers.ts。零上游,只读本地台账,
// 按钱包缓存 60 秒;地址是公开可枚举的键,缓存设上限。主口径切到合单时多一个
// mainBasis: "order"(lib/orders/mainBasis.ts),逐笔时没有这个字段。

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<WalletRecordLayers & { mainBasis?: "order" }>(
  CACHE_TTL_MS,
  500,
);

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
    "wallet-record",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache(address, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return {
          ...loadWalletRecordLayers(db, address, Math.floor(Date.now() / 1000)),
          ...mainBasisField(db),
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
    console.error("[/api/wallet/record] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
