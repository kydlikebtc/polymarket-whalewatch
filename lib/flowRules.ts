// 资金流向页(/flow,Coinglass 方向第三期 ⑧ G14、G15)的读取层(lib/flowBoard.ts)和页面
// 共用的几个数。这个文件不依赖任何别的模块:页面在浏览器里读它,不会把读库的代码带进去
// (和 lib/whaleFlowRules.ts 同一个理由)。

/** 全站走势按小时的那一份往回看几天;更早的只给按 UTC 日加好的。 */
export const FLOW_PAGE_HOURLY_DAYS = 30;
/**
 * 最近一个读全的整点小时离现在超过这么久:资金流小时桶停了。正常最多 1 小时 5 分钟左右
 * (整点过后要等下一轮才读全上一小时),和鲸鱼排行页那两块大单面板同一条线。
 */
export const FLOW_PAGE_STALE_SEC = 90 * 60;
/** 本站记录不满这么久时,走势图默认看近 24 小时(和未平仓量页同一个道理)。 */
export const FLOW_PAGE_SHORT_HISTORY_SEC = 3 * 24 * 3600;
/**
 * 聪明钱、新钱包两层的单笔下限:就是成交窗口的下限(lib/flowBuckets.ts 的 FLOW_FLOOR_USD,
 * 测试对着它),这两层不跟最小金额走。
 */
export const FLOW_LAYER_FLOOR_USD = 2_000;
