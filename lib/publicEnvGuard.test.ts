import { describe, it, expect } from "vitest";
// Bare specifiers on purpose — see lib/telegram.ts 头注。
import fs from "fs";
import path from "path";

// `NEXT_PUBLIC_*` 禁用守卫(2026-09-15)。
//
// 起因是一次真实的线上故障:登录页的 Login Widget 与深链按钮**全部消失**,
// 因为它们读的是 `process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`。
//
// `NEXT_PUBLIC_*` 是 **构建时** 内联进客户端 bundle 的;而本项目的环境变量
// 全部走 docker-compose 的 `env_file: .env`,那是**运行时**注入 —— 构建那一刻
// 它根本不存在,于是线上恒为空串。
//
// 本地测不出来:dev 会读 `.env.local`,值确实在。只有生产镜像才暴露。
//
// 正确做法:在 Server Component 里读**不带前缀**的变量，再当 prop 传给客户端
// 组件(见 app/login/page.tsx)。附带好处是改配置不必重建镜像。

/** 递归收集 app/ 与 lib/ 下的源文件。 */
function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".next") continue;
      sourceFiles(full, acc);
    } else if (/\.tsx?$/.test(e.name)) {
      acc.push(full);
    }
  }
  return acc;
}

describe("NEXT_PUBLIC_* 禁用守卫", () => {
  it("⚠️ 没有任何代码读 process.env.NEXT_PUBLIC_*", () => {
    const root = path.resolve(__dirname, "..");
    // 排除本文件自身：它的说明文字与用例名里都写着这个变量名，
    // 扫到自己会永远报红（第一版就是这么误报的）。
    const self = path.resolve(__filename);
    const files = [
      ...sourceFiles(path.join(root, "app")),
      ...sourceFiles(path.join(root, "lib")),
    ].filter((f) => path.resolve(f) !== self);

    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      // 只抓真实读取（process.env.NEXT_PUBLIC_X），不抓注释里提到这个名字 ——
      // 本守卫的说明文字本身就含有它。
      for (const line of src.split("\n")) {
        const code = line.trim();
        if (code.startsWith("//") || code.startsWith("*")) continue;
        if (/process\.env\.NEXT_PUBLIC_/.test(line)) {
          offenders.push(`${path.relative(root, f)}: ${code.slice(0, 80)}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
