import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetRateLimiter } from "../../../../../lib/apiGuard";
import { openDb } from "../../../../../lib/db";
import { setIndexFreshPublic } from "../../../../../lib/indices";
import { GET as embed } from "../../../../embed/index/[id]/route";
import { GET } from "./route";

// 指数的 CSV 和嵌入卡两条公开路由（T17）：短名可以带 .csv；没公开的指数和不认识的短名 404，
// 开关一打开马上能取（公开与否不进缓存）。

const saved = process.env.DASH_DB;
const dir = mkdtempSync(join(tmpdir(), "index-csv-"));

beforeAll(() => {
  process.env.DASH_DB = join(dir, "t.sqlite");
  const db = openDb(process.env.DASH_DB);
  try {
    const row = db.prepare(
      `INSERT INTO index_daily (index_id, scope, day, value, parts, version, frozen_at)
       VALUES (?, ?, '2026-12-15', ?, '{}', 1, 1797000000)`,
    );
    row.run("whale_net_inflow_v1", "site", 12345);
    row.run("smart_buy_share_v1", "cat:Sports", 0.4);
    row.run("fresh_longshot_bets_v1", "site", 2);
  } finally {
    db.close();
  }
});
afterAll(() => {
  process.env.DASH_DB = saved;
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => resetRateLimiter());

const csv = (id: string) =>
  GET(new Request(`http://localhost/api/dataset/index/${id}`), {
    params: Promise.resolve({ id }),
  });
const card = (id: string, q = "") =>
  embed(new Request(`http://localhost/embed/index/${id}${q}`), {
    params: Promise.resolve({ id }),
  });

describe("/api/dataset/index/{id}", () => {
  it("带不带 .csv 都行；文件名带短名；CC BY 4.0 在第一行", async () => {
    for (const id of ["whale-net-inflow", "whale-net-inflow.csv"]) {
      const res = await csv(id);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(res.headers.get("content-disposition")).toBe(
        'attachment; filename="whalewatch-index-whale-net-inflow.csv"',
      );
      const text = await res.text();
      expect(text.split("\n")[0]).toMatch(/CC BY 4\.0/);
      expect(text).toContain("2026-12-15,site,12345,");
    }
  });

  it("不认识的短名、没公开的指数 404；开关打开就能取", async () => {
    expect((await csv("nope")).status).toBe(404);
    expect((await csv("fresh-longshot-bets.csv")).status).toBe(404);
    const db = openDb(process.env.DASH_DB!);
    try {
      setIndexFreshPublic(db, true);
    } finally {
      db.close();
    }
    expect((await csv("fresh-longshot-bets.csv")).status).toBe(200);
    expect((await card("fresh-longshot-bets")).status).toBe(200);
  });
});

describe("/embed/index/{id}", () => {
  it("自包含 HTML、noindex；品类值用 ?category=，不认识的品类 404", async () => {
    const res = await card("smart-buy-share", "?category=sports&theme=dark");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const html = await res.text();
    expect(html).toContain("Smart-money buy share · Sports");
    expect((await card("smart-buy-share", "?category=Golf")).status).toBe(404);
    expect((await card("whale-net-inflow", "?category=Sports")).status).toBe(
      404,
    );
    expect((await card("nope")).status).toBe(404);
  });
});
