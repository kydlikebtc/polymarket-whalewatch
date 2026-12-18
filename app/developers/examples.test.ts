import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXAMPLES } from "./shared";

// /developers 在运行时读 docs/examples/ 下的示例文件。T23 时 Python 三段被 .gitignore 的 `*.py`
// 挡在仓库外面:本地页面正常,部署出来那一栏是空的。这里钉住每个文件都在、而且没被忽略。

const files = EXAMPLES.flatMap(([, ts, py]) => [ts, py]).map((f) =>
  join("docs", "examples", f),
);

describe("/developers 的示例文件", () => {
  it("都在", () => {
    for (const f of files) expect(existsSync(f), f).toBe(true);
  });

  it("都没被 .gitignore 挡住(否则不进仓库,部署出来是空的)", () => {
    const ignored = files.filter((f) => {
      try {
        execFileSync("git", ["check-ignore", "-q", f]);
        return true; // 退出码 0 = 被忽略
      } catch {
        return false; // 退出码 1 = 没被忽略
      }
    });
    expect(ignored).toEqual([]);
  });
});
