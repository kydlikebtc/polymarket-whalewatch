// 事件总表(app/events/page.tsx,Coinglass 方向第三期 ⑤ G24,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「事件」「市场数」「领先」「加总偏离」「24h 成交」「未平仓量」
// 「流动性」「截止」「口径」「负风险」「可再加选项」「买齐」「卖齐」「扣费后还有偏离」这些
// 早就在别的分片里了,这里不重复。
// 用词:事件总表 = All events(和全市场总表 = All markets 对着),负风险 = negative-risk,
// 加总偏离 = set sums,买齐 / 卖齐 = buy all / sell all,一整套 = a full set,展示价 =
// displayed price,吃单手续费 = taker fee。
export const DICT_EVENTS: Record<string, string> = {
  事件总表: "All events",
  "按事件看：整个事件的成交、未平仓量和流动性，有几个市场，谁领先、多少钱；负风险事件把每个结果买齐或卖齐，和 $1 差多少。":
    "Markets grouped by event: the whole event's volume, open interest and liquidity, how many markets it has, which outcome leads and at what price; and for negative-risk events, how far buying or selling every outcome lands from $1.",
  "一行一个事件：这一轮行情快照（24 小时成交最大的 1,000 个市场，每 5 分钟一轮）里至少有一个市场的事件，不含几分钟一轮的短周期盘。":
    "One row per event: every event with at least one market in the current market snapshot (the 1,000 markets with the most 24-hour volume, refreshed every 5 minutes), without the few-minute short-window markets.",
  "24h 成交、未平仓量、流动性是 Polymarket 给的整个事件的数，含不在表里的市场。":
    "24h volume, open interest and liquidity are Polymarket's figures for the whole event, including markets not in the table.",
  "负风险事件的加总偏离和整组结果数是本站每 10 分钟读一次的（成交最大的 150 个负风险事件），和尾盘年化与加总偏离页同一份。":
    "Set sums and full outcome counts of negative-risk events are read by this site every 10 minutes (the 150 negative-risk events with the most volume), the same reading as the Endgame yield & set sums page.",

  // 筛选条
  "品类：表和上面的指标只算这个品类的事件。品类下拉里的数是事件个数。":
    "Category: the table and the figures above count only events in this category. The numbers in the category menu are event counts.",
  "「只看自选」：事件里有一个市场在自选里就列出来。自选只存在这台设备的浏览器里，不上传。":
    '"Watchlist only": an event is listed when one of its markets is on your watchlist. The watchlist lives only in this device\'s browser and is never uploaded.',
  "时间窗和最小金额这一页没有：这里的数是 Polymarket 给的整个事件的数，不按时间窗重算，也不按单笔金额筛。":
    "Window and minimum size do not apply here: the figures are Polymarket's numbers for the whole event, not recomputed per window or filtered by trade size.",

  // 指标
  事件数: "Events",
  "其中负风险 {n} 个": "{n} negative-risk",
  这些事件加起来: "These events combined",
  "{n} 个事件有读数": "{n} events with a reading",
  这些事件里没有负风险加总的读数: "No negative-risk sums among these events",
  "有加总的 {n} 个负风险事件里没有":
    "None among {n} negative-risk events with a sum",

  // 表
  "搜事件、市场或 slug": "Search name or slug",
  "负风险事件：几个互斥的结果，至多一个是 Yes。":
    "Negative-risk event: several mutually exclusive outcomes, at most one of which resolves Yes.",
  "这个事件有几个市场。负风险事件有整组加总的，是那一组还开着的结果数；别的只数进了行情快照的（24h 成交前 1,000 名），事件里更冷门的市场不算。":
    "How many markets this event has. For a negative-risk event with a set sum, it is the number of outcomes still open in that set; otherwise only markets in the market snapshot (the top 1,000 by 24h volume) count, and quieter markets of the event are left out.",
  "表里 {n} 个": "{n} in the table",
  "负风险事件：展示价最高的那个结果（有整组加总按整组挑，没有就只看表里的市场）。别的事件：表里 24h 成交最大的那个市场价格高的一边，几个市场的事件下面再写是哪个市场。":
    "Negative-risk events: the outcome with the highest displayed price (picked from the whole set when there is a set sum, otherwise from the markets in the table). Other events: the higher-priced side of the market with the most 24h volume in the table; for events with several markets, the line below names that market.",
  "这个事件最近 30 分钟没有整组加总的读数，只在表里的市场里挑的。":
    "No set sum for this event in the last 30 minutes, so this was picked from the markets in the table only.",
  "负风险事件把每个结果的 Yes 按卖一买齐（$1 − 卖一加总），或者按买一卖齐（买一加总 − $1），各扣掉每个结果的吃单手续费以后大的那一边；一整套，1¢ = $0.01。和尾盘年化与加总偏离页是同一份读数，只看最优价。":
    "For a negative-risk event: buying every outcome's Yes at the ask ($1 − sum of asks) or selling every one at the bid (sum of bids − $1), each after every outcome's taker fee, whichever is larger; per full set, 1¢ = $0.01. The same reading as the Endgame yield & set sums page; best prices only.",
  "最近 30 分钟没有读到这个事件的加总（只读成交最大的 150 个负风险事件）。":
    "No sum read for this event in the last 30 minutes (only the 150 negative-risk events with the most volume are read).",
  "不是负风险事件：结果不互斥，加总没有意义。":
    "Not a negative-risk event: its outcomes are not mutually exclusive, so a sum means nothing.",
  "整个事件挂单的流动性（Polymarket 给的数）。":
    "Order-book liquidity of the whole event (Polymarket's figure).",
  "市场数和领先：负风险事件（结果互斥，至多一个是 Yes）有整组加总的读数时按整组算，没有就只看表里的市场；别的事件只数表里的市场，领先的是表里 24h 成交最大的那个市场价格高的一边。":
    "Markets and leading: a negative-risk event (mutually exclusive outcomes, at most one resolves Yes) is counted over its whole set when there is a set sum, otherwise over the markets in the table; other events count only the markets in the table, and the leader is the higher-priced side of the market with the most 24h volume in the table.",
  "加总偏离：每个结果的 Yes 按卖一买齐、按买一卖齐，和 $1 差多少，扣过每个结果的吃单手续费，取大的那一边。没有买一的结果按 0 算，所以卖齐是下限；允许以后再加选项的事件标了出来，一整套不一定值 $1。":
    "Set sums: how far buying every outcome's Yes at the ask or selling every one at the bid lands from $1, after each outcome's taker fee, whichever side is larger. An outcome with no bid counts as 0, so selling all is a lower bound; events that can still add outcomes are flagged, and a full set there is not guaranteed to be worth $1.",
  "截止是表里这几个市场里最早的那个。一个市场一行的看法在全市场总表里，那里也能按事件归并。":
    "Ends is the earliest end among the event's markets in the table. For one row per market, see All markets, which can also group by event.",
  看全部事件: "Show all events",
  "没有符合这些条件的事件。": "No events match these filters.",
  "这一轮行情快照里没有事件。": "The current market snapshot has no events.",

  // 表下面
  "加总偏离：负风险加总那条循环还没跑过一轮，这一列先是空的。":
    "Set sums: the negative-risk sum loop has not finished a pass yet, so this column is empty for now.",
  "负风险加总上一次读成是 {time}（{ago}），超过 40 分钟没更新；30 分钟以前的读数不再列。":
    "The negative-risk sums were last read at {time} ({ago}), more than 40 minutes ago; readings older than 30 minutes are no longer listed.",
  "加总偏离：本站 {ago}读过一轮（成交最大的 150 个负风险事件，每 10 分钟一轮）。":
    "Set sums: this site read a pass {ago} (the 150 negative-risk events with the most volume, every 10 minutes).",
  "「—」是没有读数，不是 0。加总偏离：不是负风险事件，最近 30 分钟没读到它的加总，或者报价不齐。未平仓量：Polymarket 没给这个事件的数。":
    '"—" means no reading, not 0. Set sums: not a negative-risk event, no sum read for it in the last 30 minutes, or incomplete quotes. Open interest: Polymarket gave no figure for the event.',
};
