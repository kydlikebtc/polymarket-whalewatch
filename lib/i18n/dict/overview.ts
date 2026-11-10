// 首页仪表盘(app/home/)的字典分片(Coinglass 方向第二期,2026-11-10)。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里
// 必须同值(lib/i18n/dict.test.ts),仪表盘和总表共用的那些(「24h 成交合计」
// 「大单成交 24h」、几条快照状态)留在 markets 分片。
// 面板标题和时间窗的英文要短:三栏最窄的时候标题、口径标签和切换要排进一行。
export const DICT_OVERVIEW: Record<string, string> = {
  // -------- 页头
  "Polymarket 现在什么在动：场内有多少钱、哪些市场的价格在变、钱在哪些品类、鲸鱼刚做了什么、未来 24 小时有什么要截止。":
    "What is moving on Polymarket right now: how much money is in play, which prices are changing, which categories the money sits in, what whales just did and what closes in the next 24 hours.",
  "这一页的数全部来自本站自己攒的本地表：行情快照每 5 分钟一轮，这一页每分钟刷新一次，鲸鱼动作流每半分钟一次。":
    "Every figure on this page comes from this site's own local tables. The market snapshot runs every 5 minutes, this page refreshes once a minute and the whale feed every half minute.",
  "全站未平仓量是 Polymarket 给的全站读数，每 10 分钟读一次。别的合计只算这一轮快照里成交最大的 1,000 个市场，所以比 Polymarket 全站的数小。":
    "Site-wide open interest is Polymarket's own site-wide reading, read every 10 minutes. The other totals cover only the 1,000 largest markets by volume in this snapshot round, so they are smaller than Polymarket's site-wide figures.",
  "大单只算单笔 $2,000 以上的主动成交；聪明钱是本站聪明钱池里的钱包，不是全市场的持仓。":
    "Large trades are taker fills of $2,000 or more only. Smart money means the wallets in this site's smart-money pool, not the holdings of the whole market.",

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
  "这个时间窗里没有市场的价格变动超过 0.5¢。":
    "No market moved more than 0.5¢ in this window.",
  "涨跌是价格差：+4.2¢ 就是概率涨了 4.2 个百分点。只排 24h 成交 $1k 以上、不是短周期盘的市场，每个时间窗列变得最多的 {n} 个。":
    "Change is a price difference: +4.2¢ means the probability rose 4.2 points. Only markets with 24h volume of $1k or more that are not short-window are ranked, and each window lists the {n} biggest moves.",
  "5 分钟和 30 分钟是本站两轮快照的价格相减，1 小时和 24 小时是 Polymarket 给的数。":
    "The 5-minute and 30-minute changes are the price difference between two of this site's snapshot rounds. The 1-hour and 24-hour changes are Polymarket's own figures.",
  "「无大单」只在 1 小时和 24 小时标：那段时间里本站没有读到这个市场单笔 $2,000 以上的主动成交。没有标的不等于有大单，也可能是本站那段时间没有读全。":
    '"No large trades" is shown for the 1-hour and 24-hour windows only: this site read no taker fill of $2,000 or more in the market over that period. A missing tag does not mean there were large trades. It can also mean this site did not read the whole period.',
  "24h 成交 {usd}": "24h vol {usd}",

  // -------- 品类资金分布
  品类资金分布: "Money by category",
  占比: "Share",
  "较 24h 前": "vs 24h ago",
  "这个品类的 24h 成交合计，和 24 小时前那个整点拍下的合计比，变了百分之几。":
    "How much this category's total 24h volume changed, in percent, against the total recorded at the clock hour 24 hours earlier.",
  在全市场总表里只看这个品类: "Show only this category in All markets",
  "还没有行情快照，品类分布是空的。":
    "No market snapshot yet, so there is no category breakdown.",
  "最近一轮快照没有读完，合计可能缺一截，这一轮先不和 24 小时前比。":
    "The latest snapshot round did not finish, so the totals may be short. This round is not compared with 24 hours ago.",
  "本站还没有 24 小时前的合计可比：记录不满一天，或者那个整点没有拍到。":
    "This site has no total from 24 hours ago to compare with yet: either the record is less than a day old or that clock hour was not captured.",
  "这一轮快照里的 {n} 个市场按品类合计（快照每轮读 24h 成交最大的 1,000 个市场）。占比是这个品类的 24h 成交占全部的比例；Polymarket 没有给品类的市场归在「其他」。":
    'The {n} markets in this snapshot round, totalled by category (each round reads the 1,000 markets with the largest 24h volume). Share is the category\'s part of all 24h volume. Markets Polymarket gives no category for are grouped under "Other".',
  "「较 24h 前」：这个品类的 24h 成交合计，和 {time} 那个整点拍下的同一种合计比，变了百分之几。":
    '"vs 24h ago": how much this category\'s total 24h volume changed, in percent, against the same total recorded at the {time} clock hour.',
  "「较 24h 前」：这个品类的 24h 成交合计，和 24 小时前那个整点拍下的同一种合计比，变了百分之几。":
    '"vs 24h ago": how much this category\'s total 24h volume changed, in percent, against the same total recorded at the clock hour 24 hours earlier.',
  "点品类的名字，在全市场总表里只看这个品类。":
    "Click a category name to see only that category in All markets.",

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
  "近 24 小时没有符合这两个条件的动作。把金额档调低，或者换一个种类。":
    "No action in the last 24 hours matches both filters. Lower the amount or pick another type.",
  "近 24 小时、金额不小于所选那一档的动作，新的在前，最多 {n} 条。金额：大单和组合单是成交额，共识是这批钱包的净买入，持仓变动是变动的金额，拆单累计是留存成本，大赢家是盈利。":
    "Actions from the last 24 hours at or above the chosen amount, newest first, up to {n}. The amount is the traded value for large trades and combos, the wallets' net buying for consensus, the size of the change for position changes, the retained cost for accumulation and the profit for big winners.",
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
  "{title} · 24h 成交 {vol} · 24h {ch} · 现价 {price}":
    "{title} · 24h vol {vol} · 24h {ch} · price {price}",
  "面积 = 24h 成交": "Area = 24h volume",
  "颜色 = 24h 价格变化": "Color = 24h price change",
  "还没有行情快照，热力图是空的。":
    "No market snapshot yet, so the heat map is empty.",
  "面积是 24h 成交，颜色是 24 小时的价格变化：绿涨红跌，变得越多越深，±{cap}¢ 封顶；±0.5¢ 以内和上游没给变化的是灰的。":
    "Area is 24h volume and color is the 24-hour price change: green is up, red is down, deeper means a bigger move, capped at ±{cap}¢. Moves within ±0.5¢ and markets with no change from the upstream are grey.",
  "只画 24h 成交最大的 {n} 个市场（不含短周期盘）。块太小放不下名字的时候只留颜色，鼠标停上去看得到全名和数；点一块打开它的市场卡。":
    "Only the {n} markets with the largest 24h volume are drawn (short-window markets excluded). A block too small for its name shows color only: hover to see the full name and figures. Click a block to open its market card.",

  // -------- 未来 24 小时
  开赛: "Starts",
  "{span}后": "in {span}",
  "还没有行情快照，这里是空的。": "No market snapshot yet, so this is empty.",
  "表里没有未来 24 小时截止或开赛的市场。":
    "No market in the table ends or starts in the next 24 hours.",
  "未来 24 小时共 {m} 个市场（{e} 个事件）截止或开赛，这里列 24h 成交最大的 {n} 个事件。":
    "{m} markets ({e} events) end or start in the next 24 hours. The {n} events with the largest 24h volume are listed here.",
  "结算进度：表里现在没有在挑战期或被质疑的市场。":
    "Settlement: no market in the table is in a challenge window or challenged right now.",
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

  // -------- 总表预览
  "全市场总表 · 24h 成交最大的 {n} 个": "All markets · top {n} by 24h volume",
  "看全部 {n} 个市场": "See all {n} markets",
  "这里只列 24h 成交最大的 {n} 个市场，排序也只在这 {n} 个里排。品类筛选、搜索、自选和其余的市场在全市场总表里。「—」是没有读数，不是 0。":
    'Only the {n} markets with the largest 24h volume are listed here, and sorting covers just these {n}. Category filters, search, the watchlist and the rest of the markets are in All markets. "—" means no reading, not 0.',
};
