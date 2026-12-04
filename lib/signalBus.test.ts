import { describe, it, expect } from "vitest";
import { openDb, type DB } from "./db";
import { createBusDef, matchedDefs, listBusDefs } from "./busDefs";
import {
  ORDER_EVENTS_END,
  ORDER_EVENTS_T,
  ORDER_EVENTS_WALLET,
  ORDER_REWRITE_END,
  ORDER_REWRITE_FEED,
  runOrderEvents,
} from "./orders/fixtures/orderEvents";
import {
  ORDER_EVENT_COLUMNS,
  orderEventKey,
  orderObjects,
  type OrderEventRow,
} from "./orders/object";
import { recordAlert } from "./seen";
import {
  BUS_TYPES,
  DEFAULT_BUS_SETTINGS,
  getBusSettings,
  getBusSignals,
  projectBusSignals,
  setBusSettings,
  type BusSettings,
} from "./signalBus";

const NOW = Math.floor(Date.UTC(2026, 7, 17, 12) / 1000);

function whaleAlert(
  db: DB,
  key: string,
  usd: number,
  ts: number,
  type = "large",
) {
  recordAlert(
    db,
    type,
    key,
    JSON.stringify({
      proxyWallet: "0xa",
      conditionId: "0xc1",
      title: "Chiefs win?",
      outcome: "Yes",
      side: "BUY",
      size: usd,
      price: 1,
      slug: "chiefs",
      eventSlug: "sb",
    }),
    ts,
  );
}

// 源告警的载荷是 `JSON.stringify({...g, params})`(lib/consensus.ts)——
// 整个 ConsensusGroup 平铺进去,`wallets` 一直都在。这里照着它的真实形状造,
// 包括 `avgBuyPrice` 这个只在源侧存在的历史字段名。
//
// **组级** `avgBuyPrice` 与钱包级同名但不同义:它是 USD 加权
// (`totalNetUsd / Σ(netUsd / avgBuyPrice)`,见 lib/consensus.ts),不是算术
// 平均 —— 按本 fixture 的数字约为 0.413。投影只搬不算,故这里取定值:要测
// 的是「搬运忠实」,加权算法本身归 consensus.test.ts 管。
function consensusAlert(db: DB, n: number, ts: number) {
  recordAlert(
    db,
    "consensus",
    `consensus:0xc2:Yes:${n}`,
    JSON.stringify({
      conditionId: "0xc2",
      title: "Fed cut?",
      outcome: "Yes",
      walletCount: n,
      totalNetUsd: 92000,
      avgBuyPrice: 0.413,
      wallets: [
        { wallet: "0xbb", netUsd: 60000, avgBuyPrice: 0.4, score: 91 },
        { wallet: "0xcc", netUsd: 32000, avgBuyPrice: 0.44, score: 83 },
      ],
    }),
    ts,
  );
}

describe("BUS_TYPES", () => {
  it("注册表与默认设置一一对应(漏一个=该类型永远开不了)", () => {
    expect(BUS_TYPES.map((t) => t.type).sort()).toEqual(
      Object.keys(DEFAULT_BUS_SETTINGS).sort(),
    );
    for (const t of BUS_TYPES) {
      expect(t.label.length).toBeGreaterThan(0);
      expect(t.hint.length).toBeGreaterThan(0);
    }
  });
  it("已实现的类型标 available,未落库的标为待接入(UI 据此禁用开关)", () => {
    const impl = BUS_TYPES.filter((t) => t.available).map((t) => t.type);
    expect(impl.sort()).toEqual(["consensus", "discovery", "large", "order"]);
  });
});

