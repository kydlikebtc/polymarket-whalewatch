// Shared by the sidebar, breadcrumbs and saved navigation state.
export const TABS = [
  {
    id: "overview",
    label: "运营总览",
    group: "工作台",
    description: "查看运行状态、信号产出与投递情况。",
  },
  {
    id: "lines",
    label: "对外产出",
    group: "业务管理",
    description: "管理原始事件、策略信号与公开页面的展示。",
  },
  {
    id: "pipes",
    label: "下游管线",
    group: "业务管理",
    description: "管理推送渠道、接入权限与信号路由。",
  },
  {
    id: "users",
    label: "订阅者",
    group: "业务管理",
    description: "管理订阅者、会员档位与访问权益。",
  },
  {
    id: "billing",
    label: "会员账单",
    group: "业务管理",
    description: "管理会员商品、订单与兑换码。",
  },
  {
    id: "wf",
    label: "阈值重推",
    group: "系统维护",
    description:
      "检查策略参数，运行回测与阈值评估，看持仓榜能不能当信号，核对结算口径和 markout 价格源，校准合单规则。",
  },
  {
    id: "health",
    label: "健康度",
    group: "系统维护",
    description: "检查采集引擎、投递状态、存证记录与数据库占用。",
  },
] as const;

export const LINE_SUBS = [
  { id: "line-overview", label: "产出总览" },
  { id: "events", label: "原始事件信号" },
  { id: "signals", label: "策略信号" },
  { id: "views", label: "视图（非信号）" },
  { id: "stories", label: "鲸鱼故事" },
  { id: "visits", label: "页面访问" },
  { id: "followdisplay", label: "策略中心展示" },
  { id: "updown", label: "涨跌模拟" },
] as const;

export const PIPE_SUBS = [
  { id: "pipe-overview", label: "管线总览" },
  { id: "routing", label: "路由矩阵" },
  { id: "tg", label: "Telegram" },
  { id: "order-engine", label: "合单引擎" },
  { id: "discord", label: "Discord" },
  { id: "keys", label: "API key / Webhook" },
  { id: "x", label: "𝕏 播报" },
  { id: "card", label: "市场深度卡" },
] as const;

// 「阈值重推」「健康度」原来是一长页一路往下排（阈值重推满屏十几张卡片），2026-12-06 拆成子页签，
// 每次只挂一个子模块。合单校准按用途分三组：开开关前看的闸门、推送效果、研究读数。2026-12-17 起
// 第一个子页是「开关总表」（Y2）：默认关的开关和待定的决定一页看全，默认打开它。
export const WF_SUBS = [
  { id: "switches", label: "开关总表" },
  { id: "wf-backtest", label: "阈值回测" },
  { id: "holdings-check", label: "持仓信号验证" },
  { id: "settlement-check", label: "结算口径核对" },
  { id: "markout-check", label: "markout 价格核对" },
  { id: "signal-health", label: "信号健康度" },
  { id: "order-gates", label: "合单 · 闸门" },
  { id: "order-effect", label: "合单 · 推送效果" },
  { id: "order-research", label: "合单 · 研究读数" },
] as const;

export const HEALTH_SUBS = [
  { id: "health-engine", label: "引擎与投递" },
  { id: "series", label: "行情序列" },
  { id: "storage", label: "存储台账" },
] as const;

export type TabId = (typeof TABS)[number]["id"];
export type LineSub = (typeof LINE_SUBS)[number]["id"];
export type PipeSub = (typeof PIPE_SUBS)[number]["id"];
export type WfSub = (typeof WF_SUBS)[number]["id"];
export type HealthSub = (typeof HEALTH_SUBS)[number]["id"];

/** 有子页签的大 tab 和它的子页签；没有子页签的 tab 不在这里。 */
export const SUBS = {
  lines: LINE_SUBS,
  pipes: PIPE_SUBS,
  wf: WF_SUBS,
  health: HEALTH_SUBS,
} as const;

export type SubTab = keyof typeof SUBS;

/** 每个有子页签的 tab 默认打开哪一个。 */
export const DEFAULT_SUBS: { [K in SubTab]: (typeof SUBS)[K][number]["id"] } = {
  lines: "line-overview",
  pipes: "pipe-overview",
  wf: "switches",
  health: "health-engine",
};

export const hasSubs = (id: TabId): id is SubTab => id in SUBS;

// Status cards and overview tables navigate by section, including legacy IDs.
export const SECTION_TAB: Record<string, TabId> = {
  ...Object.fromEntries(LINE_SUBS.map(({ id }) => [id, "lines" as const])),
  ...Object.fromEntries(PIPE_SUBS.map(({ id }) => [id, "pipes" as const])),
  ...Object.fromEntries(WF_SUBS.map(({ id }) => [id, "wf" as const])),
  ...Object.fromEntries(HEALTH_SUBS.map(({ id }) => [id, "health" as const])),
  ...Object.fromEntries(TABS.map(({ id }) => [id, id])),
  bus: "lines",
  moves: "lines",
  rules: "pipes",
};
