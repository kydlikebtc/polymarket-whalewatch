import { describe, expect, it } from "vitest";
import {
  cursorFromPointer,
  dayRows,
  lastIndexAtOrBefore,
  leaveCursor,
  paddedDomain,
  pct,
  plotX,
  readingAt,
  REPLAY_PAD_L,
  REPLAY_PAD_R,
  REPLAY_W,
  replayTicks,
  splitByGap,
  stepPath,
  stepRuns,
  tsAtFraction,
  usdShort,
} from "./replayLanes";

describe("坐标", () => {
  it("两端落在左右留白的边上", () => {
    expect(plotX(100, 100, 200)).toBe(REPLAY_PAD_L);
    expect(plotX(200, 100, 200)).toBe(REPLAY_W - REPLAY_PAD_R);
  });

  it("指针比例 → 时刻,和 plotX 互逆,夹到区间里", () => {
    const ts = 150;
    const frac = plotX(ts, 100, 200) / REPLAY_W;
    expect(tsAtFraction(frac, 100, 200)).toBeCloseTo(ts, 9);
    expect(tsAtFraction(0, 100, 200)).toBe(100);
    expect(tsAtFraction(1, 100, 200)).toBe(200);
    expect(tsAtFraction(Number.NaN, 100, 200)).toBe(100);
  });

  it("四个刻度:两端加三等分点", () => {
    expect(replayTicks(0, 300)).toEqual([0, 100, 200, 300]);
  });
});

describe("按时刻查读数", () => {
  const pts = [{ ts: 10 }, { ts: 20 }, { ts: 30 }];

  it("二分找最后一个不晚于 ts 的", () => {
    const get = (p: { ts: number }) => p.ts;
    expect(lastIndexAtOrBefore(pts, 5, get)).toBe(-1);
    expect(lastIndexAtOrBefore(pts, 10, get)).toBe(0);
    expect(lastIndexAtOrBefore(pts, 29, get)).toBe(1);
    expect(lastIndexAtOrBefore(pts, 99, get)).toBe(2);
    expect(lastIndexAtOrBefore([], 99, get)).toBe(-1);
  });

  it("超过最长有效期就不算", () => {
    expect(readingAt(pts, 25)?.ts).toBe(20);
    expect(readingAt(pts, 25, 4)).toBeNull();
    expect(readingAt(pts, 24, 4)?.ts).toBe(20);
    expect(readingAt(pts, 5)).toBeNull();
  });
});

describe("splitByGap", () => {
  it("隔得比断线间隔久就另起一段", () => {
    const segs = splitByGap(
      [{ ts: 0 }, { ts: 300 }, { ts: 600 }, { ts: 2000 }, { ts: 2300 }],
      900,
    );
    expect(segs.map((s) => s.map((p) => p.ts))).toEqual([
      [0, 300, 600],
      [2000, 2300],
    ]);
    expect(splitByGap([], 900)).toEqual([]);
  });
});

describe("阶梯线", () => {
  const DAY = 86_400;

  it("每个读数持续到下一个;最后一个持续到右边界", () => {
    expect(
      stepRuns(
        [
          { ts: 0, v: 1 },
          { ts: DAY, v: 2 },
        ],
        0,
        DAY + 3600,
        26 * 3600,
      ),
    ).toEqual([
      { from: 0, to: DAY, v: 1 },
      { from: DAY, to: DAY + 3600, v: 2 },
    ]);
  });

  it("窗口前的引子从左边界画起;缺了一天就断开;null 不画", () => {
    const runs = stepRuns(
      [
        { ts: -3600, v: 5 },
        { ts: DAY, v: null },
        { ts: 2 * DAY, v: 7 },
        { ts: 5 * DAY, v: 9 },
      ],
      0,
      6 * DAY,
      26 * 3600,
    );
    expect(runs).toEqual([
      { from: 0, to: DAY, v: 5 },
      { from: 2 * DAY, to: 2 * DAY + 26 * 3600, v: 7 },
      { from: 5 * DAY, to: 6 * DAY, v: 9 },
    ]);
  });

  it("整段都在窗口前的不画", () => {
    expect(
      stepRuns(
        [
          { ts: -3 * DAY, v: 1 },
          { ts: -DAY, v: 2 },
        ],
        0,
        DAY,
        26 * 3600,
      ),
    ).toEqual([{ from: 0, to: 2 * 3600, v: 2 }]);
  });

  it("path:首尾相接竖着连,断开另起一笔", () => {
    const x = (ts: number) => ts;
    const y = (v: number) => v * 10;
    expect(
      stepPath(
        [
          { from: 0, to: 10, v: 1 },
          { from: 10, to: 20, v: 2 },
          { from: 30, to: 40, v: 3 },
        ],
        x,
        y,
      ),
    ).toBe("M0.0,10.0 H10.0 V20.0 H20.0 M30.0,30.0 H40.0");
    expect(stepPath([], x, y)).toBe("");
  });
});