describe("getBusSettings / setBusSettings", () => {
  it("默认全关 —— 新能力不该在运营者不知情时就往订阅方推数据", () => {
    expect(getBusSettings(openDb(":memory:"))).toEqual(DEFAULT_BUS_SETTINGS);
    for (const v of Object.values(DEFAULT_BUS_SETTINGS)) {
      expect(v.enabled).toBe(false);
    }
  });
  it("往返读写,坏 JSON 回落默认", () => {
    const db = openDb(":memory:");
    const next: BusSettings = {
      ...DEFAULT_BUS_SETTINGS,
      large: { enabled: true, minUsd: 100_000 },
    };
    setBusSettings(db, next);
    expect(getBusSettings(db).large).toEqual({
      enabled: true,
      minUsd: 100_000,
    });
    db.prepare(
      "INSERT OR REPLACE INTO config (key, value) VALUES ('bus_signal_settings','oops{')",
    ).run();
    expect(getBusSettings(db)).toEqual(DEFAULT_BUS_SETTINGS);
  });
  it("真实变更才写 config_history", () => {
    const db = openDb(":memory:");
    const n = () =>
      (
        db
          .prepare(
            "SELECT COUNT(*) AS n FROM config_history WHERE key='bus_signal_settings'",
          )
          .get() as { n: number }
      ).n;
    const s: BusSettings = {
      ...DEFAULT_BUS_SETTINGS,
      large: { enabled: true, minUsd: 50_000 },
    };
    setBusSettings(db, s);
    expect(n()).toBe(1);
    setBusSettings(db, s);
    expect(n()).toBe(1);
  });
});

describe("projectBusSignals", () => {
  it("无启用信号定义的类型不写入总线(省表也省投递配额)", () => {
    const db = openDb(":memory:");
    whaleAlert(db, "a", 200_000, NOW - 60);
    expect(projectBusSignals(db, NOW).written).toBe(0);
    expect(getBusSignals(db, { nowSec: NOW }).length).toBe(0);
  });

  it("大单:按各自阈值投影,低于阈值的不进总线", () => {
    const db = openDb(":memory:");
    createBusDef(db, {
      sourceType: "large",
      label: "默认",
      threshold: 100_000,
    });
    whaleAlert(db, "big", 200_000, NOW - 60);
    whaleAlert(db, "small", 20_000, NOW - 50);
    expect(projectBusSignals(db, NOW).written).toBe(1);
    const rows = getBusSignals(db, { nowSec: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceType: "large",
      title: "Chiefs win?",
    });
    expect(rows[0].payload).toMatchObject({ usd: 200_000, outcome: "Yes" });
  });

  it("幂等:同一告警投影两次只留一行", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "large", label: "默认", threshold: 10_000 });
    whaleAlert(db, "a", 50_000, NOW - 60);
    expect(projectBusSignals(db, NOW).written).toBe(1);
    expect(projectBusSignals(db, NOW).written).toBe(0);
    expect(getBusSignals(db, { nowSec: NOW })).toHaveLength(1);
  });

  it("共识:按最少钱包数阈值过滤", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "consensus", label: "默认", threshold: 3 });
    consensusAlert(db, 2, NOW - 100);
    consensusAlert(db, 4, NOW - 50);
    expect(projectBusSignals(db, NOW).written).toBe(1);
    expect(getBusSignals(db, { nowSec: NOW })[0].payload).toMatchObject({
      walletCount: 4,
    });
  });

  it("发现:新入池的白名单成员进总线", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "discovery", label: "默认", threshold: 60 });
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist, source, updated_at) VALUES (?,?,?,?,?)",
    ).run("0xnew", 88, 1, "discovered:splitter", NOW - 100);
    db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist, source, updated_at) VALUES (?,?,?,?,?)",
    ).run("0xweak", 40, 1, "discovered:echo", NOW - 90);
    expect(projectBusSignals(db, NOW).written).toBe(1);
    expect(getBusSignals(db, { nowSec: NOW })[0].payload).toMatchObject({
      address: "0xnew",
      score: 88,
    });
  });

  it("只投影窗口内的新事件(不把历史一次性灌进总线)", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "large", label: "默认", threshold: 10_000 });
    whaleAlert(db, "ancient", 99_000, NOW - 30 * 86400);
    whaleAlert(db, "fresh", 99_000, NOW - 60);
    expect(projectBusSignals(db, NOW).written).toBe(1);
    // 进总线的是窗口内那条(按 emittedAt 判定;dedupKey 是 alert:<id>)。
    expect(getBusSignals(db, { nowSec: NOW })[0].emittedAt).toBe(NOW - 60);
  });

  it("只读本地表 —— 投影期间不得有任何上游请求", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "large", label: "默认", threshold: 10_000 });
    whaleAlert(db, "a", 50_000, NOW - 60);
    const origFetch = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (() => {
      called++;
      throw new Error("投影层不该发起网络请求");
    }) as typeof fetch;
    try {
      projectBusSignals(db, NOW);
    } finally {
      globalThis.fetch = origFetch;
    }
    expect(called).toBe(0);
  });
});

