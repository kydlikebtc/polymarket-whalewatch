import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_BASE_URL } from "./lib";

// MCP 官方目录(registry.modelcontextprotocol.io)的登记文件 server.json 与 npm 包的
// 元数据必须对得上:目录按 server.json 的 packages[0] 去 npm 找包,再核对包里
// package.json 的 mcpName 等于登记名 —— 任何一处版本号或名字漂了,`mcp-publisher
// publish` 当场被拒,或者更糟,目录里挂着一个装不上的版本。

const here = (f: string) => join(process.cwd(), "mcp", f);
const pkg = JSON.parse(readFileSync(here("package.json"), "utf8"));
const server = JSON.parse(readFileSync(here("server.json"), "utf8"));
const serverTs = readFileSync(here("server.ts"), "utf8");
const libTs = readFileSync(here("lib.ts"), "utf8");

describe("mcp/server.json(MCP 官方目录登记文件)", () => {
  it("登记名 = package.json 的 mcpName,io.github 命名空间归仓库主人", () => {
    expect(server.name).toBe(pkg.mcpName);
    expect(server.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    // io.github.<owner>/… 只有用 <owner> 的 GitHub 账号登录才发得出去。
    const owner = /github\.com\/([^/]+)\//.exec(pkg.repository.url)?.[1];
    expect(server.name.startsWith(`io.github.${owner}/`)).toBe(true);
    expect(server.repository.url).toBe(
      `https://github.com/${owner}/polymarket-whalewatch`,
    );
    expect(server.repository.subfolder).toBe(pkg.repository.directory);
  });

  it("版本号四处一致:server.json、它的 npm 包、package.json、McpServer", () => {
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toHaveLength(1);
    expect(server.packages[0].version).toBe(pkg.version);
    expect(serverTs).toContain(`version: "${pkg.version}"`);
  });

  it("包指向 npm 上的这个包,stdio 启动", () => {
    const p = server.packages[0];
    expect(p.registryType).toBe("npm");
    expect(p.identifier).toBe(pkg.name);
    expect(p.transport).toEqual({ type: "stdio" });
  });

  it("目录的长度限制:description ≤ 100、title ≤ 100", () => {
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.title.length).toBeLessThanOrEqual(100);
  });

  it("环境变量与 lib.ts 实际读的一致;key 标成机密,基址默认值与代码同一个", () => {
    const vars = server.packages[0].environmentVariables as {
      name: string;
      isSecret: boolean;
      isRequired: boolean;
      default?: string;
    }[];
    const read = [...libTs.matchAll(/env\.(WHALEWATCH_[A-Z_]+)/g)].map(
      (m) => m[1],
    );
    expect(vars.map((v) => v.name).sort()).toEqual([...new Set(read)].sort());
    const key = vars.find((v) => v.name === "WHALEWATCH_API_KEY")!;
    expect(key.isSecret).toBe(true);
    expect(key.isRequired).toBe(false); // 公开工具不要 key
    const base = vars.find((v) => v.name === "WHALEWATCH_BASE_URL")!;
    expect(base.default).toBe(DEFAULT_BASE_URL);
  });
});
