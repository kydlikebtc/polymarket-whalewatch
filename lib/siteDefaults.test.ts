import { describe, expect, it } from "vitest";
import {
  DEFAULT_PUBLIC_URL,
  SOURCE_REPO_URL,
  buildCommitFrom,
  publicUrlMissingInProduction,
  siteBaseFrom,
  siteHostFrom,
  sourceUrlFrom,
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

describe("buildCommitFrom / sourceUrlFrom", () => {
  const commit = "c5e4528393ecc50bdc8ccd83c29f6d52e59eae99";

  it("提交号只收 7–40 位十六进制", () => {
    expect(buildCommitFrom({ GIT_COMMIT: ` ${commit}\n` })).toBe(commit);
    expect(buildCommitFrom({ GIT_COMMIT: "C5E45283" })).toBe("c5e45283");
    expect(buildCommitFrom({})).toBeNull();
    expect(buildCommitFrom({ GIT_COMMIT: "" })).toBeNull();
    expect(buildCommitFrom({ GIT_COMMIT: "main" })).toBeNull();
    expect(buildCommitFrom({ GIT_COMMIT: "../../evil" })).toBeNull();
  });

  it("没配时指向本项目的仓库,有提交号就指到那个提交", () => {
    expect(sourceUrlFrom({})).toBe(SOURCE_REPO_URL);
    expect(sourceUrlFrom({ GIT_COMMIT: commit })).toBe(
      `${SOURCE_REPO_URL}/tree/${commit}`,
    );
  });

  it("改过代码的部署指向自己的仓库", () => {
    const env = { SOURCE_CODE_URL: "https://github.com/me/my-whales/" };
    expect(sourceUrlFrom(env)).toBe("https://github.com/me/my-whales");
    expect(sourceUrlFrom({ ...env, GIT_COMMIT: "abcdef1" })).toBe(
      "https://github.com/me/my-whales/tree/abcdef1",
    );
  });

  it("不是 GitHub 仓库根地址时不拼提交号", () => {
    expect(
      sourceUrlFrom({
        SOURCE_CODE_URL: "https://example.com/source.tar.gz",
        GIT_COMMIT: "abcdef1",
      }),
    ).toBe("https://example.com/source.tar.gz");
  });

  it("不是 https 或写坏了的地址不用", () => {
    for (const bad of ["javascript:alert(1)", "http://a.example", "abc", " "]) {
      expect(sourceUrlFrom({ SOURCE_CODE_URL: bad })).toBe(SOURCE_REPO_URL);
    }
  });
});
