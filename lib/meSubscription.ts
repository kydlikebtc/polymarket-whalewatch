import type { DB } from "./db";
import { clampKindsForPlan, freePlanHasAnyKind } from "./freePlanKinds";
import { getUser } from "./users";
import { DEFAULT_TG_KINDS, type TgKind, type TgKinds } from "./tgTargets";

// 「我的订阅」的纯逻辑层(2026-09-15 批次 3)。路由只做 HTTP 的事,判断全在这里
// —— 于是越权与白名单这两条红线可以被单测直接钉住,不必起服务器。
//
// **越权红线**:所有查询都以 userId 为条件,而那个 id **只能来自 session**。
// 本模块的函数签名都把 userId 放在第二位且必填,调用方无从省略;路由层
// 永不接受请求体里传来的 id。

export interface MySubscription {
  /** 当前已订阅的类型;没有私聊行时是全 false。 */
  kinds: TgKinds;
  /** 有没有私聊投递行（免费用户通常没有）。 */
  active: boolean;
  /** 免费层当前是否开放了自助订阅 —— 页面据此决定渲染勾选框还是频道提示。 */
  freeTierOpen: boolean;
}

const allOff = (): TgKinds => {
  const out = {} as TgKinds;
  for (const k of Object.keys(DEFAULT_TG_KINDS) as TgKind[]) out[k] = false;
  return out;
};

function parseKinds(raw: string | null): TgKinds {
  const base = allOff();
  if (!raw) return base;
  try {
    const p = JSON.parse(raw) as Partial<TgKinds>;
    if (typeof p !== "object" || p === null) return base;
    for (const k of Object.keys(base) as TgKind[]) {
      if (typeof p[k] === "boolean") base[k] = p[k];
    }
  } catch {
    return allOff();
  }
  return base;
}

export function getMySubscription(db: DB, userId: number): MySubscription {
  const row = db
    .prepare("SELECT kinds FROM tg_targets WHERE owner_user_id = ?")
    .get(userId) as { kinds: string | null } | undefined;
  return {
    kinds: row ? parseKinds(row.kinds) : allOff(),
    active: !!row,
    freeTierOpen: freePlanHasAnyKind(db),
  };
}

export type SaveResult =
  | { ok: true; kinds: TgKinds }
  | { ok: false; status: 402 | 404; error: string };

/**
 * 写订阅。
 *
 * 三件事按顺序发生,顺序本身是安全设计:
 *   1. 按 userId 查用户 —— 拿到**服务端认定的** plan,不信任任何客户端说法;
 *   2. 过 clampKindsForPlan —— 唯一的裁剪入口(ops + 免费白名单);
 *   3. 裁剪后若一项都不剩,拒绝建行(402),而不是建一个什么都不推的空订阅。
 *
 * 没有 tg_chat_id 的用户(dev)建不了私聊行 —— 它没有可投递的对话。
 */
export function saveMySubscription(
  db: DB,
  userId: number,
  requested: TgKinds,
  nowSec: number = Math.floor(Date.now() / 1000),
): SaveResult {
  const user = getUser(db, userId);
  if (!user) return { ok: false, status: 404, error: "用户不存在" };

  const kinds = clampKindsForPlan(db, user.plan, requested);
  if (!Object.values(kinds).some(Boolean)) {
    return {
      ok: false,
      status: 402,
      error:
        user.plan === "free"
          ? "免费档暂未开放自助订阅，请加入公开频道获取信号"
          : "至少选择一个信号类型",
    };
  }
  if (!user.tgChatId) {
    return {
      ok: false,
      status: 404,
      error: "该账号未绑定 Telegram，无法建立私聊投递",
    };
  }

  const json = JSON.stringify(kinds);
  const upd = db
    .prepare("UPDATE tg_targets SET kinds = ? WHERE owner_user_id = ?")
    .run(json, userId);
  if (upd.changes === 0) {
    // bot_token 存空串 → resolveTargets 解析时回退官方 token(用户不可能自建 bot)。
    db.prepare(
      `INSERT INTO tg_targets
         (label, bot_token, chat_id, kinds, delay_min, paused, created_at,
          consecutive_failures, owner_user_id)
       VALUES (?, '', ?, ?, 0, 0, ?, 0, ?)`,
    ).run(
      user.tgUsername ? `@${user.tgUsername}` : `用户 #${userId}`,
      user.tgChatId,
      json,
      nowSec,
      userId,
    );
  }
  return { ok: true, kinds };
}

/** 退订:删掉私聊行。幂等 —— 没有行也返回成功。 */
export function clearMySubscription(db: DB, userId: number): void {
  db.prepare("DELETE FROM tg_targets WHERE owner_user_id = ?").run(userId);
}
