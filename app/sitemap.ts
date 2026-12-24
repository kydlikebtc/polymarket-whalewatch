import type { MetadataRoute } from "next";
import { openDb, type DB } from "../lib/db";
import {
  bothLanguages,
  siteBase,
  sitemapEventPages,
  sitemapMarketPages,
  sitemapWalletPages,
  type SitemapPage,
} from "../lib/seo";
import { publicIndexDefs } from "../lib/indexBoard";
import { listWeeklyArchives, weekSlug } from "../lib/weeklyArchive";
import { recapSlugs } from "../lib/eventRecap";
import { publishedStories } from "../lib/story";
import { perpsSlugs } from "../lib/perps/board";

// 站点地图从活库生成(质量门见 lib/seo):构建期没有生产库,必须请求时算。
export const dynamic = "force-dynamic";

// 静态页的先验优先级:首页(仪表盘)/策略中心是主落地页。
// export 给 /guide 的覆盖闸测试:sitemap 收录的公开页必须有说明书条目。
export const STATIC_PAGES: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/follow", priority: 0.9 },
  // 全市场总表:行情类页面的门面(Coinglass 方向第二期)。
  { path: "/markets", priority: 0.8 },
  // 机会榜(Y23):今天看什么,四个预设各一张表。
  { path: "/opportunities", priority: 0.7 },
  // 事件总表(Coinglass 方向第三期 G24):按事件一行。
  { path: "/events", priority: 0.7 },
  // 品类看板(Coinglass 方向第三期 G23)。一个品类一页的 /category/[slug] 不进站点地图:
  // 品类会来会走,品类表链到它们。
  { path: "/category", priority: 0.7 },
  // 热力图(Coinglass 方向第三期 G6、G7)。
  { path: "/heatmap", priority: 0.7 },
  // 结算与开赛日历(Coinglass 方向第三期 G25)。
  { path: "/calendar", priority: 0.7 },
  // 尾盘年化与加总偏离(Coinglass 方向第三期 G16、G17)。
  { path: "/yield", priority: 0.6 },
  // 未平仓量(Coinglass 方向第三期 G10–G12):全站资金曲线和前 500 个市场的增减。
  { path: "/oi", priority: 0.7 },
  { path: "/flow", priority: 0.7 },
  // 结算清零(Coinglass 方向第三期 G26):结算时输的一侧清零了多少建仓成本。
  { path: "/wipeouts", priority: 0.6 },
  // 新盘雷达(Y13):最近 24 小时上线的新盘、首批大单、第一小时价格。
  { path: "/new", priority: 0.5 },
  // 流动性奖励（Z4）：有奖励的市场、计分条件、竞争度和挂单收益估算。
  { path: "/rewards", priority: 0.6 },
  { path: "/voices", priority: 0.5 },
  // 指数(Y27):每天定稿的几个读数;每个公开指数的 /indices/<短名> 在下面按定义列。
  { path: "/indices", priority: 0.7 },
  // 永续总表(Y6):Polymarket 永续合约的全部品种;每个品种的 /perps/<symbol> 在下面按品种表列。
  { path: "/perps", priority: 0.6 },
  // 资金费率看板(Y7):当期费率排行、7 天每小时热力格、单品种曲线。
  { path: "/perps/funding", priority: 0.5 },
  // 永续大户仓位(Y8):最近一轮大户仓位和 24 小时开平仓。
  { path: "/perps/whales", priority: 0.5 },
  { path: "/perps/flow", priority: 0.5 },
  // 永续排行榜(Y10):官方排行榜四个窗口 × 四种排序;钱包页 /perps/wallet/<地址> 任意地址都能开,不列。
  { path: "/perps/leaderboard", priority: 0.5 },
  // 永续爆仓（Z6）：上游标出的爆仓、各品种排行、大额成交。
  { path: "/perps/liquidations", priority: 0.5 },
  // 跨平台价差(Coinglass 方向第五期 G18):同一件事在 Polymarket 和 Kalshi 上的价。
  { path: "/compare", priority: 0.6 },
  // 大单流:2026-11-10 之前是首页(首页改成仪表盘之后搬到这里)。
  { path: "/trades", priority: 0.8 },
  { path: "/consensus", priority: 0.8 },
  { path: "/holdings", priority: 0.7 },
  { path: "/accumulation", priority: 0.7 },
  { path: "/discovery", priority: 0.7 },
  { path: "/selftest", priority: 0.7 },
  { path: "/pulse", priority: 0.7 },
  { path: "/combos", priority: 0.6 },
  // 鲸鱼排行(Coinglass 方向第三期 G19):池内钱包和 Polymarket 自己的盈利榜。
  { path: "/whales", priority: 0.7 },
  { path: "/calibration", priority: 0.6 },
  { path: "/alerts", priority: 0.6 },
  { path: "/glossary", priority: 0.6 },
  // 周报(下一轮脑暴 W15):冻结过的每一周一页,一周一页的 /weekly/<日期> 在下面按存档列。
  { path: "/weekly", priority: 0.6 },
  // 事件复盘(Y28):大事件结算后定稿的一页,/recap/<事件> 在下面按定稿列。
  { path: "/recap", priority: 0.6 },
  // API 介绍和价格(Y30):给要接数据的人。价格、更新日志从这一页链过去;条款页是草稿,不列。
  { path: "/developers", priority: 0.5 },
  // 使用指南:面向第一次来的人,讲每页怎么用(app/docs.ts)。
  { path: "/docs", priority: 0.6 },
  // /status 不列入:它已从导航撤下,主动请搜索引擎收录一个不对外推的运维页
  // 是自相矛盾的。页面仍可直达,只是不做站外推广。
];

