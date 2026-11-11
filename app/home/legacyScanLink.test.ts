import { describe, expect, it } from "vitest";
import { FILTER_PARAM } from "../../lib/siteFilterRules";
import { legacyScanRedirect, SCAN_PARAM_KEYS } from "./legacyScanLink";

const target = (query: string): string | null =>
  legacyScanRedirect(new URLSearchParams(query));

describe("legacyScanRedirect", () => {
  it("leaves a bare / on the dashboard", () => {
    expect(target("")).toBeNull();
  });

  it("does not redirect on parameters the scanner never wrote", () => {
    expect(target("utm_source=tg&ref=x")).toBeNull();
  });

  it("sends an old scanner link to /trades with the same parameters", () => {
    expect(target("minUsd=50000&hours=6")).toBe("/trades?minUsd=50000&hours=6");
  });

  it("redirects on every parameter the scanner writes", () => {
    for (const key of SCAN_PARAM_KEYS) {
      expect(target(`${key}=1`)).toBe(`/trades?${key}=1`);
    }
  });

  it("keeps a link with the site-wide filter on the dashboard", () => {
    const scanKeys: readonly string[] = SCAN_PARAM_KEYS;
    for (const key of Object.values(FILTER_PARAM)) {
      expect(scanKeys).not.toContain(key);
    }
    expect(target("cat=Crypto&win=4h&min=10000&watch=1")).toBeNull();
  });

  it("redirects on a scanner parameter with no value", () => {
    expect(target("side")).toBe("/trades?side=");
  });

  it("carries unrelated parameters along and keeps repeated keys", () => {
    expect(target("side=BUY&utm_source=tg&tag=a&tag=b")).toBe(
      "/trades?side=BUY&utm_source=tg&tag=a&tag=b",
    );
  });

  it("encodes values, so the target is always a path on this site", () => {
    const search = new URLSearchParams();
    search.set("minUsd", "https://evil.example/?x=1&y");
    const to = legacyScanRedirect(search);
    expect(to).toBe("/trades?minUsd=https%3A%2F%2Fevil.example%2F%3Fx%3D1%26y");
    expect(to?.startsWith("/trades?")).toBe(true);
  });

  it("stays in step with the parameters the scanner page writes", async () => {
    const { readFileSync } = await import("fs");
    const { fileURLToPath } = await import("url");
    const src = readFileSync(
      fileURLToPath(new URL("../trades/page.tsx", import.meta.url)),
      "utf8",
    );
    const start = src.indexOf("buildQueryString([");
    expect(start).toBeGreaterThan(-1);
    const block = src.slice(start, src.indexOf("]),", start));
    const written = [...block.matchAll(/\["([A-Za-z]+)",/g)].map((m) => m[1]);
    expect(written.sort()).toEqual([...SCAN_PARAM_KEYS].sort());
  });
});
