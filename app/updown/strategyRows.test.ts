import { describe, expect, it } from "vitest";
import { interpolate, type TParams } from "../../lib/i18n/core";
import { cellKey, type CellStats } from "../../lib/updown/stats";
import type { Variant } from "../../lib/updown/types";
import {
  allRowsDisabled,
  buildStrategyRows,
  ciLabel,
  groupByDuration,
  outcomeDistribution,
  queryMatchesStrategy,
  recorderState,
  reversalSub,
  reversalTooltip,
  timingAxisLabels,
  triggerLabel,
} from "./strategyRows";

const PRIMARY: Variant = {
  code: "stop10_keep",
  stopPrice: 0.1,
  policy: "keep",
  primary: true,
};
const CONTROL: Variant = {
  code: "stop10_cancel",
  stopPrice: 0.1,
  policy: "cancel",
  primary: false,
};

/** 一格日汇总聚合;没给的字段一律 0 / null(只钉被测字段)。 */
const cell = (over: Partial<CellStats>): CellStats => {
  const variant = over.variant ?? PRIMARY.code;
  const coin = over.coin ?? "btc";
  const duration = over.duration ?? "5m";
  return {
    key: cellKey(variant, coin, duration),
    variant,
    coin,
    duration,
    n: 0,
    nVoid: 0,
    nTrigger: 0,
    reversals: 0,
    nUnfilledLoss: 0,
    nNoTrigger: 0,
    nLoserStopped: 0,
    nWinnerStopped: 0,
    nBothStopped: 0,
    triggerRate: null,
    reversalRate: null,
    reversalLo: null,
    reversalHi: null,
    pnlNet: 0,
    pnlGross: 0,
    fee: 0,
    avgPnl: null,
    avgSlippage: null,
    avgWin: null,
    avgLoss: null,
    breakeven: null,
    ...over,
  };
};

const view = (cells: CellStats[], coins = ["btc", "eth"]) => ({
  cells,
  coins,
  variants: [PRIMARY, CONTROL],
});

