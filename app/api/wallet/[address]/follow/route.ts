import { guardExpensive } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { createPromiseCache } from "../../../../../lib/promiseCache";
import {
  readWalletFollow,
  readWalletFollowRun,
  WALLET_FOLLOW_MIN_MARKETS,
  WALLET_FOLLOW_MIN_ROWS,
  WALLET_FOLLOW_STALE_AFTER_SEC,
  WALLET_FOLLOW_WINDOW_DAYS,
  type WalletFollowScore,
} from "../../../../../lib/walletFollow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 钱包页的「跟得上」(下一轮脑暴 W7)。站内专用,不进契约:/api/wallet 不动,档案页自己单独来取,失败
// 只影响那一块。读的是引擎每 6 小时重算一次的 wallet_follow_scores(lib/walletFollow.ts),零上游;
// 按钱包缓存 60 秒,地址是公开可枚举的键,缓存设上限。

export interface WalletFollowResponse {
  /** 这个钱包的读数;近 90 天没有进任何一档的买入提醒是 null。 */
  score: WalletFollowScore | null;
  /** 上一次重算的时刻;null = 还没算过。 */
  computedAt: number | null;
  /** 上一次重算比 13 小时还旧。 */
  stale: boolean;
  rules: { windowDays: number; minRows: number; minMarkets: number };
}

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<WalletFollowResponse>(CACHE_TTL_MS, 500);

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
    "wallet-follow",
    { perIp: 60, global: 300 },
    {},
  );
  if (limited) return limited;
  try {
    const body = await cache(address, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const run = readWalletFollowRun(db);
        return {
          score: readWalletFollow(db, address),
          computedAt: run?.at ?? null,
          stale: run != null && nowSec - run.at > WALLET_FOLLOW_STALE_AFTER_SEC,
          rules: {
            windowDays: WALLET_FOLLOW_WINDOW_DAYS,
            minRows: WALLET_FOLLOW_MIN_ROWS,
            minMarkets: WALLET_FOLLOW_MIN_MARKETS,
          },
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
    console.error("[/api/wallet/follow] failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
