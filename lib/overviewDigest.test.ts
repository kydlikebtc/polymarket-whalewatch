import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { listDiscordEvents } from "./discordEvents";
import { FLOW_BUCKET } from "./flowBuckets";
import {
  matchWatchRule,
  type NotificationEvent,
  type WatchRule,
} from "./notifications";
import {
  buildOverviewDigest,
  composeOverviewMessage,
  composeOverviewPlain,
  currentOverviewDigest,
  OVERVIEW_LABEL,
  OVERVIEW_MOVER_MIN_VOL24_USD,
  OVERVIEW_POST_DELAY_SEC,
  OVERVIEW_POST_GRACE_SEC,
  OVERVIEW_RETRY_SEC,
  OVERVIEW_SLOT_SEC,
  OVERVIEW_TOP_N,
  overviewWindowOf,
} from "./overviewDigest";
import { DAY_SEC, HOUR_SEC } from "./seriesRollup";
import { runTgContentCycle } from "./tgContent";
import { DEFAULT_TG_KINDS, TG_KINDS, TgKindsPatch } from "./tgTargets";

// 2026-11-12 04:12 UTC:04:00 那个时段的发送窗口里(04:10–05:00)。最近一轮写完的快照是 04:05。
const SLOT = Date.UTC(2026, 10, 12, 4, 0, 0) / 1000;
const NOW = SLOT + 12 * 60;
const HEAD = SLOT + 5 * 60;
const SEEN = HEAD + 20;

const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");

interface M {
  title?: string;
  price: number;
  /** 4 小时前那一轮的价格;不给就没有那一行。 */
  price4h?: number;
  vol24?: number;
  ch24h?: number;
  endTs?: number;
  seenAt?: number;
}

function market(db: DB, n: number, m: M): void {
  db.prepare(
    `INSERT INTO series_market (id, condition_id, slug, title, first_seen, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    n,
    cid(n),
    `m-${n}`,
    m.title ?? `Market ${n}?`,
    NOW - 30 * DAY_SEC,
    NOW,
  );
  db.prepare(
    `INSERT INTO market_latest
       (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title, category,
        subcategory, outcome0, outcome1, price, spread, ch1h, ch24h, vol24, liq, event_oi,
        event_vol24, end_ts, start_ts, short_window, fee_type, uma_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'Politics', NULL, 'Yes', 'No', ?, 0.01, 0, ?, ?, 10000, NULL,
             NULL, ?, NULL, 0, NULL, '')`,
  ).run(
    cid(n),
    n,
    n,
    m.seenAt ?? SEEN,
    `m-${n}`,
    m.title ?? `Market ${n}?`,
    `event-${n}`,
    m.price,
    m.ch24h ?? 0,
    m.vol24 ?? 100_000,
    m.endTs ?? NOW + 30 * DAY_SEC,
  );
  const point = db.prepare(
    "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, 100, 0, 0)",
  );
  point.run(HEAD, n, Math.round(m.price * 10_000));
  if (m.price4h != null)
    point.run(HEAD - 4 * HOUR_SEC, n, Math.round(m.price4h * 10_000));
}

function sweep(db: DB, ts: number): void {
  db.prepare(
    `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 4000, 10, 1000, 990, 1, NULL)`,
  ).run(ts, ts + 2);
}

/** 一个读全了的大单小时:[笔数, 金额, 买入](单笔 $2,000 以上那条线)。 */
function hour(
  db: DB,
  ts: number,
  l2: [number, number, number],
  whole = true,
): void {
  db.prepare(
    `INSERT INTO series_flow_hour
       (ts, through, fills, usd, updated_at, fills_10k, usd_10k, fills_50k, usd_50k,
        fills_100k, usd_100k, fills_1m, usd_1m, buy, buy_10k, buy_50k,
        smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy)
     VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0)`,
  ).run(
    ts,
    whole ? ts + HOUR_SEC : ts + 1800,
    l2[0],
    l2[1],
    ts + HOUR_SEC + 300,
    l2[2],
  );
}

function flow(
  db: DB,
  ts: number,
  marketId: number,
  amounts: [number, number, number, number],
  n = 1,
): void {
  db.prepare(
    `INSERT INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(ts, marketId, FLOW_BUCKET.small, ...amounts, n);
}