describe("buildStrategyRows", () => {
  it("每个币 × 周期恰好一行,顺序 = coins × [5m, 15m];没有日汇总的格补空行;别的变体不混进来", () => {
    const btc5 = cell({ n: 12, pnlNet: 3 });
    const rows = buildStrategyRows(
      view([
        btc5,
        cell({ variant: CONTROL.code, coin: "btc", duration: "15m", n: 30 }),
      ]),
      PRIMARY.code,
    );
    expect(rows.map((r) => r.key)).toEqual([
      "stop10_keep|btc|5m",
      "stop10_keep|btc|15m",
      "stop10_keep|eth|5m",
      "stop10_keep|eth|15m",
    ]);
    // 行键与日汇总 / 曲线的 cellKey 同一格式:详情弹窗用它取 curves[key]。
    expect(rows.map((r) => r.key)).toEqual(
      rows.map((r) => cellKey(r.variant, r.coin, r.duration)),
    );
    expect(rows[0]).toMatchObject({
      variant: "stop10_keep",
      coin: "btc",
      duration: "5m",
      n: 12,
      control: false,
    });
    expect(rows[0].stats).toBe(btc5);
    expect(rows[1]).toMatchObject({
      coin: "btc",
      duration: "15m",
      stats: null,
      n: 0,
      nVoid: 0,
      empty: true,
      lowSample: false,
      leading: false,
    });
  });

  it("样本边界:n=0 空、n=9 样本不足、n=10 正常;n=0 的格照样带剔除数", () => {
    const rows = buildStrategyRows(
      view(
        [
          cell({ coin: "btc", n: 0, nVoid: 2 }),
          cell({ coin: "eth", n: 9 }),
          cell({ coin: "sol", n: 10 }),
        ],
        ["btc", "eth", "sol"],
      ),
      PRIMARY.code,
    ).filter((r) => r.duration === "5m");
    expect(
      rows.map((r) => [r.coin, r.n, r.empty, r.lowSample, r.nVoid]),
    ).toEqual([
      ["btc", 0, true, false, 2],
      ["eth", 9, false, true, 0],
      ["sol", 10, false, false, 0],
    ]);
  });

  it("领先 = 同一周期组内 n ≥ 10 里净盈亏最高且严格高于第二名;样本不足的格不参选", () => {
    const rows = buildStrategyRows(
      view(
        [
          cell({ coin: "btc", n: 10, pnlNet: 5 }),
          cell({ coin: "eth", n: 40, pnlNet: 3 }),
          // 同组(5m)里样本不足的格:净盈亏再高也不参选,否则领先会是它。
          cell({ coin: "sol", n: 9, pnlNet: 100 }),
        ],
        ["btc", "eth", "sol"],
      ),
      PRIMARY.code,
    );
    expect(rows.filter((r) => r.leading).map((r) => r.key)).toEqual([
      "stop10_keep|btc|5m",
    ]);
  });

  it("5m 与 15m 各评各的:两组可以同时有领先(跨组比净盈亏会永远偏向每轮 $60 的 15m)", () => {
    const rows = buildStrategyRows(
      view([
        cell({ coin: "btc", n: 10, pnlNet: 5 }),
        cell({ coin: "eth", n: 10, pnlNet: 3 }),
        cell({ coin: "btc", duration: "15m", n: 10, pnlNet: 1 }),
        cell({ coin: "eth", duration: "15m", n: 12, pnlNet: 20 }),
      ]),
      PRIMARY.code,
    );
    expect(rows.filter((r) => r.leading).map((r) => r.key)).toEqual([
      "stop10_keep|btc|5m",
      "stop10_keep|eth|15m",
    ]);
  });

  it("某一组只有一个合格候选时该组不标,另一组照常", () => {
    const rows = buildStrategyRows(
      view([
        cell({ coin: "btc", n: 10, pnlNet: 5 }),
        cell({ coin: "eth", n: 10, pnlNet: 3 }),
        // 15m 组唯一的合格候选:净盈亏全场最高也不标(组内候选不足两条)。
        cell({ coin: "btc", duration: "15m", n: 10, pnlNet: 100 }),
        cell({ coin: "eth", duration: "15m", n: 5, pnlNet: 50 }),
      ]),
      PRIMARY.code,
    );
    expect(rows.filter((r) => r.leading).map((r) => r.key)).toEqual([
      "stop10_keep|btc|5m",
    ]);
  });

  it("并列第一不标领先", () => {
    const rows = buildStrategyRows(
      view([
        cell({ coin: "btc", n: 10, pnlNet: 5 }),
        cell({ coin: "eth", n: 12, pnlNet: 5 }),
        cell({ coin: "eth", duration: "15m", n: 20, pnlNet: 1 }),
      ]),
      PRIMARY.code,
    );
    expect(rows.some((r) => r.leading)).toBe(false);
  });

  it("候选不足两条(其余都样本不足或为空)不标领先", () => {
    const rows = buildStrategyRows(
      view([
        cell({ coin: "btc", n: 10, pnlNet: 5 }),
        cell({ coin: "eth", n: 9, pnlNet: 1 }),
      ]),
      PRIMARY.code,
    );
    expect(rows.some((r) => r.leading)).toBe(false);
  });

  it("对照组:变体非 primary 时整组行标 control", () => {
    const cells = [
      cell({ variant: CONTROL.code, coin: "btc", n: 3 }),
      cell({ coin: "btc", n: 3 }),
    ];
    const control = buildStrategyRows(view(cells), CONTROL.code);
    expect(control.every((r) => r.control)).toBe(true);
    expect(control[0]).toMatchObject({ key: "stop10_cancel|btc|5m", n: 3 });
    expect(
      buildStrategyRows(view(cells), PRIMARY.code).some((r) => r.control),
    ).toBe(false);
  });
});