describe("写法", () => {
  it("金额缩写", () => {
    expect(usdShort(980)).toBe("$980");
    expect(usdShort(1_250)).toBe("$1.3k");
    expect(usdShort(412_000)).toBe("$412k");
    expect(usdShort(1_234_567)).toBe("$1.23M");
    expect(usdShort(12_340_000)).toBe("$12.3M");
    expect(usdShort(-5_000)).toBe("−$5k");
  });

  it("百分比", () => {
    expect(pct(0.625)).toBe("63%");
    expect(pct(1)).toBe("100%");
  });

  it("未平仓量纵轴:上下各留 8%,不低于 0;一个值也撑开", () => {
    const [lo, hi] = paddedDomain([100, 200]);
    expect(lo).toBeCloseTo(92, 9);
    expect(hi).toBeCloseTo(208, 9);
    expect(paddedDomain([5, 5])[0]).toBeGreaterThanOrEqual(0);
    expect(paddedDomain([5, 5])[1]).toBeGreaterThan(5);
    expect(paddedDomain([])).toEqual([0, 1]);
  });
});

describe("dayRows", () => {
  const D = Date.UTC(2026, 10, 5) / 1000; // 2026-11-05 00:00 UTC
  const side = { valueUsd: 1, costUsd: 1, wallets: 2 };
  const o = {
    tilt: [
      { ts: D + 3600, share: 0.4, lead: "No", minorNetUsd: 1 },
      { ts: D + 7200, share: 0.62, lead: "Yes", minorNetUsd: 1 },
      { ts: D + 86_400 + 60, share: 0.5, lead: "Yes", minorNetUsd: 1 },
    ],
    holdings: [
      { ts: D - 3600, day: "2026-11-04", curve: side, other: null },
      { ts: D + 80_000, day: "2026-11-05", curve: side, other: side },
    ],
    oi: [{ ts: D + 900, day: "2026-11-05", valueUsd: 5 }],
  };

  it("按 UTC 日合并三条读数,新的在前;窗口外的不算", () => {
    const rows = dayRows(o, D, D + 2 * 86_400);
    expect(rows.map((r) => r.day)).toEqual(["2026-11-06", "2026-11-05"]);
    expect(rows[1]).toMatchObject({
      tiltMin: 0.4,
      tiltMax: 0.62,
      tiltN: 2,
      oi: { valueUsd: 5 },
      holding: { other: side },
    });
    expect(rows[0]).toMatchObject({ tiltN: 1, holding: null, oi: null });
  });

  it("窗口第一天按整天算:当天开窗前的读数也列上,前一天的不列", () => {
    const rows = dayRows(o, D + 7 * 3600, D + 2 * 86_400);
    expect(rows.map((r) => r.day)).toEqual(["2026-11-06", "2026-11-05"]);
    expect(rows[1]).toMatchObject({ tiltN: 2, oi: { valueUsd: 5 } });
    expect(rows.some((r) => r.day === "2026-11-04")).toBe(false);
  });

  it("什么都没有 = 空", () => {
    expect(dayRows({ tilt: [], holdings: [], oi: [] }, D, D + 1)).toEqual([]);
  });
});

describe("指针", () => {
  it("SVG 渲染宽度上的位置 → 时刻(和 viewBox 坐标一致)", () => {
    const el = {
      getBoundingClientRect: () => ({ left: 100, width: REPLAY_W / 2 }),
    } as unknown as Element;
    const ts = 150;
    const clientX = 100 + plotX(ts, 100, 200) / 2;
    expect(
      cursorFromPointer({ clientX, currentTarget: el }, 100, 200),
    ).toBeCloseTo(ts, 9);
  });

  it("鼠标移出收起竖线;手指抬起不收", () => {
    const calls: (number | null)[] = [];
    leaveCursor({ pointerType: "mouse" }, (v) => calls.push(v));
    leaveCursor({ pointerType: "touch" }, (v) => calls.push(v));
    leaveCursor({ pointerType: "pen" }, (v) => calls.push(v));
    expect(calls).toEqual([null, null]);
  });
});
