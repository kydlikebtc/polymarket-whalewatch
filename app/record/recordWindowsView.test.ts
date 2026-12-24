import { describe, expect, it } from "vitest";
import type { RecordWindow } from "../../lib/recordFeed";
import { recordWindowCells } from "./recordWindowsView";

const win = (over: Partial<RecordWindow> = {}): RecordWindow => ({
  key: "30d",
  days: 30,
  pushed: 1800,
  record: { settled: 179, wins: 111, implied: 98.8, excess: 12.2, sd: 6.3 },
  realizedPnl: 10512.9,
  ...over,
});

describe("recordWindowCells", () => {
  it("满 30 条:百分数、基准、超额和 σ 都给", () => {
    expect(recordWindowCells(win())).toEqual({
      pushed: "1,800",
      settled: "179",
      rate: "62.0%",
      baseline: "55.2%",
      hits: "111/179",
      excess: "+12.2",
      sigma: "+1.9σ",
      pnl: 10512.9,
      small: false,
    });
  });

  it("13 中 13 不写成 100%:只给几中几,超额和盈亏照给(过了 5 条的闸)", () => {
    const c = recordWindowCells(
      win({
        record: { settled: 13, wins: 13, implied: 7.7, excess: 5.3, sd: 1.7 },
        realizedPnl: 5106.3,
      }),
    );
    expect(c.rate).toBeNull();
    expect(c.baseline).toBeNull();
    expect(c.hits).toBe("13/13");
    expect(c.small).toBe(true);
    expect(c.excess).toBe("+5.3");
    expect(c.pnl).toBe(5106.3);
  });

  it("不到 5 条:超额和盈亏也不给;一条都没有时全是空", () => {
    const few = recordWindowCells(
      win({
        record: { settled: 3, wins: 2, implied: 1.5, excess: 0.5, sd: 0.8 },
      }),
    );
    expect([few.hits, few.excess, few.pnl]).toEqual(["2/3", null, null]);
    const none = recordWindowCells(
      win({
        pushed: 4,
        record: { settled: 0, wins: 0, implied: 0, excess: 0, sd: 0 },
        realizedPnl: null,
      }),
    );
    expect(none).toMatchObject({
      pushed: "4",
      settled: "0",
      hits: null,
      small: false,
      pnl: null,
    });
  });
});
