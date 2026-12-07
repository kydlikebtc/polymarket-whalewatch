// accumulation 页字典分片 —— 键=中文原文,值=英文译文。由该页改造代理独家填写。
export const DICT_ACCUMULATION: Record<string, string> = {
  // Header（Etherscan 皮：12px 小标 + 24/600 标题 + 14px 描述）。
  // 标题键「拆单累计」与刷新时间「最后刷新 {time}」分别由 common / follow
  // 分片供给,同键同值不在此重复。
  "🧩 绕过单笔监控的建仓": "🧩 Position-building that slips past fill alerts",
  "同一钱包在同一市场的多笔小额买入，合并成一条。":
    "Many small buys by one wallet in one market, folded into a single row.",
  "拆单 / 累计买入榜": "Split-Buy / Accumulation Board",
  "按 (钱包·市场·结果) 聚合多笔小额买入，揪出绕过单笔监控的累积建仓":
    "Aggregates small buys by (wallet · market · outcome) to catch accumulation built to slip past single-trade monitoring",
  " · 最后刷新 {time}": " · last refreshed {time}",
  " · 加载中…": " · loading…",

  // Controls
  时间窗: "Window",
  精度: "Precision",
  // 调参说明,现在挂在筛选条「精度」标签的 title 上（不再是卡底说明条）
  "floor 越低越能抓到小额拆单，但时间窗越短":
    "A lower floor catches smaller split-buys but covers a shorter window",
  净买入: "Net buy",
  "自定义 USD": "Custom USD",
  "当前净买入 ≥": "Current net buy-in ≥",
  刷新: "Refresh",
  "自动刷新 30s": "Auto-refresh 30s",
  // 全页唯一的琥珀口径条 —— 只留会改变读数的那句
  "低于精度 floor 的卖出不可见 —— 净买入是上界":
    "Sells below the precision floor are invisible — net buy-in is an upper bound",

  // Error / stats / coverage callouts
  "扫描失败: {err}": "Scan failed: {err}",
  累积者数: "Accumulators",
  合计净买入: "Total net buy",
  最大净买入: "Max net buy",
  // KPI 分格卡的值与副行（第四格把当前筛选与覆盖窗口摆到台面上）
  "{n} 个钱包": "{n} wallets",
  "当前 {h}H 窗口": "Current {h}H window",
  统计口径: "Methodology",
  "{h}H · floor ${f}": "{h}H · floor ${f}",
  "≥3 笔 · 每笔 <$10k": "≥3 fills · each <$10k",
  " · 覆盖自 {time}": " · covered since {time}",
  // 截断告诫并进唯一那条琥珀口径条,不再自带一框
  "API 回看深度已用满，实际覆盖 {span}（自 {time} 起）":
    "API look-back depth exhausted; actual coverage {span} (since {time})",
  "API 回看深度已用满，窗口尾部未全覆盖":
    "API look-back depth exhausted; the tail of the window is not fully covered",
  "~{m} 分钟": "~{m} min",
  "~{h} 小时": "~{h}h",
  "~{h} 小时 {m} 分": "~{h}h {m}m",

  // Table states
  "上游缓存预热中，自动重试…":
    "Upstream cache warming up — retrying automatically…",
  "正在聚合 {hours}h 内的拆单买入 —— 首次深拉约 5-15 秒…":
    "Aggregating split-buys from the last {hours}h — the first deep pull takes ~5-15s…",
  该条件下暂无拆单累计: "No split-buy accumulation under these filters",
  "放宽净买入门槛、降低 floor 或拉长时间窗。":
    "Loosen the net-buy floor, lower the precision floor, or widen the window.",

  // 主表卡：标题条（卡底说明条已撤，其口径进了各列头 / 标记的 title）
  拆单累计榜: "Accumulation board",
  "· 共 {n} 组": "· {n} groups",

  // Table headers (+ mobile data-labels)
  钱包: "Wallet",
  地址年龄: "Wallet age",
  // 地址年龄并进钱包列后的合并列名（见 app/accumulation/page.tsx 表头注释）
  "钱包 · 地址年龄": "Wallet · Age",
  战绩: "Record",
  "已结算市场胜率 · 已实现盈亏（🏆 = 聪明钱白名单）":
    "Settled-market win rate · realized PnL (🏆 = smart-money whitelist)",
  "市场 · 结果": "Market · Outcome",
  标记: "Flags",
  "对冲嫌疑 = 同钱包也净买入了同市场的对侧结果；做市嫌疑 = 买卖高频交替。两类默认沉底":
    "Hedge suspicion = the wallet also net-bought the opposing outcome in this market; MM suspicion = rapid buy/sell flipping. Both sink to the bottom by default",
  // 表头缩短版：口径收进 (?) 的 title，列名不背长口径
  赔率: "Odds",
  时间: "Time",
  "成本敞口 = 留存净股数 × 买入均价 · 点击按净买入排序":
    "Cost-basis exposure = retained net shares × avg buy price · click to sort by net buy-in",
  点击按笔数排序: "Click to sort by fill count",
  点击按单笔最大排序: "Click to sort by max single buy",
  点击按毛买入排序: "Click to sort by gross buy",
  笔数: "Fills",
  单笔最大: "Max Single",
  毛买入: "Gross Buy",
  毛卖出: "Gross Sell",
  "结果名与标记跟在市场名下方：对冲嫌疑 = 同钱包也净买入了同市场的对侧结果；做市嫌疑 = 买卖高频交替。两类默认沉底":
    "Outcome name and flags sit under the market name. Hedge suspect = the same wallet also net-bought the opposite outcome of this market; MM suspect = rapid buy/sell alternation. Both sink to the bottom by default",
  "仅统计 ≥ 精度 floor 的卖出——更小的卖单在此精度下不可见，净买入应视为上界":
    "Counts only sells ≥ the precision floor — smaller sells are invisible at this precision, so treat net buy-in as an upper bound",

  // Row cells
  点击收起明细: "Click to collapse details",
  点击展开底层买单: "Click to expand underlying buys",
  "同钱包在同市场的对侧结果也有净买入——对冲/套利嫌疑，方向意图存疑。":
    "The same wallet also net-bought the opposing outcome in this market — hedge/arb suspicion, directional intent questionable. ",
  "按 1−价格 折算对侧买入后，本方向净买入约 ${n}（仅二元市场折算）。":
    "Converting the opposing buys at 1−price, net buy-in on this side is ≈${n} (binary markets only). ",
  "多结果市场仅标记不折算。":
    "Multi-outcome markets are flagged, not converted. ",
  默认沉底: "Sinks to the bottom by default",
  "对冲?": "Hedge?",
  "买卖高频交替（换向率 {pct}%，仅统计 ≥floor 的可见单，实际只高不低）——更像做市库存管理而非定向建仓。默认沉底":
    "Rapid buy/sell flipping (flip rate {pct}%, counting only visible fills ≥floor — the true rate is higher) — looks like market-maker inventory management rather than directional accumulation. Sinks to the bottom by default",
  "做市?": "MM?",
  "按 size 加权的平均买入价（赔率）": "Size-weighted average buy price (odds)",
  "首笔 {first} → 末笔 {last}": "First {first} → last {last}",
  "成本敞口 = 留存净股数 × 买入均价（{shares} 股 × {price}¢）· 窗口现金流 ${cashflow}":
    "Cost-basis exposure = retained net shares × avg buy price ({shares} shares × {price}¢) · window cashflow ${cashflow}",
  "{n} 买": "{n} buys",

  // Expanded detail (AccumDetail)
  "当前持仓（{outcome}）：": "Current position ({outcome}): ",
  " · 同市场其他结果：": " · other outcomes in this market: ",
  "、": ", ",
  "底层买单（共 {n} 笔，最新在前）":
    "Underlying buys ({n} fills, newest first)",
  金额: "Amount",
  "价格(赔率)": "Price (odds)",

  // Render-cap footer
  "显示其余 {n} 行": "Show remaining {n} rows",
  "统计卡已包含全部 {n} 组": "Stat cards already include all {n} groups",

  // 2026-10-30 UI 评审落地:口径标签
  净买入是上界: "Net buy is an upper bound",
  "只拉取高于 floor 的成交：同一钱包在 floor 以下的卖出看不到，所以「净买入 = 买入 − 卖出」只会偏高。floor 越低抓得越细，但能覆盖的时间窗越短。":
    'Only fills above the floor are fetched: a wallet\'s sells below the floor are invisible, so "net buy = buys − sells" can only run high. A lower floor catches finer detail but covers a shorter time window.',

  // 2026-11-05 第二轮 U12:引擎推过的过档(AccumPushes)
  引擎推过的过档: "Tier crossings the engine recorded",
  "· 近 {d} 天 {n} 条": "· {n} in the last {d} days",
  "研究读数，不是信号": "Research reading, not a signal",
  "推送记录这次没取到，刷新页面再试。":
    "The push record could not be loaded this time; reload the page to try again.",
  "正在读推送记录…": "Loading the push record…",
  "近 {d} 天引擎没有记下过档的拆单累计":
    "The engine recorded no split-buy tier crossings in the last {d} days",
  记下时间: "Recorded",
  过档: "Tier",
  留存成本: "Retained cost",
  买入笔数: "Buys",
  "即上面榜里的「净买入」：留存净股数 × 买入均价":
    'The same number as "Net buy" on the board above: retained net shares × average buy price',
  "买入均价 → 记下那一刻窗口里最后一笔的价格":
    "Average buy price → the last fill price in the window when it was recorded",
  "均价 → 当时价": "Avg → then",
  "引擎每 5 分钟看一遍近 6 小时、单笔 ≥$2k 的成交：同一钱包在同一市场同一结果上至少 {b} 笔买入、每笔都不到 {c}，留存成本过了 {tiers} 其中一档，就记一条，推给开了「拆单累计」的 Telegram 目标和订了它的个人规则。同一钱包、市场、结果 {h} 小时内只在升档时再记；对冲嫌疑、做市嫌疑和交易过 ≥1000 个市场的钱包不记。一轮最多逐条推 {cap} 条，其余合成一条。":
    "Every 5 minutes the engine reads the last 6 hours of fills of $2k or more. When one wallet has made at least {b} buys of the same outcome in the same market, each under {c}, and its retained cost crosses one of the {tiers} tiers, it records one line and pushes it to the Telegram targets that turned on Split-buy accumulation and to personal rules that subscribe to it. The same wallet, market and outcome is recorded again within {h} hours only when it reaches a higher tier; suspected hedges, suspected market making and wallets that have traded 1,000 or more markets are left out. At most {cap} are pushed one by one in a round; the rest go into one summary.",
  "这是研究读数，不是信号：不进战绩，攒满 30 天前向记录再决定进不进 /record。上面的榜按你的筛选现算，这里是引擎当时记下的，两边数字不一定一样。":
    "This is a research reading, not a signal: it is not part of the record, and whether it enters /record will be decided after 30 days of forward records. The board above is computed now from your filters; this is what the engine recorded at the time, so the numbers need not match.",
  "留存成本（对数）": "Retained cost (log)",
  "一个泡泡是引擎记下的一条过档：横轴是记下的时刻（日期按 UTC），纵轴是那一刻的留存成本，按对数画；$25K、$50K、$100K、$250K 四道横线就是四档，泡泡落在哪两道线之间就是过了哪一档。面积和留存成本成正比，刻度固定，{ref} 画最大。":
    "One bubble is one tier crossing the engine recorded: across is when it was recorded (dates in UTC), up is the retained cost at that moment on a log scale; the four lines at $25K, $50K, $100K and $250K are the four tiers, so the two lines a bubble sits between tell which tier it passed. Area is proportional to the retained cost on a fixed scale, with {ref} drawn largest.",
  "颜色是记下那一刻这个钱包在本站的身份：白名单、池内（不在白名单）、发现页的候选，都不是的画灰。同一个钱包、市场、结果升档会再记一条，所以一串往上走的泡泡常常是同一个人在加。":
    "Colour is the wallet's standing on this site when it was recorded: whitelist, in the pool (not whitelisted), a candidate from Discovery, and grey for none of these. The same wallet, market and outcome is recorded again when it moves up a tier, so a run of rising bubbles is often one wallet adding.",
  "和下面的表是同一份记录：表只列最新 50 条，这里画近 {d} 天的全部。悬停、点按或用方向键看一条；点一下泡泡（手机上点两下）在新标签页打开市场卡。研究读数，不是信号，不进战绩。":
    "Same record as the table below: the table lists only the latest 50, this draws all of the last {d} days. Hover, tap or use the arrow keys to read one; click a bubble (tap twice on a phone) to open its market card in a new tab. A research reading, not a signal, and not in the record.",
  过档时间轴: "Tier crossings over time",
  "近 {d} 天 {n} 条": "{n} in the last {d} days",
  "太多了：只画了最新的 {n} 条，更早的没画。":
    "Too many: only the latest {n} are drawn, older ones are not.",
  "面积和留存成本成正比 · 点泡泡打开市场卡":
    "Area is proportional to retained cost · click a bubble to open the market card",
  "过档时间轴：近 {d} 天 {n} 条，横轴是记下的时刻，纵轴是留存成本（对数），面积和留存成本成正比。用左右方向键逐条查看，回车在新标签页打开市场卡。":
    "Tier crossings over time: {n} in the last {d} days, across is when each was recorded, up is the retained cost (log), area proportional to it. Use the left and right arrow keys to step through them; Enter opens the market card in a new tab.",
  "过 {tier} 档": "passed {tier}",
  都不是: "None of these",
  跨天建仓: "Multi-day build",
  "{n} 张合单": "{n} orders",
  "标「跨天建仓」的是建仓层并进来的：同一钱包同一结果的合单前后相隔不超过 48 小时串成一次，最长 14 天，卖出过半断开；买入笔数那一格是合单张数。":
    "Rows tagged Multi-day build come from the build layer: one wallet's orders on one outcome no more than 48 hours apart chain into one build, 14 days at most, broken by selling more than half; the buy count there is the number of orders.",
};
