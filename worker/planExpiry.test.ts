import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 到期扫描 ↔ 引擎清理槽 的同步守卫。
//
// expirePlans 是纯数据层函数,没人调它就等于没有到期机制 —— 付费用户到期
// 后会永远保持 paid。数据层写好、引擎忘挂,没有任何东西会红(cohort 曾经
// 这样藏了十天)。这里把「确实挂上了」钉死。
const SRC = readFileSync(
  join(process.cwd(), "worker", "embeddedEngine.ts"),
  "utf8",
);

// 源码注释过滤:剔除完整行注释以防有人调试时注释掉调用却忘记恢复。
// 这里只删完整行的注释(行首是 //, *, /*, */),不做通用注释删除,因为
// 源码里可能有 https:// 这类 URL,通用删除会吃掉同行的代码。调用被注释
// 出来会产生全行注释,所以这个窄规则够用。
function stripFullLineComments(src: string): string {
  return src
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return !(
        trimmed.startsWith("//") ||
        trimmed.startsWith("*") ||
        trimmed.startsWith("/*") ||
        trimmed.startsWith("*/")
      );
    })
    .join("\n");
}

const SRC_NO_COMMENTS = stripFullLineComments(SRC);

describe("档位到期扫描挂在引擎清理槽里", () => {
  it("embeddedEngine.ts 调用了 expirePlans(db, nowSec)", () => {
    expect(SRC_NO_COMMENTS).toMatch(/expirePlans\(db,\s*nowSec\)/);
  });

  it("与 pruneSessions 在同一个 try 块里(不新增循环)", () => {
    const start = SRC_NO_COMMENTS.indexOf("pruneSessions(db, nowSec)");
    const end = SRC_NO_COMMENTS.indexOf("expirePlans(db, nowSec)");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // 两次调用之间不该出现新的 catch —— 否则说明被拆去了别的块。
    expect(SRC_NO_COMMENTS.slice(start, end)).not.toMatch(/catch\s*\(/);
  });

  it("硬化验证:注释掉 expirePlans 调用后,第一条断言应失败", () => {
    // 在内存里注释掉 for 循环行,验证硬化策略确实有效。
    // 注释一行意味着该行变成 `// for (const e of expirePlans(db, nowSec)) {`,
    // 进而被 stripFullLineComments 过滤掉,正则就不匹配了。
    const src_with_commented_call = SRC_NO_COMMENTS.replace(
      /(\s+)for \(const e of expirePlans\(db,\s*nowSec\)/,
      "$1// for (const e of expirePlans(db, nowSec)",
    );
    // 注释后整行被 stripFullLineComments 删掉,正则应不匹配
    const after_stripping = stripFullLineComments(src_with_commented_call);
    expect(after_stripping).not.toMatch(/expirePlans\(db,\s*nowSec\)/);
  });
});
