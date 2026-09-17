import { resolveActor } from "./actor";
import {
  clientIp,
  type EnvLike,
  type ExpensiveLimits,
  type RateSubject,
} from "./apiGuard";
import type { DB } from "./db";
import { effectiveTierFor, entitlementFor } from "./planEntitlements";
import { getUser } from "./users";

// 昂贵路由的限流主体(2026-09-17,设计 §5.5)。
//
// 「用身份换预算,不用身份换字段」的落点:上游重的路由(钱包档案、自测、
// 市场卡、复盘)不拦访问,只按身份给预算 ——
//   匿名      → ip:<ip>,perIp × anon 倍率(出厂 0.5)
//   登录用户  → user:<id>,perIp × 该档倍率(出厂 free 1、paid/dev 2)
//   admin     → 主体层放行;global 层照样计费,那才是真正的天花板
//
// 主体只来自 verifySession 换出的 user id:伪造 cookie 换不出身份,落回 ip 桶。
// 单独成文件是因为 lib/apiGuard.ts 刻意无 db 依赖(见 lib/actor.ts 头注)。

function scaled(perIp: number, multiplier: number): number {
  return Math.max(1, Math.floor(perIp * multiplier));
}

export function subjectFor(
  req: Request,
  db: DB,
  limits: ExpensiveLimits,
  nowSec: number = Math.floor(Date.now() / 1000),
  env: EnvLike = process.env,
): RateSubject {
  const actor = resolveActor(req, db, nowSec, env);
  if (actor?.kind === "admin") {
    return { key: "admin", limit: Number.POSITIVE_INFINITY };
  }
  if (actor?.kind === "user") {
    // tier 过 effectiveTierFor(2026-09-17 最终评审 F1):resolveActor 给的
    // Actor 只带 plan,不带 planUntil —— 到期扫描一旦没跑起来,plan 会继续
    // 显示 paid/dev。这里补查一次用户行,fail closed 到 free 的倍率。这次
    // 查询与 resolveActor 内部的 verifySession 重复,但换来的是不用把
    // planUntil 塞进 Actor 的公共形状(它被大量路由引用,见 lib/apiGuard.ts
    // 头注);用户在两次查询之间被删的极端情况按 free 处理,同一条
    // fail-closed 纪律。
    const user = getUser(db, actor.userId);
    const tier = user ? effectiveTierFor(user, nowSec) : "free";
    const m = entitlementFor(db, tier).budgetMultiplier;
    return { key: `user:${actor.userId}`, limit: scaled(limits.perIp, m) };
  }
  const m = entitlementFor(db, "anon").budgetMultiplier;
  return { key: `ip:${clientIp(req)}`, limit: scaled(limits.perIp, m) };
}
