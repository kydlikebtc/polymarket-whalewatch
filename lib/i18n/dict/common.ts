// 共享层字典分片(TopNav/ui.tsx 组件/layout)。键=中文原文,值=英文译文。
export const DICT_COMMON: Record<string, string> = {
  信号与战绩: "Signals & Record",
  信号战绩: "Signal Record",
  // TopNav(2026-11-10 重排:总览 + 市场 / 鲸鱼 / 信号与战绩 / 帮助;2026-11-11 加「资金」。
  // 「总览」「市场」「鲸鱼」是别的分片里已有的键,不在这里重复)
  资金: "Money",
  大单流: "Large trades",
  帮助: "Help",
  "API 文档": "API docs",
  实时告警: "Live Alerts",
  拆单累计: "Accumulation",
  "共识 / 分歧": "Consensus / Disagreement",
  聪明钱发现: "Discovery",
  聪明钱持仓: "Smart-money holdings",
  组合单雷达: "Combo radar",
  市场卡: "Market Card",
  策略中心: "Strategy Center",
  说明: "Glossary",
  "Polymarket 监控": "Polymarket WhaleWatch",
  "Telegram 频道：实时信号推送，每条自带 30 天可验证命中率":
    "Telegram channel: real-time signal pushes, each with a verifiable 30-day hit rate",
  "TG 频道": "TG Channel",
  只读监控: "Read-only",
  切换语言: "Switch language",
  // 页面最上面的说明(app/SiteNotice.tsx)
  演示数据: "Demo data",
  "这里的市场、钱包和成交全是虚构的，不联网，也不推送。":
    "Every market, wallet and trade here is invented. Nothing is fetched and nothing is sent.",
  怎么换成真实数据: "How to record real data",
  这个站点开始记录还不到一天: "This site has been recording for less than a day",
  "价格、成交额和大额成交几分钟内就有；24 小时涨跌要等满一天；信号战绩要等市场结算。想先看有数据的样子，在本机运行 npm run demo。":
    "Prices, volume and large trades appear within minutes. 24-hour changes need a full day, and the signal record needs markets to settle. To see the site with data first, run npm run demo locally.",
  // 全站页脚(app/SiteFooter.tsx)
  "源代码（AGPL-3.0）": "Source code (AGPL-3.0)",
  "版本 {v}": "Version {v}",
  "我的账号：{name}": "My account: {name}",
  // 顶栏实时时钟(LiveClock)。2026-11-10 起圆点要有证据才绿,提示跟着状态换。
  实时: "Live",
  "扫描成交的循环在按时跑。时间是你的本地时间。点开看运行状态":
    "The trade scanner is running on schedule. The time is your local time. Open the status page",
  "扫描成交的循环没有按时跑，页面上的数据可能不是最新的。点开看运行状态":
    "The trade scanner is behind schedule, so the data on this page may be out of date. Open the status page",
  "没读到引擎现在的运行状态。点开看运行状态":
    "No current reading of the engine status. Open the status page",
  // 顶栏主题切换(app/theme.tsx)
  主题: "Theme",
  "主题：{name}": "Theme: {name}",
  跟随系统: "System",
  浅色: "Light",
  深色: "Dark",

  // CopyButton / QuietLink / MarketSlugActions / WalletLink
  复制: "Copy",
  已复制: "Copied",
  "复制 market slug": "Copy market slug",
  "打开交易页：{s}": "Open the trade page: {s}",
  "在 Polymarket 打开：{s}": "Open on Polymarket: {s}",
  "打开市场信号卡：共识/分歧 · 聪明钱敞口 · 拆单 · 新钱包 · 告警战绩":
    "Open the market signal card: consensus/split · smart-money exposure · split-buys · fresh wallets · alert record",
  "{address} · 新标签打开钱包档案":
    "{address} · open the wallet dossier in a new tab",

  // AgeBadge
  "地址年龄：钱包首次 Polymarket 活动至今。🆕 = ≤30 天新钱包，红色 = <7 天 — 为一笔交易专门开的新钱包是最强内幕信号之一":
    "Wallet age: time since this wallet's first Polymarket activity. 🆕 = fresh wallet ≤30 days, red = <7 days — a wallet created just for one trade is among the strongest insider signals",

  // WalletStatsBadge
  聪明钱白名单: "Smart-money whitelist",
  "聪明钱白名单 · 评分 {score}": "Smart-money whitelist · score {score}",
  海量: "countless",
  "🤖 高频做市 / 机器人：交易过 {n} 个不同市场，胜率不适用（做市赚点差、非定向下注）\n盈亏为净盈亏（官方 user-pnl 口径）":
    "🤖 High-frequency market maker / bot: traded {n} distinct markets; win rate is not applicable (earns the spread, no directional bets)\nPnL is net PnL (official user-pnl basis)",
  无已结算战绩: "No settled record",
  "已结算 {n}+ 市场 · 胜率/ROI 无法可靠统计（结算过多，只取到按盈亏排序的最赚一部分）\n盈亏为净盈亏（官方 user-pnl 口径，不受截断影响）":
    "{n}+ settled markets · win rate/ROI cannot be measured reliably (too many settlements; only the most profitable slice was fetched)\nPnL is net PnL (official user-pnl basis, unaffected by truncation)",
  "已结算 {n} 市场": "{n} settled markets",
  " · 胜率 {pct}%": " · win rate {pct}%",
  " · ROI {roi}%": " · ROI {roi}%",
  "\n盈亏数字为净盈亏（已实现+浮动，官方 user-pnl 口径），非上面的已结算口径":
    "\nPnL figure is net PnL (realized + unrealized, official user-pnl basis), not the settled-only basis above",
  "\n全口径 {v}：扣了手续费，算上返佣和奖励（只展示，评分不用它）":
    "\nAll-in {v}: after fees, with rebates and rewards (shown only; the score doesn't use it)",

  // SoundToggle / Modal / HoldingCell
  "新增记录时播放气泡提示音（点击关闭）":
    "Play a bubble chime on new records (click to turn off)",
  开启新增记录气泡提示音: "Enable the new-record bubble chime",
  "提示音 开": "Sound on",
  "提示音 关": "Sound off",
  关闭: "Close",
  "当前在该结果无持仓（窗口内买过但已清仓/转向）":
    "No current position on this outcome (bought in-window but since exited/flipped)",
  "{shares} 股 · 现价 {cur} · 建仓 {avg} · 浮盈 {pnl}":
    "{shares} shares · now {cur} · entry {avg} · unrealized {pnl}",

  // 2026-10-30 UI 评审落地:顶栏抽屉、口径标签、统一刷新控件、诚实报错(LoadError)
  "导航": "Navigation",
  "菜单": "Menu",
  "点开看完整口径": "Show the full basis",
  "这些数字怎么读": "How to read these numbers",
  "{time} 更新 · 刷新中…": "Updated {time} · refreshing…",
  "{time} 的数据 · 更新失败": "Data from {time} · update failed",
  "更新失败": "Update failed",
  "{time} 更新": "Updated {time}",
  "尚未更新": "Not updated yet",
  "自动刷新": "Auto-refresh",
  "重试": "Retry",
  "下方仍是 {time} 的数据。": "What you see below is still the data from {time}.",
  "这部分数据暂时没有显示。": "Nothing can be shown here for now.",
  "{n} 秒后自动重试。": "Retrying automatically in {n}s.",
  "下次自动刷新时会再试一次。": "It will try again on the next auto-refresh.",
  "可以点「重试」再拉一次。": "Click Retry to fetch it again.",
  "稍后刷新页面再试。": "Reload the page in a little while to try again.",
  "技术细节": "Technical details",
  "连不上数据源": "Can't reach the data source",
  "数据源响应超时": "The data source timed out",
  "数据源返回了错误": "The data source returned an error",
  "这部分数据没有加载出来": "This data didn't load",
  // 体育相位标签(app/GamePhaseTag.tsx,告警页和扫描器共用)。{d} 是已经译好的
  // 「2.5 小时」「40 分钟」。
  "赛前 {d}": "Pre-game {d}",
  "赛中 {d}": "In-play {d}",
  "开赛 {time}（本地时间）": "Kick-off {time} (local time)",
  // 图表面板的下载 PNG、全屏、复制嵌入代码(图表化 V5)
  "WhaleWatch · 研究读数，不是信号": "WhaleWatch · research reading, not a signal",
  "正在生成图片…": "Making the image…",
  已下载: "Downloaded",
  这个浏览器生成不了图片: "This browser can't make the image",
  "下载 PNG": "Download PNG",
  已复制嵌入代码: "Embed code copied",
  "没能复制，换个浏览器试试": "Couldn't copy; try another browser",
  复制嵌入代码: "Copy embed code",
  全屏: "Full screen",
  退出全屏: "Exit full screen",

  // 按成交、按订单(拆单聚合 S18):成交页和首页鲸鱼动作流共用
  按成交: "By fill",
  按订单: "By order",
  按成交还是按订单: "By fill or by order",
  同一秒: "same second",
  "{n} 秒": "{n}s",
  "{m} 分 {s} 秒": "{m} min {s}s",
  "合单：同一钱包、同一结果、同一方向，相邻成交间隔不超过 {n} 秒":
    "Orders: same wallet, same outcome, same side, with fills no more than {n}s apart",
  "合计只含 {usd} 以上的成交": "Totals count only fills of {usd} or more",
  这张合单的每一笔: "Each fill in this order",
  "在 Polygonscan 上看这笔成交": "View this fill on Polygonscan",
  "另有 {n} 笔": "{n} more fills",
  "另有 1 笔": "1 more fill",
  "1 笔": "1 fill",
  展开每一笔: "Show each fill",
  收起每一笔: "Hide the fills",

  // 大单资金流按单笔、按合单(拆单聚合 S24):鲸鱼排行页和资金流向页共用
  按单笔: "By fill",
  按合单: "By order",
  按单笔还是按合单: "By fill or by order",
  "{rule}；合单按首笔归到小时":
    "{rule}; each order counts in the hour of its first fill",
  // 合单的对手盘（拆单聚合 S28，P26）
  对手盘: "Counterparties",
  "正在读对手盘…": "Reading counterparties…",
  "对手盘读得太多了，稍后再试。":
    "Too many counterparty reads right now; try again shortly.",
  "对手盘这次没读到，稍后再试。":
    "The counterparties did not load this time; try again shortly.",
  再试一次: "Try again",
  做市商: "Market maker",
  "合单还在成交，收单以后再看对手盘。":
    "This order is still filling; check its counterparties once it closes.",
  "成交明细已清理（只留 {d} 天），读不了对手盘。":
    "The fill details have been cleared (kept for {d} days), so the counterparties can't be read.",
  "这张合单里没有这个钱包自己吃单的成交，没有对手可列。":
    "This order has no fills where this wallet took liquidity, so there are no counterparties to list.",
  "上游没给这个市场的成交，读不了对手盘。":
    "The upstream returned no fills for this market, so the counterparties can't be read.",
  "上游往回最多翻 {p} 页，只翻到 {when}，没翻到这张合单，读不了对手盘。":
    "The upstream can be paged back at most {p} pages, which only reached {when}, short of this order, so the counterparties can't be read.",
  "同一笔交易里没读到别的钱包。":
    "No other wallets were found in the same transactions.",
  "对手 {n} 个钱包 · 合计 {usd} · 前三占 {p}":
    "{n} counterparty wallets · {usd} total · top three {p}",
  "{usd} · 占 {p}": "{usd} · {p}",
  "其他 {n} 个钱包 · {usd} · 占 {p}": "{n} other wallets · {usd} · {p}",
  "对手只算和这张合单同一笔交易里被它吃掉的挂单方（{m}/{f} 笔对上）；名单和做市标记是 {when} 读的时候的。只写是谁，不评价好坏。":
    "Counterparties are the resting orders this order filled against in the same transactions ({m}/{f} fills matched); list and market-maker tags are as of the read at {when}. This shows who they are, not whether they were right.",
  // 合单的相对大小（拆单聚合 S29，P27）
  相对大小: "Relative size",
  "钱包 —": "Wallet —",
  "近 {d} 天合单不到 {n} 张": "Under {n} orders in {d} days",
  "（{note}）": " ({note})",
  "钱包 {x}": "Wallet {x}",
  "市场 —": "Market —",
  "市场 {p}": "Market {p}",
  "近 {d} 天合单不到 {n} 张（有 {k} 张），不算倍数。":
    "Fewer than {n} orders in the last {d} days ({k}), so no multiple.",
  "是这个钱包近 {d} 天合单金额中位数的 {x}（{k} 张，不含这张）。":
    "{x} this wallet's median order size over the last {d} days ({k} orders, not counting this one).",
  "行情快照超过 30 分钟，不算占比。":
    "The market snapshot is more than 30 minutes old, so no share.",
  "行情快照里没有这个市场，不算占比。":
    "This market is not in the market snapshot, so no share.",
  "占这个市场 24 小时成交量的 {p}（按现在的快照）。":
    "{p} of this market's 24-hour volume (as of the current snapshot).",
  "这张合单是这个钱包近 90 天合单金额中位数的几倍；占这个市场 24 小时成交量的多少。只显示，不进推送和评分。":
    "How many times this wallet's median order over the last 90 days this order is, and its share of the market's 24-hour volume. Display only; not used in alerts or scoring.",
  // 同事件分组（拆单聚合 S30，P28）
  "↳ 同事件": "↳ Same event",
  "同一钱包 10 秒内在同一事件里买入，和上面那一张算一组（只是页面上缩进，推送是否合并看合单推送的开关）":
    "Same wallet buying in the same event within 10 seconds; grouped with the order above (page layout only; whether pushes merge depends on the order push switch)",
  "挂单为主":
    "Mostly maker",
  "一口吃完":
    "One sweep",
  "均匀拆单":
    "Even slices",
  "混合":
    "Mixed",
  "挂单为主：点名补读读到的挂单成交占这张合单的一半以上（没有读完的补读不判这一类）。":
    "Mostly maker: maker fills found by the wallet reread are over half of the order (not judged without a finished reread).",
  "一口吃完：吃单成交不超过 {n} 笔，或者首末笔相隔不超过 {s} 秒。":
    "One sweep: at most {n} taker fills, or first and last fill at most {s} seconds apart.",
  "均匀拆单：吃单成交至少 {n} 笔，每笔金额差不多（变异系数不超过 {u}），间隔也差不多（不超过 {g}）。":
    "Even slices: at least {n} taker fills of similar size (coefficient of variation at most {u}) at similar intervals (at most {g}).",
  "混合：都不是。先判前面的，判中就停。只是描述，不进评分和推送。":
    "Mixed: none of the above. Checked in this order, first match wins. Descriptive only; not used in scoring or pushes.",
  "执行方式（近 {d} 天 {n} 张合单）：{parts}":
    "Execution style (last {d} days, {n} orders): {parts}",
  "执行方式怎么判":
    "How the execution style is judged",
  "执行方式（按这里列出的成交）":
    "Execution style (from the fills listed here)",
  "成本增加 {cost}，其中看得到的吃单 {taker}":
    "Cost up {cost}, of which visible taker fills {taker}",
  "点名补读读到的挂单 {usd}":
    "Maker fills found by the targeted reread: {usd}",
  "按持仓快照，最多晚 {h} 小时：两次快照之间成本涨了 $10,000 以上，成交流里看得到的吃单不到一半，多半是靠挂单建的仓。只看聪明钱池里的钱包。":
    "From holdings snapshots, up to {h} hours late: cost rose by $10,000 or more between two snapshots while visible taker fills covered less than half, so the position was most likely built with resting orders. Smart-money pool wallets only.",
  "被动建仓 · 近 {d} 天 {n} 次":
    "Passive builds · last {d} days, {n} times",
  "两次持仓快照：{a} → {b}":
    "Two holdings snapshots: {a} → {b}",
};
