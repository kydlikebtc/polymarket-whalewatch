import { openDb } from "../lib/db";
import { createPromiseCache } from "../lib/promiseCache";
import { isFirstDay } from "../lib/firstDay";
import { readTopBet, type TopBetRead } from "../lib/topBet";
import { Dashboard } from "./home/Dashboard";
import { HomeHero } from "./home/HomeHero";
import { FirstDayNotice } from "./SiteNotice";

// 首页:第一屏(app/home/HomeHero.tsx;下一轮优化 R11,2026-12-24)和仪表盘
// (app/home/Dashboard.tsx;Coinglass 方向第二期,2026-11-10)。
//
// 在这之前首页是大单扫描器,筛选条件写在 `/` 的查询串里。扫描器搬到了 /trades(大单流):
// 带着它的参数来的老链接(收藏过的、TG 消息里发过的)转到 /trades,参数原样带上,打开的
// 还是同一张表。不带这些参数的 `/` 是仪表盘。
//
// 跳转不在这里发:这个页面被 app/loading.tsx 包着流式渲染,在这里 redirect() 只发得出
// 一秒后才跳的 meta refresh。它在 proxy.ts 里,规则在 ./home/legacyScanLink(有测试)。
//
// 最大的一笔下注在服务器上读(本地表,零上游),一分钟读一次,同时来的访客等同一次。读不出来
// 时第一屏少这一块,页面照常。

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 60_000;
const cached = createPromiseCache<HomeRead>(CACHE_TTL_MS, 1);

interface HomeRead {
  top: TopBetRead;
  /** 刚部署、记录还不满一天:第一屏上面写一句哪些数字还没有。 */
  firstDay: boolean;
}

async function readHome(): Promise<HomeRead | null> {
  try {
    return await cached("top", async () => {
      const db = openDb(process.env.DASH_DB || "data.sqlite");
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        return {
          top: readTopBet(db, nowSec),
          firstDay: isFirstDay(db, nowSec),
        };
      } finally {
        db.close();
      }
    });
  } catch (e) {
    console.error("[home] top bet failed:", e);
    return null;
  }
}

export default async function HomePage() {
  const home = await readHome();
  return (
    <>
      {home?.firstDay ? <FirstDayNotice /> : null}
      <HomeHero top={home?.top ?? null} />
      <Dashboard />
    </>
  );
}
