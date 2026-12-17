import type {
  PretradeMissing,
  PretradeReading,
  SitePretradeResponse,
} from "../../../lib/marketPretrade";
import { centsChange, count, DASH, priceCents, usdShort } from "../../format";
import type { TFn } from "../../markets/marketColumns";

// 市场卡筹码条(T11)每一格的文字。纯函数,有测试;组件 PretradeStrip.tsx 只排版。
// 文案逐个写成 t("…") 字面量:翻译覆盖率测试只认得字面量。
//
// 空值写横线或原因,不写 0。已结算的市场不出水下、盘口、年化三格;没写结束时间的不出
// 年化格;没有 Kalshi 配对的不出价差格。结算风险格只在公开开关开着、这个市场打过分时出(T12)。

export interface PretradeCell {
  key: PretradeReading | "kalshi" | "settleRisk";
  label: string;
  /** 主读数;读不到是横线或一句短话。 */
  value: string;
  /** 主读数是不是「读不到」那种灰字。 */
  muted: boolean;
  /** 第二行:读数的拆分,或者为什么读不到。 */
  sub: string | null;
  /** 口径(悬停看)。 */
  hint: string;
}

const pct = (f: number): string => {
  const p = f * 100;
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1)}%`;
};

const nameOf = (r: SitePretradeResponse, i: number): string =>
  r.outcomes[i] ?? `#${i}`;

function reasonOf(r: SitePretradeResponse, k: PretradeReading): string | null {
  return (
    r.unavailable.find((m: PretradeMissing) => m.reading === k)?.reason ?? null
  );
}

/** 结算风险分的因素名。 */
export function settleFactorText(factor: string, t: TFn): string {
  switch (factor) {
    case "clarify":
      return t("规则澄清过");
    case "dispute":
      return t("正在被质疑");
    case "category":
      return t("同类常被质疑");
    case "time":
      return t("快到结束时间");
    case "exit":
      return t("退出深度薄");
    default:
      return factor;
  }
}

/** 一格读不到时第二行写什么。 */
export function reasonText(reason: string | null, t: TFn): string | null {
  switch (reason) {
    case "no_snapshot":
      return t("还没有聪明钱持仓快照");
    case "not_tracked":
      return t("这个市场不在资金流记录里");
    case "no_whole_hours":
      return t("近 24 小时没有完整的记录");
    case "not_read":
      return t("点「读持有人和盘口」读一次");
    case "upstream_failed":
      return t("这次没读到，稍后再读");
    case "no_open_interest":
      return t("未平仓量读不到");
    case "not_in_snapshot":
      return t("不在行情快照里");
    case "not_tail":
      return t("两边都不到 90¢，不算年化");
    case "past_end":
      return t("已过结束时间，在等结算");
    case "no_entry":
      return t("领先一边没有卖一");
    default:
      return null;
  }
}

/** 时刻写成「12-17 14:05」。 */
export function stamp(sec: number, lang: "zh" | "en"): string {
  return new Date(sec * 1000).toLocaleString(
    lang === "en" ? "en-US" : "zh-CN",
    {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    },
  );
}

