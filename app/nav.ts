// 顶栏导航数据 —— 从 ui.tsx 抽出的纯数据模块(client-safe,无 JSX):
// TopNav 渲染它,/guide 的覆盖闸测试消费它(NAV ⊆ 说明书,新页面进导航
// 漏写说明书直接红)。ui.tsx 里那份信息架构注释仍是权威,此处只放数据。
export type NavItem = { href: string; label: string };
export type NavEntry = NavItem | { label: string; items: NavItem[] };

// 分区(2026-11-10 重排,首页改成仪表盘的那一次;Coinglass 方向的脑暴方案定的五组,
// 「资金」那一组 2026-11-11 凑够三页之后加上):
//   总览       = 首页仪表盘,直达:它回答「全站现在在变什么」,是最高频的入口。
//   市场       = 客观行情:全市场总表(成交前 1,000 个市场)、事件总表(按事件一行)、品类
//                看板、热力图、结算与开赛日历、市场脉搏(每日异常榜)、跨平台价差(同一件事
//                在 Kalshi 上的价,2026-11-12 第五期 G18;Coinglass 上各交易所价格对比的对应物)
//   资金       = 钱进出得怎么样:未平仓量(全站和单个市场的钱进来还是出去)、资金流向
//                (大单主动买卖、多空比)、尾盘年化与加总偏离(高概率一边持有到结算的
//                年化、负风险事件的价格加总)、结算清零(结算时输的一侧清零了多少建仓
//                成本)。Coinglass 上持仓、多空比、资金费率、爆仓那几页的对应物
//   鲸鱼       = 大钱在做什么:大单流(逐笔大额成交,2026-11-10 之前是首页)、拆单累计、
//                组合单雷达,鲸鱼排行(本站聪明钱池按评分排,加 Polymarket 自己的盈利榜),
//                然后是本站识别出来的聪明钱(持仓、共识 / 分歧、发现、自测)
//   信号与战绩 = 本工具发了什么信号、策略跑成什么样、对外公开战绩、市场校准
//   帮助       = 使用指南(这站怎么用)、说明(名词和图标)、API 文档
// 直达的只有总览;别的都在下拉里。机会榜(2026-12-17,Y23)排在「市场」最前:它是「今天看什么」的
// 入口,四个预设跨资金、鲸鱼两组的读数。指数(2026-12-17,Y27)排在「资金」最后:四个每天定稿的读数,
// 两个来自资金流、一个来自结算清零。永续几页(2026-12-17,Y6–Y8:永续总表、资金费率看板、永续大户仓位)
// 跟在「资金」最后。原计划凑够三页单独成组,T29 量过放不下:英文顶栏的内容区封顶 1080px,1111px 的
// 窗口里登录了的访客只剩 47px 给搜索入口,再加一个「Perps」下拉(约 70px)在任何窗口宽度都挤不下
// (DESIGN.md 响应式一节),所以留在「资金」里。事件复盘(2026-12-17,Y28)跟在周报后面:都是定稿后不改的存档页。
//
// 「资金」的三页(尾盘年化与加总偏离、未平仓量、资金流向,都是 2026-11-11 上的)先跟在
// 「市场」里:单为一页加一组,英文顶栏要多出一个下拉,窄屏放不下。凑够三页之后单独成组,
// 顶栏多一个下拉,两种语言收进抽屉的宽度跟着往上挪(英文 ≤1110px、中文 ≤940px,量出来的
// 数在 DESIGN.md 的响应式一节)。
//
// 「市场卡」的粘贴页(/market)2026-11-10 起不在导航里:粘贴市场链接这件事由顶栏的搜索
// 接手了,每一页都够得着。那一页还在(地址没变,/docs 里有它的一节),市场卡本身从搜索、
// 从全站任何一个市场名点进去。
export const NAV: NavEntry[] = [
  { href: "/", label: "总览" },
  {
    label: "市场",
    items: [
      { href: "/opportunities", label: "机会榜" },
      { href: "/markets", label: "全市场总表" },
      { href: "/events", label: "事件总表" },
      { href: "/category", label: "品类看板" },
      { href: "/heatmap", label: "热力图" },
      { href: "/calendar", label: "结算与开赛日历" },
      { href: "/pulse", label: "市场脉搏" },
      { href: "/compare", label: "跨平台价差" },
      { href: "/new", label: "新盘雷达" },
      { href: "/rewards", label: "流动性奖励" },
    ],
  },
  {
    label: "资金",
    items: [
      { href: "/oi", label: "未平仓量" },
      { href: "/flow", label: "资金流向" },
      { href: "/yield", label: "尾盘年化与加总偏离" },
      { href: "/wipeouts", label: "结算清零" },
      { href: "/indices", label: "每日指数" },
      { href: "/perps", label: "永续总表" },
      { href: "/perps/funding", label: "资金费率看板" },
      { href: "/perps/whales", label: "永续大户仓位" },
      { href: "/perps/flow", label: "永续大户开平仓流" },
      { href: "/perps/leaderboard", label: "永续排行榜" },
      { href: "/perps/liquidations", label: "永续爆仓" },
    ],
  },
  {
    label: "鲸鱼",
    items: [
      { href: "/trades", label: "大单流" },
      { href: "/accumulation", label: "拆单累计" },
      { href: "/combos", label: "组合单雷达" },
      { href: "/whales", label: "鲸鱼排行" },
      { href: "/holdings", label: "聪明钱持仓" },
      { href: "/consensus", label: "共识 / 分歧" },
      { href: "/discovery", label: "聪明钱发现" },
      { href: "/selftest", label: "聪明钱自测" },
      { href: "/voices", label: "持仓者发言" },
    ],
  },
  {
    label: "信号与战绩",
    items: [
      { href: "/alerts", label: "实时告警" },
      { href: "/follow", label: "策略中心" },
      { href: "/record", label: "信号战绩" },
      { href: "/weekly", label: "周报" },
      { href: "/recap", label: "事件复盘" },
      { href: "/calibration", label: "市场校准" },
    ],
  },
  {
    label: "帮助",
    items: [
      { href: "/docs", label: "使用指南" },
      { href: "/glossary", label: "说明" },
      { href: "/developers", label: "API 与价格" },
      { href: "/api-docs", label: "API 文档" },
    ],
  },
];
