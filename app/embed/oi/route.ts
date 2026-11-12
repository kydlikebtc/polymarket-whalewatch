import { guardExpensive } from "../../../lib/apiGuard";
import { openDb } from "../../../lib/db";
import { parseTheme } from "../../../lib/embedCards";
import { readOiGlobal } from "../../../lib/oiBoard";
import { createPromiseCache } from "../../../lib/promiseCache";
import { siteBase } from "../../../lib/seo";
import { defaultChartRange } from "../../oi/oiView";
import { parseEmbedRange, renderOiChartEmbed } from "../chartCards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 可嵌入的全站未平仓量走势图(Coinglass 方向第四期 G31,docs/api-access.md §13)。数和
// /oi 页那张走势图同源:readOiGlobal 读本地的全站读数,chartModel 折成线和柱(按 UTC 分
// 日子,服务端不知道看的人在哪个时区)。零上游。形态同 /embed/record:Route Handler 直出
// 自包含 HTML,不经过根 layout。
//
// ?range=1d|7d|30d|all,不给按记录长短挑(本站记录不满 3 天看近 24 小时,不然看近 7 天,
// 和 /oi 页同一条);?theme=dark 是深色版。整张卡缓存 60 秒,键只有区间和主题,一共 10 个。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<string>(CACHE_TTL_MS);

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=60",
  // 嵌入片段不该抢主页面的搜索位。
  "X-Robots-Tag": "noindex",
};

export async function GET(req: Request) {
  const limited = guardExpensive(req, "embed", { perIp: 60, global: 300 }, {});
  if (limited) {
    return new Response("rate limited — retry in a minute", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const url = new URL(req.url);
  const theme = parseTheme(url.searchParams.get("theme"));
  const want = parseEmbedRange(url.searchParams.get("range"));
  try {
    const html = await cache(`oi:${want ?? "auto"}:${theme}`, async () => {
      const db = openDb(process.env.DASH_DB ?? "data.sqlite");
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const g = readOiGlobal(db, nowSec);
        return renderOiChartEmbed(g, {
          theme,
          baseUrl: siteBase(),
          range: want ?? defaultChartRange(g.since, nowSec),
          nowSec,
        });
      } finally {
        db.close();
      }
    });
    return new Response(html, { headers: HTML_HEADERS });
  } catch (error) {
    console.error("[/embed/oi] failed:", error);
    return new Response("embed unavailable", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
