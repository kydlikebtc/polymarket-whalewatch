// 新盘雷达页（app/new/，Y13，T36，2026-12-18）的字典分片。
// 键=中文原文，值=英文译文。这里只放别的分片里没有的键：同一个键在两个分片里必须同值（lib/i18n/dict.test.ts）。
// 用词：新盘 = new market（页名 New markets），首批大单 = first big trades，上线 = went live / launch，
// 实时推送 = live feed，第一小时 = first hour。
export const DICT_NEW_MARKETS: Record<string, string> = {
  新盘雷达: "New markets",
  新盘: "New markets",
  "Polymarket 新上线的市场，谁先进场：上线后的首批大单、进场的新钱包、第一小时的价格怎么走。":
    "Markets that just went live on Polymarket and who got in first: the first big trades after launch, the new wallets that came in, and how the price moved in the first hour.",
  "新盘是本站从 Polymarket 市场实时推送（new_market）里看到的上线时刻；本站没连着的那段时间上线的市场不在这里。5 分钟、15 分钟、整点、4 小时这类短周期涨跌盘一天上千个，不列。":
    "A new market's launch time is when this site saw it in Polymarket's live market feed (new_market); markets that went live while this site was not connected are not here. Short up/down markets (5-minute, 15-minute, hourly, 4-hour) number over a thousand a day and are not listed.",
  "首批大单是本站告警门槛以上的成交（和首页大单流同一份），不是全部成交；进场的新钱包只数打出这些大单的钱包：第一笔活动离这一笔不到 7 天，或到现在一共只做过不超过 5 个市场。没读过年龄的钱包不算，所以是下限。":
    "First big trades are trades above this site's alert floor (the same ones as the home page's big-trade feed), not every trade. New wallets counts only the wallets behind those trades whose first activity was less than 7 days before the trade, or that have traded 5 markets or fewer to date. Wallets whose age was never read are not counted, so it is a lower bound.",
  "第一小时的价格是首个结果（一般是 Yes）每分钟的买一卖一中间价（价差超过 10¢ 时用成交价），价不变就没有新读数，往后补齐；本站没跟上的，用行情快照的 5 分钟线补（只有进过全站前 1,000 的市场才有）。":
    "The first-hour price is the first outcome's (usually Yes) mid between best bid and best ask each minute (the last trade when the spread is over 10¢); an unchanged price sends no new reading, so it carries forward. When this site missed it, the 5-minute line from the market snapshot fills in (only for markets that made the site-wide top 1,000).",
  "只陈述读数，不推断意图。不进战绩，不是交易建议。":
    "Readings only, no guess at intent. Not counted toward the record; not trading advice.",
  "24 小时内共 {n} 笔 · {usd}": "{n} in 24 hours · {usd}",
  上线第一小时的价格走势: "Price in the first hour after launch",
  还在记: "still recording",
  "5 分钟线": "5-minute line",
  "最近 6 小时": "Last 6 hours",
  有首批大单的: "With first big trades",
  "上线 24 小时内": "Within 24 hours of launch",
  实时推送: "Live feed",
  状态过旧: "Status stale",
  连着: "Connected",
  重连中: "Reconnecting",
  "这次从 {time} 开始听": "Listening since {time}",
  没有连接状态: "No connection status",
  新盘首批大单推送: "New-market alerts",
  新上线的市场: "Newly listed markets",
  "按上线时刻倒序，最多 200 个。「新钱包 / 钱包」数的是打出首批大单的钱包。点市场名看市场卡。":
    "Newest launch first, up to 200. New wallets / wallets counts the wallets behind the first big trades. Click a market for its market card.",
  全部新盘: "All new markets",
  只看有大单的: "With big trades only",
  "这段时间没有记到新盘：引擎还没开这条实时推送，或刚开不久。":
    "No new markets recorded in this window: the engine has not opened the live feed yet, or opened it only recently.",
  "这段时间没有符合筛选的新盘。":
    "No new markets match the filters in this window.",
  上线: "Launched",
  首批大单: "First big trades",
  "新钱包 / 钱包": "New wallets / wallets",
  第一小时: "First hour",
  "24 小时成交": "24h volume",
  "上线 {n} 分钟": "{n} min after launch",
  "上线 {n} 小时": "{n} h after launch",
};
