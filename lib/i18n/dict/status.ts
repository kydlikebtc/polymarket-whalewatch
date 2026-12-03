// /status 公开状态页字典分片 —— 键=中文原文,值=英文译文。
// 循环名与「挂了会怎样」的影响描述也在这里:状态页的读者一半是英文订阅方,
// 让他们看到 "outcome_backfill" 这种内部标识符等于没写。
export const DICT_STATUS: Record<string, string> = {
  系统状态: "System Status",
  "监控引擎各循环的实时心跳。信号 feed 的 healthy 位与本页同源。":
    "Live heartbeats for every engine loop. The signal feed's `healthy` flag comes from this same source.",

  "正在获取状态…": "Fetching status…",
  全部系统正常运行: "All Systems Operational",
  "{n} 个组件异常": "{n} component(s) degraded",
  引擎未在运行: "Engine is not running",
  "无法获取状态（{err}）—— 下方为最后一次成功读取的结果。":
    "Could not fetch status ({err}) — showing the last successful read below.",
  "停跳组件：{list}": "Stalled components: {list}",

  // 三格 KPI(运行时长 / 数据连续性 / 今日断档)
  运行时长: "Uptime",
  "{d} 天": "{d} days",
  本次进程连续运行: "Current process, uninterrupted",
  数据连续性: "Data continuity",
  "{n} / {g} 天": "{n} / {g} days",
  连续性数据未就绪: "Continuity data not loaded yet",
  今日断档: "Interruptions today",
  "0 次": "0 so far",
  已出现断档: "Interrupted",
  "相邻两轮间隔超过 {t} 即记断档":
    "A gap over {t} between consecutive cycles counts as an interruption",
  // 副行只说「还差几天」;起算日退到同一格的 title 里。
  "还差 {n} 天可重推阈值": "{n} more day(s) before thresholds are re-derived",
  "连续覆盖起算日 {d}（UTC）": "Unbroken run started {d} (UTC)",

  循环: "Loop",
  状态: "Status",
  最近心跳: "Last heartbeat",
  今日轮次: "Cycles today",
  今日最长停顿: "Longest stall today",
  "阈值 {n}": "threshold {n}",

  正常: "Operational",
  停跳: "Stalled",
  从未启动: "Never started",
  "加载中…": "Loading…",
  无循环心跳记录: "No loop heartbeats recorded",
  "引擎还没写过心跳 —— 若它刚重启，等一个循环周期再看。":
    "The engine has never written a heartbeat — if it just restarted, check back after one cycle.",
  "表内的 — 是「判不了」不是零：当日无可用计数。":
    'A "—" in this table means "cannot tell", not zero: no counter for that loop today.',

  更新于: "Updated at",
  "每 30 秒自动刷新": "auto-refreshes every 30s",
  // 卡底说明条拆成三段:第二段是本页唯一一处 600 字重。
  "心跳表只留当日计数，跨日历史由上方连续性区重建。":
    "Heartbeats keep same-day counters only; cross-day history is rebuilt in the continuity section above.",
  "每一格都有原始行背书，不做推测式 uptime。":
    "Every cell is backed by raw rows — never inferred uptime.",

  // 数据连续性(30 天起算时钟)
  "30 天起算时钟 · 按 UTC 日历日": "The 30-day clock · UTC calendar days",
  连续性数据尚未就绪: "Continuity data not ready yet",
  天: "days",
  "尚无循环记录 —— 引擎从未在这个库上跑过共识循环；落下第一轮时间戳后这里会出现第一格。":
    "No cycle records yet — the engine has never run its consensus loop against this database; the first cell appears once it writes its first timestamp.",
  "已达标 · 自 {d} 起连续覆盖":
    "Gate reached · covered without interruption since {d}",
  "连续覆盖尚未形成 —— 从下一个完整 UTC 日重新起算":
    "No unbroken run yet — the clock restarts with the next full UTC day",
  "{d} · 覆盖 · {n} 轮": "{d} · covered · {n} cycles",
  "{d} · 断档 · 最长停顿 {t}": "{d} · interrupted · longest stall {t}",
  "{d} · 记录起点日（从中途开始，不计入）":
    "{d} · first recorded day (started mid-day; not counted)",
  "{d} · 早于记录起点": "{d} · before records began",
  "{d} · 今天 · 进行中": "{d} · today · in progress",
  覆盖: "Covered",
  断档: "Interrupted",
  起点日: "First day",
  无记录: "No records",
  今天: "Today",
  "记录始于 {d}；跨午夜的断档两天都不计入。攒满 {n} 个不间断 UTC 日后重推所有策略阈值。":
    "Records begin {d}; a gap crossing midnight disqualifies both days. After {n} uninterrupted UTC days every strategy threshold gets re-derived.",
  嵌入此徽章: "Embed this badge",
  "嵌入卡 60 秒缓存、无脚本、自带署名回链；加 ?theme=dark 得深色版。":
    "The embed is cached for 60s, script-free, and carries an attribution backlink; append ?theme=dark for the dark variant.",

  // 循环名与停跳影响(app/loopMeta.ts)
  大额成交告警: "Large-fill alerts",
  "每 4 秒": "every 4s",
  大额与聪明钱成交不再推送: "Large and smart-money fills stop being pushed",
  "聪明钱共识 + 策略跟单": "Smart-money consensus + strategy entries",
  "每 5 分钟": "every 5min",
  共识信号与策略买入停止产生:
    "Consensus signals and strategy entries stop being produced",
  "结算回填(战绩验证)": "Settlement backfill (record verification)",
  "每 10 分钟": "every 10min",
  "已结算市场的胜负不再回填,战绩会停在旧数字":
    "Resolved markets stop being graded; the track record freezes at stale numbers",
  对外信号投递: "Outbound signal delivery",
  "每 30 秒": "every 30s",
  "频道与 webhook 收不到新信号": "Channels and webhooks receive no new signals",
  涨跌模拟录制: "Up/Down sim recorder",
  "每 10 秒": "every 10s",
  "涨跌模拟单停止录制与结算,/updown 数据停在旧窗口":
    "The Up/Down sim stops recording and settling; /updown freezes at its last window",
  // 2026-11-04 补录:这两条循环进 app/loopMeta.ts 时漏了译文,英文状态页上一直是中文
  // (loopRegistry.test 现在连 LOOP_META 一起查)。
  每日市场聚合: "Daily market aggregation",
  "每 30 分钟": "every 30min",
  "市场脉搏五榜与确信指数停更,日榜/分歧帖跟着静默":
    "Market Pulse's five boards and the conviction index stop updating; the daily board and divergence posts go quiet",
  "𝕏 自动播报": "𝕏 auto-posting",
  "每 60 秒": "every 60s",
  "X 上停止自动发帖(Telegram 与站内不受影响)":
    "Posting to X stops (Telegram and this site are unaffected)",
  // 2026-12-03 拆单聚合 S10:合单引擎骑在提醒循环上,「每 4 秒」沿用上面那条。
  合单引擎: "Order engine",
  "成交不再归并成合单（影子运行中，推送不受影响）":
    "Fills stop being merged into orders (shadow run; pushes are unaffected)",

  // 2026-10-30 UI 评审落地:宽限期内还没有心跳的循环不再显示「正常」
  // 「等待首轮」沿用 updown 分片的译文(同键同值,见 dict.test 第 4 条)
  "引擎刚启动，这个循环还没跑完第一轮；超过阈值仍没有心跳会改判「从未启动」。":
    'The engine just started and this loop hasn\'t finished its first run; if no heartbeat arrives within the threshold it becomes "Never started".',

  // 上游健康度(2026-11-03,app/status/UpstreamSection.tsx)
  上游数据延迟: "Upstream data lag",
  "正在询问 Polymarket…": "Asking Polymarket…",
  "正常 · Polymarket 自报，超过 {t} 标红":
    "Normal · self-reported by Polymarket; red above {t}",
  "上游慢了 · 依赖它的数字会跟着晚":
    "Upstream is slow · figures that depend on it will lag",
  "判不了 · 上游快照停在 {t} 前": "Can't tell · upstream snapshot is {t} old",
  "判不了 · 上游这次没报延迟":
    "Can't tell · upstream reported no lag this time",
  "判不了 · Polymarket 状态接口没答上来":
    "Can't tell · Polymarket's status endpoint didn't answer",
  "上游数据落后 {t}，最慢的是「{name}」：页面上依赖它的数字会跟着晚。":
    "Upstream data is {t} behind, slowest in “{name}”: figures on this site that depend on it will lag too.",
  "本站各循环心跳正常 —— 慢在上游，不在这边。":
    "Every loop here is beating normally — the delay is upstream, not on this side.",
  "上游数据新鲜度 · Polymarket Data API":
    "Upstream freshness · Polymarket Data API",
  上游数据: "Upstream feed",
  延迟: "Lag",
  落后区块: "Blocks behind",
  活动流: "Activity feed",
  成交与活动记录的整理: "Enrichment of trades and activity",
  持仓余额: "Custody balances",
  链上持仓的同步: "On-chain holdings sync",
  盈亏计算: "PnL engine",
  用户盈亏的计算: "User PnL computation",
  慢: "Slow",
  判不了: "Can't tell",
  未上报: "Not reported",
  "Polymarket 的状态接口这次没答上来":
    "Polymarket's status endpoint didn't answer this time",
  "一分钟后会再问；本站循环的心跳读数不受影响。":
    "We'll ask again within a minute; this site's loop heartbeats are unaffected.",
  上游这次没有上报任何一类数据的延迟:
    "Upstream reported no lag for any feed this time",
  "Polymarket 自报（/v2/status），快照没写生成时间。":
    "Self-reported by Polymarket (/v2/status); the snapshot carries no timestamp.",
  "Polymarket 自报（/v2/status），快照生成于 {t} 前。":
    "Self-reported by Polymarket (/v2/status); snapshot taken {t} ago.",
  "链上已同步到区块 {b}。": "Chain synced to block {b}.",
  "落后超过 {slow} 标红、快照旧于 {stale} 不作数 —— 两条线是本站定的，Polymarket 没给「多少算正常」。这一格是打开页面时现问的，全站每分钟最多问一次；下面的曲线是引擎另外每分钟问一次记下来的。":
    "Red when more than {slow} behind; a snapshot older than {stale} doesn't count. Both lines are this site's own — Polymarket doesn't say what's normal. This reading is fetched live while the page is open, at most once a minute site-wide; the curve below comes from the engine's own once-a-minute check.",

  // 展示页的数据(第二轮 U11,2026-11-04,app/status/DisplayLoopsSection.tsx)。
  // 前十三条是 app/loopMeta.ts 的 DISPLAY_LOOP_META,以变量传进 t(),coverage 闸扫不到 ——
  // app/loopRegistry.test.ts 另有一条守着。(「每 5 分钟」「每 10 分钟」在上面心跳表那一段。)
  持仓快照: "Holdings snapshot",
  每小时: "hourly",
  持仓榜与持仓变动停在旧快照:
    "The holdings board and position moves stay on an old snapshot",
  组合单收录: "Combo fill intake",
  每分钟: "every minute",
  组合单雷达收不到新成交: "The combo radar gets no new fills",
  未平仓量快照: "Open-interest snapshot",
  "每天 UTC 0–6 点": "daily, 00:00–06:00 UTC",
  "脉搏「未平仓量」停在旧的一天":
    "Market Pulse's “Open interest” stays on an old day",
  重仓市场结算进度: "Resolution progress of top holdings",
  "持仓榜上的挑战期、争议中标记停在旧状态":
    "The holdings board's challenge-window and dispute marks stay on an old state",
  行情快照: "Market snapshot",
  全市场总表停在旧的价格和成交上:
    "The all-markets table stays on old prices and volume",
  "展示页的数据 · 不计入整体状态":
    "Display-page data · not counted in the overall status",
  数据更新: "Data age",
  上一轮: "Last run",
  上一轮失败: "Failed last run",
  从未成功: "Never succeeded",
  过期: "Stale",
  "引擎还没在这个库上跑过，判不了。":
    "The engine hasn't run against this database yet, so this can't be judged.",
  "引擎这次启动后，这条循环还没成功过一次；过了宽限仍没有就改判「从未成功」。":
    "This loop hasn't succeeded once since the engine started; if it still hasn't by the end of the grace period it becomes “Never succeeded”.",
  "{t} 以后还没有新数据就算过期": "Stale if there's no new data after {t}",
  "查腿 {f} / {n} 次": "{f} / {n} leg lookups",
  成交流没读到: "Trade feed not read",
  这一天一个市场都没存下: "No market stored for this day",
  这一轮一个市场都没存下: "No market stored this round",
  "{f} / {n} 个钱包": "{f} / {n} wallets",
  "{f} / {n} 个市场": "{f} / {n} markets",
  "这几条循环只喂展示页，刻意不打心跳：停了不让 /api/health 变红，告警、信号和投递照常。":
    "These loops only feed display pages and deliberately send no heartbeat: if they stop, /api/health stays green and alerts, signals and deliveries carry on.",
  "过期线就是各页面自己标「数据旧了」的那条；「数据更新」是数据多旧 / 允许多旧。":
    "Each stale line is the one that page itself uses to flag its data as old; “Data age” reads how old / how old it may get.",
  "表内的 — 是「判不了」不是零：还没有这一轮或这份数据。":
    'A "—" in this table means "cannot tell", not zero: there is no such run or data yet.',
  "展示页数据过期：{list}。这几条循环只喂展示页，不计入上面的整体状态。":
    "Display-page data is stale: {list}. These loops only feed display pages and aren't counted in the overall status above.",
  "核心循环正常 · {n} 个展示页数据过期":
    "Core loops operational · {n} display feed(s) stale",

  // 上游延迟 · 近 24 小时(第二轮 U11,2026-11-04,app/status/UpstreamLagCard.tsx)
  "上游数据延迟 · 近 24 小时": "Upstream data lag · last 24 hours",
  "近 24 小时还没有记录": "Nothing recorded in the last 24 hours yet",
  "引擎每分钟问一次 Polymarket、记一行；第一行落下后这里开始画。引擎没在跑时这里一直是空的。":
    "The engine asks Polymarket once a minute and records a row; the chart starts once the first row lands. It stays empty while the engine isn't running.",
  中位: "Median",
  最高: "Max",
  "{n} 分钟": "{n} min",
  没记录: "No record",
  "记录始于 {t}": "Recording since {t}",
  "近 24 小时上游数据延迟：中位 {m}，最高 {x}，慢 {s} 分钟。用左右方向键逐分钟查看。":
    "Upstream data lag over the last 24 hours: median {m}, max {x}, slow for {s} min. Use the left and right arrow keys to step through the minutes.",
  还没开始记: "Not recording yet",
  "没记录 · 引擎这一分钟没在问":
    "No record · the engine wasn't asking this minute",
  "延迟 {t}": "Lag {t}",
  "慢 · 延迟 {t} · 最慢的是「{name}」": "Slow · lag {t} · slowest is “{name}”",
  "判不了 · 上游快照旧了": "Can't tell · the upstream snapshot was old",
  "判不了 · 状态接口没答上来": "Can't tell · the status endpoint didn't answer",
  "判不了 · 上游没报延迟": "Can't tell · upstream reported no lag",
  情况: "Kind",
  时长: "Duration",
  最高延迟: "Max lag",
  "这段时间里上游没慢过，也没有判不了或没记录的分钟。":
    "Upstream wasn't slow in this window, and there's no minute it couldn't be judged or wasn't recorded.",
  "另有 {n} 段更早的没列出来。": "{n} earlier period(s) not listed.",
  "引擎每分钟问一次 /v2/status、记一行，留 24 小时，时间按你的本地时区。超过 {slow} 算慢；快照旧了、上游没报延迟、接口没答上来的分钟记成判不了，没有行的分钟是引擎那时没在问 —— 这两种曲线都断开，不连线跨过去。":
    "The engine asks /v2/status once a minute and records a row, kept for 24 hours; times are in your local time zone. Over {slow} counts as slow. Minutes with an old snapshot, no reported lag or no answer are recorded as can't-tell, and a minute with no row means the engine wasn't asking then — the line breaks at both instead of bridging them.",
};
