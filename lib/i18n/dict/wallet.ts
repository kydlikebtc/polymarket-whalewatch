// wallet 页字典分片 —— 键=中文原文,值=英文译文。由该页改造代理独家填写。
export const DICT_WALLET: Record<string, string> = {
  // -------- header:身份标签与来源链接
  "🕵️ 钱包档案": "🕵️ Wallet dossier",
  "🏆 聪明钱": "🏆 Smart money",
  " · 评分 {n}": " · score {n}",
  " · 手动白名单": " · manual whitelist",
  "🤖 高频做市 / 机器人": "🤖 HF market maker / bot",
  " · {n} 市场": " · {n} markets",
  "Polymarket 主页 ↗": "Polymarket profile ↗",
  "分析窗口：近 {n} 笔成交（{from} → {to}）":
    "Analysis window: last {n} trades ({from} → {to})",
  加载失败: "Failed to load",
  "档案加载中…": "Loading dossier…",

  // -------- 降级横幅与自动重试(限流/上游故障 ≠ 无数据)
  "实时档案被限流（公共接口预算已满）——先展示本地留存数据。":
    "Live dossier rate-limited (public API budget exhausted) — showing locally stored data first.",
  "上游接口暂时不可用——先展示本地留存数据。":
    "Upstream API temporarily unavailable — showing locally stored data first.",
  "{n}s 后自动重试": "Auto-retrying in {n}s",
  立即重试: "Retry now",

  // -------- 概览双栏卡(Etherscan 地址页语法:概览 / 更多信息)
  "概览 · 已结算口径": "Overview · settled basis",
  更多信息: "More info",
  "近 {d} 天告警": "Alerts in {d}d",
  本工具发出: "Sent by this tool",
  "{n} 个活仓": "{n} live positions",
  "总市值 ${v}": "Market value ${v}",
  初动留存率: "Initial-move retention",
  "95% 区间 {lo}–{hi}% · {k} 个市场": "95% CI {lo}–{hi}% · {k} markets",
  风格最像的池内钱包: "Most similar pool wallets",
  "近 90 天告警样本 {n} 条": "{n} alert samples in 90d",

  // -------- 页内分区导航(锚点跳转,非互斥切换)
  档案分区导航: "Dossier sections",
  专攻类别: "Focus categories",
  买入赔率带: "Odds bands",
  头部市场: "Top markets",
  历史命中: "Past hits",
  价格影响: "Price impact",
  交易风格: "Trading style",
  最近成交: "Recent trades",

  // -------- KPI 五卡
  已结算胜率: "Settled win rate",
  "高频做市/机器人(交易过大量不同市场):做市赚点差、非定向下注,胜率不适用":
    "HF market maker / bot (traded a huge number of distinct markets): earns the spread, no directional bets — win rate not applicable",
  "已结算市场过多,只能取到按盈亏排序的最赚一部分(赢家偏差),胜率无法可靠统计":
    "Too many settled markets — only the most profitable slice (profit-sorted) could be fetched (winner bias), so win rate cannot be measured reliably",
  无数据: "No data",
  "高频做市/机器人 · {n} 市场 · 胜率不适用":
    "HF market maker / bot · {n} markets · win rate n/a",
  "{n}+ 个已结算市场 · 过多,胜率不可靠":
    "{n}+ settled markets · too many, win rate unreliable",
  "{n} 个已结算市场": "{n} settled markets",
  净盈亏: "Net PnL",
  "Polymarket 主页口径净盈亏（已实现 + 当前持仓浮动盈亏），取自官方 user-pnl 曲线，与主页 Profit/loss 一致，评分用的就是它。不扣手续费，也不含返佣和奖励；扣费后的全口径在这张卡最后一行，拆开看见下方「盈亏拆解」":
    "Net P/L on Polymarket's profile basis (realized + unrealized on open positions), from the official user-pnl curve — matches the profile's Profit/loss figure, and it is what the score uses. It does not deduct fees and excludes rebates and rewards; the all-in figure after fees is on this card's last line, broken down under P/L breakdown below",
  // 全口径和评分并存(2026-11-03):净盈亏卡最后一行
  全口径: "All-in",
  "全口径盈亏：扣了手续费，算上返佣和奖励（官方 economic_pnl）。只展示，和评分并存；评分按上面的净盈亏算。":
    "All-in P/L: after fees, with rebates and rewards (Polymarket's economic_pnl). Shown alongside the score, never in it; the score uses the net P/L above.",
  "已结算 ROI": "Settled ROI",
  "PUSD 现金余额": "PUSD cash balance",
  "Polymarket 账户内未下注的现金（链上 PUSD 余额，实时查询）":
    "Idle, un-bet cash inside the Polymarket account (on-chain PUSD balance, live query)",
  账户内可用资金: "Available account cash",
  "RPC 暂不可用": "RPC unavailable",
  "近窗买入 / 卖出": "Window buys / sells",
  "平均每笔 ${n}": "Avg ${n} per trade",
  拆单倾向: "Split-buy tendency",
  "买单中 <$1k 的占比": "Share of buys under $1k",

  // -------- 当前持仓（卡内标题条走「· 分段」语法，不用全角括号）
  "当前持仓 · {n} 个活仓 · 总市值 ${v} · 浮动盈亏 ":
    "Open positions · {n} live · market value ${v} · unrealized P/L ",
  " · 仅前若干页": " · first pages only",
  当前持仓: "Current position",
  "该钱包当前没有活跃持仓（或未查询到）":
    "No active positions for this wallet (or none found)",
  "市场 / 结果": "Market / outcome",
  份额: "Shares",
  建仓均价: "Avg entry",
  按金额加权的建仓均价: "Entry price weighted by dollar size",
  现价: "Now",
  市值: "Value",
  浮动盈亏: "Unrealized P/L",

  // -------- 专攻类别 + 类别词元(catLabel/subLabel 译回英文原名;
  // 「体育·NBA」等合成串不进字典,组件按词元 t() 后合成)
  "专攻类别 · 按头部市场成交额": "Focus categories · by top-market volume",
  政治: "Politics",
  选举: "Elections",
  体育: "Sports",
  电竞: "Esports",
  加密: "Crypto",
  经济: "Economy",
  金融: "Finance",
  商业: "Business",
  科技: "Tech",
  科学: "Science",
  文娱: "Pop culture",
  国际: "World",
  天气: "Weather",
  游戏: "Games",
  其他: "Other",
  足球: "Soccer",
  网球: "Tennis",
  高尔夫: "Golf",
  拳击: "Boxing",
  综合格斗: "MMA",
  板球: "Cricket",
  橄榄球: "Rugby",
  大学橄榄球: "College Football",
  大学篮球: "College Basketball",
  英雄联盟: "League of Legends",
  无畏契约: "Valorant",
  比特币: "Bitcoin",
  以太坊: "Ethereum",
  狗狗币: "Dogecoin",
  地缘政治: "Geopolitics",

  // -------- 赔率带 / 头部市场
  "买入赔率带分布 · 近 {n} 笔": "Buy odds-band distribution · last {n} trades",
  "{n}笔": "{n} trades",
  "头部市场 · 按成交额": "Top markets · by volume",
  市场: "Market",
  类别: "Category",
  买入: "Buy",
  卖出: "Sell",
  净买入: "Net buy",
  笔数: "Fills",
  "「—」= 上游未给分类，不是「其他」这一档。":
    "“—” = upstream gave no category, not the “Other” bucket.",

  // -------- 本工具历史命中 / 最近成交
  "本工具历史命中 · 近 {d} 天 {n} 条":
    "This tool's past hits · {n} in the last {d} days",
  "近 {d} 天内该钱包未触发过告警":
    "No alerts triggered by this wallet in the last {d} days",
  看全站实时告警: "See the live alert stream",
  类型: "Type",
  方向: "Side",
  金额: "Amount",
  价格: "Price",
  时间: "Time",
  "💰 大单": "💰 Large trade",
  "🔥 共识": "🔥 Consensus",
  "价格「—」= 当时告警载荷未记成交价，不是 0。":
    "Price “—” = the alert payload recorded no fill price then, not a price of 0.",
  "最近成交 · 近 {n} 笔": "Recent trades · last {n}",
  // 价格影响持久性(第二梯队八件套,2026-08-28)
  "价格影响 · 告警后市场反应": "Price impact · market reaction after alerts",
  "可测初动 {m} 条 · 覆盖 {k} 个市场（需 ≥8）":
    "{m} measurable moves across {k} markets (needs ≥8)",
  被市场跟随: "Followed by the market",
  被市场回吐: "Faded by the market",
  反应不一: "Mixed reaction",
  "初动留存率 {r}%（95% 区间 {lo}–{hi}%，{k} 个市场）":
    "Initial-move retention {r}% (95% CI {lo}–{hi}%, {k} markets)",
  "中位初动 +{a}¢ → 24h {b}¢": "Median initial move +{a}¢ → 24h {b}¢",
  "中位初动 → 24h": "Median initial move → 24h",
  // 指标定义收进「初动留存率」label 的 title(正文只留下面那句声明)
  "初动 = 告警后 10 分钟的方向化价移（≥2¢ 才可测）；留住 = 24h 后保住初动一半以上；95% 区间按市场聚簇。":
    "Initial move = direction-signed price change 10 minutes after the alert (≥2¢ to count); retained = at least half the move survives 24h later; 95% CI clustered by market.",
  "这是市场对他的反应的描述统计，不是任何跟随建议。":
    "Descriptive statistics of how the market reacted — never a suggestion to follow anyone.",
  // 交易风格(第二梯队八件套,2026-08-28;词表与 discovery 页共用)
  "交易风格 · 池内 · 近 90 天告警样本 {n} 条":
    "Trading style · pool member · {n} alert samples in 90d",
  "🎯 冷门猎手": "🎯 Longshot hunter",
  "⚖️ 中盘": "⚖️ Midrange",
  "🛡️ 热门守卫": "🛡️ Favorite guard",
  "⏱️ 临场": "⏱️ Last-call",
  "📅 隔日": "📅 Intraday-to-day",
  "🗓️ 长线": "🗓️ Long-haul",
  "🔨 重锤": "🔨 Hammer",
  "↔️ 双向": "↔️ Two-way",

  // -------- 自测判决块的未加载态(组件在 app/wallet/[address] 下,故归本片;
  // selftest 分片里那条长版文案随本轮改写作废)
  "按池准入口径给这份战绩一个判决。":
    "Judge this track record against the pool's admission bar.",

  // -------- 盈亏拆解段(2026-11-03,PnlBreakdownBlock;口径见 lib/walletPnl.ts)
  // 「全口径」= economic_pnl(扣了手续费,含返佣奖励);「主页口径」= trade_pnl
  // (主页 Profit/loss,也是档案「净盈亏」用的数)。
  盈亏拆解: "P/L breakdown",
  "盈亏拆解 · 资金曲线、最大回撤、盈亏来源":
    "P/L breakdown · equity curve, max drawdown, where the P/L came from",
  "把净盈亏拆开：多少来自买卖本身，多少来自返佣和奖励，手续费花了多少，曲线上最多回撤过多少。":
    "Splits net P/L apart: how much came from trading itself, how much from rebates and rewards, what fees cost, and the deepest drawdown on the curve.",
  加载盈亏拆解: "Load P/L breakdown",
  "官方盈亏曲线里没有这个钱包的数据。":
    "Polymarket's official P/L curve has no data for this wallet.",
  "官方曲线只更新到 {date}，之后的还没有。":
    "The official curve only runs to {date}; nothing after that yet.",
  全口径盈亏: "All-in P/L",
  "主页口径 {v}": "Profile basis {v}",
  "主页口径 —": "Profile basis —",
  "{a} → {b}，{c} 收复": "{a} → {b}, recovered {c}",
  "{a} → {b}，还没收复": "{a} → {b}, not yet recovered",
  曲线上没有回落: "No pullback on the curve",
  "现在离最高点 {v}": "Now {v} from the peak",
  现在就在最高点: "At the peak right now",
  返佣与奖励: "Rebates & rewards",
  "占全口径盈利 {pct}%": "{pct}% of all-in profit",
  "挂单、吃单返佣与各类奖励": "Maker and taker rebates plus rewards",
  手续费净支出: "Net fees paid",
  主页口径没扣这笔: "Not deducted in the profile figure",
  上游没给: "Not provided upstream",
  "盈利主要来自买卖本身，返佣和奖励只占 {pct}%。":
    "The profit comes mainly from trading itself; rebates and rewards are only {pct}%.",
  "盈利来自买卖本身，没有返佣和奖励。":
    "The profit comes from trading itself, with no rebates or rewards.",
  "一半以上的盈利来自返佣和奖励（{pct}%），不是买卖本身。":
    "More than half the profit comes from rebates and rewards ({pct}%), not from trading itself.",
  "买卖本身是亏的（{pos}），靠返佣和奖励（{inc}）才转正。":
    "Trading itself lost money ({pos}); rebates and rewards ({inc}) pulled it into profit.",
  "全口径是亏损的。": "All-in, this wallet is down.",
  "做市商赚的点差算在买卖里，这里分得出来的只有官方单列的返佣和奖励。":
    "Spread a market maker earns counts as trading; only the rebates and rewards Polymarket lists separately can be split out here.",
  "累计盈亏曲线：全口径与主页口径，标出最大回撤":
    "Cumulative P/L curve, all-in and profile basis, with the max drawdown marked",
  "全口径：扣了手续费，算上返佣和奖励":
    "All-in: after fees, including rebates and rewards",
  "主页口径：不扣手续费，不含返佣和奖励":
    "Profile basis: before fees, excluding rebates and rewards",
  最大回撤区间: "Max drawdown span",
  "买卖与持仓（已扣手续费）": "Trading & positions (after fees)",
  单个市场已实现: "Realized, single markets",
  组合单已实现: "Realized, combos",
  "AMM 做市已实现": "Realized, AMM liquidity",
  持仓浮动: "Unrealized, open positions",
  挂单返佣: "Maker rebates",
  吃单返佣: "Taker rebates",
  流动性奖励: "Liquidity rewards",
  持仓收益: "Holding yield",
  推荐收入: "Referral income",
  "手续费净支出 ${fees}，已经算在上面的买卖与持仓里{refund}。":
    "Net fees of ${fees} are already deducted in trading & positions above{refund}.",
  "（另有 ${r} 被退还）": " (another ${r} was refunded)",
  "手续费：上游没给。": "Fees: not provided upstream.",
  "主页口径 {v}：买卖与持仓加回手续费，不算 AMM 做市和返佣奖励；档案上方的「净盈亏」就是它。":
    "Profile basis {v}: trading & positions with fees added back, without AMM liquidity or rebates and rewards. This is the Net PnL figure at the top of the dossier.",
  "注册于 {date}": "Joined {date}",
  "最大单笔盈利 ${v}": "Biggest win ${v}",
  "主页浏览 {n} 次": "{n} profile views",
  "交易过 {n} 个市场": "Traded {n} markets",
  "累计入金 ${d}，出金 ${w}": "Deposited ${d}, withdrew ${w}",
  "出入金：官方接口暂时没给数据":
    "Deposits and withdrawals: not in the official API yet",
  "曲线 {a} 至 {b}，官方按天记录，最后一个点是取数那一刻。只展示，不进评分。":
    "Curve runs {a} to {b}, recorded daily by Polymarket; the last point is the moment it was fetched. Display only, not part of the score.",
  // 钱包档案补齐(第二轮 U8,2026-11-06):总资产、组合单、持仓时间线。
  "持仓接口没给出这个仓（比如已经卖掉了），不知道买的哪边。":
    "The positions API did not return this position (it may have been sold), so the side bought is unknown.",
  不知道哪边: "Side unknown",
  只卖过: "Only sells",
  腿还没查到: "Legs not fetched yet",
  押中了: "Won",
  没押中: "Lost",
  说不准: "Unclear",
  "组合单 · 组合单雷达收录的 · 近 {d} 天":
    "Combos · collected by the combo radar · last {d} days",
  押哪边: "Side",
  各条腿: "Legs",
  "共 {n} 条腿 · 已结算 {k}": "{n} legs · {k} settled",
  "{n} 笔 · 均价 {p} · 中了得 {pay}":
    "fills {n} · avg {p} · pays {pay} if it wins",
  "{n} 笔 · 均价 {p}": "fills {n} · avg {p}",
  "只列最近有成交的 {n} 个，共 {total} 个":
    "Showing the {n} with the latest fills, of {total}",
  "组合单雷达只收单笔 ≥ {min} 的组合单成交，留 {d} 天，所以这里是这个钱包被收录的那些，不是它的全部组合单。买全中 = 押各条腿都中；买反过来 = 押不全中；结果按它押的那边算。上面「当前持仓」的总资产里，组合单是官方按成本算的全部未结束组合单。只是展示，不进信号与战绩。":
    "The combo radar only collects combo fills of {min} or more and keeps them {d} days, so these are this wallet's collected combos, not all of its combos. All-win side = betting every leg wins; not-all-win side = betting not every leg wins; the result is counted from the side it took. In the total value under Current position above, combos are all of its unfinished combos at cost, as Polymarket counts them. Display only, not part of signals or the record.",
  "还有 {n} 笔收录的成交没查到腿，查到后这里会补上。":
    "Collected fills still without legs: {n}. They will show here once fetched.",
  "这个钱包收录的成交太多，只算了最新的那些。":
    "This wallet has too many collected fills; only the latest are counted.",
  "在组合单雷达里看这个钱包近 {d} 天的逐笔成交":
    "See this wallet's fills from the last {d} days in the combo radar",
  "官方 /v2/value：单一市场的持仓按现价，加上还没结束的组合单按成本。不含 PUSD 现金。":
    "Polymarket's /v2/value: single-market positions at the current price plus unfinished combos at cost. PUSD cash is not included.",
  "总资产 ${v}（含组合单）": "Total value ${v} (incl. combos)",
  "下面表里列的仓（没结算、市值 ≥ $1 的单一市场仓）按现价加总。":
    "The positions in the table below (unsettled single-market positions worth ≥ $1), summed at the current price.",
  "活仓市值 ${v}": "Live positions ${v}",
  持仓时间线: "Position timeline",
  "持仓时间线 · 近 {d} 天 · 池内钱包每小时一张快照":
    "Position timeline · last {d} days · hourly snapshots of pool wallets",
  "这个钱包最近一次快照在 {ago}，超过 {h} 小时没有新的：下面是那之前的变动。":
    "This wallet's latest snapshot was {ago}, with nothing newer for over {h} hours: the moves below are from before then.",
  "{n} 笔 · {usd}": "×{n} · {usd}",
  "近 {d} 天没有单笔 ≥ {min} 的持仓变动":
    "No position moves of {min} or more in the last {d} days",
  "只列最新的 {n} 笔，共 {total} 笔": "Showing the latest {n} of {total}",
  "这个钱包最近一次快照在 {time}（{ago}）。":
    "This wallet's latest snapshot was at {time} ({ago}).",
  "这个钱包最近一次快照在 {time}（{ago}），那次只取到市值最大的一部分仓。":
    "This wallet's latest snapshot was at {time} ({ago}); that read only got its largest positions.",
  "这个钱包已经不在持仓快照名单里（离开了聪明钱池），下面是它还在池里时的变动。":
    "This wallet is no longer in the holdings snapshots (it left the smart-money pool); the moves below are from while it was in the pool.",
  "每小时拿池内钱包的持仓和它上一张快照比，单笔 ≥ {min} 才记，留 {d} 天{since}。清仓在这个钱包下一次比过之前可能撤回。只是展示，不进信号与战绩。":
    "Every hour each pool wallet's positions are compared with its previous snapshot; moves of {min} or more are recorded and kept {d} days{since}. An exit can be withdrawn until this wallet's next comparison. Display only, not part of signals or the record.",
  "（记录从 {time} 起）": " (records start {time})",
  "在持仓页「变动」里看这个钱包近 {d} 天的全部变动":
    "See all of this wallet's moves from the last {d} days on the Holdings page (Moves)",
  买卖与持仓小计: "Trading and positions subtotal",
  返佣与奖励小计: "Rebates and rewards subtotal",
  "买卖与持仓（已扣手续费）一项项加上去，再加返佣与奖励：绿的是加、红的是减，灰的是小计和合计，从 0 画起。":
    "Trading and positions (after fees) added up item by item, then rebates and rewards: green adds, red subtracts, grey bars are the subtotals and the total, drawn from 0.",
  "当前持仓的方块树图：面积是市值，颜色是浮盈亏百分比，点一块打开市场卡。":
    "Treemap of current positions: area is value, colour is unrealized P/L %, click a tile to open the market card.",
  "面积是市值，颜色是浮盈亏 %（绿赚红亏，±50% 封顶）；点一块打开市场卡。":
    "Area is value, colour is unrealized P/L % (green gains, red losses, capped at ±50%); click a tile to open the market card.",
  "只画了市值最大的 {n} 个，其余 {m} 个在下面的表里。":
    "Only the {n} largest are drawn; the other {m} are in the table below.",
  // 出手记录（拆单聚合 S20，P18）
  出手记录: "Entries",
  "出手记录 · 近 {d} 天": "Entries · last {d} days",
  规模: "Size",
  过程: "Follow-up",
  "均价 {p}": "avg {p}",
  "{n} 次出手 · {f} 笔": "Entries {n} · fills {f}",
  "{n} 次出手 · 看得到 {f} 笔": "Entries {n} · fills seen {f}",
  "加码 {n} 次": "Added ×{n}",
  "反手到 {o}": "Flipped to {o}",
  失手: "Miss",
  平局: "Push",
  "卖出 {usd}": "Sold {usd}",
  "若中 {v}": "If right {v}",
  "已实现 {v}": "Realized {v}",
  首发: "Opening",
  "另有 1 次出手": "1 more entry",
  "另有 {n} 次出手": "{n} more entries",
  "{p}（{n} 张）": "{p} ({n} orders)",
  "样本不足（{n} 张）": "Small sample ({n} orders)",
  出手次数: "Entries",
  合单命中率: "Order hit rate",
  "并排口径，不进战绩": "Side-by-side measure, not part of the track record",
  平均每次出手: "Avg per entry",
  多笔合单占比: "Multi-fill share",
  "完整记录从 {date} 起，那一刻合单引擎开始记。引擎没记过的大额成交（引擎上线之前、关着或出错的时段）按本站告警现切：只看得到过门槛的成交，只有规模和结算，金额前带「≥」。":
    "Complete records start {date}, when the order engine began recording. Large fills the engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from this site's alerts: only fills above the threshold are visible, only size and settlement are shown, and amounts carry a ≥.",
  "合单引擎现在关着。引擎没记过的大额成交（引擎上线之前、关着或出错的时段）按本站告警现切：只看得到过门槛的成交，只有规模和结算，金额前带「≥」。":
    "The order engine is off right now. Large fills the engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from this site's alerts: only fills above the threshold are visible, only size and settlement are shown, and amounts carry a ≥.",
  "近 {d} 天没有出手记录": "No entries in the last {d} days",
  展开每一次出手: "Show each entry",
  收起每一次出手: "Hide each entry",
  这条链的每一次出手: "Each entry in this chain",
  "引擎没记过的合单只有规模和结算，没有加码、撤退、反手的记录。":
    "Orders the engine never recorded only have size and settlement; there is no record of adds, retreats or flips.",
  "一行是一条跟进：同一钱包在同一结果、同一方向上的首发，和之后的加码、撤退、反手；点开看每一次出手。":
    "Each row is one follow chain: the wallet's opening order on one outcome and side, then its adds, retreats and flip; open a row to see each entry.",
  "加码按加码提醒的规则计次：累计比上次提醒时大出一截才记一次，首发那一张还在成交时也会记；没跨过这一截的加单只算进出手次数。点开的明细里，发出加码提醒的那一次后面标着「加码」。":
    "Adds are counted by the add-alert rule: one is recorded each time the running total grows well past the last alert, including while the opening order is still filling; add-on orders that stay below that count as entries only. In the details, the entry that carried an add alert is marked “Adding”.",
  加单: "Add-on",
  "盈亏都不减手续费。买入没结算写若中净赚：剩下的份额按 $1 兑付，加上卖出拿回的钱，减去买入的累计；结算了写已实现。卖出不知道当初的买入成本，只写卖出金额。":
    "P&L is before fees. An unsettled buy shows its profit if right: the shares still held paid out at $1, plus what selling brought back, minus the total bought; once settled it shows the realized result. A sell has no known cost basis, so only the amount sold is shown.",
  "合单命中率：已结算的买入合单里命中的比例，一张合单一个样本，平局不算；少于 {n} 张写样本不足。和本站告警战绩并排看，不进战绩。":
    "Order hit rate: the share of settled buy orders that won, one sample per order, pushes excluded; under {n} orders it reads small sample. It sits beside this site's alert record and is not part of it.",
  "只列最近的 {n} 行，汇总也只算这些。":
    "Only the latest {n} rows are listed, and the summary covers only those.",
  // 三层战绩（拆单聚合 S23，P21）：表格和判词钱包页与 /record 共用，键只放这一个分片
  样本单位: "Sample unit",
  样本: "Samples",
  市场同价位预期: "Expected at market price",
  超额: "Excess",
  判词: "Verdict",
  逐笔: "Per fill",
  "一笔提醒一个样本；推送里用的就是这个数":
    "One sample per alerted fill; this is the number pushes use",
  一笔提醒一个样本: "One sample per alerted fill",
  "一张合单一个样本，按合单的均价判；推送里用的就是这个数":
    "One sample per order, judged at the order's average price; this is the number pushes use",
  主口径: "Main basis",
  "一张合单一个样本，按合单的均价判":
    "One sample per order, judged at the order's average price",
  "一个钱包在一个市场上一个样本，取最早那张合单":
    "One sample per wallet per market, taken from its earliest order",
  还没有结算的样本: "No settled samples yet",
  已超运气范围: "Beyond the range of luck",
  仍在运气范围内: "Still within the range of luck",
  "三层战绩这次没读到，刷新页面再试。":
    "The three-layer record did not load this time; refresh the page to try again.",
  "三层战绩 · 近 {d} 天": "Three-layer record · last {d} days",
  "同一批提醒（本站对这个钱包的大额和聪明钱提醒，近 {d} 天，已结算的）按三种样本单位各打一次分：逐笔一笔一个，合单一张一个，市场一个市场一个。命中数旁边是按成交价算的市场同价位预期，超额超过 2 倍运气尺度才写「已超运气范围」。":
    "The same alerts (this site's large and smart-money alerts on this wallet over the last {d} days, settled ones only) are scored once for each of three sample units: per fill counts each fill, per order counts each order, per market counts each market once. Next to the hits is what the market expected at the same prices, from the fill prices; only an excess above 2× the luck scale reads “Beyond the range of luck”.",
  "主口径现在是合单：推送里的战绩行用合单那一行，逐笔、市场两层并排看，都不改评分；从 {date} 起并排。引擎没记过的提醒（引擎上线之前、关着或出错的时段）按告警现切，只看得到过门槛的成交。":
    "The main basis is now per order: the record line in pushes uses the order row, and the per-fill and market layers are shown side by side, starting {date}; none of them changes the score. Alerts the order engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from the alerts, so only fills above the threshold are visible.",
  "合单、市场两层只在这里并排看，不进推送，也不改评分。引擎没记过的提醒（引擎上线之前、关着或出错的时段）按告警现切，只看得到过门槛的成交。":
    "The order and market layers are shown side by side here only; they do not go into pushes and do not change the score. Alerts the order engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from the alerts, so only fills above the threshold are visible.",
  "合单、市场两层只在这里并排看，不进推送，也不改评分；从 {date} 起并排。引擎没记过的提醒（引擎上线之前、关着或出错的时段）按告警现切，只看得到过门槛的成交。":
    "The order and market layers are shown side by side here only, starting {date}; they do not go into pushes and do not change the score. Alerts the order engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from the alerts, so only fills above the threshold are visible.",
  "它和出手记录里的合单命中率不是一个数：那里是近 90 天列出来的买入，命中率不按价格调整；这里是近 {d} 天、按成交价调整的战绩。":
    "This is not the same number as the order hit rate under Entries: that one covers the buys listed over the last 90 days and is not adjusted for price; this is the record over the last {d} days, adjusted for the fill prices.",
  // 出手记录按建仓（拆单聚合 S27，P25）
  按建仓: "By position build",
  按合单还是按建仓: "By order or by position build",
  "{n} 次": "{n}×",
  "{d} 天 {h} 小时": "{d} d {h} h",
  "{h} 小时": "{h} h",
  "{m} 分钟": "{m} min",
  "卖出 {p} 的份额": "Sold {p} of the shares",
  还在加: "Still adding",
  停了: "Stopped",
  "还有 {n} 张更早的合单没列出": "{n} earlier orders not listed",
  "只列最近的 {n} 次建仓。": "Only the latest {n} builds are listed.",
  "一行是一次建仓：同一钱包在同一结果上的买入合单，相邻两张间隔不超过 {h} 小时、从首笔起不超过 {d} 天就串在一起；中间卖出到买入份额的 {p}% 以上算撤退，后面的买入另起一次。最后一张在 {h} 小时以内、没撤退的写「还在加」。均价按金额加权。":
    "Each row is one position build: the wallet's buy orders on one outcome, chained while consecutive orders are at most {h} hours apart and within {d} days of the first fill; selling {p}% or more of the shares bought counts as a retreat, and later buys start a new build. A build whose last order is within {h} hours and has no retreat reads “Still adding”. The average price is weighted by amount.",
  "这次建仓里有在页面上现切的合单，只看得到过门槛的成交，合计是下限。":
    "This build includes orders grouped on the spot on this page; only fills above the threshold are visible, so the total is a lower bound.",
  收起每一张合单: "Hide each order",
  展开每一张合单: "Show each order",
  这次建仓的每一张合单: "Each order in this build",
  "建仓这次没读到，刷新页面再试。":
    "The position builds did not load this time; refresh the page to try again.",
  "正在串建仓…": "Chaining position builds…",
  "近 {d} 天没有买入建仓": "No buy builds in the last {d} days",
  "合单来自合单引擎（影子和正式都算）和本站大额、聪明钱提醒里引擎没记过的段；有现切的段时金额前带「≥」，是下限。建仓只是展示，不进推送，也不进战绩。":
    "Orders come from the order engine (shadow and live alike) and from stretches of this site's large and smart-money alerts the engine never recorded; when a build includes such a stretch its amount carries a ≥ and is a lower bound. Builds are display only, not part of pushes or the track record.",
  // 出手记录的对手盘（拆单聚合 S28，P26）
  收起首发那一张的对手盘: "Hide the opening order's counterparties",
  看首发那一张是从谁手里成交的: "See who the opening order filled against",
  首发那一张合单的对手盘: "Counterparties of the opening order",
  // 出手记录的相对大小（拆单聚合 S29，P27）
  "这条链的累计金额是这个钱包近 90 天合单金额中位数的几倍（不含这条链）；占这个市场 24 小时成交量的多少。只显示，不进推送和评分。":
    "How many times this wallet's median order over the last 90 days this chain's running total is (not counting the chain), and its share of the market's 24-hour volume. Display only; not used in alerts or scoring.",
  // 持仓日历(下一轮脑暴 W2)
  "持仓日历": "Holdings by day",
  "持仓日历这次没读到，刷新页面再试。":
    "Holdings by day did not load this time. Refresh the page to try again.",
  "持仓日历 · 某天收盘时拿着什么": "Holdings by day · what it held at a day's close",
  "前一天": "Previous day",
  "哪一天（UTC）": "Which day (UTC)",
  "后一天": "Next day",
  "和前一天比": "Compare with the day before",
  "读这两天": "Load these two days",
  "读这一天": "Load this day",
  "还在排队，过一会儿再点一次。": "Still queued. Click again in a while.",
  "现在排队的人太多，过几分钟再点。":
    "The queue is full right now. Try again in a few minutes.",
  "{d} 收盘": "Close of {d}",
  "{n} 个仓": "{n} positions",
  "成本": "Cost",
  "浮盈": "Unrealized P&L",
  "估值：收盘价 {m} · 结算价 {st} · 按成本 {b}":
    "Valued at: closing price {m} · settlement price {st} · cost {b}",
  "那天的价": "Price that day",
  "只看前 {n} 个": "Show the top {n} only",
  "看全部 {n} 个": "Show all {n}",
  "和前一天（{d}）比": "Compared with the day before ({d})",
  "市值 {a} → {b}": "Value {a} → {b}",
  "两天的仓没有变化（份额变动不到 1% 的不算）。":
    "No change between the two days (share changes under 1% are ignored).",
  "变化": "Change",
  "份额（前 → 后）": "Shares (before → after)",
  "约合": "About",
  "这个钱包仓太多，只比了两天各自市值最大的 {n} 个：小仓掉出前 {n} 会显示成清仓。":
    "This wallet holds too many positions, so only each day's {n} largest by value are compared: a small position that drops out of the top {n} shows as closed.",
  "读过的日子": "Days loaded",
  "Polymarket 按 UTC 天存的收盘持仓（2025-12-31 起，到昨天），一天定了不再变；估值按那天的收盘价，已结算的按结算价，没有价的按成本。上游限流很紧：点了才去读，全站排队一次一单，读到的本站存 30 天。只展示，不进评分、信号和战绩。":
    "Polymarket's end-of-day holdings by UTC day (from 2025-12-31 to yesterday); a closed day never changes. Positions are valued at that day's closing price, settled ones at the settlement price, and ones with no price at cost. The upstream route is tightly rate-limited: a day is loaded only when you click, one at a time across the site, and kept here for 30 days. Display only; not used in scoring, signals or the record.",
  "这一天读到 {n} 个仓，存下市值最大的 {k} 个；合计照 Polymarket 的。":
    "{n} positions read for this day; the {k} largest by value are kept. Totals are Polymarket's.",
  "收盘价": "Closing price",
  "结算价": "Settlement price",
  "按成本": "At cost",
  "排队中，下一个就是它": "Queued, next in line",
  "排队中，前面还有 {n} 单": "Queued, {n} ahead",
  "正在向 Polymarket 读这一天（一天要十几秒到半分钟）":
    "Loading this day from Polymarket (10 to 30 seconds per day)",
  "Polymarket 这会儿限流，没读到；过几分钟再点一次。":
    "Polymarket is rate-limiting right now and the day did not load. Click again in a few minutes.",
  "没读到：{e}": "Did not load: {e}",
  // -------- 钱包对比(下一轮脑暴 W16,app/wallet/compare/)
  对比: "Compare",
  钱包对比: "Wallet compare",
  "持仓是现在的，和钱包页同一份读数（60 秒缓存）；一个钱包的持仓很多时只读现值最大的那些。":
    "Positions are current, the same reading as the wallet page (cached 60 seconds); for a wallet with many positions only the largest by value are read.",
  "三层战绩是近 30 天本站大额、聪明钱提醒的结算结果，和钱包页「本工具历史命中」同一套算法。":
    "The three-level record is how this site's large and smart-money alerts of the last 30 days settled, computed the same way as the wallet page's record block.",
  "谁先进场只看近 90 天本站记下的大额买入：低于提醒门槛的小单不在里面，所以是「谁先大额进场」，不是谁的第一笔。同一秒买进算同时。":
    "Who bought first looks only at large buys this site recorded in the last 90 days. Small fills under the alert floor are not in it, so this is who bought big first, not whose first fill came earlier. Buys in the same second count as together.",
  "不是钱包地址：{x}": "Not a wallet address: {x}",
  "最多对比 3 个钱包": "Compare at most 3 wallets",
  "两三个钱包并排看：现在的持仓哪里重叠、近 30 天三层战绩、近 90 天谁先大额进场。":
    "Two or three wallets side by side: where their current positions overlap, their 30-day record at three levels, and who bought big first over 90 days.",
  "钱包地址（2 到 3 个，逗号或空格隔开）":
    "Wallet addresses (2 or 3, separated by commas or spaces)",
  填两三个钱包地址开始对比: "Enter two or three wallet addresses to compare",
  "也可以在钱包页点「对比」，把那个钱包带过来再补一个。":
    "Or press Compare on a wallet page to bring that wallet here, then add another.",
  "实时读数被限流（公共接口预算已满）：持仓这次没读，战绩统计用的是缓存。过一分钟再点「对比」。":
    "Live reads are rate-limited (the public budget is spent): positions were not read this time and the stats come from the cache. Press Compare again in a minute.",
  "{p}%（结算 {n} 个）": "{p}% ({n} settled)",
  现在持仓: "Positions now",
  "{n} 个 · {v}": "{n} · {v}",
  "（只读了最大的那些）": " (largest only)",
  和别人重叠: "Shared with others",
  "{n} 个市场 · {v}": "{n} markets · {v}",
  "近 90 天大额买过的市场": "Markets bought big, 90 days",
  "近 {n} 天本站大额、聪明钱提醒 · 命中 / 样本 · 超出市场同价位预期":
    "Large and smart-money alerts of the last {n} days · hits / samples · above what the market priced",
  没有提醒: "No alerts",
  持仓重叠: "Position overlap",
  "共 {n} 个市场，列出前 {m} 个": "{n} markets, first {m} listed",
  至少两个钱包现在都持有的市场: "Markets at least two of the wallets hold now",
  "有钱包的持仓没读到，重叠没法算全。":
    "A wallet's positions did not load, so the overlap is incomplete.",
  "现在没有共同持有的市场。": "No market is held by more than one of them right now.",
  关系: "Relation",
  谁先进场: "Who bought first",
  "近 {n} 天本站记下的大额买入，每个钱包每个市场取最早一笔":
    "Large buys this site recorded in the last {n} days, earliest per wallet per market",
  "列出最近的 {m} 个": "latest {m} listed",
  "这几个钱包近期没有都大额买过的市场。":
    "These wallets have not both bought big in any market recently.",
  反向: "Opposite",
  先: "First",
  同时: "Together",
  同边: "Same side",
  "{outcome} · {value} · 均价 {avg}": "{outcome} · {value} · avg {avg}",
  "{a} 和 {b} 现在没有共同持仓的市场": "{a} and {b} hold no market in common right now",
  "{a} 和 {b}：共同持有 {n} 个市场，同边 {same}、反向 {opp}、对冲 {hedged}":
    "{a} and {b}: {n} markets in common, {same} same side, {opp} opposite, {hedged} hedged",
  "{a} 和 {b} 近期没有都大额买过的市场": "{a} and {b} have not both bought big in any market recently",
  "{who} 先 0 次": "{who} first in none",
  "{who} 先 {n} 次（中位领先 {d}）": "{who} first in {n} (median lead {d})",
  "{a} 和 {b}：都买过 {n} 个市场": "{a} and {b}: both bought in {n} markets",
  "同一秒买进 {n} 次": "same second in {n}",
  // 疑似同一人(下一轮脑暴 W18):钱包档案上方那一块,app/sameEntityView.ts + EntityBlock.tsx
  "疑似同一人 · {kind}": "Possibly the same person · {kind}",
  "下面这些钱包和这个钱包可能是同一个人在用。只是线索，不是结论：共用一个地址也可能是同一家机构、朋友之间转账，同步出手也可能是跟单。":
    "These wallets may be used by the same person as this one. It is a lead, not a conclusion: a shared address can also mean the same firm or friends sending money, and synced trades can be copy trading.",
  "同组钱包：": "Same group: ",
  并排对比: "Compare side by side",
  同一个入金地址: "Same deposit address",
  只有同步出手: "Synced trades only",
  这个钱包: "this wallet",
  "同步出手：{a} 和 {b}": "Synced trades: {a} and {b}",
  "近 30 天 {n} 次几乎同时（2 秒内）、同量、同方向，{m} 个市场，合计 {usd}":
    "{n} near-simultaneous trades (within 2 s), same size and side, in the last 30 days, {m} markets, {usd} in total",
  "第一笔入金来自同一个普通地址 {addr}": "First deposit from the same plain address {addr}",
  "第一笔入金来自同一个普通地址 {addr}（发过 {n} 笔交易）":
    "First deposit from the same plain address {addr} ({n} transactions sent)",
  "{who}：第一笔入金 {usd}（{day} 前后）": "{who}: first deposit {usd} (around {day})",
  "{who}：第一笔入金来自它": "{who}: first deposit came from it",
  "已结算盈亏 {v}": "Settled PnL {v}",
  "近 30 天 {v}": "Last 30 days {v}",
  "近 30 天本站记下的大额买入 {n} 笔、{usd}": "{n} large buys recorded here in the last 30 days, {usd}",
  "近 30 天本站没记下大额买入": "No large buys recorded here in the last 30 days",
  "{n} 个钱包合计": "{n} wallets combined",
  "（{k} 个钱包有档案）": " ({k} with a profile)",
  "{head}{note}：{parts}": "{head}{note}: {parts}",
  // Z1：方向型市场（Protocol V2）持仓的那一格。
  "方向型 · 第 {i}/{n} 格": "Directional · bucket {i}/{n}",
  "方向型 · 区间格": "Directional · bucket",
  "方向型 · 门槛线": "Directional · line",
  方向型: "Directional",
};
