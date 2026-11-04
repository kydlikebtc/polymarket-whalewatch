import { describe, expect, it, vi } from "vitest";
import {
  aggregateComboMarkets,
  comboResult,
  composeComboDetail,
  dueCombos,
  FEED_MAX_PAGES,
  fetchComboDetail,
  legsProduct,
  loadComboView,
  MAX_ATTEMPTS,
  parseComboRows,
  parseLegs,
  purgeCombos,
  readComboRun,
  REFRESH_EVERY_SEC,
  runComboPass,
  type ComboFillView,
} from "./comboFills";
import { COMBO_KEEP_DAYS } from "./comboRules";
import { openDb } from "./db";

const NOW = 1_793_712_700; // 2026-11-03 13:31:40Z,第一笔组合单成交后半分钟

// ---- 2026-11-03 线上原样行 ----------------------------------------------
// /v2/trades?filter_type=CASH&filter_amount=500&taker_only=true 里的两笔组合单
// (outcome_index 999、outcome / slug 空、condition 0x03…),字段照抄。
const LIVE_COMBO_FILL_1 = {
  proxy_wallet: "0xa422c40561f7a7f6fccd706652a2925b3d6f19d4",
  side: "BUY",
  token_id:
    "1728756667254195443629372186816800053967939154436067176010812354914613723136",
  condition_id:
    "0x03d2710ca1d89cd5e814e140064418432e0000000000000000000000000000",
  size: 3720.057722,
  price: 0.1807646844,
  timestamp: 1793712669,
  title:
    "Spread: Michigan (-20.5) AND Clemson vs. Syracuse AND North Carolina vs. UConn AND UCLA vs. Minnesota AND Toledo vs. Sacramento State",
  slug: "",
  icon: "",
  event_slug: "",
  outcome: "",
  outcome_index: 999,
  name: "oak.xy",
  pseudonym: "Ill-Gator",
  bio: "",
  profile_image: "",
  profile_image_optimized: "",
  transaction_hash:
    "0x45f03186d1eea4feeb2dbbdfe503513e4efa3bd511cb61aae87aaddd6e9661a8",
};
const LIVE_COMBO_FILL_2 = {
  proxy_wallet: "0x4ffc6c107fa4b97f70896689e5498353949aa23d",
  side: "BUY",
  token_id:
    "1627368419714504928271948858487978683703313690442825207432697439843212328960",
  condition_id:
    "0x03990ed184b58ab255e844b7c0b52aa6300000000000000000000000000000",
  size: 7062.118083,
  price: 0.2258889998,
  timestamp: 1793712556,
  title:
    "Galatasaray SK vs. VfB Stuttgart: Galatasaray SK O/U 1.5 AND Manchester United FC vs. AS Roma: AS Roma O/U 1.5 AND Will Villarreal CF win on 2026-11-03?",
  slug: "",
  icon: "",
  event_slug: "",
  outcome: "",
  outcome_index: 999,
  name: "thelastmoneybender",
  pseudonym: "Afraid-Banker",
  bio: "",
  profile_image: "",
  profile_image_optimized: "",
  transaction_hash:
    "0xc66a2a52efa0c2a21b0c312cd6ad266444bb4edef2a94c92e87c8527f5b61b2a",
};
// 同一页里的普通成交(形状同线上,字段按 /v2/trades 的普通行)。
const PLAIN_FILL = {
  proxy_wallet: "0x3dda0231151cae91a9f3561f947b6fa007218799",
  side: "BUY",
  token_id: "123",
  condition_id:
    "0x1111111111111111111111111111111111111111111111111111111111111111",
  size: 5000,
  price: 0.4,
  timestamp: 1793713026,
  title: "Will the Democrats win the Kansas Senate race in 2026?",
  slug: "kansas-senate",
  event_slug: "kansas",
  outcome: "Yes",
  outcome_index: 0,
  transaction_hash: "0xplain",
};

const COMBO_1 = LIVE_COMBO_FILL_1.condition_id;
const COMBO_2 = LIVE_COMBO_FILL_2.condition_id;
const YES_1 = LIVE_COMBO_FILL_1.token_id;

