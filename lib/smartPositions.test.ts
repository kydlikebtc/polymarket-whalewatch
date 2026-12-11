import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { MOVES_KEEP_DAYS } from "./holdingsRules";
import { LAG_SLACK_SEC } from "./positionMoves";
import {
  aggregateHoldings,
  DAILY_KEEP_DAYS,
  fetchWalletBook,
  filterHoldings,
  FRESH_SEC,
  LONG_SEC,
  loadLatestSnapshot,
  maybeSnapshotSmartPositions,
  parsePositions,
  RANK_CAP_USD,
  readLastRun,
  ROW_MAX_AGE_SEC,
  ROWS_PER_WALLET,
  runSmartPositionsSnapshot,
  settledKeysOf,
  sideMatches,
  WALLET_FLOOR_USD,
  type SmartPosition,
  type StoredPosition,
  type WalletBook,
} from "./smartPositions";

const NOW = 1_793_700_000; // 2026-11-03 ~10:40Z

// /v2/positions 的线上原样行(2026-11-03 实测,status=OPEN,按市值降序)。
// 曼城夺冠这个市场两个池子钱包各押一边:BreakTheBank 押 No,RJW1 押 Yes。
const LIVE_BTB_MANCITY_NO = {
  proxy_wallet: "0xf0318c32136c2db7fec88b84869aee6a1106c80c",
  token_id:
    "15595081936246780886940656289399636714509677762753928040257148545998496082698",
  condition_id:
    "0x86e8f678e6cebb9596ffbb5a736b2ff9f36b12905d5b65b1556329c28533c7a1",
  current_size: 454675.9778,
  avg_price: 0.7099,
  entry_cost_usdc: 322805.6227,
  entry_fees_usdc: 4666.111408,
  total_cost_usdc: 327471.734108,
  current_price: 0.895,
  current_value: 406935.0001,
  total_size: 858497.4161,
  realized_pnl: -63.4612,
  unrealized_pnl: 84129.3773,
  total_pnl: 84065.9161,
  percent_pnl: 26.0619,
  percent_realized_pnl: -33.2352,
  status: "OPEN",
  redeemable: false,
  mergeable: false,
  negative_risk: true,
  archived: false,
  title:
    "Will Manchester City win the 2026-27 English Premier League (EPL) Championship?",
  slug: "will-manchester-city-win-the-2026-27-english-premier-league-epl-championship-20260701200428761",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/epl-2027-champion-20260701200428749-KFJD-iJWObEe.png",
  event_id: "659518",
  event_slug: "epl-2027-champion-20260701200428749",
  outcome: "No",
  outcome_index: 1,
  opposite_outcome: "Yes",
  opposite_token_id:
    "19864216715488298679276291756659013279877343825699353033505020208765688353462",
  end_date: "2027-05-30",
  last_event_at: 1789743523,
  first_entry_at: 1785930377,
  name: "BreakTheBank",
  profile_image: "",
  verified: false,
};
const LIVE_BTB_SENATE_YES = {
  proxy_wallet: "0xf0318c32136c2db7fec88b84869aee6a1106c80c",
  token_id:
    "113287701564209339913693347405685749986285999146352375265161592243948562084773",
  condition_id:
    "0x307a1ed89d60b61002dd5bbf00e1408c5ed2ab3fcdb056191ca7ef9bc34d38f3",
  current_size: 378211.91,
  avg_price: 0.67,
  entry_cost_usdc: 253401.9797,
  entry_fees_usdc: 0.0,
  total_cost_usdc: 253401.9797,
  current_price: 0.765,
  current_value: 289332.1111,
  total_size: 456572.5957,
  realized_pnl: -3048.8522,
  unrealized_pnl: 35930.1313,
  total_pnl: 32881.2791,
  percent_pnl: 14.1791,
  percent_realized_pnl: -5.4172,
  status: "OPEN",
  redeemable: false,
  mergeable: false,
  negative_risk: true,
  archived: false,
  title:
    "Will the Democratic Party control the Senate after the 2026 Midterm elections?",
  slug: "will-the-democratic-party-control-the-senate-after-the-2026-midterm-elections",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/will-the-democratic-party-control-the-senate-after-the-2026-midterm-elections-JJ9h02JGR09z.png",
  event_id: "32224",
  event_slug: "which-party-will-win-the-senate-in-2026",
  outcome: "Yes",
  outcome_index: 0,
  opposite_outcome: "No",
  opposite_token_id:
    "107118433685650702332040991454078902188473746599223732907923581436160160612542",
  end_date: "2026-11-04",
  last_event_at: 1793367795,
  first_entry_at: 1792746992,
  name: "BreakTheBank",
  profile_image: "",
  verified: false,
};
const LIVE_RJW1_MANCITY_YES = {
  proxy_wallet: "0x85f031d069de300055900c4055c1baeb6bde3f67",
  token_id:
    "19864216715488298679276291756659013279877343825699353033505020208765688353462",
  condition_id:
    "0x86e8f678e6cebb9596ffbb5a736b2ff9f36b12905d5b65b1556329c28533c7a1",
  current_size: 1099999.3568,
  avg_price: 0.2899,
  entry_cost_usdc: 318941.615,
  entry_fees_usdc: 500.39815,
  total_cost_usdc: 319442.01315,
  current_price: 0.105,
  current_value: 115499.9324,
  total_size: 1099999.3568,
  realized_pnl: 0.0,
  unrealized_pnl: -203441.6826,
  total_pnl: -203441.6826,
  percent_pnl: -63.7864,
  percent_realized_pnl: -63.7864,
  status: "OPEN",
  redeemable: false,
  mergeable: false,
  negative_risk: true,
  archived: false,
  title:
    "Will Manchester City win the 2026-27 English Premier League (EPL) Championship?",
  slug: "will-manchester-city-win-the-2026-27-english-premier-league-epl-championship-20260701200428761",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/epl-2027-champion-20260701200428749-KFJD-iJWObEe.png",
  event_id: "659518",
  event_slug: "epl-2027-champion-20260701200428749",
  outcome: "Yes",
  outcome_index: 0,
  opposite_outcome: "No",
  opposite_token_id:
    "15595081936246780886940656289399636714509677762753928040257148545998496082698",
  end_date: "2027-05-30",
  last_event_at: 1785930377,
  first_entry_at: 1784555698,
  name: "RJW1",
  profile_image: "",
  verified: false,
};
// status=OPEN 照样混进来的已结算行(另一个钱包,同日实测)。
const LIVE_REDEEMABLE_LAZIO = {
  proxy_wallet: "0x61a3f1ef9c9618f532eb49f0cb260486c168e508",
  token_id:
    "10423077017536227744893458626689827433694835791617256424008626851311947883843",
  condition_id:
    "0xcd98388d3efdf367aa39e54ad1964db20dbdc2e996d285d1c98f5d942fdecb3f",
  current_size: 60312.7084,
  avg_price: 0.3885,
  entry_cost_usdc: 23433.4316,
  entry_fees_usdc: 716.44026,
  total_cost_usdc: 24149.87186,
  current_price: 0.0,
  current_value: 0.0,
  total_size: 60312.7084,
  realized_pnl: -716.4403,
  unrealized_pnl: -23433.4316,
  total_pnl: -24149.8719,
  percent_pnl: -99.9999,
  percent_realized_pnl: -100.0,
  status: "REDEEMABLE",
  redeemable: true,
  mergeable: false,
  negative_risk: false,
  archived: false,
  title: "Spread: SS Lazio (-1.5)",
  slug: "sea-laz-cag-2026-11-01-spread-home-1pt5",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/Serie-A-Logo.png",
  event_id: "1215977",
  event_slug: "sea-laz-cag-2026-11-01-more-markets",
  outcome: "SS Lazio",
  outcome_index: 0,
  opposite_outcome: "Cagliari Calcio",
  opposite_token_id:
    "23947803356422423955530623055971034811820303404938247057185049143667716962164",
  end_date: "2026-11-01",
  last_event_at: 1793549802,
  first_entry_at: 1793540883,
  name: "ch27er",
  profile_image: "",
  verified: false,
};

