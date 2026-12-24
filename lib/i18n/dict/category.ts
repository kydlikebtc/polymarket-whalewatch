// 品类看板(app/category/,Coinglass 方向第三期 ② G23,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「品类」「其他」「未细分」「较 24h 前」「聪明钱持仓」这些早就在
// 别的分片里了,这里不重复。
// 用词跟着别的分片走:总表 = All markets,异动榜 = Movers,放量榜 = Volume surge,
// 无大单 = No large trades,动作流 = whale feed,整点 = clock hour,短周期盘 =
// short-window markets,聪明钱池 = smart-money pool,结算清零记录 = settlement wipe-out。
export const DICT_CATEGORY: Record<string, string> = {
  品类看板: "Category boards",

  // 品类表(/category)
  "Polymarket 的钱在哪些品类：每个品类的成交、未平仓量、涨跌家数、大单和聪明钱，和 24 小时前比。点品类的名字看它自己的一页。":
    "Where the money on Polymarket sits, by category: each category's volume, open interest, risers and fallers, large trades and smart money, against 24 hours earlier. Click a category name for its own page.",
  "只算这一轮行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮。更小的市场不在这里，所以每个品类的合计都比 Polymarket 上这个品类的全部小。":
    "Only the markets in the current market snapshot count: the 1,000 Polymarket markets with the most 24-hour volume, refreshed every 5 minutes. Smaller markets are not here, so each category's totals are smaller than the whole category on Polymarket.",
  "品类是 Polymarket 给事件打的标签（本站按事件查一次记下来）；没有标签的归在「其他」。":
    'The category is the tag Polymarket puts on an event (this site looks it up once per event and keeps it); markets without one go under "Other".',
  "这一页的数都是固定口径：24 小时、大单单笔 $2,000 以上，不跟筛选条走。点进一个品类，那一页的异动榜、热力图和总表跟着筛选条的时间窗和最小金额走。":
    "Every figure on this page uses fixed definitions: 24 hours, and large trades of $2,000 or more per fill. They do not follow the filter bar. Open a category and the movers, heat map and table on its page follow the filter bar's window and minimum size.",
  "全部品类 · {n} 个": "All categories · {n}",
  "{m} 个市场 · {e} 个事件": "{m} markets · {e} events",
  "这个品类在这一轮快照里的市场的 24h 成交合计（Polymarket 给的），连总表默认不显示的小市场和短周期盘也在内。":
    "Total 24h volume, as Polymarket reports it, of this category's markets in the current snapshot round, including the small and short-window markets All markets hides by default.",
  "这个品类的 24h 成交占这一轮快照全部市场的比例。":
    "This category's share of the 24h volume of every market in the current snapshot round.",
  "这个品类的事件未平仓量之和（Polymarket 给的事件读数），同一个事件只算一次；没有读数的事件不算。":
    "Sum of the open interest of this category's events (the event readings Polymarket gives), counting each event once; events without a reading are left out.",
  "未平仓量较 24h 前": "OI vs 24h ago",
  "这个品类的事件未平仓量之和，和 24 小时前那个整点拍下的同一种合计比。":
    "The sum of this category's event open interest, against the same sum recorded at the clock hour 24 hours earlier.",
  "默认会显示的市场里，24 小时价格涨的和跌的各几个：±0.5¢ 以内算持平，上游没给变化的不计。":
    "Among the markets shown by default, how many rose and how many fell in price over 24 hours: within ±0.5¢ counts as flat, and markets with no change from the upstream are left out.",
  "大单 24h": "Large trades 24h",
  "这个品类的市场近 24 个整点小时里单笔 $2,000 以上的主动成交：买卖合计和笔数。只加本站读全了的小时，只算还在快照里的市场。":
    "Taker fills of $2,000 or more on this category's markets over the last 24 clock hours: buys and sells added together, and the number of fills. Only the hours this site read in full are added, and only markets still in the snapshot count.",
  "本站聪明钱池里的钱包在这个品类的市场上的仓位市值（最新一张持仓快照），两边都算；一个钱包在几个市场有仓只算一个人。":
    "Market value of the positions that wallets in this site's smart-money pool hold on this category's markets (latest holdings snapshot), both sides included; a wallet with positions on several markets counts once.",
  "这个品类里 24h 成交最大的市场（总表默认会显示的里面），和它的现价。":
    "The market in this category with the most 24h volume (among those All markets shows by default), and its current price.",
  "这一轮快照里一个品类都没有。":
    "There is no category in the current snapshot round.",
  "这一轮快照一共 {m} 个市场，24h 成交合计 {usd}。「—」是没有读数，不是 0。":
    'The current snapshot round has {m} markets with {usd} of 24h volume in all. "—" means no reading, not 0.',
  "市场数、24h 成交和未平仓量算的是这一轮快照里这个品类的全部市场，连总表默认不显示的两类（24h 成交不到 $1,000 的、短周期盘）也在内。未平仓量是事件的，同一个事件只算一次。":
    "Market count, 24h volume and open interest cover every market of the category in the current snapshot round, including the two kinds All markets hides by default (under $1,000 of 24h volume, and short-window markets). Open interest is per event, and each event counts once.",
  "「较 24h 前」和 {time} 那个整点拍下的同一种合计比。那时还没有这个品类、那个整点没拍到、或者最近一轮快照没读完，就是「—」。":
    '"vs 24h ago" compares with the same total recorded at the {time} clock hour. It shows "—" when the category did not exist then, that hour was not captured, or the latest snapshot round did not finish.',
  "「较 24h 前」和 24 小时前那个整点拍下的同一种合计比。那时还没有这个品类、那个整点没拍到、或者最近一轮快照没读完，就是「—」。":
    '"vs 24h ago" compares with the same total recorded at the clock hour 24 hours earlier. It shows "—" when the category did not exist then, that hour was not captured, or the latest snapshot round did not finish.',
  "涨跌家数只数总表默认会显示的市场。大单是单笔 $2,000 以上的主动成交的买卖合计，不是净流：每个市场的净流朝它自己的第一个结果，几个市场的加在一起说明不了方向。":
    "Up / down counts only the markets All markets shows by default. Large trades are the buys and sells of taker fills of $2,000 or more added together, not net flow: each market's net flow points at its own first outcome, so adding several markets together says nothing about direction.",
  "聪明钱持仓是本站聪明钱池里的钱包，不是全市场的持仓；两边仓位差不多大的对冲钱包不算。市场的品类按事件查，本站从没给它的事件查过品类的不算在任何一个品类里。":
    "Smart-money holdings are the wallets in this site's smart-money pool, not the holdings of the whole market; hedged wallets with about equal positions on both sides are left out. A market's category is looked up by its event, and a market whose event this site never looked up counts in no category.",
  "大单现在只覆盖近 {h} 个整点小时里的 {n} 个：别的小时本站还没有读全，或者还没有记录。":
    "Large trades cover only {n} of the last {h} clock hours for now: this site has not read the other hours in full yet, or has no record of them.",
  "聪明钱持仓这一列现在是空的：持仓快照还没有拍过，或者超过 3 小时没更新。":
    "The smart-money holdings column is empty for now: no holdings snapshot has been taken yet, or it has not been updated for more than 3 hours.",

  // 一个品类的一页(/category/[slug])
  "一个品类现在的样子：钱有多少、比昨天多还是少，哪些市场在动、鲸鱼和聪明钱在做什么，最近结算了什么。":
    "One category as it stands: how much money is in it and whether that is more or less than yesterday, which markets are moving, what whales and smart money are doing, and what settled recently.",
  "只算这一轮行情快照里的市场：Polymarket 上 24 小时成交最大的 1,000 个，每 5 分钟一轮。更小的市场不在这里，所以这个品类的合计比 Polymarket 上它的全部小。":
    "Only the markets in the current market snapshot count: the 1,000 Polymarket markets with the most 24-hour volume, refreshed every 5 minutes. Smaller markets are not here, so this category's totals are smaller than the whole category on Polymarket.",
  "品类是这一页的地址定的：换品类用页头下面那一排，不改你在别的页上选的品类。":
    "The category comes from this page's address. Switch categories with the row under the page heading; that does not change the category you picked on other pages.",
  "时间窗：异动榜和热力图看这段时间的价格变化，动作流往回看这么久，总表里的大单净流加这么多个整点小时。":
    "Window: the movers and the heat map use the price change over this period, the whale feed looks this far back, and net flow in the table adds up this many clock hours.",
  "不跟筛选走的：指标条、聪明钱持仓、近期结算和二级品类说的是这个品类的全部（24 小时、单笔 $2,000 以上）；放量榜一直是 24h 成交比 7 日日均；「无大单」一直按单笔 $2,000 以上算。":
    'Not filtered: the figures at the top, smart-money holdings, recent settlements and subcategories describe the whole category (24 hours, fills of $2,000 or more); Volume surge always compares 24h volume with the 7-day daily average; "No large trades" always counts fills of $2,000 or more.',
  没有这个品类: "No such category",
  换一个品类: "Switch category",
  "没有这个品类：这一轮行情快照里没有它的市场，本站也没有记下它的聪明钱持仓和结算。":
    "No such category: the current market snapshot has none of its markets, and this site has recorded no smart-money holdings or settlements for it.",
  "这一轮行情快照里没有这个品类的市场：下面只有本站记下的聪明钱持仓和结算。":
    "The current market snapshot has no market in this category, so below are only the smart-money holdings and settlements this site recorded.",
  "{cat}的指标": "{cat} figures",
  "这个品类 24h 成交近 24 小时的走势":
    "This category's 24h volume over the last 24 hours",
  "这个品类未平仓量近 24 小时的走势":
    "This category's open interest over the last 24 hours",
  这个品类大单成交每小时的合计: "This category's large trades per hour",
  "占全部 {pct}": "{pct} of all",
  "{e} 个事件 · 默认显示 {s} 个": "{e} events · {s} shown by default",
  "持仓快照还没有拍过，或者超过 3 小时没更新":
    "No holdings snapshot yet, or none in more than 3 hours",
  "{w} 个钱包 · {m} 个市场": "{w} wallets · {m} markets",

  // 首页面板在品类页上的说明
  "最大是 7.0×：7 天的成交全在这 24 小时里。放量榜不跟筛选条上的时间窗和最小金额走，只列这个品类的市场。":
    "The maximum is 7.0×: all of the 7-day volume fell in the last 24 hours. Volume surge does not follow the window or minimum size on the filter bar, and lists only this category's markets.",
  "只列这个品类的市场；它看的是往后的 24 小时，筛选条上的时间窗和最小金额不管它。":
    "Lists only this category's markets. It looks 24 hours ahead, so the filter bar's window and minimum size do not apply to it.",
  "往回看多久、金额多少起跟着顶上的筛选条走，只列这个品类的市场上的动作。品类是行情快照给的，只认现在还在成交前 1,000 名里的市场；组合单跨好几个市场，没有品类，这里不列。":
    "How far back it looks and the minimum amount follow the filter bar at the top, and only actions on this category's markets are listed. Category comes from the market snapshot, so only markets still among the top 1,000 by volume have one. Combos span several markets and have no category, so they are not listed here.",

  // 聪明钱持仓
  看全部持仓: "See all holdings",
  "本站聪明钱池里的钱包在这个品类的市场上押得最重的几个：人多的那一边在前，同人数比市值。和聪明钱持仓页是同一种排法、同一张快照。":
    "The markets in this category where wallets in this site's smart-money pool are most heavily positioned, ranked by how many wallets are on the more crowded side, then by market value. Same ranking and same snapshot as the Smart-money holdings page.",
  "一个钱包在一个市场只算一个人、只算在一边；两边仓位差不多大的对冲钱包不算进任何一边。市值是快照那一刻的价格算的。":
    "A wallet counts once per market and on one side only; hedged wallets with about equal positions on both sides count on neither. Market value uses the prices at the moment of the snapshot.",
  "市场的品类按事件查。本站从没给它的事件查过品类的（从没进过行情快照的事件），不算在任何一个品类里。":
    "A market's category is looked up by its event. A market whose event this site never looked up (an event that never entered the market snapshot) counts in no category.",
  "这是本站聪明钱池里的钱包，不是全市场的持仓；持仓不是信号，也不进战绩。":
    "These are the wallets in this site's smart-money pool, not the holdings of the whole market. Holdings are not signals and are not part of any record.",
  "这个品类一共 {n} 个市场有聪明钱的仓，这里列人最多的 {k} 个。":
    "Smart money holds positions on {n} markets in this category; the {k} with the most wallets are listed here.",
  "持仓快照 {time}。": "Holdings snapshot {time}.",
  "聪明钱的持仓快照还没有拍过，或者超过 3 小时没更新。":
    "No smart-money holdings snapshot has been taken yet, or it has not been updated for more than 3 hours.",
  "这个品类现在没有聪明钱池里的钱包持仓。":
    "No wallet in the smart-money pool holds a position in this category right now.",
  "{side} {n} 人 · {usd}": "{side}: {n} wallets · {usd}",
  另一边: "Other side",
  另一边没有池内钱包: "No pool wallet on the other side",
  "对冲 {n} 人": "{n} hedged",
  "{n} 人": "{n} wallets",
  这一边: "This side",

  // 近期结算
  近期结算: "Recent settlements",
  "近 {d} 天结算的市场，新的在前。只记累计成交 $100,000 以上、一个结果结成 1、另一个结成 0 的市场（五五开、退款的不记），结算以后读一次输的那一边还有谁拿着。":
    "Markets settled in the last {d} days, newest first. Only markets with $100,000 or more of all-time volume that settled one outcome at 1 and the other at 0 are recorded (50-50 and refunded markets are not), and after settlement the losing side's remaining holders are read once.",
  "人数和成本是上游列出的输的一边前 100 名持有人里的：名单满了的写「≥」，只是下限；成本是他们的建仓成本（不含手续费），有人查不到成本的也写「≥」。拿到最后的人才在里面，结算前卖掉的不在。":
    'Counts and cost come from the losing side\'s top 100 holders as the upstream lists them: a full list is marked "≥" and is only a lower bound. Cost is their entry cost (fees excluded), also marked "≥" when someone\'s cost could not be found. Only those who held to the end are included, not those who sold before settlement.',
  "品类按事件查。本站从没给它的事件查过品类的不算在任何一个品类里。":
    "Category is looked up by event. A market whose event this site never looked up counts in no category.",
  "近 24 小时本站记下这个品类 {d} 个结算，近 {w} 天 {n} 个。":
    "This site recorded {d} settlements in this category over the last 24 hours, and {n} over the last {w} days.",
  "结算记录还没有跑过一轮。": "The settlement record has not run a round yet.",
  "结算记录从 {time} 开始，更早的不在这里。":
    "The settlement record starts at {time}; anything earlier is not here.",
  "{from} 到 {to} 之间结算的市场本站没有列到。":
    "Markets settled between {from} and {to} were not recorded by this site.",
  "近 {d} 天本站没有记下这个品类的结算。":
    "This site recorded no settlement in this category over the last {d} days.",
  "累计成交 {usd}": "All-time vol {usd}",
  "输的一边的建仓成本（上游列出的前 100 名持有人里查得到成本的那些人）":
    "Entry cost of the losing side (those among the top 100 holders the upstream lists whose cost could be found)",
  成本不明: "Cost unknown",
  名单没读到: "Holder list not read",
  "输家 ≥{n} 人": "≥{n} losing holders",
  "输家 {n} 人": "{n} losing holders",

  // 二级品类
  二级品类: "Subcategories",
  "这个品类在这一轮快照里的市场按 Polymarket 给的二级标签分：市场数、24h 成交、占这个品类的比例。没有二级标签的归在「未细分」。":
    'This category\'s markets in the current snapshot round, split by the second-level tag Polymarket gives: market count, 24h volume and share of the category. Markets without a second-level tag go under "Unspecified".',
  "「较 24h 前」：同一个二级品类的 24h 成交合计，和 {time} 那个整点拍下的比。":
    '"vs 24h ago": the subcategory\'s total 24h volume against the one recorded at the {time} clock hour.',
  "「较 24h 前」：同一个二级品类的 24h 成交合计，和 24 小时前那个整点拍下的比。":
    '"vs 24h ago": the subcategory\'s total 24h volume against the one recorded at the clock hour 24 hours earlier.',

  // 品类小倍图(图表化 V14)
  各品类走势: "Category trends",
  刻度: "Scale",
  同一刻度: "Shared scale",
  各自刻度: "Own scale",
  "一个品类一张卡，顺序和下面的表一样。柱子是近 {d} 个 UTC 日每天单笔 ≥ $2k 的成交，和品类页「成交额历史」是同一份日聚合：更小的单子不在里面，所以比表里的 24h 成交少。浅色的那天窗口没盖住全天，是下限；灰底的那天本站没有聚合，不知道。":
    "One card per category, in the same order as the table below. The bars are each UTC day's volume from fills of $2k or more over the last {d} days, from the same daily aggregate as \"Volume history\" on the category page: smaller fills are not in it, so it is less than the table's 24h volume. A lighter bar is a day whose window did not cover the whole day and is a lower bound; a grey band is a day the site did not aggregate, so it is unknown.",
  "线是近 {d} 天每个整点拍下的事件未平仓量：那一刻行情快照里（成交前 1,000 名）的市场所在的事件，同一个事件只算一次，和未平仓量页按品类堆叠的是同一种数。没拍到的整点断开。卡上的变化是最近一个整点比 {d} 天里最早拍到的那个。":
    "The line is event open interest recorded at every clock hour over the last {d} days: the events of the markets in that moment's snapshot (top 1,000 by volume), each event counted once, the same figure as the by-category stack on the open interest page. Hours that were not recorded leave a gap. The change on a card is the latest hour against the earliest one recorded in those {d} days.",
  "同一刻度：所有卡的柱子用同一把尺，线也用同一把尺（从 0 起），高低可以直接比，小品类会贴着底。各自刻度：每张卡按自己的读数撑满，看的是形状，不能跨卡比高低。只是展示，不进信号与战绩。":
    "Shared scale: every card's bars use one scale and every line uses another (from 0), so heights compare directly and small categories sit near the bottom. Own scale: each card stretches to its own readings, which shows the shape but does not compare heights across cards. Display only; not part of signals or the track record.",
  "还没有日聚合，也还没有拍过分品类的整点合计。":
    "No daily aggregate yet, and no hourly by-category totals recorded yet.",
  "成交到 {day}（UTC）为止：日聚合在 UTC 零点过后补前一天。":
    "Volume runs through {day} (UTC): the daily aggregate adds the previous day just after UTC midnight.",
  "未平仓量到 {time} 那个整点为止。":
    "Open interest runs through the {time} clock hour.",
  "{d} 天成交": "{d}-day volume",
  "{name}：近 {d} 个 UTC 日每天单笔 ≥ $2k 的成交":
    "{name}: daily volume from fills of $2k or more over the last {d} UTC days",
  这一天本站没有聚合: "The site did not aggregate this day",
  "单笔 ≥ $2k 的成交": "Fills ≥ $2k",
  "窗口没盖住全天，是下限": "Window did not cover the whole day; lower bound",
  "最近一个整点比 {d} 天里最早拍到的那个":
    "Latest hour against the earliest recorded in {d} days",
  "{name}：近 {d} 天每个整点的事件未平仓量":
    "{name}: event open interest at every clock hour over the last {d} days",

  // 品类里的主题(lib/categoryLabel.ts 的二级译名;catLabelFineT 逐段查)
  伊朗: "Iran",
  以色列: "Israel",
  乌克兰: "Ukraine",
  俄罗斯: "Russia",
  中国: "China",
  古巴: "Cuba",
  委内瑞拉: "Venezuela",
  中东: "Middle East",
  特朗普: "Trump",
  原油: "Oil",
  黄金: "Gold",
  股票: "Stocks",
  美联储: "Fed",
};
