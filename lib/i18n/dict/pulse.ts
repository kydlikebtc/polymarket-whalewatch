// /pulse 市场脉搏字典分片 —— 键=中文原文,值=英文译文。
// 导航标签(市场脉搏/市场校准)也在这里:两页同批出生,共享一个分片。
export const DICT_PULSE: Record<string, string> = {
  市场脉搏: "Market Pulse",
  // 页头（Etherscan 皮：12px 小标 + 24/600 标题 + 14px 描述）。此前小标与
  // 描述是一句话,拆成 eyebrow + desc 后原键留着给别处引用。
  "每 UTC 日收盘后重建": "Rebuilt after each UTC close",
  "先看整体情绪落在哪个品类，再落到具体哪些市场在异动，最后看这些量能要打几折。":
    "Start with which category the mood landed in, then drill into which markets moved abnormally, and finally how much of that volume to discount.",
  "每 UTC 日收盘后重建的市场级聚合：先看整体情绪落在哪个品类，再落到具体哪些市场在异动，最后看这些量能要打几折。":
    "Market-level aggregates rebuilt after each UTC close: start with which category the mood landed in, then drill into which markets moved abnormally, and finally how much of that volume to discount.",
  "数据到 {d}（UTC）· 底座已积累 {n} 天":
    "Data through {d} (UTC) · {n} day(s) accumulated",
  "加载失败：{err}": "Failed to load: {err}",
  "尚无聚合数据 —— 底座从部署后的第一个完整 UTC 日开始积累，明天再来。":
    "No aggregates yet — the base starts accumulating with the first full UTC day after deployment. Come back tomorrow.",
  "该日窗口在分页上限处被截断 —— 以下数字是下界，不是全量。":
    "That day's window hit the pagination cap — the figures below are lower bounds, not totals.",

  // 各 section 折叠口径的统一 summary(2026-08-31 重排:方法学从页尾一坨
  // 三大段拆到各榜标题下)。同一页出现五次,上下文已由所在 section 决定。
  口径: "Definitions",

  // 概览 KPI 条(2026-08-31)。四张卡对应页面漏斗:宏观 → 微观 → 规模。
  // Etherscan 皮把「分数 · 品类」并进 KPI 值,副行改说这个数是什么。
  最激辩品类: "Most contentious category",
  确信指数最高: "Highest conviction index",
  确信指数暂不可用: "Conviction index unavailable",
  最异常市场: "Most anomalous market",
  该日无市场入榜: "No market charted that day",
  方向分歧: "Directional splits",
  组达双边门槛: "groups clearing both floors",
  入榜市场: "Markets charted",
  "日榜总量 {v}": "{v} total volume",

  // 分段标签页(2026-08-31 第二轮:五榜从纵向堆叠改成一次只渲染一个)。
  // 标签文案是短名,与各榜标题里的长名(「确信指数 · 品类激辩度」等)并存 ——
  // 分段控件按钮 nowrap,长名放不下五个。「方向分歧」复用上面 KPI 卡的键。
  市场脉搏榜单分区: "Market pulse boards",
  确信指数: "Conviction index",
  异常日榜: "Anomaly board",
  无鲸异动: "Ghost moves",
  洗量榜: "Wash board",
  "展开全部 {total} 行（还有 {rest} 条）":
    "Show all {total} rows ({rest} more)",
  "收起，只看前 {n} 行": "Collapse to the first {n} rows",

  // 本站给市场打的榜单标记(2026-08-31)。与品类标签分工:品类 = Polymarket
  // 的分类「这是什么市场」,这四个 = 本站的评价「我们发现它怎么了」。
  // 「分歧」与 consensus 分片同键同值(那边说的也是聪明钱之间的分歧,概念
  // 一致)—— 卫生闸只拦同键异值,刻意复用是允许的。
  异常: "Anomaly",
  分歧: "Disagreement",
  无鲸: "Ghost",
  洗量: "Wash",
  本站给该市场打的其他榜单标记: "Other boards this market also charts on",

  // 榜卡标题条的一句话副标(Etherscan 皮:榜名 14/600 + 13px 灰说明,
  // 一道 1px 线接表头)。五个榜各一条,与卡底说明条的公式不重复。
  异常市场日榜: "Daily anomaly board",
  "量能 / 单边 / 鲸鱼 / 价移四项合成的市场级异动":
    "Market-level anomaly composed of volume surge, one-sidedness, whale share and price move",
  "该日无达到材料性门槛（$10k 总量）的市场。":
    "No market cleared the materiality floor ($10k volume) that day.",
  "底座每 UTC 日收盘后重建 —— 明天再来。":
    "The base is rebuilt after each UTC close — come back tomorrow.",
  异常分: "Anomaly",
  构成: "Components",
  量能: "Volume",
  单边: "One-sided",
  鲸鱼: "Whale",
  价移: "Move",
  "顶结果首→末价": "Top outcome first→last",
  "量能为其 {n} 日均值的 {r} 倍": "volume {r}× its {n}-day mean",
  // 加权公式退到「异常分」表头 title;卡底只留会改变读数的退化口径。
  "异常分 = 0.35·量能异动 + 0.25·单边度 + 0.20·鲸鱼占比 + 0.20·日内价移":
    "Anomaly = 0.35·volume surge + 0.25·one-sidedness + 0.20·whale share + 0.20·intraday move",
  "各分量 0–1，可逐项核对；量能异动在同市场基线不足 3 天时退化为当日横截面分位。":
    "Each component is 0–1 and individually inspectable; volume surge falls back to the day's cross-sectional percentile when a market has under 3 baseline days.",

  "小单 vs 鲸鱼 · 方向分歧": "Small orders vs whales · directional split",
  两桶各自净买入的顶结果不同: "The two buckets' top net-bought outcomes differ",
  "该日无达到双边材料性门槛的方向分歧。":
    "No directional split cleared both materiality floors that day.",
  "小单与鲸鱼在所有覆盖市场里同向，这本身是信息。":
    "Small orders and whales pointed the same way in every covered market — that itself is information.",
  小单在买: "Small orders buying",
  鲸鱼在买: "Whales buying",
  分歧强度: "Split strength",
  // 此前分歧榜的口径只活在 marketPulse.ts 的类型注释里,页面从未暴露过
  // (2026-08-31 重排时补)。措辞照实现写:过滤是「顶结果不同 + 双边净额
  // 门槛」,strength 取的是原始净额的 min 而非绝对值。门槛留在卡底,
  // strength 的定义退到「分歧强度」表头 title。
  "入榜需两桶顶结果不同，且小单净买入 ≥$5k、鲸鱼净买入 ≥$50k。":
    "To chart, the two buckets' top outcomes must differ, with small-order net buying ≥$5k and whale net buying ≥$50k.",
  "min(小单净额, 鲸鱼净额) —— 弱的那边定强度":
    "min(small net, whale net) — the weaker side sets the strength",

  // 确信指数(第一梯队五件套,2026-08-28)
  "确信指数 · 品类激辩度": "Conviction index · category contention",
  "今天整体情绪落在哪个品类 —— 漏斗的起点":
    "Which category today's mood landed in — the top of the funnel",
  // 高低方向必须留（不知道就读不出这个数是好是坏）；括号里那串分量名与
  // 「构成」列的四条微条重复，VIX 类比是背景，都删。
  "高 = 激辩/恐慌，低 = 确信（一边倒、平静）；品类日总量 <$10k 不给分，自身基线不足 3 天时量能异动退化为当日横截面分位。":
    "High = contention/fear; low = conviction (one-sided, calm). Category-days under $10k total get no score, and volume surge falls back to the same-day cross-sectional percentile when the category has fewer than 3 baseline days.",
  品类: "Category",
  指数: "Index",
  "近 {n} 日": "Last {n} days",
  市场数: "Markets",
  对峙: "Contest",
  对立: "Opposition",
  // 这句里的位置指向被改版打了两次:原文「与上表同尺」→ 重排后「下方分歧
  // 榜」→ 改分段标签页后又不存在「下方」了。第三版索性改成引用标签名,不再
  // 依赖任何空间位置 —— 版面还会变,标签名不会。
  "确信指数 = 0.30·阵营对峙（量能加权 1−单边度）+ 0.30·对立度（合格分歧市场量能占比，双边门槛与「方向分歧」标签页同尺）+ 0.20·价格动荡 + 0.20·量能异动":
    "Conviction index = 0.30·contest (volume-weighted 1−one-sidedness) + 0.30·opposition (volume share of qualifying divergence markets, same two-sided floors as the “Directional splits” tab) + 0.20·price churn + 0.20·volume surge",

  // 无鲸异动 + 洗量榜(第二梯队八件套,2026-08-28)
  "无鲸异动 · 没人付大钱的剧烈价移":
    "Ghost moves · big swings nobody paid big for",
  "价移 ≥10¢ 但当日无任何一笔 ≥$10k":
    "Price moved ≥10¢ with no single fill ≥$10k that day",
  // 定义已在标题条副标里；卡底只留幸存者偏差，因果解读退到「价移」表头 title。
  "判定材料 2026-08-28 起采集，之前的日份不进榜。":
    "The material is collected from 2026-08-28; earlier days never chart.",
  "要么簿子薄到小单就能推，要么有人在蚂蚁搬家":
    "Either the book is thin enough for small orders to push it, or someone is accumulating ant-style",
  "洗量榜 · 同钱包当日往返": "Wash board · same-wallet round trips",
  "是结构描述不是指控 —— 做市、调仓也长这样":
    "A structural description, not an accusation — market making and rebalancing look the same",
  // 「价移」沿用本分片既有 chip 键;「单笔最大」沿用 accumulation 分片
  // 既有译文("Max Single")—— 跨分片同键必须同值。
  "首→末价": "First→last",
  洗量占比: "Wash share",
  配对量: "Matched",
  "洗量占比 {p}%": "wash {p}%",
  // 公式与读法退到「洗量占比」表头 title;卡底只留入榜门槛。
  // 「不是指控」那句留在标题条副标（既有键「是结构描述不是指控 —— …」）。
  "同钱包当日买卖配对量 ×2 ÷ 总量（双腿口径）—— 读作「这个市场的量能里有多少不是方向性意见」":
    "Same-wallet matched buy/sell volume ×2 ÷ total (both legs counted) — read it as “how much of this market's volume is not a directional opinion”",
  "入榜需占比 ≥20% 且当日总量 ≥$10k；只统计单笔 ≥$2k 的抓取窗口。":
    "Charting requires a share ≥20% and ≥$10k volume that day; only fills ≥$2k are in the fetch window.",

  // 页尾只留真正全页共用的两把尺,压到一行:两个门槛值 + 「小单 ≠ 散户」
  // 这条防误读的括号。指路句(各榜公式在哪)与「与 heavy 同尺」的理据已删。
  "全页共用口径：小单 = 单笔 $2k–10k（抓取下限以下的散户不可见）；鲸鱼 = 单笔 ≥$50k。":
    "Shared across this page: small = $2k–10k per fill (retail below the fetch floor is invisible); whale = ≥$50k per fill.",

  // 06 未平仓量(2026-11-03)。「未平仓量」「市场」沿用 market 等分片的既有
  // 译文,这里不重复。读法四个词是本站的分类,英文也用平实的短语。
  "未平仓量 · 钱有没有留在市场里":
    "Open interest · did the money stay in the market",
  "一天里未平仓量的增减，和当天的成交量比：新钱进场，还是只是换手":
    "One day's change in open interest against that day's volume: new money coming in, or just changing hands",
  新钱进场: "New money",
  只是换手: "Changing hands",
  资金撤出: "Money out",
  两者都有: "Mixed",
  一天增减: "1-day change",
  当天成交: "Day's volume",
  "增减 ÷ 成交": "Change ÷ volume",
  读法: "Reading",
  "前一天 {v}": "Day before {v}",
  // 近 7 天(第二轮 U5,2026-11-04);市场卡 04 段也用「连涨 / 连跌 {n} 天」。
  "近 {n} 天": "Last {n} d",
  "截至这一天的近 {n} 天：首尾两次读数之差（读数不满 {n} 天按有的算）；灰字是连涨或连跌几天，不连续时写涨跌各几天。一天的增减不到 {usd}、也不到前一天读数的 {pct} 记平。":
    "The {n} days up to this day: the difference between the first and last readings (with fewer than {n} days of readings, whatever there is); the grey line is how many days in a row it rose or fell, or the up and down day counts when it did not. A day's change under {usd} and under {pct} of the previous reading counts as flat.",
  "连涨 {n} 天": "up {n} days in a row",
  "连跌 {n} 天": "down {n} days in a row",
  "涨 {u} 天 · 跌 {d} 天": "up {u} d · down {d} d",
  "次日 UTC 0 点后读到的未平仓量；灰字是前一天的读数。":
    "Open interest read just after 00:00 UTC the next day; the grey figure is the reading a day earlier.",
  "两次读数之差；灰字是相对前一天的比例。":
    "The difference between the two readings; the grey figure is the change relative to the day before.",
  "当天单笔 ≥$2k 的成交合计，与本页其余几个榜同一个口径。":
    "That day's total of fills ≥$2k each, the same basis as the other boards on this page.",
  "成交只算单笔 ≥$2k 的，而且撮合新开一份仓时只按吃单那边的价格记一笔，所以比值可以超过 100%。":
    "Volume counts only fills ≥$2k, and a match that opens a new position is booked once at the taker's price, so the ratio can exceed 100%.",
  还没有未平仓量快照: "No open-interest snapshots yet",
  "引擎每天 UTC 0 点后（前一天的成交聚合出来之后）给近 {d} 天有成交的市场各读一次未平仓量；有了相邻两天的读数，这里才有增减。":
    "Just after 00:00 UTC each day (once the previous day's trades are aggregated), the engine reads open interest once for every market that traded in the last {d} days; changes appear here once two consecutive days have readings.",
  "最近一次快照是 {d}，之后没再拍：引擎可能停过。":
    "The latest snapshot is from {d} and none has been taken since: the engine may have been down.",
  "已经拍了 {d}（UTC）的快照": "Snapshot for {d} (UTC) taken",
  "相邻两天都有读数才算得出增减：下一次快照在 UTC 0 点后，之后这里就有了。":
    "A change needs readings on two consecutive days: the next snapshot is just after 00:00 UTC, and the changes show up here after that.",
  "下面是 {d}（UTC）的增减，比预期旧：之后的快照缺了一天，引擎可能停过。":
    "These are the changes over {d} (UTC), older than expected: a later day's snapshot is missing, so the engine may have been down.",
  "这两次读数隔了 {h} 小时，不是一天：增减覆盖的时间比一天长或短。":
    "These two readings are {h} hours apart, not one day: the change covers more or less than a day.",
  "{d} 的成交聚合还没有出来：成交量、比值、读法和「成交最大」暂缺。":
    "Trades for {d} haven't been aggregated yet: volume, the ratio, the reading and “Most traded” are missing for now.",
  未平仓量的两种排法: "Two ways to rank open interest",
  涨得最多: "Rose most",
  成交最大: "Most traded",
  "{d}（UTC）· {n} 个二元市场两头都有读数 · 合计 {net}（增 {inflow}，减 {outflow}）":
    "{d} (UTC) · {n} binary market(s) with both readings · net {net} (up {inflow}, down {outflow})",
  "这一天没有二元市场的未平仓量增加 {v} 以上。":
    "No binary market's open interest rose by {v} or more that day.",
  "这一天没有成交 {v} 以上、两头都有读数的二元市场。":
    "No binary market with both readings traded {v} or more that day.",
  "未平仓量取自 Polymarket Data API，这次读于 {a} 和 {b}（UTC）；做市商用抵押金拆出来的库存也算在里面，所以它说的是钱有没有留下，不是有没有人押方向。":
    "Open interest comes from the Polymarket Data API, read this time at {a} and {b} (UTC). Inventory that market makers split from collateral counts too, so it shows whether money stayed, not whether anyone took a side.",
  "未平仓量取自 Polymarket Data API；做市商用抵押金拆出来的库存也算在里面，所以它说的是钱有没有留下，不是有没有人押方向。":
    "Open interest comes from the Polymarket Data API. Inventory that market makers split from collateral counts too, so it shows whether money stayed, not whether anyone took a side.",
  "增减 ÷ 成交 ≥ {hi} 记新钱进场，在 ±{lo} 以内记只是换手，≤ −{hi} 记资金撤出，其余记两者都有；成交不到 {v} 的，增减至少 {c} 才按方向记。这几条线是本站定的。":
    "Change ÷ volume ≥ {hi} reads as new money, within ±{lo} as changing hands, ≤ −{hi} as money out, and anything in between as mixed; with under {v} of volume, a change of at least {c} is read by its direction alone. These lines are this site's own.",
  "{n} 个有动静的负风险市场没排：一个事件下几个互斥结果的盘，未平仓量会跟着价格动，增减不全是资金进出。":
    "Not ranked: {n} neg-risk market(s) with notable moves. In an event with several mutually exclusive outcomes, open interest moves with price, so the change isn't all money moving in or out.",
  "{n} 个有动静的市场还没查到是不是负风险盘，先不排。":
    "Not ranked yet: {n} market(s) with notable moves whose neg-risk status is still unknown.",
  "{n} 个当天成交够大的市场前一天还没有读数（刚进快照），算不出增减。":
    "No change for {n} market(s) that traded enough that day: no reading the day before (they just joined the snapshot).",

  // 确信指数的仪表、走势和品类小倍图(图表化 V15)
  "确信指数 · 全站": "Conviction index · whole site",
  "确信指数 · 按品类": "Conviction index · by category",
  确信: "Conviction",
  激辩: "Contention",
  很确信: "Strong conviction",
  偏确信: "Leaning conviction",
  居中: "Middle",
  偏激辩: "Leaning contention",
  很激辩: "Strong contention",
  较前一天: "vs the day before",
  "较 7 天前": "vs 7 days earlier",
  "近 {d} 天": "Last {d} days",
  "全站确信指数 {v}，{band}；0 是确信，100 是激辩":
    "Site-wide conviction index {v}, {band}; 0 is conviction, 100 is contention",
  "{d}（UTC）全站 · {m} 个市场 · 成交 {usd}":
    "{d} (UTC), whole site · {m} markets · {usd} volume",
  "{d}（UTC）全站的日总量不到 {min}，这一天不给分。":
    "On {d} (UTC) the whole site traded less than {min}, so the day has no score.",
  "全站确信指数近 {d} 天的走势，0–100，虚线是 50。用左右方向键逐天查看。":
    "Site-wide conviction index over the last {d} days, 0–100, dashed line at 50. Use the left and right arrow keys to step through the days.",
  "那天全站的日总量不到 {min}，或者本站没有聚合":
    "The site traded less than {min} that day, or the site did not aggregate it",
  "{name}的确信指数，近 {d} 天，0–100":
    "{name} conviction index over the last {d} days, 0–100",
  "那天这个品类的日总量不到 {min}，没有分":
    "The category traded less than {min} that day; no score",
  "全站确信指数：和下面品类那张表同一个公式，把所有品类的市场并成一桶。四个分量（阵营对峙、小单和鲸鱼的方向对立、价格动荡、量能异动）加权成 0–100：高是激辩（两边对峙、价格动荡、放量），低是确信（一边倒、平静）。":
    "Site-wide conviction index: the same formula as the category table below, with every category's markets pooled into one. Four components (two camps facing off, small fills against whales, price swings, volume surge) are weighted into 0–100: high is contention (camps facing off, prices swinging, volume surging), low is conviction (one-sided and calm).",
  "读的是每个 UTC 日收盘后重建的市场日聚合（单笔 ≥ $2k 的成交），所以最新一天是昨天（UTC）。全站日总量不到 {min} 的日子不给分，线在那里断开；全站自己不足 3 天的基线时，量能异动按 0.5 算。":
    "It reads the daily market aggregate rebuilt after each UTC day closes (fills of $2k or more), so the newest day is yesterday (UTC). Days on which the whole site traded less than {min} have no score and leave a gap; while the site has under 3 days of its own baseline, the volume component counts as 0.5.",
  "研究读数：说的是市场之间分歧大不大，不说该买什么。不进信号与战绩。":
    "A research reading: it says how divided markets are, not what to buy. Not part of signals or the track record.",
  "成交最大的 {n} 个品类各一张卡，近 {d} 个有日聚合的日子，一天一个点；刻度都是 0–100，虚线是 50，卡和卡之间可以直接比高低。品类那天的日总量不到 {min} 没有分，线在那里断开。下面「确信指数」标签页列着每个品类的四个分量。":
    "One card for each of the {n} categories with the most volume, over the last {d} days with a daily aggregate, one point a day; every scale is 0–100 with a dashed line at 50, so heights compare directly across cards. A day on which the category traded less than {min} has no score and leaves a gap. The Conviction index tab below lists each category's four components.",
};
