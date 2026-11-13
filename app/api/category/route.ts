import { guardExpensive } from "../../../lib/apiGuard";
import {
  categoryPageOf,
  readCategorySource,
  type CategorySource,
} from "../../../lib/categoryBoard";
import {
  readCategoryMultiples,
  type CategoryIndex,
  type CategoryMultiples,
} from "../../../lib/categoryMultiples";
import { parseCategorySlug } from "../../../lib/categoryRules";
import { openDb } from "../../../lib/db";
import {
  packJson,
  packedResponse,
  type PackedJson,
} from "../../../lib/packedJson";
import { createPromiseCache } from "../../../lib/promiseCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 品类看板(/category 和 /category/[slug],Coinglass 方向第三期 ② G23)。公开、零上游:
// 品类表、每个品类的指标、聪明钱持仓和近期结算,全部从本地表现算(lib/categoryBoard.ts),
// 几十毫秒。行情快照 5 分钟才换一轮,所以读库的那一份在进程里缓存 30 秒,同时进来的
// 请求等同一次计算。
//
// 一个参数:
//   slug  品类页地址里的名字(lib/categoryRules.ts 的 categorySlug)。不带:只给品类表。
//         带了:品类表加上这个品类那一页的东西(detail);没有这个品类,detail 是 null,
//         不是错误(品类会来会走)。空的、太长的答 400。
// 品类页上跟着全局筛选走的那几块(异动、热力图、未来 24 小时、总表预览)不在这里,页面拿
// /api/overview?cat=…,和首页选了这个品类时是同一份数。
//
// 不带 slug 的那份还带着表格上方小倍图的数(multiples,图表化 V14,lib/categoryMultiples.ts):
// 近 30 天每天的成交(日聚合一天才多一行)和近 7 天每个整点的未平仓量(一小时才多一格),
// 所以单独缓存 10 分钟,不跟着 30 秒那一份重算。
//
// 缓存分两层:读库按 30 秒一份;按品类挑出来、序列化、gzip 的结果按「那一份读库的时刻 +
// 小倍图那一份的时刻 + 品类」缓存,最多 64 份(地址是谁都能编的,不能无限攒)。ETag 不看
// 生成时刻 nowSec:页面一分钟拉一次,数据没变的那几次答 304。
const CACHE_TTL_MS = 30_000;
const MULTIPLES_TTL_MS = 10 * 60_000;
const sources = createPromiseCache<{ at: number; src: CategorySource }>(
  CACHE_TTL_MS,
  1,
);
const multiplesCache = createPromiseCache<{
  at: number;
  multiples: CategoryMultiples;
}>(MULTIPLES_TTL_MS, 1);
const packs = createPromiseCache<PackedJson>(CACHE_TTL_MS, 64);

const dbPath = (): string => process.env.DASH_DB ?? "data.sqlite";

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("slug");
  const slug = raw == null ? null : parseCategorySlug(raw);
  if (raw != null && slug == null) {
    return Response.json({ error: "bad slug" }, { status: 400 });
  }
  const limited = guardExpensive(
    req,
    "category",
    { perIp: 60, global: 600 },
    {},
  );
  if (limited) return limited;
  try {
    const { at, src } = await sources("all", async () => {
      const db = openDb(dbPath());
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        return { at: nowSec, src: readCategorySource(db, nowSec) };
      } finally {
        db.close();
      }
    });
    const m =
      slug == null
        ? await multiplesCache("all", async () => {
            const db = openDb(dbPath());
            try {
              return { at: Date.now(), multiples: readCategoryMultiples(db) };
            } finally {
              db.close();
            }
          })
        : null;
    const packed = await packs(
      `${at}:${m?.at ?? ""}:${slug ?? ""}`,
      async () => {
        const body =
          slug == null
            ? ({
                ...src.board,
                multiples: m?.multiples ?? null,
              } satisfies CategoryIndex)
            : categoryPageOf(src, slug);
        const { nowSec: _nowSec, ...content } = body;
        return packJson(body, content);
      },
    );
    return packedResponse(req, packed, {
      "Cache-Control": "public, max-age=30",
    });
  } catch (error) {
    console.error("[/api/category] failed:", error);
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
