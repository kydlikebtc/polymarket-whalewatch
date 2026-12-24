// 每个图标的名字和一句悬停说明。app/ui.tsx 的 Icon 每一页都用,所以单独一个文件:完整解释、名词和
// 标签那几万字在 app/glossary.ts,只有 /glossary 这样要整段的页面才下载(下一轮优化 R12)。
// 改名字和一句话在这里,改完整解释在那边;两边按图标对上(app/glossary.test.ts)。

export interface IconTip {
  symbol: string;
  name: string;
  // One-line hover tooltip.
  tip: string;
}

export const ICON_TIPS: IconTip[] = [
  {
    symbol: "💰",
    name: "大额成交",
    tip: "大额成交：单笔金额达到告警阈值（默认 ≥$10k）",
  },
  {
    symbol: "🐳",
    name: "巨鲸单",
    // 2026-09-14 去掉具体门槛金额:策略中心的 heavy 族(巨鲸/超级巨鲸/
    // 巨鲸精英)按同一个数字开仓,而那批参数已随展示面收窄藏起来了 ——
    // 档位定义与档名同源同值,留着它等于给被藏的策略门槛留一个对照表。
    // 保留的是这枚图标的**语义与判定纪律**(顶级档位、按成交额固定判定、
    // 不随告警阈值变),那是读看板必需的,与具体金额是两回事。
    tip: "巨鲸单：大额成交里的顶级档位",
  },
  {
    symbol: "🧩",
    name: "拆单累计",
    tip: "拆单累计：多笔小单累积出的净买入（每笔都低于大单阈值）",
  },
  {
    symbol: "🆕",
    name: "新钱包",
    tip: "新钱包：地址年龄 ≤30 天（红色 = <7 天）",
  },
  {
    symbol: "🏆",
    name: "聪明钱（白名单）",
    tip: "聪明钱：官方盈利榜自动播种的高盈利白名单钱包",
  },
  {
    symbol: "🔥",
    name: "聪明钱共识",
    tip: "共识：≥2 个白名单钱包同向买入同一结果",
  },
  {
    symbol: "⚖️",
    name: "聪明钱分歧",
    tip: "分歧：白名单钱包在同一市场的对立结果各自建仓，按质量加权称天平",
  },
  {
    symbol: "✅",
    name: "结算命中",
    tip: "结算命中：结算价站在成交价的盈利侧（按盈亏方向判定）",
  },
  {
    symbol: "❌",
    name: "结算落空",
    tip: "结算落空：结算价站在成交价的亏损侧（按盈亏方向判定）",
  },
  {
    symbol: "➖",
    name: "平局结算",
    tip: "平局：50/50 结算或结算价≈成交价（±0.5¢ 死区），不计入胜率",
  },
  {
    symbol: "📐",
    name: "信号验证",
    tip: "信号验证：告警发出后 1h/24h 价格走势与结算回填",
  },
  {
    symbol: "↗",
    name: "外部跳转",
    tip: "外部跳转：tx 列跳 Polygonscan；slug 旁跳交易页",
  },
  {
    symbol: "⧉",
    name: "复制 market slug",
    tip: "复制该盘口的 market slug 到剪贴板",
  },
  {
    symbol: "…",
    name: "加载中",
    tip: "数据加载中：按需查询上游并缓存，稍候自动补全",
  },
];

const tipMap = new Map(ICON_TIPS.map((e) => [e.symbol, e.tip]));

// Hover text for a symbol; empty string when the symbol has no entry.
export const iconTip = (symbol: string): string => tipMap.get(symbol) ?? "";
