import { takerFeeUsd } from "../fees";
import type { BidLevel, FeeInfo } from "./types";

export interface SellFill {
  sharesSold: number;
  proceeds: number;
  avgPrice: number;
  /** null = 至少一档的费率无法计价(lib/fees 的 null 语义:未知不是 0)。 */
  fee: number | null;
  levels: number;
  partial: boolean;
}

/**
 * 模拟市价卖出 shares 股:从最高买价逐档向下吃,每档最多吃该档挂单量。
 * 镜像 lib/orderBook.simulateBookBuy(那边按美元吃卖盘,这边按股数吃买盘)。
 * 费用逐档计:卖方是吃单方,fee = 股数 × rate × p × (1−p)(lib/fees 闭式)。
 */
export function simulateBookSell(
  bids: BidLevel[],
  shares: number,
  fee: FeeInfo,
): SellFill | null {
  if (!(shares > 0) || bids.length === 0) return null;
  const sorted = [...bids].sort((a, b) => b.price - a.price);
  let remaining = shares;
  let sold = 0;
  let proceeds = 0;
  let levels = 0;
  let feeTotal: number | null = 0;
  for (const lv of sorted) {
    if (remaining <= 1e-9) break;
    const take = Math.min(remaining, lv.size);
    if (take <= 0) continue;
    sold += take;
    proceeds += take * lv.price;
    remaining -= take;
    levels++;
    if (feeTotal != null) {
      const f = takerFeeUsd({
        sizeUsd: take * lv.price,
        price: lv.price,
        feesEnabled: fee.feesEnabled,
        schedule: fee.schedule,
      });
      feeTotal = f == null ? null : feeTotal + f;
    }
  }
  if (sold <= 0) return null;
  return {
    sharesSold: sold,
    proceeds,
    avgPrice: proceeds / sold,
    fee: feeTotal,
    levels,
    partial: remaining > 1e-9,
  };
}
