// /docs 使用指南分片 —— 键=中文原文,值=英文译文。
// 数据源是 app/docs.ts(中文唯一源);本分片完整性由 app/docs.test.ts 的机器闸
// 保证(数据层每段中文必须在合并字典里有键)。与顶栏同名的节名(大单流 /
// 拆单累计 / …)复用各页分片的既有键,不在此重复(同键同值纪律)。
//
// 译法纪律:引号里的界面名用该页英文界面上的原词(“Auto-refresh”“Watch
// market”…)。
export const DICT_DOCS: Record<string, string> = {
  // -------- 页面骨架(app/docs/DocsView.tsx 的字面量)
  使用指南: "User guide",
  "只读 · 非投资建议": "Read-only · not investment advice",
  "WhaleWatch 只读取 Polymarket 的公开数据，不交易、不托管资金。页面上的战绩都是纸面统计，不构成投资建议。":
    "WhaleWatch only reads Polymarket's public data; it doesn't trade and doesn't hold funds. Every track record on the site is a paper statistic, not investment advice.",
  "每个页面能做什么、怎么用。第一次来先读「三分钟上手」，想找某个功能就看「按目标找页面」。":
    "What every page does and how to use it. New here? Start with “Get started in three minutes”; looking for something specific? Try “Find a page by goal”.",
  能做什么: "What you can do",
  小贴士: "Tips",
  相关: "Related",
  "打开 ↗": "open ↗",
  "数字怎么算、怎么读：功能说明书 →":
    "How the numbers are computed and read: Feature guide →",

  // -------- 目录分组(市场 / 资金 / 鲸鱼 / 信号与战绩 复用顶栏既有键)
  开始: "Getting started",
  账户与推送: "Account & notifications",
  更多: "More",

  // -------- start
  三分钟上手: "Get started in three minutes",
  "WhaleWatch 是什么，第一次来先看哪几页。":
    "What WhaleWatch is, and which pages to open first.",
  "WhaleWatch 7×24 小时盯着 Polymarket 预测市场：谁在下大单，谁把大仓拆成小单悄悄买，哪些新钱包一上来就重注，以及历史战绩好的「聪明钱」钱包在买什么、手里拿着什么。":
    "WhaleWatch watches Polymarket's prediction markets around the clock: who is placing large orders, who is quietly building a big position out of small orders, which brand-new wallets bet big straight away, and what wallets with a strong track record (“smart money”) are buying and holding.",
  "本站发出的每一条告警，事后都会被自动打分（1 小时、24 小时后的价格，和最终结算结果），成绩连同难看的部分一起公开。":
    "Every alert this site sends is scored automatically afterwards (the price 1 hour and 24 hours later, and the final settlement), and the results are published in full, unflattering parts included.",
  "全站只读 Polymarket 的公开数据：不交易、不托管资金、不需要连接钱包，浏览所有页面也不用注册。":
    "The whole site only reads Polymarket's public data: it doesn't trade, doesn't hold funds and never asks you to connect a wallet, and you can browse every page without signing up.",
  "这是研究和监控工具，不是投资建议。把它当成找线索的仪器，而不是照着下单的信号源。":
    "It is a research and monitoring tool, not investment advice. Use it to find leads, not as a feed of trades to copy.",
  "先看首页「总览」：全站指标、异动榜和鲸鱼动作流，知道现在哪里在动。":
    "Start on the home page, “Overview”: the site-wide figures, Movers and the whale feed show where things are moving right now.",
  "打开「大单流」，金额下限保持 $10,000，看看过去 24 小时谁下了大单。":
    "Open “Large trades”, keep the minimum amount at $10,000, and see who placed large orders in the past 24 hours.",
  "点任意一行的钱包地址，新标签页会打开它的钱包档案：胜率、盈亏、持仓和交易风格。":
    "Click the wallet address on any row: its wallet dossier opens in a new tab, with win rate, P/L, positions and trading style.",
  "对某个市场感兴趣，点行里的 🎯 打开它的市场卡，一页看清聪明钱在这个市场做了什么。":
    "Interested in a market? Click 🎯 on its row to open the market card and see on one page what smart money has done there.",
  "去「共识 / 分歧」，看几个聪明钱钱包有没有在同一个市场站到同一边。":
    "Go to “Consensus / Disagreement” to see whether several smart-money wallets have taken the same side of the same market.",
  "想收到推送：加入顶栏的「TG 频道」，或者登录后在「我的 → 监控规则」按自己的条件订阅。":
    "To get notifications, join the “TG Channel” from the top bar, or sign in and subscribe on your own terms under “My account → Monitoring”.",
  "想知道这些信号靠不靠谱：看「信号战绩」和「策略中心」，那里只有事后结算出来的成绩。":
    "To judge whether the signals hold up, see “Signal Record” and “Strategy Center”: they only show results settled after the fact.",
  "看不懂的图标或名词，鼠标停上去（手机上点一下）就有解释；完整的定义表在「说明」。":
    "Hover over any icon or term you don't recognise (tap it on a phone) for an explanation; the full list of definitions is in “Glossary”.",
  "手里已经有一个 Polymarket 链接或钱包地址？点顶栏的搜索（或按 / 键）粘贴进去，直接打开它的市场卡或钱包档案。":
    "Already have a Polymarket link or a wallet address? Click search in the top bar (or press /) and paste it to open its market card or wallet dossier directly.",

  // -------- search(节名「搜索」、链接名「全市场总表」「市场卡」「钱包档案」复用既有键)
  "顶栏的搜索每一页都有：手里有链接或地址就粘贴，没有就按名字找。":
    "Search is in the top bar of every page: paste a link or an address if you have one, or look a market up by name.",
  "粘贴 Polymarket 的市场或事件链接、钱包地址（区块浏览器的地址页链接也行）或 0x 开头的 conditionId，直接去它的市场卡、事件页或钱包档案。":
    "Paste a Polymarket market or event link, a wallet address (a block explorer's address page link works too) or a conditionId starting with 0x, and go straight to its market card, event page or wallet dossier.",
  "输入市场或事件的名字（英文），在成交最大的 1,000 个市场里找：先列事件和它下面有几个市场，再列市场和它第一个结果的现价，两样都带着 24 小时成交额。":
    "Type the name of a market or event to search the 1,000 largest markets by volume: events come first with their number of markets, then markets with the price of their first outcome, both with 24-hour volume.",
  "输入 0x 开头的半截地址（0x 后面至少 4 位），列出聪明钱池和候选里这个开头的钱包。":
    "Type the beginning of an address (0x and at least 4 more characters) to list the wallets in the smart-money pool and among the candidates that start with it.",
  "点顶栏的搜索，或者按 / 键（Ctrl+K 也行，Mac 上是 ⌘K）。手机上它是菜单钮左边的放大镜。":
    "Click search in the top bar, or press / (Ctrl+K also works, ⌘K on a Mac). On a phone it is the magnifying glass to the left of the menu button.",
  "粘贴或输入，用 ↑ ↓ 选一行，按回车打开，也可以直接点；按 Esc 或点面板外面关掉。":
    "Paste or type, pick a row with ↑ ↓ and press Enter to open it, or just click the row; press Esc or click outside the panel to close it.",
  "粘贴的是单个市场的链接时，按回车才向 Polymarket 查这是哪个市场；链接指向的是一个有好几个市场的事件，就列出来让你选。":
    "For a link to a single market, pressing Enter asks Polymarket which market it is; if the link turns out to be an event with several markets, they are listed for you to pick from.",
  "对得上的市场多于 8 个时，最后一行「在全市场总表里看全部 N 个」带着这个词去全市场总表。":
    "When more than 8 markets match, the last row, “See all N in the all-markets table”, opens the all-markets table with the same words filled in.",
  "按名字找不到，不代表这个市场不存在：成交排在 1,000 名以外的市场不在搜索范围里，粘贴它在 Polymarket 的链接照样能打开。":
    "Not finding a market by name does not mean it does not exist: markets outside the top 1,000 by volume are not searched, but pasting the market's Polymarket link still opens it.",
  "钱包只能按地址找。本站不存钱包的名字，只带用户名的个人主页链接（polymarket.com/@名字）认不出是哪个钱包：到那个主页上复制 0x 开头的地址再粘贴。":
    "Wallets can only be found by address. This site does not store wallet names, so a profile link that carries only a username (polymarket.com/@name) cannot be matched to a wallet: copy the address starting with 0x from that profile page and paste it.",
  "再次打开搜索时，上次输入的词还在，而且是选中的，直接打字就换掉它。":
    "When you open search again, your last query is still there and selected, so typing replaces it.",
  "正在别的输入框里打字时，/ 键就是一个普通的斜杠，不会打开搜索。":
    "While you are typing in another input box, / is an ordinary slash and does not open search.",

  // -------- goals
  按目标找页面: "Find a page by goal",
  "不知道该去哪一页？从你想回答的问题出发。":
    "Not sure which page you need? Start from the question you want answered.",
  "Polymarket 现在整体在发生什么？":
    "What is happening across Polymarket right now?",
  "现在谁在下大单？": "Who is placing large orders right now?",
  "有没有人把大仓拆成小单悄悄买？":
    "Is anyone quietly building a big position out of small orders?",
  "某个市场上，聪明钱都做了什么？":
    "What has smart money done in a particular market?",
  "一个事件下有好几个市场，想放在一起比？":
    "One event, several markets: how do they compare side by side?",
  "最近哪些品类、哪些市场不对劲？":
    "Which categories and markets have been acting strangely lately?",
  "有人在下串关（组合单）吗？押了什么？":
    "Is anyone placing parlays (combos)? On what?",
  "Polymarket 的赔率本身准不准？": "Are Polymarket's odds themselves accurate?",
  "好几个聪明钱是不是在押同一边？":
    "Are several smart-money wallets backing the same side?",
  "聪明钱手里还拿着什么？谁刚加仓、清仓？":
    "What is smart money still holding? Who just added or exited?",
  "「聪明钱」名单怎么来的？最近谁赢了大钱？":
    "Where does the smart-money list come from? Who has won big lately?",
  "我自己的钱包算不算聪明钱？": "Would my own wallet count as smart money?",
  "这个钱包靠不靠谱？": "Is this wallet any good?",
  "本站刚发了哪些告警？准不准？":
    "What alerts has this site just sent, and were they right?",
  "照着信号买，纸面上能赚吗？":
    "Would buying on the signals make money on paper?",
  "本站公开发出的信号，最后成绩怎样？":
    "How did the signals this site published actually turn out?",
  "怎么按我的条件收推送？": "How do I get notifications on my own terms?",
  监控规则与通知: "Monitoring rules & notifications",

  // -------- basics
  每页都通用的操作: "Controls that work on every page",
  "刷新、筛选、图标和几条约定，学一次全站通用。":
    "Refreshing, filters, icons and a few conventions: learn them once, use them everywhere.",
  "页头右侧的刷新控件写着数据是几点更新的。打开「自动刷新」后按页面的节奏自动拉新，间隔写在开关旁边。加载失败时按钮变成「重试」，表里保留上一次的数据并注明时间。":
    "The refresh control on the right of the page header shows when the data was last updated. Turn on “Auto-refresh” and the page fetches new data on its own schedule, with the interval shown next to the switch. If a load fails, the button turns into “Retry” and the table keeps the previous data, marked with its time.",
  "标题旁的灰色小标签（比如「实时扫描 · 不落库」「净买入是上界」）写的是这一页数字的算法和限制，点开看全文。表头的「?」和各种图标，鼠标停上去（手机上点一下）都有解释。":
    "The small grey tag next to a page title (such as “Live scan · nothing stored” or “Net buy is an upper bound”) says how the page's numbers are computed and where they stop; click it for the full text. Column headers with a “?” and all the icons explain themselves when you hover over them (or tap them on a phone).",
  "市场名下面的三个小按钮：⧉ 复制这个市场的 slug，↗ 打开外部交易页，🎯 在新标签页打开本站的市场卡。点钱包地址也一律在新标签页打开钱包档案，不会打断你正在看的列表。":
    "Under each market name are three small buttons: ⧉ copies the market's slug, ↗ opens the external trading page, and 🎯 opens this site's market card in a new tab. Wallet addresses also always open the wallet dossier in a new tab, so you never lose your place in a list.",
  "大单流、拆单累计、共识 / 分歧三页和总览的鲸鱼动作流可以打开「提示音」：有新记录时响一声，适合挂在后台盯盘。":
    "On Large trades, Accumulation and Consensus / Disagreement, and for the whale feed on Overview, you can switch the sound on: it chimes for each new record, handy when the page sits in a background tab.",
  "「—」的意思是判不了，不是 0：比如战绩太长被截断、钱包是做市机器人、数据这次没取到。用到它的表下面，灰色说明条会写明原因。":
    "“—” means “can't tell”, not zero: for example the record was too long and got truncated, the wallet is a market-making bot, or the data couldn't be fetched this time. Tables that use it explain why in the grey note underneath.",
  "表格里的时间按你浏览器的本地时区显示；日榜、每日存证、未平仓量这类按天的数据，按 UTC 日划分。":
    "Times in tables are shown in your browser's local time zone; daily data such as the daily boards, the daily evidence digest and open interest is split by UTC day.",
  "多数页面会把筛选条件写进网址：复制地址栏发给别人，对方打开就是同一个视图。":
    "Most pages write your filters into the URL: copy the address bar and send it, and the other person sees the same view.",
  "右上角「EN / 中文」切换语言，网址跟着换（英文版的网址以 /en 开头），复制给别人打开就是这个语言；旁边的太阳 / 月亮图标切换浅色和深色（默认跟着系统走）；手机上这两样和导航一起收在「菜单」里。":
    "Switch languages with “EN / 中文” at the top right. The address changes with it (English addresses start with /en), so a copied link opens in that language. The sun / moon icon beside it switches between light and dark (it follows your system by default). On a phone both are under “Menu”, with the navigation.",
  "顶栏时钟前面的小圆点：绿色并写着「实时」，是刚读到扫描成交的循环在按时跑；琥珀色是它滞后了，页面上的数据可能不是最新的；灰色是没读到引擎现在的状态。点它打开系统状态页。":
    "The small dot in front of the top-bar clock: green with the word “Live” means the trade scanner was just read as running on schedule; amber means it is behind, so the data on the page may be out of date; grey means there is no current reading of the engine. Click it to open the system status page.",

  // -------- scan
  "逐笔看 Polymarket 全市场的大额成交，一切观察从这里开始。":
    "Every large trade across all of Polymarket, fill by fill. This is where all observation starts.",
  "列出所选时间窗内金额达到门槛的每一笔成交：时间、市场和结果、买卖方向、金额、价格（也就是赔率，0 到 1 之间）、钱包、地址年龄和这个钱包的历史战绩。":
    "Lists every fill above the size threshold in the chosen window: time, market and outcome, buy or sell, amount, price (the odds, between 0 and 1), wallet, wallet age and the wallet's track record.",
  "钱包旁的徽章帮你快速定性：🏆 聪明钱，🆕 新钱包（地址年龄 30 天以内，红色是不到 7 天），🤖 高频做市机器人；特别大的巨鲸单金额前带 🐳。":
    "Badges next to the wallet give a quick read: 🏆 smart money, 🆕 fresh wallet (30 days old or less; red means under 7 days), 🤖 high-frequency market-making bot. Especially large whale trades get a 🐳 before the amount.",
  "表卡顶上的汇总行给出这批成交的笔数、总额、买方占比和最大一笔，永远和表里显示的行对得上。":
    "The summary line at the top of the table gives the number of fills, the total, the buy share and the largest fill, and always matches the rows shown in the table.",
  "体育和电竞的成交多一个灰色标签：开赛前写「赛前 2.5 小时」，开赛后写「赛中 40 分钟」。":
    "Sports and esports fills carry an extra grey tag: “Pre-game 2.5 h” before kick-off, “In-play 40 min” after it.",
  "表格上方的大单气泡带把同一批成交画成泡泡：越往上单笔越大（对数刻度），泡泡越大金额越大，绿色买入、红色卖出；鼠标停在泡泡上看市场、价格和钱包，点一下在新标签页打开市场卡。":
    "The large-trade bubble band above the table draws the same fills as bubbles: higher means a bigger fill (log scale), a bigger bubble means more money, green is a buy and red a sell. Hover a bubble for the market, price and wallet; click it to open the market card in a new tab.",
  "先用最常用的三个筛选：最低金额（$10k / $50k / $100k，或自己输入）、买卖方向、时间窗（1h / 6h / 24h）。":
    "Start with the three most-used filters: minimum amount ($10k / $50k / $100k, or type your own), side (buy or sell) and window (1h / 6h / 24h).",
  "要更细就点「更多筛选」：价格区间、市场类型（体育细到联盟）、地址年龄（≤1 天 / ≤7 天 / ≤30 天）。收起时，生效中的筛选以标签露在外面，可以逐个移除或「全部清除」。":
    "For finer control, click “More filters”: price range, market type (sports down to the league) and wallet age (≤1 day / ≤7 days / ≤30 days). When the panel is closed, active filters stay visible as tags that you can remove one by one or with “Clear all”.",
  "点「时间」或「金额」表头切换排序。":
    "Click the “Time” or “Amount” header to change the sort.",
  "点钱包地址看钱包档案，点 🎯 看这个市场的市场卡，点行末的 ↗ 到 Polygonscan 看链上交易。":
    "Click a wallet address for its dossier, 🎯 for the market's card, and ↗ at the end of the row for the on-chain transaction on Polygonscan.",
  "一个常用组合：价格 0.50–0.90 加地址年龄 ≤7 天，专门找为了一笔交易新开的钱包。":
    "A popular combination: price 0.50–0.90 plus wallet age ≤7 days, which surfaces wallets opened for a single trade.",
  "金额大不等于聪明：本站自己的体检显示，单看金额找不到优势。把大单当成值得点进去看的线索，再结合徽章和战绩判断。":
    "Big doesn't mean smart: this site's own audit found no edge in trade size alone. Treat a large trade as a lead worth clicking into, then judge it with the badges and the track record.",
  "单笔视角会漏掉把仓位拆成小单的人，配合「拆单累计」一起看。":
    "A fill-by-fill view misses people who split a position into small orders; use it together with “Accumulation”.",
  "气泡带太密时只画金额最大的 600 笔（手机上 150 笔），其余的只在表里；泡泡大小的刻度固定（$1M 画最大），安静的一段看上去就是安静的。":
    "When the bubble band is too dense it draws only the 600 largest fills (150 on a phone); the rest are only in the table. Bubble sizes are on a fixed scale (a $1M fill is drawn largest), so a quiet stretch looks quiet.",
  "这一页每次刷新都现拉 Polymarket 的公开数据，不存历史；第一次拉 24 小时可能要 5 到 15 秒，嫌慢就先切到 1h。":
    "This page fetches Polymarket's public data fresh on every refresh and stores no history; the first 24-hour load can take 5 to 15 seconds, so switch to 1h if that feels slow.",
  "这一页以前是首页。收藏过的带筛选的老链接（比如 /?minUsd=50000）会自动跳到这里，筛选不变。":
    "This page used to be the home page. Bookmarked links that carry filters (for example /?minUsd=50000) are forwarded here with the filters unchanged.",

  // -------- accumulation
  "把同一个钱包在同一个市场的多笔小单合起来看，抓单笔监控看不见的建仓。":
    "Adds up one wallet's many small orders in one market to catch position-building that single-fill monitoring can't see.",
  "把同一钱包在同一（市场 · 结果）上的多笔小额买入合成一行，按净买入（买入减卖出）排序。只统计每笔都低于 $10k、至少 3 笔的组合，所以和大单告警不会重复。":
    "Merges one wallet's small buys on the same (market · outcome) into a single row, sorted by net buy (buys minus sells). Only groups of at least 3 orders, each under $10k, are counted, so nothing here duplicates the large-trade alerts.",
  "每行给出净买入、平均买入价（赔率）、笔数、单笔最大、毛买入，以及钱包的地址年龄和战绩。":
    "Each row shows the net buy, average buy price (odds), fills, largest single order and gross buy, plus the wallet's age and track record.",
  "点一行展开，能看到堆出这个仓位的每一笔底单：时间、金额、价格。":
    "Click a row to expand it and see every underlying order that built the position: time, amount and price.",
  "疑似两边都买的标「对冲?」，买卖频繁来回的标「做市?」，这两类默认排到最后。":
    "Wallets that seem to buy both sides are tagged “Hedge?”, and those that keep flipping between buying and selling are tagged “MM?”; both sort to the bottom by default.",
  "页底「引擎推过的过档」是引擎自己记下的：每 5 分钟看一遍近 6 小时，同一钱包在同一结果上至少 3 笔、每笔不到 $10k 的买入，留存成本过了 $25k / $50k / $100k / $250k 其中一档就记一条，列近 7 天。":
    "The “Tier crossings the engine recorded” card at the bottom is what the engine records on its own: every 5 minutes it looks at the last 6 hours, and when one wallet's buys of one outcome, at least 3 and each under $10k, reach a retained cost of $25k / $50k / $100k / $250k, it records one row. The card lists the last 7 days.",
  "选时间窗（1H / 2H / 4H）和精度（$500 / $1k / $2k）：精度越低，越能抓到更小的拆单，但能覆盖的时间越短。默认 4H、$2k。":
    "Pick a window (1H / 2H / 4H) and a precision ($500 / $1k / $2k): a lower precision catches smaller split orders but covers a shorter stretch of time. The default is 4H and $2k.",
  "用「净买入」门槛（$10k / $25k / $50k，或自定义）过滤掉小仓位。":
    "Use the “Net buy” threshold ($10k / $25k / $50k, or custom) to filter out small positions.",
  "点表头按笔数、单笔最大或毛买入排序；展开行看底单，再点钱包地址核对它的历史战绩。":
    "Click a header to sort by fills, largest single order or gross buy; expand a row to see the orders, then click the wallet address to check its history.",
  "想收到过档推送：点页头的「订阅通知」，或在「我的 → 监控规则」里勾上「拆单累计」；从钱包页「关注钱包」、市场卡「关注市场」建的规则也默认带着它。":
    "To be notified of tier crossings, click “Subscribe” in the page header or tick “Split-buy accumulation” in a rule under “My account → Monitoring”; rules started from “Watch wallet” on a wallet page or “Watch market” on a market card include it by default.",
  "低于精度的卖出看不到，所以净买入只会偏高，标题旁写着「净买入是上界」。":
    "Sells below the precision are invisible, so the net buy can only be overstated; that's why the title says “Net buy is an upper bound”.",
  "拆单只是一种交易习惯，不是罪名：做市商和量化钱包也会小单执行，结合徽章和战绩再下判断。":
    "Splitting orders is a trading habit, not an accusation: market makers and quant wallets execute in small pieces too. Check the badges and track record before drawing conclusions.",
  "过档推送和页底那张卡是研究读数，不是信号，不进战绩；同一钱包、市场、结果 24 小时内只在升到更高一档时再推。上面的榜按你的筛选现算，那张卡是引擎当时记下的，数字对不上很正常。":
    "Tier-crossing pushes and the card at the bottom are research readings, not signals, and don't count toward the track record; the same wallet, market and outcome is pushed again within 24 hours only when it reaches a higher tier. The board above is computed live from your filters while the card is what the engine recorded at the time, so their numbers often differ.",

  // -------- market-card
  "一个市场一张卡：这里发生过的大单、聪明钱、拆单、新钱包和本站告警，聚在一页。":
    "One card per market: the large trades, smart money, split orders, fresh wallets and site alerts it has seen, all on one page.",
  "页头给出各结果的现价、24 小时成交量、流动性和距结算的时间，以及这个市场眼下是聪明钱共识、分歧，还是都没有。":
    "The header shows each outcome's current price, 24-hour volume, liquidity and time to resolution, and whether the market currently has smart-money consensus, disagreement or neither.",
  "下面十段依次是：01 复盘（默认是 K 线：蜡烛上标着本站告警，下面是成交、大单净流入、未平仓量、分歧轨迹和聪明钱持仓；也可以切到价格曲线，叠上本站告警和大额成交，下面三条窄带是分歧轨迹、聪明钱持仓和未平仓量）、02 聪明钱留存敞口（白名单钱包净买了多少、站哪边）、03 持仓透视（每边前 100 名持有人的均价、市值和浮盈亏，上面一张按建仓均价画的成本分布）、04 未平仓量走势、05 拆单累计、06 新钱包异常流（账龄 ≤7 天、单笔 ≥$5k 的买入）、07 本工具告警史（近 90 天，带验证结果）、08 出现在哪些组合单里（组合单雷达收录的、有一条腿押在这个市场上的组合单）、09 成交额历史（这个市场每天单笔 ≥$2k 的成交，按单笔金额分三档）、10 盘口深度（点一下读一次 CLOB 盘口，画两边从最优价往外累计的挂单和价差）。":
    "Below come ten sections: 01 Replay (candles by default, with this site's alerts marked on them and volume, large-trade net flow, open interest, the split track and smart-money holdings underneath; or switch to the price curve with this site's alerts and large trades overlaid, with three strips underneath for the split track, smart-money holdings and open interest), 02 Smart-money retained exposure (how much whitelisted wallets net-bought, and on which side), 03 Holders (average price, value and unrealized P/L of the top 100 holders on each side, with a cost distribution by average entry above), 04 Open interest trend, 05 Accumulation, 06 Fresh-wallet unusual flow (buys of ≥$5k from wallets ≤7 days old), 07 This tool's alert history (last 90 days, with validation results), 08 Combos that include this market (combos collected by the combo radar with a leg on this market), 09 Volume history (this market's fills of $2k or more each day, split into three tiers by fill size) and 10 Order book depth (read the CLOB book once per click, drawing each side's resting orders added up outward from the best price, and the spread).",
  "已过结束时间或已进入 UMA 结算流程的市场，页头可以点一下查结算走到哪一步：谁提议了哪个结果、预计几点结算、有没有被质疑。":
    "For a market past its end date or already in UMA resolution, one click in the header shows how far resolution has got: which outcome was proposed, when it is expected to settle and whether it has been challenged.",
  "点顶栏的搜索（或按 / 键），粘贴 Polymarket 的市场链接或 0x 开头的 conditionId，或者输入市场的名字，按回车打开。":
    "Click search in the top bar (or press /), paste a Polymarket market link or a conditionId starting with 0x, or type the market's name, and press Enter to open it.",
  "「市场卡」页自己的搜索框也收 Polymarket 链接、market slug 和 conditionId：粘贴后点「查看」；一个事件有多个市场时，从列表里选一个，或点列表上方的「并排看整个事件」打开事件页。":
    "The search box on the “Market Card” page itself also takes a Polymarket link, a market slug or a conditionId: paste it and click “View”; if the event has several markets, pick one from the list, or click “See the whole event side by side” above the list to open the event page.",
  "也可以从任何列表行的 🎯 直接打开；卡的网址可以直接分享。":
    "You can also open a card straight from 🎯 on any list row; the card's URL can be shared as is.",
  "复盘的 K 线打开就有：可以切 5 分钟、1 小时、1 天，大单门槛切 ≥$2k、≥$10k、≥$50k；在图上悬停、点按，或点一下图再按左右方向键逐根看开收高低、成交、大单流入流出、未平仓量、分歧轨迹、聪明钱持仓，和这一根里的告警与 UMA 结算进度。":
    "Replay candles are there when the card opens: switch between 5 minutes, 1 hour and 1 day and set the large-trade floor to ≥$2k, ≥$10k or ≥$50k; hover, tap, or click the chart and use the left and right arrow keys to read each candle's open, close, high and low, volume, large-trade in and out flow, open interest, split track and smart-money holdings, and the alerts and UMA settlement progress inside it.",
  "复盘的价格曲线和持仓透视点一下才加载。价格曲线默认近 7 天、1 分钟一个点，可以切到 24 小时、6 小时或「全程」。":
    "Replay's price curve and Holders load only when you click. The price curve defaults to the last 7 days at one point per minute; you can switch to 24 hours, 6 hours or “All”.",
  "持仓透视加载后，在成本分布图上悬停、点按，或点一下图再按左右方向键选一格：现价左边的格读成价格跌到那里，右边的读成涨到那里，提示框写那时水下有几个人、多少份额、比现在多（少）多少。":
    "Once Holders has loaded, hover or tap the cost distribution, or click it and use the left and right arrow keys, to pick a bucket: a bucket left of the price reads as the price falling there, one right of it as rising there, and the tooltip says how many holders and shares would then be underwater, and how many more (or fewer) than now.",
  "想以后收到这个市场的动静，点页头的「关注市场」，会带着这个市场去新建一条监控规则。":
    "To hear about this market later, click “Watch market” in the header: it starts a new monitoring rule with this market filled in.",
  "复盘图上的告警点是本站当时真实发出的告警，不是事后补标的；空心圈是这段时间所有人的大额成交，不一定是本站告警。":
    "Alert points on the replay chart are alerts this site really sent at the time, not marks added afterwards; hollow rings are everyone's large trades in that period and are not necessarily site alerts.",
  "K 线的最高最低只在本站每 5 分钟一次的快照里取，两次快照之间的尖刺看不到；没进过行情快照（成交最大的 1,000 个）的市场没有 K 线，只有价格曲线。":
    "A candle's high and low come only from this site's 5-minute snapshots, so a spike between two snapshots does not show; markets never in the market snapshot (the 1,000 largest by volume) have no candles, only the price curve.",
  "持仓透视看谁还拿着，留存敞口看最近谁在买，两者对不上很正常。":
    "Holders show who is still holding; retained exposure shows who has been buying lately. It's normal for the two to disagree.",
  "做市商库存只在成交前 50 名的市场上有，每小时读一次；做市商的库存多半是被动成交堆出来的，不代表它看好那一边。":
    "Market-maker inventory is only kept for the 50 largest markets by volume, read once an hour; a market maker's inventory mostly piles up from passive fills and is not a view on that side.",
  "成本分布只算名单里有成本价的人，水下占比是每边前 100 名里的，不是全市场的；预测市场没有杠杆，水下不会被强平。":
    "The cost distribution counts only listed holders with a cost basis, so the underwater share is the top 100's on each side, not the whole market's; prediction markets have no leverage, so nobody underwater gets liquidated.",
  "复盘加载后，在价格图或下面的窄带上悬停、点按，或点一下读数那一行再按左右方向键，几条线会对齐到同一时刻显示读数；「逐日读数」按钮展开每天一行的表。":
    "Once Replay has loaded, hover or tap on the price chart or the strips below it, or click the readings row and press the left and right arrow keys: the lines line up on the same moment and show their readings. The “Daily readings” button opens a table with one row per day.",
  "成交额历史打开市场卡就有：在柱子上悬停、点按，或点一下图再按左右方向键逐天看；这个市场的历史长过 30 天时，可以切近 30 天、近 90 天或全部。":
    "Volume history is there as soon as the card opens: hover or tap a bar, or click the chart and use the left and right arrow keys, to read day by day; when the market's history is longer than 30 days you can switch between 30 days, 90 days and All.",
  "分歧轨迹只有近 7 天；线断开说明那段时间不在分歧里，不是缺数据。":
    "The split track only covers the last 7 days; a break in the line means the market was not split at the time, not missing data.",
  "组合单一段里「买反过来」押的是不全中，和这个市场押哪边无关。":
    "In the combos section, the not-all-win side bets that the legs do not all win, which says nothing about which way this market goes.",
  "成交额历史只算单笔 ≥$2k 的成交，不是这个市场的全部成交；画浅的柱子是下限。没有柱的那天，提示框会写明是那天没有这样的成交，还是本站那天没汇总、不知道。":
    "Volume history counts only fills of $2k or more, not all of this market's volume, and a lighter bar is a lower bound. For a day with no bar, the tooltip says whether there were no such fills or this site did not roll that day up, so it is unknown.",
  "未平仓量上涨只说明钱留在了市场里，不代表有人押了某个方向。":
    "Rising open interest only means money stayed in the market; it doesn't mean anyone bet on a particular side.",

  // -------- event(节名「事件页」复用 event 分片的键;按钮名对齐事件页英文界面)
  "同一个事件下的子市场并排放在一页，选举、冠军盘这类多选项事件一次看全。":
    "Every sub-market of one event side by side on one page, so multi-outcome events such as elections and championships can be read at a glance.",
  "顶部的结果走势：近 7 天每个结果一条线，画的是它 Yes 的价格，一小时一个读数（那一小时的收盘）。左边一列是各结果的现价横条和 24 小时涨跌，同时是图例，点一行把那条线挑出来，再点一下还原。负风险事件下面多一格「价格加总」，对着 100% 的虚线看各结果加起来偏了多少。":
    "The outcome trend at the top: one line per outcome over the last 7 days, drawing its Yes price at one reading an hour (that hour's close). The column on the left shows each outcome's current-price bar and 24-hour change and doubles as the legend: click a row to pick its line out, and click again to restore. A negative-risk event adds a “Price sum” panel underneath, so you can see against a dashed 100% line how far the outcomes add up away from it.",
  "01 子市场并排：每个子市场的 Yes 价和 24 小时涨跌、买一 / 卖一、24 小时成交额、大额净流、聪明钱持仓、未平仓量，以及本站近 30 天在它上面发过几条告警。":
    "01 Sub-markets side by side: each sub-market's Yes price and 24-hour change, bid / ask, 24-hour volume, large net flow, smart-money holdings and open interest, plus how many alerts this site sent on it in the last 30 days.",
  "负风险事件（结果互斥，至多一个是 Yes）的顶部读数里多一个「价格加总」：各子市场的 Yes 中间价加起来，下面再给「按卖一价买齐」和「按买一价卖齐」两个真能成交的加总。":
    "For a negative-risk event (the outcomes are mutually exclusive and at most one resolves Yes), the readings at the top include a “Price sum”: the sub-markets' Yes midpoints added up, with two sums you could actually trade at underneath it, buying every outcome at the ask and selling every outcome at the bid.",
  "02 24 小时大额流向：近 24 小时单笔 ≥$10k 的成交按钱包合计，看谁在这个事件里碰了几个子市场、买卖各多少、净额最大的是哪几条腿。":
    "02 24-hour large-fill flow: fills of ≥$10k each over the last 24 hours, totalled per wallet, showing how many sub-markets each wallet touched in this event, how much it bought and sold, and which legs carry its largest net.",
  "03 聪明钱持仓：聪明钱池在这个事件里的仓位。04 本站告警：本站近 30 天在这些子市场上发过的告警，按时间列出。":
    "03 Smart-money holdings: the smart-money pool's positions in this event. 04 Site alerts: the alerts this site sent on these sub-markets in the last 30 days, in time order.",
  "在顶栏的搜索里粘贴 Polymarket 的事件链接，或者输入事件的名字，直接打开事件页；也可以打开任意一张市场卡，点页头的「事件页」。":
    "Paste a Polymarket event link into search in the top bar, or type the event's name, to open the event page directly; or open any market card and click “Event page” in the header.",
  "已结束的子市场默认收起，点表格下方的「显示已结束的 N 个子市场」展开。":
    "Ended sub-markets are folded by default; click “Show ended sub-markets (N)” under the table to list them.",
  "点子市场名进它的市场卡，点钱包地址看钱包档案。事件页的网址可以直接分享。":
    "Click a sub-market's name for its market card, or a wallet address for its wallet dossier. The event page's URL can be shared as is.",
  "价格加总不是套利信号：中间价加起来偏离 100% 多半只是买卖价差。只有按卖一价买齐不到 100%，或按买一价卖齐超过 100%，才会标「盘口加总跨过 100%」，而且手续费和盘口深度都没算。":
    "The price sum is not an arbitrage signal: a midpoint sum away from 100% is mostly just the bid-ask spread. The page shows “Book sum crosses 100%” only when buying every outcome at the ask costs under 100% or selling every outcome at the bid brings in over 100%, and even then fees and book depth are not counted.",
  "大额流向只看得到单笔 ≥$10k 的成交，更小的拆单去「拆单累计」看；买哪个结果都算买入，Yes 和 No 不互相抵消。":
    "Large-fill flow sees only fills of $10k or more each; for smaller split orders, use “Accumulation”. Buying any outcome counts as a buy, and Yes and No are not netted against each other.",
  "结果走势进过本站行情快照（成交最大的 1,000 个市场）的结果读本站的快照，其余的按现价从高到低最多读 8 个上游；价格加总哪个小时少了一个结果的读数就断开，不拿少了一个结果的数去和 100% 比，没读数的结果现价合计超过 1% 就不画。":
    "In the outcome trend, outcomes that are in this site's market snapshot (the 1,000 markets with the most volume) read the snapshot; the rest get up to 8 upstream reads, highest current price first. The price sum breaks in any hour that misses one outcome's reading rather than compare a sum short one outcome with 100%, and it is not drawn when the outcomes without readings add up to more than 1% at current prices.",
  "这一页只展示，不发告警，也不进战绩。":
    "This page is display only: it sends no alerts and is not part of any record.",

  // -------- pulse
  "每天收盘后把全市场盘一遍：哪个品类吵得最凶，哪些市场在异动，哪些成交量要打折扣。":
    "A daily sweep of the whole market after the close: which category is most contested, which markets are moving unusually, and which volume deserves a discount.",
  "六个榜：01 确信指数（各品类是激辩还是一边倒）、02 异常日榜（量能、单边程度、鲸鱼参与和价格移动综合起来最反常的市场）、03 方向分歧（小单和鲸鱼买了相反的结果）、04 无鲸异动（价格动了 10¢ 以上，却没有一笔 $10k 以上的大单）、05 洗量榜（同一钱包当天在同一市场来回买卖的占比）、06 未平仓量（新钱进场、只是换手，还是资金撤出）。":
    "Six boards: 01 Conviction index (whether each category is hotly contested or one-sided), 02 Anomaly board (the markets most unusual on volume, one-sidedness, whale participation and price movement combined), 03 Directional splits (small traders and whales bought opposite outcomes), 04 Ghost moves (the price moved 10¢ or more without a single trade over $10k), 05 Wash board (the share of volume from the same wallet buying and selling the same market that day) and 06 Open interest (new money coming in, positions just changing hands, or money leaving).",
  "页头四个读数（最激辩品类、最异常市场、方向分歧、入榜市场）先给你一个总印象。":
    "Four readings at the top (Most contentious category, Most anomalous market, Directional splits, Markets charted) give you the overall picture first.",
  "四个读数下面是确信指数的仪表和走势：全站今天落在确信还是激辩、近 90 天怎么走，旁边每个大品类一张小卡，同一把 0–100 的刻度。":
    "Under the four figures sit the conviction gauge and trend: whether the whole site is leaning toward conviction or contention today and how that moved over 90 days, with a small card for each large category beside it on the same 0–100 scale.",
  "四个读数下面是全站成交额历史：本站每天汇总的单笔 ≥$2k 的成交，一天一根柱，按单笔金额从下往上分 ≥$50k（鲸鱼）、$10k–50k、$2k–10k 三档。":
    "Under the four readings is the site-wide volume history: the fills of $2k or more this site rolls up each day, one bar a day, split by fill size from the bottom up into $50k or more (whales), $10k–50k and $2k–10k.",
  "先看确信指数找到最激烈的品类，再去异常日榜和方向分歧里找具体市场。":
    "Start with the conviction index to find the most contested category, then look for specific markets on the anomaly board and in directional splits.",
  "点榜上的市场进它的市场卡追根溯源。":
    "Click a market on any board to open its market card and dig into the cause.",
  "未平仓量榜可以按「涨得最多」或「成交最大」排；「近 7 天」列告诉你这是一天的事，还是持续了好几天。":
    "The open interest board can be ranked by “Rose most” or “Most traded”; the “Last 7 d” column tells you whether it was a one-day event or has lasted several days.",
  "在成交额历史上悬停、点按，或点一下图再按左右方向键逐天看；右上角可以切近 30 天、近 90 天或全部（比历史还长的档不给）。":
    "On the volume history, hover or tap a bar, or click the chart and use the left and right arrow keys, to read day by day; switch between 30 days, 90 days and All at its top right (a range longer than the history is not offered).",
  "所有榜按 UTC 日统计，每天 UTC 收盘后重建，看到的是最近一个完整的 UTC 日，不是此刻。":
    "Every board counts by UTC day and is rebuilt after each UTC close, so you're seeing the latest complete UTC day, not this moment.",
  "洗量榜描述的是成交结构，不是指控谁作弊；确信指数总结昨天，不预测明天。":
    "The wash board describes how volume is structured, not who is cheating; the conviction index sums up yesterday and doesn't forecast tomorrow.",
  "成交额历史只算单笔 ≥$2k 的成交，不是全站的全部成交；画浅的柱子是下限，提示框写着「不知道」的那天是本站那天没汇总，不是 0。":
    "The volume history counts only fills of $2k or more, not all of the site's volume; a lighter bar is a lower bound, and a day whose tooltip says unknown is one this site did not roll up, not 0.",

  // -------- combos
  "专收主扫描跳过的组合单：几条腿捆成一个仓，全中才赔的串关。":
    "Collects the combos the main scan skips: several legs bundled into one position that pays only if every leg wins.",
  "引擎每分钟收一次单笔 $1,000 以上的组合单成交，并查出每条腿押的是哪个市场的哪个结果、现在的价格和结算状态。":
    "Every minute the engine collects combo fills of $1,000 or more and looks up each leg: which outcome of which market it picked, its current price and its settlement state.",
  "列表给出每笔的方向、成交价、投入、「赢了可得」和输赢；页头汇总近 24 小时的笔数、钱包数、投入和最大一笔。":
    "The list gives each fill's side, price, stake, “Payout” and result; the header sums up the last 24 hours' fills, wallets, stake and largest fill.",
  "「最常被组合的市场」列出被多个组合单押到的市场，和押得最多的结果。":
    "“Markets combined most often” lists the markets picked by several combos, and the outcome picked most.",
  "页底的「结算战绩」用已结算的组合单，按腿数、同场 / 跨场分组，对比实际全中率、平均成交价和腿价乘积。":
    "“Settled record” at the bottom takes settled combos, groups them by number of legs and by same game or different games, and compares the actual all-win rate with the average fill price and the leg product.",
  "按最小金额（≥$1k / $5k / $10k）和输赢（全部 / 进行中 / 已结算）筛选，或者搜市场、结果、钱包地址。":
    "Filter by minimum amount (≥$1k / $5k / $10k) and result (all / open / settled), or search by market, outcome or wallet address.",
  "点一行展开，看每条腿的明细和链上交易；腿所在的市场可以点进市场卡。":
    "Click a row to see each leg's details and the on-chain transaction; a leg's market links to its market card.",
  "这一页只展示，不是信号：组合单不进告警和战绩，也不影响任何钱包的评分。在个人监控规则里可以订阅，消息会注明「研究读数，不是信号」。":
    "This page is display only, not a signal: combos don't feed alerts or the track record, and don't affect any wallet's score. You can subscribe to them in a personal monitoring rule; those messages are labelled 研究读数，不是信号 (“research reading, not a signal”).",
  "「腿价乘积」只有在各条腿互不相关时才等于全中的概率；同一场比赛的几条腿往往相关，别把它和成交价的差直接读成谁占了便宜。":
    "“Leg product” equals the chance of every leg winning only when the legs are independent; legs from the same game are often correlated, so don't read its gap to the fill price as someone getting a bargain.",
  "结算战绩按定输赢的天数算样本，不到 30 天会标「样本不足」。":
    "The settled record counts its sample in days on which results were decided; under 30 days it is marked as a small sample.",

  // -------- calibration
  "回答一个和本站信号无关的问题：Polymarket 的价格本身准不准。":
    "Answers a question unrelated to this site's signals: are Polymarket's prices themselves accurate?",
  "把本站观察到的市场价格当成市场给出的概率，等结算后按赔率区间对比：价格暗示的概率平均是多少，实际发生了多少。":
    "Treats the market prices this site observed as the market's probabilities and, after resolution, compares them by odds band: the probability the prices implied on average versus how often the outcome actually happened.",
  "有总体和分品类两个视角，每个赔率带给出偏差和 95% 区间，样本随着市场结算每天增加。":
    "There is an overall view and a per-category view; each odds band shows the gap and a 95% interval, and the sample grows every day as markets resolve.",
  "看「偏差」列：正数说明这个价位历史上被低估（结果发生得比价格暗示的多），负数说明被高估。":
    "Read the “Gap” column: a positive number means that price level has historically been underpriced (the outcome happened more often than the price implied); a negative number means overpriced.",
  "切换品类，看不同类型的市场有没有系统性的偏差。":
    "Switch categories to see whether some kinds of market are systematically off.",
  "只有标「显著」的赔率带才算站得住，其余的偏差可能只是运气。":
    "Only bands marked “Significant” really stand up; any other gap may just be luck.",
  "样本是本站告警触发那一刻的价格（大单和聪明钱活跃的时刻），不是随机抽样，结论只适用于这类时刻。":
    "The sample is the price at the moment a site alert fired (when large trades and smart money were active), not a random sample, so the conclusions only apply to moments like those.",
  "这不是本站信号的成绩单，信号成绩去「信号战绩」看。":
    "This is not a report card for the site's signals; for that, see “Signal Record”.",

  // -------- consensus
  "看聪明钱的集体行动：几个钱包站同一边是共识，分站两边是分歧，一起卖出是离场。":
    "Smart money acting together: several wallets on the same side is consensus, wallets on opposite sides is disagreement, and selling together is an exit.",
  "共识：时间窗内至少 2 个不同的聪明钱钱包，各自净买入同一个结果，每个都达到门槛（默认 $5,000）。":
    "Consensus: at least 2 different smart-money wallets each net-bought the same outcome within the window, each above the threshold (default $5,000).",
  "分歧：同一市场两边都有聪明钱建仓时，按「评分 × 金额」称一称哪边更重，标「一边倒」或「势均力敌」。一个市场只会归进共识或分歧其中之一。":
    "Disagreement: when smart money has built positions on both sides of a market, the sides are weighed by score × amount and labelled “lopsided” or “evenly matched”. A market is filed under consensus or disagreement, never both.",
  "离场：池内钱包一起卖出的镜像统计，聪明钱集体撤出有时比进场更值得注意。":
    "Exits: the mirror image, with wallets in the pool selling together. Smart money leaving together can matter more than smart money arriving.",
  "每组附现价和「跟单空间」（现价减去聪明钱的建仓均价）：差在 5¢ 以内标「仍可跟」，涨过了标「已跑」，跌穿了标「已反向」。「还拿着」一栏用每小时的持仓快照，告诉你这几个钱包现在还剩几个没走。":
    "Each group shows the current price and the “Follow gap” (current price minus smart money's average entry): within 5¢ it reads “Followable”, above that “Gone”, and below it “Reversed”. The “Still holding” column uses the hourly position snapshot to tell you how many of those wallets haven't left yet.",
  "页头的白名单钱包数可以点开，搜索查看完整的聪明钱名单。":
    "Click the whitelist wallet count in the header to search the full smart-money list.",
  "用三个筛选调灵敏度：时间窗（2h / 6h / 12h）、最少钱包（≥2 / 3 / 4 个）、每钱包净买（$5k / $10k / $25k）。":
    "Tune sensitivity with three filters: window (2h / 6h / 12h), minimum wallets (≥2 / 3 / 4) and per-wallet net buy ($5k / $10k / $25k).",
  "在共识、分歧、离场三个标签之间切换；点一行展开，看每个钱包的建仓均价、当前持仓和浮盈亏。":
    "Switch between the Consensus, Disagreement and Exits tabs; click a row to see each wallet's average entry, current position and unrealized P/L.",
  "想第一时间知道新共识，点页头的「订阅通知」新建监控规则，或者加入 TG 频道。共识只在形成和有新钱包加入时推送，不会重复轰炸。":
    "To hear about new consensus first, click “Subscribe” in the header to create a monitoring rule, or join the TG channel. Consensus is announced only when it forms and when a new wallet joins, so you won't be flooded with repeats.",
  "共识形成时的价格不是你的进场价，跟单空间就是这段差距。「已反向」不是打折，可能说明共识的判断已经被推翻。":
    "The price when consensus formed is not your entry price; the follow gap is exactly that difference. “Reversed” is not a discount: it may mean the consensus call has already been proven wrong.",
  "高频做市机器人不参与投票：它们的买卖是在调库存，不代表方向观点。":
    "High-frequency market-making bots don't get a vote: their trades rebalance inventory and say nothing about direction.",

  // -------- holdings
  "共识看谁刚买，这里看聪明钱手里现在拿着什么，以及最近谁在加仓、清仓。":
    "Consensus shows who just bought; this page shows what smart money is holding right now, and who has recently added or exited.",
  "引擎每小时给白名单钱包（做市机器人除外）的持仓拍一次快照，按市场汇总两边的人数、市值、建仓均价对比现价、浮盈亏和持有时长。":
    "Every hour the engine takes a snapshot of whitelisted wallets' positions (market-making bots excluded) and sums up both sides of each market: wallet count, value, average entry against the current price, unrealized P/L and holding time.",
  "排序先看人数再看金额，每个钱包最多按 $100k 计，一个大户撑不起一个市场。成本和市值都不到 $1,000 的小仓、两边都押的对冲仓不算人头。":
    "Ranking goes by wallet count first, then amount, with each wallet counted at no more than $100k, so one big player can't carry a market on its own. Small positions under $1,000 in both cost and value, and hedged positions on both sides, don't count as heads.",
  "「按仓位」视图不加起来，每个仓一行：哪个钱包、哪个市场哪一边、市值、均价、现价、浮盈亏、拿了多久，大的在前。":
    "The “By position” view doesn't add anything up: each position is a row showing the wallet, the market and side, value, average price, current price, unrealized P/L and how long it has been held, largest first.",
  "「变动」视图把每张快照和上一张对比，列出 $1,000 以上的新开、加仓、减仓和清仓。":
    "The “Moves” view compares each snapshot with the previous one and lists opens, adds, trims and exits of $1,000 or more.",
  "排名前 50 的市场标出 UMA 结算进度：挑战期、被质疑、UMA 投票、链上已结算。":
    "The top 50 markets show their UMA resolution progress: challenge window, challenged, UMA vote, resolved on-chain.",
  "最上面的聪明钱仓位地图把整张快照画成方块树图：面积是市值，颜色是浮盈亏 %，按品类或按钱包分组。":
    "The smart-money position map at the top draws the whole snapshot as a treemap: area is value, color is unrealized P&L %, grouped by category or by wallet.",
  "在「按市场」视图里，用「持有时长」筛「刚建仓」（这一边的钱包都在 7 天内首次建仓）或「拿了很久」（都已拿了 30 天以上），用「最少钱包」筛 ≥1 / 2 / 3 个，也可以按市场名搜索。":
    "In the “By market” view, use “Duration” to filter for “Just entered” (every wallet on that side first entered within 7 days) or “Held for long” (all have held for over 30 days), use “Min wallets” for ≥1 / 2 / 3, or search by market name.",
  "「结算进度」选「结算中」，只看正在挑战期或有争议的市场。":
    "Set “Resolution” to “Resolving” to see only markets in the challenge window or under dispute.",
  "点一行展开，看每个钱包的市值、均价、浮盈亏、首次建仓和最近动作。":
    "Click a row to see each wallet's value, average price, unrealized P/L, first entry and latest move.",
  "仓位地图右上角切按品类或按钱包，点一块在新标签页打开市场卡。":
    "Switch the position map between by category and by wallet at its top right; click a tile to open the market card in a new tab.",
  "切到「按仓位」视图，用「金额」选下限（≥$1k / ≥$10k / ≥$50k / ≥$100k），用「持有时长」筛刚建仓或拿了很久的仓，点表头排序；顶上的筛选条可以只看一个品类或自选市场。":
    "Switch to the “By position” view, pick a floor with “Amount” (≥$1k / ≥$10k / ≥$50k / ≥$100k), use “Duration” for just-entered or long-held positions, and click a column header to sort; the filter bar at the top can narrow it to one category or to your watchlist.",
  "切到「变动」视图，按动作（新开 / 加仓 / 减仓 / 清仓）、时间（24 小时 / 7 天 / 30 天）和金额筛选，看谁刚动了。":
    "Switch to the “Moves” view and filter by move (Open / Add / Trim / Exit), time (24 hours / 7 days / 30 days) and amount to see who just moved.",
  "这是持仓快照，不是信号，不进告警和战绩。持仓变动可以在个人监控规则里订阅，消息会注明「研究读数，不是信号」。":
    "This is a position snapshot, not a signal; it doesn't feed alerts or the track record. You can subscribe to position moves in a personal monitoring rule, and those messages are labelled 研究读数，不是信号 (“research reading, not a signal”).",
  "浮盈亏按快照时的现价算，是纸面数字。":
    "Unrealized P/L uses the price at snapshot time; it is a paper number.",
  "某一次没读到某个仓，不等于清仓：取数失败或只读到一部分时不记清仓，所以清仓要等下一张快照确认，会晚一小时左右。":
    "Missing a position in one read doesn't mean it was exited: a failed or partial read never records an exit, so exits wait for the next snapshot to confirm them and show up about an hour late.",
  "结算标记只是展示：提议不是最终结果，挑战期内还可能被质疑。":
    "Resolution marks are display only: a proposal isn't the final result and can still be challenged during the challenge window.",

  // -------- discovery
  "聪明钱名单从哪里来、怎么进、怎么出，以及最近谁赢了大钱。":
    "Where the smart-money list comes from, how wallets get in and drop out, and who has won big lately.",
  "白名单每天从 Polymarket 官方盈利榜自动补充，再加上发现渠道挖出来的「小而准」钱包：反复和已知聪明钱同侧下单的、干净拆单建仓的、新钱包在合适赔率重注的、在已结算市场里早早押中的。":
    "The whitelist is topped up daily from Polymarket's official profit leaderboard, plus “small but sharp” wallets dug up by the discovery channels: wallets that keep trading on the same side as known smart money, wallets that build positions with clean split orders, fresh wallets betting big at sensible odds, and wallets that called settled markets early.",
  "候选钱包要过两道关才能入池：30 天内在至少 3 个不同市场出现，再过战绩闸（已结算 ≥10 个市场、胜率 ≥55% 且净盈亏为正，或者 ≥5 个市场且 ROI ≥5%）。入池后 30 天不再达标就会出池。":
    "A candidate must clear two gates to join the pool: show up in at least 3 different markets within 30 days, then pass the record gate (≥10 settled markets with a win rate of ≥55% and positive net P/L, or ≥5 markets with ROI ≥5%). A pool wallet that stops qualifying for 30 days drops out.",
  "五个视图：候选漏斗（每个候选的证据）、白名单池（评分、胜率、净盈亏、全口径盈亏）、渠道记分卡（每条渠道找来的钱包后来表现如何）、名人堂（往后的成绩显著为正或为负的钱包）、大赢家（近 24 小时或 7 天结算的单笔最大赢利）。":
    "Five views: Candidate funnel (the evidence on each candidate), Whitelist pool (score, win rate, net P/L, all-in P/L), Channel scorecard (how the wallets each channel found performed afterwards), Hall of fame (wallets whose later results are significantly positive or negative) and Big winners (the largest single wins settled in the last 24 hours or 7 days).",
  "大赢家视图还会回头查：本站在结算之前有没有通过告警、共识或持仓榜报过这个钱包，报过的标出提前了多久。":
    "The Big winners view also looks back: did this site flag the wallet before settlement through an alert, consensus or the holdings board? If it did, it shows how far ahead.",
  "用视图切换在五个视图之间跳；候选漏斗和白名单池可以按标签筛选（多选取交集），也可以按地址、市场或标签搜索。":
    "Use the view switch to move between the five views; the Candidate funnel and Whitelist pool can be filtered by tag (picking several tags shows wallets that have all of them) or searched by address, market or tag.",
  "点候选行展开看它的全部证据；「标签说明」解释每个标签，「漏斗规则全文」是完整的准入规则。":
    "Click a candidate row to see all of its evidence; “Tag guide” explains every tag and “Full funnel rules” has the complete admission rules.",
  "大赢家视图可以选时段（24 小时 / 7 天）和分类（全部 / 电竞 / 组合单）。":
    "In Big winners you can choose the period (24 hours / 7 days) and category (all / esports / combos).",
  "想在有新的聪明钱被发现时收到通知，点页头的「订阅通知」。":
    "To be notified when new smart money is discovered, click “Subscribe” in the header.",
  "大赢家只是线索：短期赢一笔大的运气成分很大，不会因此进池，入池只走准入闸。":
    "Big winners are only leads: one big short-term win involves a lot of luck and never gets a wallet into the pool; the admission gates are the only way in.",
  "评分、准入和告警都按 Polymarket 主页上的净盈亏算；「全口径盈亏」扣了手续费、算上返佣和奖励，只用来对照。":
    "Scores, admission and alerts all use the net P/L shown on Polymarket profiles; “All-in P/L” deducts fees and adds rebates and rewards, and is shown for comparison only.",
  "标「💸 靠返佣奖励」的钱包，全口径盈利有一半以上来自返佣和奖励，钱多半不是靠判断方向赚的。它只是标记，不影响评分、准入和告警。":
    "A wallet marked “💸 Mostly rebates & rewards” makes at least half of its all-in profit from rebates and rewards, so its money mostly doesn't come from calling direction. It is only a marker and doesn't affect scores, admission or alerts.",

  // -------- selftest
  "把任何一个钱包，包括你自己的，放到同一把尺子上量一量：能不能进本站的聪明钱池。":
    "Measures any wallet, including your own, with the same yardstick: would it make this site's smart-money pool?",
  "输入 0x 开头的 Polymarket 钱包地址，领一份判决书：有没有过准入的战绩闸，在当前池成员里胜率、净盈亏、评分各排在前百分之几。":
    "Enter a Polymarket wallet address starting with 0x and get a verdict: whether it passes the admission record gate, and which percentile it reaches among current pool members for win rate, net P/L and score.",
  "判决和入池用同一套规则；「没过」和「样本不够、判不了」会明确分开。":
    "The verdict uses exactly the same rules as admission to the pool, and “below the bar” is kept clearly separate from “not enough data to judge”.",
  "可以复制一段嵌入代码，把判决卡贴到论坛、博客或别的网页上。":
    "You can copy an embed snippet to post the verdict card on a forum, a blog or any other web page.",
  "粘贴地址，点「领取判决书」。新地址第一次要拉全部已结算持仓，大约几秒；24 小时内再测会直接返回。":
    "Paste the address and click “Get the verdict”. A new address takes a few seconds the first time while all its settled positions are fetched; testing it again within 24 hours returns instantly.",
  "点「复制嵌入卡代码」拿到 iframe 片段，或者点「预览嵌入卡」先看效果；「查看完整档案」进钱包档案。":
    "Click “Copy embed code” for the iframe snippet, or “Preview embed card” to see it first; “Full dossier” opens the wallet dossier.",
  "判决只是按本站准入标准做的战绩体检，不是资质认证，也不是投资建议；自测通过不会自动入池，入池还要求 30 天内多个市场的出现记录。":
    "The verdict is a check-up against this site's admission standard, not a certification and not investment advice. Passing doesn't add a wallet to the pool automatically; admission also requires showing up in several markets within 30 days.",
  "战绩太长被截断时，胜率和 ROI 显示「—」，判决降为「样本不可判」，不会给你一个错的数。":
    "When a record is too long and gets truncated, win rate and ROI show “—” and the verdict drops to “Unjudgeable” rather than giving you a wrong number.",

  // -------- wallet
  "任意钱包的完整画像：战绩、盈亏、持仓、交易风格，以及本站对它发过的告警。":
    "A full profile of any wallet: track record, P/L, positions, trading style and the alerts this site has sent about it.",
  "顶部指标：已结算胜率、净盈亏（和 Polymarket 个人主页一致）、链上 PUSD 现金余额、近期告警、当前持仓、近期买入 / 卖出、拆单倾向、初动留存率，以及风格最像的池内钱包。":
    "Top metrics: settled win rate, net P/L (matching the Polymarket profile page), on-chain PUSD cash balance, recent alerts, current positions, recent buys / sells, split-order tendency, initial-move retention, and the pool wallets with the most similar style.",
  "往下依次是当前持仓、持仓时间线（池内钱包才有）、出手记录、组合单（组合单雷达收录过才有）、专攻类别、买入赔率分布、本站历史告警、价格影响（告警之后市场有没有保住那波移动）、交易风格和最近成交。":
    "Further down: current positions, the position timeline (pool wallets only), entries, combos (only if the combo radar has collected any), focus categories, buy-odds distribution, this site's past alerts, price impact (whether the market held the move after an alert), trading style and recent trades.",
  "「出手记录」是这个钱包近 90 天的每一次出手：一行是一条跟进，首发和之后的加码、撤退、反手都在这一行，写出累计金额、均价、出手次数和笔数，点「N 次出手」看每一次。没结算的买入写若中净赚，结算了写命中或失手和已实现。上面一行汇总出手次数、合单命中率、平均每次出手的金额和多笔合单的占比。":
    '"Entries" lists every entry this wallet made in the last 90 days: each row is one follow chain, with the opening order and its later adds, retreats and flip on the same row, showing the running total, average price, number of entries and fills; click "Entries N" to see each one. An unsettled buy shows its profit if right; once settled it shows hit or miss and the realized result. A line above sums up entries, the order hit rate, the average per entry and the share of multi-fill orders.',
  "「盈亏拆解」点一下加载：资金曲线和最大回撤，盈亏里多少来自买卖和持仓、多少来自返佣和奖励，以及手续费、注册日期和最大单笔盈利。":
    "“P/L breakdown” loads on click: the equity curve and maximum drawdown, how much of the P/L came from trading and holding versus rebates and rewards, plus fees, sign-up date and the largest single win.",
  "页底的「聪明钱自测判决」也是点一下加载。":
    "The “Smart-money self-test verdict” at the bottom also loads on click.",
  "在任何页面点钱包短地址，新标签页就会打开它的档案；也可以在网址后面接 /wallet/钱包地址 直接打开。":
    "Click a short wallet address on any page to open its dossier in a new tab, or go straight there by adding /wallet/<wallet address> to the site URL.",
  "点「Polymarket 主页 ↗」去官方主页核对；点「关注钱包」，带着这个地址去新建监控规则，它以后有动静就通知你。":
    "Click “Polymarket profile ↗” to check against the official profile; click “Watch wallet” to start a monitoring rule with this address filled in, so you hear when it moves.",
  "净盈亏和 Polymarket 主页上的 Profit/loss 是同一个数（不扣手续费，不含返佣和奖励），评分也用它；卡片最后一行的「全口径」扣了手续费、算上返佣和奖励，只用来对照。":
    "Net P/L is the same number as Profit/loss on the Polymarket profile (before fees, excluding rebates and rewards), and the score uses it too; the “All-in” figure on the card's last line deducts fees and adds rebates and rewards, for comparison only.",
  "盈利一半以上来自返佣和奖励，说明这个钱包主要不是靠判断方向赚钱。":
    "If more than half of the profit comes from rebates and rewards, the wallet mostly isn't making its money by calling direction.",
  "「当前持仓」一格的总资产是 Polymarket 官方算的：单一市场的持仓按现价，加上还没结束的组合单按成本，不含 PUSD 现金；下面一行的活仓市值只算表里列出的仓。":
    "The total value on the Current position card is Polymarket's own figure: single-market positions at the current price plus unfinished combos at cost, PUSD cash not included. The live-positions line under it counts only the positions listed in the table.",
  "持仓时间线只记单笔 ≥ $1,000 的变动，留 30 天，清仓在这个钱包下一次快照之前可能撤回；组合单一块只有组合单雷达收录到的（单笔 ≥ $1,000），不是它的全部组合单。两块都只展示，不进评分。":
    "The position timeline records only moves of $1,000 or more and keeps them 30 days; an exit can be withdrawn until this wallet's next snapshot. The combos block has only what the combo radar collected (fills of $1,000 or more), not all of the wallet's combos. Both are display only, not part of the score.",
  "出手记录里金额前带「≥」的一行，是合单引擎没记过的大额成交在本站告警上现切的合单，只看得到过门槛的成交，没有加码、撤退的记录；区块顶上写着完整记录从哪天起。盈亏不减手续费，合单命中率和告警战绩并排看，不进战绩，也不改评分。":
    "A row in Entries whose amount carries a ≥ is an order grouped on the spot from this site's alerts, for large fills the order engine never recorded: only fills above the threshold are visible and there is no record of adds or retreats; the top of the block says from which day the records are complete. P&L is before fees, and the order hit rate sits beside the alert record, is not part of it and does not change the score.",
  "页面上方出现「先展示本地留存数据」的提示时，你看到的是本站缓存，不是实时数据，倒计时结束会自动重试。":
    "When a notice at the top says locally stored data is being shown first, you're looking at this site's cache rather than live data; it retries automatically when the countdown ends.",

  // -------- alerts
  "本站监控引擎刚发出的告警，以及每一条事后的成绩。":
    "The alerts this site's monitoring engine has just sent, and how each one turned out.",
  "符合告警条件的大额成交逐条出现，最新在上，保留最近 100 条，每 5 秒自动刷新。告警的金额门槛等条件由站点运营设置。":
    "Large trades that meet the alert conditions appear one by one, newest first; the latest 100 are kept and the list refreshes every 5 seconds. Conditions such as the size threshold are set by the site's operators.",
  "每条告警都会被回头打分：发出后 10 分钟、1 小时、24 小时的价格往哪边走，市场结算后押对没有（✅ 命中、❌ 落空、➖ 平局）。":
    "Every alert is scored in hindsight: which way the price went 10 minutes, 1 hour and 24 hours after it was sent, and, once the market resolves, whether it was right (✅ hit, ❌ miss, ➖ push).",
  "页面上方汇总这批告警的方向命中率和已结算胜率，并给出 95% 区间。":
    "The top of the page sums up these alerts' direction hit rate and settled win rate, each with a 95% interval.",
  "「推送通道」一格显示 Telegram 推送是否正常；推送出问题时，新告警照样记录。体育和电竞的告警同样带赛前 / 赛中标签。":
    "The “Push channel” box shows whether Telegram delivery is working; if delivery runs into problems, new alerts are still recorded. Sports and esports alerts carry the same pre-game / in-play tags.",
  "大额和聪明钱的买入如果带「可能是对冲腿」，说明同一个钱包之前已经押了反向腿（同一市场的另一边，或同一个互斥事件里别的选项）；把鼠标停在标签上看是哪一条。这样的买入不一定是在看方向。":
    "A large or smart-money buy tagged “Possible hedge” means the same wallet already bet the opposite leg (the other side of the same market, or another option in the same mutually exclusive event); hover the tag to see which one. Such a buy is not necessarily a view on direction.",
  "大额和聪明钱的买入带一个「跟单参考」标签：提醒入库后不久读到的卖一价比鲸鱼均价贵多少，加上这个钱包跟不跟得上、同类提醒过去 90 天跟了赚不赚，给出可跟、贵了、别追或不评；悬停看理由。只是读数，不是买入建议，结算后会按那个卖一价记对错。":
    "Large and smart-money buys carry a “Follow check” tag: how much dearer the best ask read shortly after the alert was than the whale's average, plus whether this wallet can be followed and whether similar alerts paid over the last 90 days when followed, give Followable, Pricey, Don't chase or No call; hover it for the reasons. It is a reading, not a buy recommendation, and it is graded at settlement at that ask.",
  "开着页面就行：切到别的标签页会暂停刷新，切回来立刻补拉。":
    "Just leave the page open: refreshing pauses while you're in another tab and catches up as soon as you come back.",
  "先看命中率和它的区间，再决定信不信这类信号；「…」表示还在补算。":
    "Check the hit rate and its interval before deciding how much to trust this kind of signal; “…” means the score is still being filled in.",
  "不想一直开着页面：加入 TG 频道，或者在「我的 → 监控规则」订阅大额成交。":
    "Don't want to keep the page open? Join the TG channel, or subscribe to large trades under “My account → Monitoring”.",
  "验证用的是公开市价，不是你实际能成交的价格。":
    "Validation uses the public market price, not the price you could actually have traded at.",
  "±0.5¢ 以内的小波动记为平推，不算命中也不算落空。":
    "Moves within ±0.5¢ count as flat: neither a hit nor a miss.",
  "区间和「样本不足」都按市场数算：同一个市场的几十条告警，只算一个独立证据。":
    "Intervals and the small-sample warning are both based on the number of markets: dozens of alerts on the same market count as one independent piece of evidence.",

  // -------- follow
  "把各类信号做成「照着买会怎样」的纸面策略，用真实行情和真实结算记账。":
    "Turns each kind of signal into a paper strategy that asks “what if you bought on it?”, booked with real prices and real settlements.",
  "多档策略并行记账，其中有「同一个信号、买对面」的反向对照档。每档有净值曲线、回撤、胜率和区间，以及按赛道拆开的成绩。":
    "Many strategies are booked side by side, including inverse controls that take the same signal and buy the other side. Each strategy has an equity curve, drawdown, win rate with its interval, and results split by track.",
  "列表和卡片两种看法；数据区可以切到结算净值曲线、赛道 × 策略优势矩阵和仓位明细（已结算 · 落袋 / 持有中 · 待结算）。":
    "View them as a list or as cards; the data area switches between the settled equity curve, the track × strategy edge matrix and position detail (settled · realized / open · awaiting settlement).",
  "点某一档的「详情」打开详情弹窗：总览、深度分析、成本分解、账户推演、操作历史、仓位明细。":
    "Click “Details” on a strategy to open its detail panel: Overview, Deep analysis, Cost breakdown, Account sizing, Action log and Position detail.",
  "先看每档的已结算样本数和区间，再看净值曲线的形状。":
    "Look at each strategy's settled sample size and interval first, then at the shape of its equity curve.",
  "点「详情」看深度分析，了解这一档在哪些赛道、哪些赔率带赚钱或亏钱。":
    "Open “Details” for the deep analysis: which tracks and odds bands the strategy makes or loses money in.",
  "策略详情需要登录（免费，不用密码）。免费账户默认看最近 30 天的仓位，会员可以看全部历史并解锁优势矩阵。":
    "Strategy details need a sign-in (free, no password). Free accounts see the last 30 days of positions by default; members see the full history and unlock the edge matrix.",
  "想收到策略的进场和结算：登录后在「我的」的信号订阅或监控规则里勾选策略。":
    "To receive a strategy's entries and settlements, sign in and pick the strategy under “Signal subscriptions” or “Monitoring” in My account.",
  "全部是纸面模拟，不动真钱，也不是投资建议；真实下单的滑点可能比纸面算的更差。":
    "Everything here is a paper simulation: no real money, and not investment advice. Real orders can suffer worse slippage than the paper figures assume.",
  "各档策略常常买同一个市场，战绩不能跨档相加。":
    "Different strategies often buy the same market, so their results can't be added together.",
  "标「样本不足」的档位，区间宽到还看不出结论；标「⚠ 疑似衰变」的档位，最近的表现明显比早期差。":
    "A strategy tagged “Small sample” has an interval too wide to conclude anything yet; one tagged “⚠ Possible decay” has been doing clearly worse lately than it did early on.",

  // -------- record
  "只统计真正公开发出去的信号，每个档位给出近 30 天、近 90 天和全部时间的成绩，而且你可以自己验算。":
    "Counts only signals that were actually published, gives each tier's results over the last 30 days, the last 90 days and all time, and lets you verify them yourself.",
  "最上面一张总表：每个公开档位一行，近 30 天和全部的命中率各对比市场同价位的基准，加上全部时间的纸面盈亏。点名字跳到那一档的卡；手机上每一档默认收成一行，点开再看。":
    "A summary table at the top: one row per public tier, with the hit rate for the last 30 days and for all time against the market baseline at the same prices, plus all-time paper P&L. Click a name to jump to that tier's card; on a phone each tier starts folded to one line, tap it to open.",
  "每个公开档位一张卡，近 30 天、近 90 天、全部各一行：发出条数、已结算条数、命中率对比市场同价位的基准、超额和纸面盈亏。不到 30 条只写几中几，不给百分数。点「已结算明细」展开最近 10 条。":
    "One card per public tier with a row each for the last 30 days, the last 90 days and all time: signals sent, signals settled, hit rate against the market baseline at the same prices, excess and paper P/L. Below 30 settled signals you get a count, not a percentage. Open 'Settled details' for the latest 10.",
  "结算满 200 笔、赢的次数不高于买入价对应的预期的策略会自动停止推送，卡上标「已退役」和当时的读数，排到最后，后台继续记；推送中成绩超出预期最多的标「目前领先」，排在最前。":
    "A strategy with 200 settled trades that has not won more often than its entry prices implied stops sending alerts by itself: its card says Retired with the reading at that time, moves to the end, and it is still recorded in the background. The one furthest ahead of its entry prices is marked Leading now and comes first.",
  "标「已退役 · 不再推送」的档位，结算满 200 笔没有赢过买入价对应的预期，推送停了，这里照常记账。":
    "A tier marked 'Retired · no alerts' settled 200 trades without beating its entry prices. Its alerts have stopped; the paper record here goes on.",
  "页面最下面的「提醒延迟」：最近 7 天从成交到提醒发出要多久，写中位数和 90 分位，名单外大额、聪明钱、合单分开，Discord 有意延后的频道单独一行。":
    "At the bottom, Alert latency: how long it took over the last 7 days from a trade to its alert being sent, as the median and 90th percentile, split into large trades by unlisted wallets, smart money and orders; Discord channels that are deliberately delayed get their own line.",
  "结算雷达列出已发信号里还没结算的市场走到了哪一步：即将结算，还是有争议。":
    "The settlement radar shows how far the unresolved markets behind published signals have got: about to settle, or disputed.",
  "存证链：每个 UTC 日把前一天发出的信号算成一串哈希，发到公开 TG 频道；事后改动任何一条，哈希都会变。":
    "Evidence chain: every UTC day the previous day's signals are hashed into a digest and posted to the public TG channel; changing any signal afterwards would change the hash.",
  "提供全量 CSV 下载（CC BY 4.0）和可以嵌到别的网页上的战绩卡。":
    "There is a full CSV download (CC BY 4.0) and a record card you can embed on other web pages.",
  "看每张卡上命中数和市场预期的对比：入场价本身就是市场给的概率，跑赢它才算本事。":
    "Compare each card's hits with the market's expectation: the entry price is itself the market's probability, so only beating it counts as skill.",
  "点「复算最近 N 天」，在你自己的浏览器里拉 CSV、逐日重算哈希，和公布的摘要比对。":
    "Click “Recompute the last N days” to fetch the CSV in your own browser, recompute the hashes day by day and compare them with the published digests.",
  "需要原始数据就点「下载全量 CSV 数据集」；想在别处展示，展开「嵌入此战绩卡」复制代码，地址后加 ?theme=dark 得深色版。":
    "For the raw data, click “Download the full CSV dataset”; to show the card elsewhere, open “Embed this record card” and copy the code, adding ?theme=dark to the URL for a dark version.",
  "这里只算公开发出过的信号；全量的纸面记录在「策略中心」。":
    "Only signals that were actually published count here; the complete paper record is in “Strategy Center”.",
  "纸面数字，只算已结算，不能跨档相加；样本不足的档位不显示超额。":
    "These are paper numbers, counting settled signals only, and tiers can't be added together; tiers with too small a sample show no excess.",
  "超额后面写着「仍在运气范围内」时，成绩还可能只是运气；写成「已超运气范围」才值得认真看。":
    "When the excess is followed by “still within the range of luck”, the result may be nothing but luck; only “beyond the range of luck” is worth taking seriously.",
  "雷达上的「提议」不是结果，挑战期内还能被质疑。":
    "A proposal on the radar is not a result; it can still be challenged during the challenge window.",

  // -------- account
  "登录与「我的」": "Signing in & My account",
  "浏览不需要登录；订阅通知、管理会员或签发 API key 时，用 Telegram、Discord 或邮箱登录。":
    "Browsing needs no sign-in; to subscribe to notifications, manage a membership or issue API keys, sign in with Telegram, Discord or email.",
  "不用设密码：Discord 授权一下就回到网站；Telegram 是打开机器人点「开始」，再打开它发来的登录链接；邮箱是收一封带 6 位数字的邮件，填回登录页（站点开通后登录页上才有这一栏）。第一次登录会自动创建免费账户。":
    "No password needed: with Discord you approve access once and land straight back on the site; with Telegram you open the bot, tap Start, then open the sign-in link it sends; with email you get a message with 6 digits and enter them on the sign-in page (the option appears once the site has switched it on). Your first sign-in creates a free account.",
  "登录后右上角显示你的身份，点它进入「我的」：会员与订单、账号连接、监控规则、通知中心、信号订阅，会员还有 API key 和 Webhook。":
    "Once you're signed in, your identity appears at the top right; click it to open My account: Membership, Connections, Monitoring, Inbox and Signal subscriptions, plus API key and Webhook for members.",
  "「账号连接」可以把别的登录方式绑到同一个账户，之后用哪种方式登录都是同一个账户、同一份会员。":
    "“Connections” links more sign-in methods to the same account, so whichever you use reaches the same account and the same membership.",
  "「会员与订单」里可以下单开通会员、使用兑换码、查看订单和管理自动续费。":
    "“Membership” is where you buy a membership, redeem a code, view your orders and manage auto-renewal.",
  "点右上角「登录」，选一种登录方式。":
    "Click “Sign in” at the top right and choose a sign-in method.",
  "Telegram 没收到登录链接时，在机器人私聊里发 /login 再要一个；链接 10 分钟内有效、只能用一次，不要转发给别人。":
    "If Telegram didn't send you a sign-in link, send /login in a private chat with the bot to get another; links are valid for 10 minutes and work only once, so never forward them.",
  "邮箱验证码 10 分钟内有效，要填在刚才要码的那个浏览器里，最多试 5 次。没收到先看垃圾邮件；一分钟后可以再要一个，同一个邮箱一小时最多 5 个。":
    "An email code is valid for 10 minutes, goes into the same browser that asked for it, and allows 5 tries. If it doesn't arrive, check your spam folder first; you can ask for another after a minute, up to 5 an hour per address.",
  "邮箱只用来登录，提醒不会发到邮箱。只有邮箱的账户收站内通知；会员想收推送，在「账号连接」绑定 Telegram 或 Discord，或者开浏览器推送。":
    "Email is only for signing in; alerts are not sent to it. An account with just an email gets on-site notifications. Members who want push can link Telegram or Discord under “Connections”, or turn on browser push.",
  "已经有会员、想加一种登录方式：先用原来的方式登录，再到「账号连接」绑定。直接用新的方式登录会变成另一个账户，两个账户不会自动合并。":
    "Already a member and want to add a sign-in method? Sign in the original way first, then link it under “Connections”. Signing in directly with the new method creates a separate account, and the two accounts are never merged automatically.",
  "「我的」页顶部显示的身份如果不是你本人，立即退出登录：可能有人把自己的登录链接发给了你。":
    "If the identity at the top of My account isn't you, sign out at once: someone may have sent you their own sign-in link.",

  // -------- rules
  "按你自己的条件订阅：盯住某个钱包、某个市场，或者某一类信号。":
    "Subscribe on your own terms: follow a wallet, a market or a kind of signal.",
  "一条规则 = 要接收的事件 + 筛选条件 + 通知渠道。事件有大额成交、聪明钱共识、同批新钱包、聪明钱发现、策略进场、策略结算、市场日榜、每日战报、每周报告、聪明钱动向（每天一条汇总）、全站总览（每 4 小时一条），以及持仓变动、结算进度、组合单、大赢家、拆单累计五类研究读数，和价格穿越、1 小时异动、成交放量、未平仓量变化四类行情提醒。":
    "A rule = the events you want + filter conditions + notification channels. Events include large trades, smart-money consensus, new wallet cohorts, smart-money discovery, strategy entries, strategy settlements, the daily market pulse, the daily scorecard, the weekly report, the smart money digest (one summary a day), the market overview (one every 4 hours), five research readings (holding moves, resolution progress, combos, big winners and split-buy accumulation) and four market alerts (price crosses, 1h moves, volume surges and open-interest changes).",
  "条件可以填最低金额、最少钱包数、分类、市场 ID、钱包地址和策略，所有条件同时满足才会触发。":
    "Conditions can include a minimum amount, a minimum number of wallets, categories, a market ID, a wallet address and a strategy; a rule fires only when all of them are met.",
  "行情提醒的门槛是你自己填的：价格穿越是某个市场一个结果的价格涨破或跌破你画的那条线（要填市场 ID）；1 小时异动是第一个结果的价格 1 小时内变动超过 N 个百分点；成交放量是 24 小时成交到了 7 日日均的 N 倍；未平仓量变化是一个市场的未平仓量和 1、4 或 24 小时前比，增加或减少了 N%（而且至少 $10,000）。每 5 分钟一轮行情快照之后对一次，最低金额按这个市场的 24 小时成交算；行情提醒按市场算，不能和钱包地址、策略填在同一条规则里。":
    "Market alerts use thresholds you set yourself: a price cross is the price of one outcome in a market rising above or falling below the line you draw (it needs a market ID); a 1h move is the first outcome's price moving by more than N percentage points within an hour; a volume surge is 24-hour volume reaching N times the 7-day daily average; an open-interest change is a market's open interest rising or falling by N% (and by at least $10,000) against 1, 4 or 24 hours earlier. They are checked after every 5-minute market snapshot, the minimum amount means the market's 24-hour volume, and because market alerts work per market they cannot share a rule with a wallet address or a strategy.",
  "大额成交可以按合单或按成交匹配：按合单把同一个钱包在同一个结果上同方向接连成交的几笔当成一单，最低金额比这条链到那一刻的累计；一条链（首发和之后的加码、撤退、反手）你第一次收到的是完整的一条，之后每次只发一行简短跟进。按成交是每一笔够门槛的大额成交各推一条。新建的规则默认按合单，已有的规则不变，规则卡片上可以切换。":
    "Large trades can match by order or by fill. By order treats a wallet's back-to-back fills on the same outcome and side as one order, and the minimum amount is compared with the chain's running total at that moment; the first notice you get for a chain (the opening order and its later adds, exits and flips) is a full one, and after that each move arrives as one short line. By fill sends every large fill that meets the rule on its own. New rules default to by order, existing rules stay as they are, and each rule card has a switch between the two.",
  "匹配到的事件进「通知中心」（站内通知）；会员还可以选 Telegram 私信和 Discord 私信。":
    "Matching events go to the “Inbox” (on-site notifications); members can also choose Telegram and Discord direct messages.",
  "会员也可以选浏览器推送，不用绑 Telegram 或 Discord：在「我的 → 账号连接」的「浏览器推送」卡片点「在这台浏览器上开启」，浏览器问要不要允许通知时点允许，再给规则勾上「浏览器推送」。手机和电脑可以各开一个，一个账户最多 10 台设备，命中时每台都会弹。":
    "Members can also choose browser push, with no Telegram or Discord needed: on the “Browser push” card under “My account → Connections” click “Turn on in this browser”, allow notifications when the browser asks, then tick “Browser push” on a rule. You can turn it on in your phone and your computer; an account holds up to 10 devices, and every one of them pops up when a rule matches.",
  "最快的方法：在钱包档案点「关注钱包」，在市场卡点「关注市场」，在共识或发现页点「订阅通知」，会自动带好条件跳到新建规则。":
    "The quickest way: click “Watch wallet” on a wallet dossier, “Watch market” on a market card, or “Subscribe” on the consensus or discovery page; you land on a new rule with the conditions already filled in.",
  "要在价格到某条线时收到通知：在市场卡点「价格提醒」，会带好市场 ID 跳到新建规则，填上价格线、选好看哪个结果和方向再保存。":
    "To be told when a price reaches a line: click “Price alert” on a market card and you land on a new rule with the market ID filled in. Enter the price line, pick the outcome and the direction, then save.",
  "要在未平仓量大进大出时收到通知：在未平仓量页点「未平仓量提醒」，跳到新建规则，选好和多久以前比、变动多少和方向再保存；不填市场 ID 就扫前 500 个市场。":
    "To be told when open interest moves sharply: click “OI alert” on the open-interest page and you land on a new rule. Pick how far back to compare, the size of the change and the direction, then save; without a market ID it scans the top 500 markets.",
  "也可以在「我的 → 监控规则」从头新建：起名、勾事件、填条件、选渠道，点「保存规则」。":
    "Or start from scratch under “My account → Monitoring”: name the rule, tick the events, fill in the conditions, choose channels and click “Save rule”.",
  "规则随时可以编辑、暂停、恢复或删除；收到的通知在「通知中心」查看，可以标为已读。":
    "You can edit, pause, resume or delete a rule at any time; notifications you receive are in the “Inbox”, where you can mark them as read.",
  "规则只匹配保存之后的新事件，不会补发以前的。":
    "Rules only match new events after you save them; earlier events are never sent retroactively.",
  "规则列表下面是「我的提醒战绩（近 30 天）」：按你现在的每条规则把近 30 天收件箱里的通知重新对一遍，每条规则一行，写推了多少条；大额成交、聪明钱共识、同批新钱包这三类还写推后 1 小时、24 小时价格往提醒方向走了多少（美分，中位数）、已结算的胜率，和按规则里的单注跟到结算的盈亏。":
    "Below the rule list is My alert record (last 30 days): each of your current rules is matched again against the last 30 days of your inbox, one row per rule with how many notifications it sent; for large trades, smart consensus and new wallet cohorts it also shows how far the price moved in the alert's direction 1 hour and 24 hours later (cents, median), the settled win rate, and the P&L of following at the stake set on the rule until settlement.",
  "提醒战绩从规则最后一次保存起算（改过、暂停、恢复都算保存）。通知不记是哪条规则命中的，所以是按现在的条件重新对，最大追价这一项对不上，会比当时收到的宽一点。每一格少于 10 条写「样本不足」；按合单的一条链只算一次，共识升档重推只算最早那条；跟单盈亏按提醒价算，不算手续费和滑点。":
    "The alert record counts from a rule's last save (editing, pausing and resuming all count as saving). A notification does not record which rule matched it, so it is matched again on the current conditions; the maximum chase cannot be checked again, so the count can be a little wider than what you received. A cell with fewer than 10 samples says too few; an order chain counts once and a consensus that grows counts its first alert only; the follow P&L uses the alert price and leaves out fees and slippage.",
  "iPhone 和 iPad 要先在 Safari 里把网站「添加到主屏幕」，再从主屏幕打开网站，才能开浏览器推送（iOS 16.4 及以上）。":
    "On an iPhone or iPad, first use Safari's “Add to Home Screen”, then open the site from the home screen; only then can browser push be turned on (iOS 16.4 or later).",
  "规则条数、站内通知的延迟和每小时的推送上限随会员档不同，页面顶部写着你当前的额度。免费账户默认 3 条规则、站内通知延迟 30 分钟、不能用私信推送。":
    "The number of rules, the inbox delay and the hourly message cap depend on your plan, and the top of the page shows your current allowance. By default a free account gets 3 rules, a 30-minute inbox delay and no direct-message delivery.",
  "持仓变动、结算进度、组合单、大赢家、拆单累计是研究读数，不是信号：每条消息都会注明，也不进战绩。清仓要等下一张快照确认，所以会晚一小时左右。":
    "Holding moves, resolution progress, combos, big winners and split-buy accumulation are research readings, not signals: every message says so, and none of them count toward the track record. Exits wait for the next snapshot to confirm them, so they arrive about an hour late.",
  "行情提醒是行情读数，不是信号：每条消息都会注明，不进战绩，也不进公开频道。规则存好或改过之后的第一轮只记下现在的样子，之后的变化才推；同一个市场推过之后一小时内不再推，价格在线附近来回不会刷屏。":
    "Market alerts are market readings, not signals: every message says so, and they are neither part of the track record nor posted to the public channels. The first round after you save or edit a rule only records where things stand, and only later changes are sent; once a market has been sent, it is not sent again for an hour, so a price hovering around the line does not flood you.",
  "不填市场 ID 的 1 小时异动和成交放量扫的是按 24 小时成交排前 1,000、24 小时成交 $10,000 以上的市场，5 分钟、15 分钟这类短周期盘不看；上线不满 7 天的市场没有放量倍数。一轮里同一条规则、同一类提醒命中的市场合成一条消息，最多列 10 个。":
    "Without a market ID, 1h moves and volume surges scan the top 1,000 markets by 24-hour volume that traded at least $10,000 in the last 24 hours, leaving out short-window markets such as the 5- and 15-minute ones; markets listed for under 7 days have no surge ratio. In each round, the markets one rule hits for one alert type come in a single message that lists up to 10 of them.",
  "全站总览每 4 小时一条（UTC 00、04、08、12、16、20 点过 10 分钟）：全站指标、4 小时异动前五、大单净流向前五，和首页总览是同一份数，标着「行情总览，不是信号」。它不属于哪个品类、也没有金额，规则里填了品类、金额、钱包数、市场 ID、钱包或策略就收不到它。":
    "The market overview arrives every 4 hours (10 minutes past 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00 UTC): the site-wide figures, the five biggest 4-hour movers and the five biggest net large-trade flows, the same numbers as the home dashboard, labelled 行情总览，不是信号 (“market overview, not a signal”). It belongs to no category and carries no amount, so a rule with a category, amount, wallet count, market ID, wallet or strategy filter never receives it.",
  "未平仓量是本站每小时给成交前 500 名各读一次的，和总表的未平仓量 1 小时 / 4 小时 / 24 小时列同一个算法；负风险市场的读数跟着价格动、不看，填了市场 ID、它又不在前 500 里的时候读不到，不会提醒。本站记录不满 1 小时、4 小时或 1 天时还没有可比的读数。":
    "Open interest is read by this site once an hour for the 500 most traded markets, with the same arithmetic as the board's OI 1h / 4h / 24h columns. Negative-risk markets are left out because their readings move with the price, and a named market outside the top 500 has no reading, so it will not alert. Until the site has recorded 1 hour, 4 hours or a day of readings, there is nothing to compare with.",
  "最大追价和单注只看大额成交里的买入：现价（卖一价）比均价贵出超过最大追价就不推，读不到现价照推并写明「现价未读到」；单注那一行按现价（没读到用均价）换算若中净赚多少，取不到费率时注明未计手续费。按合单的规则在合单推送打开之前按成交匹配；站内通知有延迟时一条链只发一条，到点按链那时的样子写，最大追价也在那时判。逐笔的通知有延迟时照常延迟，最大追价在成交出来时判，现价和单注两行写的是那时的读数（「当时现价」）。":
    "Max chase and stake apply only to buys among large trades. When the ask is more than the max chase above the average price, the notice is skipped; when the price cannot be read, it still arrives, marked 现价未读到 (“price not read”). The stake line converts your stake at the current price (or the average price when it was not read) into the net profit if it wins, and notes when fees are not included. Order rules match fill by fill until order pushes are switched on. With an inbox delay, a chain gets one notice, written as the chain stands when the delay ends, and max chase is checked at that point. Per-fill notices keep their delay: max chase is checked when the fill comes in, and the price and stake lines show that earlier reading, marked 当时现价 (“price at the time”).",
  "「信号订阅」页签管理原有的 Telegram 策略订阅；免费账户通过公开频道接收信号。":
    "The “Signal subscriptions” tab manages the original Telegram strategy subscriptions; free accounts receive signals through the public channel.",

  // -------- telegram
  "Telegram 频道与机器人": "Telegram channel & bot",
  "不开网页也能跟上：公开频道推送信号，私聊机器人随手查市场和钱包。":
    "Keep up without opening the site: the public channel posts signals, and the bot answers market and wallet lookups in a private chat.",
  "公开频道推送本站发出的信号，每条附带这类信号近 30 天可验证的命中率；每天还会发前一天公开信号的存证摘要。":
    "The public channel posts the signals this site sends, each with that signal type's verifiable hit rate over the last 30 days; every day it also posts the evidence digest of the previous day's public signals.",
  "私聊机器人可以直接查：发 Polymarket 市场链接、market slug 或 conditionId，回一张市场信号卡；发钱包地址或 polymarket.com/profile/0x… 主页链接，回一张钱包卡（评分档、已结算战绩、盈亏拆解、当前大仓）；发 /holdings 看聪明钱持仓榜前 5。":
    "Ask the bot directly in a private chat: send a Polymarket market link, market slug or conditionId to get a market signal card; send a wallet address or a polymarket.com/profile/0x… link to get a wallet card (score tier, settled record, P/L breakdown, largest current positions); send /holdings for the top 5 of the smart-money holdings board.",
  "机器人也管登录：发 /login 拿网页登录链接，发 /connect 拿绑定码，把 Telegram 绑到已经登录的网站账户。":
    "The bot also handles sign-in: send /login for a website sign-in link, or /connect for a linking code that attaches Telegram to the website account you're already signed in to.",
  "点顶栏的「TG 频道」加入公开频道。":
    "Click “TG Channel” in the top bar to join the public channel.",
  "从登录页的「使用 Telegram 登录」打开机器人，点「开始」，然后把链接或地址直接发给它。":
    "Open the bot from “Continue with Telegram” on the sign-in page, tap Start, then just send it a link or an address.",
  "会员可以在「我的 → 监控规则」把通知渠道勾上 Telegram，用私信接收推送。":
    "Members can tick Telegram as a notification channel under “My account → Monitoring” to get notifications by direct message.",
  "机器人查询有额度；额度用完时会改用本站缓存，并在卡上写明哪一部分不是实时的。":
    "Bot lookups have an allowance; once it is used up the bot falls back to this site's cache and says on the card which parts aren't live.",
  "登录链接只能用一次、10 分钟内有效，不要转发。":
    "Sign-in links work only once and expire after 10 minutes; don't forward them.",
  "标着「研究读数，不是信号」的消息（每日聪明钱动向、拆单累计过档）和信号分开：只在运营者打开后才推，不附命中率，也不进战绩。":
    "Messages labelled 研究读数，不是信号 (“research reading, not a signal”), such as the daily smart money digest and split-buy tier crossings, are kept apart from signals: they are posted only when the operator turns them on, carry no hit rate, and don't count toward the track record.",
  "运营者打开后，频道每 4 小时还会发一条「全站总览」：全站指标、4 小时异动前五、大单净流向前五，标着「行情总览，不是信号」，同样不进战绩。时段里行情快照旧了就跳过那一条，不补发。":
    "Once the operator turns it on, the channel also posts a market overview every 4 hours: the site-wide figures, the five biggest 4-hour movers and the five biggest net large-trade flows, labelled 行情总览，不是信号 (“market overview, not a signal”), and it doesn't count toward the track record either. If the market snapshot is stale during a slot, that post is skipped, not sent late.",

  // -------- discord
  "Discord 社区": "Discord community",
  "在 Discord 里收信号、查数据，会员身份自动同步。":
    "Get signals and look up data in Discord, with your membership synced automatically.",
  "社区分三块：公开体验区（延迟公开的大额成交和公开战绩）、会员实时区（大额成交、聪明钱共识、策略动态、新钱包异动、聪明钱发现）、研究与服务区（每日简报、战报与周报、工具查询、交流）。":
    "The community has three areas: a public preview area (delayed large trades and the public track record), a members' real-time area (large trades, smart-money consensus, strategy activity, fresh-wallet moves, smart-money discovery) and a research & services area (daily brief, scorecards and weekly reports, tool lookups, discussion).",
  "斜杠命令直接查询：/scan 大额成交、/consensus 共识、/smart 发现漏斗与聪明钱池、/accumulation 拆单累计、/disagreement 分歧、/pulse 市场脉搏、/market 市场卡、/wallet 钱包、/selftest 自测、/strategy 策略动态、/record 战绩、/brief 市场简报；/account 和 /membership 看自己的账户与会员，/services 列出全部服务。市场、钱包这类查询的结果只有你自己看得见。":
    "Slash commands answer directly: /scan large trades, /consensus consensus, /smart the discovery funnel and smart-money pool, /accumulation accumulation, /disagreement disagreement, /pulse market pulse, /market market card, /wallet wallet, /selftest self-test, /strategy strategy activity, /record track record, /brief market brief; /account and /membership show your own account and membership, and /services lists every service. Results of lookups such as markets and wallets are visible only to you.",
  "用 Discord 登录网站或在「账号连接」绑定后，会员身份组按你的会员状态自动同步，到期自动撤回。":
    "Once you sign in to the website with Discord or link it under “Connections”, your member role follows your membership automatically and is removed when it expires.",
  "用 Discord 登录网站，或者在「我的 → 账号连接」绑定 Discord。":
    "Sign in to the website with Discord, or link Discord under “My account → Connections”.",
  "绑定后在「账号连接」点「打开官方 Discord」加入服务器，频道权限通常一分钟内同步好。":
    "Once linked, click “Open the official Discord” under “Connections” to join the server; channel access usually syncs within a minute.",
  "会员可以在监控规则里把通知渠道勾上 Discord 私信。":
    "Members can tick Discord direct messages as a notification channel in their monitoring rules.",
  "登录页如果写着「Discord 登录暂未开放」，说明站点还没开通 Discord，先用别的方式登录。":
    "If the sign-in page says “Discord sign-in coming soon”, the site hasn't enabled Discord yet; use another method for now.",
  "研究与服务区的「每日简报」频道还可以收每 4 小时一条的全站总览，运营者打开后才推。":
    "The 每日简报 (daily briefing) channel in the research and services area can also carry the market overview every 4 hours, once the operator turns it on.",

  // -------- api
  "API 与 Webhook": "API & webhooks",
  "给开发者：把本站的信号接进你自己的程序。":
    "For developers: feed this site's signals into your own software.",
  "信号 API 只读本站已经记录下来的数据，分实时和延迟两档，按 key 限定能收到哪些信号类型。":
    "The signals API only reads data this site has already recorded; it comes in real-time and delayed tiers, and each key is scoped to the signal types it may receive.",
  "数据接口给的是本站自己攒下的行情历史：总表、单个市场的日线/小时线/5 分钟快照、全站未平仓量和大单流向、分品类合计、鲸鱼排行。不带 key 也能用，按免费档给日线、近 7 天；付费会员的 key 加小时线、近 90 天。":
    "The data API serves the market history this site has collected: the market board, one market's daily, hourly or 5-minute bars, site-wide open interest and large-trade flow, category totals and the whale rankings. It works without a key on the free plan (daily bars, the last 7 days); a paid member's key adds hourly bars for 90 days.",
  "实时流把首页「鲸鱼动作」那一栏（大单、共识、持仓变动、组合单、拆单过档、大赢家）用 Server-Sent Events 推给实时档的 key：有新的几秒内就到，断线重连接着补，最多补 1 小时。它不保证送达，要保证送达用 Webhook。":
    "The live stream pushes the home page's whale-moves column (large trades, consensus, position changes, combos, split-buy tiers and big winners) to realtime-tier keys over Server-Sent Events: new items arrive within seconds, and a reconnect picks up where it left off, going back up to an hour. Delivery isn't guaranteed; for guaranteed delivery use a webhook.",
  "Webhook 把信号用 HMAC 签名推到你的服务器；另有公开的 CSV 数据集（CC BY 4.0），以及给 AI 助手用的 MCP 接口。":
    "Webhooks push signals to your server with an HMAC signature; there is also a public CSV dataset (CC BY 4.0) and an MCP interface for AI assistants.",
  "完整的端点、字段和接入要求都在「订阅方 API」文档页；要直接生成客户端，那一页页头的「OpenAPI 3.1」按钮是同一套接口的机读版。":
    "All endpoints, fields and integration requirements are on the “Subscriber API” documentation page (its full reference text is in Chinese, with an English overview and endpoint list on top); to generate a client directly, the “OpenAPI 3.1” button in that page’s header is the same API in machine-readable form.",
  "登录后在「我的 → API key」拿 key（明文只显示一次，马上保存）。免费账户领一把免费的；会员可以签发实时的，还能限定范围：策略信号、大额成交、聪明钱共识、聪明钱发现。":
    "Sign in and get a key under “My account → API key” (it is shown only once, so save it right away). A free account can claim one free key; members can issue realtime keys and limit their scope to strategy signals, large trades, smart-money consensus and smart-money discovery.",
  "在「我的 → Webhook」选一把 key，填你的接收地址，保存好只显示一次的签名密钥。":
    "Under “My account → Webhook”, pick a key, enter your receiving URL and keep the signing secret, which is shown only once.",
  "照「订阅方 API」文档调用接口、校验签名。":
    "Call the API and verify signatures as described in the “Subscriber API” documentation.",
  "免费账户能领一把 Free 套餐的 key（信号晚 30 分钟），见「API 介绍与价格」；市场深度卡这类会消耗上游额度的能力要单独申请。":
    "A free account can claim one Free-plan key (signals 30 minutes late), see “API & pricing”; capabilities that use upstream quota, such as market depth cards, have to be requested separately.",
  "实时流的 key 只认请求头，浏览器里的 EventSource 连不上，请从你自己的服务器连；同一把 key 最多同时开 2 条，每条最长 60 分钟，到点重连就接上。":
    "The live stream takes the key only in a request header, so a browser's EventSource can't connect: connect from your own server. One key can hold at most 2 streams at a time, each for up to 60 minutes; reconnect when one ends and it picks up where it left off.",
  "推荐用法：把事件当触发器、把视图当渲染数据；别把每一条共识升级事件当成一个独立信号来数。":
    "Recommended use: treat events as triggers and views as the data to render; don't count every consensus-upgrade event as a separate signal.",

  // -------- glossary
  "全站每个图标、钱包标签和名词的唯一定义表。":
    "The single list of definitions for every icon, wallet tag and term on the site.",
  "三张表：图标（💰 🐳 🧩 🆕 🏆 🔥 ⚖️ ✅ ❌ ➖ 等）、钱包标签（来源和行为标签）、核心名词（形成价、跟单空间、净买入等），外加一条信号强度阶梯。":
    "Three tables: icons (💰 🐳 🧩 🆕 🏆 🔥 ⚖️ ✅ ❌ ➖ and more), wallet tags (source and behaviour tags) and core terms (formation price, follow gap, net buy and more), plus a signal-strength ladder.",
  "各页面上悬停看到的解释，和这里是同一份数据。":
    "The explanations you see when hovering on any page come from the same data.",
  "用顶部的搜索框搜图标、标签或名词，或者用四个分类按钮筛选。":
    "Search for an icon, tag or term with the search box at the top, or narrow down with the four category buttons.",
  "很多词有精确的定义，按日常意思去猜是最常见的误读。比如「已结算胜率」只算已经结算的仓位，还在硬扛的浮亏不算在内。":
    "Many terms have precise definitions, and guessing from everyday meaning is the most common misreading. For example, “Settled win rate” only counts settled positions; losing positions that are still being held open aren't included.",

  // -------- status
  "数据看起来不对劲时来这里：引擎是不是在正常运行，上游有没有变慢。":
    "Come here when the data looks off: is the engine running normally, and has the upstream slowed down?",
  "每条监控循环的心跳和最近一轮的情况；哪条停了会点名，并写清停了以后你会少看到什么。":
    "The heartbeat and latest round of every monitoring loop; if one stops, it is named, along with what you'll stop seeing because of it.",
  "数据连续性：按 UTC 日记录每天有没有断档，以及已经连续覆盖了多少天。":
    "Data continuity: whether each UTC day had a gap, and how many days have been covered without a break.",
  "上游数据延迟：Polymarket 自报的数据落后多久，以及近 24 小时的曲线。":
    "Upstream data lag: how far behind Polymarket reports its own data to be, with a curve for the last 24 hours.",
  "持仓快照、组合单、未平仓量、重仓市场结算进度、行情快照这几块展示页的数据单独列出：上一轮什么时候跑的、数据有多旧。":
    "The display-only data (position snapshots, combos, open interest, resolution progress of the most-held markets, the market snapshot behind the all-markets table) is listed separately: when each last ran and how old its data is.",
  "页面数字看起来旧了，先来这里看：是上游慢了，还是本站的某条循环停了。":
    "If a page's numbers look stale, check here first: is the upstream slow, or has one of this site's loops stopped?",
  "需要的话，复制状态徽章的嵌入代码，挂到你自己的监控墙上。":
    "If you like, copy the status badge's embed code and put it on your own monitoring wall.",
  "这一页不在顶部导航里，直接访问 /status，或者从本节的「打开 →」进入。":
    "This page isn't in the top navigation; go to /status directly, or use “open →” in this section.",

  // -------- embeds
  嵌入卡: "Embed cards",
  "把本站的战绩、运行状态、自测判决和走势图贴到别的网页上。":
    "Put this site's track record, running status, self-test verdicts and charts on other web pages.",
  "五张不带脚本的嵌入卡：战绩卡（/embed/record）、状态徽章（/embed/status）、自测判决卡（/embed/selftest?address=钱包地址），以及两张走势图卡：一个市场的价格（/embed/market/市场的 conditionId）、全站未平仓量（/embed/oi）。":
    "Five script-free embed cards: the record card (/embed/record), the status badge (/embed/status), the self-test verdict card (/embed/selftest?address=<wallet address>), and two chart cards: one market's price (/embed/market/<the market's conditionId>) and site-wide open interest (/embed/oi).",
  "卡片自带署名回链，内容缓存 60 秒。":
    "Each card carries its own attribution link back to this site, and its content is cached for 60 seconds.",
  "在「信号战绩」页底展开「嵌入此战绩卡」，在「系统状态」页复制状态徽章代码，或者在自测判决书上点「复制嵌入卡代码」。":
    "Open “Embed this record card” at the bottom of “Signal Record”, copy the status badge code on “System Status”, or click “Copy embed code” on a self-test verdict.",
  "走势图卡在市场卡页底和「未平仓量」页的大图下面：展开「……嵌到别的网站」那一栏，复制代码。":
    "The chart cards sit at the bottom of a market card and under the big chart on “Open Interest”: open the “Embed … on another site” bar and copy the code.",
  "把复制的 iframe 代码贴进你的网页；地址后加 ?theme=dark 得深色版，走势图卡加 ?range=1d、7d、30d 或 all 换区间（两个一起用拿 & 连起来）。":
    "Paste the copied iframe code into your page; add ?theme=dark to the URL for a dark version, and on a chart card ?range=1d, 7d, 30d or all to change the range (join the two with &).",
  "卡上的「Data as of」是数据时刻，最多晚 60 秒，不是实时。":
    "“Data as of” on a card is the time of the data, up to 60 seconds behind; it isn't live.",
  "走势图卡的时间都是 UTC：近 24 小时画 5 分钟快照，7 天和 30 天画小时收盘，全部画日收盘；没读数的地方断开，不是 0。不写 range 时，本站记录不到 3 天的画近 24 小时，其余画近 7 天。":
    "Chart cards keep time in UTC: the last 24 hours draw 5-minute snapshots, 7 and 30 days draw hourly closes, and “all” draws daily closes; the line breaks where there is no reading, which isn't zero. Without a range, a chart this site has recorded for under 3 days shows the last 24 hours, and any other shows the last 7 days.",

  // -------- faq
  常见问题: "FAQ",
  "第一次用的人最常问的几件事。": "The questions first-time visitors ask most.",
  "这是投资建议吗？照着信号买能赚钱吗？":
    "Is this investment advice? Can I make money buying on the signals?",
  "不是投资建议。WhaleWatch 是只读的研究工具，所有战绩都是纸面统计。本站公开做过的体检至今没有找到稳定可交易的优势，所以请把它当成找线索的仪器：看到值得注意的动向，再自己判断。":
    "It is not investment advice. WhaleWatch is a read-only research tool and every track record is a paper statistic. The audits this site has published have not found a stable, tradable edge so far, so use it as an instrument for finding leads: spot a move worth noticing, then make your own judgement.",
  "要连钱包或者注册才能用吗？": "Do I need to connect a wallet or sign up?",
  "不用。所有页面都可以直接浏览，本站也不碰任何钱包或资金。只有订阅通知、管理会员、签发 API key 时才需要登录：用 Telegram、Discord 或邮箱验证码，不用设密码。":
    "No. Every page can be browsed directly, and the site never touches any wallet or funds. You only need to sign in, with Telegram, Discord or an email code and no password, to subscribe to notifications, manage a membership or issue API keys.",
  "「聪明钱」是怎么选出来的？": "How is “smart money” chosen?",
  "两条来路：每天从 Polymarket 官方盈利榜自动补充，以及发现渠道找到的「小而准」钱包（要过 30 天出现记录和战绩两道关）。每个钱包有 0 到 100 的评分（盈利、资金效率、胜率三项）。交易过 1000 个以上市场的做市机器人标 🤖，不参与共识投票。细节见「聪明钱发现」。":
    "Two routes: an automatic daily top-up from Polymarket's official profit leaderboard, and “small but sharp” wallets found by the discovery channels (which must pass two gates: a 30-day appearance record and a track record). Every wallet has a score from 0 to 100 (profit, capital efficiency and win rate). Market-making bots that have traded more than 1,000 markets are marked 🤖 and don't vote in consensus. Details are under “Smart-money discovery”.",
  "表里的「—」是 0 吗？": "Does “—” in a table mean zero?",
  "不是。「—」表示判不了：比如战绩太长被截断、钱包是高频做市商、数据这次没取到。表格下方的灰色说明条会写明具体原因。":
    "No. “—” means it can't be judged: for example the record was too long and got truncated, the wallet is a high-frequency market maker, or the data couldn't be fetched this time. The grey note below the table gives the specific reason.",
  "为什么同一个市场，不同页面的说法不一样？":
    "Why do different pages say different things about the same market?",
  "各页看的东西不同：大单流看单笔成交，共识看最近一段时间的净买入（谁刚买），持仓看此刻手里拿着的（谁还拿着），拆单累计看多笔小单的合计。看的角度不同，对不上很正常。":
    "Each page looks at something different: Large trades looks at single fills, consensus at recent net buying (who just bought), holdings at what is held right now (who is still holding), and accumulation at the sum of many small orders. Different angles often won't line up, and that's normal.",
  "数据多久更新一次？看起来旧了怎么办？":
    "How often is the data updated? What if it looks stale?",
  "扫描类页面每次刷新都现拉，可以打开自动刷新；持仓快照每小时一次；日榜和未平仓量每天 UTC 收盘后一次。刷新控件会写明更新时间，失败时保留旧数据并注明时刻。怀疑引擎停了，就去「系统状态」看。":
    "Scan-style pages fetch fresh data on every refresh, and you can turn on auto-refresh; position snapshots are taken hourly; the daily boards and open interest update once a day after the UTC close. The refresh control shows the update time, and if a load fails it keeps the old data and says when it is from. If you suspect the engine has stopped, check “System Status”.",
  "页面上的时间是哪个时区？": "Which time zone are the times on the site in?",
  "表格里的时间按你浏览器的本地时区显示；按天统计的数据（日榜、存证、未平仓量）按 UTC 日划分。":
    "Times in tables use your browser's local time zone; data counted per day (daily boards, the evidence digest, open interest) is split by UTC day.",
  "命中率旁边的区间是什么意思？":
    "What does the interval next to a hit rate mean?",
  "那是 95% 区间：真实的命中率大概落在这个范围里。区间越宽，说明样本越少、越看不出结论。本站按市场数而不是告警条数算区间，因为同一个市场的多条告警其实是同一件事。":
    "It is a 95% interval: the true hit rate most likely falls within that range. The wider it is, the smaller the sample and the less you can conclude. This site computes intervals by number of markets rather than number of alerts, because several alerts on one market are really the same event.",
  "免费账户和会员有什么区别？":
    "What's the difference between a free account and a membership?",
  "全部网页和公开 Telegram 频道对所有人开放；登录后，免费账户也能建监控规则、收站内通知。会员可以建更多规则，站内通知没有延迟，能用 Telegram 和 Discord 私信收推送，能看策略中心的全部历史，能进 Discord 会员频道，还能签发 API key 和 Webhook。具体额度以「我的」页面显示为准。":
    "Every web page and the public Telegram channel are open to everyone, and once signed in, a free account can also create monitoring rules and receive on-site notifications. Members can create more rules, get on-site notifications without delay, receive notifications by Telegram and Discord direct message, see the Strategy Center's full history, access the Discord member channels, and issue API keys and webhooks. Your exact allowance is shown in My account.",
  "页面加载很慢，或者提示被限流？":
    "A page is loading slowly or says it's rate-limited?",
  "第一次拉长时间窗的数据可能要 5 到 15 秒。公共查询额度用完时，钱包档案和自测会先展示本站缓存的数据，并倒计时自动重试。登录后的查询额度比匿名访问高，会员更高。":
    "The first load of a long time window can take 5 to 15 seconds. When the public query allowance runs out, the wallet dossier and self-test show this site's cached data first and retry automatically after a countdown. Signed-in visitors get a larger query allowance than anonymous ones, and members a larger one still.",
  "可以导出数据吗？": "Can I export the data?",
  "可以：「信号战绩」页提供全量 CSV（CC BY 4.0，引用时请署名）；要用程序接入，看「API 与 Webhook」。":
    "Yes: the “Signal Record” page offers a full CSV (CC BY 4.0; please credit the source when you use it). For programmatic access, see “API & webhooks”.",

  // -------- 全市场总表(/markets,2026-11-10)。节名「全市场总表」的译文在 markets 分片。
  "全场哪些市场成交最大、涨跌最多？":
    "Which markets have the most volume and the biggest moves?",
  "成交最活跃的 1,000 个市场放在一张表里：先看全场，再挑要细看的市场。":
    "The 1,000 most actively traded markets in one table: scan the whole field first, then pick the markets worth a closer look.",
  "每行一个市场：价格、1 小时 / 24 小时 / 7 天涨跌、24 小时成交、流动性、未平仓量和它的 24 小时变化、大单净流、聪明钱、截止时间和 7 天走势。表每 5 分钟更新一轮，页面每 60 秒自动刷新。":
    "One market per row: price, 1-hour / 24-hour / 7-day change, 24-hour volume, liquidity, open interest and its 24-hour change, large-trade net flow, smart money, end time and a 7-day trend line. The table is refreshed every 5 minutes and the page reloads it every 60 seconds.",
  "表上方四格合计：显示的市场数、24 小时成交和涨跌家数、未平仓量、大单成交。合计永远按表里显示的这一批行算。":
    "Four totals sit above the table: markets shown, 24-hour volume with the up/down count, open interest, and large-trade volume. They are always computed over the rows the table is showing.",
  "「按事件」把同一个事件的市场合成一行：它在表里有几个市场、成交和流动性合计、整个事件的成交和未平仓量、成交最大的那个市场。":
    "“By event” merges an event's markets into one row: how many of them are in the table, their combined volume and liquidity, the whole event's volume and open interest, and its top market by volume.",
  "点任意表头排序，再点一次反过来。往下、往右滚动时，表头和市场名那一列一直留在原地。":
    "Click any header to sort and click again to reverse. When you scroll down or right, the header row and the market-name column stay in place.",
  "用顶栏下面筛选条里的「品类」和表上的搜索框缩小范围。24 小时成交不到 $1,000 的市场和几分钟一轮的短周期盘默认不显示，搜索框旁边两个按钮可以把它们放出来。":
    "Narrow things down with “Category” on the filter bar under the top bar and the search box above the table. Markets with under $1,000 of 24-hour volume and the short-window markets that run for a few minutes are hidden by default; the two buttons next to the search box bring them back.",
  "点市场名前面的 ☆ 加自选，再点筛选条上的「只看自选」只看这些市场。自选存在这台设备的浏览器里，不用登录。":
    "Click the ☆ in front of a market name to add it to your watchlist, then click “Watchlist only” on the filter bar to see just those markets. The watchlist is kept in this device's browser, with no login.",
  "筛选条上的「时间窗」和「最小金额」管「大单净流」这一列和上面的「大单成交」：加近多少个小时、单笔多少钱起，表头写着现在是哪一段。":
    "“Window” and “Minimum size” on the filter bar control the “Net flow” column and “Large trades” above the table: how many hours are added up and from what fill size. The column header names the period in use.",
  "「列」里勾选要显示的列（4 小时涨跌、量比这些默认不显示；时间窗选了 4h，4 小时涨跌会自己显示出来），右边切换紧凑或舒适的行高；这两样也记在这台设备上。":
    "Under “Columns”, tick the columns to show (4-hour change, volume ratio and a few others are hidden by default; pick the 4h window and 4-hour change shows on its own), and switch between compact and comfortable row height on the right; both are remembered on this device too.",
  "会员（付费和开发者）点「列」旁边的「导出 CSV」：拿到筛选之后的全部行（不只是这一页显示的），按现在的排序，只含显示的列。价格和比例写成小数（0.12 是 12¢ 或 12%），金额是美元，时间是 UTC，空格是没有读数；Excel 直接打开不乱码。别的总表也都有这个按钮。":
    "Members (paid and developer) can click “Export CSV” next to “Columns” for every filtered row (not only the ones on screen), in the current sort, with just the visible columns. Prices and ratios are decimals (0.12 is 12¢ or 12%), amounts are in dollars, times are UTC, and an empty cell means no reading; Excel opens it without garbled text. Every other table has the same button.",
  "数下面的细条帮你在一列里比大小：灰条是金额，绿红条是净流和盈亏，两段的条是两边各占多少（蓝是价格那一列的结果，橙是另一个）。刻度是筛选之后的全部行，换排序不变。别的总表也一样。":
    "The thin bars under the numbers help you compare down a column: grey bars are amounts, green and red bars are net flows and profit or loss, and two-part bars show how much is on each side (blue is the outcome in the price column, orange the other). The scale is every filtered row, so changing the sort does not change them. The other tables work the same way.",
  "点市场名在新标签页打开它的市场卡，点下面的事件名打开事件页。":
    "Click a market name to open its market card in a new tab, or the event name below it to open the event page.",
  "涨跌写的是价格差：+4.2¢ 是概率涨了 4.2 个百分点，不是涨了 4.2%。未平仓量的变化才是百分比。":
    "Change is a price difference: +4.2¢ means the probability rose 4.2 percentage points, not 4.2%. Only the open-interest change is a percentage.",
  "「—」是没有读数，不是 0：比如未平仓量只有成交前 500 名的市场有，刚进表的市场还没有走势和大单净流。表下面的灰色说明条列了每一种原因。":
    "“—” means no reading, not zero: for example, only the top 500 markets by volume have open interest, and a market that just entered the table has no trend line or net flow yet. The grey note under the table lists every cause.",
  "大单净流和聪明钱的正数，都是偏向价格列那个结果。它们是研究读数，不是买卖信号，这一页也不发告警。":
    "For net flow and smart money, a positive number leans toward the outcome in the price column. They are research readings, not buy or sell signals, and this page sends no alerts.",
  "筛选和排序都写在网址里：复制地址栏发给别人，对方打开就是同一张表。「只看自选」例外：对方看到的是他自己的自选。筛选还记在这台设备上，回到总览也是它。":
    "Filters and sorting are written into the URL: copy the address bar and whoever opens it sees the same table. “Watchlist only” is the exception: they see their own watchlist. The filters are also remembered on this device, so Overview opens with the same ones.",
  "手机上每个市场是一张卡片，排序用工具条里的下拉。卡片默认少放四项（1 小时和 7 天涨跌、流动性、未平仓量 24 小时变化），在「列」里可以勾回来；时间窗选了 1h 或 7 日，那一项涨跌会自己放出来。":
    "On a phone each market is a card, and sorting moves to a dropdown in the toolbar. Cards leave out four fields by default (1-hour and 7-day change, liquidity, 24-hour open-interest change); tick them under “Columns” to bring them back. Pick the 1h or 7d window and that change field shows on its own.",

  // -------- 总览(首页仪表盘,2026-11-10)。节名「总览」的译文在 follow 分片(同键同值)。
  "首页仪表盘：一屏看完 Polymarket 现在什么在动。":
    "The home dashboard: one screen for what is moving on Polymarket right now.",
  "再往下六格指标：全站未平仓量、24 小时成交合计、大单成交、聪明钱 24 小时净变动、涨跌家数、未来 24 小时要截止或开赛的市场数。除了涨跌家数，每格下面一条近 24 小时的小走势。":
    "Six figures on top: site-wide open interest, total 24-hour volume, large trades, the 24-hour net change in smart-money positions, markets up and down, and how many markets end or start in the next 24 hours. Every figure except up/down has a small 24-hour trend under it.",
  "指标条下面左边是全站走势：全站未平仓量、成交和大单净买入三格共用一条时间轴，能切近 24 小时、近 7 天和近 30 天；右边是市场热力图。":
    "Below the strip, on the left, is the site-wide trend: site-wide open interest, volume and large-trade net buying in three panes on one time axis, switchable between 24 hours, 7 days and 30 days; on the right is the market heat map.",
  "顶栏下面有一条筛选：品类、时间窗、最小金额、只看自选。榜单、热力图、日历、动作流和最下面的总表跟着它走；六格指标、全站走势和品类资金分布说的是全站。":
    "Under the top bar is a filter bar: category, window, minimum size and “Watchlist only”. The lists, heat map, calendar, whale feed and the table at the bottom follow it; the six figures, the site-wide trend and Money by category describe the whole site.",
  "中间三块：异动榜（现价在 5¢ 到 95¢ 之间、价格变得最多的市场，一场比赛列一个，可以切到放量榜）、品类资金分布（钱在哪些品类）、鲸鱼动作流（大单、共识、持仓变动、组合单、拆单累计、大赢家排成一条时间线）。":
    "Three panels in the middle: Movers (the markets priced between 5¢ and 95¢ whose price changed most, one per game, with a switch to Volume surge), Money by category (which categories the money sits in) and the Whale feed (large trades, consensus, position changes, combos, accumulation and big winners in one timeline).",
  "再下面是未来 24 小时的日历，最后是全市场总表里 24 小时成交最大的 50 个市场。":
    "Further down is the calendar for the next 24 hours, and last the 50 markets with the largest 24-hour volume from All markets.",
  "没登录时，最上面一屏是三样：一句话说这个网站做什么，过去 24 小时最大的一笔鲸鱼下注（谁、买了什么、花了多少、现在赚还是亏），和「在 Telegram 收提醒」的按钮，点开是公开频道，免费，不用登录。登录以后只留那一笔下注。":
    "Before you sign in, the first screen has three things: one sentence on what this site does, the biggest whale bet of the past 24 hours (who, what they bought, how much, and whether it is up or down now), and a “Get alerts on Telegram” button that opens the public channel, free and with no sign-in. Once you are signed in, only the bet stays.",
  "登录以后，指标条上面会有一张「三步用起来」：把想盯的市场加进自选、建一条个人规则、接通推送（Telegram 或浏览器推送）。做完的步骤会划掉，三步都做完或者点「不再显示」以后就不再出现。":
    "Once you are signed in, a “Get started in three steps” card sits above the strip: add the markets you follow to your watchlist, create a personal rule, and connect a push channel (Telegram or browser push). Finished steps are crossed out, and the card goes away once all three are done or you click “Don't show again”.",
  "先扫一眼指标条：场内的钱比昨天多了还是少了，涨的市场多还是跌的多。":
    "Glance at the figures strip first: is there more or less money in play than yesterday, and are more markets up or down?",
  "在筛选条上选时间窗（1h / 4h / 24h / 7 日）：异动榜、热力图和动作流一起换。异动榜自己还有 5 分和 30 分两档；点「放量」看 24 小时成交是 7 日日均几倍的市场。点市场名打开它的市场卡。":
    "Pick a window on the filter bar (1h / 4h / 24h / 7d): Movers, the heat map and the Whale feed all switch. Movers has two shorter windows of its own (5m and 30m); click “Surge” for the markets whose 24-hour volume is several times their 7-day daily average. Click a market name to open its market card.",
  "在鲸鱼动作流里选种类，金额多少起用筛选条上的「最小金额」；点每条前面的蓝色标签，去那一类的完整页面。想挂着听就打开「提示音」。":
    "Pick a type in the Whale feed and set the minimum amount with “Minimum size” on the filter bar; click the blue tag in front of an item to go to the full page for that type. Turn on the sound if you want to leave it running and listen.",
  "点品类的名字，这一页只看这个品类（再点一次取消）；点热力图里的一块，打开那个市场的市场卡。":
    "Click a category name and this page shows only that category (click again to undo); click a block in the heat map to open that market's card.",
  "每块标题旁的「口径」点开，写着这一块的数怎么算、有什么限制。":
    "Open “Definitions” beside a panel title to read how that panel's figures are calculated and what their limits are.",
  "画着图的面板标题条最右边能下载 PNG、全屏；全站未平仓量那张还能复制嵌入代码。":
    "Panels with a chart can be downloaded as PNG or opened full screen from the far right of their title bar; the site-wide open interest chart can also copy its embed code.",
  "涨跌写的是价格差：+4.2¢ 是概率涨了 4.2 个百分点，不是涨了 4.2%。":
    "Change is a price difference: +4.2¢ means the probability rose 4.2 points, not 4.2%.",
  "异动榜上的灰色「无大单」是说那段时间本站没读到这个市场 $2,000 以上的单笔成交，只在 1h 和 24h 两个时间窗标。":
    "The grey “No large trades” tag in Movers means this site read no single fill of $2,000 or more in the market over that period; it is shown for the 1h and 24h windows only.",
  "除了全站未平仓量，别的合计只算成交最大的 1,000 个市场，所以比 Polymarket 官网上的全站数字小。":
    "Apart from site-wide open interest, the totals cover only the 1,000 largest markets by volume, so they are smaller than the site-wide numbers on Polymarket's own site.",
  "指标格下面的小走势：鼠标移上去（手机上点一下）看那一小时的读数。画浅的柱子是没读全的小时，空着的地方是没有读数，不是 0。":
    "The small trends under the figures: hover (or tap on a phone) to read one hour. A lighter bar is an hour that was not read in full; an empty space means no reading, not 0.",
  "全站走势：鼠标移上去（手机上点一下）看那一小时或那一天的三样读数。成交只算成交最大的 1,000 个市场；大单净买入是单笔 $2,000 以上的主动买入减主动卖出，买 No 也算买入。":
    "Site-wide trend: hover (or tap on a phone) to read all three for one hour or one day. Volume only counts the 1,000 markets with the most volume; large-trade net buying is taker buys minus taker sells on fills of $2,000 or more, and buying No counts as buying.",
  "异动榜每行名字右边的小走势是近 24 小时的价格，不跟着时间窗换；涨跌下面的条是这张榜里互相比长短。放量榜倍数下面的灰条满格是 7.0×；品类资金分布的「近 7 天」是那个品类 24 小时成交的走势。":
    "The small trend right of each Movers name is the price over the last 24 hours and does not change with the window; the bar under each change compares the rows of that list. The grey bar under a Surge multiple is full at 7.0×; “7 days” in Money by category is the trend of that category's 24-hour volume.",
  "手机上只显示指标条、全站走势、异动榜、鲸鱼动作流和总表；品类分布、热力图和日历在电脑上看。":
    "A phone shows only the figures strip, the site-wide trend, Movers, the Whale feed and the table; the category breakdown, the heat map and the calendar are on desktop.",
  "筛选写在网址里，也记在这台设备上：换到全市场总表、下次再来都还是它。「只看自选」是在你的浏览器里筛的，自选的市场不会上传。":
    "The filters are written into the URL and remembered on this device: All markets opens with the same ones, and so does your next visit. “Watchlist only” is applied in your browser, so the markets you watch are never uploaded.",
  "以前的首页是大单扫描器，现在叫「大单流」。收藏过的带筛选的老链接会自动跳过去。":
    "The home page used to be the large-trade scanner, now called “Large trades”. Bookmarked links that carry filters are forwarded there automatically.",
  // -------- 品类看板(/category,2026-11-11)。节名「品类看板」的译文在 category 分片。
  "钱在哪些品类、某个品类现在怎么样？":
    "Which categories is the money in, and how is one category doing right now?",
  "钱在哪些品类：先看所有品类的一张表，再点进一个品类看它自己的一页。":
    "Which categories the money sits in: one table of every category first, then a page of its own for each.",
  "品类表：每个品类的市场数、24 小时成交和占比、未平仓量（都和 24 小时前比）、涨跌家数、大单成交、聪明钱持仓和成交最大的市场。":
    "The category table: each category's market count, 24-hour volume and share, open interest (both against 24 hours earlier), up/down count, large trades, smart-money holdings and top market by volume.",
  "「各品类走势」：表上面一个品类一张小卡，近 30 天每天的成交和近 7 天的未平仓量，同一个指标所有卡一把刻度，可以切到各自刻度看形状。":
    "“Category trends”: one small card per category above the table, with daily volume over the last 30 days and open interest over the last 7, one scale per figure across every card, with a switch to each card's own scale to see the shape.",
  "一个品类一页：六格指标（24 小时成交、未平仓量和大单成交下面各有一条近 24 小时的小走势），这个品类的异动榜、聪明钱押得最重的市场、鲸鱼动作流、热力图、未来 24 小时的日历、成交额历史（每天单笔 ≥$2k 的成交，分三档）、近 7 天结算的市场、二级品类和总表预览。":
    "One page per category: six figures (24-hour volume, open interest and large trades each with a small 24-hour trend under them), plus the category's Movers, the markets smart money holds most heavily, the Whale feed, the heat map, the next-24-hours calendar, the volume history (fills of $2k or more each day, in three tiers), the markets settled in the last 7 days, the subcategories and a preview of the table.",
  "在品类表上点表头排序，点品类的名字打开它自己的一页。首页「品类资金分布」右上角的「品类看板」也到这里。":
    "Click a header in the category table to sort, and a category name to open its own page. “Category boards” at the top right of Money by category on the home page leads here too.",
  "在品类页的页头下面点另一个品类，直接换过去；这不会改你在首页和总表上选的品类。":
    "Under the heading of a category page, click another category to switch straight to it; this does not change the category you picked on the home page and in All markets.",
  "筛选条上的「时间窗」和「最小金额」管异动榜、热力图、动作流和总表预览；最上面的六格、聪明钱持仓、近期结算和二级品类一直是这个品类 24 小时的全部，成交额历史用它自己的近 30 天 / 近 90 天 / 全部。":
    "“Window” and “Minimum size” on the filter bar govern Movers, the heat map, the Whale feed and the table preview; the six figures at the top, smart-money holdings, recent settlements and subcategories always cover the whole category over 24 hours, and the volume history has its own 30 days / 90 days / All switch.",
  "点市场名在新标签页打开它的市场卡；「看全部」带着这个品类去全市场总表或日历。":
    "Click a market name to open its market card in a new tab; the “See all” links carry the category to All markets or the calendar.",
  "只算成交最大的 1,000 个市场，所以每个品类的合计都比 Polymarket 官网上这个品类的全部小。":
    "Only the 1,000 markets with the most volume count, so each category's totals are smaller than the whole category on Polymarket's own site.",
  "「较 24h 前」显示「—」是还没有 24 小时前的读数可比，不是没变。":
    "A “—” under “vs 24h ago” means there is no reading from 24 hours earlier to compare with yet, not that nothing changed.",
  "成交额历史里的品类跟着事件走：事件还没查到品类的市场不算进任何品类，所以几个品类加起来可能比全站少一点。":
    "In the volume history the category follows the event: a market whose event has no category yet counts toward none, so the categories can add up to slightly less than the whole site.",
  "近期结算里的「≥」是下限：上游只列输的一边前 100 名持有人，名单满了就可能还有更多人。":
    "A “≥” in Recent settlements is a lower bound: the upstream lists only the losing side's top 100 holders, so a full list may leave more out.",
  "品类页的地址就是品类的名字（比如 /category/sports），可以直接收藏或发给别人。":
    "A category page's address is the category's name (for example /category/sports), so you can bookmark it or send it to someone.",
  "手机上不显示热力图、日历和二级品类，别的都在。":
    "A phone leaves out the heat map, the calendar and the subcategories; everything else is there.",
  "想细看一个品类，点「品类资金分布」右上角的「品类看板」：每个品类有自己的一页。":
    "For a closer look at one category, click “Category boards” at the top right of Money by category: every category has a page of its own.",
  // -------- 热力图(/heatmap,2026-11-11)。节名「热力图」的译文在 heatmap 分片。
  "钱在哪里、往哪边走？哪个品类什么时候最热闹？":
    "Where is the money and which way is it moving? When is each category busiest?",
  "钱在哪里、往哪边走：上面一块一个市场，下面是每个品类每小时、每天的成交和大单。":
    "Where the money is and which way it moves: a tile per market at the top, and each category's volume and large trades per hour and per day below.",
  "市场热力图：成交最大的市场一块一块按品类摆在一起，面积是 24 小时成交或未平仓量，颜色是涨跌或未平仓量的变化。":
    "Market heat map: the markets with the most volume laid out tile by tile and grouped by category, sized by 24-hour volume or open interest and colored by the price change or the change in open interest.",
  "品类 × 时间：每个品类最近 48 小时每个小时、或最近 30 天每一天的成交额和大单成交，一眼看出哪个品类什么时候热闹。":
    "Category × time: each category's volume and large trades for every hour of the last 48 hours or every day of the last 30, so you can see at a glance when each category is busy.",
  "在热力图的标题条上切面积和颜色；点一组的标题只看那个品类，点一块打开那个市场的市场卡。":
    "Switch the size and color on the heat map's title bar. Click a group's title to show only that category, and a tile to open that market's card.",
  "在格子的标题条上切「48 小时 / 30 天」和「成交额 / 大单成交」；鼠标停在一格上看那一格的数，点品类名只看这个品类。":
    "On the grid's title bar, switch between “48 hours / 30 days” and “Volume / Large trades”. Hover a cell for its figure, and click a category name to show only that category.",
  "筛选条的「时间窗」管热力图的颜色，「最小金额」管格子里的大单；选了「品类」两张图都只看这个品类，「只看自选」只管热力图。":
    "On the filter bar, “Window” sets the heat map's color and “Minimum size” the large trades in the grid; picking a “Category” narrows both charts to it, while “Watchlist only” applies to the heat map alone.",
  "首页和品类页的热力图右上角点「完整热力图」也到这里。":
    "“Full heat map” at the top right of the heat map on the home page and on category pages leads here too.",
  "格子是每一行自己和自己比：颜色深说明这个品类那个时候比它平时热闹，品类之间比大小看右边的合计。":
    "Each grid row is compared only with itself: a darker cell means the category was busier then than it usually is. To compare categories, use the totals on the right.",
  "斜纹格子是没有读数，不是 0；带琥珀色边的格子只读到一部分，数是下限。":
    "A hatched cell has no reading, which is not 0; a cell with an amber outline was read only in part, so its figure is a lower bound.",
  "「只看自选」只管上面的热力图；下面的格子一格说的是一个品类的全部。":
    "“Watchlist only” applies only to the heat map at the top; a cell in the grid below covers a whole category.",
  "块太小放不下名字的时候只留颜色，鼠标停上去看得到全名。手机上画的块少一些。":
    "A tile too small for its name shows only its color; hover to see the full name. A phone draws fewer tiles.",
  "想看更多市场，点热力图右上角的「完整热力图」：按品类分组，下面还有每个品类每小时、每天的成交。":
    "For more markets, click “Full heat map” at the top right of the heat map: markets grouped by category, with each category's volume per hour and per day below.",
  // -------- 结算与开赛日历(/calendar,2026-11-11)。节名「结算与开赛日历」的译文在 calendar 分片,
  // 「最上面四格」那条的译文在 guide 分片(同一句)。
  "往后几天什么要截止、哪些市场正在结算？":
    "What ends in the next few days, and which markets are being resolved?",
  "往后 7 天的日程：什么要截止、哪些比赛要开赛，还有哪些市场正在结算。":
    "The next 7 days at a glance: what ends, which games start, and which markets are being resolved.",
  "「截止与开赛」：一个事件一天一行，写时刻、领先的结果、24 小时成交和未平仓量。比赛写开赛时刻，别的市场写截止时间。":
    "“Ends & game starts”: one row per event per day, with the time, the leading outcome, 24-hour volume and open interest. Games show their start time, other markets their end time.",
  "「结算潮」：往后 30 天每天到期的未平仓量，按品类堆成柱子；点一根把表筛到那一天。":
    "“Settlement wave”: the open interest coming due each day over the next 30 days, stacked by category; click a bar to narrow the table to that day.",
  "「正在结算」：在挑战期、被质疑或交了 UMA 投票的市场，按未平仓量排；本站跟踪结算进度的市场还写着提议的结果和预计结算时刻。":
    "“Being resolved”: markets in a challenge window, challenged or at a UMA vote, sorted by open interest. Markets whose resolution this site tracks also show the proposed outcome and the expected resolution time.",
  "在日期条上点一天只看那一天，点「7 天」看全部；旁边切「截止」或「开赛」只看一种。":
    "Click a day on the date strip to see only that day, or “7d” to see them all; switch beside it to “Ends” or “Starts” to see only one kind.",
  "点表头换排序：默认按日期排，同一天里钱多的在前。":
    "Click a header to change the sort: by day by default, with the most money first within a day.",
  "用顶栏下面筛选条里的「品类」和「只看自选」缩小范围；这一页没有时间窗和最小金额。":
    "Narrow it down with “Category” and “Watchlist only” on the filter bar under the top bar; this page has no window or minimum size.",
  "点事件名在新标签页打开事件页，只有一个市场的打开市场卡。":
    "Click an event name to open its event page in a new tab, or the market card when there is only one market.",
  "时刻按你这台设备的时区写，日子也按它分；表上的「口径」里写着是哪个时区。":
    "Times are written in this device's time zone and days are split by it too; “Definitions” on the table names the time zone.",
  "截止不等于结算：截止以后要有人提交结果，过了挑战期才算数。提议不是结果，挑战期内还能被质疑。":
    "Ending is not resolving: after a market ends someone has to propose the outcome, and it only counts once the challenge window has passed. A proposal is not the result and can still be challenged during the window.",
  "只算成交最大的 1,000 个市场，更小的不在这里；聪明钱押得重的市场，结算进度在「聪明钱持仓」也看得到。":
    "Only the 1,000 markets with the most volume count, so smaller ones are not here; for markets smart money holds heavily, the resolution stage also shows on “Smart-money holdings”.",
  "选的日子、截止还是开赛、排序都写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The day you pick, ends or starts, and the sort are all written into the URL: copy the address bar and send it, and it opens the same view.",
  // -------- 尾盘年化与加总偏离(/yield,2026-11-11)。节名的译文在 yield 分片。
  "快定局的市场还能多拿几分、折成年化多少？负风险事件买齐划不划算？":
    "How much do nearly decided markets still pay, as an annual rate? Is buying every outcome of a negative-risk event worth it?",
  "快定局的市场还能多拿几分、折成年化是多少；负风险事件买齐或卖齐，和 $1 差多少。":
    "What nearly decided markets still pay, as an annual rate; and how far buying or selling every outcome of a negative-risk event lands from $1.",
  "最上面四格：尾盘市场、年化 10% 以上的、读到的负风险事件加总、扣过手续费还有偏离的。":
    "Four figures at the top: endgame markets, those at 10%+ annualized, the negative-risk sums read, and the sets with a gap left after fees.",
  "「尾盘年化」：领先一边到了 90¢ 的市场，按那一边的卖一买进、拿到结算的收益扣过手续费，按离截止还有多久折成年化；旁边是卖一挂了多少钱和结算进度。":
    "“Endgame yield”: markets whose leading side has reached 90¢, with the return from buying that side at the ask and holding to resolution, after fees, annualized by the time left to the end; beside it, how much is offered at the ask and the resolution stage.",
  "「尾盘收益曲线」：尾盘表里的市场按离截止的天数和年化画成点，面积是卖一附近能买进多少。":
    "“Endgame yield curve”: the markets in the endgame table drawn as points by days to end and annualized return, with area showing how much can be bought near the ask.",
  "「加总偏离」：负风险事件里每个结果的 Yes 买齐要花多少、卖齐能收多少，和 $1 差多少，扣费后取大的那一边。":
    "“Set sums”: in a negative-risk event, what buying every outcome's Yes costs and what selling them all brings in, against $1, keeping the larger side after fees.",
  "在尾盘表的标题条上选离截止多久：默认 1 天以上，「全部」连在等结算的也列。":
    "Pick the time to end on the endgame table's title bar: 1 day+ by default; “All” also lists markets waiting to resolve.",
  "点表头换排序：尾盘表默认按年化，加总表默认按扣费后的偏离。":
    "Click a header to change the sort: the endgame table sorts by annualized rate by default, the sums table by the after-fee gap.",
  "用顶栏下面筛选条里的「品类」缩小两张表，「只看自选」只缩小尾盘表。":
    "Narrow both tables with “Category” on the filter bar under the top bar; “Watchlist only” narrows the endgame table alone.",
  "点市场名打开市场卡，点事件名打开事件页，都在新标签页。":
    "Click a market name for its market card or an event name for its event page, both in a new tab.",
  "年化是按写明的截止算的单利：结算晚一天，年化就低一截；押错了一边几乎全亏，年化不反映这个风险。":
    "The annualized rate is simple interest to the stated end: every day resolution runs late lowers it, and if the leading side loses almost everything is gone, a risk the rate does not show.",
  "离截止只剩几个小时的市场，一点差价就折出几千 % 的年化，所以默认不列；想看就切到「全部」。":
    "Markets a few hours from their end turn a tiny spread into thousands of percent, so they are hidden by default; switch to “All” to see them.",
  "加总只看最优价，扣过手续费以后偏离多半就没了；标着「可再加选项」的事件，一整套不一定值 $1。":
    "The sums use only best prices, and fees usually eat the gap; for events tagged “Open to new outcomes”, a full set is not guaranteed to be worth $1.",
  "离截止多久和两张表的排序都写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The time to end and both tables' sort are written into the URL: copy the address bar and send it, and it opens the same view.",
  // -------- 事件总表(/events,2026-11-11)。节名的译文在 events 分片。
  "按事件看：每个事件谁领先、多少钱，负风险事件加起来是不是 $1？":
    "By event: which outcome leads each event and at what price, and does a negative-risk event's full set add up to $1?",
  "按事件看：每个事件有几个市场、谁领先、多少钱；负风险事件买齐或卖齐，和 $1 差多少。":
    "By event: how many markets each event has, which outcome leads and at what price; and how far buying or selling every outcome of a negative-risk event lands from $1.",
  "最上面四格：事件数（其中负风险的）、24 小时成交合计、未平仓量合计、扣过手续费还有加总偏离的事件。":
    "Four figures at the top: the number of events (and how many are negative-risk), combined 24-hour volume, combined open interest, and the events with a set-sum gap left after fees.",
  "每行一个事件：市场数、领先的结果和价格、加总偏离、整个事件的 24 小时成交、未平仓量、流动性、最早的截止。":
    "Each row is an event: its number of markets, the leading outcome and its price, the set-sum gap, and the whole event's 24-hour volume, open interest, liquidity and earliest end.",
  "负风险事件（几个互斥的结果，至多一个是 Yes）领先的是价最高的那个结果；别的事件领先的是成交最大的那个市场价格高的一边。":
    "For a negative-risk event (several mutually exclusive outcomes, at most one resolves Yes), the leader is the highest-priced outcome; for other events it is the higher-priced side of the market with the most volume.",
  "点表头换排序：默认按事件的 24 小时成交，点「加总偏离」看哪个负风险事件离 $1 最远。":
    "Click a header to change the sort: events sort by 24-hour volume by default; click “Set sums” to see which negative-risk event lands furthest from $1.",
  "用工具条上的搜索框找事件名、市场名或 slug，用顶栏下面筛选条里的「品类」和「只看自选」缩小范围。":
    "Use the search box on the toolbar for event names, market names or slugs, and “Category” and “Watchlist only” on the filter bar under the top bar to narrow the list.",
  "点事件名在新标签页打开事件页，看这个事件每个市场的价格。":
    "Click an event name to open its event page in a new tab, with the price of every market in it.",
  "成交、未平仓量、流动性是整个事件的数，含不在表里的市场；市场数只有负风险事件的整组读数是全的，别的只数成交前 1,000 名的市场。":
    "Volume, open interest and liquidity are figures for the whole event, including markets not in the table; the market count is complete only for negative-risk events with a full-set reading, and otherwise counts only markets in the top 1,000 by volume.",
  "加总偏离只看最优价，扣过手续费以后多半就没了；标着「可再加选项」的事件，一整套不一定值 $1。":
    "Set sums use only best prices, and fees usually eat the gap; for events tagged “Open to new outcomes”, a full set is not guaranteed to be worth $1.",
  "一个市场一行的看法在全市场总表里；那里切到「按事件」也能把表里的市场合成一行（表里的合计，加上整个事件的成交和未平仓量），只是没有领先的结果和加总偏离。":
    "For one row per market, use All markets; its “By event” view also groups the markets in that table (their totals, plus the whole event's volume and open interest), but without the leading outcome or the set-sum gap.",
  "搜索词和排序写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The search and the sort are written into the URL: copy the address bar and send it, and it opens the same view.",
  // -------- 鲸鱼排行(/whales,2026-11-11)。节名的译文在 whales 分片。
  "谁最会赚钱？本站跟着的是哪些钱包？":
    "Who makes the most money? Which wallets does this site follow?",
  "谁最会赚钱：本站聪明钱池按评分排，也能看 Polymarket 自己的盈利榜，榜上每个钱包本站跟没跟踪；最上面两块是全站大单按金额、按钟点的分布。":
    "Who makes the most money: this site's smart-money pool ranked by score, plus Polymarket's own profit boards, with whether this site tracks each wallet on them; the two panels at the top show how the site's large trades split by size and by hour.",
  "大单金额分档：全站单笔 $2,000 以上的主动成交按单笔金额分五档（$2K–10K 到 ≥ $1M），每档几笔、多少钱、占多少。":
    "Large trades by size: taker fills of $2,000 or more across the site, split by trade size into five tiers ($2K–10K up to ≥ $1M), with the fills, the dollars and the share in each.",
  "鲸鱼时段热力：一周 7 天 × 24 个钟点，每一格是这个钟点的大单金额，按你这台设备的时区折；看 4 周平均或近 7 天。":
    "Whale hours: the 7 days × 24 hours of a week, each cell the large-trade dollars in that hour, in your device's time zone; as a 4-week average or over the last 7 days.",
  "钱包分布：一个钱包一个点，横轴是近 30 天或近 7 天的盈亏，纵轴是胜率，面积是现在的敞口；蓝的是池内钱包，橙的是官方榜上不在池里的。":
    "Wallet map: one dot per wallet, with 30- or 7-day P/L across, win rate up the side and area for current exposure; blue for pool wallets, orange for wallets on the official board that are not in the pool.",
  "池内钱包：本站聪明钱池里的每个钱包，评分、近 7 天和近 30 天的盈亏、历史净盈亏和全口径盈亏、胜率、ROI、当前敞口和主攻品类，还有它上了哪几张官方榜。":
    "Pool wallets: every wallet in this site's smart-money pool, with its score, P/L over the last 7 and 30 days, net and all-in P/L to date, win rate, ROI, exposure and main category, and which official boards it is on.",
  "官方榜：Polymarket 自己的日、周、月、总盈利榜前 100 名，每行标出本站怎么看这个钱包（白名单、池内、候选、没跟踪）和评分，池内的再带上敞口和主攻品类。":
    "Official boards: the top 100 of Polymarket's own daily, weekly, monthly and all-time profit boards, each row marked with how this site sees the wallet (whitelist, in pool, candidate, not tracked) and its score; pool wallets also show exposure and main category.",
  "最上面四格跟着这一档变：池内钱包是钱包数、敞口合计、近 7 天赚和亏的钱包数、上了官方榜的钱包数；官方榜是榜上钱包、在本站池子里的、候选和盈利合计。":
    "The four figures at the top follow the view: for pool wallets, the number of wallets, total exposure, how many are up and down over 7 days, and how many are on an official board; for an official board, the wallets on it, how many are in this site's pool, the candidates and total profit.",
  "用表上面的切换选看池内钱包还是日、周、月、总榜；点表头换排序，池内钱包默认按评分，官方榜按名次。":
    "Use the switch above the table to pick pool wallets or the daily, weekly, monthly or all-time board; click a header to change the sort: pool wallets sort by score by default, official boards by rank.",
  "工具条上的搜索框搜名字，或者输 0x 开头的地址；顶栏下面筛选条里的「品类」按主攻品类筛池内钱包。":
    "The search box on the toolbar finds a name, or an address if you type one starting 0x; “Category” on the filter bar under the top bar filters pool wallets by main category.",
  "筛选条上的「时间窗」换大单金额分档看的那一段，「最小金额」换鲸鱼时段热力从多大的单子算起；热力右上角切 4 周平均或近 7 天。":
    "“Window” on the filter bar changes the span of Large trades by size, and “Minimum size” the smallest trade Whale hours counts; the switch at the top right of Whale hours picks a 4-week average or 7 days.",
  "钱包分布右上角切池内、官方榜或两个都看，和近 7 天或近 30 天；点一个点在新标签页打开那个钱包的档案。":
    "At the top right of Wallet map, switch between in pool, official boards or both, and 7 or 30 days; click a dot to open that wallet's dossier in a new tab.",
  "点钱包在新标签页打开钱包档案，看它的持仓、战绩和最近成交。":
    "Click a wallet to open its dossier in a new tab, with its positions, track record and recent trades.",
  "近 7 天、近 30 天是净盈亏这段时间的变化，旁边的 30 日走势是同一条曲线一天一个点，都和战绩同一次读数；读数超过 36 小时的写着是什么时候读的，刚进池子的钱包要等下一次重读。走势每行各按自己的高低画，只看形状。":
    "7 and 30 days are how much the net P/L moved over that span, and the 30-day trend beside them is the same curve one point a day, all in the same read as the track record; a reading older than 36 hours says when it was taken, and a wallet that just joined the pool waits for its next re-read. Each trend line has its own scale, so read its shape only.",
  "当前敞口来自每小时一张的持仓快照，做市商不拍；仓太多只读到前 200 个的写成「≥」，是下限。":
    "Exposure comes from the hourly holdings snapshot, which leaves out market makers; when only the top 200 positions were read, it is written with “≥” as a lower bound.",
  "官方日、周、月榜的盈利是这段时间的账面变化，总榜是历史已实现盈亏；成交是份数，不是美元。官方榜不分品类。":
    "On the official daily, weekly and monthly boards, profit is the marked change over the period; on the all-time board it is realized P/L to date. Volume is in shares, not dollars. The official boards have no categories.",
  "看哪一档、搜索词和排序写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The view, the search and the sort are written into the URL: copy the address bar and send it, and it opens the same view.",
  "两块大单面板只算读全了的整点小时：「1h」是最近一个读全的整点小时，不是滚动的 60 分钟；有小时没读全时，数前面写「≥」，是下限。":
    "The two large-trade panels count only clock hours read in full: “1h” is the last clock hour read in full, not a rolling 60 minutes; when some hours were not read in full, the figures carry “≥” as lower bounds.",
  // -------- 未平仓量(/oi,2026-11-11)。页面上的字在 oi 分片。
  "钱是在流进 Polymarket 还是流出？哪些市场是新钱进场？":
    "Is money flowing into Polymarket or out of it? Which markets are taking in new money?",
  "还留在 Polymarket 里的钱：全站怎么走、每天进出多少，前 500 个市场是新钱进场还是只是换手。":
    "The money still sitting in Polymarket: how the site-wide figures move, how much comes in or goes out each day, and whether the 500 most traded markets are taking in new money or just changing hands.",
  "最上面四格：全站未平仓量、PUSD 总量和它们在所选时间窗里的增减（各带一条近 24 小时的小走势），列出的二元市场有几个，这些市场这一段加起来进出多少。":
    "The four figures at the top: site-wide open interest and the PUSD supply with their changes over the selected window (each with a small 24-hour trend), how many binary markets are listed, and how much these markets took in or let out together over the span.",
  "「全站走势」：全站未平仓量和 PUSD 总量各一张图，线是读数，柱是每小时或每天的净变化。":
    "“Site-wide trend”: one chart each for site-wide open interest and the PUSD supply; the line is the reading and the bars are the net change per hour or per day.",
  "「按品类」和市场表：成交前 500 名里的二元市场这一段未平仓量增减多少、成交多少，读成新钱进场、只是换手、资金撤出还是两者都有。市场表最后一列是近 24 小时每个整点的未平仓量小走势。":
    "“By category” and the market table: how much open interest the binary markets among the 500 most traded gained or lost over the span and how much they traded, read as new money, changing hands, money out or mixed. The market table's last column is a small trend of open interest at each hour of the last 24 hours.",
  "用顶栏下面筛选条里的「时间窗」选和多久以前比：1 小时、4 小时、24 小时、7 天。":
    "Use “Window” on the filter bar under the top bar to pick how far back to compare: 1 hour, 4 hours, 24 hours or 7 days.",
  "在走势图上面选看近 24 小时、近 7 天还是近 30 天；鼠标放在图上逐段看读数和净变化。":
    "Above the charts, pick 24 hours, 7 days or 30 days; hover a chart to step through its readings and net changes.",
  "点品类表里的品类名（或者用筛选条里的「品类」）只看一个品类的市场；「只看自选」只留下你加了星标的。":
    "Click a category name in the category table (or use “Category” on the filter bar) to see one category's markets only; “Watchlist only” keeps just the ones you starred.",
  "点市场表的表头换排序，默认按增减从大到小；点市场名打开市场卡。":
    "Click a header in the market table to change the sort (by default the change, largest first); click a market name to open its market card.",
  "PUSD 总量是钱包里的现金加上锁在仓位里的抵押金，它的增减大致是整个平台的资金进出；未平仓量只是锁在仓位里的那部分。":
    "The PUSD supply is the cash in wallets plus the collateral locked in positions, so its changes roughly track money coming into and leaving the whole platform; open interest is only the part locked in positions.",
  "负风险市场（一个事件下几个互斥的结果）的未平仓量跟着价格动，不能比增减，这一页不列。":
    "Negative-risk markets (several mutually exclusive outcomes under one event) have open interest that moves with the price and cannot be compared over time, so this page leaves them out.",
  "想在未平仓量大进大出时收到通知：点页头的「未平仓量提醒」，在「我的 → 监控规则」设一条未平仓量变化规则（要登录）。":
    "To be told when open interest moves sharply: click “OI alert” in the page header and set up an open-interest change rule under My account → Monitoring (sign-in required).",
  "读法看的是这一段的增减和成交之比：成交很大、未平仓量没怎么动是只是换手；未平仓量涨的比例接近成交，是新钱进场。做市商拆出来的库存也算，涨了不说明有人在押哪一边。":
    "The reading compares the change over the span with the volume: heavy volume with little change in open interest is changing hands; open interest rising by close to the volume is new money. Inventory that market makers split from collateral counts too, so a rise does not mean anyone is betting on a side.",
  "排序、搜索词和筛选都写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The sort, the search and the filters are written into the URL: copy the address bar and send it, and it opens the same view.",
  // -------- 资金流向(/flow,2026-11-11)。页面上的字在 flow 分片。
  "大单的钱在往哪边走？聪明钱和新钱包在买还是在卖？":
    "Which way is large-trade money moving? Are smart money and fresh wallets buying or selling?",
  "大单的钱往哪去：全站在买还是在卖，聪明钱和新钱包在干什么，哪些市场在进钱、两边各押了多少。":
    "Where large-trade money goes: whether the site is buying or selling, what smart money and fresh wallets are doing, which markets take money in and how much sits on each side.",
  "最上面四格：所选时间窗里全站的大单买卖合计、买入占比，聪明钱和新钱包的净买入。":
    "The four figures at the top: the site's large trades over the selected window, the buy share, and the net buys of smart money and fresh wallets.",
  "「全站买卖走势」：买入朝上、卖出朝下的对开柱，一小时或一天一根，可以切大单、聪明钱、新钱包三层；下面一条线是这一段的累计净买入。":
    "“Site-wide buys and sells”: mirrored bars with buys going up and sells going down, one per hour or per day, switchable between the large-trade, smart-money and fresh-wallet layers; the line underneath is the running net buying over the range.",
  "「按品类」和市场表：各品类、各市场的大单买卖和净流；市场表切到「多空比」看聪明钱、大单和前 100 名持有人在两边各占多少。":
    "“By category” and the market table: large trades and net flow by category and by market; switch the market table to “Long/short” to see how smart money, large trades and the top 100 holders split between the two sides.",
  "页尾「大单每天净买入 · 按品类」：近 30 天每天各品类的大单净买入，正的往上堆、负的往下堆。":
    "At the bottom, “Daily large-trade net buying by category”: each category's large-trade net buying per day over the last 30 days, positive stacked up and negative stacked down.",
  "用顶栏下面筛选条里的「时间窗」选看多久：1 小时、4 小时、24 小时、7 天；「最小金额」选大单从 $2,000、$10,000 还是 $50,000 起。":
    "Use “Window” on the filter bar under the top bar to pick the span: 1 hour, 4 hours, 24 hours or 7 days; use “Minimum size” to start large trades at $2,000, $10,000 or $50,000.",
  "在走势图上面选看哪一层、看多久；鼠标放在图上逐段看买入和卖出。":
    "Above the chart, pick the layer and the span; hover the chart to step through the buys and sells.",
  "市场表上面切「资金流向」或「多空比」，点表头换排序；「前 100 名持有人」点「读取」才读。点市场名打开市场卡。":
    "Above the market table, switch between “Money flow” and “Long/short”, and click a header to change the sort; “Top 100 holders” reads only when you click “Load”. Click a market name to open its market card.",
  "主动买入多说明开仓、加仓的多，主动卖出多说明平仓、减仓的多；净流说的是流向哪个结果，看的是买了哪边、卖了哪边。":
    "More taker buying means more opening and adding, more taker selling means more closing and trimming; net flow says which outcome the money went to, from which side was bought and which was sold.",
  "聪明钱和新钱包的成交也算在大单里，三层不能相加；这两层一直按单笔 $2,000 起算，不跟最小金额走。":
    "Smart-money and fresh-wallet fills also count as large trades, so the three layers do not add up; these two layers always start at $2,000 per fill and ignore the minimum size.",
  "比 $2,000 小的成交不在这一页里：这里说的是大单，不是全部成交。":
    "Fills under $2,000 are not on this page: it is about large trades, not all trading.",
  "看法、排序、搜索词和筛选都写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The view, the sort, the search and the filters are written into the URL: copy the address bar and send it, and it opens the same view.",
  // -------- 结算清零(/wipeouts,2026-11-11)。页面上的字在 wipeout 分片。
  "市场结算的时候谁被清零了？押错的一边亏掉了多少建仓成本？":
    "Who was wiped out when markets settled? How much entry cost did the side that bet wrong lose?",
  "市场结算的时候，押错的一边被清零了多少建仓成本、多少人，哪些品类最多，单笔最大的是谁。":
    "When markets settle, how much entry cost the side that bet wrong lost and how many people held it, which categories lost the most, and who took the largest single loss.",
  "最上面四格：所选时间窗里结算的市场输的一侧清零的建仓成本（和前一段比）、结算了几个市场、多少人，和单笔最大的一笔。":
    "The four figures at the top: the entry cost wiped out on the losing side of the markets that settled in the selected window (against the previous span), how many markets settled, how many holders, and the largest single loss.",
  "「结算清零走势」：一小时或一天一根的红柱，是那一段结算的市场清零的建仓成本。":
    "“Wipe-outs over time”: red bars, one per hour or per day, showing the entry cost wiped out in the markets that settled in that span.",
  "「按品类」和「单笔最大的清零」：各品类清零了多少、占全站多少（上面一根分段条，前 4 个品类各一段颜色）；全站一个钱包在一个市场里清零最多的前 20 笔，每行一根横条。":
    "“By category” and “Largest single wipe-out”: how much each category lost and its share of the site (a segmented bar on top gives the top 4 categories a colour each); the 20 largest amounts one wallet lost in one market across the site, each with a bar.",
  "市场表：这个时间窗里每个结算了的市场一行，输赢各是哪个结果、清零成本、人数和份额、清零最多的钱包。":
    "The market table: one row per market that settled in the window, with the losing and winning outcomes, the cost wiped out, holders and shares, and the largest loser.",
  "用顶栏下面筛选条里的「时间窗」选看多久：1 小时、4 小时、24 小时、7 天，按结算时刻算。":
    "Use “Window” on the filter bar under the top bar to pick the span: 1 hour, 4 hours, 24 hours or 7 days, by settlement time.",
  "在走势图上面选看多久；鼠标放在图上逐段看清零了多少、几个市场。":
    "Above the chart, pick the span; hover the chart to step through how much was wiped out and in how many markets.",
  "点表头换排序，默认按清零成本；点市场名打开市场卡，点钱包打开钱包档案。":
    "Click a header to change the sort (by default the cost wiped out); click a market name to open its market card, or a wallet to open its profile.",
  "名单是 Polymarket 给的输的一侧前 100 名持有人：名单满了的市场，人数、份额、成本都是下限，写成「≥」。":
    "The list is Polymarket's top 100 holders of the losing side: in a market whose list is full, holders, shares and cost are lower bounds, written with “≥”.",
  "成本是建仓成本，不含手续费；查不到成本的人（转账、拆分、负风险转换得来的份额）算人数，不算成本。":
    "Cost is entry cost, excluding fees; holders with no known cost (shares from transfers, splits or negative-risk conversions) count as holders but add no cost.",
  "只有拿到结算的人：结算前卖掉、止损的不在里面；标着「两边都有」的钱包在赢的一侧也有仓位，那一笔不等于它的盈亏。":
    "Only people who held to settlement: anyone who sold or cut losses before it is not here; a wallet marked “Both sides” also held the winning side, so that figure is not its profit or loss.",
  "结算后要过 10 分钟到几个小时才记进来，最近几个小时的数还会长。排序、搜索词和筛选都写在网址里。":
    "A market is recorded 10 minutes to a few hours after it settles, so the latest few hours keep growing. The sort, the search and the filters are written into the URL.",
  // -------- 跨平台价差(/compare,2026-11-12)。页面上的字在 compare 分片。
  "同一件事在 Polymarket 和 Kalshi 上各是什么价、差多少；每一行都链回 Kalshi。":
    "What the same question trades at on Polymarket and on Kalshi, and how far apart the two are; every row links back to Kalshi.",
  "最上面四格：配上的事件和结果对、价差中位数、差 5¢ 以内的、差超过 10¢ 的。":
    "The four figures at the top: matched events and outcome pairs, the median gap, pairs within 5¢ and pairs more than 10¢ apart.",
  "两张图：价差最大的 15 对（每行两个点连一条线）和价差分布（按 Kalshi − Polymarket 每 1¢ 一格数有几对），都跟着表的筛选走。":
    "Two charts: the 15 widest gaps (two dots joined by a line on each row) and the gap distribution (pairs counted in 1¢ bins of Kalshi − Polymarket), both following the table's filters.",
  "价差表：一行一对结果，两边的中间价、Kalshi 减 Polymarket 的价差、两边的 24 小时成交、截止时间。":
    "The gap table: one row per outcome pair, with both midpoints, the gap (Kalshi minus Polymarket), 24-hour volume on both sides and the end time.",
  "在表的标题条上选价差至少多少，或者打开「只看两边都有挂单」，只看两边都有买一卖一的。":
    "On the table's title bar, pick the smallest gap to list, or turn on “Both books quoted” to see only pairs with a bid and an ask on both sides.",
  "用顶栏下面筛选条里的「品类」和「只看自选」缩小范围；点表头换排序，默认按 Polymarket 事件的 24 小时成交。":
    "Use Category and “Watchlist only” on the filter bar under the top bar to narrow it down; click a header to change the sort, by default the Polymarket event's 24-hour volume.",
  "点事件名打开事件页，点结果名打开市场卡，点「Kalshi：」那一行打开 Kalshi 上的页面，都在新标签页。":
    "Click an event name to open the event page, an outcome name to open the market card, or the “Kalshi:” line to open the page on Kalshi, each in a new tab.",
  "两边是按名字自动配的：差超过 10¢ 的多半是两边问的不完全是一件事（截止时间、结算口径），标着「先核对规则」，先去两边看规则。":
    "The two sides are matched automatically by name: a gap over 10¢ usually means the two are not asking quite the same question (end time, resolution source), so it is marked “Check rules”; read both rule pages first.",
  "写着「参考价」的一边没有挂单，用的是展示价或最新成交，不是能成交的价。":
    "A side marked “Indicative” has no resting orders and uses the displayed price or the last trade, which is not a price you can trade at.",
  "Kalshi 的报价本站每 10 分钟读一次，只用 30 分钟以内的；这张表不能导出 CSV，Kalshi 的数据也不进数据接口。":
    "This site reads Kalshi quotes every 10 minutes and uses only those from the last 30 minutes; this table has no CSV export, and Kalshi data is not in the data API.",
  "价差档、排序和筛选都写在网址里，复制地址栏发给别人，打开是同一个视图。":
    "The gap band, the sort and the filters are written into the URL: copy the address bar and send it, and it opens the same view.",
  "同一件事在 Kalshi 上是什么价？两边差多少？":
    "What does the same question trade at on Kalshi, and how far apart are the two?",

  // 未平仓量页的四象限(图表化 V12,2026-11-13)
  "「价格变化 × 未平仓量变化」：表里这一段成交最大的市场画成气泡，横轴价格变化、纵轴未平仓量变化、面积是成交，四个角是新钱推涨、新钱推跌、撤钱推涨、撤钱推跌，颜色是表里的读法。":
    "“Price change × open-interest change”: the markets in the table with the most volume in the window as bubbles, price change across, open-interest change up and volume as area. The four corners are money in with the price up or down and money out with the price up or down; the colour is the table's reading.",
  "在四象限上看一个市场：鼠标放在泡泡上看读数，点泡泡在新标签页打开市场卡；它跟着时间窗、品类、只看自选和搜索词走。":
    "To read one market on the quadrant chart, hover over its bubble; click it to open the market card in a new tab. The chart follows the window, category, watchlist-only and search.",

  // 全站未平仓量按品类(图表化 V17,2026-11-13)
  "「全站未平仓量 · 按品类」：行情快照里的事件按品类堆起来的未平仓量，前 4 个品类各一层、其余灰色，可以切成占比看分布怎么变。":
    "“Site-wide open interest by category”: the open interest of the events in the market snapshot, stacked by category, with a layer for each of the top 4 and grey for the rest; switch to share to see how the split changes.",

  // 图表化 V28
  "命中率条把上面的汇总按告警类型拆开：三档各一根条，须线是 95% 区间，虚线是 50%。":
    "Hit-rate bars split the summary above by alert type: one bar per horizon, whiskers are 95% intervals, the dashed line is 50%.",
  "总表下面的战绩曲线：每档一条线，是已结算信号按每条 $100 算的累计纸面盈亏；点左边一档，下面换成它每个月的命中率和市场预期。":
    "The record curve below the summary: one line per tier, the cumulative paper P&L of settled signals at $100 each; click a tier on the left and the bars below show its monthly hit rate against the market expectation.",
  "表上面的校准曲线把同一份读数画成图：点落在虚线上说明那个价位定价准，在虚线上方是被低估、下方是被高估；须线越长样本越少，描琥珀圈的是显著偏离的带。":
    "The calibration curve above the table draws the same readings: a dot on the dashed line means that price level is priced right, above it is underpriced and below it overpriced; longer whiskers mean fewer samples, and an amber ring marks a band with a significant gap.",
  "持仓透视的成本分布上面，两根对比条比两边前 100 名的市值和份额，旁边的集中度线读的是前几名占这一边名单份额的多少；悬停、点按或用方向键看某个名次。":
    "Above the cost distribution in the holders view, two split bars compare the two sides' top-100 value and shares, and the concentration lines beside them read how much of each side's listed shares the top holders hold; hover, tap or use the arrow keys to read a rank.",
  "仓位地图下面的「聪明钱敞口 · 按品类」把每天的持仓存档按品类画成堆叠面积，看聪明钱扎堆的仓在品类之间怎么挪。":
    "Below the position map, “Smart-money exposure by category” draws the daily holdings archive as a stacked area by category, showing how crowded smart-money positions move between categories.",
  "敞口图右上角切「金额」或「占比」；悬停、点按或用方向键看某一天每个品类多少。":
    "Switch the exposure chart between “Amount” and “Share” at its top right; hover, tap or use the arrow keys to read each category on a day.",
  "分歧标签里每行一根分歧条：中间的刻度是 50%，蓝的一段是第一个结果、橙的是第二个，分界离刻度越远，聪明钱越偏向一边。":
    "On the Disagreement tab each row has a divergence bar: the tick in the middle is 50%, blue is the first outcome and orange the second, and the further the split sits from the tick, the more smart money leans one way.",
  "往下翻到过档时间轴，看近 7 天引擎记下的每一条过档；悬停或点按一个泡泡看市场、留存成本和钱包，点它打开市场卡。":
    "Scroll down to the tier timeline to see every crossing the engine recorded in the last 7 days; hover or tap a bubble for the market, retained cost and wallet, and click it to open the market card.",
  "看指标条下面的「每天的组合单买入」：上面一格是每天几笔，下面一格是每天多少钱，悬停看某一天。":
    "Look at “Combo buys per day” under the stat strip: fills per day on top, money per day below; hover to read a day.",
  "盈亏拆解画成一张瀑布图，一项项加上去看全口径盈亏怎么来的；当前持仓上面有一张方块图，块越大市值越大，绿赚红亏；专攻类别是一根分段条。":
    "The P/L breakdown is drawn as a waterfall, adding item by item to show where the all-in P/L comes from; above current positions is a treemap, bigger tiles for bigger positions, green gains and red losses; focus categories are one segmented bar.",

  // 拆单聚合 P16「按订单」视图
  "想把拆成好几笔的大单看成一张，在鲸鱼动作流里切到「按订单」：一行一张合单，金额是合计；点「N 笔」看每一笔。":
    "To see a large trade split into several fills as one, switch the whale feed to “By order”: one row per order, the amount is the total; click “N fills” to see each fill.",
  "按订单时金额前带「≥」的一行，是本站在页面上现切的合单，只看得到过告警门槛（默认 $10,000）的成交，合计是下限。「按订单」的选择记在网址里和这台设备上，大单流也跟着用。":
    "By order, a row whose amount starts with “≥” is an order this site grouped on the fly from fills that passed the alert threshold ($10,000 by default), so its total is a lower bound. The “By order” choice is kept in the URL and on this device, and Large trades uses it too.",
  "想把同一个钱包拆成好几笔的大单看成一张，在「视图」里选「按订单」：一行一张合单，金额是合计、价格是均价，多出「笔数」和「时长」两列；点「N 笔」展开每一笔。":
    "To see one wallet's large trade split into several fills as one, pick “By order” under “View”: one row per order, the amount is the total and the price the average, with extra “Fills” and “Duration” columns; click “N fills” to expand each fill.",
  "按订单时合计只算 $10,000 以上的成交（最低金额选得更低时跟着降），表头写着；最低金额比的是合计，所以几笔各不到 $50k、加起来超过的合单也在「$50k」里。":
    "By order, totals only count fills of $10,000 or more (lower when you pick a lower minimum), as the header says; the minimum is compared with the total, so an order of several fills each under $50k that add up to more is in “$50k”.",
  // 拆单聚合 P17 市场卡的标记按合单画
  "复盘顶上的「标记画法」默认是「按订单」：大单和聪明钱一张合单一个点，合计越多点越大，悬停看笔数、均价和时长；切到「按成交」变回每笔一个点，这台设备会记住。":
    "“Marks” at the top of Replay defaults to “By order”: large trades and smart money get one dot per order, bigger for a larger total, and hovering shows the fill count, average price and duration; switch to “By fill” for one dot per fill again, and this device remembers it.",
  "按订单画时，金额前带「≥」的点是本站在告警上现切的合单，只看得到过告警门槛的成交，合计是下限。":
    "Drawn by order, a dot whose amount starts with “≥” is an order this site grouped on the fly from its alerts, which only see fills that passed the alert threshold, so its total is a lower bound.",
  "「出手记录」右上角可以切到「按建仓」：同一结果上跨小时、跨天的买入合单串成一次建仓（相邻两张间隔不超过 48 小时、从首笔起不超过 14 天，中间卖出过半就断开），一行写累计金额、均价、次数、首末时间和「还在加」，点「N 次」看包含的每一张合单。":
    "In “Entries” you can switch to “By position build” at the top right: buy orders on one outcome across hours and days are chained into one position build (consecutive orders at most 48 hours apart and within 14 days of the first fill; selling more than half breaks it), and each row shows the total, average price, number of orders, first and last time and “Still adding”; click “N×” to see each order in it.",
  "按建仓只是换个分组看同一批合单：金额前带「≥」的建仓里有现切的合单，是下限；建仓不进推送，也不进战绩。":
    "By position build only regroups the same orders: a build whose amount starts with “≥” includes orders grouped on the spot and is a lower bound; builds do not go into pushes or the track record.",
  // 拆单聚合 P21 三层战绩（钱包档案、信号战绩）
  "「本工具历史命中」顶上是三层战绩：近 30 天本站对这个钱包的大额和聪明钱提醒，按逐笔、合单、市场三种样本单位各打一次分，写出样本、命中、市场同价位预期、超额和判词。逐笔那一行就是推送里的数。":
    "At the top of “This tool's past hits” is the three-layer record: this site's large-trade and smart-money alerts on the wallet over the last 30 days, scored once for each of three sample units (per fill, per order, per market), with samples, hits, what the market expected at the same prices, excess and verdict. The per-fill row is the number in pushes.",
  "三层战绩里逐笔和合单两层差得多，多半是这个钱包常把一次出手拆成好几笔：逐笔里算几次，合单里只算一次。合单、市场两层并排看，默认不进推送（主口径切到合单以后，推送里的战绩行改用合单层），也不改评分；它和出手记录的合单命中率也不是一个数。":
    "When the per-fill and per-order layers differ a lot, the wallet usually splits one entry into several fills: it counts several times per fill and once per order. The order and market layers are side by side, do not go into pushes by default (once the main basis is switched to orders, the push record line uses the order layer) and do not change the score; they are not the same number as the order hit rate under Entries either.",
  "策略卡下面的「大额提醒战绩 · 三层并排」：本站近 30 天的大额和聪明钱提醒，按逐笔、合单、市场三种样本单位各打一次分。它是提醒的战绩，不是上面那些策略信号的。":
    "“Large alert record · three layers side by side” below the strategy cards: this site's large-trade and smart-money alerts over the last 30 days, scored once for each of three sample units (per fill, per order, per market). It is the record of the alerts, not of the strategy signals above.",
  "三层并排里逐笔那一行就是推送里用的数，合单、市场两层只在这里看；拆成几笔的出手在逐笔里算几次，在合单里只算一次。":
    "In the three layers side by side, the per-fill row is the number pushes use, and the order and market layers are shown here only; an entry split into several fills counts several times per fill and once per order.",
  "「看到消息时跟单」的第一张表是逐笔提醒：近 30 天的大额和聪明钱买入提醒，按提醒发出时的卖一价买入和按鲸鱼的成交价买入，各算一遍命中率和回报，差就是跟单成本。":
    "The first table under “Following when the message arrives” covers per-fill alerts: large and smart-money buy alerts of the last 30 days, scored for hit rate and return both at the best ask when the alert went out and at the whale's fill price; the difference is the cost of following.",
  "三层并排下面的「看到消息时跟单」：合单推送每条首发读到的卖一价加上结算结果，算读者看到消息时按卖一价买入的命中率和回报，并排给出按鲸鱼均价的读数、两者之差、按回报保留率分的四组和读数覆盖率。":
    "Below the three layers, “Following when the message arrives”: the best ask each opening of an order push read, plus the settlement, gives the hit rate and return of a reader buying at the best ask on seeing the message, side by side with the readings at the whale's average price, the difference, four groups by return retention and read coverage.",
  "看到消息时跟单不算手续费和滑点：卖一价只是盘口第一档，跟大额要吃到更贵的档。合单推送打开之前这一块只写「合单推送打开之后才有读数」。":
    "Following when the message arrives leaves out fees and slippage: the best ask is only the top of the book, and following with size eats into dearer levels. Until order pushes are switched on the panel only says “Readings start once order pushes are switched on.”",
  // 大单资金流按单笔、按合单(拆单聚合 S24,P22)
  "指标条上面切「按单笔」或「按合单」：按合单时前两格和走势图的大单那一层换成按合单的读数，聪明钱、新钱包、品类表和市场表不变。":
    "Switch “By fill” or “By order” above the figures strip: by order, the first two cards and the chart's large-trade layer use by-order figures; smart money, fresh wallets, the category table and the market table stay the same.",
  "按单笔还是按合单也写在网址里（basis=order），还记在这台设备上；鲸鱼排行页的大单金额分档跟着同一个选择。":
    "By fill or by order is kept in the URL too (basis=order) and remembered on this device; large trades by size on the whale rankings page follows the same choice.",
  "大单金额分档右上角切「按单笔」或「按合单」：按合单时同一钱包、同一结果、同一方向挨着的几笔并成一张，按合计分档、数张数；表下面写着合单的口径。":
    "Switch “By fill” or “By order” at the top right of large trades by size: by order, back-to-back fills from the same wallet on the same outcome and side become one order, sorted and counted by its total; the order basis is written under the table.",
  "按合单时一张合单整张记在第一笔所在的小时；按合单分是本站换上这一版前后才有的，更早的小时不在表里，页面写着从哪个小时起。":
    "By order, a whole order counts in the hour of its first fill. Splitting by order only starts around when this site shipped this version; earlier hours are not in the table, and the page says from which hour.",
  // 合单的对手盘（拆单聚合 S28，P26）
  "按订单时点开一张多笔的合单，下面还有对手盘：同一笔交易里被它吃掉的挂单方是哪些钱包、各占多少，前三个单列，聪明钱和做市商有标记。":
    "By order, opening a multi-fill order also shows its counterparties: which wallets' resting orders it filled against in the same transactions and how much each took, the top three listed on their own, with smart-money and market-maker tags.",
  "「出手记录」里合单引擎记的行可以点「对手盘」，看首发那一张是从谁手里成交的：前三个对手的金额和占比，其余合成一行，聪明钱和做市商有标记。读一次以后就存下，再点不再去读；合单还在成交、太早翻不到的会写原因。":
    "Rows of 「出手记录」 recorded by the order engine have a 「对手盘」 button showing who the opening order filled against: the top three counterparties with amounts and shares, the rest in one line, with smart-money and market-maker tags. It is read once and stored, so clicking again does not read it again; an order still filling or too old to page back to says why.",
  // 合单的相对大小（拆单聚合 S29，P27）
  "按订单时每张合单下面有一行「钱包 3.2× · 市场 0.4%」：前一个是这张合单比这个钱包平时的合单大几倍，后一个是占这个市场一天成交的多少。加粗的是 10 倍以上；写「—」的，鼠标停上去看原因。":
    "By order, each order has a line like 「钱包 3.2× · 市场 0.4%」: how many times larger it is than the wallet's usual order, and its share of the market's daily volume. Bold means ten times or more; hover a 「—」 to see why it is missing.",
  "按订单时看「相对大小」一列：上面是这张合单比这个钱包平时的合单大几倍（加粗的是 10 倍以上），下面是占这个市场一天成交的多少。写「—」的，鼠标停上去看原因。":
    "By order, read the 「相对大小」 column: on top, how many times larger the order is than the wallet's usual order (bold at ten times or more); below, its share of the market's daily volume. Hover a 「—」 to see why it is missing.",
  "「出手记录」的「相对大小」一列：这条跟进合计比这个钱包平时的一张合单大几倍（加粗的是 10 倍以上），下面是占这个市场一天成交的多少；写「—」的，鼠标停上去看原因。":
    "The 「相对大小」 column of 「出手记录」 shows how many times larger the chain's total is than the wallet's usual order (bold at ten times or more), and below it the share of the market's daily volume; hover a 「—」 to see why it is missing.",
  "同一钱包在同一事件里几乎同时买了几个盘口时，这几张合单排在一起，后面的缩进、左边一条灰线。":
    "When a wallet buys several markets of one event at almost the same moment, those orders sit together, the later ones indented behind a grey line.",
  "按订单时，同一钱包在同一事件里几乎同时买的几个盘口排在一起，后面的缩进、写「↳ 同事件」。":
    "By order, the markets one wallet bought in one event at almost the same moment sit together, the later ones indented with 「↳ 同事件」.",
  "「出手记录」里每条链的执行方式标签说的是它怎么成交的：一口吃完、均匀拆单、挂单为主或混合，点旁边的问号看判法；上面一行是这个钱包平时各种方式的占比。":
    "In 「出手记录」, each chain's execution-style tag says how it filled: one sweep, even slices, mostly maker or mixed; tap the question mark for the rules. The line above gives how often this wallet trades each way.",
  "按订单点开一张合单，上面一行写它的执行方式：一口吃完、均匀拆单还是混合。":
    "By order, opening an order shows its execution style on top: one sweep, even slices or mixed.",
  "被动建仓：聪明钱池里的钱包，两次持仓快照之间某个市场成本涨了 $1 万以上、成交流里却看不到一半的吃单，钱包页多一块「被动建仓」，一次一行，多半是靠挂单建的仓。按持仓快照，最多晚 3 小时。":
    "Passive builds: when a smart-money pool wallet's cost in a market rises by $10k or more between two holdings snapshots while the trade stream shows less than half of it as taker fills, the dossier adds a 「被动建仓」 block, one line per time; the position was most likely built with resting orders. From holdings snapshots, up to 3 hours late.",
  // -------- 持仓奖励(/yield,下一轮脑暴 W5,2026-12-11)。
  "「持仓奖励」：开了持仓奖励的市场，拿着仓位按年化领的奖励，和一来一回的买卖成本要拿几天奖励才抵掉。":
    "“Holding rewards”: markets with holding rewards, what a position earns a year, and how many days of rewards a round trip's buy-sell cost takes to earn back.",
  // 周报(W15,/weekly)
  周报: "Weekly reports",
  "本站纸面策略每一周的成绩单：每周一冻结上一周，一周一个固定地址，可以分享。":
    "The weekly scorecard of this site's paper strategies: each Monday the past week is frozen at an address of its own that you can share.",
  "每一周一页：结算笔数、胜率和纸面盈亏，按策略分开的一张表，和这一周盈亏最大的 10 笔。":
    "One page per week: settlements, win rate and paper P&L, a table per strategy, and the week's 10 biggest trades.",
  "Telegram 频道和 X 上的周一周报说的是同一份数，链接指到这一页。":
    "The Monday reports on the Telegram channel and on X carry the same numbers and link to this page.",
  "打开 /weekly 看所有冻结过的周，点一周进去；页底可以翻到上一周、下一周。":
    "Open /weekly to see every frozen week and click one; the bottom of the page moves to the week before or after.",
  "想分享就直接发这一页的地址，聊天软件和 X 上会带出这一周的成绩单图。":
    "To share, send the page's address; chat apps and X show the week's scorecard image with it.",
  "一周按 UTC 算，周一 01:00 冻结，之后不再改。纸面模拟，不是投资建议。":
    "Weeks are in UTC and frozen on Monday at 01:00, never changed afterwards. Paper simulation, not financial advice.",
  // 钱包对比(W16,/wallet/compare)
  "点「对比」打开 /wallet/compare，把这个钱包带过去，再补一两个地址：三个钱包以内并排看现在的持仓哪里重叠（同边、反向还是对冲）、近 30 天三层战绩，和近 90 天在都买过的市场里谁先大额买进、领先多久。":
    "Press Compare to open /wallet/compare with this wallet and add one or two more addresses: up to three wallets side by side, showing where their current positions overlap (same side, opposite or hedged), their 30-day record at three levels, and, in markets they all bought, who bought big first over 90 days and by how long.",
  "现价下面一排「下单前看一眼」：聪明钱两边、鲸鱼 24 小时净买入、前十大持有人占未平仓量、每边持仓在水下的占比、上下 2¢ 的盘口深度和到期年化，有 Kalshi 配对的再加一格价差；持有人和盘口点「读持有人和盘口」才读。":
    "Under the prices, a “Before you trade” row: smart money by side, whale net buying over 24 h, the top-10 holders' share of open interest, the share of each side's holders underwater, book depth within 2¢ and the yield to end, plus a gap cell for markets paired with Kalshi; holders and the book are read only when you tap “Read holders and book”.",
  "「下单前看一眼」只是读数，不是信号；鼠标停在一格上看口径。到期年化只在领先一边到 90¢ 的市场上算，是拿到结算的收益折成的单利，不是保证收益。":
    "“Before you trade” is readings, not a signal; hover a cell for how it is measured. Yield to end is only computed when the leading side is at 90¢ or more; it is the return to resolution as simple interest, not a guaranteed return.",

  // -------- 机会榜(/opportunities,2026-12-17,Y23)。页面上的字在 opportunities 分片。
  "今天看什么：四个预设各一张表，点市场名去市场卡细看。":
    "What to look at today: four presets, one table each; click a market to look closer on its card.",
  "四个预设：聪明钱在买、价格还没走远；聪明钱和池外持有人方向相反；临近结算的高年化；可跟的提醒最多。":
    "Four presets: smart money buying and the price hasn't run; smart money vs holders outside the pool; high yield near resolution; most followable alerts.",
  "每个预设一张表，第一列是市场，后面是这个预设用到的读数和口径提示。":
    "One table per preset: the market first, then the readings the preset uses, each with a hint on how it is measured.",
  "在页面上方点一个预设，按钮上的数是筛完以后有几行。同一场比赛、同一个事件只列一行。":
    "Click a preset at the top; the number on each button is how many rows are left after filtering. One game or event gets one row.",
  "用筛选条上的「品类」「最小金额」「只看自选」缩小范围；最小金额只管前两张表。":
    "Narrow it down with Category, Minimum amount and Watchlist only on the filter bar; the minimum amount applies to the first two tables only.",
  "点市场名在新标签页打开市场卡。":
    "Click a market to open its market card in a new tab.",
  "「池外持有人」不是散户：是前 100 名持有人里不在聪明钱池子里的钱包，是下限。":
    "“Holders outside the pool” are not retail: they are top-100 holders not in the smart-money pool, and the figure is a lower bound.",
  "「—」是没有读数，不是 0。预设写在网址里，复制地址栏发给别人打开是同一张表。":
    "“—” means no reading, not 0. The preset is kept in the URL, so a copied link opens the same table.",
  "今天看什么：四个预设各一张表，看聪明钱在买什么、押反了什么，哪些快结算的还值得买。":
    "What to look at today: four presets, one table each: what smart money is buying, where it disagrees, and what still pays near resolution.",
  // -------- 每日指数(/indices,2026-12-17,Y27)。页面上的字在 indices 分片。
  "每天定稿一次、定稿后不再改写的四个读数，可以引用、嵌入、下载和用接口取数。":
    "Four readings frozen once a day and never rewritten, to cite, embed, download or pull from the API.",
  "想引用一个每天定稿、口径不变的数：聪明钱在买还是在卖，鲸鱼净流入多少？":
    "Want to cite a number frozen daily with a fixed method: are smart money buying or selling, how much did whales put in?",
  "总览：每个指数一张卡，最近一天的值、和前一天比、近 30 天的小走势。":
    "Overview: a card per index with the latest day's value, the change from the day before and a 30-day sparkline.",
  "详情页：走势图、这一天的分项、口径和版本、CSV 下载、接口示例、嵌入代码和引用格式。":
    "Index page: the chart, that day's breakdown, method and version, CSV download, an API example, embed code and a citation line.",
  "点一个指数的名字进详情页；聪明钱买入占比可以在「范围」里换品类。":
    "Click an index's name for its page; smart-money buy share can switch category under Scope.",
  "在走势图上面选近 30 天、近 90 天或全部，鼠标放在图上逐天看。":
    "Above the chart pick the last 30 days, the last 90 days or all, and hover over it to read each day.",
  "要自己算就点「下载 CSV」，要嵌到别的网站就展开「把这张图嵌到别的网站」复制代码。":
    "To work it out yourself, click Download CSV; to put it on another site, open Embed this chart on another site and copy the code.",
  "每天第二天固定时刻定稿一次，之后不再改；没有值的天是缺，不是 0。":
    "Each day is frozen once at a fixed time the next day and never changed; a day with no value is missing, not zero.",
  "结算清零额只数得到前 100 名持有人，是下限。数据按 CC BY 4.0 公开，引用请署名并附链接。":
    "Settlement wipe-out cost counts only the top 100 holders, so it is a lower bound. The data is public under CC BY 4.0: credit it with a link when you cite it.",
  // -------- 永续总表(/perps,2026-12-17,Y6)。页面上的字在 perps 分片。
  "Polymarket 永续合约的全部品种：价格、涨跌、未平仓、资金费率和大户多空，点进去看单个品种的曲线和大户仓位。":
    "Every Polymarket perpetual: price, change, open interest, funding and whales long vs short; click through for an instrument's history and largest positions.",
  "总表：顶上四个数（24 小时成交、未平仓合计、一天手续费、本周盈亏榜账户数），下面一个品种一行；还没开盘的品种单列在表上方「即将开盘」，带倒计时。":
    "The table: four numbers on top (24h volume, total open interest, one day's fees, accounts on the weekly P/L board), then one instrument per row; instruments not open yet sit above the table under “Opening soon”, with a countdown.",
  "品种页：标记价、未平仓、资金费率三格历史曲线，清算地图（估算清算价的分布和离清算价最近的大仓位），和最近一轮名义价值最大的 20 个大户仓位。":
    "Instrument page: mark price, open interest and funding history in three panes, a liquidation map (where estimated liquidation prices cluster and the largest positions close to theirs), and the 20 largest positions by notional in the latest round.",
  "品种页的「盘口深度（近 7 天）」：离中间价 ±5 / 20 / 100 bp 以内的买卖挂单额和价差，每小时一段，打开时现读上游（每个品种 30 分钟读一次）。":
    "An instrument page's “Order-book depth (last 7 days)”: resting bids and asks within ±5 / 20 / 100 bp of the mid and the spread, one bar per hour, read from upstream when the page opens (once every 30 minutes per instrument).",
  "盘口深度是挂单不是成交，挂单随时可以撤。全站这一分钟读满了会写「稍后再试」，过一会儿点「重试」。":
    "Order-book depth is resting orders, not trades, and orders can be pulled at any time. When the site's reads for this minute are used up the panel says to try again later; tap “Retry” after a moment.",
  "用表上面的品类页签只看加密、美股、Pre-IPO、商品或指数；点表头换排序。":
    "Use the category tabs above the table to see only crypto, US equities, Pre-IPO, commodities or index; click a header to change the sort.",
  "点品种名进品种页，在曲线上面选近 7 天、近 30 天或全部，鼠标放在图上逐小时看。":
    "Click an instrument for its page, pick 7 days, 30 days or all above the chart, and hover to read each hour.",
  "资金费率正的是多头付给空头；年化是每期费率乘一年的期数，不算复利，带 * 的是按每小时一期算的。":
    "A positive funding rate means longs pay shorts; annualized is the rate per period times periods per year, not compounded, and * means hourly was assumed.",
  "「—」是没有读数，不是 0：本站开始记录不满 24 小时的品种没有 24 小时涨跌。这一页的数只在页面上，不进数据接口和 CSV（永续数据里只有爆仓进了数据接口）。":
    "“—” means no reading, not 0: an instrument recorded for less than 24 hours has no 24h change. These figures stay on the page, not in the data API or CSV (of the perpetuals data, only liquidations are in the data API).",
  "Polymarket 的永续合约现在什么价？资金费率多少，大户偏多还是偏空？":
    "What are Polymarket's perpetuals trading at? What is funding, and are the whales long or short?",
  // -------- 资金费率看板(/perps/funding,2026-12-17,Y7)。页面上的字在 perps 分片。
  "哪些永续品种的资金费率最极端，以及最近 7 天每小时怎么变的；可以设费率提醒。":
    "Which perpetuals have the most extreme funding rates and how they moved hour by hour over the last 7 days; you can set a funding alert.",
  "正负两张排行、品种 × 小时的 7 天热力格、选中品种的费率曲线。":
    "Positive and negative rankings, a 7-day instrument × hour heat grid, and the picked instrument's funding curve.",
  "个人页「监控规则」里的资金费率提醒：费率绝对值过了门槛就通知你。":
    "The funding-rate alert under Monitoring on your account page: you are notified when the absolute rate passes your threshold.",
  "看排行找出现在最极端的品种；看热力格找这几天一直偏一边的品种。":
    "Use the rankings to find the most extreme instruments right now, and the grid to find ones that stayed on one side for days.",
  "点热力格左边的品种名，下面换成它的曲线；右上角可以切近 48 小时。":
    "Click an instrument name on the left of the grid to show its curve below; switch to the last 48 hours at the top right.",
  "斜线格是本站那一小时没读到，不是 0。颜色到页上写的刻度就最深，再极端也一样深。":
    "A hatched cell is an hour this site did not read, not zero. Colour is deepest at the scale shown on the page, however extreme a rate gets.",
  "提醒的门槛按每小时比，正负都算；同一品种 6 小时内只通知一次。":
    "The alert threshold is compared per hour, either sign; at most one alert per instrument every 6 hours.",
  "哪些永续品种的资金费率最极端？这几天一直是多头在付钱吗？":
    "Which perpetuals have the most extreme funding? Have longs been paying for days?",
  // -------- 永续大户仓位(/perps/whales,2026-12-17,Y8)。页面上的字在 perps 分片。
  "全站永续合约最大的仓位：谁、在哪个品种、多还是空、多少杠杆、浮盈多少，和最近 24 小时的开平仓。":
    "The largest perpetual positions on Polymarket: who, on which instrument, long or short, at what leverage and with what P&L, plus the last 24 hours of opens and closes.",
  "仓位表：最近一轮各品种的大户仓位，按名义价值排，可按品种、方向、杠杆筛。":
    "Positions table: the latest round of largest positions on every instrument, by notional, filterable by instrument, side and leverage.",
  "开平仓：相邻两轮比出来的开仓、加仓、减仓、平仓、反手，最近 24 小时。":
    "Opens and closes: opens, adds, trims, closes and flips from comparing consecutive rounds, over the last 24 hours.",
  "先用表上面的筛选缩到一个品种或一个方向，看谁的仓位最大、杠杆多高。":
    "Narrow the table to one instrument or one side with the filters above it, and see whose positions are largest and how levered.",
  "再看下面的开平仓，找最近 24 小时谁在加仓、谁在平仓或反手。":
    "Then read the opens and closes below for who added, closed or flipped in the last 24 hours.",
  "某个品种一轮没读全，那一轮就不出它的事件；仓位多于 1,000 的品种只认 $50,000 以上、离第 1,000 名够远的开平仓。":
    "An instrument not read in full in a round gets no events that round; for instruments with more than 1,000 positions only opens and closes of $50,000 or more, well clear of the 1,000th, count.",
  "浮盈下面的比例是占名义价值的，不是占保证金的收益率。估算清算价是估算，只包含每个品种的前 1,000 仓，全仓账户的实际清算价取决于账户的全部权益，会和估算不同。":
    "The share under the P&L is of notional, not a return on margin. The estimated liquidation price is an estimate, covers only the top 1,000 positions of each instrument, and for cross-margin accounts the real liquidation price depends on the whole account's equity and will differ from the estimate.",
  "Polymarket 永续上谁的仓位最大？最近谁在开仓、平仓或反手？":
    "Who holds the biggest perpetual positions on Polymarket? Who opened, closed or flipped lately?",
  // -------- 永续大户开平仓流(/perps/flow,2026-12-17,Y8 T30)。页面上的字在 perps 分片。
  "永续合约大户每一次开仓、加仓、减仓、平仓、反手，按时间排，可以按品种、方向、动作、金额、地址筛。":
    "Every open, add, trim, close and flip by large perpetuals accounts, in time order, filterable by instrument, side, move, size and account.",
  "按动作：五种动作各几条、多头空头各多少名义价值。":
    "By move: how many of each of the five moves and how much long and short notional.",
  "开平仓：新的在前，每页 100 条，24 小时或 7 天。":
    "The moves: newest first, 100 a page, over 24 hours or 7 days.",
  "先挑时间窗和最低金额，再缩到一个品种或一种动作。":
    "Pick a window and a minimum size first, then narrow to one instrument or one move.",
  "点地址只看这个地址最近的动作；想收通知就去个人页打开「永续大户动作提醒」。":
    "Click an account for only its recent moves; to get notified, switch on the perps whale-move alert on your account page.",
  "推送默认关：平仓误报核对过关（近 7 天 200 个样本、误报率低于 2%）以后才建议打开。":
    "Alerts start switched off and are only recommended once the check on closes passes (200 samples over 7 days, fewer than 2% false alarms).",
  "事件和「永续大户仓位」页同一份，规则一样。":
    "The events are the same as on the whale positions page, under the same rules.",
  "永续大户刚刚在开仓还是平仓？能不能在他们动手时通知我？":
    "Are big perpetuals accounts opening or closing right now? Can I be told when they move?",
  // -------- 事件复盘(/recap,2026-12-17,Y28)。页面上的字在 recap 分片。
  "大事件结算以后定稿的一页：谁赚了、谁亏了、聪明钱站对了没有、本站当时报过什么。":
    "A page frozen after each big event settles: who won, who lost, whether smart money was right, and what this site flagged at the time.",
  "成交额合计不少于 $500 万的事件，最后一个市场结算满 24 小时后自动生成一页，之后不再改。":
    "An event with at least $5M in total volume gets a page 24 hours after its last market settles; it never changes after that.",
  "列表上面还有「鲸鱼故事」：某一次大额买入从第一笔到最后一笔怎么买的，押对押错都有。":
    "Above the list are whale stories: how one large buy was made, from the first fill to the last, right or wrong.",
  "一页五块：赚得和亏得最多的钱包、聪明钱站对了没有、谁在消息出来前进场、本站当时的提醒和信号、价格走势和关键时点。":
    "Five parts: the biggest winners and losers, whether smart money was right, who got in before the news, this site's alerts and signals at the time, and the price with key moments.",
  "打开 /recap 看所有定稿过的事件，点一个进去。":
    "Open /recap for every frozen event and click one.",
  "想分享就直接发这一页的地址，聊天软件和 X 上会带出复盘图。":
    "To share, just send the page's address; chat apps and X show the recap image.",
  "赚得和亏得最多的名单都是下限：只来自大赢家榜和每个市场前 10 名的清零记录。钱包只显示地址和公开昵称。":
    "The winner and loser lists are lower bounds, drawn only from the big-winner boards and each market's top 10 wiped-out holders. Wallets show only their address and public name.",
  // -------- 永续排行榜和永续钱包页(/perps/leaderboard,2026-12-18,Y10 T32)。页面上的字在 perps 分片。
  "永续上谁赚得最多？某个地址现在拿着什么永续仓位？":
    "Who makes the most on Polymarket perpetuals? What perpetual positions does an address hold right now?",
  "Polymarket 永续的官方排行榜，和任意地址的永续钱包页：当前仓位、权益、开平仓和名次变化。":
    "The official Polymarket perpetuals leaderboard, and a perps wallet page for any address: current positions, equity, opens and closes, and rank over time.",
  "排行榜：日、周、月、全部 × 盈亏、回报率、成交、账户价值，各取前 100 名；「单笔盈利」页签列一次平仓赚得最多的前 100 笔。":
    "Leaderboard: day, week, month, all time × P&L, return, volume, account value, top 100 each; the “Biggest wins” tab lists the 100 single closes that made the most.",
  "永续钱包页：权益和当前仓位、本站记下的近 90 天开平仓、周盈亏榜名次和近 60 天走势。":
    "Perps wallet page: equity and current positions, the opens and closes the site recorded over 90 days, and the weekly P&L rank with its 60-day trend.",
  "选窗口和排序，看谁排在前面；周榜按盈亏排时看「7 天前」一列，找名次升得快的。":
    "Pick a window and sort to see who leads; on the weekly board by P&L, use the “7 days ago” column to spot fast climbers.",
  "点地址进钱包页，看它现在拿着什么、最近开了什么平了什么。":
    "Click an address for its wallet page: what it holds now and what it recently opened and closed.",
  "钱包页的持仓全站每分钟最多读 30 次，用完了等一分钟再点「再试一次」；本站已有的开平仓和名次不受影响。":
    "Wallet positions are read at most 30 times a minute site-wide; when those are used, wait a minute and press “Try again”. The site's recorded opens, closes and ranks still show.",
  "杠杆是上游给的；估算清算价和名义价值是本站算的（清算价是估算）。地址一样不等于是同一个人。":
    "Leverage comes from upstream; the estimated liquidation price and the notional are computed by the site (the liquidation price is an estimate). The same address is not proof of the same person.",
  "事件页和品种页互相链接：标的相同的预测盘事件页上显示「同一标的的永续」，永续品种页上显示「相关的预测盘事件」。":
    'Event and instrument pages link to each other: prediction-market event pages on the same asset show "Perpetuals on the same asset", and perp instrument pages show "Related prediction-market events".',
  "清算地图：这是估算。只包含每个品种的前 1,000 仓。全仓账户的实际清算价取决于账户的全部权益，会和估算不同。":
    "Liquidation map: this is an estimate. It covers only the top 1,000 positions of each instrument. For cross-margin accounts the real liquidation price depends on the whole account's equity and will differ from the estimate.",
  // 阶梯盘（Y12，T35）
  "「阶梯倒挂」表空着是常态：倒挂一出现，做市的很快就会抹平。事件页的「隐含分布」画的是同一份阶梯读数。":
    "An empty “Ladder inversions” table is normal: market makers close an inversion quickly. The “Implied distribution” on an event page draws the same ladder readings.",
  "「阶梯倒挂」：同一个问题问了几个门槛的事件里，盘口价格倒着、扣过手续费还剩钱的那几对。":
    "“Ladder inversions”: in events that ask one question at several levels, the pairs whose book prices are the wrong way round with money left after fees.",
  // -------- 新盘雷达(/new,2026-12-18,Y13 T36)。页面上的字在 newMarkets 分片。
  "Polymarket 新上线的市场：上线后谁先进场、首批大单多大、第一小时价格怎么走。":
    "Markets that just went live on Polymarket: who got in first after launch, how big the first big trades were, and how the price moved in the first hour.",
  "顶上四格：新盘数、有首批大单的、实时推送的状态、个人提醒入口。":
    "Four boxes on top: new markets, those with first big trades, the live feed's status, and the way to your own alert.",
  "新盘表：新的在前，每个新盘的首批大单、新钱包 / 钱包数、第一小时的价格小图、现价和 24 小时成交。":
    "The new-markets table, newest first: each new market's first big trades, new wallets / wallets, a small first-hour price chart, the current price and 24h volume.",
  "先看「只看有大单的」，找上线不久就有人重仓的新盘。":
    'Start with "With big trades only" to find new markets someone bet big on soon after launch.',
  "点市场名进市场卡看完整成交和持有人；想收通知就去个人页打开「新盘首批大单提醒」。":
    "Click a market for its market card with all trades and holders; to get notified, switch on the new-market alert on your account page.",
  "新盘的上线时刻是本站收到推送的时刻；短周期涨跌盘不列。":
    "A new market's launch time is when this site received it from the feed; short up/down markets are not listed.",
  "首批大单只算本站告警门槛以上的成交，新钱包数是下限。":
    "First big trades count only trades above this site's alert floor, and the new-wallet count is a lower bound.",
  "推送默认关，由运营者在管理页打开。":
    "Alerts start switched off; the operator turns them on in the admin page.",
  "刚上线的新市场有谁先进场？第一批大单是谁打的？":
    "Who got into a market that just went live? Who placed the first big trades?",
  // -------- 持仓者发言(/voices,2026-12-18,Y15 T37)。页面上的字在 voices 分片。
  "重仓这个市场的人自己在评论区怎么说？":
    "What do people with big positions in this market say in the comments?",
  "持有人自己怎么说：Polymarket 评论区里聪明钱和大额持有人的发言，和他们手里的仓位放在一起看。":
    "What holders say themselves: comments from smart money and large holders in Polymarket's comment section, shown beside the positions they hold.",
  "顶上四格：发言条数、聪明钱发言、发言的钱包数、评论区读取的状态。":
    "Four boxes on top: comments, smart-money comments, commenting wallets, and the status of the comment reads.",
  "发言流：新的在前，每条带作者、聪明钱标记、作者持仓、时间、正文和市场；市场卡上也有这个市场的几条。":
    "The comment stream, newest first, each with the author, a smart-money tag, the author's position, the time, the text and the market; the market card shows a few for its market too.",
  "先切「只看聪明钱」或「≥ $100K」，看重仓的人怎么说。":
    "Start with “Smart money only” or “≥ $100K” to see what the heavy holders say.",
  "点作者进钱包页核对他的战绩和仓位；想收通知就去个人页打开「持仓者发言提醒」。":
    "Click an author to check their record and positions on the wallet page; for notifications, switch on “Holder comment alerts” on your account page.",
  "这是第三方写的内容，不代表本站观点，只按纯文本显示，链接都去掉了。":
    "This is third-party content, not this site's views, shown as plain text with every link removed.",
  "持仓是本站读到时折的美元，作者之后可能已经加仓或卖出。":
    "Positions are dollar values when this site read them; the author may have added or sold since.",
  // -------- 流动性奖励(/rewards,2026-12-18,Z4)。页面上的字在 rewards 分片。
  "想挂单赚流动性奖励：哪些市场奖励多、竞争少？":
    "Want to earn liquidity rewards by resting orders: which markets pay a lot with little competition?",
  "Polymarket 给在中间价附近挂单的人发的奖励：哪些市场奖励多、竞争少，挂 $1,000 每天大概分到多少。":
    "The rewards Polymarket pays for resting orders near the midpoint: which markets pay a lot with little competition, and roughly what $1,000 would earn a day.",
  "顶上四格：有奖励的市场和全站每天合计、筛出来的市场和合计、官方竞争度为 0 的、收益估算显示没有。":
    "Four tiles at the top: markets with rewards and the site-wide daily total, the filtered markets and their total, those with competitiveness 0, and whether the earnings estimate is shown.",
  "奖励表：一行一个市场，每日奖励、最大价差、最小份数、官方竞争度、估算日收益和年化（门槛开着才有）、当前价差、现价、24 小时成交、截止。":
    "Rewards table: one row per market with the daily reward, max spread, min size, competitiveness, estimated daily earnings and APR (only while the check passes), spread, price, 24h volume and end date.",
  "先在「每日奖励至少」选一档，再按官方竞争度从低到高排，找奖励多、挂单少的市场。":
    "Pick a level under “Daily reward at least”, then sort by competitiveness from low to high to find markets that pay well with few orders.",
  "点市场名进市场卡：「流动性奖励」一块写着计分条件和估算，盘口深度在同一张卡的下面。":
    "Click a market name for its market card: the “Liquidity rewards” block shows the scoring rules and the estimate, and the order book depth is further down the same card.",
  "估算只按这一刻的盘口，别人进来就会摊薄；挂单会被成交，价格变动的亏损可能比奖励大得多。":
    "The estimate uses only the current order book and shrinks as others join; resting orders get filled, and price moves can cost far more than the rewards.",
  "估算只算每日奖励前 200 的市场；盘口算出的竞争度和官方的对不上（排名相关不到 0.6）时，估算两列整列不显示。":
    "Estimates cover only the 200 largest daily rewards; when competitiveness computed from the books disagrees with Polymarket's (rank correlation below 0.6), both estimate columns are hidden.",
  // -------- 永续爆仓(/perps/liquidations,2026-12-18,Z6)。页面上的字在 perps 分片。
  "永续最近爆了多少仓？爆的是多头还是空头，哪些品种爆得多？":
    "How much has been liquidated on the perpetuals lately? Longs or shorts, and on which instruments?",
  "Polymarket 永续成交里上游标出的爆仓：全站多空各爆了多少、哪些品种爆得多、最新的几笔，和 ≥ $50,000 的大额成交。":
    "Liquidations flagged upstream in Polymarket's perpetuals trades: how much was liquidated on each side site-wide, which instruments saw the most, the latest ones, and fills of $50,000 and up.",
  "近 24 小时多头、空头被强平的名义额、笔数和最大一笔；近 7 天的多空爆仓柱，一根 1、4 或 24 小时。":
    "The notional of longs and of shorts liquidated in the last 24 hours, the count and the largest one; 7 days of long and short liquidation bars, each 1, 4 or 24 hours.",
  "各品种近 24 小时的爆仓排行、全站最新 50 笔爆仓，和可以按品种、方向、金额、时间窗筛的大额成交。":
    "Instruments ranked by liquidations over the last 24 hours, the latest 50 liquidations, and large fills you can filter by instrument, side, size and window.",
  "各品种页的「实际爆仓（近 24 小时）」：放在估算的清算地图下面，对着看。":
    "“Actual liquidations (last 24 hours)” on each instrument's page, right under the estimated liquidation map so you can compare them.",
  "先看顶上两格和柱图：这一天是多头爆得多还是空头爆得多，集中在哪几个小时。":
    "Start with the first two tiles and the bars: were more longs or more shorts liquidated today, and in which hours?",
  "再看各品种排行，点品种名进品种页，对照估算的清算地图看价格扫过了哪些位置。":
    "Then check the ranking and open an instrument to see which levels of its estimated liquidation map the price swept through.",
  "想看大户主动扫单：在大额成交表选 ≥$250K 或 ≥$1M、主动买入或主动卖出。":
    "To see large takers sweeping the book, pick ≥$250K or ≥$1M and taker buy or taker sell in the large-fills table.",
  "上游只标保险基金接管的那部分爆仓，盘口上的普通强平和自动减仓不在里面：数是下限，别拿来当全网爆仓总额。":
    "Upstream flags only the liquidations the insurance fund takes over; ordinary liquidations on the book and auto-deleveraging are not included. The figures are a lower bound, not the total liquidated.",
  "一次大爆仓会被分成每块不超过 $10 万的一串成交；表上标「采集慢了」的品种，近期的数可能还没读全。":
    "One large liquidation is split into a string of fills of at most $100K each; for instruments tagged “Reading late”, recent figures may not be fully read yet.",
  "想收通知就去个人页打开「永续爆仓提醒」：一串爆仓合计到你设的金额就提醒，提醒里写成交时刻。":
    "To get notified, switch on the perps liquidation alert on your account page: you are alerted when a run of liquidations adds up to your amount, with the trade times in the alert.",
  // -------- Z10：数据接口里的奖励和永续爆仓（2026-12-18）。
  "要用程序取数：数据接口 /api/data/rewards 给此刻的列表，/api/data/rewards/<市场 id>/history 给一个市场每天的奖励；key 可带可不带，见接入文档 §28。估算不在里面。":
    "To fetch this from a program: the data API's /api/data/rewards gives the current list and /api/data/rewards/<market id>/history one market's daily rewards; a key is optional, see API reference §28. The estimate is not included.",
  "要用程序取数：数据接口 /api/data/perps/liquidations 给爆仓明细，/api/data/perps/liquidations/history 给每小时或每天的汇总；key 可带可不带，见接入文档 §28。":
    "To fetch this from a program: the data API's /api/data/perps/liquidations gives the liquidation fills and /api/data/perps/liquidations/history hourly or daily totals; a key is optional, see API reference §28.",
};