// --- bus[] 的字段丰富度对齐 active[](2026-08-19)-----------------------------
//
// 此前 bus[] 只有 6 个顶层字段 + 一个 `payload: Record<string, unknown>` 黑盒,
// 而 payload 的形状随 sourceType 变:同一个「这笔多少钱」在 large 里叫 `usd`、
// 在 consensus 里叫 `totalNetUsd`,消费方必须先 switch 类型才知道读哪个键;
// 分类(category/subcategory)则完全没有,想按赛道过滤根本做不到。
//
// 现在归一后的字段提升到顶层、与 active[] 同名同义,payload 原样保留 ——
// additive,老消费方零改动。

function seedAllTypes() {
  const db = openDb(":memory:");
  db.prepare(
    "INSERT INTO event_category (event_slug, category, subcategory, fetched_at) VALUES ('sb','Sports','NFL',?)",
  ).run(NOW);
  createBusDef(db, { sourceType: "large", label: "默认", threshold: 10_000 });
  createBusDef(db, { sourceType: "consensus", label: "默认", threshold: 2 });
  createBusDef(db, { sourceType: "discovery", label: "默认", threshold: 60 });
  whaleAlert(db, "w1", 200_000, NOW - 60);
  consensusAlert(db, 3, NOW - 50);
  db.prepare(
    "INSERT INTO smart_wallets (address, score, source, is_whitelist, updated_at) VALUES ('0xdead', 88, 'leaderboard', 1, ?)",
  ).run(NOW - 40);
  projectBusSignals(db, NOW);
  return db;
}

const pick = (db: DB, t: string) =>
  getBusSignals(db, { nowSec: NOW }).find((r) => r.sourceType === t)!;

