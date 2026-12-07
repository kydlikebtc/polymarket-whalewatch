import type {
  OrderEngineConfig,
  ORDER_ENGINE_LIMITS,
} from "../../lib/orders/config";
import type {
  GateOneReading,
  GateThreeReading,
} from "../../lib/orders/gapStats";
import type {
  LagReading,
  OrderEngineStatus,
  OrderPushStats,
  ShadowDay,
  ShadowGate,
} from "../../lib/orders/shadow";
import type { GateBReport } from "../../lib/orders/recordLayers";
import { count, money, pct } from "./orderCalibrationView";
import { c1Reading, c3Reading, verdictLabel } from "./orderGapView";

// 「管线」页签合单引擎卡片的纯展示逻辑（拆单聚合 S10；和渲染分开，才测得动）。读数照接口给；
// null 由调用方画成灰色的「—」，不当 0。S12 起卡片上有合单推送的开关（翻动前二次确认）和
// 近 24 小时的投递计数；S17 起多一个全小单推送的开关（翻动前二次确认，写明闸门 A 第 3 条）。

export interface OrderEnginePayload {
  config: OrderEngineConfig;
  defaults: OrderEngineConfig;
  limits: typeof ORDER_ENGINE_LIMITS;
  status: OrderEngineStatus;
  /** 闸门 A 第 1 条的读数（推送开关的确认框用）。 */
  gate1: GateOneReading;
  /** 闸门 A 第 3 条的读数（全小单推送开关的确认框用，S17）。 */
  gate3: GateThreeReading;
}

/** 合单推送此刻生效没有：引擎开着、push 是 on（和 lib/orders/config.ts 的 orderPushLive 同一个判断）。 */
const pushLive = (c: Pick<OrderEngineConfig, "enabled" | "push">): boolean =>
  c.enabled && c.push === "on";

/** 卡片标题：引擎关着、影子运行，还是合单推送开着。读数还没到时只写「合单引擎」。 */
export function engineTitle(s: OrderEngineStatus | null): string {
  if (s == null) return "合单引擎";
  if (!s.config.enabled) return "合单引擎 · 关着";
  return pushLive(s.config) ? "合单引擎 · 合单推送开着" : "合单引擎 · 影子运行";
}

/** 标题下那句说明，跟着引擎和推送的状态走。 */
export function engineHint(s: OrderEngineStatus | null): string {
  const head =
    "同一钱包、同一结果、同一方向的连续成交归并成一张合单，落库、产出事件。";
  const tail = "改动下一轮（4 秒内）生效。";
  if (s != null && !s.config.enabled) {
    return `${head}引擎关着：什么都不合，逐笔提醒照旧。${tail}`;
  }
  if (s != null && pushLive(s.config)) {
    return `${head}合单推送开着：Telegram 和 Discord 的大额提醒由合单发，先发后改，加码、撤退、反手发成回复；逐笔提醒只入库。${tail}`;
  }
  return `${head}影子运行：不发任何消息，逐笔提醒照旧。${tail}`;
}

/** 「合单推送」那一格：现在开没开、从什么时候开着。 */
export function pushStateText(s: OrderEngineStatus): string {
  if (s.config.push !== "on") return "关着：影子运行，逐笔推送照旧";
  if (!s.config.enabled) return "开着，但引擎关着，不生效";
  return s.pushSince == null ? "开着" : `开着，从 ${utcMinute(s.pushSince)} 起`;
}

/** 闸门 A 第 1 条没下结论的原因，接在判定后面；下了结论是空串。 */
function gateOneWhy(g: GateOneReading): string {
  if (g.c1.verdict !== "insufficient") return "";
  switch (g.reason) {
    case "ok":
      return "";
    case "empty":
      return "（还没有读数）";
    case "under-7-days":
      return `（还不满 ${g.days} 个记全了的整天，目前 ${g.fullDays} 个）`;
    case "too-many-gaps":
      return `（缺口超过 ${Math.round(g.maxMissing * 100)}%）`;
  }
}

/**
 * 翻动合单推送之前的确认框正文（window.confirm，纯文本）。打开时写明闸门 A 第 1、2 条当前的读数
 * 和判定；两条没有都过也照样能开，只把这一点写明。
 */
