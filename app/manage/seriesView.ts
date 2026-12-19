import type {
  SeriesStatus,
  SweepRecord,
  SweepWindow,
} from "../../lib/seriesStatus";

// /manage「健康度」页行情快照卡的文案和格式(Coinglass 方向第一期,纯函数,有测试)。
// 组件只负责摆。

const trimZero = (s: string): string => s.replace(/\.0+$/, "");

/** 美元大数:「$323.5M」「$1.2B」「$84K」「$512」;没有读数是「—」。 */
export function usdCompact(v: number | null | undefined): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return `$${trimZero((v / 1e9).toFixed(2))}B`;
  if (a >= 1e6) return `$${trimZero((v / 1e6).toFixed(1))}M`;
  if (a >= 1e3) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}

/**
 * 完整率:99% 以上留两位小数(99% 和 99.9% 差的是好几轮),以下留一位;没有是「—」。
 * 往下取,不把 98.96% 写成 99.0%:关卡的线是「不少于 99%」。
 */
export function ratioText(r: number | null | undefined): string {
  if (r == null) return "—";
  if (r >= 1) return "100%";
  const pct = r * 100;
  const digits = pct >= 99 ? 2 : 1;
  const k = 10 ** digits;
  return `${(Math.floor(pct * k + 1e-9) / k).toFixed(digits)}%`;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** unix 秒 → 「11-10 03:05」(UTC)。 */
export function utcStamp(sec: number): string {
  const d = new Date(sec * 1000);
  return (
    `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  );
}

/** 毫秒 → 「4.3 秒」「850 毫秒」。 */
export function durationText(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms < 1000 ? `${ms} 毫秒` : `${trimZero((ms / 1000).toFixed(1))} 秒`;
}

/** 多久以前:「刚刚」「7 分钟前」「3.5 小时前」「2 天前」。 */
export function agoText(sec: number): string {
  if (sec < 90) return "刚刚";
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟前`;
  if (sec < 48 * 3600) return `${trimZero((sec / 3600).toFixed(1))} 小时前`;
  return `${Math.round(sec / 86_400)} 天前`;
}

const count = (n: number): string => n.toLocaleString("en-US");

/** 最近一轮的一句话:读了几个市场、几页、花了多久。 */
export function sweepLine(s: SweepRecord): string {
  return `${count(s.listed)} 个市场 · ${s.pages} 页 · ${durationText(s.ms)}`;
}

/** 一段时间的轮次:「287 / 288 轮完整」,后面带上没读完的和没跑的。 */
export function windowLine(w: SweepWindow): string {
  if (w.expected === 0) return "还没有过完的一轮";
  const extra = [
    w.partial > 0 ? `${count(w.partial)} 轮没读完` : "",
    w.missed > 0 ? `${count(w.missed)} 轮没跑` : "",
  ].filter(Boolean);
  return (
    `${count(w.complete)} / ${count(w.expected)} 轮完整` +
    (extra.length > 0 ? `（${extra.join("，")}）` : "")
  );
}

/** 窗口的名字:24 → 「近 24 小时」,72 → 「近 3 天」。 */
export const windowName = (hours: number): string =>
  hours > 24 && hours % 24 === 0 ? `近 ${hours / 24} 天` : `近 ${hours} 小时`;

export interface GateView {
  /** ok 过了;wait 比例够、天数还不够;warn 比例不够;idle 还没跑过。 */
  tone: "ok" | "wait" | "warn" | "idle";
  label: string;
  text: string;
}

/** 第一道关卡:连续记录满 needDays 天,完整的轮次不少于 99%。 */
export function gateView(
  g: Pick<SeriesStatus["gateA"], "days" | "ratio" | "verdict">,
  needDays: number,
): GateView {
  const days = trimZero(g.days.toFixed(1));
  if (g.verdict === "none") {
    return { tone: "idle", label: "还没开始", text: "还没有过完的一轮。" };
  }
  if (g.verdict === "ok") {
    return {
      tone: "ok",
      label: "已达标",
      text: `已连续记录 ${days} 天，近 ${needDays} 天完整率 ${ratioText(g.ratio)}。`,
    };
  }
  if (g.verdict === "short") {
    const left = trimZero(Math.max(0, needDays - g.days).toFixed(1));
    return {
      tone: "wait",
      label: "还在攒",
      text: `已记录 ${days} 天，完整率 ${ratioText(g.ratio)}，还差 ${left} 天。`,
    };
  }
  return {
    tone: "warn",
    label: "完整率不够",
    text: `已记录 ${days} 天，完整率 ${ratioText(g.ratio)}，低于 99%。看一下不完整的轮次报的是什么错。`,
  };
}

/**
 * 逐小时未平仓量的一句话:这一小时读了多少、上一小时读了多少、最近一次读数在多久以前。
 * 读的是成交前 500 名里存历史的市场,每 5 分钟一批 60 个(lib/seriesOi.ts 的常量,
 * 测试里对着)。
 */
export function oiLine(o: SeriesStatus["oi"], nowSec: number): string {
  const how =
    "读的是成交前 500 名里存历史的市场，每 5 分钟一批 60 个，从排名靠前的读起。";
  if (o.top === 0) {
    return `逐小时未平仓量：总表里现在没有该读的市场。${how}`;
  }
  const last =
    o.readLastHour > 0
      ? `上一小时读到 ${count(o.readLastHour)} 个`
      : "上一小时没有读数";
  const at =
    o.lastReadAt != null
      ? `最近一次读数：${agoText(Math.max(0, nowSec - o.lastReadAt))}。`
      : "还没有读到过。";
  return (
    `逐小时未平仓量：这一小时已读 ${count(o.readThisHour)} / ${count(o.top)} 个市场，` +
    `${last}。${at}${how}`
  );
}

/**
 * 大单资金流的一句话:最近定稿的是哪个小时、多少笔多少钱,近 24 个该定稿的小时里读全了
 * 几个。单笔下限 $2,000、过完再等 10 分钟定稿是 lib/flowBuckets.ts 的常量,测试里对着。
 */
export function flowLine(f: SeriesStatus["flow"]): string {
  const head = "大单资金流（单笔 $2,000 以上的成交按小时汇总）：";
  if (f.firstHour == null) {
    return `${head}还没有记录。引擎启动后的第一轮共识检测之后开始，之后每 5 分钟重算一次。`;
  }
  const settled = f.lastSettled
    ? `最近定稿的是 ${utcStamp(f.lastSettled.ts)} UTC 开始的那一小时，` +
      `${count(f.lastSettled.fills)} 笔、${usdCompact(f.lastSettled.usd)}。`
    : "还没有定稿的小时（一小时过完再等 10 分钟才定稿）。";
  if (f.expected === 0) return head + settled;
  const short = f.expected - f.settled;
  return (
    head +
    settled +
    `近 ${count(f.expected)} 个小时里读全了 ${count(f.settled)} 个` +
    (short > 0
      ? `，${count(short)} 个没读全（成交太密、窗口盖不住，或者引擎那会儿停着）。`
      : "。")
  );
}

/**
 * 结算清零记录的一句话:近 24 小时结算的市场记了几个、名单里清零了多少成本,记录从哪里
 * 开始、中间缺不缺。$100,000、前 100 名、10 分钟、往回补 24 小时是 lib/settleWipeout.ts
 * 和 lib/marketHolders.ts 的常量,测试里对着。
 */
export function wipeoutLine(
  w: SeriesStatus["wipeout"],
  nowSec: number,
): string {
  const head =
    "结算清零记录（累计成交 $100,000 以上的市场结算后，输的一侧按份额排的前 100 名持有人）：";
  if (w.lastRunAt == null) {
    return `${head}还没跑过。引擎启动后十来分钟内跑第一轮，往回补 24 小时，之后每 10 分钟查一次新结算的市场。`;
  }
  const day =
    w.markets24h === 0
      ? "近 24 小时结算的市场里还没有记到的。"
      : `近 24 小时结算的市场记了 ${count(w.markets24h)} 个，` +
        `名单里清零的建仓成本合计 ${usdCompact(w.cost24h)}` +
        (w.unreadable24h > 0
          ? `，其中 ${count(w.unreadable24h)} 个没读到名单`
          : "") +
        "。";
  const last =
    w.lastClosedAt != null
      ? `最近记到的一个：${agoText(Math.max(0, nowSec - w.lastClosedAt))}结算。`
      : "";
  const gap = w.lastGap
    ? `，中间有 ${count(w.gaps)} 段没列到（最近一段是 ${utcStamp(w.lastGap.from)} 到 ` +
      `${utcStamp(w.lastGap.to)} UTC 之间结算的：引擎停得太久，结算列表翻不到那么早）`
    : "";
  const since =
    w.since != null
      ? `记录从 ${utcStamp(w.since)} UTC 之后结算的市场记起${gap}。`
      : "";
  return `${head}${day}${last}${since}每 10 分钟查一次新结算的市场。`;
}

/** 尾盘年化与加总偏离那条循环(/yield)最近一轮读了多少。 */
export function yieldLine(r: SeriesStatus["yieldRun"], nowSec: number): string {
  const head = "尾盘年化、加总偏离和阶梯盘（/yield，每 10 分钟一轮）：";
  if (r == null) {
    return `${head}还没跑过。引擎启动后十来分钟内跑第一轮。`;
  }
  const when =
    `最近一轮 ${utcStamp(r.startedAt)} UTC（${agoText(Math.max(0, nowSec - r.startedAt))}），` +
    `花了 ${durationText(r.ms)}`;
  const sums =
    r.events === 0
      ? "没有要读的负风险事件（行情快照最近两轮一行都没有）"
      : `负风险事件读到 ${count(r.eventsRead)} / ${count(r.events)} 个，记下 ${count(r.groups)} 组加总` +
        (r.sumFailed > 0 ? `，${count(r.sumFailed)} 批没读到` : "");
  const books =
    r.candidates === 0
      ? "没有要读盘口的尾盘市场"
      : `尾盘市场的卖一盘口读到 ${count(r.books)} / ${count(r.candidates)} 个` +
        (r.emptyBooks > 0 ? `（${count(r.emptyBooks)} 个没人挂卖单）` : "") +
        (r.bookFailed > 0 ? `，${count(r.bookFailed)} 个没读到` : "") +
        (r.noToken > 0 ? `，${count(r.noToken)} 个没有 token` : "");
  const ladders =
    r.ladderEvents + r.ladderShared === 0
      ? "阶梯盘没有要读的事件"
      : `阶梯盘 ${count(r.ladders)} 条（另外问的事件读到 ${count(r.ladderRead)} / ${count(r.ladderEvents)} 个，借用加总那一步的 ${count(r.ladderShared)} 个），盘口倒挂 ${count(r.ladderInversions)} 对` +
        (r.ladderFailed > 0 ? `，${count(r.ladderFailed)} 批没读到` : "");
  const late = r.timedOut ? "；超过 4 分半没读完，后面的这一轮没读" : "";
  const ok =
    r.lastOkAt == null
      ? "还没跑成过一轮。"
      : r.lastOkAt !== r.startedAt
        ? `这一轮一样都没读到，上一次跑成是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  return `${head}${when}；${sums}；${books}；${ladders}${late}。${ok}`;
}

const BOARD_NAME: Record<string, string> = {
  day: "日榜",
  week: "周榜",
  month: "月榜",
  all: "总榜",
};

/** 官方盈利榜那条循环(/whales 的四张官方榜)最近一轮读到了哪几张。 */
export function boardsLine(
  r: SeriesStatus["boardsRun"],
  nowSec: number,
): string {
  const head = "官方盈利榜（/whales 的四张官方榜，每 10 分钟一轮）：";
  if (r == null) {
    return `${head}还没跑过。引擎启动后十来分钟内跑第一轮。`;
  }
  const when =
    `最近一轮 ${utcStamp(r.startedAt)} UTC（${agoText(Math.max(0, nowSec - r.startedAt))}），` +
    `花了 ${durationText(r.ms)}`;
  const names = (ps: string[]) => ps.map((p) => BOARD_NAME[p] ?? p).join("、");
  const read =
    r.ok.length > 0
      ? `读到${names(r.ok)}，共 ${count(r.rows)} 行`
      : "一张都没读到";
  const failed =
    r.failed.length > 0 && r.ok.length > 0
      ? `；${names(r.failed)}这一轮没读到`
      : "";
  const ok =
    r.lastOkAt == null
      ? "还没读到过。"
      : r.lastOkAt !== r.startedAt
        ? `上一次读到是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  return `${head}${when}；${read}${failed}。${ok}`;
}

/** 结算说明那条循环(W3,市场卡和个人规则的「结算说明」)最近一轮读到了什么。 */
export function clarifyLine(
  r: SeriesStatus["clarifyRun"],
  nowSec: number,
): string {
  const head = "结算说明（gamma 上市场贴的说明，每 10 分钟一轮）：";
  if (r == null) {
    return `${head}还没跑过。引擎启动后十来分钟内跑第一轮。`;
  }
  const when =
    `最近一轮 ${utcStamp(r.startedAt)} UTC（${agoText(Math.max(0, nowSec - r.startedAt))}），` +
    `花了 ${durationText(r.ms)}`;
  const read =
    r.pages > 0
      ? `读了 ${count(r.pages)} 页 ${count(r.read)} 条，新存 ${count(r.added)} 条` +
        (r.primed
          ? "（第一轮铺底，都不推）"
          : r.fresh > 0
            ? `（其中刚贴的 ${count(r.fresh)} 条）`
            : "") +
        (r.updated > 0 ? `，状态或正文变了 ${count(r.updated)} 条` : "")
      : "一页都没读到";
  const mapped =
    r.mapped > 0 || r.lookedUp > 0
      ? `；新对上市场 ${count(r.mapped)} 条` +
        (r.lookedUp > 0
          ? `（按 id 问了 gamma ${count(r.lookedUp)} 个市场）`
          : "")
      : "";
  const error = r.error ? `；出错：${r.error}` : "";
  const ok =
    r.lastOkAt == null
      ? "还没读到过。"
      : r.lastOkAt !== r.startedAt
        ? `上一次读到是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  return `${head}${when}；${read}${mapped}${error}。${ok}`;
}

/** 目录还没翻完一遍的那一句:进程刚起来的头一两轮都是它,和「还没开始配对」说的是一回事。 */
const KALSHI_LISTING_NOTE = "目录还没翻完一遍";

/** 跨平台价差那条循环(/compare 的 Kalshi 报价)最近一轮:目录翻到哪、配上几个、读了几个。 */
export function kalshiLine(
  r: SeriesStatus["kalshiRun"],
  nowSec: number,
): string {
  const head = "跨平台价差（/compare 的 Kalshi 报价，每 10 分钟一轮）：";
  if (r == null) {
    return `${head}还没跑过。引擎启动后十来分钟内跑第一轮。`;
  }
  const when =
    `最近一轮 ${utcStamp(r.startedAt)} UTC（${agoText(Math.max(0, nowSec - r.startedAt))}），` +
    `花了 ${durationText(r.ms)}`;
  const catalog =
    `Kalshi 的目录 ${count(r.catalogEvents)} 个事件` +
    (r.catalogPages > 0 ? `（这一轮翻了 ${count(r.catalogPages)} 页）` : "") +
    (r.catalogAt != null
      ? `，上一次翻完一遍是 ${utcStamp(r.catalogAt)} UTC` +
        (r.catalogListing ? "，正在重翻" : "")
      : "，还没翻完过一遍");
  const pairs =
    r.catalogAt == null
      ? "翻完一遍才开始配对"
      : `Polymarket 的 ${count(r.pmEvents)} 个事件配上 ${count(r.eventPairs)} 个，` +
        `读了 ${count(r.quotedEvents)} 个事件的报价，存下 ${count(r.legPairs)} 对结果` +
        (r.quoteFailed > 0 ? `，${count(r.quoteFailed)} 批没读到` : "");
  const asked = `问了 Kalshi ${count(r.requests)} 次（${trimZero((r.bytes / 1e6).toFixed(1))} MB）`;
  const late = r.timedOut ? "；超过 4 分半没做完，后面的这一轮没做" : "";
  const err =
    r.error != null && !r.error.startsWith(KALSHI_LISTING_NOTE)
      ? `；第一个报错：${r.error}`
      : "";
  const ok =
    r.lastOkAt == null
      ? "还没读到过报价。"
      : r.lastOkAt !== r.startedAt
        ? `这一轮没有存下报价，上一次存下是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  return `${head}${when}；${catalog}；${pairs}；${asked}${late}${err}。${ok}`;
}

/** 这条循环近 24 小时问了上游几次、被限流几次。 */
export function upstreamLine(u: SeriesStatus["upstream"]): string {
  if (u.length === 0) return "近 24 小时还没有这条循环的上游调用记录。";
  const sum = (pick: (x: SeriesStatus["upstream"][number]) => number) =>
    u.reduce((s, x) => s + pick(x), 0);
  const parts = u.map((x) => `${x.label} ${count(x.calls)} 次`);
  return (
    `近 24 小时问了上游 ${count(sum((x) => x.calls))} 次（${parts.join("，")}），` +
    `被限流 ${count(sum((x) => x.rateLimited))} 次，出错 ${count(sum((x) => x.errors))} 次。`
  );
}

/** 做市商库存那条循环(W19,市场卡的「做市商库存」和回看卡)最近一轮读到了什么。 */
export function mmLine(r: SeriesStatus["mmRun"], nowSec: number): string {
  const head = "做市商库存（成交前 50 名市场的持有人，每小时一次）：";
  if (r == null) {
    return `${head}还没跑过。引擎启动后十来分钟内跑第一轮。`;
  }
  const when =
    `最近一轮 ${utcStamp(r.startedAt)} UTC（${agoText(Math.max(0, nowSec - r.startedAt))}），` +
    `花了 ${durationText(r.ms)}`;
  const read =
    r.due === 0
      ? `这一小时 ${count(r.scope)} 个市场都读过了`
      : `这一小时还有 ${count(r.due)} 个没读，这一轮问了 ${count(r.asked)} 个，存下 ${count(r.stored)} 个` +
        (r.stored > 0 ? `（有已识别做市商的 ${count(r.withMm)} 个）` : "");
  const failed =
    r.failed > 0
      ? `；失败 ${count(r.failed)} 次${r.aborted ? "，收手了" : ""}${r.error ? `（${r.error}）` : ""}`
      : "";
  const ok =
    r.lastOkAt == null
      ? "还没存下过。"
      : r.lastOkAt !== r.startedAt
        ? `上一次存下是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  return `${head}${when}；${read}${failed}。${ok}`;
}

/** 流动性奖励那条循环(Z3,/rewards 和市场卡的「流动性奖励」)最近一轮读到了什么。 */
export function rewardsLine(
  r: SeriesStatus["rewardsRun"],
  nowSec: number,
): string {
  const head = "流动性奖励（CLOB 的奖励列表，每 30 分钟一轮）：";
  if (r == null) {
    return `${head}还没跑过。引擎启动后半小时内跑第一轮。`;
  }
  const when =
    `最近一轮 ${utcStamp(r.startedAt)} UTC（${agoText(Math.max(0, nowSec - r.startedAt))}），` +
    `花了 ${durationText(r.ms)}`;
  const read =
    r.pages > 0
      ? `翻了 ${count(r.pages)} 页，每天 ≥ $1 的市场 ${count(r.kept)} 个，合计每天 ${usdCompact(r.totalRate)}；` +
        `新出现 ${count(r.added)} 个，结束 ${count(r.dropped)} 个` +
        (r.missing > 0
          ? `，这一轮没出现、先留着的 ${count(r.missing)} 个`
          : "") +
        (r.duplicates > 0 ? `（跨页重复 ${count(r.duplicates)} 行）` : "")
      : "一页都没读到";
  const state = r.capped
    ? "；读满页数上限还没到 $1/天，后面的没读，这一轮不数没出现的"
    : !r.complete && r.pages > 0
      ? "；这一轮没读完，不数没出现的"
      : "";
  const unreadable =
    r.unreadable > 0 ? `；形状不对、丢掉 ${count(r.unreadable)} 行` : "";
  const error = r.error ? `；出错：${r.error}` : "";
  const ok =
    r.lastOkAt == null
      ? "还没读到过。"
      : r.lastOkAt !== r.startedAt
        ? `上一次读到是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  return `${head}${when}；${read}${state}${unreadable}${error}。${ok}`;
}

/** 流动性奖励的盘口估算(Z4)那一行:读了几本盘口、排名相关多少、页面显不显示估算。 */
export function rewardsBooksLine(
  b: SeriesStatus["rewardsBooks"],
  nowSec: number,
): string {
  const head =
    "奖励估算（每日奖励前 200 的市场的盘口，跟着奖励列表每 30 分钟读一次）：";
  if (b == null) return `${head}还没读过。`;
  const when =
    `最近一次 ${utcStamp(b.at)} UTC（${agoText(Math.max(0, nowSec - b.at))}），` +
    `花了 ${durationText(b.ms)}`;
  const read =
    b.asked === 0
      ? "奖励列表里还没有市场，没读"
      : `读到 ${count(b.read)}/${count(b.asked)} 本盘口` +
        (b.noMid > 0 ? `（${count(b.noMid)} 本有一边没人挂单）` : "") +
        (b.failed > 0 ? `，${count(b.failed)} 本没读到` : "");
  const check =
    b.rho == null
      ? `排名相关算不出（前 ${count(b.top)} 个里能比的 ${count(b.n)} 个）`
      : `前 ${count(b.top)} 个市场上和官方竞争度的排名相关 ${b.rho.toFixed(2)}（${count(b.n)} 个）`;
  const gate = b.passed
    ? "，过了门槛，页面显示估算"
    : "，没过门槛（要至少 30 个、相关 ≥ 0.6），页面不显示估算";
  const cats =
    b.catAsked > 0
      ? `；补查 ${count(b.catAsked)} 个事件的品类，查到 ${count(b.catLearned)} 个`
      : "";
  const error = b.error ? `；出错：${b.error}` : "";
  return `${head}${when}；${read}；${check}${gate}${cats}${error}。`;
}

/** 永续采集(Y5,T7)那一行。 */
export function perpsLine(
  r: SeriesStatus["perpsRun"],
  stale: boolean,
  nowSec: number,
  uncategorized: readonly string[] = [],
): string {
  const head = "永续采集（每分钟行情、每 5 分钟大户仓位，只采集不对外）：";
  if (r == null) return `${head}还没跑过。引擎启动后两三分钟内跑第一轮。`;
  const tick =
    r.tickersOkAt == null
      ? "行情还没读到过"
      : `行情 ${count(r.instruments)} 个品种，最近一次 ${utcStamp(r.tickersOkAt)} UTC（${agoText(Math.max(0, nowSec - r.tickersOkAt))}）`;
  const pos =
    r.positionsAt == null
      ? "大户仓位还没跑过一轮"
      : `大户仓位最近一轮 ${utcStamp(r.positionsAt)} UTC：${count(r.positionInstruments)} 个品种 ${count(r.positionRows)} 行，` +
        `${count(r.positionsRequests)} 次请求，花了 ${durationText(r.positionsMs)}` +
        (r.positionsFailed > 0
          ? `，${count(r.positionsFailed)} 个品种没读到`
          : "");
  const stats = r.statsDay ? `；全站统计读到 ${r.statsDay}` : "";
  // T27：24 小时统计每轮一次；没分到上游四个品类里的品种在总表上归「其他」。Z2：品种信息每小时一次（以前每天一次，
  // 旧状态只有 infoDay），资金费率历史补了几个品种。
  const info =
    (r.infoAt != null
      ? `；品种信息 ${utcStamp(r.infoAt)} UTC 读（每小时一次）`
      : r.infoDay
        ? `；品种信息读到 ${r.infoDay}`
        : "；品种信息还没读到") +
    ((r.fundingBackfilled?.length ?? 0) > 0
      ? `，资金费率历史补了 ${count(r.fundingBackfilled.length)} 个品种`
      : "") +
    (r.statsOkAt != null ? `，24 小时统计 ${utcStamp(r.statsOkAt)} UTC` : "") +
    (uncategorized.length > 0
      ? `；${count(uncategorized.length)} 个品种没分类（总表归「其他」）：${uncategorized.slice(0, 8).join("、")}${uncategorized.length > 8 ? " 等" : ""}`
      : "");
  const back =
    r.backoffSec > 0
      ? `；被限流，退避 ${durationText(r.backoffSec * 1000)}，${utcStamp(r.nextAllowedAt)} UTC 之后再读`
      : "";
  const err =
    r.lastError && r.lastErrorAt != null && nowSec - r.lastErrorAt < 3600
      ? `；最近的报错：${r.lastError}`
      : "";
  const staleNote = stale ? "。行情已经超过 10 分钟没读到，过期了。" : "。";
  return `${head}${tick}；${pos}${stats}${info}${back}${err}${staleNote}`;
}

/**
 * 永续成交与爆仓（Z5）那一行：最近一轮读了几个品种、几次请求、新存下多少笔；读满上限、没轮到、读失败、被限流分别
 * 说一句。爆仓只有上游标出来的那部分（保险基金接管），是下限。
 */
export function perpsTradesLine(
  r: SeriesStatus["perpsTrades"],
  stale: boolean,
  nowSec: number,
): string {
  const head =
    "永续成交与爆仓（每 2 分钟一轮：成交额前 8 的品种每轮读，其余每 10 分钟；存上游标了爆仓的成交、≥ $5 万的成交和小时汇总）：";
  if (r == null) return `${head}还没跑过。引擎启动后两到四分钟内跑第一轮。`;
  const last =
    `最近一轮 ${utcStamp(r.at)} UTC（${agoText(Math.max(0, nowSec - r.at))}）：` +
    `读了 ${count(r.read)}/${count(r.due)} 个品种，${count(r.requests)} 次请求，花了 ${durationText(r.ms)}；` +
    `新成交 ${count(r.fresh)} 笔，其中上游标了爆仓的 ${count(r.liqs)} 笔` +
    (r.liqs > 0 ? `（${usdCompact(r.liqUsd)}）` : "") +
    `，≥ $5 万的 ${count(r.bigs)} 笔`;
  const lag =
    r.capped > 0
      ? `；${count(r.capped)} 个品种读满 5 页还有，下一轮接着读` +
        (r.lagSec != null && r.lagSec > 0
          ? `，最落后的读到 ${agoText(r.lagSec)}`
          : "")
      : "";
  const skipped =
    r.skipped > 0 ? `；${count(r.skipped)} 个品种这一轮没轮到` : "";
  const failed = r.failed > 0 ? `；${count(r.failed)} 个品种没读到` : "";
  const limited = r.rateLimited
    ? "；被限流，这一轮停下，整个永续采集进退避"
    : "";
  const error = r.error ? `；报错：${r.error}` : "";
  const ok =
    r.lastOkAt == null
      ? "还没读成功过。"
      : r.lastOkAt !== r.at
        ? `上一次读成功是 ${utcStamp(r.lastOkAt)} UTC。`
        : "";
  const staleNote = stale ? "超过 10 分钟没读成功一个品种，过期了。" : "";
  return `${head}${last}${lag}${skipped}${failed}${limited}${error}。${ok}${staleNote}`;
}
