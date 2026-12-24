import { describe, expect, it } from "vitest";
import {
  englishPart,
  englishPath,
  hasEnglishUrl,
  langAlternates,
  localHref,
  splitLangPath,
} from "./paths";

describe("splitLangPath / englishPath", () => {
  it("两个方向能对回来", () => {
    for (const p of ["/", "/markets", "/wallet/0xabc", "/perps/funding"]) {
      expect(splitLangPath(englishPath(p))).toEqual({ english: true, path: p });
      expect(splitLangPath(p)).toEqual({ english: false, path: p });
    }
    expect(englishPath("/")).toBe("/en");
    expect(splitLangPath("/en/")).toEqual({ english: true, path: "/" });
  });

  it("只认一整段 en,/entities 这种不算", () => {
    expect(splitLangPath("/entities").english).toBe(false);
  });

  it("接口、登录、我的、管理页没有英文网址", () => {
    for (const p of ["/api/scan", "/me", "/me/rules", "/login", "/manage"]) {
      expect(hasEnglishUrl(p), p).toBe(false);
      expect(englishPath(p)).toBe(p);
    }
    // 开头几个字一样的页面不受牵连。
    expect(hasEnglishUrl("/api-docs")).toBe(true);
    expect(hasEnglishUrl("/api-docs/openapi.json")).toBe(false);
  });
});

describe("localHref", () => {
  it("英文网址下给站内链接补 /en,查询串和锚点跟着走", () => {
    expect(localHref("/markets?sort=vol#top", true)).toBe(
      "/en/markets?sort=vol#top",
    );
    expect(localHref("/?cat=all", true)).toBe("/en?cat=all");
    expect(localHref("/#heat", true)).toBe("/en#heat");
  });

  it("不是英文网址就原样;站外、锚点、已经带 /en 的、没有英文网址的都不动", () => {
    expect(localHref("/markets", false)).toBe("/markets");
    for (const h of [
      "https://x.com/a",
      "//cdn.example/a",
      "#faq",
      "/en/markets",
      "/en",
      "/me?tab=membership",
      "/api/dataset/record.csv",
    ]) {
      expect(localHref(h, true), h).toBe(h);
    }
  });
});

describe("langAlternates", () => {
  it("给出两个地址,十六进制统一小写", () => {
    expect(langAlternates("/wallet/0xABcd")).toEqual({
      zh: "/wallet/0xabcd",
      en: "/en/wallet/0xabcd",
    });
    expect(langAlternates("/")).toEqual({ zh: "/", en: "/en" });
    expect(langAlternates("/me")).toBeNull();
  });
});

describe("englishPart", () => {
  it("没有中文就原样", () => {
    expect(englishPart("Event a-b — sub-markets")).toBe(
      "Event a-b — sub-markets",
    );
  });

  it("截掉中文那一段,连同前面的连接符和数字", () => {
    expect(englishPart("All markets — 全市场总表")).toBe("All markets");
    expect(englishPart("How it moves. 前 500 个市场。")).toBe("How it moves.");
    expect(englishPart("Strategies tested. 26 档纸面策略。")).toBe(
      "Strategies tested.",
    );
    expect(englishPart("Sign in / 登录")).toBe("Sign in");
  });
});
