// 资金流向页(app/flow/,Coinglass 方向第三期 ⑧ G14、G15,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「{n} 笔」「重试」「读取中…」「看多久」「近 24 小时」「近 7 天」
// 「近 30 天」「全部」「净买入」「聪明钱持仓」「搜市场、事件或 slug」这些早就在别的分片里了,
// 这里不重复。
// 用词:资金流向 = Money flow,大单 = large trades,主动买入 / 卖出 = taker buys / sells,
// 净买入 = net buys,净流 = net flow,买入占比 = buy share,聪明钱 = smart money,新钱包 =
// fresh wallets,多空比 = Long/short(切换按钮上的字,要短),第一个结果 = first outcome,
// 读全 = read in full,快照字典 = snapshot dictionary,短周期涨跌盘 = short-window up/down
// markets,前 100 名持有人 = top 100 holders,指标条 = figures strip。
export const DICT_FLOW: Record<string, string> = {
  资金流向: "Money flow",
  多空比: "Long/short",
  资金流向指标: "Money flow figures",
  "大单的钱往哪去：全站的主动买入和卖出怎么走，聪明钱和新钱包在买还是在卖，哪些品类、哪些市场在进钱，两边各押了多少。":
    "Where large-trade money goes: how taker buying and selling moves across the site, whether smart money and fresh wallets are buying or selling, which categories and markets take money in, and how much sits on each side.",
  "数来自本站每 5 分钟读一次的大单成交（单笔 ≥ {usd}，近 6 小时的窗口），按小时、市场和金额档存下来，不存逐笔。比 {usd} 小的成交不在里面，所以这里说的是大单，不是全部成交。":
    "From the large trades this site reads every 5 minutes (fills of {usd} or more, a 6-hour window), stored by hour, market and size tier; individual fills are not kept. Fills under {usd} are not included, so this page is about large trades, not all trading.",
  "买、卖是吃单一方做了什么：主动买入是有人吃掉卖单开仓或加仓，主动卖出是在平仓或减仓。买第一个结果、卖第二个结果算流向第一个结果，反过来算流向第二个结果。":
    "Buy and sell describe what the taker did: a taker buy is someone taking asks to open or add to a position, a taker sell is someone closing or trimming one. Buying the first outcome or selling the second counts as flow to the first outcome; the reverse counts as flow to the second.",
  "聪明钱是本站聪明钱池里的钱包（做市商除外），新钱包是第一笔活动不到 7 天的钱包；这两层是叠在大单上面的，同一笔成交也算在大单里，三层不能相加。":
    "Smart money is the wallets in this site's smart-money pool (market makers excluded); fresh wallets are wallets whose first activity was under 7 days before the trade. Both layers sit on top of large trades: the same fill also counts as a large trade, so the three layers do not add up.",
  "只算读全了的整点小时：整点过后的下一轮才读全上一小时，所以最新的数到上一个整点为止。":
    "Only hours read in full count: an hour is complete once the first round after the top of the hour has read it, so the newest numbers end at the last top of the hour.",
  "时间窗：指标条、按品类和市场表看多久，到最近一个读全的整点小时为止往回数。走势图有自己的区间切换，不跟它走。":
    "Time window: the span for the figures strip, the category table and the market table, counted back from the last hour read in full. The chart has its own range switch and ignores it.",
  "最小金额：大单那一层单笔多少钱起（指标条、走势图的「大单」、按品类和市场表的大单几列）。聪明钱、新钱包两层一直按单笔 ≥ {usd} 算。":
    "Minimum size: the smallest fill in the large-trade layer (the figures strip, the chart's “Large trades”, and the large-trade columns of the category and market tables). The smart-money and fresh-wallet layers always count fills of {usd} or more.",
  "品类：只管市场表。指标条和走势图说的是全站，按品类那张表列的一直是全部品类。品类下拉里的数是市场个数。":
    "Category applies only to the market table. The figures strip and the chart cover the whole site, and the category table always lists every category. The number in the category menu is the market count.",
  "「只看自选」：只管市场表。自选只存在这台设备的浏览器里，不上传。":
    "“Watchlist only” applies only to the market table. The watchlist lives in this device's browser and is never uploaded.",
  "大单资金流停在 {time}（{ago}），超过 90 分钟没有读全新的整点小时；下面是那一刻为止的数，恢复之后会自己接上。":
    "Large-trade flow stopped at {time} ({ago}): no new hour has been read in full for over 90 minutes. The numbers below run up to that point and catch up by themselves once it recovers.",
  "这个时间窗里有 {m} 个整点小时没读全（引擎停过，或者成交太密、窗口没盖住），指标条和品类表只算读全了的 {r} 个小时，是下限。":
    "Hours in this window not read in full: {m} (the engine stopped, or trading was so dense the window did not cover them). The figures strip and the category table count only the hours read in full ({r}), so they are lower bounds.",
  "本站从 {time} 起记录大单资金流，这个时间窗里只有 {r} 个小时。":
    "This site has recorded large-trade flow since {time}, so this window covers only {r}h.",
  "大单买卖 {w}": "Large trades {w}",
  "单笔 ≥ {usd} · {n} 笔": "Fills ≥ {usd} · {n} fills",
  "大单买入占比 {w}": "Large-trade buy share {w}",
  "聪明钱净买入 {w}": "Smart money net buys {w}",
  "新钱包净买入 {w}": "Fresh wallets net buys {w}",
  还没有读全的小时: "No hour read in full yet",
  "买入 {b} · 卖出 {s} · {n} 笔": "Buys {b} · sells {s} · {n} fills",
  "买入比卖出多 {v}": "{v} more bought than sold",
  "卖出比买入多 {v}": "{v} more sold than bought",
  买卖持平: "Buys and sells even",

  // 走势图(app/flow/FlowChart.tsx)
  全站买卖走势: "Site-wide buys and sells",
  看哪一层: "Which layer",
  "大单的主动买卖（单笔 ≥ {usd}）":
    "Large taker buys and sells (fills ≥ {usd})",
  "聪明钱的主动买卖（单笔 ≥ {usd}）":
    "Smart-money taker buys and sells (fills ≥ {usd})",
  "新钱包的主动买卖（单笔 ≥ {usd}）":
    "Fresh-wallet taker buys and sells (fills ≥ {usd})",
  "全站所有市场（连不在快照字典里的小市场和短周期涨跌盘）的大单成交，本站每 5 分钟读一次、按小时存下来。买入、卖出是吃单一方做了什么：主动买入是有人吃掉卖单开仓或加仓，主动卖出是在平仓或减仓。":
    "Large trades in every market on the site (smaller markets outside the snapshot dictionary and short-window up/down markets included), read every 5 minutes and stored by the hour. Buy and sell describe what the taker did: a taker buy is someone taking asks to open or add to a position, a taker sell is someone closing or trimming one.",
  "大单那一层跟着顶上筛选条的最小金额走；聪明钱、新钱包两层一直按单笔 ≥ {usd} 算。三层是叠着的：聪明钱、新钱包的成交也在大单里，不能相加。":
    "The large-trade layer follows the minimum size in the filter bar at the top; the smart-money and fresh-wallet layers always count fills of {usd} or more. The layers overlap: smart-money and fresh-wallet fills are also large trades, so do not add them up.",
  "只画读全了的整点小时，最右边一根到上一个读全的整点为止。「近 24 小时」「近 7 天」一小时一根，「近 30 天」一天一根，按这台设备的时区分日子；「全部」按 UTC 日。没读全的小时不画；有几个小时没读全的那一天，和还没过完的最后一天，画浅一点（数是下限）。":
    "Only hours read in full are drawn, and the rightmost bar ends at the last hour read in full. “24 hours” and “7 days” draw a bar per hour, “30 days” a bar per day, with days split in this device's time zone; “All” uses UTC days. Hours not read in full are left out; a day with some hours missing, and the last day while it is not over yet, are drawn lighter (their numbers are a lower bound).",
  "还没有读全的整点小时。引擎每 5 分钟读一次大单成交，整点过后的下一轮读全上一小时，这里就有柱了。":
    "No hour has been read in full yet. The engine reads large trades every 5 minutes, and the first round after the top of the hour completes the previous hour; bars show up here after that.",
  "本站从 {date} 起记录，更早的成交没有存。":
    "This site has recorded since {date}; earlier trades were not stored.",
  "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全，或者还没过完。":
    "Green bars going up are taker buys, red bars going down are taker sells; a lighter bar is a lower bound: it has hours not read in full, or the period is not over yet.",
  "绿柱往上是主动买入，红柱往下是主动卖出。":
    "Green bars going up are taker buys, red bars going down are taker sells.",
  "{head}（到 {time}）": "{head} (to {time})",
  "这一段本站没有读全的小时。": "No hour in this span was read in full.",
  "买入 {b} · 卖出 {s}": "Buys {b} · sells {s}",
  "买入 {b}，卖出 {s}": "buys {b}, sells {s}",
  "（买入占 {p}，{n} 笔）": "({p} buys, {n} fills)",
  "买多于卖 {up} 小时、卖多于买 {down} 小时":
    "Hours with more buying: {up}, with more selling: {down}",
  "买多于卖 {up} 天、卖多于买 {down} 天":
    "Days with more buying: {up}, with more selling: {down}",
  "有 {m} 个小时没读全，数是下限":
    "Hours not read in full: {m}, so this is a lower bound",
  "{title}，{range}：买入 {b}，卖出 {s}。下面一格是这一段的累计净买入。用左右方向键逐段查看。":
    "{title}, {range}: buys {b}, sells {s}. The panel underneath is the running net buying over the range. Use the left and right arrow keys to step through it.",
  本站这时候还没开始记录: "This site was not recording yet",
  "这一小时没读全，不知道": "This hour was not read in full, so it is unknown",
  "这一天的小时都没读全，不知道":
    "No hour of this day was read in full, so it is unknown",
  "买入占 {p}": "{p} buys",
  "读全了 {r} / {n} 个小时，数是下限":
    "{r} of {n} hours read in full, so this is a lower bound",
  "本站 {time} 才开始记录": "This site started recording at {time}",

  // 按品类(app/flow/FlowCategoryPanel.tsx)
  "下面那张表里的市场（这一轮行情快照的成交前 1,000 名，短周期涨跌盘除外）按品类加，只加这一段有成交的。大单买卖下面的百分比是占全站大单买卖的比例；Polymarket 没有给品类的市场归在「其他」。":
    "The markets in the table below (the 1,000 most traded in this snapshot round, short-window up/down markets excluded) added up by category, counting only those that traded in this span. The percentage under large trades is the share of all large trades on the site; markets Polymarket gives no category go under “Other”.",
  "表脚是没列进市场表的几份：这一段掉出了前 1,000 名的市场、从没进过前 1,000 名的小市场（不在本站的快照字典里，只有合计）、短周期涨跌盘（只有合计），最后一行是全站。逐行四舍五入，加起来可能差几美元。":
    "The footer holds what the market table leaves out: markets that dropped out of the top 1,000 during this span, smaller markets that never made the top 1,000 (not in this site's snapshot dictionary, totals only) and short-window up/down markets (totals only); the last row is the whole site. Each row is rounded on its own, so the sums can be a few dollars off.",
  "净买入是主动买入减主动卖出：正数是这一段开仓、加仓的多，负数是平仓、减仓的多。聪明钱、新钱包两列按单笔 ≥ {usd} 算，不跟最小金额走。":
    "Net buys are taker buys minus taker sells: positive means more opening and adding in this span, negative means more closing and trimming. The smart-money and fresh-wallet columns count fills of {usd} or more and ignore the minimum size.",
  "点品类的名字，下面的市场表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走。":
    "Click a category name and the market table below shows only that category, the same as picking it in the filter bar at the top; click it again to go back to all categories. This table itself ignores the filter.",
  "这一段还没有读全的大单成交。":
    "No large trades read in full for this span yet.",
  买入占比: "Buy share",
  聪明钱净买入: "Smart money net buys",
  新钱包净买入: "Fresh wallets net buys",
  "掉出前 1,000 名的市场（{n} 个）": "Markets out of the top 1,000 ({n})",
  不在快照字典里的小市场: "Smaller markets outside the snapshot dictionary",
  短周期涨跌盘: "Short-window up/down markets",
  全站: "Whole site",

  // 市场表
  市场表看哪一种: "Market table view",
  市场的大单资金流向: "Large-trade flow by market",
  市场的多空比: "Long/short by market",
  "第一个结果的价格（0–100¢，也就是市场给的概率），行情快照最新一轮。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。这一页说的「第一个结果」就是它。":
    "The price of the first outcome (0–100¢, the market's probability) in the newest snapshot round. For most markets the first outcome is Yes; when it is not, the outcome is named under the price. “First outcome” on this page means this one.",
  "流向 {o0} {a} · 流向 {o1} {b} · {n} 笔":
    "To {o0} {a} · to {o1} {b} · {n} fills",
  "大单净流 {w}": "Net flow {w}",
  "这一段单笔 {usd} 以上的主动成交：买第一个结果、卖第二个结果算流向第一个结果，反过来算流向第二个结果。正数是净流向第一个结果（价格那一列的结果，多数是 Yes）。":
    "Taker fills of {usd} or more in this span: buying the first outcome or selling the second counts as flow to the first outcome, the reverse as flow to the second. Positive means net flow to the first outcome (the one in the price column, usually Yes).",
  "这一段单笔 {usd} 以上的主动成交合计（买入加卖出），下面是笔数。市场进本站快照字典以前的成交分不出来，这样的市场下面写着只算了几个小时。":
    "Taker fills of {usd} or more in this span added up (buys plus sells), with the fill count below. Trades from before a market entered this site's snapshot dictionary cannot be told apart, so such markets say how many hours they cover.",
  "只算了 {h} 小时": "only {h}h counted",
  "大单买入 {w}": "Large buys {w}",
  "这一段单笔 {usd} 以上、吃单一方是买入的成交（两个结果加起来）。":
    "Fills of {usd} or more in this span where the taker bought (both outcomes together).",
  "大单卖出 {w}": "Large sells {w}",
  "这一段单笔 {usd} 以上、吃单一方是卖出的成交（两个结果加起来）。":
    "Fills of {usd} or more in this span where the taker sold (both outcomes together).",
  "大单里吃单一方是买入的那部分占多少：高说明这一段开仓、加仓的多，低说明平仓、减仓的多。没有大单是「—」。":
    "The share of large trades where the taker bought: high means more opening and adding in this span, low means more closing and trimming. “—” when there were no large trades.",
  "聪明钱净流 {w}": "Smart money net {w}",
  "本站聪明钱池里的钱包（做市商除外）这一段单笔 {usd} 以上的主动成交，正数是净流向第一个结果。不跟最小金额走。":
    "Taker fills of {usd} or more in this span by wallets in this site's smart-money pool (market makers excluded); positive means net flow to the first outcome. Ignores the minimum size.",
  "新钱包净流 {w}": "Fresh wallets net {w}",
  "第一笔活动不到 7 天的钱包这一段单笔 {usd} 以上的主动成交，正数是净流向第一个结果。只认本站验证过出生时刻的钱包。不跟最小金额走。":
    "Taker fills of {usd} or more in this span by wallets whose first activity was under 7 days before; positive means net flow to the first outcome. Only wallets whose first activity this site has verified count. Ignores the minimum size.",
  "最新一张聪明钱持仓快照里，池内钱包在两边的持仓市值（第一个结果 : 第二个结果），下面是两边各几个钱包。按两边合计排。两边仓位差不多大的对冲钱包不计。":
    "From the newest smart-money holdings snapshot: the market value pool wallets hold on each side (first outcome : second outcome), with the wallets on each side below. Sorts by both sides together. Wallets hedged with similar positions on both sides are left out.",
  "{a} : {b} 个钱包": "{a} : {b} wallets",
  聪明钱占比: "Smart-money share",
  "聪明钱的持仓市值有多少在第一个结果（价格那一列的结果）那边，下面是按人数算的。":
    "How much of smart money's holdings by value sits on the first outcome (the one in the price column), with the share by wallet count below.",
  "按人数 {p}": "{p} by wallets",
  "大单流向占比 {w}": "Large-trade flow share {w}",
  "这一段单笔 {usd} 以上的主动成交里，流向第一个结果（买它，或者卖另一个结果）的占多少，下面是流向两边各多少钱。":
    "Of the taker fills of {usd} or more in this span, the share that flowed to the first outcome (buying it, or selling the other one), with the dollars flowing to each side below.",
  "前 100 名持有人": "Top 100 holders",
  "Polymarket 给的每边前 100 名持有人，按现值第一个结果那边占多少，下面是两边各多少钱。点「读取」才读（一次两个上游请求，和市场卡的持仓透视是同一份），读到的留在这一页上。":
    "Polymarket's top 100 holders on each side: the share of current value on the first outcome, with the dollars on each side below. Read only when you click “Load” (two upstream requests, the same data as the market card's holder view); the result stays on this page.",
  "读一次 Polymarket 给的每边前 100 名持有人（两次上游请求）。读到的留在这一页上，刷新页面就没了。":
    "Read Polymarket's top 100 holders on each side once (two upstream requests). The result stays on this page until you reload it.",
  读取: "Load",
  "读得太勤了，稍后再试": "Too many reads, try again shortly",
  没读到: "Couldn't load",
  "前 100 名持有人按现值：{o0} {v0}（{n0} 个钱包），{o1} {v1}（{n1} 个钱包）。{time} 读的。":
    "Top 100 holders by current value: {o0} {v0} ({n0} wallets), {o1} {v1} ({n1} wallets). Read at {time}.",
  "还没有读全的整点小时。引擎每 5 分钟读一次大单成交，整点过后的下一轮读全上一小时，这里就有了。":
    "No hour has been read in full yet. The engine reads large trades every 5 minutes, and the first round after the top of the hour completes the previous hour; this fills in after that.",
  "这一段成交前 1,000 名的市场里没有单笔 {usd} 以上的成交。":
    "None of the 1,000 most traded markets had a fill of {usd} or more in this span.",
  "这一段成交前 1,000 名的市场里没有大单成交，也没有聪明钱持仓的读数。":
    "None of the 1,000 most traded markets had large trades in this span, and none has a smart-money holdings reading.",
  "这一轮行情快照里成交前 1,000 名的市场（短周期涨跌盘除外），这一段有大单成交、或者聪明钱有持仓的，一行一个；「资金流向」只列有成交的。":
    "One row per market among the 1,000 most traded in this snapshot round (short-window up/down markets excluded) that had large trades in this span or is held by smart money; “Money flow” lists only those that traded.",
  "大单净流：买第一个结果、卖第二个结果算流向第一个结果，反过来算流向第二个结果，正数是净流向第一个结果（价格那一列的结果，多数是 Yes）。买入占比是吃单一方在买的那部分。聪明钱、新钱包两列按单笔 ≥ {usd} 算，不跟最小金额走；它们的成交也在大单里，不能相加。":
    "Net flow: buying the first outcome or selling the second counts as flow to the first outcome, the reverse as flow to the second; positive means net flow to the first outcome (the one in the price column, usually Yes). Buy share is the part where the taker bought. The smart-money and fresh-wallet columns count fills of {usd} or more and ignore the minimum size; their fills are also large trades, so do not add them up.",
  "多空比：二元市场里押第一个结果（价格那一列的结果）的算「多」，押第二个结果的算「空」，百分比都是「多」那一边的份额。聪明钱是最新一张持仓快照里池内钱包两边的市值和人数；大单流向是这一段流向第一个结果的那部分；前 100 名持有人点了才读。":
    "Long/short: in a binary market, holding the first outcome (the one in the price column) counts as long and holding the second as short; every percentage is the long side's share. Smart money is the market value and wallet count on each side in the newest pool holdings snapshot; large-trade flow is the part of this span's flow that went to the first outcome; the top 100 holders are read only when you click.",
  "一个市场进本站快照字典以前的成交，记在「不在快照字典里的小市场」那一份里，分不出来；这样的市场成交那一列下面写着只算了几个小时。":
    "Trades from before a market entered this site's snapshot dictionary are counted under “Smaller markets outside the snapshot dictionary” and cannot be told apart; such markets say under their large-trade total how many hours they cover.",
  "「—」是没有读数，不是 0：这个市场进本站快照字典以前的成交分不出来，或者聪明钱持仓快照旧过 3 小时。":
    "“—” means no reading, not 0: this market's trades from before it entered this site's snapshot dictionary cannot be told apart, or the smart-money holdings snapshot is over 3 hours old.",
  "表里这些市场的大单买卖合计 {v}，占全站的 {p}；其余在掉出前 1,000 名的市场、不在快照字典里的小市场和短周期涨跌盘里（见按品类那张表的表脚）。":
    "The markets in the table add up to {v} of large trades, {p} of the site; the rest is in markets that dropped out of the top 1,000, smaller markets outside the snapshot dictionary and short-window up/down markets (see the footer of the category table).",
  "聪明钱持仓快照旧过 3 小时（或者还没有），聪明钱那两列先不给。":
    "The smart-money holdings snapshot is over 3 hours old (or missing), so the two smart-money columns are left empty for now.",
  "数到 {time} 为止（最近一个读全的整点小时）。":
    "Numbers run to {time} (the last hour read in full).",
  "买入占比下面的条：大单里主动买入、卖出各占多少。浅色的条只算了几个小时。":
    "The bar under buy share: how much of the large trades were taker buys and how much were sells. A light bar covers only a few hours.",
  "占比下面的条：两边各占多少。":
    "The bars under the shares: how much is on each side.",
  "第一个结果（价格那一列的结果）":
    "First outcome (the one in the price column)",

  // 累计净买入(图表化 V18,2026-11-13)
  "下面一格是这一段的累计净买入：从左边第一根起，每根的买入减卖出一路加上去，在 0 上面是这一段买得比卖得多。没读全的小时不在柱里，也不算进累计，线在那儿断开。":
    "The panel underneath is the running net buying over the range: starting from the first bar on the left, each bar's buys minus sells added up, so above 0 means more was bought than sold so far. Hours not read in full are not in the bars or in the running total, and the line breaks there.",
  "主动买入（往上）· 主动卖出（往下）": "Taker buys (up) · taker sells (down)",
  这一段累计净买入: "Running net buying",
  "这一段累计 {v}": "Running total {v}",

  // 按品类的每天净流(图表化 V18,2026-11-13)
  "大单每天净买入 · 按品类（单笔 ≥ {min}）":
    "Daily large-trade net buying by category (fills ≥ {min})",
  "大单每天净买入 · 按品类": "Daily large-trade net buying by category",
  "一个 UTC 日一根：那一天单笔不小于最小金额的大单，每个品类主动买入减主动卖出，正的往上堆、负的往下堆。和上面品类表的「净买入」是同一个口径，只是按天分开。市场按它的事件归品类。":
    "One bar per UTC day: that day's large trades of at least the minimum size, taker buys minus taker sells per category, positive stacked up and negative stacked down. It is the same measure as the category table's “Net buy” above, split by day. A market counts in its event's category.",
  "这 30 天大单买卖最多的 4 个品类各占一层，其余品类、没有品类的事件、不在快照字典里的小市场和短周期涨跌盘并成灰色的「其他」，所以几层加起来是全站这一档的净买入。":
    "The 4 categories with the most large-trade buying and selling over these 30 days get a layer each; other categories, events with no category, the smaller markets outside the snapshot dictionary and the short-window up/down markets make up the grey “Other”, so the layers add up to the site-wide net buying at this size.",
  "只算读全了的整点小时：一天里有小时没读全（或者今天还没过完），那根画浅一点，是读到的那些小时的合计；一个读全的小时都没有的那天不画。最小金额跟着筛选条走，时间窗和品类不管它。只是展示，不进信号与战绩。":
    "Only whole hours read in full count: a day with an hour not read in full (or today, which is not over) is drawn lighter and is the sum of the hours that were read; a day with no hour read in full has no bar. The minimum size follows the filter bar; the window and category do not apply. Display only, not part of signals or the track record.",
  "浅色的柱子是下限：那一天有小时没读全，或者还没过完。":
    "Lighter bars are lower bounds: that day has an hour not read in full, or is not over yet.",
  "最后一根到 {time}（UTC）为止。": "The last bar runs to {time} (UTC).",
  "{n} 天合计 {v}": "{n}-day total {v}",
  "大单每天净买入按品类的正负堆叠柱，近 {n} 个 UTC 日，一天一根。用左右方向键逐天查看。":
    "Daily large-trade net buying by category as stacked bars above and below zero, the last {n} UTC days, one bar per day. Use the left and right arrow keys to step through the days.",
  "读全了 {h} / 24 小时，是下限": "{h} of 24 hours read in full, a lower bound",
  // 全站大单按合单(拆单聚合 S24,P22)
  大单口径: "Large-trade basis",
  "{label}。聪明钱、新钱包、品类表和市场表仍按单笔。":
    "{label}. Smart money, fresh wallets, the category table and the market table stay per fill.",
  还没有按合单分过的小时: "No hours split by order yet",
  "合单合计 ≥ {usd} · {n} 张": "Orders ≥ {usd} · {n} orders",
  "按合单：这个时间窗里有 {m} 个整点小时没读全或没按合单分，前两张卡和走势图的大单那一层只算其余 {r} 个小时，是下限。":
    "By order: {m} clock hours in this window were not read in full or not split by order, so the first two cards and the chart's large-trade layer count only the other {r} hours and are lower bounds.",
  "本站从 {time} 起按合单分，这个时间窗里只有 {r} 个小时按合单分过，前两张卡是这几个小时的，是下限。":
    "This site has split by order since {time}; only {r} hours of this window were split by order, so the first two cards cover just those hours and are lower bounds.",
  "还没有按合单分过的小时：引擎换上这一版以后的第一轮就补上最近几个小时。":
    "No hours split by order yet: the first engine round on this version fills in the last few hours.",
  "大单合单的主动买卖（合单合计 ≥ {usd}）":
    "Taker buys and sells of large orders (order total ≥ {usd})",
  "{n} 张合单": "{n} orders",
  "（买入占 {p}，{n} 张）": "({p} buys, {n} orders)",
  "指标条上面可以换成按合单：大单那一层换成同一钱包、同一结果、同一方向的几笔并成的合单，合计不小于最小金额的才算，整张记在第一笔所在的小时，柱下的数是张数。本站开始按合单分以前的小时这一层空着；聪明钱、新钱包两层不分口径。":
    "Above the figures strip you can switch to By order: the large-trade layer then shows orders, fills from the same wallet on the same outcome and side merged into one, counting those whose total is at least the minimum size; a whole order counts in the hour of its first fill, and counts are orders. Hours before this site started splitting by order are empty in this layer; the smart-money and fresh-wallet layers have no order basis.",
  "本站从 {date} 起按合单分，更早的小时这一层空着（按单笔的读数还在）。":
    "This site has split by order since {date}; earlier hours are empty in this layer (the per-fill figures are still there).",
  本站这时候还没按合单分: "This site was not splitting by order yet",
  "本站 {time} 才开始按合单分":
    "This site started splitting by order at {time}",
  "这一段没有按合单分过的小时。": "No hour in this span was split by order.",
  "有 {m} 个小时没读全或没按合单分，数是下限":
    "Hours not read in full or not split by order: {m}, so this is a lower bound",
  "这一小时没读全或没按合单分，不知道":
    "This hour was not read in full or not split by order, so it is unknown",
  "这一天的小时都没读全或没按合单分，不知道":
    "No hour of this day was read in full and split by order, so it is unknown",
  "按合单分了 {r} / {n} 个小时，数是下限":
    "{r} of {n} hours split by order, so this is a lower bound",
  "绿柱往上是主动买入，红柱往下是主动卖出；浅色的柱子是下限：那一段有小时没读全或没按合单分，或者还没过完。":
    "Green bars going up are taker buys, red bars going down are taker sells; a lighter bar is a lower bound: it has hours not read in full or not split by order, or the period is not over yet.",
};
