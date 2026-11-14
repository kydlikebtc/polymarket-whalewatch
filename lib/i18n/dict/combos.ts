// 组合单雷达(/combos,2026-11-03)字典分片。键=中文原文,值=英文译文。
export const DICT_COMBOS: Record<string, string> = {
  // 页头与口径
  "组合单 · 只展示": "Combos · display only",
  这页怎么读: "How to read this page",
  "组合单是把几条腿（各是一个普通市场里的一个结果）捆成一个仓，全中才赔。主扫描和告警一直跳过它们（没有单一结果，没法按一个市场结算），这页把它们单独收下来。只展示：不推送，不进信号和战绩。":
    "A combo bundles several legs (each one outcome of an ordinary market) into one position that pays only if every leg wins. The scanner and the alerts have always skipped them (there is no single outcome to settle against), so this page collects them separately. Display only: nothing is pushed, and none of it enters signals or records.",
  "收录门槛：一笔成交的金额（股数 × 价格）≥ {min}。引擎每分钟读一次成交流；新出现的组合单用成交的钱包查一次腿，还没结算完的，有腿过了结束时间就每隔 {h} 小时再查一次。":
    "Collection floor: a fill of at least {min} (shares × price). The engine reads the trade feed every minute. A new combo's legs are looked up once through the wallet that traded it; an unsettled combo is looked up again every {h} hours once one of its legs is past its end time.",
  "「赢了可得」= 股数：这笔押的那边赢了，每股赔 $1（买全中那边就是全中时）。输赢按这笔买的那边算：一条腿输了整单就输；买「不全中」那边的，输赢反过来读。卖出不判输赢。":
    '"Payout" = shares: each share pays $1 if the side this fill bought wins (for the "all win" side, when every leg wins). The result follows that side: one losing leg loses the whole combo, and a fill on the "not all win" side reads the other way round. Sells get no result.',
  "「腿价乘积」= 查腿那一刻各条腿的价格相乘，即假设各腿互不相关时的全中概率，只给成交后 {m} 分钟内查到的。同一场比赛的几条腿往往相关，所以它不是公平价；成交价比它高出的「溢价」只是参考，它和实际全中率比起来怎样，看页底的「结算战绩」。":
    '"Leg product" = the leg prices multiplied together at the moment the legs were read, i.e. the chance of every leg winning if the legs were independent. It is shown only when the legs were read within {m} minutes of the fill. Legs from the same game are often correlated, so it is not a fair price, and the "premium" of the fill price over it is a reference only. How they compare with the actual all-win rate is in the "Settled record" at the bottom of the page.',
  "「结算战绩」拿已经结算的组合单对一遍：按腿数、同场 / 跨场分组，比实际全中率、成交价和腿价乘积。每个组合单算一次，只看买全中那边的买入，成交价取它们按股数加权的均价。全中要等最后一条腿，一条腿输了却当场就输，所以要等最晚那条腿结束 {g} 天后才进统计，赢的输的一样等。同一天定输赢的组合单常押着同一批比赛，不能当独立样本：区间按定输赢的天数算，不到 {n} 天只标样本不足。不计手续费。":
    'The "Settled record" checks combos that have settled: grouped by leg count and by same game or different games, it compares the actual all-win rate with the fill price and the leg product. Each combo counts once, using only buys on the all-win side, priced at their share-weighted average. Winning has to wait for the last leg while one losing leg loses at once, so a combo is counted only {g} days after its last leg ends, whether it won or lost. Combos decided on the same day often bet on the same games, so they are not independent samples: the range is based on the number of days they were decided on, and under {n} days it only reads small sample. Fees are not included.',
  "最近的大额组合单成交：每笔押了哪几条腿、各条腿现在的价格和结算进度，以及最常被组合在一起的市场。":
    "Recent large combo fills: which legs each one bet on, where every leg's price and settlement stand now, and the markets combined most often.",
  每分钟自动刷新: "auto-refreshes every minute",

  // 状态
  "最近一次读到成交流在 {ago}，超过 {m} 分钟没有新的：引擎或上游可能出了问题，下面是那时候收录的。":
    "The trade feed was last read {ago}, more than {m} minutes ago: the engine or the upstream API may be having trouble. Below is what was collected until then.",
  "引擎还没成功读到过成交流：上游可能出了问题。":
    "The engine has not read the trade feed successfully yet: the upstream API may be having trouble.",
  还没有收录组合单: "No combos collected yet",
  "引擎启动后约 {m} 分钟开始收录，之后每分钟一次。":
    "The engine starts collecting about {m} minutes after it starts, then every minute.",
  "近 {d} 天还没有收录到组合单成交":
    "No combo fills collected in the last {d} days",
  "收录门槛是单笔 ≥ {min}；组合单比普通成交少得多，空一阵是常态。":
    "The floor is {min} per fill. Combos are far rarer than ordinary trades, so quiet spells are normal.",
  没有符合条件的成交: "No fills match",
  "把最小金额降到 ≥$1k、换回「全部」，或换个搜索词再看。":
    'Lower the minimum to ≥$1k, switch back to "All", or try another search.',

  // KPI
  组合单买入: "Combo buys",
  "近 24 小时 · {w} 个钱包": "Last 24 h · {w} wallets",
  投入: "Staked",
  "近 24 小时合计": "Last 24 h total",
  赢了可得: "Payout",
  押中时的赔付合计: "Total payout if each fill's side wins",
  最大一笔: "Largest fill",
  "赢了可得 {payout} · {ago}": "Payout {payout} · {ago}",
  "近 24 小时没有": "None in the last 24 h",

  // 筛选
  最小金额: "Minimum size",
  输赢: "Result",
  进行中: "Open",
  还有腿没结算: "Some legs are still unsettled",
  "赢、输或部分赔付": "Won, lost or partly paid",
  "搜市场、结果或钱包…": "Search market, outcome, wallet…",

  // 成交列表
  "近 {d} 天 {n} 笔": "{n} fills in the last {d} days",
  "显示最新 {n} 笔": "showing the latest {n}",
  组合: "Combo",
  "每股组合仓的成交价；灰字是腿价乘积和溢价。":
    "Fill price per combo share; the grey line is the leg product and the premium.",
  "股数 × 价格。": "Shares × price.",
  "股数：这笔押的那边赢了，每股赔 $1。":
    "Shares: each pays $1 if the side this fill bought wins.",
  "按这笔买的那边算。": "Follows the side this fill bought.",
  点击展开腿的明细: "Click to expand leg details",
  点击收起腿的明细: "Click to collapse leg details",
  "{n} 条腿": "{n} legs",
  押不全中: "Not-all-win side",
  "买的是「不全中」那边：只要有一条腿输就赔。":
    'Bought the "not all win" side: it pays if any leg loses.',
  "另有 {n} 条腿，展开看全部": "{n} more legs; expand to see all",
  "腿价乘积 {p}": "Leg product {p}",
  "溢价 {pct}": "Premium {pct}",
  "查腿那一刻各条腿的价格相乘（假设各腿互不相关时的全中概率）；同场比赛的腿往往相关，溢价只是参考。它和实际全中率比起来怎样，看页底的「结算战绩」。":
    'The leg prices multiplied at the moment the legs were read (the chance of every leg winning if they were independent). Legs from the same game are often correlated, so the premium is a reference only. How it compares with the actual all-win rate is in the "Settled record" at the bottom of the page.',
  查腿中: "Fetching legs",
  "引擎还没查到这个组合单的腿，下一轮会再查。":
    "The engine has not found this combo's legs yet; the next pass will try again.",
  方向未知: "Side unknown",
  "持仓接口没给出这笔买的是哪一边（比如钱包已经卖掉了），不判结果。":
    "The positions API did not say which side this fill bought (the wallet may have sold already), so no result is given.",
  赢: "Won",
  输: "Lost",
  部分赔付: "Partly paid",
  "全部腿已结算，有腿既不是赢也不是输（比如作废），只赔一部分。":
    "All legs are settled, but some leg neither won nor lost (it was voided, for example), so only part is paid.",
  "进行中 {k}/{n}": "Open {k}/{n}",
  "已结算 {k} 条腿，共 {n} 条": "{k} of {n} legs settled",

  // 展开的腿
  押的结果: "Picked outcome",
  腿价: "Leg price",
  结束: "Ends",
  中了: "Won",
  没中: "Lost",
  其他结算: "Other settlement",
  "腿的价格和状态读于 {ago}": "Leg prices and statuses read {ago}",
  查看链上交易: "View the on-chain transaction",

  // 表底
  "上一轮成交流积压超过能翻的页数，中间可能漏了一段组合单。":
    "In the last pass the trade feed backlog ran past the pages that could be read, so a stretch of combos may be missing.",
  "来源：Polymarket Data API 的成交流（只收主动成交的一方），腿取自成交钱包的组合单持仓和活动记录。":
    "Source: the Polymarket Data API trade feed (taker side only); legs come from the trading wallet's combo positions and activity.",
  "{n} 笔的腿还没查到，引擎会在接下来几轮里补上。":
    "Fills still without legs: {n}. The engine fills them in over the next few passes.",
  "已结算组合单里赢得最多的几笔，在聪明钱发现的「大赢家」视图里（分类选「组合单」）。":
    'The biggest wins among settled combos are in the "Big winners" view on Discovery (pick the "Combos" category).',
  去聪明钱发现: "Go to Discovery",

  // 最常被组合的市场
  最常被组合的市场: "Markets combined most often",
  "近 {d} 天 · 至少 {n} 个组合单押到 · 按个数排":
    "Last {d} days · picked by at least {n} combos · ranked by count",
  "还没有市场被 {n} 个以上的组合单押到。":
    "No market has been picked by {n} or more combos yet.",
  "腿还没查到的组合单不算；收录多了自然会有。":
    "Combos whose legs are not looked up yet do not count; this fills in as more combos are collected.",
  "含这个市场的组合单个数。": "Number of combos that include this market.",
  "买过这些组合单的钱包数。": "Wallets that bought these combos.",
  "这些组合单成交的金额合计；一笔组合单的金额会算进它的每一条腿。":
    "Total of these combo fills; a combo fill counts toward every one of its legs.",
  押得最多: "Most picked",
  "被押得最多的结果，和押它的组合单个数。":
    "The outcome picked most often, and how many combos picked it.",
  "押得最多那个结果最近一次读到的价格。":
    "Latest price read for the most-picked outcome.",
  "{k}/{n} 个组合单": "{k}/{n} combos",
  "一个市场在不同组合单里可能押的是不同结果：押得最多、现价都只看被押得最多的那个结果。":
    'Different combos can pick different outcomes of the same market: "Most picked" and "Now" both refer to the outcome picked most often.',

  // 结算战绩(2026-11-04)
  结算战绩: "Settled record",
  "近 {d} 天收录、买全中那边的组合单 · 每个组合单算一次 · 不计手续费":
    "Combos collected in the last {d} days, bought on the all-win side · each combo counts once · fees not included",
  还没有能进统计的已结算组合单: "No settled combos to count yet",
  "一个组合单要等最晚那条腿结束 {g} 天后才进统计，赢的输的一样等。":
    "A combo is counted only {g} days after its last leg ends, whether it won or lost.",
  "进统计的组合单个数；灰字是它们定输赢的天数，区间按天数算。":
    "Combos counted; the grey line is how many days they were decided on, which the range is based on.",
  实际全中率: "Actual all-win rate",
  "全中的组合单占比；灰字是 95% 区间。":
    "Share of combos where every leg won; the grey line is the 95% range.",
  成交价: "Fill price",
  "全中那边买入的平均成交价，读成概率（0.150 = 15.0%）。":
    "Average fill price of the all-win buys, read as a probability (0.150 = 15.0%).",
  腿价乘积: "Leg product",
  "查腿那一刻各腿价格相乘的平均，只算成交后 {m} 分钟内读到腿价的组合单。":
    "Average of the leg prices multiplied together when the legs were read, only for combos whose legs were read within {m} minutes of the fill.",
  "{n} 条腿及以上": "{n}+ legs",
  同场: "Same game",
  跨场: "Different games",
  部分同场: "Partly same game",
  "所有腿都在同一场比赛（同一个事件）里。":
    "Every leg is in the same game (the same event).",
  "每条腿各在一场不同的比赛里。": "Every leg is in a different game.",
  "有几条腿同场，也有不同场的。": "Some legs share a game and some do not.",
  "定输赢的天数不到 {n} 天，先不下结论。":
    "Decided on fewer than {n} days, so no conclusion yet.",
  偏高: "Too high",
  偏低: "Too low",
  对得上: "Matches",
  "平均成交价高于实际全中率的 95% 区间：买这类组合单的人付多了。":
    "The average fill price is above the 95% range of the actual all-win rate: buyers of these combos paid too much.",
  "平均成交价低于实际全中率的 95% 区间：这类组合单定价偏便宜。":
    "The average fill price is below the 95% range of the actual all-win rate: these combos were priced cheap.",
  "平均成交价落在实际全中率的 95% 区间里：看不出定价偏差。":
    "The average fill price is inside the 95% range of the actual all-win rate: no pricing bias shows.",
  "腿价乘积高于这一批组合单实际全中率的 95% 区间：按各腿互不相关相乘，高估了全中的机会。":
    "The leg product is above the 95% range of these combos' actual all-win rate: multiplying the legs as if they were independent overstates the chance of every leg winning.",
  "腿价乘积低于这一批组合单实际全中率的 95% 区间：各腿常常一起中（同场的腿常这样），相乘低估了全中的机会。":
    "The leg product is below the 95% range of these combos' actual all-win rate: the legs often win together (common for legs from the same game), so multiplying understates the chance.",
  "腿价乘积落在这一批组合单实际全中率的 95% 区间里。":
    "The leg product is inside the 95% range of these combos' actual all-win rate.",
  "95% 区间 {lo}–{hi}": "95% range {lo}–{hi}",
  "{n} 个组合单": "{n} combos",
  "这 {n} 个组合单：实际全中率 {rate}（95% 区间 {lo}–{hi}），同一时刻的平均成交价 {price}。":
    "These {n} combos: actual all-win rate {rate} (95% range {lo}–{hi}); average fill price at the same moment {price}.",
  "等最晚那条腿结束 {g} 天后才进统计，赢的输的一样等：一条腿输了整单就输，不等的话先输的先进来，会把全中率压低。区间按定输赢的天数算，不到 {n} 天标样本不足。":
    "A combo is counted {g} days after its last leg ends, whether it won or lost: one losing leg loses the whole combo, so without the wait the early losses would come in first and pull the all-win rate down. The range is based on the number of days the combos were decided on; under {n} days it reads small sample.",
  "腿价乘积只算成交后 {m} 分钟内读到腿价的组合单，跟这一批自己的全中率比；「—」= 这一组没有这样的组合单。":
    'The leg product only uses combos whose legs were read within {m} minutes of the fill, compared with those combos\' own all-win rate; "—" = no such combo in this group.',
  "不计：还没到时间 {pending} 个 · 过了时间还没结算完 {overdue} 个 · 部分赔付 {partial} 个 · 腿结束得太晚、引擎不再刷新 {unobservable} 个 · 没有买全中那边的 {noYesBuy} 个 · 腿还没查到 {noLegs} 个。":
    "Not counted: not due yet {pending} · past due but not settled {overdue} · partly paid {partial} · legs end too late for the engine to keep checking {unobservable} · no all-win buy {noYesBuy} · legs not looked up yet {noLegs}.",
  "每个 UTC 日一格：上面一格是那天收到的组合单买入有几笔，下面一格是加起来多少钱，一格一个纵轴。收的是金额 ≥ {min} 的买入，和上面「近 24 小时」同一个口径，不跟下面的筛选走。":
    "One cell per UTC day: the top pane is how many combo buys came in that day, the bottom pane what they add up to, each pane on its own axis. It counts buys of {min} or more, the same basis as the last-24-hours figures above, and does not follow the filters below.",
  "成交留 90 天，所以最多画 90 天；从库里最早一笔画起。第一天（开始收或被清理切了一半）和今天（还没过完）只收了一部分，画浅，读数是下限。引擎停过的日子也会读少，图上分不出来。":
    "Fills are kept 90 days, so it draws at most 90 days, starting from the oldest stored fill. The first day (collection started, or cleanup cut it in half) and today (not over yet) are only partly collected, drawn lighter, and read as lower bounds. Days the engine was down also read low, and the chart cannot tell them apart.",
  "只是展示，不推送，不进信号和战绩。":
    "Display only: no pushes, not in signals or the record.",
  每天的组合单买入: "Combo buys per day",
  "{n} 天 · {k} 笔 · {usd}": "{n} days · {k} fills · {usd}",
  "从 {date} 起，第一天和今天只收了一部分，画浅。":
    "Since {date}; the first day and today are only partly collected and drawn lighter.",
  "每天的组合单买入：上面一格是笔数，下面一格是金额，一天一格。用左右方向键逐格查看。":
    "Combo buys per day: fills in the top pane, amount in the bottom, one cell per day. Use the left and right arrow keys to step through the days.",
  只收了一部分: "partly collected",
};
