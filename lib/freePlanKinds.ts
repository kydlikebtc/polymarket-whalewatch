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
