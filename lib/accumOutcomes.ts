import type { DB } from "./db";
import { fetchMarketMeta, getMarketMeta, type MarketMeta } from "./gamma";
import { settleWon } from "./outcomeStats";

// 拆单累计提醒的结算结果(拆单聚合 P7,规格 S9,2026-12-03)。accum_alerts 的 resolved、
// resolution_price、won、checked_at 四列由结果回填循环每轮补一步(worker/embeddedEngine.ts 的
// outcomeBackfillLoop),不新开循环。办法和大额提醒的结算一样(lib/alertOutcomes.ts):读 gamma
// 的市场信息(getMarketMeta,本地缓存:已结算的永久缓存,开着的 1 小时),市场已关闭、没有 UMA
// 争议时,这个结果的 outcomePrices 就是结算价;输赢按钱包的买入均价判(settleWon,和大额提醒
// 同一个判法,平局是 NULL)。
//
// 每轮有请求预算:最多查 maxMarkets 个市场。没缓存的市场 20 个一次查询,先查开着的,没回来的
// 再按已关闭查一遍,所以一轮最多 2 × maxMarkets / 20 次查询;每次查询走共用的 gamma 客户端,出错
// 时重试、再走旧路由,最坏 8 个请求(一轮最坏 160 个)。缓存里已结算的、一小时内查过的开着的
// 市场不花请求。没结算的市场隔 recheckSec 再查;从没查过的先查,其余按上次查的时刻从早到晚轮,
// 积压多的时候每个市场都轮得到。上线以来的行都补(部署后几轮补齐),不只是加列之后的。
//
// 上游出错:getMarketMeta 不抛,出错的那一批只是「没回来」,和 gamma 不认识的市场分不出来。
// 真引擎用 accumMetaReader:这一轮向上游要了市场却一个都没取回来,就当成上游出错抛出去,这一轮
// 什么都不写,下一轮再来;取回来一部分时,没回来的市场按开着的记下查的时刻,一小时后再查。
//
// 只写这四列,不动拆单累计的规则、推送和任何已发布的数字。嵌入式引擎和独立 worker 同时跑时写的
// 是同一个结算结果,已结算的行不再改,重复无害。

export const ACCUM_OUTCOME_RULES = {
  /** 一轮最多查几个市场(请求预算)。 */
  maxMarkets: 200,
  /** 没结算的市场隔多久再查(和 gamma 缓存里开着的市场的有效期一样长)。 */
  recheckSec: 3_600,
} as const;

export type AccumMetaGetter = (
  conditionIds: string[],
) => Promise<Record<string, MarketMeta>>;

export interface AccumOutcomeDeps {
  /**
   * 市场信息(真引擎传 accumMetaReader,本地缓存优先)。抛错时这一轮什么都不写;没回来的
   * 市场按开着的记下查的时刻。
   */
  getMeta: AccumMetaGetter;
  nowSec?: number;
  maxMarkets?: number;
  recheckSec?: number;
}

export interface AccumOutcomeResult {
  /** 这一轮查了几个市场。 */
  markets: number;
  /** 这一轮写上结算结果的行。 */
  settled: number;
  /** 查完之后全表还没结算的行。 */
  pending: number;
  /** 查完之后全表从没查过结算的行(部署后的积压,几轮补齐)。 */
  unchecked: number;
}

/**
 * 真引擎用的 getMeta:getMarketMeta(本地缓存优先),但这一轮向上游要了市场、却一个都没取回来
 * 时抛错。getMarketMeta 把上游出错降级成「缺这个市场」(keyset 和旧路由都失败的那一批跳过;
 * 整个取的过程出错就只给缓存里的),不抛;不在这里认出来的话,上游挂掉的那一轮会把要查的市场
 * 都记成查过,一小时后才再查,概况里的「没查过」也会归零。取回来一部分时照常返回:没回来的是
 * 出错的那一批或者 gamma 不认识的市场,按开着的记下查的时刻,不会每轮都占名额。全在缓存里的
 * 不问上游,照常返回。
 */
export function accumMetaReader(
  db: DB,
  fetcher: typeof fetchMarketMeta = fetchMarketMeta,
): AccumMetaGetter {
  return async (conditionIds) => {
    let asked = 0;
    let got = 0;
    const metas = await getMarketMeta(db, conditionIds, {
      fetcher: async (ids) => {
        asked += ids.length;
        const fetched = await fetcher(ids);
        got += Object.keys(fetched).length;
        return fetched;
      },
    });
    if (asked > 0 && got === 0) {
      throw new Error(
        `gamma returned none of the ${asked} market(s) asked for (upstream down?)`,
      );
    }
    return metas;
  };
}