export function pushConfirmText(
  p: Pick<OrderEnginePayload, "status" | "gate1">,
  to: "on" | "off",
): string {
  const s = p.status;
  if (to === "off") {
    return [
      "关掉合单推送？",
      "",
      "下一轮（4 秒内）起 Telegram 和 Discord 回到逐笔推送，冷却照常从账本算；跟进中的合单链全部结束，不再发加码、撤退、反手。合单引擎接着影子运行。",
    ].join("\n");
  }
  const g1 = p.gate1;
  const lines = [
    "打开合单推送？",
    "",
    "下一轮（4 秒内）起 Telegram 和 Discord 的大额提醒改由合单推送发：同一张合单先发一条、之后原地编辑，加码、撤退、反手发成回复。逐笔提醒照常写进账本，不再推送；现在的影子链全部结束。",
    "",
    "闸门 A 当前的读数：",
    `第 1 条（合并间隔）：${c1Reading(g1.c1, g1.fills)}。判定：${verdictLabel(g1.c1.verdict)}${gateOneWhy(g1)}`,
    `第 2 条（影子期通知覆盖率不低于 ${Math.round(s.rules.coverageMin * 100)}%）：${gateReading(s.gate)}，${gateBasis(s.gate, s.rules.gateDays)}。判定：${verdictLabel(s.gate.verdict)}`,
  ];
  if (g1.c1.verdict !== "pass" || s.gate.verdict !== "pass") {
    lines.push("", "这两条没有都过：现在打开，就是在闸门 A 有结论之前开推送。");
  }
  if (!s.config.enabled) {
    lines.push("", "合单引擎现在关着：推送要等引擎打开才生效。");
  }
  return lines.join("\n");
}

/** 「全小单推送」那一格：现在开没开，开着的时候生不生效。 */
export function smallOnlyStateText(s: OrderEngineStatus): string {
  if (!s.config.smallOnlyPush) {
    return "关着：全小单合单只落库，首发压着，进来锚点成交才开口";
  }
  if (!s.config.enabled) return "开着，但引擎关着，不生效";
  if (s.config.push !== "on") return "开着，但合单推送关着，不生效";
  return "开着：全小单合单按合单推送发出，标题行用 🧩";
}

/** 「同事件合并」那一格（S30）：现在开没开，开着的时候生不生效。 */
export function eventMergeStateText(s: OrderEngineStatus): string {
  if (!s.config.eventMerge) {
    return "关着：同一事件相邻盘口的首发各发一条";
  }
  if (!s.config.enabled) return "开着，但引擎关着，不生效";
  if (s.config.push !== "on") return "开着，但合单推送关着，不生效";
  return "开着：同一钱包 10 秒内在同一事件买入的几张首发合成一条";
}

/** 「建仓层并进拆单累计」那一格（S27 留下的那一半）：现在开没开，开着的时候生不生效。 */
export function buildAccumStateText(s: OrderEngineStatus): string {
  if (!s.config.buildAccum) {
    return "关着：拆单累计只看近 6 小时窗口里的拆单，建仓层只在钱包页和对照卡片上";
  }
  if (!s.config.enabled) return "开着，但引擎关着，不生效";
  return "开着：拆单累计每一轮也看跨小时、跨天的建仓，过档就记一条、推一条（标「跨天建仓」）";
}

/**
 * 翻动建仓层并进拆单累计之前的确认框正文（window.confirm，纯文本）。conclusion 是拆单累计评估
 * 卡片的结论原文（翻之前现读一次），读不到是 null。
 */
