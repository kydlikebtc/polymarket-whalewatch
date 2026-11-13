import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { readFlowBoard } from "../../../lib/flowBoard";
import { readFlowCatDaily, type FlowCatDaily } from "../../../lib/flowCatDaily";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";
import { flowParamsFromSearch } from "../../../lib/siteFilterRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 资金流向页(/flow,Coinglass 方向第三期 ⑧)。公开、零上游:全站的买卖读资金流小时桶
// 每小时一行的全站合计,市场读逐市场的小时桶和最新一张聪明钱持仓快照(lib/flowBoard.ts),
// 7 日那一档几十毫秒。小时桶每 5 分钟重算一次,所以整份结果在进程里缓存 30 秒,同时进来的
// 请求等同一次计算。
//
// 两个参数,都是全局筛选(lib/siteFilterRules.ts)那几档:win 是看多久(1h / 4h / 24h / 7d,
// 默认 24h),min 是大单单笔多少美元起(2000 / 10000 / 50000,默认 2000)。一共 4 × 3 = 12 种
// 组合,每一种各缓存一份。认不出来的参数答 400,不悄悄换成默认值。品类和「只看自选」不是
// 参数:页面拿到整份自己筛,自选的市场 id 不上传。
//
// 缓存里放的是序列化、gzip 过的字节(lib/packedJson.ts 写了为什么路由自己压)。ETag 不看
// nowSec(跟着生成时刻走),别的数只跟着小时桶换:页面一分钟拉一次,两次重算之间答 304。
const CACHE_TTL_MS = 30_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 16);
// 页尾「按品类的每天净流」(lib/flowCatDaily.ts)要把 30 天的逐市场小时桶加一遍,比别的重:
// 按最小金额和最近一个读全了的整点小时各算一份,10 分钟内不重算(最新那个整点小时的桶在
// 成交窗口滑过以前还会被重写)。时间窗不管它。
const CATS_TTL_MS = 10 * 60_000;
const catsCache = createPromiseCache<FlowCatDaily | null>(CATS_TTL_MS, 8);

export async function GET(req: Request) {
  const flow = flowParamsFromSearch(new URL(req.url).searchParams);
  if (!flow) {
    return Response.json({ error: "bad win or min" }, { status: 400 });
  }
  const limited = guardExpensive(req, "flow", { perIp: 60, global: 600 }, {});
  if (limited) return limited;
  try {
    const packed = await cache(`${flow.win}:${flow.min}`, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const board = readFlowBoard(db, Math.floor(Date.now() / 1000), flow);
        const cats = await catsCache(`${flow.min}:${board.end}`, async () =>
          readFlowCatDaily(db, board.end, flow.min),
        );
        const page = { ...board, cats };
        const { nowSec: _nowSec, ...content } = page;
        return packJson(page, content);
      } finally {
        db.close();
      }
    });
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/flow] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
