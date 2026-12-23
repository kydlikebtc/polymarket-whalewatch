import { describe, expect, it } from "vitest";
import {
  DEFAULT_PUBLIC_URL,
  publicUrlMissingInProduction,
  siteBaseFrom,
  siteHostFrom,
} from "./siteDefaults";

describe("siteBaseFrom / siteHostFrom", () => {
  it("没配或是空串时用本机地址,不再指向官方站点", () => {
    expect(siteBaseFrom({})).toBe(DEFAULT_PUBLIC_URL);
    expect(siteBaseFrom({ PUBLIC_URL: "  " })).toBe("http://localhost:3000");
    expect(siteHostFrom({})).toBe("localhost:3000");
  });

  it("配了就用配的,去掉结尾斜杠;主机名带端口", () => {
    expect(siteBaseFrom({ PUBLIC_URL: "https://whalewatch.wired.fund/" })).toBe(
      "https://whalewatch.wired.fund",
    );
    expect(siteHostFrom({ PUBLIC_URL: "https://whalewatch.wired.fund" })).toBe(
      "whalewatch.wired.fund",
    );
    expect(siteHostFrom({ PUBLIC_URL: "http://my.host:61001/" })).toBe(
      "my.host:61001",
    );
  });

  it("地址写坏了不抛错,原样给出", () => {
    expect(siteHostFrom({ PUBLIC_URL: "not a url" })).toBe("not a url");
  });
});

describe("publicUrlMissingInProduction", () => {
  it("只有生产环境且没配 PUBLIC_URL 时为真", () => {
    expect(publicUrlMissingInProduction({ NODE_ENV: "production" })).toBe(true);
    expect(
      publicUrlMissingInProduction({ NODE_ENV: "production", PUBLIC_URL: " " }),
    ).toBe(true);
    expect(
      publicUrlMissingInProduction({
        NODE_ENV: "production",
        PUBLIC_URL: "https://a.example",
      }),
    ).toBe(false);
    expect(publicUrlMissingInProduction({ NODE_ENV: "development" })).toBe(
      false,
    );
    expect(publicUrlMissingInProduction({})).toBe(false);
  });
});
