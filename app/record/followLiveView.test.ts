import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildAlertFollow } from "../../lib/alertFollow";
import { interpolate, translate } from "../../lib/i18n/core";
import { DICT } from "../../lib/i18n/dict";
import {
  buildFollowLiveReport,
  followLiveSummary,
  type FollowLiveRow,
  type FollowLiveSummary,
} from "../../lib/orders/followLive";
import {
  alertFollowRows,
  coverageLines,
  hasAlertFollow,
  hitCell,
  isEmptyFollowLive,
  ppText,
  priceRows,
  retentionLabel,
  signedPct,
  windowText,
} from "./followLiveView";

// /record「看到消息时跟单」面板每一格写什么（拆单聚合 S26，P24）。验收 3（样本不足的分组写「样本
// 不足」）、4（面板写明口径）、5（空库写「合单推送打开之后才有读数」）在这里锁；读数的算法在
// lib/orders/followLive.test.ts，接口答 200 在 app/api/record/follow/route.test.ts。
const t = (zh: string, p?: Record<string, string | number>) =>
  interpolate(zh, p);
const en = (zh: string, p?: Record<string, string | number>) =>
  translate(DICT, "en", zh, p);

const T = 1_802_900_000;
const row = (n: number, over: Partial<FollowLiveRow> = {}): FollowLiveRow => ({
  rootId: n,
  eventId: 1_000 + n,
  at: T + n * 60,
  lastFillTs: T + n * 60 - 30,
  status: "ok",
  bestAsk: 0.5,
  vwap: 0.4,
  retention: 0.66,
  stale: false,
  wallet: "0xw",
  conditionId: `0xc${n}`,
  title: null,
  outcome: null,
  resolution: 1,
  settledBy: "alert",
  ...over,
});

const summary = (rows: FollowLiveRow[]): FollowLiveSummary =>
  followLiveSummary(
    buildFollowLiveReport({
      rows,
      nowSec: T + 86_400,
      rule: { gapSec: 120, maxSpanSec: 600 },
      quoteAfterSec: 60,
      staleRetention: 0.5,
    }),
  );

const PANEL = readFileSync(join(__dirname, "FollowLivePanel.tsx"), "utf8");

describe("验收 5 · 空库和推送从没开过的库", () => {
  it("一行首发都没有：面板只写「合单推送打开之后才有读数」", () => {
    const s = summary([]);
    expect(isEmptyFollowLive(s)).toBe(true);
    expect(PANEL).toContain('t("合单推送打开之后才有读数。")');
    expect(windowText(s, t)).toBeNull();
    expect(en("合单推送打开之后才有读数。")).toBe(
      "Readings start once order pushes are switched on.",
    );
  });

  it("有首发但都还在排队读：不是空库，覆盖率没有读数", () => {
    const s = summary([row(1, { status: "pending", bestAsk: null })]);
    expect(isEmptyFollowLive(s)).toBe(false);
    expect(coverageLines(s, t)).toEqual({
      rate: null,
      lines: [
        "读到卖一价的首发 0 条，全部首发 0 条",
        "另有 1 条还在读，不算进来",
      ],
    });
  });
});

describe("验收 4 · 面板写明口径", () => {
  it("底部常驻：按消息发出时的卖一价买入，不算手续费和滑点，合单只算推送打开以后的首发", () => {
    expect(PANEL).toMatch(
      /t\(\s*"按消息发出时的卖一价买入，不算手续费和滑点；合单只算推送打开以后的首发。"/,
    );
    expect(PANEL).toContain('t("按消息发出时的卖一价 · 不算手续费和滑点")');
    // 合单的口径标签也在（读配置里的间隔）。
    expect(PANEL).toContain("orderRuleLabel(data.rules.gapSec, t)");
  });

  it("时间范围和样本规则一行：UTC 到分钟，门槛读报告", () => {
    const s = summary([row(1), row(5)]);
    expect(windowText(s, t)).toBe(
      "首发从 2027-02-17 21:34 到 2027-02-17 21:38（UTC），一条链一行，只算买入链；分出输赢的不到 30 条写「样本不足」，区间按市场数算。",
    );
  });
});

describe("验收 3 · 样本不足", () => {
  it("分出输赢的不到 30 个：命中率写「样本不足」，下面写分出输赢的条数，回报是 —", () => {
    const rows = Array.from({ length: 29 }, (_, i) =>
      row(i + 1, { resolution: i < 20 ? 1 : 0 }),
    );
    const s = summary(rows);
    const [ask, whale, cost] = priceRows(s, t);
    expect(ask.hit).toEqual({
      main: "样本不足",
      lines: ["分出输赢的 29 条 · 29 个市场"],
      small: true,
    });
    expect(ask.ret).toBeNull();
    expect(whale.hit?.small).toBe(true);
    expect(cost).toMatchObject({ rows: null, hitDiff: null, ret: null });
    // 保留率那一组（66% 落在 50% 到 70%）也样本不足。
    const g = s.retention.find((x) => x.key === "50to70")!;
    expect(g.rows).toBe(29);
    expect(hitCell(g.atAsk, 30, t).main).toBe("样本不足");
  });

  it("满 30 个：命中率、区间和回报都给，跟单成本写成百分点", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      row(i + 1, { resolution: i < 18 ? 1 : 0 }),
    );
    const s = summary(rows);
    const [ask, whale, cost] = priceRows(s, t);
    expect(ask.hit?.main).toBe("60.0%");
    expect(ask.hit?.lines[0]).toBe("30 条 · 30 个市场");
    expect(ask.hit?.lines[1]).toMatch(/^区间 \d+\.\d%–\d+\.\d%$/);
    // 18 × 1 + 12 × (−1) = 6，平均 0.2。
    expect(ask.ret).toBe("+20.0%");
    // 18 × 1.5 + 12 × (−1) = 15，平均 0.5。
    expect(whale.ret).toBe("+50.0%");
    expect(cost.ret).toBe("−30.0 个百分点");
    expect(cost.hitDiff).toBe("没有差别");
    expect(ask.rows).toBe("30");
  });
});

