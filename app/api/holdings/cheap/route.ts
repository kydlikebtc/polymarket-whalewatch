import { guardExpensive } from "../../../../lib/apiGuard";
import { readCheapBoard } from "../../../../lib/cheapPositions";
import { openDb } from "../../../../lib/db";
import {
  CHEAP_MIN_COST_CHOICES,
  DEFAULT_CHEAP_MIN_COST,
} from "../../../../lib/holdingsRules";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 低价埋伏(/holdings 的「低价埋伏」视图,下一轮脑暴 W6)。公开、零上游:读引擎每 3 小时按均价
// 从低到高取的那张表(lib/cheapPositions.ts),一个仓一行,形状和 /api/holdings/positions 一样。
// 站内用,不在带 key 的对外合约里。
//
// 一个参数:
//   min  成本下限(美元),CHEAP_MIN_COST_CHOICES 里的一档;不带是默认那一档。别的数答 400。
//
// 持有时长、品类、只看自选、搜索、排序都是页面拿到这一档以后自己切的。每一档序列化、gzip 好的
// 结果在进程里缓存 60 秒,ETag 跟着内容走,两遍之间答 304。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(
  CACHE_TTL_MS,
  CHEAP_MIN_COST_CHOICES.length,
);

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("min");
  const minCost =
    raw == null
      ? DEFAULT_CHEAP_MIN_COST
      : CHEAP_MIN_COST_CHOICES.find((n) => String(n) === raw);
  if (minCost == null) {
    return Response.json({ error: "bad min" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "holdings-cheap",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache(String(minCost), async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return packJson(
          readCheapBoard(db, minCost, Math.floor(Date.now() / 1000)),
        );
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/holdings/cheap] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
