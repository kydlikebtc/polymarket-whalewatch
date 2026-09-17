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
// 第六个推导点 lib/users.ts 的 isDeliverable 不在这份名单里:它保留了自己
// 独立的时间判断(不经 effectiveTierFor),语义是"投递侧的双保险",详见
// 该函数头注与 lib/users.test.ts 里 M4 的测试。

const CALL_SITES = [
  "app/api/me/keys/route.ts",
  "app/api/me/webhooks/route.ts",
  "lib/actorGuard.ts",
  "app/api/follow/route.ts",
  "app/me/page.tsx",
];

describe("effectiveTierFor · 五个推导点的调用守卫", () => {
  for (const rel of CALL_SITES) {
    it(`${rel} 调用了 effectiveTierFor(...)`, () => {
      const src = readFileSync(join(process.cwd(), ...rel.split("/")), "utf8");
      expect(src).toMatch(/effectiveTierFor\(/);
    });
  }
});
