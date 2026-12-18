import { describe, expect, it } from "vitest";
import { renderIndexChartEmbed } from "../app/embed/chartCards";
import { indexValueText } from "../app/indices/indexView";
import { openDb, type DB } from "./db";
import {
  buildIndexCsv,
  daysBetween,
  publicIndexBySlug,
  publicIndexDefs,
  readIndexDetail,
  readIndexHistory,
  readIndexOverview,
  resolveScope,
} from "./indexBoard";
import { INDEX_BY_ID } from "./indexLabels";
import { lastFreezableDay, setIndexFreshPublic, utcDay } from "./indices";

// 指数的读取层（T17）：总览、详情、数据接口、CSV、嵌入卡读同一份 index_daily，同一天的值四处一致。

const NOW = Date.parse("2026-12-17T12:00:00Z") / 1000;
const SMART = INDEX_BY_ID.get("smart_buy_share_v1")!;
const WHALE = INDEX_BY_ID.get("whale_net_inflow_v1")!;
const WIPE = INDEX_BY_ID.get("wipeout_cost_v1")!;
const LAST = lastFreezableDay(SMART, NOW); // 2026-12-16
const day = (k: number) =>
  utcDay(Date.parse(`${LAST}T00:00:00Z`) / 1000 - k * 86_400);

