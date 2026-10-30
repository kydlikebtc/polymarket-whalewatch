// /updown 涨跌模拟单字典分片 —— 键 = 中文原文,值 = 英文译文。
// 覆盖 app/updown/*.tsx。「反转率」「净盈亏」等词若已在其它分片出现,英文必须逐字一致
// (lib/i18n/dict.test.ts 跨分片撞车检查)。
export const DICT_UPDOWN: Record<string, string> = {
  "🧪 纸面模拟 · 加密涨跌 5m / 15m":
    "🧪 Paper simulation · Crypto Up/Down 5m / 15m",
  涨跌模拟单: "Up/Down Sim",
  "窗口前拆分 → 买一 ≤ 止损价即市价卖出（真实盘口逐档撮合、扣吃单费）→ 结算赎回剩余 → 下一窗口重来。":
    "Split before the window → sell at market once the best bid ≤ the stop (walking the real book, taker fee deducted) → redeem the rest at resolution → repeat next window.",
  "🧪 纸面模拟单": "🧪 Paper sim",
  刷新数据: "Refresh data",
  "每 30 秒自动刷新": "auto-refreshes every 30s",
  "更新于 {time}": "Updated {time}",
  "读取中…": "Loading…",
  "读取失败：{msg}": "Failed to load: {msg}",
  预览需要管理令牌: "Preview requires the admin token",
  "请先在 /manage 验证令牌，再从那里打开本页。":
    "Verify the token in /manage first, then open this page from there.",
  尚未公开: "Not public yet",
  "这页的数据还没有对外开放。":
    "This page's data is not open to the public yet.",
  "全部为纸面模拟，不动真金。成交价来自触发后 {delay} 毫秒时的真实买盘逐档撮合并已扣吃单费；拆分视为窗口前完成；录制断线超过 2 秒的窗口已整窗剔除并单独计数；非投资建议。":
    "Paper simulation only, no real money. Fills walk the real bid ladder {delay} ms after the trigger with the taker fee deducted; the split is assumed done before the window; windows with more than 2 s of recorder downtime are voided whole and counted separately; not investment advice.",
  录制状态: "Recorder",
  "在线 · {live} 个市场在录 · {mps} 条/秒":
    "Online · recording {live} markets · {mps} msg/s",
  "发现停滞 {sec} 秒（≥600 秒引擎扣心跳）":
    "Discovery stalled for {sec} s (≥600 s withholds the heartbeat)",
  离线: "Offline",
  // 总开关开着、每条策略都在 /manage 单独关掉(合法状态,不是离线)。
  全部策略已关闭: "All strategies switched off",
  已停用: "Disabled",
  已记录窗口: "Windows recorded",
  // KPI「已结算 · 剔除」一格的悬停说明(格名复用下方列表 / 卡片的「已结算 · 剔除」)。
  "剔除 = 未完整录到的窗口（断线超过 2 秒、引擎重启、策略关闭），整窗剔除、不计入战绩":
    "Voided = windows not fully recorded (more than 2 s of downtime, an engine restart, or the strategy switched off), voided whole and kept out of the record",
  累计净盈亏: "Cumulative net PnL",
  反转率: "Reversal rate",
  // 反转率格 / 卡的悬停说明前半句(后接「· 95%CI lo–hi」);分母是触发轮数。
  "触发 {n} 轮中反转 {r}": "{r} reversals in {n} triggered cycles",
  "触发 {n} 轮中反转 {r} 轮 · 盈亏平衡 {be}":
    "{r} reversals in {n} triggered cycles · breakeven {be}",
  "{n} 天": "{n} d",
  "近 {days} 天": "Last {days} days",
  净盈亏: "Net PnL",
  触发率: "Trigger rate",
  平均每轮: "Avg per cycle",
  平均滑点: "Avg slippage",
  // 首页策略列表 / 卡片(2026-10-14 改版)。「列表」「卡片」「策略」「详情」「查看详情」
  // 「领先」「操作」复用 follow 分片的同键,不在这里重复。
  视图: "View",
  变体: "Variant",
  "每轮 ${n}": "${n} per cycle",
  "{n} 条": "{n} strategies",
  "已结算 / 剔除": "Settled / voided",
  "已结算 · 剔除": "Settled · voided",
  "样本不足 · {n} 轮": "Small sample · {n} cycles",
  等待首轮: "Awaiting first cycle",
  等待首轮结算: "Awaiting the first settled cycle",
  对照组: "Control group",
  // 管理预览里运营设为不对公众露出的策略(匿名响应里整条不存在,所以只有预览会显示)。
  未露出: "Hidden",
  // 一条露出的策略都没有时,首页代替两个分组的一行空态。
  暂无公开的策略: "No public strategies yet",
  // 详情弹窗(「总览」「战绩全景」「净值曲线」「策略详情分区」「费用」「状态」复用别的分片)。
  "· 按日累计": "· daily cumulative",
  毛盈亏: "Gross PnL",
  盈亏平衡反转率: "Breakeven reversal rate",
  平均盈: "Avg win",
  平均亏: "Avg loss",
  触发未成交的亏损轮: "Unfilled loss cycles",
  结局分布: "Outcome mix",
  打在赢方: "Winner stopped",
  "净值曲线（按日累计）": "Equity curve (daily cumulative)",
  // 详情弹窗「止损时点分布」(2026-10-14):三段图例复用上方「止损打在输方」「打在赢方」「两边都触发」。
  止损时点分布: "Stop timing",
  "已结算且触发的轮 · 按窗口内秒数分 10 桶":
    "Settled, triggered cycles · 10 buckets by seconds into the window",
  暂无已触发的轮: "No triggered cycles yet",
  "止损时点分布（按窗口内秒数）": "Stop timing by seconds into the window",
  "{range} · {n} 轮：打在输方 {loser} · 打在赢方 {winner} · 两边都触发 {both} · 反转率 {rate} · 净盈亏 {pnl}":
    "{range} · {n} cycles: loser stopped {loser} · winner stopped {winner} · both stopped {both} · reversal rate {rate} · net PnL {pnl}",
  "横轴为首个止损触发在窗口内的时刻（分:秒）；柱顶为轮数 · 反转率；共 {n} 轮。":
    "X axis: when the first stop fired inside the window (m:ss); above each bar: cycles · reversal rate; {n} cycles in total.",
  暂无已结算数据: "No settled data yet",
  轮明细: "Cycle details",
  // 轮明细标题条右侧的导出(/api/updown/cycles.csv)。
  "导出 CSV": "Export CSV",
  "导出失败：{msg}": "Export failed: {msg}",
  // 轮明细「结局」「标记」筛选的不限选项;与 home / alerts 分片同键同值(跨分片撞车规则)。
  全部: "All",
  已结算: "Settled",
  剔除: "Voided",
  "已结算 + 剔除": "Settled + voided",
  未触发: "No trigger",
  止损打在输方: "Loser stopped",
  "止损打在赢方（反转）": "Winner stopped (reversal)",
  两边都触发: "Both stopped",
  暂无轮次: "No cycles yet",
  窗口: "Window",
  市场: "Market",
  触发: "Trigger",
  触发买一: "Trigger bid",
  执行买一: "Exec bid",
  成交均价: "Avg fill",
  滑点: "Slippage",
  费: "Fee",
  赎回: "Redeem",
  结局: "Outcome",
  标记: "Flags",
  "剔除：{reason}": "Voided: {reason}",
  "开盘 15 秒内触发": "Triggered within 15 s of open",
  部分成交: "Partial fill",
  触发未成交: "Triggered, unfilled",
  回放: "Replay",
  "触发列：首个止损触发的边 + 窗口内时刻（+分:秒）；成交均价是逐档加权；滑点 = (止损价 − 成交均价) × 股数。":
    "Trigger column: side of the first stop + time into the window (+m:ss); avg fill is level-weighted; slippage = (stop − avg fill) × shares.",
  上一页: "Prev",
  "第 {page} 页 · 共 {total} 轮": "Page {page} · {total} cycles",
  下一页: "Next",
  "回放 · {slug}": "Replay · {slug}",
  "结算：{winner} 胜 · 断线 {downtime}s · {msgs} 条消息":
    "Resolved: {winner} won · {downtime}s downtime · {msgs} messages",
  未结算: "Unsettled",
  "路径已按保留期清理，只剩成交记录。":
    "The path was pruned by retention; only fills remain.",
  "买一价格路径：Up 实线、Down 虚线；横线为止损价；圆点为成交。":
    "Best-bid paths: Up solid, Down dashed; the horizontal line is the stop; dots are fills.",

  // 2026-10-30 UI 评审落地:口径标签与全空态
  "纸面模拟 · 不动真金": "Paper simulation · no real money",
  "全部为纸面模拟，不动真金；非投资建议。":
    "Everything here is paper-simulated with no real money; not investment advice.",
  "{n} 条策略都还没有结算过一轮":
    "None of the {n} strategies has settled a round yet",
  "录制器在线：每个窗口结束后结算一轮，净盈亏、反转率等战绩列随之出现。":
    "The recorder is live: a round settles at the end of each window, and record columns such as net PnL and reversal rate appear with it.",
  "录制器当前没有在录，恢复录制之前不会有新的一轮；状态见上方「录制状态」。":
    "The recorder isn't recording right now, so no new round starts until it resumes; see Recorder above for its status.",
};
