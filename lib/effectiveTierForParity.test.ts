import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 到期感知有效档位 ↔ 六个推导点 的同步守卫(2026-09-17 最终评审 F1)。
//
// 全仓审计发现"这个用户现在算哪一档"这条规则曾有六种写法,其中五处直接把
// `plan` 列的原始值喂给 entitlementFor,完全不看 planUntil —— 到期扫描一旦
// 没跑起来(它挂在引擎清理槽里、异常被吞),这五处会无限期把已到期的
// paid/dev 当真的 paid/dev 对待。lib/planEntitlements.effectiveTierFor 统一
// 了这条规则,行为测试见 lib/planEntitlements.test.ts、
// app/api/me/keys/route.test.ts、app/api/me/webhooks/route.test.ts、
// lib/actorGuard.test.ts、app/api/follow/route.test.ts —— 各自构造一个
// plan 列仍是 paid/dev 但 planUntil 已过期的用户,证明该推导点现在把他当
// free 对待。
//
// 这份文件是那五份行为测试之外的第二重保险:纯粹的源码扫描,直接钉住
// "调用点确实调用了 effectiveTierFor",防止有人在通过行为测试之后又把
// 调用点悄悄改回直接读 user.plan / actor.plan(比如"顺手重构"时把中间变量
// 内联掉,不小心内联回了没有到期检查的版本)。
//
// 第六个推导点 lib/users.ts 的 isDeliverable 现在也共享同一个
// effectiveTierFor(2026-09-17 最终评审 F1 顺带把它重写成建立在
// effectiveTierFor 之上,与原实现逐位等价)——它不是"独立于"这条规则,只是
// 在投递路径上继续担着自己的双保险角色:到期扫描失败时,它仍是唯一直接
// 挡在"往这个人私聊里发东西"这一步之前的复核。它不在上面这份源码扫描
// 名单里,是因为它的行为已经被 lib/users.test.ts 里 M4 那组测试直接钉住
// (到期但扫描未跑的 paid 返回 false、不到期的 paid/dev 返回 true),不需要
// 再加一条只查"是否调用了 effectiveTierFor"的源码扫描去覆盖同一件事。

// 剥掉整行注释再匹配(模式同 worker/planExpiry.test.ts):自查时发现只
// 匹配裸字符串 `effectiveTierFor(` 会被"提到这个函数名但没有真的调用"的
// 注释骗过——本文件五处调用点的头注全都写了"tier 过 effectiveTierFor(...)"
// 这样的句子,如果有人把真正的调用改回 user.plan/actor.plan 但忘了删注释
// (或者反过来,注释先改、代码没跟上),裸字符串匹配对两种情况都会误判为
// "仍在调用"。只删整行注释(行首是 //、*、/*、*/),不做通用注释删除,因为
// 源码里可能有 https:// 这类 URL,通用删除会吃掉同行的代码。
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

const CALL_SITES = [
  "app/api/me/keys/route.ts",
  "app/api/me/webhooks/route.ts",
  "lib/actorGuard.ts",
  "app/api/follow/route.ts",
  "app/me/page.tsx",
];

describe("effectiveTierFor · 五个推导点的调用守卫", () => {
  for (const rel of CALL_SITES) {
    it(`${rel} 调用了 effectiveTierFor(...)(剥离注释后仍能匹配到)`, () => {
      const src = readFileSync(join(process.cwd(), ...rel.split("/")), "utf8");
      expect(stripFullLineComments(src)).toMatch(/effectiveTierFor\(/);
    });
  }

  it("硬化验证:只在注释里提及 effectiveTierFor、代码里没有真的调用,应该被抓到", () => {
    // 直接证明"剥注释"这一步确实在起作用,而不是碰巧每处都是整行注释、
    // 从来没被用到过——构造一份只在注释里提到函数名的假源码,断言剥离后
    // 匹配不到,再断言剥离前(裸字符串匹配)反而会被这份假源码骗过。
    const fakeSrcWithOnlyCommentMention = [
      "// tier 过 effectiveTierFor(2026-09-17 最终评审 F1),不直接用 user.plan",
      "const ent = entitlementFor(db, user.plan);",
    ].join("\n");
    expect(stripFullLineComments(fakeSrcWithOnlyCommentMention)).not.toMatch(
      /effectiveTierFor\(/,
    );
    expect(fakeSrcWithOnlyCommentMention).toMatch(/effectiveTierFor\(/);
  });
});
