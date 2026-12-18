import { guardExpensive } from "../../../../lib/apiGuard";
import { CONDITION_ID_RE } from "../../../../lib/contractAccess";
import { openDb } from "../../../../lib/db";
import { parseTheme } from "../../../../lib/embedCards";
import { getPartner } from "../../../../lib/partners";
import {
  getReferralParams,
  marketUrlWith,
} from "../../../../lib/polymarketLinks";
import { refreshReferralParams } from "../../../../lib/referral";
import { createPromiseCache } from "../../../../lib/promiseCache";
import { siteBase } from "../../../../lib/seo";
import { readSmartMoneyWidget } from "../../../../lib/smartMoneyWidget";
import { renderSmartMoneyEmbed } from "../../smartMoneyCard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 合作方小组件(Builder 合作包,Y32,T25;docs/api-access.md §13):一个市场的聪明钱两边和最近几笔
// 大单,嵌进合作方的页面。零上游(lib/smartMoneyWidget.ts)。
//
// ?partner=<合作方 id>:下单按钮用这个合作方自己的参数(lib/partners.ts)。id 不对、不存在就用本站的
// 推荐参数,不报错 —— 嵌出去的卡不该因为一个参数写错就变成错误页。?theme=dark 是深色版。整张卡缓存
// 60 秒;键里有 conditionId 和合作方,谁都能枚举,最多留 500 张(同 /embed/market 的理由)。
const CACHE_TTL_MS = 60_000;
const cache = createPromiseCache<string>(CACHE_TTL_MS, 500);

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "public, max-age=60",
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
  const partnerRaw = url.searchParams.get("partner") ?? "";
  const partnerId = /^[1-9][0-9]{0,9}$/.test(partnerRaw)
    ? Number(partnerRaw)
    : null;
  try {
    const html = await cache(
      `${cid}:${partnerId ?? "-"}:${theme}`,
      async () => {
        const db = openDb(process.env.DASH_DB ?? "data.sqlite");
        try {
          const nowSec = Math.floor(Date.now() / 1000);
          const w = readSmartMoneyWidget(db, cid, nowSec);
          const partner = partnerId != null ? getPartner(db, partnerId) : null;
          // 没有合作方:本站的推荐参数(和站内链接同一份,60 秒节流从 config 读)。
          if (!partner) refreshReferralParams(db);
          const pairs = partner
            ? partner.params
            : getReferralParams().prediction;
          return renderSmartMoneyEmbed(
            w,
            {
              theme,
              baseUrl: siteBase(),
              tradeUrl: w.eventSlug ? marketUrlWith(w.eventSlug, pairs) : null,
              partnerName: partner?.name ?? null,
            },
            nowSec,
          );
        } finally {
          db.close();
        }
      },
    );
    return new Response(html, { headers: HTML_HEADERS });
  } catch (error) {
    console.error("[/embed/smart-money] failed:", error);
    return new Response("embed unavailable", { status: 500, headers: TEXT });
  }
}
