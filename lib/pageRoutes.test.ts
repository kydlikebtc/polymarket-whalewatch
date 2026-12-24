import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NAV } from "../app/nav";
import { PAGE_ROUTES, routeOf } from "./pageRoutes";

const APP = path.resolve(__dirname, "../app");

/** app/ 下面有 page.tsx 的目录。 */
function pages(dir = APP): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? pages(path.join(dir, e.name))
      : e.name === "page.tsx"
        ? [`/${path.relative(APP, dir).split(path.sep).join("/")}`]
        : [],
  );
}

describe("PAGE_ROUTES", () => {
  it("和 app/ 里的页面一一对应(管理页不数)", () => {
    const real = pages().filter((p) => p !== "/manage");
    expect([...PAGE_ROUTES.map((p) => p.route)].sort()).toEqual(real.sort());
  });

  it("菜单里的页面都归到一条线", () => {
    const line = new Map(PAGE_ROUTES.map((p) => [p.route, p.line]));
    const nav = NAV.flatMap((e) => ("items" in e ? e.items : [e]));
    expect(nav.filter((n) => (line.get(n.href) ?? "none") === "none")).toEqual(
      [],
    );
  });
});

describe("routeOf", () => {
  it("固定页是它自己,动态页只留样子", () => {
    expect(routeOf("/")).toBe("/");
    expect(routeOf("/trades")).toBe("/trades");
    expect(routeOf("/trades/")).toBe("/trades");
    expect(routeOf("/wallet/0xabc")).toBe("/wallet/[address]");
    expect(routeOf("/perps/wallet/0xabc")).toBe("/perps/wallet/[address]");
    expect(routeOf("/perps/btc-usd")).toBe("/perps/[symbol]");
  });

  it("固定页优先:/wallet/compare、/perps/flow 不当成动态页", () => {
    expect(routeOf("/wallet/compare")).toBe("/wallet/compare");
    expect(routeOf("/perps/flow")).toBe("/perps/flow");
  });

  it("不认识的是 null", () => {
    for (const p of ["/manage", "/embed/oi", "/nope", "/wallet/a/b"]) {
      expect(routeOf(p)).toBeNull();
    }
  });
});