describe("bus[] 顶层字段与 active[] 同名同义", () => {
  it("large:usd→netUsd、price→avgPrice、单笔的 walletCount 恒为 1", () => {
    const db = seedAllTypes();
    const r = pick(db, "large");
    expect(r.netUsd).toBe(200_000);
    expect(r.avgPrice).toBe(1);
    // 一笔成交就是一个钱包 —— 给出 1 而非 null,消费方不必为 large 写特例。
    expect(r.walletCount).toBe(1);
    expect(r.outcome).toBe("Yes");
    expect(r.slug).toBe("chiefs");
    expect(r.eventSlug).toBe("sb");
    db.close();
  });

  it("consensus:totalNetUsd→netUsd,walletCount 原样透传", () => {
    const db = seedAllTypes();
    const r = pick(db, "consensus");
    // 同一个语义在两个类型里必须叫同一个名字 —— 这正是要消灭的东西。
    expect(r.netUsd).toBe(92_000);
    expect(r.walletCount).toBe(3);
    expect(r.outcome).toBe("Yes");
    db.close();
  });

  it("discovery 没有市场:市场字段一律 null,结构不变形", () => {
    const db = seedAllTypes();
    const r = pick(db, "discovery");
    // 结构统一 = 消费方一套解析走到底,不必按类型分支判断字段在不在。
    expect(r.conditionId).toBeNull();
    expect(r.slug).toBeNull();
    expect(r.eventSlug).toBeNull();
    expect(r.category).toBeNull();
    expect(r.outcome).toBeNull();
    expect(r.netUsd).toBeNull();
    // 但它自己的信息仍在 payload 里,一个不少。
    expect(r.payload.address).toBe("0xdead");
    expect(r.payload.score).toBe(88);
    db.close();
  });

  it("分类由 eventSlug join event_category 补上 —— 此前 bus[] 完全没有", () => {
    const db = seedAllTypes();
    const r = pick(db, "large");
    expect(r.category).toBe("Sports");
    expect(r.subcategory).toBe("NFL");
    db.close();
  });

  it("查不到分类的事件给 null,不炸也不留空串", () => {
    const db = seedAllTypes();
    // consensus 的 eventSlug 在载荷里就没有 → 无从 join。
    const r = pick(db, "consensus");
    expect(r.category).toBeNull();
    expect(r.subcategory).toBeNull();
    db.close();
  });

  it("payload 原样保留 —— 读 payload.usd 的老消费方零改动", () => {
    const db = seedAllTypes();
    const r = pick(db, "large");
    expect(r.payload.usd).toBe(200_000);
    expect(r.payload.price).toBe(1);
    expect(r.payload.slug).toBe("chiefs");
    db.close();
  });
});

// --- wallets:钱包明细补齐(2026-08-21)---------------------------------------
//
// 上一批把身份/方向/金额三组字段对齐了 active[],停在了「谁买的」前面:视图
// (§9.1)早有 `wallets`,bus[] 却只给一个 walletCount 数字 —— 消费方想知道
// 是哪几个钱包、各自成本多少,只能回头再查一次。
//
// 而数据一直都在:large 的 `payload.wallet` 从批次 A 起就写着(历史行全有),
// consensus 的源告警载荷平铺了整个 ConsensusGroup(含 wallets[])—— 只是投影
// 时那把白名单钥匙没带上它。

describe("bus[] 的体育相位(2026-11-04,U13)", () => {
  // seedAllTypes 的大单在 0xc1(事件 sb = Sports·NFL),时刻 NOW - 60。
  const putMeta = (db: DB, cid: string, gameStartTime: string | null) =>
    db
      .prepare(
        "INSERT OR REPLACE INTO market_meta (condition_id, meta_json, fetched_at) VALUES (?, ?, 1)",
      )
      .run(cid, JSON.stringify({ conditionId: cid, v: 4, gameStartTime }));

  it("体育市场按 emittedAt 判:开赛前是 pregame,带上开赛时刻", () => {
    const db = seedAllTypes();
    // 2026-08-17 15:00 UTC,大单之后 3 小时开赛。
    putMeta(db, "0xc1", "2026-08-17 15:00:00+00");
    const r = pick(db, "large");
    expect(r.gamePhase).toBe("pregame");
    expect(r.gameStartTs).toBe(Math.floor(Date.UTC(2026, 7, 17, 15) / 1000));
    db.close();
  });

  it("开赛之后是 inplay", () => {
    const db = seedAllTypes();
    putMeta(db, "0xc1", "2026-08-17 11:00:00+00");
    expect(pick(db, "large").gamePhase).toBe("inplay");
    db.close();
  });

  it("没缓存开赛时刻、非体育、没有市场的行:两个字段都是 null", () => {
    const db = seedAllTypes();
    // 0xc2(共识,事件分类没缓存、也没有费率类型)带了开赛时刻也不标。
    putMeta(db, "0xc2", "2026-08-17 15:00:00+00");
    for (const t of ["large", "consensus", "discovery"]) {
      const r = pick(db, t);
      expect(r.gamePhase).toBeNull();
      expect(r.gameStartTs).toBeNull();
    }
    db.close();
  });
});

