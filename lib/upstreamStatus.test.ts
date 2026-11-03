import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SLOW_LAG_SEC,
  SNAPSHOT_STALE_SEC,
  fetchDataApiStatus,
  judgeFreshness,
  parseDataApiStatus,
  readUpstreamStatus,
  type DataApiFreshness,
} from "./upstreamStatus";

// 原样线上响应(2026-11-03 读到)。computed_at 是前一天 15:55,age_seconds 却是 7:
// 旧副本里的 age_seconds 永远停在快照生成那一刻,所以判断要拿 computed_at 算。
const LIVE_STALE_COPY = {
  data: {
    computed_at: "2026-11-02T15:55:01Z",
    age_seconds: 7,
    serving: {
      lag_seconds: 2,
      worst: "pnl",
      mechanisms: [
        { name: "activity_feed", age_seconds: 0 },
        { name: "custody_balances", age_seconds: 1, blocks_behind: 0 },
        { name: "pnl", age_seconds: 2, blocks_behind: 2 },
      ],
    },
    ingestion: {
      cursors: 201,
      network: "polygon",
      chain_id: 137,
      max_synced_block: 96619629,
      min_synced_block: 96619627,
      most_lagged: {
        source: "conditional_tokens_custody_deltas_8bc7632897",
        block: 96619627,
        behind_max: 2,
      },
      lagging: [
        {
          source: "conditional_tokens_custody_deltas_8bc7632897",
          block: 96619627,
          behind_max: 2,
        },
        {
          source: "auto_redeem_binary_redemption",
          block: 96619629,
          behind_max: 0,
        },
      ],
    },
  },
};

// 同一天的一份新鲜读数(12:21:50 生成,读到时 3 秒),没有 most_lagged。
const LIVE_FRESH = {
  data: {
    computed_at: "2026-11-03T12:21:50Z",
    age_seconds: 3,
    serving: {
      lag_seconds: 1,
      worst: "custody_balances",
      mechanisms: [
        { name: "activity_feed", age_seconds: 0 },
        { name: "custody_balances", age_seconds: 1, blocks_behind: 1 },
        { name: "pnl", age_seconds: 0, blocks_behind: 1 },
      ],
    },
    ingestion: {
      cursors: 201,
      network: "polygon",
      chain_id: 137,
      max_synced_block: 96668702,
      min_synced_block: 96668701,
    },
  },
};

const STALE_COMPUTED_AT = 1793634901; // 2026-11-02T15:55:01Z
const FRESH_COMPUTED_AT = 1793708510; // 2026-11-03T12:21:50Z
const READ_AT = 1793708700; // 2026-11-03T12:25:00Z

const freshness = (over: Partial<DataApiFreshness>): DataApiFreshness => ({
  computedAt: READ_AT - 5,
  reportedAgeSec: 5,
  lagSec: 1,
  worst: "pnl",
  mechanisms: [],
  cursors: null,
  maxSyncedBlock: null,
  minSyncedBlock: null,
  mostLagged: null,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseDataApiStatus", () => {
  it("线上旧副本原样解析:时间换成秒、各类数据的延迟与落后区块", () => {
    expect(parseDataApiStatus(LIVE_STALE_COPY)).toEqual({
      computedAt: STALE_COMPUTED_AT,
      reportedAgeSec: 7,
      lagSec: 2,
      worst: "pnl",
      mechanisms: [
        { name: "activity_feed", ageSec: 0, blocksBehind: null },
        { name: "custody_balances", ageSec: 1, blocksBehind: 0 },
        { name: "pnl", ageSec: 2, blocksBehind: 2 },
      ],
      cursors: 201,
      maxSyncedBlock: 96619629,
      minSyncedBlock: 96619627,
      mostLagged: {
        source: "conditional_tokens_custody_deltas_8bc7632897",
        behindMax: 2,
      },
    });
  });

  it("没有 most_lagged、没有 ingestion 都照样解析", () => {
    const fresh = parseDataApiStatus(LIVE_FRESH);
    expect(fresh).toMatchObject({
      computedAt: FRESH_COMPUTED_AT,
      lagSec: 1,
      worst: "custody_balances",
      maxSyncedBlock: 96668702,
      mostLagged: null,
    });
    const { ingestion: _drop, ...rest } = LIVE_FRESH.data;
    expect(parseDataApiStatus({ data: rest })).toMatchObject({
      cursors: null,
      maxSyncedBlock: null,
      minSyncedBlock: null,
      mostLagged: null,
    });
  });

  it("一类数据都没上报:lag_seconds 为 null,读数留空", () => {
    expect(
      parseDataApiStatus({
        data: {
          computed_at: "2026-11-03T12:21:50Z",
          age_seconds: 1,
          serving: { lag_seconds: null, worst: null, mechanisms: [] },
        },
      }),
    ).toMatchObject({ lagSec: null, worst: null, mechanisms: [] });
  });

  it("computed_at 读不出:生成时间留空", () => {
    expect(
      parseDataApiStatus({
        data: { ...LIVE_FRESH.data, computed_at: "not a time" },
      })?.computedAt,
    ).toBeNull();
  });

  it("形状不对 → null", () => {
    for (const raw of [
      null,
      "ok",
      {},
      { data: null },
      { data: { computed_at: "2026-11-03T12:21:50Z" } },
      { data: { serving: { lag_seconds: "2", mechanisms: [] } } },
    ]) {
      expect(parseDataApiStatus(raw)).toBeNull();
    }
  });
});

