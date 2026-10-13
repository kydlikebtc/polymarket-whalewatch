import { describe, expect, it } from "vitest";
import { fromSnapshot } from "./bookState";
import { createPathBuilder, toMills } from "./path";

const T0 = 1_800_000_000;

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
});
