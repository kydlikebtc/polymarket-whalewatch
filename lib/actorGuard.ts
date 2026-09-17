import { resolveActor } from "./actor";
import {
  clientIp,
  type EnvLike,
  type ExpensiveLimits,
  type RateSubject,
} from "./apiGuard";
import type { DB } from "./db";
import { entitlementFor } from "./planEntitlements";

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
    const m = entitlementFor(db, actor.plan).budgetMultiplier;
    return { key: `user:${actor.userId}`, limit: scaled(limits.perIp, m) };
  }
  const m = entitlementFor(db, "anon").budgetMultiplier;
  return { key: `ip:${clientIp(req)}`, limit: scaled(limits.perIp, m) };
}
