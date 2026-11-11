// 热力图页(app/heatmap/,Coinglass 方向第三期 ③ G6 + G7,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「市场热力图」「面积 = 24h 成交」「颜色 = {win}的价格变化」
// 「未细分」「二级品类」这些早就在别的分片里了,这里不重复。
// 用词跟着别的分片走:未平仓量 = open interest,大单 = large trades,负风险盘 =
// neg-risk market,整点 = clock hour,短周期盘 = short-window markets,快照 = snapshot。
export const DICT_HEATMAP: Record<string, string> = {
  热力图: "Heat map",
  完整热力图: "Full heat map",

  // 页头和筛选条
  "钱在哪里、往哪边走：一块一个市场，面积是成交或未平仓量，颜色是涨跌；下面是每个品类每个小时、每一天的成交和大单。":
    "Where the money is and which way it moves: a tile per market, sized by volume or open interest and colored by the change; below it, each category's volume and large trades per hour and per day.",
  "只算本站行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮。更小的市场和短周期涨跌盘不在这里。":
    "Only the markets in this site's market snapshot count: the 1,000 Polymarket markets with the most 24-hour volume, refreshed every 5 minutes. Smaller markets and short-window up/down markets are not here.",
  "品类是 Polymarket 给事件打的标签（本站按事件查一次记下来）；有事件、没有标签的归在「其他」，本站还没查过的事件不算进任何一个品类。":
    'The category is the tag Polymarket puts on an event (this site looks it up once per event and keeps it). Events without a tag go under "Other"; events this site has not looked up yet count toward no category.',
  "大单只算单笔 $2,000 以上的主动成交，买和卖加在一起：几个市场的净流朝向各自的第一个结果，加在一起说明不了方向。":
    "Large trades are taker fills of $2,000 or more, buys and sells added together: each market's net flow points at its own first outcome, so a sum across markets says nothing about direction.",
  "品类：热力图只画这个品类的市场，按二级品类分组；格子一行一个二级品类。":
    "Category: the heat map draws only this category's markets, grouped by subcategory; the grid has a row per subcategory.",
  "只看自选：热力图只画你加了星标的市场。格子不跟它走：一格说的是一个品类的全部。":
    "Watchlist only: the heat map draws only the markets you starred. The grid does not follow it: a cell covers a whole category.",
  "时间窗：热力图的颜色看这段时间的变化（未平仓量没有 7 天的，按 24 小时）。格子不跟它走，自己选 48 小时或 30 天。":
    "Window: the heat map's color is the change over this window (open interest has no 7-day change, so 24 hours is used). The grid does not follow it and has its own 48 hours / 30 days switch.",
  "最小金额：格子选「大单成交」的时候，只加单笔不小于它的成交。热力图不跟它走。":
    'Minimum size: when the grid shows "Large trades", it adds only fills at least this large. The heat map does not follow it.',
  "行情快照停在 {time}，热力图是那一刻的样子。引擎恢复之后会自己接上。":
    "The market snapshot stopped at {time}, so the heat map shows that moment. It picks up again once the engine is back.",
  "最近一轮行情快照没读完，热力图可能缺几个市场；下一轮读完就齐了。":
    "The latest snapshot round was not read in full, so a few markets may be missing from the heat map; the next complete round fills them in.",
  "这一轮行情快照里没有「{cat}」这个品类的市场，记录里也没有。":
    'The current snapshot has no market in the category "{cat}", and neither do the records.',

  // 市场热力图
  面积按什么: "Size tiles by",
  颜色按什么: "Color tiles by",
  未平仓量变化: "OI change",
  "面积 = 未平仓量": "Area = open interest",
  "颜色 = {win}的未平仓量变化": "Color = {win} open-interest change",
  "只看{cat}：热力图按二级品类分，格子一行一个二级品类":
    "Show only {cat}: the heat map groups by subcategory and the grid has a row per subcategory",
  "负风险盘：未平仓量的读数跟着价格动，不画也不上色":
    "Neg-risk market: its open-interest reading moves with the price, so it is neither sized nor colored by it",
  "未平仓量 {usd}": "Open interest {usd}",
  "{win}价格 {ch} · 现价 {price}": "{win} price {ch} · now {price}",
  "{win}未平仓量 {ch} · 现价 {price}": "{win} open interest {ch} · now {price}",
  "一块一个市场，按品类分组（选了品类就按二级品类分）；组的标题写着这一组面积的合计，点一下就只看这个品类。":
    "A tile per market, grouped by category (by subcategory once a category is picked). A group's title carries the group's total, and clicking it shows only that category.",
  "面积：24h 成交，或未平仓量（还留在市场里的钱，每小时读一次，只有成交前 500 名的市场有）。负风险盘的未平仓量读数跟着价格动，和别的市场比不了：按未平仓量画的时候不画它们，按未平仓量变化上色的时候它们是灰的。":
    "Size: 24h volume, or open interest (the money still in the market, read hourly and only for the 500 markets with the most volume). A neg-risk market's open-interest reading moves with its price and cannot be compared with other markets: such markets are left out when tiles are sized by open interest, and are grey when tiles are colored by its change.",
  "颜色：所选时间窗里的价格变化（±0.5¢ 以内算持平），或未平仓量变化（±0.5% 以内算持平；钱进来是绿的，钱走了是红的）。变得越多越深，到封顶值为止；没有读数的是灰的。未平仓量没有 7 天的变化，选 7 日的时候按 24 小时上色。":
    "Color: the price change over the picked window (within ±0.5¢ counts as flat), or the change in open interest (within ±0.5% counts as flat; money coming in is green, money leaving is red). The bigger the change, the deeper the color, up to the cap; tiles with no reading are grey. Open interest has no 7-day change, so the 7d window colors by 24 hours.",
  "画多少块看地方多大，最多 150 块，按面积从大到小。块太小放不下名字的时候只留颜色，鼠标停上去看得到全名和数；点一块打开它的市场卡。":
    "How many tiles are drawn depends on the space, up to 150, largest first. A tile too small for its name shows only its color; hover to see the full name and figures, and click a tile to open its market card.",
  "画了 {n} 个市场：{scope}一共 {total} 个可以画的，按面积从大到小。":
    "{n} markets drawn, largest first, out of {total} that can be drawn {scope}.",
  自选里: "in your watchlist",
  这个品类里: "in this category",
  全部品类里: "across all categories",
  "未平仓量没有 7 天的变化，这里按 24 小时上色。":
    "Open interest has no 7-day change, so tiles are colored by 24 hours here.",
  "自选的市场里现在没有可以画的：要在成交最大的 1,000 个市场里、24h 成交够 $1k、不是短周期盘。":
    "None of the markets on your watchlist can be drawn right now: a market has to be among the 1,000 largest by volume, have 24h volume of $1k or more and not be short-window.",
  "这些市场现在都没有未平仓量的读数。换成按 24h 成交画。":
    "None of these markets has an open-interest reading right now. Size the tiles by 24h volume instead.",
  "这个品类现在没有可以画的市场。":
    "This category has no market to draw right now.",
  "表里现在没有可以画的市场。": "There is no market to draw right now.",

  // 品类 × 时间
  "品类 × 时间": "Category × time",
  "{cat}的二级品类 × 时间": "{cat} subcategories × time",
  按小时还是按天: "By hour or by day",
  "48 小时": "48 hours",
  格子里是什么: "What the cells show",
  成交额: "Volume",
  大单成交: "Large trades",
  "大单 ≥{usd}": "Large trades ≥{usd}",
  合计: "Total",
  少: "Less",
  多: "More",
  没有读数: "No reading",
  "{date}（UTC）": "{date} (UTC)",
  "其余 {n} 个": "The rest ({n})",
  "{name}：{measure}，合计 {total}，最多的一格是 {col}（{usd}）":
    "{name}: {measure}, total {total}; the largest cell is {col} ({usd})",
  "UTC {time}": "{time} UTC",
  "{name}：没有读数": "{name}: no reading",
  "{name} · {col} · 没有读数": "{name} · {col} · no reading",
  "{name} · {col} · {measure} {usd}（只读到 {from} 以后的，是下限）":
    "{name} · {col} · {measure} {usd} (read only from {from} on, so a lower bound)",
  "{name} · {col} · {measure} {usd}（没读全，是下限）":
    "{name} · {col} · {measure} {usd} (not read in full, so a lower bound)",
  "一行一个品类（选了品类就是它的二级品类），按这一段的合计从大到小，排不下的并成最后一行「其余」。点品类名就只看这个品类。":
    'A row per category (per subcategory once a category is picked), largest total first; rows that do not fit are merged into a last row, "The rest". Click a category name to show only that category.',
  "48 小时：一列一个整点小时（本地时间）。成交是每个整点那一轮快照里每个市场的累计成交和下一个整点相减，两轮都在的市场才算；大单是资金流小时桶里单笔不小于最小金额的买卖合计。":
    "48 hours: a column per clock hour (local time). Volume is each market's cumulative volume in the snapshot round at the next clock hour minus the one at this clock hour, counting only markets present in both rounds; large trades are the buys and sells of at least the minimum size in the hourly flow buckets.",
  "30 天：一列一个 UTC 日，到昨天为止。成交是日线的累计成交和前一天相减；大单是本站每天零点过后把昨天全天单笔 $2,000 以上的成交读一遍的合计，没进过快照前 1,000 的小市场也算在里面，所以和 48 小时那一档不是同一个口径。":
    "30 days: a column per UTC day, up to yesterday. Volume is the cumulative volume in the daily bars minus the day before; large trades come from the full-day read of the previous day's fills of $2,000 or more that this site makes after midnight, which also counts small markets that never entered the top 1,000, so the two views do not measure exactly the same thing.",
  "颜色：每一行和它自己最多的那一格比，越深越多，看的是一个品类什么时候热闹；行和行之间比大小看右边的合计。没有读数的格子是斜纹，只读到一部分的描一圈琥珀色，数是下限。":
    "Color: each row against its own largest cell, deeper meaning more, so it shows when a category is busy; compare rows by the totals on the right. Cells with no reading are hatched, and cells read only in part have an amber outline and are lower bounds.",
  "颜色 = 和这一行最多的那一格比": "Color = against the row's largest cell",
  "{measure}从 {time} 开始有记录，更早的格子是空的。":
    "{measure} has been recorded since {time}; earlier cells are empty.",
  "本站还没有这一样的记录，格子是空的。":
    "This site has no record of this yet, so the grid is empty.",
  "有 {n} 列没有读数：引擎停过，或者那个整点的快照没读完。":
    "{n} columns have no reading: the engine was down, or the snapshot at that clock hour was not read in full.",
  "有 {n} 列没有读数：那一天引擎停过，或者还没聚合（零点过后半小时内）。":
    "{n} columns have no reading: the engine was down that day, or the day has not been aggregated yet (within half an hour after midnight).",
  "有 {n} 列只读到一部分，那几格和合计是下限。":
    "{n} columns were read only in part; those cells and the totals are lower bounds.",
  "这一段时间里没有读数。": "There is no reading for this period.",
};
