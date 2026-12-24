import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { readPageVisits, recordVisit, VISIT_WINDOW_DAYS } from "./pageVisits";

const DAY = 86_400;
const NOW = Date.UTC(2027, 0, 10, 12) / 1000;
let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
const put = (route: string, daysAgo: number, n = 1): void => {
  for (let i = 0; i < n; i++) recordVisit(db, route, NOW - daysAgo * DAY);
};
const row = (route: string) =>
  readPageVisits(db, NOW).rows.find((r) => r.route === route);

describe("recordVisit", () => {
  it("同一天同一页累加成一行;表里只有日期、页面、次数", () => {
    put("/trades", 0, 3);
    put("/trades", 1);
    expect(db.prepare("SELECT * FROM page_visits ORDER BY day").all()).toEqual([
      { day: "2027-01-09", route: "/trades", views: 1 },
      { day: "2027-01-10", route: "/trades", views: 3 },
    ]);
  });

  it("不认识的页面不记:真实地址、管理页、乱填的", () => {
    for (const r of ["/wallet/0xabc", "/manage", "x".repeat(50), ""]) {
      expect(recordVisit(db, r, NOW)).toBe(false);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM page_visits").get()).toEqual({
      n: 0,
    });
  });
});

describe("readPageVisits", () => {
  it("一次都没有:说不出占比,也不下结论", () => {
    const r = readPageVisits(db, NOW);
    expect(r).toMatchObject({ since: null, days: 0, total: 0, quiet: null });
    expect(r.rows.every((x) => x.share === null && x.views === 0)).toBe(true);
  });

  it("只算过完的整天,今天的另放;窗口外的不算", () => {
    put("/trades", 0, 5);
    put("/trades", 1, 2);
    put("/trades", VISIT_WINDOW_DAYS, 1);
    put("/trades", VISIT_WINDOW_DAYS + 1, 50);
    put("/record", 2, 1);
    expect(row("/trades")).toMatchObject({ views: 3, today: 5, share: 0.75 });
    expect(readPageVisits(db, NOW).rows[0].route).toBe("/trades");
  });

  it("第一天不满一天,不算进天数;满两周才说哪些可以合并", () => {
    put("/trades", VISIT_WINDOW_DAYS, 500);
    expect(readPageVisits(db, NOW)).toMatchObject({ days: 13, quiet: null });
    put("/trades", VISIT_WINDOW_DAYS + 1, 1);
    put("/voices", 3, 1);
    put("/record", 3, 20);
    const r = readPageVisits(db, NOW);
    expect(r.days).toBe(14);
    expect(r.quiet).toContain("/voices");
    expect(r.quiet).not.toContain("/record");
    // 说明页、动态页不在合并之列
    expect(r.quiet).not.toContain("/docs");
    expect(r.quiet).not.toContain("/wallet/[address]");
  });
});