// 组合单 1 的腿。leg 0 是 /v2/activity/combos?user=&condition= 第一行的原样
// legs[0](每个键都照抄);其余四条只抄了实测给出的字段(位置 id、真市场 id、
// 结果序号与标签、市场的 outcomes、状态、价格、market_id、slug)。
const ACT_LEG_0 = {
  leg_index: 0,
  leg_position_id:
    "490767356408983996865349290772022124092107909023917767131914314139222147073",
  leg_condition_id:
    "0x71a999ebf9e26925b19b01c319dd230a15c3b4f8305f26b2c0316fbb9f5fe551",
  leg_outcome_index: 1,
  leg_outcome_label: "No",
  leg_status: "OPEN",
  leg_resolved_at: null,
  leg_current_price: 0.68,
  market: {
    market_id: 6271658,
    slug: "cfb-mst-mich-2026-11-07-spread-home-20pt5",
    title: "Spread -20.5",
    question: "Spread: Michigan (-20.5)",
    group_item_title: "Spread -20.5",
    sports_market_type: "spreads",
    line: -20.5,
    outcomes: ["Michigan", "Michigan State"],
    outcome: "No",
    image_url:
      "https://polymarket-upload.s3.us-east-2.amazonaws.com/espn+college+football+logo.png",
    icon_url:
      "https://polymarket-upload.s3.us-east-2.amazonaws.com/espn+college+football+logo.png",
    category: "",
    subcategory: "",
    tags: [],
    end_date: "2026-11-08T00:30:00Z",
    event: {
      event_id: 1262179,
      event_slug: "cfb-mst-mich-2026-11-07",
      event_title: "Michigan State vs. Michigan",
      event_image:
        "https://polymarket-upload.s3.us-east-2.amazonaws.com/espn+college+football+logo.png",
    },
  },
};
const legRest = [
  {
    pid: "516429881025803297677741445323330497814254829762810060253770214544582377472",
    act: "0xca9660f9021c33457b796162145d7b992449f8e9371690f2906298a56579208c",
    pos: "0x012449f8e9371690f2906298a56579208c0000000000000000000000000000",
    outcomes: ["Clemson", "Syracuse"],
    price: 0.565,
    marketId: 6270619,
    slug: "cfb-clmsn-syra-2026-11-07",
  },
  {
    pid: "634333126299357918313449307984650161488126739238651724104186014687977013248",
    act: "0x9b958d164422de38fb6ab7df4daa2c206705135627b88d1cfbaddba503edd3cb",
    pos: "0x016705135627b88d1cfbaddba503edd3cb0000000000000000000000000000",
    outcomes: ["North Carolina", "UConn"],
    price: 0.705,
    marketId: 6270777,
    slug: "cfb-ncar-uconn-2026-11-07",
  },
  {
    pid: "772503110931524877674109741230395144548332403458167864850925626857485238272",
    act: "0x5889dbad78786b21fdb910049554615ab538a4e7a915f75b75cdda5bd7d0f4b2",
    pos: "0x01b538a4e7a915f75b75cdda5bd7d0f4b20000000000000000000000000000",
    outcomes: ["UCLA", "Minnesota"],
    price: 0.665,
    marketId: 6271524,
    slug: "cfb-ucla-minnst-2026-11-07",
  },
  {
    pid: "777897100861949382531435049436399043938773252650674499995186541886531698688",
    act: "0x8200b2dca35470cfd5579a8d84712fa9b8462f1c76fc0d216c678e6959aca1f7",
    pos: "0x01b8462f1c76fc0d216c678e6959aca1f70000000000000000000000000000",
    outcomes: ["Toledo", "Sacramento State"],
    price: 0.945,
    marketId: 6268995,
    slug: "cfb-toledo-sacst-2026-11-04",
  },
];
const actLegs = (status: (i: number) => string = () => "OPEN") => [
  { ...ACT_LEG_0, leg_status: status(0) },
  ...legRest.map((l, i) => ({
    leg_index: i + 1,
    leg_position_id: l.pid,
    leg_condition_id: l.act,
    leg_outcome_index: 0,
    leg_outcome_label: "Yes",
    leg_status: status(i + 1),
    leg_current_price: l.price,
    market: {
      market_id: l.marketId,
      slug: l.slug,
      outcomes: l.outcomes,
      outcome: "Yes",
    },
  })),
];
const posLegs = () => [
  {
    ...ACT_LEG_0,
    leg_condition_id:
      "0x0115c3b4f8305f26b2c0316fbb9f5fe5510000000000000000000000000000",
    leg_outcome_label: "Michigan State",
    market: {
      ...ACT_LEG_0.market,
      outcome: "Michigan State",
      end_date: "2026-11-08",
    },
  },
  ...legRest.map((l, i) => ({
    leg_index: i + 1,
    leg_position_id: l.pid,
    leg_condition_id: l.pos,
    leg_outcome_index: 0,
    leg_outcome_label: l.outcomes[0],
    leg_status: "OPEN",
    leg_current_price: l.price,
    market: {
      market_id: l.marketId,
      slug: l.slug,
      outcomes: l.outcomes,
      outcome: l.outcomes[0],
    },
  })),
];
// /v2/activity/combos 第一行(顶层字段照抄)。
const activityRow = (legs: unknown[] = actLegs()) => ({
  id: "0x45f03186d1eea4feeb2dbbdfe503513e4efa3bd511cb61aae87aaddd6e9661a8-1075",
  type: "SPLIT",
  proxy_wallet: LIVE_COMBO_FILL_1.proxy_wallet,
  combo_condition_id: COMBO_1,
  combo_position_id: YES_1,
  amount_usdc: 3720.057722,
  payout_usdc: null,
  block_number: 96671475,
  timestamp: 1793712669,
  transaction_hash: LIVE_COMBO_FILL_1.transaction_hash,
  legs,
});
// /v2/positions/combos 那一行(顶层字段照抄)。
const positionRow = (legs: unknown[] = posLegs()) => ({
  combo_condition_id: COMBO_1,
  outcome_index: 0,
  outcome_label: "Yes",
  combo_position_id: YES_1,
  proxy_wallet: LIVE_COMBO_FILL_1.proxy_wallet,
  current_size: 3720.057722,
  entry_avg_price_usdc: 0.180764,
  entry_cost_usdc: 672.452514,
  gross_entry_cost_usdc: 700.0,
  entry_fees_usdc: 27.54494,
  realized_payout_usdc: 0.0,
  status: "OPEN",
  redeemable: false,
  first_entry_at: "2026-11-03T13:31:09Z",
  resolved_at: null,
  legs_total: 5,
  legs_resolved: 0,
  legs_pending: 5,
  first_entry_at_micros: 1793712669000000,
  updated_at: "2026-11-03T13:31:10Z",
  updated_at_micros: 1793712670565677,
  legs,
});