export function buildAccumConfirmText(
  to: boolean,
  conclusion: string | null,
): string {
  if (!to) {
    return [
      "关掉建仓层并进拆单累计？",
      "",
      "下一轮（5 分钟内）起，拆单累计回到只看近 6 小时窗口里的拆单。已经记下的跨天建仓留在推送记录里，评估卡片照常单写一句。",
    ].join("\n");
  }
  return [
    "打开建仓层并进拆单累计？",
    "",
    "下一轮（5 分钟内）起，拆单累计每一轮再看一遍刚有买入的跨小时、跨天建仓：至少 2 张买入合单、首笔到末笔长过 6 小时、里面没有单笔 ≥ $10,000 的成交、还在加，留存成本过了拆单累计的档，就按拆单累计记一条，推给开了「拆单累计」的 Telegram 目标和订了它的个人规则，标「跨天建仓」。同一钱包、市场、结果 24 小时内只在升档时再推，和窗口里的那一种共用。",
    "",
    "它们不算进拆单累计评估（评估卡片底下单写一句），不进战绩和任何已发布的数字。要合单引擎开着才生效。",
    "",
    `拆单累计评估的结论：${conclusion ?? "这次没读到（看「合单 · 推送效果」的拆单累计评估卡片）。"}`,
    ...(conclusion != null && !conclusion.startsWith("有超额")
      ? ["", "评估还没有说「有超额」，开发文档建议先别开。"]
      : []),
  ].join("\n");
}

/** 翻动同事件合并之前的确认框正文（window.confirm，纯文本，S30）。 */
export function eventMergeConfirmText(to: boolean): string {
  if (!to) {
    return [
      "关掉同事件合并？",
      "",
      "下一轮（4 秒内）起，同一事件相邻盘口的首发各发一条。已经合在一起的消息照常原地编辑，之后的加码、撤退照常回复在它下面。",
    ].join("\n");
  }
  return [
    "打开同事件合并？",
    "",
    "下一轮（4 秒内）起，同一钱包在同一事件（不是多结果互斥的事件）里 10 秒内买入的首发，第二张起不单独发，改成编辑第一张的消息，多一行盘口；一个事件最多合 3 张。合并的消息标题写钱包和事件，每个盘口一行，合计只写金额。之后的加码、撤退照常回复在合并的那条下面。",
    "",
    "只管 Telegram 的合单推送：Discord、延迟出口、X 和个人通知照常按单张发。",
  ].join("\n");
}

/** 「主口径」那一格（闸门 B 之后，lib/orders/mainBasis.ts）：现在用哪种口径。 */
export function mainBasisStateText(s: OrderEngineStatus): string {
  return s.config.mainBasis === "order"
    ? "合单：推送里的钱包战绩行按合单算，三层表里合单那一行标「主口径」"
    : "逐笔：推送里的钱包战绩行按逐笔算（和现在一样）";
}

/** 闸门 B 三条读数，接在主口径确认框里；读不到时写明读不到。 */
export function gateBConfirmLines(b: GateBReport | null): string[] {
  if (b == null)
    return [
      "闸门 B：这次没读到（看「阈值重推 → 合单 · 闸门」的闸门 B 卡片）。",
    ];
  if (b.since == null) {
    return ["闸门 B：还没有开始并排（合单战绩的起点没记下）。"];
  }
  const ok = (v: boolean) => (v ? "过" : "不过");
  return [
    `闸门 B：${b.allOk ? "三条都过" : "没有全过"}`,
    `- 并排天数 ${b.days ?? 0}/${b.rules.minDays} 天：${ok(b.daysOk)}`,
    `- 已结算市场 ${b.markets}/${b.rules.minMarkets} 个：${ok(b.marketsOk)}`,
    `- 前 ${b.rules.topWallets} 个钱包的差异，解释不了 ${b.unexplained.length} 个：${ok(b.walletsOk)}`,
  ];
}

/** 翻动主口径之前的确认框正文（window.confirm，纯文本）。 */
export function mainBasisConfirmText(
  to: "fill" | "order",
  b: GateBReport | null,
): string {
  if (to === "fill") {
    return [
      "主口径切回逐笔？",
      "",
      "下一条推送起，钱包战绩行回到逐笔（一笔提醒一个样本），三层表里「推送里用的就是这个数」回到逐笔那一行。页面上的三层读数照常并排，不受影响。",
    ].join("\n");
  }
  return [
    "主口径切到合单？",
    "",
    "下一条推送起，Telegram、Discord 推送里的「📐 该钱包 30d 信号」行改成按合单算（一张合单一个样本），标签写「该钱包按合单」；钱包页和 /record 的三层表里合单那一行标「主口径」（页面缓存 60 秒）。逐笔、市场两层照常并排，随时能切回。",
    "",
    "对外接口（/api/record 等）的命中率、共识推送的类型战绩不变。",
    "",
    ...gateBConfirmLines(b),
    ...(b?.allOk ? [] : ["", "闸门 B 没有全过，开发文档建议先别切。"]),
  ].join("\n");
}

