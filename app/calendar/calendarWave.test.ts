import { describe, expect, it } from "vitest";
import type { CalendarWaveItem } from "../../lib/calendarBoard";
import { calendarWave, WAVE_LAYERS } from "./calendarWave";

const DAY = 86_400;
// 2026-11-13 10:00 UTC;访客在 UTC+8(offsetMin = −480),本地 18:00。
const NOW = Date.UTC(2026, 10, 13, 10) / 1000;
const OFF = -480;
// 本地 11-14 00:00 是 UTC 11-13 16:00。
const TOMORROW = Date.UTC(2026, 10, 13, 16) / 1000;

const item = (over: Partial<CalendarWaveItem>): CalendarWaveItem => ({
  at: NOW + 3600,
  ev: "e",
  cat: "Sports",
  oi: null,
  eoi: null,
  ...over,
});

describe("calendarWave", () => {
  it("按访客的天、按事件并:事件有读数用事件的,没有就加市场的;一天几个事件、几个没读数", () => {
    const m = calendarWave(
      [
        // 今天(本地 18 点以后):同一个事件两个市场,事件读数 100 优先。
        item({ ev: "a", oi: 10, eoi: 100 }),
        item({ ev: "a", oi: 20, eoi: 100, at: NOW + 7200 }),
        // 明天(本地):没有事件读数,加市场的。
        item({ ev: "b", at: TOMORROW + 60, oi: 30 }),
        item({ ev: "b", at: TOMORROW + 120, oi: 5 }),
        // 明天:没有任何读数。
        item({ ev: "c", at: TOMORROW + 60, cat: "Politics" }),
        // 太远的不算。
        item({ ev: "d", at: NOW + 40 * DAY, oi: 999 }),
      ],
      NOW,
      OFF,
      30,
    );
    expect(m.slots).toHaveLength(30);
    expect(m.slots[1].t0).toBe(TOMORROW);
    expect(m.slots[0].t1).toBe(TOMORROW);
    expect(m.keys).toEqual(["Sports", null]);
    expect(m.values[0].slice(0, 2)).toEqual([100, 35]);
    expect(m.events.slice(0, 2)).toEqual([1, 2]);
    expect(m.unknown.slice(0, 2)).toEqual([0, 1]);
  });

  it(`这几天未平仓量最多的 ${WAVE_LAYERS} 个品类各一层,其余和没有品类的进「其他」`, () => {
    const cats = ["A", "B", "C", "D", "E"];
    const items = cats.map((c, i) =>
      item({ ev: `e${c}`, cat: c, eoi: (5 - i) * 100 }),
    );
    items.push(item({ ev: "none", cat: null, eoi: 7 }));
    const m = calendarWave(items, NOW, OFF, 30);
    expect(m.keys).toEqual(["A", "B", "C", "D", null]);
    expect(m.values.map((l) => l[0])).toEqual([500, 400, 300, 200, 107]);
  });
});
