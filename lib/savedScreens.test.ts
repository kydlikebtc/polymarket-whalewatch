import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import { OPP_PRESETS } from "./opportunities";
import {
  deleteSavedScreen,
  listSavedScreens,
  saveSavedScreen,
} from "./savedScreens";
import {
  parseScreenParams,
  ruleDraftFromSearch,
  SCREEN_LIMIT,
  SCREEN_PRESETS,
  SCREEN_RULE_BLOCKED,
  screenHref,
  screenRuleHref,
} from "./savedScreensRules";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 保存的机会榜筛选(Y23 / T14)。

let db: DB;
afterEach(() => db?.close());

function user(d: DB, label: string): number {
  return Number(
    d.prepare("INSERT INTO users(label, created_at) VALUES(?, 1)").run(label)
      .lastInsertRowid,
  );
}

describe("saved screens storage", () => {
  it("creates, lists, renames and deletes a user's own screens", () => {
    db = openDb(":memory:");
    const a = user(db, "a");
    const b = user(db, "b");
    const s = saveSavedScreen(
      db,
      a,
      {
        name: " 政治 · 聪明钱 ",
        preset: "smartBuying",
        params: { cat: "Politics", min: 10_000, watch: false },
      },
      100,
    );
    expect(s).toMatchObject({
      name: "政治 · 聪明钱",
      preset: "smartBuying",
      params: { cat: "Politics", min: 10_000, watch: false },
      createdAt: 100,
      updatedAt: 100,
    });
    expect(listSavedScreens(db, a)).toHaveLength(1);
    expect(listSavedScreens(db, b)).toEqual([]);

    const renamed = saveSavedScreen(
      db,
      a,
      {
        id: s.id,
        name: "改个名",
        preset: "tailYield",
        params: { watch: true },
      },
      200,
    );
    expect(renamed).toMatchObject({
      id: s.id,
      name: "改个名",
      preset: "tailYield",
      params: { cat: null, min: 2_000, watch: true },
      createdAt: 100,
      updatedAt: 200,
    });
    // 别人的那条改不了,也删不了
    expect(() =>
      saveSavedScreen(db, b, { id: s.id, name: "x", preset: "follow" }),
    ).toThrow("这条筛选不存在");
    expect(deleteSavedScreen(db, b, s.id)).toBe(false);
    expect(deleteSavedScreen(db, a, s.id)).toBe(true);
    expect(listSavedScreens(db, a)).toEqual([]);
  });

  it("rejects the eleventh screen with a message and keeps renames working at the limit", () => {
    db = openDb(":memory:");
    const a = user(db, "a");
    const ids = Array.from(
      { length: SCREEN_LIMIT },
      (_, i) => saveSavedScreen(db, a, { name: `s${i}`, preset: "follow" }).id,
    );
    expect(() =>
      saveSavedScreen(db, a, { name: "one more", preset: "follow" }),
    ).toThrow(`最多保存 ${SCREEN_LIMIT} 条筛选`);
    expect(
      saveSavedScreen(db, a, { id: ids[0], name: "renamed", preset: "follow" })
        .name,
    ).toBe("renamed");
    // 另一个用户不受影响
    expect(
      saveSavedScreen(db, user(db, "b"), { name: "b1", preset: "follow" }).name,
    ).toBe("b1");
  });

  it("validates name and preset", () => {
    db = openDb(":memory:");
    const a = user(db, "a");
    expect(() =>
      saveSavedScreen(db, a, { name: "  ", preset: "follow" }),
    ).toThrow();
    expect(() =>
      saveSavedScreen(db, a, { name: "x".repeat(61), preset: "follow" }),
    ).toThrow();
    expect(() =>
      saveSavedScreen(db, a, { name: "x", preset: "nope" }),
    ).toThrow();
  });

  it("goes away with the account", () => {
    db = openDb(":memory:");
    const a = user(db, "a");
    const b = user(db, "b");
    saveSavedScreen(db, a, { name: "a1", preset: "follow" });
    saveSavedScreen(db, b, { name: "b1", preset: "follow" });
    db.prepare("DELETE FROM users WHERE id=?").run(a);
    expect(db.prepare("SELECT user_id FROM saved_screens").all()).toEqual([
      { user_id: b },
    ]);
  });

  it("skips rows whose preset this code does not know, and reads bad params as defaults", () => {
    db = openDb(":memory:");
    const a = user(db, "a");
    db.prepare(
      "INSERT INTO saved_screens(user_id,name,preset,params,created_at,updated_at) VALUES(?,?,?,?,1,1)",
    ).run(a, "future", "laterPreset", "{}");
    db.prepare(
      "INSERT INTO saved_screens(user_id,name,preset,params,created_at,updated_at) VALUES(?,?,?,?,1,1)",
    ).run(a, "broken", "follow", "{not json");
    expect(listSavedScreens(db, a)).toEqual([
      expect.objectContaining({
        name: "broken",
        params: { cat: null, min: 2_000, watch: false },
      }),
    ]);
  });

  it("opens on a steady database while another connection holds the write lock", () => {
    const dir = mkdtempSync(join(tmpdir(), "screens-schema-"));
    try {
      const file = join(dir, "db.sqlite");
      openDb(file).close();
      const writer = new Database(file);
      writer.prepare("BEGIN IMMEDIATE").run();
      try {
        db = openDb(file);
        expect(listSavedScreens(db, 1)).toEqual([]);
      } finally {
        writer.prepare("ROLLBACK").run();
        writer.close();
      }
    } finally {
      db?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("saved screen rules", () => {
  it("keeps the preset list in step with the opportunities page", () => {
    expect([...SCREEN_PRESETS]).toEqual([...OPP_PRESETS]);
  });

  it("parses params leniently", () => {
    expect(parseScreenParams({ cat: "all", min: 50_000, watch: true })).toEqual(
      { cat: null, min: 50_000, watch: true },
    );
    expect(
      parseScreenParams({ cat: " Sports ", min: 123, watch: "1" }),
    ).toEqual({ cat: "Sports", min: 2_000, watch: false });
    expect(parseScreenParams(null)).toEqual({
      cat: null,
      min: 2_000,
      watch: false,
    });
  });

  it("opens a screen with every filter written out", () => {
    expect(
      screenHref("tailYield", { cat: null, min: 2_000, watch: false }),
    ).toBe("/opportunities?p=tail-yield&cat=all&min=2000");
    expect(
      screenHref("smartBuying", { cat: "Politics", min: 10_000, watch: true }),
    ).toBe("/opportunities?p=smart-buying&cat=Politics&min=10000&watch=1");
  });

  it("maps two presets to rule drafts and greys out the other two with a reason", () => {
    const params = { cat: "Politics", min: 10_000 as const, watch: true };
    const buy = screenRuleHref({ name: "政治", preset: "smartBuying", params });
    expect(buy).toBe(
      "/me?tab=monitoring&from=screen&name=%E6%94%BF%E6%B2%BB&kinds=large%2Cconsensus&cats=Politics&min=10000",
    );
    const tail = screenRuleHref({
      name: "尾盘",
      preset: "tailYield",
      params: { ...params, cat: "other" },
    });
    expect(tail).toBe(
      "/me?tab=monitoring&from=screen&name=%E5%B0%BE%E7%9B%98&kinds=price_move&min=10000&dir=down",
    );
    for (const p of ["smartVsOutside", "follow"] as const) {
      expect(screenRuleHref({ name: "x", preset: p, params })).toBeNull();
      expect(SCREEN_RULE_BLOCKED[p]?.[0]).toBeTruthy();
    }
    // 表单读回来
    const kinds = ["large", "consensus", "price_move"];
    expect(
      ruleDraftFromSearch(new URL(`https://x${buy}`).searchParams, kinds),
    ).toEqual({
      name: "政治",
      kinds: ["large", "consensus"],
      categories: ["Politics"],
      minUsd: 10_000,
    });
    expect(
      ruleDraftFromSearch(new URL(`https://x${tail}`).searchParams, kinds),
    ).toEqual({
      name: "尾盘",
      kinds: ["price_move"],
      categories: [],
      minUsd: 10_000,
      moveDirection: "down",
    });
    // 别的地址不当预填;认不出的种类丢掉
    expect(
      ruleDraftFromSearch(
        new URLSearchParams("tab=monitoring&kind=price_cross"),
        kinds,
      ),
    ).toBeNull();
    expect(
      ruleDraftFromSearch(
        new URLSearchParams("from=screen&kinds=bogus"),
        kinds,
      ),
    ).toBeNull();
  });
});

describe("saved screen preset labels", () => {
  it("match the opportunities page dictionary", async () => {
    const { DICT_OPPORTUNITIES } = await import("./i18n/dict/opportunities");
    const { SCREEN_PRESET_LABEL } = await import("./savedScreensRules");
    for (const [zh, en] of Object.values(SCREEN_PRESET_LABEL))
      expect(DICT_OPPORTUNITIES[zh]).toBe(en);
  });
});