describe("bus[] 的 wallets —— 与 active[] 的钱包明细同名同义", () => {
  it("large:一笔成交合成单元素明细,与 active[] 的 heavy 同一形状", () => {
    const db = seedAllTypes();
    const r = pick(db, "large");
    // walletCount 恒 1 的那条纪律在这里长出对应的明细:数字与列表不能打架。
    expect(r.wallets).toEqual([
      { wallet: "0xa", netUsd: 200_000, avgPrice: 1 },
    ]);
    db.close();
  });

  it("consensus:源告警的 wallets[] 全量透出,avgBuyPrice 归一为 avgPrice", () => {
    const db = seedAllTypes();
    const r = pick(db, "consensus");
    // 同一个「他的成本」在源侧叫 avgBuyPrice、在 active[] 里叫 avgPrice ——
    // 归一到 active[] 那个名字,一套解析器才吃得下两个 feed。
    expect(r.wallets).toEqual([
      { wallet: "0xbb", netUsd: 60_000, avgPrice: 0.4 },
      { wallet: "0xcc", netUsd: 32_000, avgPrice: 0.44 },
    ]);
    // 顺序即信息:源侧已按净买降序,透出时不得重排。
    expect(r.wallets![0].netUsd).toBeGreaterThan(r.wallets![1].netUsd);
    db.close();
  });

  it("discovery 没有仓位:wallets 为 null,不拿地址合成假条目", () => {
    const db = seedAllTypes();
    const r = pick(db, "discovery");
    // 它只有「谁进池了」,没有净买没有均价 —— 合成一条两字段恒 null 的明细
    // 是在编造语义。地址仍在 payload.address 里,一个不少。
    expect(r.wallets).toBeNull();
    expect(r.payload.address).toBe("0xdead");
    db.close();
  });

  it("投影只带走三个字段 —— 源侧 ConsensusWallet 的其余字段不进载荷", () => {
    const db = seedAllTypes();
    const r = pick(db, "consensus");
    // 投影层是白名单挑选而非原样 spread:内部类型加字段不该静默变成 API 变化
    // (这正是当初 wallets 被漏掉的那把锁,补的时候不能把锁拆了)。
    const raw = (r.payload.wallets as Record<string, unknown>[])[0];
    expect(Object.keys(raw).sort()).toEqual([
      "avgBuyPrice",
      "netUsd",
      "wallet",
    ]);
    expect(raw.score).toBeUndefined();
    db.close();
  });

  it("载荷里没有钱包信息的老事件给 null —— 空数组会谎称「零个钱包」", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "consensus", label: "默认", threshold: 2 });
    // 2026-08-21 之前投影入账的 consensus 行:载荷里没有 wallets。
    recordAlert(
      db,
      "consensus",
      "consensus:0xold:Yes:2",
      JSON.stringify({
        conditionId: "0xold",
        title: "老事件",
        outcome: "Yes",
        walletCount: 2,
        totalNetUsd: 50_000,
      }),
      NOW - 30,
    );
    projectBusSignals(db, NOW);
    const r = pick(db, "consensus");
    expect(r.walletCount).toBe(2);
    expect(r.wallets).toBeNull();
    db.close();
  });
});

// --- avgPrice:consensus 的成本基准补齐(2026-08-21)---------------------------
//
// 上两批把身份/方向/金额/钱包明细都对齐了 active[],唯独顶层 `avgPrice` 还是
// 「large 专属」:读取侧只认 `payload.price`,而 consensus 的投影载荷从来没写
// 过任何价格字段 —— 于是 consensus 事件的 avgPrice 恒为 null。
//
// 这不是「该类型没有这个概念」。源侧 ConsensusGroup 一直带着组级
// `avgBuyPrice`(USD 加权,lib/consensus.ts),active[] 的 foldConsensus 也一直
// 在用它(lib/signalFeed.ts)—— 只是投影那把白名单钥匙又漏了一格,和上一批漏
// `wallets` 是同一个漏勺。
//
// 代价不止「少个字段」:docs/signals-api.md 把 avgPrice 定义为**追高闸门**的
// 分母(实时价 − 成本 > 10¢ 就别跟),而 consensus 恰恰是最需要它的信号。缺了
// 它,消费方只能自己从 wallets[] 重算 —— 多半会算成算术平均,口径静默分叉。

