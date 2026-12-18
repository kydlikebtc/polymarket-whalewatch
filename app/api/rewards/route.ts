import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  DEFAULT_REWARDS_MIN,
  parseRewardsMin,
  readRewardsBoard,
} from "../../../lib/rewardsBoard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 流动性奖励看板（/rewards，Z4）的页面接口。公开、零上游：读奖励循环每 30 分钟存下的 rewards_latest 和盘口
// 估算的门槛（lib/rewardsBoard.ts），几毫秒。?min=1|10|50|100（每日奖励至少多少美元，默认 10）；品类、「只看
// 自选」、排序都是页面拿到以后自己做的，自选的市场 id 不上传。别的参数不看。页面接口：不进契约文档、OpenAPI
// 和 MCP。
//
// 每档的结果在进程里缓存 60 秒，存的是序列化、gzip 过的字节（lib/packedJson.ts）；ETag 不看 nowSec，一轮读数
// 30 分钟才换一次，页面每 5 分钟拉一次多半答 304。每天 ≥ $1 的七千多行压完一两百 KB，只有选了「$1」才回这么多。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 4);

export async function GET(req: Request) {
  const limited = guardExpensive(
    req,
    "rewards",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  const min =
    parseRewardsMin(new URL(req.url).searchParams.get("min")) ??
    DEFAULT_REWARDS_MIN;
  try {
    const packed = await cache(String(min), async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readRewardsBoard(db, Math.floor(Date.now() / 1000), {
          min,
        });
        const { nowSec: _nowSec, ...content } = board;
        return packJson(board, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=60",
    });
  } catch (error) {
    console.error("[/api/rewards] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
