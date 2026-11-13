// 全市场总表(/markets)和共用总表组件(app/table/DataTable.tsx)的字典分片
// (Coinglass 方向第二期,2026-11-10)。键=中文原文,值=英文译文。
// 表头的英文要短:列宽是按它算的。「列」菜单里的名字(menuLabel)也要短:手机卡片上
// 它是每一格的小标,一格只有一百来像素宽,十七八个字母以内才不换行。
export const DICT_MARKETS: Record<string, string> = {
  // -------- 共用总表组件
  列: "Columns",
  选择显示哪些列: "Choose which columns to show",
  只记在这台设备上: "Saved on this device only",
  恢复默认: "Reset to default",
  排序: "Sort",
  从大到小: "High to low",
  从小到大: "Low to high",
  行高: "Row height",
  紧凑: "Compact",
  舒适: "Comfortable",
  "排序和上面的合计已经算上全部 {n} 行":
    "Sorting and the totals above already cover all {n} rows",
  "正在按这一列排序，排着的时候它一直显示。":
    "The table is sorted by this column, so it stays visible while the sort is on.",

  // -------- 页头
  全市场总表: "All markets",
  "全市场总表（按事件）": "All markets (by event)",
  "研究读数 · 不是信号": "Research readings · not signals",
  "成交最活跃的 1,000 个市场放在一张表里：价格和涨跌、成交、未平仓量、大单往哪边流、聪明钱站哪边。点表头排序，点 ☆ 加自选。":
    "The 1,000 most actively traded markets in one table: price and change, volume, open interest, which way large trades are flowing and which side smart money holds. Click a header to sort, click ☆ to add a market to your watchlist.",
  "每 60 秒自动刷新": "Auto-refresh every 60 s",
  "表里是 Polymarket 上 24 小时成交最大的 1,000 个市场，每 5 分钟更新一轮；价格、涨跌、成交、流动性、价差是那一轮 Polymarket 给的数。":
    "The table holds the 1,000 Polymarket markets with the largest 24-hour volume, refreshed every 5 minutes. Price, change, volume, liquidity and spread are Polymarket's own figures from that round.",
  "未平仓量每小时读一次，只有成交前 500 名的市场有；变化是和 1、4、24 小时前那次读数比。":
    "Open interest is read once an hour, and only for the top 500 markets by volume. Its change compares with the reading 1, 4 and 24 hours earlier.",
  "大单净流只算单笔 $2,000 以上的主动成交（顶上的「最小金额」可以调到 $10,000 或 $50,000 起），而且只算读全了的整点小时；更小的成交这里看不到。":
    'Net flow counts only taker fills of $2,000 or more (the "Minimum size" filter at the top can raise that to $10,000 or $50,000), and only clock hours that were read in full. Smaller fills are not visible here.',
  "聪明钱是本站聪明钱池里的钱包每小时一次的持仓快照，不是全市场的持仓。":
    "Smart money is the hourly holdings snapshot of the wallets in this site's smart-money pool, not the holdings of the whole market.",

  // -------- 全局筛选条在这一页管什么
  "品类和「只看自选」：表里只列这些市场，表上面的合计跟着表走。":
    'Category and "Watchlist only": the table lists only these markets, and the totals above the table follow it.',
  "时间窗和最小金额：只改「大单净流」这一列和合计里的「大单成交」，加近多少个整点小时、单笔多少钱起。":
    'Window and minimum size: they change only the "Net flow" column and "Large trades" in the totals, that is how many clock hours are added up and from what fill size.',
  "涨跌每一段各有一列（1h、4h、24h、7 日），每一列看的是自己名字里的那一段；时间窗只决定默认显示哪一列：选了哪一段，那一段的涨跌默认就显示（你在「列」里自己勾过的，以你勾的为准）。成交、未平仓量和它的变化不跟时间窗走。":
    'Price change has one column per period (1h, 4h, 24h, 7d), each covering the period in its own name. The window only decides which one shows by default: the change column of the period you pick is shown (what you ticked yourself under "Columns" wins). Volume, open interest and its change do not follow the window.',
  "搜索、薄市场、短周期盘是这张表自己的筛选，在表的工具条上。":
    "Search, thin markets and short-window markets are this table's own filters, on the table's toolbar.",

  // -------- 状态
  "还没有行情快照。引擎启动后大约 5 分钟出第一轮，之后每 5 分钟一轮。":
    "No market snapshot yet. The first round arrives about 5 minutes after the engine starts, then one every 5 minutes.",
  "行情快照停在 {time}（{ago}），下面是那一刻的数。快照恢复之后这里会自己接上。":
    "The market snapshot stopped at {time} ({ago}); the figures below are from that moment. This page picks up again once snapshots resume.",
  "最近一轮快照没有读完（上游超时或报错），表里可能缺一部分市场，下一轮会补上。":
    "The latest snapshot round did not finish (the upstream timed out or returned an error), so some markets may be missing. The next round fills them in.",
  "{n} 秒前": "{n} s ago",

  // -------- 合计条
  显示的市场: "Markets shown",
  "快照 {time}（{ago}）· 全表共 {n} 个":
    "Snapshot {time} ({ago}) · {n} in the full table",
  "24h 成交合计": "24h volume, total",
  "按 24h 的价格变化数：±0.5¢ 以内算持平，上游没给变化的不计。":
    "Counted by 24h price change: within ±0.5¢ is flat, and markets with no change from the upstream are left out.",
  "涨 {n}": "{n} up",
  "跌 {n}": "{n} down",
  "平 {n}": "{n} flat",
  未平仓量合计: "Open interest, total",
  "{n} 个市场有读数 · 不含负风险盘":
    "{n} markets with a reading · negative-risk markets excluded",
  "大单成交 24h": "Large trades, 24h",
  "大单成交 {win}": "Large trades, {win}",
  "{n} 笔 · 单笔 {usd} 以上的主动成交":
    "{n} fills · taker fills of {usd} or more",
  "{n} 笔 · 单笔 {usd} 以上 · 读全了 {k} / {h} 个小时":
    "{n} fills · {usd} or more each · {k} of {h} hours read in full",
  "单笔 {usd} 以上的主动成交 · 还没有读全的小时":
    "Taker fills of {usd} or more · no fully read hour yet",
  "单笔 {usd} 以上的主动成交": "Taker fills of {usd} or more",

  // -------- 工具条
  一行是一个市场还是一个事件: "One row per market or per event",
  按市场: "By market",
  按事件: "By event",
  全部品类: "All categories",
  "搜市场、事件或 slug": "Search name or slug",
  只看自选: "Watchlist only",
  "只看自选 {n}": "Watchlist only {n}",
  "只显示加了星标的市场。自选只存在这台设备的浏览器里。":
    "Show only starred markets. The watchlist is kept in this device's browser only.",
  "含成交不到 {usd} 的": "Show under {usd}",
  "把 24h 成交不到 {usd} 的市场也显示出来。":
    "Also show markets with less than {usd} of 24h volume.",
  含短周期盘: "Show short-window",
  "把几分钟一轮的涨跌盘也显示出来。本站不给它们存历史，所以没有走势、大单净流和未平仓量。":
    "Also show the up/down markets that run for a few minutes each. This site keeps no history for them, so they have no trend line, net flow or open interest.",

  // -------- 空态
  "还没有自选市场。点市场名前面的 ☆ 就加进来了；自选只存在这台设备的浏览器里。":
    "No markets in your watchlist yet. Click the ☆ in front of a market name to add it; the watchlist is kept in this device's browser only.",
  看全部市场: "Show all markets",
  "没有符合这些条件的市场。": "No markets match these filters.",
  清除筛选: "Clear filters",

  // -------- 市场格
  加入自选: "Add to watchlist",
  "加入自选（只存在这台设备上）": "Add to watchlist (kept on this device only)",
  取消自选: "Remove from watchlist",
  新标签打开市场卡: "Open the market card in a new tab",
  新标签打开事件页: "Open the event page in a new tab",
  短周期盘: "Short-window",

  // -------- 列(市场)
  "第一个结果的价格（0–100¢，也就是市场给的概率）。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。":
    "Price of the first outcome (0–100¢, which is the probability the market gives it). In most markets the first outcome is Yes; when it is not, the outcome is named under the price.",
  "1h 涨跌": "1h change",
  "24h 涨跌": "24h change",
  "7 日": "7d",
  "7 日涨跌": "7d change",
  "4h 涨跌": "4h change",
  "价格差，和 4 小时前本站拍的那一轮快照比（Polymarket 不给 4 小时的涨跌）。那一轮本站没拍到，或者那时候这个市场还不在表里，就是「—」。":
    'Price difference against the snapshot round this site took 4 hours ago (Polymarket gives no 4-hour change). It is "—" when this site has no round from then, or the market was not in the table yet.',
  "价格差：+4.2¢ 就是价格涨了 4.2 美分，也就是概率涨了 4.2 个百分点，不是涨了 4.2%。±0.5¢ 以内显示成灰色。":
    "A price difference: +4.2¢ means the price rose 4.2 cents, which is 4.2 percentage points of probability, not 4.2%. Anything within ±0.5¢ is shown in grey.",
  "24h 成交": "24h vol",
  "过去 24 小时的成交额（Polymarket 给的数）。":
    "Volume over the past 24 hours (Polymarket's figure).",
  "7 日成交": "7d vol",
  "过去 7 天的成交额（Polymarket 给的数）。":
    "Volume over the past 7 days (Polymarket's figure).",
  量比: "Vol ratio",
  "量比（24h 成交 ÷ 7 日日均）": "Vol ratio, 24h/7d",
  "24h 成交是 7 日日均（7 日成交 ÷ 7）的几倍，最大 7.0×。24h 成交不到 {usd} 的、上线不满 7 天的，灰字显示、不参与排序：前者的倍数说明不了什么，后者的日均偏小、倍数是虚高的。":
    "How many times the 7-day daily average (7-day volume ÷ 7) the 24h volume is, at most 7.0×. Markets with 24h volume under {usd} or listed for less than 7 days are shown in grey and left out of sorting: for the first the multiple says little, and for the second the daily average is too small and the multiple too high.",
  "上线不满 7 天（7 日成交几乎就是它的全部成交）：日均偏小，倍数是虚高的，不参与排序。":
    "Listed for less than 7 days (its 7-day volume is nearly all its volume): the daily average is too small and the multiple too high, so it is left out of sorting.",
  "24h 成交不到 {usd}：倍数说明不了什么，不参与排序。":
    "24h volume under {usd}: the multiple says little, so it is left out of sorting.",
  累计成交: "Total vol",
  "这个市场开盘以来的成交额（Polymarket 给的数）。":
    "Volume since this market opened (Polymarket's figure).",
  "盘口上挂着的流动性（Polymarket 给的数）。":
    "Liquidity resting on the order book (Polymarket's figure).",
  价差: "Spread",
  "买一和卖一之间差多少。": "The gap between the best bid and the best ask.",
  "还留在这个市场里的钱：没平掉的完整仓位有多少份，一份 $1。每小时读一次，只有成交前 500 名的市场有。负风险盘的读数会跟着价格动，灰字显示、不参与排序。":
    "Money still locked in this market: the number of complete open positions, at $1 each. Read once an hour, and only for the top 500 markets by volume. A negative-risk market's reading moves with price, so it is shown in grey and left out of sorting.",
  "未平仓 1h": "OI 1h",
  "未平仓 4h": "OI 4h",
  "未平仓 24h": "OI 24h",
  "未平仓量 1h 变化": "OI change, 1h",
  "未平仓量 4h 变化": "OI change, 4h",
  "未平仓量 24h 变化": "OI change, 24h",
  "未平仓量和 1 小时前那次读数比，变了百分之几。":
    "Open interest compared with the reading 1 hour earlier, in percent.",
  "未平仓量和 4 小时前那次读数比，变了百分之几。":
    "Open interest compared with the reading 4 hours earlier, in percent.",
  "未平仓量和 24 小时前那次读数比，变了百分之几。":
    "Open interest compared with the reading 24 hours earlier, in percent.",
  "负风险盘（一个事件下几个互斥的结果）：未平仓量的读数会跟着价格动，只作参考。看事件的未平仓量更准。":
    "Negative-risk market (one of several mutually exclusive outcomes of an event): its open-interest reading moves with price, so treat it as a reference only. The event's open interest is the better figure.",
  事件未平仓量: "Event OI",
  "这个市场所属的整个事件的未平仓量（Polymarket 给的数）。负风险盘看这一列。":
    "Open interest of the whole event this market belongs to (Polymarket's figure). Use this column for negative-risk markets.",
  "大单净流 {win}": "Net flow {win}",
  "近 {h} 个整点小时里单笔 {usd} 以上的主动成交：买价格列那个结果、卖另一个结果算流入，反过来算流出。正数是净流向价格列那个结果。看多久、多少钱起，跟着顶上的筛选条走。":
    "Taker fills of {usd} or more over the last {h} clock hours. Buying the outcome in the price column or selling the other one counts as inflow; the reverse counts as outflow. A positive number is net flow toward the outcome in the price column. How far back it looks and the minimum fill size follow the filter bar at the top.",
  "买卖合计 {gross} · {n} 笔 · 覆盖 {h} 个整点小时":
    "{gross} bought and sold · {n} fills · {h} clock hours covered",
  "本站聪明钱池里的钱包在这个市场两边的持仓市值之差（正数偏向价格列那个结果），后面是两边各有几个钱包。两边仓位差不多大的对冲钱包不计。":
    "The difference in position value between the two sides, for wallets in this site's smart-money pool (positive leans toward the outcome in the price column), followed by the wallet count on each side. Hedged wallets with similar positions on both sides are left out.",
  "{o0}：{w0} 个钱包，{u0}；{o1}：{w1} 个钱包，{u1}":
    "{o0}: {w0} wallets, {u0}; {o1}: {w1} wallets, {u1}",
  第一个结果: "First outcome",
  第二个结果: "Second outcome",
  截止: "Ends",
  "离市场写明的截止时间还有多久。结算可能比它晚。":
    "Time left until the end time the market states. Resolution can come later than that.",
  "已过 {span}": "{span} past due",
  "7 日走势": "7d trend",
  "近 7 天的价格，每 4 小时一个点，最后一个点是现价。本站开始记录这个市场之前没有线；中间缺的时段画成断开。":
    "Price over the past 7 days, one point every 4 hours, ending at the current price. There is no line before this site started recording the market, and missing stretches are drawn as gaps.",
  "近 7 天价格走势": "Price trend over the past 7 days",

  // -------- 列(事件)
  事件: "Event",
  表内市场: "Markets in table",
  "这个事件有几个市场在这张表里。事件里成交排在 1,000 名以外的市场不在表里。":
    "How many of this event's markets are in this table. Markets of the event that rank below the top 1,000 by volume are not in it.",
  "表内 24h 成交": "24h vol in table",
  "表里这几个市场过去 24 小时成交额的合计。":
    "Total 24-hour volume of this event's markets in the table.",
  "事件 24h 成交": "Event 24h vol",
  "整个事件过去 24 小时的成交额（Polymarket 给的数，含不在表里的市场）。":
    "Volume of the whole event over the past 24 hours (Polymarket's figure, including markets not in the table).",
  表内流动性: "Liquidity in table",
  "表里这几个市场盘口流动性的合计。":
    "Total order-book liquidity of this event's markets in the table.",
  "整个事件的未平仓量（Polymarket 给的数）。":
    "Open interest of the whole event (Polymarket's figure).",
  "表里这几个市场近 {h} 个整点小时里单笔 {usd} 以上的主动成交，买卖合计。看多久、多少钱起，跟着顶上的筛选条走。":
    "Taker fills of {usd} or more over the last {h} clock hours in this event's markets in the table, buys and sells combined. How far back it looks and the minimum fill size follow the filter bar at the top.",
  成交最大的市场: "Top market by volume",
  那个市场的价格: "Top market price",
  "成交最大的那个市场第一个结果的价格。":
    "Price of the first outcome in the event's top market by volume.",
  "那个市场的 24h 涨跌": "Top market, 24h",
  最早的截止: "Earliest end",
  "表里这几个市场里最早的截止时间还有多久。":
    "Time left until the earliest end time among this event's markets in the table.",

  // -------- 说明条
  "涨跌是价格差：+4.2¢ 就是概率涨了 4.2 个百分点；只有金额的变化才写百分比。大单净流和聪明钱的正数，都是偏向价格列那个结果。":
    "Change is a price difference: +4.2¢ means the probability rose 4.2 percentage points. Only changes in dollar amounts are written as percentages. For net flow and smart money, a positive number leans toward the outcome in the price column.",
  "「—」是没有读数，不是 0。涨跌、价差、截止：上游没给。未平仓量：市场不在成交前 500 名，或者最近两个半小时没读到。大单净流：市场进表还不满一个整点小时，或者是短周期盘。聪明钱：持仓快照没有或超过 3 小时。走势：小时线还不到两个点。":
    "“—” means no reading, not zero. Change, spread, end time: the upstream did not provide it. Open interest: the market is outside the top 500 by volume, or no reading arrived in the last two and a half hours. Net flow: the market has been in the table for less than one full clock hour, or it is a short-window market. Smart money: the holdings snapshot is missing or older than 3 hours. Trend: fewer than two hourly points so far.",
  "负风险盘（一个事件下几个互斥的结果）的未平仓量读数会跟着价格动：灰字显示，不参与排序，也不计入上面的合计。":
    "A negative-risk market (one of several mutually exclusive outcomes of an event) has an open-interest reading that moves with price: it is shown in grey, left out of sorting and not counted in the total above.",
  "大单净流现在只覆盖近 {h} 个整点小时里的 {n} 个：别的小时本站还没有读全，或者还没有记录。":
    "Net flow currently covers only {n} of the last {h} clock hours: this site has not read the other hours in full, or has no record of them yet.",
  "本站从 {time} 开始记录行情，走势线最早从那一刻画起。":
    "This site started recording market data at {time}; trend lines begin there at the earliest.",

  // -------- 导出 CSV(G31,2026-11-12):按钮和说明,以及每张总表导出时多出来的那些列头
  "导出这张表现在的样子：筛选之后的全部 {n} 行、现在的排序、显示的列":
    "Export this table as it is now: all {n} filtered rows, in the current sort, with the visible columns",
  "导出 CSV 是会员权益：每张总表都能一键导出当前的筛选、排序和显示的列。":
    "CSV export is a membership perk: every table exports in one click, with its current filters, sort and visible columns.",
  开通会员: "Become a member",
  价格对应的结果: "Price outcome",
  负风险盘: "Neg-risk market",
  "事件 slug": "Event slug",
  领先的结果: "Leading outcome",
  领先的市场: "Leading market",
  "领先的市场的 conditionId": "Leading market conditionId",
  "那个市场的 conditionId": "That market's conditionId",
  "那个市场的 24h 成交": "That market's 24h volume",
  聪明钱净额: "Smart money net",
  "聪明钱钱包（第一个结果）": "Smart wallets (first outcome)",
  "聪明钱钱包（第二个结果）": "Smart wallets (second outcome)",
  "聪明钱持仓（第一个结果）": "Smart money holdings (first outcome)",
  "聪明钱持仓（第二个结果）": "Smart money holdings (second outcome)",
  "聪明钱占比（按人数）": "Smart money share (by wallets)",
  聪明钱钱包数: "Smart wallets",
  钱包地址: "Wallet address",
  钱包名: "Wallet name",
  开赛还是截止: "Starts or closes",
  本站看到这个状态的时刻: "When this site saw this state",
  "24h 涨的市场": "Markets up 24h",
  "24h 跌的市场": "Markets down 24h",
  "24h 持平的市场": "Markets flat 24h",
  "大单 24h 笔数": "Large trades 24h (count)",
  "大单笔数 {w}": "Large trades {w} (count)",
  "大单流向第一个结果 {w}": "Large flow to first outcome {w}",
  "大单流向第二个结果 {w}": "Large flow to second outcome {w}",
  这个市场算了几个小时: "Hours counted for this market",
  "前 100 名持有人（第一个结果的份额）":
    "Top 100 holders (first outcome share)",
  "前 100 名持有人现值（第一个结果）": "Top 100 holders value (first outcome)",
  "前 100 名持有人现值（第二个结果）": "Top 100 holders value (second outcome)",
  另一边的现值: "Other side's value",
  对冲: "Hedged",
  持有天数: "Days held",
  沿用的快照时刻: "Carried-over snapshot time",
  结束日期: "End date",
  "{w}的读数": "Reading from {w}",
  读于: "Read at",
  主攻品类占比: "Main category share",
  仓位数: "Positions",
  日榜名次: "Daily board rank",
  周榜名次: "Weekly board rank",
  月榜名次: "Monthly board rank",
  总榜名次: "All-time board rank",
  已结算的市场数: "Settled markets",
  战绩读于: "Stats read at",
  敞口是下限: "Exposure is a lower bound",
  人数是下限: "Holders is a lower bound",
  成本是下限: "Cost is a lower bound",
  有成本的人数: "Holders with known cost",
  赢的结果: "Winning outcome",
  输的结果: "Losing outcome",
  那个钱包两边都有: "That wallet held both sides",
  那个钱包的份额: "That wallet's shares",
  那个钱包的成本: "That wallet's cost",
  "手续费/股": "Fee per share",
  结果数: "Outcomes",

  // -------- 嵌入图卡(G31):市场卡和未平仓量页底下那一块「嵌到别的网站」
  把这个市场的价格走势嵌到别的网站:
    "Embed this market's price chart on another site",
  把全站未平仓量这张图嵌到别的网站:
    "Embed the open-interest chart on another site",
  "60 秒缓存 · 不带脚本 · 自带署名回链 · 地址后加 ?theme=dark 是深色版；?range=1d、7d、30d、all 换区间（两个一起用就拿 & 连起来）":
    "Cached for 60 seconds · no scripts · carries an attribution link · add ?theme=dark to the address for a dark version, and ?range=1d, 7d, 30d or all to change the range (join the two with &)",
  "聪明钱下面的条：两边的持仓市值各占多少。":
    "The bar under smart money: how the holdings' market value splits between the two sides.",
  价格那一列的结果: "The outcome in the price column",
  另一个结果: "The other outcome",
};
