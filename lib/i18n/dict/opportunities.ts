// 机会榜(app/opportunities/page.tsx,Y23 / T13,2026-12-17)的字典分片。键=中文原文,值=英文译文。
// 这里只放别的分片里没有的键:同一个键在两个分片里必须同值(lib/i18n/dict.test.ts)。
// 用词:聪明钱 = smart money,池内 / 池外 = in the pool / outside the pool(不写 retail),
// 净买入 = net buying,净持仓 = net position,均价 = average price,可跟 = Follow,预设 = preset。
export const DICT_OPPORTUNITIES: Record<string, string> = {
  机会榜: "Opportunities",
  预设: "Preset",
  "聪明钱 24h 净买入": "Smart money net buying 24h",
  "最近 24 个读全了的整点小时，池内钱包单笔 ≥ $2,000 的主动成交：流向这一边（买它、或卖另一边）减去流向另一边。":
    "Over the last 24 complete hours, taker fills of $2,000 or more by wallets in the pool: money toward this side (buying it, or selling the other) minus money toward the other side.",
  "押 {o} {usd}": "on {o} {usd}",
  "押 {o} ≥{usd}": "on {o} ≥{usd}",
  "这一边的现价（行情快照最新一轮）。":
    "This side's current price (latest market snapshot).",
  聪明钱均价: "Smart money avg",
  "聪明钱持仓快照里这一边的均价：成本合计 ÷ 股数合计（按股数加权）。":
    "Average price on this side in the smart-money holdings snapshot: total cost ÷ total shares (share-weighted).",
  离均价: "vs avg",
  "现价减聪明钱均价。只列 −10¢ 到 +3¢ 之间的：价格还没走远；负数是现价比它们的均价还便宜，低得更多的多半是这一边快输掉了，不列。":
    "Current price minus the smart-money average. Only markets between −10¢ and +3¢ are listed, so the price has not run; negative means the price is below their average. A side further below than that is mostly about to lose and is left out.",
  池内持有: "Held in pool",
  "聪明钱持仓快照里押这一边的池内钱包数和市值。":
    "Pool wallets on this side in the holdings snapshot, and their value.",
  聪明钱净持仓: "Smart money net position",
  "聪明钱持仓快照里两边市值的差：押的那一边减另一边。对冲（两边差不多大）的钱包不算在任何一边。":
    "Difference between the two sides' value in the smart-money holdings snapshot: their side minus the other. Hedged wallets (both sides about equal) count on neither side.",
  "{a} 个钱包 vs {b} 个": "{a} wallets vs {b}",
  池外持有人净持仓: "Net position outside the pool",
  "前 100 名持有人里不在聪明钱池子里的钱包，两边市值的差。持有人接口只给前 100 名，所以这是下限。":
    "Among the top 100 holders, wallets not in the smart-money pool: the difference between the two sides' value. The holder API lists only the top 100, so this is a lower bound.",
  "{o0} {a}，{o1} {b}": "{o0} {a}, {o1} {b}",
  持有人读于: "Holders read",
  "池外那一份是什么时候读的：结算风险分那条循环读退出深度时顺手记下，未平仓量前 500 的市场大约 6 小时读一次。":
    "When the outside-the-pool figure was read: the settlement-risk loop records it while reading exit depth, about once every 6 hours for the top 500 markets by open interest.",
  "领先的那一边和它的展示价。": "The leading side and its displayed price.",
  "领先那一边的卖一。": "The leading side's best ask.",
  到期收益: "Return to end",
  "按卖一买进、拿到结算的收益率，扣过吃单手续费。":
    "Return from buying at the ask and holding to resolution, after the taker fee.",
  "到期收益按剩下的时间折成单利年化，和尾盘年化页同一个算法。离截止越近，年化越会被放大。":
    "Return to end as a simple annual rate over the time left, the same calculation as the endgame yield page. The closer the end, the more the annual rate is magnified.",
  "离写明的截止时间还有多久。": "Time left until the stated end time.",
  "结算风险分：高风险的已经从这张表里去掉，这里只剩低和中；没打过分的写横线。":
    "Settlement risk: high-risk markets are already removed from this table, so only low and mid remain; unscored markets show a dash.",
  "过去 24 小时这个市场的大额、聪明钱买入提醒里，跟单结论是「可跟」的条数。":
    "Large and smart-money buy alerts in this market over the last 24 hours whose follow check was Follow.",
  全部结论: "All checks",
  "同一段里所有结论的条数（含贵了、别追、不评）。":
    "All follow checks over the same period (including Pricey, Avoid and No call).",
  "第一个结果的现价（行情快照最新一轮）；不在快照里的写横线。":
    "First outcome's current price (latest market snapshot); a dash when the market is not in the snapshot.",
  最近一条: "Latest",
  "聪明钱在买，价格还没走远": "Smart money buying, price hasn't run",
  "聪明钱持仓快照还没有，或者旧过 3 小时：这一张表要用它的均价。":
    "No smart-money holdings snapshot yet, or it is older than 3 hours: this table needs its average prices.",
  "资金流还没有读全的整点小时。": "No complete flow hour yet.",
  "现在没有聪明钱 24 小时净买入、价格又没走远的市场。":
    "No market right now where smart money is net buying over 24 hours and the price hasn't run.",
  聪明钱和池外持有人方向相反: "Smart money vs holders outside the pool",
  "池外持有人的读数还没有：结算风险分那条循环每 30 分钟读 60 个市场，开起来几个小时后才铺满。":
    "No outside-the-pool readings yet: the settlement-risk loop reads 60 markets every 30 minutes, so coverage fills in a few hours after it starts.",
  "聪明钱持仓快照还没有，或者旧过 3 小时。":
    "No smart-money holdings snapshot yet, or it is older than 3 hours.",
  "现在没有聪明钱和池外持有人押反的市场（两边净额都要 ≥ $1,000）。":
    "No market right now where smart money and holders outside the pool are on opposite sides (both net amounts must be at least $1,000).",
  临近结算的高年化: "High yield near resolution",
  "现在没有领先一边到 90¢、算得出年化的市场。":
    "No market right now with the leading side at 90¢ or more and an annual rate that can be computed.",
  可跟的提醒最多: "Most followable alerts",
  "过去 24 小时没有「可跟」结论、价格又在 5¢ 到 95¢ 之间的市场。追价门槛定下来之前，结论都是不评。":
    "No market priced between 5¢ and 95¢ had a Follow check in the last 24 hours. Until the chase thresholds are set, every check is No call.",
  "聪明钱最近 24 小时在净买入一边，现价比它们的持仓均价高不到 3¢、低不过 10¢。按净买入额排。":
    "Smart money has been net buying one side over the last 24 hours, and the price is less than 3¢ above and no more than 10¢ below their average. Sorted by net buying.",
  "聪明钱的净持仓和前 100 名持有人里池外钱包的净持仓押在相反的两边。按聪明钱净持仓排。池外持有人只算前 100 名，是下限。":
    "Smart money's net position and that of top-100 holders outside the pool are on opposite sides. Sorted by smart money's net position. Holders outside the pool count only the top 100, so that figure is a lower bound.",
  "领先一边到了 90¢，按卖一买进拿到结算的年化，从高到低；结算风险为高的已去掉（这一轮去掉 {n} 个）。":
    "The leading side is at 90¢ or more: the annual rate from buying at the ask and holding to resolution, highest first; high settlement risk removed ({n} removed this round).",
  "领先一边到了 90¢，按卖一买进拿到结算的年化，从高到低。和尾盘年化页同一个算法。":
    "The leading side is at 90¢ or more: the annual rate from buying at the ask and holding to resolution, highest first. Same calculation as the endgame yield page.",
  "过去 24 小时跟单结论里「可跟」最多的市场。结论只是读数：追价多少、钱包跟不跟得上。":
    "Markets with the most Follow checks over the last 24 hours. A check is a reading only: how much the price has moved and whether the wallet can be followed.",
  "品类：四张表都只列这个品类的市场。品类下拉里的数是四张表里出现过的市场个数（归并到一场之前）。":
    "Category: all four tables list only this category's markets. The count in the category menu is the number of markets across the four tables, before they are merged into one row per game.",
  "最小金额：只管前两张表，聪明钱净买入或净持仓不到这个数的不列；后两张表不看金额。":
    "Minimum amount: applies to the first two tables only (smart money net buying or net position below it is not listed); the last two tables ignore it.",
  "时间窗这一页没有：前两张和最后一张表固定看最近 24 小时。":
    "This page has no time window: the first two tables and the last one always look at the last 24 hours.",
  "四张表都是本站已有读数的组合：资金流小时桶、聪明钱持仓快照、尾盘年化、跟单结论，打开这一页不调上游。":
    "All four tables combine readings the site already has: hourly flow buckets, the smart-money holdings snapshot, endgame yield and follow checks. Opening this page makes no upstream calls.",
  "「池外持有人」是前 100 名持有人里不在聪明钱池子里的钱包，不等于散户；持有人接口只给前 100 名，是下限。":
    "\u201cHolders outside the pool\u201d are top-100 holders not in the smart-money pool, which is not the same as retail; the holder API lists only the top 100, so it is a lower bound.",
  "这一页不发告警、不进战绩，不是买卖建议。":
    "This page sends no alerts, feeds no record and is not trading advice.",
  "今天看什么：四个预设，各一张表。点市场名打开市场卡，下单前看一眼那里的读数条。":
    "What to look at today: four presets, one table each. Click a market to open its card and check the readings strip before trading.",
  "「—」是没有读数，不是 0。": "\u201c—\u201d means no reading, not 0.",
  "快照 {ago}；聪明钱持仓 {smart}；池外持有人覆盖 {n} 个市场。":
    "Snapshot {ago}; smart-money holdings {smart}; holders outside the pool cover {n} markets.",
  "没有或旧过 3 小时": "missing or older than 3 hours",
  // 保存这组筛选(T14)
  登录后保存这组筛选: "Sign in to save this screen",
  "最多保存 {n} 条筛选，请先在个人页删掉一条":
    "You can save up to {n} screens. Delete one on your account page first.",
  "没保存上：{e}": "Not saved: {e}",
  筛选名称: "Screen name",
  取消: "Cancel",
  保存这组筛选: "Save this screen",
  "已保存。": "Saved.",
  在个人页查看: "View on your account page",
  "已存满 {n} 条。": "All {n} slots used.",
  去个人页管理: "Manage on your account page",
  "只列还没有结果的市场：除了临近结算那一张，现价都在 5¢ 到 95¢ 之间。同一场比赛、同一个事件只列最靠前的一行。":
    "Only undecided markets are listed: except in the near-resolution table, prices are between 5¢ and 95¢. One game or event gets one row, its strongest.",
  "同一场比赛、同一个事件只列最靠前的一个市场。点开看这个事件的全部市场。":
    "One game or event lists only its strongest market. Open to see all the markets in this event.",
  "同场还有 {n} 个": "{n} more in this event",
  同场另有: "More in event",
};