const BTB = LIVE_BTB_MANCITY_NO.proxy_wallet;
const RJW1 = LIVE_RJW1_MANCITY_YES.proxy_wallet;
const MANCITY = LIVE_BTB_MANCITY_NO.condition_id;

const addr = (n: number) => `0xab${n.toString(16).padStart(38, "0")}`;
const cid = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function pos(
  over: Partial<StoredPosition> & {
    wallet: string;
    conditionId: string;
    outcomeIndex: 0 | 1;
  },
): StoredPosition {
  return {
    outcome: over.outcomeIndex === 0 ? "Yes" : "No",
    title: `Market ${over.conditionId.slice(-4)}`,
    slug: `market-${over.conditionId.slice(-4)}`,
    eventSlug: "event",
    endDate: "2026-12-31",
    name: null,
    size: 10_000,
    costUsd: 5_000,
    curPrice: 0.6,
    valueUsd: 6_000,
    firstEntryAt: NOW - 10 * 86_400,
    lastEventAt: NOW - 86_400,
    mergeable: false,
    fetchedAt: NOW,
    ...over,
  };
}

const stored = (ps: SmartPosition[], fetchedAt = NOW): StoredPosition[] =>
  ps.map((p) => ({ ...p, fetchedAt }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parsePositions", () => {
  it("线上原样行:成本取 entry_cost_usdc,均价 = 成本 / 股数 ≈ 上游 avg_price;已结算行不收", () => {
    const out = parsePositions(BTB.toUpperCase().replace("0X", "0x"), [
      LIVE_BTB_MANCITY_NO,
      LIVE_BTB_SENATE_YES,
      LIVE_REDEEMABLE_LAZIO,
    ]);
    expect(out).toHaveLength(2);
    const [mc, senate] = out;
    expect(mc).toEqual({
      wallet: BTB,
      conditionId: MANCITY,
      outcomeIndex: 1,
      outcome: "No",
      title:
        "Will Manchester City win the 2026-27 English Premier League (EPL) Championship?",
      slug: LIVE_BTB_MANCITY_NO.slug,
      eventSlug: "epl-2027-champion-20260701200428749",
      // 11-03 的原样行还没有 event_title / group_item_title(12-04 才加):读成空串。
      eventTitle: "",
      groupItemTitle: "",
      endDate: "2027-05-30",
      name: "BreakTheBank",
      size: 454675.9778,
      costUsd: 322805.6227,
      curPrice: 0.895,
      valueUsd: 406935.0001,
      firstEntryAt: 1785930377,
      lastEventAt: 1789743523,
      mergeable: false,
    });
    expect(mc.costUsd / mc.size).toBeCloseTo(LIVE_BTB_MANCITY_NO.avg_price, 3);
    expect(senate.outcomeIndex).toBe(0);
    expect(senate.endDate).toBe("2026-11-04");
  });

  it("边角:状态不是 OPEN、不是 0/1 两边、缺成本、灰尘、重复、自动名、字符串数字", () => {
    const base = {
      condition_id: cid(1).toUpperCase().replace("0X", "0x"),
      outcome_index: 0,
      outcome: "Yes",
      title: "T",
      current_size: 100,
      entry_cost_usdc: 50,
      current_price: 0.6,
      current_value: 60,
      status: "OPEN",
      redeemable: false,
    };
    const out = parsePositions(addr(1), [
      { ...base, status: "REDEEMABLE" }, // redeemable 没标,看 status
      { ...base, outcome_index: 999, condition_id: cid(2) }, // 组合单那种
      { ...base, condition_id: cid(3), entry_cost_usdc: null, avg_price: null },
      { ...base, condition_id: cid(4), entry_cost_usdc: null, avg_price: 0.25 },
      {
        ...base,
        condition_id: cid(5),
        current_value: 0.5,
        entry_cost_usdc: 0.5,
      },
      {
        ...base,
        condition_id: cid(6),
        current_size: "200",
        current_value: "120",
        entry_cost_usdc: "80",
        first_entry_at: "1793000000",
        name: `${addr(9)}-1712345678901`,
      },
      { ...base }, // 第一次出现:收
      { ...base, current_value: 1 }, // 同一边第二行:不收
      { ...base, condition_id: "0x1234" }, // condition 不是 64 位
    ]);
    expect(out.map((p) => p.conditionId)).toEqual([cid(4), cid(6), cid(1)]);
    expect(out[0].costUsd).toBeCloseTo(25, 9); // avg_price × 股数
    expect(out[1]).toMatchObject({
      size: 200,
      valueUsd: 120,
      costUsd: 80,
      firstEntryAt: 1793000000,
      name: null, // 地址复读不当名字
    });
    expect(out[2].valueUsd).toBe(60);
  });
});

