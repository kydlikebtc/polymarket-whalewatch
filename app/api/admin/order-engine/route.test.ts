import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 合单引擎的设置和状态卡：真库（临时文件），零上游，fetch 被换成一碰就报错的桩。
const saved = {
  dashDb: process.env.DASH_DB,
  publicReadonly: process.env.PUBLIC_READONLY,
  adminToken: process.env.ADMIN_TOKEN,
};
const dir = mkdtempSync(join(tmpdir(), "order-engine-admin-"));
process.env.DASH_DB = join(dir, "test.sqlite");
process.env.PUBLIC_READONLY = "1";
process.env.ADMIN_TOKEN = "test-admin-secret";
const upstream = vi.fn(() => {
  throw new Error("合单引擎的设置和读数不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
  process.env.PUBLIC_READONLY = saved.publicReadonly;
  process.env.ADMIN_TOKEN = saved.adminToken;
});

const { GET, POST } = await import("./route");
const { openDb } = await import("../../../../lib/db");
const { ORDER_ENGINE_KEY, ORDER_ENGINE_SINCE_KEY, ORDER_PUSH_PERIODS_KEY } =
  await import("../../../../lib/orders/config");

const ADMIN = { "x-admin-token": "test-admin-secret" };
const URL_ = "http://x/api/admin/order-engine";
const post = (body: unknown, headers: Record<string, string> = ADMIN) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
const configRow = (key: string) => {
  const db = openDb(process.env.DASH_DB as string);
  try {
    return (
      db.prepare("SELECT value FROM config WHERE key = ?").get(key) as
        | { value: string }
        | undefined
    )?.value;
  } finally {
    db.close();
  }
};

describe("/api/admin/order-engine", () => {
  it("没有令牌 401；空库给默认配置和一份空的状态卡", async () => {
    expect((await GET(new Request(URL_))).status).toBe(401);
    expect((await post({ enabled: false }, {})).status).toBe(401);
    const res = await GET(new Request(URL_, { headers: ADMIN }));
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.config).toEqual(j.defaults);
    expect(j.config).toMatchObject({
      enabled: true,
      push: "off",
      gapSec: 120,
      maxSpanSec: 600,
      floorUsd: 2000,
      // 全小单推送默认关（S17 验收 4）。
      smallOnlyPush: false,
      // 主口径默认逐笔（闸门 B 之后的开关）。
      mainBasis: "fill",
      // 建仓层并进拆单累计默认关。
      buildAccum: false,
    });
    expect(j.limits.gapSec).toEqual([10, 600]);
    expect(j.status.since).toBeNull();
    expect(j.status.days).toHaveLength(8);
    expect(j.status.live).toEqual({ openOrders: 0, activeChains: 0 });
    expect(j.status.gate).toMatchObject({
      window: "empty",
      verdict: "insufficient",
    });
    expect(j.status.lag24h.n).toBe(0);
    // 推送开关的确认框要的闸门 A 第 1 条，和近 24 小时的投递计数：空库都是没有读数。
    expect(j.gate1).toEqual({
      c1: { byCount: null, byUsd: null, gapSec: null, verdict: "insufficient" },
      fills: 0,
      reason: "empty",
      fullDays: 0,
      days: 7,
      maxMissing: 0.1,
    });
    // 全小单推送开关的确认框要的闸门 A 第 3 条：空库没有读数，按默认间隔算。
    expect(j.gate3).toEqual({
      c3: {
        gapSec: 120,
        smallOnly: 0,
        anchored: 0,
        ratio: null,
        verdict: "insufficient",
      },
      c1Pass: false,
      defaultGapSec: 120,
      smallOnlyMax: 0.3,
      reason: "empty",
      fullDays: 0,
      days: 7,
      maxMissing: 0.1,
    });
    expect(j.status.push).toEqual({
      opens: { sent: 0, folded: 0, failed: 0, waiting: 0, held: 0 },
      replies: { sent: 0, superseded: 0, failed: 0, waiting: 0 },
      edited: 0,
      discord: null,
    });
  });

  it("越界、类型不对、多余字段、最长时长短于间隔：400，什么都不写", async () => {
    for (const bad of [
      { gapSec: 5 },
      { floorUsd: 2000.5 },
      { enabled: "no" },
      { push: "yes" },
      { push: true },
      { rereadOnFire: "on" },
      { rereadSet: true },
      { smallOnlyPush: "on" },
      { smallOnlyPush: 1 },
      { mainBasis: "market" },
      { mainBasis: true },
      { buildAccum: "on" },
      { gapSec: 300, maxSpanSec: 200 },
    ]) {
      const res = await post(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json()).error).toBeTruthy();
    }
    expect(configRow(ORDER_ENGINE_KEY)).toBeUndefined();
  });

  it("保存：只改给了的几项，其余原样；关掉时删掉影子期起点，再打开写成那一刻；没碰上游", async () => {
    const db = openDb(process.env.DASH_DB as string);
    db.prepare("INSERT INTO config (key, value) VALUES (?, ?)").run(
      ORDER_ENGINE_SINCE_KEY,
      "1000",
    );
    db.close();
    const res = await post({ gapSec: 90, floorUsd: 5000 });
    expect(res.status).toBe(200);
    const j = await res.json();
    expect(j.config).toMatchObject({
      enabled: true,
      gapSec: 90,
      maxSpanSec: 600,
      floorUsd: 5000,
      trackHours: 24,
    });
    expect(JSON.parse(configRow(ORDER_ENGINE_KEY) as string).gapSec).toBe(90);
    expect(configRow(ORDER_ENGINE_SINCE_KEY)).toBe("1000");

    const off = await (await post({ enabled: false })).json();
    expect(off.config.enabled).toBe(false);
    expect(off.config.gapSec).toBe(90);
    expect(off.status.since).toBeNull();
    expect(configRow(ORDER_ENGINE_SINCE_KEY)).toBeUndefined();

    const before = Math.floor(Date.now() / 1000);
    const on = await (await post({ enabled: true })).json();
    expect(on.status.since).toBeGreaterThanOrEqual(before);
    const hist = (() => {
      const d = openDb(process.env.DASH_DB as string);
      try {
        return d
          .prepare("SELECT COUNT(*) AS n FROM config_history WHERE key = ?")
          .get(ORDER_ENGINE_KEY) as { n: number };
      } finally {
        d.close();
      }
    })();
    expect(hist.n).toBe(3);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("点名补读：没设过时跟着代码里的默认值；设过以后按设的值，别的保存不动它", async () => {
    const { DEFAULT_ORDER_ENGINE } =
      await import("../../../../lib/orders/config");
    const d = DEFAULT_ORDER_ENGINE.rereadOnFire;
    const db = openDb(process.env.DASH_DB as string);
    // P13 之前整份存下的一行：带着当时的默认值，没有 rereadSet。
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      ORDER_ENGINE_KEY,
      JSON.stringify({
        ...DEFAULT_ORDER_ENGINE,
        rereadOnFire: !d,
        rereadSet: undefined,
      }),
    );
    db.close();
    const old = await (await GET(new Request(URL_, { headers: ADMIN }))).json();
    expect(old.config).toMatchObject({ rereadOnFire: d, rereadSet: false });

    const set = await (await post({ rereadOnFire: !d })).json();
    expect(set.config).toMatchObject({ rereadOnFire: !d, rereadSet: true });
    expect(JSON.parse(configRow(ORDER_ENGINE_KEY) as string)).toMatchObject({
      rereadOnFire: !d,
      rereadSet: true,
    });
    const page = await (await post({ gapSec: 110 })).json();
    expect(page.config).toMatchObject({
      gapSec: 110,
      rereadOnFire: !d,
      rereadSet: true,
    });
    const back = await (await post({ rereadOnFire: d })).json();
    expect(back.config).toMatchObject({ rereadOnFire: d, rereadSet: true });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("合单推送：只在这里翻动；开着时 pushSince 是这一段的起点，关上收尾；页面的表单不带 push，保存不动它", async () => {
    const empty = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    expect(empty.config.push).toBe("off");
    expect(empty.status.pushSince).toBeNull();

    const before = Math.floor(Date.now() / 1000);
    const on = await (await post({ push: "on" })).json();
    expect(on.config.push).toBe("on");
    expect(on.status.pushSince).toBeGreaterThanOrEqual(before);
    const periods = JSON.parse(configRow(ORDER_PUSH_PERIODS_KEY) as string);
    expect(periods).toEqual([[on.status.pushSince, null]]);

    // 页面保存只带开关、间隔、最长时长、抓取下限：push 原样留着，时段不动。
    const page = await (
      await post({
        enabled: true,
        gapSec: 100,
        maxSpanSec: 600,
        floorUsd: 2000,
      })
    ).json();
    expect(page.config).toMatchObject({ push: "on", gapSec: 100 });
    expect(page.status.pushSince).toBe(on.status.pushSince);

    // 关掉引擎也就关掉了合单推送：时段收尾，pushSince 回到 null，push 这一项原样存着。
    const engineOff = await (await post({ enabled: false })).json();
    expect(engineOff.config.push).toBe("on");
    expect(engineOff.status.pushSince).toBeNull();
    const closed = JSON.parse(configRow(ORDER_PUSH_PERIODS_KEY) as string);
    expect(closed).toHaveLength(1);
    expect(closed[0][1]).toBeGreaterThanOrEqual(on.status.pushSince);

    // 再打开引擎：新开一段；push 关上：这一段收尾。
    const again = await (await post({ enabled: true })).json();
    expect(again.status.pushSince).toBeGreaterThanOrEqual(before);
    expect(
      JSON.parse(configRow(ORDER_PUSH_PERIODS_KEY) as string),
    ).toHaveLength(2);
    const off = await (await post({ push: "off" })).json();
    expect(off.config.push).toBe("off");
    expect(off.status.pushSince).toBeNull();
    expect(
      JSON.parse(configRow(ORDER_PUSH_PERIODS_KEY) as string).every(
        ([, to]: [number, number | null]) => to != null,
      ),
    ).toBe(true);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("全小单推送（S17）：只提交这一项就只改这一项；页面保存不带它，原样留着", async () => {
    const before = await (
      await GET(new Request(URL_, { headers: ADMIN }))
    ).json();
    const on = await (await post({ smallOnlyPush: true })).json();
    expect(on.config).toEqual({ ...before.config, smallOnlyPush: true });
    expect(on.gate3.c3.gapSec).toBe(120);
    const page = await (
      await post({
        enabled: true,
        gapSec: 120,
        maxSpanSec: 600,
        floorUsd: 2000,
      })
    ).json();
    expect(page.config.smallOnlyPush).toBe(true);
    const off = await (await post({ smallOnlyPush: false })).json();
    expect(off.config).toEqual({ ...page.config, smallOnlyPush: false });
    expect(
      JSON.parse(configRow(ORDER_ENGINE_KEY) as string).smallOnlyPush,
    ).toBe(false);
  });

  it("主口径：只认 fill、order，只改这一项，能切回", async () => {
    const on = await (await post({ mainBasis: "order" })).json();
    expect(on.config.mainBasis).toBe("order");
    expect(on.config.push).toBe("off");
    expect(JSON.parse(configRow(ORDER_ENGINE_KEY) as string).mainBasis).toBe(
      "order",
    );
    const back = await (await post({ mainBasis: "fill" })).json();
    expect(back.config.mainBasis).toBe("fill");
  });

  it("建仓层并进拆单累计：只认 true、false，只改这一项，能关回去", async () => {
    const on = await (await post({ buildAccum: true })).json();
    expect(on.config.buildAccum).toBe(true);
    expect(on.config.push).toBe("off");
    expect(JSON.parse(configRow(ORDER_ENGINE_KEY) as string).buildAccum).toBe(
      true,
    );
    const off = await (await post({ buildAccum: false })).json();
    expect(off.config.buildAccum).toBe(false);
  });
});
