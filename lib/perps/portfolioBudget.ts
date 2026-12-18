// 永续账户持仓接口（info/portfolio，权重 5）的全站预算（Y-series phase 4 决定：每分钟 30 次，T30 的误报核对和
// T32 的钱包页共用）。引擎和网站跑在同一个进程里，所以一个进程内的计数就是全站的。
//
// 钱包页排在前面：它一分钟最多用满 30 次；误报核对只在这一分钟用了不到 20 次时才拿（给钱包页留 10 次）。
// 拿不到就这一次不读，下一分钟再说（核对用完这一小时的预算就少抽几个，不补）。

export const PORTFOLIO_PER_MIN = 30;
/** 误报核对只在这一分钟用了不到这么多次时才拿。 */
export const PORTFOLIO_CHECK_CEILING = 20;

export type PortfolioUse = "page" | "check";

export class PortfolioBudget {
  private minute = -1;
  private used = 0;

  constructor(
    private readonly perMin = PORTFOLIO_PER_MIN,
    private readonly checkCeiling = PORTFOLIO_CHECK_CEILING,
  ) {}

  private roll(nowMs: number) {
    const m = Math.floor(nowMs / 60_000);
    if (m !== this.minute) {
      this.minute = m;
      this.used = 0;
    }
  }

  /** 拿一次；拿到返回 true。 */
  take(use: PortfolioUse, nowMs = Date.now()): boolean {
    this.roll(nowMs);
    const cap = use === "page" ? this.perMin : this.checkCeiling;
    if (this.used >= cap) return false;
    this.used++;
    return true;
  }

  /** 这一分钟用了几次（管理页读）。 */
  usedThisMinute(nowMs = Date.now()): number {
    this.roll(nowMs);
    return this.used;
  }

  /** 这一分钟离下一分钟还有几秒（页面接口 429 的 retry-after）。 */
  retryAfterSec(nowMs = Date.now()): number {
    return 60 - Math.floor((nowMs % 60_000) / 1000);
  }
}

export const portfolioBudget = new PortfolioBudget();
