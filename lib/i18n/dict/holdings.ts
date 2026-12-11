// 聪明钱持仓榜(/holdings,2026-11-03;「变动」视图 2026-11-04;「按仓位」视图 2026-11-11)字典分片。
// 键=中文原文,值=英文译文。
export const DICT_HOLDINGS: Record<string, string> = {
  // 页头与口径
  聪明钱持仓榜: "Smart-money holdings",
  "持仓快照 · 只展示": "Holdings snapshot · display only",
  这张榜怎么读: "How to read this board",
  "这是白名单钱包此刻拿着的仓，引擎每小时拍一次快照。它不是信号，也不进任何战绩；要不要当信号用，得先像共识那样跑一段验证期。":
    "These are the positions whitelist wallets hold right now; the engine snapshots them every hour. It is not a signal and is not part of any record. Using it as a signal would first need a validation period, as consensus had.",
  "一个钱包在一个市场只算一个人头：成本和现值都不到 {floor} 的小仓不算；两边都有仓时，大的一边不到小的一边 {k} 倍算对冲，两边都不算。做市机器人不计。":
    "A wallet counts once per market: a position under {floor} in both cost and value does not count, and a wallet holding both sides whose larger side is under {k}× the smaller one is a hedge and counts on neither side. Market-making bots are excluded.",
  "均价 = 成本 ÷ 股数，浮盈亏 = 现值 − 成本，两者同一个成本口径（不含手续费）。排序先看人数，再看金额；金额每个钱包最多计 {cap}，一个大户撑不起一个市场。":
    "Average entry = cost ÷ shares and unrealized P&L = value − cost, on the same cost basis (fees excluded). Ranking goes by wallet count, then value; value counts at most {cap} per wallet, so one whale cannot carry a market.",
  "白名单钱包现在押着什么：按市场汇总两边的人数、市值、建仓均价对比现价和浮盈亏。共识页看谁刚买，这里看谁拿着不放。":
    "What whitelist wallets are holding right now, summed per market and side: wallets, value, average entry against the current price, and unrealized P&L. The consensus page shows who just bought; this one shows who is holding on.",

  // 筛选
  刚建仓: "Just entered",
  拿了很久: "Held for long",
  "这一边的钱包都是 {n} 天内首次建仓":
    "Every wallet on this side first bought within {n} days",
  "这一边的钱包都已拿了 {n} 天以上":
    "Every wallet on this side has held for {n} days or more",
  "搜市场…": "Search markets…",

  // 状态
  "最近一次快照在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那时候的持仓。":
    "The latest snapshot is from {ago}, with nothing newer for over {h} hours: the engine or the upstream API may be having trouble. Below are the holdings as of then.",
  还没有持仓快照: "No holdings snapshot yet",
  "引擎启动后约 3 分钟拍第一张，之后每小时一次。":
    "The engine takes the first one about 3 minutes after it starts, then one every hour.",
  "聪明钱白名单还是空的：引擎每天从官方盈利榜播种，播完的下一轮快照就有了。":
    "The smart-money whitelist is still empty: the engine seeds it daily from the official profit leaderboard, and the first snapshot after seeding fills this page.",
  "上一轮快照一个钱包的持仓都没取到，10 分钟后自动重试。":
    "The last snapshot could not fetch any wallet's positions; it retries automatically in 10 minutes.",
  没有符合条件的市场: "No markets match",
  "把最少钱包降到 ≥1 个、换回「全部」，或换个搜索词再看。":
    'Lower the minimum to ≥1 wallet, switch back to "All", or try another search.',
  "上一轮快照有 {n} 个钱包没取到，沿用它们最近 3 小时内的持仓。":
    "The last snapshot missed {n} wallets; their holdings from the past 3 hours are carried over.",
  "{time} 的快照（每小时一次）· 取到 {ok}/{pool} 个白名单钱包，{n} 个计入人数 · 做市机器人 {mm} 个不计":
    "Snapshot at {time} (hourly) · {ok}/{pool} whitelist wallets fetched, {n} counted · market-making bots excluded: {mm}",
  "{time} 的快照（每小时一次）": "Snapshot at {time} (hourly)",
  "{n} 个钱包的仓位多于 {rows} 个，只取了市值最大的 {rows} 个，更小的仓可能没算上。":
    "Wallets with more than {rows} positions: {n}. Only the {rows} largest by value were fetched for each, so smaller ones may be missing.",

  // 表格
  "共 {n} 个市场": "{n} markets",
  "按人数排，显示前 {n} 个": "Ranked by wallet count, showing the top {n}",
  "均价 → 现价": "Avg → now",
  "按股数加权的建仓均价（成本 ÷ 股数，不含手续费）对比快照时的现价。":
    "Share-weighted average entry (cost ÷ shares, fees excluded) against the price at snapshot time.",
  浮盈亏: "Unrealized P&L",
  "现值 − 成本，快照时的浮动盈亏。":
    "Value − cost: unrealized P&L at snapshot time.",
  "这一边钱包的持有天数：最短 – 最长，从首次建仓算到快照时刻。":
    "Days held by the wallets on this side, shortest – longest, from first entry to snapshot time.",
  "{a}–{b} 天": "{a}–{b} d",
  "{date} 结束": "Ends {date}",
  "两边都有仓、差不到 {k} 倍的钱包，不算进任何一边。展开看是谁。":
    "Wallets holding both sides within {k}× of each other count on neither side. Expand to see who.",
  "对冲 {n} 个": "{n} hedged",
  "持有 {span}": "held {span}",

  // 展开行
  "{n} 个钱包 · 最大一户占 {pct}%": "{n} wallets · largest holds {pct}%",
  首次建仓: "First entry",
  最近动作: "Latest activity",
  "另一边也有 {usd}": "Also {usd} on the other side",
  "另有 {n} 个小一些的钱包没列出。": "{n} smaller wallets not listed.",
  "对冲（两边都有仓、差不到 {k} 倍，不算人头）：":
    "Hedged (both sides within {k}×, not counted):",

  // 「变动」视图(2026-11-04,持仓变动流)
  变动: "Moves",
  "持仓变动 · 只展示": "Position moves · display only",
  变动怎么算: "How moves are counted",
  "每张持仓快照（每小时一张）都和这个钱包的上一张比：多出来的仓是新开，股数多了是加仓，少了是减仓，整个没了是清仓。它不是信号，也不进任何战绩。":
    "Each hourly holdings snapshot is compared with the same wallet's previous one: a new position is an open, more shares is an add, fewer shares is a trim, and a position that is gone is an exit. It is not a signal and is not part of any record.",
  "一笔变动按「变动的股数 × 现价」和「成本的变化」各算一遍，取大的，不到 {floor} 的不记；清仓用上一张快照里的现价。成本不含手续费。":
    'A move is sized two ways, "shares changed × current price" and "change in cost", and the larger one counts; moves under {floor} are not recorded. Exits use the price from the previous snapshot. Cost excludes fees.',
  "这些不算清仓：这一轮没取到的钱包；仓位多到一页装不下、只看得到一部分的钱包；上游标成已结算、等赎回的仓；市场已经关了的（那是结算后赎回）。市场关没关查不到的，这一轮先不记。一个钱包突然读回来一个仓都没有，先不信，下一轮还是空才记。":
    "These never count as exits: a wallet that could not be fetched this round; a wallet with more positions than one page holds, so only part of it is visible; a position the upstream marks as resolved and awaiting redemption; a market that has closed (that is a redemption after resolution). When it cannot be confirmed whether the market has closed, the exit is skipped this round. If a wallet suddenly comes back with no positions at all, that read is not trusted until the next round is empty too.",
  "新进池的钱包，第一张快照只当基准，下一张才开始比。记录留 {days} 天。":
    "For a wallet that just joined the pool, the first snapshot is only a baseline; comparisons start with the next one. Records are kept for {days} days.",
  "池内钱包刚动了什么：每小时的持仓快照和上一张比，列出新开、加仓、减仓、清仓。持仓页看谁拿着，这里看谁刚动了。":
    "What pool wallets just did: each hourly holdings snapshot is compared with the previous one and the opens, adds, trims and exits are listed. The holdings view shows who is holding; this one shows who just moved.",
  新开: "Open",
  加仓: "Add",
  减仓: "Trim",
  清仓: "Exit",
  "30 天": "30 days",
  金额下限: "Minimum amount",
  "搜市场或钱包…": "Search markets or wallets…",
  "最近一次快照在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那之前的变动。":
    "The latest snapshot is from {ago}, with nothing newer for over {h} hours: the engine or the upstream API may be having trouble. Below are the moves up to then.",
  还没有变动记录: "No moves recorded yet",
  "引擎启动后约 3 分钟拍第一张持仓快照，一小时后的第二张开始和它比。":
    "The engine takes the first holdings snapshot about 3 minutes after it starts; the second one, an hour later, is the first to be compared with it.",
  "每张快照都和上一张比，第一次比较在这个功能上线后的下一张快照；之后每小时一次，够门槛的变动才记。":
    "Every snapshot is compared with the previous one. The first comparison happens at the next snapshot after this feature went live, then once an hour; only moves above the threshold are recorded.",
  这段时间没有符合条件的变动: "No moves match in this period",
  "把金额降到 ≥$1k、动作换回「全部」、拉长时间，或换个搜索词再看。":
    'Lower the amount to ≥$1k, switch the action back to "All", widen the time range, or try another search.',
  "共 {n} 笔": "{n} moves",
  "显示最新的 {n} 笔": "Showing the latest {n}",
  股数: "Shares",
  "变动的股数；下一行是变动前 → 变动后。":
    "Shares changed; the second line is before → after.",
  "变动的股数 × 现价，与成本的变化，取大的（成本不含手续费）。":
    "Shares changed × current price, or the change in cost, whichever is larger (cost excludes fees).",
  "新开、加仓：加进来那部分的均价（成本变化 ÷ 股数变化，不含手续费），下一行是快照时的现价。减仓、清仓只有现价，清仓用的是上一张快照里的。":
    "Opens and adds: the average price of the shares added (change in cost ÷ change in shares, fees excluded), with the price at snapshot time below. Trims and exits show only the current price; exits use the one from the previous snapshot.",
  "{time} 的快照（{ago}）": "Snapshot at {time} ({ago})",
  "现价 {p}": "now {p}",
  上一张快照的现价: "price at the previous snapshot",
  快照时的现价: "price at snapshot time",
  两边都有变动: "Both sides moved",
  "同一小时里，这个钱包在这个市场的另一边也有变动，常见于拆分、合并或换边。":
    "Within the same hour this wallet also moved on the other side of this market, which is common with splits, merges or switching sides.",
  "与 {n} 小时前那张比": "vs. the snapshot {n} h earlier",
  "这个钱包中间有几轮没取到，这一笔是和它上一次取到的那张快照比的。":
    "This wallet could not be fetched for a few rounds, so this move compares against the last snapshot that did fetch it.",
  "上一轮有 {n} 笔清仓没能确认市场是否还开着（可能是结算后赎回），这一轮先没记。":
    "In the last round, {n} exit(s) could not be checked against the market's state (they may be redemptions after resolution), so they were not recorded.",
  "上一轮有 {n} 个钱包读回来一个仓都没有，先不当清仓，下一轮还是空才记。":
    "In the last round, {n} wallet(s) came back with no positions at all. Those are not counted as exits unless the next round is empty too.",
  "每小时和上一张快照比一次，最近一次在 {time}。记录从 {since} 起，留 {days} 天。":
    "Compared with the previous snapshot every hour; the latest comparison was at {time}. Records start at {since} and are kept for {days} days.",
  "价格一栏的 — 表示上游这次没给现价。":
    "— in the price column means the upstream did not report a current price this time.",

  // 「按仓位」视图(2026-11-11,Coinglass 方向 G21 仓位总表,app/holdings/PositionsSection.tsx)
  按仓位: "By position",
  "仓位快照 · 只展示": "Position snapshot · display only",
  这张表怎么读: "How to read this table",
  "和「按市场」同一张每小时的持仓快照，只是不加起来：每个钱包在每个市场每一边的仓各占一行。它不是信号，也不进任何战绩。":
    "The same hourly holdings snapshot as By market, just not summed: each wallet's position on each side of each market is its own row. It is not a signal and is not part of any record.",
  "金额 = 成本和现值取大的，不到下限的仓不列；最低一档 {floor} 就是「按市场」算人头的门槛。做市机器人不拍。":
    "Amount = the larger of cost and value; positions below the floor are not listed. The lowest step, {floor}, is the threshold By market counts wallets by. Market-making bots are not snapshotted.",
  "均价 = 成本 ÷ 股数，浮盈亏 = 现值 − 成本，收益率 = 浮盈亏 ÷ 成本，同一个成本口径（不含手续费）。现价和现值是快照拍下时的。":
    "Avg price = cost ÷ shares, unrealized P&L = value − cost and return = unrealized P&L ÷ cost, all on the same cost basis (fees excluded). Price and value are as of the snapshot.",
  "同一个钱包两边都有仓的，行里写着另一边的现值；大的一边不到小的一边 {k} 倍算对冲，照列、标出来（「按市场」不把它算人头）。":
    "When a wallet holds both sides, the row shows its value on the other side. If the larger side is under {k}× the smaller one, it is a hedge: still listed, and marked (By market does not count it).",
  "持有时长从首次建仓算到快照时刻；「刚建仓」是 {fresh} 天以内，「拿了很久」是 {long} 天以上。":
    "Holding time runs from the first entry to snapshot time; “Just entered” means within {fresh} days and “Held for long” means {long} days or more.",
  "白名单钱包的每一个仓：谁、押在哪个市场哪一边、多少钱、均价对比现价、浮盈亏、拿了多久。「按市场」看的是加起来的，这里一个仓一行，大的在前。":
    "Every position whitelist wallets hold: who, which market and side, how much, the average price against the current one, unrealized P&L and how long it has been held. By market sums them up; here each position is its own row, largest first.",
  "{n} 天以内首次建仓的仓": "Positions first entered within {n} days",
  "已经拿了 {n} 天以上的仓": "Positions held for {n} days or more",
  "一个仓的成本和现值取大的，不到这个数不列。":
    "The larger of a position's cost and value; positions below this are not listed.",
  "搜市场、钱包名或 0x 地址": "Market, wallet or 0x address",
  仓位: "Positions",
  "钱包：{w} · 市场：{m}": "Wallets: {w} · markets: {m}",
  市值合计: "Total value",
  "成本：{usd}": "Cost: {usd}",
  浮盈亏合计: "Total unrealized P&L",
  "浮盈：{up} · 浮亏：{down}": "Up: {up} · down: {down}",
  "{n} 天内建仓": "Entered within {n} days",
  "市值：{usd}": "Value: {usd}",
  聪明钱仓位: "Smart-money positions",
  "这个仓押的是哪个结果。同一个钱包另一边也有仓的，下面写着另一边的现值；两边差不到 {k} 倍是对冲。":
    "The outcome this position is on. If the same wallet also holds the other side, its value there is shown below; when the two sides are within {k}× of each other, it is a hedge.",
  "两边都有仓、大的一边不到小的一边 {k} 倍：持仓榜不把它算进任何一边的人头。":
    "Holds both sides and the larger is under {k}× the smaller: the holdings board counts this wallet on neither side.",
  "对冲 · 另一边 {usd}": "Hedge · {usd} on the other side",
  "这个钱包这一轮没取到，这一行沿用它上一次取到的那张快照（最多 3 小时前）。":
    "This wallet could not be fetched this round, so this row carries over the last snapshot that did fetch it (at most 3 hours old).",
  "沿用 {ago}的快照": "From the snapshot {ago}",
  "快照时的现值：股数 × 现价。": "Value at snapshot time: shares × price.",
  "建仓均价：成本 ÷ 股数，不含手续费。":
    "Average entry price: cost ÷ shares, fees excluded.",
  "快照拍下时这个结果的价格；上游没给是「—」。":
    "This outcome's price when the snapshot was taken; “—” when the upstream did not give one.",
  "现值 − 成本，快照时的纸面盈亏；下面是它占成本的百分比。成本不含手续费。":
    "Value − cost: the paper profit or loss at snapshot time, with its percentage of cost below. Cost excludes fees.",
  收益率: "Return",
  "浮盈亏 ÷ 成本。": "Unrealized P&L ÷ cost.",
  持有: "Held",
  "从首次建仓到快照时刻，按天四舍五入；上游没给建仓时间是「—」。":
    "From the first entry to snapshot time, rounded to days; “—” when the upstream did not give an entry time.",
  "这个钱包在这个仓上最近一次成交、合并或拆分的时刻（上游给的）。":
    "When this wallet last traded, merged or split this position (as reported by the upstream).",
  "本站给这个钱包的评分；已经不在池子里的是「—」。":
    "This site's score for the wallet; “—” once it has left the pool.",
  "市场所在事件的品类；还没查到的算「其他」。":
    "The category of the market's event; events not looked up yet count as Other.",
  成本: "Cost",
  "买进这些股数花的钱，不含手续费。":
    "What these shares cost to buy, fees excluded.",
  "快照里没有 {label} 的仓。": "The snapshot has no positions of {label}.",
  "降到 {label}": "Lower to {label}",
  "没有符合这些条件的仓。": "No positions match these filters.",
  "品类：只管「按仓位」这张表和它上面的指标，按市场所在事件的品类筛，还没查到品类的算「其他」。下拉里的数是这一档金额里的仓数。":
    "Category: applies only to the By position table and the figures above it, by the category of each market's event; events not looked up yet count as Other. The number in the menu is how many positions the current amount step has.",
  "「只看自选」：只列自选市场里的仓。自选只存在这台设备的浏览器里，不上传。":
    "Watchlist only: lists only positions in your watchlist markets. The watchlist stays in this device's browser and is never uploaded.",
  "时间窗、最小金额这一视图没有：快照是此刻拿着的仓，不是一段时间里的成交；金额下限用表上面这一视图自己的那一档。「按市场」「变动」两个视图不看这条筛选。":
    "Window and minimum size do not apply to this view: the snapshot is what is held right now, not trades over a period, and the amount floor is this view's own control above the table. The By market and Moves views do not use these filters.",
  "这一档有 {total} 个仓，只列了金额最大的 {n} 个（最小的 {usd}）；筛选、排序和上面的指标都只看这 {n} 个。":
    "This step has {total} positions; only the largest {n} are listed (the smallest is {usd}). Filters, sorting and the figures above cover only these {n}.",
  "{time} 的快照（每小时一次）· 取到 {ok}/{pool} 个白名单钱包 · 做市机器人 {mm} 个不拍":
    "Snapshot at {time} (hourly) · {ok}/{pool} whitelist wallets fetched · market-making bots not snapshotted: {mm}",
  "写着「沿用」的行：那个钱包这一轮没取到，用的是它上一次取到的快照。":
    "Rows that say “From the snapshot …”: that wallet could not be fetched this round, so the last snapshot that did fetch it is used.",
  "「—」是没有读数，不是 0：上游没给现价或建仓时间。":
    "“—” means no reading, not zero: the upstream did not give a price or an entry time.",

  // 前列市场的 UMA 结算进度(第二轮 U6,2026-11-04,app/holdings/SettlementMark.tsx)
  "排在前 {n} 个的市场标出 UMA 结算进度：挑战期 = 已有人提议结果、还能被质疑；被质疑 = 首个提议被质疑、等重新提议；UMA 投票 = 重新提议又被质疑。提议不是结果，战绩和结算判定都不看它。":
    "The top {n} markets show their UMA resolution progress: challenge window = someone has proposed an outcome and it can still be challenged; challenged = the first proposal was challenged and awaits a new one; UMA vote = the new proposal was challenged too. A proposal is not the outcome: neither the record nor this site's settlement looks at it.",
  结算进度: "Resolution",
  结算中: "Resolving",
  "持仓榜前 {n} 个市场里，在挑战期、被质疑或交了 UMA 投票的":
    "Among the board's top {n} markets, those in the challenge window, challenged, or at a UMA vote",
  "持仓榜前 {n} 个市场里，眼下没有在挑战期或争议中的":
    "None of the board's top {n} markets is in the challenge window or disputed right now",
  "结算进度还没查过，引擎启动约 5 分钟后查第一轮。":
    "Resolution progress hasn't been checked yet; the engine runs the first round about 5 minutes after it starts.",
  "把「结算进度」切回「全部」看整张榜。":
    "Switch “Resolution” back to “All” to see the whole board.",
  落在人多的那一边: "falls on the side with more wallets",
  落在人少的那一边: "falls on the side with fewer wallets",
  "本站 {time} 起看到这个状态": "seen in this state here since {time}",
  "链上已结算：{v}": "Resolved on-chain: {v}",
  "挑战期 · 提议 {v}": "Challenge window · proposed {v}",
  "已有人提议结果，挑战期内还能被质疑；上游预计 {time} 结算（估计，不是保证）。":
    "An outcome has been proposed and can still be challenged during the window; upstream expects resolution at {time} (an estimate, not a deadline).",
  "已有人提议结果，挑战期内还能被质疑。":
    "An outcome has been proposed and can still be challenged during the window.",
  "被质疑 · 等重新提议": "Challenged · awaiting a new proposal",
  "提议（{v}）被质疑了，等有人重新提议。":
    "The proposal ({v}) was challenged; waiting for someone to propose again.",
  "UMA 投票中": "UMA vote",
  "重新提议（{v}）又被质疑，交给 UMA 投票裁决。":
    "The new proposal ({v}) was challenged as well, so a UMA vote decides.",
  重新提议: "Re-proposed",
  "UMA 结算进度：持仓榜前 {n} 个市场，引擎每 {tick} 分钟看一轮（还没到结束时间的每 {quiet} 分钟查一次）":
    "UMA resolution progress: the board's top {n} markets, checked by the engine every {tick} minutes (every {quiet} minutes for markets not yet past their end date)",
  "结算进度最近一次查到是 {time}，超过 {m} 分钟没更新，市场上的结算标记可能是旧的。":
    "Resolution progress was last checked at {time}, more than {m} minutes ago, so the resolution marks on the markets may be out of date.",
  "还没查过，引擎启动约 5 分钟后查第一轮":
    "not checked yet; the engine runs the first round about 5 minutes after it starts",
  "挑战期 {a} · 被质疑 {b} · UMA 投票 {c} · {time} 查询":
    "challenge window {a} · challenged {b} · UMA vote {c} · checked at {time}",
  "提议不是结果：挑战期内可被质疑，战绩和结算判定都不看它；预计结算时间是上游估计。":
    "A proposal is not the outcome: it can be challenged during the window, and neither the record nor this site's settlement looks at it. The expected time is an upstream estimate.",
  // 聪明钱仓位地图(图表化 V24)
  聪明钱仓位地图: "Smart-money position map",
  "聪明钱仓位地图，按品类分组": "Smart-money position map, grouped by category",
  "聪明钱仓位地图，按钱包分组": "Smart-money position map, grouped by wallet",
  怎么分组: "Grouping",
  按钱包: "By wallet",
  "市值 {v}": "Value {v}",
  "浮盈亏 {v}（{p}）": "Unrealized {v} ({p})",
  "{name}：画出来的这几块合计 {v}": "{name}: the tiles drawn add up to {v}",
  "{name}：{n} 个仓合计 {v}，浮盈亏 {pnl}。点一下打开钱包档案":
    "{name}: {n} positions worth {v}, unrealized {pnl}. Click to open the wallet dossier",
  "下面那张表的同一张持仓快照，整张画，不跟上面的持有时长、最少钱包、结算进度和搜索走；口径也一样：一个钱包在一边的仓成本和现值都不到门槛的不算，两边差不多大的对冲仓两边都不算。":
    "The same holdings snapshot as the table below, drawn whole: it does not follow the holding time, minimum wallets, settlement or search above. The rules are the same too: a wallet's position on one side counts only if its cost or value reaches the floor, and hedged positions of similar size on both sides count on neither.",
  "按品类：一块是一个市场的一边（押 Yes 的聪明钱和押 No 的聪明钱各是一块），面积是这一边的现值合计，按市场所在事件的品类分组，最多画现值最大的 {n} 块。按钱包：一组是一个钱包，现值最大的 {w} 个钱包，每个画它最大的 {k} 个仓（手机上只画前 {m} 个钱包）；组的标题写着这个钱包所有仓的合计和浮盈亏，点标题打开钱包档案。":
    "By category: a tile is one side of a market (smart money on Yes and on No are separate tiles), its area the side's total current value, grouped by the category of the market's event, up to the {n} largest tiles. By wallet: a group is a wallet, the {w} wallets holding the most, each with its {k} largest positions (only the first {m} wallets on a phone); the group heading gives the total and unrealized P&L of all the wallet's positions, and clicking it opens the wallet dossier.",
  "颜色是浮盈亏 %：现值 ÷ 成本 − 1，和表里「浮盈亏」同一个成本口径（不含手续费）。绿的赚、红的亏，越多越深，到 ±{cap} 封顶；±1% 以内算持平。上色沿用热力图的规矩。":
    "Color is unrealized P&L %: value ÷ cost − 1, on the same cost basis as the table's Unrealized P&L (before fees). Green gains, red losses, darker the larger, capped at ±{cap}; within ±1% counts as flat. The shading follows the heat map's rules.",
  "画多少块看地方多大，块太小放不下名字的只留颜色，鼠标停上去看得到全名和数；点一块在新标签页打开市场卡。只是展示，不进信号与战绩。":
    "How many tiles are drawn depends on the space; tiles too small for a name keep only the color, and hovering shows the full name and figures. Click a tile to open the market card in a new tab. Display only, not part of signals and track record.",
  "面积 = 现在的市值": "Area = current value",
  "颜色 = 浮盈亏 %": "Color = unrealized P&L %",
  "画了 {n} 块：快照里一共 {total} 块（市场的一边）可以画，按市值从大到小。":
    "{n} tiles drawn: the snapshot has {total} (sides of a market) to draw, largest value first.",
  "画了 {g} 个钱包的 {n} 个仓：快照里一共 {total} 个钱包有仓，按市值从大到小。":
    "{n} positions of {g} wallets drawn: {total} wallets hold positions in the snapshot, largest value first.",
  "这张快照里没有算了人头的仓。": "No position in this snapshot counts.",
  // 聪明钱敞口 · 按品类(图表化 V25)
  "聪明钱敞口 · 按品类": "Smart-money exposure · by category",
  "本站每个 UTC 日存一份持仓快照（那天最后一张），只存至少 2 个池内钱包押着的市场的一边，留 180 天。这里把每天那一份的现值按市场所在事件的品类加起来：看的是聪明钱扎堆的那部分仓位在品类之间怎么挪，不是池子的全部敞口，只有一个钱包押着的仓不在里面。":
    "This site keeps one holdings snapshot per UTC day (the day's last), and only the sides of markets that at least 2 pool wallets hold, for 180 days. Here each day's copy is added up by the category of the market's event: it shows how the crowded part of smart money's positions moves between categories, not the pool's whole exposure, since a position only one wallet holds is not in it.",
  "最后一天现值最大的 4 个品类各占一层，从下往上由大到小，其余的品类、没有品类的和查不到事件的并成灰色的「其他」。「占比」把每一天堆满 100%，看的是分布，不是多少。那一天没有存档就断开。":
    'The 4 categories with the most value on the last day get a layer each, largest at the bottom; the other categories, markets without one and those whose event is unknown fold into a grey "Other". "Share" fills each day to 100%, so it shows the split, not the amount. A day with no archive is a gap.',
  "现值是那张快照里的市值（份额 × 当时的价），价格涨跌也会让面积变大变小，不一定是加仓减仓。和上面的仓位地图一样不跟筛选走。只是展示，不进信号与战绩。":
    "Value is the market value in that snapshot (shares × the price then), so price moves also grow or shrink the area; it is not necessarily buying or selling. Like the position map above, it does not follow the filters. Display only; it does not feed signals or the record.",
  "还没有按天的持仓存档：每天第一次快照之后就有第一格。":
    "No daily holdings archive yet: the first day appears after the day's first snapshot.",
  "按天存档从 {date} 起，{n} 天。": "Daily archive since {date}, {n} days.",
  "{date} 合计 {v}": "{date} total {v}",
  "聪明钱敞口按品类的堆叠面积，一天一格。用左右方向键逐格查看。":
    "Stacked area of smart-money exposure by category, one cell per day. Use the left and right arrow keys to step through the days.",
  那天没有存档: "No archive that day",
  // 「低价埋伏」视图 + 多结果市场的档名(下一轮脑暴 W6,app/holdings/PositionsSection.tsx)
  档名: "Option",
  低价埋伏: "Longshots",
  "池内钱包均价 ≤ {cents}¢ 的仓：押冷门、押小概率":
    "Pool wallets' positions bought at {cents}¢ or less on average: bets on long shots",
  "低价埋伏 · 只展示": "Longshots · display only",
  "白名单钱包建仓均价不超过 {cents}¢ 的仓：押冷门、押小概率，押中了一股兑 $1。它不是信号，也不进任何战绩。":
    "Whitelisted wallets' positions with an average entry price of {cents}¢ or less: bets on long shots that pay $1 a share if they win. It is not a signal and feeds no record.",
  "每小时的持仓快照只取每个钱包市值最大的 {rows} 个仓，低价仓市值小，常常排不进去；所以引擎每 {h} 小时按均价从低到高把每个钱包单独问一遍。做市机器人不问。":
    "The hourly holdings snapshot takes only each wallet's {rows} largest positions by value, and cheap positions are small, so they often miss the cut; the engine therefore asks every wallet again every {h} hours, lowest average price first. Market-making bots are skipped.",
  "下限按成本算（押了多少钱，不含手续费），最低一档 {floor}；均价 = 成本 ÷ 股数。「押中能拿」是股数合计，按结算时一股 $1 算，没扣成本。现价和现值是取的那一刻的。":
    'The floor is on cost (what was staked, before fees), lowest tier {floor}; average price = cost ÷ shares. "Pays if right" is the total shares at $1 each on settlement, before subtracting cost. Price and value are as of the read.',
  "这一视图只问低价那一头，同一个钱包另一边的仓不在这里；要看两边，去「按仓位」。":
    "This view asks only for the cheap end, so the same wallet's position on the other side is not here; for both sides, use By position.",
  "白名单钱包押在冷门结果上的仓：均价 ≤ {cents}¢、押了多少、押中能拿多少、现在涨到几分。押得多的在前。":
    "Whitelisted wallets' bets on long shots: an average price of {cents}¢ or less, how much was staked, what it pays if right, and where the price is now. Biggest stakes first.",
  "一个仓的成本（押了多少钱）不到这个数不列。":
    "A position whose cost (what was staked) is below this is not listed.",
  成本下限: "Cost floor",
  "池内钱包眼下没有成本 {label} 的低价仓。":
    "Pool wallets hold no long-shot position costing {label} right now.",
  "最近一遍在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那时候的低价仓。":
    "The last pass was {ago}, with nothing newer for over {h} hours: the engine or the upstream may be in trouble. Below are the long shots as of then.",
  还没有取过低价仓: "No long-shot pass yet",
  "引擎启动后约 25 分钟取第一遍，之后每 {h} 小时一次。":
    "The engine runs the first pass about 25 minutes after it starts, then every {h} hours.",
  "上一遍一个钱包都没取到，30 分钟后自动重试。":
    "The last pass read no wallet; it retries in 30 minutes.",
  押中能拿: "Pays if right",
  "沿用 {ago}那一遍": "From the pass {ago}",
  "股数合计，一股 $1 · {n} 天内建仓 {fresh} 个":
    "Total shares at $1 each · {fresh} opened in the last {n} days",
  "上一遍有 {n} 个钱包没取到，沿用它们前一两遍取到的低价仓。":
    "{n} wallets were not read in the last pass; their long shots from the pass or two before are shown.",
  "{time} 取的一遍（每 {h} 小时一次）· 取到 {ok}/{pool} 个白名单钱包 · 做市机器人 {mm} 个不问":
    "Pass at {time} (every {h} hours) · {ok}/{pool} whitelisted wallets read · {mm} market-making bots skipped",
  "{n} 个钱包的低价仓多于 {rows} 行，只取了均价最低的 {rows} 行，均价更高一点的可能没算上。":
    "{n} wallets have more than {rows} cheap rows; only the {rows} with the lowest average price were read, so slightly dearer ones may be missing.",
  "写着「沿用」的行：那个钱包这一遍没取到，用的是它上一次取到的那一遍。":
    'Rows marked "carried": that wallet was not read in this pass, so its last pass is shown.',
  "这个钱包这一遍没取到，这一行沿用它上一次取到的那一遍（最多 {h} 小时前）。":
    "This wallet was not read in this pass; this row comes from its last pass (at most {h} hours ago).",
};
