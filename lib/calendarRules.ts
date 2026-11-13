// 结算与开赛日历(/calendar,Coinglass 方向第三期 G25,2026-11-11)的口径常数。
//
// 这个文件不依赖任何模块:页面(客户端)和读取层(lib/calendarBoard.ts)读同一份数,
// 页面不会因为要一个常数就把数据库那一串依赖打进浏览器的包里。

/** 页面列几天:今天(还没过去的部分)加往后 6 天,按访客自己的时区分天。 */
export const CALENDAR_PAGE_DAYS = 7;

/**
 * 接口往后给多久。比 7 天多一天:访客的时区不一定是 UTC,本地的第 7 天最晚要到 7 天又
 * 将近 24 小时以后才过完。多给一天,页面上的最后一天才是整天;再往后的页面不列。
 */
export const CALENDAR_HORIZON_SEC = (CALENDAR_PAGE_DAYS + 1) * 86_400;

/**
 * 顶上「结算潮」(图表化 V13)看多少天;接口多给一天,理由同上。表还是只列
 * CALENDAR_PAGE_DAYS 天,图上更远的日子点不进表。
 */
export const CALENDAR_WAVE_DAYS = 30;
export const CALENDAR_WAVE_HORIZON_SEC = (CALENDAR_WAVE_DAYS + 1) * 86_400;

/**
 * 结算进度的三档,和 lib/resolutions.ts 的阶段同名:
 *   proposed   有人提交了结果,还在挑战期,能被质疑;
 *   challenged 首个提议被质疑,等有人重新提议;
 *   disputed   重新提议又被质疑,交给 UMA 投票裁决。
 * 提议不是结果:战绩、结算判定都不看它。
 */
export const SETTLING_PHASES = ["proposed", "challenged", "disputed"] as const;
export type SettlingPhase = (typeof SETTLING_PHASES)[number];

/**
 * 本站每 10 分钟查一次的结算进度(lib/holdingsSettlement.ts,只跟踪聪明钱持仓榜前列的
 * 市场),那一行查过以后多久之内还算数。超过了就当它没查过、改看行情快照里 gamma 给的
 * 状态:掉出持仓榜前列的市场,表里留着的那一行不再更新。
 */
export const CALENDAR_WATCH_FRESH_SEC = 30 * 60;

/** 页面自己在地址栏里的参数(全局筛选的 cat、watch 由 app/filters/ 读写)。 */
export const CALENDAR_PARAM = {
  day: "day",
  kind: "kind",
  sort: "sort",
  dir: "dir",
  settleSort: "ssort",
  settleDir: "sdir",
} as const;

/** 只看开赛、只看截止,或者都看。 */
export const CALENDAR_KINDS = ["all", "end", "start"] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];
