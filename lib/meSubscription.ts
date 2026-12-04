import type { DB } from "./db";
import { clampKindsForPlan, freePlanHasAnyKind } from "./freePlanKinds";
import { getUser } from "./users";
import {
  DEFAULT_TG_KINDS,
  parseStrategyCodes,
  type TgKind,
  type TgKinds,
} from "./tgTargets";
import { strategyKey } from "./followDisplaySettings";
import { pushableSql } from "./shadowStrategy";

// 「我的订阅」的纯逻辑层(2026-09-15 批次 3)。路由只做 HTTP 的事,判断全在这里
// —— 于是越权与白名单这两条红线可以被单测直接钉住,不必起服务器。
//
// **越权红线**:所有查询都以 userId 为条件,而那个 id **只能来自 session**。
// 本模块的函数签名都把 userId 放在第二位且必填,调用方无从省略;路由层
// 永不接受请求体里传来的 id。

export interface StrategyOption {
  /** 对外稳定档位码(手工档回退档名) —— 认档用它,不用自增 id。 */
  key: string;
  name: string;
}

export interface MySubscription {
  /** 当前已订阅的类型;没有私聊行时是全 false。 */
  kinds: TgKinds;
  /** 有没有私聊投递行（免费用户通常没有）。 */
  active: boolean;
  /** 免费层当前是否开放了自助订阅 —— 页面据此决定渲染勾选框还是频道提示。 */
  freeTierOpen: boolean;
  /**
   * 当前可订阅的策略档 = `push_enabled = 1` 的那些。
   *
   * 这是运营者的闸(在 /manage 的策略中心开关),用户只能在其中挑 ——
   * 关掉的档勾了也收不到(投递侧 `WHERE st.push_enabled = 1` 先过一道)。
   */
  availableStrategies: StrategyOption[];
  /**
   * 已勾选的档位码。**null = 全部**(未设置过,等同收所有已开启的档);
   * [] = 一档都不收。两者不可混同 —— 见 signalDelivery.channelWantsStrategy。
   */
  strategyKeys: string[] | null;
}

/**
 * 把请求的档位白名单裁剪到**当前对外开放**的档。
 *
 * null（= 全部）原样透传。其余情况取交集：运营者关掉某档后，用户存量订阅里
 * 那个 code 会被自动清掉 —— 留着它会让用户以为还订着一个早已停发的档。
 */
export function clampStrategyKeys(
  db: DB,
  requested: string[] | null,
): string[] | null {
  if (requested === null) return null;
  const open = new Set(listAvailableStrategies(db).map((s) => s.key));
  return requested.filter((k) => open.has(k));
}

/** 当前对外开放的策略档。顺序即 UI 展示顺序（按 id，与 /manage 一致）。 */
export function listAvailableStrategies(db: DB): StrategyOption[] {
  return (
    db
      .prepare(
        `SELECT name FROM follow_strategies st WHERE ${pushableSql("st")} ORDER BY id`,
      )
      .all() as { name: string }[]
  ).map((r) => ({ key: strategyKey(r.name), name: r.name }));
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
    .prepare(
      "SELECT kinds, strategy_codes FROM tg_targets WHERE owner_user_id = ?",
    )
    .get(userId) as
    | { kinds: string | null; strategy_codes: string | null }
    | undefined;
  return {
    kinds: row ? parseKinds(row.kinds) : allOff(),
    active: !!row,
    freeTierOpen: freePlanHasAnyKind(db),
    availableStrategies: listAvailableStrategies(db),
    strategyKeys: row ? parseStrategyCodes(row.strategy_codes) : null,
  };
}

export type SaveResult =
  | { ok: true; kinds: TgKinds; strategyKeys: string[] | null }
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
  requestedStrategyKeys?: string[] | null,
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

  // 逐档白名单同样要在服务端裁剪到「当前对外开放的档」—— 前端只渲染这些,
  // 但请求体可以伪造;而且运营者随时可能关掉某档,存着一个已关闭的 code
  // 会让用户以为还订着。undefined = 本次不改动该列。
  const strategyCodes =
    requestedStrategyKeys === undefined
      ? undefined
      : clampStrategyKeys(db, requestedStrategyKeys);

  const json = JSON.stringify(kinds);
  const codesJson =
    strategyCodes === undefined
      ? undefined
      : strategyCodes === null
        ? null
        : JSON.stringify(strategyCodes);

  const upd =
    codesJson === undefined
      ? db
          .prepare("UPDATE tg_targets SET kinds = ? WHERE owner_user_id = ?")
          .run(json, userId)
      : db
          .prepare(
            "UPDATE tg_targets SET kinds = ?, strategy_codes = ? WHERE owner_user_id = ?",
          )
          .run(json, codesJson, userId);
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
    if (codesJson !== undefined) {
      db.prepare(
        "UPDATE tg_targets SET strategy_codes = ? WHERE owner_user_id = ?",
      ).run(codesJson, userId);
    }
  }
  return { ok: true, kinds, strategyKeys: strategyCodes ?? null };
}

/** 退订:删掉私聊行。幂等 —— 没有行也返回成功。 */
export function clearMySubscription(db: DB, userId: number): void {
  db.prepare("DELETE FROM tg_targets WHERE owner_user_id = ?").run(userId);
}
