import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../db";
import { addressTopic, type ReceiptLog } from "../orderHash";
import {
  calibrate,
  HASH_CALIBRATION_RULES,
  loadHashCalibrationCard,
  loadHashSample,
  parseCalibrationRun,
  recordCalibration,
  type SampleOrder,
} from "./hashCalibration";

// 链上订单哈希校准（拆单聚合 S35，P33）的验收：夹具上一致、拆开、合并三种情形各一个，加一张认不出的；
// 样本只抽近 7 天收了单的合单和它们的吃单成交；结果写进表、卡片读出来的数对。
// 都是假地址、假交易哈希、假订单哈希。

const W = "0xfa4e000000000000000000000000000000003501";
const OTHER = "0xfa4e000000000000000000000000000000003502";
const EXCHANGE = "0xfa4e0000000000000000000000000000000ee001";
const SIG = `0x${"d5".repeat(32)}`;
const H = (n: number) => `0x${n.toString(16).padStart(2, "0").repeat(32)}`;
const TX = (n: number) => `0xfeed${String(n).padStart(60, "0")}`;

/** 一笔吃单交易的回执：W 自己的订单 hash（挂单方 W），加一条它吃掉别人挂单的（吃单方 W）。 */
const receipt = (...own: string[]): ReceiptLog[] => [
  ...own.map((h) => ({
    address: EXCHANGE,
    topics: [SIG, h, addressTopic(W), addressTopic(EXCHANGE)],
    data: "0x",
  })),
  {
    address: EXCHANGE,
    topics: [SIG, H(0x99), addressTopic(OTHER), addressTopic(W)],
    data: "0x",
  },
];

const order = (orderId: number, asset: string, txs: number[]): SampleOrder => ({
  orderId,
  wallet: W,
  asset,
  firstTs: 1_800_000_000 + orderId,
  fills: txs.map((n) => ({ tx: TX(n), ts: 1_800_000_000 + n, usd: 1_000 })),
});

describe("按订单哈希比合单", () => {
  it("一致、拆开、合并各一个；认不出的单独计；拆开只看同一钱包、同一代币", () => {
    const sample = [
      order(1, "tokA", [1, 2]), // 一致：两笔都是 H1
      order(2, "tokB", [3]), // 拆开：H2 也在合单 3 里
      order(3, "tokB", [4]),
      order(4, "tokC", [5, 6]), // 合并：H3 和 H4
      order(5, "tokD", [7, 8]), // 认不出：交易 8 读不到回执
      order(6, "tokE", [9]), // 和合单 1 同一个哈希，但不是同一代币：不算拆开
    ];
    const receipts = new Map<string, ReceiptLog[]>([
      [TX(1), receipt(H(1))],
      [TX(2), receipt(H(1))],
      [TX(3), receipt(H(2))],
      [TX(4), receipt(H(2))],
      [TX(5), receipt(H(3))],
      [TX(6), receipt(H(4))],
      [TX(7), receipt(H(5))],
      [TX(9), receipt(H(1))],
    ]);
    expect(calibrate(sample, receipts)).toEqual({
      orders: 6,
      consistent: 2,
      split: 2,
      merged: 1,
      unknown: 1,
      txs: 9,
      txErrors: 1,
    });
  });

  it("回执里只有它吃掉的别人的挂单、没有它自己的订单：认不出", () => {
    const logs = receipt();
    expect(
      calibrate([order(1, "tokA", [1])], new Map([[TX(1), logs]])),
    ).toMatchObject({ consistent: 0, unknown: 1, txErrors: 0 });
  });

  it("一张合单可以既拆开又合并，两类都计", () => {
    const r = calibrate(
      [order(1, "tokA", [1, 2]), order(2, "tokA", [3])],
      new Map([
        [TX(1), receipt(H(1))],
        [TX(2), receipt(H(2))],
        [TX(3), receipt(H(2))],
      ]),
    );
    expect(r).toMatchObject({ consistent: 0, split: 2, merged: 1 });
  });
});

