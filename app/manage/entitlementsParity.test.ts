import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER_TIERS } from "../../lib/planEntitlements";

// 档位权益 ↔ /manage 编辑器 的同步守卫(模式同 kindsParity)。
// 权益表里有四档,运营页少画一档,那一档的配额就永远改不动。
const SRC = readFileSync(
  join(process.cwd(), "app", "manage", "UsersSection.tsx"),
  "utf8",
);

// 2026-09-17 最终评审 M3:旧的 "plan" 动作真正能复活的地方是 API 路由 ——
// 它才是写入口,UsersSection.tsx 只是调用方。只扫前端文件时,有人把 "plan"
// 分支加回 route.ts(比如误合并一段旧代码)不会被这份守卫抓到,守卫全绿但
// 提权/审计缺口已经重新打开。route.ts 用的是 zod 分支语法
// (`action: z.literal("grant")`),与前端的对象字面量写法不同,所以正向
// 断言换一个贴合路由语法的写法;负向断言(旧动作不得复活)覆盖 zod 声明与
// 运行时判断两处可能藏它的地方。
const ROUTE_SRC = readFileSync(
  join(process.cwd(), "app", "api", "admin", "users", "route.ts"),
  "utf8",
);

describe("档位权益 ↔ /manage 编辑器", () => {
  it("每一个 viewer 档在运营页上都编辑得到", () => {
    for (const tier of VIEWER_TIERS) {
      expect(SRC, `运营页缺少档位「${tier}」的权益行`).toMatch(
        new RegExp(`tier:\\s*"${tier}"`),
      );
    }
  });

  it("授予动作在运营页可达(旧的 plan 动作已退役)", () => {
    expect(SRC).toContain('action: "grant"');
    expect(SRC).not.toContain('action: "plan"');
  });

  it("旧的 plan 动作在 API 路由(真正的写入口)里也已退役", () => {
    expect(ROUTE_SRC).toMatch(/z\.literal\("grant"\)/);
    expect(ROUTE_SRC).not.toContain('action: "plan"');
    expect(ROUTE_SRC).not.toMatch(/z\.literal\("plan"\)/);
    expect(ROUTE_SRC).not.toMatch(/action\s*===\s*"plan"/);
  });
});