function seeded(): DB {
  const db = openDb(":memory:");
  const row = db.prepare(
    `INSERT INTO index_daily (index_id, scope, day, value, parts, version, frozen_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
  );
  // 聪明钱买入占比：最近 40 天，缺第 2 天；Sports 只有最近 5 天。
  for (let k = 0; k < 40; k++) {
    if (k === 2) continue;
    row.run(
      SMART.id,
      "site",
      day(k),
      0.6 - k / 1000,
      JSON.stringify({ buy: 60, total: 100, hours: 24 }),
      NOW - k * 86_400,
    );
  }
  for (let k = 0; k < 5; k++) {
    row.run(
      SMART.id,
      "cat:Sports",
      day(k),
      0.3,
      JSON.stringify({ buy: 3, total: 10, markets: 1 }),
      NOW,
    );
  }
  row.run(
    WHALE.id,
    "site",
    day(0),
    -1_250_000,
    JSON.stringify({ buy: 1_000_000, sell: 2_250_000, hours: 24 }),
    NOW,
  );
  row.run(
    WHALE.id,
    "site",
    day(1),
    400_000,
    JSON.stringify({ buy: 1_400_000, sell: 1_000_000, hours: 24 }),
    NOW,
  );
  row.run(
    "fresh_longshot_bets_v1",
    "site",
    day(0),
    3,
    JSON.stringify({ bets: 3 }),
    NOW,
  );
  db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
    `index_cursor:${SMART.id}`,
    LAST,
  );
  return db;
}

describe("指数读取层", () => {
  it("没公开的指数（新钱包押冷门数）在总览、短名查找里都不存在", () => {
    const db = seeded();
    expect(publicIndexDefs(db).map((d) => d.slug)).toEqual([
      "smart-buy-share",
      "whale-net-inflow",
      "wipeout-cost",
    ]);
    expect(publicIndexBySlug(db, "fresh-longshot-bets")).toBeNull();
    expect(publicIndexBySlug(db, "nope")).toBeNull();
    setIndexFreshPublic(db, true);
    expect(publicIndexBySlug(db, "fresh-longshot-bets")?.id).toBe(
      "fresh_longshot_bets_v1",
    );
    expect(readIndexOverview(db, NOW)).toHaveLength(4);
  });

  it("总览：最近一天、前一天、30 天走势（缺的天 null），没有行的指数 latest 为 null", () => {
    const db = seeded();
    const [smart, whale, wipe] = readIndexOverview(db, NOW);
    expect(smart.latest).toMatchObject({ day: LAST, value: 0.6 });
    expect(smart.prev).toBe(0.599);
    expect(smart.spark).toHaveLength(30);
    expect(smart.spark[29]).toBe(0.6);
    expect(smart.spark[27]).toBeNull();
    expect(smart.rows).toBe(39);
    expect(smart.frozenThrough).toBe(LAST);
    expect(whale).toMatchObject({ prev: 400_000, frozenThrough: null });
    expect(wipe.latest).toBeNull();
    expect(wipe.lastFreezable).toBe(lastFreezableDay(WIPE, NOW));
  });

  it("前一天缺的时候不跨着比（prev 为 null）", () => {
    const db = seeded();
    db.prepare("DELETE FROM index_daily WHERE day = ?").run(day(1));
    expect(readIndexOverview(db, NOW)[0].prev).toBeNull();
  });

  it("详情：从第一行到最晚能定稿的那天一天一项；品类范围不分大小写", () => {
    const db = seeded();
    const d = readIndexDetail(db, SMART, "site", NOW);
    expect(d.points).toHaveLength(40);
    expect(d.points[0].day).toBe(day(39));
    expect(d.points.at(-1)!.day).toBe(LAST);
    expect(d.points.at(-3)!.value).toBeNull();
    expect(d.scopes).toEqual(["site", "cat:Sports"]);
    expect(resolveScope(db, SMART, "sports")).toBe("cat:Sports");
    expect(resolveScope(db, SMART, "cat:SPORTS")).toBe("cat:Sports");
    expect(resolveScope(db, SMART, "Golf")).toBeNull();
    expect(resolveScope(db, SMART, null)).toBe("site");
    expect(resolveScope(db, WHALE, "Sports")).toBeNull();
    const cat = readIndexDetail(db, SMART, "cat:Sports", NOW);
    expect(cat.points).toHaveLength(5);
    expect(readIndexDetail(db, WIPE, "site", NOW).points).toEqual([]);
  });

  it("数据接口的读数：窗口按天，最后一天是最晚能定稿的那天", () => {
    const db = seeded();
    const h = readIndexHistory(db, SMART, {
      scope: "site",
      days: 7,
      nowSec: NOW,
    });
    expect(h.window).toEqual({ from: day(6), to: LAST });
    expect(h.points.map((p) => p.day)).toEqual(daysBetween(day(6), LAST));
    expect(h.points[4]).toMatchObject({
      value: null,
      parts: null,
      frozenAt: null,
    });
    expect(h.points[6]).toMatchObject({
      value: 0.6,
      ts: Date.parse(`${LAST}T00:00:00Z`) / 1000,
      parts: { buy: 60, total: 100, hours: 24 },
    });
    expect(h.recordedSince).toBe(day(39));
    expect(h.index.freezesAtUtc).toBe("00:20");
    const wipe = readIndexHistory(db, WIPE, {
      scope: "site",
      days: 3,
      nowSec: NOW,
    });
    expect(wipe.index).toMatchObject({
      lowerBound: true,
      freezesAtUtc: "08:10",
    });
    expect(wipe.recordedSince).toBeNull();
  });

  it("CSV：许可和口径在注释行，只列有行的天，分项一列一个", () => {
    const db = seeded();
    const csv = buildIndexCsv(db, WHALE, NOW);
    const lines = csv.trimEnd().split("\n");
    expect(lines[0]).toMatch(/^# license: CC BY 4\.0/);
    expect(lines.filter((l) => l.startsWith("#"))).toHaveLength(4);
    expect(lines[4]).toBe(
      "day_utc,scope,value,parts_buy,parts_sell,parts_hours,version,frozen_at_utc",
    );
    expect(lines.slice(5)).toEqual([
      `${day(1)},site,400000,1400000,1000000,24,1,2026-12-17T12:00:00.000Z`,
      `${day(0)},site,-1250000,1000000,2250000,24,1,2026-12-17T12:00:00.000Z`,
    ]);
    const smart = buildIndexCsv(db, SMART, NOW).trimEnd().split("\n");
    // 39 天全站 + 5 天品类；同一天全站在前。
    expect(smart).toHaveLength(5 + 44);
    expect(smart.at(-2)!.startsWith(`${LAST},site,0.6,60,100,24,,1,`)).toBe(
      true,
    );
    expect(smart.at(-1)!.startsWith(`${LAST},cat:Sports,0.3,3,10,,1,1,`)).toBe(
      true,
    );
  });

  it("嵌入卡：值和页面同一种写法，缺的天写 no value；没有值时只写一句说明", () => {
    const db = seeded();
    const d = readIndexDetail(db, WHALE, "site", NOW);
    const html = renderIndexChartEmbed(
      { def: WHALE, scopeName: null, points: d.points },
      { theme: "light", baseUrl: "https://x.example", range: "90d" },
    );
    expect(html).toContain(indexValueText(WHALE, -1_250_000));
    expect(html).toContain("−$1,250,000");
    expect(html).toContain("−$1.7M vs day before");
    expect(html).toContain("https://x.example/indices/whale-net-inflow");
    const smart = renderIndexChartEmbed(
      {
        def: SMART,
        scopeName: null,
        points: readIndexDetail(db, SMART, "site", NOW).points,
      },
      { theme: "dark", baseUrl: "https://x.example", range: "30d" },
    );
    expect(smart).toContain("60.0%");
    expect(smart).toContain("no value");
    const empty = renderIndexChartEmbed(
      { def: WIPE, scopeName: null, points: [] },
      { theme: "light", baseUrl: "https://x.example", range: "all" },
    );
    expect(empty).toContain("No values in this range yet");
    expect(empty).toContain("08:10 UTC");
  });
});
