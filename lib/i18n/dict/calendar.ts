// 结算与开赛日历(app/calendar/page.tsx)的字典分片(Coinglass 方向第三期 ①,2026-11-11)。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「截止」「开赛」「领先」「今天」「五五开」「UMA 投票中」
// 「被质疑 · 等重新提议」这些早就在别的分片里了,这里不重复。
// 结算的三档和持仓页(holdings 分片)用同一套英文:挑战期 = challenge window,
// 被质疑 = challenged,UMA 投票 = UMA vote。
export const DICT_CALENDAR: Record<string, string> = {
  结算与开赛日历: "Settlement & game calendar",
  "往后 7 天什么要截止、哪些比赛要开赛，按天排、同一天里先看钱多的；还有哪些市场正在结算、卡在哪一步。":
    "What ends and which games start over the next 7 days, by day with the most money first; plus which markets are being resolved and the stage each one is at.",
  "只算这一轮行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮，不含几分钟一轮的短周期盘。更小的市场不在这里。":
    "Only the markets in the current market snapshot count: the 1,000 Polymarket markets with the most 24-hour volume, refreshed every 5 minutes, leaving out short-window markets that roll every few minutes. Smaller markets are not here.",
  "比赛看开赛时刻，别的市场看写明的截止时间。结算可能比截止晚：截止以后要有人提交结果，过了挑战期才算数。":
    "Games use their start time; other markets use their stated end time. Resolution can come later than the end: after it, someone has to propose the outcome, and it only counts once the challenge window has passed.",
  "结算进度先看本站每 10 分钟查一次的 UMA 结算记录（只跟踪聪明钱持仓榜前列的市场），没有就看行情快照里 Polymarket 给的状态。提议不是结果，挑战期内还能被质疑。":
    "The resolution stage comes first from the UMA resolution records this site checks every 10 minutes (it tracks only the markets near the top of the smart-money holdings board), and otherwise from the status Polymarket gives in the market snapshot. A proposal is not the result: it can still be challenged during the challenge window.",
  "品类和「只看自选」：两张表和上面的指标只算这些市场。品类下拉里的数是这一页列得出来的市场（往后 7 天的和在结算的）。":
    'Category and "Watchlist only": both tables and the figures above count only these markets. The numbers in the category menu count the markets this page can list (those in the next 7 days and those being resolved).',
  "时间窗和最小金额这一页没有：日历看的是往后，不是往回，也不按单笔金额筛。":
    "This page has no window or minimum size: the calendar looks ahead, not back, and does not filter by fill size.",

  // 指标条
  "往后 7 天": "Next 7 days",
  "{n} 个事件": "{n} events",
  "{n} 个市场要截止或开赛": "{n} markets ending or starting",
  "{m} 个市场 · 其中 {s} 场比赛开赛": "{m} markets · {s} game starts",
  挑战期: "Challenge window",
  "有人提交了结果，还能被质疑":
    "An outcome was proposed and can still be challenged",
  被质疑: "Challenged",
  "其中交 UMA 投票的 {n} 个": "{n} of them at a UMA vote",

  // 截止与开赛
  截止与开赛: "Ends & game starts",
  "往后 7 天的截止与开赛": "Ends and game starts over the next 7 days",
  "同一个事件同一天要截止或开赛的几个市场并成一行，时刻取最早的那个。默认按日期排，同一天里按未平仓量从大到小；点表头可以换。":
    "Markets of one event that end or start on the same day share a row, at the earliest of their times. Sorted by day by default, and by open interest, largest first, within a day; click a header to change it.",
  "按你这台设备的时区分天（{tz}）：「今天」只算还没过去的部分。":
    'Days follow this device\'s time zone ({tz}); "Today" covers only the part still ahead.',
  只看截止还是开赛: "Ends or game starts",
  看哪一天: "Which day",
  明天: "Tomorrow",
  时刻: "Time",
  "比赛看开赛时刻，别的市场看写明的截止时间；按你这台设备的时区写。结算可能比截止晚。":
    "Games use their start time; other markets use their stated end time. Shown in this device's time zone. Resolution can come later than the end.",
  "一个市场：价格高的那一边。一个事件下几个互斥的结果：价格最高的那个。几个各自独立的市场（比如一场比赛的几个盘口）：成交最大的那个市场里价格高的那一边。":
    "One market: the higher-priced side. Several mutually exclusive outcomes of one event: the highest-priced one. Several independent markets (such as the lines on one game): the higher-priced side of the market with the most volume.",
  "整个事件的 24h 成交（Polymarket 给的）；没有就是这几个市场的合计。":
    "24h volume of the whole event, as Polymarket reports it; without that, the sum over these markets.",
  "整个事件的未平仓量（Polymarket 给的）；没有就是这几个市场的合计，负风险盘不算。":
    "Open interest of the whole event, as Polymarket reports it; without that, the sum over these markets, leaving out neg-risk markets.",
  "{day}没有符合这些条件的截止或开赛。":
    "{day}: nothing that matches these filters ends or starts.",
  "往后 7 天没有符合这些条件的截止或开赛。":
    "Nothing that matches these filters ends or starts in the next 7 days.",
  "看往后 7 天全部": "Show all 7 days",
  "筛出来的市场里，往后 7 天没有要截止或开赛的。":
    "None of the filtered markets ends or starts in the next 7 days.",
  "表里往后 7 天没有要截止或开赛的市场。":
    "No market in the table ends or starts in the next 7 days.",

  // 正在结算
  正在结算: "Being resolved",
  正在结算的市场: "Markets being resolved",
  "挑战期 = 已有人提交了结果，挑战期内还能被质疑；被质疑 = 首个提议被质疑，等有人重新提议；UMA 投票 = 重新提议又被质疑，交给 UMA 投票裁决。":
    "Challenge window = an outcome has been proposed and can still be challenged during the window; Challenged = the first proposal was challenged and is waiting for a new one; UMA vote = the new proposal was challenged too, so a UMA vote decides.",
  "进度先看本站每 10 分钟查一次的结算记录（聪明钱持仓榜前列的市场），有那份提议和上游预计的结算时刻；没有就看行情快照里 Polymarket 给的状态，它只分得出「有人提议」和「被质疑」。":
    'The stage comes first from the resolution records this site checks every 10 minutes (markets near the top of the smart-money holdings board), which carry the proposal and the expected resolution time from upstream; otherwise from the status Polymarket gives in the market snapshot, which only tells "proposed" from "challenged".',
  "提议不是结果：战绩和结算判定都不看它。截止以后成交掉出前 1,000 名的市场不在这张表里；聪明钱押得重的市场的结算进度在聪明钱持仓页。":
    "A proposal is not the result: the track record and resolution checks never read it. Markets whose volume drops out of the top 1,000 after they end are not in this table; the resolution stages of markets smart money holds heavily are on the Smart-money holdings page.",
  进度: "Stage",
  "行情快照里 gamma 给的状态：已有人提交了结果，挑战期内还能被质疑。本站没有跟踪这个市场的结算进度，所以没有那份提议和预计结算时刻。":
    "Status from gamma in the market snapshot: an outcome has been proposed and can still be challenged during the challenge window. This site does not track this market's resolution, so there is no proposal or expected resolution time.",
  "行情快照里 gamma 给的状态：提议被质疑了。gamma 的状态分不出是在等重新提议，还是已经交给 UMA 投票。":
    "Status from gamma in the market snapshot: the proposal was challenged. Gamma's status cannot tell whether it is waiting for a new proposal or has gone to a UMA vote.",
  "首个提议被质疑，等有人重新提议。":
    "The first proposal was challenged; waiting for a new proposal.",
  "重新提议又被质疑，交给 UMA 投票裁决。":
    "The new proposal was challenged too, so a UMA vote decides.",
  提议: "Proposal",
  "挑战期内的那份提议；重新提议过的取最新一份。提议不是结果，挑战期内可被质疑。只有本站跟踪结算进度的市场有。":
    "The proposal in the challenge window, or the latest one if it was proposed again. A proposal is not the result and can be challenged during the window. Only markets whose resolution this site tracks have one.",
  预计结算: "Expected resolution",
  "上游给的预计结算时刻：估计，不是保证。只有本站跟踪结算进度的市场有。走 UMA 的新版（V2）市场在挑战期里还写着挑战期到几点：过了没人质疑就结清。":
    "The upstream estimate of when it settles: an estimate, not a promise. Only markets this site tracks resolution for have it. New (V2) markets resolving through UMA also show when the challenge window ends during it: if nobody disputes by then, it settles.",
  "挑战期到 {t}": "challenge window ends {t}",
  挑战期截止: "End of the challenge window",
  "事件的未平仓量（Polymarket 给的）；没有就是这个市场的，负风险盘的市场读数不算。":
    "Open interest of the event, as Polymarket reports it; without that, this market's own, which is left out for neg-risk markets.",
  "筛出来的市场里，现在没有在挑战期或被质疑的。":
    "None of the filtered markets is in a challenge window or challenged right now.",
  "表里现在没有在挑战期或被质疑的市场。":
    "No market in the table is in a challenge window or challenged right now.",
  "本站的结算进度还没查过一轮：下面全是行情快照里的状态。":
    "This site has not finished a resolution check yet: everything below is the status from the market snapshot.",
  "本站的结算进度上一次查成是 {time}（{ago}），超过 30 分钟没更新；那几个市场改看行情快照里的状态。":
    "This site's last successful resolution check was at {time} ({ago}), more than 30 minutes ago; those markets fall back to the status in the market snapshot.",
  "本站的结算进度 {ago}查过一轮。":
    "This site last checked resolution stages {ago}.",

  // 页脚
  "「—」是没有读数，不是 0。未平仓量：上游没给事件的数，市场的数也没有（不在成交前 500 名、最近两个半小时没读到，或者是负风险盘）。提议和预计结算：只有本站跟踪结算进度的市场才有。":
    '"—" means no reading, not 0. Open interest: upstream gave no event figure and there is no market figure either (the market is outside the top 500 by volume, was not read in the last two and a half hours, or is neg-risk). Proposal and expected resolution: only markets whose resolution this site tracks have them.',
  "快照 {time}（{ago}）。": "Snapshot {time} ({ago}).",

  // 结算潮(图表化 V13,2026-11-13)
  结算潮: "Settlement wave",
  "往后 {n} 天，每天截止（比赛盘是开赛）的事件的未平仓量，按你这台设备的时区分天。一个事件同一天几个市场并成一份：有整个事件的未平仓量就用它，没有就把市场的加起来，和下面表里「未平仓量」那一列是同一个算法。":
    "Over the next {n} days, the open interest of the events ending each day (starting, for games), split into days in this device's time zone. An event's markets on the same day count once: the whole event's open interest when there is one, otherwise its markets' added up, the same as the “Open interest” column in the table below.",
  "这 {n} 天未平仓量最多的 4 个品类各占一层，其余品类和没有品类的并成灰色的「其他」。只算这一轮行情快照里的市场（成交前 1,000 名，不含短周期盘），更小的市场不在里面；截止时间是写明的那个，结算往往更晚。":
    "The 4 categories with the most open interest over these {n} days get a layer each; other categories and events with no category make up the grey “Other”. Only markets in the latest snapshot count (the 1,000 most traded, short-window markets excluded), so smaller markets are missing; the end time is the stated one, and resolution often comes later.",
  "点一根柱子（手机上点两下）把下面的表筛到那一天；表只列 {d} 天，更远的只能在这里看。这张图是全站的分布，不跟筛选条走。只是展示，不进信号与战绩。":
    "Click a bar (tap twice on a phone) to narrow the table below to that day; the table lists {d} days, so later days can only be seen here. The chart is the site-wide spread and does not follow the filter bar. Display only, not part of signals or the track record.",
  "往后 {n} 天没有读得到未平仓量的截止或开赛。":
    "No end or start with an open-interest reading in the next {n} days.",
  "另有 {n} 个事件没有未平仓量读数，不在柱子里（表里照列）。":
    "{n} more events have no open-interest reading and are not in the bars (the table still lists them).",
  "结算潮：往后 {n} 天每天截止或开赛的事件的未平仓量，按品类堆叠。用左右方向键逐天查看，回车把下面的表筛到那一天。":
    "Settlement wave: the open interest of events ending or starting each day over the next {n} days, stacked by category. Use the left and right arrow keys to step through the days and Enter to narrow the table below to that day.",
  点一下把下面的表筛到这一天: "Click to narrow the table to this day",
  "表里只列 {d} 天": "The table lists {d} days only",
};
