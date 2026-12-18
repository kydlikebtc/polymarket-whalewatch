// 尾盘年化与加总偏离(app/yield/page.tsx,Coinglass 方向第三期 ④ G16 + G17,2026-11-11)的
// 字典分片。键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须
// 同值(lib/i18n/dict.test.ts)。「市场」「事件」「领先」「年化」「截止」「口径」「挑战期」
// 「UMA 投票中」「被质疑 · 等重新提议」「24h 成交」「流动性」「未平仓量」这些早就在别的
// 分片里了,这里不重复。
// 用词:尾盘 = endgame,卖一 / 买一 = ask / bid,买齐 / 卖齐 = buy all / sell all(和事件页的
// 「按卖一价买齐」一致),一整套 = a full set,展示价 = displayed price,吃单手续费 = taker
// fee,负风险 = negative-risk(标签上写 Neg-risk)。
export const DICT_YIELD: Record<string, string> = {
  尾盘年化与加总偏离: "Endgame yield & set sums",
  "研究读数 · 不是建议": "Research reading · not advice",
  "快定局的市场按卖一买进、拿到结算还能多拿几分，折成年化是多少；负风险事件把每个结果买齐或卖齐，和 $1 差多少。":
    "What a nearly decided market still pays if you buy at the ask and hold to resolution, as an annual rate; and how far buying or selling every outcome of a negative-risk event lands from $1.",
  "尾盘年化：领先一边按卖一买进、拿到结算的收益率（扣过吃单手续费），乘一年、除以离写明的截止还剩的时间（单利）。结算可能比截止晚，晚一天年化就低一截；押错了一边会亏掉几乎全部本金，年化不反映这个风险。":
    "Endgame yield: the return from buying the leading side at the ask and holding to resolution (after the taker fee), times a year, divided by the time left to the stated end (simple interest). Resolution can come later than the end, and every extra day lowers the annualized figure; if the leading side loses, almost all of the stake is gone, and the annualized figure does not show that risk.",
  "加总偏离：负风险事件（结果互斥、至多一个是 Yes）里每个结果的 Yes 按卖一买齐要花多少、按买一卖齐能收多少，和 $1 差多少，扣过手续费。只看最优价，那一档的量可能很少；能不能真按这个价成交，这一页不管。":
    "Set sums: in a negative-risk event (mutually exclusive outcomes, at most one resolves Yes), what buying every outcome's Yes at the ask costs and what selling every one at the bid brings in, against $1, after fees. Only the best prices count and there may be little size at them; whether you could actually trade at those prices is outside this page.",
  "尾盘表只算这一轮行情快照里的市场（24 小时成交最大的 1,000 个，每 5 分钟一轮，不含短周期盘）。卖一深度和负风险的加总是本站每 10 分钟读一次的。":
    "The endgame table covers only the markets in the current market snapshot (the 1,000 with the most 24-hour volume, refreshed every 5 minutes, without short-window markets). Ask depth and the negative-risk sums are read by this site every 10 minutes.",

  // 筛选条
  "品类：两张表和上面的指标只算这个品类的。品类下拉里的数是这一页列得出来的（这个离截止范围里的尾盘市场，加上负风险事件的组数）。":
    "Category: both tables and the figures above count only this category. The numbers in the category menu are what this page can list (endgame markets in the chosen time-to-end range, plus negative-risk sets).",
  "「只看自选」只管尾盘表：负风险的加总是按事件算的，自选的是一个个市场。":
    '"Watchlist only" applies to the endgame table only: negative-risk sums are per event, while the watchlist holds single markets.',
  "时间窗和最小金额这一页没有：年化看的是往后到截止，不是往回，也不按单笔金额筛。":
    "Window and minimum size do not apply here: the annualized figure looks forward to the end, not back, and nothing here is filtered by trade size.",

  // 指标
  尾盘市场: "Endgame markets",
  "其中 {n} 个在结算": "{n} resolving",
  "年化 10% 以上": "10%+ annualized",
  "扣过手续费，按卖一买进": "After fees, buying at the ask",
  负风险加总: "Negative-risk sums",
  "{n} 组": "{n} sets",
  "买一卖一都齐的 {n} 组": "{n} with every bid and ask quoted",
  扣费后还有偏离: "Gap left after fees",
  "最大 {edge}（一整套）": "Largest {edge} per set",
  "扣掉手续费，偏离多半就没了": "Fees usually eat the gap",

  // 尾盘表
  尾盘年化: "Endgame yield",
  "领先一边的展示价不低于 90¢、在收单、写明了截止时间的市场。买进价是那一边的卖一；收益 =（$1 − 买进价 − 手续费）÷（买进价 + 手续费）；年化 = 收益 × 365 天 ÷ 离截止还剩的时间。":
    "Markets whose leading side shows 90¢ or more, that are accepting orders and have a stated end time. The entry is that side's ask; return = ($1 − entry − fee) ÷ (entry + fee); annualized = return × 365 days ÷ time left to the end.",
  "默认只列离截止 1 天以上的：更短的，一点差价就折出几千 % 的年化，看不出什么。「全部」里有已经过了截止、在等结算的，它们没有年化，按收益排在后面。":
    'By default only markets at least a day from their end are listed: closer than that, a tiny spread annualizes into thousands of percent and tells you little. "All" adds markets past their end that are waiting to resolve; they have no annualized figure and sort after the rest, by return.',
  "结算进度和日历同一套：本站查的 UMA 结算记录优先（能看出那份提议是不是领先的这一边），没有就看 Polymarket 给的状态。提议不是结果。":
    "Resolution progress works as on the calendar: this site's own UMA resolution record comes first (it shows whether the proposal names the leading side); without it, the status Polymarket reports is used. A proposal is not the outcome.",
  离截止多久: "Time to end",
  "1 天以上": "1 day+",
  "7 天以上": "7 days+",
  "行情快照里 gamma 给的结算状态；本站没有跟踪这个市场的结算进度，不知道那份提议说的是哪一边。":
    "The resolution status gamma reports in the market snapshot. This site does not track this market's resolution, so it does not know which side the proposal names.",
  "本站查的 UMA 结算记录。提议不是结果，挑战期内还能被质疑。":
    "From the UMA resolution record this site looks up. A proposal is not the outcome; it can still be challenged during the challenge window.",
  提议五五开: "Proposed 50-50",
  提议的是另一边: "Proposal names the other side",
  "负风险盘：一个事件下几个互斥的结果之一，至多一个是 Yes。":
    "Negative-risk market: one of several mutually exclusive outcomes under one event, at most one of which resolves Yes.",
  负风险: "Neg-risk",
  "价格高的那一边和它的展示价。":
    "The side with the higher price, and its displayed price.",
  买进价: "Entry",
  "领先那一边的卖一（第二个结果领先时是 1 减第一个结果的买一），行情快照里 Polymarket 给的。":
    "The leading side's ask (when the second outcome leads, 1 minus the first outcome's bid), as Polymarket reports it in the market snapshot.",
  收益: "Return",
  "按买进价买一股、拿到结算的 $1 能多拿多少，扣过吃单手续费（一股 费率 × p × (1 − p)），除以买进花的钱。押错了一边就是几乎全亏，这个数不反映。":
    "What one share bought at the entry earns when it pays $1 at resolution, after the taker fee (rate × p × (1 − p) per share), divided by what you paid. If the leading side loses, almost all of it is gone; this number does not show that.",
  手续费不明: "Fee unknown",
  "手续费 {fee}/股": "Fee {fee}/share",
  离截止: "To end",
  "离写明的截止时间还有多久，按你这台设备的时区写日期。结算可能比截止晚：截止以后要有人提交结果，过了挑战期才算数。":
    "Time left to the stated end time; dates use your device's time zone. Resolution can come later than the end: after it, someone has to propose the outcome, and it only counts once the challenge window has passed.",
  在等结算: "Awaiting resolution",
  "收益 × 一年 ÷ 离截止还剩的时间（单利，不复投）。已经过了截止的没有年化。结算每晚一天，年化就低一截。":
    "Return × one year ÷ time left to the end (simple interest, no compounding). Markets past their end have no annualized figure. Every day resolution runs late lowers it.",
  "已经过了截止，在等结算：没有年化。":
    "Past its end and awaiting resolution: no annualized figure.",
  "手续费不明：算不出年化。": "Fee unknown: no annualized figure.",
  卖一深度: "Ask depth",
  "领先那一边从最优卖价往上 {c} 美分以内挂着多少钱（下面一行是最优卖价上的），本站每 10 分钟给年化最高的 300 个尾盘市场各读一次盘口。按这个价能买进的大概就这么多。":
    "How much is offered on the leading side within {c}¢ of the best ask (the line below is the amount at the best ask itself). Every 10 minutes this site reads the book of the 300 endgame markets with the highest annualized figure. That is roughly how much you could buy near this price.",
  "最近 30 分钟没读到这一边的盘口。":
    "No book for this side was read in the last 30 minutes.",
  "盘口读于 {time}，最优卖价 {ask}。": "Book read at {time}; best ask {ask}.",
  没人挂卖单: "No asks",
  "最优价 {usd}": "{usd} at best",
  "离截止 7 天以上的尾盘市场里，没有符合这些条件的。":
    "No endgame market at least 7 days from its end matches these filters.",
  "离截止 1 天以上的尾盘市场里，没有符合这些条件的。":
    "No endgame market at least a day from its end matches these filters.",
  看全部尾盘市场: "Show all endgame markets",
  "筛出来的市场里没有尾盘市场。":
    "None of the filtered markets is an endgame market.",
  "表里现在没有领先一边到了 90¢、还有卖一的市场。":
    "No market right now has a leading side at 90¢ or more with an ask.",
  "另有 {n} 个市场领先一边到了 90¢，却没有能用的卖一（没人挂，或者已经是 $1），不列。":
    "{n} more markets have a leading side at 90¢ or more but no usable ask (nobody is offering, or the ask is already $1), so they are not listed.",
  "卖一深度：那条循环还没跑过一轮，这一列先是空的。":
    "Ask depth: the loop has not finished a pass yet, so this column is empty for now.",
  "卖一深度：本站 {ago}读过一轮盘口（每 10 分钟一轮）。":
    "Ask depth: this site read the books {ago} (every 10 minutes).",
  "那条循环上一次跑成是 {time}（{ago}），超过 40 分钟没更新；30 分钟以前的盘口和加总不再列。":
    "The loop last finished a pass at {time} ({ago}) and has not updated for over 40 minutes; books and sums older than 30 minutes are no longer listed.",

  // 加总表
  加总偏离: "Set sums",
  "负风险事件：一个事件下几个互斥的结果，至多一个是 Yes；列出来的结果里有一个赢的话，一整套 Yes 到结算正好值 $1。买齐 = $1 − 卖一加总，卖齐 = 买一加总 − $1；「扣费后」再扣掉每个结果按自己费率的吃单手续费，取大的那一边。":
    'Negative-risk event: several mutually exclusive outcomes under one event, at most one of which resolves Yes; if one of the listed outcomes wins, a full set of Yes shares is worth exactly $1 at resolution. Buy all = $1 − ask sum, sell all = bid sum − $1; "After fees" also takes off each outcome\'s taker fee at its own rate and keeps the larger side.',
  "加进来的是没结束、已开放的结果；还没开放的占位选项不加。没有买一的结果按 0 算，所以卖齐是下限。允许以后再加选项的事件标了出来：一整套不一定值 $1。":
    "The sums cover outcomes that are still open and active; placeholder outcomes that have not opened are left out. Outcomes with no bid count as 0, so sell all is a lower bound. Events that allow new outcomes later are flagged: a full set there is not guaranteed to be worth $1.",
  "读的是行情快照里成交最大的 150 个负风险事件，本站每 10 分钟问一次 Polymarket，只用 30 分钟以内的读数。只看最优价，那一档挂了多少这里不管；同一个事件的详细报价在事件页上。":
    "This reads the 150 negative-risk events with the most volume in the market snapshot, asking Polymarket every 10 minutes and using only readings from the last 30 minutes. Only best prices count, not how much is offered at them; the event page has that event's full quotes.",
  "{n} 个结果": "{n} outcomes",
  "{n} 个缺买一或卖一": "{n} missing a bid or ask",
  "另有 {n} 个还没开放": "{n} more not open yet",
  "这个事件以后还能再加选项：加进来的选项赢了，现在这一套 Yes 就落空，一整套不一定值 $1。":
    "Outcomes can still be added to this event: if an added outcome wins, the current set of Yes shares pays nothing, so a full set is not guaranteed to be worth $1.",
  可再加选项: "Open to new outcomes",
  卖一加总: "Ask sum",
  "每个结果的 Yes 按卖一各买一股要花多少；下面一行是比 $1 少多少（买齐的偏离，没扣手续费）。有一个结果没有卖一就买不齐，是「—」。":
    'What buying one Yes share of every outcome at the ask costs; the line below is how far that is under $1 (the buy-all gap, before fees). If any outcome has no ask, the set cannot be bought and this shows "—".',
  "买齐 {edge}": "Buy all {edge}",
  买一加总: "Bid sum",
  "每个结果的 Yes 按买一各卖一股能收多少；下面一行是比 $1 多多少（卖齐的偏离，没扣手续费）。没有买一的结果按 0 算，所以这是下限。":
    "What selling one Yes share of every outcome at the bid brings in; the line below is how far that is over $1 (the sell-all gap, before fees). Outcomes with no bid count as 0, so this is a lower bound.",
  "卖齐 {edge}": "Sell all {edge}",
  扣费后: "After fees",
  "买齐、卖齐两边各扣掉每个结果的吃单手续费以后，大的那一个（一整套，1¢ = $0.01）。只看最优价，那一档的量可能很少。":
    "The larger of the buy-all and sell-all gaps after each outcome's taker fee (per full set, 1¢ = $0.01). Only best prices count; there may be little size at them.",
  "报价不齐，或者有结果的手续费读不懂。":
    "Quotes are incomplete, or an outcome's fee could not be read.",
  买齐: "Buy all",
  卖齐: "Sell all",
  展示价加总: "Displayed sum",
  "每个结果的展示价（Polymarket 页面上的那个价）加起来；不是能成交的价。":
    "The displayed prices of every outcome (the ones on Polymarket's page) added up; not prices you can trade at.",
  "展示价最高的那个结果。": "The outcome with the highest displayed price.",
  "整个事件的 24h 成交（Polymarket 给的）。":
    "24-hour volume of the whole event, as Polymarket reports it.",
  "整个事件的未平仓量（Polymarket 给的）。":
    "Open interest of the whole event, as Polymarket reports it.",
  "负风险事件的加总还没读过一轮：引擎启动后十来分钟出第一轮，之后每 10 分钟一轮。":
    "Negative-risk sums have not been read yet: the first pass comes about ten minutes after the engine starts, then one every 10 minutes.",
  "这个品类里最近 30 分钟没有读到负风险事件的加总。":
    "No negative-risk sum in this category was read in the last 30 minutes.",
  "最近 30 分钟没有读到负风险事件的加总。":
    "No negative-risk sum was read in the last 30 minutes.",
  "加总：那条循环还没跑过一轮。": "Sums: the loop has not finished a pass yet.",
  "加总：本站 {ago}读过一轮（成交最大的 150 个负风险事件，每 10 分钟一轮）。":
    "Sums: this site read them {ago} (the 150 negative-risk events with the most volume, every 10 minutes).",

  // 页脚
  "「—」是没有读数，不是 0。卖一深度：最近 30 分钟没读到那一边的盘口（只读年化最高的 300 个），或者领先的换了一边。加总：报价不齐，或者有结果的手续费读不懂。":
    '"—" means no reading, not 0. Ask depth: no book for that side in the last 30 minutes (only the 300 with the highest annualized figure are read), or the lead switched sides. Sums: quotes are incomplete, or an outcome\'s fee could not be read.',

  // 收益曲线和加总偏离条(图表化 V19,2026-11-13)
  尾盘收益曲线: "Endgame yield curve",
  "离截止（天）": "To end (days)",
  "年化（扣过手续费）": "Annualized (after fees)",
  "尾盘市场，面积是卖一往上 {c}¢ 以内挂的钱":
    "Endgame markets; area is the money offered within {c}¢ of the best ask",
  "提议被质疑、在 UMA 投票，或者提议的是另一边":
    "Proposal challenged, in a UMA vote, or for the other side",
  "只画了年化最高的 {n} 个，其余 {m} 个只在下面的表里。":
    "Only the {n} with the highest annualized figure are drawn; the other {m} are in the table below.",
  "{n} 个已经过了截止、在等结算，没有年化，没画。":
    "{n} are past their end time and waiting for settlement, with no annualized figure, so they are not drawn.",
  "{n} 个扣过手续费以后没有收益，或者手续费读不懂，没画。":
    "{n} have no return after fees, or a fee that could not be read, so they are not drawn.",
  "画的是下面那张尾盘表里的市场，跟着「离截止多久」、品类和只看自选走。横轴是离写明的截止时间还有几天，纵轴是按卖一买进、拿到结算、扣过手续费的单利年化，两根轴都按对数画：离截止越近，同样的差价折出的年化越高，所以点大多沿着一条从左上到右下的线。":
    "It draws the markets in the endgame table below, following “Time to end”, category and watchlist only. Across is how many days are left to the stated end time; up is the simple annualized return of buying at the best ask and holding to settlement, after fees. Both axes are logarithmic: the closer the end, the higher the same spread annualizes, so most points lie along a line from top left to bottom right.",
  "面积是领先那一边卖一往上 {c}¢ 以内挂着的钱，就是按差不多的价能买进多少；本站没读到盘口（或者读的不是现在领先的那一边）的画成最小的点。年化高、点又小的，多半只是挂着一点点。名字写在挂着至少 {d} 的点里年化最高的 {n} 个旁边。":
    "Area is the money offered on the leading side within {c}¢ of the best ask, so roughly how much can be bought near that price; a market whose book this site has not read (or read for the side that no longer leads) is the smallest dot. A high figure on a small dot is usually only a little on offer. Names are written next to the {n} highest among the points with at least {d} on offer.",
  "琥珀圈和表里琥珀色的标一样：提议被质疑、在 UMA 投票，或者提议的是另一边。悬停、点按或用方向键看一个市场；点一下（手机上点两下）在新标签页打开它的市场卡。只是展示，不是建议，不进信号与战绩。":
    "The amber ring matches the amber tags in the table: the proposal was challenged, is in a UMA vote, or is for the other side. Hover, tap or use the arrow keys to read a market; click it (tap twice on a phone) to open its market card in a new tab. Display only, not advice, not part of signals or the track record.",
  "没有符合筛选的尾盘市场。": "No endgame market matches the filters.",
  "这一批里没有算得出年化的市场。":
    "None of these markets has an annualized figure.",
  "尾盘收益曲线：{n} 个市场，横轴是离截止的天数，纵轴是扣过手续费的年化，两根轴都是对数，面积是卖一附近挂的钱。用左右方向键逐个查看，回车在新标签页打开市场卡。":
    "Endgame yield curve: {n} markets, days to end across, annualized return after fees up, both logarithmic, area the money offered near the best ask. Use the left and right arrow keys to step through them and Enter to open a market card in a new tab.",
  "买 {o} 的卖一": "Best ask for {o}",
  "收益（扣费）": "Return (after fees)",
  "卖一往上 {c}¢ 以内": "Within {c}¢ of the ask",
  没读到盘口: "No book read",
  "结算有争议，或者提议的是另一边":
    "Settlement disputed, or proposed for the other side",
  // -------- 持仓奖励(下一轮脑暴 W5,2026-12-11)。
  持仓奖励: "Holding rewards",
  "开了持仓奖励的市场：拿着仓位，Polymarket 每小时抽一次持仓市值（按中间价），按年化 {rate} 发奖励（{since} 起，官方会调）。这里按买进价买、按领先一边的展示价拿着折成年化；下面一行是和尾盘年化加起来。":
    "In markets with holding rewards, Polymarket samples position value (at the midpoint) once an hour and pays {rate} a year (since {since}; Polymarket adjusts it). Here it is annualized on the entry price, holding at the leading side's displayed price; the line below adds it to the endgame annualized return.",
  开了持仓奖励: "Holding rewards on",
  "合计 {pct}": "Total {pct}",
  没开: "Off",
  "行情快照看不出这个市场开没开持仓奖励。":
    "The market snapshot does not show whether this market has holding rewards.",
  "按 {buy} 买、{sell} 卖，一来一回的成本 {cost}/股；按中间价 {mid} 拿着，奖励年化 {apr}。":
    "Buy at {buy}, sell at {sell}: a round trip costs {cost} a share; held at the {mid} midpoint, rewards come to {apr} a year.",
  "缺买一或卖一，算不出来。": "No best bid or ask, so it cannot be worked out.",
  "第一个结果的展示价（Polymarket 页面上的那个价）。":
    "The first outcome's displayed price (the one on Polymarket's page).",
  买卖价差: "Bid-ask spread",
  "第一个结果的卖一减买一；两个结果的价差一样。":
    "The first outcome's best ask minus its best bid; both outcomes have the same spread.",
  买一: "Best bid",
  卖一: "Best ask",
  "缺买一或卖一。": "No best bid or ask.",
  奖励抵掉价差: "Days to earn back the spread",
  "按卖一买进、按买一卖掉一来一回的成本（价差加两边的吃单手续费），要拿多少天奖励才抵得掉；两个结果各一行。按现在的中间价算：价格越低的那一边，同样的钱拿到的奖励越少，要的天数越多。":
    "How many days of rewards it takes to earn back a round trip, buying at the best ask and selling at the best bid (the spread plus taker fees both ways); one line per outcome. Worked out at today's midpoint: the cheaper side earns less on the same money, so it takes more days.",
  "回本天数（第一个结果）": "Days to earn back (first outcome)",
  "回本天数（第二个结果）": "Days to earn back (second outcome)",
  "奖励年化（第一个结果）": "Reward per year (first outcome)",
  "奖励年化（第二个结果）": "Reward per year (second outcome)",
  "行情快照里还看不出哪些市场开了持仓奖励：部署以后下一轮快照（5 分钟内）就有；一直没有，是 Polymarket 不再给这个标记了。":
    "The market snapshot does not show yet which markets have holding rewards: the next snapshot after a deploy (within 5 minutes) will. If it never does, Polymarket has stopped sending the flag.",
  "筛出来的市场里没有开了持仓奖励的。":
    "None of the filtered markets has holding rewards.",
  "行情快照里现在没有开了持仓奖励的市场。":
    "No market in the snapshot has holding rewards right now.",
  "持仓奖励：开了 Holding Rewards 的市场，拿着仓位按年化 {rate} 领奖励（{since} 起，官方会调）。这里按公开的规则估，不是实际到账；奖励表写一来一回的成本要拿几天奖励才抵掉。":
    "Holding rewards: in markets with Holding Rewards, positions earn {rate} a year (since {since}; Polymarket adjusts it). These are estimates from the published rules, not payouts; the rewards table shows how many days of rewards a round trip takes to earn back.",
  "开了持仓奖励（Holding Rewards）的市场：拿着仓位，Polymarket 每小时随机抽一次持仓市值（按中间价），按年化 {rate} 发奖励（{since} 起；之前是 3.25%，官方会调），每天发一次，没有门槛。哪些市场开了，看 Polymarket 给的标记，本站行情快照每 5 分钟读一次。":
    "Markets with Holding Rewards: Polymarket samples each position's value (at the midpoint) at a random moment every hour and pays {rate} a year (since {since}; it was 3.25% before, and Polymarket adjusts it), once a day, with no minimum. Which markets qualify comes from Polymarket's own flag, read by this site's market snapshot every 5 minutes.",
  "「奖励抵掉价差」：按卖一买进、按买一卖掉一来一回的成本（价差加两边的吃单手续费），要拿多少天奖励才抵得掉，两个结果各一行。按现在的中间价算；价格越低的那一边奖励越少，要的天数越多。":
    "“Days to earn back the spread”: how many days of rewards it takes to cover a round trip, buying at the best ask and selling at the best bid (the spread plus taker fees both ways), one line per outcome. Worked out at today's midpoint; the cheaper side earns less, so it takes more days.",
  "只列行情快照里的市场（24 小时成交最大的 1,000 个），冷门的选项不在里面。奖励是 Polymarket 发的，这里只按公开的规则估，不是实际到账。":
    "Only markets in the snapshot (the 1,000 with the most 24h volume) are listed, so thinly traded options are missing. Polymarket pays the rewards; these are estimates from the published rules, not payouts.",
  "年化 {rate}（{since} 起）是 Polymarket 公布的，会调；尾盘表的「持仓奖励」一列是同一个数折到买进价上。":
    "The {rate} a year (since {since}) is Polymarket's published rate and can change; the endgame table's “Holding rewards” column is the same rate taken on the entry price.",
  "<1 天": "<1 d",
  ">10 年": ">10 yr",
  // 阶梯盘（Y12，T35）：事件页的隐含分布、/yield 的阶梯倒挂表、机会榜那一栏。
  "隐含分布（区间盘）": "Implied distribution (ranges)",
  "隐含分布（向上的门槛）": "Implied distribution (thresholds going up)",
  "隐含分布（向下的门槛）": "Implied distribution (thresholds going down)",
  "24 小时前的中位数": "Median 24h ago",
  永续现价: "Perp price",
  "隐含中位数 {m}，24 小时前 {m24}": "Implied median {m}, 24h ago {m24}",
  "；各格加总和 100% 差 {pp} 个百分点": "; the bins sum to 100% {pp} pp",
  各区间的价格: "Price of each range",
  "各门槛的价格，现在和 24 小时前": "Price at each threshold, now and 24h ago",
  "现在 {now}，24 小时前 {before}；买一 {bid}，卖一 {ask}":
    "Now {now}, 24h ago {before}; best bid {bid}, best ask {ask}",
  "盘口倒挂 {n} 对（扣过两边吃单手续费）":
    "Book inversions: {n} (after taker fees on both legs)",
  "买「{buy}」卖一 {ask}，卖「{sell}」买一 {bid}：每股 +{edge}（手续费 {fees}）":
    "Buy “{buy}” at the ask {ask}, sell “{sell}” at the bid {bid}: +{edge} a share (fees {fees})",
  "区间盘：几个区间互斥，价格就是市场给每个区间的概率。中位数是从低往高累加到 50% 的那一格。":
    "Ranges: the bins exclude each other, so each price is the market's probability for that bin. The median is the bin where the running total from the bottom reaches 50%.",
  "阈值盘：每格问「会不会到这个门槛」，门槛越远价格应该越低。中位数是价格穿过 50% 的门槛（相邻两格之间按直线插）。蓝点是 24 小时前，橙点是现在。":
    "Thresholds: each rung asks “will it reach this level”, so the further the level, the lower the price should be. The median is where the price crosses 50% (straight-line between neighbouring rungs). Blue dot = 24h ago, orange dot = now.",
  "倒挂按盘口算：更该贵的那格的卖一，低于更该便宜的那格的买一，扣掉两边吃单手续费后每股还剩钱，才算。只看最优价，挂了多少这里不管。":
    "Inversions use the book: the ask of the rung that should cost more is below the bid of the rung that should cost less, with money left per share after taker fees on both legs. Best prices only, not depth.",
  "{name} 永续现价 {px}（标在离它最近的那一格）。":
    "{name} perpetual at {px} (marked on the nearest rung).",
  "另有 {n} 格读不出门槛、或门槛重复，没画。":
    "{n} more rungs had no readable or a duplicate level and are not drawn.",
  "门槛单位跟着档位名（{a} … {b}）。":
    "Levels are in the units of the rung names ({a} … {b}).",
  "低于 {x}": "below {x}",
  "高于 {x}": "above {x}",
  阶梯倒挂: "Ladder inversions",
  "这个市场是一条门槛阶梯里盘口倒挂的一腿：更该贵的那格卖一低于更该便宜的那格买一，扣过两边手续费每股还剩多少。细节在 /yield 的阶梯倒挂表和事件页。":
    "This market is one leg of a book inversion in a threshold ladder: the rung that should cost more is offered below the bid of a rung that should cost less; the figure is what is left per share after both taker fees. Details in the ladder table on /yield and on the event page.",
  格数: "Rungs",
  向上的门槛: "Thresholds going up",
  向下的门槛: "Thresholds going down",
  "{n} 格": "{n} rungs",
  "买哪格、卖哪格": "Buy / sell legs",
  "按逻辑更该贵的那格（买它的卖一），和更该便宜的那格（卖它的买一）。":
    "The rung that should cost more (bought at its ask) and the rung that should cost less (sold at its bid).",
  买: "Buy",
  卖: "Sell",
  "买「{label}」{px}": "Buy “{label}” {px}",
  "卖「{label}」{px}": "Sell “{label}” {px}",
  扣费后每股: "Per share after fees",
  "买一 − 卖一 − 两边的吃单手续费，每股多少。只看最优价，挂了多少这里不管。":
    "Bid − ask − taker fees on both legs, per share. Best prices only, not depth.",
  手续费: "Fees",
  "手续费 {fee}": "fees {fee}",
  倒挂对数: "Pairs",
  "阶梯盘还没读过一轮：引擎启动后十来分钟出第一轮，之后每 10 分钟一轮，随加总偏离一起读。":
    "Ladders have not been read yet: the first pass comes about ten minutes after the engine starts, then every 10 minutes alongside the neg-risk sums.",
  "最近 30 分钟读到 {n} 条门槛阶梯，扣过手续费后一对倒挂都没有。这是常态：倒挂一出现，做市的很快就会抹平。":
    "{n} threshold ladders read in the last 30 minutes, with no inversion left after fees. That is normal: market makers close an inversion quickly.",
  "阶梯盘：同一个问题问了几个门槛（「会不会涨到 X」「会不会跌到 X」）。向上的门槛越高越难到，价格应该越低；向下的反过来。按逻辑更该贵的那格，卖一反而低于更该便宜的那格的买一，买前一格、卖后一格，扣掉两边的吃单手续费每股还剩钱，才算倒挂。":
    "Ladders ask one question at several levels (“will it rise to X”, “will it fall to X”). The higher an up-level, the harder to reach and the lower its price should be; down-levels the other way round. It is an inversion when the rung that should cost more is offered below the bid of the rung that should cost less, so buying one and selling the other leaves money per share after taker fees on both legs.",
  "门槛从 Polymarket 的档位名里读（「↑ 100,000」「↓ 60,000」）；读不出、重复的格不算。读的是这一页负风险加总那一步已经读到的事件，加上行情快照里成交最大的 60 个非负风险、至少两个市场的事件，每 10 分钟一轮，只用 30 分钟以内的读数。区间盘没有倒挂这一说，它的偏离在上面的加总偏离表里。":
    "Levels come from Polymarket's rung names (“↑ 100,000”, “↓ 60,000”); unreadable or duplicate rungs are skipped. Read: the events the neg-risk sum step already fetched, plus the 60 non-neg-risk events with at least two markets that trade most in the market snapshot, every 10 minutes; only readings from the last 30 minutes are used. Range ladders have no inversions; their gap shows in the sums table above.",
  "只看最优价，那一档挂了多少这里不管。两格的条件要真是包含关系（到了高的门槛一定也到了低的）两腿才没有风险；本站按档位名判断，结算条件以 Polymarket 市场规则为准。不是建议。":
    "Best prices only, not depth. The two legs are only riskless if one condition really contains the other (reaching the higher level means the lower one was reached too); this site judges by the rung names, and Polymarket's market rules decide settlement. Not advice.",
  "另有 {n} 对价格倒着，但有一边的手续费读不懂，没算进来。":
    "{n} more pairs were crossed but a fee on one leg could not be read, so they are not counted.",
};
