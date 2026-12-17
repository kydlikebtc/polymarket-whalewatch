import { guardExpensive } from "../../../../lib/apiGuard";
import { openDb } from "../../../../lib/db";
import { parseTheme } from "../../../../lib/embedCards";
import {
  publicIndexBySlug,
  readIndexDetail,
  resolveScope,
} from "../../../../lib/indexBoard";
import { SITE_SCOPE } from "../../../../lib/indexLabels";
import { createPromiseCache } from "../../../../lib/promiseCache";
import { siteBase } from "../../../../lib/seo";
import { parseIndexChartRange, scopeName } from "../../../indices/indexView";
import { renderIndexChartEmbed } from "../../chartCards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 可嵌入的指数走势卡(Y27,T17,docs/api-access.md §13)。数和 /indices/[id] 那张图同源
// (lib/indexBoard.ts readIndexDetail),零上游;形态同 /embed/oi:Route Handler 直出自包含 HTML。
// ?range=30d|90d|all(默认 90d);?theme=dark 是深色版;品类值用 ?category=<品类>(只有聪明钱买入占比有)。
// 没公开的指数和不认识的短名回 404。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<string>(CACHE_TTL_MS);

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=60",
  "X-Robots-Tag": "noindex",
};

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const limited = guardExpensive(req, "embed", { perIp: 60, global: 300 }, {});
  if (limited) return text("rate limited — retry in a minute", 429);
  const { id } = await params;
  const url = new URL(req.url);
  const theme = parseTheme(url.searchParams.get("theme"));
  const range = parseIndexChartRange(url.searchParams.get("range")) ?? "90d";
  const rawCat = url.searchParams.get("category");
  try {
    const db = openDb(process.env.DASH_DB ?? "data.sqlite");
    try {
      const def = publicIndexBySlug(db, id);
      if (!def) return text(`unknown index: ${id}`, 404);
      const scope = resolveScope(db, def, rawCat);
      if (scope == null) return text(`unknown category: ${rawCat}`, 404);
      const html = await cache(
        `${def.id}:${scope}:${range}:${theme}`,
        async () => {
          const nowSec = Math.floor(Date.now() / 1000);
          const d = readIndexDetail(db, def, scope, nowSec);
          return renderIndexChartEmbed(
            {
              def,
              scopeName: scope === SITE_SCOPE ? null : scopeName(scope, ""),
              points: d.points,
            },
            { theme, baseUrl: siteBase(), range },
          );
        },
      );
      return new Response(html, { headers: HTML_HEADERS });
    } finally {
      db.close();
    }
  } catch (error) {
    console.error("[/embed/index] failed:", error);
    return text("embed unavailable", 500);
  }
}
