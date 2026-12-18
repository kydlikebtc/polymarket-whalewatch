import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoopTimer } from "./loopTimer";

describe("LoopTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => vi.useRealTimers());

  const make = (nextMs = 600_000) => {
    const runs: number[] = [];
    let release: (() => void) | null = null;
    let hold = false;
    const t = new LoopTimer(
      () => {
        runs.push(Date.now());
        if (!hold) return Promise.resolve();
        return new Promise<void>((r) => (release = r));
      },
      { minGapMs: 120_000, nextMs: () => nextMs },
    );
    return {
      t,
      runs,
      hold: (v: boolean) => (hold = v),
      release: () => release?.(),
    };
  };

  it("正常按 nextMs 排；叫醒把下一轮提前，但不早于上一轮开始 + minGap", async () => {
    const { t, runs } = make();
    t.start(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(runs).toEqual([1000]);
    // 刚跑完：叫醒 10 秒后 → 被 minGap 推到 121,000
    expect(t.wake(10_000)).toBe(true);
    await vi.advanceTimersByTimeAsync(100_000);
    expect(runs).toEqual([1000]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(runs).toEqual([1000, 121_000]);
    // 已经排在 721,000：再叫醒到更晚不动
    expect(t.wake(700_000)).toBe(false);
    expect(t.status()).toMatchObject({
      running: false,
      dueAtMs: 721_000,
      wakes: 1,
    });
    t.stop();
  });

  it("正在跑时不叫醒；停了不再排", async () => {
    const m = make();
    m.hold(true);
    m.t.start(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(m.t.status().running).toBe(true);
    expect(m.t.wake(0)).toBe(false);
    m.hold(false);
    m.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.t.status().running).toBe(false);
    m.t.stop();
    expect(m.t.wake(0)).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000_000);
    expect(m.runs).toEqual([0]);
  });

  it("跑的内容抛错，下一轮照排", async () => {
    let n = 0;
    const t = new LoopTimer(
      async () => {
        n++;
        throw new Error("boom");
      },
      { minGapMs: 0, nextMs: () => 1000 },
    );
    t.start(0);
    await vi.advanceTimersByTimeAsync(2500);
    expect(n).toBe(3);
    t.stop();
  });
});
