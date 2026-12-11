// 鲸鱼排行(app/whales/page.tsx,Coinglass 方向第三期 ⑥ G19,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「钱包」「评分」「胜率」「净盈亏」「全口径」「名次」「白名单」
// 「池内」「候选」「做市」「研究读数 · 不是信号」这些早就在别的分片里了,这里不重复。
// 用词:鲸鱼排行 = Whale rankings,聪明钱池 = smart-money pool,池内钱包 = pool wallets,
// 官方榜 = official boards,日榜 / 周榜 / 月榜 / 总榜 = Daily / Weekly / Monthly / All-time
// (切换按钮上的字,要短),当前敞口 = exposure,主攻品类 = main category,持仓快照 =
// holdings snapshot,战绩 = track record,账面变化 = marked change,份数 = shares。
export const DICT_WHALES: Record<string, string> = {
  鲸鱼排行: "Whale rankings",
  "本站聪明钱池里的钱包按评分排：近 7 天、近 30 天赚了多少，现在押着多少钱，主攻哪个品类；也能看 Polymarket 自己的日、周、月、总盈利榜，榜上每个钱包本站跟没跟踪。上面两块看全站的大单：各金额档几笔、多少钱，一周里什么时候出手。":
    "This site's smart-money pool ranked by score: what each wallet made over the last 7 and 30 days, how much it has at stake now and which category it focuses on; plus Polymarket's own daily, weekly, monthly and all-time profit boards, with whether this site tracks each wallet on them. The two panels above show large trades across the site: how many and how much in each size tier, and when in the week they happen.",
  "池内钱包：本站聪明钱池里的钱包，每天从官方盈利榜和分类榜补进来，候选满足准入条件也会进来。评分是本站的评分，告警和信号按它挑钱包。":
    "Pool wallets: the wallets in this site's smart-money pool, topped up every day from the official profit boards and category boards, plus candidates that pass admission. The score is this site's own; alerts and signals pick wallets by it.",
  "近 7 天、近 30 天：净盈亏这段时间变了多少，来自 Polymarket 的盈亏曲线，和战绩同一次读数；每天补池子时重读榜上的钱包，读数超过 36 小时的写着是什么时候读的。":
    "7 days and 30 days: how much the net P/L moved over that span, from Polymarket's P/L curve, in the same read as the track record. The daily pool top-up re-reads the wallets on the boards; a reading older than 36 hours says when it was taken.",
  "当前敞口和主攻品类：最新一张持仓快照（每小时一拍，做市商不拍）；仓太多只读到前 200 个时写成「≥」。":
    "Exposure and main category: the latest holdings snapshot (taken hourly, market makers excluded); when a wallet has too many positions and only the top 200 were read, the total is written with “≥”.",
  "官方榜：Polymarket 自己的日、周、月、总盈利榜前 100 名，本站每 10 分钟读一次。":
    "Official boards: the top 100 of Polymarket's own daily, weekly, monthly and all-time profit boards, read by this site every 10 minutes.",
  "品类：只管池内钱包那一档，按主攻品类（持仓现值最大的那个品类）筛；没有仓的钱包不算在任何一个品类里。下拉里的数是钱包个数。":
    "Category: applies to the pool wallets view only, by main category (the category with the most position value); a wallet with no positions is in no category. The numbers in the menu count wallets.",
  "官方榜是 Polymarket 全站的榜，不分品类：品类在日、周、月、总榜那几档不起作用。上面两块大单面板也是全站的，不分品类。":
    "The official boards are Polymarket's site-wide boards and have no categories: the category does nothing on the daily, weekly, monthly and all-time views. The two large-trade panels above are site-wide too and have no categories.",
  "时间窗：只管大单金额分档（1h 是最近一个读全的整点小时）。钱包表里的近 7 天、近 30 天和四张榜各看各的一段，不跟它变。":
    "Window: applies to the large trades by size panel only (1h is the last clock hour read in full). The 7-day and 30-day columns of the wallet table and the four boards each keep their own span.",
  "最小金额：只管鲸鱼时段热力的格子；大单金额分档总是五档全列。":
    "Minimum size: applies to the whale hours grid only; the size tiers always list all five.",
  "大单金额分档、鲸鱼时段热力：全站单笔 $2,000 以上的主动成交，来自本站的大单资金流小时桶，只算读全了的整点小时。":
    "Large trades by size and whale hours: taker fills of $2,000 or more across the site, from this site's hourly whale-flow buckets, counting only clock hours read in full.",
  "大单读数停在 {time}（{ago}）：大单金额分档和鲸鱼时段热力是到那一刻为止的。小时桶恢复之后这里会自己接上。":
    "Large-trade readings stopped at {time} ({ago}): the size tiers and the whale hours run up to that moment. They pick up again by themselves once the hourly buckets resume.",

  // 看哪一档
  看哪一档: "Which view",
  池内钱包: "Pool wallets",
  日榜: "Daily",
  周榜: "Weekly",
  月榜: "Monthly",
  总榜: "All-time",
  "日 #{n}": "Day #{n}",
  "周 #{n}": "Week #{n}",
  "月 #{n}": "Month #{n}",
  "总 #{n}": "All #{n}",

  // 池内钱包的列
  "本站给这个钱包的评分（0–100）：告警和信号按它挑钱包。没有评分是「—」。":
    "This site's score for the wallet (0–100): alerts and signals pick wallets by it. “—” means no score.",
  "近 7 天": "7 days",
  "净盈亏这 7 天变了多少：Polymarket 盈亏曲线的最新一点减去 7 天前那一点，和战绩同一次读数。读数超过 36 小时的，下面写着是什么时候读的。":
    "How much the net P/L moved over 7 days: the newest point of Polymarket's P/L curve minus the point 7 days earlier, in the same read as the track record. A reading older than 36 hours says below when it was taken.",
  "战绩缓存里还没有这一段，下一次刷新补上。":
    "The cached track record does not have this span yet; the next refresh fills it in.",
  "近 30 天": "30 days",
  "净盈亏这 30 天变了多少（同上）。曲线不满 30 天的钱包是「—」。":
    "How much the net P/L moved over 30 days (as above). A wallet whose curve is shorter than 30 days shows “—”.",
  "战绩缓存里还没有这一段，或者曲线不满 30 天。":
    "The cached track record does not have this span yet, or the curve is shorter than 30 days.",
  "这一次读数是 {time}，近 7 天、近 30 天按那一刻算。":
    "This reading was taken at {time}; the 7- and 30-day figures run up to that moment.",
  "{ago}读的": "read {ago}",
  "历史净盈亏，和 Polymarket 个人主页的盈亏曲线是同一个数（不扣手续费）；读不到曲线时用已结算市场的合计。":
    "Net P/L to date, the same figure as the P/L curve on the wallet's Polymarket profile (before fees); when the curve cannot be read, the sum over settled markets.",
  "全口径盈亏：持仓的盈亏，加上返佣、奖励、收益和推荐收入。只展示，评分不看它。":
    "All-in P/L: the P/L on positions plus rebates, rewards, yield and referral income. Display only; the score does not read it.",
  "已结算的市场里赚钱的比例，下面是已结算的市场数。":
    "The share of settled markets the wallet made money on; below, how many markets have settled.",
  "{n} 个已结算": "{n} settled",
  "已结算市场上的盈亏除以投入的成本。":
    "P/L on settled markets divided by the cost put in.",
  当前敞口: "Exposure",
  "最新一张持仓快照里，这个钱包还开着的仓的现值合计（每小时一拍）。仓太多、只读到前 200 个时写成「≥」。":
    "The current value of the wallet's open positions in the latest holdings snapshot (taken hourly). Written with “≥” when it has too many positions and only the top 200 were read.",
  "这个钱包的仓太多，只读到现值最大的 200 个，合计是下限。":
    "This wallet has too many positions: only the 200 largest by value were read, so the total is a lower bound.",
  "{n} 个仓": "{n} positions",
  "持仓快照里没有这个钱包：做市商不拍，刚进池子的钱包要等下一拍。":
    "This wallet is not in the holdings snapshot: market makers are left out, and a wallet that just joined the pool waits for the next one.",
  主攻品类: "Main category",
  "持仓现值最大的那个品类（按市场所在事件的品类），下面是它占全部现值的份额。":
    "The category holding the most position value (by the category of each market's event); below, its share of all position value.",
  "占 {pct}": "{pct} of value",
  "仓位所在的事件都还没查到品类。":
    "No category is known yet for the events these positions are in.",
  "持仓快照里没有这个钱包的仓。":
    "The holdings snapshot has no positions for this wallet.",
  官方榜: "Official boards",
  "这个钱包在 Polymarket 日、周、月、总盈利榜前 100 名里排第几。按最好的那个名次排。":
    "Where the wallet ranks in the top 100 of Polymarket's daily, weekly, monthly and all-time profit boards. Sorts by its best rank.",

  // 官方榜的列
  "Polymarket 给的名次，可以并列。": "Polymarket's rank; ties are possible.",
  "交易过 1,000 个以上的市场：做市，不是方向判断。":
    "Has traded more than 1,000 markets: market making, not a directional view.",
  盈利: "Profit",
  "历史已实现盈亏（Polymarket 总榜的口径，不含还开着的仓）。":
    "Realized P/L to date (how Polymarket's all-time board counts it, without open positions).",
  "这段时间的账面变化：已实现加浮动盈亏，扣掉出入金（Polymarket 日、周、月榜的口径）。":
    "The marked change over the period: realized plus unrealized P/L, net of deposits and withdrawals (how Polymarket's daily, weekly and monthly boards count it).",
  "成交（份）": "Volume (shares)",
  "这段时间成交的份数，不是美元（Polymarket 榜上给的数）。":
    "Shares traded over the period, not dollars (the figure on Polymarket's board).",
  本站: "This site",
  "本站怎么看这个钱包：白名单（手工加的）、池内（聪明钱池里，告警和信号会看它）、候选（30 天内有候选证据，还没进池子）、没跟踪。下面是本站的评分。":
    "How this site sees the wallet: whitelist (added by hand), in pool (in the smart-money pool, so alerts and signals watch it), candidate (candidate evidence in the last 30 days, not yet in the pool) or not tracked. Below, this site's score.",
  没跟踪: "Not tracked",
  "池内钱包才有：最新一张持仓快照里还开着的仓的现值合计（同池内钱包那一档）。":
    "Pool wallets only: the current value of open positions in the latest holdings snapshot (as on the pool wallets view).",
  "不在本站池子里：本站不拍它的持仓。":
    "Not in this site's pool: this site does not snapshot its holdings.",
  "池内钱包才有：持仓现值最大的那个品类。":
    "Pool wallets only: the category holding the most position value.",

  // 工具条、空表
  "搜名字或 0x 开头的地址": "Search a name or an address starting 0x",
  "没有符合这些条件的钱包。": "No wallet matches these filters.",
  "聪明钱池里还没有钱包。引擎每天从官方盈利榜和分类榜补一次，候选满足准入条件也会进来。":
    "The smart-money pool has no wallets yet. The engine tops it up once a day from the official profit boards and category boards, and candidates join when they pass admission.",
  "这张榜还没读到。引擎启动后十来分钟内读第一轮，之后每 10 分钟一轮。":
    "This board has not been read yet. The engine reads the first round within about ten minutes of starting, then every 10 minutes.",
  "榜上没有符合这个搜索词的钱包。":
    "No wallet on this board matches the search.",
  清除搜索: "Clear search",
  "这张榜是空的。": "This board is empty.",
  "官方榜不分品类，品类筛选只管池内钱包。":
    "The official boards have no categories; the category filter applies to pool wallets only.",

  // 说明条、提醒
  "还没有持仓快照：当前敞口和主攻品类先是空的。快照每小时一拍。":
    "No holdings snapshot yet, so exposure and main category are empty for now. A snapshot is taken every hour.",
  "持仓快照 {time}（{ago}），每小时一拍。":
    "Holdings snapshot {time} ({ago}), taken every hour.",
  "持仓快照停在 {time}（{ago}），当前敞口和主攻品类是那一刻的。快照恢复之后这里会自己接上。":
    "The holdings snapshot stopped at {time} ({ago}); exposure and main category are as of then. This picks up again by itself once snapshots resume.",
  "这张榜上一次读到是 {time}（{ago}），超过 40 分钟没再读到，下面是那一刻的榜。":
    "This board was last read at {time} ({ago}) and has not been read for more than 40 minutes; below is the board as of then.",
  "总榜的盈利是历史已实现盈亏，不含还开着的仓；成交是份数，不是美元。名次可以并列。":
    "On the all-time board, profit is realized P/L to date, without open positions; volume is in shares, not dollars. Ranks can tie.",
  "日、周、月榜的盈利是这段时间的账面变化（已实现加浮动，扣掉出入金）；成交是份数，不是美元。名次可以并列。":
    "On the daily, weekly and monthly boards, profit is the marked change over the period (realized plus unrealized, net of deposits and withdrawals); volume is in shares, not dollars. Ranks can tie.",
  "这张榜 {time}（{ago}）读到，每 10 分钟读一轮。":
    "This board was read at {time} ({ago}); it is read every 10 minutes.",
  "「—」是没有读数，不是 0。近 7 天、近 30 天：这个钱包的战绩缓存还没有这一段，或者曲线不够长。当前敞口和主攻品类：持仓快照里没有这个钱包（做市商和池外的钱包不拍）。":
    "“—” means no reading, not 0. 7 and 30 days: the wallet's cached track record does not have that span yet, or its curve is too short. Exposure and main category: the wallet is not in the holdings snapshot (market makers and wallets outside the pool are not snapshotted).",

  // 指标
  "其中白名单 {n} 个": "{n} on the whitelist",
  当前敞口合计: "Total exposure",
  "{n} 个钱包有持仓读数": "{n} wallets with a holdings reading",
  // 不断行的空格:窄屏上「53 up」「31 down」各自折在一起。
  "{up} 赚 · {down} 亏": "{up}\u00a0up · {down}\u00a0down",
  "{n} 个钱包有这个读数": "{n} wallets with this reading",
  上了官方榜: "On an official board",
  "其中周榜前 100 名 {n} 个": "{n} in the weekly top 100",
  榜上钱包: "Wallets on the board",
  "Polymarket 这张榜的前 100 名": "Top 100 of this Polymarket board",
  在本站池子里: "In this site's pool",
  "30 天内有候选证据，还没进池子":
    "Candidate evidence in the last 30 days, not yet in the pool",
  盈利合计: "Total profit",
  表里这些钱包加起来: "Summed over the wallets in the table",

  // 两块大单面板(第三期 ⑥b,app/whales/FlowPanels.tsx)。大单 = large trades,
  // 主动成交 = taker fills,整点小时 = clock hour,读全 = read in full。
  大单金额分档: "Large trades by size",
  鲸鱼时段热力: "Whale hours",
  "最近 1 个整点小时": "Last clock hour",
  "最近 4 个整点小时": "Last 4 clock hours",
  "最近 24 个整点小时": "Last 24 clock hours",
  "最近 7 天": "Last 7 days",
  "{range}（本地时间），{n} 个整点小时。": "{range} (local time), {n} h.",
  "本站从 {time} 起才分这五档，这一段里更早的 {n} 个小时不在表里，数是下限。":
    "This site has split trades into these five tiers only since {time}; the {n} earlier hours of this span are not in the table, so the figures are lower bounds.",
  "有 {n} 个小时没读全（引擎停过，或者成交太密、窗口没盖住），数是下限。":
    "{n} hours were not read in full (the engine was down, or trading was so dense the window did not reach back), so the figures are lower bounds.",
  "Polymarket 全站所有市场（连没进快照前 1,000 的小市场和短周期涨跌盘）单笔 $2,000 以上的主动成交，按单笔金额分五档，每一档几笔、多少钱，买入卖出加在一起。和首页指标条上的「大单成交 24h」读的是同一份。":
    "Taker fills of $2,000 or more across all of Polymarket (including small markets that never made the snapshot's top 1,000 and the short-window up/down markets), split into five size tiers: how many fills and how many dollars in each, buys and sells together. The same source as “Large trades, 24h” on the home page's indicator strip.",
  "数来自本站的大单资金流小时桶：引擎每 5 分钟读一次近 6 小时、单笔 $2,000 以上的成交，按整点小时存下合计，不另问上游。只算读全了的整点小时，所以「1h」是最近一个读全的整点小时，不是滚动的 60 分钟；整点过后几分钟才轮到上一个小时。":
    "From this site's hourly whale-flow buckets: every 5 minutes the engine reads the last 6 hours of fills of $2,000 or more and stores the totals by clock hour, with no extra upstream calls. Only clock hours read in full count, so “1h” is the last clock hour read in full, not a rolling 60 minutes; the previous hour comes in a few minutes after the hour.",
  "时间窗跟着顶上筛选条走。这张表不分品类，也不跟最小金额走：五档总是全列。":
    "The window follows the filter bar at the top. This table has no categories and ignores the minimum size: all five tiers are always listed.",
  "还没有大单读数。引擎跑起来以后，每个整点过后几分钟就有上一个小时的。":
    "No large-trade readings yet. Once the engine runs, each hour arrives a few minutes after it ends.",
  "还没有分好档的整点小时：下一个整点过后几分钟就有。":
    "No clock hour has been split into tiers yet: the first arrives a few minutes after the next full hour.",
  "这个时间窗里没有读全的整点小时。":
    "No clock hour in this window was read in full.",
  单笔金额: "Trade size",
  "合计（单笔 ≥ $2K）": "Total (trades ≥ $2K)",
  "{day}：{total}，最多的是 {hour}（{usd}）":
    "{day}: {total}, busiest {hour} ({usd})",
  "{day}：没有读数": "{day}: no reading",
  "{day} {hour} · 没有读数": "{day} {hour} · no reading",
  "{day} {hour} · 平均每小时 {usd}（读到 {n} 个小时）":
    "{day} {hour} · {usd} an hour on average ({n} hours read)",
  "颜色 = 和最多的那一格比": "Color = against the largest cell",
  "最多的一格：{day} {hour}（{usd}）。": "Largest cell: {day} {hour} ({usd}).",
  "按本地时间（{tz}）折。": "Grouped by local time ({tz}).",
  "按本地时间折。": "Grouped by local time.",
  "这一段 {n} 个小时里读全了 {read} 个：本站从 {time} 起才有大单读数。":
    "{read} of the {n} hours in this span were read in full: this site has large-trade readings only since {time}.",
  "这一段 {n} 个小时里读全了 {read} 个，别的是引擎停过、或者成交太密窗口没盖住的时候。":
    "{read} of the {n} hours in this span were read in full; the rest are times the engine was down or trading was too dense for the window.",
  看多久: "Span",
  "4 周平均": "4-week avg",
  "一周 7 天 × 24 个钟点，看大单都在什么时候成交：每一格是这个钟点单笔不小于最小金额的主动成交金额（全站所有市场，买入卖出加在一起），按你这台设备的时区折。":
    "The 7 days × 24 hours of a week, showing when large trades happen: each cell is the taker volume at that hour from fills no smaller than the minimum size (all markets, buys and sells together), grouped by this device's time zone.",
  "4 周平均：最近 28 天里落在这个星期几、这个钟点的整点小时（最多 4 个），读全了的那几个的平均。近 7 天：最近 168 个整点小时，一格就是那一个小时。右边一列是这一天 24 格加起来（4 周平均时是平均一天）。":
    "4-week avg: the clock hours of the last 28 days that fall on that weekday and hour (up to 4), averaged over those read in full. Last 7 days: the last 168 clock hours, one hour per cell. The right-hand column adds up the day's 24 cells (an average day for the 4-week average).",
  "颜色和格子里最多的那一格比，越深越多；没有读数的格子是斜纹。最小金额跟着顶上筛选条走，三档就是本站存下来的三条线。不分品类。":
    "Color is against the largest cell, darker means more; hatched cells have no reading. The minimum size follows the filter bar at the top; its three steps are the three lines this site stores. No categories.",
  日均: "Avg day",
  "星期 × 钟点的大单金额": "Large-trade volume by weekday and hour",
  // 钱包分布散点(图表化 V22)
  钱包分布: "Wallet map",
  画哪些钱包: "Which wallets",
  两个都看: "Both",
  盈亏的时间段: "PnL span",
  "近 7 天盈亏": "7-day PnL",
  "近 30 天盈亏": "30-day PnL",
  "聪明钱池 {n} 个": "Smart-money pool: {n}",
  "官方周榜 {n} 个": "Official weekly board: {n}",
  "官方月榜 {n} 个": "Official monthly board: {n}",
  "面积是现在的敞口 · 点一个点打开钱包档案":
    "Area is current exposure · click a dot to open the wallet dossier",
  "{n} 个池内钱包还没有这段时间的盈亏读数，没画。":
    "{n} pool wallets have no PnL reading for this span yet and are not drawn.",
  "{n} 个钱包本站没有胜率读数（做市商不算胜率，官方榜上本站没读过的钱包也没有），没画。":
    "{n} wallets have no win rate on this site (market makers get none, nor do board wallets this site has never read) and are not drawn.",
  "一个钱包一个点。横轴是这段时间的盈亏，按对称对数画：±$10k 以内是线性的，往外按数量级收，几个大赢家不会把其余的挤成一团。纵轴是本站的胜率：已结算的市场里赚钱的比例，和下面池子表那一列是同一个数。面积是现在的敞口（还开着的仓的现值）。":
    "One dot per wallet. The x-axis is PnL over the span on a symmetric log scale: linear within ±$10k, then compressed by orders of magnitude, so a few big winners don't squeeze the rest into a clump. The y-axis is this site's win rate: the share of settled markets that made money, the same number as the column in the pool table below. Area is current exposure (the present value of positions still open).",
  "蓝点是聪明钱池里的钱包，盈亏是本站从上游 1 个月盈亏曲线算出的近 7 天或近 30 天变化。橙点是 Polymarket 官方周榜（7 天）或月榜（30 天）上、不在池里的钱包，盈亏是榜上写的那个数；本站读过它才有胜率；敞口只有池内钱包才拍，不在池里的橙点都画成最小的。同时在池里和榜上的钱包只画一次，画成蓝点。":
    "Blue dots are smart-money pool wallets; their PnL is the 7- or 30-day change this site works out from the upstream 1-month PnL curve. Orange dots are wallets on Polymarket's official weekly (7 days) or monthly (30 days) board that are not in the pool; their PnL is the figure on the board. They have a win rate only if this site has read them; only pool wallets get their holdings snapshotted, so orange dots outside the pool are all drawn at the smallest size. A wallet both in the pool and on the board is drawn once, as a blue dot.",
  "整个池子和整张榜，不跟上面的品类筛选和下面的搜索走。名字写在盈亏离零最远的几个点旁边（两边都画时池内、榜上各两个）。悬停、点按或用方向键看一个钱包；点一下（手机上点两下）在新标签页打开它的钱包档案。研究读数，不是信号，不进信号与战绩。":
    "The whole pool and the whole board: it does not follow the category filter above or the search below. Names go next to the dots furthest from zero PnL (two from the pool and two from the board when both are drawn). Hover, tap or use the arrow keys to read a wallet; click it (tap twice on a phone) to open its wallet dossier in a new tab. A research reading, not a signal, and not part of signals and track record.",
  "还没读到过官方周榜。": "The official weekly board has not been read yet.",
  "还没读到过官方月榜。": "The official monthly board has not been read yet.",
  "这段时间还没有既有盈亏、又有胜率读数的钱包。":
    "No wallet has both a PnL and a win-rate reading for this span yet.",
  "钱包分布：{n} 个钱包，横轴是{s}，纵轴是胜率，面积是现在的敞口。用左右方向键逐个查看，回车在新标签页打开钱包档案。":
    "Wallet map: {n} wallets, x-axis {s}, y-axis win rate, area current exposure. Use the left and right arrow keys to step through them; Enter opens the wallet dossier in a new tab.",
  聪明钱池: "Smart-money pool",
  官方盈利榜: "Official PnL board",
  "（{n} 个已结算）": " ({n} settled)",
  现在的敞口: "Current exposure",
  周榜名次: "Weekly board rank",
  月榜名次: "Monthly board rank",
  持仓快照里没有: "Not in the holdings snapshot",
  "不在池里，不拍": "None: not in pool",
  // 30 日走势(图表化 V23)
  "30 日走势": "30-day trend",
  "近 30 天的累计净盈亏，一天一个点，和战绩同一次读数（最后一个点是那次读到的最新一天）。线的首尾比：高了绿、低了红。每行各按自己的高低画，只看形状，不能拿两行的线比大小。战绩缓存里还没存这条曲线的钱包是「—」，下一次刷新补上。":
    'Cumulative net P/L over the last 30 days, one point a day, from the same read as the track record (the last point is the newest day of that read). Green when the line ends higher than it starts, red when lower. Each row has its own scale, so read the shape only and do not compare two rows\' lines by height. Wallets whose curve is not in the track-record cache yet show "—" until the next refresh.',
  "近 30 天净盈亏走势": "Net P/L over the last 30 days",
  // 大单金额分档按合单(拆单聚合 S24,P22)
  合单金额: "Order size",
  张数: "Orders",
  "合计（全部合单）": "Total (all orders)",
  "本站从 {time} 起才按合单分，这一段里更早的 {n} 个小时不在表里，数是下限。":
    "This site has split by order since {time}; the {n} earlier hours of this span are not in the table, so figures are lower bounds.",
  "有 {n} 个小时没读全或没按合单分（引擎停过，或者成交太密、窗口没盖住），数是下限。":
    "{n} hours were not read in full or not split by order (the engine stopped, or fills were too dense for the window), so figures are lower bounds.",
  "还没有按合单分过的整点小时：引擎换上这一版以后的第一轮就补上最近几个小时。":
    "No clock hours split by order yet: the first engine round on this version fills in the last few hours.",
  "这个时间窗里没有按合单分过的整点小时。":
    "No clock hours in this window were split by order.",
  "右上角可以换成按合单：同一钱包、同一结果、同一方向、相邻间隔不超过合单引擎配置（默认 120 秒，一张最长 10 分钟）的几笔并成一张，按合计分档、数张数。合单只由单笔 $2,000 以上的成交拼成，整张记在第一笔所在的小时，后面几笔落在下一个小时也一样，所以同一个小时两个口径的合计不一定相等。本站从上线这个功能前后才开始按合单分，更早的小时只有按单笔的读数。鲸鱼时段热力不分口径。":
    "Switch to By order at the top right: fills from the same wallet on the same outcome and side, no further apart than the order engine's setting (120 s by default, 10 minutes at most per order), are merged into one order, and the tiers sort and count orders by their totals. Orders are built only from fills of $2,000 or more, and a whole order counts in the hour of its first fill even when later fills land in the next hour, so the two bases can total differently for the same hour. This site started splitting by order around when this feature shipped; earlier hours only have per-fill figures. The whale hours grid has no order basis.",
  "这段时间一笔都没成交（Polymarket 榜上的成交是 0）：盈利来自赎回早先的仓位或者转入，不是这段时间押对了。默认排在最后。":
    "Traded nothing this period (Polymarket's board shows a volume of 0): the profit comes from redeeming earlier positions or from transfers in, not from calls made this period. Listed last by default.",
  "未交易（赎回或转入）": "No trades (redeemed or transferred)",
  "这段时间没有成交的行默认排在最后；按下就和别的行一起按名次排。":
    "Rows that traded nothing this period are listed last by default; press to rank them with the rest.",
  未交易的按名次排: "Rank no-trade rows too",
  "其中 {n} 行这段时间没有成交": "{n} of them traded nothing this period",
  "标「未交易（赎回或转入）」的 {n} 行这段时间一笔都没成交，盈利来自赎回早先的仓位或者转入；现在和别的行一起按名次排。":
    "The {n} rows marked “No trades (redeemed or transferred)” made no trades this period: their profit comes from redeeming earlier positions or from transfers in. They are ranked with the rest.",
  "标「未交易（赎回或转入）」的 {n} 行这段时间一笔都没成交，盈利来自赎回早先的仓位或者转入，排在最后；工具条上「未交易的按名次排」切回官方顺序。":
    "The {n} rows marked “No trades (redeemed or transferred)” made no trades this period: their profit comes from redeeming earlier positions or from transfers in, so they are listed last. “Rank no-trade rows too” in the toolbar restores the official order.",
  "官方榜上成交是 0 的行标「未交易（赎回或转入）」，默认排在最后：这段时间没有买卖，盈利来自赎回早先的仓位或者转入。":
    "Official-board rows with a volume of 0 are marked “No trades (redeemed or transferred)” and listed last by default: they made no trades this period, and the profit comes from redeeming earlier positions or from transfers in.",
  // 钱包「跟得上」评分(下一轮脑暴 W7):/whales 的一列和钱包页的一块共用这些键。
  跟得上: "Followable",
  跟不上: "Runs away",
  本身不赚: "Not profitable",
  样本不够: "Too few samples",
  "看到它的大额买入再跟进去，扣掉吃单手续费，平均每 1 美元还是赚的。":
    "Buying after seeing its large buys, after taker fees, still made money per $1 on average.",
  "它自己按成交价是赚的，晚几分钟再跟、扣掉吃单手续费就不赚了：价格先跑了。":
    "It made money at its own fill prices, but buying a few minutes later and paying taker fees did not: the price moved first.",
  "它自己按成交价买也不赚，跟不跟得上都没意义。":
    "It did not make money even at its own fill prices, so following it fast or slow makes no difference.",
  "已结算的买入提醒不到 10 条、或者不到 5 个市场，不下结论。":
    "Fewer than 10 settled buy alerts, or fewer than 5 markets: no verdict.",
  推送那一刻: "At the push",
  "晚 1 分钟": "1 min later",
  "晚 5 分钟": "5 min later",
  "晚 15 分钟": "15 min later",
  "{basis} · {n} 条 · {m} 个市场": "{basis} · {n} alerts · {m} markets",
  "看到它的大额买入晚几分钟再跟进去、扣掉吃单手续费，近 90 天平均每 1 美元赚多少（已结算的买入提醒）。合单推送打开、推送那一刻的读数够了以后按推送那一刻，之前按晚 5 分钟。跟不上 = 它自己赚、跟进去就不赚了；本身不赚 = 它自己也不赚。不到 10 条或不到 5 个市场不下结论。只是参考，不改评分。":
    "What buying a few minutes after its large buys, after taker fees, made per $1 on average over the last 90 days (settled buy alerts). Once order pushes are on and there are enough readings taken at the push, the verdict uses those; until then it uses 5 minutes later. Runs away = it made money, following did not; not profitable = it did not make money either. No verdict under 10 alerts or 5 markets. For reference only; the score does not change.",
  "跟单扣费后每 1 美元回报": "Follower return per $1 after fees",
  跟单样本条数: "Follow sample size",
  "「跟得上」还没算过：引擎启动几分钟后第一次算，之后每 6 小时一次。":
    "“Followable” has not been computed yet: the first pass runs a few minutes after the engine starts, then every 6 hours.",
  "「跟得上」算于 {time}（{ago}），每 6 小时一次。":
    "“Followable” computed {time} ({ago}), every 6 hours.",
  没按时重算: "Overdue",
  "跟得上吗 · 近 {d} 天": "Can you follow it? · last {d} days",
  "「跟得上」这次没读到，刷新页面再试。":
    "Could not load “Followable” this time. Reload the page to try again.",
  "（按{basis}：扣费后每 1 美元 {ret}）": "({basis}: {ret} per $1 after fees)",
  什么时候跟进去: "When you buy",
  条数: "Alerts",
  "同一批提醒按它自己的成交价买入，每 1 美元平均回报，不扣费。":
    "The same alerts bought at the wallet's own fill prices: average return per $1, before fees.",
  它自己: "The wallet",
  "按这一刻的价买入、扣掉吃单手续费后，每 1 美元平均回报。":
    "Bought at the price at that moment, after taker fees: average return per $1.",
  "跟进去（扣费后）": "Follower (after fees)",
  "跟进去还剩它自己那份赔率的几成（中位数，不扣费）：100% 是一点没跑，50% 是赔率少了一半。":
    "How much of the wallet's own odds a follower keeps (median, before fees): 100% means the price had not moved, 50% means the odds were cut in half.",
  回报保留: "Return kept",
  "· 结论按这一档": "· verdict uses this row",
  "本站对这个钱包的大额和聪明钱买入提醒，近 {d} 天、已经结算、记到了成交后 1、5、15 分钟的价的那些：按那一刻的价买入，赢了每 1 美元拿回 1 ÷ 价，再扣吃单手续费。合单推送打开以后另有「推送那一刻」读到的卖一价，够 {rows} 条、{mkts} 个市场就按它下结论，不够按晚 5 分钟。":
    "This site's large and smart-money buy alerts for this wallet over the last {d} days that have settled and have prices recorded 1, 5 and 15 minutes after the fill: buy at that moment's price, a win pays 1 ÷ price per $1, then subtract the taker fee. Once order pushes are on there is also the ask read at the push; with {rows} alerts across {mkts} markets the verdict uses it, otherwise 5 minutes later.",
  "平均回报对冷门结果很敏感：1¢ 买中一次就是 +9,900%，样本少的时候读数抖得厉害，看条数和市场数再看结论。只是参考，不改评分、信号和战绩；个人规则可以选「只推跟得上的钱包」。":
    "Average returns are sensitive to longshots: one win bought at 1¢ is +9,900%, so small samples swing hard. Check the counts before the verdict. For reference only: the score, signals and the track record do not change. Personal rules can choose “Only followable wallets”.",
  "算于 {ago}，每 6 小时一次。": "Computed {ago}, every 6 hours.",
  市场数: "Markets",
  "没算进去：市场收手续费但费率不知道的 {n} 条。":
    "Left out: {n} alerts in markets that charge fees at an unknown rate.",
  "没算进晚 5、15 分钟：到那一刻市场已经停止交易、跟不了的 {n} 条。":
    "Left out of 5 and 15 minutes later: {n} alerts whose market had stopped trading by then.",
};
