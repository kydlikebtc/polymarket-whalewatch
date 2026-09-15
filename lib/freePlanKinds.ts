import type { DB } from "./db";
import type { Plan } from "./users";
import { DEFAULT_TG_KINDS, type TgKind, type TgKinds } from "./tgTargets";

// 免费层能自助订阅哪几类(2026-09-15 批次 3)。
//
// **默认全关**。沿用项目既有纪律 —— 「新能力一律默认关,运营者显式打开才推」
// (lib/tgTargets.ts:44 的注释)—— 并让免费层的开放程度成为一个可随时收回的
// 运营杠杆,而不是写死在代码里的产品承诺。
//
// 白名单只约束 free;paid / dev 不受限制。但 `ops` 对**所有** plan 封禁:
// 运维通知含自检细节、熔断状态与存证摘要,给出去等于悄悄扩大信任边界,
// dev 也不例外(它是 API 消费者,不是半个 admin)。

const CONFIG_KEY = "free_plan_kinds";

/**
 * 第一期**私聊**只推策略信号(2026-09-15 产品决定)。
 *
 * 其余六类(大额成交/聪明钱共识/同批新钱包/市场脉搏/每日战报/周报)仍照常进
 * 公开频道 —— 那边一条消息覆盖所有人,扇出成本恒为 1;搬进私聊则是每人一条,
 * 量最大的「大额成交」会直接吃掉单 bot 的消息配额(Telegram 约 30 条/秒)。
 *
 * ⚠️ 只约束**用户自助订阅**(clampKindsForPlan 只被 lib/meSubscription 调用)。
 * 运营者在 /manage 给广播频道配 kinds 走的是另一条路径,不受此限。
 *
 * 放开某一类时改这里即可 —— 前端 /me 的渲染读的是同一份判断。
 */
export const DM_ENABLED_KINDS: readonly TgKind[] = ["strategy"];

/** 全 false 的一份 —— 免费层的出厂状态。 */
function allOff(): TgKinds {
  const out = {} as TgKinds;
  for (const k of Object.keys(DEFAULT_TG_KINDS) as TgKind[]) out[k] = false;
  return out;
}

export function getFreePlanKinds(db: DB): TgKinds {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  const base = allOff();
  if (!row?.value) return base;
  try {
    const parsed = JSON.parse(row.value) as Partial<TgKinds>;
    if (typeof parsed !== "object" || parsed === null) return base;
    for (const k of Object.keys(base) as TgKind[]) {
      if (typeof parsed[k] === "boolean") base[k] = parsed[k];
    }
  } catch {
    // 坏 JSON → 出厂状态(全关)。免费层多收不该收的,比少收难收场。
    return allOff();
  }
  // ops 永不进白名单,即便有人手工往 config 里写了 true。
  base.ops = false;
  return base;
}

/**
 * 写白名单。**同时写 config_history** —— 与 lib/alertConditions.ts:77 的审计
 * 纪律一致:凡是会改变对外行为的参数,都要留下「谁在什么时候改成了什么」。
 */
export function setFreePlanKinds(
  db: DB,
  kinds: Partial<TgKinds>,
  nowSec: number = Math.floor(Date.now() / 1000),
): void {
  const next = { ...getFreePlanKinds(db), ...kinds, ops: false };
  const value = JSON.stringify(next);
  db.prepare(
    "INSERT INTO config_history (key, value, changed_at) VALUES (?, ?, ?)",
  ).run(CONFIG_KEY, value, nowSec);
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    CONFIG_KEY,
    value,
  );
}

/**
 * 把用户提交的订阅意向裁剪到它有权订阅的范围。
 *
 * **这是唯一的裁剪入口** —— 所有写订阅的路径都必须过它。分散校验正是
 * `config` 表那 69 处裸 SQL 的教训:只要有一条路径忘了查,整道闸就等于没有。
 *
 * 越界项**静默丢弃**而不是报错:用户在页面上根本看不到白名单外的选项,
 * 能提交上来的只有伪造请求,对它没必要给出「你越权了」这种指路信息。
 */
export function clampKindsForPlan(
  db: DB,
  plan: Plan,
  requested: TgKinds,
): TgKinds {
  const out = { ...requested, ops: false };

  // 第一期私聊只推策略信号。页面已经不渲染其余选项，但请求体可以伪造 ——
  // 真闸必须在这里，否则一个 curl 就能让自己进入大额成交的私聊扇出。
  for (const k of Object.keys(out) as TgKind[]) {
    if (!DM_ENABLED_KINDS.includes(k)) out[k] = false;
  }

  if (plan !== "free") return out;

  const allowed = getFreePlanKinds(db);
  for (const k of Object.keys(out) as TgKind[]) {
    if (!allowed[k]) out[k] = false;
  }
  return out;
}

/** 免费层当前是否开放了任何自助订阅项 —— 页面据此决定渲染勾选框还是频道提示。 */
export function freePlanHasAnyKind(db: DB): boolean {
  return Object.values(getFreePlanKinds(db)).some(Boolean);
}
