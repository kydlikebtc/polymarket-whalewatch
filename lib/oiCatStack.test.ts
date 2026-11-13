import { describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { readOiCatStack } from "./oiCatStack";

const H = 3600;
const DAY = 86_400;
// 2026-11-12 00:00 UTC。
const D = 1_794_528_000 - (1_794_528_000 % DAY);

function cat(
  db: DB,
  ts: number,
  category: string,
  oi: number | null,
  subcategory = "",
): void {
  db.prepare(
    `INSERT INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, ?, 1, 1, 0, 0, ?)`,
  ).run(ts, category, subcategory, oi);
}

describe("readOiCatStack", () => {
  it("没有读数:空的", () => {
    expect(readOiCatStack(openDb(":memory:"))).toEqual({
      keys: [],
      hourly: null,
      daily: null,
      since: null,
      latest: null,
    });
  });

  it("层按最近一个整点排前 4,其余和没有品类的并成「其他」;二级品类加起来", () => {
    const db = openDb(":memory:");
    const t = D + 10 * H;
    cat(db, t, "Sports", 100, "NBA");
    cat(db, t, "Sports", 50, "NFL");
    cat(db, t, "Politics", 120);
    cat(db, t, "Crypto", 60);
    cat(db, t, "Economy", 30);
    cat(db, t, "Culture", 20);
    cat(db, t, "", 500); // 没有品类的再大也进「其他」
    cat(db, t, "Tech", null);
    // 早一个整点:Culture 那时更大,但层看的是最近一个整点。
    cat(db, t - H, "Culture", 900);
    cat(db, t - H, "Sports", 10);
    const s = readOiCatStack(db);
    expect(s.keys).toEqual(["Sports", "Politics", "Crypto", "Economy", null]);
    expect(s.hourly).toEqual({
      t0: t - H,
      step: H,
      values: [
        [10, 150],
        [0, 120],
        [0, 60],
        [0, 30],
        [900, 520],
      ],
    });
    expect(s.since).toBe(t - H);
    expect(s.latest).toEqual({ ts: t, total: 880, global: null });
  });

  it("整点没拍到是 null;拍到了但全没有 oi 也是 null;全站读数取 30 分钟以内最近的", () => {
    const db = openDb(":memory:");
    cat(db, D, "Sports", 10);
    cat(db, D + H, "Sports", null);
    cat(db, D + 3 * H, "Sports", 30);
    db.prepare(
      "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
    ).run(D + 3 * H - 600, 1_000, D);
    db.prepare(
      "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
    ).run(D + 3 * H + 1200, 2_000, D);
    db.prepare(
      "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, NULL, 5, ?)",
    ).run(D + 3 * H, D);
    const s = readOiCatStack(db);
    expect(s.hourly?.values).toEqual([
      [10, null, null, 30],
      [0, null, null, 0],
    ]);
    expect(s.latest).toEqual({ ts: D + 3 * H, total: 30, global: 1_000 });
  });

  it("全部:每个 UTC 日最后拍到的那个整点一格;一整天没拍到是 null", () => {
    const db = openDb(":memory:");
    cat(db, D + 2 * H, "Sports", 10);
    cat(db, D + 23 * H, "Sports", 20);
    cat(db, D + 2 * DAY + 5 * H, "Sports", 40);
    cat(db, D + 2 * DAY + 5 * H, "Crypto", 4);
    const s = readOiCatStack(db);
    expect(s.keys).toEqual(["Sports", "Crypto", null]);
    expect(s.daily).toEqual({
      t0: D,
      step: DAY,
      values: [
        [20, null, 40],
        [0, null, 4],
        [0, null, 0],
      ],
    });
    // 小时那一份只到 30 天,这里从第一个整点起。
    expect(s.hourly?.t0).toBe(D + 2 * H);
    expect(s.hourly?.values[0]).toHaveLength(2 * 24 + 4);
  });
});
