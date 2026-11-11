// 成交额历史(app/volumeHistory/,市场卡第 09 段,Coinglass 方向第三期 G13,2026-11-11)的
// 字典分片。键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须
// 同值(lib/i18n/dict.test.ts)。「近 30 天」「全部」「加载中…」「日均」早就在别的分片里了,这里不重复。
// 用词:成交额历史 = volume history,单笔 ≥$2k 的成交 = fills of $2k or more,汇总 = the daily
// roll-up,小单 = small fills,鲸鱼 = whales,下限 = lower bound,5 / 15 分钟涨跌盘 = 5- and
// 15-minute up/down markets。
export const DICT_VOLUME: Record<string, string> = {
  全站成交额历史: "Site-wide volume history",
  成交额历史: "Volume history",
  这个市场的成交额历史: "This market's volume history",
  "单笔 ≥$2k · 每天汇总一次 · 只展示":
    "Fills of $2k or more · rolled up daily · display only",
  "近 90 天": "90 days",
  成交额历史看多久: "Volume history span",
  "每天 UTC 0 点过后，本站把前一天全天单笔 $2,000 以上的成交读一遍，按市场汇总（市场脉搏页用的是同一份）。一根柱是一天，按单笔金额从下往上分三档：≥$50k（鲸鱼）、$10k–50k、$2k–10k（小单）。单笔 $2,000 以下的成交不在这个窗口里，所以这不是全部成交。":
    "Just after 00:00 UTC each day, this site reads every fill of $2,000 or more from the day before and rolls them up by market (the same roll-up the Market pulse page reads). Each bar is one day, split by fill size from the bottom up: $50k or more (whales), $10k–50k, and $2k–10k (small fills). Fills under $2,000 are not in that window, so this is not all volume.",
  "品类跟着事件走，和品类页一样：事件还没查到品类的市场不算进任何品类。5 分钟、15 分钟涨跌盘照算，提示框里单列一行。":
    "Categories follow the event, as on the category pages: a market whose event has no category yet counts toward none. 5- and 15-minute up/down markets are included, with their own line in the tooltip.",
  "5 分钟、15 分钟涨跌盘照算，提示框里单列一行。":
    "5- and 15-minute up/down markets are included, with their own line in the tooltip.",
  "那天的窗口没盖住全天（往回翻到了页数上限）的柱子画浅一点，数是下限；引擎停过、那天没汇总的没有柱，提示框里写着不知道。只是展示，不进信号与战绩。":
    "A day whose window did not cover the whole day (it reached the page limit) is drawn lighter and is a lower bound; a day with no roll-up (the engine was down) has no bar, and its tooltip says it is unknown. Display only, not part of signals or the record.",
  "{n} 天没有汇总（引擎停过），没有柱，合计是下限。":
    "Days with no roll-up (the engine was down): {n}. They have no bar, so the total is a lower bound.",
  "{n} 天的窗口没盖住全天，柱子画浅了，数是下限。":
    "Days whose window did not cover the whole day: {n}. Their bars are lighter and are lower bounds.",
  "本站从 {d} 起每天汇总，这个市场那天就有单笔 ≥$2k 的成交了。":
    "This site has rolled up every day since {d}, and this market already had fills of $2k or more that day.",
  "从这个市场第一次有单笔 ≥$2k 成交的那天（{d}）画起。":
    "Drawn from the first day this market had a fill of $2k or more ({d}).",
  "{date}（UTC）": "{date} (UTC)",
  "这一天没有汇总（引擎停过），不知道":
    "No roll-up for this day (the engine was down): unknown",
  "这一天没有单笔 ≥$2k 的成交": "No fills of $2k or more this day",
  "单笔 ≥$2k：{v}": "Fills of $2k+: {v}",
  "{n} 笔 · {w} 个钱包": "{n} fills · {w} wallets",
  "{n} 笔 · {m} 个市场": "{n} fills · {m} markets",
  "单笔最大 {v}": "Largest fill {v}",
  "其中 5 / 15 分钟涨跌盘 {v}": "Of which 5/15-minute up/down markets {v}",
  "那天的窗口没盖住全天：数是下限":
    "The window did not cover the whole day: a lower bound",
  "{range}单笔 ≥$2k 的成交": "{range}, fills of $2k+",
  有成交的天: "Days with fills",
  "≥$50k 占": "$50k+ share",
  "最近一天 {date}": "Latest day {date}",
  "（前 7 天日均的 {x}）": " ({x} the prior 7-day average)",
  "≥$50k（鲸鱼）": "$50k+ (whales)",
  "$2k–10k（小单）": "$2k–10k (small fills)",
  "{title}，{range}：单笔 ≥$2k 的成交 {v}。用左右方向键逐天查看。":
    "{title}, {range}: fills of $2k or more, {v}. Use the left and right arrow keys to read day by day.",
  "还没有汇总：引擎每天 UTC 0 点过后汇总前一天，部署后的第二天起这里就有柱。":
    "No roll-up yet: the engine rolls up the day before just after 00:00 UTC, so bars appear from the second day after deployment.",
  "从 {d} 起的每日汇总里，这个品类还没有单笔 ≥$2k 的成交。":
    "In the daily roll-ups since {d}, this category has no fills of $2k or more yet.",
  "本站从 {d} 起每天汇总单笔 ≥$2k 的成交，这个市场还没有过这样的成交。":
    "This site has rolled up fills of $2k or more every day since {d}; this market has had none yet.",
};
