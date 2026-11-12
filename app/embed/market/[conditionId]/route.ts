import { guardExpensive } from "../../../../lib/apiGuard";
import { CONDITION_ID_RE } from "../../../../lib/contractAccess";
import { readMarketHistory } from "../../../../lib/dataApi";
import { openDb } from "../../../../lib/db";
import { parseTheme } from "../../../../lib/embedCards";
import { createPromiseCache } from "../../../../lib/promiseCache";
import { siteBase } from "../../../../lib/seo";
import { defaultChartRange } from "../../../oi/oiView";
import {
  marketRangeQuery,
  parseEmbedRange,
  renderMarketChartEmbed,
  type EmbedRange,
} from "../../chartCards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 可嵌入的单个市场价格走势图(Coinglass 方向第四期 G31,docs/api-access.md §13)。读的是
// 数据接口那一份市场历史(lib/dataApi.ts 的 readMarketHistory,本地行情序列):近 24 小时
// 是 5 分钟快照,近 7 天、近 30 天是小时线,全部是日线。零上游 —— 嵌入卡每被看一次就是
// 一个请求,不替围观者花上游的额度;本站没记录的市场(不在 24h 成交前 1,000、短周期盘)
// 回一张说明卡。
//
// ?range=1d|7d|30d|all,不给按记录长短挑(这个市场记录不满 3 天看近 24 小时,不然看近
// 7 天);?theme=dark 是深色版。整张卡缓存 60 秒;键里有 conditionId,谁都能枚举,所以
// 最多留 500 个(同 /embed/selftest 的理由)。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<string>(CACHE_TTL_MS, 500);

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=60",
  // 嵌入片段不该抢主页面的搜索位。
  "X-Robots-Tag": "noindex",
};

const TEXT = { "Content-Type": "text/plain; charset=utf-8" };

export async function GET(
  req: Request,
  { params }: { params: Promise<{ conditionId: string }> },
) {
  const limited = guardExpensive(req, "embed", { perIp: 60, global: 300 }, {});
  if (limited) {
    return new Response("rate limited — retry in a minute", {
      status: 429,
      headers: TEXT,
    });
  }
  const { conditionId: raw } = await params;
  if (!CONDITION_ID_RE.test(String(raw ?? ""))) {
    return new Response("invalid conditionId (0x followed by 64 hex digits)", {
      status: 400,
      headers: TEXT,
    });
  }
  const cid = String(raw).toLowerCase();
  const url = new URL(req.url);
  const theme = parseTheme(url.searchParams.get("theme"));
  const want = parseEmbedRange(url.searchParams.get("range"));
  try {
    const html = await cache(`${cid}:${want ?? "auto"}:${theme}`, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const read = (range: EmbedRange) => {
          const q = marketRangeQuery(range);
          return {
            range,
            interval: q.interval,
            history: readMarketHistory(db, cid, q),
          };
        };
        let pick = read(want ?? "7d");
        if (want == null && pick.history.firstSeen != null) {
          const since = Math.max(
            pick.history.firstSeen,
            pick.history.recordedSince ?? 0,
          );
          const nowSec = Math.floor(Date.now() / 1000);
          if (defaultChartRange(since, nowSec) === "1d") pick = read("1d");
        }
        return renderMarketChartEmbed(pick, { theme, baseUrl: siteBase() });
      } finally {
        db.close();
      }
    });
    return new Response(html, { headers: HTML_HEADERS });
  } catch (error) {
    console.error("[/embed/market] failed:", error);
    return new Response("embed unavailable", { status: 500, headers: TEXT });
  }
}
