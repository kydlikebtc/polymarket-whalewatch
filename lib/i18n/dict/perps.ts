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
  "数全部来自 Polymarket 永续合约公开的行情接口：本站每分钟读一次行情，每 5 分钟读一次每个品种的大户仓位和 24 小时统计，每天读一次品种信息和全站统计。":
    "Everything comes from Polymarket's public perpetuals market data: tickers every minute, each instrument's largest positions and 24-hour statistics every 5 minutes, instrument info and exchange statistics once a day.",
  "1h、24h 涨跌和未平仓变化是拿本站自己记下的分钟读数比的，本站开始记录不满 24 小时的品种是「—」。":
    "The 1h and 24h changes and the open-interest change compare this site's own minute readings, so they are “—” for an instrument recorded for less than 24 hours.",
  "品类用上游给的（加密、美股、商品、指数），未上市公司单列 Pre-IPO；上游没给品类的归「其他」。已下架的品种不列。":
    "Categories are upstream's (crypto, US equities, commodities, index), with private companies split out as Pre-IPO; an instrument without one goes under Other. Delisted instruments are not listed.",
  "这一页不发告警、不进战绩，永续数据也不进数据接口和 CSV 导出。":
    "This page sends no alerts and feeds no record; perpetuals data is not in the data API or CSV exports.",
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
};