describe("fetchWalletBook", () => {
  const page = (rows: unknown[], nextCursor: string | null) => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: rows,
      pagination: { has_more: nextCursor !== null, next_cursor: nextCursor },
    }),
  });

  it("一次请求:OPEN、1 股以上、按市值降序、前 200 行、带整轮共用的 _cb", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(page([LIVE_BTB_MANCITY_NO], null));
    vi.stubGlobal("fetch", fetchMock);
    const book = await fetchWalletBook(BTB, "run1");
    expect(book.positions).toHaveLength(1);
    expect(book.truncated).toBe(false);
    const u = new URL(String(fetchMock.mock.calls[0][0]));
    expect(u.origin + u.pathname).toBe(
      "https://data-api.polymarket.com/v2/positions",
    );
    expect(Object.fromEntries(u.searchParams)).toEqual({
      user: BTB,
      status: "OPEN",
      filter_type: "TOKENS",
      filter_amount: "1",
      sort_by: "CURRENT_VALUE",
      sort_direction: "DESC",
      _cb: "run1",
      limit: String(ROWS_PER_WALLET),
    });
  });

  it("后面还有行、且这一页最小的一行仍过门槛,才算没取全", async () => {
    const small = { ...LIVE_BTB_SENATE_YES, current_value: 500 };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          page([LIVE_BTB_MANCITY_NO, LIVE_BTB_SENATE_YES], "c1"),
        )
        .mockResolvedValueOnce(page([LIVE_BTB_MANCITY_NO, small], "c2"))
        .mockResolvedValueOnce(
          page([LIVE_BTB_MANCITY_NO, LIVE_BTB_SENATE_YES], null),
        ),
    );
    expect((await fetchWalletBook(BTB, "x")).truncated).toBe(true);
    expect((await fetchWalletBook(BTB, "x")).truncated).toBe(false);
    expect((await fetchWalletBook(BTB, "x")).truncated).toBe(false);
  });

  it("没有下一页才算整本;已结算、等赎回的行记进 settledKeys,不进持仓", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          page([LIVE_BTB_MANCITY_NO, LIVE_REDEEMABLE_LAZIO], null),
        )
        .mockResolvedValueOnce(page([LIVE_BTB_MANCITY_NO], "c1")),
    );
    const whole = await fetchWalletBook(BTB, "x");
    expect(whole.complete).toBe(true);
    expect(whole.positions.map((p) => p.conditionId)).toEqual([MANCITY]);
    expect(whole.settledKeys).toEqual([
      `${LIVE_REDEEMABLE_LAZIO.condition_id}:0`,
    ]);
    const part = await fetchWalletBook(BTB, "x");
    expect(part.complete).toBe(false);
    expect(part.settledKeys).toEqual([]);
  });

  it("非 2xx 抛错,由快照那一层记成这个钱包没取到", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 410 }),
    );
    await expect(fetchWalletBook(BTB, "x")).rejects.toThrow(
      "smartPositions 410",
    );
  });
});

describe("settledKeysOf", () => {
  it("redeemable 或状态不是 OPEN 的行;地址转小写;认不出的行跳过", () => {
    const upper = LIVE_REDEEMABLE_LAZIO.condition_id
      .toUpperCase()
      .replace("0X", "0x");
    expect(
      settledKeysOf([
        LIVE_BTB_MANCITY_NO, // OPEN
        { ...LIVE_BTB_SENATE_YES, status: "CLOSED", redeemable: false },
        { ...LIVE_REDEEMABLE_LAZIO, condition_id: upper, status: null },
        { condition_id: "0xbad", outcome_index: 0, redeemable: true },
        null,
      ]).sort(),
    ).toEqual(
      [
        `${LIVE_BTB_SENATE_YES.condition_id}:0`,
        `${LIVE_REDEEMABLE_LAZIO.condition_id}:0`,
      ].sort(),
    );
  });
});