/** 全站读数:现在 $300M,24 小时前 $250M。 */
function globalOi(db: DB): void {
  const ins = db.prepare(
    "INSERT INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, NULL, ?)",
  );
  ins.run(NOW - 300, 300_000_000, NOW - 300);
  ins.run(NOW - 300 - DAY_SEC, 250_000_000, NOW - 300 - DAY_SEC);
}

/**
 * 九个市场:2 跌 15¢、1 涨 12¢ 是前两名;3 涨 40¢ 但 24h 成交只有 $5,000(不够 $10,000);
 * 5–9 小幅涨跌,前五只留 9、7、6;10 没有 4 小时前的读数。大单:1 净流向 Yes $110k,
 * 2 净流向 No $200k,6 两边一样(不列)。
 */
function seed(db: DB): void {
  sweep(db, HEAD - 4 * HOUR_SEC);
  sweep(db, HEAD);
  market(db, 1, {
    title: "Will A & B <win>?",
    price: 0.62,
    price4h: 0.5,
    vol24: 500_000,
    ch24h: 0.05,
  });
  market(db, 2, { price: 0.3, price4h: 0.45, vol24: 80_000, ch24h: -0.08 });
  market(db, 3, { price: 0.9, price4h: 0.5, vol24: 5_000 });
  market(db, 5, { price: 0.52, price4h: 0.5 });
  market(db, 6, { price: 0.47, price4h: 0.5 });
  market(db, 7, { price: 0.54, price4h: 0.5 });
  market(db, 8, { price: 0.51, price4h: 0.5, endTs: NOW + 3600 });
  market(db, 9, { price: 0.44, price4h: 0.5 });
  market(db, 10, { price: 0.7 });
  globalOi(db);
  for (let h = SLOT - 4 * HOUR_SEC; h < SLOT; h += HOUR_SEC)
    hour(db, h, [10, 100_000, 60_000]);
  flow(db, SLOT - 2 * HOUR_SEC, 1, [100_000, 10_000, 0, 20_000], 4);
  flow(db, SLOT - HOUR_SEC, 2, [0, 0, 200_000, 0], 2);
  flow(db, SLOT - HOUR_SEC, 6, [5_000, 5_000, 0, 0], 2);
}

