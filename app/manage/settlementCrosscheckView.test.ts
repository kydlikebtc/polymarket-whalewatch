import { describe, expect, it } from "vitest";
import {
  buildCrosscheckReport,
  type CrosscheckRow,
  type CrosscheckRun,
  type LocalMarket,
} from "../../lib/settlementCrosscheck";
import {
  aheadLine,
  BUCKET_LABEL,
  BUCKET_ORDER,
  comparedCount,
  durationText,
  headline,
  lagLine,
  lagText,
  localText,
  populationLine,
  recordsText,
  runLine,
  resStateText,
  runStale,
  shortCid,
  sourceText,
  tokenPricesText,
  tokStateText,
  verdictText,
} from "./settlementCrosscheckView";

const NOW = 1_800_000_000;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "a")}`;

const market = (
  n: number,
  o: Partial<LocalMarket> = {},
): [string, LocalMarket] => [
  cid(n),
  {
    conditionId: cid(n),
    title: `Market ${n}`,
    labels: ["Yes", "No"],
    verdicts: ["0"],
    unreadable: 0,
    settledSignals: 1,
    publishedSettled: 1,
    openSignals: 0,
    publishedOpen: 0,
    settledAlerts: 0,
    firstSettledTs: NOW - 9_000,
    recency: NOW - 9_000,
    ...o,
  },
];

const row = (
  n: number,
  o: Partial<CrosscheckRow> = {},
): [string, CrosscheckRow] => [
  cid(n),
  {
    conditionId: cid(n),
    resPhase: "resolved",
    resStatus: "resolved",
    resVerdict: "0",
    resResolvedAt: NOW - 10_000,
    resContested: false,
    tokState: "resolved",
    tokVerdict: "0",
    tokPrice0: 1,
    tokPrice1: 0,
    tokOutcome0: null,
    tokOutcome1: null,
    attempts: 1,
    checkedAt: NOW - 60,
    error: null,
    ...o,
  },
];

const run: CrosscheckRun = {
  startedAt: NOW - 30,
  finishedAt: NOW - 20,
  population: 120,
  due: 80,
  checked: 60,
  failed: 2,
  firstError: "tokens: fetchTokens 503",
};

describe("结算口径核对卡文案", () => {
  it("结果文字用本站记下的结果名;没有名字退回第几个结果", () => {
    expect(verdictText("0", ["Yes", "No"])).toBe("Yes 赢");
    expect(verdictText("1", [null, null])).toBe("第 2 个结果赢");
    expect(verdictText("split", ["Yes", "No"])).toBe("五五开");
    expect(verdictText("other", ["Yes", "No"])).toBe("读不出");
    expect(verdictText(null, ["Yes", "No"])).toBeNull();
    expect(sourceText("differ", "1", ["Yes", "No"])).toBe("不一致（No 赢）");
    expect(sourceText("unresolved", null, ["Yes", "No"])).toBe("还没结");
    expect(sourceText(null, null, ["Yes", "No"])).toBe("—");
  });

  it("时间差:正数是本站晚,负数是本站早", () => {
    expect(durationText(44)).toBe("44 秒");
    expect(durationText(720)).toBe("12 分钟");
    expect(durationText(3 * 3600 + 720)).toBe("3.2 小时");
    expect(durationText(3 * 86_400)).toBe("3.0 天");
    expect(lagText(-44)).toBe("早 44 秒");
    expect(lagText(1_000)).toBe("晚 17 分钟");
    expect(lagText(null)).toBeNull();
  });

  it("空库、还没核对、核对了一部分,各说各的", () => {
    const empty = buildCrosscheckReport(new Map(), new Map(), null, NOW);
    expect(headline(empty)).toBe(
      "本站还没有结算过的信号或告警成绩，没有可比的。",
    );
    expect(aheadLine(empty)).toBe("本站没有还在等结算的信号。");
    expect(lagLine(empty)).toMatch(/^时间差：还没有能算的市场/);

    const unchecked = buildCrosscheckReport(
      new Map([market(1), market(2)]),
      new Map(),
      null,
      NOW,
    );
    expect(headline(unchecked)).toMatch(
      /^本站结算过 2 个市场，还没核对到：引擎每 10 分钟核对 60 个/,
    );

    const r = buildCrosscheckReport(
      new Map([
        market(1),
        market(2),
        market(3, { verdicts: ["1"] }),
        market(4, { verdicts: ["0", "1"] }),
        market(5, {
          verdicts: [],
          settledSignals: 0,
          publishedSettled: 0,
          openSignals: 2,
          publishedOpen: 1,
        }),
      ]),
      new Map([
        row(1),
        row(2, { tokVerdict: "1", tokPrice0: 0, tokPrice1: 1 }),
        row(3, {
          resPhase: "proposed",
          resVerdict: null,
          resResolvedAt: null,
          tokState: "unresolved",
          tokVerdict: null,
          tokPrice0: null,
          tokPrice1: null,
        }),
        row(5),
      ]),
      run,
      NOW,
    );
    expect(comparedCount(r)).toBe(3);
    expect(headline(r)).toBe(
      // 本站自己前后不一的那个不算在分母里(不拿去比)。
      "已核对 3/3 个本站结算过的市场：三边一致 1 个，结果不一致的 1 个，逐条列在下面；v2 还没结的 1 个。",
    );
    expect(populationLine(r)).toBe(
      "范围：本站结算过的 4 个市场（策略信号 4 条，其中已公开 4 条；告警成绩 0 条），另有 1 个市场还有没结算的信号。下面每张清单最多列 50 个，已公开的信号多的在前（下载的 JSON 也一样）。",
    );
    expect(lagLine(r)).toBe(
      "时间差（本站结算 − v2 链上结算，2 个市场）：中位数晚 17 分钟，90% 分位晚 17 分钟，最多晚 17 分钟；本站反而更早的 0 个，晚了 2 小时以上的 0 个。",
    );
    expect(aheadLine(r)).toMatch(
      /^本站还在等结算的 1 个市场里，v2 已经结了 1 个/,
    );

    const mixed = r.localOdd[0];
    expect(localText(mixed)).toBe("Yes 赢 / No 赢");
    expect(localText(r.mismatches[0])).toBe("Yes 赢");
    expect(tokenPricesText(r.mismatches[0])).toBe("0 / 1");
    expect(recordsText(r.mismatches[0])).toBe("信号 1（公开 1）");
    expect(recordsText(r.aheadOfLocal[0])).toBe("没结的信号 2（公开 1）");
    // 没拿去比的市场只说接口自己的状态。
    expect(resStateText(r.aheadOfLocal[0])).toBe("已结算（Yes 赢）");
    expect(tokStateText(r.aheadOfLocal[0])).toBe("已结算（Yes 赢）");
    expect(resStateText(r.localOdd[0])).toBeNull();
    expect(resStateText({ ...r.unresolved[0], resPhase: "challenged" })).toBe(
      "被质疑",
    );
    expect(tokStateText({ ...r.unresolved[0] })).toBe("还没结");
    expect(shortCid(cid(1))).toMatch(/^0xaaaaaaaa…aaaaa1$/);
    expect(shortCid("c1")).toBe("c1");

    const allAgree = buildCrosscheckReport(
      new Map([market(1)]),
      new Map([row(1)]),
      null,
      NOW,
    );
    expect(headline(allAgree)).toBe(
      "已核对 1/1 个本站结算过的市场：三边一致 1 个，结果不一致的目前是 0。",
    );
  });

  it("本站读不出的记录在本站那一格写明条数", () => {
    const r = buildCrosscheckReport(
      new Map([market(1, { verdicts: [], unreadable: 3 })]),
      new Map(),
      null,
      NOW,
    );
    expect(localText(r.localOdd[0])).toBe("3 条读不出");
  });

  it("上一轮的情况;超过 30 分钟没跑标旧", () => {
    expect(runLine(null, NOW)).toMatch(/^引擎还没跑过核对/);
    expect(runLine(run, NOW)).toBe(
      "上一轮 刚刚：范围里 120 个市场，到点 80 个，问了 60 个，其中 2 个有一边没问到，还有 20 个排着。",
    );
    expect(runStale(run, NOW)).toBe(false);
    expect(runStale(run, NOW + 31 * 60)).toBe(true);
    expect(runStale(null, NOW)).toBe(false);
  });

  it("每一格都有名字", () => {
    for (const b of BUCKET_ORDER) expect(BUCKET_LABEL[b]).toBeTruthy();
    expect(new Set(BUCKET_ORDER).size).toBe(Object.keys(BUCKET_LABEL).length);
  });
});
