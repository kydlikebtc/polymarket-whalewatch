// /guide 功能说明书分片 —— 键=中文原文,值=英文译文。
// 数据源是 app/guide.ts(中文唯一源);本分片完整性由 app/guide.test.ts
// 的机器闸保证(数据层每段中文必须在合并字典有键)。板块 title(大单流/
// 拆单累计/…)复用各页分片的既有键,不在此重复(同键同值纪律)。
export const DICT_GUIDE: Record<string, string> = {
  // -------- 页面骨架
  功能说明书: "Feature guide",
  目录: "Contents",
  // Etherscan 风版式(设计稿 16):页头小标 + 一句话描述 + 计数钮 + 左侧锚点轨。
  // 克制表达(2026-09-04):页头描述只留「这页是什么」,方法论那半句删;末尾
  // 那条自述版式的脚注整条删 —— 随之零引用的键一并删掉,不留死键。
  "板块级说明 · 名词级见「说明」":
    "Section-level guide · term-level lives in Glossary",
  "每个板块三件事：这是什么、怎么使用、怎么解读。":
    "Three things per section: what it is, how to use it, how to read it.",
  "共 {n} 节": "{n} sections",
  锚点目录: "On this page",
  这是什么: "What it is",
  怎么使用: "How to use",
  怎么解读: "How to read",
  "打开 →": "open →",
  "本页是各板块口径的摘要；与代码 / 测试冲突时以后者为准。":
    "This page digests each section's basis — where it conflicts with the code or tests, they win.",

  // -------- search(顶栏搜索,2026-11-10;title「搜索」复用既有键)
  "顶栏的搜索——粘贴链接或地址直接去那一页，或者按名字找市场和事件。":
    "Search in the top bar: paste a link or an address to go straight to its page, or look up markets and events by name.",
  "认得出来的一串直接去对应的页面：Polymarket 的事件链接去事件页，钱包地址（或区块浏览器的地址页链接）去钱包档案，0x 开头的 conditionId 去市场卡；Polymarket 的单个市场链接只带 slug，按回车向上游查一次才知道是哪个市场。":
    "Input that can be recognized goes straight to its page: a Polymarket event link to the event page, a wallet address (or a block explorer's address page link) to the wallet dossier, a conditionId starting with 0x to the market card. A Polymarket link to a single market carries only a slug, so pressing Enter asks the upstream once which market it is.",
  "按名字找：在行情快照最新一轮的市场里（成交最大的 1,000 个）按市场名、事件名和 slug 找，每个词都要出现；最多列 4 个事件、8 个市场，更多的去全市场总表看全部。":
    "By name: it searches the markets in the latest round of the market snapshot (the 1,000 largest by volume) by market name, event name and slug, and every word has to appear. It lists at most 4 events and 8 markets; the all-markets table shows the rest.",
  "按地址开头找钱包：0x 加至少 4 位，在聪明钱池和 30 天内有证据的候选里找，最多列 5 个，池内的按评分排在前面。":
    "Wallets by the start of an address: 0x and at least 4 more characters, searched in the smart-money pool and among candidates with evidence in the last 30 days. It lists at most 5, pool members first by score.",
  "点顶栏的搜索，或按 / 键（Ctrl+K、Mac 上 ⌘K 也行）；↑ ↓ 选，回车打开，Esc 关闭。再次打开时上次的词还在。手机上它是菜单钮左边的放大镜。":
    "Click search in the top bar, or press / (Ctrl+K, or ⌘K on a Mac, also works); ↑ ↓ to pick, Enter to open, Esc to close. Your last query is still there when you open it again. On a phone it is the magnifying glass to the left of the menu button.",
  "输入的是一个 slug（连字符连起来的英文）时，列表末尾多一行「去 Polymarket 查这个市场」，点它才问上游。":
    "When what you typed is a slug (English words joined by hyphens), the list ends with one more row, Look this market up on Polymarket; the upstream is asked only when you pick it.",
  "按名字找不到不代表市场不存在：搜索范围只有成交最大的 1,000 个市场，面板底部和找不到时的说明都写着这个数。不在里面的市场，粘贴它的 Polymarket 链接照样能打开。":
    "Not finding a market by name does not mean it does not exist: only the 1,000 largest markets by volume are searched, and both the foot of the panel and the nothing-found note state that number. A market outside them still opens when you paste its Polymarket link.",
  "排的先后不是相关度打分：先排不是短周期盘的，再排名字里整句出现搜索词的，然后按 24 小时成交额从大到小。事件只在它自己的名字对得上、而且表里有它两个以上的市场时才单列。":
    "The order is not a relevance score: markets that are not short-window come first, then those whose name holds the whole query as a phrase, then by 24-hour volume, largest first. An event gets its own row only when its own name matches and the table holds two or more of its markets.",
  "钱包只能按地址找：本站不存钱包的名字和 Polymarket 用户名，只带用户名的个人主页链接认不出是哪个钱包。半截地址只在池和候选里找；完整的地址不管在不在池里都能打开钱包档案。":
    "Wallets can only be found by address: this site stores neither wallet names nor Polymarket usernames, so a profile link that carries only a username cannot be matched to a wallet. The start of an address is searched only in the pool and among candidates; a full address opens the wallet dossier whether or not the wallet is in the pool.",
  "面板里的现价和 24 小时成交额来自最近一轮行情快照（每 5 分钟一轮），不是实时盘口。搜索只读本站自己的表，只有查单个市场链接、按了回车的那一次才问 Polymarket。":
    "The price and 24-hour volume in the panel come from the latest round of the market snapshot (one round every 5 minutes), not from the live order book. Search reads only this site's own tables; Polymarket is asked only that one time you press Enter on a link to a single market.",

  // -------- 新板块 title(NAV 之外)
  钱包档案: "Wallet dossier",
  // 「系统状态」与 status 分片同键 —— 值必须一致(跨分片同键同值闸)。
  系统状态: "System Status",
  "订阅方 API": "Subscriber API",
  运营管理: "Operations",
  嵌入卡与站外出口: "Embed cards & outlets",

  // -------- 总览(首页仪表盘)
  "首页仪表盘——一屏看完 Polymarket 现在什么在动。":
    "The home dashboard: one screen for what is moving on Polymarket right now.",
  "没登录时最上面一屏是三样：一句话说这个网站做什么、过去 24 小时最大的一笔鲸鱼下注、一个去 Telegram 频道收提醒的按钮。登录以后只留那一笔下注，三步引导也只在登录以后出现。":
    "Before you sign in, the first screen has three things: one sentence on what this site does, the biggest whale bet of the past 24 hours, and a button to the Telegram channel for alerts. Once you are signed in only the bet stays, and the three-step guide appears only then.",
  "再往下一条六格指标：全站未平仓量和它 24 小时的变化、24 小时成交合计、大单成交、聪明钱 24 小时净变动、24 小时涨跌家数、未来 24 小时要截止或开赛的市场数。":
    "Below it, a strip of six figures: site-wide open interest and its 24-hour change, total 24-hour volume, large trades, the 24-hour net change in smart-money positions, how many markets are up and down over 24 hours, and how many markets end or start in the next 24 hours.",
  "除了涨跌家数，每格下面有一条近 24 小时的小走势：未平仓量每 10 分钟一个读数，24 小时成交合计是每个整点拍下的合计，大单成交和聪明钱净变动每个整点小时一根柱，未来 24 小时是往后每小时要截止或开赛的市场数。鼠标移上去、点一下或者用方向键看某一小时的读数。":
    "Under every figure except up/down there is a small 24-hour trend: open interest has a reading every 10 minutes, total 24-hour volume is the total captured at each clock hour, large trades and the smart-money net change have one bar per clock hour, and the next-24-hours figure counts the markets ending or starting in each hour ahead. Hover, tap or use the arrow keys to read one hour.",
  "指标条下面是全站走势：全站未平仓量（线）、成交（灰柱）和大单净买入（单笔 $2,000 以上的主动买入减主动卖出，绿柱是买得多、红柱是卖得多）上下三格，共用一条时间轴。可以看近 24 小时、近 7 天（一小时一段）和近 30 天（一天一段，按这台设备的时区分日子）。成交只算成交最大的 1,000 个市场，比 Polymarket 全站的小；浅色的柱是下限：那一段还没走完，或者有小时没读全。":
    "Below the strip is the site-wide trend: site-wide open interest (a line), volume (grey bars) and large-trade net buying (taker buys minus taker sells on fills of $2,000 or more; green bars mean more buying, red more selling) stacked in three panes on one time axis. It shows 24 hours or 7 days (one slot per hour) or 30 days (one slot per day, split by this device's time zone). Volume only counts the 1,000 markets with the most volume, so it is smaller than Polymarket's site-wide figure; pale bars are lower bounds: the slot isn't over yet, or some hours weren't fully read.",
  "异动榜：价格变得最多的 10 个市场（只排现价在 5¢ 到 95¢ 之间的，走到两头的多半已经有结果了；同一场比赛、同一个事件只列一个），时间窗跟着筛选条走（1 小时、4 小时、24 小时、7 日），另有 5 分钟和 30 分钟两档；同一栏可以切到放量榜，看 24 小时成交是 7 日日均几倍的市场。品类资金分布：每个品类的 24 小时成交、占比，和 24 小时前那个整点比变了多少。":
    "Movers: the 10 markets whose price changed most, counting only markets priced between 5¢ and 95¢ (those at either end have mostly been decided) and one per game or event. The window follows the filter bar (1 hour, 4 hours, 24 hours, 7 days), with two shorter ones of its own (5 and 30 minutes). The same panel switches to Volume surge, the markets whose 24-hour volume is several times their 7-day daily average. Money by category: each category's 24-hour volume, its share, and how much it changed against the clock hour 24 hours earlier.",
  "异动榜每行的涨跌下面有一根以 0 为轴的条（往右绿是涨、往左红是跌，榜上变得最多的那个最长），名字右边是近 24 小时的价格小走势（每个整点的收盘加现价，不管选哪个时间窗都是这 24 小时；「只看自选」时不画）。放量榜的倍数下面是一根灰条，满格是 7.0×。品类资金分布每行多一条近 7 天的 24 小时成交小走势。":
    "Each Movers row has a bar under its change, centred on 0 (green to the right is up, red to the left is down; the biggest move in the list is the longest), and a small 24-hour price trend right of the name (the close of each clock hour plus the current price, the same 24 hours whatever the window; not drawn with “Watchlist only”). Surge has a grey bar under each multiple, full at 7.0×. Money by category gains a small 7-day trend of each category's 24-hour volume.",
  "鲸鱼动作流：大单、聪明钱共识、池内钱包的持仓变动、组合单、拆单累计过档、大赢家并成一条时间线，可以按种类筛；往回看多久、金额多少起跟着筛选条走。":
    "Whale feed: large trades, smart-money consensus, position changes by pool wallets, combos, accumulation tiers crossed and big winners merged into one timeline, filterable by type. How far back it looks and the minimum amount follow the filter bar.",
  "市场热力图（面积是 24 小时成交，颜色是筛选条上那个时间窗里的价格变化）、未来 24 小时要截止的市场和要开赛的比赛、结算进度，最下面是全市场总表按 24 小时成交排的头 50 行。":
    "A market heat map (area is 24-hour volume, color is the price change over the window on the filter bar), the markets ending and games starting in the next 24 hours, settlement progress and, at the bottom, the first 50 rows of All markets by 24-hour volume.",
  "顶栏下面的筛选条有四样：品类、时间窗（1 小时 / 4 小时 / 24 小时 / 7 日）、最小金额（$2,000 / $10,000 / $50,000 起）、只看自选。榜单、热力图、日历、动作流和总表预览跟着它走；指标条、全站走势和品类资金分布说的是全站，不跟着变。筛选写在地址里，也记在这台设备上，换到全市场总表还是它。":
    "The filter bar under the top bar has four controls: category, window (1 hour / 4 hours / 24 hours / 7 days), minimum size ($2,000 / $10,000 / $50,000 or more) and “Watchlist only”. The lists, heat map, calendar, whale feed and table preview follow it; the figures strip, the site-wide trend and Money by category describe the whole site and do not change. The filters are written into the address and remembered on this device, so All markets opens with the same ones.",
  "异动榜标题条上切异动和放量，下面一行切 5 分钟、30 分钟或筛选条上的时间窗；点市场名开它的市场卡。点品类的名字，这一页就只看这个品类（和在筛选条里选是一回事，再点一次取消）；热力图点一块开那个市场的市场卡。":
    "The Movers title bar switches between Movers and Surge, and the row below switches between 5 minutes, 30 minutes and the window on the filter bar. Click a market name to open its market card. Click a category name and this page shows only that category (the same as picking it on the filter bar; click again to undo). A block in the heat map opens that market's card.",
  "动作流每条前面的蓝色标签点进那一类的完整页面（实时告警、共识 / 分歧、聪明钱持仓、组合单雷达、拆单累计、聪明钱发现）；可以开提示音，有新动作时响一声。":
    "The blue tag in front of each feed item opens the full page for that type (Live Alerts, Consensus / Disagreement, Smart-money holdings, Combo radar, Accumulation, Discovery). You can turn on a sound that plays when a new action arrives.",
  "每块标题旁边的「口径」点开是这一块的算法和限制。页面每 60 秒自己刷新，动作流每 30 秒一次。手机上只留指标条、全站走势、异动榜、动作流和总表。":
    'The "Definitions" chip beside each panel title opens how that panel is calculated and what its limits are. The page refreshes itself every 60 seconds and the feed every 30. On a phone only the figures strip, the site-wide trend, Movers, the feed and the table are shown.',
  "画着图的面板，标题条最右边有几个小按钮：下载 PNG（图底下带 WhaleWatch 署名、网址和导出时刻，方便转发）、全屏（再点一下或按 Esc 退出），有嵌入卡的图（全站未平仓量）还有复制嵌入代码。全站的图都一样。":
    "Panels with a chart have a few small buttons at the far right of their title bar: download PNG (with a WhaleWatch credit, the address and the export time under the chart, ready to share), full screen (click again or press Esc to leave), and for charts with an embed card (open interest, site-wide) copy embed code. Every chart on the site works the same way.",
  "原来的首页（大单扫描器）搬到了「大单流」：带着筛选参数的老链接会自动转过去，打开的还是同一张表。":
    "The former home page (the large-trade scanner) moved to Large trades: old links that carry filter parameters are forwarded automatically and open the same table.",
  "最大的一笔下注：一笔是一张合单（同一钱包、同一结果的连续买入），只在合计 $10,000 以上、均价 5¢ 到 95¢ 之间的买入里挑，不算做市商，也不算同一个市场里另一边买了一半以上、或者已经卖掉一半以上的。盈亏是股数 × 现价减成本，按还拿着算，不含手续费；现价来自行情快照（超过 1 小时的不用），结算了就按结算价，两样都没有写「—」。":
    "Biggest bet: a bet is one order (consecutive buys of the same outcome by the same wallet), chosen only among buys of $10,000 or more in total at an average price between 5¢ and 95¢. Market makers are left out, and so is any wallet that bought at least half as much of the other side of the same market or has already sold half or more. The gain or loss is shares × current price minus cost, as if still held, before fees. The current price comes from the market snapshot (not used when older than 1 hour); a settled market uses the settlement price; with neither, it shows “—”.",
  "口径：全站未平仓量是 Polymarket 给的全站读数；别的合计只算最近一轮行情快照里成交最大的 1,000 个市场，当天已经收盘的市场不在里面，所以比 Polymarket 全站的数小。":
    "Basis: site-wide open interest is Polymarket's own site-wide reading. The other totals cover only the 1,000 largest markets by volume in the latest snapshot round, and markets that already closed today are not included, so they are smaller than Polymarket's site-wide figures.",
  "涨跌写的是价格差：+4.2¢ 是概率涨了 4.2 个百分点。5 分钟和 30 分钟的涨跌是本站两轮快照的价格相减，那一轮没拍到就没有数；1 小时和 24 小时是 Polymarket 给的数。":
    "Change is a price difference: +4.2¢ means the probability rose 4.2 points. The 5-minute and 30-minute changes are the price difference between two of this site's snapshot rounds, so there is no figure when that round was not captured. The 1-hour and 24-hour changes are Polymarket's own figures.",
  "「无大单」只说明那段时间本站没有读到这个市场单笔 $2,000 以上的主动成交，只在 1 小时和 24 小时两个时间窗标；没有标不等于有大单。价格动了而没有大单，不是任何方向的信号。":
    '"No large trades" only says this site read no taker fill of $2,000 or more in the market over that period, and it is shown for the 1-hour and 24-hour windows only. A missing tag does not mean there were large trades. A price that moved without large trades is not a signal in either direction.',
  "「—」是没有读数，不是 0：本站的记录还不满一天时没有「较 24 小时前」；最近一轮快照没读完时品类不和 24 小时前比。":
    '"—" means no reading, not 0: there is no "vs 24h ago" while this site\'s record is less than a day old, and categories are not compared with 24 hours ago when the latest snapshot round did not finish.',
  "小走势只看形状：线的纵轴不从 0 起，按这 24 小时里的最低和最高撑满，数写在格子上。没读全的小时（包括还没走完的这一小时）柱子画浅，是下限；没有读数的地方空着、线断开，不是 0。聪明钱的柱子是那一小时记下的 $1,000 以上变动加减相抵，加起来就是格子上的净变动。":
    "The small trends show shape only: a line's scale does not start at 0 but spans the lowest to the highest reading of those 24 hours, and the figure itself is written on the card. Hours that were not read in full (including the hour still running) have lighter bars and are lower bounds; where there is no reading the space is empty and the line breaks, which is not 0. A smart-money bar is that hour's recorded moves of $1,000 or more, additions minus cuts, and the bars add up to the net change on the card.",
  "全部是研究读数，不是信号：这一页不发告警、不进战绩，也不改任何钱包的评分。动作流只是把别的页面已经有的记录按时间排在一起。":
    "Everything here is a research reading, not a signal: this page sends no alerts, is not part of any record and changes no wallet's score. The feed only puts records that other pages already hold into time order.",

  // -------- 大单流(2026-11-10 之前是首页,叫 24h 扫描)
  "这一页 2026-11-10 之前是首页。带着筛选参数的老链接（比如 /?minUsd=50000&hours=6）会自动转到 /trades，参数原样带上，打开的还是同一张表。":
    "This page was the home page until 2026-11-10. Old links that carry filter parameters (for example /?minUsd=50000&hours=6) are forwarded to /trades with the parameters unchanged and open the same table.",
  "全市场大额成交的过去 24 小时切片——一切监控的原始面。":
    "The past-24h slice of large trades across the whole market — the raw surface everything else monitors.",
  "实时拉取全市场 ≥ 阈值的成交流，每行带市场标题、结果方向、赔率、金额，以及钱包徽章：🏆 聪明钱、🆕 新地址、🤖 高频做市。":
    "Live feed of market-wide trades above the threshold; each row carries the market title, outcome side, odds, size, and wallet badges: 🏆 smart money, 🆕 fresh address, 🤖 HF market maker.",
  "战绩列惰性加载每个钱包的已结算胜率与净盈亏（官方口径），来自 /closed-positions 与 user-pnl 的缓存富集。":
    "The record column lazily loads each wallet's settled win rate and net P/L (official basis), enriched from cached /closed-positions and user-pnl data.",
  "筛选六轴：金额下限、买/卖方向、时间窗、价格（赔率）区间、地址年龄、事件赛道（体育细拆到联盟）。":
    "Six filter axes: minimum size, buy/sell side, time window, price (odds) band, address age, and event category (sports drilled to league level).",
  "组合筛选器缩小目标——经典组合「价格 0.50-0.90 + 地址年龄 ≤7 天」专抓为一笔交易新开的钱包（最强内幕形态之一）。":
    'Combine filters to narrow in — the classic "price 0.50-0.90 + address age ≤7 days" combo hunts wallets opened for a single trade (one of the strongest insider shapes).',
  "点击钱包短地址进档案页，点击「市场信号卡」看该市场的全部信号聚合；筛选状态写进 URL，可直接分享复现。":
    'Click a short address for the wallet dossier, or "market signal card" for everything on that market; filter state lives in the URL and shared links reproduce the view.',
  "「金额大 = 聪明钱」已被本站 edge 体检证伪——大额是关注的起点，不是结论；结合徽章与战绩列再下判断。":
    '"Big size = smart money" has been falsified by this site\'s edge audit — a large trade is where attention starts, not a conclusion; judge with the badges and record column.',
  "战绩列「—」不是零：它是「判不了」（战绩被截断或高频做市商），与「测过了是零」严格分家。":
    'A "—" in the record column is not zero: it means "unjudgeable" (truncated record or HF market maker), strictly distinct from "measured and got zero".',
  "单笔视角天然漏掉拆单建仓（实测漏约六成 ≥$10k 的累计买家）——要看全貌需配合拆单累计榜。":
    "The single-fill view inherently misses split-order accumulation (measured: ~60% of ≥$10k cumulative buyers slip through) — pair it with the accumulation board for the full picture.",
  "表格上方的大单气泡带把这一批成交画成泡泡：横轴是成交时间，纵轴是单笔金额（对数），泡泡面积和金额成正比（刻度固定，$1M 一笔画最大），绿色买入、红色卖出。它跟着表的全部筛选走，不另外请求；鼠标停在泡泡上看市场、结果、价格和钱包，点一下（手机上点两下）在新标签页打开市场卡。":
    "The large-trade bubble band above the table draws the same batch of fills as bubbles: fill time across, fill size up (log scale), bubble area proportional to size on a fixed scale (a $1M fill is drawn largest), green for buys and red for sells. It follows every filter of the table and makes no request of its own; hover a bubble for the market, outcome, price and wallet, and click it (tap twice on a phone) to open the market card in a new tab.",
  "气泡带太密时只画金额最大的 600 笔（手机上 150 笔），其余的只在表里，纵轴的底跟着画出来的最小一笔往上走；回看深度用满时，没读全的那一段铺成灰色，那里的泡泡比实际少。":
    "When the band is too dense it draws only the 600 largest fills (150 on a phone); the rest are only in the table, and the bottom of the vertical axis rises to the smallest fill drawn. When the lookback depth is used up, the stretch that wasn't fully read is shaded grey and has fewer bubbles than it should.",
  "体育和电竞的成交多一个灰色标签：成交在开赛之前写「赛前 2.5 小时」，之后写「赛中 40 分钟」；鼠标停在上面看开赛时刻（本地时间）。":
    'Sports and esports fills get a grey tag: "Pre-game 2.5 h" when the fill came before kick-off, "In-play 40 min" after it; hover it for the kick-off time (local time).',
  "「赛中」只是开赛之后：上游只给开赛时刻、不给终场时刻，打完了还没结算的成交也算赛中，所以标签一律写开赛多久。开赛时刻只认市场自己的那一个：冠军盘这类长期盘、本站还没存过资料的市场不标。":
    '"In-play" only means after kick-off: upstream gives a kick-off time but no final whistle, so a fill after the game and before settlement still counts as in-play, which is why the tag always says how long since kick-off. Only the market\'s own kick-off time counts: long-running markets such as championship winners, and markets this site has no data on yet, get no tag.',

  // -------- 拆单累计
  "抓「每一笔都低于告警线」的隐蔽建仓——单笔监控的盲区补全。":
    "Catches stealth accumulation where every order stays under the alert line — the blind-spot complement to single-fill monitoring.",
  "把同一钱包在同一（市场 · 结果）上的多笔小单聚合成净买入仓位，按净额排序，附规模加权均价与地址年龄。":
    "Aggregates one wallet's many small orders on one (market · outcome) into a net buy-in position, sorted by net size, with size-weighted average odds and address age.",
  "每行可展开，看到堆出这个仓位的全部底单（时间、单笔金额、价格）。":
    "Every row expands to show the underlying orders that built the position (time, per-order size, price).",
  "引擎每 5 分钟也看一遍近 6 小时、单笔 ≥$2k 的成交：同一钱包在同一市场同一结果上至少 3 笔买入、每笔都不到 $10k，留存成本过了 $25k / $50k / $100k / $250k 其中一档，就记一条，列在页底「引擎推过的过档」。":
    'Every 5 minutes the engine also scans the last 6 hours of fills of $2k or more: when one wallet has at least 3 buys on the same market and outcome, each under $10k, and its retained cost crosses one of the $25k / $50k / $100k / $250k tiers, it records one row, listed in "Tier crossings the engine recorded" at the bottom of the page.',
  "精度 floor 可调（$500 / $1k / $2k）：越低越灵敏也越吵；默认 $2k 适合日常巡视。":
    "The precision floor is adjustable ($500 / $1k / $2k): lower is more sensitive but noisier; the $2k default suits daily patrol.",
  "看到可疑聚合后点进钱包档案页核战绩，再用市场信号卡看同市场还有谁在动。":
    "On a suspicious aggregate, open the wallet dossier to check the record, then the market signal card to see who else is moving in that market.",
  "想被推送：点页头的「订阅通知」建一条个人规则（订「拆单累计」），或由运营者在 /manage 给 Telegram 目标打开「🧩 拆单累计」（默认关）；同一钱包、市场、结果 24 小时内只在升档时再推。":
    'To get pushes, click "Subscribe" in the page header to start a personal rule for split-buy accumulation, or have the operator turn on "🧩 Split-buy accumulation" for a Telegram target in /manage (off by default). The same wallet, market and outcome is pushed again within 24 hours only when it moves up a tier.',
  "口径是 NET 净买入（买减卖），同钱包对倒不会虚增仓位。":
    "The basis is NET buy-in (buys minus sells) — self-matching by the same wallet cannot inflate a position.",
  "运营者打开「建仓层并进拆单累计」以后，跨小时、跨天的建仓（同一钱包同一结果的合单前后相隔不超过 48 小时串成一次，至少 2 张、单笔都不到 $10k）过档也记一条，表里标「跨天建仓」，买入笔数那一格是合单张数。":
    "Once the operator turns on the build-layer switch, builds that span hours or days (one wallet's orders on one outcome no more than 48 hours apart, at least two, no single fill reaching $10k) are recorded when they cross a tier too, tagged Multi-day build, with the number of orders in the buy-count column.",
  "拆单是行为形态不是罪名——做市商与量化钱包也会小单执行；结合 🏆/🆕 徽章与战绩再定性。":
    "Splitting is a behaviour shape, not an accusation — market makers and quant wallets also execute small; qualify it with the 🏆/🆕 badges and the record.",
  "推送和页底那张卡是研究读数，不是信号：不进战绩，攒满 30 天前向记录再决定进不进 /record。上面的榜按你的筛选现算，那张卡是引擎当时记下的，两边数字对不上是常态。":
    "The pushes and the card at the bottom are a research reading, not a signal: they stay out of the track record, and whether they go into /record is decided after 30 days of forward records. The board above is computed live from your filters, while the card is what the engine recorded at the time, so the two often disagree.",

  // -------- 市场卡
  "单个市场的信号聚合页——这个盘上都发生过什么。":
    "The per-market signal aggregation page — everything that has happened on this market.",
  "汇总该市场的共识/分歧状态、聪明钱敞口、拆单累计、新钱包动向与历史告警战绩。":
    "Aggregates the market's consensus/disagreement state, smart-money exposure, split-buy accumulation, fresh-wallet activity and historical alert record.",
  "复盘时光机：已结算市场可点击加载完整时间线——价格曲线 × 本站告警时点 × 结算结果。":
    "Replay time machine: for settled markets, click to load the full timeline — price curve × this site's alert moments × settlement.",
  "复盘时光机：点一下加载价格曲线——默认近 7 天、1 分钟一个点，叠上本站告警和这段时间该市场的全部大额成交（空心圈），可放大到 24 小时、6 小时；切到「全程」看更早的告警和结算。":
    "Replay time machine: one click loads the price curve — by default the last 7 days at one point a minute, with this site's alerts and every large fill on the market in that time (rings) overlaid; zoom to 24h or 6h, or switch to All for earlier alerts and settlement.",
  "持仓透视：点一下拉官方持仓快照——每边前 100 名持有人的建仓均价、市值与浮动盈亏，标出聪明钱池成员和两边都持的钱包，附前 10 名占未平仓量；上面一张成本分布图把两边的份额按建仓均价分格画出来、标出现价，写出水下（均价高于现价）的占比，选一格看价格到那里时水下会多出（少掉）多少。":
    "Holders: one click loads the official holdings snapshot — the top 100 holders per side with avg entry, value and unrealized P/L, smart-pool members and wallets on both sides marked, plus the top-10 share of open interest; above it a cost distribution buckets each side's shares by avg entry, marks the current price and gives the share underwater (avg entry above the price), and picking a bucket shows how much more (or less) would be underwater if the price got there.",
  "结算进度：已过结束时间、或已有 UMA 动静的市场，页头可点一下查结算走到哪一步——提议了哪边、预计几点结算、有没有被质疑；只展示，不改本站的结算判定。":
    "Resolution: for a market past its end date or with UMA activity, one click in the header shows how far resolution has got — which side was proposed, when it is expected to settle, and whether it was challenged. Display only: it does not change how this site settles anything.",
  "结算说明：Polymarket 在市场开盘以后贴过「这个市场按什么结算」的说明，页头下面就有一块黄框，最新的一条整段显示、更早的折起来；引擎每 10 分钟读一次，原文以 Polymarket 市场页为准。个人规则里勾「结算说明」，本站关注的市场一贴新说明就推。":
    "Resolution clarifications: when Polymarket has posted a note on how a market settles after trading started, a yellow box sits under the header with the newest note in full and earlier ones folded; the engine reads them every 10 minutes, and Polymarket's market page has the authoritative text. Tick 「结算说明」 in a personal rule to be pushed each new note on a market this site follows.",
  "12 月起上线的新版（V2）市场走 UMA 结算时，Polymarket 的总状态要等 UMA 结清才变，本站改看 UMA 这一轮自己的进度：挑战期写着到几点截止（过了没人质疑就结清），被质疑过的写第几轮、提议和质疑各几次；日历「正在结算」那一栏也写挑战期截止。":
    "For the new (V2) markets launched from December that resolve through UMA, Polymarket's overall status only changes once UMA has settled, so this site reads UMA's own current round instead: during the challenge window it shows when the window ends (if nobody disputes by then, it settles), and after a dispute it shows the round and how many proposals and disputes there have been. The calendar's 「正在结算」 table shows the window's end too.",
  "复盘叠层：价格图下面三条窄带和它共用一条时间轴、各自一根纵轴——分歧轨迹（两边都有聪明钱净买 ≥ $5k 时，聪明钱押在曲线那一边的占比，每 5 分钟一行）、聪明钱持仓（每天一个读数，两边各一条线）、未平仓量（每天一读）；悬停、点按或用方向键，几条线对齐到同一时刻显示读数，下面有逐日表。全读本站自己攒的数据，不多打上游。":
    "Replay overlay: three strips under the price chart share its time axis, each with its own vertical scale — the split track (when smart money net-buys ≥ $5k on both sides, the share of it on the curve side, one row every 5 minutes), smart-money holdings (one reading a day, a line for each side) and open interest (read once a day). Hover, tap or use the arrow keys and the lines line up on the same moment with their readings; a daily table sits below. Everything comes from data this site collects itself, with no extra upstream calls.",
  "组合单：打开市场卡就有——组合单雷达近 90 天收录的组合单里，有一条腿押在这个市场上的，每个一行：这条腿押的结果、其余几条腿、买全中和买反过来两边的金额与钱包数、组合单的结果；上面汇总押各个结果的组合单各有几个。":
    "Combos: there as soon as the card opens — among the combos the combo radar collected in the last 90 days, each one with a leg on this market gets a row: the outcome this leg backs, the other legs, the amount and wallets on the all-win and not-all-win sides, and the combo's result; the summary above counts the combos backing each outcome.",
  "成交额历史：打开市场卡就有——本站每天 UTC 0 点后把前一天单笔 ≥$2k 的成交按市场汇总一次，这里是这个市场一天一根柱，从它第一次有这样的成交那天画起，按单笔金额从下往上分 ≥$50k（鲸鱼）、$10k–50k、$2k–10k 三档；上面写这一段的合计、有成交的天数、≥$50k 占比，以及最近一天是前 7 天日均的几倍。":
    "Volume history: there as soon as the card opens — just after 00:00 UTC each day this site rolls up the previous day's fills of $2k or more by market; here that is one bar a day for this market, from the first day it had such a fill, split by fill size from the bottom up into $50k or more (whales), $10k–50k and $2k–10k. Above it: the range's total, the days with fills, the $50k+ share, and the latest day as a multiple of the prior 7-day average.",
  "未平仓量走势：打开市场卡就有——引擎每天 UTC 0 点后读一次未平仓量，近 7 / 14 / 30 天一条线，下面同一条日子轴上画那天的价格变动，表里是每天的增减和成交；汇总写首尾差、涨跌平各几天、连涨连跌几天、最大一天占多少。":
    "Open interest trend: there as soon as the card opens — the engine reads open interest once a day just after 00:00 UTC; the last 7, 14 or 30 days as a line, that day's price move drawn below on the same day axis, and a table of each day's change and volume. The summary gives the change from the first reading to the last, up, down and flat days, the streak, and the biggest day's share.",
  "从任意表格行的「市场信号卡」链接进入，或在顶栏的搜索里粘贴市场链接、输入市场的名字（/market 索引页的搜索框也收链接、slug 和 conditionId）；URL 可直接分享。":
    'Enter from any table row\'s "market signal card" link, or paste a market link or type a market name into search in the top bar (the search box on the /market index also takes a link, a slug or a conditionId). URLs are directly shareable.',
  "复盘时点击「加载回放」——曲线按需拉取，不点不花预算。":
    'Click "load replay" to fetch the curve on demand — no click, no budget spent.',
  "复盘默认是 K 线，打开就画；切到「价格曲线」再点「拉一次价格曲线」——那条 1 分钟的曲线按需拉取，不点不花预算。":
    "Replay opens on candles, drawn as soon as the card loads; switch to “Price curve” and click “Fetch the price curve once” to pull the 1-minute curve on demand — no click, no budget spent.",
  "复盘 K 线：进过行情快照（成交最大的 1,000 个）的市场，打开市场卡就有——5 分钟、1 小时、1 天三种蜡烛，同一条时间轴上往下是每一根的成交、大单净流入（单笔 ≥ $2k / $10k / $50k 可选，买第一个结果、卖第二个算流入）、未平仓量（成交前 500 的市场每小时一读，别的市场每天一读）、分歧轨迹和聪明钱持仓，一条十字线贯穿；蜡烛上标着本站告警和拆单累计过档，UMA 结算进度变化是一条竖虚线。全读本站存的数据，不打上游。没进过快照的市场只有价格曲线。":
    "Replay candles: for markets that have been in the market snapshot (the 1,000 largest by volume) they are there as soon as the card opens — 5-minute, 1-hour or 1-day candles, and on the same time axis below them each candle's volume, large-trade net flow (fills of ≥ $2k / $10k / $50k, your pick; buying the first outcome or selling the second counts as flowing in), open interest (read hourly for the top 500 markets, daily for the rest), the split track and smart-money holdings, all under one crosshair; this site's alerts and accumulation tier crossings are marked on the candles, and a change in UMA settlement progress is a dashed vertical line. Everything comes from this site's own data, with no upstream request. Markets never in the snapshot only have the price curve.",
  "K 线的最高最低只在本站每 5 分钟一次的快照里取，两次快照之间的尖刺看不到；浅色的蜡烛和柱是下限（这一根还没走完，或快照不到一半），灰底那一段没有快照。日线按 UTC 0 点分日。":
    "A candle's high and low come only from this site's 5-minute snapshots, so a spike between two snapshots does not show; light candles and bars are lower bounds (the candle is still running or has fewer than half its snapshots), and a grey stretch has no snapshots. Daily candles split at 00:00 UTC.",
  "想在价格到某条线时收到通知：点页头的「价格提醒」，在「我的 → 监控规则」填上价格线再保存（要登录）；已结算的市场没有这个按钮。":
    'To be told when the price reaches a line: click "Price alert" in the page header, then enter the price line under "My account → Monitoring" and save (you need to sign in). Settled markets have no such button.',
  "持仓透视看存量（谁押着不放），留存敞口看近 24h 流量（谁刚买），两者对不上是常态；份额是单边毛持仓，标「两边都持」的钱包别读成方向仓。":
    "Holders show the stock (who keeps holding); retained exposure shows the last 24h of flow (who just bought) — the two often disagree. Shares are gross per side, so don't read a wallet marked as holding both sides as a directional bet.",
  "成本分布是交易所「清算热力图」在预测市场上的对应物，但没有杠杆，水下不会被强平：它只说明价格到哪里时，名单里多少人的仓位会由赚转亏。只画名单里有成本价的人（转入、拆分、负风险转换来的份额没有成本价），按不含手续费的均价和这份快照的现价比；名单外的人不在图里，水下占比是前 100 名里的，不是全市场的。已结算的市场不画。":
    "The cost distribution is the prediction-market counterpart of an exchange liquidation heatmap, but there is no leverage, so nobody underwater gets liquidated: it only shows at which prices how many listed positions turn from profit to loss. It plots only listed holders with a cost basis (shares received by transfer, split or neg-risk conversion have none), comparing the fee-exclusive avg entry with this snapshot's price; holders beyond the list are not in it, so the underwater share is the top 100's, not the whole market's. Settled markets get no chart.",
  "未平仓量走势看的是钱持续在进来，还是只进了一天：最大一天占了净增减的大半，就是那一天进来的。区间的终点是全站最近一次快照，市场近 3 天没有单笔 ≥$2k 的成交就不再读，最近几天会空着；价格是那天成交最多那边的第一笔、最后一笔大额成交，折到同一边，只作参考；负风险盘照画、不给读法。":
    "The open interest trend asks whether money kept coming in or came on one day: if the biggest day is most of the net change, it came that day. The range ends at the site's newest snapshot; a market with no fill of ≥$2k in 3 days is no longer read, so its latest days stay empty. Prices are the first and last large fills on the day's busiest side, folded onto one side, for reference only; neg-risk markets are drawn without a reading.",
  "成交额历史只算单笔 ≥$2k 的成交（更小的单子不在本站读的那个窗口里），不是这个市场的全部成交，也不是 Polymarket 页面上的成交量。那天的窗口没盖住全天（往回翻到了页数上限）的柱子画浅、是下限；引擎停过、那天没汇总的没有柱，提示框写不知道，不是 0。只展示，不进信号与战绩。":
    "Volume history counts only fills of $2k or more (smaller ones are outside the window this site reads), so it is neither all of this market's volume nor the volume on Polymarket's page. A day whose window did not cover the whole day (it reached the page limit) is drawn lighter and is a lower bound; a day with no roll-up (the engine was down) has no bar and its tooltip says unknown, not 0. Display only, not part of signals or the record.",
  "回放里的告警点是本站当时真实发出的信号（存证台账），不是事后标注——这正是复盘的意义。":
    "The alert points in a replay are signals this site actually published at the time (evidence ledger), not hindsight annotations — that is the whole point of a replay.",
  "复盘图只用于展示：曲线取自 Polymarket Data API（近 7 天 1 分钟一个点，全程越早越粗）。告警成绩（信号后 1h / 24h 市价）按目标时刻前后 30 分钟里最近的点算，2026-12-11 之前取自 CLOB 的价格历史，那天 Polymarket 下线了它，之后也取自 Data API；和图上的读数偶有几分钱出入不是错。空心圈是市场里所有人的大额成交，不是本站告警。":
    "The replay chart is for display only: the curve comes from Polymarket's Data API (one point a minute for the last 7 days, coarser further back over the whole life). Alert scores (the market price 1h / 24h after the signal) take the point nearest the target within 30 minutes either side; until 2026-12-11 they came from CLOB's price history, which Polymarket retired that day, and since then from the Data API too. A few cents' difference from the chart is not an error. Rings are everyone's large fills on the market, not this site's alerts.",
  "分歧轨迹取自跟单引擎为判「分歧解除」记的快照，只留 7 天，更早的只有告警时点；线断开是那段时间不在分歧里（有一边的聪明钱净买不到 $5k），不是缺数据。持仓那条只画 ≥ 2 个池内钱包持有的一边，缺一天的读数就断开。三条带各有各的纵轴，别拿它们和价格比高低。":
    "The split track comes from the snapshots the follow engine keeps to judge when a split has ended, and they are kept for 7 days; earlier than that only the alert moments are there. A break in the line means the market was not split at the time (one side's smart-money net buying was under $5k), not missing data. The holdings line only draws a side held by ≥ 2 pool wallets, and a missing day breaks it. Each strip has its own vertical scale, so do not compare their heights with the price.",
  "组合单那一段里，「买反过来」押的是不全中，和这个市场押哪边无关，所以按结果汇总只算买全中那边的；腿还没查到的组合单暂时不在里面。":
    "In the combos section, the not-all-win side bets that the legs do not all win, which says nothing about which way this market goes, so the per-outcome summary only counts all-win buys; combos whose legs have not been read yet are not in it.",

  // -------- 市场脉搏
  "每日市场聚合的异常日榜——从「谁在买」抬头看「市场怎么了」。":
    'Daily anomaly boards over market aggregates — lifting the gaze from "who is buying" to "what is the market doing".',
  "异常榜：量能/钱包数异动的市场日榜，小单 vs 鲸鱼的方向分歧榜。":
    "Anomaly board: daily rankings of volume/wallet-count outliers, plus the small-vs-whale directional divergence board.",
  "无鲸异动榜：价格移动 ≥10¢ 但窗口内没有对应大单——要么簿子薄，要么蚂蚁搬家。":
    "Ghost-move board: price moved ≥10¢ with no matching large fill in the window — either a thin book or ant-style accumulation.",
  "洗量榜：同钱包当日在同一市场配对买卖的量占比（双腿口径），占比 ≥20% 且量 ≥$10k 入榜。":
    "Wash board: the share of volume matched between buys and sells by the same wallet in the same market that day (both legs counted); a market ranks at ≥20% share and ≥$10k volume.",
  "品类确信指数：阵营对峙 + 对立度 + 价格动荡 + 量能异动四分量的每日加权求和（0.30/0.30/0.20/0.20），高 = 激辩，低 = 确信（VIX 语义）。":
    "Category conviction index: a daily weighted sum of four components — contest + opposition + price churn + volume surge (0.30/0.30/0.20/0.20); high = contention, low = conviction (VIX semantics).",
  "页头读数下面是确信指数的两块：左边是全站的半圆仪表（同一个公式把所有品类并成一桶，写它落在哪一档、较前一天和较 7 天前、四个分量）和近 90 天的走势；右边是成交最大的几个品类各一张小卡，近 30 天的走势，刻度都是 0–100，可以直接比。":
    "Under the header figures the conviction index has two panels: on the left a half-circle gauge for the whole site (the same formula with every category pooled into one, with its band, the change against the day before and 7 days earlier, and the four components) above its last 90 days; on the right a small card for each of the largest categories with its last 30 days, all on the same 0–100 scale so they compare directly.",
  "展示最近一个完整的 UTC 日，每天 UTC 收盘后重建；榜单行点入市场卡追根；确信指数按品类切换。":
    "Shows the latest complete UTC day, rebuilt after each UTC close; board rows link into the market card; the conviction index switches by category.",
  "洗量分是结构描述不是指控——高分说「这个盘的成交结构可疑」，不点名任何钱包作弊。":
    'The wash score describes structure, it does not accuse — a high score says "this market\'s fill structure looks suspicious", it names no cheater.',
  "老日期的空列是「当时没采这个维度」：不知道 ≠ 没有鲸；空值不进榜也不画图。":
    'Empty columns on old dates mean "this dimension wasn\'t collected then": not knowing ≠ no whale; nulls never rank and never chart.',
  "确信指数是现有数据的纯投影，不是预测器——它总结昨天，不预言明天。":
    "The conviction index is a pure projection of existing data, not a predictor — it summarises yesterday, it does not forecast tomorrow.",
  "未平仓量：引擎每天 UTC 0 点后给近 3 天有成交的市场各读一次未平仓量，相邻两天相减，再和当天的成交比，分成新钱进场、只是换手、资金撤出、两者都有；可以按「涨得最多」或「成交最大」排。":
    "Open interest: just after 00:00 UTC each day the engine reads open interest once for every market that traded in the last 3 days, subtracts consecutive days and compares the change with that day's volume, sorting markets into new money, changing hands, money out and mixed; rank by “Rose most” or “Most traded”.",
  "「近 7 天」列：截至那一天的近 7 天，未平仓量首尾差，灰字是连涨、连跌几天（不连着就写涨跌各几天）；和市场卡的未平仓量走势同一个口径。":
    "“Last 7 d” column: the open interest change over the 7 days up to that day, with the up or down streak in grey (or the up and down day counts when there is none) — the same basis as the market card's open interest trend.",
  "全站成交额历史：页头读数下面，每天单笔 ≥$2k 的成交一根柱（和这一页的榜用同一份每日汇总），按单笔金额分三档；5 / 15 分钟涨跌盘照算，提示框里单列一行；可以切近 30 天、近 90 天、全部（最长 400 天）。":
    "Site-wide volume history: under the headline readings, one bar a day of fills of $2k or more (the same daily roll-up the boards on this page read), split into three tiers by fill size; 5- and 15-minute up/down markets are included, with their own line in the tooltip; switch between 30 days, 90 days and All (up to 400 days).",
  "未平仓量涨了说的是钱留在了市场里，不是有人押了方向：做市商用抵押金拆出来的库存也算在里面。增减 ÷ 成交可以超过 100%（成交只算单笔 ≥$2k 的，新开的仓只按吃单那边的价格记一笔）；负风险盘的读数跟着价格动，不排。":
    "Rising open interest says money stayed in the market, not that anyone took a side: inventory that market makers split from collateral counts too. Change ÷ volume can exceed 100% (volume counts only fills ≥$2k, and a new position is booked once at the taker's price); neg-risk markets' readings move with price, so they aren't ranked.",
  "成交额历史只算单笔 ≥$2k 的成交，不是全站的全部成交；画浅的柱是那天的窗口没盖住全天，是下限；没有柱、提示框写不知道的那天是引擎停过、那天没汇总，不是 0。":
    "The volume history counts only fills of $2k or more, not all of the site's volume; a lighter bar means that day's window did not cover the whole day, so it is a lower bound; a day with no bar whose tooltip says unknown had no roll-up (the engine was down), not 0.",

  // -------- 组合单雷达
  "主扫描跳过的组合单（几条腿捆成一个仓，全中才赔），单独收下来看。":
    "The combos the main scanner skips (several legs bundled into one position that pays only if every leg wins), collected on their own.",
  "引擎每分钟读一次成交流，把单笔 ≥ $1,000 的组合单成交收进库，用成交的钱包查一次腿：每条腿押的是哪个市场的哪个结果、现在的价格和结算状态。":
    "Every minute the engine reads the trade feed, stores combo fills of $1,000 or more, and looks up the legs once through the trading wallet: which outcome of which market each leg picked, its current price and its settlement state.",
  "列表给出每笔的方向、成交价、投入、「赢了可得」（押中时的赔付）和输赢；近 24 小时的笔数、钱包数、投入和最大一笔在页头。":
    "The list gives each fill's side, price, stake, \"payout\" (what it pays if its side wins) and result; the last 24 hours' fills, wallets, stake and largest fill sit at the top.",
  "「最常被组合的市场」列出被至少两个组合单押到的市场，按组合单个数排，标出被押得最多的结果。":
    '"Markets combined most often" lists markets picked by at least two combos, ranks them by combo count and marks the outcome picked most often.',
  "页底的「结算战绩」拿已经结算的组合单对一遍：按腿数、同场 / 跨场分组，比实际全中率、平均成交价和腿价乘积。一个组合单要等最晚那条腿结束 2 天后才进统计，赢的输的一样等。":
    'The "Settled record" at the bottom checks settled combos: grouped by leg count and by same game or different games, it compares the actual all-win rate with the average fill price and the leg product. A combo is counted only 2 days after its last leg ends, whether it won or lost.',
  "按最小金额（≥$1k / $5k / $10k）、输赢（进行中 / 已结算）筛，或按市场、结果、钱包地址搜索；行展开看每条腿和链上交易。":
    "Filter by minimum size (≥$1k / $5k / $10k) and result (open / settled), or search by market, outcome or wallet address; expand a row for every leg and the on-chain transaction.",
  "腿有真市场 id 的点进本站市场卡；已结算组合单的大赢家在聪明钱发现的「大赢家」视图里。":
    'A leg with a real market id links to this site\'s market card; the biggest winners among settled combos are in the "Big winners" view on Discovery.',
  "只展示，不是信号：组合单不推送、不进告警和战绩，也不进任何钱包的评分。":
    "Display only, not a signal: combos are not pushed, never enter alerts or records, and never count toward any wallet's score.",
  "「腿价乘积」是查腿那一刻各腿价格相乘，只在各腿互不相关时才是全中概率；同场比赛的腿往往相关，所以成交价比它高出的「溢价」混着相关性和报价方的利润，不能单读成其中一个。":
    '"Leg product" multiplies the leg prices at the moment the legs were read, and it is the chance of every leg winning only if the legs are independent. Legs from the same game are often correlated, so the "premium" of the fill price over it mixes correlation with the quoting side\'s margin and cannot be read as either alone.',
  "「结算战绩」的区间按定输赢的天数算（同一天定输赢的组合单常押着同一批比赛），不到 30 天只标样本不足；不计手续费，只展示，不进信号和战绩。":
    'The "Settled record" bases its ranges on the number of days the combos were decided on (combos decided on the same day often bet on the same games) and reads small sample under 30 days; fees are not included, and it is display only, never entering signals or records.',
  "腿只能按钱包查：钱包已经卖掉的仓分不清买的是哪一边，这种成交不判输赢，不算进「进行中」「已结算」。":
    'Legs can only be looked up per wallet: when the wallet has already sold, there is no telling which side it bought, so such a fill gets no result and is left out of "Open" and "Settled".',

  // -------- 市场校准
  "Polymarket 价格本身准不准——按赔率带对比隐含概率与实际发生率。":
    "Is the Polymarket price itself calibrated — implied probability vs realised frequency, by odds band.",
  "把本站观察时点的市场价格当预测，与最终结算对比，按赔率带汇总隐含均值、实际发生率与聚簇 95% 区间。":
    "Treats the market price at this site's observation moments as a forecast, compares it with final settlement, and aggregates per odds band: implied mean, realised rate, clustered 95% interval.",
  "总体与分品类两个视角，样本随结算回填每日增长。":
    "Overall and per-category views; the sample grows daily as settlements backfill.",
  "读「偏差」列：正 = 该价位历史上被低估（便宜），负 = 被高估；切品类看结构差异。":
    'Read the "gap" column: positive = historically underpriced (cheap) at that level, negative = overpriced; switch categories for structural differences.',
  "这不是本站信号的战绩页——它回答的是市场价格本身的校准度，与我们的告警准不准无关。":
    "This is not this site's signal record — it answers how calibrated the market price itself is, independent of whether our alerts are any good.",
  "选择偏差声明：样本 = 告警触发时点的价格观察（大额/聪明钱活动时刻，非随机抽样），结论只主张到这个样本。":
    "Selection-bias statement: the sample is price observations at alert moments (times of large/smart-money activity, not random sampling); conclusions claim only this sample.",
  "只有隐含均值落在聚簇 95% 区间之外，偏差才谈得上统计显著；区间按市场数聚簇，同市场多条观察是同一事件的复制品。":
    "A gap is only statistically meaningful when the implied mean falls outside the clustered 95% interval; intervals cluster by market count — observations in one market are replicas of a single event.",

  // -------- 共识 / 分歧
  "白名单钱包的集体行为：同向 = 共识，对立 = 分歧，撤出 = 离场。":
    "Collective behaviour of whitelist wallets: same side = consensus, opposite sides = disagreement, selling out = exits.",
  "共识：时间窗内 ≥2 个互不相同的白名单钱包各自净买入 ≥$5k 同一结果——几个高胜率钱包独立得出同一结论。":
    "Consensus: within the window, ≥2 distinct whitelist wallets each net-buy ≥$5k of the same outcome — several high-win-rate wallets independently reaching one conclusion.",
  "分歧：同一市场两侧都有白名单仓位时按质量（评分×金额）加权称天平——与共识互斥，分歧市场绝不冒充共识。":
    "Disagreement: when both sides of a market hold whitelist positions, a quality-weighted (score × size) balance is struck — mutually exclusive with consensus; a contested market never masquerades as consensus.",
  "离场：池内钱包的卖侧镜像聚合（净卖出份额 × 均卖价），「白名单正在集体撤出」可能比进场更有信息量。":
    'Exits: the sell-side mirror aggregation for pool wallets (net shares sold × average sell price) — "the whitelist is collectively leaving" can carry more information than entries.',
  "每组附现价与跟单空间（现价 − 共识均价的 ¢ 差）：|差| ≤5¢ 记「仍可跟」，正向超出记「已跑」，负向超出记「已反向」。":
    'Each group carries the current price and follow room (current price − consensus average, in ¢): |gap| ≤5¢ reads "followable", above that on the upside "gone", below it on the downside "reversed".',
  "每组还附「还拿着」：这几个钱包按每小时的持仓快照还拿着几个——只数买入之后拍到的，还没拍到、读不全的另列，不当成走了。":
    "Each group also shows Still holding: how many of its wallets still hold the side in the hourly holdings snapshot — counting only reads taken after their buy; wallets not snapshotted yet or not readable in full are listed apart, not counted as exits.",
  "三个 tab 切换共识/分歧/离场；行展开看每个成员的建仓明细。":
    "Three tabs switch consensus / disagreement / exits; rows expand into each member's entry detail.",
  "Telegram 推送只在共识形成与升级（又一个钱包加入）时发，不重复轰炸。":
    "Telegram pushes fire only on consensus formation and upgrades (another wallet joining) — no repeat bombardment.",
  "分歧市场里的「共识」是假共识，检测层已剔除——看到共识组即代表该市场当时没有权重可比的反向白名单仓位。":
    '"Consensus" inside a contested market is fake consensus and the detector drops it — a consensus group you see means no comparably-weighted opposing whitelist position existed at the time.',
  "高频做市商不投票：他们的成交是库存调平不是方向观点（口径红线）。":
    "HF market makers don't vote: their fills are inventory rebalancing, not directional opinion (a basis red line).",
  "共识形成价 ≠ 你的进场价：跟单空间列就是这段距离——「已反向」不是折扣，是共识论点可能已被推翻，进场即接飞刀。":
    'Formation price ≠ your entry price: the follow-room column is exactly that distance — "reversed" is not a discount, it means the consensus thesis may already be broken and entering is catching the knife.',
  "「还拿着」比窗口里的净买入多看一层：低于取数门槛的小额卖出、合并赎回、转走，成交流里看不到，快照里看得到。它通常晚不到 1 小时；展开后的「当前持仓」是现查的，两者不一样时以现查的为准。":
    "Still holding sees one layer past the window's net buy: small sells under the fetch floor, merges and transfers never show in the trade feed, but do in the snapshot. It is usually under an hour behind; the expanded row's Current position is fetched live and wins when the two differ.",

  // -------- 聪明钱持仓
  "白名单钱包现在押着什么：从持仓出发，最近没动过的仓也看得到。":
    "What whitelist wallets are holding right now: built from positions, so stakes that have not moved lately show up too.",
  "引擎每小时把白名单钱包（做市机器人除外）的未平仓位拍一次快照，按市场汇总两边的人数、市值、建仓均价对比现价、浮盈亏和持有时长。":
    "Every hour the engine snapshots the open positions of whitelist wallets (market-making bots excluded) and sums both sides of each market: wallets, value, average entry against the current price, unrealized P&L and holding time.",
  "一个钱包在一个市场只算一个人头：成本和现值都不到 $1,000 的小仓不算；两边都有仓时，大的一边不到小的一边 2 倍算对冲，两边都不算，展开行里单列。":
    "A wallet counts once per market: a position under $1,000 in both cost and value does not count; a wallet holding both sides whose larger side is under 2× the smaller one is a hedge, counts on neither side and is listed separately in the expanded row.",
  "排序先看人数、再看金额；金额每个钱包最多计 $100k，一个大户撑不起一个市场。":
    "Ranking goes by wallet count first, then value; value counts at most $100k per wallet, so one whale cannot carry a market.",
  "聪明钱仓位地图（「按市场」视图最上面）：同一张快照画成方块树图，一块是一个市场的一边，面积是聪明钱在这一边的市值，颜色是浮盈亏 %（绿赚红亏，到 ±50% 封顶），按品类分组；也可以切到按钱包，一组是一个钱包，一块是它的一个仓。":
    "Smart-money position map (at the top of the By market view): the same snapshot drawn as a treemap, one tile per side of a market, its area the smart money's value on that side and its color the unrealized P&L % (green gains, red losses, capped at ±50%), grouped by category; switch to by wallet for one group per wallet and one tile per position.",
  "「刚建仓」筛这一边钱包都是 7 天内首次建仓的市场，「拿了很久」筛都已拿了 30 天以上的；最少钱包可选 ≥1 / ≥2 / ≥3 个，也可以按市场名搜索。":
    '"Just entered" keeps markets where every wallet on a side first bought within 7 days; "Held for long" keeps those where every wallet has held for 30 days or more. Minimum wallets can be ≥1 / ≥2 / ≥3, and markets can be searched by name.',
  "行展开看每个钱包的市值、均价、浮盈亏、首次建仓和最近动作；点地址进钱包档案。":
    "Expand a row for each wallet's value, average entry, unrealized P&L, first entry and latest activity; click an address for the wallet dossier.",
  "仓位地图右上角切「按品类」或「按钱包」；鼠标停在一块上看全名、市值和浮盈亏，点一块在新标签页打开市场卡，按钱包时点组的标题打开钱包档案。地图画整张快照，不跟持有时长、最少钱包、结算进度和搜索走。":
    "Switch the position map between “By category” and “By wallet” at its top right; hover a tile for the full name, value and unrealized P&L, click it to open the market card in a new tab, and by wallet click a group's heading to open the wallet dossier. The map draws the whole snapshot and does not follow the holding time, minimum wallets, settlement or search.",
  "「按仓位」视图不加起来：每个钱包在每个市场每一边的仓一行（钱包、市场、方向、市值、均价、现价、浮盈亏、持有时长），默认市值大的在前，每一列都能排序。金额下限可选 ≥$1k / ≥$10k / ≥$50k / ≥$100k（成本和现值取大的），也能按持有时长、品类、自选和搜索词筛；两边都有仓的写着另一边多少，差不到 2 倍的标「对冲」。":
    "The By position view does not add anything up: each wallet's position on each side of each market is a row (wallet, market, side, value, average price, current price, unrealized P&L, holding time), largest value first, and every column sorts. The amount floor can be ≥$1k / ≥$10k / ≥$50k / ≥$100k (the larger of cost and value), and rows filter by holding time, category, watchlist and search; a wallet holding both sides shows how much is on the other side, and one within 2× is marked Hedge.",
  "「低价埋伏」视图：池内钱包建仓均价不超过 5¢ 的仓（押冷门、押小概率），引擎每 3 小时按均价从低到高把每个钱包单独问一遍，不受快照每个钱包只取 200 个最大仓的限制。下限按成本算（≥$500 / ≥$2k / ≥$10k），默认押得多的在前；「押中能拿」是股数合计（一股 $1）。表的样子和筛选同「按仓位」。":
    "Longshots view: pool wallets' positions with an average entry price of 5¢ or less (bets on long shots). Every 3 hours the engine asks each wallet again, lowest average price first, so the snapshot's cap of 200 largest positions per wallet does not hide them. The floor is on cost (≥$500 / ≥$2k / ≥$10k), biggest stakes first; \"Pays if right\" is the total shares at $1 each. The table and filters match By position.",
  "多结果事件（比如谁拿提名、降息几档）里的市场，表里写这一档的短名，下面一行写事件名，鼠标停在名字上看整句问题；单一市场照旧写问题。":
    "A market inside a multi-outcome event (who wins a nomination, how many cuts) shows the option's short name, with the event name on the line below; hover the name for the full question. A single market still shows its question.",
  "「变动」页看谁刚动了：每张快照和每个钱包的上一份比，列出 $1,000 以上的新开、加仓、减仓、清仓，可以按动作、时间、金额筛。":
    "The Moves view shows who just moved: each snapshot is compared with every wallet's previous one, and opens, adds, trims and exits of $1,000 or more are listed, filterable by kind, window and size.",
  "排在前 50 个的市场标出 UMA 结算进度（挑战期、被质疑、UMA 投票、链上已结算），引擎每 10 分钟查一次；「结算进度」筛「结算中」只看在挑战期或争议中的。":
    "The top 50 markets show their UMA resolution progress (challenge window, challenged, UMA vote, resolved on-chain), checked by the engine every 10 minutes; set “Resolution” to “Resolving” to see only those in the challenge window or disputed.",
  "这是持仓快照，不是信号：不推送、不进战绩；要当信号用，得先像共识那样跑一段验证期。":
    "This is a holdings snapshot, not a signal: it is not pushed and not part of any record. Using it as a signal would first need a validation period, as consensus had.",
  "持仓 ≠ 刚买：共识页看窗口内的净买入（流量），这里看此刻拿着的仓（存量），同一个市场两页可能说法不同。":
    "Holding ≠ just bought: the consensus page reads net buying within a window (flow), this page reads what is held right now (stock), so the two pages can disagree on the same market.",
  "浮盈亏按快照时的现价算，是纸面数字；建仓均价不含手续费，与浮盈亏同一个成本口径。":
    "Unrealized P&L uses the price at snapshot time and is a paper number; the average entry excludes fees, the same cost basis as the P&L.",
  "仓没读到不等于清仓：取数失败、只取到一部分、市场已结算、整本读回来是空的，都不记清仓；下一次读到发现是上一份漏读的，那笔清仓会撤掉。":
    "A position missing from a read is not an exit: a failed or partial fetch, a settled market or a book that came back empty records none, and an exit the next read shows was missed is withdrawn.",
  "结算标记只是展示：提议不是结果，挑战期内可被质疑，预计结算时间是上游估计；本站的战绩和结算判定都不看它。":
    "The resolution marks are display only: a proposal is not the outcome and can be challenged during the window, and the expected time is an upstream estimate; neither this site's record nor its settlement looks at them.",

  // -------- 聪明钱发现
  "聪明钱从哪来：证据漏斗 → 准入闸 → 白名单池，全程可审计。":
    "Where smart money comes from: evidence funnel → admission gate → whitelist pool, auditable end to end.",
  // 🥇 而非 🎯 —— 一符两义裁决(2026-09-04):🎯 归「冷门猎手」与市场信号卡。
  "四条发现渠道积累 30 天证据：🔁 同行（反复与已知聪明钱同侧）、🧩 拆单老手、🕵️ 内幕形态（新钱包+甜区重注）、🥇 早期赢家。":
    "Four discovery channels accumulate 30 days of evidence: 🔁 echo (repeatedly siding with known smart money), 🧩 splitter veterans, 🕵️ insider shape (fresh wallet + sweet-spot heavy bet), 🥇 early winners.",
  "准入闸：复发广度（30 天 ≥3 个不同市场）+ 战绩闸（已结算 ≥10 且胜率 ≥55% 且净盈亏为正，或 ≥5 且 ROI ≥5%）双合格才入池。":
    "The admission gate: recurrence breadth (≥3 distinct markets in 30 days) + the track-record gate (≥10 settled with ≥55% win rate and positive net P/L, or ≥5 settled with ≥5% ROI) — both required to enter the pool.",
  "渠道效果记分卡：每条已评级告警都是池成员的前向实验——按来源渠道算净 edge ± 聚簇区间，含离池桶与做市商横切。":
    "Channel scorecard: every graded alert is a forward experiment by a pool member — net edge ± clustered interval per source channel, with a departed-wallet bucket and a market-maker split.",
  "名人堂与反指名单：逐钱包 CRVE 战绩，反向对照与多重比较披露同框；行为指纹给出「和他风格最像的钱包」。":
    'Hall of fame and fade list: per-wallet CRVE records with reverse controls and multiplicity disclosure in the same frame; behavioural fingerprints surface "wallets most similar in style".',
  "大赢家：近 24 小时 / 7 天结算的单笔最大赢利（全部、电竞、组合单），加上同期盈利榜上还没进池的「新面孔」，每个钱包旁标本站状态、评分和做市标记；每一行还回头查本站在结算前有没有报过它（告警、共识或持仓榜），报过标提前多久，没报过也照实标。":
    'Big winners: the largest single-position wins settled in the last 24 hours or 7 days (all, esports, combos), plus the "new faces" on the same period\'s profit board who are not in the pool yet, each wallet marked with its status here, its score and a market-maker flag. Each row also looks back at whether this site flagged it before settlement (alert, consensus or holdings board) and how early, and says so plainly when it did not.',
  "漏斗行展开看候选钱包的全部证据明细；池表按评分/胜率/净盈亏排序。":
    "Funnel rows expand into a candidate's full evidence detail; the pool table sorts by score / win rate / net P/L.",
  "手动白名单在此管理（需管理令牌）：手动成员永不自动过期。":
    "Manual whitelisting is managed here (admin token required): manual members never auto-expire.",
  "记分卡是前向实验不是回测：入池那天起的告警才计入该渠道战绩，没有事后挑样本的空间。":
    "The scorecard is a forward experiment, not a backtest: only alerts from the day a wallet entered the pool count toward its channel — there is no room to cherry-pick samples after the fact.",
  "反指名单带 Bonferroni 纪律——单个钱包「稳定错」要过多重比较闸才上榜；显著 ≠ 可交易。":
    'The fade list carries Bonferroni discipline — a wallet must clear the multiple-comparison gate to be listed as "reliably wrong"; significant ≠ tradeable.',
  "离池成员的战绩留在独立桶里，防幸存者偏差：池的历史成绩不因清退差生而变好看。":
    "Departed members' records stay in a separate bucket against survivorship bias: purging underperformers never beautifies the pool's history.",
  "大赢家只是线索：短期的大赢和榜单名次运气成分大，这里不写候选、不进漏斗，入池仍只走准入闸门。还不在池子里的大赢家会记成线索，满 30 天看有多少自己进了池子：比例低，说明多半是一次性的运气。":
    "Big winners are leads only: short-run big wins and board ranks are mostly luck, so nothing there is written to the candidate funnel, and pool admission still goes only through the gate. Big winners not yet in the pool are logged as leads, and after 30 days we check how many joined the pool on their own: a low share means most were one-off luck.",
  "池表的全口径盈亏扣了手续费、算上返佣和奖励，只展示；评分、准入和告警都按净盈亏（主页口径）算，两者并存，不是二选一。":
    "The pool table's all-in P/L is after fees, with rebates and rewards, and is shown only; the score, admission and alerts all use net PnL (the profile basis). The two sit side by side; neither replaces the other.",
  "池表和档案里的「💸 靠返佣奖励」：全口径盈利一半以上来自返佣和奖励（持仓本身亏、靠返佣奖励转正的也算）。做市商多是这种画像，所以它是 🤖 做市判定的旁证；但只是标记，做市判定仍只看交易过的市场数，评分、准入和告警都不读它。":
    "“💸 Mostly rebates & rewards” in the pool table and the dossier: at least half of the all-in profit comes from rebates and rewards (including wallets whose positions lose and only turn positive through them). Market makers usually look like this, so it is side evidence for the 🤖 market-maker call; but it is only a marker: that call still looks only at the number of markets traded, and the score, admission and alerts never read it.",

  // -------- 聪明钱自测
  "把你自己的钱包放进同一把尺子——按池准入口径领一份判决书。":
    "Put your own wallet under the same yardstick — get a verdict against the pool-admission basis.",
  "粘贴任意钱包地址，得到三件事：过没过池准入的战绩闸、在当前池成员里的三轴分位（胜率/净盈亏/评分）、一张可分享的嵌入判决卡。":
    "Paste any wallet address and get three things: whether it clears the pool's track-record gate, three percentile axes vs current pool members (win rate / net P/L / score), and a shareable embed verdict card.",
  "判决口径与池准入完全同源（同一个函数），「未过闸」与「样本不可判」严格分家。":
    'The verdict basis is identical to pool admission (the same function); "below bar" and "unjudgeable" are strictly separate verdicts.',
  "首测新地址要拉全量已结算持仓（约几秒）；重测走 24 小时判决缓存即时返回。":
    "A first test on a new address pulls the full settled history (a few seconds); re-tests hit the 24-hour verdict cache and return instantly.",
  "「复制嵌入卡代码」拿 iframe 片段贴进论坛/X；钱包档案页底部也有点击加载的判决块。":
    '"Copy embed code" gives an iframe snippet for forums/X; the wallet dossier also carries a click-to-load verdict block at the bottom.',
  "判决是按本站准入口径的战绩体检——不是资质认证，不是投资建议，也不是入池申请。":
    "The verdict is a track-record checkup against this site's admission basis — not certification, not investment advice, and not a pool application.",
  "池准入另有「30 天 ≥3 市场」复发证据要求（发现渠道专属），自测不考：自测通过 ≠ 自动入池。":
    "Pool admission additionally requires recurrence evidence (≥3 markets in 30 days, a discovery-channel requirement) that the self-test does not examine: passing ≠ automatic pool entry.",
  "战绩被截断（已结算超约 1000 仓）时胜率/ROI 显示「—」且判决降级「样本不可判」——绝不显示错数。":
    'When the record is truncated (over ~1000 settled positions), win rate/ROI show "—" and the verdict degrades to "unjudgeable" — a wrong number is never shown.',

  // -------- 实时告警
  "告警台账 + 验证闭环：每条信号都要事后被自己的验证打分。":
    "The alert ledger + validation loop: every signal gets graded afterwards by its own validation.",
  "全部已发告警的台账：大额/聪明钱/共识分组，每条带 1h/24h 价格跟随与最终结算结果的回填。":
    "The ledger of every alert sent: grouped large / smart / consensus, each backfilled with 1h/24h price follow-through and the final settlement result.",
  "顶部按信号类型汇总方向命中率与已结算胜率，附 Wilson 95% 区间（按市场聚簇）。":
    "The header aggregates directional hit rate and settled win rate per signal type, with Wilson 95% intervals (clustered by market).",
  "价格影响持久性：第四条带回答「这个钱包的告警发出后，市场保住那 10 分钟的移动了吗」。":
    'Price-impact persistence: the fourth strip answers "after this wallet\'s alerts, did the market keep the 10-minute move?"',
  "告警条件（金额、方向、价格区间、地址年龄、赛道、仅聪明钱等）由运营者在运营页配置，本页只展示结果。":
    "Alert conditions (size, side, price band, address age, category, smart-only, and more) are set by the operator on the ops page; this page only shows the results.",
  "体育和电竞的告警带同样的赛前 / 赛中标签，Telegram 和 Discord 推送里是单独一行「🏟 赛前 2.5 小时 · 开赛 …」：大额按成交时刻判，共识和同批出生按发现的那一轮判。只是标签，不筛告警，也不进战绩。":
    'Sports and esports alerts carry the same pre-game / in-play tag, and Telegram and Discord pushes give it a line of its own ("🏟 赛前 2.5 小时 · 开赛 …"): large fills are judged at the fill time, consensus and cohort alerts at the round that found them. It is only a tag: it filters no alert and stays out of the record.',
  "大额和聪明钱的买入，如果同一个钱包之前已经押了反向腿（同一市场的另一边，或同一个互斥事件里别的选项的 Yes；之前 7 天本站记下的买入或聪明钱池现在的持仓，至少 $1,000），会带琥珀色的「可能是对冲腿」标签，悬停看是哪条腿。只是标签，不改评分、不进战绩；Telegram 推送里加不加这一行由运营者在运营页决定，默认不加。":
    "Large and smart-money buys get an amber “Possible hedge” tag when the same wallet already bet the opposite leg (the other side of the same market, or the Yes of another option in the same mutually exclusive event; from its buys this site recorded in the 7 days before, or the smart pool's current holdings, at least $1,000); hover it to see which leg. It is only a tag: it changes no score and stays out of the record. The operator decides on the ops page whether Telegram pushes carry the line; by default they don't.",
  "大额和聪明钱的买入带「跟单参考」标签（可跟 / 贵了 / 别追 / 不评）：引擎在提醒入库后 10 分钟内读一次卖一价，追价 = 卖一价 − 鲸鱼均价。追价超过上限、卖一价 ≥ 97¢、钱包「跑得快」或「不赚钱」是别追；超过下限是贵了；不超过下限、钱包跟得上（或钱包样本不足但同类提醒 90 天「5 分钟后跟」净回报为正）是可跟；读不到盘口、同类不到 30 个市场是不评。两个门槛按过去 90 天的数据推导一次后固定。卖出和可能的对冲腿不评。只是读数，不改评分、不进战绩；推送里加不加这一行由运营者在运营页决定，默认不加；个人规则可以勾「只收可跟」。结算后按记录的卖一价算对错，战绩在运营页。":
    "Large and smart-money buys carry a “Follow check” tag (Followable / Pricey / Don't chase / No call): within 10 minutes of the alert the engine reads the best ask once, and the chase = best ask − whale average. A chase above the upper limit, an ask of 97¢ or more, or a wallet whose moves run away or lose money when followed means Don't chase; above the lower limit means Pricey; at or below it, with a followable wallet (or a thin wallet sample but similar alerts' 90-day net return when followed 5 minutes later above zero), means Followable; an unread book or fewer than 30 markets of similar alerts means No call. The two limits are derived once from the last 90 days and then fixed. Sells and possible hedges get no call. It is only a reading: it changes no score and stays out of the record; the operator decides on the ops page whether pushes carry the line (by default they don't), and a personal rule can tick “Only followable calls”. It is graded at settlement at the recorded ask, with the record on the ops page.",
  "运营者在运营页改条件，引擎下一轮（几秒内）生效，每次改动写入可审计的配置历史；Telegram 凭证可选——不配也全量落库，配了才推送。":
    "The operator changes conditions on the ops page and the engine applies them on its next round (within seconds), with every change written to the auditable config history; Telegram credentials are optional — without them everything still lands in the ledger, with them it also pushes.",
  "验证列用来复盘：先看命中率区间再决定信不信这类信号。":
    "Use the validation columns for review: check the hit-rate interval before deciding how much to trust a signal class.",
  "命中率的置信区间按市场数聚簇：同一市场几十条告警是同一个随机事件的复制品，按条数算区间会假精确约 1.9 倍。":
    "Hit-rate confidence intervals cluster by market count: dozens of alerts in one market are replicas of a single random event — per-alert intervals would be ~1.9× falsely precise.",
  "±0.5¢ 死区内记平推不记命中——微小波动不该给任何方向记功。":
    "Moves inside the ±0.5¢ dead zone score as a push, not a hit — tiny wiggles credit no direction.",
  "「样本不足」的判定也按市场数——别把 200 条告警当 200 个独立证据。":
    '"Insufficient sample" is also judged by market count — don\'t treat 200 alerts as 200 independent pieces of evidence.',

  // -------- 策略中心
  "26 档纸面策略的诚实账本——含执行成本、含反向对照、含自我怀疑。":
    "The honest ledger of 26 paper strategies — execution costs included, reverse controls included, self-doubt included.",
  "26 档策略并行前向记账（含 6 个反向对照档；部分档未在公开页展示），每档净值阶梯、回撤、Wilson 区间、按赛道拆分。":
    "26 strategy tiers keep forward books in parallel (including 6 reverse controls; some tiers are not shown on the public page), each with an equity staircase, drawdown, Wilson interval, and per-category splits.",
  "成本逐段记：每仓开仓那一刻存一份盘口快照和协议费；从聪明钱均价到形成价、进场价、可成交价，每一段贵了多少都能看。":
    "Costs are recorded leg by leg: every position stores an order-book snapshot and the protocol fee at entry, so you can see what each step added, from smart money's average to the formation price, our entry and the executable price.",
  "深度分析面板六维度与退出反事实（「如果按规则 X 离场会怎样」）；逐信号盘口容量（+1¢/+3¢ 带内深度中位数）。":
    'The six-dimension deep-analysis panel and exit counterfactuals ("what if we had exited under rule X"); per-signal book capacity (median in-band depth at +1¢/+3¢).',
  "CUSUM 衰变哨兵 7×24 盯每档实盘偏离，显著衰变自动亮牌。":
    "A CUSUM decay sentinel watches each tier's live deviation 7×24 and flags significant decay automatically.",
  "先看策略卡的已结算样本量与区间，再看净值形状；展开深度分析看该档的赛道/赔率带结构。":
    "Read a strategy card's settled sample size and interval before its equity shape; expand deep analysis for the tier's category/odds-band structure.",
  "容量列回答「这个信号能容纳多少跟随资金」——超过容量的跟随会自己吃穿簿子。":
    'The capacity column answers "how much follow money this signal can hold" — following beyond capacity eats through the book yourself.',
  "全部是纸面模拟，非投资建议；「结算净值」按报价算、不含成本，「净盈亏(扣成本)」再扣执行滑点和协议费，真实成交仍可能更差。":
    "Everything is paper simulation, not investment advice; settled equity is computed at quotes with no costs, 'Net PnL (after costs)' further subtracts execution slippage and the protocol fee, and real fills can still be worse.",
  "|超额| < 2σ 的档位必须读成「仍在运气范围内」——运气范围措辞是本站红线不是谦辞。":
    'A tier with |excess| < 2σ must be read as "still within luck\'s range" — that phrasing is a site red line, not modesty.',
  "反向对照档存在的意义是打自己的脸：正向档显著而对照档不显著，结论才立得住。":
    "Reverse-control tiers exist to slap our own face: only when the forward tier is significant and its control is not does the conclusion stand.",

  // -------- 信号战绩
  "对外公开的信号战绩——带每日存证链，欢迎对账。":
    "The public record of published signals — with a daily evidence chain, reconciliation welcome.",
  "已发布信号按档位汇总，近 30 天、近 90 天、全部各一行：条数、命中率和基准、对市场超额与 σ、纸面盈亏。一行里的几个数是同一批信号；不到 30 条只写几中几，不给百分数。":
    "Published signals aggregate per tier into one row each for the last 30 days, the last 90 days and all time: count, hit rate and baseline, excess vs market with σ, and paper P&L. Every figure in a row covers the same signals; below 30 settled you get a count, not a percentage.",
  "退役和领先：结算满 200 笔、赢的次数不高于买入价对应的预期的档位自动停止推送，标「已退役」排到最后，后台继续记；推送中超出预期最多的标「目前领先」排在最前。领先不等于证明有效，仍要看 σ。":
    "Retired and leading: a tier with 200 settled trades that won no more often than its entry prices implied stops sending alerts by itself, is marked Retired and moves to the end while its record goes on. The tier furthest ahead of its entry prices is marked Leading now and comes first. Leading is not proof: still look at the σ.",
  "每日 digest 存证链：当天信号集合的哈希尾巴公开可见，事后无法悄悄改历史。":
    "The daily digest chain: the hash tail of each day's signal set is public — history cannot be quietly rewritten afterwards.",
  "结算雷达：已发布、还没结算的信号所在市场走到 UMA 结算的哪一步——「即将结算」列挑战期里的提议，「争议中」列被质疑或交 UMA 投票的市场。":
    'Settlement radar: how far UMA resolution has got on the markets behind published signals that have not settled yet — "settling soon" lists proposals in their challenge window, "contested" lists markets whose proposal was challenged or went to a UMA vote.',
  "订阅方对账：拿存证尾巴与 API 返回比对；嵌入卡 /embed/record 可贴进任何页面。":
    "Subscribers reconcile by comparing the digest tail with API responses; the /embed/record card drops into any page.",
  "wins/implied/excess 全是条数量纲的价格调整口径——不是「买了就赚这么多」。":
    'wins/implied/excess are all in per-signal price-adjusted units — not "buy and earn this much".',
  "|excess| < 2×sd 的档位页面自己会写「仍在运气范围内」——这行字消失才值得警惕。":
    'Tiers with |excess| < 2×sd say "still within luck\'s range" on the page itself — worry when that line disappears.',
  "雷达上的提议不是结果：挑战期内可被质疑，战绩只在结算回填后记账；预计结算时间是上游估计，不是保证。":
    "A proposal on the radar is not a result: it can be challenged during its window, the record only counts a signal once its settlement is backfilled, and the expected settlement time is an upstream estimate, not a deadline.",

  // -------- 钱包档案
  "任意地址的完整画像——战绩、持仓、行为指纹与判决。":
    "The full picture of any address — record, holdings, behavioural fingerprint, and verdict.",
  "KPI 五卡：已结算胜率、净盈亏（官方口径）、已结算 ROI、链上 PUSD 闲置现金、近窗买卖与拆单倾向。":
    "Five KPI cards: settled win rate, net P/L (official basis), settled ROI, on-chain idle PUSD cash, and window buys/sells with split tendency.",
  "概览下方的盈亏拆解（点击加载）：资金曲线与最大回撤，盈亏拆成买卖持仓和返佣奖励两块，另列手续费、注册日期、最大单笔盈利、主页浏览量。":
    "Below the overview, a click-to-load P/L breakdown: equity curve and max drawdown, P/L split into trading & positions versus rebates & rewards, plus fees, join date, biggest win and profile views.",
  "当前持仓表（活仓市值与浮盈），「当前持仓」格另给官方总资产（含未结束的组合单）；赔率带直方图、专攻类别、价格影响判词、相似钱包、最近成交。":
    "Current-positions table (live value and unrealised P/L), with Polymarket's total value, unfinished combos included, on the Current position card; odds-band histogram, category focus, price-impact verdict, similar wallets, recent trades.",
  "持仓时间线（池内钱包才有）：每小时快照比出的新开、加仓、减仓、清仓，近 30 天；组合单（组合单雷达收录过才有）：押的哪边、各条腿、买卖和结果。":
    "Position timeline (pool wallets only): opens, adds, trims and exits from hourly snapshots over the last 30 days. Combos (only if the combo radar has collected any): the side taken, the legs, buys and sells, and the result.",
  "出手记录：近 90 天这个钱包的每一次出手，一行是一条跟进，也就是同一结果、同一方向上的首发和之后的加码、撤退、反手（合单引擎记的，影子期也算）。规模写累计金额、均价、出手次数和笔数，点开看每一次出手；结算写未结算、命中或失手，买入没结算写若中净赚，结算了写已实现，卖出只写卖出金额。上面一行汇总出手次数、合单命中率、平均每次出手的金额和多笔合单的占比。":
    "Entries: every entry this wallet made in the last 90 days. Each row is one follow chain, meaning its opening order on one outcome and side and then its adds, retreats and flip (recorded by the order engine, shadow period included). Size shows the running total, average price, number of entries and fills, and a row opens to show each entry; settlement shows unsettled, hit or miss, with the profit if right for an unsettled buy, the realized result once settled, and only the amount sold for a sell. A line above sums up entries, the order hit rate, the average per entry and the share of multi-fill orders.",
  "底部聪明钱自测判决块（点击加载）。":
    "A click-to-load smart-money self-test verdict block at the bottom.",
  "从任何表格的钱包短地址点入（无独立索引页）；限流或上游故障时自动降级到本地留存数据并倒计时重试。":
    "Enter from any table's short address (there is no index page); on rate limits or upstream failure it degrades to locally stored data and auto-retries on a countdown.",
  "净盈亏是 Polymarket 主页口径（已实现 + 持仓浮动），与主页 Profit/loss 一致——不是已结算之和，也不扣手续费、不含返佣和奖励；评分用的就是它。卡上最后一行的全口径扣了手续费、算上返佣和奖励，只展示，和评分并存。":
    "Net P/L is Polymarket's profile basis (realized + unrealized on open positions), matching the profile's Profit/loss — not a sum of settled positions, and it neither deducts fees nor includes rebates and rewards; it is what the score uses. The all-in line at the bottom of that card is after fees, with rebates and rewards: shown alongside the score, never in it.",
  "盈亏拆解里返佣和奖励占一半以上 = 钱主要不是靠判断方向赚的；做市商赚的点差仍算在买卖里，分不出来。拆解只展示，不进评分。":
    "If rebates and rewards are more than half the profit in the P/L breakdown, the money mostly did not come from calling direction; a market maker's spread still counts as trading and cannot be split out. The breakdown is display-only and not part of the score.",
  "「—」= 判不了：战绩截断（只能取到按盈亏排序的赢家切片）或高频做市商（胜率口径无意义）。":
    '"—" = unjudgeable: a truncated record (only the profit-sorted winner slice was reachable) or an HF market maker (win-rate basis meaningless).',
  "总资产是官方 /v2/value 口径：单一市场的持仓按现价 + 未结束的组合单按成本，不含 PUSD 现金；组合单一块只有雷达收录的（单笔 ≥ $1,000），不是它的全部组合单。两者都只展示，不进评分。":
    "Total value is Polymarket's /v2/value basis: single-market positions at the current price + unfinished combos at cost, PUSD cash not included. The combos block has only what the radar collected (fills of $1,000 or more), not all of the wallet's combos. Both are display only, not part of the score.",
  "出手记录的盈亏不减手续费。合单命中率是已结算的买入合单里命中的比例，一张合单一个样本，不到 10 张写样本不足；它和告警战绩并排看，不进战绩，也不改评分。加码按加码提醒的规则计次，小额的加单只算进出手次数。合单引擎没记过的大额成交（引擎上线之前、关着或出错的时段）在本站告警上现切，只看得到过门槛的成交，金额前带「≥」，没有加码、撤退的记录；区块顶上写着完整记录从哪天起。":
    "Entry P&L is before fees. The order hit rate is the share of settled buy orders that won, one sample per order, and reads small sample under 10 orders; it sits beside the alert record, is not part of it and does not change the score. Adds are counted by the add-alert rule, so small top-ups count as entries but not as adds. Large fills the order engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from this site's alerts: only fills above the threshold are visible, amounts carry a ≥, and there is no record of adds or retreats; the top of the block says from which day the records are complete.",
  "提醒延迟（页面最下面）：最近 7 天从成交到提醒发出的中位数和 90 分位，名单外大额、聪明钱、合单三类分开；Discord 里有意延后的频道单独一行。":
    "Alert latency (bottom of the page): median and 90th percentile time from trade to alert sent over the last 7 days, split into large trades by unlisted wallets, smart money and orders; Discord channels that are deliberately delayed get their own line.",
  "提醒延迟从上游给的成交时刻算起（只精确到秒），到本站发出那一刻为止，不含 Telegram、Discord 把消息送到你手机的时间；延后频道是故意晚发的，别拿它和实时出口比。":
    "Alert latency runs from the trade time the upstream gives (to the second) to the moment we send; it does not include the time Telegram or Discord takes to reach your phone. Delayed channels are late on purpose, so don't compare them with the real-time outlets.",
  "看自己的钱包：登录后在「我的 → 我的持仓」最多加 3 个地址，每个未结算的持仓旁边列出聪明钱押哪边、你这边的聪明钱 24 小时变化、7 天大单净流向和离结束多久；10 分钟内重开读的是同一份。":
    "Check your own wallet: signed in, add up to 3 addresses under Me → My positions. Each open position shows which side smart money is on, the 24-hour change in smart money on your side, the 7-day net large-trade flow and how long until it ends; reopening within 10 minutes shows the same reading.",
  "「我的持仓」只读公开数据，不要求签名、不验证地址是不是你的，也不能下单；旁边的读数不是买卖建议。「聪明钱减仓提醒」（你这边的聪明钱 24 小时少了设定的比例才提醒）还没开放。":
    "My positions reads public data only: no signature, no check that the address is yours, and it cannot place orders; the readings beside each position are not trading advice. The smart-money exit alert (fires when smart money on your side drops by the set share within 24 hours) is not open yet.",
  "降级横幅出现时你看的是本地缓存快照，不是实时数据——横幅消失前别当最新读。":
    "When the degradation banner shows, you are looking at a local cached snapshot, not live data — don't read it as current until the banner clears.",

  // -------- 说明(glossary)
  "全站符号与名词的唯一定义表——悬停提示与它同源。":
    "The single definition table for every symbol and term — hover tips share its source.",
  "三张表：图标标识（💰🐳🧩🆕🏆🔥⚖️…）、钱包标签（发现渠道与行为标签）、核心名词（形成价、延迟成本、聚簇区间…）。":
    "Three tables: icon marks (💰🐳🧩🆕🏆🔥⚖️…), wallet tags (discovery channels and behaviour tags), core terms (formation price, latency cost, clustered interval…).",
  "信号强度速查：从大额到共识的强度阶梯。":
    "A signal-strength quick map: the ladder from large trades up to consensus.",
  "任何页面悬停图标即见同一份解释；拿不准一个词先来这里查。":
    "Hover any icon on any page for the same explanation; unsure about a term, look here first.",
  "每个术语都有精确口径，拿日常语义猜是最常见的误读来源——例如「已结算胜率」只含已结算仓位、死扛中的浮亏不在内。":
    'Every term has a precise basis, and guessing by everyday meaning is the most common misreading — e.g. "settled win rate" covers only settled positions; unrealised losses being ridden down are not in it.',
  "词表与悬停提示同一数据源，永不漂移——若页面措辞与词表冲突，以词表为准并请报告（那是 bug）。":
    "The table and hover tips share one data source and can never drift — if page wording conflicts with the table, the table wins; please report it (that's a bug).",

  // -------- 系统状态
  "引擎还活着吗——公开的心跳与 30 天连续性时钟。":
    "Is the engine alive — the public heartbeat and the 30-day continuity clock.",
  "各轮询循环的心跳、最近周期指标、停跳点名；连续覆盖天数时钟（30 天闸门达成记录）。":
    "Heartbeats of every polling loop, recent cycle metrics, stalled-loop callouts; the continuous-coverage clock (with the 30-day gate achievement on record).",
  "上游数据延迟：Polymarket Data API 自报的各类数据落后多久，此刻一格，外加近 24 小时的曲线（引擎每分钟记一行）——页面数据看起来旧时，分得清是上游慢了还是本站的循环停了，也看得到页面关着的时候上游慢没慢过。":
    "Upstream data lag: how far behind each Polymarket Data API feed says it is — a live reading plus a 24-hour curve (the engine records a row every minute) — so when figures look stale you can tell a slow upstream from a stalled loop here, and see whether upstream was slow while the page was closed.",
  "展示页的数据：持仓快照、组合单、未平仓量、重仓市场结算进度、行情快照五条不打心跳的循环单列一块——上一轮什么时候跑的、失败多少、页面上的数据多旧；过了各页面自己标「数据旧了」的那条线就标红。":
    "Display-page data: the five loops that send no heartbeat — holdings snapshot, combos, open interest, the resolution progress of top holdings, and the market snapshot — get their own block: when the last run happened, how much of it failed, and how old the data on the page is; it turns red past the line each page itself uses to flag its data as old.",
  "不进导航（避免拿绿灯占注意力）：点顶栏右侧的时钟进入，也可以从 /manage 或直接输 URL；嵌入卡 /embed/status 可外挂到监控墙。":
    "Not in the nav (a green light shouldn't occupy attention): click the clock at the right of the top bar, or enter via /manage or the URL directly; the /embed/status card mounts on any monitoring wall.",
  "顶栏时钟前面的圆点就是这一页的缩影，但只看扫描成交的那条循环：每分钟读一次，按时在跑才是绿点加「实时」，滞后是琥珀点，读不到是灰点。别的循环停了，圆点不变，要到这一页看。":
    "The dot in front of the top-bar clock is this page in miniature, but it watches only the trade-scanning loop: read once a minute, green with “Live” only while that loop is on schedule, amber when it is behind, grey when it cannot be read. When another loop stops the dot does not change; this page is where you see that.",
  "连续性时钟是数据资格声明：战绩类结论的样本从时钟起点起算——断档期间的信号不是没发，是不计入连续记录。":
    "The continuity clock is a data-qualification statement: record-type conclusions sample from the clock's start — signals during outages weren't unsent, they just don't count toward the continuous record.",
  "上游延迟是 Polymarket 自报的读数，不是本站测的；超过 2 分钟标红、快照旧于 10 分钟不作数，两条线都是本站定的。上游慢了 ≠ 本站停了——那要看心跳表。":
    "Upstream lag is Polymarket's own reading, not something this site measures; it turns red past 2 minutes, and a snapshot older than 10 minutes doesn't count — both lines are this site's own. A slow upstream ≠ a stalled site: that's what the heartbeat table is for.",
  "展示页的数据不计入页头的整体状态：那几条循环停了，持仓榜（连同它的结算标记）、组合单雷达、脉搏的未平仓量会停在旧数据上，但告警、信号和投递照常，所以 /api/health 不变红——页头只是不再说「全部」正常，另起一条红条点名。":
    "Display-page data isn't counted in the overall status at the top: if those loops stop, the holdings board (with its resolution marks), the combo radar and Pulse's open interest stay on old data, but alerts, signals and deliveries carry on, so /api/health doesn't turn red — the headline just stops saying “all” is operational and a red strip names the stale ones.",

  // -------- 订阅方 API
  "把信号接进你自己的系统——API key、webhook、数据集与 MCP。":
    "Pipe the signals into your own system — API keys, webhooks, the dataset, and MCP.",
  "信号总线两条事件线（原始事件/策略事件）+ 折叠视图；API key 分层（实时/延迟）与范围控制。":
    "Two signal-bus event lines (raw events / strategy events) plus collapsed views; tiered API keys (realtime/delayed) with scope control.",
  "HMAC 签名 webhook 推送、每日摘要存证链、公开 CSV 数据集（CC BY 4.0）、MCP server（npm run mcp）、机读版 OpenAPI 3.1（/api-docs/openapi.json）。":
    "HMAC-signed webhook delivery, the daily digest evidence chain, the public CSV dataset (CC BY 4.0), an MCP server (npm run mcp), and a machine-readable OpenAPI 3.1 description (/api-docs/openapi.json).",
  "数据接口（§23）：本站攒下的行情历史，key 可带可不带——免费日线 7 天、付费小时线 90 天、dev 5 分钟快照。":
    "The data API (§23): the market history this site has collected, with the key optional — daily bars for 7 days free, hourly bars for 90 days paid, 5-minute snapshots for dev.",
  "实时流（§24）：首页「鲸鱼动作」那一栏用 SSE 推给实时档 key——断线带 Last-Event-ID 续传（最多补 1 小时），不保证送达，要保证送达用 webhook。":
    "The live stream (§24): the home page's whale-moves column pushed to realtime keys over SSE — reconnect with Last-Event-ID to resume (up to an hour back); delivery isn't guaranteed, so use a webhook when it has to be.",
  "先读 /api-docs 的端点总览与可靠性承诺表；令牌在 /manage 签发；webhook 配好后用测试事件验签。":
    "Start with the endpoint overview and reliability-promise table on /api-docs; keys are issued in /manage; after wiring a webhook, verify the signature with a test event.",
  "推荐消费模式「事件做触发、视图做渲染」——把每条共识升级事件当独立信号计数是唯一的坑（一个组会被数成多个）。":
    'The recommended consumption pattern is "events trigger, views render" — counting each consensus-upgrade event as an independent signal is the one trap (one group gets counted many times).',
  "延迟档 key 拿到的是同一份数据的延迟视图,不是降质数据——口径完全一致。":
    "A delayed-tier key gets a delayed view of the same data, not degraded data — the basis is identical.",

  // -------- 运营管理
  "站长驾驶舱——信号线、投递通道、密钥与阈值重推，全在令牌门后。":
    "The operator's cockpit — signal lines, delivery channels, keys and threshold re-derivation, all behind the token gate.",
  "信号线与管线总览、路由矩阵、告警规则、Telegram 目标、𝕏 账号、API key 与 webhook 管理、市场深度卡预算、walk-forward 阈值重推（🧪），持仓信号验证、结算口径核对、markout 价格源核对三份只读报告，以及健康度页的行情快照和存储台账。":
    "Signal-line and pipeline overviews, the routing matrix, alert rules, Telegram targets, 𝕏 accounts, API-key and webhook management, market-depth-card budget, walk-forward threshold re-derivation (🧪), three read-only reports (holdings signal validation, the settlement source cross-check and the markout price-source cross-check), and the market snapshots and the storage ledger on the health tab.",
  "整页在管理令牌门后（页面结构本身就是运营情报）；唯一例外是引擎健康度——它公开在 /status。":
    "The whole page sits behind the admin-token gate (the page structure itself is operational intelligence); the one exception is engine health — public on /status.",
  "输入 ADMIN_TOKEN 解锁（只存本浏览器）；顶部状态条异常项可一键跳到对应区块。":
    "Unlock with the ADMIN_TOKEN (stored only in this browser); anomalies on the status strip jump straight to their section.",
  "walk-forward 重推只出建议、永不自动改参是硬纪律——生产参数每次变更都走配置历史，可审计可回滚。":
    "Walk-forward re-derivation only recommends and never auto-applies — a hard discipline; every production-parameter change goes through the auditable, revertible config history.",
  "结算口径核对把本站按 gamma 结的每个市场，和 Polymarket v2 的链上结算记录、token 结算价逐个比，数不一致和时间差；它和持仓信号验证一样只出报告，换不换结算源、持仓榜发不发信号都由人看了再定。":
    "The settlement source cross-check compares every market this site settled from gamma with Polymarket v2's on-chain resolution record and token settlement prices, counting mismatches and delays. Like holdings signal validation, it only reports: whether to switch the settlement source, or to let the holdings board send signals, is decided by a person who has read it.",
  "markout 价格源核对把本站发布过的 markout（告警的 10 分钟、1 小时、24 小时市价，跟单仓的形成价和形成后市价）用 Polymarket v2 的 1 分钟价格再取一遍，数差多少、命中率和跟单读数会不会变；v2 的 1 分钟数据只留约 7 天，更早的读数核对不了。2026-12-11 之前这些读数取自 CLOB 的价格历史；那天 Polymarket 下线了它，本站改按同一条规矩从 v2 取，之后的读数两边同源，这份报告只对之前的读数还有意义。":
    "The markout price-source cross-check reads every markout this site has published (an alert's 10-minute, 1-hour and 24-hour prices, a follow position's formation price and the prices after it) again from Polymarket v2's 1-minute prices, counting how far apart they are and whether the hit rates and follow readings would change; v2 keeps 1-minute data for only about 7 days, so older readings cannot be checked. Until 2026-12-11 these readings came from CLOB's price history; Polymarket retired it that day and the site now reads them from v2 by the same rule, so later readings share one source and the report only means something for the earlier ones.",
  "行情快照每 5 分钟把按 24 小时成交排前 1,000 的开着的市场存一轮（价格、价差、流动性、累计成交），每 10 分钟存一行全站未平仓量和 PUSD 总量，过完的小时卷成小时线和日线，并记下那一小时的全站成交；每小时再给前 500 名的市场各读一次未平仓量，并把单笔 $2,000 以上的成交按小时、市场和金额档位汇总成资金流（聪明钱和新钱包各另记一层）；每 10 分钟给新结算的、累计成交 $100,000 以上的市场记一行结算清零记录：输的一侧前 100 名持有人有多少人、多少建仓成本归了零，以及清零最多的 10 个钱包。健康度页的卡片看最近一轮完不完整、近 24 小时和近 3 天的完整率、这一小时未平仓量读了多少个市场、资金流最近定稿到哪个小时、近 24 小时记了几个结算的市场，以及「连续记录满 3 天、完整的轮次不少于 99%」这道关卡过了没有。研究读数，不进告警、信号和战绩。":
    "Market snapshots store one round every 5 minutes of the 1,000 open markets with the most 24-hour volume (price, spread, liquidity, cumulative volume) and one row every 10 minutes of site-wide open interest and PUSD supply, and roll each finished hour into hourly and daily bars, noting that hour's site-wide volume. Once an hour the 500 best-ranked markets also get their own open interest read, and fills of $2,000 or more are summed into flow buckets by hour, market and size band (smart money and new wallets are each kept as a separate layer). Every 10 minutes each newly settled market with $100,000 or more of all-time volume gets one settlement wipe-out row: how many of the losing side's top 100 holders there were, how much entry cost went to zero, and the 10 wallets that lost the most. The card on the health tab shows whether the latest round was complete, the share of complete rounds over the last 24 hours and the last 3 days, how many markets have an open-interest reading this hour, the last finished hour of the flow buckets, how many settled markets were recorded in the last 24 hours, and whether the first gate (3 days of continuous recording with at least 99% of rounds complete) has been passed. Research readings: they feed no alert, signal or record.",
  "存储台账每天量一次每张表的行数和体积（连索引），和 7 天前那次比出增速，再看有保留期的表最老一行有多老：持仓按天存档（180 天）、组合单（90 天）、未平仓量（35 天）、市场小时线（400 天）、大单资金流（400 天）、结算清零的钱包明细（400 天）六张存档表排在最前，超出保留期 3 天以上标琥珀。只读本地库，零上游，不改任何清理。":
    "The storage ledger measures each table's rows and size (indexes included) once a day, compares them with the measurement 7 days earlier, and shows how old the oldest row is in each table with a retention period: the six archives (holdings by day, 180 days; combos, 90; open interest, 35; hourly market bars, 400; hourly whale flow, 400; the wallets of the settlement wipe-out record, 400) come first, and a table more than 3 days past its retention turns amber. It reads only the local database, makes no upstream requests and changes no pruning.",
  "「Workers Builds」类外部集成红灯与本站引擎健康无关——引擎状态只看 /status。":
    'Red lights from external integrations like "Workers Builds" have nothing to do with engine health — for the engine, /status is the only reference.',

  // -------- 嵌入卡与站外出口
  "把可验证的战绩带出站——嵌入卡、Telegram 频道与 𝕏 播报。":
    "Take the verifiable record off-site — embed cards, the Telegram channel, and 𝕏 broadcasting.",
  "五张零脚本嵌入卡：/embed/record（战绩）、/embed/status（状态）、/embed/selftest（自测判决），以及走势图卡 /embed/market/<conditionId>（一个市场的价格）、/embed/oi（全站未平仓量）——自包含 HTML、60 秒缓存、带署名回链。":
    "Five zero-script embed cards: /embed/record (record), /embed/status (status), /embed/selftest (self-test verdict), and the chart cards /embed/market/<conditionId> (one market's price) and /embed/oi (site-wide open interest) — self-contained HTML, 60-second cache, attribution backlink.",
  "Telegram 频道实时推送分档信号；𝕏 自动播报带结算自回复、每日战报榜与周报卡（默认关，后台开关）。":
    "The Telegram channel pushes tiered signals in real time; 𝕏 auto-broadcasting carries settlement self-replies, a daily card and a weekly report card (off by default, toggled in ops).",
  "嵌入卡复制 iframe 片段即用，theme=dark 换暗色，走势图卡用 range=1d、7d、30d、all 换区间；走势图卡的片段在市场卡页底和未平仓量页的大图下面。Telegram 从导航顶栏进频道。":
    "Embed cards work by copying the iframe snippet; theme=dark switches the palette, and range=1d, 7d, 30d or all changes a chart card's range; the chart cards' snippets sit at the bottom of a market card and under the big chart on the open-interest page. The Telegram channel is reachable from the top nav.",
  "嵌入卡刻意 noindex——它是分发面不是搜索位；卡上的「Data as of」是数据时刻,别当实时读。":
    "Embed cards are deliberately noindex — they are a distribution surface, not a search slot; the card's \"Data as of\" is the data moment, don't read it as live.",
  "𝕏 播报的每条结算自回复都是公开的自我打分——错了也回帖,这是频道存在的前提而非缺陷;自回复是挂在原帖下的凭证,每日战报榜才是让它被看见的那一层。":
    "Every settlement self-reply on 𝕏 is public self-grading — wrong calls get replied to as well; that is the channel's premise, not a defect. The self-reply is the receipt pinned under the original post; the daily card is the layer that makes it visible.",

  // 2026-10-30 UI 评审落地:口径标签
  "摘要 · 以代码为准": "Summary · the code is authoritative",

  // 事件页(第二轮 N3,2026-11-05);板块名「事件页」复用 event 分片的键
  "一个事件下的子市场并排——选举、冠军盘这类多选项事件一页看完。":
    "Every sub-market of one event side by side: election and championship events with many outcomes on one page.",
  "结果走势：页面顶部把近 7 天每个结果的 Yes 价格画成一条线（一小时一个读数），左边是现价横条和 24 小时变动，点一行把那条线挑出来、别的压淡；负风险事件下面多一格全部结果的价格加总，对着 100% 的虚线。":
    "Outcome trend: at the top of the page, each outcome's Yes price over the last 7 days as one line, one reading an hour. On the left are current-price bars and 24-hour changes; click a row to pick its line out and dim the rest. A negative-risk event adds a panel underneath with the sum of all outcomes' prices against a dashed 100% line.",
  "子市场并排：每个子市场的 Yes 价和 24 小时变动、买一 / 卖一、24 小时成交额、大额净流、聪明钱持仓、未平仓量、近 30 天本站告警条数。":
    "Sub-markets side by side: each one's Yes price and 24-hour change, bid / ask, 24-hour volume, large net flow, smart-money holdings, open interest and how many alerts this site sent on it in 30 days.",
  "价格加总：负风险事件（至多一个结果是 Yes）把各子市场的 Yes 中间价加起来，另给按卖一价买齐、按买一价卖齐两条可成交的加总。":
    "Price sum: for a negative-risk event (at most one outcome resolves Yes) the sub-markets' Yes midpoints are added up, along with two executable sums: buying every outcome at the ask and selling every outcome at the bid.",
  "24 小时大额流向：大单流的单笔 ≥$10k 窗口按这个事件切出来，列出每个钱包在整个事件里碰了几个子市场、买卖各多少、净额最大的几条腿。":
    "24-hour large-fill flow: the Large trades window of single fills ≥$10k cut to this event, listing for each wallet how many sub-markets it touched across the event, how much it bought and sold, and its legs with the largest net.",
  "聪明钱持仓与本站告警：持仓榜同一张快照切出这个事件的部分；本站近 30 天在这些子市场上发过的告警按时间列出。":
    "Smart-money holdings and site alerts: this event's part of the holdings board's snapshot, and the alerts this site sent on these sub-markets in the last 30 days, newest first.",
  "在顶栏的搜索里粘贴事件链接或输入事件的名字直接打开，或者从市场卡页头的「事件页」进入；URL 可直接分享。":
    "Paste an event link or type an event's name into search in the top bar to open it directly, or open it with Event page in a market card's header. The URL can be shared as is.",
  "已结束的子市场默认收起，点表格下方的链接展开。":
    "Ended sub-markets are folded by default; the link under the table shows them.",
  "价格加总不是套利信号：中间价加总偏离 100% 多半只是价差，只有按盘口买齐不到 100%、或卖齐超过 100% 才说明盘口此刻对不齐，而且手续费和深度都没算。不是负风险的事件（按日期分档、让分和大小分）不加总。":
    "The price sum is not an arbitrage signal. A midpoint sum away from 100% is mostly the spread; only buying everything at the ask for under 100%, or selling everything at the bid for over 100%, says the books are out of line right now, and that is before fees and depth. Events that are not negative-risk (date brackets, spreads and totals) are not summed.",
  "大额流向只看得到单笔 ≥$10k 的成交，单笔以下的拆单不在这里，按市场看拆单累计；净额是现金流口径，买哪个结果都算买入，不按 Yes / No 互相对冲。":
    "Large-fill flow sees only single fills of $10k or more; split buys below that are not here, and the accumulation page covers them per market. Net is on a cash-flow basis: buying any outcome counts as a buy, and Yes and No are not netted against each other.",
  "持仓只覆盖本站的聪明钱池；负风险市场的未平仓量跟着价格动，增减只作参考。这一页只展示：不发告警、不进战绩。":
    "Holdings cover only this site's smart-money pool, and a negative-risk market's open interest moves with price, so its change is for reference only. This page is display only: it sends no alerts and is not part of any record.",
  "结果走势先读本站的行情快照（成交最大的 1,000 个市场），快照里没有的结果按现价从高到低最多读 8 个上游，还没有的不画线；价格加总哪个小时少了一个结果的读数就断开，没读数的结果现价合计超过 1% 就整格不画。只展示，不进信号与战绩。":
    "The outcome trend reads this site's market snapshot first (the 1,000 markets with the most volume). Outcomes not in the snapshot get up to 8 upstream reads, highest current price first, and any still without readings get no line. The price sum breaks in any hour that misses one outcome's reading, and the whole panel is left out when the outcomes without readings add up to more than 1% at current prices. Display only, not part of signals or records.",

  // -------- 全市场总表(/markets,2026-11-10)。板块名「全市场总表」的译文在 markets 分片。
  "成交最活跃的 1,000 个市场放在一张表里——先看全场，再挑市场。":
    "The 1,000 most actively traded markets in one table — scan the whole field first, then pick a market.",
  "行情快照每 5 分钟把按 24 小时成交排前 1,000 的市场存一轮，这张表就是最新那一轮，每行一个市场：价格、1 小时 / 24 小时 / 7 天涨跌、24 小时成交、流动性、未平仓量和它的 24 小时变化、大单净流、聪明钱、截止时间、7 天走势。":
    "The market snapshot stores the top 1,000 markets by 24-hour volume every 5 minutes, and this table is the latest round, one market per row: price, 1-hour / 24-hour / 7-day change, 24-hour volume, liquidity, open interest and its 24-hour change, large-trade net flow, smart money, end time and a 7-day trend line.",
  "未平仓量每小时读一次，只有成交前 500 名的市场有。大单净流默认是近 24 个整点小时里单笔 $2,000 以上的主动成交（看多久、多少钱起跟着筛选条上的时间窗和最小金额走，表头写着现在是哪一段）：买价格列那个结果、卖另一个结果算流入。聪明钱是本站聪明钱池最近一张持仓快照里两边持仓市值的差，后面是两边各有几个钱包。":
    "Open interest is read once an hour, and only for the top 500 markets by volume. Net flow is by default taker fills of $2,000 or more over the last 24 clock hours (how far back and from what size follow the window and minimum size on the filter bar, and the column header names the period in use): buying the outcome in the price column or selling the other one counts as inflow. Smart money is the difference in position value between the two sides in the latest holdings snapshot of this site's smart-money pool, followed by the wallet count on each side.",
  "表上方的合计（市场数、24 小时成交和涨跌家数、未平仓量、大单成交）按表里显示的这一批行算，换了筛选跟着变。":
    "The totals above the table (market count, 24-hour volume with the up/down count, open interest, large-trade volume) are computed over the rows the table is showing, so they change with the filters.",
  "可以切到「按事件」：一行一个事件，给出它在表里的市场数、成交和流动性合计、整个事件的成交和未平仓量，以及成交最大的那个市场。":
    "Switch to “By event” for one row per event: how many of its markets are in the table, their combined volume and liquidity, the whole event's volume and open interest, and its top market by volume.",
  "点表头排序，再点一次反过来；没有读数的行永远排在最后。表头和市场名那一列是固定的，表在自己的框里滚动；手机上每行折成一张卡片，排序用下拉。":
    "Click a header to sort and click again to reverse; rows with no reading always sort last. The header row and the market-name column stay fixed while the table scrolls inside its own frame. On a phone each row folds into a card and sorting uses a dropdown.",
  "顶栏下面的筛选条选品类、时间窗、最小金额和只看自选，和首页是同一份，换页还在；表的工具条上搜市场名、事件名、slug。默认不显示 24 小时成交不到 $1,000 的市场和几分钟一轮的短周期盘，两个开关可以把它们放出来。筛选和排序都写在地址里，链接发给别人打开是同一张表。":
    "The filter bar under the top bar sets the category, window, minimum size and “Watchlist only”. It is the same one as on the home page and stays as you move between pages. The table's own toolbar searches by market name, event name or slug. Markets with under $1,000 of 24-hour volume and the short-window markets that run for a few minutes are hidden by default; two switches bring them back. Filters and sorting are written into the address, so a shared link opens the same table.",
  "点市场名前面的 ☆ 加自选，再在筛选条上开「只看自选」。自选只存在这台设备的浏览器里，不用登录，不会上传，也不会发通知（要通知用个人监控规则）。":
    "Click the ☆ in front of a market name to add it to your watchlist, then turn on “Watchlist only” on the filter bar. The watchlist lives only in this device's browser: no login, nothing uploaded, and no notifications (use a personal monitoring rule for those).",
  "「列」里勾选要看的列（4 小时涨跌、7 天成交、量比、累计成交、价差、未平仓量 1 小时和 4 小时变化、事件未平仓量默认不显示；筛选条上选的那个时间窗的涨跌、正在按它排序的那一列会自己显示出来），行高可以在紧凑和舒适之间切；这两样也只记在这台设备上。手机上的卡片另外默认少放四项（1 小时和 7 天涨跌、流动性、未平仓量 24 小时变化），也在「列」里勾回来。市场名点进市场卡，事件名点进事件页。":
    "Under “Columns”, tick the columns you want (4-hour change, 7-day volume, volume ratio, total volume, spread, 1-hour and 4-hour open-interest change and event open interest are hidden by default; the change column of the window picked on the filter bar and the column the table is sorted by show on their own), and switch the row height between compact and comfortable; both are remembered on this device only. On a phone the cards leave out four more fields by default (1-hour and 7-day change, liquidity, 24-hour open-interest change); tick them under “Columns” to bring them back. A market name opens its market card, an event name opens the event page.",
  "会员（付费和开发者）可以点「列」旁边的「导出 CSV」：导出的是筛选之后的全部行（不只是这一页显示的），按现在的排序，只含显示的列。别的总表都有同一个按钮。文件开头带 BOM，Excel 直接打开不乱码；价格和比例写成小数（0.12 是 12¢ 或 12%），金额是美元，时间是 UTC，空格是没有读数；开头是 = + - @ 的文字前面加了一个单引号，免得被表格软件当成公式。":
    "Members (paid and developer) can click “Export CSV” next to “Columns”: it exports every filtered row (not only the ones on screen), in the current sort, with just the visible columns. Every other table has the same button. The file starts with a BOM so Excel opens it without garbled text; prices and ratios are decimals (0.12 is 12¢ or 12%), amounts are in dollars, times are UTC, and an empty cell means no reading; text starting with =, +, - or @ gets a leading apostrophe so spreadsheet software doesn't read it as a formula.",
  "有的数下面有一根细条，帮眼睛在一列里比大小，别的总表也一样：灰条是金额（成交、未平仓量、敞口、市值），以中间为 0 的绿红条是净流和盈亏，0–100% 的灰条是概率和评分（50% 处有一道缺口），两段的条是两边各占多少（蓝是第一个结果，也就是价格那一列的结果，橙是另一个；买入占比是绿的买入、红的卖出）。刻度是这张表筛选之后的全部行，换排序不变；画浅的条是只读到一部分的数，是下限。":
    "Some numbers have a thin bar under them to help the eye compare down a column, and the other tables work the same way: grey bars are amounts (volume, open interest, exposure, market value), green and red bars centred on zero are net flows and profit or loss, grey 0–100% bars are probabilities and scores (with a notch at 50%), and two-part bars show how much is on each side (blue is the first outcome, the one in the price column, and orange the other; buy share is green buys and red sells). The scale is every filtered row in the table, so changing the sort does not change them; a light bar is a figure read only in part, a lower bound.",
  "涨跌写的是价格差，不是百分比：+4.2¢ 是价格涨了 4.2 美分，也就是概率涨了 4.2 个百分点。只有金额的变化（未平仓量）才写百分比。±0.5¢ 以内显示成灰色。":
    "Change is a price difference, not a percentage: +4.2¢ means the price rose 4.2 cents, which is 4.2 percentage points of probability. Only changes in dollar amounts (open interest) are written as percentages. Anything within ±0.5¢ is shown in grey.",
  "「—」是没有读数，不是 0：上游没给；市场不在前 500 名，所以没有未平仓量；刚进表还没攒够一个整点小时；持仓快照超过 3 小时。本站开始记录之前的时段，走势线不画。":
    "“—” means no reading, not zero: the upstream did not provide it; the market is outside the top 500, so it has no open interest; it entered the table less than one full clock hour ago; the holdings snapshot is older than 3 hours. Trend lines are not drawn for the time before this site started recording.",
  "大单净流只看得到单笔 $2,000 以上的主动成交，更小的成交不在里面；正数是净流向价格列那个结果，不等于价格会往那边走。聪明钱只覆盖本站的聪明钱池，两边仓位差不多大的对冲钱包不计。":
    "Net flow only sees taker fills of $2,000 or more; smaller fills are not in it. A positive number is net flow toward the outcome in the price column, which does not mean the price will move that way. Smart money covers only this site's smart-money pool, and hedged wallets with similar positions on both sides are left out.",
  "量比是 24 小时成交除以 7 日日均（7 日成交 ÷ 7），最大 7 倍。24 小时成交不到 $10,000 的和上线不满 7 天的市场，倍数说明不了什么或者是虚高的：灰字显示，不参与排序，也不上首页的放量榜。首页的放量榜另外只列现价在 5¢ 到 95¢ 之间的市场，同一个事件一个。":
    "The volume ratio is 24-hour volume divided by the 7-day daily average (7-day volume ÷ 7), at most 7 times. For markets with under $10,000 of 24-hour volume or listed for less than 7 days the multiple says little or is inflated: it is shown in grey, left out of sorting and kept off the Volume surge list on the home page. The Volume surge list on the home page also shows only markets priced between 5¢ and 95¢, one per event.",
  "负风险盘（一个事件下几个互斥的结果）的未平仓量读数会跟着价格动：灰字显示，不参与排序，也不计入合计。这类市场看事件的未平仓量。":
    "A negative-risk market (one of several mutually exclusive outcomes of an event) has an open-interest reading that moves with price: it is shown in grey, left out of sorting and not counted in the totals. For these markets, read the event's open interest.",
  "全部是研究读数，不是信号：这一页不发告警、不进战绩，也不改任何钱包的评分。":
    "Everything here is a research reading, not a signal: this page sends no alerts, is not part of any record and changes no wallet's score.",
  // -------- 品类看板(/category,2026-11-11)。板块名「品类看板」的译文在 category 分片。
  "钱在哪些品类——再点进一个品类，看它自己的指标、异动、鲸鱼、聪明钱和结算。":
    "Which categories the money sits in — then open one category for its own figures, movers, whales, smart money and settlements.",
  "品类表：一个品类一行，写它在这一轮快照里有几个市场和事件、24 小时成交和占全部的比例、未平仓量（这两样都和 24 小时前那个整点比），还有 24 小时涨跌家数、单笔 $2,000 以上的大单成交、聪明钱持仓市值和这个品类成交最大的市场。":
    "The category table: one row per category with its market and event counts in the current snapshot round, 24-hour volume and its share of the total, and open interest (both against the clock hour 24 hours earlier), plus the 24-hour up/down count, large trades of $2,000 or more per fill, smart-money position value and the category's top market by volume.",
  "「各品类走势」（品类表上面）：一个品类一张小卡，顺序和表一样。柱子是近 30 个 UTC 日每天单笔 ≥$2k 的成交，线是近 7 天每个整点拍下的事件未平仓量，卡上写 30 天合计、现在的未平仓量和 7 天的变化。默认「同一刻度」，同一个指标所有卡一把尺，高低直接比；切到「各自刻度」每张卡按自己的读数撑满，看形状。":
    "“Category trends” (above the category table): one small card per category, in the table's order. The bars are each UTC day's volume from fills of $2k or more over the last 30 days, the line is event open interest recorded at every clock hour over the last 7 days, and the card shows the 30-day total, the current open interest and its 7-day change. “Shared scale” is the default, one scale per figure across every card so heights compare directly; switch to “Own scale” to stretch each card to its own readings and see the shape.",
  "一个品类一页：最上面六格（24 小时成交、未平仓量、市场数、涨跌家数、大单成交、聪明钱持仓），下面是这个品类的异动榜和放量榜、聪明钱押得最重的市场、鲸鱼动作流、热力图、未来 24 小时要截止或开赛的市场。":
    "One page per category: six figures at the top (24-hour volume, open interest, market count, up/down count, large trades, smart-money holdings), then the category's Movers and Volume surge, the markets smart money holds most heavily, the Whale feed, the heat map and the markets that end or start in the next 24 hours.",
  "24 小时成交、未平仓量和大单成交三格下面各有一条近 24 小时的小走势：前两样是每个整点拍下的这个品类的合计，最后接上这一轮快照的数；大单是每个整点小时一根柱，没读全的小时画浅。市场数、涨跌家数和聪明钱持仓没有历史读数，不画。":
    "Under 24-hour volume, open interest and large trades there is a small 24-hour trend: the first two are this category's totals captured at each clock hour, ending with the current snapshot's figure; large trades are one bar per clock hour, lighter for an hour not read in full. Market count, up/down and smart-money holdings have no history, so they have no trend.",
  "再往下是这个品类的成交额历史（每天单笔 ≥$2k 的成交一根柱，分三档；品类跟着事件走，事件还没查到品类的市场不算进任何品类）、近 7 天结算的市场（结果、累计成交、输的一边还有多少人拿着、多少建仓成本归了零）、二级品类（这个品类的市场按 Polymarket 的二级标签分），最后是这个品类在全市场总表里按 24 小时成交排的头几十行。":
    "Further down are the category's volume history (one bar a day of fills of $2k or more, in three tiers; the category follows the event, and a market whose event has no category yet counts toward none), the markets settled in the last 7 days (outcome, all-time volume, how many holders on the losing side were still holding and how much entry cost went to zero), the subcategories (the category's markets split by Polymarket's second-level tags), and last the category's top rows by 24-hour volume from All markets.",
  "品类表点表头排序，点品类的名字进它自己的一页；首页「品类资金分布」标题条右边的「品类看板」也到这里。":
    "Click a header in the category table to sort, and a category name to open its own page; “Category boards” at the right of the title bar of Money by category on the home page leads here too.",
  "品类页的页头下面有一排品类，点一个直接换过去；换品类不改你在别的页上选的品类。顶栏下面的筛选条这一页只管时间窗和最小金额：异动榜、热力图、动作流和总表预览跟着变，六格指标、聪明钱持仓、成交额历史、近期结算和二级品类不跟着变。":
    "Under the heading of a category page is a row of categories: click one to switch straight to it. Switching does not change the category you picked on other pages. On this page the filter bar under the top bar sets only the window and minimum size: Movers, the heat map, the Whale feed and the table preview follow it, while the six figures, smart-money holdings, the volume history, recent settlements and subcategories do not.",
  "放量榜的「在总表里按量比排」、未来 24 小时的「往后 7 天」和总表预览的「看全部」都带着这个品类去全市场总表和日历；聪明钱持仓的「看全部持仓」去持仓页（那一页不按品类分）。页面每 60 秒自己刷新。":
    "“Rank by volume ratio in All markets” under Volume surge, “Next 7 days” on the next-24-hours panel and “See all” on the table preview carry the category to All markets and the calendar; “See all holdings” goes to the holdings page, which is not split by category. The page refreshes itself every 60 seconds.",
  "口径：只算最近一轮行情快照里的市场（24 小时成交最大的 1,000 个），所以每个品类的合计都比 Polymarket 上这个品类的全部小。品类是 Polymarket 给事件打的标签，没有标签的归在「其他」。":
    "Scope: only the markets in the latest market snapshot count (the 1,000 with the most 24-hour volume), so each category's totals are smaller than the whole category on Polymarket. The category is the tag Polymarket puts on an event; markets without one go under “Other”.",
  "未平仓量是事件的读数，同一个事件只算一次。「较 24h 前」是和 24 小时前那个整点拍下的同一种合计比：本站记录不满一天、那个整点没拍到、或者最近一轮快照没读完，就是「—」，不是 0。":
    "Open interest is the event's reading, and each event counts once. “vs 24h ago” compares with the same total recorded at the clock hour 24 hours earlier: when this site has less than a day of records, that hour was not captured or the latest snapshot round did not finish, it shows “—”, not 0.",
  "大单是单笔 $2,000 以上的主动成交的买卖合计，不是净流：几个市场的净流加在一起说明不了方向。聪明钱只覆盖本站的聪明钱池，两边仓位差不多大的对冲钱包不算。":
    "Large trades are the buys and sells of taker fills of $2,000 or more added together, not net flow: adding up the net flow of several markets says nothing about direction. Smart money covers only this site's smart-money pool, and hedged wallets with about equal positions on both sides are left out.",
  "近期结算只记累计成交 $100,000 以上、一边结成 1 一边结成 0 的市场；输家人数和成本来自上游列出的输的一边前 100 名持有人，名单满了的写「≥」，只是下限。":
    "Recent settlements record only markets with $100,000 or more of all-time volume that settled one side at 1 and the other at 0. Loser counts and cost come from the losing side's top 100 holders as the upstream lists them; a full list is marked “≥” and is only a lower bound.",
  "品类资金分布标题条右边的「品类看板」打开每个品类自己的一页：指标、异动、聪明钱持仓和近期结算都只看这个品类。":
    "“Category boards” at the right of the Money by category title bar opens a page for each category, where the figures, movers, smart-money holdings and recent settlements cover that category only.",
  // -------- 热力图(/heatmap,2026-11-11)。板块名「热力图」的译文在 heatmap 分片。
  "钱在哪里、往哪边走——一块一个市场按品类分组，下面是每个品类每小时、每天的成交和大单。":
    "Where the money is and which way it moves — a tile per market grouped by category, and below it each category's volume and large trades per hour and per day.",
  "市场热力图：一块一个市场，按品类分组（选了品类就按二级品类分），最多 150 块。面积是 24 小时成交或未平仓量，颜色是筛选条上那个时间窗里的价格变化或未平仓量变化；组的标题写着这一组的合计。":
    "Market heat map: a tile per market, grouped by category (by subcategory once a category is picked), up to 150 tiles. A tile is sized by 24-hour volume or open interest and colored by the change in price or open interest over the window on the filter bar; a group's title carries the group's total.",
  "品类 × 时间：一行一个品类（选了品类就是它的二级品类），一列一个整点小时（最近 48 小时，按你这台设备的时区）或一个 UTC 日（最近 30 天，到昨天为止），格子里是成交额或大单成交，最右边是这一行的合计；排不下的品类并成最后一行「其余」。":
    "Category × time: a row per category (per subcategory once a category is picked) and a column per clock hour (the last 48 hours, in this device's time zone) or per UTC day (the last 30 days, up to yesterday). The cells show volume or large trades and the right-hand column is the row's total; categories that do not fit are merged into a last row, “The rest”.",
  "热力图标题条上切面积（24h 成交 / 未平仓量）和颜色（价格 / 未平仓量变化）；点组的标题只看这个品类，点一块开它的市场卡，鼠标停在块上看全名和数。":
    "The heat map's title bar switches the size (24h volume / open interest) and the color (price / OI change). Click a group's title to show only that category, click a tile to open its market card, and hover a tile for its full name and figures.",
  "格子的标题条上切 48 小时 / 30 天和成交额 / 大单成交；点品类名只看这个品类，鼠标停在格子上看那一格的数。":
    "The grid's title bar switches between 48 hours / 30 days and Volume / Large trades. Click a category name to show only that category, and hover a cell for its figure.",
  "顶栏下面的筛选条四样都管：品类管两张图（选了品类就只看它，按二级品类分），只看自选只管热力图（格子一格说的是一个品类的全部），时间窗管热力图的颜色，最小金额管格子里的大单。首页和品类页热力图右上角的「完整热力图」到这里，从品类页过来的带着那个品类。页面每 60 秒自己刷新。":
    "All four controls of the filter bar under the top bar apply here: the category governs both charts (picking one shows only it, split by subcategory), “Watchlist only” governs only the heat map (a grid cell covers a whole category), the window sets the heat map's color and the minimum size sets the large trades in the grid. “Full heat map” at the top right of the heat map on the home page and on category pages leads here, carrying the category when it comes from a category page. The page refreshes itself every 60 seconds.",
  "口径：只算本站行情快照里的市场（24 小时成交最大的 1,000 个，不含短周期涨跌盘）。品类是 Polymarket 给事件打的标签，有事件、没有标签的归在「其他」；本站还没查过品类的事件哪个品类都不算。":
    "Scope: only the markets in this site's market snapshot count (the 1,000 with the most 24-hour volume, leaving out short-window up/down markets). The category is the tag Polymarket puts on an event; events without a tag go under “Other”, and events whose category this site has not looked up yet count toward no category.",
  "未平仓量每小时读一次，只有成交前 500 名的市场有；负风险盘的读数跟着价格动，和别的市场比不了，按未平仓量画的时候不画它们，按未平仓量变化上色的时候是灰的。未平仓量没有 7 天的变化，选 7 日时按 24 小时上色。":
    "Open interest is read hourly and only for the 500 markets with the most volume. A neg-risk market's reading moves with its price and cannot be compared with other markets, so such markets are left out when tiles are sized by open interest and are grey when tiles are colored by its change. Open interest has no 7-day change, so the 7d window colors by 24 hours.",
  "格子的颜色是每一行和它自己最多的那一格比，看的是一个品类什么时候热闹，不是品类和品类比大小（那个看合计）。斜纹是没有读数（引擎停过、那一轮快照没读完，或者本站还没开始记），不是 0；描琥珀色边的格子只读到一部分，数和合计是下限。":
    "A cell's color compares it with the largest cell in its own row: it shows when a category is busy, not how categories compare in size (the totals do that). Hatching means no reading (the engine was down, that snapshot round was not read in full, or this site had not started recording yet), not 0; a cell with an amber outline was read only in part, so it and the totals are lower bounds.",
  "48 小时那一档的成交和大单都只算进过行情快照的市场，成交是相邻两个整点那两轮快照的累计成交相减，中途掉出前 1,000 的市场那一小时不算；30 天的大单是本站每天把前一天全天单笔 $2,000 以上的成交读一遍的合计，连没进过快照的小市场也算，两档不是同一个口径。":
    "In the 48-hour view both volume and large trades count only markets that have been in the market snapshot, and volume is the difference in cumulative volume between the snapshot rounds at two adjacent clock hours, so a market that drops out of the top 1,000 midway is not counted for that hour. In the 30-day view, large trades come from this site's daily full read of the previous day's fills of $2,000 or more, which also counts small markets that never entered the snapshot, so the two views do not measure the same thing.",
  "大单是买卖合计，不是净流：几个市场的净流加在一起说明不了方向。全部是研究读数，不是信号：这一页不发告警、不进战绩，也不改任何钱包的评分。":
    "Large trades are buys and sells added together, not net flow: adding up the net flow of several markets says nothing about direction. Everything here is a research reading, not a signal: this page sends no alerts, does not enter the track record and changes no wallet's score.",
  "热力图标题条右边的「完整热力图」打开热力图页：最多 150 个市场按品类分组，能换面积和颜色，下面还有品类 × 时间的格子。":
    "“Full heat map” at the right of the heat map's title bar opens the heat map page: up to 150 markets grouped by category, with a choice of size and color, and a category × time grid below.",
  // -------- 结算与开赛日历(/calendar,2026-11-11)。板块名「结算与开赛日历」的译文在 calendar 分片。
  "往后 7 天什么要截止、哪些比赛要开赛——还有哪些市场卡在结算的哪一步。":
    "What ends and which games start over the next 7 days — and which markets are stuck at which stage of resolution.",
  "最上面四格：未来 24 小时和往后 7 天各有几个事件要截止或开赛，在挑战期的、被质疑的市场各几个。":
    "Four figures at the top: how many events end or start in the next 24 hours and in the next 7 days, and how many markets are in a challenge window or challenged.",
  "「结算潮」（四格下面）：往后 30 天每天截止或开赛的事件的未平仓量，按品类堆成柱子（这 30 天最多的 4 个品类各一层，其余是灰色的「其他」）。一天的数和表里那一天「未平仓量」那一列加起来一样。":
    "“Settlement wave” (under the four figures): the open interest of events ending or starting each day over the next 30 days, stacked by category (a layer each for the 4 largest over those days, the rest in grey “Other”). A day's figure matches the sum of that day's “Open interest” column in the table.",
  "「截止与开赛」：往后 7 天要截止的市场和要开赛的比赛。比赛看开赛时刻，别的市场看写明的截止时间；同一个事件同一天的几个市场并成一行，写最早的时刻、领先的结果、整个事件的 24 小时成交和未平仓量。":
    "“Ends & game starts”: markets that end and games that start in the next 7 days. Games use their start time and other markets their stated end time; markets of one event on the same day share a row with the earliest time, the leading outcome, and the whole event's 24-hour volume and open interest.",
  "「正在结算」：在挑战期（已有人提交了结果）、被质疑（首个提议被质疑，等重新提议）或交了 UMA 投票（重新提议又被质疑）的市场，按未平仓量排。本站跟踪结算进度的市场还写着那份提议是哪个结果、上游预计几点结算。":
    "“Being resolved”: markets in a challenge window (an outcome has been proposed), challenged (the first proposal was challenged and a new one is awaited) or at a UMA vote (the new proposal was challenged too), sorted by open interest. Markets whose resolution this site tracks also show which outcome was proposed and when upstream expects resolution.",
  "日期条选一天（今天、明天……一直到第 7 天），或者在结算潮上点那一天的柱子（手机上点两下），旁边切只看截止或只看开赛；默认按日期排，同一天里按未平仓量从大到小，点表头可以换。这几样都写在地址里。结算潮看得比表远，第 8 天以后的柱子只看不点。":
    "Pick a day on the date strip (today, tomorrow and so on up to the 7th day), or click that day's bar in the settlement wave (tap twice on a phone), and switch beside it between ends and game starts. Rows sort by day by default and by open interest, largest first, within a day; click a header to change it. All of this is written into the address. The settlement wave looks further ahead than the table: bars after the 7th day can be read but not clicked.",
  "顶栏下面的筛选条这一页只管品类和只看自选，两张表和四格指标都跟着变；时间窗和最小金额这一页没有，日历看的是往后，也不按单笔金额筛。":
    "On this page the filter bar under the top bar sets only the category and “Watchlist only”, and both tables and the four figures follow it. There is no window or minimum size here: the calendar looks ahead and does not filter by fill size.",
  "点名字在新标签页打开事件页（只有一个市场的打开市场卡）。页面每 60 秒自己刷新。":
    "Click a name to open the event page in a new tab (the market card when there is only one market). The page refreshes itself every 60 seconds.",
  "口径：只算最近一轮行情快照里的市场（24 小时成交最大的 1,000 个，不含几分钟一轮的短周期盘），更小的市场不在这里。日子按你这台设备的时区分，「今天」只算还没过去的部分。":
    "Scope: only the markets in the latest market snapshot count (the 1,000 with the most 24-hour volume, leaving out short-window markets that roll every few minutes), so smaller markets are not here. Days follow this device's time zone, and “Today” covers only the part still ahead.",
  "截止不等于结算：截止以后要有人提交结果，过了挑战期才算数，被质疑了还要更久。提议不是结果，挑战期内还能被质疑；本站的战绩和结算判定都不看它。":
    "Ending is not resolving: after a market ends someone has to propose the outcome, it only counts once the challenge window has passed, and a challenge makes it take longer. A proposal is not the result and can still be challenged during the window; this site's track record and resolution checks never read it.",
  "结算进度先看本站每 10 分钟查一次的 UMA 结算记录（只跟踪聪明钱持仓榜前列的市场），查过不到 30 分钟的才算；没有就看行情快照里 Polymarket 给的状态，它只分得出「有人提议」和「被质疑」，也没有那份提议和预计时刻。预计结算时刻是上游的估计，不是保证。":
    "The resolution stage comes first from the UMA resolution records this site checks every 10 minutes (it tracks only the markets near the top of the smart-money holdings board), and only a check from the last 30 minutes counts. Otherwise it comes from the status Polymarket gives in the market snapshot, which only tells “proposed” from “challenged” and carries no proposal or expected time. The expected resolution time is upstream's estimate, not a guarantee.",
  // -------- 尾盘年化与加总偏离(/yield,2026-11-11)。板块名的译文在 yield 分片;「全部是研究读数…」那条早就有了。
  "快定局的市场按卖一买进、拿到结算还能多拿几分，折成年化是多少——还有负风险事件买齐、卖齐和 $1 差多少。":
    "What a nearly decided market still pays if you buy at the ask and hold to resolution, as an annual rate — and how far buying or selling every outcome of a negative-risk event lands from $1.",
  "最上面四格：尾盘市场有几个（其中几个在结算）、年化 10% 以上的有几个、读到了几组负风险事件的加总、扣过手续费还有偏离的有几组和最大的那个。":
    "Four figures at the top: how many endgame markets there are (and how many are being resolved), how many annualize at 10% or more, how many negative-risk sums were read, and how many sets still show a gap after fees, with the largest one.",
  "「尾盘年化」：领先一边的展示价不低于 90¢、在收单、写明了截止时间的市场。每行写买进价（那一边的卖一）、扣过吃单手续费的收益、离截止还有多久、折成的单利年化、卖一挂了多少钱；名字下面标着是不是负风险盘、在不在结算、那份提议是不是领先的这一边。":
    "“Endgame yield”: markets whose leading side shows 90¢ or more, that are accepting orders and have a stated end time. Each row shows the entry (that side's ask), the return after the taker fee, the time left to the end, the simple annualized rate and how much is offered at the ask; tags under the name say whether it is a negative-risk market, whether it is being resolved and whether the proposal names the leading side.",
  "「尾盘收益曲线」（尾盘表上面）：表里的市场一个一个点，横轴离截止的天数、纵轴扣过手续费的年化，两根轴都是对数；面积是卖一往上 1¢ 以内挂着的钱，琥珀圈是提议被质疑、在 UMA 投票或者提议的是另一边。":
    "“Endgame yield curve” (above the endgame table): each market in the table is a point, days to end across and the annualized return after fees up, both axes logarithmic; area is the money offered within 1¢ of the best ask, and an amber ring marks a proposal that was challenged, is in a UMA vote or is for the other side.",
  "「加总偏离」：负风险事件里每个结果的 Yes 按卖一买齐要花多少、按买一卖齐能收多少，和 $1 差多少；「扣费后」扣掉每个结果的吃单手续费，取大的那一边。旁边是展示价的加总、领先的结果、整个事件的成交和未平仓量。":
    "“Set sums”: in a negative-risk event, what buying every outcome's Yes at the ask costs and what selling every one at the bid brings in, against $1; “After fees” takes off each outcome's taker fee and keeps the larger side. Beside it: the sum of displayed prices, the leading outcome, and the whole event's volume and open interest.",
  "尾盘表标题条上切离截止多久：1 天以上（默认）、7 天以上、全部（连已经过了截止、在等结算的也列）。两张表点表头都能换排序，默认分别按年化、按扣费后的偏离从大到小。这几样都写在地址里。":
    "Switch the time to end on the endgame table's title bar: 1 day+ (the default), 7 days+ or All (which adds markets past their end that are waiting to resolve). Click a header in either table to change the sort; by default they sort by annualized rate and by the after-fee gap, largest first. All of this is written into the address.",
  "顶栏下面的筛选条这一页只管品类和只看自选：品类两张表都管，只看自选只管尾盘表（加总是按事件的）；时间窗和最小金额这一页没有。":
    "On this page the filter bar under the top bar sets only the category and “Watchlist only”: the category applies to both tables, “Watchlist only” to the endgame table alone (the sums are per event). There is no window or minimum size here.",
  "点市场名在新标签页打开市场卡，点事件名打开事件页。页面每 60 秒自己刷新。":
    "Click a market name to open its market card in a new tab, or an event name for its event page. The page refreshes itself every 60 seconds.",
  "口径：尾盘表只算最近一轮行情快照里的市场（24 小时成交最大的 1,000 个，不含短周期盘）；买进价是行情快照里的卖一。卖一深度是本站每 10 分钟给年化最高的 300 个读一次盘口，只用 30 分钟以内的。":
    "Scope: the endgame table covers only the markets in the latest market snapshot (the 1,000 with the most 24-hour volume, without short-window markets), and the entry is the ask in that snapshot. Ask depth comes from this site reading the books of the 300 with the highest annualized rate every 10 minutes; only readings from the last 30 minutes are used.",
  "年化是单利，按写明的截止算：结算可能比截止晚（截止以后要有人提交结果，过了挑战期才算数），晚一天年化就低一截。离截止只剩几个小时的，一点差价就折出几千 % 的年化，所以默认只列 1 天以上的。":
    "The annualized rate is simple interest to the stated end: resolution can come later (after the end someone has to propose the outcome, and it only counts once the challenge window has passed), and every day late lowers it. A few hours from the end, a tiny spread annualizes into thousands of percent, so by default only markets at least a day out are listed.",
  "年化不是无风险收益：押错了一边会亏掉几乎全部本金，这个数不反映。提议不是结果，挑战期内还能被质疑。":
    "The annualized rate is not a risk-free return: if the leading side loses, almost all of the stake is gone, and this number does not show that. A proposal is not the result and can still be challenged during the challenge window.",
  "收益曲线上点大多沿着一条从左上到右下的线：离截止越近，同样的差价折出的年化越高。年化高、点又小的，多半只是卖一上挂着一点点；名字只写在挂着至少 $1K 的点里年化最高的 4 个旁边。加总表「扣费后」下面那根灰条以 0 为轴，往右是还有偏离，往左是被手续费吃掉了。":
    "On the yield curve most points lie along a line from top left to bottom right: the closer the end, the higher the same spread annualizes. A high figure on a small dot is usually only a little on offer at the ask; names are written only next to the 4 highest among points with at least $1K on offer. Under “After fees” in the sums table, the grey bar is centred on 0: to the right a gap is left, to the left the fees ate it.",
  "加总只看最优价，那一档的量可能很少；没有买一的结果按 0 算，所以卖齐是下限。允许以后再加选项的事件标了出来：加进来的选项赢了，一整套 Yes 就落空。读的是成交最大的 150 个负风险事件，每 10 分钟一轮。":
    "The sums use only best prices, and there may be little size at them; outcomes with no bid count as 0, so sell all is a lower bound. Events that allow new outcomes later are flagged: if an added outcome wins, a full set of Yes pays nothing. The 150 negative-risk events with the most volume are read every 10 minutes.",
  // -------- 事件总表(/events,2026-11-11)。板块名的译文在 events 分片;「全部是研究读数…」那条早就有了。
  "一行一个事件：整个事件的成交和未平仓量、有几个市场、谁领先——还有负风险事件加起来离 $1 多远。":
    "One row per event: the whole event's volume and open interest, how many markets it has, which outcome leads — and how far a negative-risk event's full set lands from $1.",
  "最上面四格：表里有几个事件（其中几个是负风险事件）、这些事件的 24 小时成交合计、未平仓量合计（几个事件有读数）、扣过手续费还有加总偏离的有几个和最大的那个。":
    "Four figures at the top: how many events the table holds (and how many are negative-risk), their combined 24-hour volume, their combined open interest (and how many events have a reading), and how many still show a set-sum gap after fees, with the largest one.",
  "每行一个事件：市场数、领先的结果和价格、加总偏离、整个事件的 24 小时成交、未平仓量、流动性和最早的截止。事件名下面写品类，负风险事件标「负风险」，以后还能再加选项的标「可再加选项」。":
    "Each row is an event: its number of markets, the leading outcome and its price, the set-sum gap, and the whole event's 24-hour volume, open interest, liquidity and earliest end. Under the name: the category, a “Neg-risk” tag on negative-risk events and “Open to new outcomes” on events that can still add outcomes.",
  "领先：负风险事件（几个互斥的结果，至多一个是 Yes）是展示价最高的那个结果；别的事件是表里 24 小时成交最大的那个市场价格高的一边，几个市场的事件下面再写是哪个市场。":
    "Leading: for a negative-risk event (several mutually exclusive outcomes, at most one resolves Yes), the outcome with the highest displayed price; for other events, the higher-priced side of the market with the most 24-hour volume in the table, with that market named underneath when the event has several.",
  "加总偏离：负风险事件把每个结果的 Yes 按卖一买齐、按买一卖齐，和 $1 差多少，扣过每个结果的吃单手续费，取大的那一边。和尾盘年化与加总偏离页是同一份读数。":
    "Set sums: how far buying every outcome's Yes at the ask, or selling every one at the bid, lands from $1 in a negative-risk event, after each outcome's taker fee, keeping the larger side. It is the same reading as the Endgame yield & set sums page.",
  "点表头换排序，默认按事件的 24 小时成交从大到小；工具条上的搜索框搜事件名、市场名和 slug。搜索词和排序都写在地址里。":
    "Click a header to change the sort; by default events sort by 24-hour volume, largest first. The search box on the toolbar matches event names, market names and slugs. The search and the sort are written into the address.",
  "顶栏下面的筛选条这一页只管品类和只看自选：事件里有一个市场在自选里就列出来；时间窗和最小金额这一页没有。":
    "On this page the filter bar under the top bar sets only the category and “Watchlist only”: an event is listed when one of its markets is on your watchlist. There is no window or minimum size here.",
  "点事件名在新标签页打开事件页，那里是这个事件每个市场的价格和盘口。页面每 60 秒自己刷新。":
    "Click an event name to open its event page in a new tab, with every market's price and order book. The page refreshes itself every 60 seconds.",
  "口径：表里是最近一轮行情快照（24 小时成交最大的 1,000 个市场，每 5 分钟一轮，不含短周期盘）里至少有一个市场的事件。24 小时成交、未平仓量、流动性是 Polymarket 给的整个事件的数，含不在表里的市场。":
    "Scope: the table holds every event with at least one market in the latest market snapshot (the 1,000 markets with the most 24-hour volume, refreshed every 5 minutes, without short-window markets). 24-hour volume, open interest and liquidity are Polymarket's figures for the whole event, including markets not in the table.",
  "市场数：负风险事件有整组加总的，是那一组还开着的结果数（下面一行写表里有几个）；别的只数进了行情快照的市场，事件里更冷门的市场不算。":
    "Markets: for a negative-risk event with a set sum, the number of outcomes still open in that set (the line below says how many are in the table); otherwise only markets in the market snapshot count, and the event's quieter markets are left out.",
  "加总只看最优价，那一档的量可能很少；没有买一的结果按 0 算，所以卖齐是下限。整组读数是本站每 10 分钟读一次的（成交最大的 150 个负风险事件），只用 30 分钟以内的；别的负风险事件这一列是「—」，领先的也只在表里的市场里挑。":
    "The sums use only best prices, and there may be little size at them; outcomes with no bid count as 0, so sell all is a lower bound. Full-set readings come from this site every 10 minutes (the 150 negative-risk events with the most volume), and only those from the last 30 minutes are used; other negative-risk events show “—” in that column, and their leader is picked from the markets in the table only.",
  // -------- 鲸鱼排行(/whales,2026-11-11)。板块名的译文在 whales 分片;「全部是研究读数…」那条早就有了。
  "本站聪明钱池按评分排：近 7 天、近 30 天赚了多少，押着多少钱，主攻哪个品类；也能看 Polymarket 自己的盈利榜，和全站大单按金额、按钟点的分布。":
    "This site's smart-money pool ranked by score: what each wallet made over the last 7 and 30 days, how much it has at stake and which category it focuses on; plus Polymarket's own profit boards, and how the site's large trades split by size and by hour.",
  "大单金额分档（页面最上面）：Polymarket 全站单笔 $2,000 以上的主动成交，按单笔金额分 $2K–10K、$10K–50K、$50K–100K、$100K–1M、≥ $1M 五档，每档几笔、多少钱、占合计的多少，买入卖出加在一起。":
    "Large trades by size (at the top of the page): taker fills of $2,000 or more across all of Polymarket, split by trade size into five tiers ($2K–10K, $10K–50K, $50K–100K, $100K–1M, ≥ $1M), with the fills, the dollars and the share of the total in each, buys and sells together.",
  "鲸鱼时段热力（就在旁边）：一周 7 天 × 24 个钟点，每一格是这个钟点的大单金额，按你这台设备的时区折，看大单都在一周里的什么时候成交。默认是 4 周平均，也可以切到近 7 天，一格就是那一个小时。":
    "Whale hours (right beside it): the 7 days × 24 hours of a week, each cell the large-trade dollars in that hour, in your device's time zone, to show when in the week large trades happen. It is a 4-week average by default; switch to 7 days and each cell is that one hour.",
  "钱包分布（两块大单面板下面）：一个钱包一个点，横轴是近 30 天（或近 7 天）的盈亏，纵轴是胜率，点的面积是现在的敞口；蓝点是聪明钱池里的钱包，橙点是官方月榜（或周榜）上不在池里的钱包。一眼看出谁赚得多、谁赢得稳、谁现在押得重。":
    "Wallet map (under the two large-trade panels): one dot per wallet, with 30-day (or 7-day) P/L across, win rate up the side and the dot's area its current exposure; blue dots are smart-money pool wallets, orange dots wallets on the official monthly (or weekly) board that are not in the pool. It shows at a glance who made the most, who wins most steadily and who has the most at stake now.",
  "池内钱包：聪明钱池里每个钱包一行：评分、近 7 天和近 30 天的盈亏、一条 30 日走势（近 30 天的累计净盈亏，一天一个点，赚了绿、亏了红）、历史净盈亏、全口径盈亏、胜率（下面是已结算的市场数）、ROI、当前敞口（下面是几个仓）、主攻品类（下面是它占的份额），最后是它在哪几张官方榜上排第几。":
    "Pool wallets: one row per wallet in the smart-money pool: score, P/L over the last 7 and 30 days, a 30-day trend (cumulative net P/L over the last 30 days, one point a day, green for a gain and red for a loss), net P/L to date, all-in P/L, win rate (with the number of settled markets below), ROI, exposure (with the number of positions below), main category (with its share below), and last, where it ranks on the official boards.",
  "官方榜：Polymarket 自己的日、周、月、总盈利榜前 100 名，每行是名次、钱包、这段时间的盈利、成交份数、本站怎么看它（白名单、池内、候选、没跟踪）和评分；池内的钱包再带上当前敞口和主攻品类。":
    "Official boards: the top 100 of Polymarket's own daily, weekly, monthly and all-time profit boards. Each row has the rank, the wallet, its profit over the period, the shares it traded, how this site sees it (whitelist, in pool, candidate, not tracked) and its score; pool wallets also show exposure and main category.",
  "官方榜上成交是 0 的行标「未交易（赎回或转入）」：这段时间没有买卖，盈利来自赎回早先的仓位或者转入，默认排在最后；工具条上的「未交易的按名次排」切回官方顺序，这个选择也写在地址里。":
    "Official-board rows with a volume of 0 are marked “No trades (redeemed or transferred)”: they made no trades this period and the profit comes from redeeming earlier positions or from transfers in, so they are listed last by default. “Rank no-trade rows too” in the toolbar restores the official order, and the choice is kept in the address.",
  "最上面四格跟着这一档变：池内钱包是钱包数（其中白名单）、当前敞口合计、近 7 天赚和亏的钱包数、上了官方榜的钱包数（其中周榜）；官方榜是榜上钱包数、在本站池子里的、候选和这些钱包的盈利合计。":
    "The four figures at the top follow the view: for pool wallets, the number of wallets (and how many are whitelisted), total exposure, how many wallets are up and down over 7 days, and how many are on an official board (and how many on the weekly one); for an official board, the wallets on it, how many are in this site's pool, the candidates and their combined profit.",
  "表上面的切换选看哪一档；点表头换排序，池内钱包默认按评分从高到低，官方榜按名次。工具条上的搜索框搜名字，或者 0x 开头的地址。看哪一档、搜索词和排序都写在地址里。":
    "The switch above the table picks the view; click a header to change the sort: pool wallets sort by score, highest first, and official boards by rank. The search box on the toolbar finds a name or an address starting 0x. The view, the search and the sort are all written into the URL.",
  "顶栏下面的筛选条：品类只管池内钱包那一档，按主攻品类筛，没有仓的钱包不算在任何一个品类里（官方榜和两块大单面板是全站的，不分品类）；时间窗管大单金额分档看哪一段；最小金额管鲸鱼时段热力从多大的单子算起。这一页没有只看自选。":
    "The filter bar under the top bar: Category applies to the pool wallets view only and filters by main category, and a wallet with no positions is in no category (the official boards and the two large-trade panels are site-wide and have no categories); Window sets the span of Large trades by size; Minimum size sets the smallest trade Whale hours counts. This page has no Watchlist only.",
  "鲸鱼时段热力右上角切「4 周平均」或「近 7 天」；鼠标停在格子上看这一格的数。":
    "The switch at the top right of Whale hours picks “4-week avg” or “7 days”; hover a cell to see its figure.",
  "钱包分布右上角切画哪些钱包（池内、官方榜、两个都看）和盈亏看近 7 天还是近 30 天；鼠标停在点上看这个钱包的盈亏、胜率、敞口和主攻品类，点一下（手机上点两下）在新标签页打开钱包档案。它画的是整个池子和整张榜，不跟筛选条和搜索走。":
    "The switches at the top right of Wallet map pick which wallets to draw (in pool, official boards, both) and whether P/L covers 7 or 30 days; hover a dot for the wallet's P/L, win rate, exposure and main category, and click it (tap twice on a phone) to open the wallet dossier in a new tab. It draws the whole pool and the whole board and does not follow the filter bar or the search.",
  "点钱包在新标签页打开钱包档案。页面每 60 秒自己刷新。":
    "Click a wallet to open its dossier in a new tab. The page refreshes itself every 60 seconds.",
  "评分是本站的评分，告警和信号按它挑钱包。盈亏和胜率是本站的战绩缓存（净盈亏和 Polymarket 个人主页的盈亏曲线是同一个数，不扣手续费）：每天补池子时重读榜上的钱包，别的钱包在有人打开它的档案、自测，或者它出现在大单流里时重读。":
    "The score is this site's own; alerts and signals pick wallets by it. P/L and win rate come from this site's cached track record (net P/L is the same figure as the P/L curve on the wallet's Polymarket profile, before fees): the daily pool top-up re-reads the wallets on the boards, and other wallets are re-read when someone opens their dossier or self-test, or when they show up in Large trades.",
  "近 7 天、近 30 天：Polymarket 盈亏曲线的最新一点减去 7 天、30 天前那一点，和战绩同一次读数；读数超过 36 小时的写着是什么时候读的。曲线不够长、或者这个钱包的战绩还没按新口径重读过，是「—」。":
    "7 and 30 days: the newest point of Polymarket's P/L curve minus the point 7 or 30 days earlier, in the same read as the track record; a reading older than 36 hours says when it was taken. If the curve is too short, or the wallet's track record has not been re-read since this was added, it shows “—”.",
  "当前敞口：最新一张持仓快照（每小时一拍，做市商不拍）里还开着的仓的现值合计；仓太多、只读到现值最大的 200 个时写成「≥」，是下限。主攻品类是现值最大的那个品类，按市场所在事件的品类算。":
    "Exposure: the current value of the open positions in the latest holdings snapshot (taken hourly, market makers excluded); when a wallet has too many positions and only the 200 largest were read, it is written with “≥” as a lower bound. The main category is the one holding the most position value, by the category of each market's event.",
  "两块大单面板读本站的大单资金流小时桶，和首页「大单成交 24h」同一份，全站所有市场都在。只算读全了的整点小时，所以「1h」是最近一个读全的整点小时，不是滚动的 60 分钟；有小时没读全（引擎停过）时数前面写「≥」，是下限。$100K、$1M 这两档是 2026-11-11 才开始分的，更早的小时不在分档表里，页面写着从哪个小时起；热力图不受影响。":
    "The two large-trade panels read this site's hourly whale-flow buckets, the same source as “Large trades, 24h” on the home page, covering every market. Only clock hours read in full count, so “1h” is the last clock hour read in full, not a rolling 60 minutes; when some hours were not read in full (the engine was down), the figures carry “≥” as lower bounds. The $100K and $1M tiers have only been split since 2026-11-11, so earlier hours are not in the size table, and the page says from which hour; the hours grid is not affected.",
  "官方榜每 10 分钟读一次。日、周、月榜的盈利是这段时间的账面变化（已实现加浮动，扣掉出入金），总榜是历史已实现盈亏；成交是份数，不是美元；名次可以并列。自动生成的名字（地址加后缀）不显示。":
    "The official boards are read every 10 minutes. On the daily, weekly and monthly boards, profit is the marked change over the period (realized plus unrealized, net of deposits and withdrawals); on the all-time board it is realized P/L to date. Volume is in shares, not dollars, and ranks can tie. Auto-generated names (an address plus a suffix) are not shown.",
  // -------- 未平仓量(/oi,2026-11-11)。页面上的字在 oi 分片。
  "还留在 Polymarket 里的钱：全站怎么走、每天进出多少，前 500 个市场里谁在进钱、谁在撤钱，是新钱进场还是只是换手。":
    "The money still sitting in Polymarket: how the site-wide figures move and how much comes in or goes out each day, which of the 500 most traded markets are taking money in and which are letting it out, and whether it is new money or just changing hands.",
  "最上面四格：全站未平仓量、PUSD 总量（Polymarket 的美元抵押代币一共有多少），各带所选时间窗里的增减；列出的二元市场有几个、未平仓量占全站多少；这些市场这一段加起来进出多少，各有几个新钱进场、资金撤出、只是换手。":
    "The four figures at the top: site-wide open interest and the PUSD supply (how much of Polymarket's dollar collateral token exists), each with its change over the selected window; how many binary markets are listed and what share of the site's open interest they hold; and how much these markets took in or let out together over the span, with how many read as new money, money out and changing hands.",
  "全站未平仓量和 PUSD 总量两格下面各有一条近 24 小时的小走势（10 分钟一个读数，没读到的地方断开），鼠标移上去或者点一下看某一小时最后一个读数。":
    "Site-wide open interest and PUSD supply each have a small 24-hour trend under them (a reading every 10 minutes, broken where there was no reading); hover or tap to see the last reading in an hour.",
  "「全站走势」两张图：全站未平仓量和 PUSD 总量。上面一条线是读数，下面的柱是每一段的净变化（这一段最后一个读数减上一段最后一个读数，涨绿跌红）；近 24 小时一小时一根，近 7 天、近 30 天一天一根，读数满 30 天以后多一档「全部」。":
    "The two “Site-wide trend” charts: site-wide open interest and the PUSD supply. The line on top is the reading and the bars below are each period's net change (its last reading minus the previous period's last reading, green up and red down); “24 hours” has one bar per hour, “7 days” and “30 days” one per day, and once there are 30 days of readings an “All” option appears.",
  "「按品类」：下面那张表里的市场按品类加，各品类未平仓量多少、占这些市场的多少，这一段增减多少，有几个市场新钱进场、几个资金撤出。":
    "“By category”: the markets in the table below added up by category, with each category's open interest, its share of these markets, its change over the span, and how many of its markets read as new money and as money out.",
  "市场表：成交前 500 名里读数新鲜的二元市场，一行一个：未平仓量、这一段增减多少（金额和百分比）、这一段成交多少、增减 ÷ 成交，和读法（新钱进场、只是换手、资金撤出、两者都有）。":
    "The market table: one row per binary market among the 500 most traded with a fresh reading: open interest, its change over the span (in dollars and percent), the volume over the span, change ÷ volume, and the reading (new money, changing hands, money out or mixed).",
  "市场表最后一列是近 24 小时每个整点本站读到的未平仓量（只看形状，涨了是绿线、跌了是红线，没读到的整点断开）。":
    "The market table's last column is the open interest this site read at each hour of the last 24 hours (shape only: a green line went up, a red one went down, and an hour with no reading is a gap).",
  "顶栏下面的筛选条这一页读品类、时间窗和只看自选：时间窗管指标条上的增减、品类表和市场表（和 1 小时、4 小时、24 小时、7 天前比）；品类和只看自选只管市场表和指标条里的市场合计，全站的两个数和品类表不跟它们走。点品类表里的品类名和在筛选条里选是一回事。":
    "On this page the filter bar under the top bar uses Category, Window and “Watchlist only”: Window sets how far back the changes on the figures strip, the category table and the market table look (1 hour, 4 hours, 24 hours or 7 days ago); Category and “Watchlist only” apply just to the market table and the market totals on the figures strip, and the two site-wide figures and the category table do not follow them. Clicking a category name in the category table is the same as picking it in the filter bar.",
  "走势图上面的切换选看多久，两张图一起换；把鼠标放在图上（或者点一下图再按左右方向键）逐段看那一段最后一个读数和比上一段多了少了多少。":
    "The switch above the charts picks the span for both charts at once; hover a chart (or click it and use the left and right arrow keys) to step through the periods and see each one's last reading and how much it rose or fell from the one before.",
  "市场表点表头换排序，默认按这一段的增减从大到小；搜索框按标题、事件名或 slug 找。排序和搜索词写在地址里。点市场名在新标签页打开市场卡。页面每 60 秒自己刷新。":
    "Click a header in the market table to change the sort; by default it sorts by the change over the span, largest first. The search box finds markets by title, event name or slug. The sort and the search are written into the URL. Click a market name to open its market card in a new tab. The page refreshes itself every 60 seconds.",
  "想在未平仓量大进大出时收到通知：点页头的「未平仓量提醒」，在「我的 → 监控规则」选好和多久以前比（1、4 或 24 小时）、变动多少和方向再保存（要登录）。读数和这一页同一份：每小时一次、只有成交前 500 名、负风险市场不看，变动不到 $10,000 的不算。":
    "To be told when open interest moves sharply: click “OI alert” in the page header, then under My account → Monitoring pick how far back to compare (1, 4 or 24 hours), the size of the change and the direction, and save (sign-in required). The readings are the same as on this page: once an hour, only the 500 most traded markets, negative-risk markets left out, and a change under $10,000 does not count.",
  "口径：全站未平仓量是 Polymarket 给的全站读数，PUSD 总量是链上的 totalSupply，本站各每 10 分钟读一次存下来；上游只给现在，所以走势从本站开始记录的那一刻起。按天的柱按这台设备的时区分日子（「全部」按 UTC 日）。":
    "Scope: site-wide open interest is Polymarket's own site-wide reading and the PUSD supply is the on-chain totalSupply, each read and stored by this site every 10 minutes; upstream gives only the present, so the trend starts when this site started recording. Daily bars follow this device's time zone (“All” uses UTC days).",
  "PUSD 总量包括钱包里没下注的现金和锁在仓位里的抵押金，所以它的增减大致是平台整体的资金进出；未平仓量只是锁在仓位里的那一部分。":
    "The PUSD supply includes both the cash sitting unbet in wallets and the collateral locked in positions, so its changes roughly track money coming into and leaving the platform as a whole; open interest is only the part locked in positions.",
  "市场的未平仓量是本站每小时给成交前 500 名各读一次的；增减是最新读数减去所选时间窗以前那一小时的读数，那一小时本站没读到就是「—」。负风险市场的读数跟着价格动，不列，只在表底写有几个；短周期盘不读。":
    "Market open interest is read by this site once an hour for each of the 500 most traded markets; the change is the latest reading minus the reading from the hour one window earlier, and “—” when this site did not read the market in that hour. Negative-risk markets have readings that move with the price, so they are not listed, only counted at the foot of the table; short-window markets are not read.",
  "读法和市场脉搏的未平仓量榜是同四种、同几条线，但这里按小时、成交是 Polymarket 记的所有成交（行情快照里的累计成交两头相减），那边按天、只算单笔 ≥$2k 的。做市商拆出来的库存也算未平仓量：涨了说明有钱锁进来，不说明有人在押哪一边。":
    "The readings are the same four, with the same lines, as the open-interest board on Market Pulse, but this page works by hour and its volume is every trade Polymarket recorded (the cumulative volume in the market snapshot at one end minus the other), while that board works by day and counts only trades of $2k or more. Inventory that market makers split from collateral counts as open interest too: a rise means money was locked in, not that anyone is betting on a side.",
  // -------- 资金流向(/flow,2026-11-11)。页面上的字在 flow 分片。
  "大单的钱往哪去：全站的主动买入和卖出怎么走，聪明钱和新钱包在买还是在卖，哪些品类、哪些市场在进钱，两边各押了多少。":
    "Where large-trade money goes: how taker buying and selling moves across the site, whether smart money and fresh wallets are buying or selling, which categories and markets take money in, and how much sits on each side.",
  "最上面四格：所选时间窗里全站的大单买卖合计和笔数、大单里买入占多少（买入比卖出多或少多少），聪明钱、新钱包各自的净买入。":
    "The four figures at the top: the site's large trades over the selected window, in dollars and fills; the share of them that were buys (and how far buys ran ahead of or behind sells); and the net buys of smart money and of fresh wallets.",
  "「全站买卖走势」：买入朝上（绿）、卖出朝下（红）的对开柱，可以切着看大单、聪明钱、新钱包三层；近 24 小时、近 7 天一小时一根，近 30 天一天一根，记录满 30 天以后多一档「全部」；柱下面一格是这一段的累计净买入，每根的买入减卖出从左往右一路加，在 0 上面是到那一根为止买得比卖得多。":
    "“Site-wide buys and sells”: mirrored bars with buys going up (green) and sells going down (red), switchable between the large-trade, smart-money and fresh-wallet layers; “24 hours” and “7 days” have a bar per hour, “30 days” a bar per day, and once there are 30 days of records an “All” option appears. The panel under the bars is the running net buying over the range: each bar's buys minus sells added up from left to right, so above 0 means more was bought than sold up to that bar.",
  "「按品类」：下面那张表里的市场按品类加，各品类大单买卖多少、占全站多少、买入占比和净买入，聪明钱、新钱包的净买入；表脚是没列进市场表的几份（掉出前 1,000 名的市场、不在快照字典里的小市场、短周期涨跌盘）和全站合计。":
    "“By category”: the markets in the table below added up by category, with each category's large trades, their share of the site, the buy share and net buys, and the net buys of smart money and fresh wallets; the footer holds what the market table leaves out (markets out of the top 1,000, smaller markets outside the snapshot dictionary, short-window up/down markets) and the site total.",
  "市场表两种看法。「资金流向」：每个市场这一段的大单净流（正数是流向第一个结果）、买卖合计和笔数、买入占比，聪明钱和新钱包的净流。「多空比」：聪明钱两边的持仓市值和人数、聪明钱占比、大单流向占比，和点了才读的前 100 名持有人两边的现值。":
    "The market table has two views. “Money flow”: each market's large-trade net flow over the span (positive means toward the first outcome), its buys and sells in dollars and fills, the buy share, and the net flow of smart money and fresh wallets. “Long/short”: smart money's holdings on each side by value and wallet count, the smart-money share, the large-trade flow share, and the current value of the top 100 holders on each side, read only when you click.",
  "页尾「大单每天净买入 · 按品类」：近 30 个 UTC 日一天一根，这 30 天大单买卖最多的 4 个品类各一层，其余并成灰色的「其他」，每层是那一天的主动买入减卖出，正的往上堆、负的往下堆；几层加起来是全站这一档的净买入。":
    "At the bottom, “Daily large-trade net buying by category”: one bar per UTC day over the last 30, a layer for each of the 4 categories with the most large-trade buying and selling over those days and the rest in grey “Other”; each layer is that day's taker buys minus sells, positive stacked up and negative stacked down, and the layers add up to the site-wide net buying at that size.",
  "顶栏下面的筛选条这一页四样都读：时间窗管指标条、品类表和市场表（到最近一个读全的整点小时为止往回 1、4、24 小时或 7 天）；最小金额管大单那一层（$2,000、$10,000、$50,000 起），聪明钱、新钱包两层一直按 $2,000 起；品类和只看自选只管市场表。点品类表里的品类名和在筛选条里选是一回事。":
    "This page uses all four parts of the filter bar under the top bar: Window sets the span of the figures strip, the category table and the market table (1, 4 or 24 hours or 7 days back from the last clock hour read in full); Minimum size sets the large-trade layer ($2,000, $10,000 or $50,000 and up), while the smart-money and fresh-wallet layers always start at $2,000; Category and “Watchlist only” apply only to the market table. Clicking a category name in the category table is the same as picking it in the filter bar.",
  "走势图上面两个切换：看哪一层、看多久。把鼠标放在图上（或者点一下图再按左右方向键）逐段看那一段的买入、卖出、买入占比、笔数和到那一段为止的累计。":
    "Two switches sit above the chart: which layer and how long. Hover the chart (or click it and use the left and right arrow keys) to step through the periods and see each one's buys, sells, buy share, fills and the running total up to it.",
  "市场表上面切「资金流向」或「多空比」；点表头换排序（资金流向默认按大单买卖合计，多空比默认按聪明钱持仓），搜索框按标题、事件名或 slug 找。「前 100 名持有人」那一列点「读取」才读一次。看法、排序和搜索词写在地址里。页面每 60 秒自己刷新。":
    "Above the market table, switch between “Money flow” and “Long/short”; click a header to change the sort (Money flow sorts by large trades, Long/short by smart-money holdings), and the search box finds markets by title, event name or slug. The “Top 100 holders” column reads once only when you click “Load”. The view, the sort and the search are written into the URL. The page refreshes itself every 60 seconds.",
  "口径：数来自本站每 5 分钟读一次的大单成交（单笔 ≥$2,000、近 6 小时的窗口），按小时、市场和金额档存下来，不存逐笔；比 $2,000 小的成交不在里面。只算读全了的整点小时，最新的数到上一个整点为止；没读全的小时不当 0，页面上会写出来。":
    "Scope: the numbers come from the large trades this site reads every 5 minutes (fills of $2,000 or more, a 6-hour window), stored by hour, market and size tier, without individual fills; fills under $2,000 are not included. Only clock hours read in full count, so the newest numbers end at the last top of the hour; an hour not read in full is not taken as 0, and the page says so.",
  "买、卖是吃单一方做了什么：主动买入多是开仓、加仓的多，主动卖出多是平仓、减仓的多。买第一个结果、卖第二个结果算流向第一个结果（价格那一列的结果，多数是 Yes），反过来算流向第二个结果。":
    "Buy and sell describe what the taker did: more taker buying means more opening and adding, more taker selling means more closing and trimming. Buying the first outcome or selling the second counts as flow to the first outcome (the one in the price column, usually Yes); the reverse counts as flow to the second.",
  "聪明钱是本站聪明钱池里的钱包（做市商除外），新钱包是第一笔活动不到 7 天、本站验证过出生时刻的钱包。这两层叠在大单上面，同一笔成交也算在大单里，三层不能相加。":
    "Smart money is the wallets in this site's smart-money pool (market makers excluded); fresh wallets are wallets whose first activity was under 7 days before the trade, as verified by this site. Both layers sit on top of large trades: the same fill also counts as a large trade, so the three layers do not add up.",
  "多空比在这里是两边的份额：押第一个结果的算「多」，押第二个结果的算「空」，百分比都是「多」那一边的。前 100 名持有人是 Polymarket 给的每边名单，一次两个上游请求，和市场卡的持仓透视是同一份。":
    "Long/short here means the split between the two sides: holding the first outcome counts as long and holding the second as short, and every percentage is the long side's share. The top 100 holders are Polymarket's list for each side, two upstream requests per read, the same data as the market card's holder view.",
  "一个市场进本站快照字典（成交前 1,000 名）以前的成交记在「不在快照字典里的小市场」里，分不出来；全站的数一直是全的。":
    "Trades from before a market entered this site's snapshot dictionary (the 1,000 most traded) are counted under “Smaller markets outside the snapshot dictionary” and cannot be told apart; the site-wide numbers are always complete.",
  "每天净买入按品类：市场按它的事件归品类（和品类页同一个规则），没有品类的事件、不在快照字典里的小市场和短周期涨跌盘都在「其他」里。跟着筛选条的最小金额走，时间窗和品类不管它；有小时没读全的那天画浅一点，是下限。":
    "Daily net buying by category: a market counts in its event's category (the same rule as the category page); events with no category, the smaller markets outside the snapshot dictionary and the short-window up/down markets are all in “Other”. It follows the filter bar's minimum size, not the window or category; a day with an hour not read in full is drawn lighter, as a lower bound.",
  // -------- 结算清零(/wipeouts,2026-11-11)。页面上的字在 wipeout 分片。
  "交易所「爆仓」那一栏的对应物：市场结算的时候，押错的一边手里的份额变成 0，建仓花的钱清零——每天清零了多少、多少人、哪些品类，单笔最大的是谁。":
    "The counterpart of an exchange's liquidations section: when a market settles, the shares held by the side that bet wrong become worth 0 and the money spent building those positions is wiped out. How much is wiped out each day, how many people, which categories, and who took the largest single loss.",
  "最上面四格：所选时间窗里结算的市场（累计成交 ≥$100,000）输的一侧清零的建仓成本和前一段的对比，结算了几个市场（几个没读到名单），多少人（几个市场名单满了），单笔最大的一笔是哪个钱包、哪个市场。":
    "The four figures at the top: the entry cost wiped out on the losing side of the markets (lifetime volume ≥$100,000) that settled in the selected window, against the previous span; how many markets settled (and how many have no holder list); how many holders (and how many markets had a full list); and which wallet in which market took the largest single loss.",
  "「结算清零走势」：红柱是那一段结算的市场清零的建仓成本；近 24 小时、近 7 天一小时一根，近 30 天一天一根，记录满 30 天以后多一档「全部」。只记了一部分的段画浅一点。":
    "“Wipe-outs over time”: each red bar is the entry cost wiped out in the markets that settled in that span; “Last 24 hours” and “Last 7 days” have a bar per hour, “Last 30 days” a bar per day, and once there are 30 days of records an “All” option appears. Spans only partly recorded are lighter.",
  "「按品类」：这个时间窗里结算的市场按事件的品类加，各品类清零了多少、占全站多少、多少人、几个没读到名单；上面一根分段条，清零最多的 4 个品类各一段颜色，其余并成一段灰的，表里每行的细条同色。「单笔最大的清零」：全站一个钱包在一个市场里清零最多的前 20 笔，每行一根横条按最大的那笔画满，标着「两边都有」的在赢的一侧也有仓位。":
    "“By category”: the markets that settled in the window added up by their event's category, with how much each category lost, its share of the site, how many holders and how many markets have no holder list; a segmented bar on top gives the 4 categories that lost most a colour each and folds the rest into one grey segment, and each row's thin bar has the same colour. “Largest single wipe-out”: the 20 largest amounts one wallet lost in one market across the site, each with a bar scaled to the largest; those marked “Both sides” also held the winning side.",
  "市场表：每个结算了的市场一行，结算时刻、输赢各是哪个结果、清零成本（几个人查得到成本）、人数和份额、清零最多的钱包、累计成交。":
    "The market table: one row per settled market, with the settlement time, the losing and winning outcomes, the cost wiped out (and for how many holders the cost is known), holders and shares, the largest loser and the lifetime volume.",
  "顶栏下面的筛选条这一页读三样：时间窗管指标条、按品类、单笔最大和市场表（按结算时刻，到最近一轮记录为止往回 1、4、24 小时或 7 天）；品类和只看自选只管市场表。这一页没有成交，不读最小金额。点品类表里的品类名和在筛选条里选是一回事。":
    "This page uses three parts of the filter bar under the top bar: Window sets the span of the figures strip, the category table, the largest wipe-outs and the market table (by settlement time, 1, 4 or 24 hours or 7 days back from the latest pass of the record); Category and “Watchlist only” apply only to the market table. The page has no trades, so it does not use Minimum size. Clicking a category name in the category table is the same as picking it in the filter bar.",
  "走势图上面切看多久；把鼠标放在图上（或者点一下图再按左右方向键）逐段看清零了多少、几个市场、多少人，哪些是下限。":
    "Switch the span above the chart; hover the chart (or click it and use the left and right arrow keys) to step through how much was wiped out, in how many markets, how many holders, and which figures are lower bounds.",
  "市场表点表头换排序（默认按清零成本从大到小），搜索框按标题、事件名或 slug 找；点市场名打开市场卡，点钱包打开钱包档案。排序和搜索词写在地址里。页面每 60 秒自己刷新。":
    "Click a header in the market table to change the sort (by default the cost wiped out, largest first), and the search box finds markets by title, event name or slug; click a market name to open its market card, or a wallet to open its profile. The sort and the search are written into the URL. The page refreshes itself every 60 seconds.",
  "口径：本站引擎每 10 分钟读一次刚结算的市场（累计成交 ≥$100,000、正好一个结果结成 1 另一个结成 0，五五开、退款、UMA 争议中的和短周期涨跌盘不记），结算以后读一次输的一侧在 Polymarket 上按份额排的前 100 名持有人，记下人数、份额和建仓成本。":
    "Scope: this site's engine reads newly settled markets every 10 minutes (lifetime volume ≥$100,000, one outcome resolving to 1 and the other to 0; 50/50 resolutions, refunds, markets under UMA dispute and short-window up/down markets are not recorded). After settlement it reads the losing side's top 100 holders by shares on Polymarket once and records their number, shares and entry cost.",
  "名单满 100 人的市场，名单外还有人：人数、份额、成本都只是前 100 名的，是下限，写成「≥」。成本是建仓成本，不含手续费；查不到成本的人（转账、拆分、负风险转换得来的份额）算人数和份额，不算成本。名单没读到的市场是不知道，不是没人被清零。":
    "A market whose list is full at 100 has holders beyond it: its holders, shares and cost cover only the top 100, so they are lower bounds, written with “≥”. Cost is entry cost, excluding fees; holders with no known cost (shares from transfers, splits or negative-risk conversions) count toward holders and shares but not cost. A market whose holder list could not be read is unknown, not a market where nobody was wiped out.",
  "只看拿到结算的人：结算前卖掉、止损的不在里面。同一个钱包可能在另一侧赚了（对冲、做市），「两边都有」是下限（赢的一侧会陆续赎回、走空名单）。清零成本不是谁的净亏损，别把它当成盈亏读。":
    "Only people who held to settlement: anyone who sold or cut losses before it is not here. The same wallet may have made money on the other side (hedging, market making), and “Both sides” is a lower bound (winners redeem over time and drop off the list). The cost wiped out is nobody's net loss; do not read it as profit or loss.",
  "结算后要过 10 分钟到几个小时才记进来（刚结算、持有人接口还没把输的一侧标成 0 的最多等 6 小时），所以最近几个小时的数还会长；本站开始记录以前、引擎停了没列到的那几段不在里面，页面会写出来。":
    "A market is recorded 10 minutes to a few hours after it settles (one that has just settled, where the holders endpoint has not yet marked the losing side as 0, waits up to 6 hours), so the latest few hours keep growing; spans before this site started recording, or never listed while the engine was down, are not included, and the page says so.",
  // -------- 跨平台价差(/compare,2026-11-12)。页面上的字在 compare 分片。
  "交易所行情里「各交易所价格对比」的对应物：同一件事在 Polymarket 和 Kalshi 上各是什么价、差多少。":
    "The counterpart of an exchange data site's price comparison across exchanges: what the same question trades at on Polymarket and on Kalshi, and how far apart the two are.",
  "最上面四格：配上的事件和结果对、两边价差的中位数（按绝对值）、差 5¢ 以内的有几对、差超过 10¢ 的有几对。":
    "The four figures at the top: matched events and outcome pairs, the median gap between the two (by size), how many pairs are within 5¢ and how many are more than 10¢ apart.",
  "两张图：左边是筛完以后价差最大的 15 对，每行两个点（蓝的是 Polymarket、橙的是 Kalshi），连线越长差得越多；右边是价差分布，按 Kalshi − Polymarket 每 1¢ 一格数有几对，看两边是大体一致还是有一边整体更贵。两张图都跟着下面那张表的筛选走。":
    "Two charts: on the left, the 15 widest gaps after the filters, two dots per row (blue is Polymarket, orange is Kalshi), and the longer the line the wider the gap; on the right, the gap distribution, counting pairs in 1¢ bins of Kalshi − Polymarket, which shows whether the two sides broadly agree or one side is pricier overall. Both charts follow the filters of the table below.",
  "价差表：一行一对结果，Polymarket 这一边（Yes/No 市场是 Yes，两个结果各有名字的市场是那个结果）对 Kalshi 一个市场的 Yes：两边的中间价、Kalshi 减 Polymarket 的价差、Polymarket 上事件和市场的 24 小时成交、Kalshi 的 24 小时成交和未平仓张数、截止时间。":
    "The gap table: one row per outcome pair, a Polymarket side (Yes for a Yes/No market, that outcome for a market with two named outcomes) against the Yes of one Kalshi market: both midpoints, the gap (Kalshi minus Polymarket), the 24-hour volume of the event and the market on Polymarket, Kalshi's 24-hour volume and open contracts, and the end time.",
  "每一行都链回两边：事件名打开本站的事件页，结果名打开市场卡，「Kalshi：」那一行打开 Kalshi 上那个系列的页面。":
    "Every row links to both sides: the event name opens this site's event page, the outcome name opens the market card, and the “Kalshi:” line opens that series' page on Kalshi.",
  "表的标题条上选价差至少多少（全部、2¢、5¢、10¢ 以上，按绝对值）；「只看两边都有挂单」只留下两边都有买一和卖一的。":
    "On the table's title bar, pick the smallest gap to list (All, or 2¢, 5¢ or 10¢ or more, by size); “Both books quoted” keeps only pairs with a bid and an ask on both sides.",
  "顶栏下面的筛选条这一页读两样：品类（Polymarket 的品类）和只看自选；时间窗和最小金额这一页没有。":
    "This page uses two parts of the filter bar under the top bar: Category (Polymarket's category) and “Watchlist only”; it has no time window or minimum size.",
  "点表头换排序（默认按 Polymarket 事件的 24 小时成交，同一个事件的几行排在一起）；「列」里能勾上「配对」看配对的相似度。价差档、排序和筛选都写在地址里。页面每 60 秒自己刷新。":
    "Click a header to change the sort (by default the Polymarket event's 24-hour volume, which keeps an event's rows together); tick “Match” under Columns to see how similar each match is. The gap band, the sort and the filters are written into the URL. The page refreshes itself every 60 seconds.",
  "口径：本站引擎每 10 分钟一轮，拿行情快照里成交最大的 500 个 Polymarket 事件按名字去配 Kalshi 的事件（Kalshi 的目录每 6 小时翻一遍），配上的再按结果名配到 Kalshi 的市场，按成交取前 200 个事件读 Kalshi 的报价；页面只用 30 分钟以内读到的报价，Polymarket 一边的价从最新的行情快照现读。":
    "Scope: every 10 minutes this site's engine matches the 500 Polymarket events with the most volume in the market snapshot to Kalshi events by name (Kalshi's catalog is listed again every 6 hours), matches the outcomes of each matched event to Kalshi markets by name, and reads Kalshi quotes for the 200 matched events with the most volume; the page uses only quotes read in the last 30 minutes, and the Polymarket side's prices come straight from the latest market snapshot.",
  "中间价是买一卖一的中点；有一边没挂单，退到展示价（Polymarket）或最新成交（Kalshi），写「参考价」，那不是能成交的价。":
    "The midpoint is halfway between the bid and the ask; when a side has no resting orders it falls back to the displayed price (Polymarket) or the last trade (Kalshi), marked “Indicative”, which is not a price you can trade at.",
  "配对是按名字自动配的，配错、配漏都有可能：名字像不等于是同一件事，截止时间、结算口径、「至少」还是「恰好」都可能不一样。差超过 10¢ 的标着「先核对规则」，多半是这个原因，先去两边看规则再读这个差。":
    "Matching is automatic and by name, so wrong and missed matches are possible: similar names do not make the same question, and the end time, the resolution source, or “at least” versus “exactly” can all differ. Gaps over 10¢ are marked “Check rules” because that is usually the reason; read both rule pages before reading the gap.",
  "两边的手续费、资金占用、结算时间都不一样，价差不能直接当成套利。全部是研究读数：这一页不发告警、不进战绩；Kalshi 的数据只在这一页展示，以 Kalshi 页面为准，不进数据接口、CSV 导出和嵌入图。":
    "Fees, capital lock-up and resolution timing differ between the two, so a gap is not an arbitrage by itself. Everything here is a research reading: this page sends no alerts and feeds no track record; Kalshi data is shown on this page only, Kalshi's own pages are authoritative, and it is not in the data API, the CSV exports or the embeds.",

  // 未平仓量页的四象限(图表化 V12,2026-11-13)
  "「价格变化 × 未平仓量变化」：市场表上面一张四象限气泡图，画表里这一段成交最大的 60 个市场（手机上 30 个）。横轴是第一个结果的价格变化，纵轴是未平仓量变化，泡泡面积是这一段的成交；四个角是四种情形（新钱推涨、新钱推跌、撤钱推涨、撤钱推跌），泡泡的颜色是表里的读法：蓝的新钱进场、橙的资金撤出、灰的其余。":
    "“Price change × open-interest change”: a four-quadrant bubble chart above the market table, drawing the 60 markets in the table with the most volume in the window (30 on a phone). Across is the first outcome's price change, up is the open-interest change, and bubble area is the volume traded in the window. The four corners are the four cases (money in with the price up or down, money out with the price up or down), and the colour is the table's reading: blue for new money, orange for money out, grey for the rest.",
  "四象限跟着表走：时间窗、品类、只看自选和搜索词变了，图也跟着换。鼠标放在泡泡上（手机上点一下）看这个市场的价格变化、现价、未平仓量增减、成交和读法；点泡泡（手机上点两下）在新标签页打开市场卡。":
    "The quadrant chart follows the table: change the window, category, watchlist-only or search and the chart changes with it. Hover over a bubble (tap once on a phone) for that market's price change, current price, open-interest change, volume and reading; click a bubble (tap twice on a phone) to open its market card in a new tab.",
  "四象限的两根轴都按对称对数画：价格 ±1¢、未平仓量 ±10% 以内是线性的，往外按数量级收；涨了的未平仓量不一定是新钱（成交大的话只是换手），所以「只是换手」看颜色，不看纵轴上的位置。":
    "Both axes of the quadrant chart are symmetric-log: linear within ±1¢ of price and ±10% of open interest, then compressed by orders of magnitude. Rising open interest is not always new money (with heavy volume it is just changing hands), so read “changing hands” from the colour, not from the position on the vertical axis.",

  // 全站未平仓量按品类(图表化 V17,2026-11-13)
  "「全站未平仓量 · 按品类」：一张堆叠面积，每个整点本站把行情快照（成交前 1,000 个市场）所在事件的未平仓量按品类加一次，最大的 4 个品类各一层，其余并成灰色的「其他」，右端直接标名；可以切成占比（每一格堆满 100%），区间和「全站走势」同几档。":
    "“Site-wide open interest by category”: a stacked area chart. Every hour this site adds up the open interest of the events behind the market snapshot (the 1,000 most traded markets) by category; the 4 largest categories get a layer each, the rest form the grey “Other”, and each layer is named at the right end. It can switch to share (every cell stacked to 100%) and has the same ranges as “Site-wide trend”.",
  "按品类那张图一个事件只算一次、按事件的品类归，只覆盖进过行情快照的事件，所以几层加起来比全站读数少，图下写着最近一个整点占全站多少；它是全站的分布，不跟筛选条走。":
    "The by-category chart counts each event once, under the event's category, and covers only events in the market snapshot, so the layers add up to less than the site-wide reading; the note under the chart says how much of it the latest hour covered. It is the site-wide split and does not follow the filter bar.",

  // 图表化 V28
  "命中率条：上面那条汇总按告警类型拆开画，10 分钟、1 小时、24 小时三档各一根灰条（由浅到深），须线是按市场聚簇的 95% 区间，整列对着 50% 的虚线；不到 10 个市场的画浅。":
    "Hit-rate bars: the summary above split by alert type, one grey bar each for 10 minutes, 1 hour and 24 hours (light to dark); whiskers are 95% intervals clustered by market, against a dashed 50% line; bars resting on fewer than 10 markets are drawn faint.",
  "战绩曲线（页面最上面）：每档一条线，是已结算信号按每条 $100 算的累计纸面盈亏，看近 90 天或全部；点左边一档把它挑出来，下面换成它每个结算月的命中率，短竖线是同一批信号按入场价算出的市场预期。各档分开画，没有合计。":
    "Record curve (top of the page): one line per tier, the cumulative paper P&L of settled signals at $100 each, over 90 days or all time; click a tier on the left to pick it and the bars below switch to its hit rate per settlement month, with a tick for the market expectation at those entry prices. Tiers are drawn separately with no total.",
  "表上面一张校准曲线：每个赔率带一个点，横轴隐含概率、纵轴实际发生率，虚线是完全校准，须线是 95% 区间，面积是样本数，显著偏离的带描琥珀圈并在右边列出。":
    "A calibration curve above the table: one dot per odds band, implied probability across and realized rate up, the dashed line is perfect calibration, whiskers are 95% intervals, area is the sample size; bands with a significant gap get an amber ring and are listed on the right.",
  "持仓透视里成本分布上面还有一块两边对比和集中度：两根对比条比两边前 100 名的市值和份额（颜色是两个结果），旁边每边一条线，读数是前几名占这一边名单份额的多少，图例写出前 10 名的那一点。":
    "Above the cost distribution in the holders view is a both-sides block: two split bars compare the two sides' top-100 value and shares (coloured by outcome), and beside them one line per side reads how much of that side's listed shares the top holders hold, with the top-10 reading in the legend.",
  "盘口深度：点一下读一次 CLOB 盘口（想看另一个结果再点一次），买单一条台阶往左、卖单一条往右，纵轴是从最优价往外累计的挂单金额，中间垫灰的是价差；看中间价左右 5¢、10¢ 或全部。只在点的那一刻读，不存，没有挂单墙的历史。":
    "Order book depth: one click reads the CLOB book once (click again for the other outcome); bids step out to the left and asks to the right, with resting order value added up outward from the best price, and the grey band is the spread; view 5¢ or 10¢ either side of the midpoint, or everything. It is read only at the moment you click and is not stored, so there is no history of order walls.",
  "聪明钱敞口 · 按品类（仓位地图下面）：本站每个 UTC 日存一份持仓（那天最后一张快照里至少 2 个池内钱包押着的市场的一边，留 180 天），按事件的品类把现值加起来画成堆叠面积；最后一天最大的 4 个品类各一层，其余并成灰色的「其他」，右上角可以切成占比。":
    "Smart-money exposure by category (below the position map): every UTC day the site keeps one copy of the holdings (the sides of markets held by at least 2 pool wallets in that day's last snapshot, kept 180 days), and this adds their current value up by event category as a stacked area; the 4 largest categories on the last day get a layer each and the rest fold into a grey “Other”. Switch it to shares at the top right.",
  "按品类的敞口只数聪明钱扎堆的那部分仓（只有一个池内钱包押着的不在存档里），现值也跟着价格变：面积变大不一定是加仓。":
    "Exposure by category only counts the positions smart money crowds into (a side held by a single pool wallet is not archived), and value moves with price: a growing area is not necessarily adding.",
  "分歧 tab 每行一根分歧条：两边质量加权后各占多少，第一个结果在左（蓝）、第二个在右（橙），颜色跟着结果走；中间的刻度是 50%，分界离它越远越一边倒，两端加粗的是领先的一边。":
    "On the Disagreement tab each row has a divergence bar: each side's share after quality weighting, the first outcome on the left (blue) and the second on the right (orange), the colours following the outcome; the tick in the middle is 50%, the further the split sits from it the more one-sided, and the bold end is the side in the lead.",
  "「引擎推过的过档」上面的过档时间轴把近 7 天记下的每一条画成一个泡泡：横轴是记下的时刻，纵轴是留存成本（对数，四道横线是四档），颜色是钱包在本站的身份（白名单、池内、候选、都不是）；点泡泡在新标签页打开市场卡。":
    "Above “Tier crossings the engine recorded”, the tier timeline draws every crossing recorded in the last 7 days as a bubble: across is when it was recorded, up is the retained cost (log, the four lines are the four tiers), and colour is the wallet's standing on this site (whitelist, pool, candidate, none); click a bubble to open the market card in a new tab.",
  "指标条下面「每天的组合单买入」两格柱子：每个 UTC 日收到几笔、多少钱，最多 90 天，不跟筛选走；第一天和今天只收了一部分，画浅。":
    "Below the stat strip, “Combo buys per day” has two bar panes: how many fills and how much money came in each UTC day, up to 90 days, not following the filters; the first day and today are only partly collected and drawn lighter.",
  "三张小图：盈亏拆解里的瀑布图（每一项从上一项的终点接着画，加绿减红，两个小计和全口径灰色从 0 画起）；当前持仓表上面的方块树图（面积是市值，颜色是浮盈亏 %，和持仓榜的仓位地图同一把尺）；专攻类别一根分段条（前 4 个品类各一色，其余并成灰色的「其他」）。":
    "Three small charts: a waterfall in the P/L breakdown (each item starts where the last one ended, green adds and red subtracts, the two subtotals and the all-in total are grey from 0); a treemap above the current positions table (area is value, colour is unrealized P/L %, on the same scale as the holdings map); and one segmented bar for the focus categories (the top 4 get a colour each, the rest fold into a grey “Other”).",

  // 拆单聚合 P16「按订单」视图
  "鲸鱼动作流可以切到「按订单」：大单一行是一张合单（同一钱包、同一结果、同一方向的连续成交），金额是合计、价格是均价，多笔的写出笔数和时长，点开看每一笔的时刻、金额和价格。":
    "The whale feed can switch to “By order”: each large-trade row is then one order (consecutive fills by the same wallet on the same outcome in the same direction), the amount is the total and the price the average; a row with several fills shows how many and how long it took, and opens to show each fill's time, amount and price.",
  "动作流种类旁边切「按成交、按订单」。选择写在地址里（view=order），也记在这台设备上，和大单流共用一份。":
    "Switch between “By fill” and “By order” next to the feed's types. The choice goes in the address (view=order) and is remembered on this device, shared with Large trades.",
  "按订单时，合单引擎记过的合单，金额含抓取下限以下的小单和点名补读补上的成交，不含挂单成交；引擎没记过的行（引擎上线之前、关着或出错的时段）在页面上现切，只看得到过告警门槛的成交，金额前写「≥」，是下限。最小金额比的是合计，一行的时刻是最后一笔成交的时刻，还在长的合单会往上浮。切换只改显示，不写任何表。":
    "By order, an order the order engine recorded includes the small fills below the fetch floor and the fills added by targeted re-reads, but not maker fills; rows the engine never recorded (before it launched, or while it was off or failing) are grouped on the fly and only see fills that passed the alert threshold, so their amount carries a “≥” and is a lower bound. The minimum amount is compared with the total, a row's time is its last fill, and an order that is still growing floats back to the top. Switching only changes the display and writes no table.",
  "「按订单」视图：一行是一张合单（同一钱包、同一结果、同一方向，相邻成交间隔不超过 120 秒，数字跟着合单引擎的配置），金额是合计、价格是金额加权的均价，多出笔数和时长两列；多笔的点「N 笔」看每一笔的时刻、金额、价格和交易哈希。气泡带跟着变成一个泡泡一张合单，面积按合计。":
    "The “By order” view: each row is one order (the same wallet, outcome and direction, with no more than 120 seconds between neighbouring fills; the number follows the order engine's settings), the amount is the total and the price the amount-weighted average, with two extra columns for fills and duration; click “N fills” on a multi-fill row to see each fill's time, amount, price and transaction hash. The bubble strip follows, one bubble per order sized by its total.",
  "筛选条上的「视图」切按成交、按订单。选择写在地址里（view=order），也记在这台设备上，和首页的鲸鱼动作流共用一份。":
    "“View” on the filter bar switches between By fill and By order. The choice goes in the address (view=order) and is remembered on this device, shared with the whale feed on the home page.",
  "按订单的合计只算扫描底线以上的成交（底线是最小金额和 $10K 里小的那个），底线以下的小单看不到，表头写着「合计只含 $10K 以上的成交」，数字跟着底线走。最小金额比的是合计：四笔各 $15K 的合单，最小金额选 $50,000 时也在里面。合单是每次请求在服务端现切的，不落库；推送里的合单是合单引擎记下的，含底线以下的小单，两边的合计可能差几笔。":
    "Order totals only count fills at or above the scan floor (the smaller of the minimum amount and $10K); smaller fills are not seen, and the header says “Totals count only fills of $10K or more”, with the number following the floor. The minimum amount is compared with the total: an order of four $15K fills still shows with a $50,000 minimum. Orders are grouped on the server for each request and never stored; orders in the alerts come from the order engine and include fills below the floor, so the two totals can differ by a few fills.",
  // 拆单聚合 P17 市场卡的标记按合单画
  "复盘的标记按合单画：K 线和价格曲线上，大单和聪明钱的告警默认一张合单一个点（同一钱包、同一结果、同一方向，相邻成交间隔不超过 120 秒，数字跟着合单引擎的配置），画在首笔成交的时刻，价格是均价，点的大小按合计金额；多笔的悬停时多一句「4 笔 · 均价 57¢ · 42 秒」。共识、同批新钱包和拆单累计的点不变。":
    "Replay marks are drawn by order: on the candles and the price curve, large-trade and smart-money alerts are by default one dot per order (the same wallet, outcome and direction, with no more than 120 seconds between neighbouring fills; the number follows the order engine's settings), placed at the time of the first fill and at the average price, and sized by the order's total; hovering a multi-fill order adds a line such as “4 fills · avg 57¢ · 42s”. Consensus, same-batch fresh wallet and accumulation dots are unchanged.",
  "复盘顶上的「标记画法」切按成交、按订单，K 线和价格曲线共用一个；默认按订单，选回按成交记在这台设备上，不写进地址。":
    "“Marks” at the top of Replay switches between By fill and By order, one switch for both the candles and the price curve; it defaults to By order, and choosing By fill is remembered on this device rather than written into the address.",
  "按订单画时，合单引擎记过的合单用它的合计、均价和笔数，含抓取下限以下的小单；引擎没记过的（上线之前、关着或出错的时段）在本站告警上现切，只看得到过门槛的成交，合计前带「≥」。点数的上限不变（价格曲线 200 个、K 线 300 个），先归并再截断，同样的上限能盖住更长的时间；「更早的标记」数的也是归并后的点。":
    "Drawn by order, an order the order engine recorded uses its total, average price and fill count, including small fills below the fetch floor; fills the engine never recorded (before it launched, or while it was off or failing) are grouped on the fly from this site's alerts, which only see fills that passed the threshold, so their total carries a “≥”. The dot caps are unchanged (200 on the price curve, 300 on the candles): orders are merged first and then capped, so the same cap covers a longer stretch of time, and the count of earlier marks is counted after merging too.",
  "出手记录按建仓（右上角切换）：同一结果上的买入合单，相邻两张间隔不超过 48 小时、从首笔起不超过 14 天就串成一次建仓，中间卖出到买入份额的一半以上就断开；一行写累计金额、均价、次数、首末时间和状态（还在加、停了、撤退），点开是包含的每一张合单。":
    "Entries by position build (switch at the top right): buy orders on one outcome chain into one build while consecutive orders are at most 48 hours apart and within 14 days of the first fill; selling more than half of the shares bought breaks it. Each row shows the total, average price, number of orders, first and last time and the state (still adding, stopped, retreated); open a row to see each order in it.",
  "建仓的合单和出手记录是同一批（合单引擎记的，加上告警上现切的段），影子期也算；有现切的段时金额前带「≥」，是下限。建仓只是展示，不进推送，也不进战绩。":
    "Builds use the same orders as Entries (recorded by the order engine, plus stretches grouped on the spot from alerts), shadow period included; when a build includes such a stretch its amount carries a ≥ and is a lower bound. Builds are display only, not part of pushes or the track record.",
  // 拆单聚合 P21 三层战绩（钱包档案、信号战绩）
  "三层战绩（「本工具历史命中」顶上）：近 30 天本站对这个钱包的大额和聪明钱提醒，按逐笔、合单、市场三种样本单位各打一次分，一行一层，写出样本、命中、市场同价位预期、超额和判词；逐笔那一行就是推送页脚里的数。":
    "The three-layer record (at the top of “This tool's past hits”): this site's large-trade and smart-money alerts on the wallet over the last 30 days, scored once for each of three sample units (per fill, per order, per market), one row per layer with samples, hits, what the market expected at the same prices, excess and verdict; the per-fill row is the number in the push footer.",
  "三层战绩的合单层按合单的均价重新判胜负，市场层一个钱包在一个市场上只算最早那张合单；拆单多的钱包，逐笔和合单两层差得最多。合单、市场两层并排看，默认不进推送（主口径切到合单以后，推送里的战绩行改用合单层），也不改评分；它和出手记录的合单命中率不是一个数（那里是近 90 天的买入，不按价格调整）。":
    "In the three-layer record the order layer judges won or lost again at the order's average price, and the market layer counts only the wallet's earliest order on each market; wallets that split a lot differ most between the per-fill and per-order layers. The order and market layers are side by side, do not go into pushes by default (once the main basis is switched to orders, the push record line uses the order layer) and do not change the score; they are not the same number as the order hit rate under Entries (that one covers the last 90 days of buys and is not adjusted for price).",
  "大额提醒战绩 · 三层并排（策略卡下面）：本站近 30 天的大额和聪明钱提醒，按逐笔、合单、市场三种样本单位各打一次分，两类各一张小表。这是提醒的战绩，不是策略信号的战绩；窗口里一条提醒都没有时不显示。":
    "Large alert record · three layers side by side (below the strategy cards): this site's large-trade and smart-money alerts over the last 30 days, scored once for each of three sample units (per fill, per order, per market), one small table per alert type. It is the record of the alerts, not of the strategy signals; it is hidden when the window holds no alerts at all.",
  "三层并排里逐笔那一行就是推送里用的数；拆成几笔的出手在逐笔里算几次，在合单里只算一次，所以两层差得多说明拆单多。合单、市场两层只在这里看，默认不进推送（主口径切到合单以后，推送里的战绩行改用合单层）。":
    "In the three layers side by side, the per-fill row is the number pushes use; an entry split into several fills counts several times per fill and once per order, so a large gap between the two layers means a lot of splitting. The order and market layers are shown here only and do not go into pushes by default (once the main basis is switched to orders, the push record line uses the order layer).",
  "看到消息时跟单的第一张表是逐笔提醒：近 30 天每条大额、聪明钱买入提醒发出后读到的卖一价，按这个价买入和按鲸鱼的成交价买入各算一遍命中率和每 1 美元的回报，差就是跟单成本。":
    "The first table under Following when the message arrives covers per-fill alerts: the best ask read right after each large or smart-money buy alert of the last 30 days. Buying at that ask and buying at the whale's fill price are each scored for hit rate and return per $1; the difference is the cost of following.",
  "看到消息时跟单（三层并排下面）：合单推送每条首发都读一次盘口，这里按当时的卖一价买入、拿到结算，给出命中率和每 1 美元的回报，同一批按鲸鱼均价买入的读数和两者之差（跟单成本），按回报保留率分的四组，读数覆盖率单独一行。合单推送打开之前只写「合单推送打开之后才有读数」。":
    "Following when the message arrives (below the three layers): every opening an order push sends reads the order book once, and this buys at that best ask and holds to settlement, giving the hit rate and the return per $1, the same openings bought at the whale's average price and the difference (the cost of following), four groups by return retention, and read coverage on its own line. Until order pushes are switched on it only says “Readings start once order pushes are switched on.”",
  "看到消息时跟单按消息发出时的卖一价买入，不算手续费和滑点，只算合单推送打开以后的首发；读不到卖一价的首发不进命中率，只算进读数覆盖率。跟单成本是负数，说明看到消息才去买比鲸鱼自己的价差。":
    "Following when the message arrives buys at the best ask when the message went out, before fees and slippage, and counts only openings since order pushes were switched on; an opening whose best ask could not be read stays out of the hit rate and only counts toward read coverage. A negative cost of following means buying on seeing the message did worse than the whale's own price.",
  // 大单资金流按单笔、按合单(拆单聚合 S24,P22)
  "大单金额分档右上角切「按单笔」或「按合单」：按合单时，同一钱包、同一结果、同一方向、相邻间隔不超过合单引擎配置（默认 120 秒）的几笔并成一张，按合计分档、数张数，整张记在第一笔所在的小时；表下面写着合单的口径。这个选择写在地址里（basis=order），也记在这台设备上，和资金流向页共用。":
    "Switch “By fill” or “By order” at the top right of large trades by size: by order, fills from the same wallet on the same outcome and side, no further apart than the order engine's setting (120 s by default), are merged into one order, the tiers sort and count orders by their totals, and a whole order counts in the hour of its first fill; the order basis is written under the table. The choice is kept in the address (basis=order) and on this device, shared with the money flow page.",
  "按合单的分档是本站换上这一版前后才开始记的（换上时补最近几个小时），更早的小时只有按单笔的读数，页面写着从哪个小时起；合单只由单笔 $2,000 以上的成交拼成，比这小的成交不在里面。跨整点的合单整张记在开始的那个小时，所以同一个小时两个口径的合计不一定相等。热力图不分口径。":
    "The by-order tiers only start around when this site shipped this version (the last few hours are filled in then); earlier hours only have per-fill figures, and the page says from which hour. Orders are built only from fills of $2,000 or more; smaller fills are not in them. An order that crosses the hour counts entirely in the hour it started, so the two bases can total differently for the same hour. The heat grid has no order basis.",
  "指标条上面切「按单笔」或「按合单」：按合单时，前两格（大单买卖、大单买入占比）和走势图的大单那一层换成按合单的读数，合计不小于最小金额的合单才算，整张记在第一笔所在的小时，笔数换成张数；聪明钱、新钱包两层，品类表和市场表还是按单笔。这个选择写在地址里（basis=order），也记在这台设备上，和鲸鱼排行页共用。":
    "Switch “By fill” or “By order” above the figures strip: by order, the first two cards (large trades bought and sold, large-trade buy share) and the chart's large-trade layer use by-order figures, counting orders whose total is at least the minimum size, with a whole order in the hour of its first fill and counts in orders instead of fills; the smart-money and fresh-wallet layers, the category table and the market table stay per fill. The choice is kept in the address (basis=order) and on this device, shared with the whale rankings page.",
  "按合单的读数是本站换上这一版前后才开始记的，更早的小时只有按单笔的；时间窗里有没按合单分过的小时，前两格写「≥」，是下限，走势图上那几个小时空着。":
    "By-order figures only start around when this site shipped this version; earlier hours only have per-fill figures. When the window holds hours not split by order, the first two cards show “≥” as lower bounds and the chart leaves those hours empty.",
  // 合单的对手盘（拆单聚合 S28，P26）
  "鲸鱼动作流按订单时，合单引擎记过的多笔合单点开以后多一块对手盘：同一笔交易里被它吃掉的挂单方按钱包合计，列前三个的金额和占比（聪明钱写名单标签，做市商单独标出），其余合成「其他 N 个钱包」。点开才去读，读过的不再读；合单还在成交、成交明细已清理（90 天）、上游往回翻不到的写原因。":
    "With the whale action stream by order, opening a multi-fill order the order engine recorded adds a counterparty block: the resting orders it filled against in the same transactions, totalled per wallet, with the top three's amounts and shares (smart-money list tags shown, market makers marked) and the rest folded into “N other wallets”. It is read only when opened and never re-read; an order still filling, one whose fill details were cleared (90 days), or one the upstream can't page back to says why instead.",
  "出手记录里合单引擎记的那几行多一个「对手盘」：点开读首发那一张合单是从谁手里成交的，同一笔交易里被它吃掉的挂单方按钱包合计，前三个写金额和占比，其余合成一行，聪明钱写名单标签、做市商单独标出。只写是谁，不评价好坏；读过的不再调上游。":
    "Rows of the action history that the order engine recorded gain a 「Counterparties」 button: it reads who the opening order filled against, the resting orders in the same transactions totalled per wallet, the top three with amounts and shares and the rest in one line, smart-money list tags shown and market makers marked. It says who they are, not whether they were right, and an order read once is not read from the upstream again.",
  // 合单的相对大小（拆单聚合 S29，P27）
  "鲸鱼动作流按订单时，每张合单下面多一行相对大小：「钱包 3.2×」是这个钱包近 90 天合单金额中位数的几倍（不含这张，不到 5 张写「—」），「市场 0.4%」是占这个市场 24 小时成交量的多少（按现在的行情快照，超过 30 分钟写「—」）；到 10 倍加粗。只是展示，不进推送和评分。":
    "In the whale stream by order, each order has a relative-size line: 「钱包 3.2×」 is how many times the wallet's median order over the last 90 days it is (not counting this one; 「—」 under 5 orders), and 「市场 0.4%」 is its share of the market's 24-hour volume (from the current market snapshot; 「—」 when that is over 30 minutes old). Ten times or more is bold. Display only; not used in alerts or scoring.",
  "按订单时还多一列「相对大小」：上面是这张合单是这个钱包近 90 天合单金额中位数的几倍（不到 5 张写「—」，10 倍以上加粗），下面是占这个市场 24 小时成交量的多少（行情快照超过 30 分钟写「—」）。这一页的合单是现切的，「不含这张」去掉的是同一市场上时间重叠的引擎合单。只是展示，不进推送和评分。":
    "By order there is also a 「相对大小」 column: on top, how many times the wallet's median order over the last 90 days this order is (「—」 under 5 orders, bold at ten times or more); below, its share of the market's 24-hour volume (「—」 when the market snapshot is over 30 minutes old). Orders on this page are grouped on the page, so 「not counting this one」 drops the engine orders on the same market that overlap it in time. Display only; not used in alerts or scoring.",
  "出手记录多一列「相对大小」：这条跟进的累计金额是这个钱包近 90 天合单金额中位数的几倍（不含这条链，不到 5 张写「—」，10 倍以上加粗），下面是占这个市场 24 小时成交量的多少（行情快照超过 30 分钟写「—」）。只是展示，不进推送和评分。":
    "「出手记录」 has a 「相对大小」 column: how many times the wallet's median order over the last 90 days the chain's running total is (not counting the chain; 「—」 under 5 orders, bold at ten times or more), and below it the share of the market's 24-hour volume (「—」 when the market snapshot is over 30 minutes old). Display only; not used in alerts or scoring.",
  "鲸鱼动作流按订单时，同一钱包在同一事件里 10 秒内先后买入的几张合单（不是 neg_risk 事件，最多 3 张）排在一起，第二张起缩进、左边一条灰线（鼠标停上去看说明）。只是排在一起看，数字不变；同事件合并推送开不开，页面都这样排。":
    "In the whale stream by order, orders the same wallet bought in the same event within 10 seconds of each other (not a neg_risk event, at most 3) sit together, the second and later indented behind a grey line (hover for a note). This only groups them; the numbers are unchanged, and the page groups them whether or not same-event merging of pushes is on.",
  "按订单时，同一钱包在同一事件里 10 秒内先后买入的几张合单（不是 neg_risk 事件，最多 3 张）排在一起，第二张起缩进、写「↳ 同事件」。只是排在一起看，数字不变。":
    "By order, orders the same wallet bought in the same event within 10 seconds of each other (not a neg_risk event, at most 3) sit together, the second and later indented with 「↳ 同事件」. This only groups them; the numbers are unchanged.",
  "出手记录里引擎记过的链多一个执行方式标签（首发那一张的）：挂单为主（点名补读读到的挂单成交过半）、一口吃完（吃单不超过 2 笔或 5 秒内）、均匀拆单（至少 4 笔，金额和间隔都差不多），都不是写混合；标签旁的问号点开写判法。汇总下面一行写这个钱包近 90 天合单里四种的占比。只是描述，不进推送和评分。":
    "Engine chains in the trade record carry an execution-style tag (of the opening order): mostly maker (over half maker fills found by the wallet reread), one sweep (at most 2 taker fills or within 5 seconds), even slices (at least 4 fills of similar size and spacing), otherwise mixed; the question mark next to it explains the rules. A line under the summary gives this wallet's share of each style over its orders in the last 90 days. Descriptive only; not used in pushes or scoring.",
  "按订单时点开一张合单，上面多一行执行方式（一口吃完、均匀拆单或混合），按列出来的成交现算；这一页只看得到过门槛的吃单，所以不判「挂单为主」，没列全的不判。":
    "By order, opening an order adds a line with its execution style (one sweep, even slices or mixed), worked out from the fills listed; this page only sees taker fills above the floor, so it never says mostly maker, and an order whose fills are not all listed gets no tag.",
  "被动建仓（聪明钱池里的钱包，有才显示）：持仓快照大约三小时一次，两次快照之间某个（市场、结果）的成本涨了 $10,000 以上，而这段时间成交流里看得到的吃单（合单引擎的成交和本站告警，去重）不到增量的一半，就记一次，一行写成本增量、看得到的吃单和点名补读读到的挂单。多半是靠挂单建的仓，不进推送和评分。":
    "Passive builds (smart-money pool wallets, shown only when there are any): holdings are snapshotted about every three hours; when the cost of a (market, outcome) rises by $10,000 or more between two snapshots and the taker fills visible in that window (order-engine fills and this site's alerts, deduplicated) are under half of the rise, it is recorded once, with the cost rise, the visible taker fills and the maker fills found by the targeted reread. Most likely built with resting orders; not used in pushes or scoring.",
  "池内钱包多一列「跟得上」：看到这个钱包的大额买入晚几分钟再跟进去、扣掉吃单手续费，近 90 天平均每 1 美元赚多少，标上结论（跟得上、跟不上、本身不赚、样本不够），下面写按哪一档算、几条、几个市场。按它排序时样本不够的排在最后。":
    "Pool wallets gain a “Followable” column: what buying a few minutes after this wallet's large buys, after taker fees, made per $1 on average over the last 90 days, with a verdict (Followable, Runs away, Not profitable, Too few samples) and, below, which reading it uses and how many alerts and markets. Sorting by it puts too-few-samples rows last.",
  "「跟得上」读本站对这个钱包的大额和聪明钱买入提醒（近 90 天、已结算、记到了成交后 1、5、15 分钟的价）：按那一刻的价买入，赢了每 1 美元拿回 1 ÷ 价，再扣吃单手续费（市场收费但费率不知道的不算）。合单推送打开以后，推送那一刻读到的卖一价够 10 条、5 个市场就按它下结论，之前按晚 5 分钟。平均回报对冷门结果很敏感，样本少时看条数再看结论。每 6 小时重算一次，页脚写着算于什么时候。":
    "“Followable” reads this site's large and smart-money buy alerts for the wallet (last 90 days, settled, with prices recorded 1, 5 and 15 minutes after the fill): buy at that moment's price, a win pays 1 ÷ price per $1, then subtract the taker fee (markets that charge at an unknown rate are left out). Once order pushes are on, the ask read at the push decides the verdict when it covers 10 alerts across 5 markets; until then 5 minutes later does. Averages are sensitive to longshots, so check the counts before the verdict when samples are small. Recomputed every 6 hours; the footer says when.",
  "跟得上吗（三层战绩下面）：看到这个钱包的大额买入晚 1、5、15 分钟（合单推送打开以后还有推送那一刻）再跟进去，一档一行写条数、市场数、它自己按成交价的回报、跟进去扣费后的回报和回报保留，上面一句结论；近 90 天没有可算的提醒就不显示。个人规则可以选「只推跟得上的钱包」。":
    "Can you follow it? (below the three-layer record): buying 1, 5 and 15 minutes after this wallet's large buys (and, once order pushes are on, at the push), one row each with alerts, markets, the wallet's own return at its fill prices, the follower's return after fees and the return kept, with a one-line verdict on top; hidden when there is nothing to score in the last 90 days. Personal rules can choose “Only followable wallets”.",
  "持仓日历（当前持仓下面）：挑一天（2025-12-31 到昨天，UTC），看这个钱包那天收盘时拿着什么：仓数、市值、成本、浮盈，估值分收盘价、结算价、按成本三段，下面是市值最大的仓；勾「和前一天比」再列出新开、加仓、减仓、清仓。数据是 Polymarket 按天存的，限流很紧，点了才去读、全站排队，读过的日子本站存 30 天，再看不用等。":
    "Holdings by day (below the current holdings): pick a day (2025-12-31 to yesterday, UTC) to see what the wallet held at that day's close: positions, value, cost and unrealized P&L, the value split into closing price, settlement price and at cost, then its largest positions. Tick “Compare with the day before” to list positions opened, added to, reduced and closed since the day before. The data is Polymarket's daily record and its route is tightly rate-limited, so a day is loaded only when you click, one at a time across the site; loaded days are kept here for 30 days.",
  // -------- 持仓奖励(/yield,下一轮脑暴 W5,2026-12-11)。
  "「持仓奖励」（尾盘表下面）：开了持仓奖励的市场——拿着仓位，Polymarket 按中间价每小时抽一次持仓市值、按年化 5% 发奖励（2026-12-09 起，每天发）。每行写价格、买卖价差，和两个结果各按卖一买、买一卖，一来一回的成本要拿几天奖励才抵掉；尾盘表多一列「持仓奖励」，下面一行是和尾盘年化加起来。":
    "“Holding rewards” (below the endgame table): markets with holding rewards. Polymarket samples each position's value at the midpoint once an hour and pays 5% a year (since 2026-12-09, paid daily). Each row shows the price, the bid-ask spread and, for each outcome, how many days of rewards it takes to earn back a round trip bought at the best ask and sold at the best bid. The endgame table gains a “Holding rewards” column, with the line below adding it to the endgame annualized return.",
  "持仓奖励是按 Polymarket 公布的规则估的，不是实际到账；年化 5% 是官方 12-09 起的数，官方会调。哪些市场开了看 Polymarket 自己给的标记，只列行情快照里的市场（24 小时成交最大的 1,000 个）。价格越低的那一边，同样的钱领的奖励越少，抵掉价差要的天数越多。":
    "Holding rewards are estimates from Polymarket's published rules, not payouts; 5% a year is the official rate since 12-09 and Polymarket adjusts it. Which markets qualify comes from Polymarket's own flag, and only markets in the snapshot (the 1,000 with the most 24h volume) are listed. The cheaper side earns less on the same money, so it takes more days to earn back the spread.",
  // 周报(W15,/weekly)
  周报: "Weekly reports",
  "本站纸面策略每一周的成绩单，每周一冻结上一周，一周一页。":
    "The weekly scorecard of this site's paper strategies: each Monday the past week is frozen into a page of its own.",
  "每一周一页：结算了几笔、胜率、纸面盈亏，按策略分开的结算数、盈亏和 ROI，和这一周盈亏最大的 10 笔（市场、策略、进场价到结算价、本金、盈亏）。":
    "One page per week: positions settled, win rate and paper P&L; settlements, P&L and ROI per strategy; and the week's 10 biggest trades by P&L (market, strategy, entry to settlement price, stake, P&L).",
  "Telegram 和 X 的周一周报读的是同一份，链接指到这一页；分享出去的图也是这一周的。":
    "The Monday reports on Telegram and X read the same frozen copy and link to this page; the shared image is of the same week.",
  "从 /weekly 的列表挑一周；页底有上一周、下一周，和策略中心、信号战绩的入口。":
    "Pick a week from the list at /weekly; the bottom of each page links to the weeks before and after and to the strategy center and the signal record.",
  "一周是周一 0 点到下周一 0 点（UTC），按仓位结算的时刻归周；周一 01:00 冻结，之后晚到的结算和公开档位的调整都不回头改。":
    "A week runs from Monday 00:00 to the next Monday 00:00 (UTC) and positions count in the week they settled; it is frozen on Monday at 01:00, and later settlements or changes to the public tiers never rewrite it.",
  "口径：全部是纸面模拟、零真实资金，不是投资建议；只算策略中心公开展示的策略。没有结算的周没有页面。":
    "Basis: everything is paper-simulated with no real money and is not financial advice; only strategies shown on the strategy center count. A week with no settlements has no page.",
  "做市商库存：成交前 50 名的市场，引擎每小时数一次每边前 100 名持有人里已识别做市商（做过 1,000 个以上市场的钱包）两边各持多少股，持仓透视下面一块灰框写它们合计净多哪一边、多少股、约多少钱，和 24 小时前比，列出净持仓最大的几个做市商；回看样本够了还写一句：过去 30 天做市商偏向一边以后 24 小时，价格往它多的那边走的占多少。没读过或没认出做市商就不显示。":
    "Market-maker inventory: for the 50 largest markets by volume, the engine counts every hour how many shares the recognised market makers (wallets that have traded 1,000+ markets) among the top 100 holders on each side hold. A grey box below Holders says which side they are net long, by how many shares and roughly how much money, compares it with 24 hours earlier and lists the market makers with the largest net positions; once the lookback has enough markets it adds one line: over the last 30 days, how often the price moved toward their side in the 24 hours after they leaned one way. Markets never read, or with no market maker recognised, show nothing.",
  "做市商库存多半是被动成交堆出来的：别人卖给它，它就多了，不代表它看好那一边；回看里价格往反方向走的多，说明它们多是被吃的一方。只数每边前 100 名里本站读过档案的做市商，是下限。只展示，不进信号与战绩。":
    "Market-maker inventory mostly piles up from passive fills: when others sell to them they hold more, which is not a view on that side. If the lookback shows the price mostly moving against them, they were mostly the side getting picked off. Only market makers among the top 100 on each side whose profile this site has read are counted, so it is a lower bound. Display only; it reaches no signal or record.",
  "下单前看一眼（筹码条）：页头和现价下面一排读数——聪明钱两边（本站聪明钱池最新一张持仓快照里两边各几个钱包、多少钱）、鲸鱼 24 小时净买入（单笔 ≥ $10,000 的主动成交押向哪边）、前十大持有人占未平仓量、每边持仓在水下的占比、第一个结果上下 2¢ 的盘口深度、领先一边到 90¢ 时的到期年化（和 /yield 同一个算法，含手续费），有 Kalshi 配对的再加一格价差。持有人和盘口点「读持有人和盘口」才读；读不到的格写横线和原因。只是读数，不是信号。":
    "Before you trade (the readings strip): a row of readings under the header and prices: smart money by side (wallets and value on each side in the latest holdings snapshot of this site's smart-money pool), whale net buying over 24 h (which side taker fills of $10,000 or more went to), the top-10 holders' share of open interest, the share of each side's holders underwater, book depth within 2¢ of the mid on the first outcome, and the yield to end when the leading side is at 90¢ or more (same method as /yield, fees included); markets paired with Kalshi get one more cell for the gap. Holders and the book are read only when you tap “Read holders and book”; a cell that cannot be read shows a dash and the reason. Readings only, not a signal.",

  // -------- 机会榜(/opportunities,2026-12-17,Y23)。页面上的字在 opportunities 分片。
  "今天看什么：四个预设各一张表，都是本站已有读数的组合。":
    "What to look at today: four presets, one table each, all built from readings the site already has.",
  "聪明钱在买，价格还没走远：最近 24 个整点小时里，池内钱包单笔 ≥ $2,000 的主动成交净流向一边，而这一边的现价比聪明钱持仓快照里的均价高不到 3¢、低不过 10¢。按净买入额排。":
    "Smart money buying, price hasn't run: over the last 24 complete hours, taker fills of $2,000 or more by pool wallets net toward one side, and that side's price is less than 3¢ above and no more than 10¢ below the smart-money average in the holdings snapshot. Sorted by net buying.",
  "聪明钱和池外持有人方向相反：聪明钱持仓快照两边市值的差，和前 100 名持有人里不在池子里的钱包两边市值的差，押在相反的两边。按聪明钱净持仓排。":
    "Smart money vs holders outside the pool: the difference between the two sides' value in the smart-money holdings snapshot, and the same difference for top-100 holders not in the pool, point to opposite sides. Sorted by smart money's net position.",
  "临近结算的高年化：尾盘年化页的同一张表（领先一边到 90¢，按卖一买进拿到结算），按年化从高到低。":
    "High yield near resolution: the same table as the endgame yield page (leading side at 90¢ or more, buying at the ask and holding to resolution), highest annual rate first.",
  "可跟的提醒最多：过去 24 小时大额、聪明钱买入提醒的跟单结论里，「可跟」最多的市场。":
    "Most followable alerts: markets with the most Follow checks among large and smart-money buy alerts over the last 24 hours.",
  "在页面上方切换四个预设，每个按钮上写着筛完以后有几行；选的预设写在地址里。同一场比赛、同一个事件只列最靠前的一个市场，名字下面写着「同场还有几个」，点开是这个事件的全部市场。":
    "Switch between the four presets at the top; each button shows how many rows are left after filtering. The chosen preset is kept in the URL. One game or event lists only its strongest market; the line under the name says how many more there are and opens the event with all its markets.",
  "顶栏下面的筛选条读品类、最小金额和只看自选。最小金额只管前两张表的金额（聪明钱净买入、净持仓）；时间窗这一页没有。":
    "The filter bar under the top bar applies category, minimum amount and watchlist only. The minimum amount applies only to the first two tables (smart money net buying and net position); this page has no time window.",
  "点市场名在新标签页打开市场卡，下单前看一眼那里的读数条。页面每 60 秒自己刷新。":
    "Click a market to open its card in a new tab and check the readings strip before trading. The page refreshes itself every 60 seconds.",
  "登录后可以点「保存这组筛选」，把预设和筛选条存下来（每人最多 10 条），在个人页「保存的筛选」里打开、改名、删除。「聪明钱在买」和「临近结算的高年化」两个预设还能一键预填成监控规则（大额成交加聪明钱共识、1 小时下跌），检查后保存才生效。":
    "Signed in, press “Save this screen” to keep the preset and the filter bar (up to 10 per person); open, rename or delete them under Saved screens on your account page. The “smart money buying” and “high yield near resolution” presets can also prefill a monitoring rule in one click (large trades plus smart consensus, and 1h drops); it takes effect only after you review and save it.",
  "除了临近结算那一张，只列现价在 5¢ 到 95¢ 之间的市场：走到两头的多半已经有结果了。「聪明钱在买」还去掉现价比聪明钱均价低 10¢ 以上的，那多半是这一边快输掉了。最近几轮行情快照没见到的市场也不列。":
    'Except in the near-resolution table, only markets priced between 5¢ and 95¢ are listed: those at either end have mostly been decided. "Smart money buying" also drops markets priced more than 10¢ below the smart-money average, where that side is mostly about to lose. Markets missing from the latest snapshots are left out too.',
  "「池外持有人」是前 100 名持有人里不在聪明钱池子里的钱包，不等于散户。持有人接口只给前 100 名，所以是下限；这一份由结算风险分那条循环读退出深度时顺手记下，未平仓量前 500 的市场大约 6 小时读一次。":
    "“Holders outside the pool” are top-100 holders not in the smart-money pool, which is not the same as retail. The holder API lists only the top 100, so it is a lower bound; the settlement-risk loop records it while reading exit depth, about once every 6 hours for the top 500 markets by open interest.",
  "聪明钱的均价和净持仓来自每小时一张的持仓快照，旧过 3 小时就不用；两边仓位差不多大的对冲钱包不算在任何一边。":
    "Smart money's average price and net position come from the hourly holdings snapshot and are not used once it is older than 3 hours; hedged wallets with both sides about equal count on neither side.",
  "结算风险分公开以后，第三张表去掉高风险的市场并标出档位；没公开时不过滤。":
    "Once the settlement risk score is public, the third table drops high-risk markets and shows each market's tier; until then nothing is filtered.",
  "全部是研究读数，不是信号：这一页不发告警、不进战绩，也不是买卖建议。":
    "All of it is research reading, not a signal: this page sends no alerts, feeds no record and is not trading advice.",
  // -------- 每日指数(/indices,2026-12-17,Y27)。页面上的字在 indices 分片。
  "每天定稿一次、定稿后不再改写的四个读数：口径固定、链接永久，可以引用、嵌入、下载和用接口取数。":
    "Four readings frozen once a day and never rewritten: a fixed method and a permanent link, to cite, embed, download or pull from the API.",
  "四个指数，每天（UTC）一个值：聪明钱买入占比（池内钱包单笔 ≥$2,000 的主动成交里买入占多少，另有分品类的值）、鲸鱼净流入（全站单笔 ≥$10,000 的主动成交买入减卖出）、结算清零额（当天结算的市场输的一侧前 100 名持有人的建仓成本，下限）、新钱包押冷门数（这一个开关打开以后才公开）。":
    "Four indices, one value per UTC day: smart-money buy share (of taker fills of $2,000 or more by wallets in the pool, the share that are buys, also per category), whale net inflow (site-wide taker fills of $10,000 or more, buys minus sells), settlement wipe-out cost (the entry cost of the losing side's top 100 holders in markets settled that day, a lower bound) and fresh-wallet longshot bets (public only once its switch is on).",
  "总览一页每个指数一张卡：最近一天的值、和前一天比、近 30 天的小走势和一句口径。点名字进详情页：走势图（近 30 天、近 90 天、全部）、和前一天的差、这一天的分项、口径和版本、CSV 下载、接口示例、嵌入代码和引用格式。":
    "The overview has a card per index: the latest day's value, the change from the day before, a 30-day sparkline and a one-line method. Click a name for its page: the chart (last 30 days, last 90 days, all), the change from the day before, that day's breakdown, method and version, CSV download, an API example, embed code and a citation line.",
  "详情页的地址是不带版本的短名（比如 /indices/smart-buy-share），可以直接引用；聪明钱买入占比在「范围」里换品类，品类写在地址里（?category=）。":
    "An index page's address is its short name without a version (for example /indices/smart-buy-share), safe to cite; smart-money buy share switches category under Scope, and the category goes into the address (?category=).",
  "把鼠标放在走势图上（或者点一下图再按左右方向键）逐天看值和变化。「下载 CSV」拿到全部定稿行；接口 /api/data/index/<短名> 不带 key 给最近 7 天，付费会员 90 天，开发者全部。":
    "Hover over the chart (or tap it and use the arrow keys) to read each day's value and change. Download CSV gives every frozen row; the API /api/data/index/<short name> gives the last 7 days without a key, 90 days to paid members and everything to developers.",
  "每个值在第二天固定时刻定稿一次（结算清零额 08:10 UTC，其余 00:20 UTC），定稿后不再改写；口径要改就另起一个版本，旧版本的值留着。":
    "Each value is frozen once at a fixed time the next day (settlement wipe-out cost at 08:10 UTC, the rest at 00:20 UTC) and never rewritten; a change of method starts a new version and the old version's values stay.",
  "一天没有值是那一天没读全（比如资金流缺了一个整点小时）或者没有数，不是 0，图上断开。资金流的两个指数从本站开始记资金流的 2026-11-10 起才有。":
    "A day with no value was not read in full (a clock hour of flow missing, say) or had nothing to count; it is not zero and the chart breaks there. The two flow indices start on 2026-11-10, when this site began recording flow.",
  "数据按 CC BY 4.0 公开，引用请署名 WhaleWatch 并附页面链接。全部是研究读数，不是信号：不发告警、不进战绩，也不是买卖建议。":
    "The data is public under CC BY 4.0: credit WhaleWatch with a link to the page when you cite it. All of it is research reading, not a signal: no alerts, no record, not trading advice.",
  // -------- 永续总表(/perps,2026-12-17,Y6)。页面上的字在 perps 分片。
  "Polymarket 永续合约的全部品种一页看完：价格、涨跌、未平仓、资金费率和大户多空。":
    "Every Polymarket perpetual on one page: price, change, open interest, funding and whales long vs short.",
  "顶上四个数：各品种 24 小时成交合计、未平仓合计、上游全站统计的一天手续费、上游本周盈亏榜上的账户数。":
    "Four numbers on top: 24-hour volume across instruments, total open interest, one day's exchange-wide fees from upstream's statistics, and the number of accounts on upstream's weekly P/L board.",
  "总表一个品种一行：标记价、1 小时和 24 小时涨跌、未平仓和 24 小时变化、24 小时成交、资金费率（每期和年化）、持多持空人数、大户多空（最近一轮大户仓位里多头、空头的名义价值合计）、标记价相对指数价的偏离。按品类分页签：加密、美股、Pre-IPO、商品、指数，上游没给品类的归「其他」。":
    "The table has one instrument per row: mark price, 1h and 24h change, open interest and its 24h change, 24h volume, funding rate (per period and annualized), long and short accounts, whales long vs short (total long and short notional in the latest round of largest positions) and the mark-to-index gap. Category tabs: crypto, US equities, Pre-IPO, commodities and index; instruments upstream gives no category go under Other.",
  "表上方「即将开盘」：上游已经上架、还没开盘的品种，列品种、品类、最高杠杆、开盘时间和倒计时；它们不计入品种数和未平仓合计，过了开盘时间回到总表。":
    "Above the table, “Opening soon” lists instruments upstream has listed but not opened yet, with category, maximum leverage, opening time and a countdown; they are not counted in the instrument count or the open-interest total, and they move into the table once the opening time passes.",
  "点品种名进品种页：标记价、未平仓、资金费率三格历史曲线（近 7 天、近 30 天、全部），清算地图（估算），和最近一轮名义价值最大的 20 个大户仓位。":
    "Click an instrument for its page: mark price, open interest and funding rate history in three panes (7 days, 30 days, all), a liquidation map (estimate) and the 20 largest positions by notional in the latest round.",
  "品种页的「盘口深度（近 7 天）」：离中间价 ±5 / 20 / 100 bp 以内的买盘、卖盘挂单额和买一卖一价差，每小时一段。数是上游每 30 秒拍一次盘口、每小时取的平均；打开品种页时现读上游，每个品种 30 分钟读一次。":
    "An instrument page's “Order-book depth (last 7 days)”: resting bids and asks within ±5 / 20 / 100 bp of the mid and the best bid–ask spread, one bar per hour. Upstream snapshots the book every 30 seconds and these are hourly averages; the page reads upstream when it opens, once every 30 minutes per instrument.",
  "盘口深度图右上角选 ±5 / ±20 / ±100 bp；鼠标放在柱上看那一小时的买盘、卖盘、价差和中间价。全站每分钟最多向上游读 6 次，读满了写「稍后再试」，过一会儿点「重试」。":
    "Pick ±5 / ±20 / ±100 bp at the top right of the depth chart; hover a bar for that hour's bids, asks, spread and mid. The site reads upstream at most 6 times a minute; when that is used up the panel says to try again later, so tap “Retry” after a moment.",
  "盘口深度是挂单，不是成交：挂单随时可以撤，深度大不等于价格不会动。图上方一行是最近一个整点小时的买盘、卖盘和价差，满 24 个小时后再和这些小时两边合计的中位数比；正在走的这一小时画浅（还没拍满 120 次），灰底是上游没有两边挂单读数的小时。":
    "Order-book depth is resting orders, not trades: orders can be pulled at any time, so deep books do not mean the price will not move. The line above the chart is the latest full hour's bids, asks and spread, compared with the median of both sides over these hours once 24 hours are in; the hour still running is drawn light (fewer than 120 snapshots so far), and grey hours have no two-sided reading upstream.",
  "点表头按那一列排序，默认按未平仓从大到小；品类页签写在地址里（?cat=），复制链接打开是同一张表。":
    "Click a column header to sort by it (open interest, largest first, by default); the category tab goes into the address (?cat=), so a copied link opens the same table.",
  "品种页的曲线上，鼠标放上去（或者点一下图再按左右方向键）逐小时看三个读数。":
    "On an instrument's chart, hover (or tap the chart and use the arrow keys) to read the three values hour by hour.",
  "资金费率正的是多头付给空头，负的是空头付给多头。年化 = 每期费率 × 一年的期数（每小时一期就是 × 8,760），不算复利；没读到结算间隔的按每小时一期算，标 *。":
    "A positive funding rate means longs pay shorts; negative means shorts pay longs. Annualized = rate per period × periods per year (× 8,760 for hourly), not compounded; when the funding interval was not read it assumes hourly and is marked *.",
  "涨跌和未平仓变化是拿本站自己记下的分钟读数比的：本站开始记录不满 24 小时的品种是「—」。24 小时成交 15 分钟没读到也是「—」，不显示旧数。":
    "Changes and the open-interest change compare this site's own minute readings, so an instrument recorded for less than 24 hours shows “—”. 24-hour volume not read for 15 minutes is also “—”, never an old figure.",
  "清算地图：每个大户仓位的估算清算价按标记价上下 15%、每 0.5% 一档堆起来，多头绿、空头红；旁边一张表列离清算价 5% 以内最大的 20 个仓位。估算公式：维持保证金率 = 0.5 ÷ 最高杠杆（按仓位所在分档，读不到按 20 倍）；多头 = 开仓价 × (1 − 1/杠杆 + 维持保证金率)，空头 = 开仓价 × (1 + 1/杠杆 − 维持保证金率)。读不到杠杆的仓位不计入，页上写有几个。这是估算；只包含每个品种的前 1,000 仓；全仓账户的实际清算价取决于账户的全部权益，会和估算不同。":
    "Liquidation map: each whale position's estimated liquidation price is stacked into 0.5% bins within 15% either side of the mark price, longs green and shorts red; beside it, a table of the 20 largest positions within 5% of liquidation. The estimate: maintenance margin = 0.5 ÷ maximum leverage (from the risk tier the position falls in, 20× when unknown); long = entry × (1 − 1/leverage + maintenance margin), short = entry × (1 + 1/leverage − maintenance margin). Positions with no leverage reading are left out, and the page says how many. This is an estimate; it covers only the top 1,000 positions of each instrument; for cross-margin accounts the real liquidation price depends on the whole account's equity and will differ from the estimate.",
  "数全部来自 Polymarket 永续合约公开的行情接口。全部是研究读数，不是信号：这一页不发告警、不进战绩，这一页的数也不进数据接口和 CSV 导出（永续数据里只有爆仓进了数据接口）。":
    "Everything comes from Polymarket's public perpetuals market data. All of it is research reading, not a signal: this page sends no alerts and feeds no record, and its figures are not in the data API or CSV exports (of the perpetuals data, only liquidations are in the data API).",
  // -------- 资金费率看板(/perps/funding,2026-12-17,Y7)。页面上的字在 perps 分片。
  "哪些永续品种的资金费率最极端，以及最近 7 天每小时怎么变的；还可以设费率提醒。":
    "Which perpetuals have the most extreme funding rates and how they moved hour by hour over the last 7 days; you can also set a funding alert.",
  "上面两张排行：当期资金费率最高的 10 个品种（多头付给空头）和最低的 10 个（空头付给多头），带年化和未平仓。":
    "Two rankings on top: the 10 instruments with the highest funding rate now (longs pay shorts) and the 10 with the lowest (shorts pay longs), with annualized rate and open interest.",
  "中间一张热力格：一行一个品种，一列一个小时，最近 7 天（可以切到近 48 小时）。正的画绿、负的画红，越深绝对值越大；本站没读到的小时画斜线格，不当成 0。右边一列是这段时间绝对值最大的一小时。":
    "A heat grid in the middle: one row per instrument, one column per hour, over the last 7 days (or 48 hours). Positive is green, negative red, deeper for larger absolute rates; hours this site did not read are hatched, never drawn as zero. The right-hand column is the most extreme hour in the window.",
  "下面是一个品种近 7 天每小时的费率曲线，默认是热力格最上面那个品种。":
    "Below, one instrument's hourly funding curve over the last 7 days, by default the instrument at the top of the grid.",
  "点热力格左边的品种名换下面的曲线；时间窗和选中的品种写在地址里（?win=48h、?symbol=），复制链接打开是同一页。":
    "Click an instrument name on the left of the grid to change the curve below; the window and the picked instrument go into the address (?win=48h, ?symbol=), so a copied link opens the same page.",
  "想在费率极端的时候收到通知：在个人页「监控规则」里打开「永续资金费率提醒」，设门槛（默认每小时 ±0.05%）和品种，同一品种 6 小时内只通知一次。付费档可用，站点开关默认关。":
    "To be told when funding gets extreme, switch on the perps funding-rate alert under Monitoring on your account page, with a threshold (±0.05% an hour by default) and instruments; at most one alert per instrument every 6 hours. Paid tier only, and the site switch starts off.",
  "Polymarket 永续每小时结算一期，所以「每期」就是每小时。年化 = 每期费率 × 一年的期数，不算复利。":
    "Polymarket perpetuals settle funding every hour, so “per period” means per hour. Annualized = rate per period × periods per year, not compounded.",
  "热力格和曲线读本站自己记的小时表（每个整点小时记最后一次读到的费率），页上写本站记录始于哪一刻；本站没读到的小时用上游的资金费率结算记录补（采集第一次见到一个品种时往回补 30 天），两边都没有的小时是空格。全部是研究读数，不是信号，不进战绩。":
    "The grid and the curve read this site's own hourly table (the last rate read in each clock hour), and the page says when that record starts; hours the site did not read are filled from upstream's funding settlement records (the collector backfills 30 days the first time it sees an instrument), and hours with neither are blank. All of it is research reading, not a signal, and none of it counts toward the record.",
  // -------- 永续大户仓位(/perps/whales,2026-12-17,Y8)。页面上的字在 perps 分片。
  "全站永续合约最大的仓位和最近 24 小时的开仓、加仓、减仓、平仓、反手。":
    "The largest perpetual positions across Polymarket and the last 24 hours of opens, adds, trims, closes and flips.",
  "顶上四个数：符合筛选的仓位数、多头和空头名义价值合计、最近一轮读于多久以前（几个品种读全）。":
    "Four numbers on top: positions matching the filters, total long and short notional, and how long ago the latest round was read (with how many instruments were read in full).",
  "仓位表：全站各品种最近一轮的大户仓位，按名义价值从大到小，列地址、品种、方向、杠杆、开仓价（和现在的标记价）、估算清算价（和离标记价多远）、名义价值（和合约数）、浮盈（和占名义价值的比例）。":
    "The positions table: the latest round of largest positions across every instrument, largest notional first, with account, instrument, side, leverage, entry price (and the current mark), estimated liquidation price (and its distance from the mark), notional (and contracts) and unrealized P&L (and its share of notional).",
  "下面是最近 24 小时的开平仓：开仓、加仓、减仓、平仓、反手，带前后的净合约数、名义价值和那一轮的标记价。":
    "Below, the last 24 hours of opens, adds, trims, closes and flips, with net contracts before and after, notional and that round's mark price.",
  "表上面选品种、方向（多头 / 空头）和最低杠杆（≥5×、≥10×、≥20×），筛选写在地址里，复制链接打开是同一张表；事件跟着品种和方向筛选。":
    "Pick an instrument, a side (long / short) and a minimum leverage (≥5×, ≥10×, ≥20×) above the table; the filters go into the address, so a copied link opens the same table. Events follow the instrument and side filters.",
  "点品种名进品种页看它的价格、未平仓、资金费率曲线。":
    "Click an instrument for its page with price, open interest and funding history.",
  "每个品种上游只给前 1,000 仓，本站每 5 分钟读一轮。开平仓是拿相邻两轮比出来的：同一方向多了或少了 10% 以上算加仓或减仓，方向变了只算一条反手。":
    "Upstream gives the top 1,000 positions of each instrument, and this site reads a round every 5 minutes. Opens and closes come from comparing two consecutive rounds: a change of 10% or more on the same side is an add or a trim, and a change of side is one flip.",
  "防误报：某个品种在这一轮或上一轮没读全，这个品种这一轮不出任何事件；仓位多于 1,000 时，开仓、平仓只认名义价值 ≥ $50,000 且 ≥ 第 1,000 名两倍的仓位，免得把挤进、掉出前 1,000 当成开平仓。":
    "Against false alarms: if an instrument was not read in full in this round or the last, it gets no events this round; when an instrument has more than 1,000 positions, opens and closes count only for positions of $50,000 or more and at least twice the 1,000th, so moving in or out of the top 1,000 is not taken for an open or a close.",
  "只陈述动作，不推断意图。全部是研究读数，不是信号：不发告警、不进战绩，不进数据接口和 CSV。":
    "It states moves and does not guess intent. All of it is research reading, not a signal: no alerts, no record, not in the data API or CSV.",
  // -------- 永续大户开平仓流(/perps/flow,2026-12-17,Y8 T30)。页面上的字在 perps 分片。
  "永续合约大户每一次开仓、加仓、减仓、平仓、反手，按时间排，可以订阅。":
    "Every open, add, trim, close and flip by large perpetuals accounts, in time order, and you can subscribe to them.",
  "顶上四个数：符合筛选的事件数、开仓加加仓的名义价值、减仓加平仓的名义价值、推送开没开。":
    "Four numbers on top: events matching the filters, notional opened plus added, notional trimmed plus closed, and whether alerts are on.",
  "按动作：五种动作各几条、多头空头各多少名义价值（跟着筛选，不跟动作）。":
    "By move: how many of each of the five moves and how much long and short notional (following the filters except the move).",
  "开平仓：每一条的时间、品种、地址、动作和方向、前后的净合约数、名义价值和那一轮的标记价，新的在前，每页 100 条。":
    "The moves: time, instrument, account, move and side, net contracts before and after, notional and that round's mark price, newest first, 100 a page.",
  "选品种、动作、方向、最低名义价值（任意、≥$250K、≥$1M）和时间窗（24 小时 / 7 天）；点一个地址只看这个地址。筛选写在地址栏里，复制链接打开是同一页。":
    "Pick an instrument, a move, a side, a minimum notional (any, ≥$250K, ≥$1M) and a window (24 hours / 7 days); click an account to see only that account. The filters go into the address, so a copied link opens the same page.",
  "想在大户动手时收到通知：在个人页「监控规则」里打开「永续大户动作提醒」，设最低名义价值（默认 $250,000）、品种、方向和动作。付费档可用，站点开关默认关。":
    "To be told when big accounts move, switch on the perps whale-move alert under Monitoring on your account page, with a minimum notional ($250,000 by default), instruments, sides and moves. Paid tier only, and the site switch starts off.",
  "事件和「永续大户仓位」页是同一份：相邻两轮大户仓位比出来的，某个品种一轮没读全就不出它的事件，榜没读全时开平仓只认 $50,000 以上、离榜尾够远的。":
    "The events are the same as on the whale positions page: found by comparing two consecutive rounds of top positions; an instrument not read in full gets no events that round, and while a list is cut off only opens and closes of $50,000 or more, well clear of its tail, count.",
  "平仓靠不靠得住，本站在核对：每小时抽最多 20 个平仓，10 分钟后重读那个账户，同一品种同方向还持有就算误报。近 7 天核对满 200 个、误报率低于 2% 才建议打开推送。":
    "This site checks whether closes hold up: up to 20 closes an hour are sampled and the account is read again 10 minutes later; still holding the same instrument on the same side counts as a false alarm. Alerts are only recommended once 200 checks over 7 days show fewer than 2% false alarms.",
  "只陈述动作，不推断意图。全部是研究读数，不是信号：不进战绩，不进数据接口和 CSV。":
    "It states moves and does not guess intent. All of it is research reading, not a signal: not in the record, the data API or CSV.",
  // -------- 事件复盘(/recap,2026-12-17,Y28)。页面上的字在 recap 分片。
  "大事件结算以后自动生成的一页复盘：谁赚得最多、谁亏得最多、聪明钱站对了没有、谁在消息出来前进场、本站当时报过什么。":
    "A recap page generated after each big event settles: who won most, who lost most, whether smart money was on the right side, who got in before the news, and what this site flagged at the time.",
  "成交额合计不少于 $500 万、下面的市场都结算了的事件，最后一个市场结算满 24 小时后定稿一页，之后不再改写，地址是 /recap/<事件短名>。":
    "An event with at least $5M in total volume whose markets have all settled gets a page 24 hours after its last market settles, frozen and never rewritten, at /recap/<event slug>.",
  "列表上面是「鲸鱼故事」：每天从过去 24 小时里挑一次值得讲的大额买入（合计 $50,000 以上），经运营者看过才公开，一次一页，地址是 /story/<日期>，每一笔成交都列着。":
    "Above the list are whale stories: once a day, one large buy from the last 24 hours that is worth telling ($50,000 or more in total). The operator reads each one before it goes public. Each has its own page at /story/<date> with every fill listed.",
  "鲸鱼故事按金额、拆的笔数和买得有多冷门挑，押对押错都讲。赚亏按一直拿到结算算，不含手续费；这个钱包可能提前卖了。":
    "Whale stories are picked by size, by how many pieces the buy was split into and by how unlikely the bet was, right or wrong. Profit or loss assumes the position is held to settlement and leaves out fees; the wallet may have sold earlier.",
  "一页里有：各市场结算成什么、赚得最多和亏得最多的钱包各 10 个、结算前池内钱包在赢的一侧押了多少、结算前 24 小时以上买在赢的一侧的大额和聪明钱提醒（带钱包年龄）、本站当时发过的提醒和策略信号（信号带当天存证），和赢的一侧的日线与几个关键时点。":
    "Each page has how every market settled, the 10 biggest winners and losers, how much pool wallets had on the winning side before settlement, whale and smart-money alerts buying the winning side 24 hours or more before settlement (with wallet age), the alerts and strategy signals this site sent at the time (signals with that day's attestation), and the winning side's daily prices with a few key moments.",
  "从 /recap 的列表挑一个事件；列表上就能看到成交额、聪明钱站对的比例和赚得、亏得最多的金额。":
    "Pick an event from the list at /recap; the list already shows volume, how much smart money was right, and the biggest win and loss.",
  "钱包点进去是钱包页，市场点进去是市场卡；页底有事件页、结算清零和公开战绩的入口。分享这一页的地址会带出一张复盘图。":
    "Wallets link to their wallet page and markets to their market card; the foot of the page links to the event page, settlement wipe-outs and the public record. Sharing the page's address brings up a recap image.",
  "成交额只算本站结算清零记录里的市场（$10 万以上）；亏得最多来自每个市场输的一侧前 10 名的清零记录，赚得最多来自大赢家榜，都是下限。":
    "Volume counts only the markets in this site's settlement wipe-out record ($100k and up); the biggest losers come from each market's top 10 wiped-out holders and the biggest winners from the big-winner boards, so both are lower bounds.",
  "聪明钱站对了没有，看的是结算前最后一次持仓存档里池内钱包的建仓成本有多少在赢的一侧；没有存档就写「—」。":
    "Whether smart money was right is the share of pool wallets' entry cost on the winning side in the last holdings archive before settlement; with no archive it shows “—”.",
  "钱包只显示链上地址和 Polymarket 上公开的昵称，不做身份推断。全部读本站自己记下的数，不是信号，也不是买卖建议。":
    "Wallets are shown only by on-chain address and their public Polymarket name; no identity is inferred. Everything is read from this site's own records; it is not a signal and not trading advice.",
  // -------- 永续排行榜和永续钱包页(/perps/leaderboard、/perps/wallet/<地址>,2026-12-18,Y10 T32)。页面上的字在 perps 分片。
  "Polymarket 永续的官方排行榜，点进任意一个地址看它的永续持仓、开平仓和名次变化。":
    "The official Polymarket perpetuals leaderboard; open any address to see its perpetuals positions, opens and closes, and rank over time.",
  "排行榜：日、周、月、全部四个窗口，按盈亏、回报率、成交或账户价值排，各取前 100 名，列名次、地址、盈亏、回报率、成交和账户价值。周榜按盈亏排时多一列「7 天前」的名次。第五个页签「单笔盈利」是上游的单笔平仓盈利榜：一行一次平仓（地址、品种、方向、盈利、平仓那一刻的杠杆和时间），同一个地址可以占好几行，最多前 100 笔。":
    "The leaderboard: day, week, month and all-time windows, ranked by P&L, return, volume or account value, top 100 each, with rank, address, P&L, return, volume and account value. The weekly board ranked by P&L adds a “7 days ago” rank. A fifth tab, “Biggest wins”, is upstream's board of single closes: one close per row (address, instrument, side, profit, leverage at the close and its time); one address can hold several rows, at most the top 100.",
  "永续钱包页（点地址进去，/perps/wallet/<地址>）：权益和当前仓位（品种、方向、数量、开仓价、本站算的名义价值、浮盈、权益回报）、本站记下的这个地址近 90 天的开平仓、在周盈亏榜上的名次和近 60 天的走势。":
    "The perps wallet page (click an address, /perps/wallet/<address>): equity and current positions (instrument, side, size, entry, notional computed by the site, unrealized P&L, return on equity), the opens and closes the site recorded for the address over 90 days, and its weekly P&L rank with a 60-day trend.",
  "用表上面的两排按钮换窗口和排序，写在地址栏里（?window=、?sort=），复制链接打开是同一张表。":
    "Switch window and sort with the two button rows above the table; both go into the address (?window=, ?sort=), so a copied link opens the same table.",
  "任意地址都能开钱包页：把 0x 开头的 42 位地址接在 /perps/wallet/ 后面。同一个地址在预测盘钱包表里也有时，两个钱包页互相给链接。":
    "Any address has a wallet page: append the 42-character 0x address to /perps/wallet/. When the same address is in the prediction-market wallet table, the two wallet pages link to each other.",
  "排行榜是上游的数，本站每个窗口和排序缓存 10 分钟，没重算；读不到时给上一次读到的并标明。「7 天前」来自本站每天存的周盈亏榜前 500 名。":
    "The leaderboard is upstream's figures, cached 10 minutes per window and sort and not recomputed; when a read fails the last copy is shown and marked. “7 days ago” comes from the weekly P&L board's top 500 the site stores daily.",
  "钱包页的持仓是打开时按需读的，缓存 5 分钟；全站每分钟最多读 30 次，用完了页面会说「稍后再试」，本站已有的开平仓和名次照样显示。杠杆是上游给的；上游没有清算价，「估算清算价」是本站按开仓价、杠杆和品种的最高杠杆估算的，带清算说明。上游说某些品种这次没读到时，页面会写出来，不当作没有仓位。":
    "Wallet positions are read on demand when the page opens and cached 5 minutes; the whole site reads at most 30 a minute, and when those are used the page says to try again later while still showing the site's recorded opens, closes and ranks. Leverage comes from upstream; upstream gives no liquidation price, so “Est. liquidation price” is the site's estimate from the entry price, the leverage and the instrument's maximum leverage, shown with the liquidation caveats. When upstream says some instruments were not read this time, the page says so instead of treating them as no position.",
  "地址一样不等于是同一个人。全部是研究读数，不是信号：不发告警、不进战绩，不进数据接口和 CSV。":
    "The same address is not proof of the same person. All research readings, not signals: no alerts, not in the track record, not in the data API or CSV.",
  "预测盘和永续互相挂链接：BTC、ETH、SOL、原油、黄金、标普和 Pre-IPO 公司的预测盘事件页上有一条「同一标的的永续」（价格和资金费率），永续品种页上有一条「相关的预测盘事件」。按标题关键词配对，管理员可以手工加、删；没有配对时不显示。":
    'Prediction-market and perpetual pages link to each other: event pages for BTC, ETH, SOL, oil, gold, the S&P and Pre-IPO companies carry a "Perpetuals on the same asset" strip (price and funding rate), and perp instrument pages carry "Related prediction-market events". Pairs come from keywords in the title; admins can add or remove pairs by hand; nothing shows when there is no pair.',
  // 阶梯盘（Y12，T35）
  "「阶梯倒挂」（加总表下面）：同一个问题问了几个门槛的事件（「会不会涨到 X」），按逻辑更该贵的那格，卖一反而低于更该便宜的那格的买一，买前一格、卖后一格，扣过两边吃单手续费每股还剩多少。一条阶梯一行，写差额最大的那一对和一共几对；表空着是常态。":
    "“Ladder inversions” (below the sums table): in events that ask one question at several levels (“will it rise to X”), the rung that should cost more is offered below the bid of a rung that should cost less, so buying one and selling the other leaves money per share after taker fees on both legs. One row per ladder, with the widest pair and how many pairs there are; an empty table is normal.",
  "阶梯倒挂按档位名判断哪格更该贵（「↑ 100,000」「↓ 60,000」），两格的条件要真是包含关系两腿才没有风险，结算条件以 Polymarket 市场规则为准。读的是这一页负风险加总已经读到的事件，加上成交最大的 60 个非负风险事件，每 10 分钟一轮；付费用户可以在个人页「监控规则」里开「阶梯倒挂提醒」，站点开关默认关。":
    "Ladder inversions judge which rung should cost more from the rung names (“↑ 100,000”, “↓ 60,000”); the legs are only riskless if one condition really contains the other, and Polymarket's market rules decide settlement. Read: the events the neg-risk sums already fetched plus the 60 non-neg-risk events that trade most, every 10 minutes. Paid members can switch on a “Ladder inversion alert” under Monitoring on their account page; the site switch is off by default.",
  "隐含分布：这个事件是阶梯盘（同一个问题问了几个门槛或几个区间）时，区间盘画每个区间的价格柱，门槛盘画每格现在和 24 小时前的价格，标出隐含中位数、24 小时前的中位数，有盘口倒挂就列出来；配上了永续的，再标永续现价落在哪一格。":
    "Implied distribution: when the event is a ladder (one question at several levels or ranges), range ladders show a price bar per bin and threshold ladders show each rung's price now and 24 hours ago, with the implied median and the median 24 hours ago marked and any book inversions listed; when a perpetual is paired with the event, its price is marked on the nearest rung.",
  // -------- 新盘雷达(/new,2026-12-18,Y13 T36)。页面上的字在 newMarkets 分片。
  "Polymarket 新上线的市场，谁先进场：首批大单、进场的新钱包、第一小时的价格怎么走。":
    "Markets that just went live on Polymarket and who got in first: the first big trades, the new wallets that came in, and how the price moved in the first hour.",
  "顶上四格：这段时间上线了几个新盘、上线 24 小时内出现首批大单的有几个、实时推送连着没有、个人提醒在哪里设。":
    "Four boxes on top: how many new markets went live in the window, how many had first big trades within 24 hours of launch, whether the live feed is connected, and where to set your own alert.",
  "新盘表：一行一个新盘，新的在前：市场和所属事件、上线多久（结算了的标结果）、上线后最早的三笔大单（几分钟后、买卖、结果、金额、价格，聪明钱和新钱包带标记）、新钱包 / 钱包数、第一小时的价格小图和起止价、现价、24 小时成交。":
    "The new-markets table, one row per new market, newest first: the market and its event, how long ago it went live (settled ones show the result), the earliest three big trades after launch (minutes after, buy or sell, outcome, size, price, with smart money and new wallets tagged), new wallets / wallets, a small first-hour price chart with start and end prices, the current price and 24h volume.",
  "选时间窗（24 小时 / 6 小时）；「只看有大单的」只留下上线 24 小时内出现过大单的新盘。筛选写在地址里，页面每 60 秒自己刷新。":
    'Pick a window (24 hours / 6 hours); "With big trades only" keeps the new markets that had a big trade within 24 hours of launch. The filters go into the address, and the page refreshes itself every 60 seconds.',
  "点市场名打开市场卡，点事件名打开事件页。想在新盘一出现大单就收到通知：在个人页「监控规则」里打开「新盘首批大单提醒」，设单笔最低金额（默认 $10,000）。付费档可用，站点开关默认关。":
    "Click a market for its market card and an event for the event page. To be told when a new market gets a big trade, switch on the new-market alert under Monitoring on your account page and set a minimum per trade ($10,000 by default). Paid tier only, and the site switch starts off.",
  "新盘来自 Polymarket 市场实时推送里的 new_market 事件，上线时刻是本站收到的时刻；本站没连着的那段时间上线的市场不在这里。5 分钟、15 分钟、整点、4 小时这类短周期涨跌盘一天上千个，只计数不列。":
    "New markets come from the new_market events in Polymarket's live market feed, and the launch time is when this site received it; markets that went live while this site was not connected are not here. Short up/down markets (5-minute, 15-minute, hourly, 4-hour) number over a thousand a day and are counted but not listed.",
  "首批大单是本站告警门槛以上的成交，不是全部成交。新钱包只数打出这些大单的钱包：第一笔活动离这一笔不到 7 天，或一共只做过不超过 5 个市场；没读过年龄的不算，所以是下限。":
    "First big trades are trades above this site's alert floor, not every trade. New wallets counts only the wallets behind those trades whose first activity was less than 7 days before it, or that have traded 5 markets or fewer in all; wallets whose age was never read are left out, so it is a lower bound.",
  "第一小时的价格是首个结果每分钟的买一卖一中间价（价差超过 10¢ 用成交价），本站同时最多跟 100 个新盘；没跟上的用行情快照的 5 分钟线补，都没有就是「—」。":
    "The first-hour price is the first outcome's mid between best bid and best ask each minute (the last trade when the spread is over 10¢), for up to 100 new markets at a time; missed ones are filled from the market snapshot's 5-minute line, and with neither it shows \"—\".",
  "同一条推送里的 market_resolved（市场结算）会让持仓榜的结算进度和结算清零记录早一点去查，口径不变。全部是研究读数，不是信号：不进战绩。":
    "The market_resolved events in the same feed make the holdings resolution tracker and the settlement wipe-out record check sooner, with the same rules. All of it is research reading, not a signal: not in the record.",
  // -------- 持仓者发言(/voices,2026-12-18,Y15 T37)。页面上的字在 voices 分片。
  "持有人自己怎么说：Polymarket 评论区里聪明钱和大额持有人的发言。":
    "What holders say themselves: comments from smart money and large holders in Polymarket's comment section.",
  "顶上四格：所选时间窗里存下的发言条数、其中聪明钱的、发言的钱包数、评论区上次读到的时刻。":
    "Four boxes on top: how many comments were kept in the chosen window, how many came from smart money, how many wallets commented, and when the comment section was last read.",
  "发言流：新的在前，每条写作者（Polymarket 上公开的名字，没公开就是缩写的地址）、聪明钱标记、作者在这个市场的持仓、多久以前、正文和所在的市场。":
    "The comment stream, newest first: each shows the author (their public Polymarket name, or a shortened address when the name is not public), a smart-money tag, the author's position in that market, how long ago, the text and the market.",
  "选时间窗（24 小时 / 7 天 / 30 天）、只看聪明钱、作者持仓下限（不限 / $10K / $100K）。筛选写在地址里，页面每 60 秒自己刷新。":
    "Pick the window (24 hours / 7 days / 30 days), smart money only, and a minimum author position (any / $10K / $100K). Filters live in the address, and the page refreshes itself every 60 seconds.",
  "点作者打开本站的钱包页，点市场名打开市场卡；市场卡上也有一块「持仓者发言」，列这个市场最近 30 天的 5 条。想收通知：在个人页「监控规则」里打开「持仓者发言提醒」，设作者持仓门槛（默认 $10,000）或只看聪明钱。付费档可用，站点开关默认关。":
    "Click an author to open this site's wallet page and a market name to open the market card; the market card also has a “Holder comments” block with up to 5 comments from the last 30 days. For notifications, switch on “Holder comment alerts” under Monitoring on your account page and set a minimum author position (default $10,000) or smart money only. Paid plans; the site switch is off by default.",
  "来自 Polymarket 评论区，不代表本站观点。本站每小时读一次未平仓量前 50 的市场所在事件的评论（只要持有人的、带持仓），评论只按纯文本显示，链接全部去掉。":
    "From Polymarket's comment section; not this site's views. Every hour this site reads the comments (holders only, with positions) on the events behind the top 50 markets by open interest; comments are shown as plain text only and every link is removed.",
  "只留作者在聪明钱池里、或在这个事件的某个市场持仓不少于 $1,000 的；去掉太短的（不到 12 个字）、带链接的、和之前重复的、被举报 3 次以上的；正文最多 500 字。":
    "Only comments whose author is in the smart-money pool or holds at least $1,000 in one of the event's markets are kept; too-short ones (under 12 characters), ones with links, repeats and ones reported 3 or more times are dropped; text is kept up to 500 characters.",
  "持仓是本站读到时按行情快照价格折的美元，不是现在的；作者的交易钱包取 Polymarket 资料里的代理钱包。只陈述读数，不推断意图，不进战绩。":
    "Positions are valued in dollars at the market snapshot's price when this site read them, not now; the author's trading wallet is the proxy wallet on their Polymarket profile. Readings only, no guess at intent, not in the record.",
  // -------- 流动性奖励(/rewards,2026-12-18,Z4)。页面上的字在 rewards 分片。
  "哪些市场的流动性奖励多、竞争少，在中间价附近挂 $1,000 每天大概能分到多少。":
    "Which markets pay large liquidity rewards with little competition, and roughly what $1,000 resting near the midpoint would earn a day.",
  "顶上四格：有奖励（每天 ≥ $1）的市场数和全站每天合计；筛出来的市场数和合计；其中官方竞争度为 0 的；收益估算显示没有、排名相关多少。":
    "Four tiles at the top: markets with rewards ($1 a day or more) and the site-wide daily total; the filtered markets and their total; those among them with competitiveness 0; and whether the earnings estimate is shown, with its rank correlation.",
  "奖励表：一行一个市场，默认按每日奖励从高到低：市场名（品类；开了持仓奖励的标「持仓奖励」）、每日奖励（带长短条）、最大价差、最小份数、官方竞争度、估算日收益和估算年化（门槛开着才有这两列）、当前价差、现价、24 小时成交、截止。":
    "Rewards table: one row per market, largest daily reward first: the market (category; markets that also pay holding rewards are tagged “Holding rewards”), daily reward (with a bar), max spread, min size, competitiveness, estimated daily earnings and estimated APR (these two only while the check passes), spread, price, 24h volume and end date.",
  "「每日奖励至少」选一档（全部、$10、$50、$100 以上），点表头换排序；品类和「只看自选」在顶上的筛选条里。筛选和排序写在地址里，页面每 5 分钟自己刷新。":
    "Pick a level under “Daily reward at least” (All, $10+, $50+, $100+) and click a column header to sort; category and “Watchlist only” are in the filter bar at the top. Filters and sorting go into the address, and the page refreshes itself every 5 minutes.",
  "点市场名打开市场卡，卡上「流动性奖励」一块写着这个市场的计分条件、官方竞争度和估算。":
    "Click a market name to open its market card; the “Liquidity rewards” block there shows the market's scoring rules, competitiveness and estimate.",
  "数来自 Polymarket CLOB 公开的奖励列表，本站每 30 分钟读一轮，只存每天 ≥ $1 的市场；每天的奖励按每分钟抽样的挂单得分分给所有挂单的人。":
    "The figures come from the public rewards list of Polymarket's CLOB, read every 30 minutes, keeping markets that pay $1 a day or more; each day's reward is split among everyone with resting orders by their score, sampled every minute.",
  "一张挂单的分 = ((最大价差 − 离中间价的距离) / 最大价差)² × 份数，不到最小份数、离得比最大价差远的不算；中间价在 10¢–90¢ 之间只挂一边按三分之一算，之外两边都要挂。":
    "An order scores ((max spread − distance from the midpoint) / max spread)² × size; orders below the min size or farther out than the max spread do not count; with the midpoint between 10¢ and 90¢ a one-sided order counts a third, outside that range both sides are required.",
  "估算：每日奖励前 200 的市场每 30 分钟读一次盘口，按上面的公式算整本盘口的分，再算在中间价上下 1¢ 各挂 $500（Yes 的买单和 No 的买单）能分到的份额。前 100 个市场上，盘口算出的分和官方竞争度的排名相关不到 0.6 时，估算两列整列不显示，页脚写原因。":
    "Estimate: the order books of the 200 largest daily rewards are read every 30 minutes and scored with the formula above, then the share earned by $500 on each side 1¢ from the midpoint (a Yes bid and a No bid) is worked out. When the book scores and Polymarket's competitiveness have a rank correlation below 0.6 over the top 100 markets, both estimate columns are hidden and the footer says why.",
  "官方竞争度的口径 Polymarket 没公开，只看大小。全部是研究读数，不是做市建议：不进告警和战绩。":
    "Polymarket has not published how competitiveness is computed, so read it only as higher or lower. All research readings, not market-making advice: nothing here feeds alerts or the record.",
  // -------- 永续爆仓(/perps/liquidations,2026-12-18,Z6)。页面上的字在 perps 分片。
  "Polymarket 永续成交流水里上游标出的爆仓：全站多空各爆了多少、哪些品种爆得多、最新的几笔，和 ≥ $50,000 的大额成交。":
    "Liquidations flagged upstream on Polymarket's perpetuals trade tape: how much was liquidated on each side site-wide, which instruments saw the most, the latest ones, and fills of $50,000 and up.",
  "顶上四个数：近 24 小时多头、空头被强平的名义额（下面一行是近 7 天）、爆仓笔数和最大一笔、成交最近一次读到是多久以前。":
    "Four numbers at the top: the notional of longs and of shorts liquidated in the last 24 hours (the line below gives 7 days), the number of liquidations and the largest one, and how long ago trades were last read.",
  "全站多空爆仓：近 7 天，绿色朝上是多头被强平，红色朝下是空头，一根柱 1、4 或 24 小时（按你所在的时区）。":
    "Longs and shorts liquidated, site-wide: the last 7 days, longs in green pointing up and shorts in red pointing down, one bar per 1, 4 or 24 hours (in your own time zone).",
  "各品种近 24 小时：有爆仓的品种按多空合计排，列多头、空头、笔数、最大一笔和最近一笔；超过 15 分钟没读到成交的品种标「采集慢了」。":
    "By instrument, last 24 hours: instruments with liquidations, largest long plus short total first, with longs, shorts, count, the largest and the most recent; instruments whose trades have not been read for over 15 minutes are tagged “Reading late”.",
  "最新爆仓：全站最新 50 笔，时间、品种、被强平的一边、名义额、成交价和上游给的标记价。":
    "Latest liquidations: the latest 50 across all instruments, with time, instrument, the side liquidated, notional, fill price and the mark upstream gives.",
  "大额成交：名义额 ≥ $50,000 的成交（含爆仓行），方向是主动方。":
    "Large fills: fills of $50,000 notional and up (liquidations included); the side is the taker's.",
  "各品种页「清算地图（估算）」下面是「实际爆仓（近 24 小时）」：这个品种每小时的多空爆仓和最新 10 笔。":
    "On each instrument's page, “Actual liquidations (last 24 hours)” sits under “Liquidation map (estimated)”: that instrument's longs and shorts liquidated per hour and its latest 10.",
  "在图上换一根柱的宽度（1 / 4 / 24 小时），把鼠标放在柱上或用左右方向键看每一段的多空和笔数。":
    "Switch the bar width on the chart (1 / 4 / 24 hours), and hover a bar or use the arrow keys to see each bar's longs, shorts and count.",
  "大额成交表可以选品种、方向（主动买入 / 主动卖出）、最低名义额（$50K、$100K、$250K、$1M）和时间窗（24 小时 / 7 天），每页 100 笔；筛选写在地址栏里，复制链接打开是同一页。上面的数、图和两张爆仓表不跟这些筛选。":
    "The large-fills table can be filtered by instrument, side (taker buy / taker sell), minimum notional ($50K, $100K, $250K, $1M) and window (24 hours / 7 days), 100 fills a page; the filters go into the address, so a copied link opens the same page. The numbers, the chart and the two liquidation tables above do not follow these filters.",
  "点品种名进品种页，估算的清算地图和实际爆仓放在一起看。":
    "Click an instrument to open its page, where the estimated liquidation map and actual liquidations sit together.",
  "想在爆仓时收到通知：在个人页「监控规则」里打开「永续爆仓提醒」，设一串合计至少多少（默认 $250,000）、品种和被强平的一方；同一品种同一方向相隔 60 秒以内的爆仓连成一串，15 分钟最多一条。付费档可用，站点开关默认关。":
    "To be told about liquidations, switch on the perps liquidation alert under Monitoring on your account page, with a minimum per run ($250,000 by default), instruments and the side liquidated; liquidations on one instrument and side less than 60 seconds apart form one run, with at most one alert every 15 minutes. Paid tier only, and the site switch starts off.",
  "上游只给保险基金接管（backstop）的成交打爆仓标记，盘口上的普通强平和自动减仓没有标记，所以每个爆仓数都是下限。被强平的是哪边按成交价对标记价判断：低于标记价是多头，高于是空头。":
    "Upstream flags only fills taken over by the insurance fund (backstop) as liquidations; ordinary liquidations on the book and auto-deleveraging carry no flag, so every liquidation figure is a lower bound. The liquidated side is read from the fill price against the mark: below the mark is a long, above is a short.",
  "11-13 起爆仓按每块不超过 $10 万分批平，一次大爆仓是一串小成交，笔数会显得多。":
    "Since 11-13 liquidations are closed in slices of at most $100K, so one large liquidation is a string of smaller fills and the count looks high.",
  "成交每 2 分钟读一轮：24 小时成交额前 8 的品种每轮读，其余每 10 分钟；读得慢只会晚，不会少。没走完的、有没读到的小时的那一段画浅，「—」是没有读数，不是 0。":
    "Trades are read every 2 minutes: the 8 instruments with the most 24-hour volume every round, the others every 10 minutes; slow reading only makes figures late, never short. Bars still running or with unread hours are drawn lighter, and “—” means no reading, not 0.",
  "只陈述上游标出的成交，不推断谁被强平。全部是研究读数：不进战绩和 CSV；爆仓明细和每小时汇总在数据接口里有（接入文档 §28）。":
    "It states the fills upstream flags and does not guess who was liquidated. All research readings: not in the record or CSV; the liquidation fills and hourly totals are in the data API (API reference §28).",
};
