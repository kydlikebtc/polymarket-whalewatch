import { describe, it, expect } from "vitest";
// Bare specifiers on purpose — see lib/telegram.ts 头注。
import fs from "fs";
import path from "path";
import { redirectLocal } from "./httpRedirect";

describe("站内 302 · Location 必须是相对引用", () => {
  // 这一条是整个模块的存在理由，也是那次线上事故的直接复现断言。
  it("⚠️ Location 不含协议与主机名 —— 反代后面服务端不知道外部地址", () => {
    const loc = redirectLocal("/me").headers.get("Location");
    expect(loc).toBe("/me");
    expect(loc).not.toContain("://");
    expect(loc).not.toContain("localhost");
  });

  it("状态码 302", () => {
    expect(redirectLocal("/me").status).toBe(302);
  });

  it("空响应体 —— 302 不需要正文", async () => {
    expect(await redirectLocal("/me").text()).toBe("");
  });
});

describe("站内 302 · 参数拼接", () => {
  it("无参数时路径原样", () => {
    expect(redirectLocal("/login").headers.get("Location")).toBe("/login");
  });

  it("空参数对象等同不传", () => {
    expect(redirectLocal("/login", {}).headers.get("Location")).toBe("/login");
  });

  it("追加 query", () => {
    expect(
      redirectLocal("/login", { e: "expired" }).headers.get("Location"),
    ).toBe("/login?e=expired");
  });

  it("多个参数", () => {
    const loc = redirectLocal("/login", { e: "x", n: "1" }).headers.get(
      "Location",
    );
    expect(loc).toBe("/login?e=x&n=1");
  });

  it("⚠️ 参数值被转义 —— 否则一个 & 就能伪造出额外参数", () => {
    const loc = redirectLocal("/login", { e: "a&b=c" }).headers.get("Location");
    expect(loc).toBe("/login?e=a%26b%3Dc");
    // 转义后整个值仍是 e 的值，解析不出第二个参数。
    expect(new URLSearchParams(loc!.split("?")[1]).get("e")).toBe("a&b=c");
  });

  it("路径已带 query 时用 & 续接", () => {
    expect(
      redirectLocal("/login?a=1", { b: "2" }).headers.get("Location"),
    ).toBe("/login?a=1&b=2");
  });
});

describe("站内 302 · 跳不出本站", () => {
  // 「相对引用无法跨站」这句话只有挡住 `//` 才成立：浏览器把 `//evil.com/x`
  // 解析成 `https://evil.com/x`。少了这道闸，本模块的安全性理由整个塌掉。
  it("⚠️ 协议相对 URL（//evil.com）被拒", () => {
    expect(() => redirectLocal("//evil.com/x")).toThrow(/单个/);
  });

  it("⚠️ 绝对 URL 被拒 —— 站内跳转不接受它", () => {
    expect(() => redirectLocal("https://evil.com/x")).toThrow();
  });

  it("⚠️ 相对路径（不以 / 开头）被拒 —— 它会相对当前目录解析", () => {
    expect(() => redirectLocal("me")).toThrow();
    expect(() => redirectLocal("../admin")).toThrow();
  });

  it("空串被拒", () => {
    expect(() => redirectLocal("")).toThrow();
  });

  // 抛而不是兜底到 "/"：非法路径只可能来自调用方写错的字面量，
  // 静默兜底会把部署期就该炸的 bug 变成线上「点了没反应」。
  it("⚠️ 非法路径抛错而不是静默兜底", () => {
    expect(() => redirectLocal("//evil.com")).toThrow(Error);
  });
});

describe("站内 302 · 额外响应头", () => {
  it("Set-Cookie 被保留 —— 登录路由要同时发 cookie 和跳转", () => {
    const r = redirectLocal("/me", undefined, {
      "Set-Cookie": "s=1; HttpOnly",
    });
    expect(r.headers.get("Set-Cookie")).toBe("s=1; HttpOnly");
    expect(r.headers.get("Location")).toBe("/me");
  });

  // Location 在展开之后赋值，调用方即使误传也覆盖不掉 —— 它是本函数的契约。
  it("⚠️ 调用方传的 Location 覆盖不掉计算结果", () => {
    const r = redirectLocal("/me", undefined, {
      Location: "https://evil.com",
    });
    expect(r.headers.get("Location")).toBe("/me");
  });
});

// ---------------------------------------------------------------------------

/** 递归收集源文件（同 lib/publicEnvGuard.test.ts）。 */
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

describe("重定向基址守卫", () => {
  // 机器闸，不是提醒：这个 bug 的全部特征是「单元测试全绿、类型检查全绿、
  // 本地跑也对」—— 本地没有反向代理，req.url 恰好就是外部地址。只有真机
  // 才会暴露。所以必须在源码层面禁掉这种写法。
  it("⚠️ 没有任何 Location 由 req.url 派生", () => {
    const root = path.resolve(__dirname, "..");
    const self = path.resolve(__filename);
    const files = [
      ...sourceFiles(path.join(root, "app")),
      ...sourceFiles(path.join(root, "lib")),
    ].filter((f) => path.resolve(f) !== self);

    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const [i, line] of src.split("\n").entries()) {
        const code = line.trim();
        if (code.startsWith("//") || code.startsWith("*")) continue;
        // 同一行里既提 Location 又提 req.url = 拿请求自身当基址。
        if (/Location/.test(line) && /req\.url/.test(line)) {
          offenders.push(
            `${path.relative(root, f)}:${i + 1}: ${code.slice(0, 80)}`,
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  // Response.redirect 是 WHATWG fetch 规范，**强制**绝对 URL —— 用它就必然
  // 要从某处拼出主机名，而在代理后面那个主机名只能靠猜。禁掉入口，
  // 比逐个 review 拼法更可靠。
  it("⚠️ 没有任何代码用 Response.redirect()", () => {
    const root = path.resolve(__dirname, "..");
    const self = path.resolve(__filename);
    const files = [
      ...sourceFiles(path.join(root, "app")),
      ...sourceFiles(path.join(root, "lib")),
    ].filter((f) => path.resolve(f) !== self);

    const offenders: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const [i, line] of src.split("\n").entries()) {
        const code = line.trim();
        if (code.startsWith("//") || code.startsWith("*")) continue;
        if (/\bResponse\.redirect\s*\(/.test(line)) {
          offenders.push(
            `${path.relative(root, f)}:${i + 1}: ${code.slice(0, 80)}`,
          );
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
