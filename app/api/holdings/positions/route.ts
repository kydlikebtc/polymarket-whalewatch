import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import {
  DEFAULT_POSITION_MIN_USD,
  POSITION_MIN_USD_CHOICES,
} from "../../../../lib/holdingsRules";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../../lib/packedJson";
import { readPositionsBoard } from "../../../../lib/positionsBoard";
import { createPromiseCache } from "../../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 聪明钱仓位总表(/holdings 的「按仓位」视图,Coinglass 方向 G21)。公开、零上游:读引擎每小时
// 拍的持仓快照(lib/positionsBoard.ts),一个仓一行。站内用,不在带 key 的对外合约里。
//
// 一个参数:
//   min  金额下限(美元),POSITION_MIN_USD_CHOICES 里的一档;不带是默认那一档。别的数答 400。
//
// 持有时长、品类、只看自选、搜索、排序都是页面拿到这一档以后自己切的。快照一小时才换一张,所以
// 每一档序列化、gzip 好的结果在进程里缓存 60 秒,同时进来的请求等同一次计算;ETag 跟着内容走,
// 两张快照之间答 304。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(
  CACHE_TTL_MS,
  POSITION_MIN_USD_CHOICES.length,
);

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("min");
  const minUsd =
    raw == null
      ? DEFAULT_POSITION_MIN_USD
      : POSITION_MIN_USD_CHOICES.find((n) => String(n) === raw);
  if (minUsd == null) {
    return Response.json({ error: "bad min" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "holdings-positions",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache(String(minUsd), async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        return packJson(
          readPositionsBoard(db, minUsd, Math.floor(Date.now() / 1000)),
        );
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/holdings/positions] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
