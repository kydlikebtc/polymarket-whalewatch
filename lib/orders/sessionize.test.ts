import { describe, expect, it } from "vitest";
import { DEC03_ALERTABLE, DEC03_FEED, fakeWallet } from "./fixtures/dec03";
import { orderKey, sessionize, type SessionFill } from "./sessionize";

// 合单的归并规则（拆单聚合 P4）。用例表里的成交都是同一个钱包，ts 是相对首笔的秒数；
// 期望值是切出来的每张合单里成交的序号（按输入顺序编号）。

const W = fakeWallet(1);
interface F extends SessionFill {
  n: number;
}
const fill = (n: number, ts: number, over: Partial<SessionFill> = {}): F => ({
  n,
  wallet: W,
  asset: "tokA",
  side: "BUY",
  ts,
  ...over,
});
const OPTS = { gapSec: 120, maxSpanSec: 600 };
const ids = (fills: readonly F[], opts = OPTS) =>
  sessionize(fills, opts).map((s) => s.fills.map((f) => f.n));

describe("sessionize：归并规则", () => {
  it.each<[string, F[], number[][]]>([
    ["单笔成一张", [fill(1, 0)], [[1]]],
    [
      "同一秒的成交在同一张里",
      [fill(1, 0), fill(2, 0), fill(3, 0)],
      [[1, 2, 3]],
    ],
    ["刚好等于间隔：并进同一张", [fill(1, 0), fill(2, 120)], [[1, 2]]],
    ["超过间隔一秒：开下一张", [fill(1, 0), fill(2, 121)], [[1], [2]]],
    [
      "间隔看的是和上一笔，不是和首笔",
      [fill(1, 0), fill(2, 100), fill(3, 200), fill(4, 300)],
      [[1, 2, 3, 4]],
    ],
    [
      "离首笔刚好等于最长时长：还在同一张",
      [
        fill(1, 0),
        fill(2, 120),
        fill(3, 240),
        fill(4, 360),
        fill(5, 480),
        fill(6, 600),
      ],
      [[1, 2, 3, 4, 5, 6]],
    ],
    [
      "超过最长时长：开下一张，下一张从这一笔重新算",
      [
        fill(1, 0),
        fill(2, 120),
        fill(3, 240),
        fill(4, 360),
        fill(5, 480),
        fill(6, 601),
        fill(7, 700),
      ],
      [
        [1, 2, 3, 4, 5],
        [6, 7],
      ],
    ],
    [
      "超过最长时长之后同一秒的成交跟着新的一张",
      [
        fill(1, 0),
        fill(2, 120),
        fill(3, 240),
        fill(4, 360),
        fill(5, 480),
        fill(6, 601),
        fill(7, 601),
      ],
      [
        [1, 2, 3, 4, 5],
        [6, 7],
      ],
    ],
    [
      "不同方向各成一张",
      [fill(1, 0), fill(2, 10, { side: "SELL" }), fill(3, 20)],
      [[1, 3], [2]],
    ],
    [
      "不同代币各成一张（同一场比赛的两个盘口也不合并）",
      [fill(1, 0), fill(2, 0, { asset: "tokB" }), fill(3, 20)],
      [[1, 3], [2]],
    ],
    [
      "不同钱包各成一张",
      [fill(1, 0), fill(2, 5, { wallet: fakeWallet(2) })],
      [[1], [2]],
    ],
    [
      "钱包地址大小写不论",
      [fill(1, 0, { wallet: W.toUpperCase().replace("0X", "0x") }), fill(2, 5)],
      [[1, 2]],
    ],
    [
      "乱序输入：先按成交时间排好再切",
      [fill(3, 300), fill(1, 0), fill(4, 301), fill(2, 60)],
      [
        [1, 2],
        [3, 4],
      ],
    ],
    [
      "乱序输入里同一秒的成交保持输入里的先后",
      [fill(2, 50), fill(1, 0), fill(3, 50)],
      [[1, 2, 3]],
    ],
    [
      "成交时间不是有限数的不进任何一张",
      [fill(1, 0), fill(2, Number.NaN)],
      [[1]],
    ],
    ["空输入没有合单", [], []],
  ])("%s", (_label, fills, want) => {
    expect(ids(fills)).toEqual(want);
  });

  it("间隔为 0 时同一秒的成交仍在同一张里，差一秒就分开", () => {
    const opts = { gapSec: 0, maxSpanSec: 600 };
    expect(ids([fill(1, 0), fill(2, 0), fill(3, 1)], opts)).toEqual([
      [1, 2],
      [3],
    ]);
  });

  it("每张合单带着归并键、首笔和末笔时间；输出按首笔时间排，同一秒开张的按键排", () => {
    const out = sessionize(
      [
        fill(1, 30, { asset: "tokB" }),
        fill(2, 0),
        fill(3, 30, { asset: "tokA", side: "SELL" }),
        fill(4, 50),
      ],
      OPTS,
    );
    expect(out.map((s) => [s.key, s.firstTs, s.lastTs])).toEqual([
      [`${W}:tokA:BUY`, 0, 50],
      [`${W}:tokA:SELL`, 30, 30],
      [`${W}:tokB:BUY`, 30, 30],
    ]);
  });

  it("归并键是小写的钱包、代币、方向", () => {
    expect(orderKey({ wallet: "0xAbC", asset: "123", side: "SELL" })).toBe(
      "0xabc:123:SELL",
    );
  });
});

describe("12 月 3 日的样本（夹具）", () => {
  const asFills = (rows: typeof DEC03_FEED) =>
    rows.map((t) => ({
      wallet: t.proxyWallet,
      asset: t.asset,
      side: t.side,
      ts: t.timestamp,
    }));

  it("夹具：48 笔，22 个假钱包，35 笔可提醒；地址都是假的", () => {
    expect(DEC03_FEED).toHaveLength(48);
    expect(DEC03_ALERTABLE).toHaveLength(35);
    const wallets = new Set(DEC03_FEED.map((t) => t.proxyWallet));
    expect(wallets.size).toBe(22);
    for (const w of wallets) expect(w).toMatch(/^0xfa4e0{30}\d{6}$/);
    for (const t of DEC03_FEED) {
      expect(t.transactionHash).toMatch(/^0xfa4e[0-9]{60}$/);
      expect(t.size * t.price).toBeGreaterThanOrEqual(10_000);
    }
    const ts = DEC03_FEED.map((t) => t.timestamp);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    expect((ts[ts.length - 1] - ts[0]) / 60).toBeCloseTo(85.15, 2);
  });

  it.each([
    [30, 28],
    [60, 25],
    [120, 25],
    [300, 25],
  ])("35 笔可提醒成交在 %i 秒间隔下切成 %i 张", (gapSec, orders) => {
    expect(
      sessionize(asFills(DEC03_ALERTABLE), { gapSec, maxSpanSec: 600 }),
    ).toHaveLength(orders);
  });

  it("120 秒间隔下的四张多笔合单：4 笔 42 秒、5 笔 101 秒、3 笔 63 秒、2 笔同一秒", () => {
    const multi = sessionize(asFills(DEC03_ALERTABLE), OPTS)
      .filter((s) => s.fills.length > 1)
      .map((s) => [s.fills.length, s.lastTs - s.firstTs]);
    expect(multi).toEqual([
      [3, 63],
      [2, 0],
      [5, 101],
      [4, 42],
    ]);
  });
});
