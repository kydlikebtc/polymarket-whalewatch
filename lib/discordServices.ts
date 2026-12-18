import { discordPublicUrl } from "./discordConfig";
/** The command catalog describes actual capabilities; page-only tools are never presented as computed results. */
export const DISCORD_SERVICES = [
    { command: "services", label: "总览", path: "/", mode: "link", detail: "页面入口" },
    { command: "scan", label: "大单流", path: "/trades", mode: "summary", detail: "最近告警台账摘要；全市场筛选在网页" },
    { command: "scan", label: "实时告警", path: "/alerts", mode: "summary", detail: "大额成交与聪明钱告警记录" },
    { command: "services", label: "机会榜", path: "/opportunities", mode: "link", detail: "页面入口" },
    { command: "services", label: "全市场总表", path: "/markets", mode: "link", detail: "页面入口" },
    { command: "services", label: "事件总表", path: "/events", mode: "link", detail: "页面入口" },
    { command: "services", label: "品类看板", path: "/category", mode: "link", detail: "页面入口" },
    { command: "services", label: "热力图", path: "/heatmap", mode: "link", detail: "页面入口" },
    { command: "services", label: "结算与开赛日历", path: "/calendar", mode: "link", detail: "页面入口" },
    { command: "services", label: "尾盘年化与加总偏离", path: "/yield", mode: "link", detail: "页面入口" },
    { command: "services", label: "未平仓量", path: "/oi", mode: "link", detail: "页面入口" },
    { command: "services", label: "资金流向", path: "/flow", mode: "link", detail: "页面入口" },
    { command: "services", label: "结算清零", path: "/wipeouts", mode: "link", detail: "页面入口" },
    { command: "services", label: "每日指数", path: "/indices", mode: "link", detail: "页面入口" },
    { command: "services", label: "永续总表", path: "/perps", mode: "link", detail: "页面入口" },
    { command: "services", label: "跨平台价差", path: "/compare", mode: "link", detail: "页面入口" },
    { command: "services", label: "新盘雷达", path: "/new", mode: "link", detail: "页面入口" },
    { command: "market", label: "市场卡", path: "/market", mode: "summary", detail: "共享市场窗口、缓存和健康预算" },
    { command: "accumulation", label: "拆单累计", path: "/accumulation", mode: "cache", detail: "部分已缓存市场摘要；全市场扫描在网页" },
    { command: "pulse", label: "市场脉搏", path: "/pulse", mode: "summary", detail: "最近完整 UTC 日汇总" },
    { command: "services", label: "组合单雷达", path: "/combos", mode: "link", detail: "页面入口" },
    { command: "services", label: "鲸鱼排行", path: "/whales", mode: "link", detail: "页面入口" },
    { command: "research", label: "市场校准与研究", path: "/calibration", mode: "summary", detail: "渠道战绩摘要；交互校准在网页" },
    { command: "consensus", label: "聪明钱共识", path: "/consensus", mode: "summary", detail: "已落库共识摘要" },
    { command: "disagreement", label: "聪明钱分歧", path: "/consensus?view=disagreement", mode: "cache", detail: "部分已缓存市场摘要", inMenu: false },
    { command: "services", label: "聪明钱持仓", path: "/holdings", mode: "link", detail: "页面入口" },
    { command: "services", label: "持仓者发言", path: "/voices", mode: "link", detail: "页面入口" },
    { command: "smart", label: "聪明钱发现", path: "/discovery", mode: "summary", detail: "发现漏斗和当前钱包池" },
    { command: "selftest", label: "聪明钱自测", path: "/selftest", mode: "cache", detail: "提供地址读取缓存判决；完整刷新在网页" },
    { command: "strategy", label: "策略中心", path: "/follow", mode: "summary", detail: "公开策略动态；参数、回测与研究在网页" },
    { command: "record", label: "信号战绩", path: "/record", mode: "summary", detail: "已公开发布信号的结果" },
    { command: "services", label: "周报", path: "/weekly", mode: "link", detail: "页面入口" },
    { command: "services", label: "事件复盘", path: "/recap", mode: "link", detail: "页面入口" },
    { command: "help", label: "说明与术语", path: "/glossary", mode: "link", detail: "页面入口" },
    { command: "help", label: "使用指南", path: "/docs", mode: "link", detail: "页面入口" },
    { command: "services", label: "API 与价格", path: "/developers", mode: "link", detail: "页面入口" },
    { command: "services", label: "API 与数据接入", path: "/api-docs", mode: "link", detail: "页面入口" },
    { command: "account", label: "账户、会员与监控", path: "/me", mode: "link", detail: "页面入口" },
] as const;
// 系统状态(/status)2026-12-17 起不在菜单里:它早已撤出导航和站点地图(运维页,不对外推),永续总表(T27)要这一行的位置。
// 功能说明书(/guide)2026-12-18 起同样不在菜单里:它也不在导航和站点地图里,使用指南(/docs)每一节都链到它;新盘雷达(T36)要这一行的位置。
// 聪明钱分歧(/disagreement)2026-12-18 起不在菜单回复里(inMenu: false),命令照旧注册、照旧回答:它是 /consensus 的一个视图,
// /consensus 那一行就在菜单里,Discord 的斜杠命令列表也列着它;持仓者发言(T37)要这两行的位置。
/**
 * The /services reply. Bot-answered services (摘要, 缓存摘要) take two lines each: the command, then the page.
 * Page entries are one line each, "label url", in a section of their own at the end: Discord cuts the reply at
 * 1,900 characters (lib/discordInteractions.ts), and two lines a page ran out of room at 31 entries.
 */
export function discordServicesMenu(): string {
    const url = discordPublicUrl();
    const answered = DISCORD_SERVICES.filter(s => s.mode !== "link" && !("inMenu" in s && s.inMenu === false));
    const pages = DISCORD_SERVICES.filter(s => s.mode === "link");
    return [
        "**WhaleWatch 服务菜单**",
        "摘要 = Bot 返回真实数据；缓存摘要 = 只覆盖已有缓存；页面入口 = 到网站操作。",
        ...answered.map(s => `/${s.command} · ${s.label}（${s.mode === "summary" ? "摘要" : "缓存摘要"}）\n${url}${s.path}`),
        "**页面入口**",
        ...pages.map(s => `${s.label} ${url}${s.path}`),
    ].join("\n");
}