describe("buildStrategyRows · 已停用(view.disabledKeys)", () => {
  it("disabledKeys 里的策略行标 disabled(键 = `${coin}_${duration}`),其余不标;lowSample / empty 照旧", () => {
    const rows = buildStrategyRows(
      {
        ...view([cell({ coin: "btc", n: 3 })]),
        disabledKeys: ["btc_5m", "eth_15m"],
      },
      PRIMARY.code,
    );
    expect(rows.map((r) => [r.key, r.disabled])).toEqual([
      ["stop10_keep|btc|5m", true],
      ["stop10_keep|btc|15m", false],
      ["stop10_keep|eth|5m", false],
      ["stop10_keep|eth|15m", true],
    ]);
    expect(rows[0]).toMatchObject({
      disabled: true,
      n: 3,
      lowSample: true,
      empty: false,
    });
    expect(rows[3]).toMatchObject({ disabled: true, n: 0, empty: true });
  });

  it("已停用的不参与领先评定:净盈亏最高的那条停用了,领先落到其余合格行里严格最高的;剩下的合格行不足两条就不标", () => {
    const cells = [
      // 停用:净盈亏再高也不参选,否则领先会是它。
      cell({ coin: "btc", n: 20, pnlNet: 50 }),
      cell({ coin: "eth", n: 20, pnlNet: 10 }),
      cell({ coin: "sol", n: 20, pnlNet: 5 }),
    ];
    const coins = ["btc", "eth", "sol"];
    const rows = buildStrategyRows(
      { ...view(cells, coins), disabledKeys: ["btc_5m"] },
      PRIMARY.code,
    );
    expect(rows.filter((r) => r.leading).map((r) => r.key)).toEqual([
      "stop10_keep|eth|5m",
    ]);
    expect(rows[0]).toMatchObject({ disabled: true, leading: false });
    // 再停一条:合格候选只剩 sol 一条 → 该组不标
    const fewer = buildStrategyRows(
      { ...view(cells, coins), disabledKeys: ["btc_5m", "eth_5m"] },
      PRIMARY.code,
    );
    expect(fewer.some((r) => r.leading)).toBe(false);
  });

  it("响应里没有 disabledKeys(字段缺失)按全开处理", () => {
    const rows = buildStrategyRows(view([cell({ n: 12 })]), PRIMARY.code);
    expect(rows.every((r) => r.disabled === false)).toBe(true);
  });
});

describe("buildStrategyRows · 逐条露出(view.visibleKeys / view.hiddenKeys)", () => {
  it("行按 visibleKeys 生成(顺序同它),不再是 coins × [5m, 15m] 全集:匿名响应里没有的键就没有行", () => {
    const rows = buildStrategyRows(
      {
        ...view([cell({ coin: "btc", n: 3 }), cell({ coin: "eth", duration: "15m", n: 7 })]),
        visibleKeys: ["btc_5m", "eth_5m", "eth_15m"],
      },
      PRIMARY.code,
    );
    expect(rows.map((r) => r.key)).toEqual([
      "stop10_keep|btc|5m",
      "stop10_keep|eth|5m",
      "stop10_keep|eth|15m",
    ]);
    expect(rows.map((r) => [r.coin, r.duration, r.n])).toEqual([
      ["btc", "5m", 3],
      ["eth", "5m", 0],
      ["eth", "15m", 7],
    ]);
    // 分组头的「n 条」随之变化:5m 两条、15m 一条
    expect(groupByDuration(rows).map((g) => g.rows.length)).toEqual([2, 1]);
  });

  it("visibleKeys 为空 → 没有行;格式不对的键跳过;缺该字段(旧响应)按 coins × [5m, 15m] 全集", () => {
    expect(buildStrategyRows({ ...view([]), visibleKeys: [] }, PRIMARY.code)).toEqual([]);
    expect(
      buildStrategyRows(
        { ...view([]), visibleKeys: ["btc_1h", "BTC_5m", "btc-15m", "eth_15m"] },
        PRIMARY.code,
      ).map((r) => r.key),
    ).toEqual(["stop10_keep|eth|15m"]);
    expect(buildStrategyRows(view([]), PRIMARY.code)).toHaveLength(4);
  });

  it("hiddenKeys 里的行标 hidden(只有管理预览会带真实值);缺字段 / 匿名的 [] → 全部不标", () => {
    const admin = buildStrategyRows(
      { ...view([]), hiddenKeys: ["btc_15m"] },
      PRIMARY.code,
    );
    expect(admin.map((r) => [r.key, r.hidden])).toEqual([
      ["stop10_keep|btc|5m", false],
      ["stop10_keep|btc|15m", true],
      ["stop10_keep|eth|5m", false],
      ["stop10_keep|eth|15m", false],
    ]);
    expect(
      buildStrategyRows({ ...view([]), hiddenKeys: [] }, PRIMARY.code).some(
        (r) => r.hidden,
      ),
    ).toBe(false);
    expect(
      buildStrategyRows(view([]), PRIMARY.code).some((r) => r.hidden),
    ).toBe(false);
  });

  it("未露出的不参与领先评定:管理预览里的领先与公众看到的那一份相同", () => {
    const cells = [
      // 未露出:净盈亏再高也不参选,否则预览里的领先会落在公众看不到的那条上。
      cell({ coin: "btc", n: 20, pnlNet: 50 }),
      cell({ coin: "eth", n: 20, pnlNet: 10 }),
      cell({ coin: "sol", n: 20, pnlNet: 5 }),
    ];
    const coins = ["btc", "eth", "sol"];
    const preview = buildStrategyRows(
      { ...view(cells, coins), hiddenKeys: ["btc_5m"] },
      PRIMARY.code,
    );
    const publicRows = buildStrategyRows(
      {
        ...view(cells, coins),
        visibleKeys: ["btc_15m", "eth_5m", "eth_15m", "sol_5m", "sol_15m"],
        hiddenKeys: [],
      },
      PRIMARY.code,
    );
    const leaders = (rows: { key: string; leading: boolean }[]) =>
      rows.filter((r) => r.leading).map((r) => r.key);
    expect(leaders(preview)).toEqual(["stop10_keep|eth|5m"]);
    expect(leaders(publicRows)).toEqual(leaders(preview));
    expect(preview[0]).toMatchObject({ hidden: true, leading: false });
  });
});

