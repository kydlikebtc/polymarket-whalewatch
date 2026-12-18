import { describe, expect, it } from "vitest";
import {
  detectLiqFires,
  liqLine,
  type LiqAlertEvent,
  type LiqAlertRow,
} from "./liqChannel";

// 永续爆仓提醒（Z7）认串的纯函数和文案。

const T0 = 1_797_595_200; // 2026-12-18 12:00:00 UTC
let id = 1;
function row(
  sec: number,
  usd: number,
  o: { fresh?: boolean; price?: number; mark?: number | null } = {},
): LiqAlertRow {
  return {
    tradeId: id++,
    tsMs: (T0 + sec) * 1000,
    price: o.price ?? 100,
    mark: o.mark === undefined ? 101 : o.mark,
    notional: usd,
    fresh: o.fresh ?? true,
  };
}
const OPTS = { burstUsd: 250_000, windowUsd: 1_000_000, lastFireTs: null };

describe("detectLiqFires", () => {
  it("chains liquidations less than 60 s apart and fires once the run reaches the amount", () => {
    const rows = [
      row(0, 100_000),
      row(30, 100_000),
      row(89, 60_000, { price: 99 }),
      row(100, 10_000, { price: 98, mark: 99.5 }),
      // 隔 61 秒：另一串。
      row(161, 300_000),
    ];
    const fires = detectLiqFires(rows, OPTS);
    expect(fires).toHaveLength(1);
    // 冷却里第二串不发（同一品种同一方向）。
    expect(fires[0]).toMatchObject({
      rule: "burst",
      tradeId: rows[2].tradeId,
      ts: T0 + 89,
      fireUsd: 260_000,
      // 写到读到的最后一笔，不是触发那一笔。
      stringUsd: 270_000,
      stringCount: 4,
      from: T0,
      to: T0 + 100,
      priceLow: 98,
      priceHigh: 100,
      mark: 99.5,
      windowUsd: 260_000,
    });
  });

  it("lets only fresh rows fire; older rows still count toward their run", () => {
    const old = [
      row(0, 200_000, { fresh: false }),
      row(20, 100_000, { fresh: false }),
    ];
    expect(detectLiqFires(old, OPTS)).toEqual([]);
    const rows = [...old, row(40, 1)];
    const fires = detectLiqFires(rows, OPTS);
    expect(fires.map((f) => [f.tradeId, f.fireUsd, f.stringCount])).toEqual([
      [rows[2].tradeId, 300_001, 3],
    ]);
  });

  it("keeps 15 minutes of cooldown per call and across calls", () => {
    // 一串连着 20 分钟、每 50 秒一笔 $100k。
    const rows = Array.from({ length: 25 }, (_, i) => row(i * 50, 100_000));
    const fires = detectLiqFires(rows, OPTS);
    expect(fires.map((f) => f.ts - T0)).toEqual([100, 1000]);
    expect(fires[1].stringUsd).toBe(2_500_000);
    // 上一次在 10 分钟前：头 5 分钟都在冷却里。
    const later = detectLiqFires(rows, { ...OPTS, lastFireTs: T0 - 600 });
    expect(later.map((f) => f.ts - T0)).toEqual([300, 1200]);
  });

  it("fires on 5 minutes of total when no single run is big enough, never for personal rules", () => {
    const rows = [
      row(0, 400_000),
      row(90, 400_000),
      row(180, 400_000),
      // 第一笔出了 5 分钟窗口。
      row(330, 400_000),
    ];
    const fires = detectLiqFires(rows, { ...OPTS, burstUsd: 1e9 });
    expect(fires).toHaveLength(1);
    expect(fires[0]).toMatchObject({
      rule: "window",
      ts: T0 + 180,
      windowUsd: 1_200_000,
      stringUsd: 400_000,
      stringCount: 1,
    });
    expect(
      detectLiqFires(rows.slice(1), { ...OPTS, burstUsd: 1e9 }).map(
        (f) => f.ts - T0,
      ),
    ).toEqual([330]);
    expect(
      detectLiqFires(rows, {
        burstUsd: 1e9,
        windowUsd: Infinity,
        lastFireTs: null,
      }),
    ).toEqual([]);
  });

  it("returns nothing for no rows", () => {
    expect(detectLiqFires([], OPTS)).toEqual([]);
  });
});

describe("liqLine", () => {
  const base: LiqAlertEvent = {
    rule: "burst",
    tradeId: 1,
    ts: T0 + 900,
    fireUsd: 300_000,
    stringUsd: 1_234_567.4,
    stringCount: 14,
    from: T0 + 900,
    to: T0 + 1020,
    priceLow: 97_500,
    priceHigh: 98_000,
    mark: 98_489,
    windowUsd: 1_234_567,
    instrumentId: 6,
    slug: "btc-usd",
    display: "BTC",
    side: "long",
  };
  it("writes the run with trade times in UTC, prices and the mark", () => {
    expect(liqLine(base)).toBe(
      "BTC 多头被强平 $1,234,567 · 14 笔 · 12:15–12:17 UTC · 成交价 97,500–98,000 · 标记价 98,489",
    );
    expect(
      liqLine({
        ...base,
        side: "short",
        rule: "window",
        stringCount: 1,
        to: base.from,
        priceHigh: base.priceLow,
        mark: null,
        windowUsd: 1_500_000,
      }),
    ).toBe(
      "BTC 空头被强平 $1,234,567 · 1 笔 · 12:15 UTC · 成交价 97,500 · 标记价 — · 5 分钟内合计 $1,500,000",
    );
  });
});
