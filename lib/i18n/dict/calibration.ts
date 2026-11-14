// /calibration 市场校准字典分片 —— 键=中文原文,值=英文译文。
export const DICT_CALIBRATION: Record<string, string> = {
  市场校准: "Market Calibration",
  "Polymarket 的价格本身准不准：按赔率带对比市场隐含概率与实际发生率。":
    "How well-calibrated are Polymarket's own prices: per odds band, market-implied probability vs realized frequency.",
  "选择偏差声明：样本 = 本站 alert 触发时点的市场价格观察（大额/聪明钱活动时刻，非随机抽样），市场范围 = 本站覆盖过的市场。结论只主张到这个样本；置信区间按市场数聚簇（同市场多条 alert 是同一次随机事件的复制品）。":
    "Selection-bias disclosure: observations are market prices at this site's alert moments (whale / smart-money activity, not random sampling), over markets this site has covered. Conclusions extend to this sample only; confidence intervals are clustered by market count (multiple alerts on one market are copies of a single random event).",
  "尚无已结算的观察样本 —— 结算回填持续积累中。":
    "No settled observations yet — settlement backfill is accumulating.",
  总体: "Overall",
  分组: "Group",
  观察数: "Obs",
  市场数: "Markets",
  隐含均值: "Implied mean",
  实际发生率: "Realized rate",
  "95% 区间（聚簇）": "95% CI (clustered)",
  偏差: "Gap",
  "正 = 该价位历史上被低估（便宜），负 = 被高估。只有隐含均值落在聚簇 95% 区间之外才算统计显著 —— 上表已按此标出，其余为区间内。样本随结算回填每日增长。":
    "Positive = that band has been historically underpriced (cheap), negative = overpriced. A gap only counts as significant when the implied mean falls outside the clustered 95% interval — flagged as such above, everything else is within CI. The sample grows daily with settlement backfill.",

  // -------- Etherscan 风改版新增(页头 / KPI / 筛选条 / 判定徽章)
  "研究页 · 不是本站战绩": "Research page · not this site's record",
  选择偏差声明: "Selection-bias disclosure",
  去重市场: "Distinct markets",
  统计显著的赔率带: "Significant odds bands",
  "本站 alert 触发时点的价格观察":
    "Price observations at this site's alert moments",
  本站覆盖过的市场: "Markets this site has covered",
  "隐含均值落在聚簇 95% 区间之外":
    "Implied mean falls outside the clustered 95% interval",
  "偏差 = 实际发生率 − 隐含均值": "Gap = realized rate − implied mean",
  "偏差 · 被低估 / 被高估": "Gap · underpriced / overpriced",
  显著: "Significant",
  区间内: "Within CI",
  去看公开信号战绩: "See the public signal record",

  // -------- 校准曲线(图表化 V29,CalibrationChart.tsx)
  校准曲线: "Calibration curve",
  告警时的隐含概率: "Implied probability at alert",
  "一个赔率带，面积是观察数": "One odds band, area = observations",
  "完全校准（价格 = 实际发生率）":
    "Perfect calibration (price = realized rate)",
  "显著：隐含均值在区间外": "Significant: implied mean outside the interval",
  被低估: "Underpriced",
  被高估: "Overpriced",
  显著偏离的赔率带: "Bands with a significant gap",
  "这一组没有：每个赔率带的隐含均值都在 95% 区间以内，价格和实际发生率分不出差别。":
    "None in this group: every band's implied mean sits inside its 95% interval, so price and realized rate can't be told apart.",
  "实际 {o}，价格说 {i}，区间 {lo}–{hi}；{n} 条 · {m} 个市场":
    "Realized {o}, price said {i}, interval {lo}–{hi}; {n} obs · {m} markets",
  "校准曲线：{n} 个赔率带，横轴是告警时的隐含概率，纵轴是实际发生率，虚线是完全校准，须线是 95% 区间。用左右方向键逐个查看。":
    "Calibration curve: {n} odds bands, implied probability at alert across, realized rate up, the dashed line is perfect calibration, whiskers are 95% intervals. Use the left and right arrow keys to step through them.",
  "和下面那张表同一份读数，换成图。每个赔率带一个点：横轴是这一带里告警那一刻价格的均值（市场自己说的概率，卖出的告警按 1 − 价格算），纵轴是这一带里最后真的发生的比例。点落在虚线上，说明这个价位定价准；在虚线上方是实际比价格说的更常发生（被低估），下方是被高估。":
    "The same readings as the table below, drawn as a chart. One dot per odds band: across is the band's mean price at the moment of the alert (the market's own probability; sell alerts count as 1 − price), up is how often the outcome actually happened. A dot on the dashed line means that price level is priced right; above the line it happened more often than the price said (underpriced), below it is overpriced.",
  "须线是 95% 区间，按市场数聚簇（同一个市场的几条告警是同一次结果）；面积是观察数，点越小区间越宽。琥珀圈是隐含均值落在区间之外的带，和表里的「显著」同一个判据。":
    'Whiskers are 95% intervals clustered by market (several alerts on one market share one outcome); area is the number of observations, so smaller dots have wider intervals. An amber ring marks a band whose implied mean falls outside its interval, the same test as "Significant" in the table.',
  "样本是本站告警触发那一刻的价格，不是随机抽样，见页头的选择偏差声明。悬停、点按或用方向键看一个带的读数。":
    "The sample is prices at the moments this site's alerts fired, not a random sample; see the selection-bias disclosure in the header. Hover, tap or use the arrow keys to read a band.",
};