/** 这个市场这个结果的结算价;没结算、有争议、没有这个结果的价是 null。 */
export function accumResolution(
  meta: MarketMeta | undefined,
  outcomeIndex: number,
): number | null {
  // UMA 争议中的市场结算价还可能被推翻,和大额提醒一样先不结(严格 === true,未知照常结)。
  if (!meta?.closed || meta.umaDisputed === true) return null;
  const rp = meta.outcomePrices[outcomeIndex];
  return typeof rp === "number" && Number.isFinite(rp) ? rp : null;
}

function counts(db: DB): { pending: number; unchecked: number } {
  const r = db
    .prepare(
      `SELECT COALESCE(SUM(resolved = 0), 0) AS pending,
              COALESCE(SUM(checked_at IS NULL), 0) AS unchecked
         FROM accum_alerts`,
    )
    .get() as { pending: number; unchecked: number };
  return { pending: r.pending, unchecked: r.unchecked };
}

/**
 * 一轮:挑这一轮要查的市场(没结算、从没查过或者上次查已经过了 recheckSec 的行所在的市场,
 * 从没查过的先,其余按上次查的时刻从早到晚,最多 maxMarkets 个),读市场信息,已结算的行写上
 * 结算价和输赢,其余(开着的、有争议的、没回来的)只记这次查的时刻。getMeta 抛错时什么都不写,
 * 下一轮再来。
 */
export async function runAccumOutcomeCycle(
  db: DB,
  deps: AccumOutcomeDeps,
): Promise<AccumOutcomeResult> {
  const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
  const maxMarkets = deps.maxMarkets ?? ACCUM_OUTCOME_RULES.maxMarkets;
  const recheckSec = deps.recheckSec ?? ACCUM_OUTCOME_RULES.recheckSec;

  const cids = (
    db
      .prepare(
        `SELECT condition_id, MIN(COALESCE(checked_at, 0)) AS c, MIN(id) AS first_id
           FROM accum_alerts
          WHERE resolved = 0 AND (checked_at IS NULL OR checked_at <= ?)
          GROUP BY condition_id
          ORDER BY c, first_id
          LIMIT ?`,
      )
      .all(nowSec - recheckSec, maxMarkets) as { condition_id: string }[]
  ).map((r) => r.condition_id);
  if (cids.length === 0) return { markets: 0, settled: 0, ...counts(db) };

  let metas: Record<string, MarketMeta>;
  try {
    metas = await deps.getMeta(cids);
  } catch (e) {
    console.warn("[accumOutcomes] meta lookup failed, retrying next cycle:", e);
    return { markets: 0, settled: 0, ...counts(db) };
  }
  // accum_alerts 存的是小写的 conditionId;上游回来的键按小写对上。
  const byCid = new Map<string, MarketMeta>();
  for (const [cid, meta] of Object.entries(metas)) {
    byCid.set(cid.toLowerCase(), meta);
  }

  const rows = db
    .prepare(
      `SELECT id, condition_id, outcome_index, avg_buy_price
         FROM accum_alerts
        WHERE resolved = 0 AND condition_id IN (${cids.map(() => "?").join(", ")})`,
    )
    .all(...cids) as {
    id: number;
    condition_id: string;
    outcome_index: number;
    avg_buy_price: number;
  }[];
  const settle = db.prepare(
    `UPDATE accum_alerts SET resolved = 1, resolution_price = ?, won = ?, checked_at = ?
      WHERE id = ? AND resolved = 0`,
  );
  const touch = db.prepare(
    "UPDATE accum_alerts SET checked_at = ? WHERE id = ? AND resolved = 0",
  );
  let settled = 0;
  db.transaction(() => {
    for (const r of rows) {
      const rp = accumResolution(
        byCid.get(r.condition_id.toLowerCase()),
        r.outcome_index,
      );
      if (rp == null) {
        touch.run(nowSec, r.id);
        continue;
      }
      const won = settleWon("BUY", r.avg_buy_price, rp);
      settled += settle.run(
        rp,
        won == null ? null : won ? 1 : 0,
        nowSec,
        r.id,
      ).changes;
    }
  })();
  return { markets: cids.length, settled, ...counts(db) };
}
