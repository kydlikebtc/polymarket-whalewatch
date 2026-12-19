import { discordPublicUrl } from "./discordConfig";
/** The command catalog describes actual capabilities; page-only tools are never presented as computed results. */
export const DISCORD_SERVICES = [
    { command: "services", label: "总览", path: "/", group: "总览", mode: "link", detail: "页面入口" },
    { command: "scan", label: "大单流", path: "/trades", group: "鲸鱼", mode: "summary", detail: "最近告警台账摘要；全市场筛选在网页" },
    { command: "scan", label: "实时告警", path: "/alerts", group: "信号与战绩", mode: "summary", detail: "大额成交与聪明钱告警记录" },
    { command: "services", label: "机会榜", path: "/opportunities", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "全市场总表", path: "/markets", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "事件总表", path: "/events", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "品类看板", path: "/category", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "热力图", path: "/heatmap", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "结算与开赛日历", path: "/calendar", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "尾盘年化与加总偏离", path: "/yield", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "未平仓量", path: "/oi", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "资金流向", path: "/flow", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "结算清零", path: "/wipeouts", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "每日指数", path: "/indices", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "永续总表", path: "/perps", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "资金费率看板", path: "/perps/funding", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "永续大户仓位", path: "/perps/whales", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "永续大户开平仓流", path: "/perps/flow", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "永续排行榜", path: "/perps/leaderboard", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "永续爆仓", path: "/perps/liquidations", group: "资金", mode: "link", detail: "页面入口" },
    { command: "services", label: "跨平台价差", path: "/compare", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "新盘雷达", path: "/new", group: "市场", mode: "link", detail: "页面入口" },
    { command: "services", label: "流动性奖励", path: "/rewards", group: "市场", mode: "link", detail: "页面入口" },
    { command: "market", label: "市场卡", path: "/market", group: "市场", mode: "summary", detail: "共享市场窗口、缓存和健康预算" },
    { command: "accumulation", label: "拆单累计", path: "/accumulation", group: "鲸鱼", mode: "cache", detail: "部分已缓存市场摘要；全市场扫描在网页" },
    { command: "pulse", label: "市场脉搏", path: "/pulse", group: "市场", mode: "summary", detail: "最近完整 UTC 日汇总" },
    { command: "services", label: "组合单雷达", path: "/combos", group: "鲸鱼", mode: "link", detail: "页面入口" },
    { command: "services", label: "鲸鱼排行", path: "/whales", group: "鲸鱼", mode: "link", detail: "页面入口" },
    { command: "research", label: "市场校准与研究", path: "/calibration", group: "信号与战绩", mode: "summary", detail: "渠道战绩摘要；交互校准在网页" },
    { command: "consensus", label: "聪明钱共识", path: "/consensus", group: "鲸鱼", mode: "summary", detail: "已落库共识摘要" },
    { command: "disagreement", label: "聪明钱分歧", path: "/consensus?view=disagreement", group: "鲸鱼", mode: "cache", detail: "部分已缓存市场摘要" },
    { command: "services", label: "聪明钱持仓", path: "/holdings", group: "鲸鱼", mode: "link", detail: "页面入口" },
    { command: "services", label: "持仓者发言", path: "/voices", group: "鲸鱼", mode: "link", detail: "页面入口" },
    { command: "smart", label: "聪明钱发现", path: "/discovery", group: "鲸鱼", mode: "summary", detail: "发现漏斗和当前钱包池" },
    { command: "selftest", label: "聪明钱自测", path: "/selftest", group: "鲸鱼", mode: "cache", detail: "提供地址读取缓存判决；完整刷新在网页" },
    { command: "strategy", label: "策略中心", path: "/follow", group: "信号与战绩", mode: "summary", detail: "公开策略动态；参数、回测与研究在网页" },
    { command: "record", label: "信号战绩", path: "/record", group: "信号与战绩", mode: "summary", detail: "已公开发布信号的结果" },
    { command: "services", label: "周报", path: "/weekly", group: "信号与战绩", mode: "link", detail: "页面入口" },
    { command: "services", label: "事件复盘", path: "/recap", group: "信号与战绩", mode: "link", detail: "页面入口" },
    { command: "help", label: "说明与术语", path: "/glossary", group: "帮助", mode: "link", detail: "页面入口" },
    { command: "help", label: "使用指南", path: "/docs", group: "帮助", mode: "link", detail: "页面入口" },
    { command: "help", label: "功能说明书", path: "/guide", group: "帮助", mode: "link", detail: "页面入口" },
    { command: "services", label: "API 与价格", path: "/developers", group: "帮助", mode: "link", detail: "页面入口" },
    { command: "services", label: "API 与数据接入", path: "/api-docs", group: "帮助", mode: "link", detail: "页面入口" },
    { command: "account", label: "账户、会员与监控", path: "/me", group: "账户", mode: "link", detail: "页面入口" },
] as const;
// 系统状态(/status)2026-12-17 起不在菜单里:它早已撤出导航和站点地图(运维页,不对外推)。
// 2026-12-18 起页面入口挪进回复下面的卡片(embed),按网站导航分组;之前为了挤进 1,900 字拿掉的功能说明书(/guide)
// 和聪明钱分歧(/disagreement)放回来了,永续的四个子页也各占一行。

/** 页面入口卡片里分组的顺序(和网站导航一致,账户在最后)。 */
export const DISCORD_SERVICE_GROUPS = ["总览", "市场", "资金", "鲸鱼", "信号与战绩", "帮助", "账户"] as const;

/** Discord 消息卡片(embed)里用到的字段。 */
export interface DiscordEmbed {
    title?: string;
    description?: string;
    fields?: { name: string; value: string; inline?: boolean }[];
}

/** Discord 的上限:正文 2,000 字(本站回复截在 1,900),卡片的一个字段值 1,024 字,一条消息里所有卡片合计 6,000 字。 */
export const DISCORD_FIELD_MAX = 1024;
export const DISCORD_EMBEDS_TOTAL_MAX = 6000;

/** 一张卡片计入 6,000 字上限的长度(标题、描述、字段名和字段值)。 */
export function embedLength(e: DiscordEmbed): number {
    return (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);
}

/**
 * The /services reply. Bot-answered services stay in the text: the command, then the page (two lines each).
 * Page entries go in one embed below the text, one field per site-navigation group, each page a masked link:
 * the text is cut at 1,900 characters (lib/discordInteractions.ts) and had no room left for new pages, while an
 * embed holds 1,024 characters a field and 6,000 in all.
 */
export function discordServicesMenu(): { content: string; embeds: DiscordEmbed[] } {
    const url = discordPublicUrl();
    const answered = DISCORD_SERVICES.filter(s => s.mode !== "link");
    const pages = DISCORD_SERVICES.filter(s => s.mode === "link");
    const content = [
        "**WhaleWatch 服务菜单**",
        "摘要 = Bot 返回真实数据；缓存摘要 = 只覆盖已有缓存；页面入口 = 到网站操作。",
        ...answered.map(s => `/${s.command} · ${s.label}（${s.mode === "summary" ? "摘要" : "缓存摘要"}）\n${url}${s.path}`),
        "页面入口按网站导航分组，在下面的卡片里。",
    ].join("\n");
    const fields = DISCORD_SERVICE_GROUPS.map(g => ({
        name: g,
        value: pages.filter(s => s.group === g).map(s => `[${s.label}](${url}${s.path})`).join(" · "),
    })).filter(f => f.value !== "");
    return { content, embeds: [{ title: "页面入口", fields }] };
}
