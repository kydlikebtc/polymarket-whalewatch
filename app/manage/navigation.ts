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
  { id: "followdisplay", label: "策略中心展示" },
  { id: "updown", label: "涨跌模拟" },
] as const;

export const PIPE_SUBS = [
  { id: "pipe-overview", label: "管线总览" },
  { id: "routing", label: "路由矩阵" },
  { id: "tg", label: "Telegram" },
  { id: "discord", label: "Discord" },
  { id: "keys", label: "API key / Webhook" },
  { id: "x", label: "𝕏 播报" },
  { id: "card", label: "市场深度卡" },
] as const;

export type TabId = (typeof TABS)[number]["id"];
export type LineSub = (typeof LINE_SUBS)[number]["id"];
export type PipeSub = (typeof PIPE_SUBS)[number]["id"];

// Status cards and overview tables navigate by section, including legacy IDs.
export const SECTION_TAB: Record<string, TabId> = {
  ...Object.fromEntries(LINE_SUBS.map(({ id }) => [id, "lines" as const])),
  ...Object.fromEntries(PIPE_SUBS.map(({ id }) => [id, "pipes" as const])),
  ...Object.fromEntries(TABS.map(({ id }) => [id, id])),
  bus: "lines",
  moves: "lines",
  rules: "pipes",
  "order-engine": "pipes",
};
