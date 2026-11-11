// 结算清零页(/wipeouts,Coinglass 方向第三期 G26)的读取层(lib/wipeoutBoard.ts)和页面
// 共用的几个数。这个文件不依赖任何别的模块:页面在浏览器里读它,不会把读库的代码带进去
// (和 lib/flowRules.ts 同一个理由)。

/** 走势按小时的那一份往回看几天;更早的只给按 UTC 日加好的。 */
export const WIPEOUT_PAGE_HOURLY_DAYS = 30;
/**
 * 结算清零记录这么久没有跑成一轮就算停了:每 10 分钟一轮,和 /manage 行情快照卡同一条线
 * (lib/seriesStatus.ts 的 WIPEOUT_STALE_AFTER_SEC,测试对着它)。
 */
export const WIPEOUT_PAGE_STALE_SEC = 40 * 60;
/** 本站记录不满这么久时,走势图默认看近 24 小时(和资金流向页同一个道理)。 */
export const WIPEOUT_PAGE_SHORT_HISTORY_SEC = 3 * 24 * 3600;
/** 「单笔最大的清零」列几行(全站,这个时间窗里)。 */
export const WIPEOUT_PAGE_LOSERS = 20;
/**
 * 市场表最多给几行(按结算时刻从新到旧)。一天两百来个,7 天一千多个,这条线只是兜底:
 * 碰到了 truncated 是 true,页面写出来;指标条的合计不受它影响。
 */
export const WIPEOUT_PAGE_MAX_MARKETS = 5_000;