describe("各格的写法", () => {
  it("覆盖率：分子分母、读不到的原因、还在读的、标了「已跑远」的、比不了的", () => {
    const s = summary([
      row(1, { stale: true }),
      row(2),
      row(3, { bestAsk: null }),
      row(4, { status: "timeout", bestAsk: null }),
      row(5, { status: "pending", bestAsk: null }),
      row(6, { vwap: null }),
    ]);
    expect(coverageLines(s, t)).toEqual({
      rate: "60.0%",
      lines: [
        "读到卖一价的首发 3 条，全部首发 5 条",
        "读不到的：超时 1 · 出错 0 · 过期 0 · 卖一为空 1",
        "另有 1 条还在读，不算进来",
        "读到的里面推送标了「已跑远」的 1 条",
        "另有 1 条首发的均价不对，没算进命中率",
      ],
    });
    // 进读数的首发不含比不了的那条。
    expect(priceRows(s, t)[0].rows).toBe("2");
  });

  it("没有结算的：还没有结算的，还在等的另起一行", () => {
    const s = summary([row(1, { resolution: null, settledBy: null })]);
    expect(hitCell(s.atAsk, 30, t)).toEqual({
      main: "还没有结算的",
      lines: ["还在等结算 1 条"],
      small: false,
    });
  });

  it("带符号的百分比和百分点用真减号；分组的名字", () => {
    expect(signedPct(0.0824)).toBe("+8.2%");
    expect(signedPct(-0.031)).toBe("−3.1%");
    expect(signedPct(0.0001)).toBe("0.0%");
    expect(signedPct(null)).toBeNull();
    expect(ppText(-0.019, t)).toBe("−1.9 个百分点");
    expect(ppText(0.0004, t)).toBe("没有差别");
    expect(ppText(null, t)).toBeNull();
    expect(
      ["ge90", "70to90", "50to70", "lt50"].map((k) =>
        retentionLabel(k as "ge90", t),
      ),
    ).toEqual(["不低于 90%", "70% 到 90%", "50% 到 70%", "低于 50%"]);
  });

  it("英文界面：每一格都有译文，占位符换成数字", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      row(i + 1, { resolution: i < 18 ? 1 : 0 }),
    );
    const s = summary(rows);
    const [ask, , cost] = priceRows(s, en);
    expect(ask.name).toBe("Best ask when the message went out");
    expect(ask.hit?.lines[0]).toBe("30 · 30 markets");
    expect(cost.ret).toBe("−30.0 pp");
    expect(cost.hitDiff).toBe("No difference");
    expect(coverageLines(s, en).lines[0]).toBe(
      "Openings with a best ask: 30 of 30",
    );
    expect(windowText(s, en)).toContain("Openings from ");
    // 出错提示和面板标题、同类面板（三层战绩）一个写法。
    expect(PANEL).toContain('t("看到消息时跟单这次没读到，刷新页面再试。")');
    expect(en("看到消息时跟单这次没读到，刷新页面再试。")).toBe(
      "Following when the message arrives did not load this time; refresh the page to try again.",
    );
  });
});

describe("逐笔提醒那张表（R9）", () => {
  const report = (rows: number, read = rows) =>
    buildAlertFollow(
      Array.from({ length: read }, (_, i) => ({
        kind: "smart" as const,
        conditionId: `0x${i}`,
        ask: 0.5,
        whale: 0.4,
        lag: 9,
        resolution: i % 5 < 3 ? 1 : 0,
      })),
      { smart: rows, large: 0 },
      1,
    );

  it("一条读数都没有就不画；没有提醒的那一类不列", () => {
    expect(hasAlertFollow(undefined)).toBe(false);
    expect(hasAlertFollow(report(0))).toBe(false);
    expect(hasAlertFollow(report(5))).toBe(true);
    expect(alertFollowRows(report(5), t).map((r) => r.key)).toEqual(["smart"]);
  });

  it("命中率旁边写这个价该赢多少，两种价的回报并排", () => {
    const [r] = alertFollowRows(report(50, 40), t);
    expect(r).toMatchObject({
      name: "聪明钱提醒",
      hint: "提醒后 9 秒读到盘口（中位数）",
      read: "40",
      readHint: "共 50 条",
      atAsk: "+20.0%",
      atWhale: "+50.0%",
      cost: "−30.0 个百分点",
    });
    expect(r.hit.main).toBe("60.0%");
    expect(r.hit.lines[0]).toBe("按卖一价该赢 50.0%");
    const [e] = alertFollowRows(report(50, 40), en);
    expect(e.name).toBe("Smart-money alerts");
    expect(e.hit.lines[0]).toBe("The ask implied 50.0%");
  });

  it("不到 30 条写样本不足，不给回报", () => {
    const [r] = alertFollowRows(report(20), t);
    expect(r.hit).toMatchObject({ main: "样本不足", small: true });
    expect([r.atAsk, r.atWhale, r.cost, r.readHint]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
