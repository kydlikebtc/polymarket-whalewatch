import {
  ACCUM_OUTCOME_RULES,
  accumResolution,
  type AccumMetaGetter,
} from "../accumOutcomes";
import type { DB } from "../db";
import type { MarketMeta } from "../gamma";
import { settleWon } from "../outcomeStats";

// 全小单合单的结算结果（拆单聚合 P15，规格 S17）。全小单合单没有 alerts 行，战绩单独记在
// order_outcomes 里，不混进逐笔和合单两种口径的战绩。收单时还是全小单的根合单在收单那一刻记
// 一行（lib/orders/store.ts 的 closeOrderRow），这里补 resolved、resolution_price、won、checked_at：
// 结果回填循环每轮补一步（worker/embeddedEngine.ts 的 outcomeBackfillLoop，跟在拆单累计那一步
// 后面），不新开循环。
//
// 办法和拆单累计的结算一样（lib/accumOutcomes.ts）：读 gamma 的市场信息（本地缓存优先），市场
// 已关闭、没有 UMA 争议时，这个结果的 outcomePrices 就是结算价；输赢按合单的金额加权均价判，
// 买入、卖出各按各的方向（settleWon，和大额提醒同一个判法，平局是 NULL）。每轮最多查 maxMarkets
// 个市场，没结算的市场隔 recheckSec 再查，从没查过的先查。getMeta 抛错（上游一个市场都没取回来）
// 时这一轮什么都不写。
//
// 这一版上线之前收单的全小单根合单没有记下收单时的状态：第一次跑时按此刻的 small_only 补一次
// （ORDER_OUTCOMES_SEEDED_KEY 记下补过）。small_only 只会从 1 变 0，此刻还是 1 的收单时一定也是 1；
// 收单之后才进来锚点的（很少见）这次补不进来。

export const ORDER_OUTCOME_RULES = {
  maxMarkets: ACCUM_OUTCOME_RULES.maxMarkets,
  recheckSec: ACCUM_OUTCOME_RULES.recheckSec,
} as const;

/** 上线之前收单的全小单根合单补过没有（config 表，值是补的时刻）。 */
export const ORDER_OUTCOMES_SEEDED_KEY = "order_outcomes_seeded";

export interface OrderOutcomeDeps {
  /** 市场信息（真引擎传 accumMetaReader）。抛错时这一轮什么都不写。 */
  getMeta: AccumMetaGetter;
  nowSec?: number;
  maxMarkets?: number;
  recheckSec?: number;
}

export interface OrderOutcomeResult {
  /** 这一轮补进来的、上线之前收单的全小单根合单（只有第一次跑时有）。 */
  seeded: number;
  /** 这一轮查了几个市场。 */
  markets: number;
  /** 这一轮写上结算结果的合单。 */
  settled: number;
  /** 查完之后还没结算的。 */
  pending: number;
  /** 查完之后从没查过结算的。 */
  unchecked: number;
}

/** 上线之前收单的全小单根合单补一次；补过了什么都不做。返回补进来几张。 */
export function seedOrderOutcomes(db: DB, nowSec: number): number {
  const done = db
    .prepare("SELECT 1 FROM config WHERE key = ?")
    .get(ORDER_OUTCOMES_SEEDED_KEY);
  if (done) return 0;
  return db
    .transaction(() => {
      const n = db
        .prepare(
          `INSERT OR IGNORE INTO order_outcomes (order_id)
           SELECT id FROM orders
            WHERE role = 'root' AND small_only = 1 AND state = 'closed'`,
        )
        .run().changes;
      db.prepare("INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)").run(
        ORDER_OUTCOMES_SEEDED_KEY,
        String(nowSec),
      );
      return n;
    })
    .immediate();
}

function counts(db: DB): { pending: number; unchecked: number } {
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(resolved = 0), 0) AS pending,
              COALESCE(SUM(resolved = 0 AND checked_at IS NULL), 0) AS unchecked
         FROM order_outcomes`,
    )
    .get() as { pending: number; unchecked: number };
  return { pending: r.pending, unchecked: r.unchecked };
}

/**
 * 一轮：先补上线之前的（只一次），再挑这一轮要查的市场（没结算、从没查过或者上次查已经过了
 * recheckSec 的合单所在的市场，从没查过的先，其余按上次查的时刻从早到晚，最多 maxMarkets 个），
 * 读市场信息，已结算的写上结算价和输赢，其余（开着的、有争议的、没回来的）只记这次查的时刻。
 */
export async function runOrderOutcomeCycle(
  db: DB,
  deps: OrderOutcomeDeps,
): Promise<OrderOutcomeResult> {
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const maxMarkets = deps.maxMarkets ?? ORDER_OUTCOME_RULES.maxMarkets;
  const recheckSec = deps.recheckSec ?? ORDER_OUTCOME_RULES.recheckSec;
  const seeded = seedOrderOutcomes(db, nowSec);

  const cids = (
    db
      .prepare(
        `SELECT o.condition_id, MIN(COALESCE(x.checked_at, 0)) AS c, MIN(x.order_id) AS first_id
           FROM order_outcomes x JOIN orders o ON o.id = x.order_id
          WHERE x.resolved = 0 AND (x.checked_at IS NULL OR x.checked_at <= ?)
          GROUP BY o.condition_id
          ORDER BY c, first_id
          LIMIT ?`,
      )
      .all(nowSec - recheckSec, maxMarkets) as { condition_id: string }[]
  ).map((r) => r.condition_id);
  if (cids.length === 0) {
    return { seeded, markets: 0, settled: 0, ...counts(db) };
  }

  let metas: Record<string, MarketMeta>;
  try {
    metas = await deps.getMeta(cids);
  } catch (e) {
    console.warn("[orderOutcomes] meta lookup failed, retrying next cycle:", e);
    return { seeded, markets: 0, settled: 0, ...counts(db) };
  }
  const byCid = new Map<string, MarketMeta>();
  for (const [cid, meta] of Object.entries(metas)) {
    byCid.set(cid.toLowerCase(), meta);
  }

  const rows = db
    .prepare(
      `SELECT x.order_id, o.condition_id, o.outcome_index, o.side, o.vwap
         FROM order_outcomes x JOIN orders o ON o.id = x.order_id
        WHERE x.resolved = 0 AND o.condition_id IN (${cids.map(() => "?").join(", ")})`,
    )
    .all(...cids) as {
    order_id: number;
    condition_id: string;
    outcome_index: number | null;
    side: string;
    vwap: number | null;
  }[];
  const settle = db.prepare(
    `UPDATE order_outcomes SET resolved = 1, resolution_price = ?, won = ?, checked_at = ?
      WHERE order_id = ? AND resolved = 0`,
  );
  const touch = db.prepare(
    "UPDATE order_outcomes SET checked_at = ? WHERE order_id = ? AND resolved = 0",
  );
  let settled = 0;
  db.transaction(() => {
    for (const r of rows) {
      const rp =
        r.outcome_index == null
          ? null
          : accumResolution(
              byCid.get(r.condition_id.toLowerCase()),
              r.outcome_index,
            );
      if (rp == null) {
        touch.run(nowSec, r.order_id);
        continue;
      }
      const entry = r.vwap;
      const won =
        entry != null && Number.isFinite(entry) && entry > 0
          ? settleWon(r.side === "SELL" ? "SELL" : "BUY", entry, rp)
          : null;
      settled += settle.run(
        rp,
        won == null ? null : won ? 1 : 0,
        nowSec,
        r.order_id,
      ).changes;
    }
  })();
  return { seeded, markets: cids.length, settled, ...counts(db) };
}
