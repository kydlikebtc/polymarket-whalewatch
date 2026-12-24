import type { DB } from "./db";
import { shadowSql } from "./shadowStrategy";
import { gradeRows, type SignalRecord } from "./signalRecord";
import { AUTO_ACTOR, logSwitch } from "./switchLog";

// 策略退役（R7，2026-12-24）：结算满 200 笔、赢的次数仍不高于按买入价本来该赢的次数，就从推送里
// 撤下，只在后台继续记。
//
// - 看哪些：正在推送的档（影子档不推送，不看）。读数是纸面跟单的结算，和 /manage、推送消息里的战绩
//   同一批行（follow_positions），取近 30 天；近 30 天不满 200 笔就往前补到最近 200 笔，再不够就
//   不下结论。发得慢的档因此要攒久一点，但用的总是它最近的样子。
// - 撤下 = push_enabled 改成 0，记下 retired_at 和当时的读数。纸面仓照开、照结算，/record 和 /follow
//   上一直看得到，标「已退役」。
// - 撤下之前发出去的信号，结算消息照发：发过开仓就要认账（settleableSql、maySendStrategyEvent）。
// - 运营者在管理页重新打开推送，退役标记清掉，从那一刻重新攒 200 笔才会再判，不会第二天又被撤。
// - 一天判一次。「不高于预期」不等于证明没用，只是没有理由继续打扰人。

export const RETIRE_RULES = {
  minSettled: 200,
  windowDays: 30,
  /** 撤下之后这么多天内，公开接口还带着它（让最后几条信号结算）。 */
  feedGraceDays: 14,
  /** 「目前领先」：至少这么多笔结算，而且要赢过预期。 */
  leaderMinSettled: 100,
} as const;

export const RETIRE_DAY_KEY = "strategy_retire_day";

const DAY_SEC = 86_400;

export interface RetireReading {
  record: SignalRecord;
  /** 最早一笔的开仓时刻；没有结算是 null。 */
  since: number | null;
}

/** 一档的退役读数：近 30 天，不满 200 笔往前补到最近 200 笔；since 之前的不看。 */
export function retireReading(
  db: DB,
  strategyId: number,
  nowSec: number,
  sinceSec = 0,
): RetireReading {
  const rows = db
    .prepare(
      `SELECT entry_price AS price, realized_pnl AS pnl, entry_ts AS ts
         FROM follow_positions
        WHERE strategy_id = ? AND status = 'settled' AND entry_ts >= ?
          AND realized_pnl IS NOT NULL AND realized_pnl != 0
          AND entry_price IS NOT NULL
        ORDER BY entry_ts DESC, id DESC`,
    )
    .all(strategyId, sinceSec) as { price: number; pnl: number; ts: number }[];
  const from = nowSec - RETIRE_RULES.windowDays * DAY_SEC;
  const used = rows.filter(
    (r, i) => i < RETIRE_RULES.minSettled || r.ts >= from,
  );
  return {
    record: gradeRows(
      used.map((r) => ({
        won: r.pnl > 0 ? 1 : 0,
        price: r.price,
        side: "BUY",
      })),
    ),
    since: used.length > 0 ? used[used.length - 1].ts : null,
  };
}

/** 该不该撤：满 200 笔，赢的不多于按买入价该赢的。 */
export const shouldRetire = (r: SignalRecord): boolean =>
  r.settled >= RETIRE_RULES.minSettled && r.wins <= r.implied;

export interface RetiredStrategy {
  id: number;
  name: string;
  record: SignalRecord;
}

/** 把一档从推送里撤下：关推送、记时刻和读数、记进开关记录。 */
export function retireStrategy(
  db: DB,
  s: RetiredStrategy,
  nowSec: number,
): boolean {
  const n = db
    .prepare(
      `UPDATE follow_strategies
          SET push_enabled = 0, retired_at = ?, retired_reading = ?
        WHERE id = ? AND push_enabled = 1`,
    )
    .run(nowSec, JSON.stringify(s.record), s.id).changes;
  if (n === 0) return false;
  logSwitch(db, `strategy_push:${s.id}`, "推送中", "已退役", AUTO_ACTOR, nowSec);
  return true;
}

/** 判一遍正在推送的档，该撤的撤下。 */
export function runRetirePass(db: DB, nowSec: number): RetiredStrategy[] {
  const rows = db
    .prepare(
      `SELECT id, name, push_resumed_at AS resumed FROM follow_strategies st
        WHERE push_enabled = 1 AND ${shadowSql("st")} = 0 ORDER BY id`,
    )
    .all() as { id: number; name: string; resumed: number | null }[];
  const out: RetiredStrategy[] = [];
  for (const r of rows) {
    const { record } = retireReading(db, r.id, nowSec, r.resumed ?? 0);
    if (!shouldRetire(record)) continue;
    const s = { id: r.id, name: r.name, record };
    if (retireStrategy(db, s, nowSec)) out.push(s);
  }
  return out;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function renderRetireMessage(rows: readonly RetiredStrategy[]): string {
  return [
    "📴 <b>策略退役</b>：结算满 200 笔、赢的次数没有超过买入价对应的预期，已从推送里撤下，后台继续记。",
    ...rows.map(
      (r) =>
        `· ${esc(r.name)}：${r.record.settled} 笔赢 ${r.record.wins}，预期 ${r.record.implied.toFixed(1)}`,
    ),
    "想继续推，去管理页「对外产出 → 策略信号」重新打开，会从那一刻重新攒 200 笔再判。",
  ].join("\n");
}

/** 引擎每轮调用：一天判一次（先记日期再判），有退役的发一条运维消息。 */
export async function maybeRetireStrategies(
  db: DB,
  send: ((html: string) => Promise<void>) | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<RetiredStrategy[] | null> {
  const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
  const last = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(RETIRE_DAY_KEY) as { value: string | null } | undefined;
  if (last?.value === day) return null;
  db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
    RETIRE_DAY_KEY,
    day,
  );
  const out = runRetirePass(db, nowSec);
  if (out.length > 0 && send) await send(renderRetireMessage(out));
  return out;
}

/** 「目前领先」：推送中的档里，结算满 100 笔、赢过预期、超出最多（按标准差）的一个。 */
export function pickLeader(
  rows: readonly { id: number; retired: boolean; record: SignalRecord }[],
): number | null {
  let best: { id: number; z: number } | null = null;
  for (const r of rows) {
    const { settled, excess, sd } = r.record;
    if (r.retired || settled < RETIRE_RULES.leaderMinSettled) continue;
    if (!(excess > 0) || !(sd > 0)) continue;
    const z = excess / sd;
    if (!best || z > best.z) best = { id: r.id, z };
  }
  return best?.id ?? null;
}