describe("allRowsDisabled(录制状态「全部策略已关闭」的判定)", () => {
  it("页面上的每一行都已停用才算;一行都没有不算", () => {
    const rows = buildStrategyRows(
      { ...view([]), disabledKeys: ["btc_5m", "btc_15m", "eth_5m"] },
      PRIMARY.code,
    );
    expect(allRowsDisabled(rows)).toBe(false);
    expect(
      allRowsDisabled(
        buildStrategyRows(
          {
            ...view([]),
            disabledKeys: ["btc_5m", "btc_15m", "eth_5m", "eth_15m"],
          },
          PRIMARY.code,
        ),
      ),
    ).toBe(true);
    expect(allRowsDisabled([])).toBe(false);
  });

  it("recorderState:一行都没有(全部未露出)→ none(中性「—」),不论总开关与连接,绝不报 allOff / offline", () => {
    const allOff = buildStrategyRows(
      { ...view([]), disabledKeys: ["btc_5m", "btc_15m", "eth_5m", "eth_15m"] },
      PRIMARY.code,
    );
    const someOn = buildStrategyRows(
      { ...view([]), disabledKeys: ["btc_5m"] },
      PRIMARY.code,
    );
    const on = { enabled: true, connected: 0 };
    expect(recorderState(on, [])).toBe("none");
    expect(recorderState({ enabled: true, connected: 3 }, [])).toBe("none");
    expect(recorderState({ enabled: false, connected: 0 }, [])).toBe("none");
    expect(recorderState(undefined, [])).toBe("none");
    expect(recorderState({ enabled: false, connected: 0 }, someOn)).toBe("stopped");
    expect(recorderState(undefined, someOn)).toBe("stopped");
    expect(recorderState({ enabled: true, connected: 2 }, allOff)).toBe("online");
    expect(recorderState(on, allOff)).toBe("allOff");
    expect(recorderState(on, someOn)).toBe("offline");
  });

  it("只看响应里有的行:匿名看不到的那条(未露出)不影响判定,disabledKeys 本就只含露出的键", () => {
    const anon = buildStrategyRows(
      {
        ...view([]),
        visibleKeys: ["btc_5m", "btc_15m", "eth_5m"],
        disabledKeys: ["btc_5m", "btc_15m", "eth_5m"],
      },
      PRIMARY.code,
    );
    expect(allRowsDisabled(anon)).toBe(true);
  });
});

describe("queryMatchesStrategy(详情弹窗的回落守卫)", () => {
  it("响应回显的 coin / duration 与弹窗所看的一致才算;被服务端回落成不限(策略在页面加载后被设为不露出)或缺 query → false", () => {
    expect(
      queryMatchesStrategy({ coin: "eth", duration: "15m" }, "eth", "15m"),
    ).toBe(true);
    expect(
      queryMatchesStrategy({ coin: null, duration: null }, "eth", "15m"),
    ).toBe(false);
    expect(
      queryMatchesStrategy({ coin: "eth", duration: "5m" }, "eth", "15m"),
    ).toBe(false);
    expect(queryMatchesStrategy(undefined, "eth", "15m")).toBe(false);
  });
});

describe("groupByDuration", () => {
  it("恒为 5m、15m 两组,组内保持输入顺序(即 coins 顺序)", () => {
    const rows = buildStrategyRows(view([]), PRIMARY.code);
    const groups = groupByDuration([...rows].reverse());
    expect(groups.map((g) => g.duration)).toEqual(["5m", "15m"]);
    expect(groups.map((g) => g.rows.map((r) => r.coin))).toEqual([
      ["eth", "btc"],
      ["eth", "btc"],
    ]);
    expect(groupByDuration(rows).map((g) => g.rows.map((r) => r.coin))).toEqual(
      [
        ["btc", "eth"],
        ["btc", "eth"],
      ],
    );
  });
});

