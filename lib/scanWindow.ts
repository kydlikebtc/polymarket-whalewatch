import { getTradesWindowDeep } from "./polymarket";
import { createPromiseCache } from "./promiseCache";
import type { Trade } from "./types";

// 扫描器(/api/scan)的大额成交窗口,事件页(/api/event、/api/event-card,第二轮
// N3)读同一份。原来缓存在 /api/scan 路由文件里;事件页的「24 小时大额流向」就是
// 这个窗口按事件的子市场切出来的那一块,两边各拉一遍等于把同一次多页深扫打两遍,
// 所以挪到这里共用一个缓存:扫描器默认档(≥$10k、24 小时)暖着的时候,打开
// 事件页零新增上游。
//
// 键是「抓取下限:小时数」,不含用户的金额、方向(那两个在内存里筛);下限按
// lib/scanFloor 的梯子量化,所以键空间有界。约 20 秒过期,在途的请求合并成一次
// (lib/promiseCache)。

/**
 * 扫描器永远按这个下限去抓,更高的金额在内存里筛(高门槛的稀疏查询会让上游超时,
 * 见 /api/scan 的注释)。事件页的大额流向也用这条线。
 */
export const SCAN_SAFE_FLOOR = 10_000;

const CACHE_TTL_MS = 20_000;

export interface ScanWindow {
  trades: Trade[];
  /** 深扫没覆盖到请求的起点(分页上限,或一边失败):下面的合计是下界。 */
  truncated: boolean;
  /** 请求的窗口起点(秒)。 */
  sinceSec: number;
  /** 两边都完整覆盖的起点(秒);没截断时等于 sinceSec。 */
  effectiveSinceSec: number;
}

const cache = createPromiseCache<ScanWindow>(CACHE_TTL_MS);

/** 一个窗口:≥baseFloor 的成交,近 hours 小时,BUY 与 SELL 分开深扫再合并。 */
export function getScanWindow(
  baseFloor: number,
  hours: number,
): Promise<ScanWindow> {
  return cache(`${baseFloor}:${hours}`, async () => {
    const sinceSec = Math.floor(Date.now() / 1000) - hours * 3600;
    // Deep fetch sweeps BUY and SELL separately (each side gets its own
    // API depth budget); callers apply their side filter in memory.
    const { trades, truncated, effectiveSinceSec } = await getTradesWindowDeep({
      minUsd: baseFloor,
      sinceSec,
    });
    return {
      trades,
      truncated,
      sinceSec,
      effectiveSinceSec: effectiveSinceSec ?? sinceSec,
    };
  });
}
