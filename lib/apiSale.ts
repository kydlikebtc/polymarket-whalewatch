import { getApiFreeKeysOpen } from "./apiPlanStore";
import { utcDay } from "./apiUsage";
import { fmtLatency, readLatency } from "./alertLatency";
import type { DB } from "./db";
import { readDeveloperPricing } from "./developerPricing";

// 什么时候可以开卖 $29 这一档(R19,2026-12-24)。只看、只提醒,不替运营者开卖。
//
// 先开免费 key 收集用户,过了这三关再收钱:免费 key 开满两周、告警够快(晚两分钟的数据会换来
// 退款)、有人一直在用。三关都过的那天发一条运维消息,写明剩下要手动做的事:上架商品、开一种付款
// 方式。上架以后价格页自己就有购买按钮(lib/developerPricing.ts)。

export const API_SALE_RULES = {
  /** 免费 key 开了多少天。 */
  freeDays: 14,
  /** 近 7 天实时提醒从成交到发出的中位数,最慢的一类也不超过这么多秒。 */
  latencyP50Sec: 15,
  /** 一类提醒近 7 天不到这么多条就不拿它判。 */
  latencyMinN: 20,
  /** 「一直在用」:近 7 天里至少有这么多天调过接口。 */
  activeDays: 3,
  /** 一直在用的免费 key 要有几把。 */
  activeKeys: 3,
  windowDays: 7,
} as const;

/** 免费 key 从哪一刻起开着。引擎第一次看到开着时记下,关掉就清掉,再开重新算。 */
const SINCE_KEY = "api_free_since";
const DAY_KEY = "api_sale_day";
const TOLD_KEY = "api_sale_told";

export interface ApiSaleCheck {
  id: "free" | "latency" | "usage";
  label: string;
  ok: boolean;
  text: string;
}

export interface ApiSaleReadiness {
  /** 三关都过。 */
  ready: boolean;
  /** 价格页上 Hobby 已经有购买按钮。 */
  onSale: boolean;
  checks: ApiSaleCheck[];
}

function getConfig(db: DB, key: string): string | null {
  const r = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
    { value: string | null } | undefined;
  return r?.value ?? null;
}
const setConfig = (db: DB, key: string, value: string) =>
  void db
    .prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)")
    .run(key, value);

/** 近 7 天(含今天)至少有 3 天调过接口的免费 key 有几把,和调过至少一次的有几把。 */
export function readFreeKeyUse(
  db: DB,
  nowSec: number,
): { claimed: number; used: number; steady: number } {
  const since = utcDay(nowSec - (API_SALE_RULES.windowDays - 1) * 86_400);
  const r = db
    .prepare(
      `SELECT COUNT(*) AS claimed,
              COALESCE(SUM(days >= 1), 0) AS used,
              COALESCE(SUM(days >= ?), 0) AS steady
         FROM (SELECT k.id, (SELECT COUNT(DISTINCT u.day) FROM api_usage_day u
                              WHERE u.key_id = k.id AND u.day >= ?) AS days
                 FROM api_keys k WHERE k.api_plan = 'free' AND k.revoked_at IS NULL)`,
    )
    .get(API_SALE_RULES.activeDays, since) as {
    claimed: number;
    used: number;
    steady: number;
  };
  return r;
}

export function readApiSaleReadiness(
  db: DB,
  nowSec: number,
  env: NodeJS.ProcessEnv = process.env,
): ApiSaleReadiness {
  const R = API_SALE_RULES;
  const since = Number(getConfig(db, SINCE_KEY));
  const open = getApiFreeKeysOpen(db);
  const days = open && since > 0 ? Math.floor((nowSec - since) / 86_400) : null;

  const live = readLatency(db, nowSec, R.windowDays).lines.filter(
    (l) => l.key !== "delayed" && l.n >= R.latencyMinN && l.totalP50 != null,
  );
  const slowest = live.reduce<number | null>(
    (m, l) => (m == null || l.totalP50! > m ? l.totalP50 : m),
    null,
  );
  const use = readFreeKeyUse(db, nowSec);

  const checks: ApiSaleCheck[] = [
    {
      id: "free",
      label: `免费 key 开满 ${R.freeDays} 天`,
      ok: days != null && days >= R.freeDays,
      text: !open
        ? "免费 key 现在关着"
        : days == null
          ? "还没开始计时（引擎跑起来后记下开始的时刻）"
          : `已开 ${days} 天`,
    },
    {
      id: "latency",
      label: `提醒的延迟中位数不超过 ${R.latencyP50Sec} 秒`,
      ok: slowest != null && slowest <= R.latencyP50Sec,
      text:
        slowest == null
          ? `近 ${R.windowDays} 天发出的实时提醒不到 ${R.latencyMinN} 条，判不了`
          : `近 ${R.windowDays} 天最慢的一类是 ${fmtLatency(slowest)}`,
    },
    {
      id: "usage",
      label: `至少 ${R.activeKeys} 把免费 key 一直在用`,
      ok: use.steady >= R.activeKeys,
      text: `领了 ${use.claimed} 把，近 ${R.windowDays} 天用过的 ${use.used} 把，其中 ${use.steady} 把用了 ${R.activeDays} 天以上`,
    },
  ];
  return {
    ready: checks.every((c) => c.ok),
    onSale: readDeveloperPricing(db, env).rows.some(
      (r) => r.id === "hobby" && r.action.kind === "buy",
    ),
    checks,
  };
}

export function apiSaleMessage(r: ApiSaleReadiness): string {
  return [
    "💳 <b>可以开卖 API 的 $29 档了</b>",
    ...r.checks.map((c) => `✓ ${c.label}：${c.text}`),
    "",
    "剩下的要你手动做，都在 /manage → 会员账单：",
    "1. 商品配置里加一个「API 套餐 · Hobby」商品，30 天，$29，上架",
    "2. 开一种付款方式（人工收款说明或 Stripe）",
    "上架以后价格页会自己出现购买按钮，领过免费 key 的人买了以后同一把 key 直接升级。",
  ].join("\n");
}

/**
 * 引擎每 5 分钟调一次:记免费 key 开着的起点;一天看一次三关,都过了、还没开卖、也没说过,就发一条。
 * 没有收运维消息的目标时不算说过,等有了再发。
 */
export async function maybeApiSale(
  db: DB,
  send: ((html: string) => Promise<void>) | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const since = getConfig(db, SINCE_KEY);
  if (!getApiFreeKeysOpen(db)) {
    if (since) db.prepare("DELETE FROM config WHERE key = ?").run(SINCE_KEY);
    return false;
  }
  if (!since) setConfig(db, SINCE_KEY, String(nowSec));
  if (!send || getConfig(db, TOLD_KEY)) return false;
  const day = utcDay(nowSec);
  if (getConfig(db, DAY_KEY) === day) return false;
  setConfig(db, DAY_KEY, day);
  const r = readApiSaleReadiness(db, nowSec, env);
  if (!r.ready || r.onSale) return false;
  await send(apiSaleMessage(r));
  setConfig(db, TOLD_KEY, String(nowSec));
  return true;
}
