// /record「看到消息时跟单」面板（拆单聚合 S26，P24）每一格写什么。纯函数，有测试；读数在
// lib/orders/followLive.ts，面板在 ./FollowLivePanel.tsx。报告里的 null 画成灰色的「—」，不当 0。

import type { AlertFollowReport } from "../../lib/alertFollow";
import type { FollowLiveSummary } from "../../lib/orders/followLive";
import type { FollowSide, RetentionKey } from "../../lib/orders/followReport";
import type { TFn } from "../markets/marketColumns";

/** 一行首发都没有（合单推送还没开过）：面板只写一句话。 */
export const isEmptyFollowLive = (s: FollowLiveSummary): boolean =>
  s.ledger.sent === 0;

export const count = (n: number): string => n.toLocaleString("en-US");

export const pct = (v: number | null): string | null =>
  v == null || !Number.isFinite(v) ? null : `${(v * 100).toFixed(1)}%`;

/** 带正负号的百分比：0.082 →「+8.2%」，−0.031 →「−3.1%」（真减号）；null → null。 */
export function signedPct(v: number | null): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  const s = `${(Math.abs(v) * 100).toFixed(1)}%`;
  if (s === "0.0%") return s;
  return v > 0 ? `+${s}` : `−${s}`;
}

/** 两个读数之差，写成百分点：「−1.9 个百分点」；差不到 0.05 个百分点写「没有差别」；null → null。 */
export function ppText(delta: number | null, t: TFn): string | null {
  if (delta == null || !Number.isFinite(delta)) return null;
  const s = (Math.abs(delta) * 100).toFixed(1);
  if (s === "0.0") return t("没有差别");
  return t("{v} 个百分点", { v: `${delta > 0 ? "+" : "−"}${s}` });
}

/** UTC 时刻，到分钟：「2026-12-10 08:00」。 */
export const utcStamp = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

/**
 * 命中率那一格：第一行是读数，下面每行一件事。分出输赢的不到门槛写「样本不足」（报告在这时不给命中率），
 * 一个都没有写「还没有结算的」；还在等结算的另起一行。
 */
export function hitCell(
  side: FollowSide,
  minSample: number,
  t: TFn,
): { main: string; lines: string[]; small: boolean } {
  const h = side.hit;
  const waiting =
    h.pending > 0 ? [t("还在等结算 {n} 条", { n: count(h.pending) })] : [];
  if (h.n === 0) {
    return { main: t("还没有结算的"), lines: waiting, small: false };
  }
  const sample = t("{n} 条 · {m} 个市场", {
    n: count(h.n),
    m: count(h.markets),
  });
  if (h.n < minSample || h.rate == null) {
    return {
      main: t("样本不足"),
      lines: [t("分出输赢的 {s}", { s: sample }), ...waiting],
      small: true,
    };
  }
  const band =
    h.lo != null && h.hi != null
      ? [t("区间 {lo}–{hi}", { lo: pct(h.lo) ?? "—", hi: pct(h.hi) ?? "—" })]
      : [];
  return {
    main: pct(h.rate) ?? "—",
    lines: [sample, ...band, ...waiting],
    small: false,
  };
}

/** 回报那一格：每 1 美元的平均回报；样本不足或者没有已结算的是 null。 */
export const retCell = (side: FollowSide): string | null =>
  signedPct(side.ret.mean);

/** 第一张表的三行：按卖一价、按鲸鱼均价、两者之差。 */
export function priceRows(
  s: FollowLiveSummary,
  t: TFn,
): {
  key: "ask" | "whale" | "cost";
  name: string;
  hint: string;
  /** 进读数的首发；跟单成本那一行是 null。 */
  rows: string | null;
  hit: { main: string; lines: string[]; small: boolean } | null;
  ret: string | null;
  /** 跟单成本那一行的命中率差。 */
  hitDiff: string | null;
}[] {
  const counted = s.ledger.read - s.ledger.skipped;
  const min = s.rules.minSample;
  return [
    {
      key: "ask",
      name: t("消息发出时的卖一价"),
      hint: t("读者看到消息时能买到的最好的价"),
      rows: count(counted),
      hit: hitCell(s.atAsk, min, t),
      ret: retCell(s.atAsk),
      hitDiff: null,
    },
    {
      key: "whale",
      name: t("鲸鱼均价"),
      hint: t("同一批首发，按消息里写的均价"),
      rows: count(counted),
      hit: hitCell(s.atWhale, min, t),
      ret: retCell(s.atWhale),
      hitDiff: null,
    },
    {
      key: "cost",
      name: t("跟单成本"),
      hint: t("卖一价减鲸鱼均价"),
      rows: null,
      hit: null,
      ret: ppText(s.cost.ret, t),
      hitDiff: ppText(s.cost.hit, t),
    },
  ];
}

