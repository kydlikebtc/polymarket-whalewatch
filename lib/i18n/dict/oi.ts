// 未平仓量页(app/oi/,Coinglass 方向第三期 ⑦ G10–G12,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「未平仓量」「全站未平仓量」「读法」「新钱进场」「只是换手」
// 「资金撤出」「两者都有」「增减 ÷ 成交」「看多久」「全部」「近 7 天」「近 30 天」这些早就在
// 别的分片里了,这里不重复。
// 用词:未平仓量 = open interest,PUSD 总量 = PUSD supply,净变化 = net change,
// 增减 = change,读数 = reading,二元市场 = binary markets,负风险市场 = negative-risk
// markets,全站走势 = site-wide trend。
export const DICT_OI: Record<string, string> = {
  "1 小时前": "1 hour ago",
  "4 小时前": "4 hours ago",
  "24 小时前": "24 hours ago",
  "7 天前": "7 days ago",
  "近 24 小时": "24 hours",
  "这一段这个市场的成交额：行情快照里的累计成交（Polymarket 给的数，所有成交，不只是大单）两头相减，一头在最新读数那一刻，一头在 {w}，各取 10 分钟以内最近的一轮快照。":
    "This market's volume over the span: the cumulative volume in the market snapshot (Polymarket's figure, every trade, not only large ones) at one end minus the other, one end at the latest reading and the other {w}, each from the nearest snapshot round within 10 minutes.",
  "第一个结果的价格（0–100¢，也就是市场给的概率），行情快照最新一轮。多数市场第一个结果是 Yes；不是 Yes 的，价格下面写着是哪个结果。":
    "The price of the first outcome (0–100¢, the market's probability) in the newest snapshot round. For most markets the first outcome is Yes; when it is not, the outcome is named under the price.",
  "这个市场最新一次读到的未平仓量（本站每小时给成交前 500 名各读一次）。二元市场的未平仓量就是还开着的完整仓份数，不随价格动。":
    "The newest open-interest reading for this market (this site reads the 500 most traded markets once an hour). In a binary market open interest is the number of full sets still open, so it does not move with the price.",
  "读于 {time}": "Read at {time}",
  "{w} 增减": "{w} change",
  "最新读数减去 {w}那一小时的读数。那一小时本站没读到这个市场（当时不在前 500 名，或者没读成）是「—」。":
    "The latest reading minus the reading from the hour {w}. “—” when this site did not read the market in that hour (it was not in the top 500 then, or the read failed).",
  "{w}是 {v}": "{w}: {v}",
  "增减 %": "Change %",
  "增减占 {w}那个读数的比例。":
    "The change as a share of the reading from {w}.",
  "{w} 成交": "{w} volume",
  "成交不到 {v} 的不算比值（分母太小）。撮合新开一份仓时成交只按一边记，所以比值可能超过 100%。":
    "No ratio when volume is under {v} (too small a base). When a match opens a new full set the trade is counted on one side only, so the ratio can exceed 100%.",
  "还没有市场的未平仓量读数。引擎每小时给成交前 500 名的市场各读一次，第一轮读完以后这里就有了。":
    "No market open-interest readings yet. The engine reads the 500 most traded markets once an hour; they appear here after the first pass.",
  "还没有 {w}的读数可比": "No reading from {w} to compare with yet",
  "和 {time} 那一格比：{v}": "Compared with the reading at {time}: {v}",
  "较 {w}": "vs {w}",
  "（筛过的）": " (filtered)",
  "时间窗：指标条上的增减、按品类和市场表看多久（和多久以前的读数比）。走势图有自己的区间切换，不跟它走。":
    "Window: how far back the changes on the figures strip, the category table and the market table look (which earlier reading they compare with). The charts have their own span switch and do not follow it.",
  "品类：市场表和指标条里的市场合计只算这个品类的市场。全站未平仓量、PUSD 总量说的是全站，按品类那张表列的一直是全部品类。品类下拉里的数是市场个数。":
    "Category: the market table and the market totals on the figures strip count only markets in this category. Site-wide open interest and the PUSD supply describe the whole site, and the by-category table always lists every category. The numbers in the category menu are market counts.",
  "「只看自选」：只管市场表和指标条里的市场合计。自选只存在这台设备的浏览器里，不上传。":
    "“Watchlist only” applies only to the market table and the market totals on the figures strip. The watchlist lives in this device's browser and is never uploaded.",
  "最小金额这一页没有：未平仓量不按单笔金额分，成交也是所有成交。":
    "There is no minimum size on this page: open interest is not split by trade size, and volume counts every trade.",
  "未平仓量是还留在市场里的钱。全站的数是 Polymarket 给的，本站每 10 分钟读一次存下来；上游只给现在，所以走势从本站开始记录的那一刻起。":
    "Open interest is the money still sitting in markets. The site-wide figure is Polymarket's, read and stored by this site every 10 minutes; upstream gives only the present, so the trend starts when this site started recording.",
  "市场：本站每小时给成交前 500 名的市场各读一次未平仓量。负风险市场（一个事件下几个互斥的结果）的读数会跟着价格动，不能拿来比增减，这一页不列；短周期盘不读。":
    "Markets: this site reads open interest for the 500 most traded markets once an hour. Negative-risk markets (several mutually exclusive outcomes under one event) have readings that move with the price and cannot be compared over time, so this page leaves them out; short-window markets are not read.",
  "新钱还是换手：这一段未平仓量的增减和同一段的成交比，和市场脉搏的未平仓量榜是同四种读法、同几条线；那边按天、成交只算单笔 ≥$2k 的，这边按小时、成交是所有成交。":
    "New money or changing hands: the change in open interest over the span against the volume over the same span, with the same four readings and the same lines as the open-interest board on Market Pulse. That board works by day and counts only trades of $2k or more; this page works by hour and counts every trade.",
  "还留在 Polymarket 里的钱：全站未平仓量和 PUSD 总量怎么走、每天进出多少，前 500 个市场里哪些在进钱、哪些在撤钱，是新钱进场还是只是换手。":
    "The money still sitting in Polymarket: how site-wide open interest and the PUSD supply move and how much comes in or goes out each day, and which of the 500 most traded markets are taking money in or letting it out, as new money or just changing hands.",
  "全站读数停在 {time}（{ago}），超过 40 分钟没有新的读数；下面是那一刻的数，恢复之后会自己接上。":
    "Site-wide readings stopped at {time} ({ago}), with nothing new for over 40 minutes; the figures below are from that moment and will pick up again once readings resume.",
  "市场的未平仓量停在 {time}（{ago}），超过 90 分钟没有新的读数；读数旧过 2.5 小时的市场不再列。":
    "Market open interest stopped at {time} ({ago}), with nothing new for over 90 minutes; markets whose reading is more than 2.5 hours old are no longer listed.",
  未平仓量指标: "Open-interest figures",
  "PUSD 总量": "PUSD supply",
  "PUSD 总量近 24 小时的走势": "PUSD supply over the last 24 hours",
  "Polymarket 的美元抵押代币在链上一共有多少（totalSupply），每 10 分钟读一次。":
    "How much of Polymarket's dollar collateral token exists on chain (totalSupply), read every 10 minutes.",
  列出的二元市场: "Binary markets listed",
  没有读数新鲜的市场: "No markets with a fresh reading",
  "未平仓量 {v}，是全站的 {p}": "Open interest {v}, {p} of the site",
  "未平仓量 {v}": "Open interest {v}",
  "另有 {n} 个负风险市场没列": "{n} negative-risk markets not listed",
  "这些市场 {w} 增减": "These markets, {w} change",
  "新钱进场 {a} 个 · 资金撤出 {b} 个 · 只是换手 {c} 个":
    "New money {a} · Money out {b} · Changing hands {c}",
  市场的未平仓量: "Market open interest",
  "成交前 500 名里、最近 2.5 小时内读到过未平仓量的二元市场，一行一个。增减是最新读数减去 {w}那一小时的读数；成交是同一段 Polymarket 记的成交额（所有成交）。":
    "One row per binary market among the 500 most traded with an open-interest reading in the last 2.5 hours. The change is the latest reading minus the reading from the hour {w}; volume is what Polymarket recorded over the same span (every trade).",
  "读法：增减 ÷ 成交 ≥ {hi} 记新钱进场（钱是新开仓进来的），≤ −{hi} 记资金撤出，在 ±{lo} 以内记只是换手（成交了，但钱没多没少），其余记两者都有；成交不到 {v} 的，增减至少 {c} 才按方向记。成交不知道（快照缺了一头）就不判。":
    "Readings: change ÷ volume ≥ {hi} is new money (the money came in as new positions), ≤ −{hi} is money out, within ±{lo} is changing hands (there was trading, but no more or less money), and anything else is mixed; with volume under {v}, a change of at least {c} is read by its direction. When the volume is unknown (the snapshot is missing one end) there is no reading.",
  "做市商用抵押金拆出来的库存也算未平仓量：涨了说明有钱锁进来了，不说明有人在押哪一边。":
    "Inventory that market makers split from collateral counts as open interest too: a rise means money was locked in, not that anyone is betting on a side.",
  "「—」是没有读数，不是 0：{w}那一小时本站没读到这个市场，或者那一段的快照缺了一头。":
    "“—” means no reading, not 0: this site did not read the market in the hour {w}, or the snapshot for that span is missing one end.",
  "另有 {n} 个负风险市场（读数合计 {v}）没列：它们的读数跟着价格动。":
    "{n} negative-risk markets (readings totalling {v}) are not listed: their readings move with the price.",
  "市场的读数最近一次是 {time}（{ago}）。":
    "The newest market reading was at {time} ({ago}).",
  "本站从 {date} 起记录，更早的读数上游不给。":
    "This site has been recording since {date}; upstream does not give earlier readings.",
  每小时净变化: "Net change per hour",
  "每天净变化（UTC）": "Net change per day (UTC)",
  每天净变化: "Net change per day",
  "按这台设备的时区（{tz}）分日子。":
    "Days follow this device's time zone ({tz}).",
  "还没有读数。引擎每 10 分钟读一次，第一次读到以后这里就有线了。":
    "No readings yet. The engine reads every 10 minutes, and the line appears after the first reading.",
  "这一段本站没有读数。": "This site has no readings for this span.",
  这一段: "This span",
  "涨 {up} 小时、跌 {down} 小时": "{up} hours up, {down} down",
  "涨 {up} 天、跌 {down} 天": "{up} days up, {down} down",
  "{title}，{range}：{change}。用左右方向键逐段查看。":
    "{title}, {range}: {change}. Use the left and right arrow keys to step through it.",
  "{head}（到现在）": "{head} (so far)",
  这一小时没有读数: "No reading in this hour",
  这一天没有读数: "No reading on this day",
  "这一小时最后一个读数 {v}": "Last reading of the hour {v}",
  "这一天最后一个读数 {v}": "Last reading of the day {v}",
  "上一小时没有读数，算不出增减":
    "No reading in the previous hour, so no change",
  "前一天没有读数，算不出增减": "No reading on the previous day, so no change",
  "较上一小时 {d}": "vs the previous hour {d}",
  "较前一天 {d}": "vs the previous day {d}",
  "柱子是每一段的净变化：这一段最后一个读数减去上一段最后一个读数。「近 24 小时」一小时一根，「近 7 天」「近 30 天」一天一根，按这台设备的时区分日子；「全部」按 UTC 日。缺一头的段不画柱。":
    "Each bar is a period's net change: its last reading minus the previous period's last reading. “24 hours” has one bar per hour; “7 days” and “30 days” have one per day, with days in this device's time zone; “All” uses UTC days. A period missing either end has no bar.",
  全站走势: "Site-wide trend",
  "Polymarket 给的全站未平仓量（还留在全部市场里的钱），本站每 10 分钟读一次存下来。上游只给现在，过去的值问不回来，所以线从本站开始记录的那一刻起。":
    "Polymarket's site-wide open interest (the money still sitting in all its markets), read and stored by this site every 10 minutes. Upstream gives only the present and past values cannot be asked for, so the line starts when this site started recording.",
  "PUSD 是 Polymarket 的美元抵押代币，充值时铸造。总量是它在链上一共有多少（totalSupply，本站每 10 分钟经公共 Polygon RPC 读一次），钱包里没下注的现金和锁在仓位里的抵押金都在里面，所以它的增减大致是平台整体的资金进出；未平仓量只是锁在仓位里的那一部分。":
    "PUSD is Polymarket's dollar collateral token, minted on deposit. The supply is how much of it exists on chain (totalSupply, read by this site every 10 minutes over a public Polygon RPC). It includes both the cash sitting unbet in wallets and the collateral locked in positions, so its changes roughly track money coming into and leaving the platform as a whole; open interest is only the part locked in positions.",
  按品类: "By category",
  "下面那张表里的市场（成交前 500 名里读数新鲜的二元市场）按品类加。占比是占这些市场未平仓量合计的比例，不是占全站。Polymarket 没有给品类的市场归在「其他」。":
    "The markets in the table below (binary markets among the 500 most traded with a fresh reading), added up by category. The share is of these markets' total open interest, not of the whole site. Markets Polymarket gives no category go under “Other”.",
  "增减只加有 {ago}读数的市场，市场数下面写着几个；新钱进场、资金撤出是这些市场里各有几个是这种读法（读法见下面那张表的口径）。":
    "The change adds up only markets with a reading from {ago}, and how many there are is shown under the market count; New money and Money out count how many of these markets have that reading (see the method note on the table below).",
  "点品类的名字，指标条里的市场合计和下面的表就只看这个品类，和在顶上的筛选条里选是一回事；再点一次回到全部品类。这张表自己不跟筛选走。":
    "Click a category name and the market totals on the figures strip and the table below show only that category, the same as picking it in the filter bar at the top; click again to go back to all categories. This table itself does not follow the filter.",
  "还没有市场的未平仓量读数。": "No market open-interest readings yet.",
  "{n} 个市场，{m} 个可比": "{n} markets, {m} comparable",
  "这一页不发告警、不进战绩，也不改任何公开数字。想在未平仓量变动时收到通知：点「未平仓量提醒」，在「我的 → 监控规则」设一条个人规则（行情提醒，同样不是信号）。":
    "This page sends no alerts, is not part of any record and changes no public number. To be told when open interest moves, click “OI alert” and set up a personal rule under Me → Monitoring (a market alert, not a signal either).",
  "24h 走势": "24h trend",
  "近 24 小时每个整点本站读到的未平仓量，最后一个点是最新读数。只看形状：涨了是绿线、跌了是红线；那个整点没读到画成断开，本站开始读这个市场以前没有线。":
    "Open interest this site read at each hour of the last 24 hours, ending with the newest reading. It shows the shape only: a green line went up, a red one went down; an hour with no reading is a gap, and there is no line before this site began reading the market.",
  "近 24 小时未平仓量走势": "Open interest over the last 24 hours",
};