describe("aggregateHoldings", () => {
  it("线上曼城市场:两边各一个钱包,市值大的一边在前;浮盈亏与上游 unrealized_pnl 对得上", () => {
    const rows = stored([
      ...parsePositions(BTB, [LIVE_BTB_MANCITY_NO]),
      ...parsePositions(RJW1, [LIVE_RJW1_MANCITY_YES]),
    ]);
    const [m] = aggregateHoldings(rows);
    expect(m.conditionId).toBe(MANCITY);
    expect(m.endDate).toBe("2027-05-30");
    expect(m.hedged).toEqual([]);
    const [no, yes] = m.sides;
    expect(no).toMatchObject({
      outcomeIndex: 1,
      outcome: "No",
      walletCount: 1,
      valueUsd: 406935.0001,
      curPrice: 0.895,
      firstEntryMin: 1785930377,
      firstEntryMax: 1785930377,
      entryComplete: true,
      rankUsd: RANK_CAP_USD,
      topShare: 1,
    });
    expect(no.unrealizedUsd).toBeCloseTo(LIVE_BTB_MANCITY_NO.unrealized_pnl, 2);
    expect(no.avgPrice).toBeCloseTo(0.71, 2);
    expect(no.wallets[0]).toMatchObject({
      wallet: BTB,
      name: "BreakTheBank",
      otherSideUsd: null,
    });
    expect(yes).toMatchObject({
      outcomeIndex: 0,
      outcome: "Yes",
      walletCount: 1,
    });
    expect(yes.unrealizedUsd).toBeCloseTo(
      LIVE_RJW1_MANCITY_YES.unrealized_pnl,
      2,
    );
    expect(yes.avgPrice).toBeCloseTo(0.29, 2);
  });

  it("人头门槛看成本和现值里大的那个;两边都有仓的钱包按倍数分「有方向」和「对冲」", () => {
    const m = cid(10);
    const [market] = aggregateHoldings([
      // 小仓:成本、现值都不到门槛 → 不算
      pos({
        wallet: addr(1),
        conditionId: m,
        outcomeIndex: 0,
        valueUsd: 900,
        costUsd: 800,
      }),
      // 亏成这样还拿着:现值 $500,成本 $5,000 → 算
      pos({
        wallet: addr(2),
        conditionId: m,
        outcomeIndex: 0,
        valueUsd: 500,
        costUsd: 5_000,
      }),
      // 两边都有、Yes 是 No 的 2.5 倍 → 只算 Yes,No 那点记在 otherSideUsd
      pos({
        wallet: addr(3),
        conditionId: m,
        outcomeIndex: 0,
        valueUsd: 10_000,
      }),
      pos({
        wallet: addr(3),
        conditionId: m,
        outcomeIndex: 1,
        valueUsd: 4_000,
      }),
      // 两边差不多(不到 2 倍)→ 对冲,两边都不算
      pos({
        wallet: addr(4),
        conditionId: m,
        outcomeIndex: 0,
        valueUsd: 10_000,
      }),
      pos({
        wallet: addr(4),
        conditionId: m,
        outcomeIndex: 1,
        valueUsd: 6_000,
      }),
      // 两边都是小钱的对冲 → 连对冲名单都不进
      pos({
        wallet: addr(5),
        conditionId: m,
        outcomeIndex: 0,
        valueUsd: 300,
        costUsd: 200,
      }),
      pos({
        wallet: addr(5),
        conditionId: m,
        outcomeIndex: 1,
        valueUsd: 250,
        costUsd: 200,
      }),
      // 只押 No 的一个
      pos({
        wallet: addr(6),
        conditionId: m,
        outcomeIndex: 1,
        valueUsd: 2_000,
      }),
    ]);
    const [yes, no] = market.sides;
    expect(yes.outcomeIndex).toBe(0);
    expect(yes.wallets.map((w) => [w.wallet, w.otherSideUsd])).toEqual([
      [addr(3), 4_000],
      [addr(2), null],
    ]);
    expect(no.wallets.map((w) => w.wallet)).toEqual([addr(6)]);
    expect(market.hedged).toEqual([
      { wallet: addr(4), name: null, valueUsd: [10_000, 6_000] },
    ]);
    expect(WALLET_FLOOR_USD).toBe(1_000);
  });

  it("排序:人数优先;同人数比封顶市值,一个大户撑不起一个市场", () => {
    const even = cid(20); // 两个 $150k:封顶后 $200k
    const whale = cid(21); // $1M + $10k:封顶后 $110k,合计却大得多
    const crowd = cid(22); // 三个小钱包:人数多,排第一
    const out = aggregateHoldings([
      pos({
        wallet: addr(1),
        conditionId: whale,
        outcomeIndex: 0,
        valueUsd: 1_000_000,
      }),
      pos({
        wallet: addr(2),
        conditionId: whale,
        outcomeIndex: 0,
        valueUsd: 10_000,
      }),
      pos({
        wallet: addr(3),
        conditionId: even,
        outcomeIndex: 1,
        valueUsd: 150_000,
      }),
      pos({
        wallet: addr(4),
        conditionId: even,
        outcomeIndex: 1,
        valueUsd: 150_000,
      }),
      pos({
        wallet: addr(5),
        conditionId: crowd,
        outcomeIndex: 0,
        valueUsd: 2_000,
      }),
      pos({
        wallet: addr(6),
        conditionId: crowd,
        outcomeIndex: 0,
        valueUsd: 2_000,
      }),
      pos({
        wallet: addr(7),
        conditionId: crowd,
        outcomeIndex: 0,
        valueUsd: 2_000,
      }),
      // crowd 的另一边 1 个钱包:排在后面
      pos({
        wallet: addr(8),
        conditionId: crowd,
        outcomeIndex: 1,
        valueUsd: 50_000,
      }),
    ]);
    expect(out.map((m) => m.conditionId)).toEqual([crowd, even, whale]);
    expect(out[0].sides.map((s) => s.walletCount)).toEqual([3, 1]);
    expect(out[1].sides[0].rankUsd).toBe(200_000);
    expect(out[2].sides[0]).toMatchObject({
      rankUsd: 110_000,
      valueUsd: 1_010_000,
    });
    expect(out[2].sides[0].topShare).toBeCloseTo(1_000_000 / 1_010_000, 9);
  });

  it("现价取每边最新的一行;有钱包缺建仓时间,这一边就不判持有时长", () => {
    const m = cid(30);
    const [market] = aggregateHoldings([
      pos({
        wallet: addr(1),
        conditionId: m,
        outcomeIndex: 0,
        curPrice: 0.4,
        fetchedAt: NOW - 3600,
      }),
      pos({
        wallet: addr(2),
        conditionId: m,
        outcomeIndex: 0,
        curPrice: 0.55,
        firstEntryAt: null,
      }),
    ]);
    expect(market.sides[0]).toMatchObject({
      curPrice: 0.55,
      entryComplete: false,
      firstEntryMin: NOW - 10 * 86_400,
    });
    expect(sideMatches(market.sides[0], "long", NOW + LONG_SEC)).toBe(false);
  });
});

