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
  "本站聪明钱池里的钱包按评分排：近 7 天、近 30 天赚了多少，现在押着多少钱，主攻哪个品类；也能看 Polymarket 自己的日、周、月、总盈利榜，榜上每个钱包本站跟没跟踪。":
    "This site's smart-money pool ranked by score: what each wallet made over the last 7 and 30 days, how much it has at stake now and which category it focuses on; plus Polymarket's own daily, weekly, monthly and all-time profit boards, with whether this site tracks each wallet on them.",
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
  "官方榜是 Polymarket 全站的榜，不分品类：品类在日、周、月、总榜那几档不起作用。":
    "The official boards are Polymarket's site-wide boards and have no categories: the category does nothing on the daily, weekly, monthly and all-time views.",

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
};
