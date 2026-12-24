// alerts 页字典分片 —— 键=中文原文,值=英文译文。由该页改造代理独家填写。
export const DICT_ALERTS: Record<string, string> = {
  // 提醒延迟（Y25）
  "提醒延迟 · 近 7 天": "Alert latency · last 7 days",
  "近 24 小时中位数": "Median, last 24 h",
  "成交时间只精确到秒 · 误差 1 秒左右":
    "Trade times are whole seconds · about 1 s of error",
  "从成交到提醒发出用了多久：每条发出去的提醒记一笔，取中位数和 90 分位（十条里最慢的那一条左右）。":
    "How long from the trade to the alert going out: every alert sent is logged, shown as the median and the 90th percentile (roughly the slowest one in ten).",
  "拆成两段：成交到本站读到（上游和轮询），读到到发出（核对钱包、限速、排队）。":
    "Split in two: trade to this site reading it (upstream and polling), and reading to sending (wallet checks, rate limits, queueing).",
  "一组成交合成一条提醒时，成交时间取这一组最后一笔，和消息里「成交于」同一个口径。":
    "When several fills become one alert, the trade time is the group's last fill, the same basis as the message's \"filled\" line.",
  "有意延后发的 Discord 频道单独一行，不拉高实时出口的读数。":
    "Discord channels that are delayed on purpose get their own row and do not raise the real-time figures.",
  "提醒延迟这次没读到，刷新页面再试。":
    "Alert latency did not load this time. Refresh the page to try again.",
  条数: "Alerts",
  中位数: "Median",
  "90 分位": "90th pct",
  "成交→读到 · 读到→发出": "Trade→read · read→sent",
  还没有样本: "No samples yet",
  "延迟档（Discord 有意延后的频道）":
    "Delayed tier (Discord channels delayed on purpose)",
  "{n} 秒": "{n}s",
  "{m} 分": "{m}m",
  "{h} 小时 {m} 分": "{h}h {m}m",
  "告警条件（金额 / 方向 / 赔率 / 地址年龄 / 冷却 / 聪明钱）统一在运营页配置：":
    "Alert conditions (amount / side / odds / wallet age / cooldown / smart money) are configured on the ops page:",
  "近24h {n} 条": "{n} in 24h",
  // Header
  "🐋 Polymarket 大额成交监控": "🐋 Polymarket Whale Trade Monitor",
  共: "Total",
  条告警: "alerts",
  " · 最后刷新 {at}": " · last refresh {at}",
  " · 刷新失败: {err}": " · refresh failed: {err}",
  "· 每 5 秒自动刷新（后台标签页暂停）":
    "· auto-refreshes every 5s (paused in background tabs)",

  // Page head（Etherscan 风改版：12px 小标 + 24/600 标题 + 说明）
  // 「实时告警」标题键在 common 分片（导航同名，共用一处译文）。
  // 描述压到一句「这页是什么」；口径的去处见下面的 timeTip 与流尾提示。
  "📣 每 5 秒轮询 · 后台标签页暂停":
    "📣 Polled every 5s · paused in background tabs",
  "命中告警条件的大额成交逐条出现在下方，最新一条在最上面。":
    "Large fills matching the alert conditions appear below, newest first.",
  // 时区声明（设计系统 §1：注明一次）—— 从页头描述迁到「时间」列的 (?)。
  显示为浏览器本地时区: "Shown in your local timezone",

  // 口径条（琥珀，全页唯一一条，放在数据前面）—— 只留会改变读数的统计
  // 声明。列的定义与平推死区进「验证」列的 (?)，降级态的读法在表下方。
  "口径 · 信号验证": "Basis · signal validation",
  "验证列是公开市价变化，不等于你的实际成交；95% 区间与「样本不足」按市场数计算，不按行数。":
    "The Validation column shows public market-price moves, not your actual fills; the 95% interval and the small-sample flag are computed on the market count, not the row count.",

  // 卡底说明条 —— 一行内把三处「—」列全（设计系统 §1.2：穷举一半会让
  // 读者以为只有两种成因）。平局的判定式与补算节奏进 (?)。
  "「—」是判不了、不是 0：结果列 = 没带结果名 · 钱包列 = 没带地址 · 验证列 = 已结算但平局（不计入胜率）。验证列的「…」= 仍在补算。":
    "A dash means undecidable, not 0: Outcome = no outcome name · Wallet = no address · Validation = settled as a push (left out of the win rate). An ellipsis under Validation = still being computed.",

  // KPI 3 格
  命中条数: "Alerts matched",
  "轮询中 · 每 5 秒（列表上限 100 条）":
    "Polling · every 5s (list caps at 100)",
  "刷新失败: {err}": "Refresh failed: {err}",
  最近命中: "Latest hit",
  "最后刷新 {at}": "Last refresh {at}",
  等待首次刷新: "Awaiting the first refresh",
  等待首条命中: "Awaiting the first hit",
  推送通道: "Push channel",
  推送正常: "Push healthy",
  "连续失败 {n} 次": "{n} consecutive failures",
  "接口未提供推送计数（旧版本或冷库）":
    "The API returned no push counters (older build or cold DB)",
  "仅推送受影响，新告警仍正常入库":
    "Only pushes are affected — new alerts still land in the DB",
  "最近成功推送 {at}": "Last successful push {at}",
  暂无成功推送记录: "No successful push on record yet",

  // 命中流卡
  命中流: "Hit stream",
  "最近 {n} 条 · 最新在上": "Latest {n} · newest first",
  等待下一条命中: "Waiting for the next hit",
  // 流尾的第二行 —— 兼作「条件在哪配置」的去处（原在页头描述里）。
  // 轮询周期不再复述：页头小标与 KPI 副行已各说一次。
  "条件在运营页配置；放宽金额门槛（如 ≥$5,000）可提高命中频率。":
    "Conditions are set on the ops page; loosening the amount floor (to ≥$5,000, say) raises the hit rate.",

  // 行内信号类型名称标签（其余名称的译文在 glossary / market 分片）。
  // 2026-09-23 controller 裁决:统一改为 "Fresh-Wallet Cohort",与
  // lib/xComposer.ts STRATEGY_EN、代码里的 fresh_wallet_cohort 同名 ——
  // 这个告警类型与「同批新钱包」跟单档说的是同一件事,一个中文串只配一个
  // 英文名,不能告警侧一个、策略侧另一个(见 lib/i18n/dict/follow.ts 里
  // 「策略名」区块旁的说明)。
  同批新钱包: "Fresh-Wallet Cohort",
  // 结算判定徽章
  命中: "Hit",
  未中: "Miss",

  // Conditions panel
  告警条件: "Alert Conditions",
  启用: "Enabled",
  最低金额: "Min amount",
  方向: "Side",
  全部: "All",
  "买入 BUY": "Buy",
  "卖出 SELL": "Sell",
  价格区间: "Price range",
  "赔率 0–1（默认上限 0.95：排除 ≥0.95 的结算扫尾单，清空 = 不设上限）":
    "Odds 0–1 (default 0.95 cap excludes ≥0.95 settlement sweeps; clear = no cap)",
  地址年龄: "Wallet age",
  不限: "Any",
  "天（留空 = 不限）": "days (blank = no limit)",
  距结算: "Settles in",
  "小时（留空 = 不限；抓结算前突击买入）":
    "hours (blank = no limit; catches pre-resolution strike buys)",
  冷却窗口: "Cooldown",
  "分钟（同一钱包·同一市场冷却期内只推首笔，其余仅入库；0 = 关闭）":
    "minutes (per wallet & market, only the first fill pushes during cooldown, the rest just log; 0 = off)",
  聪明钱: "Smart Money",
  "只推送聪明钱白名单钱包（🏆，每日自动从官方盈利榜播种）":
    "Only push whitelisted smart-money wallets (🏆, seeded daily from the official profit leaderboard)",
  "白名单 {n} 个": "Whitelist: {n} wallets",
  " · 近24h 🏆 {n} 条": " · {n} 🏆 alerts last 24h",
  "聪明钱白名单为空 — 开启后将不会推送任何告警。引擎启动后每日自动从 官方盈利榜播种（首次约 1 分钟内完成），播种失败会自动重试":
    "Smart-money whitelist is empty — with this on, no alerts will be pushed. The engine seeds it daily from the official profit leaderboard (first seed lands within ~1 minute of startup); a failed seed retries automatically",
  "💡 开启后建议把最低金额降至 $2k–5k：聪明钱大单通常拆小，$10k 单笔线与白名单的交集近零":
    "💡 With this on, drop the min amount to $2k–5k: smart money usually splits big orders, so a $10k per-fill floor barely intersects the whitelist",
  管理令牌: "Admin token",
  "公开部署为只读 — 保存需服务器 .env 中的 ADMIN_TOKEN（仅存本机浏览器）":
    "Public deployment is read-only — saving requires the ADMIN_TOKEN from the server's .env (stored only in this browser)",
  "保存中…": "Saving…",
  保存: "Save",
  "已保存 {at}，引擎下一轮(~{s}s)生效":
    "Saved {at} — live on the next engine poll (~{s}s)",
  "保存失败: {err}": "Save failed: {err}",

  // Telegram push-channel health callout
  "Telegram 推送通道异常：已连续": "Telegram push channel failing —",
  次发送失败: "consecutive send failures",
  "（最近失败 {at}）": " (last failure {at})",
  // 「仍正常入库」是会改变读数的那一句（空流不是这条故障造成的），留下；
  // 「并显示在下方列表」与下方 KPI 副行重复，删。
  "。新告警仍正常入库，仅推送受影响 — 检查 bot token / 频道权限 / 限流。":
    ". New alerts still land in the DB; only pushes are affected — check the bot token / channel permissions / rate limits.",

  // Validation strip
  "信号验证（当前列表）": "Signal validation (current list)",
  "10m 方向命中": "10m direction hits",
  "1h 方向命中": "1h direction hits",
  "24h 方向命中": "24h direction hits",
  已结算胜率: "Settled win rate",
  样本不足: "small sample",
  "95%区间 {lo}–{hi}%": "95% CI {lo}–{hi}%",
  // 有效样本量:同一市场的多条告警共享一个结算,只算一个独立观测。
  "{n} 个市场": "{n} markets",
  "💰大单": "💰 Large",
  "🐣同批新钱包": "🐣 Cohort",
  "🏆聪明钱": "🏆 Smart",
  "🔥共识": "🔥 Consensus",

  // Alerts table
  "暂无告警 — worker 抓到大单后会出现在这里":
    "No alerts yet — large fills caught by the worker will show up here",
  市场: "Market",
  结果: "Outcome",
  金额: "Amount",
  价格: "Price",
  钱包: "Wallet",
  验证: "Validation",
  时间: "Time",
  // 表头 (?) 的口径 —— 这一列的完整定义都在这里：三个 horizon、±0.5¢ 平推
  // 死区、「…」的补算节奏。页面正文只留会改变读数的那一句。
  "信号后 10m / 1h / 24h 的公开市价变化，按方向着色，±0.5¢ 内记平推；已结算的给命中 / 未中判定。「…」= 仍在补算，每分钟重试一批（一次最多 100 条）。":
    "Public market-price move 10m / 1h / 24h after the signal, colored by direction; moves within ±0.5¢ count as a push. Settled rows get a hit / miss verdict. An ellipsis means the row is still being computed — retried once a minute (up to 100 per batch).",
  " · 结算价 {res} vs 成交价 {fill}": " · resolved {res} vs fill {fill}",

  // --- WhitelistDialog（聪明钱白名单弹窗）--------------------------------
  // 其余键在 discovery 分片（该弹窗的原属主页）；这批是本轮新增的三档
  // 筛选与迁进 title 的口径，放在这里以免跨单改动 discovery.ts。
  // （「全部」裸键已在上面的 Conditions panel 段落里，不重复声明。）
  "全部 {n}": "All {n}",
  "有投票权 {n}": "Voting {n}",
  "机器人 {n}": "Bots {n}",
  白名单范围: "Whitelist scope",
  "做市机器人判定：成交市场数 ≥ 1000":
    "Market-maker rule: traded in ≥ 1,000 markets",
  "「无投票权」= 做市机器人：库存再平衡不是方向性观点，不计入共识 / 分歧投票。评分 / 胜率 / 两列盈亏的「—」是判不了、不是 0。":
    '"No vote" = a market maker: inventory rebalancing is not a directional view, so it does not count toward consensus / disagreement votes. A dash under Score / Win rate / either PnL column means undecidable, not 0.',

  // 2026-10-30 UI 评审落地:推送三态、口径标签、空态
  "市价验证 · 不是你的成交": "Checked at market price · not your fills",
  "每 5 秒自动刷新": "auto-refreshes every 5s",
  "后台标签页暂停轮询，切回来立即补拉一次。":
    "Polling pauses in background tabs and catches up as soon as you switch back.",
  "列表上限 100 条": "List capped at 100",
  未验证: "Unverified",
  "还没有成功推送过；第一条告警发出后这里会显示时间。":
    "No successful push yet; the time shows here once the first alert goes out.",
  "信号验证 · 按公开市价，不是你的成交":
    "Signal validation · at public market prices, not your fills",
  "暂无告警 — 监控引擎抓到大单后会出现在这里":
    "No alerts yet — they appear here once the monitor catches a large trade",

  // 告警命中率条(图表化 V28)
  "10 分钟": "10m",
  "{mark} {rate} · {n} 条": "{mark} {rate} · {n}",
  "{name}，{mark}：还没有能评的": "{name}, {mark}: nothing gradeable yet",
  "{name}，{mark}：方向对了 {hits}/{n}（{rate}），95% 区间 {lo}–{hi}，{m} 个市场{small}":
    "{name}, {mark}: right direction {hits}/{n} ({rate}), 95% interval {lo}–{hi}, {m} markets{small}",
  "，样本不足": ", small sample",
  "方向对了 {hits}/{n}，95% 区间 {lo}–{hi}，{m} 个市场":
    "Right direction {hits}/{n}, 95% interval {lo}–{hi}, {m} markets",
  告警命中率: "Alert hit rates",
  "和上面那条「信号验证」同一批样本、同一个算法：列表里这些告警，按公开市价看告警之后 10 分钟、1 小时、24 小时价格往告警的方向走了没有（买入看涨、卖出看跌），±0.5¢ 以内算平局，不进分母；同一个共识升级重发的几条只算一条。不是你的成交。":
    "Same sample and same method as the “Signal validation” strip above: the alerts in this list, checked at public market prices 10 minutes, 1 hour and 24 hours later for whether the price moved the alert’s way (up for a buy, down for a sell). A move within ±0.5¢ is a push and leaves the denominator; a consensus re-sent as it escalated counts once. Not your fills.",
  "须线是 95% 区间，按市场数算（同一个市场的几条告警共用一次结果）；不到 {n} 个市场的画浅，算样本不足。虚线是 50%：方向猜对的比例落在虚线附近，说明这类告警和抛硬币差不多。":
    "Whiskers are 95% intervals computed over markets (alerts on one market share a single outcome); bars resting on fewer than {n} markets are drawn faint as small samples. The dashed line is 50%: a hit rate near it means that alert type does about as well as a coin flip.",
  "后续价格是打开页面以后陆续算出来的，条会跟着长。":
    "Follow-up prices are computed after the page opens, so the bars fill in as they arrive.",
  "须线 = 95% 区间": "Whisker = 95% interval",
  "虚线 = 50%": "Dashed = 50%",
  "各类告警 10 分钟、1 小时、24 小时后的方向命中率":
    "Direction hit rate of each alert type 10 minutes, 1 hour and 24 hours later",
  // /record「大额提醒战绩 · 三层并排」（拆单聚合 S23，P21）；表格的键在 wallet 分片
  名单外大额提醒: "Large trades by unlisted wallets",
  名单外大额: "Unlisted wallets, large trades",
  "聪明钱提醒（名单内的钱包）": "Smart-money alerts (listed wallets)",
  "这段时间只推了聪明钱名单里的钱包，名单外的大额一条都没有推过，所以没有那一组。":
    "Only wallets on the smart-money list were pushed in this window; no large trade by an unlisted wallet was sent, so that group is left out.",
  "大额提醒战绩 · 三层并排": "Large alert record · three layers side by side",
  "提醒，不是策略信号 · 近 {d} 天":
    "Alerts, not strategy signals · last {d} days",
  这块数字怎么读: "How to read these numbers",
  "这是本站大额和聪明钱提醒的战绩，不是上面那些策略信号的战绩；提醒照常推送，不经过信号通道。":
    "This is the record of this site's large-trade and smart-money alerts, not of the strategy signals above; alerts are pushed as usual and do not go through the signal channel.",
  "只算近 {d} 天入库、已经结算的提醒。":
    "Only alerts stored in the last {d} days that have settled are counted.",
  "主口径现在是合单：推送里的钱包战绩行按合单算；逐笔、市场两层在这里并排看。":
    "The main basis is now per order: the wallet record line in pushes is scored per order; the per-fill and market layers are shown side by side here.",
  "逐笔那一行就是推送里用的数；合单、市场两层只在这里并排看，不进推送。":
    "The per-fill row is the number pushes use; the order and market layers are shown side by side here only and do not go into pushes.",
  "同一批提醒按三种样本单位各打一次分：逐笔一笔一个，合单一张一个（按合单的均价判），市场是一个钱包在一个市场上一个（取最早那张合单）。拆成几笔的出手在逐笔里算几次，在合单里只算一次。":
    "The same alerts are scored once for each of three sample units: per fill counts each fill, per order counts each order (judged at its average price), per market counts each wallet on each market once (its earliest order). An entry split into several fills counts several times per fill and once per order.",
  // /record「看到消息时跟单」（拆单聚合 S26，P24）
  看到消息时跟单: "Following when the message arrives",
  "按消息发出时的卖一价 · 不算手续费和滑点":
    "At the best ask when the message went out · before fees and slippage",
  "合单推送每条首发都读一次盘口，记下卖一价，就是读者看到消息时去买要付的价。按这个价买入、拿到结算，算命中率和每 1 美元的回报。":
    "Each opening message of an order push reads the order book once and records the best ask, the price a reader pays to buy on seeing the message. Buying at that price and holding to settlement gives the hit rate and the return per $1.",
  "同一批首发按鲸鱼的均价（消息里写的均价）再算一遍，两者之差就是跟单成本。":
    "The same openings are scored again at the whale's average price (the one the message shows); the difference is the cost of following.",
  "不算手续费和滑点：卖一价只是盘口第一档，跟大额要吃到更贵的档。":
    "Fees and slippage are left out: the best ask is only the top of the book, and following with size eats into dearer levels.",
  "一条链只算首发一次，只算买入链；读不到卖一价的首发不进命中率，只算进读数覆盖率。":
    "Each chain counts once, at its opening, and only buy chains count; an opening whose best ask could not be read stays out of the hit rate and only counts toward read coverage.",
  "看到消息时跟单这次没读到，刷新页面再试。":
    "Following when the message arrives did not load this time; refresh the page to try again.",
  "合单推送打开之后才有读数。":
    "Readings start once order pushes are switched on.",
  买入价: "Entry price",
  首发数: "Openings",
  命中率: "Hit rate",
  "每 $1 回报": "Return per $1",
  消息发出时的卖一价: "Best ask when the message went out",
  读者看到消息时能买到的最好的价:
    "The best price a reader could buy at on seeing the message",
  鲸鱼均价: "Whale's average price",
  "同一批首发，按消息里写的均价":
    "Same openings, at the average price in the message",
  跟单成本: "Cost of following",
  卖一价减鲸鱼均价: "Best ask minus the whale's average price",
  "按回报保留率分组（按卖一价买入）":
    "By return retention (bought at the best ask)",
  "不低于 90%": "90% or more",
  "70% 到 90%": "70% to 90%",
  "50% 到 70%": "50% to 70%",
  "低于 50%": "Below 50%",
  "另有 {n} 条首发没有保留率，不进分组。":
    "Not grouped for lack of a retention reading: {n} more.",
  读数覆盖率: "Read coverage",
  "读到卖一价的首发 {read} 条，全部首发 {total} 条":
    "Openings with a best ask: {read} of {total}",
  "读不到的：超时 {timeout} · 出错 {error} · 过期 {expired} · 卖一为空 {empty}":
    "Not read: timed out {timeout} · error {error} · expired {expired} · no asks {empty}",
  "另有 {n} 条还在读，不算进来": "{n} more still being read, not counted",
  "读到的里面推送标了「已跑远」的 {n} 条":
    "Flagged “ran away” in the push, of those read: {n}",
  "另有 {n} 条首发的均价不对，没算进命中率":
    "Left out of the hit rate for an unusable average price: {n} more",
  "首发从 {from} 到 {to}（UTC），一条链一行，只算买入链；分出输赢的不到 {n} 条写「样本不足」，区间按市场数算。":
    "Openings from {from} to {to} (UTC), one row per chain, buy chains only; fewer than {n} decided reads “small sample”, and intervals are computed over markets.",
  "按消息发出时的卖一价买入，不算手续费和滑点；合单只算推送打开以后的首发。":
    "Bought at the best ask when the message went out, before fees and slippage; for orders, only openings since order pushes were switched on.",
  // 逐笔提醒按提醒发出时的价（R9）
  "每条大额、聪明钱买入提醒发出后马上读一次盘口，记下卖一价。逐笔那张表按卖一价和按鲸鱼的成交价各算一遍，近 30 天，差就是跟单成本。":
    "Right after each large or smart-money buy alert goes out, the order book is read once and the best ask recorded. The per-fill table scores the last 30 days twice, at that ask and at the whale's fill price; the difference is the cost of following.",
  "逐笔提醒 · 近 30 天": "Per-fill alerts · last 30 days",
  读到盘口: "Book read",
  "按卖一价每 $1 回报": "Per $1 at the ask",
  "按鲸鱼价每 $1 回报": "Per $1 at whale's price",
  聪明钱提醒: "Smart-money alerts",
  大额提醒: "Large alerts",
  "共 {n} 条": "of {n}",
  "提醒后 {n} 秒读到盘口（中位数）": "Book read {n} s after the alert (median)",
  "按卖一价该赢 {p}": "The ask implied {p}",
  "合单首发的读数要等合单推送打开之后才有。":
    "Readings for order openings start once order pushes are switched on.",
  没有差别: "No difference",
  "{v} 个百分点": "{v} pp",
  "还在等结算 {n} 条": "{n} awaiting settlement",
  还没有结算的: "Nothing settled yet",
  "{n} 条 · {m} 个市场": "{n} · {m} markets",
  "分出输赢的 {s}": "Decided: {s}",
  "区间 {lo}–{hi}": "Range {lo}–{hi}",
  // 「可能是对冲腿」标签(下一轮脑暴 W20,app/HedgeTag.tsx)。
  可能是对冲腿: "Possible hedge",
  "同一市场的另一边「{o}」": "the other side of this market (“{o}”)",
  "同一互斥事件的「{m}」{o}": "“{m}” {o} in the same mutually exclusive event",
  "这个钱包还持有{where}（成本 {usd}），这笔可能是在对冲。":
    "This wallet still holds {where} (cost {usd}); this buy may be a hedge.",
  "这个钱包 {when}买过{where} {usd}，这笔可能是在对冲。":
    "This wallet bought {where} for {usd} {when}; this buy may be a hedge.",
  // 「跟单参考」标签(Y21,T9,app/VerdictTag.tsx)。
  "跟单参考：{v}": "Follow check: {v}",
  可跟: "Followable",
  贵了: "Pricey",
  别追: "Don't chase",
  不评: "No call",
  读不到盘口: "Order book not read",
  追价门槛还没定: "Chase thresholds not set yet",
  同类提醒样本不足: "Too few similar alerts",
  追价超过上限: "Chase above the upper limit",
  "现价 ≥ 97¢": "Price ≥ 97¢",
  钱包跑得快: "Wallet's moves run away",
  钱包跟了不赚钱: "Following this wallet lost money",
  结算风险高: "High settlement risk",
  追价超过下限: "Chase above the lower limit",
  钱包跟得上: "Wallet is followable",
  "同类提醒 5 分钟后跟仍为正":
    "Similar alerts still paid when followed 5 min later",
  "钱包样本不足，同类提醒跟了不为正":
    "Wallet sample too small and similar alerts did not pay when followed",
  "提醒入库后读到的卖一价 {ask}，鲸鱼均价 {vwap}":
    "Best ask read after the alert {ask}, whale average {vwap}",
  "贵 {c}¢": "{c}¢ dearer",
  "便宜 {c}¢": "{c}¢ cheaper",
  持平: "Even",
  "理由：{why}": "Why: {why}",
  "只是读数，不是买入建议；结算后按这个卖一价记对错。":
    "A reading, not a buy recommendation; graded at settlement at this ask.",
};
