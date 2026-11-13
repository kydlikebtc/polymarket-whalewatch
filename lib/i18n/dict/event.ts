// 事件页(/event/[slug],第二轮 N3,2026-11-05)字典分片。键=中文原文,值=英文译文。
export const DICT_EVENT: Record<string, string> = {
  // 页头与口径
  "只展示 · 不是信号": "Display only · not a signal",
  数据从哪来: "Where the data comes from",
  "价格、成交额、事件级未平仓量：Polymarket gamma 的事件资料，最多晚 1 分钟。":
    "Prices, volume and event-level open interest: Polymarket's gamma event data, at most 1 minute old.",
  "大额流向：大单流的 24 小时单笔 ≥$10k 窗口，最多晚 20 秒；单笔 $10k 以下的看不到。":
    "Large-fill flow: the Large trades 24-hour window of single fills ≥$10k, at most 20 seconds old. Fills under $10k are not in it.",
  "聪明钱持仓：本站每小时的持仓快照，只覆盖聪明钱池。":
    "Smart-money holdings: this site's hourly holdings snapshot, which covers only the smart-money pool.",
  "子市场的未平仓量：引擎每天 UTC 0 点后拍的快照，和前一天比。":
    "Sub-market open interest: the engine's daily snapshot taken after 00:00 UTC, compared with the day before.",
  "本站告警：近 30 天本站发过的告警。":
    "Site alerts: the alerts this site sent in the last 30 days.",
  "这一页不发告警、不进战绩，也不改任何公开数字。":
    "This page sends no alerts, is not part of any record and changes no public number.",
  "在 Polymarket 打开这个事件": "Open this event on Polymarket",
  "负风险事件：结果互斥，至多一个是 Yes":
    "Negative-risk event: the outcomes are mutually exclusive and at most one resolves Yes",
  负风险事件: "Negative-risk event",
  "{n} 个子市场": "{n} sub-markets",
  没找到这个事件: "Event not found",
  这不是一个有效的事件短名: "This is not a valid event slug",
  去市场卡搜索: "Search on the market card",
  "事件短名是 polymarket.com/event/ 后面那一段。也可以在市场卡粘贴链接，事件下有几个市场时会给出事件页的入口。":
    "The event slug is the part after polymarket.com/event/. You can also paste a link into the market card; when the event has several markets it links to the event page.",

  // 入口(市场卡页头、市场卡落地页)
  事件页: "Event page",
  这个市场所在事件的子市场并排看:
    "See every sub-market of this market's event side by side",
  并排看整个事件: "See the whole event side by side",
  "这个事件的子市场并排看：价格加总、24 小时大额流向、持仓、未平仓量、告警":
    "Every sub-market of this event side by side: price sum, 24-hour large-fill flow, holdings, open interest and alerts",

  // 钱包读数标签
  白名单: "Whitelist",
  池内: "In pool",
  候选: "Candidate",
  做市: "Market maker",
  "交易过 ≥1000 个市场的做市机器人":
    "A market-making bot that has traded in ≥1,000 markets",

  // KPI
  价格加总: "Price sum",
  "按卖一价买齐 {a} · 按买一价卖齐 {b}":
    "Buy every outcome at the ask {a} · sell every outcome at the bid {b}",
  "{n} 个子市场盘口缺一边，不算可成交的加总":
    "{n} sub-markets are missing one side of the book, so no executable sum",
  "按盘口买齐每个结果不到 100%，或卖齐超过 100%。手续费与深度没算，只说明盘口此刻对不齐。":
    "Buying every outcome at the ask costs under 100%, or selling every outcome at the bid brings in over 100%. Fees and depth are not counted; it only says the books are out of line right now.",
  "盘口加总跨过 100%": "Book sum crosses 100%",
  "{n} 个占位结果还没开盘、没有价格，加起来本来就可能不到 100%":
    "{n} placeholder outcomes have not opened and have no price, so the sum can fall short of 100% by design",
  "24h 成交额": "24h volume",
  "开盘以来 {v}": "{v} since launch",
  "gamma 事件级读数 · 此刻": "gamma event-level reading · now",
  "24h 大额净流": "24h large net flow",
  这次没取到: "Not fetched this time",
  "{n} 笔 ≥$10k · {w} 个钱包": "{n} fills ≥$10k · {w} wallets",
  "现值 {v}": "Value {v}",
  池内没有算得上的仓位: "No countable positions in the pool",

  // 01 子市场并排
  子市场并排: "Sub-markets side by side",
  "{n} 个进行中 · {m} 个已结束": "{n} open · {m} ended",
  这个事件还没有开盘的子市场: "This event has no open sub-markets yet",
  子市场: "Sub-market",
  "买一 / 卖一": "Bid / Ask",
  大额净流: "Large net flow",
  "告警 30 天": "Alerts 30d",
  收起已结束的子市场: "Hide ended sub-markets",
  "显示已结束的 {n} 个子市场": "Show ended sub-markets ({n})",
  已结束: "Ended",
  无: "None",
  "{n} 个 · {o}": "{n} · {o}",
  "{d}（UTC）快照": "{d} (UTC) snapshot",
  "价格是第一个结果（Yes）那本盘口的中间价，下面一行是 24 小时变动；买一 / 卖一是同一本盘口。":
    "Price is the midpoint of the first outcome's (Yes) order book, with the 24-hour change under it; bid / ask come from the same book.",
  "大额净流 = 近 24 小时单笔 ≥$10k 的买入 − 卖出，写的是净额最大的那个结果。":
    "Large net flow = buys − sells of single fills ≥$10k over the last 24 hours, shown for the outcome with the largest net.",
  "负风险事件：至多一个结果是 Yes，价格加总见上方。未平仓量跟着价格动，增减只作参考。":
    "Negative-risk event: at most one outcome resolves Yes; the price sum is above. Open interest moves with price, so its change is for reference only.",
  "不是负风险事件：子市场之间不互斥，价格不加总。":
    "Not a negative-risk event: the sub-markets are not mutually exclusive, so prices are not summed.",
  "— = 取不到：没有报价、这次没取到成交窗口，或本地没有这个市场的未平仓量读数。":
    "— = unavailable: no quote, the fill window was not fetched this time, or there is no local open-interest reading for this market.",
  "另有 {n} 个占位结果还没开盘，没有列出。":
    "{n} placeholder outcomes have not opened yet and are not listed.",
  "另有 {n} 个子市场超出单页上限，没有列出。":
    "{n} more sub-markets are past the page limit and are not listed.",

  // 02 24 小时大额流向
  "24 小时大额流向": "24-hour large-fill flow",
  "单笔 ≥{v} · 与大单流同一个窗口":
    "Single fills ≥{v} · same window as Large trades",
  "这次没取到 24 小时大额成交":
    "The 24-hour large fills could not be fetched this time",
  "上游没答上来，其余几块不受影响。":
    "The upstream API did not answer; the other sections are unaffected.",
  "近 24 小时这个事件没有单笔 ≥$10k 的成交":
    "No single fill ≥$10k on this event in the last 24 hours",
  "窗口在分页上限处截断：只覆盖 {time} 之后，下面的合计是下界。":
    "The window stopped at the paging limit and covers only {time} onward, so the totals below are lower bounds.",
  子市场数: "Sub-markets",
  净额: "Net",
  主要的腿: "Main legs",
  "还有 {n} 条": "{n} more",
  最近一笔: "Last fill",
  "一行是一个钱包在整个事件里的合计：碰了几个子市场、买卖各多少。净额 = 买入 − 卖出（现金流口径），买哪个结果都算买入，不按 Yes / No 互相对冲。一条腿是一个子市场的一个结果，各自的净额见「主要的腿」。只列买卖合计最大的 {n} 个钱包；单笔 $10k 以下的拆单不在这个窗口里，按市场看拆单累计页。":
    "Each row is one wallet's total across the whole event: how many sub-markets it touched and how much it bought and sold. Net = buys − sells (cash-flow basis): buying any outcome counts as a buy, and Yes and No are not netted against each other. A leg is one outcome of one sub-market, and each leg's net is under Main legs. Only the {n} wallets with the largest buy + sell totals are listed. Split buys under $10k per fill are not in this window; the accumulation page covers them per market.",

  // 03 聪明钱持仓
  "池内钱包 · 快照 {ago}": "Pool wallets · snapshot {ago}",
  "池内钱包 · 每小时快照": "Pool wallets · hourly snapshot",
  "持仓快照已经 {ago} 没更新，下面是那时的仓位。":
    "The holdings snapshot has not updated since {ago}; below are the positions as of then.",
  "引擎每小时给聪明钱池拍一次持仓，第一张拍好以后这里就有。":
    "The engine snapshots the smart-money pool's positions every hour; this fills in once the first snapshot is taken.",
  池内钱包在这个事件里没有算得上的仓位:
    "Pool wallets hold no countable positions in this event",
  一边: "Side",
  现值: "Value",
  市值最大的几个: "Largest holders",
  "与持仓榜同一张快照，只覆盖本站的聪明钱池。一个钱包在一个市场只算一边；两边仓位差不多大的算对冲，不计入。浮动盈亏按快照时的现价，不含手续费。":
    "The same snapshot as the holdings board, covering only this site's smart-money pool. A wallet counts on one side per market; one holding both sides at a similar size is a hedge and is left out. Unrealized P/L uses the price at snapshot time, before fees.",

  // 04 本站告警
  本站告警: "Site alerts",
  "近 {d} 天 · {n} 条": "Last {d} days · {n} alerts",
  "近 30 天本站没有在这个事件上发过告警":
    "This site sent no alerts on this event in the last 30 days",
  "只列最近 {n} 条；每个子市场的条数见 01 段。":
    "Only the latest {n} are listed; section 01 has the count per sub-market.",
  // 结果走势(图表化 V9)
  结果走势: "Outcome trend",
  "近 7 天，一小时一个读数": "Last 7 days, one reading an hour",
  "各结果 Yes 的价格": "Yes price of each outcome",
  "价格加总（{n} 个结果）": "Price sum ({n} outcomes)",
  各结果的现价: "Current price of each outcome",
  "这个结果近 7 天没有走势读数":
    "No trend readings for this outcome in the last 7 days",
  "点一下把这条线挑出来，再点一下还原":
    "Click to pick out this line; click again to restore",
  "近 7 天各结果 Yes 的价格，一小时一个读数{sum}。用左右方向键逐小时查看。":
    "Yes price of each outcome over the last 7 days, one reading an hour{sum}. Use the left and right arrow keys to step through the hours.",
  "，下面一格是价格加总": ", with the price sum underneath",
  "（还没走完）": "(still running)",
  "这些结果近 7 天没有走势读数。":
    "None of these outcomes has trend readings in the last 7 days.",
  "每条线是一个结果 Yes 的价格，一小时一个读数（那一小时的收盘）：进过本站行情快照（成交最大的 1,000 个市场）的读本站的快照，其余的按现价从高到低最多读 {n} 个上游，一个市场读一次。":
    "Each line is one outcome's Yes price, one reading an hour (that hour's close): outcomes that have been in this site's market snapshot (the 1,000 largest markets by volume) come from that snapshot, and for the rest up to {n}, highest price first, are read from upstream, once per market.",
  "另有 {n} 个结果没有画线。": "{n} more outcomes have no line.",
  "价格加总没画：有 {n} 个结果没有读数，它们现在的价格合计 {p}，差得太多。":
    "The price sum is not drawn: {n} outcomes have no readings and their current prices add up to {p}, too much to leave out.",
  "价格加总是全部结果 Yes 价格之和，负风险事件至多一个结果是 Yes，所以应该在 100% 附近；偏得多就去尾盘年化页看加总偏离。哪个小时少了一个结果的读数就断开。":
    "The price sum adds up every outcome's Yes price. In a neg-risk event at most one outcome is Yes, so it should sit near 100%; when it drifts far, the yield page shows the set-sum gap. The line breaks in any hour that misses an outcome's reading.",
  "有 {n} 个结果没有读数（现价合计 {p}），没算进去。":
    "{n} outcomes have no readings (current prices adding up to {p}) and are left out.",
  "有 {n} 个结果的上游价格这次没取到，过几分钟再试。":
    "The upstream price of {n} outcomes could not be read this time; try again in a few minutes.",
  "只是展示，不进信号与战绩。":
    "Display only, never used for signals or the record.",
};