const page = (rows: unknown[], next: string | null = null) =>
  new Response(
    JSON.stringify({
      data: rows,
      pagination: {
        limit: 100,
        offset: 0,
        has_more: next != null,
        next_cursor: next,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

describe("parseComboRows", () => {
  it("只收组合单行(999 + 0x03…):普通成交、坏行不要,同一页重复只留一次", () => {
    const got = parseComboRows([
      LIVE_COMBO_FILL_1,
      PLAIN_FILL,
      LIVE_COMBO_FILL_2,
      LIVE_COMBO_FILL_1,
      { ...LIVE_COMBO_FILL_2, price: 1.2 },
      { ...LIVE_COMBO_FILL_2, condition_id: "0x1234" },
      null,
    ]);
    expect(got).toHaveLength(2);
    expect(got[0]).toEqual({
      key: `${LIVE_COMBO_FILL_1.transaction_hash}:${YES_1}:${LIVE_COMBO_FILL_1.proxy_wallet}:BUY:3720.057722`,
      txHash: LIVE_COMBO_FILL_1.transaction_hash,
      wallet: LIVE_COMBO_FILL_1.proxy_wallet,
      comboId: COMBO_1,
      positionId: YES_1,
      side: "BUY",
      size: 3720.057722,
      price: 0.1807646844,
      usd: 3720.057722 * 0.1807646844,
      ts: 1793712669,
      title: LIVE_COMBO_FILL_1.title,
      name: "oak.xy",
    });
    // 金额 = 股数 × 价格,与持仓接口的 entry_cost_usdc 672.45 对得上(差在四舍五入)。
    expect(Math.abs(got[0].usd - 672.45)).toBeLessThan(0.01);
    expect(got[1].comboId).toBe(COMBO_2);
  });

  it("outcome 为空、序号不是 999 的 0x03 行也算;带结果名的 0x03 行不算", () => {
    expect(
      parseComboRows([{ ...LIVE_COMBO_FILL_1, outcome_index: 0 }]),
    ).toHaveLength(1);
    expect(
      parseComboRows([
        { ...LIVE_COMBO_FILL_1, outcome_index: 0, outcome: "Yes" },
      ]),
    ).toHaveLength(0);
  });
});

describe("parseLegs", () => {
  it("活动接口:结果名从 market.outcomes 取队名,真市场 id 保留,结束时刻完整", () => {
    const legs = parseLegs(actLegs(), "activity");
    expect(legs).toHaveLength(5);
    expect(legs[0]).toEqual({
      index: 0,
      positionId: ACT_LEG_0.leg_position_id,
      conditionId: ACT_LEG_0.leg_condition_id,
      marketId: "6271658",
      outcomeIndex: 1,
      outcome: "Michigan State",
      question: "Spread: Michigan (-20.5)",
      slug: "cfb-mst-mich-2026-11-07-spread-home-20pt5",
      eventSlug: "cfb-mst-mich-2026-11-07",
      eventTitle: "Michigan State vs. Michigan",
      endDate: "2026-11-08T00:30:00Z",
      status: "OPEN",
      resolvedAt: null,
      price: 0.68,
    });
    expect(legs.map((l) => l.outcome)).toEqual([
      "Michigan State",
      "Clemson",
      "North Carolina",
      "UCLA",
      "Toledo",
    ]);
  });

  it("持仓接口:补零的结构 id 不当市场 id;结果名一样是队名", () => {
    const legs = parseLegs(posLegs(), "positions");
    expect(legs.every((l) => l.conditionId === null)).toBe(true);
    expect(legs[0].outcome).toBe("Michigan State");
    expect(legs[0].endDate).toBe("2026-11-08");
  });

  it("outcomes 是 JSON 字符串也认;没有 outcomes 退回标签;乱序按 leg_index 排", () => {
    const legs = parseLegs(
      [
        {
          leg_index: 1,
          leg_outcome_index: 0,
          leg_outcome_label: "Yes",
          market: { outcomes: '["Over","Under"]' },
        },
        { leg_index: 0, leg_outcome_index: 1, leg_outcome_label: "No" },
        { leg_index: 0, leg_outcome_label: "dup" },
        { nope: true },
      ],
      "activity",
    );
    expect(legs.map((l) => [l.index, l.outcome])).toEqual([
      [0, "No"],
      [1, "Over"],
    ]);
  });
});

describe("comboResult / legsProduct", () => {
  const legs = (...s: string[]) => s.map((status) => ({ status }));
  it("一条腿输了整单就输;全赢才赢;有作废的腿算部分;其余进行中", () => {
    expect(comboResult(legs("OPEN", "OPEN"))).toEqual({
      result: "open",
      resolved: 0,
    });
    expect(comboResult(legs("RESOLVED_LOSS", "OPEN"))).toEqual({
      result: "lost",
      resolved: 1,
    });
    expect(comboResult(legs("RESOLVED_WIN", "OPEN"))).toEqual({
      result: "open",
      resolved: 1,
    });
    expect(comboResult(legs("RESOLVED_WIN", "RESOLVED_WIN"))).toEqual({
      result: "won",
      resolved: 2,
    });
    expect(comboResult(legs("RESOLVED_WIN", "RESOLVED_PARTIAL"))).toEqual({
      result: "partial",
      resolved: 2,
    });
    expect(comboResult([])).toEqual({ result: "open", resolved: 0 });
  });

  it("腿价乘积:五条腿 0.68 × 0.565 × 0.705 × 0.665 × 0.945;缺价就不给", () => {
    const p = legsProduct(parseLegs(actLegs(), "activity"));
    expect(p).toBeCloseTo(0.68 * 0.565 * 0.705 * 0.665 * 0.945, 10);
    // 成交价 0.1808 比独立算的 0.1702 高 6%:这就是页面上的「溢价」。
    expect(LIVE_COMBO_FILL_1.price / (p as number) - 1).toBeCloseTo(0.062, 3);
    expect(legsProduct([{ price: 0.5 }, { price: null }])).toBeNull();
    expect(legsProduct([])).toBeNull();
  });
});

describe("composeComboDetail", () => {
  it("两边都有:腿用活动接口的(真市场 id),全中那边的 position id 从持仓接口来", () => {
    const d = composeComboDetail(COMBO_1, [positionRow()], [activityRow()]);
    expect(d?.source).toBe("activity");
    expect(d?.yesPositionId).toBe(YES_1);
    expect(d?.noPositionId).toBeNull();
    expect(d?.legs.map((l) => l.conditionId)).toEqual([
      ACT_LEG_0.leg_condition_id,
      ...legRest.map((l) => l.act),
    ]);
    expect(d?.legs[0].endDate).toBe("2026-11-08T00:30:00Z");
  });

  it("活动接口给的标签不是队名时,按 leg_position_id 用持仓接口的补", () => {
    const bare = actLegs().map((l) => ({ ...l, market: undefined }));
    const d = composeComboDetail(COMBO_1, [positionRow()], [activityRow(bare)]);
    expect(d?.legs.map((l) => l.outcome)).toEqual([
      "Michigan State",
      "Clemson",
      "North Carolina",
      "UCLA",
      "Toledo",
    ]);
  });

  it("只有持仓:腿照用,但没有市场 id;都没有 = null;别的组合单的行不算", () => {
    const d = composeComboDetail(COMBO_1, [positionRow()], []);
    expect(d?.source).toBe("positions");
    expect(d?.legs.every((l) => l.conditionId == null)).toBe(true);
    expect(composeComboDetail(COMBO_1, [], [])).toBeNull();
    expect(
      composeComboDetail(COMBO_2, [positionRow()], [activityRow()]),
    ).toBeNull();
  });
});

describe("fetchComboDetail", () => {
  it("两个接口各一次:同一个钱包、同一个组合单 id、limit 20、带 _cb", async () => {
    const fetcher = vi.fn(async (url: string) =>
      url.includes("/positions/combos")
        ? page([positionRow()])
        : page([activityRow()]),
    );
    const d = await fetchComboDetail(LIVE_COMBO_FILL_1.proxy_wallet, COMBO_1, {
      fetcher,
      cacheBust: "cb1",
    });
    expect(d.legs).toHaveLength(5);
    const urls = fetcher.mock.calls.map((c) => new URL(c[0]));
    expect(urls.map((u) => u.pathname).sort()).toEqual([
      "/v2/activity/combos",
      "/v2/positions/combos",
    ]);
    for (const u of urls) {
      expect(u.searchParams.get("user")).toBe(LIVE_COMBO_FILL_1.proxy_wallet);
      expect(u.searchParams.get("condition")).toBe(COMBO_1);
      expect(u.searchParams.get("limit")).toBe("20");
      expect(u.searchParams.get("_cb")).toBe("cb1");
    }
  });

  it("一边失败照用另一边;两边都失败就抛;都没有腿也抛(下一轮再试)", async () => {
    const half = vi.fn(async (url: string) =>
      url.includes("/positions/combos")
        ? new Response("busy", { status: 503 })
        : page([activityRow()]),
    );
    const d = await fetchComboDetail("0xa", COMBO_1, { fetcher: half });
    expect(d.source).toBe("activity");
    expect(d.yesPositionId).toBeNull();

    const down = vi.fn(async () => new Response("busy", { status: 503 }));
    await expect(
      fetchComboDetail("0xa", COMBO_1, { fetcher: down }),
    ).rejects.toThrow("503");

    const empty = vi.fn(async () => page([]));
    await expect(
      fetchComboDetail("0xa", COMBO_1, { fetcher: empty }),
    ).rejects.toThrow("no legs yet");
  });
});

// ---- 引擎一轮(内存库 + 假上游) -------------------------------------------

interface Upstream {
  feed: (cursor: string | null) => Response;
  detail?: (path: string, comboId: string) => Response;
}

function fakeFetcher(u: Upstream) {
  return vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (parsed.pathname === "/v2/trades") {
      return u.feed(parsed.searchParams.get("cursor"));
    }
    const combo = parsed.searchParams.get("condition") ?? "";
    if (u.detail) return u.detail(parsed.pathname, combo);
    if (combo !== COMBO_1) return page([]);
    return parsed.pathname.endsWith("/positions/combos")
      ? page([positionRow()])
      : page([activityRow()]);
  });
}

const tradeAt = (base: typeof LIVE_COMBO_FILL_1, ts: number, tx: string) => ({
  ...base,
  timestamp: ts,
  transaction_hash: tx,
});

describe("runComboPass", () => {
  it("第一次:只看最新一页,收下组合单、查腿,一轮的情况写进 config", async () => {
    const db = openDb(":memory:");
    const fetcher = fakeFetcher({
      feed: () =>
        page([PLAIN_FILL, LIVE_COMBO_FILL_1, LIVE_COMBO_FILL_2], "C1"),
    });
    const run = await runComboPass(db, { fetcher, nowSec: () => NOW });
    expect(run).toMatchObject({
      ok: true,
      pages: 1,
      inserted: 2,
      gap: false,
      newestTs: PLAIN_FILL.timestamp,
      detailsOk: 1,
      detailsFailed: 1, // 组合单 2 两个接口都没行:没有腿,下一轮再试
    });
    expect(readComboRun(db)).toEqual(run);
    // 收到的时刻是这一轮的时钟,不是上游的成交时刻(个人规则的组合单事件按它推)
    expect(
      db.prepare("SELECT DISTINCT seen_at FROM combo_fills").all(),
    ).toEqual([{ seen_at: NOW }]);
    const combo = db
      .prepare("SELECT * FROM combos WHERE combo_id = ?")
      .get(COMBO_1) as Record<string, unknown>;
    expect(combo).toMatchObject({
      legs_total: 5,
      yes_position_id: YES_1,
      status: "open",
      legs_resolved: 0,
      attempts: 0,
    });
    expect(combo.legs_product as number).toBeCloseTo(0.1702, 4);
    const failed = db
      .prepare("SELECT * FROM combos WHERE combo_id = ?")
      .get(COMBO_2) as Record<string, unknown>;
    expect(failed).toMatchObject({
      attempts: 1,
      last_error: "no legs yet",
      fetched_at: null,
    });
    expect(failed.next_try_at).toBe(NOW + 600);
    expect(
      (
        db.prepare("SELECT COUNT(*) AS n FROM combo_legs").get() as {
          n: number;
        }
      ).n,
    ).toBe(5);
  });

  it("之后:往回翻到上一轮见过的最新时刻就停;重复的行不重复收", async () => {
    const db = openDb(":memory:");
    const prevNewest = 1793712600;
    db.prepare("INSERT INTO config (key, value) VALUES ('combo_poll', ?)").run(
      JSON.stringify({
        startedAt: NOW - 60,
        finishedAt: NOW - 60,
        ok: true,
        error: null,
        pages: 1,
        inserted: 0,
        gap: false,
        newestTs: prevNewest,
        lastOkAt: NOW - 60,
        detailsOk: 0,
        detailsFailed: 0,
        refreshed: 0,
        purgedAt: NOW - 60,
      }),
    );
    const feed = vi.fn((cursor: string | null) =>
      cursor == null
        ? page([tradeAt(LIVE_COMBO_FILL_1, prevNewest + 50, "0xa1")], "C1")
        : page([tradeAt(LIVE_COMBO_FILL_1, prevNewest - 10, "0xa0")], "C2"),
    );
    const run = await runComboPass(db, {
      fetcher: fakeFetcher({ feed }),
      nowSec: () => NOW,
    });
    // 第一页最旧的一行还比上一轮新:翻第二页,第二页接上了就停。
    expect(feed).toHaveBeenCalledTimes(2);
    expect(run).toMatchObject({
      pages: 2,
      inserted: 2,
      gap: false,
      newestTs: prevNewest + 50,
    });

    const again = await runComboPass(db, {
      fetcher: fakeFetcher({ feed }),
      nowSec: () => NOW + 60,
    });
    expect(again.inserted).toBe(0);
  });

  it("翻满页数还没接上:记缺口;第一页读不到:ok=false,查腿照做", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO config (key, value) VALUES ('combo_poll', ?)").run(
      JSON.stringify({
        startedAt: 0,
        finishedAt: 0,
        ok: true,
        error: null,
        pages: 1,
        inserted: 0,
        gap: false,
        newestTs: 1000,
        lastOkAt: 0,
        detailsOk: 0,
        detailsFailed: 0,
        refreshed: 0,
        purgedAt: NOW,
      }),
    );
    let n = 0;
    const deep = await runComboPass(db, {
      fetcher: fakeFetcher({
        feed: () => {
          n++;
          return page(
            [tradeAt(LIVE_COMBO_FILL_1, NOW - n, `0xd${n}`)],
            `C${n}`,
          );
        },
      }),
      nowSec: () => NOW,
    });
    expect(deep).toMatchObject({ ok: true, pages: FEED_MAX_PAGES, gap: true });

    const down = await runComboPass(db, {
      fetcher: fakeFetcher({
        feed: () => new Response("busy", { status: 503 }),
      }),
      nowSec: () => NOW + 60,
    });
    expect(down).toMatchObject({
      ok: false,
      error: "comboFeed 503",
      inserted: 0,
    });
    // 成交流没读到,上一轮的进度和最近一次成功的时刻都留着。
    expect(down.newestTs).toBe(deep.newestTs);
    expect(down.lastOkAt).toBe(NOW);
  });

  it("查腿失败按 10、20、30… 分钟退避,试满 MAX_ATTEMPTS 次就不再试", async () => {
    const db = openDb(":memory:");
    const failing = fakeFetcher({
      feed: () => page([LIVE_COMBO_FILL_1]),
      detail: () => new Response("busy", { status: 503 }),
    });
    let t = NOW;
    await runComboPass(db, { fetcher: failing, nowSec: () => t });
    const row = () =>
      db
        .prepare("SELECT attempts, next_try_at FROM combos WHERE combo_id = ?")
        .get(COMBO_1) as {
        attempts: number;
        next_try_at: number;
      };
    expect(row()).toEqual({ attempts: 1, next_try_at: NOW + 600 });
    t = NOW + 300; // 还没到点:不查
    expect(dueCombos(db, t)).toHaveLength(0);
    t = NOW + 600;
    await runComboPass(db, { fetcher: failing, nowSec: () => t });
    expect(row()).toEqual({ attempts: 2, next_try_at: NOW + 600 + 1200 });
    for (let i = 3; i <= MAX_ATTEMPTS; i++) {
      t = row().next_try_at;
      await runComboPass(db, { fetcher: failing, nowSec: () => t });
    }
    expect(row().attempts).toBe(MAX_ATTEMPTS);
    expect(dueCombos(db, t + 86_400)).toHaveLength(0);
  });

  it("查腿用最近一笔买入的钱包(卖家多半已经不拿仓了);没有买入才用卖家", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
       VALUES (?, ?, ?, ?, 'P', ?, 5000, 0.3, 1500, ?, 'A AND B', NULL)`,
    );
    ins.run("k1", "t1", "0xbuyer", "0x03a", "BUY", NOW - 300);
    ins.run("k2", "t2", "0xseller", "0x03a", "SELL", NOW - 60);
    ins.run("k3", "t3", "0xonlyseller", "0x03b", "SELL", NOW - 30);
    expect(dueCombos(db, NOW)).toEqual([
      { comboId: "0x03b", wallet: "0xonlyseller", refresh: false },
      { comboId: "0x03a", wallet: "0xbuyer", refresh: false },
    ]);
  });

  it("刷新:还没结算完、隔满 3 小时、有腿过了结束时间才刷;腿价乘积不覆盖", async () => {
    const db = openDb(":memory:");
    await runComboPass(db, {
      fetcher: fakeFetcher({ feed: () => page([LIVE_COMBO_FILL_1]) }),
      nowSec: () => NOW,
    });
    const product = (
      db.prepare("SELECT legs_product FROM combos").get() as {
        legs_product: number;
      }
    ).legs_product;
    // 3 小时后:第一条腿(11-08 00:30)还没到点,最后一条(只写了 slug 没写结束
    // 时间)算「没写结束时间」→ 照刷。
    expect(dueCombos(db, NOW + REFRESH_EVERY_SEC - 1)).toHaveLength(0);
    expect(dueCombos(db, NOW + REFRESH_EVERY_SEC)).toEqual([
      {
        comboId: COMBO_1,
        wallet: LIVE_COMBO_FILL_1.proxy_wallet,
        refresh: true,
      },
    ]);
    // 刷新时第五条腿输了:整单输。
    const lostLegs = actLegs((i) => (i === 4 ? "RESOLVED_LOSS" : "OPEN")).map(
      (l) => ({ ...l, leg_current_price: (l.leg_current_price as number) / 2 }),
    );
    const run = await runComboPass(db, {
      fetcher: fakeFetcher({
        feed: () => page([]),
        detail: (path) =>
          path.endsWith("/positions/combos")
            ? page([])
            : page([activityRow(lostLegs)]),
      }),
      nowSec: () => NOW + REFRESH_EVERY_SEC,
    });
    expect(run.refreshed).toBe(1);
    const c = db.prepare("SELECT * FROM combos").get() as Record<
      string,
      unknown
    >;
    expect(c).toMatchObject({
      status: "lost",
      legs_resolved: 1,
      legs_product: product,
    });
    // 结算完就不再刷。
    expect(dueCombos(db, NOW + 10 * REFRESH_EVERY_SEC)).toHaveLength(0);
  });

  it("所有腿都没到结束时间:不刷新", async () => {
    const db = openDb(":memory:");
    const future = actLegs().map((l) => ({
      ...l,
      market: { ...l.market, end_date: "2026-11-30T00:00:00Z" },
    }));
    await runComboPass(db, {
      fetcher: fakeFetcher({
        feed: () => page([LIVE_COMBO_FILL_1]),
        detail: (path) =>
          path.endsWith("/positions/combos")
            ? page([positionRow()])
            : page([activityRow(future)]),
      }),
      nowSec: () => NOW,
    });
    expect(dueCombos(db, NOW + 5 * REFRESH_EVERY_SEC)).toHaveLength(0);
  });

  it("清理:90 天前的成交删掉,没有成交指着的组合单和腿一起删", async () => {
    const db = openDb(":memory:");
    await runComboPass(db, {
      fetcher: fakeFetcher({ feed: () => page([LIVE_COMBO_FILL_1]) }),
      nowSec: () => NOW,
    });
    const later = LIVE_COMBO_FILL_1.timestamp + COMBO_KEEP_DAYS * 86_400 + 1;
    expect(purgeCombos(db, later)).toBe(1);
    for (const t of ["combo_fills", "combos", "combo_legs"]) {
      expect(
        (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n,
      ).toBe(0);
    }
  });
});

// ---- 读取 ------------------------------------------------------------------

function seedView() {
  const db = openDb(":memory:");
  const ins = db.prepare(
    `INSERT INTO combo_fills (key, tx_hash, wallet, combo_id, position_id, side, size, price, usd, ts, title, name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const fill = (
    key: string,
    wallet: string,
    combo: string,
    pos: string,
    side: string,
    size: number,
    price: number,
    ts: number,
    title = "A AND B",
  ) =>
    ins.run(
      key,
      key,
      wallet,
      combo,
      pos,
      side,
      size,
      price,
      size * price,
      ts,
      title,
      null,
    );
  const combo = db.prepare(
    `INSERT INTO combos (combo_id, legs_total, yes_position_id, no_position_id, legs_product, product_at, status, legs_resolved, first_fetched_at, fetched_at, attempts)
     VALUES (?, 2, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  );
  const leg = db.prepare(
    `INSERT INTO combo_legs (combo_id, leg_index, position_id, condition_id, market_id, outcome_index, outcome, question, slug, event_slug, event_title, end_date, status, resolved_at, price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', NULL, ?, NULL, ?)`,
  );
  const CID_A = `0x${"a".repeat(64)}`;
  // 组合单 X:腿 A(Yes)+ B(Over),还在进行;Y:腿 A(No)+ C,已经输了。
  combo.run(
    "0x03x",
    "PX_YES",
    "PX_NO",
    0.25,
    NOW - 3000,
    "open",
    0,
    NOW - 3000,
    NOW - 3000,
  );
  leg.run(
    "0x03x",
    0,
    "LA1",
    CID_A,
    "m-a",
    0,
    "Yes",
    "Market A?",
    "a",
    "OPEN",
    0.5,
  );
  leg.run(
    "0x03x",
    1,
    "LB1",
    null,
    "m-b",
    0,
    "Over",
    "Market B?",
    "b",
    "OPEN",
    0.5,
  );
  combo.run(
    "0x03y",
    "PY_YES",
    null,
    0.1,
    NOW - 90_000,
    "lost",
    1,
    NOW - 90_000,
    NOW - 100,
  );
  leg.run(
    "0x03y",
    0,
    "LA2",
    CID_A,
    "m-a",
    1,
    "No",
    "Market A?",
    "a",
    "OPEN",
    0.45,
  );
  leg.run(
    "0x03y",
    1,
    "LC1",
    null,
    "m-c",
    0,
    "Yes",
    "Market C?",
    "c",
    "RESOLVED_LOSS",
    0,
  );
  fill("f1", "0xw1", "0x03x", "PX_YES", "BUY", 10_000, 0.3, NOW - 3000); // $3,000
  fill("f2", "0xw2", "0x03x", "PX_NO", "BUY", 2_000, 0.75, NOW - 2000); // $1,500,反过来
  fill("f3", "0xw3", "0x03y", "PY_YES", "BUY", 100_000, 0.12, NOW - 90_000); // $12,000,超过 24 小时
  fill("f4", "0xw1", "0x03x", "PX_YES", "SELL", 5_000, 0.4, NOW - 1000); // 卖出
  fill(
    "f5",
    "0xw4",
    "0x03z",
    "PZ",
    "BUY",
    4_000,
    0.5,
    NOW - 500,
    "Lakers AND Celtics",
  ); // 腿还没查到
  fill("f6", "0xw5", "0x03x", "PX_YES", "BUY", 3_000, 0.5, NOW - 8 * 86_400); // 7 天外
  return db;
}

describe("loadComboView", () => {
  it("近 7 天新的在前;按买的那边翻结果;卖出没有结果;腿价乘积只配 30 分钟内的买入", () => {
    const db = seedView();
    const v = loadComboView(db, {
      minUsd: 1000,
      status: "all",
      q: "",
      nowSec: NOW,
    });
    expect(v.fills.map((f) => f.key)).toEqual(["f5", "f4", "f2", "f1", "f3"]);
    const by = (k: string) => v.fills.find((f) => f.key === k) as ComboFillView;
    expect(by("f1")).toMatchObject({
      pick: "yes",
      result: "open",
      legsProduct: 0.25,
      legsResolved: 0,
    });
    expect(by("f2")).toMatchObject({
      pick: "no",
      result: "open",
      legsProduct: null,
    });
    expect(by("f3")).toMatchObject({
      pick: "yes",
      result: "lost",
      legsProduct: 0.1,
    });
    // 卖出既没有输赢,也不配腿价乘积(溢价是买入的读数)。
    expect(by("f4")).toMatchObject({
      side: "SELL",
      result: null,
      legsProduct: null,
    });
    expect(by("f5")).toMatchObject({ pick: null, legs: null, result: null });
    expect(by("f1").legs?.map((l) => l.outcome)).toEqual(["Yes", "Over"]);
    expect(v.pendingLegs).toBe(1);
  });

  it("持仓接口没给出买的哪边:不判结果、不给腿价乘积,腿照样给", () => {
    const db = seedView();
    db.prepare(
      "UPDATE combos SET yes_position_id = NULL, no_position_id = NULL WHERE combo_id = '0x03x'",
    ).run();
    const v = loadComboView(db, {
      minUsd: 1000,
      status: "all",
      q: "",
      nowSec: NOW,
    });
    const f1 = v.fills.find((f) => f.key === "f1") as ComboFillView;
    expect(f1).toMatchObject({ pick: null, result: null, legsProduct: null });
    expect(f1.legs).toHaveLength(2);
    const open = loadComboView(db, {
      minUsd: 1000,
      status: "open",
      q: "",
      nowSec: NOW,
    });
    expect(open.fills).toEqual([]);
  });

  it("只知道一边的仓 id 也够:不是它就是另一边;id 写法不同(前导零)也认得", () => {
    const db = seedView();
    db.prepare(
      "UPDATE combos SET yes_position_id = '0042', no_position_id = NULL WHERE combo_id = '0x03x'",
    ).run();
    db.prepare(
      "UPDATE combo_fills SET position_id = '42' WHERE key = 'f1'",
    ).run();
    const v = loadComboView(db, {
      minUsd: 1000,
      status: "all",
      q: "",
      nowSec: NOW,
    });
    const by = (k: string) => v.fills.find((f) => f.key === k) as ComboFillView;
    expect(by("f1")).toMatchObject({ pick: "yes", result: "open" });
    expect(by("f2")).toMatchObject({ pick: "no", result: "open" });
    // 只知道反过来那边的:Y 的全中仓 id 换成只记在 no 上。
    db.prepare(
      "UPDATE combos SET yes_position_id = NULL, no_position_id = 'PY_NO' WHERE combo_id = '0x03y'",
    ).run();
    const w = loadComboView(db, {
      minUsd: 1000,
      status: "all",
      q: "",
      nowSec: NOW,
    });
    expect(w.fills.find((f) => f.key === "f3")).toMatchObject({
      pick: "yes",
      result: "lost",
    });
  });

  it("24 小时概况只算买入、不受筛选影响", () => {
    const db = seedView();
    const v = loadComboView(db, {
      minUsd: 10_000,
      status: "settled",
      q: "zzz",
      nowSec: NOW,
    });
    expect(v.day).toEqual({
      fills: 3,
      wallets: 3,
      usd: 3000 + 1500 + 2000,
      payout: 10_000 + 2_000 + 4_000,
      biggest: { usd: 3000, size: 10_000, wallet: "0xw1", ts: NOW - 3000 },
    });
  });

  it("筛选:最小金额、进行中 / 已结算、搜索(标题、钱包、腿的市场和结果)", () => {
    const db = seedView();
    const keys = (o: Partial<Parameters<typeof loadComboView>[1]>) =>
      loadComboView(db, {
        minUsd: 1000,
        status: "all",
        q: "",
        nowSec: NOW,
        ...o,
      }).fills.map((f) => f.key);
    expect(keys({ minUsd: 5000 })).toEqual(["f3"]);
    expect(keys({ status: "open" })).toEqual(["f2", "f1"]);
    expect(keys({ status: "settled" })).toEqual(["f3"]);
    expect(keys({ q: "lakers" })).toEqual(["f5"]);
    expect(keys({ q: "0xw2" })).toEqual(["f2"]);
    expect(keys({ q: "market c" })).toEqual(["f3"]);
    expect(keys({ q: "over" })).toEqual(["f4", "f2", "f1"]);
  });

  it("最常被组合的市场:按组合单个数、再按金额;押得最多的结果;价格取最近读的", () => {
    const db = seedView();
    const v = loadComboView(db, {
      minUsd: 1000,
      status: "all",
      q: "",
      nowSec: NOW,
    });
    // 汇总本身给全部市场;页面只要被 ≥2 个组合单押到的(m-c、m-b 各只有一个)。
    expect(
      aggregateComboMarkets(v.fills).map((m) => [
        m.key,
        m.combos,
        m.wallets,
        m.usd,
      ]),
    ).toEqual([
      ["m-a", 2, 3, 3000 + 1500 + 12_000],
      ["m-c", 1, 1, 12_000],
      ["m-b", 1, 2, 3000 + 1500],
    ]);
    expect(v.markets.map((m) => m.key)).toEqual(["m-a"]);
    const a = v.markets[0];
    expect(a.conditionId).toBe(`0x${"a".repeat(64)}`);
    // Yes、No 各一个组合单,No 那边的金额大($12,000 对 $4,500):押得最多的是
    // No,价格、状态也是 No 那条腿的,不和 Yes 的混。
    expect(a).toMatchObject({
      topOutcome: "No",
      topOutcomeCombos: 1,
      topPrice: 0.45,
      topStatus: "OPEN",
    });
    expect(aggregateComboMarkets(v.fills)[1]).toMatchObject({
      key: "m-c",
      topOutcome: "Yes",
      topPrice: 0,
      topStatus: "RESOLVED_LOSS",
    });
  });
});

describe("aggregateComboMarkets", () => {
  it("卖出和没腿的不算;同一组合单多笔买入只算一个组合单", () => {
    const leg = {
      index: 0,
      positionId: null,
      conditionId: null,
      marketId: "m",
      outcomeIndex: 0,
      outcome: "Yes",
      question: "Q?",
      slug: "",
      eventSlug: "",
      eventTitle: "",
      endDate: null,
      status: "OPEN",
      resolvedAt: null,
      price: 0.5,
    };
    const f = (
      key: string,
      side: "BUY" | "SELL",
      legs: (typeof leg)[] | null,
    ) =>
      ({
        key,
        side,
        legs,
        comboId: "0x03k",
        wallet: key,
        usd: 100,
        legsAt: 1,
      }) as unknown as ComboFillView;
    const got = aggregateComboMarkets([
      f("a", "BUY", [leg]),
      f("b", "BUY", [leg]),
      f("c", "SELL", [leg]),
      f("d", "BUY", null),
    ]);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ combos: 1, wallets: 2, usd: 200 });
  });

  it("同一个结果的价格取最近一次读到的;押的组合单一样多时按金额、再按名字", () => {
    const leg = (outcome: string, price: number, status = "OPEN") => ({
      index: 0,
      positionId: null,
      conditionId: null,
      marketId: "m",
      outcomeIndex: 0,
      outcome,
      question: "Q?",
      slug: "",
      eventSlug: "",
      eventTitle: "",
      endDate: null,
      status,
      resolvedAt: null,
      price,
    });
    const f = (
      combo: string,
      usd: number,
      legsAt: number,
      l: ReturnType<typeof leg>,
    ) =>
      ({
        key: combo,
        side: "BUY",
        legs: [l],
        comboId: combo,
        wallet: combo,
        usd,
        legsAt,
      }) as unknown as ComboFillView;
    const got = aggregateComboMarkets([
      f("x", 100, 10, leg("Lakers", 0.6)),
      f("y", 100, 30, leg("Lakers", 0.65)),
      f("z", 100, 20, leg("Celtics", 0.4)),
      f("w", 300, 40, leg("Celtics", 0.35)),
    ]);
    expect(got[0]).toMatchObject({
      combos: 4,
      topOutcome: "Celtics",
      topOutcomeCombos: 2,
      topPrice: 0.35,
    });
    const tie = aggregateComboMarkets([
      f("x", 100, 10, leg("B", 0.5)),
      f("y", 100, 20, leg("A", 0.5, "RESOLVED_WIN")),
    ]);
    expect(tie[0]).toMatchObject({
      topOutcome: "A",
      topStatus: "RESOLVED_WIN",
    });
  });
});