describe("outcomeDistribution", () => {
  it("四个结局计数原样返回,和与 n 对不上也不归一、不修正", () => {
    const s = cell({
      n: 99,
      nUnfilledLoss: 1,
      nNoTrigger: 3,
      nLoserStopped: 4,
      nWinnerStopped: 2,
      nBothStopped: 1,
    });
    expect(outcomeDistribution(s)).toEqual({
      noTrigger: 3,
      loserStopped: 4,
      winnerStopped: 2,
      bothStopped: 1,
    });
  });
});

describe("reversalTooltip", () => {
  // 假 t:只做插值(中文原样),钉住拼法与分母取 nTrigger。
  const t = (zh: string, params?: TParams) => interpolate(zh, params);
  it("触发轮数是分母:「触发 {nTrigger} 轮中反转 {reversals} · 95%CI lo–hi」", () => {
    const s = cell({
      n: 12,
      nTrigger: 10,
      reversals: 2,
      reversalRate: 0.2,
      reversalLo: 0.057,
      reversalHi: 0.51,
    });
    expect(reversalTooltip(s, t)).toBe("触发 10 轮中反转 2 · 95%CI 5.7–51.0%");
  });
  it("没有触发轮(反转率为 null)→ null", () => {
    expect(reversalTooltip(cell({ n: 3, nTrigger: 0 }), t)).toBeNull();
  });
});

describe("reversalSub", () => {
  it("卡片 / 战绩全景的副行:「(触发轮数) · 95%CI lo–hi」;没有触发轮 → null", () => {
    const s = cell({
      n: 12,
      nTrigger: 10,
      reversals: 2,
      reversalRate: 0.2,
      reversalLo: 0.057,
      reversalHi: 0.51,
    });
    expect(reversalSub(s)).toBe("(10) · 95%CI 5.7–51.0%");
    expect(reversalSub(cell({ n: 3, nTrigger: 0 }))).toBeNull();
  });
});

describe("ciLabel", () => {
  it("Wilson 区间一位小数;任一端缺失 → null", () => {
    expect(ciLabel(0.031, 0.1254)).toBe("95%CI 3.1–12.5%");
    expect(ciLabel(null, 0.2)).toBeNull();
    expect(ciLabel(0.1, null)).toBeNull();
  });
});

describe("止损时点:触发列与分布横轴", () => {
  const T0 = 1_800_000_000;
  it("triggerLabel:优先用 triggerOffsetSec 写「边 +m:ss」;列缺失时按首个触发时间戳算;未触发为「—」", () => {
    expect(
      triggerLabel({
        windowStart: T0,
        triggerOffsetSec: 261.321,
        triggers: [{ side: "down", tsMs: (T0 + 261.321) * 1000 }],
      }),
    ).toBe("down +4:21");
    // 列为空(旧数据未回填)时退回 triggers[0]
    expect(
      triggerLabel({
        windowStart: T0,
        triggerOffsetSec: null,
        triggers: [
          { side: "up", tsMs: (T0 + 75) * 1000 },
          { side: "down", tsMs: (T0 + 200) * 1000 },
        ],
      }),
    ).toBe("up +1:15");
    expect(
      triggerLabel({ windowStart: T0, triggerOffsetSec: null, triggers: [] }),
    ).toBe("—");
  });

  it("timingAxisLabels:桶边界共 桶数+1 个,5m 为 0:00 / 0:30 / … / 5:00,15m 为 0:00 / 1:30 / … / 15:00", () => {
    const buckets = (width: number) =>
      Array.from({ length: 10 }, (_, i) => ({
        from: i * width,
        to: (i + 1) * width,
      }));
    expect(timingAxisLabels(buckets(30))).toEqual([
      "0:00",
      "0:30",
      "1:00",
      "1:30",
      "2:00",
      "2:30",
      "3:00",
      "3:30",
      "4:00",
      "4:30",
      "5:00",
    ]);
    const m15 = timingAxisLabels(buckets(90));
    expect(m15).toHaveLength(11);
    expect([m15[0], m15[1], m15[9], m15[10]]).toEqual([
      "0:00",
      "1:30",
      "13:30",
      "15:00",
    ]);
    expect(timingAxisLabels([])).toEqual([]);
  });
});
