// 流动性奖励看板（app/rewards/，Z4，2026-12-18）和市场卡「流动性奖励」一块（app/market/[conditionId]/RewardsNote.tsx）
// 的字典分片。键=中文原文，值=英文译文。这里只放别的分片里没有的键：同一个键在两个分片里必须同值
// （lib/i18n/dict.test.ts）；页名「流动性奖励」和「持仓奖励」在别的分片里已经有了。
// 用词：每日奖励 = daily reward，最大价差 = max spread，最小份数 = min size，官方竞争度 = competitiveness
// （Polymarket 的 market_competitiveness），估算 = estimate，挂单 = resting order，做市 = market-making。
export const DICT_REWARDS: Record<string, string> = {
  // -------- 页面
  "哪些市场的流动性奖励多、竞争少，在中间价附近挂 $1,000 大概每天能分到多少。":
    "Which markets pay large liquidity rewards with little competition, and roughly what $1,000 resting near the midpoint would earn a day.",
  "Polymarket 给在中间价附近挂单的人发流动性奖励：每个市场每天一笔，按每分钟抽样的挂单得分分给所有人。每日奖励、最大价差、最小份数、竞争度都来自 Polymarket CLOB 的奖励列表，本站每 30 分钟读一轮，只存每天 ≥ $1 的市场。":
    "Polymarket pays liquidity rewards to people who rest orders near the midpoint: one amount per market per day, split among everyone by the score of their orders, sampled every minute. Daily reward, max spread, min size and competitiveness all come from Polymarket's CLOB rewards list, which this site reads every 30 minutes, keeping markets that pay $1 a day or more.",
  "官方竞争度（market_competitiveness）的口径 Polymarket 没公开，只能看个大小：数越大，中间价附近够格的挂单越多。":
    "Polymarket has not published how competitiveness (market_competitiveness) is computed, so read it only as higher or lower: the higher it is, the more qualifying orders sit near the midpoint.",
  "估算按官方公式：一张单的分 = ((最大价差 − 离中间价的距离) / 最大价差)² × 份数；中间价在 10¢–90¢ 之间只挂一边按三分之一算，之外两边都要挂。全体的分是把整本盘口当成一个人算的，和真实的分母有出入；只用这一刻的盘口，盘口在变、别人也会进来，实际所得通常更少。两张单占全体一半以上的标「盘口薄」：年化动辄上千，但只要有人挂进来就会掉下去。":
    "The estimate follows the official formula: an order scores ((max spread − distance from the midpoint) / max spread)² × size; with the midpoint between 10¢ and 90¢ a one-sided order counts a third, outside that range both sides are required. Everyone else's score treats the whole book as one maker's orders, which differs from the real denominator; it uses only the current book, which keeps changing, and others join, so actual earnings are usually lower. Where the two orders would hold more than half of all scores the row is marked “thin book”: the rate often runs into thousands of percent but drops as soon as anyone else joins.",
  "这一页只是读数，不是做市建议：挂单会被成交，价格变动可能让你亏掉比奖励多得多的钱。":
    "These are readings, not market-making advice: resting orders get filled, and price moves can cost far more than the rewards.",
  "每 5 分钟自动刷新": "Auto-refresh every 5 min",
  "奖励列表上一次读到是 {time}（{ago}），超过 100 分钟没更新；下面是那一刻的数。":
    "The rewards list was last read at {time} ({ago}), more than 100 minutes ago; the figures below are from then.",
  "品类：表和上面的「筛出来的」几格只算这个品类的（品类是 Polymarket 的，按市场所属的事件）。品类下拉里的数是这一档每日奖励以上的市场。":
    "Category: the table and the “Filtered” tiles above count only this category (Polymarket's categories, by the market's event). The counts in the category menu are markets at or above the chosen daily reward.",
  "「只看自选」：只列你自选里的市场；自选的市场 id 不上传。":
    "“Watchlist only”: lists only the markets on your watchlist; their ids are never uploaded.",
  "时间窗和最小金额这一页没有：奖励按天发，这一页按每日奖励筛（表上面的那一排按钮）。":
    "This page has no time window or minimum amount: rewards are paid by the day, so it filters by daily reward (the buttons above the table).",

  // -------- 四格
  有奖励的市场: "Markets with rewards",
  "全站每天合计 {usd}": "{usd} a day site-wide",
  筛出来的: "Filtered",
  "每天合计 {usd}": "{usd} a day in all",
  "官方竞争度为 0": "Competitiveness 0",
  "筛出来的里面，每天合计 {usd}": "Among the filtered: {usd} a day",
  收益估算: "Earnings estimate",
  显示中: "Shown",
  没显示: "Hidden",
  "排名相关 {rho}，{n} 个市场有估算":
    "Rank correlation {rho}; {n} markets estimated",
  "排名相关 {rho}，不到 0.6": "Rank correlation {rho}, below 0.6",
  盘口读数旧了: "Book reading is old",
  能核对的市场不够: "Too few markets to check",
  还没读过盘口: "No book read yet",

  // -------- 表
  每日奖励: "Daily reward",
  "这个市场每天发给挂单的人的奖励合计（美元），按每分钟抽样的挂单得分分给所有人。Polymarket 的奖励列表给的。":
    "What this market pays makers each day (USD), split among everyone by the score of their resting orders, sampled every minute. From Polymarket's rewards list.",
  最大价差: "Max spread",
  "挂单离中间价在这个距离以内才计分（美分），越近分越高：离中间价 s、最大价差 v，一张单的分是 ((v − s) / v)² × 份数。":
    "Orders score only within this distance of the midpoint (cents), and score more the closer they are: at distance s with max spread v, an order scores ((v − s) / v)² × size.",
  最小份数: "Min size",
  "一张挂单至少这么多份才计分。":
    "An order needs at least this many shares to score.",
  官方竞争度: "Competitiveness",
  "Polymarket 给的 market_competitiveness，口径没公开：数越大，中间价附近够格的挂单越多，越难分到。0 是上游读到的那一刻没有够格的挂单。":
    "Polymarket's market_competitiveness; how it is computed is not published. The higher it is, the more qualifying orders sit near the midpoint and the harder it is to earn a share. 0 means none qualified when Polymarket read it.",
  估算日收益: "Est. per day",
  "在中间价上下 1¢ 各挂 $500（Yes 的买单和 No 的买单，共 $1,000），按这一刻的盘口和官方公式，每天大概分到多少。只算每日奖励前 200 的市场；盘口在变、别人也会进来，实际所得通常更少。":
    "Roughly what $500 on each side 1¢ from the midpoint (a Yes bid and a No bid, $1,000 in all) would earn a day, from the current order book and the official formula. Only for the 200 largest daily rewards; books change and others join, so actual earnings are usually lower.",
  "$500 只在一边够最小份数：中间价在 10¢–90¢ 之间，官方规则按三分之一算；在这之外一分不得。":
    "$500 meets the min size on one side only: with the midpoint between 10¢ and 90¢ the official rules count a third; outside that range it earns nothing.",
  只一边计分: "One side scores",
  "没有估算：不在每日奖励前 200（只读这些市场的盘口），或盘口读数旧了、有一边没人挂单。":
    "No estimate: not among the 200 largest daily rewards (only their order books are read), or the book reading is old, or one side has no orders.",
  估算年化: "Est. APR",
  "估算日收益 × 365 ÷ $1,000 本金。只按这一刻的盘口，不是承诺的收益。":
    "Estimated daily earnings × 365 ÷ $1,000 of capital. From the current book only; not a promised return.",
  当前价差: "Spread",
  "奖励列表那一轮上游给的买一卖一价差。":
    "The bid-ask spread Polymarket gave in that round of the rewards list.",
  "第一个结果的价，奖励列表那一轮上游给的。中间价在 10¢–90¢ 之外，只挂一边不计分。":
    "The first outcome's price from that round of the rewards list. With the midpoint outside 10¢–90¢, one-sided orders do not score.",
  "市场写明的截止日，按你这台设备的时区写。":
    "The market's stated end date, in this device's time zone.",
  每日奖励至少: "Daily reward at least",
  "${n} 以上": "${n}+",
  "还没读到过奖励列表：引擎启动后半小时内跑第一轮，之后每 30 分钟一轮。":
    "The rewards list has not been read yet: the engine runs the first round within half an hour of starting, then every 30 minutes.",
  "筛出来的市场里没有符合这一档每日奖励的。":
    "None of the filtered markets pay this much a day.",
  "没有每日奖励在这一档以上的市场。": "No market pays this much a day.",

  // -------- 页脚
  "奖励列表 {ago}读的（每 30 分钟一轮）：每天 ≥ $1 的市场 {n} 个，每天合计 {usd}。":
    "Rewards list read {ago} (every 30 minutes): {n} markets paying $1 a day or more, {usd} a day in all.",
  "估算：在中间价上下 1¢ 各挂 $500（共 $1,000），按这一刻的盘口和官方公式算分到的份额，只读每日奖励前 200 的市场的盘口，每 30 分钟一次。用盘口算出的竞争度和 Polymarket 给的竞争度，在前 100 个市场上排名相关 {rho}（{n} 个市场），过了 0.6 的门槛。":
    "Estimate: the share earned by $500 on each side 1¢ from the midpoint ($1,000 in all), from the current order book and the official formula; only the books of the 200 largest daily rewards are read, every 30 minutes. Competitiveness computed from the books and Polymarket's own figure have a rank correlation of {rho} over the top 100 markets ({n} markets), above the 0.6 bar.",
  "收益估算没显示：还没读过盘口。引擎每 30 分钟读一次每日奖励前 200 的市场的盘口。":
    "Earnings estimate hidden: no order book read yet. The engine reads the books of the 200 largest daily rewards every 30 minutes.",
  "收益估算没显示：这一轮盘口和官方竞争度都有读数的市场只有 {n} 个，不够 30 个，没法核对估算准不准。":
    "Earnings estimate hidden: only {n} markets had both a book reading and Polymarket's competitiveness this round, fewer than 30, too few to check the estimate.",
  "收益估算没显示：用盘口按官方公式算出的竞争度，和 Polymarket 给的竞争度在前 100 个市场上排名相关只有 {rho}（{n} 个市场），不到 0.6，估算不可信。":
    "Earnings estimate hidden: competitiveness computed from the books with the official formula and Polymarket's own figure have a rank correlation of only {rho} over the top 100 markets ({n} markets), below 0.6, so the estimate cannot be trusted.",
  "收益估算没显示：盘口读数停在 {time}，超过 100 分钟没更新。":
    "Earnings estimate hidden: the last book reading was at {time}, more than 100 minutes ago.",
  "「—」是没有读数，不是 0。每日奖励、最大价差、最小份数、竞争度、价差、现价、24 小时成交都是奖励列表那一轮 Polymarket 给的数。":
    "“—” means no reading, not 0. Daily reward, max spread, min size, competitiveness, spread, price and 24h volume are Polymarket's figures from that round of the rewards list.",

  // -------- 市场卡
  "这个市场也开了持仓奖励：按持仓市值给年化收益（Polymarket 12-09 起是 5%，会调整）。":
    "This market also pays holding rewards: an annual yield on the value of positions held (5% since Polymarket's 12-09 change; it can change).",
  "每天 {usd}，挂单离中间价 {spread} 以内、每张至少 {size} 份才计分；在 {n} 个有奖励的市场里排第 {rank}。":
    "{usd} a day; orders score within {spread} of the midpoint and with at least {size} shares; ranked {rank} of {n} markets with rewards.",
  "官方竞争度：上游没给。": "Competitiveness: not given by Polymarket.",
  "官方竞争度 {comp}：数越大，中间价附近够格的挂单越多，越难分到。":
    "Competitiveness {comp}: the higher it is, the more qualifying orders sit near the midpoint and the harder it is to earn a share.",
  "估算：在中间价上下 {off} 各挂 ${usd}，按 {time} 的盘口，每天约分到 {daily}（年化 {apr}）。":
    "Estimate: ${usd} on each side {off} from the midpoint would earn about {daily} a day ({apr} APR) on the book read at {time}.",
  "只有一边够最小份数，按官方规则算三分之一。":
    "Only one side meets the min size, so the official rules count a third.",
  "这两张单会占全体计分的 {share}：够条件的挂单很少，别人一进来，估算会掉很多。":
    "The two orders would hold {share} of all scores: few qualifying orders rest here, so the estimate falls sharply once anyone else joins.",
  "这两张单约占全体计分的 {share}。":
    "The two orders would hold about {share} of all scores.",
  "这两张单占盘口上全体计分的比例。过半是盘口薄：够条件的挂单很少，别人一进来，估算会掉很多。":
    "The two orders' share of all scores on the book. Above half the book is thin: few qualifying orders rest there, so the estimate falls sharply once anyone else joins.",
  盘口薄: "Thin book",
  "两张单会占全体计分的一半以上：够条件的挂单很少，别人一进来，这个年化会掉很多。":
    "The two orders would hold more than half of all scores: few qualifying orders rest here, so this rate falls sharply once anyone else joins.",
  "占全体 {share}": "{share} of all",
  "估算：本站每轮只读每日奖励前 200 的市场的盘口，这个市场现在没有能用的读数。":
    "Estimate: each round this site reads the order books of only the 200 largest daily rewards, and has no usable reading for this market now.",
  "估算暂不显示：用盘口算出的竞争度和官方竞争度对不上，原因写在流动性奖励页的页脚。":
    "Estimate hidden for now: competitiveness computed from the books does not agree with Polymarket's figure; the reason is in the footer of the liquidity rewards page.",
  "奖励列表超过 100 分钟没更新":
    "Rewards list not updated for over 100 minutes",
  看全部有奖励的市场: "All markets with rewards",
  "研究读数，不是做市建议：挂单会被成交，价格变动的亏损可能比奖励大得多。":
    "Research readings, not market-making advice: resting orders get filled, and price moves can cost far more than the rewards.",
};
