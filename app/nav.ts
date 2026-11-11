// 顶栏导航数据 —— 从 ui.tsx 抽出的纯数据模块(client-safe,无 JSX):
// TopNav 渲染它,/guide 的覆盖闸测试消费它(NAV ⊆ 说明书,新页面进导航
// 漏写说明书直接红)。ui.tsx 里那份信息架构注释仍是权威,此处只放数据。
export type NavItem = { href: string; label: string };
export type NavEntry = NavItem | { label: string; items: NavItem[] };

// 分区(2026-11-10 重排,首页改成仪表盘的那一次;Coinglass 方向的脑暴方案定的五组,
// 「资金」那一组等第三期有了页面再加):
//   总览       = 首页仪表盘,直达:它回答「全站现在在变什么」,是最高频的入口。
//   市场       = 客观行情:全市场总表(成交前 1,000 个市场)、事件总表(按事件一行)、品类
//                看板、热力图、结算与开赛日历、尾盘年化与加总偏离、未平仓量、资金流向、
//                市场脉搏(每日异常榜)
//   鲸鱼       = 大钱在做什么:大单流(逐笔大额成交,2026-11-10 之前是首页)、拆单累计、
//                组合单雷达,鲸鱼排行(本站聪明钱池按评分排,加 Polymarket 自己的盈利榜),
//                然后是本站识别出来的聪明钱(持仓、共识 / 分歧、发现、自测)
//   信号与战绩 = 本工具发了什么信号、策略跑成什么样、对外公开战绩、市场校准
//   帮助       = 使用指南(这站怎么用)、说明(名词和图标)、API 文档
// 直达的只有总览;别的都在下拉里。顶栏比重排之前少一项,让出来的地方给了搜索入口
// (app/search/)。
//
// 尾盘年化与加总偏离(2026-11-11)是第三期第一个「资金」类的页面,先放在「市场」里:单为它
// 加一组,英文顶栏要多出一个下拉,窄屏放不下;等「资金」那一组凑够几页再挪。未平仓量
// (/oi,同一天)是第二个,资金流向(/flow,同一天)是第三个,都跟在它后面。
//
// 「市场卡」的粘贴页(/market)2026-11-10 起不在导航里:粘贴市场链接这件事由顶栏的搜索
// 接手了,每一页都够得着。那一页还在(地址没变,/docs 里有它的一节),市场卡本身从搜索、
// 从全站任何一个市场名点进去。
export const NAV: NavEntry[] = [
  { href: "/", label: "总览" },
  {
    label: "市场",
    items: [
      { href: "/markets", label: "全市场总表" },
      { href: "/events", label: "事件总表" },
      { href: "/category", label: "品类看板" },
      { href: "/heatmap", label: "热力图" },
      { href: "/calendar", label: "结算与开赛日历" },
      { href: "/yield", label: "尾盘年化与加总偏离" },
      { href: "/oi", label: "未平仓量" },
      { href: "/flow", label: "资金流向" },
      { href: "/pulse", label: "市场脉搏" },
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
    ],
  },
  {
    label: "信号与战绩",
    items: [
      { href: "/alerts", label: "实时告警" },
      { href: "/follow", label: "策略中心" },
      { href: "/record", label: "信号战绩" },
      { href: "/calibration", label: "市场校准" },
    ],
  },
  {
    label: "帮助",
    items: [
      { href: "/docs", label: "使用指南" },
      { href: "/glossary", label: "说明" },
      { href: "/api-docs", label: "API 文档" },
    ],
  },
];
