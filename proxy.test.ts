import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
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

  it("runs on the home page and under /me only", () => {
    expect(config.matcher).toEqual(["/", "/me/:path*"]);
  });
});
