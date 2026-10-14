import { describe, expect, it } from "vitest";
import { applyLastTrade, fromSnapshot } from "./bookState";
import { createPathBuilder, toMills } from "./path";

const T0 = 1_800_000_000;

/** 只有买盘的快照:[价格, 份额] 字符串对,与上游格式一致。 */
const bidsOnly = (bids: [string, string][]) =>
  fromSnapshot({ bids: bids.map(([price, size]) => ({ price, size })), asks: [] });

describe("path builder", () => {
  it("每秒一格,同一秒后到的覆盖先到的,价格存 0.001 单位整数,缺数据为 null", () => {
    const b = createPathBuilder(T0, 300);
    b.push("up", fromSnapshot({ bids: [{ price: "0.505", size: "10" }], asks: [{ price: "0.51", size: "10" }] }), T0 * 1000 + 100);
    b.push("up", fromSnapshot({ bids: [{ price: "0.5", size: "10" }], asks: [{ price: "0.51", size: "10" }] }), T0 * 1000 + 900);
    const p = b.build();
    expect(p.v).toBe(1);
    expect(p.n).toBe(300);
    expect(p.up.bb[0]).toBe(500);
    expect(p.up.ba[0]).toBe(510);
    expect(p.up.lt[0]).toBeNull();
    expect(p.up.bb[1]).toBeNull();
    expect(p.down.bb.every((v) => v === null)).toBe(true);
    expect(b.msgCount()).toBe(2);
  });

  it("窗口外的秒被忽略;阶梯只在买一 ≤ 0.30 时记录、每边每秒最多一条、最多 5 档", () => {
    const b = createPathBuilder(T0, 300);
    b.push("down", fromSnapshot({ bids: [{ price: "0.5", size: "1" }], asks: [] }), (T0 - 1) * 1000);
    b.push("down", fromSnapshot({ bids: [{ price: "0.5", size: "1" }], asks: [] }), (T0 + 300) * 1000);
    const deep = fromSnapshot({
      bids: ["0.01", "0.02", "0.03", "0.04", "0.05", "0.06", "0.3"].map((price) => ({ price, size: "100" })),
      asks: [],
    });
    b.push("down", deep, (T0 + 280) * 1000 + 10);
    b.push("down", deep, (T0 + 280) * 1000 + 500);
    b.push("down", fromSnapshot({ bids: [{ price: "0.31", size: "9" }], asks: [] }), (T0 + 281) * 1000);
    const p = b.build();
    expect(p.ladders).toHaveLength(1);
    expect(p.ladders[0]).toEqual({
      t: T0 + 280,
      side: "down",
      bids: [[300, 100], [60, 100], [50, 100], [40, 100], [30, 100]],
    });
    expect(p.down.bb[281]).toBe(310);
  });

  it("toMills 四舍五入到 0.001", () => {
    expect(toMills(0.9995)).toBe(1000);
    expect(toMills(0.1)).toBe(100);
    expect(toMills(null)).toBeNull();
  });

  it("窗口两端:只收 [T0, T0+n) 内的秒(按秒向下取整);窗外的合格盘口不写格、不记阶梯,三条数组恒为 n 长", () => {
    const b = createPathBuilder(T0, 300);
    const q = bidsOnly([["0.2", "10"]]);
    b.push("up", q, T0 * 1000 - 1);
    b.push("up", q, T0 * 1000);
    b.push("up", q, (T0 + 299) * 1000 + 999);
    b.push("up", q, (T0 + 300) * 1000);
    const p = b.build();
    expect(p.ladders.map((l) => l.t)).toEqual([T0, T0 + 299]);
    expect(p.up.bb).toHaveLength(300);
    expect(p.up.ba).toHaveLength(300);
    expect(p.up.lt).toHaveLength(300);
    expect(p.up.bb[0]).toBe(200);
    expect(p.up.bb[299]).toBe(200);
  });

  it("阶梯取同边同秒第一条合格观测:后到的另一份合格盘口(买一 0.1)不覆盖先到的(买一 0.2)", () => {
    const b = createPathBuilder(T0, 300);
    b.push("down", bidsOnly([["0.2", "5"], ["0.15", "6"]]), (T0 + 10) * 1000 + 100);
    b.push("down", bidsOnly([["0.1", "7"]]), (T0 + 10) * 1000 + 900);
    expect(b.build().ladders).toEqual([{ t: T0 + 10, side: "down", bids: [[200, 5], [150, 6]] }]);
  });

  it("阶梯按边分别去重:同一秒 up、down 各一份合格盘口 → 两条,side 分别为 up / down", () => {
    const b = createPathBuilder(T0, 300);
    b.push("up", bidsOnly([["0.3", "1"]]), (T0 + 20) * 1000 + 100);
    b.push("down", bidsOnly([["0.2", "2"]]), (T0 + 20) * 1000 + 200);
    expect(b.build().ladders).toEqual([
      { t: T0 + 20, side: "up", bids: [[300, 1]] },
      { t: T0 + 20, side: "down", bids: [[200, 2]] },
    ]);
  });

  it("阶梯取第一条「合格」观测而非第一条观测:同秒先买一 0.35(不合格)后 0.25 → 记 0.25 那条", () => {
    const b = createPathBuilder(T0, 300);
    b.push("down", bidsOnly([["0.35", "3"]]), (T0 + 30) * 1000 + 100);
    b.push("down", bidsOnly([["0.25", "4"], ["0.2", "5"]]), (T0 + 30) * 1000 + 200);
    expect(b.build().ladders).toEqual([{ t: T0 + 30, side: "down", bids: [[250, 4], [200, 5]] }]);
  });

  it("t0 等于 windowStart", () => {
    expect(createPathBuilder(T0, 300).build().t0).toBe(T0);
  });

  it("msgCount 计每一次 push,窗口外的也算(2 条窗内 + 2 条窗外 = 4)", () => {
    const b = createPathBuilder(T0, 300);
    const q = bidsOnly([["0.5", "1"]]);
    b.push("up", q, T0 * 1000 - 1);
    b.push("up", q, T0 * 1000);
    b.push("down", q, (T0 + 299) * 1000);
    b.push("down", q, (T0 + 300) * 1000);
    expect(b.msgCount()).toBe(4);
  });

  it("lt 通道记最新成交价(0.123 → 123),同格 bb / ba 来自快照(500 / 520)", () => {
    const b = createPathBuilder(T0, 300);
    const snap = fromSnapshot({ bids: [{ price: "0.5", size: "10" }], asks: [{ price: "0.52", size: "10" }] });
    b.push("up", applyLastTrade(snap, "0.123", (T0 + 40) * 1000), (T0 + 40) * 1000);
    const p = b.build();
    expect(p.up.lt[40]).toBe(123);
    expect(p.up.bb[40]).toBe(500);
    expect(p.up.ba[40]).toBe(520);
  });

  it("阶梯份额保留 2 位小数:11.456 → 11.46", () => {
    const b = createPathBuilder(T0, 300);
    b.push("down", bidsOnly([["0.1", "11.456"]]), (T0 + 50) * 1000);
    expect(b.build().ladders).toEqual([{ t: T0 + 50, side: "down", bids: [[100, 11.46]] }]);
  });
});