export function pretradeCells(
  r: SitePretradeResponse,
  t: TFn,
  lang: "zh" | "en" = "zh",
): PretradeCell[] {
  const cells: PretradeCell[] = [];
  const miss = (
    k: PretradeReading,
    label: string,
    hint: string,
    text?: string,
  ) =>
    cells.push({
      key: k,
      label,
      value: text ?? DASH,
      muted: true,
      sub: reasonText(reasonOf(r, k), t),
      hint,
    });

  // ① 聪明钱两边
  {
    const label = t("聪明钱两边");
    const hint = t(
      "本站聪明钱池最新一张持仓快照（每小时一张）：一个钱包只算一边，两边市值差不到 2 倍的算对冲、哪边都不算；仓位不到 $1,000 的不算。",
    );
    const s = r.smartMoney;
    if (!s) miss("smartMoney", label, hint);
    else {
      const when = t("快照 {t}", { t: stamp(s.snapshotAt, lang) });
      const subBits = [when];
      if (s.stale) subBits.push(t("超过 3 小时没更新"));
      if (s.valueShare0 == null) {
        cells.push({
          key: "smartMoney",
          label,
          value: t("池内没人持有"),
          muted: true,
          sub: subBits.join(" · "),
          hint,
        });
      } else {
        const [a, b] = s.sides;
        subBits.unshift(
          t("按人数 {a} : {b}", { a: count(a.wallets), b: count(b.wallets) }),
        );
        cells.push({
          key: "smartMoney",
          label,
          value: `${nameOf(r, 0)} ${pct(s.valueShare0)} · ${nameOf(r, 1)} ${pct(1 - s.valueShare0)}`,
          muted: false,
          sub: subBits.join(" · "),
          hint,
        });
      }
    }
  }

  // ② 鲸鱼 24 小时净买入
  {
    const label = t("鲸鱼 24h 净买入");
    const hint = t(
      "单笔 ≥ $10,000 的主动成交：买第一个结果和卖第二个结果都算押第一个结果，反过来算押第二个；只算记录完整的整点小时。",
    );
    const f = r.whaleFlow24h;
    if (!f) miss("whaleFlow24h", label, hint);
    else {
      const bits = [
        t("押 {o} {v}", { o: nameOf(r, 0), v: usdShort(f.toward0Usd) }),
        t("押 {o} {v}", { o: nameOf(r, 1), v: usdShort(f.toward1Usd) }),
      ];
      if (f.hours < 24) bits.push(t("只有 {h} 小时的记录", { h: f.hours }));
      const value =
        f.fills === 0
          ? t("没有大单")
          : f.netUsd === 0
            ? t("两边持平")
            : t("押 {o} {v}", {
                o: nameOf(r, f.netUsd > 0 ? 0 : 1),
                v: usdShort(Math.abs(f.netUsd)),
              });
      cells.push({
        key: "whaleFlow24h",
        label,
        value,
        muted: f.fills === 0,
        sub:
          f.fills === 0 ? (bits.length > 2 ? bits[2] : null) : bits.join(" · "),
        hint,
      });
    }
  }

  // ③–⑤ 持有人和盘口还没读:三格并成一格,不重复三遍「点了才读」。
  const unread =
    reasonOf(r, "topHolders") === "not_read" &&
    (r.closed ||
      (reasonOf(r, "underwater") === "not_read" &&
        reasonOf(r, "depth") === "not_read"));
  if (unread) {
    cells.push({
      key: "topHolders",
      label: r.closed ? t("前十大持有人") : t("前十大 · 水下 · 盘口"),
      value: t("还没读"),
      muted: true,
      sub: t("点「读持有人和盘口」读一次"),
      hint: t(
        "持有人名单和盘口要向 Polymarket 现读，打开市场卡时不读；点一下读一次，和下面持仓透视、盘口深度两段用同一份缓存。",
      ),
    });
  }

  // ③ 前十大持有人
  if (!unread) {
    const label = t("前十大持有人");
    const hint = t(
      "前 10 名持有人（两边合并、按钱包计现值）占未平仓量；名单是持仓透视那一份，2 分钟缓存。",
    );
    const h = r.topHolders;
    if (!h) miss("topHolders", label, hint);
    else
      cells.push({
        key: "topHolders",
        label,
        value: t("占 {p}", { p: pct(h.shareOfOi) }),
        muted: false,
        sub: t("未平仓 {v}", { v: usdShort(h.openInterestUsd) }),
        hint,
      });
  }

  if (!r.closed && !unread) {
    // ④ 水下
    const label = t("持仓在水下");
    const hint = t(
      "每边前 100 名持有人里有成本价的份额，建仓均价高于这一边现价的占多少（现在卖要亏）；不含手续费。",
    );
    const u = r.underwater;
    if (!u) miss("underwater", label, hint);
    else {
      const parts = u.map(
        (x) =>
          `${x.outcome ?? nameOf(r, x.outcomeIndex ?? 0)} ${x.share == null ? DASH : pct(x.share)}`,
      );
      const people = u.reduce((s, x) => s + x.holders, 0);
      cells.push({
        key: "underwater",
        label,
        value: parts.join(" · ") || DASH,
        muted: u.every((x) => x.share == null),
        sub: t("{n} 人在水下 · 每边前 100 名", { n: count(people) }),
        hint,
      });
    }

    // ⑤ 盘口深度
    const dLabel = t("上下 2¢ 盘口");
    const dHint = t(
      "第一个结果的盘口，买一卖一的中点上下 2¢ 以内挂了多少钱（价 × 份额）；只在点的那一刻读一次。",
    );
    const d = r.depth;
    if (!d) {
      const why = reasonOf(r, "depth");
      miss(
        "depth",
        dLabel,
        dHint,
        why === "upstream_failed" ? t("盘口读不到") : undefined,
      );
    } else
      cells.push({
        key: "depth",
        label: dLabel,
        value: t("买 {b} · 卖 {a}", {
          b: usdShort(d.bidUsd),
          a: usdShort(d.askUsd),
        }),
        muted: false,
        sub:
          d.mid == null
            ? t("{o} 两边都没人挂单", {
                o: d.outcome ?? nameOf(r, d.outcomeIndex),
              })
            : t("{o} 中点 {p}", {
                o: d.outcome ?? nameOf(r, d.outcomeIndex),
                p: priceCents(d.mid),
              }),
        hint: dHint,
      });
  }

  if (!r.closed) {
    // ⑥ 到期年化(没写结束时间不出这一格)
    const yLabel = t("到期年化");
    const yHint = t(
      "和尾盘年化（/yield）同一个算法：领先一边到 90¢ 时，按它的卖一买进、拿到结算的收益率（扣吃单手续费），按剩下的天数折成单利年化。",
    );
    const y = r.yieldToEnd;
    if (y) {
      cells.push({
        key: "yieldToEnd",
        label: yLabel,
        value: y.apr == null ? DASH : pct(y.apr),
        muted: y.apr == null,
        sub:
          y.ret == null
            ? t("手续费费率读不懂")
            : t("买 {o} {p} · 到期收益 {r}", {
                o: y.outcome ?? nameOf(r, y.outcomeIndex),
                p: priceCents(y.entry),
                r: pct(y.ret),
              }),
        hint: yHint,
      });
    } else if (reasonOf(r, "yieldToEnd") !== "no_end_time") {
      miss("yieldToEnd", yLabel, yHint);
    }
  }

  // ⑦ 结算风险(T12,公开开关开着、这个市场打过分才出)
  const sr = r.settleRisk;
  if (sr) {
    const tierText =
      sr.tier === "high" ? t("高") : sr.tier === "mid" ? t("中") : t("低");
    const parts = sr.factors.map((f) => {
      const name = settleFactorText(f.factor, t);
      return f.factor === "dispute" ? name : `${name} +${f.points}`;
    });
    cells.push({
      key: "settleRisk",
      label: t("结算风险"),
      value: tierText,
      muted: false,
      sub: parts.length > 0 ? parts.join(" · ") : t("五个因素都没得分"),
      hint: t(
        "结算时会不会出事：规则被澄清的次数、是否正在被质疑（是就直接高）、同品类历史被质疑的比例、离结束时间多近、现价下方 5¢ 内的买盘够不够持有人退出。合计 0–1 低、2–3 中、4 以上高；每 30 分钟算一次，未平仓量前 500 的市场才有。",
      ),
    });
  }

  // ⑧ 和 Kalshi 的价差(有配对才出)
  for (const k of r.kalshi) {
    cells.push({
      key: "kalshi",
      label: t("和 Kalshi 的价差"),
      value: k.gap == null ? DASH : centsChange(k.gap),
      muted: k.gap == null,
      sub: t("{l}：Kalshi {k} · 本站 {p}", {
        l: k.label,
        k: priceCents(k.kalshiPrice),
        p: priceCents(k.pmPrice),
      }),
      hint: t(
        "Kalshi 减本站，都取买一卖一的中点；30 分钟内读过的报价才算。两边规则可能不完全一样，下单前先核对。",
      ),
    });
  }
  return cells;
}
