// 站内有哪些页面、一个地址属于哪一页(下一轮优化 R14,2026-12-24)。浏览器和服务端共用,纯数据。
//
// 数访问次数时只认这张表里的页面,动态页记的是它的样子(/wallet/[address]),不是真实地址:谁看了哪个
// 钱包、哪个市场,浏览器不发,服务端也就无从记起。新加页面没登记会被 pageRoutes.test.ts 拦下来。

/** 主菜单收拢以后的五条线;help 是说明和开发者页,放页脚;none 不进菜单。 */
export type MainLine =
  "now" | "market" | "wallet" | "record" | "mine" | "help" | "none";

export const MAIN_LINE_LABEL: Record<MainLine, string> = {
  now: "正在发生",
  market: "市场",
  wallet: "钱包",
  record: "战绩",
  mine: "我的提醒",
  help: "帮助",
  none: "不进菜单",
};

export interface PageRoute {
  route: string;
  /** 管理页上怎么叫它。 */
  label: string;
  line: MainLine;
}

const r = (route: string, label: string, line: MainLine): PageRoute => ({
  route,
  label,
  line,
});

export const PAGE_ROUTES: readonly PageRoute[] = [
  r("/", "总览", "now"),
  r("/trades", "大单流", "now"),
  r("/accumulation", "拆单累计", "now"),
  r("/combos", "组合单雷达", "now"),
  r("/new", "新盘雷达", "now"),
  r("/pulse", "市场脉搏", "now"),
  r("/voices", "持仓者发言", "now"),
  r("/alerts", "实时告警", "now"),
  r("/opportunities", "机会榜", "market"),
  r("/markets", "全市场总表", "market"),
  r("/market", "市场卡(粘贴页)", "market"),
  r("/market/[conditionId]", "市场卡", "market"),
  r("/events", "事件总表", "market"),
  r("/event/[slug]", "事件页", "market"),
  r("/category", "品类看板", "market"),
  r("/category/[slug]", "品类页", "market"),
  r("/heatmap", "热力图", "market"),
  r("/calendar", "结算与开赛日历", "market"),
  r("/compare", "跨平台价差", "market"),
  r("/rewards", "流动性奖励", "market"),
  r("/oi", "未平仓量", "market"),
  r("/flow", "资金流向", "market"),
  r("/yield", "尾盘年化与加总偏离", "market"),
  r("/wipeouts", "结算清零", "market"),
  r("/indices", "每日指数", "market"),
  r("/indices/[id]", "指数页", "market"),
  r("/perps", "永续总表", "market"),
  r("/perps/[symbol]", "永续品种页", "market"),
  r("/perps/funding", "资金费率看板", "market"),
  r("/perps/liquidations", "永续爆仓", "market"),
  r("/perps/flow", "永续大户开平仓流", "wallet"),
  r("/perps/whales", "永续大户仓位", "wallet"),
  r("/perps/leaderboard", "永续排行榜", "wallet"),
  r("/perps/wallet/[address]", "永续钱包页", "wallet"),
  r("/whales", "鲸鱼排行", "wallet"),
  r("/holdings", "聪明钱持仓", "wallet"),
  r("/consensus", "共识 / 分歧", "wallet"),
  r("/discovery", "聪明钱发现", "wallet"),
  r("/selftest", "聪明钱自测", "wallet"),
  r("/wallet/[address]", "钱包档案", "wallet"),
  r("/wallet/compare", "钱包对比", "wallet"),
  r("/groups/[token]", "钱包分组", "wallet"),
  r("/record", "信号战绩", "record"),
  r("/follow", "策略中心", "record"),
  r("/weekly", "周报", "record"),
  r("/weekly/[week]", "某一周的周报", "record"),
  r("/recap", "事件复盘", "record"),
  r("/recap/[slug]", "某个事件的复盘", "record"),
  r("/story/[day]", "鲸鱼故事", "record"),
  r("/calibration", "市场校准", "record"),
  r("/me", "我的", "mine"),
  r("/login", "登录", "none"),
  r("/updown", "涨跌模拟", "none"),
  r("/docs", "使用指南", "help"),
  r("/guide", "说明书", "help"),
  r("/glossary", "说明", "help"),
  r("/status", "运行状态", "help"),
  r("/developers", "API 与价格", "help"),
  r("/developers/changelog", "API 更新记录", "help"),
  r("/developers/migrate", "API 迁移", "help"),
  r("/developers/playground", "API 试用台", "help"),
  r("/developers/pricing", "价格", "help"),
  r("/developers/terms", "API 条款", "help"),
  r("/api-docs", "API 文档", "help"),
];

const BY_ROUTE = new Map(PAGE_ROUTES.map((p) => [p.route, p]));
const parts = (p: string): string[] => p.split("/").filter(Boolean);
const DYNAMIC = PAGE_ROUTES.filter((p) => p.route.includes("[")).map((p) => ({
  route: p.route,
  segs: parts(p.route),
}));

export const pageRoute = (route: string): PageRoute | null =>
  BY_ROUTE.get(route) ?? null;

/** 地址栏里的路径属于哪一页;不认识(管理页、嵌入卡、404)是 null。固定页优先于动态页。 */
export function routeOf(pathname: string): string | null {
  const segs = parts(pathname);
  const fixed = `/${segs.join("/")}`;
  if (BY_ROUTE.has(fixed) && !fixed.includes("[")) return fixed;
  const hit = DYNAMIC.find(
    (d) =>
      d.segs.length === segs.length &&
      d.segs.every((s, i) => s.startsWith("[") || s === segs[i]),
  );
  return hit?.route ?? null;
}
