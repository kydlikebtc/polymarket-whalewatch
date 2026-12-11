// misc 页字典分片 —— 键=中文原文,值=英文译文。由该页改造代理独家填写。
export const DICT_MISC: Record<string, string> = {
  // 周报公开页(W15,app/weekly/)
  "纸面模拟 · 不是投资建议": "Paper simulation · not financial advice",
  "这些是本站策略的纸面模拟仓位，没有真实资金；成交价按当时的订单簿和吃单手续费算。":
    "These are paper positions of this site's strategies with no real money; fills are priced on the order book at the time, taker fees included.",
  "一周是周一 0 点到下周一 0 点（UTC），按仓位结算的时刻归周。每周一冻结一份，之后不再改。":
    "A week runs from Monday 00:00 to the next Monday 00:00 (UTC), and a position counts in the week it settled. Each week is frozen on the Monday after and never changed.",
  "胜率不算打平的仓位；ROI 是盈亏除以投入的本金。只列策略中心公开展示的策略。":
    "Win rate leaves out break-even positions; ROI is P&L over the stake put in. Only strategies shown on the strategy center are listed.",
  "本站纸面策略每一周的成绩单：结算了多少、胜率、盈亏，和这一周盈亏最大的几笔。每周一冻结上一周。":
    "The weekly scorecard of this site's paper strategies: how many settled, the win rate, P&L and the week's biggest trades. Each Monday freezes the week before.",
  "还没有冻结的周报。每周一 01:00（UTC）冻结上一周；有结算的周才有一页。":
    "No frozen weeks yet. The past week is frozen every Monday at 01:00 (UTC); only weeks with settlements get a page.",
  哪一周: "Week",
  纸面盈亏: "Paper P&L",
  "周报 · {label}": "Weekly report · {label}",
  "{from} 到 {to}（UTC）结算的纸面仓位。冻结于 {frozen}。":
    "Paper positions settled from {from} to {to} (UTC). Frozen on {frozen}.",
  这一周: "This week",
  "胜 {w} · 负 {l}": "{w} won · {l} lost",
  打平的不算: "Break-evens left out",
  零真实资金: "No real money",
  按策略: "By strategy",
  盈亏最大的几笔: "Biggest trades",
  "按盈亏的绝对值排，最多 {n} 笔": "By absolute P&L, up to {n}",
  "进 → 结算": "Entry → settlement",
  本金: "Stake",
  别的周: "Other weeks",
  上一周: "Previous week",
  下一周: "Next week",
  公开战绩: "Public record",
  结算笔数: "Settled",
  胜率: "Win rate",
  策略: "Strategy",
  市场: "Market",
};