describe("filterHoldings / sideMatches", () => {
  const fresh = cid(40); // 两个钱包都是 3 天、5 天前进的
  const long = cid(41); // 两个都拿了 40 天以上
  const mixed = cid(42); // 一个 2 天、一个 60 天
  const solo = cid(43); // 只有 1 个钱包
  const markets = aggregateHoldings([
    pos({
      wallet: addr(1),
      conditionId: fresh,
      outcomeIndex: 0,
      firstEntryAt: NOW - 3 * 86_400,
      title: "Fed cuts in December?",
    }),
    pos({
      wallet: addr(2),
      conditionId: fresh,
      outcomeIndex: 0,
      firstEntryAt: NOW - 5 * 86_400,
    }),
    pos({
      wallet: addr(3),
      conditionId: long,
      outcomeIndex: 1,
      firstEntryAt: NOW - 40 * 86_400,
    }),
    pos({
      wallet: addr(4),
      conditionId: long,
      outcomeIndex: 1,
      firstEntryAt: NOW - 90 * 86_400,
    }),
    pos({
      wallet: addr(5),
      conditionId: mixed,
      outcomeIndex: 0,
      firstEntryAt: NOW - 2 * 86_400,
    }),
    pos({
      wallet: addr(6),
      conditionId: mixed,
      outcomeIndex: 0,
      firstEntryAt: NOW - 60 * 86_400,
    }),
    pos({
      wallet: addr(7),
      conditionId: solo,
      outcomeIndex: 1,
      firstEntryAt: NOW - 86_400,
      slug: "lakers-title",
    }),
  ]);
  const ids = (r: { markets: { conditionId: string }[] }) =>
    r.markets.map((m) => m.conditionId).sort();
  const base = { hold: "all" as const, minWallets: 2, q: "", atSec: NOW };

  it("最少钱包看人最多的那一边;刚建仓 = 全在 7 天内,拿了很久 = 全在 30 天以上", () => {
    expect(ids(filterHoldings(markets, base))).toEqual(
      [fresh, long, mixed].sort(),
    );
    expect(filterHoldings(markets, { ...base, minWallets: 1 }).total).toBe(4);
    expect(ids(filterHoldings(markets, { ...base, hold: "fresh" }))).toEqual([
      fresh,
    ]);
    expect(ids(filterHoldings(markets, { ...base, hold: "long" }))).toEqual([
      long,
    ]);
    // 边界:刚建仓看最早进的那个(5 天前)恰好满 7 天;拿了很久看最晚进的
    // 那个(3 天前)恰好满 30 天
    const side = markets.find((m) => m.conditionId === fresh)!.sides[0];
    expect(sideMatches(side, "fresh", NOW - 5 * 86_400 + FRESH_SEC)).toBe(true);
    expect(sideMatches(side, "fresh", NOW - 5 * 86_400 + FRESH_SEC + 1)).toBe(
      false,
    );
    expect(sideMatches(side, "long", NOW - 3 * 86_400 + LONG_SEC)).toBe(true);
    expect(sideMatches(side, "long", NOW - 3 * 86_400 + LONG_SEC - 1)).toBe(
      false,
    );
  });

  it("搜索看标题和 slug,不分大小写;limit 只截列表不改 total", () => {
    expect(ids(filterHoldings(markets, { ...base, q: "  fed CUTS " }))).toEqual(
      [fresh],
    );
    expect(
      ids(filterHoldings(markets, { ...base, minWallets: 1, q: "LAKERS" })),
    ).toEqual([solo]);
    const cut = filterHoldings(markets, { ...base, minWallets: 1, limit: 2 });
    expect(cut.total).toBe(4);
    expect(cut.markets).toHaveLength(2);
  });
});

