import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { FEED_VIEW_PARAM, parseViewParam } from "../../../lib/feedViewRules";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { RELATIVE_PARAM, relativeOn } from "../../../lib/orders/relativeSize";
import { MERGE_PARAM, mergeOn } from "../../../lib/orders/eventMerge";
import { createPromiseCache } from "../../../lib/promiseCache";
import {
  DEFAULT_FILTER_WINDOW,
  FILTER_PARAM,
  FILTER_WINDOW_HOURS,
  parseFilterCat,
  parseFilterWindow,
} from "../../../lib/siteFilterRules";
import {
  DEFAULT_FEED_MIN_USD,
  FEED_KIND_FILTERS,
  FEED_LIMIT,
  FEED_MIN_USD_CHOICES,
  FEED_WIDE_LIMIT,
  readWhaleFeed,
  type FeedKindFilter,
} from "../../../lib/whaleFeed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 鲸鱼动作流(Coinglass 方向 G20)。公开、零上游:大单、共识、池内钱包的持仓变动、组合单、
// 拆单过档、大赢家,从本地表并成一条(lib/whaleFeed.ts)。首页那一栏每半分钟读一次。
//
// 参数:
//   kind    种类(全部,或六种里的一种)。
//   minUsd  金额不小于它(2000 / 10000 / 50000,默认 2000;全局筛选的「最小金额」)。
//   win     往回看多久(1h / 4h / 24h / 7d,默认 24h;全局筛选的时间窗)。
//   cat     只列这个品类的市场上的动作;不带、空的、「all」都是全部。
//   wide    带 1 的时候多给一些(FEED_WIDE_LIMIT 条):「只看自选」时页面自己从里面挑,
//           自选的市场 id 不上传。
//   view    大单按成交(fill,默认)还是按订单(order,一行一张合单,拆单聚合 S18)。不带时
//           响应和加这个参数之前逐字节相同。
//   merge   带 1 且按订单时,能合的几张合单多一个 order.group(同一钱包 10 秒内在同一事件里买入,
//           拆单聚合 S30,只是页面上缩进);别的值、按成交时和不带一样。
//   relative 带 1 且按订单时,每张合单多一个 order.relative(相对钱包、相对市场两个倍数,
//           拆单聚合 S29);别的值、按成交时和不带一样。
// kind、minUsd、win、wide、view 认不出来答 400,不悄悄换成默认值;没有的品类是一条空的流。
//
// 结果按参数在进程里缓存 15 秒,最多留 64 份。缓存里放的是序列化、gzip 过的字节
// (lib/packedJson.ts 写了为什么路由自己压),带弱 ETag:半分钟拉一次,没有新动作的
// 那几次答 304。
const CACHE_TTL_MS = 15_000;
const cache = createPromiseCache<PackedJson>(CACHE_TTL_MS, 64);

export async function GET(req: Request) {
  const search = new URL(req.url).searchParams;
  const kindRaw = search.get("kind") ?? "all";
  const minRaw = search.get("minUsd");
  const minUsd = minRaw == null ? DEFAULT_FEED_MIN_USD : Number(minRaw);
  const winRaw = search.get(FILTER_PARAM.win);
  const win =
    winRaw == null ? DEFAULT_FILTER_WINDOW : parseFilterWindow(winRaw);
  const wideRaw = search.get("wide");
  if (
    !(FEED_KIND_FILTERS as readonly string[]).includes(kindRaw) ||
    minRaw === "" ||
    !(FEED_MIN_USD_CHOICES as readonly number[]).includes(minUsd) ||
    win == null ||
    (wideRaw != null && wideRaw !== "1")
  ) {
    return Response.json(
      { error: "bad kind, minUsd, win or wide" },
      { status: 400 },
    );
  }
  const view = parseViewParam(search.get(FEED_VIEW_PARAM));
  if (view == null) {
    return Response.json({ error: "bad view" }, { status: 400 });
  }
  // 相对大小(拆单聚合 S29):只有 relative=1 且按订单时才算,别的值和不带一样。
  const relative = view === "order" && relativeOn(search.get(RELATIVE_PARAM));
  // 同事件分组(拆单聚合 S30):只有 merge=1 且按订单时才分。
  const merge = view === "order" && mergeOn(search.get(MERGE_PARAM));
  const kind = kindRaw as FeedKindFilter;
  const cat = parseFilterCat(search.get(FILTER_PARAM.cat));
  const limit = wideRaw === "1" ? FEED_WIDE_LIMIT : FEED_LIMIT;
  const limited = guardExpensive(
    req,
    "whale-feed",
    { perIp: 120, global: 1200 },
    {},
  );
  if (limited) return limited;
  try {
    const packed = await cache(
      `${kind}:${minUsd}:${win}:${limit}:${cat ?? ""}:${view}${relative ? ":rel" : ""}${merge ? ":merge" : ""}`,
      async () => {
        const db = openDb(process.env.DASH_DB ?? "data.sqlite");
        try {
          const feed = readWhaleFeed(db, Math.floor(Date.now() / 1000), {
            kind,
            minUsd,
            limit,
            cat,
            windowSec: FILTER_WINDOW_HOURS[win] * 3600,
            view,
            ...(relative ? { relative } : {}),
            ...(merge ? { merge } : {}),
          });
          const { nowSec: _nowSec, since: _since, ...content } = feed;
          return packJson(feed, content);
        } finally {
          db.close();
        }
      },
    );
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=15",
    });
  } catch (error) {
    console.error("[/api/whale-feed] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