// 一次要数近 180 天的提醒,爬虫又会反复来取:进程里留 10 分钟。
const KEEP_MS = 10 * 60_000;
let kept: { at: number; entries: MetadataRoute.Sitemap } | null = null;

export default function sitemap(): MetadataRoute.Sitemap {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.entries;
  const db = openDb(process.env.DASH_DB ?? "data.sqlite");
  try {
    const entries = bothLanguages(
      siteBase(),
      sitemapPages(db, Math.floor(Date.now() / 1000)),
    );
    kept = { at: Date.now(), entries };
    return entries;
  } finally {
    db.close();
  }
}

function sitemapPages(db: DB, nowSec: number): SitemapPage[] {
  return [
    ...STATIC_PAGES.map((p) => ({
      ...p,
      changeFrequency: "hourly" as const,
    })),
    ...sitemapEventPages(db),
    ...sitemapMarketPages(db, nowSec),
    ...sitemapWalletPages(db, nowSec),
    // 指数页一天多一个点。没公开的指数(新钱包押冷门数,开关关着)不列。
    ...publicIndexDefs(db).map((d) => ({
      path: `/indices/${d.slug}`,
      changeFrequency: "daily" as const,
      priority: 0.6,
    })),
    // 永续品种页:已下架的不列。
    ...perpsSlugs(db).map((slug) => ({
      path: `/perps/${slug}`,
      changeFrequency: "hourly" as const,
      priority: 0.4,
    })),
    // 复盘定稿后不再变。
    ...recapSlugs(db).map((r) => ({
      path: `/recap/${r.slug}`,
      lastModified: new Date(r.frozenAt * 1000),
      changeFrequency: "yearly" as const,
      priority: 0.5,
    })),
    // 公开过的鲸鱼故事(R17):市场结算以前结果会变。
    ...publishedStories(db, nowSec, 1_000).map((s) => ({
      path: `/story/${s.day}`,
      changeFrequency: "daily" as const,
      priority: 0.5,
    })),
    // 冻结了就不再变。
    ...listWeeklyArchives(db).map((w) => ({
      path: `/weekly/${weekSlug(w.weekStart)}`,
      lastModified: new Date((w.weekStart + 7 * 86_400 + 3600) * 1000),
      changeFrequency: "yearly" as const,
      priority: 0.5,
    })),
  ];
}
