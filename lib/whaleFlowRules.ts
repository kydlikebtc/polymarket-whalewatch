// 鲸鱼排行页两块大单面板(lib/whaleFlow.ts)和页面共用的几个数。这个文件不依赖任何别的
// 模块:页面在浏览器里读它,不会把读库的代码带进去(和 lib/overviewRules.ts 同一个理由)。

/**
 * 大单金额分档五档的下限(美元),从小到大,最后一档没有上限。第一个是资金流小时桶的
 * 单笔下限,后四个是 series_flow_hour 的四条线(lib/flowBuckets.ts 的 FLOW_HOUR_LINES,
 * lib/whaleFlow.test.ts 对着它们)。
 */
export const WHALE_TIER_FLOORS = [
  2_000, 10_000, 50_000, 100_000, 1_000_000,
] as const;

/** 鲸鱼时段热力往回看几个整点小时:4 周。 */
export const WHALE_GRID_HOURS = 28 * 24;
/** 「近 7 天」那一档:最后这么多个小时,一格就是一个小时。 */
export const WHALE_WEEK_HOURS = 7 * 24;
/** 最近一个读全的整点小时离现在超过这么久:小时桶停了(正常最多 1 小时 5 分钟左右)。 */
export const WHALE_FLOW_STALE_SEC = 90 * 60;
