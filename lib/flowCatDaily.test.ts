import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  FLOW_BUCKET,
  FLOW_MARKET_OTHER,
  FLOW_MARKET_SHORT,
} from "./flowBuckets";
import {
  FLOW_CAT_DAYS,
  FLOW_CAT_LAYERS,
  readFlowCatDaily,
} from "./flowCatDaily";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";

// 2026-11-13 09:00 UTC 是最近一个读全了的整点小时的结束时刻:最后一天(11-13)读了 9 个小时。
const END = Date.UTC(2026, 10, 13, 9, 0, 0) / 1000;
const D13 = Date.UTC(2026, 10, 13) / 1000;
const D12 = D13 - DAY_SEC;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");

function hour(db: DB, ts: number, whole = true): void {
  db.prepare(
    `INSERT INTO series_flow_hour (ts, through, fills, usd, updated_at)
     VALUES (?, ?, 1, 1, ?)`,
  ).run(ts, whole ? ts + HOUR_SEC : ts + 1800, ts + HOUR_SEC);
}

function market(db: DB, id: number, eventSlug: string, cat?: string): void {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, event_slug, first_seen, updated_at)
     VALUES (?, ?, ?, 0, 0)`,
  ).run(id, cid(id), eventSlug);
  if (cat !== undefined) {
    db.prepare(
      `INSERT OR REPLACE INTO event_category (event_slug, category, subcategory, fetched_at)
       VALUES (?, ?, '', 0)`,
    ).run(eventSlug, cat);
  }
}

/** 市场 id 在 ts 那一小时某一档:第一个结果买 b0、卖 s0,第二个结果买 b1、卖 s1。 */
function flow(
  db: DB,
  ts: number,
  id: number,
  bucket: number,
  [b0, s0, b1, s1]: [number, number, number, number],
): void {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
  ).run(ts, id, bucket, b0, s0, b1, s1);
}

describe("readFlowCatDaily", () => {
  it("没有读全的小时答 null", () => {
    const db = openDb(":memory:");
    expect(readFlowCatDaily(db, null, 2000)).toBeNull();
    expect(readFlowCatDaily(db, END, 2000)).toBeNull();
  });

  it("按 UTC 日、事件品类加净流;前 4 个品类各一层,其余、没品类、字典外和短周期都进「其他」", () => {
    const db = openDb(":memory:");
    for (let h = 0; h < 24; h++) hour(db, D12 + h * HOUR_SEC);
    for (let h = 0; h < 9; h++) hour(db, D13 + h * HOUR_SEC);
    const cats = ["Sports", "Politics", "Crypto", "Tech", "Culture"];
    cats.forEach((c, i) => market(db, i + 1, `e${i + 1}`, c));
    market(db, 9, "e9"); // 事件没有品类
    // 成交规模:Sports > Politics > Crypto > Tech > Culture。
    const size = [500_000, 400_000, 300_000, 200_000, 100_000];
    size.forEach((s, i) => {
      flow(db, D12 + 3 * HOUR_SEC, i + 1, FLOW_BUCKET.mid, [s, s / 2, 0, 0]);
    });
    // 11-13:Sports 净卖出(第二个结果的卖出也算卖出),Culture 和没品类的进「其他」。
    flow(db, D13 + HOUR_SEC, 1, FLOW_BUCKET.small, [10_000, 0, 0, 30_000]);
    flow(db, D13 + HOUR_SEC, 5, FLOW_BUCKET.small, [5_000, 0, 0, 0]);
    flow(db, D13 + HOUR_SEC, 9, FLOW_BUCKET.large, [7_000, 0, 0, 0]);
    flow(
      db,
      D13 + HOUR_SEC,
      FLOW_MARKET_OTHER,
      FLOW_BUCKET.small,
      [3_000, 0, 0, 0],
    );
    flow(
      db,
      D13 + HOUR_SEC,
      FLOW_MARKET_SHORT,
      FLOW_BUCKET.small,
      [0, 1_000, 0, 0],
    );
    // 聪明钱、新钱包两层不算(它们叠在金额档上面)。
    flow(db, D13 + HOUR_SEC, 1, FLOW_BUCKET.smart, [99_999, 0, 0, 0]);
    flow(db, D13 + HOUR_SEC, 1, FLOW_BUCKET.fresh, [99_999, 0, 0, 0]);

    const r = readFlowCatDaily(db, END, 2000);
    expect(r).not.toBeNull();
    if (!r) return;
    // 本站从 11-12 起记录:不列更早的日子。
    expect(r.t0).toBe(D12);
    expect(r.hours).toEqual([24, 9]);
    expect(r.keys).toHaveLength(FLOW_CAT_LAYERS + 1);
    expect(r.keys).toEqual(["Sports", "Politics", "Crypto", "Tech", null]);
    expect(r.net[0]).toEqual([250_000, -20_000]);
    expect(r.net[1]).toEqual([200_000, 0]);
    // 其他:11-12 的 Culture 50,000;11-13 的 Culture 5,000 + 没品类 7,000 + 字典外 3,000 − 短周期 1,000。
    expect(r.net[4]).toEqual([50_000, 14_000]);
    expect(r.gross[0]).toBe(750_000 + 40_000);
    expect(r.end).toBe(END);
  });

  it("最小金额只算那一档起;没读全的小时不加;一个读全的小时都没有的那天是 null", () => {
    const db = openDb(":memory:");
    market(db, 1, "e1", "Sports");
    const d10 = D13 - 3 * DAY_SEC;
    hour(db, d10); // 11-10 有一个读全的小时
    hour(db, D12 + HOUR_SEC, false); // 11-12 只有一个没读全的小时
    hour(db, D13);
    hour(db, D13 + HOUR_SEC, false);
    flow(db, d10, 1, FLOW_BUCKET.small, [8_000, 0, 0, 0]);
    flow(db, d10, 1, FLOW_BUCKET.mid, [20_000, 0, 0, 0]);
    flow(db, D12 + HOUR_SEC, 1, FLOW_BUCKET.mid, [50_000, 0, 0, 0]);
    flow(db, D13, 1, FLOW_BUCKET.large, [0, 60_000, 0, 0]);
    flow(db, D13 + HOUR_SEC, 1, FLOW_BUCKET.large, [0, 70_000, 0, 0]);

    const r = readFlowCatDaily(db, END, 10_000);
    expect(r).not.toBeNull();
    if (!r) return;
    expect(r.t0).toBe(d10);
    expect(r.hours).toEqual([1, 0, 0, 1]);
    expect(r.keys).toEqual(["Sports", null]);
    expect(r.net[0]).toEqual([20_000, null, null, -60_000]);
    expect(r.net[1]).toEqual([0, null, null, 0]);
  });

  it(`最多往回 ${FLOW_CAT_DAYS} 个 UTC 日`, () => {
    const db = openDb(":memory:");
    hour(db, D13 - 40 * DAY_SEC);
    hour(db, D13);
    const r = readFlowCatDaily(db, END, 2000);
    expect(r?.t0).toBe(D13 - (FLOW_CAT_DAYS - 1) * DAY_SEC);
    expect(r?.hours).toHaveLength(FLOW_CAT_DAYS);
    expect(r?.hours[0]).toBe(0);
    expect(r?.hours[FLOW_CAT_DAYS - 1]).toBe(1);
  });
});