describe("bus[] 的 avgPrice —— consensus 也要有成本基准", () => {
  it("consensus:组级 avgBuyPrice 归一为顶层 avgPrice,与 active[] 同源同值", () => {
    const db = seedAllTypes();
    const r = pick(db, "consensus");
    // active[] 的 foldConsensus 读的就是这个 `p.avgBuyPrice`(lib/signalFeed.ts)
    // —— 两个 feed 同名同义,靠的是读同一个源字段,不是各算各的。
    expect(r.avgPrice).toBe(0.413);
    db.close();
  });

  it("组级 avgPrice 是 USD 加权,不等于 wallets[] 的算术平均", () => {
    const db = seedAllTypes();
    const r = pick(db, "consensus");
    // 这条钉的是「为什么必须从源侧搬,不能让消费方自己算」:算术平均是 0.42,
    // 加权是 0.413 —— 差 0.7¢。追高闸门红线才 10¢,7% 的口径差不是噪声。
    const arithmetic =
      r.wallets!.reduce((s, w) => s + w.avgPrice, 0) / r.wallets!.length;
    expect(arithmetic).toBeCloseTo(0.42, 10);
    // 先钉「是个数」:少了这句,avgPrice 为 null 时 not.toBe(0.42) 照样通过 ——
    // 一条在修复前后都绿的断言等于没写。
    expect(typeof r.avgPrice).toBe("number");
    expect(r.avgPrice).not.toBe(arithmetic);
    db.close();
  });

  it("payload 里也留一份 avgBuyPrice —— additive,顶层归一不夺走原名", () => {
    const db = seedAllTypes();
    const r = pick(db, "consensus");
    // 与 usd/totalNetUsd、wallets[].avgBuyPrice 同一条纪律:载荷保留源侧原名,
    // 归一只发生在顶层。
    expect(r.payload.avgBuyPrice).toBe(0.413);
    db.close();
  });

  it("large 不受影响:仍读 payload.price,不被 avgBuyPrice 的回退抢走", () => {
    const db = seedAllTypes();
    expect(pick(db, "large").avgPrice).toBe(1);
    db.close();
  });

  it("载荷里没有价格的老事件给 null —— 补不出来就别编", () => {
    const db = openDb(":memory:");
    createBusDef(db, { sourceType: "consensus", label: "默认", threshold: 2 });
    // 2026-08-21 之前入账的行:载荷里既没有 price 也没有 avgBuyPrice。
    // 投影是一次性快照,读取侧再聪明也补不出来 —— 给 0 会被当成「1¢ 都不到
    // 的成本」,那是彻底的谎报。
    recordAlert(
      db,
      "consensus",
      "consensus:0xold:Yes:2",
      JSON.stringify({
        conditionId: "0xold",
        title: "老事件",
        outcome: "Yes",
        walletCount: 2,
        totalNetUsd: 50_000,
      }),
      NOW - 30,
    );
    projectBusSignals(db, NOW);
    expect(pick(db, "consensus").avgPrice).toBeNull();
    db.close();
  });

  it("discovery 没有仓位:avgPrice 仍为 null", () => {
    const db = seedAllTypes();
    expect(pick(db, "discovery").avgPrice).toBeNull();
    db.close();
  });
});

// --- 合单事件(order,拆单聚合 S21)--------------------------------------------
//
// 一个钱包按轮跑出五种合单事件(lib/orders/fixtures/orderEvents.ts):一个事件一行,载荷
// 就是合单对象;门槛 minUsd 比的是事件那一刻的链累计。

