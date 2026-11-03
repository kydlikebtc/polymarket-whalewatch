// 聪明钱持仓榜(/holdings,2026-11-03)字典分片。键=中文原文,值=英文译文。
export const DICT_HOLDINGS: Record<string, string> = {
  // 页头与口径
  聪明钱持仓榜: "Smart-money holdings",
  "持仓快照 · 只展示": "Holdings snapshot · display only",
  这张榜怎么读: "How to read this board",
  "这是白名单钱包此刻拿着的仓，引擎每小时拍一次快照。它不是信号，也不进任何战绩；要不要当信号用，得先像共识那样跑一段验证期。":
    "These are the positions whitelist wallets hold right now; the engine snapshots them every hour. It is not a signal and is not part of any record. Using it as a signal would first need a validation period, as consensus had.",
  "一个钱包在一个市场只算一个人头：成本和现值都不到 {floor} 的小仓不算；两边都有仓时，大的一边不到小的一边 {k} 倍算对冲，两边都不算。做市机器人不计。":
    "A wallet counts once per market: a position under {floor} in both cost and value does not count, and a wallet holding both sides whose larger side is under {k}× the smaller one is a hedge and counts on neither side. Market-making bots are excluded.",
  "均价 = 成本 ÷ 股数，浮盈亏 = 现值 − 成本，两者同一个成本口径（不含手续费）。排序先看人数，再看金额；金额每个钱包最多计 {cap}，一个大户撑不起一个市场。":
    "Average entry = cost ÷ shares and unrealized P&L = value − cost, on the same cost basis (fees excluded). Ranking goes by wallet count, then value; value counts at most {cap} per wallet, so one whale cannot carry a market.",
  "白名单钱包现在押着什么：按市场汇总两边的人数、市值、建仓均价对比现价和浮盈亏。共识页看谁刚买，这里看谁拿着不放。":
    "What whitelist wallets are holding right now, summed per market and side: wallets, value, average entry against the current price, and unrealized P&L. The consensus page shows who just bought; this one shows who is holding on.",

  // 筛选
  刚建仓: "Just entered",
  拿了很久: "Held for long",
  "这一边的钱包都是 {n} 天内首次建仓":
    "Every wallet on this side first bought within {n} days",
  "这一边的钱包都已拿了 {n} 天以上":
    "Every wallet on this side has held for {n} days or more",
  "搜市场…": "Search markets…",

  // 状态
  "最近一次快照在 {ago}，超过 {h} 小时没有新的：引擎或上游可能出了问题，下面是那时候的持仓。":
    "The latest snapshot is from {ago}, with nothing newer for over {h} hours: the engine or the upstream API may be having trouble. Below are the holdings as of then.",
  还没有持仓快照: "No holdings snapshot yet",
  "引擎启动后约 3 分钟拍第一张，之后每小时一次。":
    "The engine takes the first one about 3 minutes after it starts, then one every hour.",
  "聪明钱白名单还是空的：引擎每天从官方盈利榜播种，播完的下一轮快照就有了。":
    "The smart-money whitelist is still empty: the engine seeds it daily from the official profit leaderboard, and the first snapshot after seeding fills this page.",
  "上一轮快照一个钱包的持仓都没取到，10 分钟后自动重试。":
    "The last snapshot could not fetch any wallet's positions; it retries automatically in 10 minutes.",
  没有符合条件的市场: "No markets match",
  "把最少钱包降到 ≥1 个、换回「全部」，或换个搜索词再看。":
    'Lower the minimum to ≥1 wallet, switch back to "All", or try another search.',
  "上一轮快照有 {n} 个钱包没取到，沿用它们最近 3 小时内的持仓。":
    "The last snapshot missed {n} wallets; their holdings from the past 3 hours are carried over.",
  "{time} 的快照（每小时一次）· 取到 {ok}/{pool} 个白名单钱包，{n} 个计入人数 · 做市机器人 {mm} 个不计":
    "Snapshot at {time} (hourly) · {ok}/{pool} whitelist wallets fetched, {n} counted · market-making bots excluded: {mm}",
  "{time} 的快照（每小时一次）": "Snapshot at {time} (hourly)",
  "{n} 个钱包的仓位多于 {rows} 个，只取了市值最大的 {rows} 个，更小的仓可能没算上。":
    "Wallets with more than {rows} positions: {n}. Only the {rows} largest by value were fetched for each, so smaller ones may be missing.",

  // 表格
  "共 {n} 个市场": "{n} markets",
  "按人数排，显示前 {n} 个": "Ranked by wallet count, showing the top {n}",
  "均价 → 现价": "Avg → now",
  "按股数加权的建仓均价（成本 ÷ 股数，不含手续费）对比快照时的现价。":
    "Share-weighted average entry (cost ÷ shares, fees excluded) against the price at snapshot time.",
  浮盈亏: "Unrealized P&L",
  "现值 − 成本，快照时的浮动盈亏。":
    "Value − cost: unrealized P&L at snapshot time.",
  "这一边钱包的持有天数：最短 – 最长，从首次建仓算到快照时刻。":
    "Days held by the wallets on this side, shortest – longest, from first entry to snapshot time.",
  "{a}–{b} 天": "{a}–{b} d",
  "{date} 结束": "Ends {date}",
  "两边都有仓、差不到 {k} 倍的钱包，不算进任何一边。展开看是谁。":
    "Wallets holding both sides within {k}× of each other count on neither side. Expand to see who.",
  "对冲 {n} 个": "{n} hedged",
  "持有 {span}": "held {span}",

  // 展开行
  "{n} 个钱包 · 最大一户占 {pct}%": "{n} wallets · largest holds {pct}%",
  首次建仓: "First entry",
  最近动作: "Latest activity",
  "另一边也有 {usd}": "Also {usd} on the other side",
  "另有 {n} 个小一些的钱包没列出。": "{n} smaller wallets not listed.",
  "对冲（两边都有仓、差不到 {k} 倍，不算人头）：":
    "Hedged (both sides within {k}×, not counted):",
};
