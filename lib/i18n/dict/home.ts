// 大单流(/trades)的字典分片 —— 键=中文原文,值=英文译文。这一页 2026-11-10 之前是首页
// (所以分片叫 home);首页仪表盘的分片是 ./overview。页面标题「大单流」和顶栏同键,
// 在 common 分片里。
export const DICT_HOME: Record<string, string> = {
  // Header
  "24h 大额成交扫描器": "24h Whale Trade Scanner",
  "实时查询 Polymarket 公共 API（不落库）":
    "Queried live from Polymarket's public API (nothing stored)",
  " · 最后刷新 {time}": " · last refreshed {time}",
  " · 加载中…": " · loading…",
  // Etherscan 风页头:12px 小标 + 24/600 标题 + ≤700px 描述
  "实时扫描 · 不落库 · 时间按本地时区":
    "Live scan · nothing stored · times in your local timezone",
  "逐笔筛出 Polymarket 的大额成交，每行可点进钱包档案。":
    "Large single fills on Polymarket, filtered — every row opens the wallet dossier.",

  // Filter controls
  金额: "Amount",
  最低金额: "Min amount",
  "自定义 USD": "Custom USD",
  "当前 ≥": "Currently ≥",
  方向: "Side",
  全部: "All",
  "买入 BUY": "Buy",
  "卖出 SELL": "Sell",
  时间: "Time",
  时间窗: "Window",
  刷新: "Refresh",
  "自动刷新 30s": "Auto-refresh 30s",
  价格: "Price",
  清除: "Clear",
  "赔率 0–1": "Odds 0–1",
  类型: "Type",
  市场类型: "Market type",
  地址年龄: "Wallet age",
  "≤1天": "≤1d",
  "≤7天": "≤7d",
  "≤30天": "≤30d",
  天: "days",

  // Callouts / stat cards / filtered count
  "扫描失败: {msg}": "Scan failed: {msg}",
  笔数: "Fills",
  总额: "Total volume",
  "买额 vs 卖额": "Buy vs sell volume",
  "买 {amt}": "Buy {amt}",
  "卖 {amt}": "Sell {amt}",
  最大单: "Largest trade",
  "成交太密集，API 回看深度已用满 —— 窗口尾部未全覆盖":
    "Trades too dense — API lookback depth exhausted; the tail of the window is not fully covered",
  符合筛选: "Matched",
  笔: "trades",
  // KPI 分格卡副行 / 卡内标题条（Etherscan 风改版）
  "显示前 {n} 条": "Showing the first {n}",
  已全部显示: "All rows shown",
  // 笔数 KPI 副行 —— 值是服务端口径，副行是客户端筛选后的口径，副行自报主语
  "符合筛选 {m} 笔 · 显示前 {n} 条":
    "{m} match the filters · showing the first {n}",
  "符合筛选 {m} 笔 · 已全部显示": "{m} match the filters · all of them shown",
  "单笔 ≥ {amt}": "Per fill ≥ {amt}",
  "买 / 卖 · 买方占 {pct}%": "Buy / sell · buy side {pct}%",
  "共 {n} 笔符合筛选": "{n} fills match the filters",
  "（显示前 {n} 条）": " (showing the first {n})",
  "地址年龄加载中，结果会补全": "Wallet ages loading; results keep filling in",
  // 降级态说明条（表下方琥珀条）——「—」是判不了，不是零
  "「…」= 后台补齐中 · 「—」= 判不了，不是零：战绩的「—」是无已结算市场，不是 0 胜率":
    "“…” = still filling in · “—” = undecidable, not zero: a “—” under Record means no settled markets to score, not a 0% win rate",

  // Table area states
  "上游缓存预热中，自动重试…":
    "Upstream cache warming up — retrying automatically…",
  "正在扫描 {hours}h 成交 —— 首次深拉约 5-15 秒…":
    "Scanning {hours}h of trades — the first deep pull takes ~5-15s…",
  "该筛选条件下 {hours}h 内暂无成交":
    "No trades in the last {hours}h under these filters",
  // 空态的「出路」—— 只留下一步，机制解释不占正文
  "也可以直接点「刷新」。": "Or just hit Refresh.",
  "嫌慢就把时间窗切到 1h。": "Too slow? Switch the window to 1h.",
  "试试降低金额门槛、拉长时间窗，或清掉价格 / 类型 / 地址年龄。":
    "Try a lower amount floor, a longer window, or clear the price / type / wallet-age filters.",
  "正在准备扫描…": "Getting the scan ready…",
  "一直停着就点筛选条右侧的「刷新」。":
    "Stuck here? Hit Refresh on the right of the filter bar.",

  // Table header / row overflow
  点击按时间排序: "Click to sort by time",
  "市场 / 结果": "Market / outcome",
  点击按金额排序: "Click to sort by amount",
  钱包: "Wallet",
  "该笔成交的方向：BUY = 买入该结果的份额，SELL = 卖出该结果的份额":
    "Side of the fill: BUY = bought shares of this outcome, SELL = sold shares of this outcome",
  "已结算市场胜率 · 已实现盈亏（🏆 = 聪明钱白名单）":
    "Settled-market win rate · realized PnL (🏆 = smart-money whitelist)",
  战绩: "Record",
  "显示其余 {n} 行": "Show remaining {n} rows",
  "再看 {n} 行（还有 {m} 行）": "Show {n} more ({m} left)",
  "统计卡已包含全部 {n} 笔": "Stat cards already include all {n} trades",

  // Category labels (lib/categoryLabel.ts 产出的一级中文名;chips 与行内
  // 「一级·二级」合成标签共用。拉丁名(NBA/F1 等)透传,无需键)。
  政治: "Politics",
  选举: "Elections",
  体育: "Sports",
  电竞: "Esports",
  加密: "Crypto",
  经济: "Economy",
  金融: "Finance",
  商业: "Business",
  科技: "Tech",
  科学: "Science",
  文娱: "Pop culture",
  国际: "World",
  天气: "Weather",
  游戏: "Games",
  其他: "Other",

  // Category labels (二级中文译名 → 英文原名回译)
  足球: "Soccer",
  网球: "Tennis",
  高尔夫: "Golf",
  拳击: "Boxing",
  综合格斗: "MMA",
  板球: "Cricket",
  橄榄球: "Rugby",
  大学橄榄球: "College Football",
  大学篮球: "College Basketball",
  英雄联盟: "League of Legends",
  无畏契约: "Valorant",
  比特币: "Bitcoin",
  以太坊: "Ethereum",
  狗狗币: "Dogecoin",
  地缘政治: "Geopolitics",

  // 2026-10-30 UI 评审落地:筛选重排(更多筛选 + 标签)、表内汇总行、口径标签
  "价格 {range}": "Price {range}",
  "类型 {c}": "Type {c}",
  "地址年龄 ≤{n} 天": "Wallet age ≤{n}d",
  "实时扫描 · 不落库": "Live scan · nothing stored",
  "每次刷新都直接向 Polymarket 公开接口深拉所选时间窗内的成交；本站不落库，关掉页面不留历史。":
    "Every refresh pulls the trades in the selected window straight from Polymarket's public API; nothing is stored on our side, so closing the page leaves no history.",
  "时间列按你的浏览器本地时区显示。":
    "The time column uses your browser's local timezone.",
  "表卡顶上的汇总行只算表里这一批成交：被价格 / 类型 / 地址年龄筛掉的不计入。":
    "The summary row at the top of the table counts only the trades in the table: anything removed by the price / type / wallet-age filters is left out.",
  "更多筛选 · {n}": "More filters · {n}",
  更多筛选: "More filters",
  全部清除: "Clear all",
  "移除筛选：{f}": "Remove filter: {f}",
  "买 / 卖": "Buy / Sell",
  "买方占 {pct}%": "Buys {pct}%",
  "价格 / 类型 / 地址年龄筛选把这 {n} 笔都筛掉了":
    "The price / type / wallet-age filters removed all {n} trades",
  "汇总行已包含全部 {n} 笔": "The summary row already includes all {n} trades",
  "一直停着就点页头的「刷新」。":
    "If it stays here, click Refresh in the page header.",

  // 大单气泡带(V21,app/trades/TradeBubbles.tsx)
  大单气泡带: "Large-trade bubbles",
  "近 {h} 小时 · 单笔 ≥ {usd}": "Last {h}h · single fills ≥ {usd}",
  "单笔金额（对数）": "Fill size (log scale)",
  "面积和金额成正比 · 点泡泡打开市场卡":
    "Area is proportional to size · click a bubble to open the market card",
  没读全: "Not fully read",
  "泡泡太密：只画了金额最大的 {n} 笔（≥ {usd}），其余 {m} 笔只在下面的表里。":
    "Too dense to draw them all: only the {n} largest fills (≥ {usd}) are drawn; the other {m} are only in the table below.",
  "回看深度用满：{time} 以前没读全，灰色那一段的泡泡比实际少。":
    "Lookback depth used up: trades before {time} were not fully read, so the grey stretch has fewer bubbles than it should.",
  "画的是下面那张表里的同一批成交：顶上的金额、方向、时间窗，和「更多筛选」里的价格、类型、地址年龄，都一起作用在这张图上，不另外请求。":
    "The chart draws the same trades as the table below: the amount, side and window at the top and the price, type and wallet-age filters under More filters all apply to it. It makes no request of its own.",
  "横轴是成交时间（这台设备的时区），从时间窗的起点画到这一批读到的那一刻；纵轴是单笔金额，按对数画，$10K 到 $100K 和 $100K 到 $1M 一样高。绿色是买入，红色是卖出。":
    "The horizontal axis is the fill time (in this device's timezone), from the start of the window to the moment this batch was read. The vertical axis is the fill size on a log scale, so $10K to $100K is as tall as $100K to $1M. Green is a buy, red is a sell.",
  "泡泡面积和金额成正比，刻度固定：{ref} 一笔画最大，更大的也画这么大，换时间窗、换筛选都不重新伸缩。最大的那一笔旁边写着金额。":
    "A bubble's area is proportional to the fill size on a fixed scale: a {ref} fill is drawn largest, bigger ones are drawn the same size, and changing the window or the filters never rescales them. The largest fill has its amount written beside it.",
  "太密时只画金额最大的 {n} 笔（窄屏上 {m} 笔），其余的只在表里，纵轴的底跟着画出来的最小一笔走。":
    "When there are too many, only the {n} largest fills are drawn ({m} on a narrow screen); the rest are only in the table, and the bottom of the vertical axis moves up to the smallest fill drawn.",
  "悬停、点按或用方向键看一笔的时间、结果、价格、金额和钱包；点一下泡泡（手机上点两下）在新标签页打开它的市场卡。":
    "Hover, tap or use the arrow keys to read a fill's time, outcome, price, size and wallet. Click a bubble (tap twice on a phone) to open its market card in a new tab.",
  "大单气泡带：近 {h} 小时 {n} 笔，横轴是成交时间，纵轴是单笔金额（对数），面积和金额成正比。用左右方向键逐笔查看，回车在新标签页打开市场卡。":
    "Large-trade bubbles: {n} fills in the last {h} hours, time across, fill size up (log scale), area proportional to size. Use the left and right arrow keys to step through the fills; Enter opens the market card in a new tab.",

  // 按订单(拆单聚合 S18)
  "按订单时一行是一张合单：同一钱包、同一结果、同一方向的连续成交，在服务端现切，不落库。合计只算扫描底线以上的成交，最小金额比的是合计。":
    "In the by-order view each row is one order: consecutive fills by the same wallet on the same outcome and side, grouped on the server for each request and never stored. Totals count only fills at or above the scan floor, and the minimum amount is compared with the total.",
  合单数: "Orders",
  最大合单: "Largest order",
  "价格 / 类型 / 地址年龄筛选把这 {n} 张合单都筛掉了":
    "The price / type / wallet-age filters removed all {n} orders",
  "合单的合计，点击按合计排序": "The order's total; click to sort by total",
  金额加权的均价: "Amount-weighted average price",
  "这张合单有几笔成交；多笔的点开看每一笔":
    "How many fills this order has; open a multi-fill order to see each fill",
  从首笔到末笔: "From the first fill to the last",
  "汇总行已包含全部 {n} 张合单": "The summary row already includes all {n} orders",
  "合单合计（对数）": "Order total (log scale)",
  "泡泡太密：只画了合计最大的 {n} 张合单（≥ {usd}），其余 {m} 张只在下面的表里。":
    "Too dense to draw them all: only the {n} largest orders (≥ {usd}) are drawn; the other {m} are only in the table below.",
  "按订单时一个泡泡是一张合单：横轴是它最后一笔成交的时间，纵轴和面积是合计，价格是均价，提示里多一行笔数和时长。":
    "In the by-order view a bubble is one order: placed at the time of its last fill, with its total as the height and area and its average as the price. The tooltip adds the fill count and duration.",
  "近 {h} 小时 · 合计 ≥ {usd}": "Last {h}h · order totals ≥ {usd}",
  "一个泡泡一张合单 · 面积和合计成正比 · 点泡泡打开市场卡":
    "One bubble per order · area is proportional to the total · click a bubble to open the market card",
  "大单气泡带：近 {h} 小时 {n} 张合单，横轴是最后一笔的成交时间，纵轴是合计（对数），面积和合计成正比。用左右方向键逐张查看，回车在新标签页打开市场卡。":
    "Large-trade bubbles: {n} orders in the last {h} hours, time of the last fill across, order total up (log scale), area proportional to the total. Use the left and right arrow keys to step through the orders; Enter opens the market card in a new tab.",
};
