// 事件复盘（app/recap，Y28 / T18，2026-12-17）的字典分片。键=中文原文，值=英文译文。
// 别的分片里已有的键（口径、事件、成交额、市场、钱包、成本、盈利……）不重复放。
// 用词：复盘 = recap，定稿 = frozen，下限 = lower bound，归零 = wiped out，池内钱包 = pool wallets。
export const DICT_RECAP: Record<string, string> = {
  事件复盘: "Event recaps",
  "成交额合计不少于 $500 万、事件下的市场都结算了的事件，最后一个市场结算满 24 小时后定稿一页，之后不再改写。":
    "An event with at least $5M in total volume gets a page once all its markets have settled, frozen 24 hours after the last one and never rewritten.",
  "成交额只算本站结算清零记录里的市场（$10 万以上），赚得最多和亏得最多的名单只来自大赢家榜和每个市场前 10 名的清零记录，所以都是下限。":
    "Volume counts only the markets in this site's settlement wipe-out record ($100k and up), and the winner and loser lists come only from the big-winner boards and each market's top 10 wiped-out holders, so all of them are lower bounds.",
  "钱包只显示链上地址和 Polymarket 上公开的昵称，不做身份推断。全部读本站自己记下的数，不是买卖建议。":
    "Wallets are shown only by on-chain address and their public Polymarket name; no identity is inferred. Everything is read from this site's own records. Not trading advice.",
  "大事件结算以后自动生成的一页复盘：谁赚得最多、谁亏得最多、聪明钱站对了没有、谁在消息出来前进场、本站当时报过什么。":
    "A recap page generated after each big event settles: who won most, who lost most, whether smart money was on the right side, who got in before the news, and what this site flagged at the time.",
  "还没有定稿的复盘。成交额合计不少于 $500 万的事件，最后一个市场结算满 24 小时后才有一页。":
    "No recaps frozen yet. An event with at least $5M in volume gets a page 24 hours after its last market settles.",
  结算于: "Settled",
  聪明钱站对: "Smart money right",
  赚得最多: "Biggest winners",
  亏得最多: "Biggest losers",
  "时间（UTC）": "Time (UTC)",
  "买的一侧 @ 价格": "Side bought @ price",
  钱包年龄: "Wallet age",
  "{n} 个市场，最后一个在 {settled}（UTC）结算；这一页在 {frozen} 定稿，之后不再改。":
    "{n} markets, the last settled {settled} (UTC); this page was frozen on {frozen} and will not change.",
  这个事件: "This event",
  "只算 $10 万以上的市场": "Markets of $100k and up only",
  聪明钱站对了没有: "Was smart money right?",
  "池内钱包建仓成本在赢的一侧的占比（{day} 的持仓存档）":
    "Share of pool wallets' entry cost on the winning side ({day} holdings archive)",
  结算前没有池内钱包的持仓存档:
    "No pool-wallet holdings archive before settlement",
  消息出来前进场: "In before the news",
  "结算前 24 小时以上、买在赢的一侧的提醒":
    "Alerts buying the winning side 24 hours or more before settlement",
  本站当时报过: "Flagged at the time",
  "条提醒 · {n} 条策略信号": "alerts · strategy signals: {n}",
  价格走势和关键时点: "Price and key moments",
  "「{title}」赢的一侧（{outcome}）每天的收盘价；断开的地方是那一天没有读数。":
    "Daily close of the winning side ({outcome}) of “{title}”; gaps are days with no reading.",
  "赢的一侧的价格：{from} → {to}": "Winning side price: {from} → {to}",
  "这个市场没有日线读数。": "No daily readings for this market.",
  各市场的结果: "How each market settled",
  "按成交额列前 {n} 个": "Top {n} by volume",
  结算为: "Settled as",
  输的一侧归零: "Wiped out on the losing side",
  "{n}{plus} 人 · {cost}": "{n}{plus} holders · {cost}",
  "大赢家榜上出现过的，下限": "Seen on the big-winner boards; lower bound",
  "大赢家榜上没出现过这个事件的钱包。":
    "No wallet from this event showed up on the big-winner boards.",
  "每个市场清零最多的 10 个合起来，下限":
    "Each market's top 10 wiped-out holders combined; lower bound",
  "没读到清零名单。": "No wipe-out list was read.",
  归零的成本: "Cost wiped out",
  两边都持有: "held both sides",
  "结算前最后一次持仓存档（{day}）里，{markets} 个市场上池内钱包的建仓成本 {total}，其中 {win} 在赢的一侧（{share}）；赢的一侧 {ww} 个钱包次、输的一侧 {lw} 个。":
    "In the last holdings archive before settlement ({day}), pool wallets had {total} of entry cost across {markets} markets, {win} of it on the winning side ({share}); {ww} wallet positions on the winning side, {lw} on the losing side.",
  谁在消息出来前进场: "Who got in before the news",
  "共 {n} 条，按时间列前 {m} 条": "{n} in all; the first {m} by time",
  "结算前 24 小时以上、买在赢的一侧的大额或聪明钱提醒":
    "Whale or smart-money alerts buying the winning side 24 hours or more before settlement",
  "没有这样的提醒。": "No such alerts.",
  本站当时报过什么: "What this site flagged at the time",
  "共 {n} 条提醒，按时间列前 {m} 条":
    "{n} alerts in all; the first {m} by time",
  "结算前发出的提醒，结果按结算价判":
    "Alerts sent before settlement, graded at the settlement price",
  "本站没有报过这个事件。": "This site sent no alerts on this event.",
  "每条信号都进了当天的存证链，可以在公开战绩页自己复算":
    "Every signal went into that day's attestation chain; you can re-check it on the public record page",
  "跟的一侧 @ 价格": "Side followed @ price",
  当天存证: "Day's attestation",
  相关页面: "Related pages",
  全部复盘: "All recaps",
  本站第一条提醒: "First alert from this site",
  最低点: "Low",
  "第一次涨过 50¢": "First close above 50¢",
  结算前最后一天: "Last day before settlement",
  同批钱包: "Wallet cohort",
};
