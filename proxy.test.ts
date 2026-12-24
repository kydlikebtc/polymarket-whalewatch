import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { LANG_HEADER, PATH_HEADER } from "./lib/i18n/paths";
import { SESSION_COOKIE } from "./lib/sessionCookie";
import proxy, { config } from "./proxy";

const ORIGIN = "https://whalewatch.example";

const request = (path: string, cookie?: string): NextRequest =>
  new NextRequest(
    `${ORIGIN}${path}`,
    cookie ? { headers: { cookie } } : undefined,
  );

/** NextResponse.next() 的记号:请求照常往下走。 */
const passedThrough = (res: Response): boolean =>
  res.headers.get("x-middleware-next") === "1";

describe("proxy", () => {
  it("lets a bare / through to the dashboard", () => {
    const res = proxy(request("/"));
    expect(passedThrough(res)).toBe(true);
    expect(res.headers.get("location")).toBeNull();
  });

  it("answers an old scanner link with a temporary redirect to /trades", () => {
    const res = proxy(request("/?minUsd=50000&hours=6"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      `${ORIGIN}/trades?minUsd=50000&hours=6`,
    );
  });

  it("keeps / on the dashboard for parameters the scanner never wrote", () => {
    expect(passedThrough(proxy(request("/?utm_source=tg")))).toBe(true);
  });

  it("carries unrelated parameters along with the scanner's", () => {
    const res = proxy(request("/?utm_source=tg&side=BUY"));
    expect(res.headers.get("location")).toBe(
      `${ORIGIN}/trades?utm_source=tg&side=BUY`,
    );
  });

  it("sends a visitor without a session cookie from /me to /login", () => {
    const res = proxy(request("/me/alerts"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/login`);
  });

  it("lets a visitor with a session cookie through to /me", () => {
    const res = proxy(request("/me", `${SESSION_COOKIE}=anything`));
    expect(passedThrough(res)).toBe(true);
  });

  it("does not ask the home page for a session", () => {
    // 首页是公开的:没有 cookie 也不该被送去登录。
    const res = proxy(request("/"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("runs on every page, and leaves the API and build files alone", () => {
    const hit = (path: string) =>
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path });
    for (const p of ["/", "/me", "/markets", "/en", "/en/markets", "/api-docs"])
      expect(hit(p), p).toBe(true);
    for (const p of ["/api/scan", "/_next/static/chunks/a.js"])
      expect(hit(p), p).toBe(false);
  });
});

describe("proxy: English URLs", () => {
  const rewritten = (res: Response) => res.headers.get("x-middleware-rewrite");
  /** 改写以后交给页面的请求头。 */
  const passed = (res: Response, name: string) =>
    res.headers.get(`x-middleware-request-${name}`);

  it("serves /en/markets from /markets, marked English", () => {
    const res = proxy(request("/en/markets?sort=vol"));
    expect(rewritten(res)).toBe(`${ORIGIN}/markets?sort=vol`);
    expect(passed(res, LANG_HEADER)).toBe("en");
    expect(passed(res, PATH_HEADER)).toBe("/markets");
  });

  it("serves /en from the home page and never treats it as an old scanner link", () => {
    expect(rewritten(proxy(request("/en")))).toBe(`${ORIGIN}/`);
    expect(rewritten(proxy(request("/en?side=BUY")))).toBe(
      `${ORIGIN}/?side=BUY`,
    );
  });

  it("tells a page without /en its own path, and ignores a language header sent by the visitor", () => {
    const res = proxy(
      new NextRequest(`${ORIGIN}/markets`, {
        headers: { [LANG_HEADER]: "en", [PATH_HEADER]: "/evil" },
      }),
    );
    expect(passedThrough(res)).toBe(true);
    expect(passed(res, PATH_HEADER)).toBe("/markets");
    expect(passed(res, LANG_HEADER)).toBeNull();
  });

  it("sends addresses that have no English version back to the plain one", () => {
    for (const [from, to] of [
      ["/en/me?tab=rules", "/me?tab=rules"],
      ["/en/login", "/login"],
      ["/en/api/og/recap?slug=a", "/api/og/recap?slug=a"],
    ]) {
      const res = proxy(request(from));
      expect(res.status, from).toBe(307);
      expect(res.headers.get("location"), from).toBe(`${ORIGIN}${to}`);
    }
  });
});