describe("runSmartPositionsSnapshot", () => {
  const W1 = addr(1); // 手工白名单
  const W2 = addr(2); // 自动入池;这一轮取不到
  const W3 = addr(3); // 做市:不拍,旧行删掉
  const W4 = addr(4); // 库里存成大写
  const W5 = addr(5); // 已离开池子:旧行删掉
  const M = cid(50);
  const M2 = cid(51);

  function seed() {
    const db = openDb(":memory:");
    const sw = db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, ?, ?)",
    );
    sw.run(W1, 80, 1);
    sw.run(W2, 60, 0);
    sw.run(W3, 50, 0);
    sw.run(W4.toUpperCase().replace("0X", "0x"), 55, 0);
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded) VALUES (?, ?)",
    ).run(W3, 1500);
    const old = db.prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, size, cost_usd, value_usd, fetched_at)
       VALUES (?, ?, 0, 'Yes', 'old', 100, 5000, 6000, ?)`,
    );
    old.run(W2, M, NOW - 3600);
    old.run(W3, M, NOW - 3600);
    old.run(W5, M, NOW - 3600);
    return db;
  }

  const book = (
    positions: SmartPosition[],
    truncated = false,
    over: Partial<WalletBook> = {},
  ): WalletBook => ({
    positions,
    truncated,
    complete: !truncated,
    settledKeys: [],
    ...over,
  });
  const p = (
    wallet: string,
    conditionId: string,
    outcomeIndex: 0 | 1,
    valueUsd: number,
  ): SmartPosition => {
    const { fetchedAt: _f, ...rest } = pos({
      wallet,
      conditionId,
      outcomeIndex,
      valueUsd,
    });
    return rest;
  };

  it("非做市钱包各取一次;取到的整钱包替换,取不到的留上一轮;离池和做市的删掉;记下这一轮", async () => {
    const db = seed();
    const fetchBook = vi.fn(async (wallet: string, _cb: string) => {
      if (wallet === W2) throw new Error("smartPositions 429");
      if (wallet === W1)
        return book([p(W1, M, 0, 20_000), p(W1, M2, 1, 3_000)], true);
      return book([p(W4, M, 0, 8_000)]);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = await runSmartPositionsSnapshot(db, {
      fetchBook,
      nowSec: () => NOW,
    });
    expect(fetchBook.mock.calls.map((c) => c[0]).sort()).toEqual([W1, W2, W4]);
    expect(new Set(fetchBook.mock.calls.map((c) => c[1])).size).toBe(1);
    expect(run).toEqual({
      startedAt: NOW,
      finishedAt: NOW,
      pool: 3,
      skippedMm: 1,
      ok: 2,
      failed: 1,
      truncated: 1,
      rows: 3,
      firstError: "smartPositions 429",
      // W1、W4 是第一次取到(表里没有它们的行):只存不比。
      compared: 0,
      moves: 0,
      held: 0,
      exitsUnconfirmed: 0,
      retracted: 0,
      inconsistent: 0,
    });
    expect(readLastRun(db)).toEqual(run);
    const rows = db
      .prepare(
        "SELECT wallet, condition_id, fetched_at FROM smart_positions ORDER BY wallet, condition_id",
      )
      .all();
    expect(rows).toEqual([
      { wallet: W1, condition_id: M, fetched_at: NOW },
      { wallet: W1, condition_id: M2, fetched_at: NOW },
      { wallet: W2, condition_id: M, fetched_at: NOW - 3600 }, // 沿用上一轮
      { wallet: W4, condition_id: M, fetched_at: NOW },
    ]);

    // 存档:M 的 Yes 有 W1、W2(上一轮)、W4 三个人 → 存;M2 只有 1 个 → 不存
    const daily = db
      .prepare(
        "SELECT day, condition_id, outcome_index, wallets, snapshot_ts FROM smart_positions_daily",
      )
      .all();
    expect(daily).toEqual([
      {
        day: "2026-11-03",
        condition_id: M,
        outcome_index: 0,
        wallets: 3,
        snapshot_ts: NOW,
      },
    ]);
  });

  it("整轮都失败:不动持仓、不写存档;10 分钟后重试。正常的一轮之后 55 分钟才拍下一次", async () => {
    const db = seed();
    const down = vi.fn(async () => {
      throw new Error("smartPositions 503");
    });
    const failed = await maybeSnapshotSmartPositions(db, {
      fetchBook: down,
      nowSec: () => NOW,
    });
    expect(failed).toMatchObject({ ok: 0, failed: 3 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM smart_positions_daily").get(),
    ).toEqual({ n: 0 });
    // 做市和离池的照样清掉,取不到的 W2 留着
    expect(db.prepare("SELECT wallet FROM smart_positions").all()).toEqual([
      { wallet: W2 },
    ]);

    const ok = vi.fn(async (wallet: string) => book([p(wallet, M, 0, 5_000)]));
    expect(
      await maybeSnapshotSmartPositions(db, {
        fetchBook: ok,
        nowSec: () => NOW + 10 * 60 - 1,
      }),
    ).toBeNull();
    const retried = await maybeSnapshotSmartPositions(db, {
      fetchBook: ok,
      nowSec: () => NOW + 10 * 60,
    });
    expect(retried).toMatchObject({ ok: 3, failed: 0 });
    const t1 = NOW + 10 * 60;
    expect(
      await maybeSnapshotSmartPositions(db, {
        fetchBook: ok,
        nowSec: () => t1 + 55 * 60 - 1,
      }),
    ).toBeNull();
    expect(
      await maybeSnapshotSmartPositions(db, {
        fetchBook: ok,
        nowSec: () => t1 + 55 * 60,
      }),
    ).not.toBeNull();
  });

  it("存档:同一天重拍先删后写(掉到 2 人以下的一边不残留);超过保留天数的删掉", async () => {
    const db = seed();
    db.prepare(
      `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, wallets, value_usd, cost_usd, size, snapshot_ts)
       VALUES (?, ?, 0, 2, 1, 1, 1, 0)`,
    ).run("2026-11-03", M2); // 当天早些时候的一边
    const keepDay = new Date((NOW - (DAILY_KEEP_DAYS - 1) * 86_400) * 1000)
      .toISOString()
      .slice(0, 10);
    const dropDay = new Date((NOW - (DAILY_KEEP_DAYS + 1) * 86_400) * 1000)
      .toISOString()
      .slice(0, 10);
    for (const day of [keepDay, dropDay]) {
      db.prepare(
        `INSERT INTO smart_positions_daily (day, condition_id, outcome_index, wallets, value_usd, cost_usd, size, snapshot_ts)
         VALUES (?, ?, 0, 2, 1, 1, 1, 0)`,
      ).run(day, M);
    }
    await runSmartPositionsSnapshot(db, {
      fetchBook: async (wallet) => book([p(wallet, M, 0, 5_000)]),
      nowSec: () => NOW,
    });
    const days = db
      .prepare(
        "SELECT day, condition_id FROM smart_positions_daily ORDER BY day",
      )
      .all();
    expect(days).toEqual([
      { day: keepDay, condition_id: M },
      { day: "2026-11-03", condition_id: M },
    ]);
  });

  it("汇总只用最新快照往前 3 小时内的行;取不到超过一天的钱包,行被清掉", async () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO smart_wallets (address, is_whitelist) VALUES (?, 0), (?, 0), (?, 0)",
    ).run(W1, W2, W4);
    const ins = db.prepare(
      `INSERT INTO smart_positions (wallet, condition_id, outcome_index, size, cost_usd, value_usd, fetched_at)
       VALUES (?, ?, 0, 100, 5000, 6000, ?)`,
    );
    ins.run(W1, M, NOW);
    ins.run(W2, M, NOW - ROW_MAX_AGE_SEC); // 刚好 3 小时:算
    ins.run(W4, M, NOW - ROW_MAX_AGE_SEC - 1); // 再早一秒:不算
    const snap = loadLatestSnapshot(db);
    expect(snap.snapshotAt).toBe(NOW);
    expect(snap.rows.map((r) => r.wallet).sort()).toEqual([W1, W2]);

    ins.run(W2, M2, NOW - 25 * 3600);
    await runSmartPositionsSnapshot(db, {
      fetchBook: async (wallet) => {
        throw new Error(`down ${wallet}`);
      },
      nowSec: () => NOW,
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM smart_positions WHERE condition_id = ?",
        )
        .get(M2),
    ).toEqual({ n: 0 });
    expect(loadLatestSnapshot(openDb(":memory:"))).toEqual({
      snapshotAt: null,
      rows: [],
    });
  });
});

describe("持仓变动流(快照那一层)", () => {
  const A = addr(21);
  const B = addr(22);
  const MA = cid(60);
  const MB = cid(61);
  const MC = cid(62);
  const MD = cid(63);
  const T1 = NOW;
  const T2 = NOW + 3600;
  const T3 = NOW + 7200;
  const T4 = NOW + 10_800;

  function pool(...wallets: string[]): DB {
    const db = openDb(":memory:");
    const sw = db.prepare(
      "INSERT INTO smart_wallets (address, score, is_whitelist) VALUES (?, 60, 0)",
    );
    for (const w of wallets) sw.run(w);
    return db;
  }
  const at = (
    wallet: string,
    conditionId: string,
    over: Partial<SmartPosition> = {},
  ): SmartPosition => {
    const { fetchedAt: _f, ...rest } = pos({
      wallet,
      conditionId,
      outcomeIndex: 0,
      lastEventAt: T1 - 86_400,
      ...over,
    });
    return rest;
  };
  const whole = (positions: SmartPosition[], settledKeys: string[] = []) => ({
    positions,
    truncated: false,
    complete: true,
    settledKeys,
  });
  const moves = (db: DB) =>
    db
      .prepare(
        "SELECT ts, prev_ts, wallet, condition_id, kind, size_before, size_after FROM smart_position_moves ORDER BY ts, wallet, condition_id",
      )
      .all();
  const run = (
    db: DB,
    nowSec: number,
    books: Record<string, WalletBook | Error>,
    closed: Record<string, boolean> = {},
  ) => {
    const marketClosed = vi.fn(
      async (_db: DB, ids: string[]) =>
        new Map(ids.filter((c) => c in closed).map((c) => [c, closed[c]])),
    );
    return {
      marketClosed,
      done: runSmartPositionsSnapshot(db, {
        nowSec: () => nowSec,
        marketClosed,
        fetchBook: async (wallet) => {
          const b = books[wallet];
          if (b instanceof Error) throw b;
          return b;
        },
      }),
    };
  };

  it("两张快照之间:新开 / 加仓 / 清仓写进表;清仓先问市场关了没有,关了的是结算;状态表跟着走", async () => {
    const db = pool(A, B);
    const first = run(db, T1, {
      [A]: whole([at(A, MA), at(A, MB)]),
      [B]: whole([at(B, MC)]),
    });
    expect(await first.done).toMatchObject({ compared: 0, moves: 0 });
    expect(first.marketClosed).not.toHaveBeenCalled();
    expect(moves(db)).toEqual([]);

    const second = run(
      db,
      T2,
      {
        [A]: whole([
          at(A, MA, { size: 16_000, costUsd: 8_500, lastEventAt: T2 - 600 }),
          at(A, MD, { lastEventAt: T2 - 900, firstEntryAt: T2 - 900 }),
        ]),
        [B]: whole([]),
      },
      { [MB]: false, [MC]: true },
    );
    const r = await second.done;
    expect(second.marketClosed.mock.calls[0][1].sort()).toEqual(
      [MB, MC].sort(),
    );
    expect(r).toMatchObject({
      ok: 2,
      failed: 0,
      compared: 2,
      moves: 3,
      held: 0,
      exitsUnconfirmed: 0,
      retracted: 0,
      inconsistent: 0,
    });
    expect(moves(db)).toEqual([
      {
        ts: T2,
        prev_ts: T1,
        wallet: A,
        condition_id: MA,
        kind: "add",
        size_before: 10_000,
        size_after: 16_000,
      },
      {
        ts: T2,
        prev_ts: T1,
        wallet: A,
        condition_id: MB,
        kind: "exit",
        size_before: 10_000,
        size_after: 0,
      },
      {
        ts: T2,
        prev_ts: T1,
        wallet: A,
        condition_id: MD,
        kind: "open",
        size_before: 0,
        size_after: 10_000,
      },
    ]);
    expect(
      db
        .prepare(
          "SELECT wallet, fetched_at, complete, held_at FROM smart_positions_wallets ORDER BY wallet",
        )
        .all(),
    ).toEqual([
      { wallet: A, fetched_at: T2, complete: 1, held_at: null },
      { wallet: B, fetched_at: T2, complete: 1, held_at: null },
    ]);
  });

  it("取不到的钱包不比;市场状态查不到的清仓不记;上一份漏读的清仓下一轮撤掉", async () => {
    const db = pool(A);
    await run(db, T1, { [A]: whole([at(A, MA), at(A, MB), at(A, MC)]) }).done;
    // 取数失败:行照旧,不比、不算清仓
    const down = await run(db, T2, { [A]: new Error("smartPositions 503") })
      .done;
    expect(down).toMatchObject({ failed: 1, compared: 0, moves: 0 });
    expect(moves(db)).toEqual([]);

    // MB、MC 都不见了:MB 的市场还开着 → 记清仓;MC 查不到 → 这一轮不记
    const r3 = await run(db, T3, { [A]: whole([at(A, MA)]) }, { [MB]: false })
      .done;
    expect(r3).toMatchObject({ compared: 1, moves: 1, exitsUnconfirmed: 1 });
    expect(moves(db)).toEqual([
      {
        ts: T3,
        prev_ts: T1,
        wallet: A,
        condition_id: MB,
        kind: "exit",
        size_before: 10_000,
        size_after: 0,
      },
    ]);

    // MB 又出现了,最近一次动作还是一天前:上一份漏读了它 → 撤掉那笔清仓,不记新开
    const r4 = await run(db, T4, {
      [A]: whole([
        at(A, MA),
        at(A, MB, { lastEventAt: T3 - LAG_SLACK_SEC - 1 }),
      ]),
    }).done;
    expect(r4).toMatchObject({ moves: 0, retracted: 1 });
    expect(moves(db)).toEqual([]);
  });

  it("读空先不信:行照旧、算在 failed 里;下一轮还是空才记清仓,比的是读空之前那一份", async () => {
    const db = pool(A);
    await run(db, T1, { [A]: whole([at(A, MA), at(A, MB), at(A, MC)]) }).done;
    const held = await run(db, T2, { [A]: whole([]) }).done;
    expect(held).toMatchObject({
      ok: 0,
      failed: 1,
      held: 1,
      moves: 0,
      firstError: "empty book held back",
    });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n, MAX(fetched_at) AS ts FROM smart_positions",
        )
        .get(),
    ).toEqual({ n: 3, ts: T1 });
    expect(
      db
        .prepare("SELECT fetched_at, held_at FROM smart_positions_wallets")
        .get(),
    ).toEqual({ fetched_at: T1, held_at: T2 });

    const open = { [MA]: false, [MB]: false, [MC]: false };
    const confirmed = await run(db, T3, { [A]: whole([]) }, open).done;
    expect(confirmed).toMatchObject({ ok: 1, held: 0, moves: 3 });
    expect(moves(db).map((m) => (m as { prev_ts: number }).prev_ts)).toEqual([
      T1,
      T1,
      T1,
    ]);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM smart_positions").get(),
    ).toEqual({ n: 0 });
  });

  it("清仓的确认时刻(个人规则等它才推):下一轮比过才定;取不到不定;撤掉的整行没了;离开池子或过了一天也算定了", async () => {
    const C = addr(23);
    const E = addr(24); // 在池子里,一天多没取到
    const db = pool(A, B, C, E);
    db.prepare(
      "INSERT INTO smart_positions_wallets (wallet, fetched_at, complete) VALUES (?, ?, 1)",
    ).run(E, T1 - 25 * 3600);
    db.prepare(
      `INSERT INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, usd)
       VALUES (?, ?, ?, ?, 0, 'exit', 1, 0, 1, 0, 5000)`,
    ).run(T1 - 25 * 3600, T1 - 26 * 3600, E, MA);
    const exits = () =>
      db
        .prepare(
          "SELECT wallet, condition_id, confirmed_at FROM smart_position_moves WHERE kind = 'exit' ORDER BY wallet, condition_id",
        )
        .all();
    const open = { [MA]: false, [MB]: false, [MC]: false, [MD]: false };
    await run(db, T1, {
      [A]: whole([at(A, MA), at(A, MB)]),
      [B]: whole([at(B, MC), at(B, MD)]),
      [C]: whole([at(C, MA), at(C, MB)]),
      [E]: new Error("smartPositions 503"),
    }).done;
    // E 的行过了一天被清掉,它那笔清仓再没机会比:这一轮定了
    expect(exits()).toEqual([{ wallet: E, condition_id: MA, confirmed_at: T1 }]);

    // 三个钱包各清一个仓:都还是暂定
    await run(
      db,
      T2,
      {
        [A]: whole([at(A, MA)]),
        [B]: whole([at(B, MD)]),
        [C]: whole([at(C, MA)]),
        [E]: new Error("smartPositions 503"),
      },
      open,
    ).done;
    expect(exits()).toEqual([
      { wallet: A, condition_id: MB, confirmed_at: null },
      { wallet: B, condition_id: MC, confirmed_at: null },
      { wallet: C, condition_id: MB, confirmed_at: null },
      { wallet: E, condition_id: MA, confirmed_at: T1 },
    ]);

    // A 取不到:不定。B 的 MC 又出现、最近动作在快照之前:上一份漏读 → 撤掉。C 离开池子:定了
    db.prepare("DELETE FROM smart_wallets WHERE address = ?").run(C);
    await run(
      db,
      T3,
      {
        [A]: new Error("smartPositions 503"),
        [B]: whole([
          at(B, MC, { lastEventAt: T2 - LAG_SLACK_SEC - 1 }),
          at(B, MD),
        ]),
        [E]: new Error("smartPositions 503"),
      },
      open,
    ).done;
    expect(exits()).toEqual([
      { wallet: A, condition_id: MB, confirmed_at: null },
      { wallet: C, condition_id: MB, confirmed_at: T3 },
      { wallet: E, condition_id: MA, confirmed_at: T1 },
    ]);

    // A 下一次取到并比过,MB 还是没有:这时才定
    await run(
      db,
      T4,
      { [A]: whole([at(A, MA)]), [B]: whole([at(B, MC), at(B, MD)]), [E]: new Error("smartPositions 503") },
      open,
    ).done;
    expect(exits()).toEqual([
      { wallet: A, condition_id: MB, confirmed_at: T4 },
      { wallet: C, condition_id: MB, confirmed_at: T3 },
      { wallet: E, condition_id: MA, confirmed_at: T1 },
    ]);
  });

  it("离开池子的钱包状态一起删;超过一天没取到的状态和行一起清;变动只留 30 天", async () => {
    const C = addr(23); // 在池子里,但一天多没取到
    const db = pool(A, C);
    db.prepare(
      "INSERT INTO smart_positions_wallets (wallet, fetched_at, complete) VALUES (?, ?, 1), (?, ?, 1)",
    ).run(B, T1 - 60, C, T1 - 25 * 3600);
    db.prepare(
      `INSERT INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, usd)
       VALUES (?, ?, ?, ?, 0, 'open', 0, 1, 0, 1, 5000), (?, ?, ?, ?, 0, 'open', 0, 1, 0, 1, 5000)`,
    ).run(
      T1 - MOVES_KEEP_DAYS * 86_400 - 1,
      T1 - MOVES_KEEP_DAYS * 86_400 - 3601,
      A,
      MA,
      T1 - MOVES_KEEP_DAYS * 86_400 + 1,
      T1 - MOVES_KEEP_DAYS * 86_400 - 3599,
      A,
      MB,
    );
    await run(db, T1, {
      [A]: whole([at(A, MA)]),
      [C]: new Error("smartPositions 503"),
    }).done;
    expect(
      db
        .prepare("SELECT wallet FROM smart_positions_wallets ORDER BY wallet")
        .all(),
    ).toEqual([{ wallet: A }]);
    expect(
      db.prepare("SELECT condition_id FROM smart_position_moves").all(),
    ).toEqual([{ condition_id: MB }]);
  });
});
