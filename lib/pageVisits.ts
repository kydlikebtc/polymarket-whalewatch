import type { DB } from "./db";
import { PAGE_ROUTES, pageRoute, type MainLine } from "./pageRoutes";

// 每一页一天被打开几次(下一轮优化 R14,2026-12-24)。菜单里有四十个页面,哪些有人看一直没有数;
// 先记两周,再按读数把没人看的并掉。
//
// 只记「哪一页、哪一天、几次」。不记访客、地址、来源、浏览器,动态页也只记是哪一种页面
// (lib/pageRoutes.ts),所以从这张表推不出任何一个人看过什么。同一个人刷新两次就是两次。

const DAY = 86_400;

export const VISIT_WINDOW_DAYS = 14;
/** 两周里不到全部访问的这个比例,算没什么人看。 */
export const QUIET_SHARE = 0.01;

const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

/** 记一次。不认识的页面不记,返回 false。 */
export function recordVisit(db: DB, route: string, nowSec: number): boolean {
  if (pageRoute(route) == null) return false;
  db.prepare(
    `INSERT INTO page_visits (day, route, views) VALUES (?, ?, 1)
     ON CONFLICT(day, route) DO UPDATE SET views = views + 1`,
  ).run(utcDay(nowSec), route);
  return true;
}

export interface PageVisitRow {
  route: string;
  label: string;
  line: MainLine;
  views: number;
  /** 占全部访问的比例;一次都没有时是 null。 */
  share: number | null;
  /** 今天(UTC)到现在,不在 views 里。 */
  today: number;
}

export interface PageVisitReport {
  /** 窗口里已经过完的 UTC 日有几天(从第一天有记录算起),满 VISIT_WINDOW_DAYS 才下结论。 */
  days: number;
  /** 第一天有记录的 UTC 日;还没有记录是 null。 */
  since: string | null;
  total: number;
  /** 每一页一行,次数从多到少。 */
  rows: PageVisitRow[];
  /** 满两周以后,菜单里没什么人看的页面;没满是 null。 */
  quiet: string[] | null;
}

/** 近两周(只算过完的整天)每一页的次数。 */
export function readPageVisits(db: DB, nowSec: number): PageVisitReport {
  const today = utcDay(nowSec);
  const from = utcDay(nowSec - VISIT_WINDOW_DAYS * DAY);
  const since =
    (
      db.prepare("SELECT MIN(day) AS d FROM page_visits").get() as {
        d: string | null;
      }
    ).d ?? null;
  const got = db
    .prepare(
      `SELECT route,
              SUM(CASE WHEN day < @today THEN views ELSE 0 END) AS views,
              SUM(CASE WHEN day = @today THEN views ELSE 0 END) AS today
         FROM page_visits
        WHERE day >= @from
        GROUP BY route`,
    )
    .all({ today, from }) as { route: string; views: number; today: number }[];
  const byRoute = new Map(got.map((g) => [g.route, g]));
  const total = got.reduce((s, g) => s + g.views, 0);
  // 第一天多半不满一天(上线那一刻才开始记),不算进天数。
  const days =
    since == null
      ? 0
      : Math.max(
          0,
          Math.min(
            VISIT_WINDOW_DAYS,
            Math.round((Date.parse(today) - Date.parse(since)) / (DAY * 1000)) -
              1,
          ),
        );
  const rows = PAGE_ROUTES.map((p): PageVisitRow => {
    const g = byRoute.get(p.route);
    const views = g?.views ?? 0;
    return {
      ...p,
      views,
      share: total > 0 ? views / total : null,
      today: g?.today ?? 0,
    };
  }).sort((a, b) => b.views - a.views || b.today - a.today);
  return {
    days,
    since,
    total,
    rows,
    quiet:
      days >= VISIT_WINDOW_DAYS && total > 0
        ? rows
            .filter(
              (x) =>
                x.line !== "none" &&
                x.line !== "help" &&
                !x.route.includes("[") &&
                (x.share ?? 0) < QUIET_SHARE,
            )
            .map((x) => x.route)
        : null,
  };
}