function seed(db: DB, now: number) {
  const ins = db.prepare(
    `INSERT INTO orders (id, open_key, seq, role, wallet, asset, side, condition_id, first_ts, last_ts, state, fired_at, mode, rule_version)
     VALUES (?, ?, 0, 'root', ?, ?, 'BUY', '0xc0', ?, ?, ?, ?, 'shadow', 1)`,
  );
  const fill = db.prepare(
    `INSERT INTO order_fills (dedup_key, order_id, root_id, ts, usd, size, price, tx, taker)
     VALUES (?, ?, ?, ?, ?, 1, 0.5, ?, ?)`,
  );
  // 1：近 7 天、收了单、两笔吃单（一笔交易哈希是大写）加一笔挂单 —— 进样本，只带吃单。
  ins.run(
    1,
    "k1",
    W.toUpperCase().replace("0X", "0x"),
    "tokA",
    now - 3600,
    now - 3600,
    "closed",
    now - 3600,
  );
  fill.run(
    "d1",
    1,
    1,
    now - 3600,
    1_000,
    TX(1).toUpperCase().replace("0X", "0x"),
    1,
  );
  fill.run("d2", 1, 1, now - 3500, 2_000, TX(2), 1);
  fill.run("d3", 1, 1, now - 3400, 500, TX(3), 0);
  // 2：还开着；3：八天前；4：只有挂单；5：吃单没有交易哈希 —— 都不进。
  ins.run(2, "k2", W, "tokB", now - 60, now - 60, "open", now - 60);
  fill.run("d4", 2, 2, now - 60, 1_000, TX(4), 1);
  ins.run(
    3,
    "k3",
    W,
    "tokC",
    now - 8 * 86_400,
    now - 8 * 86_400,
    "closed",
    now - 8 * 86_400,
  );
  fill.run("d5", 3, 3, now - 8 * 86_400, 1_000, TX(5), 1);
  ins.run(4, "k4", W, "tokD", now - 7200, now - 7200, "closed", now - 7200);
  fill.run("d6", 4, 4, now - 7200, 1_000, TX(6), 0);
  ins.run(5, "k5", W, "tokE", now - 7200, now - 7200, "closed", now - 7200);
  fill.run("d7", 5, 5, now - 7200, 1_000, null, 1);
}

describe("样本、写回、卡片", () => {
  it("样本只抽近 7 天收了单、有带交易哈希的吃单的合单；钱包和交易哈希小写", () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    seed(db, now);
    expect(loadHashSample(db, now)).toEqual({
      since: now - 7 * 86_400,
      orders: [
        {
          orderId: 1,
          wallet: W,
          asset: "tokA",
          firstTs: now - 3600,
          fills: [
            { tx: TX(1), ts: now - 3600, usd: 1_000 },
            { tx: TX(2), ts: now - 3500, usd: 2_000 },
          ],
        },
      ],
    });
    db.close();
  });

  it("写回的结果卡片读得出来，新的在前；留够了的清掉；不对的结果拒收", () => {
    const db = openDb(":memory:");
    const now = 1_800_000_000;
    const run = {
      since: now - 7 * 86_400,
      orders: 6,
      consistent: 2,
      split: 2,
      merged: 1,
      unknown: 1,
      txs: 9,
      txErrors: 1,
    };
    recordCalibration(
      db,
      { ...run, runAt: now - 100 * 86_400 },
      now - 100 * 86_400,
    );
    recordCalibration(db, { ...run, runAt: now - 86_400 }, now - 86_400);
    recordCalibration(db, { ...run, runAt: now, consistent: 3 }, now);
    const card = loadHashCalibrationCard(db);
    expect(card.rules).toBe(HASH_CALIBRATION_RULES);
    expect(card.runs.map((r) => [r.runAt, r.consistent])).toEqual([
      [now, 3],
      [now - 86_400, 2],
    ]);
    expect(card.runs[0]).toEqual({ ...run, runAt: now, consistent: 3 });

    const ok = { ...run, runAt: now };
    expect(parseCalibrationRun(ok)).toEqual(ok);
    for (const bad of [
      null,
      "x",
      { ...ok, orders: 1.5 },
      { ...ok, split: -1 },
      { ...ok, txs: undefined },
      { ...ok, orders: 201 },
      { ...ok, consistent: 6 },
      { ...ok, merged: 7 },
      { ...ok, txErrors: 10 },
      { ...ok, since: now + 1 },
    ]) {
      expect(parseCalibrationRun(bad)).toBeNull();
    }
    db.close();
  });
});
