// 永续页（app/perps，Y6 / T27，2026-12-17）的字典分片。键=中文原文，值=英文译文。
// 别的分片里已有的键（品类、全部、加密、指数、其他、每小时、近 7 天、24h 成交……）不重复放；
// 「多」在别处是 More，所以方向标签用「多头 / 空头」。
// 用词：标记价 = mark price，指数价 = index price，未平仓 = open interest，资金费率 = funding rate，
// 大户 = largest positions / whales，只能平仓 = close-only。
export const DICT_PERPS: Record<string, string> = {
  // 品类（lib/perps/categories.ts 的 PERPS_CATEGORY_LABEL）
  美股: "US equities",
  "Pre-IPO": "Pre-IPO",
  商品: "Commodities",
  // 结算间隔（app/perps/perpsView.ts 的 fundingIntervalKey）
  "每 {n} 小时": "every {n} hours",
  "每 {n} 分钟": "every {n} minutes",

  // ---- 总表（app/perps/page.tsx）
  永续总表: "Perpetuals",
  品种: "Instrument",
  "最高 {n} 倍": "up to {n}×",
  "上游把这个品种设成只能平仓：不能开新仓，已有的仓位可以平。":
    "Upstream has set this instrument to close-only: no new positions, existing ones can be closed.",
  只能平仓: "Close-only",
  标记价: "Mark price",
  "上游的标记价（算盈亏和清算用的价），每分钟读一次。":
    "Upstream's mark price (the price used for P/L and liquidation), read every minute.",
  "现在的标记价对 60 分钟前那一分钟的标记价；那一分钟没读到就往前找最多 5 分钟，再没有是「—」。":
    "Mark price now against the mark price in the minute 60 minutes ago; if that minute was not read, up to 5 minutes earlier, otherwise “—”.",
  "现在的标记价对 24 小时前那一分钟的标记价，找法同 1h 涨跌。本站记录不满 24 小时的时候是「—」。":
    "Mark price now against the minute 24 hours ago, looked up the same way as the 1h change. “—” until this site has 24 hours of readings.",
  未平仓: "Open interest",
  "未平仓合约数 × 标记价，美元。下面一行是和 24 小时前比的变化（找法同 24h 涨跌）。":
    "Open contracts × mark price, in dollars. The line below is the change from 24 hours ago (looked up like the 24h change).",
  "上游统计的这个品种近 24 小时成交额，本站每 5 分钟读一次；15 分钟没读到就是「—」，不显示旧数。":
    "Upstream's 24-hour volume for this instrument, read every 5 minutes; “—” if not read for 15 minutes, never an old figure.",
  资金费率: "Funding rate",
  "上游给的当期资金费率，正的是多头付给空头、负的是空头付给多头。下面一行是年化：每期费率 × 一年的期数（每小时一期就是 × 8,760），不算复利。":
    "Upstream's current funding rate: positive means longs pay shorts, negative means shorts pay longs. The line below is annualized: rate per period × periods per year (× 8,760 for hourly), not compounded.",
  "没读到结算间隔，按每小时一期算年化。":
    "Funding interval not read: annualized as one period per hour.",
  "结算间隔：{iv}": "Funding interval: {iv}",
  "年化 {v}": "{v} annualized",
  多空人数: "Long / short accounts",
  "上游行情里的持多、持空账户数。上游文档没写这两个数，读不到是「—」。":
    "Accounts holding long and short, from upstream's tickers. Upstream's docs do not list these two numbers; “—” when absent.",
  "多 / 空": "Long / short",
  大户多空: "Whales long / short",
  "最近一轮大户仓位里（本站每 5 分钟读一次上游的大户仓位榜），这个品种多头、空头的名义价值合计。这一轮这个品种没有读到是「—」。":
    "Total notional of long and short positions in this instrument in the latest round of largest positions (read from upstream's largest-positions board every 5 minutes). “—” if this instrument was not read in that round.",
  "标记 / 指数偏离": "Mark vs index",
  "标记价相对指数价（多个现货来源的参考价）偏离多少。偏得多说明合约价和现货价拉开了。":
    "How far the mark price is from the index price (a reference price from several spot sources). A wide gap means the contract has moved away from spot.",
  "数全部来自 Polymarket 永续合约公开的行情接口：本站每分钟读一次行情，每 5 分钟读一次每个品种的大户仓位和 24 小时统计，每小时读一次品种信息，每天读一次全站统计。":
    "Everything comes from Polymarket's public perpetuals market data: tickers every minute, each instrument's largest positions and 24-hour statistics every 5 minutes, instrument info every hour and exchange statistics once a day.",
  "1h、24h 涨跌和未平仓变化是拿本站自己记下的分钟读数比的，本站开始记录不满 24 小时的品种是「—」。":
    "The 1h and 24h changes and the open-interest change compare this site's own minute readings, so they are “—” for an instrument recorded for less than 24 hours.",
  "品类用上游给的（加密、美股、商品、指数），未上市公司单列 Pre-IPO；上游没给品类的归「其他」。已下架的品种不列。":
    "Categories are upstream's (crypto, US equities, commodities, index), with private companies split out as Pre-IPO; an instrument without one goes under Other. Delisted instruments are not listed.",
  "这一页不发告警、不进战绩，这一页的数也不进数据接口和 CSV 导出（永续数据里只有爆仓进了数据接口）。":
    "This page sends no alerts and feeds no record, and its figures are not in the data API or CSV exports (of the perpetuals data, only liquidations are in the data API).",
  "Polymarket 永续合约的全部品种：价格、涨跌、未平仓、资金费率和大户多空，点品种名看历史曲线和大户仓位。":
    "Every Polymarket perpetual: price, change, open interest, funding and whales long vs short. Click an instrument for its history and largest positions.",
  "还没有永续行情。引擎的永续采集循环启动后大约 1 分钟出第一轮，之后每分钟一轮。":
    "No perpetuals data yet. The engine's perpetuals collector writes its first round about a minute after it starts, then every minute.",
  "永续行情停在 {ago}，表里是那一刻的数。采集恢复之后这里会自己接上。":
    "Perpetuals data stopped {ago}; the table shows that moment. It picks up again once collection resumes.",
  各品种合计: "All instruments",
  未平仓合计: "Total open interest",
  "{n} 个品种": "{n} instruments",
  一天手续费: "Fees, one day",
  "{day}（UTC）全站": "Exchange-wide, {day} (UTC)",
  还没读到全站统计: "No exchange statistics read yet",
  本周盈亏榜账户: "Accounts on weekly P/L board",
  "上游周榜上的账户数，{day} 读":
    "Accounts on upstream's weekly board, read {day}",
  每天读一次: "Read once a day",
  "这个品类现在没有品种。": "No instruments in this category right now.",
  "「—」是没有读数，不是 0。带 * 的年化是没读到结算间隔、按每小时一期算的。":
    "“—” means no reading, not 0. An annualized rate marked * assumes one period per hour because the funding interval was not read.",
  "行情 {ago}；大户仓位 {round}。":
    "Market data {ago}; largest positions {round}.",

  // ---- 品种页（app/perps/PerpsInstrument.tsx）
  "标记价（每段收盘）": "Mark price (close of each period)",
  "未平仓（美元）": "Open interest (USD)",
  "资金费率（每期）": "Funding rate (per period)",
  账户: "Account",
  "上游榜第 {n}": "#{n} upstream",
  多头: "Long",
  空头: "Short",
  名义价值: "Notional",
  "仓位合约数 × 标记价，美元。": "Position contracts × mark price, in dollars.",
  开仓均价: "Entry price",
  未实现盈亏: "Unrealized P/L",
  杠杆: "Leverage",
  "上游大户仓位榜给的杠杆；没给是「—」。":
    "Leverage as given by upstream's largest-positions board; “—” when not given.",
  "曲线是本站自己记下的小时读数：每小时最后一分钟的标记价、未平仓和资金费率。本站没读到的小时断开，不是 0。":
    "The curves are this site's own hourly readings: the mark price, open interest and funding rate in each hour's last minute. Hours this site did not read break the line; they are not 0.",
  "大户仓位来自上游的大户仓位榜，本站每 5 分钟读一轮；这里列最近一轮名义价值最大的 {n} 个。":
    "Largest positions come from upstream's largest-positions board, read every 5 minutes; this lists the {n} largest by notional in the latest round.",
  "1h {a} · 24h {b}": "1h {a} · 24h {b}",
  "24h {v}": "24h {v}",
  "持多 {l} 人 · 持空 {s} 人": "{l} long · {s} short accounts",
  历史曲线: "History",
  "本站从 {time} 开始记这个品种。":
    "This site has recorded this instrument since {time}.",
  "本站还没有这个品种的小时读数：采集满一个整点小时后出第一段。":
    "No hourly readings for this instrument yet: the first period appears after a full clock hour of collection.",
  "{name} 的标记价、未平仓和资金费率，{n} 段里读到 {read} 段。用左右方向键逐段查看。":
    "{name} mark price, open interest and funding rate, {read} of {n} periods read. Use the left and right arrow keys to step through.",
  这一段本站没读到: "Not read by this site in this period",
  "标记价 {v}": "Mark price {v}",
  "资金费率 {v}": "Funding rate {v}",
  "大户仓位前 {n}": "Top {n} positions",
  "还没读过大户仓位：采集循环每 5 分钟读一轮。":
    "Largest positions not read yet: the collector reads a round every 5 minutes.",
  "最近一轮没有读到这个品种的大户仓位。":
    "This instrument's largest positions were not read in the latest round.",
  "大户仓位读于 {ago}。": "Largest positions read {ago}.",

  // ---- 资金费率看板（app/perps/funding/page.tsx，Y7 / T28）
  资金费率看板: "Funding rates",
  "看 {name} 的费率曲线": "Show {name}'s funding curve",
  "{name}：{n} 小时里读到 {read} 小时，绝对值最大的一小时 {peak}":
    "{name}: {read} of {n} hours read, most extreme hour {peak}",
  本站没读到: "not read by this site",
  每期费率: "Rate per period",
  "资金费率是永续合约多空双方之间定期互付的费用：费率为正时多头付给空头，为负时空头付给多头。Polymarket 永续每小时结算一期，这里的「每期」就是每小时。":
    "Funding is the payment longs and shorts on a perpetual make to each other at fixed times: when the rate is positive longs pay shorts, when negative shorts pay longs. Polymarket perpetuals settle funding every hour, so “per period” here means per hour.",
  "排行用上游行情里的当期费率，本站每分钟读一次。热力格和曲线读本站自己记的小时表：每个整点小时记最后一次读到的费率；本站没读到的小时用上游的资金费率结算记录补（第一次见到一个品种时往回补 30 天），两边都没有的画成斜线格，不当成 0。":
    "The rankings use the current rate from upstream's market data, read every minute. The heat grid and the curve read this site's own hourly table: the last rate read in each clock hour; hours the site did not read are filled from upstream's funding settlement records (backfilled 30 days the first time an instrument is seen), and hours with neither are hatched, never taken as zero.",
  "年化是每期费率 × 一年的期数，不算复利，只是换个单位方便比，不是收益承诺。":
    "Annualized is the rate per period × periods per year, not compounded; it is only a unit for comparison, not a promised return.",
  "这一页不发告警、不进战绩。资金费率提醒是个人规则，在个人页「监控规则」里设，付费档可用，站点开关默认关。":
    "This page sends no alerts and feeds no record. The funding-rate alert is a personal rule set under Monitoring on your account page, for the paid tier, and its site switch starts off.",
  "哪些永续品种的资金费率最极端，以及最近 7 天每小时怎么变的。点热力格左边的品种名看它的曲线。":
    "Which perpetuals have the most extreme funding rates, and how they moved hour by hour over the last 7 days. Click an instrument name on the left of the grid to see its curve.",
  正费率最高: "Highest positive funding",
  "多头付给空头。前 {n} 个。": "Longs pay shorts. Top {n}.",
  "现在没有正费率的品种。": "No instrument has positive funding right now.",
  负费率最深: "Deepest negative funding",
  "空头付给多头。前 {n} 个。": "Shorts pay longs. Top {n}.",
  "现在没有负费率的品种。": "No instrument has negative funding right now.",
  每小时费率热力: "Hourly funding heat grid",
  "近 48 小时": "Last 48 hours",
  "正（多付空）": "positive (longs pay)",
  "负（空付多）": "negative (shorts pay)",
  "颜色越深绝对值越大，到 {cap} 最深。":
    "Deeper means a larger absolute rate, deepest at {cap}.",
  "本站记录始于 {time}，更早的小时是斜线格。右边一列是这段时间绝对值最大的一小时。":
    "This site's record starts at {time}; earlier hours are hatched. The right-hand column is the most extreme hour in the window.",
  "本站还没有整点小时的读数。": "This site has no clock-hour readings yet.",
  "还没有品种。": "No instruments yet.",
  最极端: "Extreme",
  "各品种每小时资金费率，{n} 小时":
    "Hourly funding rate per instrument, {n} hours",
  "{name} 的费率曲线": "{name} funding curve",
  费率曲线: "Funding curve",
  品种页: "Instrument page",
  "近 7 天，每小时一段。本站从 {time} 开始记这个品种。":
    "Last 7 days, one segment per hour. This site started recording this instrument at {time}.",
  "还没有费率读数：采集满一个整点小时后出第一段。":
    "No funding readings yet: the first segment appears after one full clock hour of collection.",
  "{name} 近 7 天每小时的资金费率，{n} 段里读到 {read} 段。用左右方向键逐段查看。":
    "{name} hourly funding rate over the last 7 days, {read} of {n} segments read. Use the arrow keys to step through.",
  "资金费率提醒：费率绝对值超过门槛（默认每小时 {pct}%）时通知你，同一品种 6 小时内只通知一次。在个人页「监控规则」里设。":
    "Funding-rate alert: you are notified when the absolute rate passes your threshold (by default {pct}% an hour), at most once per instrument every 6 hours. Set it under Monitoring on your account page.",
  去设置: "Set it up",
  "行情 {ago}。": "Market data {ago}.",

  // ---- 永续大户仓位（app/perps/whales/page.tsx，Y8 / T29）
  "上游仓位榜给的杠杆；没给是「—」，按杠杆过滤时不算进去。":
    "Leverage as given on upstream's position board; “—” when not given, and such positions are left out when filtering by leverage.",
  开仓价: "Entry",
  "这个仓位的平均开仓价。下面一行是品种现在的标记价。":
    "The position's average entry price. Below it, the instrument's current mark price.",
  "标记 {v}": "mark {v}",
  "仓位合约数 × 标记价，美元。下面一行是合约数。":
    "Position contracts × mark price, in USD. Below it, the number of contracts.",
  "上游给的未实现盈亏，美元。下面一行是占名义价值的比例（不是占保证金的收益率）。":
    "Unrealized P&L as given upstream, in USD. Below it, its share of notional (not a return on margin).",
  永续大户仓位: "Perps whale positions",
  "仓位来自 Polymarket 永续公开的大户仓位榜：本站每 5 分钟把每个品种读一轮，每个品种上游只给前 1,000 仓。这里是最近一轮，全站各品种按名义价值排。":
    "Positions come from Polymarket perpetuals' public position board: this site reads every instrument once every 5 minutes, and upstream gives the top 1,000 positions per instrument. This is the latest round, all instruments ranked by notional.",
  "开平仓是拿相邻两轮比出来的：之前没有现在有是开仓，同一方向多了或少了 10% 以上是加仓或减仓，之前有现在没有是平仓，方向变了是反手。":
    "Opens and closes come from comparing two consecutive rounds: absent before and present now is an open, 10% more or less on the same side is an add or a trim, present before and absent now is a close, and a change of side is a flip.",
  "防误报：某个品种在这一轮或上一轮没读全，这个品种这一轮不出任何事件；上游的仓位多于 1,000 时，一个仓位挤进或掉出前 1,000 会看起来像开仓或平仓，所以那时开仓、平仓只认名义价值 ≥ $50,000 且 ≥ 第 1,000 名两倍的仓位。":
    "Against false alarms: an instrument not read in full in this round or the last gets no events this round; when upstream has more than 1,000 positions, moving in or out of the top 1,000 would look like an open or a close, so then only positions of $50,000 or more and at least twice the 1,000th count as opens and closes.",
  "只陈述动作，不推断意图。这一页不发告警、不进战绩，这一页的数也不进数据接口和 CSV 导出。":
    "It states moves and does not guess intent. This page sends no alerts and feeds no record, and its figures are not in the data API or CSV exports.",
  "全站永续合约最大的仓位：谁、在哪个品种、多还是空、多少杠杆、浮盈多少，和最近 24 小时的开仓、加仓、减仓、平仓、反手。":
    "The largest perpetual positions on Polymarket: who, on which instrument, long or short, at what leverage and with what P&L, plus the last 24 hours of opens, adds, trims, closes and flips.",
  "还没有大户仓位。引擎的永续采集循环每 5 分钟读一轮，第一轮读完以后这里就有。":
    "No positions yet. The engine's perpetuals collector reads a round every 5 minutes; they appear here after the first.",
  "大户仓位停在 {ago}，表里是那一轮的数。采集恢复之后这里会自己接上。":
    "Positions stopped at {ago}; the table shows that round. It picks up again once collection resumes.",
  "最近一轮 {total} 个品种里有 {n} 个没读全：表里没有它们的仓位，这一轮也不出它们的开平仓事件。":
    "{n} of {total} instruments were not read in full in the latest round: their positions are not in the table, and they get no opens or closes this round.",
  "表里列名义价值最大的 {n} 个": "the {n} largest by notional are listed",
  符合筛选的全部: "all that match the filters",
  多头名义合计: "Long notional",
  符合筛选的多头仓位: "long positions matching the filters",
  空头名义合计: "Short notional",
  符合筛选的空头仓位: "short positions matching the filters",
  最近一轮: "Latest round",
  "{ok} / {n} 个品种读全": "{ok} / {n} instruments read in full",
  "每 5 分钟一轮": "a round every 5 minutes",
  "没有符合筛选的仓位。": "No positions match the filters.",
  任意杠杆: "Any leverage",
  "最近 24 小时开平仓": "Opens and closes, last 24 hours",
  "数量是净合约数，多头记正、空头记负；价格是认出事件那一轮的标记价。跟着上面的品种和方向筛选，不跟杠杆。":
    "Sizes are net contracts, long positive and short negative; the price is the mark in the round the move was found. Follows the instrument and side filters above, not leverage.",
  "本站从 {time} 开始认开平仓。":
    "This site started finding opens and closes at {time}.",
  "要读满两轮大户仓位才有第一批事件。":
    "The first events need two full rounds of positions.",
  // ---- 永续大户开平仓流（app/perps/flow/page.tsx，Y8 / T30）
  永续大户开平仓流: "Perps whale flow",
  "开平仓是拿相邻两轮大户仓位（每 5 分钟一轮，每个品种上游只给前 1,000 仓）比出来的：之前没有现在有是开仓，同一方向多了或少了 10% 以上是加仓或减仓，之前有现在没有是平仓，方向变了是反手。":
    "Moves come from comparing two consecutive rounds of top positions (a round every 5 minutes, the top 1,000 per instrument from upstream): absent before and present now is an open, 10% more or less on the same side is an add or a trim, present before and absent now is a close, and a change of side is a flip.",
  "某个品种在这一轮或上一轮没读全，这个品种这一轮不出事件；榜没读全时开仓、平仓只认名义价值 ≥ $50,000 且 ≥ 第 1,000 名两倍的仓位。":
    "An instrument not read in full in this round or the last gets no events this round; while a list is cut off, only positions of $50,000 or more and at least twice the 1,000th count as opens and closes.",
  "平仓靠不靠得住，本站在核对：每小时抽最多 20 个平仓，10 分钟后重读那个账户，看同一品种是不是还持有。推送要等核对过关才建议打开。":
    "This site checks whether closes hold up: up to 20 closes an hour are sampled and the account is read again 10 minutes later to see whether it still holds the instrument. Alerts are only recommended once that check passes.",
  "只陈述动作，不推断意图。不进战绩，这一页的数也不进数据接口和 CSV 导出。":
    "It states moves and does not guess intent. Nothing here feeds the record, and its figures are not in the data API or CSV exports.",
  "永续合约大户每一次开仓、加仓、减仓、平仓、反手，按时间排；可以只看一个品种、一个方向、一种动作、一个地址。":
    "Every open, add, trim, close and flip by large perpetuals accounts, in time order; narrow it to one instrument, one side, one move or one account.",
  "最近 24 小时": "Last 24 hours",
  "开仓 + 加仓": "Opened + added",
  名义价值合计: "total notional",
  "减仓 + 平仓": "Trimmed + closed",
  大户动作推送: "Whale alerts",
  开着: "On",
  关着: "Off",
  在个人页设提醒: "Set an alert on your account page",
  按动作: "By move",
  "跟着下面的品种、方向、金额、地址和时间窗筛选，不跟动作。":
    "Follows the instrument, side, size, account and window filters below, not the move.",
  开平仓: "Opens and closes",
  "数量是净合约数，多头记正、空头记负；价格是认出事件那一轮的标记价。点地址只看这个地址。":
    "Sizes are net contracts, long positive and short negative; the price is the mark in the round the move was found. Click an account to see only that account.",
  任意金额: "Any size",
  "这段时间没有符合筛选的开平仓。":
    "No opens or closes match the filters in this window.",
  "第 {n} / {total} 页": "Page {n} of {total}",
  "最近 24 小时没有符合筛选的开平仓。":
    "No opens or closes matching the filters in the last 24 hours.",
  数量变化: "Size change",
  "「—」是没有读数，不是 0。大户仓位读于 {ago}。":
    "“—” means no reading, not 0. Positions read {ago}.",
  开仓: "Open",
  平仓: "Close",
  "这是估算。": "This is an estimate.",
  "只包含每个品种的前 1,000 仓。":
    "It covers only the top 1,000 positions of each instrument.",
  "全仓账户的实际清算价取决于账户的全部权益，会和估算不同。":
    "For cross-margin accounts the real liquidation price depends on the whole account's equity and will differ from the estimate.",
  估算清算价: "Est. liquidation price",
  "按开仓价、杠杆和这个品种的最高杠杆估算，不是上游给的数。":
    "Estimated from the entry price, the leverage and the instrument's maximum leverage; not a figure from upstream.",
  距标记价: "From mark",
  "（估算清算价 − 标记价）÷ 标记价。":
    "(Est. liquidation price − mark price) ÷ mark price.",
  "清算地图（估算）": "Liquidation map (estimate)",
  "横轴是估算清算价离标记价 {mark} 有多远，每 {bin} 一档，上下各 {n} 档；柱高是落在这一档的大户仓位名义价值。":
    "The x-axis is how far the estimated liquidation price sits from the mark price {mark}, in {bin} bins, {n} on each side; bar height is the notional of whale positions in that bin.",
  "最近一轮没有这个品种的大户仓位，或者读不到标记价，画不出清算地图。":
    "The latest round has no whale positions for this instrument, or no mark price, so there is no liquidation map.",
  "最近一轮没有能估算清算价、又落在标记价上下 15% 以内的仓位。":
    "In the latest round no position has an estimated liquidation price within 15% of the mark price.",
  "{name} 的估算清算分布：{n} 个仓位，名义价值 {usd}。用左右方向键逐档查看。":
    "Estimated liquidation map for {name}: {n} positions, {usd} notional. Use the arrow keys to step through the bins.",
  "多头 {v}": "Longs {v}",
  "空头 {v}": "Shorts {v}",
  多头会被强平的价位: "Where longs get liquidated",
  空头会被强平的价位: "Where shorts get liquidated",
  "图里有 {n} 个仓位，名义价值 {usd}。":
    "The map holds {n} positions, {usd} notional.",
  "有 {n} 个仓位读不到杠杆，未计入。":
    "{n} positions have no leverage reading and are not counted.",
  "有 {n} 个仓位读不到开仓价，未计入。":
    "{n} positions have no entry price and are not counted.",
  "有 {n} 个仓位的估算清算价在标记价上下 15% 以外（{usd}），没画。":
    "{n} positions have an estimated liquidation price more than 15% from the mark price ({usd}) and are not drawn.",
  "这个品种读不到最高杠杆，维持保证金率按 {n} 倍算。":
    "This instrument's maximum leverage is unknown, so the maintenance margin assumes {n}×.",
  "离清算价 {pct} 以内的大仓位": "Large positions within {pct} of liquidation",
  "没有估算清算价离标记价 {pct} 以内的仓位。":
    "No position has an estimated liquidation price within {pct} of the mark price.",
  "按名义价值取最大的 {n} 个。": "The {n} largest by notional.",
  "按开仓价、杠杆和这个品种的最高杠杆估算，不是上游给的数；下面一行是离标记价多远。这是估算。只包含每个品种的前 1,000 仓。全仓账户的实际清算价取决于账户的全部权益，会和估算不同。":
    "Estimated from the entry price, the leverage and the instrument's maximum leverage; not a figure from upstream. The line below is the distance from the mark price. This is an estimate. It covers only the top 1,000 positions of each instrument. For cross-margin accounts the real liquidation price depends on the whole account's equity and will differ from the estimate.",
  "距标记 {v}": "{v} from mark",
  "关于「估算清算价」：": "About “Est. liquidation price”:",
  日: "Day",
  周: "Week",
  月: "Month",
  盈亏: "P&L",
  回报率: "Return",
  账户价值: "Account value",
  新上榜: "New",
  名次没变: "No change",
  "名次 · 地址": "Rank · address",
  预测盘也有这个地址: "Also a prediction-market wallet",
  "上游给的这个窗口的回报率。":
    "The return for this window, as upstream gives it.",
  "上游给的这个窗口的成交名义价值，美元。":
    "Traded notional for this window as upstream gives it, in dollars.",
  "本站每天存一次周盈亏榜前 500 名；这里是 7 天前那天的名次，不在前 500 名写「新上榜」。":
    "The site stores the weekly P&L board's top 500 once a day; this is the rank on the day 7 days ago, “New” when the account was not in the top 500.",
  永续排行榜: "Perps leaderboard",
  "排名来自 Polymarket 永续官方排行榜，每个窗口和排序各取前 {n} 名，本站缓存 10 分钟。盈亏、回报率、成交额和账户价值都是上游给的数，本站没有重算。":
    "Ranks come from the official Polymarket perpetuals leaderboard, the top {n} for each window and sort, cached for 10 minutes. P&L, return, volume and account value are upstream's figures; the site does not recompute them.",
  "「7 天前」只在周榜按盈亏排时有：本站每天存一次周盈亏榜前 500 名，拿 7 天前那天的名次比。":
    "“7 days ago” shows only on the weekly board ranked by P&L: the site stores the weekly P&L board's top 500 once a day and compares with the rank 7 days ago.",
  "同一个地址在预测盘钱包表里也有时给一个链接；地址一样不等于是同一个人。这一页不发告警、不进战绩，这一页的数也不进数据接口和 CSV 导出。":
    "When the same address is also in the prediction-market wallet table it gets a link; the same address is not proof of the same person. This page sends no alerts and is not in the track record, and its figures stay out of the data API and CSV export.",
  "Polymarket 永续的官方排行榜：日、周、月、全部，按盈亏、回报率、成交额或账户价值排，各取前 {n} 名；另有单笔盈利榜（一次平仓赚得最多的前 100 笔）。点地址看这个账户的永续持仓。":
    "The official Polymarket perpetuals leaderboard: day, week, month or all time, ranked by P&L, return, volume or account value, top {n} each, plus a biggest-wins board (the 100 single closes that made the most). Click an address for that account's perpetuals positions.",
  "这次没读到上游的排行榜，表里是 {ago} 读到的。":
    "This read of the upstream leaderboard failed; the table is from {ago}.",
  "没读到上游的排行榜，稍后再试。":
    "Could not read the upstream leaderboard; try again later.",
  "还没有读到这个窗口的排行榜。": "No leaderboard read for this window yet.",
  "上游这个窗口的排行榜是空的。":
    "Upstream's leaderboard for this window is empty.",
  "{window}榜，按{sort}排，读于 {ago}。":
    "{window} board by {sort}, read {ago}.",
  "榜上一共 {n} 个账户。": "{n} accounts on the board.",
  "上游的翻页没给够 {n} 名，表里只有读到的这些。":
    "Upstream paging stopped short of {n}; the table has what was read.",
  "「7 天前」用的是 {day} 存的榜。":
    "“7 days ago” uses the board stored on {day}.",
  "看上游给的数量的正负：正的是多头，负的是空头。":
    "From the sign of upstream's size: positive is long, negative is short.",
  数量: "Size",
  "上游给的平均开仓价。下面一行是本站最新的标记价。":
    "Upstream's average entry price. The line below is the site's latest mark price.",
  "名义价值（本站算）": "Notional (site calc.)",
  "数量 × 本站最新的标记价，美元，是本站算的，不是上游给的。本站不认识这个品种时是「—」。":
    "Size × the site's latest mark price, in dollars, computed by the site rather than given by upstream. “—” when the site does not know the instrument.",
  "上游给的未实现盈亏，美元。": "Upstream's unrealized P&L, in dollars.",
  权益回报: "Return on equity",
  "上游给的这个仓位的权益回报率（return on equity）。":
    "Upstream's return on equity for this position.",
  "永续钱包 {addr}": "Perps wallet {addr}",
  "当前仓位和权益是打开这一页时向 Polymarket 永续读的公开持仓，本站缓存 5 分钟；全站每分钟最多读 30 次，用完了要等下一分钟。":
    "Current positions and equity are the public portfolio read from Polymarket perpetuals when this page opens, cached for 5 minutes; the whole site reads at most 30 a minute, and once those are used the next minute has to come.",
  "杠杆是上游给的；上游没有清算价，「估算清算价」是本站按开仓价、杠杆和品种的最高杠杆算的。名义价值是本站用最新的标记价乘数量算的。":
    "Leverage comes from upstream; upstream gives no liquidation price, so “Est. liquidation price” is the site's estimate from the entry price, the leverage and the instrument's maximum leverage. Notional is size × the site's latest mark price.",
  "上游给的这个仓位的杠杆。": "Upstream's leverage for this position.",
  "按开仓价、仓位杠杆和这个品种的最高杠杆估算，不是上游给的数。这是估算。全仓账户的实际清算价取决于账户的全部权益，会和估算不同。":
    "Estimated from the entry price, the position's leverage and the instrument's maximum leverage; not a figure from upstream. This is an estimate. For cross-margin accounts the real liquidation price depends on the whole account's equity and will differ from the estimate.",
  "上游说这次没拿到品种信息，下面的持仓可能不全。":
    "Upstream says this answer came without instrument metadata, so the positions below may be incomplete.",
  "上游说这次没读到 {list} 的持仓：下面没列出，不等于没有仓位。":
    "Upstream says this answer left out positions in {list}: not being listed below does not mean there is no position.",
  "杠杆是上游给的，估算清算价是本站算的。":
    "Leverage comes from upstream; the liquidation price is the site's estimate.",
  "开平仓是本站从大户仓位榜相邻两轮里比出来的，只有这个地址进过某个品种的前 1,000 仓才会有；名次来自本站每天存的周盈亏榜前 500 名。这一页不发告警、不进战绩。":
    "Opens and closes are what the site found comparing consecutive rounds of the whale positions board, so they exist only if this address was in an instrument's top 1,000; ranks come from the weekly P&L board's top 500 the site stores daily. This page sends no alerts and is not in the track record.",
  这个地址在预测盘的钱包页: "This address's prediction-market wallet page",
  "全站这一分钟读上游持仓的次数用完了（每分钟 30 次），{n} 秒后再试。下面是本站已有的记录。":
    "The site has used this minute's upstream portfolio reads (30 a minute); try again in {n} seconds. Below is what the site already has.",
  "上游正在限流，本站先停一会儿，{n} 秒后再试。下面是本站已有的记录。":
    "Upstream is rate-limiting, so the site is pausing; try again in {n} seconds. Below is what the site already has.",
  "这次没读到上游的持仓。下面是本站已有的记录。":
    "This read of the upstream portfolio failed. Below is what the site already has.",
  权益: "Equity",
  "读于 {ago}": "Read {ago}",
  当前仓位: "Current positions",
  "名义价值 {v}": "Notional {v}",
  周盈亏榜名次: "Weekly P&L rank",
  "周盈亏 {v}": "Weekly P&L {v}",
  "{day} 不在前 500 名": "Not in the top 500 on {day}",
  本站还没存过周盈亏榜: "No weekly board stored yet",
  "近 60 天名次": "Rank, last 60 days",
  "这个地址近 60 天在周盈亏榜上的名次，往上是名次变好":
    "This address's weekly P&L rank over the last 60 days; up means a better rank",
  "{n} 天上榜，最好 #{best}": "On the board {n} days, best #{best}",
  "近 60 天没进过前 500 名": "Not in the top 500 in the last 60 days",
  "这次没读到上游的持仓。": "This read of the upstream portfolio failed.",
  "这个地址现在没有永续仓位。":
    "This address holds no perpetual positions now.",
  "持仓读于 {ago}（本站缓存 5 分钟）。":
    "Positions read {ago} (cached 5 minutes).",
  "持仓刚刚读的。": "Positions read just now.",

  "本站记下的开平仓（近 90 天）":
    "Opens and closes the site recorded (90 days)",
  "数量是净合约数，多头记正、空头记负；价格是认出事件那一轮的标记价。最多列最近 100 条。":
    "Size is net contracts, long positive and short negative; price is the mark price of the round the event was found in. At most the latest 100.",
  "近 90 天本站没认出这个地址的开平仓：只有进过某个品种前 1,000 仓的地址才有。":
    "No opens or closes recorded for this address in 90 days: only addresses that were in an instrument's top 1,000 have them.",
  "这个地址在 Polymarket 永续上也有记录：":
    "This address also shows up on Polymarket perpetuals:",
  看它的永续钱包页: "see its perps wallet page",
  "（地址一样不等于是同一个人）。":
    " (the same address is not proof of the same person).",
  同一标的的永续: "Perpetuals on the same asset",
  "资金费率 {v}（年化 {a}）": "funding {v} ({a} annualized)",
  相关的预测盘事件: "Related prediction-market events",

  // -------- Z2（2026-12-18）：即将开盘、单笔盈利榜、资金费率补历史。
  即将开盘: "Opening soon",
  "上游已经上架、还没开盘的品种：开盘前不能下单，没有成交和未平仓，标记价只是参考。不计入上面的品种数、未平仓合计和下面的品类计数，过了开盘时间回到总表。":
    "Instruments upstream has listed but not opened yet: no orders before the open, so there are no trades or open interest, and the mark price is only a reference. They are not counted in the instrument count, the open-interest total or the category counts, and they move into the table once the opening time passes.",
  "{time} 开盘": "opens {time}",
  "到点了，下一次刷新进总表": "Open now; moves into the table on the next refresh",
  "还有 {d} 天 {hms}": "in {d}d {hms}",
  "还有 {hms}": "in {hms}",
  "还没开盘：{time} 开盘。": "Not open yet: opens {time}.",
  "开盘前不能下单，没有成交和未平仓，标记价只是参考。":
    "No orders before the open, so there are no trades or open interest yet; the mark price is only a reference.",
  "本站从 {time} 开始记这个品种；更早的资金费率是上游的结算记录（往回最多 30 天）。":
    "This site has recorded this instrument since {time}; earlier funding rates are upstream's settlement records (up to 30 days back).",
  "本站还没记满一个整点小时；资金费率是上游的结算记录（往回最多 30 天）。":
    "This site has not recorded a full clock hour yet; the funding rates are upstream's settlement records (up to 30 days back).",
  "本站记录始于 {time}；更早的格子用上游的资金费率结算记录补（往回最多 30 天），两边都没有的是斜线格。右边一列是这段时间绝对值最大的一小时。":
    "This site's record starts at {time}; earlier cells are filled from upstream's funding settlement records (up to 30 days back), and cells with neither are hatched. The right-hand column is the most extreme hour in the window.",
  "本站还没有整点小时的读数；格子是上游的资金费率结算记录（往回最多 30 天）。":
    "This site has no clock-hour readings yet; the cells are upstream's funding settlement records (up to 30 days back).",
  "近 7 天，每小时一段。本站从 {time} 开始记这个品种，更早的资金费率是上游的结算记录。":
    "Last 7 days, one segment per hour. This site started recording this instrument at {time}; earlier funding rates are upstream's settlement records.",
  "近 7 天，每小时一段。资金费率是上游的结算记录，本站还没记满一个整点小时。":
    "Last 7 days, one segment per hour. The funding rates are upstream's settlement records; this site has not recorded a full clock hour yet.",
  单笔盈利: "Biggest wins",
  平仓时间: "Closed at",
  永续单笔盈利榜: "Perps biggest wins",
  "这一次平仓实现的盈利，上游给的数。":
    "Profit realized by this one close, as upstream reports it.",
  "平仓成交那一刻的杠杆，上游 2026-11-19 起才有，之前的单子是「—」。":
    "Leverage when the closing fills executed; upstream has reported it only since 2026-11-19, so older trades show “—”.",
  "上游给的这一笔平仓的时间，按你的本地时间写。":
    "When upstream says this close happened, in your local time.",
  "「单笔盈利」是上游的单笔平仓盈利榜：每一行是一次平仓赚的钱，同一个地址可以占好几行；每个窗口最多前 100 笔，本站缓存 5 分钟。":
    "“Biggest wins” is upstream's board of single closes: each row is the profit from one close, and one address can hold several rows; at most the top 100 per window, cached here for 5 minutes.",
  "还没有读到这个窗口的单笔盈利榜。":
    "This window's biggest-wins board has not been read yet.",
  "上游这个窗口的单笔盈利榜是空的。":
    "Upstream's biggest-wins board for this window is empty.",
  "{window}榜，单笔盈利前 {n} 笔，读于 {ago}。":
    "{window} board, top {n} single wins, read {ago}.",

  // ---- 永续爆仓（app/perps/liquidations/page.tsx，Z6）
  永续爆仓: "Perps liquidations",
  上游标出的永续爆仓: "Perps liquidations flagged upstream",
  "下限 · 研究读数": "Lower bound · research readings",
  "上游只给保险基金接管（backstop）的成交打爆仓标记；盘口上的普通强平和自动减仓没有标记，不在这里。所以这里每个爆仓数都是下限。":
    "Upstream flags only fills taken over by the insurance fund (backstop) as liquidations; ordinary liquidations on the book and auto-deleveraging carry no flag and are not here. So every liquidation figure on this page is a lower bound.",
  "被强平的是哪边按成交价对标记价判断：低于标记价是多头，高于是空头。11-13 起爆仓按每块不超过 $10 万分批平，一次大爆仓会是一串小成交。":
    "The liquidated side is read from the fill price against the mark: below the mark is a long, above is a short. Since 11-13 liquidations are closed in slices of at most $100K, so one large liquidation shows up as a string of smaller fills.",
  "成交每 2 分钟读一轮：24 小时成交额前 8 的品种每轮读，其余每 10 分钟。读得慢只会晚，不会少。":
    "Trades are read every 2 minutes: the 8 instruments with the most 24-hour volume every round, the others every 10 minutes. Slow reading only makes figures late, never short.",
  "只陈述上游标出的成交，不推断谁被强平。不进战绩和 CSV 导出；爆仓明细和每小时汇总在数据接口里有（接入文档 §28）。":
    "It states the fills upstream flags and does not guess who was liquidated. Not in the record or CSV exports; the liquidation fills and hourly totals are in the data API (API reference §28).",
  "Polymarket 永续成交流水里上游标了爆仓的成交：全站多空爆仓、各品种近 24 小时的排行、最新爆仓，和 ≥ $50,000 的大额成交。":
    "Fills Polymarket flags as liquidations on its perpetuals trade tape: longs and shorts liquidated site-wide, each instrument over the last 24 hours, the latest liquidations, and fills of $50,000 and up.",
  "还没有记录：成交与爆仓每 2 分钟读一轮，引擎开着的话几分钟后出第一批。":
    "No records yet: trades and liquidations are read every 2 minutes, so with the engine running the first ones appear within minutes.",
  "多头爆仓 · 24 小时": "Longs liquidated · 24h",
  "近 7 天 {usd}": "7 days {usd}",
  "空头爆仓 · 24 小时": "Shorts liquidated · 24h",
  "爆仓笔数 · 24 小时": "Liquidations · 24h",
  "最大一笔 {usd}": "largest {usd}",
  成交读到: "Trades read",
  "本站从 {time} 开始读，不满 24 小时":
    "read since {time}, less than 24 hours",
  "每 2 分钟一轮": "every 2 minutes",
  全站多空爆仓: "Longs and shorts liquidated, site-wide",
  每根柱: "Each bar",
  "绿色朝上是多头被强平的名义额，红色朝下是空头；按成交时刻归到你所在时区的小时和日子，近 7 天。浅色的一段没走完或者有没读到的小时：数是下限。":
    "Green up is the notional of longs liquidated, red down is shorts; fills go to the hour and day of your own time zone by trade time, over 7 days. A lighter bar is still running or has hours this site did not read: a lower bound.",
  "本站从 {time} 开始读成交。": "This site started reading trades at {time}.",
  "近 7 天本站读到的成交里没有上游标出的爆仓。":
    "No liquidations flagged upstream among the trades this site read over 7 days.",
  "全站多空爆仓，{n} 段，近 24 小时多头 {l}、空头 {s}。用左右方向键逐段查看。":
    "Longs and shorts liquidated site-wide, {n} bars; last 24 hours longs {l}, shorts {s}. Use the arrow keys to step through.",
  "这一段没走完或有没读到的小时：数是下限":
    "Still running or has unread hours: a lower bound",
  "各品种近 24 小时": "By instrument, last 24 hours",
  "近 24 小时有上游标出爆仓的品种，按多空合计从大到小。点品种名看它的估算清算地图和实际爆仓。":
    "Instruments with liquidations flagged upstream in the last 24 hours, largest long plus short total first. Open an instrument for its estimated liquidation map and actual liquidations.",
  "这几个品种超过 {min} 分钟没读到成交，数可能偏少：{list}":
    "These instruments have not been read for over {min} minutes, so their figures may be short: {list}",
  "近 24 小时没有上游标出的爆仓。":
    "No liquidations flagged upstream in the last 24 hours.",
  多头爆仓: "Longs liquidated",
  空头爆仓: "Shorts liquidated",
  采集慢了: "Reading late",
  最新爆仓: "Latest liquidations",
  "全站最新 {n} 笔上游标出的爆仓。名义额是成交价 × 数量；标记价是上游在这一笔上给的。":
    "The latest {n} liquidations flagged upstream across all instruments. Notional is fill price × quantity; the mark is the one upstream gives on that fill.",
  "本站读到的成交里还没有上游标出的爆仓。":
    "No liquidations flagged upstream among the trades this site has read yet.",
  被强平: "Liquidated",
  名义额: "Notional",
  "名义额 ≥ $50,000 的成交，含爆仓行；方向是主动方（主动买入 = 吃卖单）。这一张表跟着这里的品种、方向、金额和时间窗筛选。":
    "Fills of $50,000 notional and up, liquidations included; the side is the taker's (taker buy = lifting the offer). Only this table follows the instrument, side, size and window picked here.",
  主动买入: "Taker buy",
  主动卖出: "Taker sell",
  "{n} 笔，合计 {usd}": "{n} fills, {usd} in all",
  "这段时间没有符合筛选的大额成交。":
    "No large fills match these filters in this window.",
  爆仓: "Liquidation",
  "「—」是没有读数，不是 0。估算清算价在各品种页的「清算地图（估算）」。":
    "“—” means no reading, not 0. Estimated liquidation prices are on each instrument's page under “Liquidation map (estimated)”.",

  // ---- 品种页「实际爆仓（近 24 小时）」（app/perps/ActualLiq.tsx，Z6）
  "实际爆仓（近 24 小时）": "Actual liquidations (last 24 hours)",
  "这是成交流水里上游标了爆仓的成交（只有保险基金接管的那部分，是下限），不是估算；上面的清算地图是按大户仓位估算的。":
    "These are fills upstream flags as liquidations on the trade tape (only the insurance-fund backstop part, a lower bound), not an estimate; the liquidation map above is estimated from the largest positions.",
  "本站从 {time} 开始读到这个品种的成交，不满 24 小时。":
    "This site has read this instrument's trades since {time}, less than 24 hours.",
  "成交读于 {ago}。": "Trades read {ago}.",
  全站爆仓和大额成交: "All liquidations and large fills",

  // ---- 爆仓页的提醒那一句（Z7）
  "爆仓提醒开着：在个人页设提醒": "Liquidation alerts are on: set one on your account page",
  "爆仓提醒还没开放。": "Liquidation alerts are not open yet.",
  "还没有记录：本站还没读到这个品种的成交（每 2 到 10 分钟读一轮）。":
    "No records yet: this site has not read this instrument's trades yet (read every 2 to 10 minutes).",
  "{name} 近 24 小时每小时的实际爆仓：多头 {l}、空头 {s}。用左右方向键逐小时查看。":
    "{name} actual liquidations per hour over the last 24 hours: longs {l}, shorts {s}. Use the arrow keys to step through the hours.",

  // ---- 品种页「盘口深度（近 7 天）」（app/perps/PerpsDepth.tsx，Z8）
  "盘口深度（近 7 天）": "Order-book depth (last 7 days)",
  离中间价多远以内: "Distance from the mid price",
  "±{band} bp 以内的挂单：买盘往上 · 卖盘往下":
    "Orders within ±{band} bp: bids up · asks down",
  "买一卖一价差（bp）": "Best bid–ask spread (bp)",
  "正在读上游的盘口深度…": "Reading order-book depth upstream…",
  "还没开盘，没有盘口深度。": "Not open yet, so there is no order-book depth.",
  "全站这一分钟读上游盘口深度的次数用完了，稍后再试（约 {n} 秒后）。":
    "This site has used up this minute's upstream depth reads. Try again later (in about {n} seconds).",
  "上游在限流，稍后再试（约 {n} 秒后）。":
    "Upstream is rate limiting. Try again later (in about {n} seconds).",
  "上游近 7 天没有这个品种的盘口深度记录。":
    "Upstream has no order-book depth for this instrument in the last 7 days.",
  "最近整点（{time}）": "Latest full hour ({time})",
  "买盘 {bid} · 卖盘 {ask} · 价差 {spread} bp":
    "bids {bid} · asks {ask} · spread {spread} bp",
  "两边合计 {total}，较这 {n} 个小时的中位数 {pct}":
    "both sides {total}, {pct} against the median of these {n} hours",
  "{name} 近 7 天每小时的盘口深度（离中间价 ±{band} bp 以内的买盘和卖盘）和价差，{n} 个小时里有 {read} 个有读数。用左右方向键逐小时查看。":
    "{name} hourly order-book depth over the last 7 days (bids and asks within ±{band} bp of the mid) and spread, {read} of {n} hours with readings. Use the arrow keys to step through the hours.",
  上游这时候还没有这个品种的盘口记录:
    "Upstream had no order-book records for this instrument yet",
  这一小时上游还没给读数: "Upstream has no reading for this hour yet",
  上游这一小时没有两边都有挂单的读数:
    "Upstream has no reading with orders on both sides this hour",
  "买盘 {v}": "Bids {v}",
  "卖盘 {v}": "Asks {v}",
  "价差 {v} bp": "Spread {v} bp",
  "中间价 {v}": "Mid {v}",
  "这一小时拍了 {n} / {full} 次盘口": "{n} of {full} book snapshots this hour",
  "上游每 30 秒拍一次盘口，这里是每小时的平均：离中间价 ±{band} bp 以内的买盘挂单（往上）和卖盘挂单（往下），美元；下面一格是买一卖一价差。画浅的是正在走的这一小时，灰底是上游没有两边挂单读数的小时。":
    "Upstream snapshots the book every 30 seconds; these are hourly averages: resting bids (up) and asks (down) within ±{band} bp of the mid, in dollars, with the best bid–ask spread in the lower pane. The light bar is the hour still running; grey hours have no two-sided reading upstream.",
  "上游从 {time} 起才有这个品种的盘口记录。":
    "Upstream's order-book records for this instrument start at {time}.",
  "读于 {ago}；每个品种 30 分钟向上游读一次。":
    "Read {ago}; each instrument is read from upstream once every 30 minutes.",
};
