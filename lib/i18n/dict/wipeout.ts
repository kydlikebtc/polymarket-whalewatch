// 结算清零页(app/wipeouts/,Coinglass 方向第三期 G26,2026-11-11)的字典分片。
// 键=中文原文,值=英文译文。这里只放别的分片里没有的键:同一个键在两个分片里必须同值
// (lib/i18n/dict.test.ts)。「看多久」「近 24 小时」「近 7 天」「近 30 天」「全部」「按品类」
// 「搜市场、事件或 slug」「研究读数 · 不是信号」这些早就在别的分片里了,这里不重复。
// 用词:结算清零 = settlement wipe-out(页名 Settlement wipe-outs),清零 = wiped out,
// 建仓成本 = entry cost,输的一侧 / 输的一边 = the losing side,名单 = holder list,
// 前 100 名持有人 = top 100 holders,名单满了 = the list was full,没读到名单 = no holder list
// read,下限 = lower bound,两边都有 = Both sides,结算时刻 = settlement time,
// 最近一轮记录 = the latest pass of the record。
export const DICT_WIPEOUT: Record<string, string> = {
  结算清零: "Settlement wipe-outs",
  结算清零指标: "Settlement wipe-out figures",
  结算清零走势: "Wipe-outs over time",
  "每天结算的市场里，押错的一边被清零了多少建仓成本、多少人，哪些品类最多，单笔最大的是谁。":
    "In the markets settling each day, how much entry cost the side that bet wrong lost and how many people held it, which categories lost the most, and who took the largest single loss.",
  "预测市场没有杠杆，也就没有爆仓；最接近的是结算：输的一侧手里的份额一文不值，建仓花的钱归零。这一页就是交易所「爆仓」那一栏的对应物。":
    "Prediction markets have no leverage, so nothing gets liquidated; the closest thing is settlement: the losing side's shares become worthless and the money spent building the position goes to zero. This page is the counterpart of an exchange's liquidations section.",
  "数来自本站引擎每 10 分钟读一次的已结算市场：结算以后读一次输的一侧在 Polymarket 上的前 {cap} 名持有人（份额和建仓成本），记下来。结算后要过 10 分钟到几个小时才记进来，所以最近几个小时的数还会长。":
    "From the settled markets this site's engine reads every 10 minutes: after settlement it reads the losing side's top {cap} holders on Polymarket once (shares and entry cost) and records them. A market is recorded 10 minutes to a few hours after it settles, so the latest few hours keep growing.",
  "名单满 {cap} 人的市场，名单外还有人：人数、份额、成本都是下限，写成「≥」。成本不含手续费；名单没读到的市场是不知道，不是没人。":
    "A market whose list is full at {cap} has holders beyond it: its holders, shares and cost are lower bounds, written with “≥”. Cost excludes fees; a market whose holder list could not be read is unknown, not empty.",
  "只看拿到结算的人：结算前卖掉的、止损的都不在里面；同一个钱包可能在另一侧赚了（对冲、做市）。":
    "Only people who held to settlement: anyone who sold or cut losses before it is not here; the same wallet may have made money on the other side (hedging, market making).",
  "结算清零记录停在 {time}（{ago}），超过 40 分钟没有跑成一轮；下面是那一刻为止的数，恢复之后会自己接上。":
    "The wipe-out record stopped at {time} ({ago}): no pass has completed for over 40 minutes. The figures below run up to that moment and pick up again once it recovers.",
  "这个时间窗里有一段结算没列到（引擎停了太久，已结算列表翻不到那么远）：{from} 到 {to} 之间结算的市场不在表里，合计是下限。":
    "Part of this window was never listed (the engine was down too long for the settled list to reach back that far): markets that settled between {from} and {to} are missing, so the totals are lower bounds.",
  "本站从 {time} 起记录结算清零，这个时间窗里更早结算的市场不在里面。":
    "This site has recorded settlement wipe-outs since {time}; markets in this window that settled earlier are not included.",
  "清零的建仓成本 {w}": "Entry cost wiped out {w}",
  还没有结算清零的记录: "No settlement wipe-outs recorded yet",
  "前一段 {v}": "Previous span {v}",
  前一段本站还没开始记录: "Not yet recorded in the previous span",
  "{n} 人查得到成本": "Cost known for {n} holders",
  "结算的市场 {w}": "Markets settled {w}",
  "累计成交 ≥ {vol} · {n} 个没读到名单":
    "Lifetime volume ≥ {vol} · {n} without a holder list",
  "累计成交 ≥ {vol}": "Lifetime volume ≥ {vol}",
  "被清零的人数 {w}": "Holders wiped out {w}",
  "{n} 个市场名单满 {cap} 人，只算了前 {cap} 名":
    "{n} markets had a full list of {cap}; only the top {cap} are counted",
  "每个市场输的一侧前 {cap} 名": "Top {cap} on each market's losing side",
  "单笔最大的清零 {w}": "Largest single wipe-out {w}",
  这个时间窗里还没有查得到成本的清零:
    "No wipe-out with a known cost in this window yet",
  "这个时间窗里还没有查得到成本的清零。":
    "No wipe-out with a known cost in this window yet.",
  "时间窗：指标条、按品类、单笔最大的清零和市场表看多久，按结算时刻算，到最近一轮记录为止往回数。走势图有自己的区间切换，不跟它走。":
    "Window: how far back the figures, the category table, the largest wipe-outs and the market table look, by settlement time, counting back from the latest pass of the record. The chart has its own range switch and ignores it.",
  "品类：只管市场表。指标条、走势图和单笔最大的清零说的是全站，按品类那张表列的一直是全部品类。品类下拉里的数是这个时间窗里结算了的市场个数。":
    "Category: only the market table. The figures, the chart and the largest wipe-outs cover the whole site, and the category table always lists every category. The numbers in the category menu count the markets that settled in this window.",
  "最小金额：这一页没有成交，不读它。":
    "Minimum size: this page has no trades, so it does not use it.",
  // 走势图
  每天清零的建仓成本: "Entry cost wiped out per day",
  每小时清零的建仓成本: "Entry cost wiped out per hour",
  "每一根是结算时刻落在这一段里的市场（累计成交 ≥ {vol}），输的一侧在上游前 {cap} 名持有人里查得到的建仓成本加起来。名单满 {cap} 人的市场只算了前 {cap} 名，查不到成本的人（转账、拆分、负风险转换得来的份额）不算成本，所以每一根都可能是下限，提示框里写着是哪一种。":
    "Each bar adds up, for the markets (lifetime volume ≥ {vol}) whose settlement time falls in that span, the known entry cost of the losing side's top {cap} holders upstream. A market with a full list of {cap} counts only those {cap}, and holders with no known cost (shares from transfers, splits or negative-risk conversions) add no cost, so any bar may be a lower bound; the tooltip says which.",
  "「近 24 小时」「近 7 天」一小时一根，「近 30 天」一天一根，按这台设备的时区分日子；「全部」按 UTC 日。都到最近一轮记录为止。本站开始记录以前的、引擎停了没列到的段不画；只记了一部分的段画浅一点：跨着开始记录的那一刻、碰到没列到的一段、还在等名单（结算后要过 10 分钟到几个小时才记进来），或者还没过完。":
    "“Last 24 hours” and “Last 7 days” have one bar per hour, “Last 30 days” one per day, split by this device's time zone; “All” uses UTC days. All of them end at the latest pass of the record. Spans before this site started recording, or never listed while the engine was down, are not drawn; spans only partly recorded are lighter: they straddle the start of the record, touch an unlisted stretch, are still waiting for holder lists (a market is recorded 10 minutes to a few hours after it settles), or are not over yet.",
  "还没有结算清零的记录。引擎每 10 分钟读一次刚结算的市场，第一轮往回补 24 小时，跑过以后这里就有柱了。":
    "No settlement wipe-outs recorded yet. The engine reads newly settled markets every 10 minutes and its first pass reaches back 24 hours; bars appear here once it has run.",
  "本站从 {date} 起记录，更早结算的市场不在里面。":
    "Recorded since {date}; markets that settled earlier are not included.",
  "红柱是清零的建仓成本；浅色的柱子只记了一部分：那一段有一截没列到，或者还在记、还没过完。":
    "Red bars are entry cost wiped out; lighter bars are only partly recorded: part of the span was not listed, or it is still being recorded or not over yet.",
  "红柱是清零的建仓成本。": "Red bars are entry cost wiped out.",
  "这一段本站还没有记录。": "This site has no record for this span yet.",
  "清零 {v}": "{v} wiped out",
  "（{n} 个市场，{h} 人）": "({n} markets, {h} holders)",
  "最多的一段是 {when}：{v}": "Largest span {when}: {v}",
  "{title}，{range}：清零 {v}，{n} 个市场。用左右方向键逐段查看。":
    "{title}, {range}: {v} wiped out in {n} markets. Use the left and right arrow keys to step through the spans.",
  "这一段没列到（引擎停过），不知道":
    "Not listed in this span (the engine was down), unknown",
  "{n} 个市场 · {h} 人": "{n} markets · {h} holders",
  "{n} 个市场没读到名单": "{n} markets without a holder list",
  "{n} 个市场有人查不到建仓成本":
    "{n} markets with holders whose entry cost is unknown",
  有一截在本站开始记录以前: "Part of it is before this site started recording",
  "有一截没列到（引擎停过）": "Part of it was not listed (the engine was down)",
  "还在记：结算后要过一阵才记进来":
    "Still recording: markets come in a while after they settle",
  // 按品类
  名单没读到的市场: "Markets without a holder list",
  "名单没读到的市场：不知道，不是没人":
    "Markets whose holder list could not be read: unknown, not empty",
  "这个时间窗里结算的市场按事件的品类加（本站的事件分类缓存）；查不到品类的归在「其他」。清零成本下面的百分比是占全站清零成本的比例。":
    "Markets that settled in this window, added up by their event's category (this site's event category cache); markets with no known category go under “Other”. The percentage under the cost is its share of the site-wide entry cost wiped out.",
  "「≥」是下限：这个品类里有名单满了的市场（只算了前 {cap} 名）、名单没读到的，或者有人查不到建仓成本。":
    "“≥” marks a lower bound: the category has markets whose list was full (only the top {cap} counted), markets without a holder list, or holders whose entry cost is unknown.",
  "这个时间窗里结算的市场太多，市场表只给了最新的那些，各品类加起来比全站少。":
    "Too many markets settled in this window for the market table, which has only the latest ones, so the categories add up to less than the site.",
  "这个时间窗里还没有记下结算的市场。":
    "No settled market recorded in this window yet.",
  "清零成本 {w}": "Cost wiped out {w}",
  人数: "Holders",
  没读到名单: "No holder list",
  // 单笔最大的清零
  "这个时间窗里全站一个钱包在一个市场里被清零的建仓成本（不含手续费），从大到小。每个结算的市场本站记清零成本最多的 10 个钱包，只列查得到成本的。说的是全站，不跟品类筛选和「只看自选」走。":
    "The entry cost (excluding fees) one wallet lost in one market across the site in this window, largest first. For each settled market this site records the 10 wallets that lost the most, and only those with a known cost are listed. It covers the whole site and ignores the category filter and “Watchlist only”.",
  "名单是上游按份额排的前 {cap} 名，不是按成本：名单满了的市场里，名单外可能还有成本更高的人。「两边都有」是读名单那一刻这个钱包也在赢的一侧（对冲、做市），这一笔不等于它在这个市场里亏了这么多。":
    "The list is the upstream's top {cap} by shares, not by cost: in a market whose list is full, someone outside it may have paid more. “Both sides” means that when the list was read the wallet also held the winning side (hedging, market making), so this figure is not what it lost in the market.",
  "只有拿到结算的人：结算前卖掉的不在里面。点钱包打开钱包档案，点市场打开市场卡。":
    "Only people who held to settlement: anyone who sold before it is not here. Click a wallet to open its profile, or a market to open its market card.",
  清零成本: "Cost wiped out",
  两边都有: "Both sides",
  "读名单那一刻这个钱包也在赢的一侧：可能是对冲或做市，这一笔不等于它在这个市场里的盈亏":
    "When the list was read this wallet also held the winning side: possibly hedging or market making, so this figure is not its profit or loss in the market",
  "押了 {o} · {ago}结算": "Held {o} · settled {ago}",
  输的一边: "the losing side",
  "{n} 份": "{n} shares",
  // 市场表
  结算了的市场: "Settled markets",
  "负风险事件里的一个结果：一个事件几个互斥的结果，只有一个结成 Yes":
    "One outcome of a negative-risk event: an event with several mutually exclusive outcomes, only one of which resolves Yes",
  "Polymarket 记的结算时刻（gamma 的 closedTime），下面是离最近一轮记录多久。":
    "The settlement time Polymarket records (gamma's closedTime), with how long before the latest pass of the record it was.",
  "结成 0 的那个结果（输的一边，这一页说的都是它），下面是结成 1 的那个。":
    "The outcome that resolved to 0 (the losing side, which everything on this page is about), with the one that resolved to 1 below it.",
  "输：{o}": "Lost: {o}",
  "赢：{o}": "Won: {o}",
  "输的一侧在上游前 {cap} 名持有人里查得到的建仓成本（不含手续费）加起来。「≥」是下限：名单满了（名单外还有人），或者有人查不到成本（转账、拆分、负风险转换得来的份额）。":
    "The known entry cost (excluding fees) of the losing side's top {cap} holders upstream, added up. “≥” marks a lower bound: the list was full (there are holders beyond it), or some holders have no known cost (shares from transfers, splits or negative-risk conversions).",
  "上游问了好几次都没给出能用的名单：不知道这个市场清零了多少，不是没人":
    "The upstream gave no usable holder list after several tries: how much this market wiped out is unknown, not zero",
  "{a}/{b} 人有成本": "Cost known for {a}/{b}",
  "输的一侧结算时还拿着的人数（上游按份额排的前 {cap} 名里）。「≥」是名单满了，下面是他们手里的份额，一份结算前最多值 $1，现在是 0。":
    "How many people still held the losing side at settlement (within the upstream's top {cap} by shares). “≥” means the list was full; below are their shares, each worth up to $1 before settlement and nothing now.",
  清零最多的钱包: "Largest loser",
  "这个市场里建仓成本最多的那个输家和他的成本。「两边都有」是读名单那一刻他也在赢的一侧（对冲、做市），这一笔不等于他在这个市场里的盈亏。":
    "The losing holder with the largest entry cost in this market, and that cost. “Both sides” means that when the list was read the wallet also held the winning side (hedging, market making), so this figure is not its profit or loss in the market.",
  "{n} 份，成本不知道": "{n} shares, cost unknown",
  "输的一侧前 {cap} 名持有人手里的份额加起来。":
    "The shares held by the losing side's top {cap} holders, added up.",
  "这个市场从开盘到结算的累计成交（gamma 给的）。":
    "The market's volume from opening to settlement (from gamma).",
  "还没有结算清零的记录。引擎每 10 分钟读一次刚结算的市场，第一轮往回补 24 小时，跑过以后这里就有了。":
    "No settlement wipe-outs recorded yet. The engine reads newly settled markets every 10 minutes and its first pass reaches back 24 hours; they appear here once it has run.",
  "这个时间窗里还没有记下结算的市场（累计成交 ≥ {vol}）。":
    "No settled market (lifetime volume ≥ {vol}) recorded in this window yet.",
  "这个时间窗里结算的市场一行一个：累计成交 ≥ {vol}、正好一个结果结成 1 另一个结成 0（五五开、退款、还在 UMA 争议里的和短周期涨跌盘不记）。":
    "One row per market that settled in this window: lifetime volume ≥ {vol}, with one outcome resolving to 1 and the other to 0 (50/50 resolutions, refunds, markets still disputed at UMA and short-window up/down markets are not recorded).",
  "人数、份额、成本都是输的一侧在上游按份额排的前 {cap} 名里的：名单满了是下限，标「≥」。成本是建仓成本，不含手续费；查不到成本的人算人数和份额，不算成本。":
    "Holders, shares and cost all come from the losing side's top {cap} by shares upstream: a full list is a lower bound, marked “≥”. Cost is entry cost excluding fees; holders with no known cost count toward holders and shares but not cost.",
  "只看输的一侧，也只看拿到了结算的人：结算前卖掉的不在里面；同一个钱包可能在另一侧赚了。品类跟着事件走（本站的事件分类缓存），查不到的归「其他」。":
    "Only the losing side, and only people who held to settlement: anyone who sold before it is not here, and the same wallet may have made money on the other side. The category follows the event (this site's event category cache); unknown ones go under “Other”.",
  "「≥」是下限：名单满了（名单外还有人），或者有人查不到成本。「—」是没有读数，不是 0。":
    "“≥” marks a lower bound: the list was full (there are holders beyond it), or some holders have no known cost. “—” means no reading, not 0.",
  "{time} 以后结算的市场还在读（结算后要过 10 分钟到几个小时才记进来），这一段的数还会长。":
    "Markets that settled after {time} are still being read (a market is recorded 10 minutes to a few hours after it settles), so these figures will still grow.",
  "这个时间窗里结算的市场太多，表里只有最新的 {n} 个；指标条的合计是全的。":
    "Too many markets settled in this window: the table has only the latest {n}; the totals in the figures are complete.",
  "记到 {time} 为止（最近一轮记录）。":
    "Recorded up to {time} (the latest pass).",
  // 按品类的分段条(图表化 V20)
  "其余 {n} 个品类": "{n} other categories",
  "上面那根分段条：清零成本最多的 4 个品类各一段，其余的（连同「其他」）并成一段灰的，宽度是占全站的比例；表里每一行名字下面的细条是同一个颜色。":
    "The segmented bar on top: the 4 categories with the most wiped-out cost get a segment each, and the rest (with 'Other') are folded into one grey segment; widths are shares of the site total. The thin bar under each name in the table has the same colour.",
};