describe("judgeFreshness", () => {
  it("旧副本:age_seconds 写着 7,按 computed_at 算已经 20 小时 —— 判不了", () => {
    const stale = parseDataApiStatus(LIVE_STALE_COPY)!;
    expect(judgeFreshness(stale, READ_AT)).toBe("stale_snapshot");
  });

  it("新鲜读数:落后 1 秒 → ok", () => {
    const fresh = parseDataApiStatus(LIVE_FRESH)!;
    expect(judgeFreshness(fresh, READ_AT)).toBe("ok");
  });

  it("落后超过阈值才标慢,恰好等于不算", () => {
    expect(judgeFreshness(freshness({ lagSec: SLOW_LAG_SEC }), READ_AT)).toBe(
      "ok",
    );
    expect(
      judgeFreshness(freshness({ lagSec: SLOW_LAG_SEC + 1 }), READ_AT),
    ).toBe("slow");
  });

  it("快照年龄的界:恰好 SNAPSHOT_STALE_SEC 还算新,多一秒作废(哪怕延迟很大)", () => {
    expect(
      judgeFreshness(
        freshness({ computedAt: READ_AT - SNAPSHOT_STALE_SEC }),
        READ_AT,
      ),
    ).toBe("ok");
    expect(
      judgeFreshness(
        freshness({
          computedAt: READ_AT - SNAPSHOT_STALE_SEC - 1,
          lagSec: 999,
        }),
        READ_AT,
      ),
    ).toBe("stale_snapshot");
  });

  it("没有延迟读数、没有生成时间 → unmeasured", () => {
    expect(judgeFreshness(freshness({ lagSec: null }), READ_AT)).toBe(
      "unmeasured",
    );
    expect(judgeFreshness(freshness({ computedAt: null }), READ_AT)).toBe(
      "unmeasured",
    );
  });

  it("本机时钟比快照慢(生成时间在「将来」)不当成旧", () => {
    expect(
      judgeFreshness(freshness({ computedAt: READ_AT + 30 }), READ_AT),
    ).toBe("ok");
  });
});

describe("readUpstreamStatus", () => {
  it("答上来:带判断、阈值和读的时刻", async () => {
    const report = await readUpstreamStatus(
      async () => parseDataApiStatus(LIVE_FRESH)!,
      () => READ_AT,
    );
    expect(report).toMatchObject({
      checkedAt: READ_AT,
      verdict: "ok",
      error: null,
      thresholds: {
        slowLagSec: SLOW_LAG_SEC,
        staleSnapshotSec: SNAPSHOT_STALE_SEC,
      },
    });
    expect(report.freshness?.lagSec).toBe(1);
  });

  it("没答上来也是一种读数:不抛,判 unreachable 并带原因", async () => {
    const report = await readUpstreamStatus(
      async () => {
        throw new Error("dataApiStatus 503");
      },
      () => READ_AT,
    );
    expect(report).toMatchObject({
      checkedAt: READ_AT,
      verdict: "unreachable",
      error: "dataApiStatus 503",
      freshness: null,
    });
  });
});

describe("fetchDataApiStatus", () => {
  const ok = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  it("请求 /v2/status,每次带不同的 _cb", async () => {
    const fetchMock = vi.fn(async () => ok(LIVE_FRESH));
    vi.stubGlobal("fetch", fetchMock);
    const got = await fetchDataApiStatus();
    expect(got.computedAt).toBe(FRESH_COMPUTED_AT);
    await fetchDataApiStatus();
    const urls = fetchMock.mock.calls.map(
      (c) => new URL(String((c as unknown[])[0])),
    );
    expect(urls[0].origin + urls[0].pathname).toBe(
      "https://data-api.polymarket.com/v2/status",
    );
    expect(urls[0].searchParams.get("_cb")).toBeTruthy();
    expect(urls[1].searchParams.get("_cb")).not.toBe(
      urls[0].searchParams.get("_cb"),
    );
  });

  it("503(还没有第一份快照)重试一次仍不行就抛,带状态码", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async () => new Response("warming up", { status: 503 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDataApiStatus()).rejects.toThrow("dataApiStatus 503");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("响应形状不对就抛", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok({ data: null })),
    );
    await expect(fetchDataApiStatus()).rejects.toThrow(
      "dataApiStatus: unexpected body",
    );
  });
});
