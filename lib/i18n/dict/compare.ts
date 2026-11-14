// 跨平台价差(app/compare/page.tsx,Coinglass 方向第五期 G18,2026-11-12)的字典分片。键=中文
// 原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「事件」「结果」「截止」「口径」「事件 24h 成交」「研究读数 · 不是
// 建议」这些早就在别的分片里了,这里不重复;「价差」在 markets 分片里是买卖价差(Spread),
// 这一页的列叫「两边价差」(Gap)。
// 用词:两边价差 = gap,中间价 = midpoint,参考价 = indicative(没有挂单时退到展示价或最新
// 成交),挂单 = resting orders,买一 / 卖一 = bid / ask,张 = contracts,结果对 = outcome
// pair,配上 = matched。
export const DICT_COMPARE: Record<string, string> = {
  跨平台价差: "Polymarket vs Kalshi",
  "同一件事在 Polymarket 和 Kalshi 上各是什么价、差多少。Kalshi 的报价取自 Kalshi 公开的行情接口，每一行都链回 Kalshi。":
    "What the same question trades at on Polymarket and on Kalshi, and how far apart the two are. Kalshi quotes come from Kalshi's public market-data API, and every row links back to Kalshi.",
  "价差 = Kalshi 的中间价 − Polymarket 这一边的中间价，1¢ = 1 个百分点。中间价是买一卖一的中点；有一边没挂单，退到展示价（Polymarket）或最新成交（Kalshi），标「参考价」。":
    'Gap = Kalshi\'s midpoint − the midpoint of this Polymarket side, 1¢ = 1 percentage point. The midpoint is halfway between the bid and the ask; when a side has no resting orders it falls back to the displayed price (Polymarket) or the last trade (Kalshi) and is marked "indicative".',
  "两边是按名字自动配的：先配事件，再配结果，配不上的不列。名字像不等于是同一件事：截止时间、结算口径、「至少」还是「恰好」都可能不一样，差超过 10¢ 的多半是这个原因，先去两边核对规则。":
    'The two sides are matched automatically by name: events first, then outcomes, and whatever does not match is left out. Similar names do not make the same question: the end time, the resolution source, or "at least" versus "exactly" can all differ, and that is the usual reason for a gap over 10¢, so check both rule pages first.',
  "Polymarket 一边只看行情快照里的事件（24 小时成交最大的 1,000 个市场，不含短周期盘），按事件成交取前 500 个去配；配上的按成交取前 200 个读 Kalshi 的报价，每 10 分钟一轮，只用 30 分钟以内读到的。":
    "On the Polymarket side only events in the market snapshot count (the 1,000 markets with the most 24-hour volume, without short-window markets); the 500 events with the most volume are matched, and Kalshi quotes are read for the 200 matched events with the most volume, every 10 minutes. Only quotes read in the last 30 minutes are used.",
  "两边的手续费、资金占用、结算时间都不一样，这个差不能直接当成套利。这一页不发告警、不进战绩；Kalshi 的数据只在这一页展示，不进数据接口和 CSV 导出。":
    "Fees, capital lock-up and resolution timing differ between the two, so a gap is not an arbitrage by itself. This page sends no alerts and feeds no track record; Kalshi data is shown on this page only and is not in the data API or the CSV exports.",
  "品类：表和上面的指标只算这个品类的（品类是 Polymarket 的）。品类下拉里的数是这一页列得出来的结果对。":
    "Category: the table and the figures above count only this category (Polymarket's category). The numbers in the category menu are the outcome pairs this page can list.",
  "「只看自选」：只列你自选里的 Polymarket 市场；自选的市场 id 不上传。":
    '"Watchlist only": lists only the Polymarket markets on your watchlist; the market ids on your watchlist are not uploaded.',
  "时间窗和最小金额这一页没有：价差看的是两边现在的报价，不按成交金额筛。":
    "This page has no time window or minimum amount: a gap looks at both sides' current quotes and is not filtered by trade size.",
  "Kalshi：{title} · {sub}": "Kalshi: {title} · {sub}",
  "Kalshi：{title}": "Kalshi: {title}",
  "Kalshi 同名": "Same name on Kalshi",
  "新标签打开 Kalshi 上这个系列的页面":
    "Open this series on Kalshi in a new tab",
  "上面一行是 Polymarket 这一边（Yes/No 市场比的是 Yes，两个结果各有名字的市场比的是这个结果），下面一行是配上的 Kalshi 市场，比的是它的 Yes。":
    "The top line is the Polymarket side (Yes for a Yes/No market, this outcome for a market with two named outcomes); the line below is the matched Kalshi market, compared on its Yes.",
  "Polymarket 这一边的中间价（买一卖一的中点），从行情快照现读。写「参考价」的是这一边没有挂单，用的是展示价或最新成交，不是能成交的价。":
    'The midpoint of this Polymarket side (halfway between bid and ask), read from the market snapshot. "Indicative" means this side has no resting orders and the displayed price or last trade is used, which is not a price you can trade at.',
  参考价: "Indicative",
  "Kalshi 那个市场 Yes 的中间价（买一卖一的中点），本站每 10 分钟读一次，悬停看买一、卖一和读到的时刻。写「参考价」的是没有挂单，用的是最新成交。":
    'The midpoint of that Kalshi market\'s Yes (halfway between bid and ask), read by this site every 10 minutes; hover for the bid, the ask and when it was read. "Indicative" means there are no resting orders and the last trade is used.',
  "买一 {bid} · 卖一 {ask} · 读于 {time}":
    "Bid {bid} · ask {ask} · read {time}",
  两边价差: "Gap",
  "Kalshi 减 Polymarket，1¢ = 1 个百分点；按绝对值排。差超过 10¢ 的多半是两边问的不完全是一件事（截止时间、结算口径、「至少」还是「恰好」），先去两边核对规则。":
    'Kalshi minus Polymarket, 1¢ = 1 percentage point; sorted by size. A gap over 10¢ usually means the two are not asking quite the same question (end time, resolution source, "at least" versus "exactly"), so check both rule pages first.',
  "有一边没有价：算不出价差。": "One side has no price: no gap.",
  "差得多：两边问的可能不完全是一件事，先核对两边的规则。":
    "A wide gap: the two may not be asking quite the same question, so check both rule pages first.",
  先核对规则: "Check rules",
  "Polymarket 上这个事件的 24h 成交（行情快照里这个事件所有市场的合计）。默认按它排，同一个事件的几行排在一起。":
    "The event's 24h volume on Polymarket (the sum over all its markets in the market snapshot). The default sort, which keeps an event's rows together.",
  "市场 24h 成交": "Market 24h vol",
  "Polymarket 上这个市场的 24h 成交。":
    "This market's 24h volume on Polymarket.",
  "Kalshi 24h 成交": "Kalshi 24h vol",
  "Kalshi 这个市场 24h 成交的合约张数（一张到期付 $1），Kalshi 给的。":
    "Contracts traded in this Kalshi market in the last 24 hours (each pays $1 at expiry), as Kalshi reports it.",
  "{n} 张": "{n} contracts",
  "Kalshi 未平仓": "Kalshi open interest",
  "Kalshi 这个市场的未平仓合约张数，Kalshi 给的。":
    "Open contracts in this Kalshi market, as Kalshi reports it.",
  "Polymarket 写明的截止，按你这台设备的时区写；和 Kalshi 的收盘差一天以上时，下面一行写 Kalshi 的。截止不一样，问的可能不是同一件事。":
    "Polymarket's stated end, in this device's time zone; when Kalshi's close is a day or more apart, the line below gives Kalshi's. A different end can mean a different question.",
  "Kalshi 的收盘": "Kalshi close",
  配对: "Match",
  "按名字配的相似度（0 到 1）：先是事件名，再是结果名。两边各只有一个市场的事件直接配上，只有事件的分。":
    "Name similarity of the match (0 to 1): the outcome name, then the event name. Events with a single market on each side are matched directly and only have the event score.",
  各只一个: "One each",
  "结果 {s}": "Outcome {s}",
  "事件 {s}": "Event {s}",
  "Kalshi 的报价还没读到过：引擎启动后几分钟开始翻 Kalshi 的目录（两万多个事件），翻完一遍之后每 10 分钟配对、读一次报价。":
    "No Kalshi quotes read yet: a few minutes after the engine starts it lists Kalshi's catalog (over twenty thousand events), and once the listing is complete it matches and reads quotes every 10 minutes.",
  "最近 30 分钟没有配上、读到报价的市场。":
    "No matched market with a quote in the last 30 minutes.",
  "配上的结果对里，没有符合这些条件的。":
    "No matched outcome pair meets these conditions.",
  看全部结果对: "Show all pairs",
  "筛出来的市场里没有配上 Kalshi 的。":
    "None of the filtered markets is matched to Kalshi.",
  "{c}¢ 以上": "{c}¢ or more",
  "Kalshi：那条循环还没读到过报价（目录里已经有 {n} 个事件，先翻完一遍再配对）。":
    "Kalshi: the loop has not read a quote yet ({n} events in the catalog so far; matching starts once the listing is complete).",
  "Kalshi：那条循环还没读到过报价。":
    "Kalshi: the loop has not read a quote yet.",
  "Kalshi 的报价上一次读到是 {time}（{ago}），超过 40 分钟没更新；30 分钟以前的报价不再列。":
    "Kalshi quotes were last read at {time} ({ago}), over 40 minutes ago; quotes older than 30 minutes are no longer listed.",
  "Kalshi：本站 {ago}读过一轮报价。Polymarket 成交最大的 {pm} 个事件里配上 {pairs} 个，读了其中 {quoted} 个的报价；Kalshi 的目录 {catalog} 个事件。每 10 分钟一轮。":
    "Kalshi: quotes read {ago}. Of the {pm} Polymarket events with the most volume, {pairs} matched and quotes were read for {quoted}; Kalshi's catalog holds {catalog} events. One round every 10 minutes.",
  "Kalshi：本站 {ago}读过一轮报价（每 10 分钟一轮）。":
    "Kalshi: quotes read {ago} (one round every 10 minutes).",
  "行情快照停在 {time}（{ago}），Polymarket 一边是那一刻的价。快照恢复之后这里会自己接上。":
    "The market snapshot stopped at {time} ({ago}); the Polymarket side shows the prices from then. This page picks up again once the snapshot resumes.",
  配上的事件: "Matched events",
  "{n} 对结果": "{n} outcome pairs",
  价差中位数: "Median gap",
  "两边都有价的 {n} 对，按绝对值":
    "Size, over the {n} pairs priced on both sides",
  "差 5¢ 以内": "Within 5¢",
  "占有价的 {pct}": "{pct} of the priced pairs",
  "差超过 10¢": "Over 10¢",
  先核对两边的规则: "Check both rule pages first",
  "一行是一对结果：Polymarket 一个市场的一边，对 Kalshi 一个市场的 Yes。Yes/No 市场比的是 Yes；两个结果各有名字的市场（比如两个选手）两边各配一次。":
    "Each row is an outcome pair: one side of a Polymarket market against the Yes of one Kalshi market. A Yes/No market is compared on Yes; a market with two named outcomes (two fighters, say) is matched once for each side.",
  "配对按名字：先拿事件名配 Kalshi 的事件，再在配上的事件里拿结果名配 Kalshi 的市场，一对一，相似度不够的不配。两边各只有一个市场的事件直接配上。配错、配漏都有可能，以两边的页面为准。":
    "Matching goes by name: the event name is matched to a Kalshi event, then within that event each outcome name is matched to a Kalshi market, one to one, and nothing below the similarity floor is matched. Events with a single market on each side are matched directly. Wrong and missed matches are possible; the two venues' own pages decide.",
  "「两边都有挂单」：两边都有买一和卖一，中间价不是退到参考价算的。价差的档按绝对值算。":
    '"Both books quoted": both sides have a bid and an ask, so neither midpoint falls back to an indicative price. The gap bands go by size.',
  价差至少: "Gap at least",
  "只列两边都有买一和卖一的：没有挂单的一边是参考价，差出来的不一定能成交。":
    "List only pairs with a bid and an ask on both sides: a side without resting orders is an indicative price, and a gap against it may not be tradable.",
  只看两边都有挂单: "Both books quoted",
  "「—」是没有读数，不是 0。「参考价」：那一边没有买一或卖一，用的是展示价（Polymarket）或最新成交（Kalshi），不是能成交的价。":
    '"—" means no reading, not 0. "Indicative": that side has no bid or no ask, so the displayed price (Polymarket) or the last trade (Kalshi) is used, which is not a price you can trade at.',
  "Kalshi 的价格、成交和未平仓取自 Kalshi（kalshi.com）公开的行情接口，以 Kalshi 页面为准。":
    "Kalshi prices, volume and open interest come from Kalshi's (kalshi.com) public market-data API; Kalshi's own pages are authoritative.",
  // 顶上两张图(图表化 V16)
  "Polymarket {pm} · Kalshi {k} · 价差 {g}{ref}":
    "Polymarket {pm} · Kalshi {k} · gap {g}{ref}",
  "（有一边是参考价）": " (one side is indicative)",
  "Kalshi 低 {c}¢ 以上": "Kalshi lower by more than {c}¢",
  "Kalshi 高 {c}¢ 以上": "Kalshi higher by {c}¢ or more",
  "持平，或 Kalshi 高不到 1¢": "Even, or Kalshi higher by under 1¢",
  "Kalshi 低不到 1¢": "Kalshi lower by under 1¢",
  "Kalshi 高 {a}–{b}¢": "Kalshi higher by {a}–{b}¢",
  "Kalshi 低 {a}–{b}¢": "Kalshi lower by {a}–{b}¢",
  "价差最大的 {n} 对": "{n} widest gaps",
  "下面那张表筛完以后两边都有价的结果对里，价差（绝对值）最大的 {n} 对，一样大的按事件成交排。一行一对：蓝点是 Polymarket 这一边的中间价，橙点是 Kalshi 的，连线越长差得越多；右边是 Kalshi − Polymarket。":
    "Of the outcome pairs priced on both sides after the table's filters below, the {n} with the widest gap (absolute value); ties go by event volume. One row per pair: the blue dot is the Polymarket side's midpoint, the orange dot is Kalshi's, and the longer the line the wider the gap; the number on the right is Kalshi − Polymarket.",
  "差得最大的多半不是机会，而是两边说的不是同一件事（截止时间、结算口径、「至少」还是「恰好」），先去两边核对规则。带 * 的有一边没有买一或卖一，用的是参考价。点事件名打开 Polymarket 的市场卡。":
    'The widest gaps are usually not opportunities but two sides asking different questions (deadline, settlement source, "at least" versus "exactly"); check both sides\' rules first. Rows marked * have one side with no bid or no ask, so an indicative price is used. Click an event name to open its Polymarket market card.',
  "* 有一边是参考价（没有买一或卖一），差出来的不一定能成交。":
    "* One side is indicative (no bid or no ask), so the gap may not be tradable.",
  "右边是 Kalshi − Polymarket": "Right column: Kalshi − Polymarket",
  "价差最大的结果对：每行两个点，Polymarket 和 Kalshi 的中间价":
    "Widest-gap outcome pairs: two dots per row, the Polymarket and Kalshi midpoints",
  "没有两边都有价的结果对。": "No outcome pair is priced on both sides.",
  价差分布: "Gap distribution",
  "同一批两边都有价的结果对，按 Kalshi − Polymarket 每 1¢ 一格数有几对，差超过 {e}¢ 的两头各并成一格。柱子挤在 0 附近说明两边大体一致；偏向一边说明那一边整体更贵。价差走势要另存一张表，这一版没有。":
    "The same outcome pairs priced on both sides, counted in 1¢ bins of Kalshi − Polymarket; gaps beyond {e}¢ are folded into one bin at each end. Bars bunched around 0 mean the two sides broadly agree; a lean to one side means that side is pricier overall. A gap trend would need a new stored table, so this version has none.",
  "{n} 对两边都有价": "{n} pairs priced on both sides",
  "价差分布：按 Kalshi − Polymarket 每 1¢ 一格数结果对。用左右方向键逐格查看。":
    "Gap distribution: outcome pairs counted in 1¢ bins of Kalshi − Polymarket. Use the left and right arrow keys to step through the bins.",
  结果对: "Outcome pairs",
};