/** 闸门 A 第 3 条没下结论的原因，接在判定后面；下了结论是空串。 */
function gateThreeWhy(g: GateThreeReading): string {
  if (g.c3.verdict !== "insufficient") return "";
  switch (g.reason) {
    case "ok":
      return "";
    case "empty":
      return "（还没有读数）";
    case "under-7-days":
      return `（还不满 ${g.days} 个记全了的整天，目前 ${g.fullDays} 个）`;
    case "too-many-gaps":
      return `（缺口超过 ${Math.round(g.maxMissing * 100)}%）`;
  }
}

/**
 * 翻动全小单推送之前的确认框正文（window.confirm，纯文本，S17）。打开时写明闸门 A 第 3 条当前的
 * 读数和判定；没过也照样能开，只把这一点写明。合单推送或者引擎关着时，写明要等它们打开才生效。
 */
export function smallOnlyConfirmText(
  p: Pick<OrderEnginePayload, "status" | "gate3">,
  to: boolean,
): string {
  const s = p.status;
  if (!to) {
    return [
      "关掉全小单推送？",
      "",
      "下一轮（4 秒内）起新触发的全小单合单只落库，首发压着，链上进来锚点成交时才开口。已经发出去的全小单合单照常原地编辑和跟进；战绩照常记。",
    ].join("\n");
  }
  const g = p.gate3;
  const basis = g.c1Pass
    ? "间隔取第 1 条的结果"
    : `第 1 条没有结论，间隔按默认的 ${g.defaultGapSec} 秒`;
  const lines = [
    "打开全小单推送？",
    "",
    "下一轮（4 秒内）起，没有一笔单独过门槛、合计过了门槛的全小单合单也按合单推送发出：标题行是 🧩，状态行末尾写明每笔都低于门槛；中途进来一笔过门槛的成交，原地改回 💰 或 🐳。已经压着的全小单链照旧压着。全小单合单的战绩单独记，不进逐笔和合单两种口径的战绩。",
    "",
    `闸门 A 第 3 条（全小单合单不超过含过门槛单笔合单的 ${Math.round(g.smallOnlyMax * 100)}%）：${c3Reading(g.c3)}，${basis}。判定：${verdictLabel(g.c3.verdict)}${gateThreeWhy(g)}`,
  ];
  if (g.c3.verdict !== "pass") {
    lines.push(
      "",
      "这一条没有过：现在打开，就是在闸门 A 第 3 条通过之前开全小单推送。",
    );
  }
  if (!s.config.enabled) {
    lines.push("", "合单引擎现在关着：全小单推送要等引擎打开才生效。");
  } else if (s.config.push !== "on") {
    lines.push("", "合单推送现在关着：全小单推送要等合单推送打开才生效。");
  }
  return lines.join("\n");
}

/** 近 24 小时投递计数的三行：Telegram 首发、Telegram 回复、编辑和 Discord。 */
export function pushStatsLines(p: OrderPushStats): [string, string, string] {
  const o = p.opens;
  const r = p.replies;
  const held = o.held > 0 ? ` · 全小单压着 ${count(o.held)}` : "";
  const d = p.discord;
  return [
    `Telegram 首发：发出 ${count(o.sent)} · 进折叠 ${count(o.folded)} · 失败 ${count(o.failed)} · 在等 ${count(o.waiting)}${held}`,
    `Telegram 回复：发出 ${count(r.sent)} · 被盖过 ${count(r.superseded)} · 失败 ${count(r.failed)} · 在等 ${count(r.waiting)}`,
    d == null
      ? `改过 ${count(p.edited)} 条消息 · Discord 没开`
      : `改过 ${count(p.edited)} 条消息 · Discord 发出 ${count(d.sent)} · 不发 ${count(d.cancelled)} · 失败 ${count(d.failed)} · 在排队 ${count(d.waiting)}`,
  ];
}

/** 近 24 小时失败的条数（Telegram 首发、回复，Discord）。 */
export const pushFailures = (p: OrderPushStats): number =>
  p.opens.failed + p.replies.failed + (p.discord?.failed ?? 0);