/** 逐笔提醒那张表（R9）：读到盘口的提醒一条都没有就不画。 */
export const hasAlertFollow = (a: AlertFollowReport | undefined): boolean =>
  a != null && a.groups.some((g) => g.read > 0);

/** 逐笔提醒每一类一行；这段时间一条提醒都没有的那一类不列。 */
export function alertFollowRows(
  a: AlertFollowReport,
  t: TFn,
): {
  key: string;
  name: string;
  hint: string;
  read: string;
  readHint: string | null;
  hit: { main: string; lines: string[]; small: boolean };
  atAsk: string | null;
  atWhale: string | null;
  cost: string | null;
}[] {
  return a.groups
    .filter((g) => g.alerts > 0)
    .map((g) => {
      const hit = hitCell(g.atAsk, a.minSample, t);
      const implied = pct(g.implied);
      return {
        key: g.kind,
        name: g.kind === "smart" ? t("聪明钱提醒") : t("大额提醒"),
        hint:
          g.lagSec == null
            ? ""
            : t("提醒后 {n} 秒读到盘口（中位数）", { n: Math.round(g.lagSec) }),
        read: count(g.read),
        readHint:
          g.read < g.alerts ? t("共 {n} 条", { n: count(g.alerts) }) : null,
        hit: implied
          ? {
              ...hit,
              lines: [t("按卖一价该赢 {p}", { p: implied }), ...hit.lines],
            }
          : hit,
        atAsk: retCell(g.atAsk),
        atWhale: retCell(g.atWhale),
        cost: ppText(g.cost, t),
      };
    });
}

/** 保留率分组的名字。 */
export function retentionLabel(key: RetentionKey, t: TFn): string {
  switch (key) {
    case "ge90":
      return t("不低于 90%");
    case "70to90":
      return t("70% 到 90%");
    case "50to70":
      return t("50% 到 70%");
    case "lt50":
      return t("低于 50%");
  }
}

/** 读数覆盖率那一块：读数、分子分母、读不到的原因、还在读的、标了「已跑远」的、比不了的。 */
export function coverageLines(
  s: FollowLiveSummary,
  t: TFn,
): { rate: string | null; lines: string[] } {
  const l = s.ledger;
  const m = l.missed;
  const lines = [
    t("读到卖一价的首发 {read} 条，全部首发 {total} 条", {
      read: count(s.coverage.read),
      total: count(s.coverage.total),
    }),
  ];
  if (m.timeout + m.error + m.expired + m.emptyAsk > 0) {
    lines.push(
      t(
        "读不到的：超时 {timeout} · 出错 {error} · 过期 {expired} · 卖一为空 {empty}",
        {
          timeout: count(m.timeout),
          error: count(m.error),
          expired: count(m.expired),
          empty: count(m.emptyAsk),
        },
      ),
    );
  }
  if (l.pending > 0) {
    lines.push(t("另有 {n} 条还在读，不算进来", { n: count(l.pending) }));
  }
  if (l.stale > 0) {
    lines.push(
      t("读到的里面推送标了「已跑远」的 {n} 条", { n: count(l.stale) }),
    );
  }
  if (l.skipped > 0) {
    lines.push(
      t("另有 {n} 条首发的均价不对，没算进命中率", { n: count(l.skipped) }),
    );
  }
  return { rate: pct(s.coverage.rate), lines };
}

/** 底部说明的第二行：首发的时间范围和样本规则；一行都没有是 null。 */
export function windowText(s: FollowLiveSummary, t: TFn): string | null {
  const { firstAt, lastAt } = s.window;
  if (firstAt == null || lastAt == null) return null;
  return t(
    "首发从 {from} 到 {to}（UTC），一条链一行，只算买入链；分出输赢的不到 {n} 条写「样本不足」，区间按市场数算。",
    { from: utcStamp(firstAt), to: utcStamp(lastAt), n: s.rules.minSample },
  );
}
