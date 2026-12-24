// 首页仪表盘(app/home/)的字典分片(Coinglass 方向第二期,2026-11-10)。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里
// 必须同值(lib/i18n/dict.test.ts),仪表盘和总表共用的那些(「24h 成交合计」
// 「大单成交 24h」、几条快照状态)留在 markets 分片。
// 面板标题和时间窗的英文要短:三栏最窄的时候标题、口径标签和切换要排进一行。
// 全局筛选条自己的字在 filters 分片;这一页上「筛选管什么」的那几条在这里。
export const DICT_OVERVIEW: Record<string, string> = {
  // -------- 第一屏(HomeHero.tsx)
  "WhaleWatch 盯着 Polymarket 上的大额下注：谁在买、买了什么、后来赢了没有。":
    "WhaleWatch tracks the biggest bets on Polymarket: who is buying, what they bought and whether it paid off.",
  "在 Telegram 收提醒": "Get alerts on Telegram",
  "免费，不用登录。是研究读数，不是投资建议。":
    "Free, no sign-in. Research readings, not investment advice.",
  "过去 24 小时最大的一笔鲸鱼下注": "Biggest whale bet in the past 24 hours",
  "{usd} 买了 {outcome}": "{usd} on {outcome}",
  "{n} 笔合成，均价 {p}": "{n} fills, average {p}",
  "成交价 {p}": "filled at {p}",
  现在赚还是亏: "Up or down now",
  现在赚: "Up now",
  现在亏: "Down now",
  现在持平: "Flat now",
  买中了: "The bet won",
  没买中: "The bet lost",
  "按 {p} 结算": "Settled at {p}",
  "买入 {a}，现价 {b}": "Bought at {a}, now {b}",
  "按还拿着算，不含手续费": "As if still held, before fees",
  "行情快照里暂时没有它的价格，结算后补上":
    "No price in the market snapshot right now; filled in once it settles",

  // -------- 页头
  "Polymarket 现在什么在动：场内有多少钱、哪些市场的价格在变、钱在哪些品类、鲸鱼刚做了什么、未来 24 小时有什么要截止。":
    "What is moving on Polymarket right now: how much money is in play, which prices are changing, which categories the money sits in, what whales just did and what closes in the next 24 hours.",
  "这一页的数全部来自本站自己攒的本地表：行情快照每 5 分钟一轮，这一页每分钟刷新一次，鲸鱼动作流每半分钟一次。":
    "Every figure on this page comes from this site's own local tables. The market snapshot runs every 5 minutes, this page refreshes once a minute and the whale feed every half minute.",
  "全站未平仓量是 Polymarket 给的全站读数，每 10 分钟读一次。别的合计只算这一轮快照里成交最大的 1,000 个市场，所以比 Polymarket 全站的数小。":
    "Site-wide open interest is Polymarket's own site-wide reading, read every 10 minutes. The other totals cover only the 1,000 largest markets by volume in this snapshot round, so they are smaller than Polymarket's site-wide figures.",
  "大单只算单笔 $2,000 以上的主动成交；聪明钱是本站聪明钱池里的钱包，不是全市场的持仓。":
    "Large trades are taker fills of $2,000 or more only. Smart money means the wallets in this site's smart-money pool, not the holdings of the whole market.",

  // -------- 全局筛选条在这一页管什么
  "品类和「只看自选」：异动榜、放量榜、热力图、未来 24 小时、鲸鱼动作流和底下的总表，只列这些市场。":
    'Category and "Watchlist only": Movers, Volume surge, the heat map, Next 24 hours, the whale feed and the table below list only these markets.',
  "时间窗：异动榜和热力图看这段时间的价格变化，动作流往回看这么久，总表里的大单净流加这么多个整点小时，这一段的涨跌那一列默认显示。":
    "Window: Movers and the heat map show the price change over this period, the whale feed looks back this far, net flow in the table adds up this many clock hours, and the table shows this period's change column by default.",
  "最小金额：动作流只列金额不小于它的，大单净流只加单笔不小于它的成交。":
    "Minimum size: the whale feed lists only actions at or above it, and net flow adds only fills at or above it.",
  "不跟筛选走的：指标条、全站走势和品类资金分布说的是全站；放量榜一直是 24h 成交比 7 日日均；「无大单」一直按单笔 $2,000 以上算。":
    'Not following the filters: the figures strip, Site-wide trend and Money by category describe the whole site, Volume surge always compares 24h volume with the 7-day daily average and "No large trades" always uses fills of $2,000 or more.',
  "还没有自选市场。先关掉「只看自选」，在总表里点市场名前面的 ☆ 把市场加进来。":
    'Your watchlist is empty. Turn off "Watchlist only", then click the ☆ in front of a market name in the table to add it.',
  "自选的市场里，现在没有这个品类的、可以排的市场。":
    "None of the markets on your watchlist is in this category and rankable right now.",
  "自选的市场里现在没有可以排的：要在成交最大的 1,000 个市场里、24h 成交够 $1k、不是短周期盘。":
    "None of the markets on your watchlist can be ranked right now: a market has to be among the 1,000 largest by volume, have 24h volume of $1k or more and not be short-window.",
  "这个品类现在没有可以排的市场。":
    "This category has no market to rank right now.",
  看全部品类: "Show all categories",

  // -------- 指标条
  全站指标: "Site-wide figures",
  全站未平仓量: "Open interest, site-wide",
  "还留在 Polymarket 全部市场里的钱（Polymarket 给的全站读数），每 10 分钟读一次。":
    "The money still sitting in all Polymarket markets (Polymarket's own site-wide reading), read every 10 minutes.",
  还没有读数: "No reading yet",
  "还没有 24 小时前的读数可比": "No reading from 24 hours ago to compare",
  "较 24 小时前": "vs 24h ago",
  "读数停在 {time}": "reading stopped at {time}",
  "这一轮快照里的市场（成交最大的 1,000 个）24h 成交的合计。当天已经收盘的市场不在里面，所以比 Polymarket 全站的日成交小。":
    "Total 24h volume of the markets in this snapshot round (the 1,000 largest by volume). Markets that already closed today are not included, so it is smaller than Polymarket's site-wide daily volume.",
  还没有行情快照: "No market snapshot yet",
  "本站读到的单笔 $2,000 以上的主动成交，按整点小时记。只加近 24 个整点小时里读全了的那些小时，没读全的小时不拿半截的数凑。":
    "Taker fills of $2,000 or more that this site read, kept by clock hour. Only the hours read in full among the last 24 clock hours are added; an hour read in part is left out, not counted short.",
  "单笔 $2,000 以上 · 还没有读全的小时":
    "$2,000 or more each · no fully read hour yet",
  "{n} 笔 · 单笔 $2,000 以上": "{n} fills · $2,000 or more each",
  "读全了 {h} 个小时": "{h} hours read in full",
  "聪明钱 24h 净变动": "Smart money, 24h net",
  "聪明钱池里的钱包近 24 小时的持仓变动（单笔 $1,000 以上）：新开和加仓的金额，减去减仓和清仓的金额。每小时比一次持仓得出来的。":
    "Position changes by smart-money pool wallets over the last 24 hours ($1,000 or more each): the amount opened and added, minus the amount trimmed and exited. Derived from comparing holdings once an hour.",
  聪明钱的持仓还没有比过: "Smart-money holdings have not been compared yet",
  "加 {buy} · 减 {sell} · {n} 笔": "{buy} added · {sell} cut · {n} moves",
  "持仓快照停在 {time}": "holdings snapshot stopped at {time}",
  // 指标条下面的小走势(图表化 V3)
  "全站未平仓量近 24 小时的走势":
    "Site-wide open interest over the last 24 hours",
  "24h 成交合计近 24 小时的走势": "24h volume total over the last 24 hours",
  大单成交每小时的合计: "Large trades per hour",
  聪明钱每小时的净变动: "Smart money net change per hour",
  "未来 24 小时每小时截止或开赛的市场":
    "Markets closing or starting per hour over the next 24 hours",
  这个整点没有拍到: "Not captured at this hour",
  大单合计: "Large trades",
  这一小时还没走完: "This hour is still running",
  "这一小时没读全，是下限": "Hour not read in full: a lower bound",
  净变动: "Net change",
  "没有记下 $1,000 以上的变动": "No change of $1,000 or more recorded",
  截止或开赛: "Closing or starting",
  昨天: "Yesterday",
  "24h 涨跌家数": "24h up / down",
  "平 {n} · ±0.5¢ 以内算持平": "{n} flat · within ±0.5¢ counts as flat",
  "未来 24 小时": "Next 24 hours",
  "{n} 个事件截止或开赛": "{n} events ending or starting",

  // -------- 异动榜
  异动榜: "Movers",
  异动榜的时间窗: "Movers time window",
  "5 分": "5m",
  "30 分": "30m",
  "5 分钟": "5 min",
  "30 分钟": "30 min",
  "1 小时": "1h",
  "4 小时": "4h",
  "{win}异动榜": "Movers, {win}",
  无大单: "No large trades",
  "近 24 小时里，本站没有读到这个市场单笔 $2,000 以上的主动成交（读全了至少 {n} 个整点小时）。":
    "Over the last 24 hours this site read no taker fill of $2,000 or more in this market (at least {n} clock hours were read in full).",
  "{from} 到 {to}，本站没有读到这个市场单笔 $2,000 以上的主动成交。":
    "From {from} to {to} this site read no taker fill of $2,000 or more in this market.",
  "还没有行情快照，榜单是空的。":
    "No market snapshot yet, so the list is empty.",
  "行情快照停了，这个时间窗现在没有数。":
    "The market snapshot has stopped, so this window has no figures right now.",
  "{win}前那一轮快照本站没有拍到，这个时间窗现在没有数。换一个时间窗，或者等下一轮快照。":
    "This site has no snapshot round from {win} ago, so this window has no figures right now. Pick another window, or wait for the next round.",
  "排序已经算上全部 {n} 行": "Sorting already covers all {n} rows",
  "表里现在没有可以排的市场。": "There is no market to rank right now.",
  "这个时间窗里，现价在 5¢ 到 95¢ 之间的市场没有一个变动超过 0.5¢。":
    "No market priced between 5¢ and 95¢ moved more than 0.5¢ in this window.",
  "涨跌是价格差：+4.2¢ 就是概率涨了 4.2 个百分点。只排 24h 成交 $1k 以上、现价在 5¢ 到 95¢ 之间、不是短周期盘的市场，每个时间窗列变得最多的 {n} 个。走到两头的多半已经有结果了，不列；同一场比赛、同一个事件只列变得最多的那个市场。":
    "Change is a price difference: +4.2¢ means the probability rose 4.2 points. Only markets with 24h volume of $1k or more, priced between 5¢ and 95¢ and not short-window are ranked, and each window lists the {n} biggest moves. Markets at either end have mostly been decided and are left out; one game or event shows only its biggest mover.",
  "时间窗跟着顶上的筛选条走。5 分和 30 分是这一栏自己的，比筛选条上最短的还短；筛选条上的时间窗一换，这一栏就回到跟着它走。":
    "The window follows the filter bar at the top. 5m and 30m belong to this panel only, shorter than the shortest window on the bar. Change the window on the bar and this panel follows it again.",
  "5 分钟、30 分钟、4 小时是本站两轮快照的价格相减，1 小时、24 小时、7 天是 Polymarket 给的数。":
    "The 5-minute, 30-minute and 4-hour changes are the price difference between two of this site's snapshot rounds. The 1-hour, 24-hour and 7-day changes are Polymarket's own figures.",
  "「无大单」只在 1 小时和 24 小时标：那段时间里本站没有读到这个市场单笔 $2,000 以上的主动成交。它不跟筛选条上的最小金额走。没有标的不等于有大单，也可能是本站那段时间没有读全。":
    '"No large trades" is shown for the 1-hour and 24-hour windows only: this site read no taker fill of $2,000 or more in the market over that period. It does not follow the minimum size on the filter bar. A missing tag does not mean there were large trades. It can also mean this site did not read the whole period.',
  "24h 成交 {usd}": "24h vol {usd}",

  // -------- 放量榜(和异动榜同一栏,标题条上切换)
  放量榜: "Volume surge",
  看异动榜还是放量榜: "Movers or Volume surge",
  异动: "Movers",
  放量: "Surge",
  "24h 成交 ÷ 7 日日均": "24h vol ÷ 7d daily avg",
  在总表里按量比排: "Rank by volume ratio in All markets",
  "7 日日均 {usd}": "7d daily avg {usd}",
  "24h 成交是 7 日日均的 {x} 倍":
    "24h volume is {x} times the 7-day daily average",
  "现在没有市场的 24h 成交超过自己的 7 日日均（只排 24h 成交 {usd} 以上、上线满 7 天、现价在 5¢ 到 95¢ 之间的）。":
    "No market's 24h volume is above its own 7-day daily average right now (only markets with 24h volume of {usd} or more, listed for 7 days and priced between 5¢ and 95¢ are ranked).",
  "倍数 = 24h 成交 ÷ 7 日日均（7 日成交 ÷ 7）。3.0× 就是这 24 小时的成交是平时一天的三倍。成交是 Polymarket 给的数。":
    "Multiple = 24h volume ÷ 7-day daily average (7-day volume ÷ 7). 3.0× means the last 24 hours traded three times a normal day. Volume figures are Polymarket's own.",
  "只排 24h 成交 {usd} 以上、倍数大于 1、现价在 5¢ 到 95¢ 之间、不是短周期盘的市场，列倍数最大的 {n} 个，同一个事件只列一个。上线不满 7 天的不排：它的 7 日成交几乎就是全部成交，除以 7 得出的日均偏小，倍数是虚高的。":
    "Only markets with 24h volume of {usd} or more, a multiple above 1 and a price between 5¢ and 95¢ that are not short-window are ranked; the {n} largest multiples are listed, one per event. Markets listed for less than 7 days are left out: their 7-day volume is nearly all their volume, so dividing by 7 gives a daily average that is too small and a multiple that is too high.",
  "最大是 7.0×：7 天的成交全在这 24 小时里。放量榜不跟筛选条上的时间窗和最小金额走，只跟品类和自选走。":
    "The maximum is 7.0×: all of the 7-day volume fell in the last 24 hours. Volume surge does not follow the window or minimum size on the filter bar, only the category and the watchlist.",

  // -------- 品类资金分布
  品类资金分布: "Money by category",
  占比: "Share",
  "较 24h 前": "vs 24h ago",
  "这个品类的 24h 成交合计，和 24 小时前那个整点拍下的合计比，变了百分之几。":
    "How much this category's total 24h volume changed, in percent, against the total recorded at the clock hour 24 hours earlier.",
  回到全部品类: "Back to all categories",
  这一页只看这个品类: "Show only this category on this page",
  "还没有行情快照，品类分布是空的。":
    "No market snapshot yet, so there is no category breakdown.",
  "最近一轮快照没有读完，合计可能缺一截，这一轮先不和 24 小时前比。":
    "The latest snapshot round did not finish, so the totals may be short. This round is not compared with 24 hours ago.",
  "本站还没有 24 小时前的合计可比：记录不满一天，或者那个整点没有拍到。":
    "This site has no total from 24 hours ago to compare with yet: either the record is less than a day old or that clock hour was not captured.",
  "这一轮快照里的 {n} 个市场按品类合计（快照每轮读 24h 成交最大的 1,000 个市场）。占比是这个品类的 24h 成交占全部的比例；Polymarket 没有给品类的市场归在「其他」。":
    'The {n} markets in this snapshot round, totalled by category (each round reads the 1,000 markets with the largest 24h volume). Share is the category\'s part of all 24h volume. Markets Polymarket gives no category for are grouped under "Other".',
  "市场数算的是快照里的全部市场，连总表默认不显示的两类（24h 成交不到 $1,000 的、短周期盘）也在内，所以会比筛选条里的数多一点。":
    "The market count covers every market in the snapshot, including the two kinds All markets hides by default (under $1,000 of 24h volume, and short-window markets), so it can be slightly higher than the count in the filter bar.",
  "「较 24h 前」：这个品类的 24h 成交合计，和 {time} 那个整点拍下的同一种合计比，变了百分之几。":
    '"vs 24h ago": how much this category\'s total 24h volume changed, in percent, against the same total recorded at the {time} clock hour.',
  "「较 24h 前」：这个品类的 24h 成交合计，和 24 小时前那个整点拍下的同一种合计比，变了百分之几。":
    '"vs 24h ago": how much this category\'s total 24h volume changed, in percent, against the same total recorded at the clock hour 24 hours earlier.',
  "点品类的名字，这一页的榜单、热力图、日历、动作流和总表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走，列的一直是全部品类。":
    "Click a category name and the lists, heat map, calendar, whale feed and table on this page show only that category. It is the same as picking it in the filter bar at the top. Click it again to return to all categories. This table itself is not filtered: it always lists every category.",

  // -------- 鲸鱼动作流
  鲸鱼动作流: "Whale feed",
  种类: "Type",
  持仓变动: "Position change",
  发现页: "Discovery",
  成交: "Traded",
  "累计买入过 {usd} 档": "Bought past the {usd} tier",
  结算盈利: "Won at settlement",
  "{n} 个同批新钱包": "{n} new wallets in one batch",
  "{n} 个聪明钱钱包": "{n} smart-money wallets",
  未知市场: "Unknown market",
  "去「{page}」看全": "See all of these on {page}",
  "这是那一次持仓快照的时刻：变动发生在它之前的一小时里。":
    "This is the time of that holdings snapshot. The change happened during the hour before it.",
  "这是本站第一次在大赢家榜上看到它的时刻，不是结算的时刻。":
    "This is when this site first saw it on the big-winners list, not when the market settled.",
  "近 {win} · ≥ {usd}": "Last {win} · ≥ {usd}",
  "近 {win}这个品类没有符合条件的动作。把时间窗放长、最小金额调低，或者换一个种类、换一个品类。":
    "No action in this category in the last {win} matches. Lengthen the window, lower the minimum size, or pick another type or category.",
  "近 {win}没有符合条件的动作。把时间窗放长、最小金额调低，或者换一个种类。":
    "No action in the last {win} matches. Lengthen the window, lower the minimum size or pick another type.",
  "还没有自选市场，所以这里是空的。":
    "Your watchlist is empty, so there is nothing here.",
  "最近 {n} 条符合条件的动作里，没有自选市场上的。把时间窗放长、最小金额调低，或者换一个种类。":
    "None of the latest {n} matching actions is on a market you watch. Lengthen the window, lower the minimum size or pick another type.",
  "近 {win}、金额不小于 {usd} 的动作，新的在前，最多 {n} 条。金额：大单和组合单是成交额，共识是这批钱包的净买入，持仓变动是变动的金额，拆单累计是留存成本，大赢家是盈利。":
    "Actions from the last {win} of {usd} or more, newest first, up to {n}. The amount is the traded value for large trades and combos, the wallets' net buying for consensus, the size of the change for position changes, the retained cost for accumulation and the profit for big winners.",
  "大单只列引擎按告警门槛记下来的成交（默认单笔 $10,000 起）。最小金额调到这个门槛以下，多出来的是别的几类动作，不是更小的成交。":
    "Large trades are only the fills the engine recorded at its alert threshold ($10,000 or more per fill by default). Lowering the minimum size below that threshold adds other types of action, not smaller fills.",
  "往回看多久、金额多少起、只看哪个品类，都跟着顶上的筛选条走。品类是行情快照给的，只认现在还在成交前 1,000 名里的市场；组合单跨好几个市场，没有品类，选了品类就不列。":
    "How far back it looks, the minimum amount and the category all follow the filter bar at the top. Category comes from the market snapshot, so only markets still among the top 1,000 by volume have one. Combos span several markets and have no category, so they are not listed once a category is picked.",
  "「只看自选」是在你的浏览器里挑的：先取最近 {n} 条，再留下自选市场上的那些。自选的市场不会发给服务器。":
    '"Watchlist only" is applied in your browser: the latest {n} items are fetched, then only those on your watched markets are kept. The markets you watch are never sent to the server.',
  "只从最近 {n} 条里挑了自选市场上的；更早的没有看：点每一条前面的标签，去那一页看全。":
    "Only the latest {n} items were searched for your watched markets, and earlier ones were not checked. Click the tag in front of an item to see them all on its own page.",
  "持仓变动每小时比一次，最近比到 {time}；清仓要等下一次确认了才列。":
    "Position changes are compared once an hour, most recently at {time}. An exit is listed only after the next comparison confirms it.",
  "持仓变动每小时比一次；清仓要等下一次确认了才列。":
    "Position changes are compared once an hour. An exit is listed only after the next comparison confirms it.",
  "点每一条前面的标签，去那一页看这一类的全部记录。":
    "Click the tag in front of an item to see every record of that type on its own page.",
  "更早的没有列出来：点每一条前面的标签，去那一页看全。":
    "Earlier items are not listed. Click the tag in front of an item to see them all on its own page.",
  "持仓变动：聪明钱的持仓还没有比过，这一类现在是空的。":
    "Position changes: smart-money holdings have not been compared yet, so this type is empty for now.",
  "持仓变动：聪明钱的持仓快照停在 {time}，之后的变动还没有。":
    "Position changes: the smart-money holdings snapshot stopped at {time}, so later changes are not here yet.",

  // -------- 市场热力图
  市场热力图: "Market heat map",
  "{title} · 24h 成交 {vol} · {win} {ch} · 现价 {price}":
    "{title} · 24h vol {vol} · {win} {ch} · price {price}",
  "面积 = 24h 成交": "Area = 24h volume",
  "颜色 = {win}的价格变化": "Color = {win} price change",
  "还没有行情快照，热力图是空的。":
    "No market snapshot yet, so the heat map is empty.",
  "面积是 24h 成交，颜色是所选时间窗（现在是{win}）里的价格变化：绿涨红跌，变得越多越深，±{cap}¢ 封顶；±0.5¢ 以内和没有读数的是灰的。":
    "Area is 24h volume and color is the price change over the selected window (now {win}): green is up, red is down, deeper means a bigger move, capped at ±{cap}¢. Moves within ±0.5¢ and markets with no reading are grey.",
  "时间窗跟着顶上的筛选条走，越长封顶值越宽（1 小时 ±3¢、4 小时 ±5¢、24 小时 ±10¢、7 天 ±20¢）。面积不跟时间窗走，一直是 24h 成交。":
    "The window follows the filter bar at the top, and a longer window has a wider cap (1h ±3¢, 4h ±5¢, 24h ±10¢, 7d ±20¢). Area does not follow the window: it is always 24h volume.",
  "4 小时前那一轮快照本站没有拍到，这个时间窗现在没有颜色。换一个时间窗，或者等下一轮快照。":
    "This site has no snapshot round from 4 hours ago, so this window has no color right now. Pick another window, or wait for the next round.",
  "只画 24h 成交最大的 {n} 个市场（不含短周期盘）。块太小放不下名字的时候只留颜色，鼠标停上去看得到全名和数；点一块打开它的市场卡。":
    "Only the {n} markets with the largest 24h volume are drawn (short-window markets excluded). A block too small for its name shows color only: hover to see the full name and figures. Click a block to open its market card.",

  // -------- 未来 24 小时
  开赛: "Starts",
  "{span}后": "in {span}",
  "还没有行情快照，这里是空的。": "No market snapshot yet, so this is empty.",
  "表里没有未来 24 小时截止或开赛的市场。":
    "No market in the table ends or starts in the next 24 hours.",
  "筛出来的市场里没有未来 24 小时截止或开赛的。":
    "None of the filtered markets ends or starts in the next 24 hours.",
  "未来 24 小时共 {m} 个市场（{e} 个事件）截止或开赛，这里列 24h 成交最大的 {n} 个事件。":
    "{m} markets ({e} events) end or start in the next 24 hours. The {n} events with the largest 24h volume are listed here.",
  "结算进度：表里现在没有在挑战期或被质疑的市场。":
    "Settlement: no market in the table is in a challenge window or challenged right now.",
  "结算进度：筛出来的市场里现在没有在挑战期或被质疑的。":
    "Settlement: none of the filtered markets is in a challenge window or challenged right now.",
  "结算进度：表里有 {p} 个市场有人提交了结果、还在挑战期；{d} 个被质疑。":
    "Settlement: {p} markets in the table have a proposed result and are in the challenge window; {d} are challenged.",
  "被质疑的：": "Challenged: ",
  "（共 {n} 个）": " ({n} in all)",
  "未来 24 小时要截止的市场和要开赛的比赛，同一个事件的并成一行，按时间排。体育比赛看开赛时刻，别的市场看写明的截止时间；结算可能比截止晚。":
    "Markets ending and games starting in the next 24 hours, one row per event, in time order. Sports games use the start time and other markets the stated end time. Settlement can come later than the end time.",
  "只列 24h 成交最大的 {n} 个事件；只算这一轮快照里的市场（成交最大的 1,000 个），不含短周期盘。":
    "Only the {n} events with the largest 24h volume are listed. Only markets in this snapshot round (the 1,000 largest by volume) are counted, and short-window markets are excluded.",
  "结算进度读的是 Polymarket 给的 UMA 结算状态：有人提交了结果就进挑战期，挑战期里有人反对就是被质疑。":
    "Settlement progress reads the UMA resolution status Polymarket reports: once a result is proposed the market enters the challenge window, and if someone objects during it the market is challenged.",
  "列哪些市场跟着顶上筛选条的品类和「只看自选」走；它看的是往后的 24 小时，时间窗和最小金额不管它。":
    'Which markets are listed follows the category and "Watchlist only" filters at the top. This panel looks 24 hours ahead, so the window and minimum size do not apply to it.',

  // -------- 总表预览
  "全市场总表 · 24h 成交最大的 {n} 个": "All markets · top {n} by 24h volume",
  "看全部 {n} 个市场": "See all {n} markets",
  "全市场总表 · {scope}": "All markets · {scope}",
  "全市场总表 · {scope} · 24h 成交最大的 {n} 个":
    "All markets · {scope} · top {n} by 24h volume",
  "这里只列筛选之后 24h 成交最大的 {n} 个市场，排序也只在这 {n} 个里排。搜索和其余的市场在全市场总表里，筛选会原样跟过去。「—」是没有读数，不是 0。":
    'Only the {n} filtered markets with the largest 24h volume are listed here, and sorting covers just these {n}. Search and the rest of the markets are in All markets, and your filters carry over as they are. "—" means no reading, not 0.',
  // -------- 全站走势(图表化 V6,2026-11-13)
  "全站未平仓量是 Polymarket 给的全站读数（所有市场），每 10 分钟读一次，和未平仓量页的走势图是同一份。":
    "Site-wide open interest is Polymarket's own site-wide reading (all markets), taken every 10 minutes; it is the same series as the chart on the Open interest page.",
  "成交只算行情快照里的市场（成交最大的 1,000 个）：每个市场这一小时的累计成交减上一小时的，加起来。刚进前 1,000 的市场头一个小时减不了，所以比 Polymarket 全站的成交小；还没走完的这一小时算到最新一轮快照为止。":
    "Volume counts only the markets in the market snapshot (the 1,000 with the most volume): each market's cumulative volume at the end of the hour minus the hour before, added up. A market's first hour in the top 1,000 can't be differenced, so this is smaller than Polymarket's site-wide volume; the current hour runs up to the latest snapshot.",
  "大单净买入是单笔 $2,000 以上的主动买入减主动卖出，和指标条上的「大单成交」是同一批成交。买哪一边都算买入：买 No 也是买入。":
    'Large-trade net buying is taker buys minus taker sells of fills of $2,000 or more, the same fills as "Large trades" in the figures strip. Buying either side counts as buying: buying No is a buy too.',
  "「近 24 小时」「近 7 天」一小时一段，「近 30 天」一天一段，按这台设备的时区分日子。三样都是全站的数，不跟顶上的筛选条走。只是读数，不是信号。":
    '"24 hours" and "7 days" have one slot per hour, "30 days" one per day, split into days in this device\'s time zone. All three are site-wide figures and don\'t follow the filter bar at the top. Readings only, not signals.',
  "还没有读数。引擎每 10 分钟读一次全站未平仓量、每 5 分钟存一轮行情快照，过了整点这里就有柱了。":
    "No readings yet. The engine reads site-wide open interest every 10 minutes and stores a market snapshot every 5 minutes; bars appear here after the next full hour.",
  每小时成交: "Volume per hour",
  每天成交: "Volume per day",
  "大单净买入（≥ $2k）": "Large-trade net buying (≥ $2k)",
  "{head}（还没走完）": "{head} (in progress)",
  "{head}（今天，还没过完）": "{head} (today, in progress)",
  "这一小时还没走完，是下限": "This hour isn't over yet: a lower bound",
  "这一小时只读到一部分，是下限":
    "Only part of this hour was read: a lower bound",
  "今天还没过完，是下限": "Today isn't over yet: a lower bound",
  "读全了 {r} / {n} 个小时，是下限":
    "{r} of {n} hours fully read: a lower bound",
  "本站从 {date} 起记录，更早的没有存。":
    "This site has been recording since {date}; nothing earlier is stored.",
  "线是全站未平仓量；灰柱是成交；绿柱、红柱是大单买得多、卖得多。":
    "The line is site-wide open interest, grey bars are volume, and green and red bars show large trades buying more or selling more.",
  "浅色的柱是下限：那一段还没走完，或者有小时没读全。":
    "Pale bars are lower bounds: the slot isn't over yet, or some hours weren't fully read.",
  "灰底那一段什么都没读到：断开，不补 0。":
    "A grey band means nothing was read in that slot: the line breaks there and nothing is filled in as 0.",
  "，这一段": ", over this period",
  这一段成交: "Volume over this period",
  大单净买入: "Large-trade net buying",
  "（买 {b} · 卖 {s}）": "(bought {b} · sold {s})",
  "未平仓量读数停在 {time}": "Open interest reading stopped at {time}",
  "全站走势，{range}：全站未平仓量、成交、大单净买入。用左右方向键逐段查看。":
    "Site-wide trend, {range}: site-wide open interest, volume and large-trade net buying. Use the left and right arrow keys to step through it.",
  "大单 买 / 卖": "Large trades bought / sold",
  "成交：{why}": "Volume: {why}",
  "大单：{why}": "Large trades: {why}",
  这一段什么都没读到: "Nothing was read in this slot",
  "{usd}（{pct}）": "{usd} ({pct})",
  // 图表化 V7:异动榜、放量榜、品类资金分布的小图
  "涨跌下面的条以 0 为轴，往右绿是涨、往左红是跌，这张榜里变得最多的那个最长。名字右边的小走势不管选哪个时间窗都是近 24 小时：每个整点的收盘价，最后一个点是现价，只看形状。「只看自选」的时候不画小走势：自选的市场不发给服务器。":
    "The bar under each change is centred on 0: green to the right is up, red to the left is down, and the biggest move in this list is the longest. The small trend right of the name is always the last 24 hours, whatever the window: the close of each clock hour, with the current price as the last point; only its shape matters. With “Watchlist only” there is no trend, because the watchlist is never sent to the server.",
  "倍数下面的灰条刻度固定，满格是 7.0×，换一批市场也不重新伸缩。":
    "The grey bar under each multiple has a fixed scale: a full bar is 7.0×, and it does not rescale for a different set of markets.",
  "近 24 小时的价格：每个整点的收盘，最后一个点是现价。涨了是绿线、跌了是红线；没读到的整点断开。":
    "Price over the last 24 hours: the close of each clock hour, with the current price as the last point. Green if it went up, red if it went down; an hour with no reading is a gap.",
  "近 24 小时价格走势": "Price over the last 24 hours",
  "这个品类的 24h 成交，近 7 天每 4 小时一个点（那几个小时里最后一个整点拍下的合计），最后一个点是这一轮的数。只看形状；没拍到的那几个小时断开。":
    "This category's 24-hour volume over the last 7 days, one point every 4 hours (the total captured at the last clock hour in them), with this round's figure as the last point. Only its shape matters; hours that were not captured are gaps.",
  "{cat}近 7 天的 24h 成交走势": "{cat}: 24-hour volume over the last 7 days",

  // 按订单(拆单聚合 S18)
  "这张合单是在页面上现切的，只看得到过门槛的成交，合计是下限。":
    "This order was grouped on the page from fills above the alert threshold only, so its total is a lower bound.",
  "按订单时，大单一行是一张合单：同一钱包、同一结果、同一方向的连续成交。合单引擎记过的，金额是它的合计，含抓取下限以下的小单和点名补读补上的成交，不含挂单成交；引擎没记过的（上线之前、关着或出错的时段）在页面上现切，只看得到过门槛的成交，金额前写「≥」。最小金额比的是合计，一行的时刻是最后一笔成交的时刻。":
    'In the by-order view each large trade row is one order: consecutive fills by the same wallet on the same outcome and side. For orders the order engine recorded, the amount is its total, including small fills below the fetch floor and fills added by the targeted re-reads, but not maker fills. Orders the engine did not record (before it started, or while it was off or failing) are grouped on the page from fills above the alert threshold only, so their amount is shown with "≥". The minimum amount is compared with the total, and a row\'s time is the time of its last fill.',
  // 首页三步引导(W17,app/home/OnboardingCard.tsx)
  把想盯的市场加进自选: "Add the markets you follow to your watchlist",
  建一条个人规则: "Create a personal rule",
  接通推送: "Connect a push channel",
  "在市场总表点市场名前面的 ☆。首页和各个榜单的「只看自选」就只列它们；自选只存在这台浏览器里。":
    "On the Markets table, click the ☆ before a market's name. “Watchlist only” on the home page and the boards then lists just those markets; the watchlist is kept in this browser only.",
  "盯住一个钱包、一个市场或者一类信号，命中了就通知你。也可以在钱包页、市场卡上点「关注」，条件会带好。":
    "Follow a wallet, a market or a kind of signal and get notified when it matches. You can also click “Watch” on a wallet page or a market card, and the conditions are filled in for you.",
  "绑定 Telegram 或者开启浏览器推送，规则命中时推到手机或电脑。不接也能在「通知中心」看。":
    "Link Telegram or turn on browser push, and matches are pushed to your phone or computer. Without one, they still show up in your Inbox.",
  去市场总表: "Go to Markets",
  登录后继续: "Sign in to continue",
  新建规则: "New rule",
  去账号连接: "Go to Connections",
  三步都做完了: "All three steps done",
  三步用起来: "Get started in three steps",
  "规则命中时会推给你。规则在「我的 → 监控规则」里随时改。":
    "Matches will be pushed to you. You can change your rules any time under “My account → Monitoring”.",
  "已完成 {done}/3。做完以后，你关心的钱包和市场一有动静就会推给你。":
    "{done}/3 done. Once you finish, you are told as soon as the wallets and markets you care about move.",
  关闭: "Close",
  不再显示: "Don't show again",
  "（已完成）": " (done)",
  "Telegram、Discord 私信和浏览器推送要会员；免费账户的通知进「通知中心」，有延迟。":
    "Telegram, Discord DMs and browser push need a membership; a free account's notifications go to the Inbox, with a delay.",
};
