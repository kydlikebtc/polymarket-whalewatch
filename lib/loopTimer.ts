// 可以被提前叫醒的循环计时器（Y13，T36）。
//
// 引擎里的循环都是「跑完一轮 → setTimeout 排下一轮」。新盘雷达收到 market_resolved 时想让结算进度和结算清零
// 两个循环早一点跑，又不能和正在跑的那一轮撞上、也不能被一串结算消息叫得停不下来。所以：
//   - 正在跑的时候不叫醒（跑完会照常排下一轮）；
//   - 叫醒的时刻不早于上一轮开始后 minGapMs；
//   - 本来就排在叫醒时刻之前的，不动。
// 只管排时间，不管跑的内容；跑的内容自己吞掉异常（和原来的循环一样）。

export interface LoopTimerOpts {
  /** 两轮开始之间至少隔多久（只约束叫醒，不约束正常排的下一轮）。 */
  minGapMs: number;
  /** 一轮跑完之后，正常的下一轮排在多少毫秒后。 */
  nextMs: () => number;
  nowMs?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

export class LoopTimer {
  private handle: unknown = null;
  private dueAtMs: number | null = null;
  private running = false;
  private lastStartMs: number | null = null;
  private stopped = false;
  private wakes = 0;
  private readonly now: () => number;
  private readonly setT: (fn: () => void, ms: number) => unknown;
  private readonly clearT: (h: unknown) => void;

  constructor(
    private readonly run: () => Promise<void>,
    private readonly o: LoopTimerOpts,
  ) {
    this.now = o.nowMs ?? (() => Date.now());
    this.setT = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearT =
      o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** 第一轮排在 firstMs 之后。 */
  start(firstMs: number): void {
    this.arm(firstMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.handle != null) this.clearT(this.handle);
    this.handle = null;
    this.dueAtMs = null;
  }

  /**
   * 请它在 delayMs 之后跑（不早于上一轮开始 + minGapMs）。正在跑、已经排得更早、已停：不动，返回 false。
   */
  wake(delayMs: number): boolean {
    if (this.stopped || this.running) return false;
    const now = this.now();
    let at = now + Math.max(0, delayMs);
    if (this.lastStartMs != null)
      at = Math.max(at, this.lastStartMs + this.o.minGapMs);
    if (this.dueAtMs != null && this.dueAtMs <= at) return false;
    this.wakes++;
    this.arm(at - now);
    return true;
  }

  status(): { running: boolean; dueAtMs: number | null; wakes: number } {
    return { running: this.running, dueAtMs: this.dueAtMs, wakes: this.wakes };
  }

  private arm(ms: number): void {
    if (this.stopped) return;
    if (this.handle != null) this.clearT(this.handle);
    this.dueAtMs = this.now() + ms;
    this.handle = this.setT(() => void this.fire(), ms);
  }

  private async fire(): Promise<void> {
    this.handle = null;
    this.dueAtMs = null;
    this.running = true;
    this.lastStartMs = this.now();
    try {
      await this.run();
    } catch {
      // 跑的内容自己记日志；这里只保证下一轮照排。
    } finally {
      this.running = false;
    }
    this.arm(this.o.nextMs());
  }
}
