import { describe, expect, it } from "vitest";
import {
  BUCKETS,
  MARK_ORDER as LIB_MARK_ORDER,
  buildMarkoutReport,
  checkKey,
  type CheckRow,
  type LocalItem,
  type LocalMark,
  type MarkKey,
  type MarkoutRun,
} from "../../lib/markoutCrosscheck";
import {
  BUCKET_LABEL,
  BUCKET_ORDER,
  MARK_LABEL,
  MARK_ORDER,
  absCentsText,
  checkedCount,
  comparedCount,
  diffCells,
  diffText,
  followLines,
  headline,
  hitRateText,
  itemText,
  offsetText,
  populationLine,
  priceText,
  rangeText,
  runLine,
  runStale,
  verdictText,
} from "./markoutCrosscheckView";

const NOW = 1_800_000_000;
const DAY = 86_400;

const mk = (
  mark: MarkKey,
  targetTs: number,
  stored: number | null,
): LocalMark => ({
  mark,
  targetTs,
  stored,
});

function item(
  o: Partial<LocalItem> & { id: number; marks: LocalMark[] },
): LocalItem {
  return {
    kind: "alert",
    asset: `tok${o.id}`,
    conditionId: "0xc",
    title: `Market ${o.id}`,
    outcome: "Yes",
    type: "large",
    side: "BUY",
    entry: 0.5,
    ts: NOW - DAY,
    createdAt: NOW - DAY,
    foldKey: null,
    ...o,
  };
}

function check(
  o: Partial<CheckRow> & Pick<CheckRow, "kind" | "refId" | "mark">,
): CheckRow {
  return {
    targetTs: NOW - DAY,
    v2Price: 0.5,
    v2Ts: NOW - DAY,
    nearLo: 0.5,
    nearHi: 0.5,
    winLo: 0.5,
    winHi: 0.5,
    points: 61,
    attempts: 1,
    checkedAt: NOW - 100,
    error: null,
    ...o,
  };
}

const rowsOf = (...rs: CheckRow[]) =>
  new Map(rs.map((r) => [checkKey(r.kind, r.refId, r.mark), r]));

const run: MarkoutRun = {
  startedAt: NOW - 40,
  finishedAt: NOW - 20,
  population: 300,
  due: 140,
  checked: 100,
  requests: 180,
  failed: 2,
  firstError: "prices-history 503",
};