/** 近 24 小时一条都没投递过（推送没开过）：判定那一格画「—」。 */
export const pushIdle = (p: OrderPushStats): boolean =>
  p.opens.sent +
    p.opens.folded +
    p.opens.failed +
    p.opens.waiting +
    p.opens.held +
    p.replies.sent +
    p.replies.superseded +
    p.replies.failed +
    p.replies.waiting +
    p.edited ===
    0 &&
  (p.discord == null ||
    p.discord.sent +
      p.discord.cancelled +
      p.discord.failed +
      p.discord.waiting ===
      0);

/** 表单：数字框里是用户敲的原文，保存时才校验。 */
export interface EngineForm {
  enabled: boolean;
  gapSec: string;
  maxSpanSec: string;
  floorUsd: string;
}

export const formFromConfig = (c: OrderEngineConfig): EngineForm => ({
  enabled: c.enabled,
  gapSec: String(c.gapSec),
  maxSpanSec: String(c.maxSpanSec),
  floorUsd: String(c.floorUsd),
});

export type EngineFormResult =
  | {
      ok: true;
      body: Pick<
        OrderEngineConfig,
        "enabled" | "gapSec" | "maxSpanSec" | "floorUsd"
      >;
    }
  | { ok: false; error: string };

/** 保存前校验：都是整数、在范围里，最长时长不短于间隔。错了给一句能照着改的话。 */
export function parseEngineForm(
  form: EngineForm,
  limits: typeof ORDER_ENGINE_LIMITS,
): EngineFormResult {
  const field = (
    raw: string,
    [lo, hi]: readonly [number, number],
    label: string,
    unit: string,
  ): number | string => {
    const t = raw.trim().replace(/,/g, "");
    const n = Number(t);
    if (t === "" || !Number.isInteger(n) || n < lo || n > hi) {
      return `${label}要填 ${count(lo)} 到 ${count(hi)} 之间的整数（${unit}）`;
    }
    return n;
  };
  const gapSec = field(form.gapSec, limits.gapSec, "间隔", "秒");
  if (typeof gapSec === "string") return { ok: false, error: gapSec };
  const maxSpanSec = field(
    form.maxSpanSec,
    limits.maxSpanSec,
    "最长时长",
    "秒",
  );
  if (typeof maxSpanSec === "string") return { ok: false, error: maxSpanSec };
  const floorUsd = field(form.floorUsd, limits.floorUsd, "抓取下限", "美元");
  if (typeof floorUsd === "string") return { ok: false, error: floorUsd };
  if (maxSpanSec < gapSec) {
    return { ok: false, error: "最长时长不能短于间隔" };
  }
  return {
    ok: true,
    body: { enabled: form.enabled, gapSec, maxSpanSec, floorUsd },
  };
}