function fresh(): DB {
  const db = openDb(":memory:");
  seed(db);
  return db;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("时段", () => {
  it("UTC 每 4 小时一段,整点过 10 分钟到过 1 小时之间发", () => {
    expect(OVERVIEW_SLOT_SEC).toBe(4 * HOUR_SEC);
    expect(overviewWindowOf(SLOT + OVERVIEW_POST_DELAY_SEC - 1)).toBeNull();
    expect(overviewWindowOf(SLOT + OVERVIEW_POST_DELAY_SEC)).toEqual({
      slot: SLOT,
      postAt: SLOT + 600,
      until: SLOT + 3600,
    });
    expect(
      overviewWindowOf(
        SLOT + OVERVIEW_POST_DELAY_SEC + OVERVIEW_POST_GRACE_SEC - 1,
      )?.slot,
    ).toBe(SLOT);
    expect(overviewWindowOf(SLOT + 3600)).toBeNull();
    // 00:10 是当天第一段,20:10 是最后一段。
    const day = Date.UTC(2026, 10, 12) / 1000;
    expect(overviewWindowOf(day + 600)?.slot).toBe(day);
    expect(overviewWindowOf(day + 20 * HOUR_SEC + 600)?.slot).toBe(
      day + 20 * HOUR_SEC,
    );
    expect(overviewWindowOf(day + 2 * HOUR_SEC + 600)).toBeNull();
  });
});

describe("算一个时段的总览", () => {
  it("指标条、4 小时异动前五(24h 成交 $10,000 以上)、大单净流向前五", () => {
    const d = buildOverviewDigest(fresh(), NOW, SLOT)!;
    expect(d.slot).toBe(SLOT);
    expect(d.postAt).toBe(SLOT + OVERVIEW_POST_DELAY_SEC);
    expect(d.asOf).toBe(SEEN);
    expect(d.kpi.oi).toMatchObject({
      value: 300_000_000,
      ch24h: 0.2,
      stale: false,
    });
    expect(d.kpi.whale).toEqual({ hours: 4, fills: 40, usd: 400_000 });
    expect(d.kpi.smart).toBeNull();
    expect(d.kpi.breadth).toEqual({ up: 1, down: 1, flat: 7 });
    expect(d.kpi.ending.markets).toBe(1);

    expect(OVERVIEW_MOVER_MIN_VOL24_USD).toBe(10_000);
    expect(
      d.movers!.map((m) => [m.conditionId, Math.round(m.ch * 100)]),
    ).toEqual([
      [cid(2), -15],
      [cid(1), 12],
      [cid(9), -6],
      [cid(7), 4],
      [cid(6), -3],
    ]);
    expect(d.movers).toHaveLength(OVERVIEW_TOP_N);

    expect(d.flows).toMatchObject({
      from: SLOT - 4 * HOUR_SEC,
      end: SLOT,
      read: 4,
      minUsd: 2_000,
      buy: 240_000,
      sell: 160_000,
    });
    expect(d.flows!.rows).toEqual([
      {
        conditionId: cid(2),
        title: "Market 2?",
        outcome: "No",
        outcomeIndex: 1,
        net: 200_000,
        gross: 200_000,
        price: 0.7,
      },
      {
        conditionId: cid(1),
        title: "Will A & B <win>?",
        outcome: "Yes",
        outcomeIndex: 0,
        net: 110_000,
        gross: 130_000,
        price: 0.62,
      },
    ]);
    expect(d.flowStaleAt).toBeNull();
  });

  it("行情快照旧了(20 分钟)或者还没有快照:不算", () => {
    expect(buildOverviewDigest(fresh(), SEEN + 21 * 60, SLOT)).toBeNull();
    expect(buildOverviewDigest(openDb(":memory:"), NOW, SLOT)).toBeNull();
  });

  it("4 小时前那一轮没拍到:异动是 null;大单读数停了:只记停在哪", () => {
    const db = fresh();
    db.prepare("DELETE FROM series_market_5m WHERE ts < ?").run(HEAD);
    // 最近一个读全的整点停在 02:00(离现在 2 小时 12 分,过了 90 分钟)。
    db.prepare("DELETE FROM series_flow_hour WHERE ts >= ?").run(
      SLOT - 2 * HOUR_SEC,
    );
    const d = buildOverviewDigest(db, NOW, SLOT)!;
    expect(d.movers).toBeNull();
    expect(d.flows).toBeNull();
    expect(d.flowStaleAt).toBe(SLOT - 2 * HOUR_SEC);
    const html = composeOverviewMessage(d, "https://ww.example");
    expect(html).toContain("4 小时前那一轮快照没拍到，这一段没有数");
    expect(html).toContain("大单读数停在 02:00 UTC，这一段不列");
  });

  it("4 个小时没读全:写明是下限", () => {
    const db = fresh();
    db.prepare(
      "UPDATE series_flow_hour SET through = ts + 1800 WHERE ts = ?",
    ).run(SLOT - 3 * HOUR_SEC);
    const d = buildOverviewDigest(db, NOW, SLOT)!;
    expect(d.flows!.read).toBe(3);
    expect(composeOverviewPlain(d)).toContain(
      "4 个小时里读全了 3 个，数是下限",
    );
  });
});

describe("冻结", () => {
  it("一个时段只算一次:之后读冻结的那一份,数据变了也不变", () => {
    const db = fresh();
    expect(currentOverviewDigest(db, SLOT + 5 * 60)).toBeNull();
    expect(
      db.prepare("SELECT 1 FROM config WHERE key = 'overview_digest'").get(),
    ).toBeUndefined();
    const first = currentOverviewDigest(db, NOW)!;
    expect(first.movers![0].conditionId).toBe(cid(2));
    db.prepare("UPDATE series_global SET oi = 1").run();
    db.prepare("DELETE FROM series_flow_1h").run();
    const again = currentOverviewDigest(db, NOW + 20 * 60)!;
    expect(again).toEqual(first);
    // 下一个时段重新算。
    const next = SLOT + OVERVIEW_SLOT_SEC;
    sweep(db, next + 300);
    db.prepare("UPDATE market_latest SET seen_at = ?").run(next + 320);
    db.prepare(
      "INSERT INTO series_market_5m (ts, market_id, price, spread, liq, vol) SELECT ?, market_id, price, 100, 0, 0 FROM series_market_5m WHERE ts = ?",
    ).run(next + 300, HEAD);
    const later = currentOverviewDigest(db, next + 12 * 60)!;
    expect(later.slot).toBe(next);
    expect(later.movers).toEqual([]);
    // 全站读数停在 04:07:全站未平仓量照写,标着停了。
    expect(later.kpi.oi).toMatchObject({ value: 1, stale: true });
    expect(composeOverviewPlain(later)).toContain(
      "这 4 个小时没有价格变过 0.5¢ 的市场",
    );
  });

  it("快照旧了:记下没算出来,一分钟之内不再算,过了一分钟再看", () => {
    const db = fresh();
    db.prepare("UPDATE market_latest SET seen_at = ?").run(NOW - 30 * 60);
    expect(currentOverviewDigest(db, NOW)).toBeNull();
    db.prepare("UPDATE market_latest SET seen_at = ?").run(SEEN);
    expect(currentOverviewDigest(db, NOW + OVERVIEW_RETRY_SEC - 1)).toBeNull();
    expect(currentOverviewDigest(db, NOW + OVERVIEW_RETRY_SEC)?.slot).toBe(
      SLOT,
    );
  });

  it("库写不进去也照样给出这一份", () => {
    const db = fresh();
    const run = vi.spyOn(console, "error").mockImplementation(() => {});
    const real = db.prepare.bind(db);
    vi.spyOn(db, "prepare").mockImplementation((sql: string) => {
      if (sql.startsWith("INSERT OR REPLACE INTO config"))
        throw new Error("attempt to write a readonly database");
      return real(sql);
    });
    expect(currentOverviewDigest(db, NOW)?.slot).toBe(SLOT);
    expect(run).toHaveBeenCalled();
  });
});

describe("排版", () => {
  it("Telegram:标题、开头那句、三段、链接和页尾;标题里的 HTML 转义", () => {
    const d = buildOverviewDigest(fresh(), NOW, SLOT)!;
    const html = composeOverviewMessage(d, "https://ww.example");
    const lines = html.split("\n");
    expect(lines[0]).toBe("🛰 <b>全站总览 · 2026-11-12 04:00 UTC</b>");
    expect(lines[1]).toBe(`${OVERVIEW_LABEL} · 快照 04:05 UTC`);
    expect(html).toContain("未平仓量 $300M，较 24 小时前 +20.0%");
    expect(html).toContain(
      "大单成交 24h $400K，40 笔（单笔 $2,000 以上，读全了 4 个小时）",
    );
    expect(html).toContain(
      `1. <a href="https://ww.example/market/${cid(2)}">Market 2?</a> — Yes 30¢，−15.0¢，24h 成交 $80K`,
    );
    expect(html).toContain(
      "00:00–04:00 UTC，单笔 $2,000 以上：全站买入 $240K · 卖出 $160K",
    );
    expect(html).toContain(
      `2. <a href="https://ww.example/market/${cid(1)}">Will A &amp; B &lt;win&gt;?</a> — 净流向 Yes $110K（大单成交 $130K），现价 62¢`,
    );
    expect(html).toContain("不进战绩");
    expect(lines.at(-1)).toBe(
      '<a href="https://ww.example/">首页总览 →</a> · <a href="https://ww.example/flow?win=4h">资金流向 →</a>',
    );
    expect(html).not.toContain("<win>");
  });

  it("纯文本:不带链接,标题再长也不过 1,300 字,整行整行地装", () => {
    const db = fresh();
    db.prepare("UPDATE market_latest SET title = ?").run(
      "很长的市场名".repeat(30),
    );
    const plain = composeOverviewPlain(buildOverviewDigest(db, NOW, SLOT)!);
    expect(plain.length).toBeLessThanOrEqual(1_300);
    expect(plain.split("\n")[0]).toBe(`【全站总览 · ${OVERVIEW_LABEL}】`);
    expect(plain).not.toContain("http");
    expect(plain.split("\n").at(-1)).toContain("口径：");
  });
});

describe("装得下", () => {
  it("市场名很长、两张榜都满五行:Discord 和纯文本三段都装得下,不截掉哪一段", () => {
    vi.stubEnv("PUBLIC_URL", "https://ww.example");
    const db = fresh();
    db.prepare("UPDATE market_latest SET title = ?").run(
      "Will the Federal Reserve cut interest rates by 25 bps after the December 2026 meeting?",
    );
    // 大单那一张也凑满五行。
    for (const n of [5, 7, 8, 9])
      flow(db, SLOT - HOUR_SEC, n, [30_000 + n * 1_000, 0, 0, 0]);
    const e = listDiscordEvents(db, NOW - 60, NOW).find(
      (x) => x.kind === "overview",
    )!;
    vi.unstubAllEnvs();
    expect(e.discordContent).not.toContain("更多明细见详情");
    for (const t of [
      "**全站指标**",
      "**4 小时异动前五**",
      "**大单净流向前五**",
    ])
      expect(e.discordContent).toContain(t);
    expect((e.discordContent!.match(/^5\. /gm) ?? []).length).toBe(2);
    const plain = composeOverviewPlain(buildOverviewDigest(db, NOW, SLOT)!);
    expect(plain).not.toContain("更多明细见网站");
    expect((plain.match(/^5\. /gm) ?? []).length).toBe(2);
    expect(plain.length).toBeLessThanOrEqual(1_300);
  });
});

describe("出口", () => {
  it("Telegram:每个时段发一次,claim-first;窗口外不发", async () => {
    const db = fresh();
    const overview = vi.fn(async () => {});
    expect(
      await runTgContentCycle({
        db,
        senders: { overview },
        publicUrl: "https://ww.example",
        nowSec: SLOT + 300,
      }),
    ).toBe(0);
    expect(
      await runTgContentCycle({
        db,
        senders: { overview },
        publicUrl: "https://ww.example",
        nowSec: NOW,
      }),
    ).toBe(1);
    expect(
      await runTgContentCycle({
        db,
        senders: { overview },
        publicUrl: "https://ww.example",
        nowSec: NOW + 60,
      }),
    ).toBe(0);
    expect(overview).toHaveBeenCalledTimes(1);
    expect(overview.mock.calls[0]).toEqual([
      expect.stringContaining("全站总览 · 2026-11-12 04:00 UTC"),
    ]);
  });

  it("Telegram:发送失败不抛,这一段跳过", async () => {
    const db = fresh();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const overview = vi.fn(async () => {
      throw new Error("chat not found");
    });
    expect(
      await runTgContentCycle({
        db,
        senders: { overview },
        publicUrl: "",
        nowSec: NOW,
      }),
    ).toBe(0);
    expect(
      await runTgContentCycle({
        db,
        senders: { overview },
        publicUrl: "",
        nowSec: NOW + 60,
      }),
    ).toBe(0);
    expect(overview).toHaveBeenCalledTimes(1);
  });

  it("Discord 和个人规则:窗口里有一条 overview:<时段> 的事件,事件时刻是该发的那一刻", () => {
    vi.stubEnv("PUBLIC_URL", "https://ww.example");
    const db = fresh();
    const e = listDiscordEvents(db, NOW - 60, NOW).find(
      (x) => x.kind === "overview",
    )!;
    expect(e.eventKey).toBe(`overview:${SLOT}`);
    expect(e.emittedAt).toBe(SLOT + OVERVIEW_POST_DELAY_SEC);
    expect(e.title).toBe("全站总览");
    expect(e.content).toContain(`【全站总览 · ${OVERVIEW_LABEL}】`);
    expect(e.content).toContain("不进战绩");
    expect(e.content.length).toBeLessThanOrEqual(1_600);
    expect(e.discordContent!.length).toBeLessThanOrEqual(2_000);
    expect(e.discordContent).toContain(
      "🛰 **全站总览 · 2026-11-12 04:00 UTC**",
    );
    expect(e.discordContent).toContain("查看首页总览");
    expect(
      listDiscordEvents(db, SLOT + 3600, SLOT + 3601).some(
        (x) => x.kind === "overview",
      ),
    ).toBe(false);
    vi.unstubAllEnvs();

    const rule = (over: Partial<WatchRule>): WatchRule =>
      ({
        id: 1,
        name: "总览",
        kinds: ["overview"],
        categories: [],
        minUsd: 0,
        minWallets: 0,
        conditionId: null,
        wallet: null,
        strategyIds: [],
        channels: ["inbox"],
        active: true,
        startsAt: NOW - DAY_SEC,
        ...over,
      }) as WatchRule;
    const event = e as unknown as NotificationEvent;
    expect(matchWatchRule(rule({}), event)).toBe(true);
    // 它不按品类、金额筛:填了这些筛选的规则收不到它(编辑器里写明了)。
    expect(matchWatchRule(rule({ categories: ["Politics"] }), event)).toBe(
      false,
    );
    expect(matchWatchRule(rule({ minUsd: 1000 }), event)).toBe(false);
  });

  it("Telegram 投递目标:有这一类,出厂是关的,运营页能打开", () => {
    expect(DEFAULT_TG_KINDS.overview).toBe(false);
    expect(TG_KINDS.find((k) => k.kind === "overview")?.label).toContain(
      "全站总览",
    );
    expect(TgKindsPatch.parse({ overview: true })).toEqual({ overview: true });
  });
});
