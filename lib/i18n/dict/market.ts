// market 页字典分片 —— 键=中文原文,值=英文译文。由该页改造代理独家填写。
// 覆盖 /market 入口页 + /market/[conditionId] 市场信号卡两个客户端组件。
export const DICT_MARKET: Record<string, string> = {
  // -------- 入口页(app/market/page.tsx)
  "🎯 市场信号卡": "🎯 Market Signal Card",
  "粘贴 Polymarket 市场链接 / market slug / conditionId——10 秒看清这个市场里聪明钱在做什么：共识/分歧状态、留存敞口、拆单累计、新钱包异常流、本工具告警战绩。":
    "Paste a Polymarket market URL / market slug / conditionId — see in 10 seconds what smart money is doing in this market: consensus/split status, retained exposure, split-buy accumulation, fresh-wallet unusual flow, and this tool's alert record.",
  "https://polymarket.com/event/… 或 market slug 或 0x…":
    "https://polymarket.com/event/… or market slug or 0x…",
  "市场链接或 slug": "Market URL or slug",
  "解析中…": "Resolving…",
  查看: "View",
  解析失败: "Could not resolve",
  "该事件包含 {n} 个市场，选择一个：":
    "This event contains {n} markets — pick one:",

  // -------- 卡片页:加载/头部
  "加载失败：": "Failed to load: ",
  "聚合中…": "Aggregating…",
  "窗口近 {h}h · {n} 笔 ≥$500 成交": "window: last {h}h · {n} trades ≥$500",
  "（窗口触顶截断，指标为下界）": " (window capped — figures are lower bounds)",
  已结算: "Settled",
  "24h 量 ${v} · ": "24h vol ${v} · ",
  "流动性 ${v} · ": "Liquidity ${v} · ",
  距结算: "Settles in",
  "{n}天": "{n}d",
  "现价 · {o}": "Now · {o}",

  // -------- 共识 / 分歧判定
  聪明钱共识: "Smart-money consensus",
  "：{n} 个白名单钱包买入 ": ": {n} whitelist wallets bought ",
  " · 合计净买入 ${v} · 均价 {p}": " · combined net buys ${v} · avg {p}",
  聪明钱分歧: "Smart-money disagreement",
  "（{tilt}）：": " ({tilt}): ",
  一边倒: "lopsided",
  势均力敌: "evenly matched",
  "{o} {n} 钱包 ${v}": "{o} {n} wallets ${v}",
  "窗口内无聪明钱共识/分歧（阈值：≥2 白名单钱包各 ≥$5k 敞口）":
    "No smart-money consensus/split in window (threshold: ≥2 whitelist wallets, ≥$5k exposure each)",

  // -------- 聪明钱留存敞口
  "🏆 聪明钱留存敞口（近 {h}h · 净股数 × 买入均价）":
    "🏆 Smart-money retained exposure (last {h}h · net shares × avg buy price)",
  窗口内无白名单钱包留仓: "No whitelist wallet holding in window",
  "🏆 聪明钱窗口台账（近 {h}h · 市场已结算）":
    "🏆 Smart-money window ledger (last {h}h · market settled)",
  // 结算口径:会改变读数的那句留在卡底一行,REDEEM 的推理限制进表头 title
  "市场已结算：敞口归零，表中是窗口内的成交事实，不是当前持仓。":
    "Market settled: exposure zeroed — the table shows the window's trade facts, not current holdings.",
  "赎回（REDEEM）不走成交流水，无法从买卖推算，故结算后不声称任何仓位「仍持有」。":
    "Redemptions (REDEEM) never appear in the trade feed and cannot be inferred from buys/sells, so nothing is claimed to be STILL held after settlement.",
  结果: "Outcome",
  钱包: "Wallet",
  敞口: "Exposure",
  窗口净股数: "Net shares in window",
  窗口净买入: "Net bought in window",
  "{o} {n} 钱包 · 窗口净买入 ${v}":
    "{o} {n} wallets · ${v} net bought in window",
  "🧩 拆单累计（≥3 笔 · 单笔 <$10k · 窗口净买入 ≥$2k）":
    "🧩 Split-buy accumulation (≥3 fills · <$10k each · ≥$2k net bought in window)",
  买入均价: "Avg buy price",
  "评分/胜率": "Score / win rate",
  "做市机器人：池内保留但不计入共识/分歧投票":
    "Market-maker bot: kept in the pool but excluded from consensus/split votes",

  // -------- 拆单累计
  "🧩 拆单累计（≥3 笔 · 单笔 <$10k · 敞口 ≥$2k）":
    "🧩 Split-buy accumulation (≥3 trades · each <$10k · exposure ≥$2k)",
  窗口内无拆单累计: "No split-buy accumulation in window",
  笔数: "Fills",
  均价: "Avg price",
  标记: "Flags",
  "对冲? ": "hedge? ",
  "做市?": "MM?",

  // -------- 新钱包异常流
  "🆕 新钱包异常流（账龄 ≤7 天 · 单笔 ≥$5k 买入）":
    "🆕 Fresh-wallet unusual flow (age ≤7d · single buy ≥$5k)",
  窗口内无新钱包大额买入: "No large fresh-wallet buys in window",
  账龄: "Age",
  金额: "Amount",
  价格: "Price",
  时间: "Time",
  "{n}小时": "{n}h",

  // -------- 本工具告警史
  "📐 本工具告警史（90 天内 · 含验证结果）":
    "📐 This tool's alert history (90 days · with verification)",
  该市场暂无本工具告警: "No alerts from this tool for this market yet",
  类型: "Type",
  方向: "Side",
  "信号后 1h / 24h 市场价": "Market price 1h / 24h after the signal",
  "结算验证：✅ 命中 ❌ 反向 ➖ 平":
    "Settlement check: ✅ hit ❌ wrong side ➖ push",
  结算: "Settlement",
  "🔴卖": "🔴 Sell",
  "🟢买": "🟢 Buy",
  // 时光机 · 复盘(第二梯队八件套,2026-08-28)
  "🕰 复盘（价格曲线 × 本站告警 × 结算）":
    "🕰 Replay (price curve × this site's alerts × settlement)",
  "加载复盘（拉一次价格曲线）": "Load replay (fetches the price curve once)",
  // 图下的坐标口径压成一行「·」串(旧的四句版已废)
  "曲线为 {o} 一侧 · 另一侧按 1−p 映射（标记带 ↔）":
    "Curve = the {o} side · the other side maps via 1−p (markers carry ↔)",
  "曲线为 {o} 一侧 · 非二元，其余边不显示告警":
    "Curve = the {o} side · non-binary, other sides show no alerts",
  虚线为结算价: "Dashed line = settlement price",
  "标记色：💰大单 🏆聪明钱 🔥共识 🐣同批新钱包。":
    "Marker colors: 💰 large · 🏆 smart · 🔥 consensus · 🐣 cohort.",
  "该区间没有价格历史点（市场太新或曲线不可用）。":
    "No price-history points in this range (market too new or curve unavailable).",

  // -------- 市场脉搏标签条(2026-08-31)。标签文字本身(异常/分歧/无鲸/洗量、
  // 品类名)复用 pulse 分片与 categoryLabel,此处只放本页独有的时间口径提示 ——
  // 卡片其余字段是此刻的窗口,榜单标记是已收盘那个 UTC 日的判定,不写明会被混读。
  "{d}（UTC）日榜判定，不是此刻窗口":
    "From the {d} (UTC) daily boards, not the live window",
  "{d}（UTC）异常分 {s}/100": "Anomaly score {s}/100 on {d} (UTC)",
  "异常分 {s}": "Anomaly {s}",

  // ===================================================================
  // Etherscan 风改皮(设计稿 11「市场卡 · 粘贴落地页」/ 12「五段式信号卡」)
  // 新增的文案。旧键留在上面没删:它们是上一版版式的措辞,删掉只会让回滚
  // 时英文界面出洞,留着不占运行时成本。
  // ===================================================================

  // -------- 落地页(设计稿 11)
  "🃏 单市场信号卡": "🃏 Single-market signal card",
  "粘贴任何能指认一个市场的东西，10 秒看清聪明钱在这个市场里做了什么。":
    "Paste anything that identifies a market — see in 10 seconds what smart money did in it.",
  支持三种格式: "Three accepted formats",
  事件链接: "Event URL",
  卡里会告诉你: "What the card tells you",
  "共识 / 分歧状态": "Consensus / disagreement state",
  白名单站哪一侧: "Which side the whitelist is on",
  谁在蚂蚁搬家: "Who is building a position in small bites",
  留存敞口: "Retained exposure",
  "净股数 × 买入均价": "Net shares × avg buy price",
  新钱包异常流: "Fresh-wallet unusual flow",
  "账龄 ≤7 天的重注": "Big bets from wallets ≤7 days old",
  本工具告警战绩: "This tool's alert record",
  "90 天内 · 含验证结果": "90 days · with verification",
  持仓透视: "Holders",
  "谁拿着、赚还是亏": "Who holds it, up or down",

  // -------- 卡片页:口径条与 KPI(设计稿 12)
  "窗口触顶截断：成交超过分页上限，下方计数与金额都是下界。":
    "Window capped: trades exceeded the pagination limit — every count and amount below is a lower bound.",
  "24h 量": "24h volume",
  聪明钱这一侧: "Smart money is on this side",
  窗口留存敞口: "Retained exposure in window",
  // 24h 量那格的副行按存在与否拼接,分隔符「 · 」由代码补 —— 旧键
  // 「流动性 ${v} · 」把分隔符焊死在译文里,volume24hr 为空时会拖出一条尾巴。
  "流动性 ${v}": "Liquidity ${v}",
  "在 Polymarket 打开这个市场": "Open this market on Polymarket",

  // -------- 共识 / 分歧判定条
  "{n} 个白名单钱包买入 {o}": "{n} whitelist wallets bought {o}",
  "⚖️ 分歧": "⚖️ Disagreement",
  "🤖 做市机器人不计入共识投票":
    "🤖 Market-maker bots are excluded from consensus votes",

  // -------- 五段的段名与口径后缀(段名 600、口径 400 muted,分两个键)
  复盘: "Replay",
  "价格曲线 × 本站告警 × 结算": "price curve × this site's alerts × settlement",
  聪明钱留存敞口: "Smart-money retained exposure",
  聪明钱窗口台账: "Smart-money window ledger",
  "近 {h}h · 净股数 × 买入均价": "last {h}h · net shares × avg buy price",
  "近 {h}h · 市场已结算": "last {h}h · market settled",
  "≥3 笔 · 单笔 <$10k · 敞口 ≥$2k": "≥3 fills · <$10k each · ≥$2k exposure",
  "≥3 笔 · 单笔 <$10k · 窗口净买入 ≥$2k":
    "≥3 fills · <$10k each · ≥$2k net bought in window",
  "账龄 ≤7 天 · 单笔 ≥$5k 买入": "age ≤7d · single buy ≥$5k",
  本工具告警史: "This tool's alert history",

  // -------- 表内标记与判定徽章
  "🤖 做市": "🤖 MM",
  疑似对冲: "Possible hedge",
  "🤖 疑似做市": "🤖 Possible market making",
  "✅ 命中": "✅ Hit",
  "❌ 反向": "❌ Wrong side",
  "➖ 平": "➖ Push",
  "「—」是判不了不是 0：价格 = 缺 asset 取不到价 · 1h/24h = 该时点无价格历史。":
    "A dash means undecidable, not zero: price = no asset, no price readable · 1h/24h = no price history at that moment.",

  // -------- 01 复盘未加载态
  拉一次价格曲线: "Fetch the price curve once",
  "点一下才拉曲线 —— 这页对上游仍是零请求":
    "Nothing is fetched until you click — this page stays at zero upstream requests",
  "🐣 同批新钱包": "🐣 Fresh-Wallet Cohort",
  "曲线为第一结果一侧 · 另一侧按 1−p 映射（标记带 ↔）":
    "Curve shows the first outcome's side · the other side maps via 1−p (markers carry ↔)",

  // -------- 复盘图的色样图例(替掉旧的「标记色：💰大单 …」那句)。
  // 「聪明钱」「共识」「同批新钱包」三个键已在 alerts / consensus 分片里,
  // 跨分片同键异值会红,故这里只补本页缺的「大单」与图例小标。
  大单: "Large trade",
  标记色: "Marker colors",

  // -------- 01 复盘的近 7 天视图(2026-11-03,/v2/prices-history 1 分钟曲线 +
  // 全部大额成交)。「24 小时」「7 天」两个档名已在 discovery 分片,同值复用。
  "6 小时": "6h",
  全程: "All",
  复盘区间: "Replay range",
  "价格曲线 × 本站告警 × 大额成交 × 结算":
    "price curve × this site's alerts × large fills × settlement",
  "默认近 7 天 · 1 分钟一个点 · 叠上这段时间的全部大额成交":
    "Last 7 days by default · one point a minute · every large fill in that time overlaid",
  "曲线：Polymarket Data API，1 分钟一个点 · 只用于展示":
    "Curve: Polymarket Data API, one point a minute · for display only",
  "曲线：Polymarket Data API，10 分钟到 3 小时一个点（越早越粗）":
    "Curve: Polymarket Data API, one point every 10 minutes to 3 hours (coarser further back)",
  "1 分钟价格上游只留 7 天，这个市场收盘更早，只有全程":
    "Upstream keeps 1-minute prices for 7 days only; this market closed earlier, so only All is available",
  "另有 {n} 条更早的本站告警，切到「全程」看":
    "{n} earlier alerts from this site: switch to All to see them",
  "近 7 天曲线没取到（{err}），先显示全程":
    "Couldn't fetch the 7-day curve ({err}); showing All instead",
  "曲线有一段没拿全，中间可能有缺口":
    "Part of the curve came back incomplete; it may have a gap",
  "本站告警只标了最近 {n} 条":
    "Only the latest {n} alerts from this site are marked",
  "本站告警只标了最早 {n} 条":
    "Only the earliest {n} alerts from this site are marked",
  "大额成交没取到（{err}），图上只有本站告警":
    "Couldn't fetch the large fills ({err}); the chart shows this site's alerts only",
  "大额成交太多，只叠了最近 {n} 笔":
    "Too many large fills; only the latest {n} are drawn",
  "空心圈 · 全部大额成交": "Rings · every large fill",
  "{n} 笔": "{n} fills",
  "大额成交（全市场）": "Large fill (whole market)",

  // -------- 03 持仓透视(2026-11-03,/v2/holders + /v2/oi,点一下才拉)
  // 「持仓透视」键在上面的落地页一节。表头沿用 wallet 分片的
  // 份额 / 建仓均价 / 市值 / 浮动盈亏,两页说同一件事用同一套词。
  "官方持仓快照 · 每边前 {n} 名":
    "official holdings snapshot · top {n} per side",
  拉一次持有人: "Fetch the holders once",
  "点一下才查持有人 —— 这页对上游仍是零请求":
    "Holders are fetched only when you click — this page stays at zero upstream requests",
  "每边按份额前 100 名 · 建仓均价和成本分布 · 市值 · 浮动盈亏 · 聪明钱标记":
    "Top 100 per side by shares · avg entry and cost distribution · value · unrealized P/L · smart-money tags",
  上游没有这个市场的持仓数据: "Upstream has no holdings for this market",
  未平仓量: "Open interest",
  "前 {n} 名持有人占 {p}%": "Top {n} holders hold {p}%",
  "{o} · 聪明钱持仓": "{o} · smart-money holdings",
  "{n} 人 · 前 {m} 名共 ${v}": "smart wallets: {n} · the top {m} hold ${v}",
  "{n} 人 · 列出的 {m} 人共 ${v}":
    "smart wallets: {n} · the {m} listed hold ${v}",
  结果未知: "Unknown outcome",
  "建仓成本 ÷ 份额，不含手续费，与浮动盈亏同口径":
    "Entry cost ÷ shares, fees excluded — the same basis as unrealized P/L",
  "{name} · {address} · 新标签打开钱包档案":
    "{name} · {address} · open the wallet dossier in a new tab",
  两边都持: "Both sides",
  "这个钱包在另一边的名单里也有持仓：这里的份额是这一边的毛持仓，不是净方向。":
    "This wallet is also listed on the other side: the shares here are its gross holding on this side, not its net direction.",
  "收起，每边只看前 {n} 名": "Collapse to the top {n} per side",
  "官方持仓快照（{time}），每边按份额取前 {n} 名；和 02 段按近 24h 成交推出来的留存敞口不是一个口径。":
    "Official holdings snapshot ({time}), top {n} per side by shares — a different measure from section 02's retained exposure, which is inferred from the last 24h of trades.",
  "份额是这一边的毛持仓，两边都持有的钱包两边各列一次 · 均价与盈亏按不含手续费的成本算，上游成本为 0 的记「—」 · 🤖 做市不计入聪明钱合计 · 评分只有本站聪明钱池成员才有":
    "Shares are the gross holding on that side, so a wallet holding both sides is listed on each · avg entry and P/L use the fee-exclusive cost, and a dash where the upstream cost is 0 · 🤖 market makers are left out of the smart-money totals · only members of this site's smart-money pool have a score",
  "已剔除负风险转换的 No 销毁地址：转换掉的 No 份额会转到那里作废，它不是持有人。":
    "The neg-risk No burn address is left out: converted No shares are sent there to be voided, so it is not a holder.",
  "市场已结算：这里只剩还没赎回的仓位，所以不画成本分布。":
    "Market settled: only positions not yet redeemed are left here, so there is no cost distribution.",
  // 结算进度(2026-11-03,/v2/resolutions)
  查结算进度: "Check resolution",
  "查询中…": "Checking…",
  "只展示 UMA 结算走到哪一步，不改本站的结算判定 · 点一下查 1 次上游":
    "Shows how far UMA resolution has got. Display only: it does not change how this site settles anything · one upstream request per click",
  // -------- 结算说明(W3)
  "结算说明 · Polymarket 在这个市场上贴的，讲清楚按什么结算":
    "Resolution clarification · posted by Polymarket on this market to spell out how it settles",
  "{t} 贴出": "Posted {t}",
  收起更早的说明: "Hide earlier clarifications",
  "还有 {n} 条更早的说明": "{n} earlier clarification(s)",
  "原文以 Polymarket 市场页为准；本站只是转述，结算判定和战绩不看它。":
    "Polymarket's market page has the authoritative text; this is a copy, and neither settlement here nor the record reads it.",
  "挑战期到 {t}": "challenge window ends {t}",
  "UMA 第 {n} 轮": "UMA round {n}",
  "提议 {p} 次 · 质疑 {d} 次": "{p} proposal(s) · {d} dispute(s)",
  "结算进度没查到，稍后再试":
    "Couldn't load the resolution status. Try again shortly.",
  上游没有这个市场的结算记录: "No resolution record upstream for this market",
  五五开: "50-50",
  "第 {n} 个结果": "outcome #{n}",
  "结算：待提议": "Resolution: no proposal yet",
  "结算：挑战期": "Resolution: challenge window",
  "提议 {o}": "proposed {o}",
  "预计 {t}": "expected {t}",
  "结算：被质疑": "Resolution: challenged",
  "被质疑的提议 {o}": "challenged proposal {o}",
  "自 {t}": "since {t}",
  等重新提议: "awaiting a new proposal",
  "结算：UMA 投票中": "Resolution: UMA vote",
  "被争议的提议 {o}": "disputed proposal {o}",
  "结算：已结算": "Resolution: resolved",
  "结果 {o}": "outcome {o}",
  "结算状态 {s}": "Resolution status: {s}",
  "UMA 结算进度（Polymarket 官方结算接口），只展示，不改本站的结算判定；预计时间是上游估计，不是保证":
    "UMA resolution progress from Polymarket's resolution API. Display only: it does not change how this site settles anything. The expected time is an upstream estimate, not a deadline.",
  超时复核中: "Extended review",
  曾被质疑: "Was challenged",

  // -------- 04 未平仓量走势(第二轮 U5,2026-11-04,本地快照,零上游)
  // 「未平仓量」「当天成交」「一天增减」「读法」「前一天 {v}」与读法四个词沿用
  // 上面和 pulse 分片的译文;「连涨 / 连跌 {n} 天」在 pulse 分片。
  未平仓量走势: "Open interest trend",
  "每天 UTC 0 点后读一次 · 只展示": "read daily after 00:00 UTC · display only",
  未平仓量走势的区间: "Open interest trend range",
  这个市场还没有未平仓量读数: "No open interest readings for this market yet",
  "引擎每天 UTC 0 点后，给前 {d} 天有过单笔 ≥$2k 成交的市场各读一次未平仓量；这个市场进了这个集合，第二天起这里就有曲线。":
    "Just after 00:00 UTC each day the engine reads open interest for every market with a fill of ≥$2k in the previous {d} days; once this market is in that set, the curve starts here the next day.",
  "近 {n} 天没有这个市场的读数；最近一次是 {d}。":
    "No readings for this market in the last {n} days; the latest was {d}.",
  这段时间没有这个市场的读数: "No readings for this market in this period",
  "只有 {d} 一次读数，相邻两天都有读数才算得出增减":
    "Only one reading ({d}); a change needs readings on two consecutive days",
  "涨 {u} 天 · 跌 {d} 天 · 平 {f} 天": "up {u} d · down {d} d · flat {f} d",
  "最大一天 {d} 占增量 {p}": "biggest day {d}: {p} of the increase",
  "最大一天 {d} 占减量 {p}": "biggest day {d}: {p} of the decrease",
  "{n} 天缺读数": "{n} d without readings",
  "负风险盘：未平仓量会跟着价格动，涨跌不全是资金进出":
    "Negative-risk market: open interest moves with price here, so a rise or fall is not all money moving",
  "近 {n} 天未平仓量：{change}，涨 {up} 天、跌 {down} 天。用左右方向键逐天查看。":
    "Open interest over the last {n} days: {change}, up on {up} days, down on {down}. Use the left and right arrow keys to step through the days.",
  "{o} 当天价格变化": "{o} price change that day",
  当天价格变化: "Price change that day",
  "未平仓量 {a} → {b}": "Open interest {a} → {b}",
  "当天成交 {v}": "day's volume {v}",
  当天成交还没聚合: "day's volume not aggregated yet",
  "{o} 价格 {a} → {b}": "{o} price {a} → {b}",
  "这天没有 ≥$2k 的成交价": "no fill of ≥$2k that day",
  "两次读数隔了 {h} 小时，不是一天":
    "the two readings were {h} hours apart, not a day",
  "这天缺读数，算不出增减":
    "a reading is missing, so there is no change for this day",
  "日期（UTC）": "Date (UTC)",
  // 不含汉字、只差标点的两个键:英文界面用半角括号。
  "{d}（UTC）": "{d} (UTC)",
  "（{p}）": " ({p})",
  "{o} 价格": "{o} price",
  "读数隔 {h} 小时": "readings {h} h apart",
  "收起，只看最近 {n} 天": "Collapse to the latest {n} days",
  "展开全部 {total} 天": "Show all {total} days",
  "引擎每天 UTC 0 点后给前 {d} 天有过单笔 ≥$2k 成交的市场读一次未平仓量，留 35 天；相邻两天相减是那天的增减，缺一天的读数曲线就断开。一天的增减不到 {usd}、也不到前一天读数的 {pct} 记平。成交是那天单笔 ≥$2k 的合计；价格是那天第一笔和最后一笔 ≥$2k 成交的价，写成同一边（成交在另一边的按 1 − 价折过来）。只是展示，不进信号与战绩。":
    "Just after 00:00 UTC each day the engine reads open interest for markets with a fill of ≥$2k in the previous {d} days, and keeps 35 days; two consecutive readings give that day's change, and a missing reading breaks the line. A day's change under {usd} and under {pct} of the previous reading counts as flat. Volume is that day's fills of ≥$2k each; the prices are the first and last fills of ≥$2k that day, quoted on one side (fills on the other side are converted as 1 − price). Display only: not part of signals or the record.",

  // -------- 01 复盘图下的三条叠层窄带(第二轮 U10,ReplayLanes.tsx)
  "下面三条带和价格共用一条时间轴、各自一根纵轴：分歧轨迹是近 {h} 小时单笔 ≥ {floor} 的成交里，聪明钱按质量加权的净买押在 {o} 的占比，每 5 分钟一行；持仓是每天最后一张快照里 ≥ {n} 个池内钱包持有的一边；未平仓量每天 UTC 0 点后读一次。全是本站自己攒的读数，不多打上游，只是展示，不进信号与战绩。":
    "The three strips below share the price chart's time axis, each with its own vertical scale. The split track is the share of smart money's quality-weighted net buying, among fills of ≥ {floor} each over the last {h} hours, that sits on {o}, one row every 5 minutes; holdings are the sides held by ≥ {n} pool wallets in each day's last snapshot; open interest is read once a day just after 00:00 UTC. All are readings this site collects itself, with no extra upstream calls. Display only: not part of signals or the record.",
  "叠层（分歧轨迹、持仓、未平仓量）没读出来，图上只有价格":
    "The overlay strips (split track, holdings, open interest) could not be read; the chart shows price only",
  "叠层读数：分歧轨迹、聪明钱持仓、未平仓量。用左右方向键逐点查看。":
    "Overlay readings: split track, smart-money holdings, open interest. Use the left and right arrow keys to step through.",
  "{time}：价格 {p}，分歧 {tilt}，持仓 {hold}，未平仓量 {oi}":
    "{time}: price {p}, split {tilt}, holdings {hold}, open interest {oi}",
  最新: "Latest",
  "悬停、点按或用 ← → 逐点看": "Hover, tap or use ← → to step through",
  分歧轨迹: "Split track",
  "聪明钱押 {o} 的占比": "Smart money's share on {o}",
  不在分歧里: "Not split",
  "领先 {lead} · 少数边净买 {usd}":
    "{lead} leads · minority side net buy {usd}",
  "非二元市场，不画分歧轨迹": "Not a binary market, so no split track",
  "不知道曲线那一边的结果名，不画分歧轨迹":
    "The curve side's outcome name is unknown, so no split track",
  "这段时间不在分歧里：两边都有聪明钱净买 ≥ {usd} 才记一行":
    "Not split during this period: a row is only kept when smart money net-buys ≥ {usd} on both sides",
  "分歧轨迹只留 {d} 天": "The split track keeps {d} days",
  "分歧轨迹只留 {d} 天，更早的没有":
    "The split track keeps {d} days; nothing earlier",
  "{n} 条快照的结果名对不上曲线那一边，没画":
    "{n} snapshots name outcomes that do not match the curve side and are not drawn",
  聪明钱持仓: "Smart-money holdings",
  "{o} 市值 {v}（成本 {c}）· {n} 个钱包":
    "{o} worth {v} (cost {c}) · {n} wallets",
  "{o} 不到 {n} 个池内钱包": "{o} held by fewer than {n} pool wallets",
  "这段时间没有哪一边有 ≥ {n} 个池内钱包持有":
    "Neither side was held by ≥ {n} pool wallets during this period",
  "持仓存档只留 {d} 天": "The holdings archive keeps {d} days",
  "{d} UTC 的读数": "reading of {d} UTC",
  "这段时间没有未平仓量读数：引擎每天只给近期有大额成交的市场读一次":
    "No open-interest readings during this period: the engine reads it once a day, and only for markets with recent large fills",
  "未平仓量只留 {d} 天": "Open interest keeps {d} days",
  "负风险盘：未平仓量跟着价格动，不能直接读成钱进钱出":
    "Negative-risk market: open interest moves with price and cannot be read directly as money coming in or out",
  "成本 {c} · {n} 个钱包": "cost {c} · {n} wallets",
  收起逐日读数: "Hide daily readings",
  "逐日读数（{n} 天）": "Daily readings ({n} days)",
  "{o} 持仓": "{o} holdings",
  "押 {o} 的占比": "Share on {o}",
  "{n} 次快照": "{n} snapshots",

  // -------- 08 出现在哪些组合单里(第二轮 U10,CombosSection.tsx)
  出现在哪些组合单里: "Combos that include this market",
  "组合单雷达收录的 · 只算买入 · 只展示":
    "from the combo radar · buys only · display only",
  "近 {d} 天收录的组合单里，没有一条腿押在这个市场上":
    "None of the combos collected in the last {d} days has a leg on this market",
  "组合单雷达只收单笔 ≥ {min} 的组合单成交。":
    "The combo radar only collects combo fills of ≥ {min} each.",
  "还有 {n} 笔收录的买入没查到腿，查到后这里可能会多几个。":
    "{n} collected buys still have no legs; once their legs are read, more may show up here.",
  去组合单雷达: "Open the combo radar",
  "全中押 {o}": "All-win side on {o}",
  "{n} 个 · {usd}": "{n} · {usd}",
  买反过来: "Not-all-win side",
  买全中: "All-win side",
  这条腿押: "This leg backs",
  其余的腿: "Other legs",
  组合单结果: "Combo result",
  最近买入: "Latest buy",
  "共 {n} 条腿 · 这条腿 {p}": "{n} legs · this leg {p}",
  "共 {n} 条腿": "{n} legs",
  "另有 {usd} 不知道买的哪边": "plus {usd} on an unknown side",
  "{w} 个钱包 · 中了得 {p}": "{w} wallets · pays {p} if it wins",
  腿还没查全: "Legs not read yet",
  全中: "All won",
  没全中: "Not all won",
  "只列最近有买入的 {n} 个，共 {total} 个":
    "Showing the {n} with the latest buys, of {total}",
  "组合单雷达收录单笔 ≥ {min} 的组合单成交，留 {d} 天。腿有真市场 id 的按它认，只有持仓接口给的腿按市场短名认。买全中 = 押这条腿和其余几条腿都中；买反过来 = 押不全中，和这个市场押哪边无关。只是展示，不进信号与战绩。":
    "The combo radar collects combo fills of ≥ {min} each and keeps them {d} days. Legs that carry a real market id are matched by it; legs that only come from the positions API are matched by the market slug. All-win side = betting this leg and every other leg win; not-all-win side = betting they do not all win, which says nothing about which way this market goes. Display only: not part of signals or the record.",
  "在组合单雷达里看近 {d} 天的逐笔成交":
    "See the last {d} days of fills in the combo radar",
  // 持有人成本分布(G8,2026-11-11):03 段同一份名单按建仓均价分格
  持有人成本分布: "Holder cost distribution",
  "每边前 {n} 名里有成本价的份额，按建仓均价分格；现价线右边是水下":
    "Shares with a cost basis among the top {n} per side, bucketed by avg entry; right of the price line is underwater",
  现价没读到: "Price not read",
  "水下 {p} 的份额 · {n} 人": "{p} of shares underwater · {n} holders",
  "浮亏 ${v}": "Paper loss ${v}",
  "名单里没有人有成本价，画不出分布":
    "Nobody on the list has a cost basis, so there is no distribution",
  "另有 {n} 人没有成本价（{s} 股），不在图里":
    "{n} more without a cost basis ({s} shares), not in the chart",
  "跌到 {p}：水下 {pct} 的份额": "Falls to {p}: {pct} of shares underwater",
  "涨到 {p}：水下 {pct} 的份额": "Rises to {p}: {pct} of shares underwater",
  "现价 {p}：水下 {pct} 的份额": "Now at {p}: {pct} of shares underwater",
  "{n} 人 · {s} 股 · 浮亏 ${v}": "{n} holders · {s} shares · paper loss ${v}",
  "比现在多 {n} 人 · {s} 股": "{n} holders · {s} shares more than now",
  "比现在少 {n} 人 · {s} 股": "{n} holders · {s} shares fewer than now",
  "{o} 持有人按建仓均价的份额分布":
    "{o} holders' shares by average entry price",
  "建仓均价 {r}": "Avg entry {r}",
  "{n} 人 · {s} 股": "{n} holders · {s} shares",
  没有人: "nobody",
  "成本分布只画名单里有成本价的人：建仓均价高于这份快照的现价算水下（不含手续费）。选一格看价格到那里时的水下仓：现价左边的格按跌到它的下沿算，右边的按涨到它的上沿算。名单外的人不在图里，水下占比是名单里的，不是全市场的。":
    "The cost distribution only plots listed holders with a cost basis: an avg entry above this snapshot's price counts as underwater (fees excluded). Pick a bucket to see what is underwater if the price gets there: buckets left of the price read as the price falling to their lower edge, buckets right of it as rising to their upper edge. Holders beyond the list are not in the chart, so the underwater share is the list's, not the whole market's.",

  // -------- 01 复盘的 K 线视图(图表化 V8,KlineView.tsx)
  "K 线": "Candles",
  价格曲线: "Price curve",
  复盘视图: "Replay view",
  "K 线 × 成交 × 大单流向 × 未平仓量":
    "Candles × volume × large-trade flow × open interest",
  "本站存的快照，打开就画": "From this site's own snapshots, drawn on open",
  价格曲线点一下才向上游拉:
    "The price curve is fetched from upstream only when you click",
  "这个市场没进过行情快照（成交最大的 1,000 个），没有 K 线，只有价格曲线。":
    "This market has never been in the market snapshot (the 1,000 largest by volume), so there are no candles, only the price curve.",
  "1 天": "1d",
  "K 线粒度": "Candle interval",
  大单门槛: "Large-trade floor",
  "{o} 的价格": "{o} price",
  "每 5 分钟成交": "Volume per 5 min",
  "大单净流入 {o}（{tier}）": "Large-trade net flow into {o} ({tier})",
  "这段时间没有 5 分钟快照：5 分钟读数只留 14 天，这个市场最后一次进快照更早。换小时线或日线看。":
    "No 5-minute snapshots in this span: 5-minute readings are kept for 14 days and this market was last in the snapshot before that. Switch to hourly or daily candles.",
  "这段时间没有快照。": "No snapshots in this span.",
  "大单净流入（{tier}）": "Large-trade net flow ({tier})",
  "（流入 {a} · 流出 {b}）": " (in {a} · out {b})",
  "快照停在 {time}": "Snapshots stop at {time}",
  "K 线，{iv}一根：{o} 的价格、成交{lanes}{marks}。用左右方向键逐根查看。":
    "Candles, one per {iv}: {o} price, volume{lanes}{marks}. Use the left and right arrow keys to step through the candles.",
  "、大单净流入": ", large-trade net flow",
  "、未平仓量": ", open interest",
  "、分歧轨迹": ", split track",
  "、聪明钱持仓": ", smart-money holdings",
  "，蜡烛上标着本站告警": ", with this site's alerts marked on the candles",
  比上一次: "vs. previous",
  "开 / 收": "Open / close",
  "高 / 低": "High / low",
  涨跌: "Change",
  前一根没拍到: "Previous candle not captured",
  大单净流入: "Large-trade net flow",
  "流入 / 流出": "In / out",
  "这一根只拍到 {n} / {full} 次快照":
    "Only {n} of {full} snapshots in this candle",
  这一根没有快照: "No snapshot in this candle",
  "蜡烛是 {o} 一侧的价格，取自本站每 5 分钟一轮的行情快照：一根里第一次快照是开、最后一次是收，最高最低只在这些快照里取，两次快照之间的尖刺看不到。":
    "The candles show the {o} price from this site's market snapshot, taken every 5 minutes: the first snapshot in a candle is its open and the last its close, and the high and low come only from those snapshots, so a spike between two snapshots does not show.",
  "5 分钟线一根就一次快照，开是上一根的收。":
    "A 5-minute candle holds one snapshot; its open is the previous candle's close.",
  "日线按 UTC 0 点分日。": "Daily candles split at 00:00 UTC.",
  "成交是累计成交和前一根相减，前一根没拍到就不知道，不是 0。":
    "Volume is the cumulative volume minus the previous candle's; when the previous candle was not captured it is unknown, not 0.",
  "大单净流入是单笔 {tier} 的主动成交里，买 {o0}、卖 {o1} 的减去卖 {o0}、买 {o1} 的，按整点小时汇总。":
    "Large-trade net flow is, among taker fills of {tier} each, buying {o0} and selling {o1} minus selling {o0} and buying {o1}, summed per clock hour.",
  "大单流向按小时汇总，5 分钟线没有这一格。":
    "Large-trade flow is summed per hour, so 5-minute candles have no flow row.",
  "未平仓量每小时读一次，只读成交最大的 500 个市场。":
    "Open interest is read once an hour, for the 500 largest markets by volume only.",
  "这是负风险盘，读数跟着价格动，只看形状。":
    "This is a neg-risk market: the reading moves with the price, so read only its shape.",
  "浅色的蜡烛和柱是下限：那一根还没走完，或者快照不到一半。":
    "Light candles and bars are lower bounds: the candle is still running or has fewer than half its snapshots.",
  "灰底那一段没有快照：断开，不补 0。":
    "A grey stretch has no snapshots: the chart breaks there instead of filling in 0.",
  "屏幕太窄，只画了最近 {n} 根。":
    "The screen is narrow, so only the latest {n} candles are drawn.",
  "全是本站自己存的读数，打开就画，不打上游；只是展示，不进信号与战绩。":
    "All of this is readings this site stored itself, drawn on open with no upstream request; display only, never used for signals or the record.",
  // K 线的告警、UMA 和叠层(图表化 V8 第二部分)
  累计买入: "Accumulated buy",
  "有人提议了 {o}，进挑战期": "{o} proposed, challenge period open",
  "有人提议了结果，进挑战期": "Outcome proposed, challenge period open",
  "结算为 {o}": "Settled as {o}",
  "未平仓量（每天一读）": "Open interest (one reading a day)",
  "分歧轨迹：聪明钱押 {o} 的占比": "Split track: smart money's share on {o}",
  "聪明钱持仓（市值）": "Smart-money holdings (market value)",
  "UMA 提议 / 结算": "UMA proposal / settlement",
  "UMA 被质疑 / 投票": "UMA challenge / vote",
  "聪明钱持仓 · {o}": "Smart-money holdings · {o}",
  "分歧：押 {o}": "Split: on {o}",
  "聪明钱持仓 {a} / {b}": "Smart-money holdings {a} / {b}",
  "还有 {n} 条更早的": "{n} earlier",
  "UMA 结算": "UMA settlement",
  "这个市场不在成交前 500，没有每小时的读数：未平仓量用的是每天 UTC 0 点后读的那一次，缺一天断开。":
    "This market is outside the 500 largest by volume, so there is no hourly reading: open interest is the one read each day just after 00:00 UTC, and the line breaks where a day is missing.",
  "蜡烛上的点是本站在这个市场上发的告警和拆单累计过档，价格换到 {o} 一侧（另一侧按 1−p，提示框里带 ↔）。":
    "The dots on the candles are this site's alerts on this market and accumulation tier crossings, placed at the {o} price (the other side mapped as 1−p, marked ↔ in the tooltip).",
  "竖虚线是本站查到的 UMA 结算进度变化，时刻是查到的那一轮，不是链上的时刻；只跟踪持仓榜前列的市场。":
    "A dashed vertical line is a change in UMA settlement progress as this site saw it, timed at the check that found it rather than on-chain; only markets near the top of the holdings board are tracked.",
  "分歧轨迹：两边都有聪明钱净买 ≥ {usd} 的时段里，近 {h} 小时单笔 ≥ {floor} 的成交中聪明钱按质量加权的净买押在 {o} 的占比，每 5 分钟一行，不在分歧里就断开，虚线是 50%；只留 {d} 天。":
    "Split track: while smart money has net buying of ≥ {usd} on both sides, the quality-weighted share of smart-money net buying on {o} among fills of ≥ {floor} each over the last {h} hours, one row every 5 minutes; the line breaks outside a split and the dashed line is 50%. Kept for {d} days.",
  "聪明钱持仓是每天最后一张快照里 ≥ {n} 个池内钱包持有的那一边的市值，实线 {o0}、虚线 {o1}，缺一天断开。":
    "Smart-money holdings are the market value of a side held by ≥ {n} pool wallets in each day's last snapshot: solid {o0}, dashed {o1}; the line breaks where a day is missing.",
  "告警和拆单太多，只标了最新的 {n} 条。":
    "Too many alerts and accumulation crossings: only the latest {n} are marked.",
  "叠层（分歧轨迹、持仓、每天一读的未平仓量）没读出来，这里没画。":
    "The overlays (split track, holdings, daily open interest) could not be read, so they are not drawn.",

  // -------- 01 复盘的标记按合单画(拆单聚合 S19,orderMarks.ts):K 线和价格曲线共用
  标记画法: "Marks",
  "{n} 笔 · 均价 {p} · {dur}": "{n} fills · avg {p} · {dur}",
  "大单、聪明钱：一张合单一个点，大小按合计":
    "Large trades, smart money: one dot per order, sized by total",
  "大单和聪明钱按合单画：一张合单一个点，画在首笔成交的时刻，价格是均价，点的大小按合计金额；多笔的悬停时多一句笔数、均价和时长。":
    "Large-trade and smart-money marks are drawn by order: one dot per order, at the time of its first fill and at its average price, sized by its total; hovering a multi-fill order adds its fill count, average price and duration.",
  "引擎没记过的成交（引擎上线之前、关着或出错的时段）按本站告警现切，只看得到过门槛的成交，合计前带「≥」。":
    "Fills the order engine never recorded (before it went live, or while it was off or failing) are grouped on the spot from this site's alerts, which only see fills above the threshold, so those totals carry a ≥.",
  "另有 {n} 个更早的标记，切到「全程」看":
    "{n} earlier marks: switch to All to see them",
  "标记只画了最近 {n} 个": "Only the latest {n} marks are drawn",
  "标记只画了最早 {n} 个": "Only the earliest {n} marks are drawn",

  // -------- 两边对比和集中度(图表化 V10,HolderConcentration.tsx)
  两边对比和集中度: "Both sides and concentration",
  "每边前 {n} 名；集中度是前 k 名占这一边名单份额的多少":
    "Top {n} per side; concentration is the share of the side's listed shares held by the top k",
  "{o} · 前 {k} 名占 {p}": "{o} · top {k} hold {p}",
  "{o} · 名单只有 {n} 人": "{o} · only {n} on the list",
  横轴是名次: "Across: rank",
  "前 {k} 名": "Top {k}",
  "名单只有 {n} 人": "only {n} listed",
  "持有人集中度：每边按名次累加份额，读数是前几名占这一边名单份额的多少。用左右方向键逐个名次查看。":
    "Holder concentration: shares added up by rank on each side; the reading is how much of the side's listed shares the top holders hold. Use the left and right arrow keys to step through the ranks.",
  "市值按这一边的现价算，便宜的一边同样多的份额市值更少。两边的总份额一样多（两个结果的份额是成对铸出来的），所以哪一边前几名的份额多，那一边的份额就更多攥在这几个人手里。":
    "Value is at each side's current price, so the cheaper side is worth less for the same shares. Both sides have the same total shares (the two outcomes are minted in pairs), so the side whose top holders hold more shares is the side whose shares sit more in those few hands.",
  "没读到现价、市值里没算的：{n} 人。":
    "Holders with no current price, left out of the value: {n}.",

  // -------- 盘口深度(图表化 V11,BookSection.tsx)
  盘口深度: "Order book depth",
  "CLOB 盘口 · 点一下读一次 · 只展示":
    "CLOB order book · read once per click · display only",
  读一次盘口: "Read the order book",
  "点一下才读盘口 —— 这页对上游仍是零请求":
    "The book is read only when you click — this page makes no upstream requests otherwise",
  "最优买卖价 · 价差 · 两边从最优价往外累计的挂单金额":
    "Best bid and ask · spread · resting orders added up outward from the best price on each side",
  看哪个结果的盘口: "Which outcome's book",
  看中间价左右多宽: "How far either side of the midpoint",
  再读一次: "Read again",
  "{o} · {time} 读的": "{o} · read at {time}",
  最优买价: "Best bid",
  最优卖价: "Best ask",
  "这一刻两边都没有挂单。": "No resting orders on either side at this moment.",
  "买单：价不低于这里的累计": "Bids: total at this price or higher",
  "卖单：价不高于这里的累计": "Asks: total at this price or lower",
  "纵轴是挂单金额（价 × 份额）": "Up: order value (price × shares)",
  "价差 {c}": "Spread {c}",
  "{o} 的盘口深度：买单往左、卖单往右，纵轴是从最优价往外累计的挂单金额。用左右方向键逐档查看。":
    "{o} order book depth: bids to the left, asks to the right, with resting order value added up outward from the best price. Use the left and right arrow keys to step through the levels.",
  买单: "Bid",
  卖单: "Ask",
  这一档: "This level",
  从最优买价累计到这里: "From the best bid to here",
  从最优卖价累计到这里: "From the best ask to here",
  档数: "Levels",
  离中间价: "From the midpoint",
  "窗口外还有买单 {b} 档、卖单 {a} 档没画，切到「全部」看。":
    '{b} bid levels and {a} ask levels are outside the window and not drawn; switch to "All" to see them.',
  "盘口只在点的那一刻读一次，不存，也不进告警和战绩；挂单随时会撤，图上的墙不一定真的吃得到。金额按每一档自己的价算，没算手续费。":
    "The book is read once, at the moment you click; it is not stored and feeds no alerts or records. Orders can be pulled at any time, so a wall on the chart may never fill. Values use each level's own price, before fees.",
  "买卖两边各自从最优价往外加：横轴上某个价，买单那条的高度是出价不低于它的买单一共多少钱，卖单那条是要价不高于它的卖单一共多少钱。":
    "Each side adds up outward from its best price: at a price on the axis, the bid line is the total value of bids at that price or higher, and the ask line is the total value of asks at that price or lower.",
  // 市场卡「做市商库存」(下一轮脑暴 W19,app/market/[conditionId]/MmSkewNote.tsx)。
  做市商库存: "Market-maker inventory",
  "{t} 读的": "read {t}",
  "24 小时前：{x}": "24 h ago: {x}",
  "前 100 名里没有认出做市商": "no market maker recognised in the top 100",
  大致持平: "roughly flat",
  "已识别做市商 {n} 个，两边大致持平（净差不到 $1,000）":
    "{n} recognised market makers, roughly flat (net under $1,000)",
  "净多「{o}」{s} 股（约 {usd}）": "net long “{o}” {s} shares (about {usd})",
  "已识别做市商 {n} 个，合计净多「{o}」{s} 股（约 {usd}）":
    "{n} recognised market makers, together net long “{o}” {s} shares (about {usd})",
  "{w} 两边持平": "{w} flat",
  "{w} 净多「{o}」{usd}": "{w} net long “{o}” {usd}",
  "回看最近 {d} 天（{m} 个市场）：做市商净多超过 {min} 以后 24 小时，价格往它多的那边走的占 {p}（95% 区间 {lo}–{hi}），其余往反方向走（没动的不算）。":
    "Looking back {d} days ({m} markets): 24 h after market makers were net long by more than {min}, the price moved toward their side {p} of the time (95% interval {lo}–{hi}) and against it otherwise (no-move cases left out).",
  "做市商的库存多半是被动成交堆出来的：别人卖给它，它就多了，不代表它看好那一边。只数每边前 100 名持有人里做过 1,000 个以上市场的钱包，是下限。":
    "Market-maker inventory mostly piles up from passive fills: when others sell to them they hold more, which is not a view on that side. Only wallets that have traded 1,000+ markets among the top 100 holders on each side are counted, so this is a lower bound.",
  // 市场卡筹码条(T11,app/market/[conditionId]/PretradeStrip.tsx + pretradeView.ts)。
  下单前看一眼: "Before you trade",
  "持有人和盘口 {t} 读的 · 只是读数，不是信号":
    "holders and book read {t} · readings, not a signal",
  "只是读数，不是信号": "readings, not a signal",
  读持有人和盘口: "Read holders and book",
  还没有聪明钱持仓快照: "no smart-money holdings snapshot yet",
  这个市场不在资金流记录里: "this market is not in the flow record",
  "近 24 小时没有完整的记录": "no complete hour in the last 24 h",
  "点「读持有人和盘口」读一次": "tap “Read holders and book” to read once",
  "前十大 · 水下 · 盘口": "Top 10 · underwater · book",
  还没读: "Not read yet",
  "持有人名单和盘口要向 Polymarket 现读，打开市场卡时不读；点一下读一次，和下面持仓透视、盘口深度两段用同一份缓存。":
    "Holders and the book are read live from Polymarket, so opening the card does not read them; tap once to read, sharing the cache with the holders and book-depth sections below.",
  "这次没读到，稍后再读": "could not read this time, try again shortly",
  未平仓量读不到: "open interest unavailable",
  不在行情快照里: "not in the market snapshot",
  "两边都不到 90¢，不算年化": "neither side at 90¢, no yield computed",
  "已过结束时间，在等结算": "past the end time, awaiting resolution",
  领先一边没有卖一: "no ask on the leading side",
  聪明钱两边: "Smart money by side",
  "本站聪明钱池最新一张持仓快照（每小时一张）：一个钱包只算一边，两边市值差不到 2 倍的算对冲、哪边都不算；仓位不到 $1,000 的不算。":
    "The latest holdings snapshot of this site's smart-money pool (hourly): each wallet counts on one side only; wallets whose two sides differ by less than 2× are hedged and count on neither; positions under $1,000 are left out.",
  "快照 {t}": "snapshot {t}",
  "超过 3 小时没更新": "not updated for over 3 h",
  池内没人持有: "No pool wallet holds it",
  "按人数 {a} : {b}": "by wallets {a} : {b}",
  "鲸鱼 24h 净买入": "Whale net buying 24h",
  "单笔 ≥ $10,000 的主动成交：买第一个结果和卖第二个结果都算押第一个结果，反过来算押第二个；只算记录完整的整点小时。":
    "Taker fills of $10,000 or more: buying the first outcome and selling the second both count toward the first outcome, and the reverse toward the second; only complete hours are counted.",
  "押 {o} {v}": "on {o} {v}",
  "只有 {h} 小时的记录": "only {h} h on record",
  没有大单: "No large fills",
  两边持平: "Even",
  前十大持有人: "Top-10 holders",
  "前 10 名持有人（两边合并、按钱包计现值）占未平仓量；名单是持仓透视那一份，2 分钟缓存。":
    "The top 10 holders (both sides merged, by wallet value) as a share of open interest; the same holder list as the holders section, cached 2 minutes.",
  "占 {p}": "{p}",
  "未平仓 {v}": "open interest {v}",
  持仓在水下: "Holders underwater",
  "每边前 100 名持有人里有成本价的份额，建仓均价高于这一边现价的占多少（现在卖要亏）；不含手续费。":
    "Among the top 100 holders on each side with a known cost, the share of shares whose average entry is above that side's current price (selling now would lose); fees excluded.",
  "{n} 人在水下 · 每边前 100 名": "{n} underwater · top 100 per side",
  "上下 2¢ 盘口": "Book within 2¢",
  "第一个结果的盘口，买一卖一的中点上下 2¢ 以内挂了多少钱（价 × 份额）；只在点的那一刻读一次。":
    "The first outcome's book: how much is resting within 2¢ of the mid between the best bid and ask (price × shares); read once when tapped.",
  盘口读不到: "Book unavailable",
  "买 {b} · 卖 {a}": "bids {b} · asks {a}",
  "{o} 两边都没人挂单": "{o}: no orders on either side",
  "{o} 中点 {p}": "{o} mid {p}",
  到期年化: "Yield to end",
  "和尾盘年化（/yield）同一个算法：领先一边到 90¢ 时，按它的卖一买进、拿到结算的收益率（扣吃单手续费），按剩下的天数折成单利年化。":
    "Same method as the endgame yield (/yield): when the leading side is at 90¢ or more, the return of buying at its ask and holding to resolution (after taker fees), annualized as simple interest over the days left.",
  手续费费率读不懂: "fee rate unreadable",
  "买 {o} {p} · 到期收益 {r}": "buy {o} at {p} · return {r}",
  "和 Kalshi 的价差": "Gap to Kalshi",
  "{l}：Kalshi {k} · 本站 {p}": "{l}: Kalshi {k} · here {p}",
  "Kalshi 减本站，都取买一卖一的中点；30 分钟内读过的报价才算。两边规则可能不完全一样，下单前先核对。":
    "Kalshi minus this site, both at the mid of best bid and ask; only quotes read in the last 30 minutes. The two venues' rules may differ, so check before trading.",
  结算风险: "Settlement risk",
  高: "High",
  中: "Mid",
  低: "Low",
  五个因素都没得分: "No factor scored",
  规则澄清过: "Rules clarified",
  正在被质疑: "Under dispute",
  同类常被质疑: "Category often disputed",
  快到结束时间: "Near end time",
  退出深度薄: "Thin exit depth",
  "结算时会不会出事：规则被澄清的次数、是否正在被质疑（是就直接高）、同品类历史被质疑的比例、离结束时间多近、现价下方 5¢ 内的买盘够不够持有人退出。合计 0–1 低、2–3 中、4 以上高；每 30 分钟算一次，未平仓量前 500 的市场才有。":
    "Will settlement go wrong: how often the rules were clarified, whether it is under dispute now (that alone makes it high), how often markets in the same category were disputed, how close the end time is, and whether bids within 5¢ below the price can absorb a typical holder's exit. Total 0–1 low, 2–3 mid, 4+ high; computed every 30 minutes for the top 500 markets by open interest.",
};