/** unix 秒 →「2026-12-03 06:20 UTC」。 */
export function utcMinute(sec: number): string {
  return `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** 「2026-12-05」→「12-05」。 */
export const md = (day: string): string => day.slice(5);

/** 多久以前：秒、分钟、小时。 */
export function agoText(sec: number | null, nowSec: number): string {
  if (sec == null) return "从没跑过";
  const d = Math.max(0, nowSec - sec);
  if (d < 60) return `${d} 秒前`;
  if (d < 3_600) return `${Math.floor(d / 60)} 分钟前`;
  return `${(d / 3_600).toFixed(1)} 小时前`;
}

/**
 * 「引擎上一轮」那一格。引擎关着时提醒循环照样每轮打 `orders` 心跳（这一步跑完了），引擎本身
 * 什么都不读不写：时刻后面注一句，免得把心跳当成引擎还在合单。
 */
export function lastRoundText(s: OrderEngineStatus): string {
  const ago = agoText(s.lastBeat, s.nowSec);
  return s.config.enabled || s.lastBeat == null
    ? ago
    : `${ago}（引擎关着：只打心跳，不读不写）`;
}

/**
 * 卡片标题下那句话：引擎在不在跑、影子期（或者合单推送这一段）从哪天起、今天合了几张。合单推送
 * 开着时不再写「影子运行」：Telegram 和 Discord 的大额提醒这时由合单推送发。
 */
export function engineHeadline(s: OrderEngineStatus): string {
  const today = s.days[s.days.length - 1];
  if (!s.config.enabled) {
    return "合单引擎关着：抓取下限和逐笔提醒都和引擎上线前一样，合单的几张表不再写入。";
  }
  const since =
    s.since == null
      ? "还没跑过第一轮"
      : s.config.push === "on"
        ? s.pushSince == null
          ? "合单推送开着"
          : `合单推送开着，从 ${utcMinute(s.pushSince)} 起`
        : `影子运行，从 ${utcMinute(s.since)} 起`;
  const small =
    today.smallOnly > 0 ? `（其中全小单 ${count(today.smallOnly)} 张）` : "";
  return `${since}。今天（UTC）合了 ${count(today.orders)} 张${small}，新开 ${count(today.opens)} 条链；${count(s.live.activeChains)} 条链在跟进，${count(s.live.openOrders)} 张还没收单。`;
}

/** 延迟三个数：中位、九成、最长；没有成交是 null。 */
export function lagText(l: LagReading): string | null {
  if (l.n === 0 || l.p50 == null || l.p90 == null || l.max == null) {
    return null;
  }
  return `中位 ${l.p50} 秒 · 九成 ${l.p90} 秒 · 最长 ${count(l.max)} 秒`;
}

/** 超过宽限的占比；没有成交是 null。 */
export function lagOverText(l: LagReading): string | null {
  if (l.n === 0 || l.overShare == null) return null;
  return `超过 ${l.warnSec} 秒 ${pct(l.overShare)}（${count(l.over)} / ${count(l.n)} 笔）`;
}

/**
 * 覆盖率往下取到 0.1%：闸门是「不低于 90%」，四舍五入会把 89.97% 写成 90.0% 却判没过。
 * 往下取之后，写出来的数不低于 90.0% 就一定过了。
 */
export const coveragePct = (v: number | null): string | null =>
  v == null || !Number.isFinite(v)
    ? null
    : `${(Math.floor(v * 1000 + 1e-9) / 10).toFixed(1)}%`;

/** 超过宽限的成交多到该加宽限了：占比过一成。 */
export const lagIsSlow = (l: LagReading): boolean =>
  l.overShare != null && l.overShare > 0.1;

/** 每天一行的「覆盖率」格：不在影子期里写 null（画成「—」）。 */
export function dayCoverageLines(d: ShadowDay): [string, string] | null {
  if (!d.inPeriod || d.coverage == null) return null;
  return [
    coveragePct(d.coverage) ?? "—",
    `${money(d.coveredUsd)} / ${money(d.ledgerUsd)}`,
  ];
}

/**
 * 每天一行的日期格：今天写「今天」；整天在影子期里的只写日期；影子期从当天中间开始的写「不是整天」；
 * 整天都在影子期之外的（影子期开始之前、引擎关着）写「影子期外」。
 */
export function dayLabel(d: ShadowDay, today: string): string {
  if (d.day === today) return `${md(d.day)}（今天）`;
  if (d.full) return md(d.day);
  return d.inPeriod ? `${md(d.day)}（不是整天）` : `${md(d.day)}（影子期外）`;
}

/** 闸门 A 第 2 条的读数：覆盖率和分子分母。 */
export function gateReading(g: ShadowGate): string {
  if (g.window === "empty") return "合单引擎没在跑，没有影子期读数";
  if (g.ledgerUsd === 0) return "影子期里还没有大额提醒，算不出覆盖率";
  return `${coveragePct(g.coverage) ?? "—"}（通知写到 ${money(g.coveredUsd)} / 账本 ${money(g.ledgerUsd)}）`;
}

/** 闸门 A 第 2 条读的是哪几天。 */
export function gateBasis(g: ShadowGate, days: number): string {
  if (g.window === "empty") return `满 ${days} 个整天才下结论`;
  const span =
    g.days.length === 0
      ? ""
      : g.days.length === 1
        ? `${md(g.days[0])}`
        : `${md(g.days[0])} 到 ${md(g.days[g.days.length - 1])}`;
  if (g.window === "full") return `读 ${span}（UTC）${days} 个整天`;
  return `影子期还不满 ${days} 个整天（目前 ${g.fullDays} 个），先读 ${span}（UTC）`;
}