describe("markout 价格源核对卡文案", () => {
  it("两份顺序表与 lib 一致,每一格都有名字", () => {
    expect(MARK_ORDER).toEqual([...LIB_MARK_ORDER]);
    expect(BUCKET_ORDER).toEqual([...BUCKETS]);
    for (const b of BUCKET_ORDER) expect(BUCKET_LABEL[b]).toBeTruthy();
    for (const m of MARK_ORDER) expect(MARK_LABEL[m]).toBeTruthy();
  });

  it("价格写成分,价差带正负号;区间两头一样只写一个;取到的点早晚几分钟", () => {
    expect(priceText(0.534)).toBe("53.4¢");
    expect(priceText(0.5)).toBe("50¢");
    expect(priceText(null)).toBeNull();
    expect(diffText(0.007)).toBe("+0.7¢");
    expect(diffText(-0.012)).toBe("−1.2¢");
    expect(diffText(0.0004)).toBe("0¢");
    expect(diffText(null)).toBeNull();
    expect(absCentsText(-0.04)).toBe("4¢");
    expect(rangeText(0.52, 0.535)).toBe("52¢–53.5¢");
    expect(rangeText(0.5, 0.5)).toBe("50¢");
    expect(rangeText(null, 0.5)).toBeNull();
    expect(offsetText(1_000, 1_000)).toBe("正点");
    expect(offsetText(940, 1_000)).toBe("早 1 分钟");
    expect(offsetText(1_120, 1_000)).toBe("晚 2 分钟");
    expect(offsetText(null, 1_000)).toBeNull();
  });

  it("空库、还没核对、核对了一部分,各说各的", () => {
    const empty = buildMarkoutReport([], new Map(), null, NOW);
    expect(headline(empty)).toBe(
      "最近 90 天本站还没有发布过 markout 读数，没有可比的。",
    );
    expect(followLines(empty)).toEqual([
      "跟单仓延迟成本：还没有两边都有形成价的仓位。",
      "形成后 2 小时 markout：还没有两边都齐的仓位。",
    ]);

    const t = NOW - DAY;
    const unchecked = buildMarkoutReport(
      [item({ id: 1, marks: [mk("10m", t + 600, 0.5)] })],
      new Map(),
      null,
      NOW,
    );
    expect(headline(unchecked)).toBe(
      "最近 90 天本站发布过 1 个 markout 读数，还没核对到：引擎每 10 分钟核对 100 条（跟单仓在前，新的在前），窗口收齐再过 5 分钟才问。",
    );

    const r = buildMarkoutReport(
      [
        item({ id: 1, marks: [mk("10m", t + 600, 0.53)] }),
        item({
          id: 2,
          marks: [mk("10m", t + 600, 0.5), mk("1h", t + 3_600, 0.62)],
        }),
        item({
          id: 3,
          marks: [mk("10m", t + 600, null), mk("24h", t + DAY, 0.5)],
        }),
        item({
          id: 4,
          ts: NOW - 20 * DAY,
          marks: [mk("10m", NOW - 20 * DAY + 600, 0.5)],
        }),
        item({
          id: 9,
          kind: "position",
          type: null,
          entry: 0.55,
          marks: [mk("formation", t, 0.5), mk("2h", t + 7_200, 0.56)],
        }),
      ],
      rowsOf(
        check({
          kind: "alert",
          refId: 1,
          mark: "10m",
          v2Price: 0.52,
          nearLo: 0.52,
          nearHi: 0.53,
        }),
        check({ kind: "alert", refId: 2, mark: "10m", v2Price: 0.5 }),
        check({
          kind: "alert",
          refId: 2,
          mark: "1h",
          v2Price: 0.45,
          nearLo: 0.45,
          nearHi: 0.46,
          winLo: 0.44,
          winHi: 0.47,
        }),
        check({ kind: "alert", refId: 3, mark: "10m", v2Price: 0.47 }),
        check({
          kind: "alert",
          refId: 3,
          mark: "24h",
          v2Price: null,
          points: 0,
        }),
        check({
          kind: "position",
          refId: 9,
          mark: "formation",
          v2Price: 0.502,
        }),
        check({
          kind: "position",
          refId: 9,
          mark: "2h",
          v2Price: 0.505,
          nearLo: 0.5,
          nearHi: 0.51,
          winLo: 0.5,
          winHi: 0.57,
        }),
      ),
      run,
      NOW,
    );
    expect(checkedCount(r)).toBe(7);
    expect(comparedCount(r)).toBe(5);
    expect(headline(r)).toBe(
      "已核对 7/8 个 markout 读数：两边都有值的 5 个里，差不到半分的 2 个（40%），网格或时点能解释的 2 个，对不上的 1 个，逐条列在下面；v2 没数据的 1 个，本站没取到、v2 补得上的 1 个。按 v2 重算，告警的方向判定会变的 1 个，跟单仓 2 小时 markout 的涨跌会变的 1 个。",
    );
    expect(populationLine(r)).toBe(
      "范围：最近 90 天，告警 4 条（存了价的读数 5 个，问过 CLOB 没取到的 1 个），跟单仓 1 个（读数 2 个）；其中 1 个没赶在 v2 的 1 分钟数据过期前核对（多半是这项核对上线前的），核对不了。下面每张清单最多列 50 个（下载的 JSON 也一样）。",
    );
    expect(followLines(r)).toEqual([
      "跟单仓延迟成本（进场价 − 形成价，1 个仓位）：本站平均 +5¢，按 v2 +4.8¢。",
      "形成后 2 小时 markout（1 个仓位）：本站平均 +6¢，按 v2 +0.3¢；按 /follow 的 ±0.5 分死区，涨跌会变的 1 个。",
    ]);
    expect(hitRateText(r.hitRates[0].stored)).toBe("100%（1/1）");
    expect(hitRateText(r.hitRates[2].v2)).toBe("—");
    expect(diffCells(r.diffs["1h"])).toEqual({
      median: "17¢",
      p90: "17¢",
      max: "17¢",
      bias: "−17¢",
    });

    const flip = r.differ[0];
    expect(itemText(flip)).toBe("告警 #2 · 大额成交 · 买 @ 50¢");
    expect(verdictText(flip)).toBe("命中 → 落空");
    const pos = r.verdictChanges.find((l) => l.kind === "position");
    expect(pos && itemText(pos)).toBe("跟单仓 #9");
    expect(pos && verdictText(pos)).toBe("涨 → 平");
    const same = r.explained.find((l) => l.refId === 1);
    expect(same && verdictText(same)).toBe("网格差（都是命中）");
    expect(verdictText(r.v2Empty[0])).toBe("v2 没数据");
    expect(
      itemText({ ...flip, side: "SELL", type: "mystery", entry: null }),
    ).toBe("告警 #2 · mystery · 卖");
  });

  it("上一轮的情况;超过 30 分钟没跑标旧", () => {
    expect(runLine(null, NOW)).toMatch(/^引擎还没跑过核对/);
    expect(runLine(run, NOW)).toBe(
      "上一轮 刚刚：范围里 300 条，到点 140 条，问了 100 条（180 个窗口），其中 2 个窗口没问到，还有 40 条排着。",
    );
    expect(runStale(run, NOW)).toBe(false);
    expect(runStale(run, NOW + 31 * 60)).toBe(true);
    expect(runStale(null, NOW)).toBe(false);
  });
});