describe("bus[] 的合单事件(order)", () => {
  const END = ORDER_EVENTS_END;

  async function orderDb(threshold?: number) {
    const db = openDb(":memory:");
    await runOrderEvents(db);
    if (threshold != null) {
      createBusDef(db, { sourceType: "order", label: "默认", threshold });
    }
    return db;
  }

  const objects = (db: DB) =>
    orderObjects(
      db,
      db
        .prepare(`SELECT ${ORDER_EVENT_COLUMNS} FROM order_events ORDER BY id`)
        .all() as OrderEventRow[],
    );

  it("默认关:没有启用的 order 定义就不进总线", async () => {
    const db = await orderDb();
    expect(projectBusSignals(db, END).written).toBe(0);
    expect(getBusSignals(db, { nowSec: END })).toEqual([]);
  });

  it("门槛默认 10 万美元,比的是事件那一刻的链累计", async () => {
    const db = await orderDb(DEFAULT_BUS_SETTINGS.order.minUsd as number);
    expect(DEFAULT_BUS_SETTINGS.order).toEqual({
      enabled: false,
      minUsd: 100_000,
    });
    const r = projectBusSignals(db, END);
    // 链累计到 14 万之后的四个事件:加码、第二张收单、撤退、卖出那张收单。
    expect(r.byType).toEqual({ order: 4 });
    const rows = getBusSignals(db, { nowSec: END }).reverse();
    expect(rows.map((x) => x.dedupKey)).toEqual([
      "order:1:add:0",
      "order:1:final:1",
      "order:1:exit:0",
      "order:1:final:2",
    ]);
    for (const x of rows) expect(x.netUsd).toBe(140_000);
  });

  it("一个事件一行:去重键是幂等键,载荷就是合单对象,通用字段照填", async () => {
    const db = await orderDb(10_000);
    projectBusSignals(db, END);
    const all = objects(db);
    const rows = getBusSignals(db, { nowSec: END }).reverse();
    expect(rows).toHaveLength(all.length);
    rows.forEach((row, i) => {
      const o = all[i];
      expect(row.sourceType).toBe("order");
      expect(row.dedupKey).toBe(orderEventKey(o));
      expect(row.payload).toEqual(o);
      expect(row.emittedAt).toBe(o.at);
      expect(row.conditionId).toBe(o.market.conditionId);
      expect(row.title).toBe(o.market.title);
      expect(row.slug).toBe(o.market.slug);
      expect(row.eventSlug).toBe(o.market.eventSlug);
      expect(row.outcome).toBe(o.market.outcome);
      expect(row.outcomeIndex).toBe(o.market.outcomeIndex);
      expect(row.asset).toBe(o.market.asset);
      expect(row.netUsd).toBe(o.chain.usd);
      expect(row.avgPrice).toBe(o.chain.vwap);
      expect(row.walletCount).toBe(1);
      expect(row.wallets).toEqual([
        {
          wallet: ORDER_EVENTS_WALLET,
          netUsd: o.chain.usd,
          avgPrice: o.chain.vwap,
        },
      ]);
    });
    // 全小单的链也进(smallOnly 写在合单对象里)。
    expect(rows.at(-1)!.payload).toMatchObject({
      event: "final",
      order: { smallOnly: true },
    });
  });

  it("投影两次只留一行", async () => {
    const db = await orderDb(10_000);
    const first = projectBusSignals(db, END).written;
    expect(first).toBeGreaterThan(0);
    expect(projectBusSignals(db, END).written).toBe(0);
  });

  it("只看最近一小时,不把历史一次性灌进总线", async () => {
    const db = await orderDb(10_000);
    // 一小时后:只剩最后几分钟写下的事件还在窗口里。
    const later = ORDER_EVENTS_T + 3600 + 3000;
    projectBusSignals(db, later);
    const keys = getBusSignals(db, { nowSec: later }).map((r) => r.dedupKey);
    expect(keys.sort()).toEqual(["order:7:final:0", "order:7:open:0"]);
  });

  it("定义级路由:比较值是链累计", async () => {
    const db = await orderDb(10_000);
    createBusDef(db, { sourceType: "order", label: "大", threshold: 120_000 });
    projectBusSignals(db, END);
    const defs = listBusDefs(db);
    const big = defs.find((d) => d.label === "大")!;
    const rows = getBusSignals(db, { nowSec: END });
    const hits = rows.filter((r) =>
      matchedDefs(defs, r.sourceType, r.payload).some((d) => d.id === big.id),
    );
    expect(hits).toHaveLength(4);
  });

  it("原有类型不受影响:同一个库里 large 照旧一笔成交一行", async () => {
    const db = await orderDb(10_000);
    createBusDef(db, { sourceType: "large", label: "默认", threshold: 10_000 });
    const r = projectBusSignals(db, END);
    // 逐笔规则记下的大单(本地成交流里 1 万美元以上、在一小时窗口里的那些)照旧进。
    expect(r.byType.large).toBeGreaterThan(0);
    const large = getBusSignals(db, { nowSec: END }).filter(
      (x) => x.sourceType === "large",
    );
    for (const x of large) {
      expect(x.dedupKey).toMatch(/^alert:\d+$/);
      expect(x.payload.wallet).toBe(ORDER_EVENTS_WALLET);
    }
  });

  it("延迟视图看不到基准时刻之后的事件", async () => {
    const db = await orderDb(10_000);
    projectBusSignals(db, END);
    const cut = ORDER_EVENTS_T + 1000;
    const rows = getBusSignals(db, { nowSec: cut });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.emittedAt).toBeLessThanOrEqual(cut);
    expect(rows.map((r) => r.dedupKey)).not.toContain("order:4:flip:0");
  });

  // 推送开着时还没推出去的加码会原地换成新的累计(lib/orders/follow.ts,§25 的例外)。投影每 5 分钟
  // 一次,读到的是投影那一刻的样子;投影过之后再换,那一行不跟着变。实时流几秒内就读,所以两边可能
  // 各是一份。
  it("原地换掉的加码:投影读投影那一刻的样子,投影过之后再换不跟着变", async () => {
    const ADD = "order:1:add:0";
    const run = async (projectAt: number | null) => {
      const db = openDb(":memory:");
      createBusDef(db, {
        sourceType: "order",
        label: "默认",
        threshold: 10_000,
      });
      let done = false;
      await runOrderEvents(db, {
        live: true,
        feed: ORDER_REWRITE_FEED,
        until: ORDER_REWRITE_END,
        onRound: (now) => {
          if (!done && projectAt != null && now >= projectAt) {
            projectBusSignals(db, now);
            done = true;
          }
        },
      });
      projectBusSignals(db, ORDER_REWRITE_END);
      const row = getBusSignals(db, { nowSec: ORDER_REWRITE_END }).find(
        (r) => r.dedupKey === ADD,
      )!;
      const now = objects(db).find((o) => orderEventKey(o) === ADD)!;
      return { row, now };
    };
    // 换之前投影过:总线里是换之前那份,库里已经换了。
    const early = await run(ORDER_EVENTS_T + 200);
    expect(early.row.payload).toMatchObject({ orderId: 2, tier: 25_000 });
    expect(early.row.netUsd).toBe(30_000);
    expect(early.now).toMatchObject({ orderId: 3, tier: 50_000 });
    expect(early.row.emittedAt).toBeLessThan(early.now.at);
    // 换之后才投影:总线里就是换之后那份。
    const late = await run(null);
    expect(late.row.payload).toEqual(late.now);
    expect(late.row.netUsd).toBe(90_000);
    expect(late.row.emittedAt).toBe(late.now.at);
  });
});
