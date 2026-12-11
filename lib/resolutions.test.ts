import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetResolutionCache,
  fetchResolution,
  getResolutions,
  parseResolutionRows,
  parseResolutionTs,
  phaseOf,
  umaPhase,
  verdictFromPayouts,
  verdictFromPrice,
  type ResolutionState,
} from "./resolutions";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => __resetResolutionCache());

// 2026-11-03 线上 /v2/resolutions 原样返回的五行(各取自单个 condition 的查询)。
const POSED = {
  question_id:
    "0x8e48e4a168ae49c01bd8f6ea399949ef8eaa25db2474ea006f339a341cfefb1e",
  condition_id:
    "0xc5eae79d1ffe716572353962eb926b1e3964c500a4880a7a94f58408218ee76b",
  status: "posed",
  extended_review: false,
  was_disputed: false,
  new_version_q: true,
  proposed_price: "69",
  reproposed_price: "69",
  price: "69",
  transaction_hash:
    "0xe877d08bf975a46d6f8bbb34c39e74633b476b39512e5f032183577b99a91676",
  log_index: "8",
  last_update_timestamp: "1752267880",
};
const PROPOSED = {
  question_id:
    "0xa2ab1d1a2e0c9a72f7a995f3a5d00d0ee02a25cd264b02fdfbadf227af0a0dd2",
  condition_id:
    "0xe266079ed7ac63e7d07460bf0cff6159948b9ad85ff1d0c9b1857288fc21452e",
  status: "proposed",
  extended_review: false,
  was_disputed: false,
  new_version_q: true,
  proposed_price: "0",
  reproposed_price: "69",
  price: "69",
  transaction_hash:
    "0x5b6f1ef840129c6ab91bdbf98ccb97c21a848baefbd5c5b99234361b8c1cc481",
  log_index: "792",
  last_update_timestamp: "1793698612",
  expected_settlement_time: "2026-11-03T11:36:52Z",
  settlement_time_basis: "managed_proposal_expiration",
};
const CHALLENGED = {
  question_id:
    "0x63b24739a73b9e034c42407260e15632cf04e284ad0ba76d44f0871c1943f573",
  condition_id:
    "0xa9433e26ddb6e037fd5c7c7451f77829740822fa12e2bdf82406624661434ba0",
  status: "challenged",
  extended_review: false,
  was_disputed: false,
  new_version_q: true,
  proposed_price: "1000000000000000000",
  reproposed_price: "69",
  price: "69",
  transaction_hash:
    "0x9518f6e1c56d8befadc9671859850efa7232f19ac6a1aedbbd8a910212b80ac5",
  log_index: "3253",
  last_update_timestamp: "1772960467",
};
const UMA_RESOLVED = {
  question_id:
    "0x1d2a5a7494e218a8b5e906dac4aaa33c6c1bfae9b0a4ab61524344f04696969a",
  condition_id:
    "0x9cf563d7b55aa9aa876d5d7e55126347eee473f0ae56d799e325fdef2bf25297",
  status: "resolved",
  extended_review: false,
  was_disputed: false,
  new_version_q: true,
  proposed_price: "0",
  reproposed_price: "69",
  price: "0",
  transaction_hash:
    "0xc58623e0d9f2b80fdcec56e707671302c5bf7afe9cbfdc254b1e789ecd5db3b5",
  log_index: "4",
  last_update_timestamp: "1793217668",
};
const CTF_RESOLVED = {
  condition_id:
    "0x6c99b60b726fcb7e4fdeecc1b4fbbd467fef8e984dfc6642abd0b675629a7eb3",
  status: "resolved",
  extended_review: false,
  was_disputed: false,
  new_version_q: false,
  transaction_hash: "",
  log_index: "",
  last_update_timestamp: "2026-10-21T21:09:33Z",
  payouts: [0, 1000000],
  resolution_source: "reported",
  was_arbitrated: false,
  resolved_block: 95941070,
  resolved_at: "2026-10-21T21:09:33Z",
};

const one = (row: unknown): ResolutionState => {
  const m = parseResolutionRows({ data: [row] });
  expect(m.size).toBe(1);
  return [...m.values()][0];
};

describe("phaseOf", () => {
  it("文档列出的全部状态各归一档,没见过的是 unknown", () => {
    expect(
      [
        "initialized",
        "posed",
        "active",
        "proposed",
        "reproposed",
        "challenged",
        "disputed",
        "arbitration",
        "resolved",
        "settled_somehow",
      ].map(phaseOf),
    ).toEqual([
      "pending",
      "pending",
      "pending",
      "proposed",
      "proposed",
      "challenged",
      "disputed",
      "disputed",
      "resolved",
      "unknown",
    ]);
    expect(phaseOf(" Proposed ")).toBe("proposed");
  });
});

describe("verdictFromPrice / verdictFromPayouts", () => {
  it("UMA 价格:0 = 第二个结果、1e18 = 第一个、0.5e18 = 五五开、69 与其余读不出", () => {
    expect(verdictFromPrice("0")).toEqual({ kind: "outcome", index: 1 });
    expect(verdictFromPrice("1000000000000000000")).toEqual({
      kind: "outcome",
      index: 0,
    });
    expect(verdictFromPrice("500000000000000000")).toEqual({ kind: "split" });
    for (const raw of ["69", "", "7", "abc", null, undefined]) {
      expect(verdictFromPrice(raw)).toBeNull();
    }
  });

  it("CTF payouts:哪边有钱哪边赢,两边相等是五五开,别的形状不猜", () => {
    expect(verdictFromPayouts([0, 1000000])).toEqual({
      kind: "outcome",
      index: 1,
    });
    expect(verdictFromPayouts([1000000, 0])).toEqual({
      kind: "outcome",
      index: 0,
    });
    expect(verdictFromPayouts([500000, 500000])).toEqual({ kind: "split" });
    expect(verdictFromPayouts([300000, 700000])).toBeNull();
    expect(verdictFromPayouts([0, 0])).toBeNull();
    expect(verdictFromPayouts([1, 0, 0])).toBeNull();
    expect(verdictFromPayouts(null)).toBeNull();
  });
});

describe("parseResolutionTs", () => {
  it("秒级字符串、数字(含毫秒)与 RFC3339 都收,坏值 null", () => {
    expect(parseResolutionTs("1793698612")).toBe(1793698612);
    expect(parseResolutionTs(1793698612)).toBe(1793698612);
    expect(parseResolutionTs(1793698612_000)).toBe(1793698612);
    expect(parseResolutionTs("2026-11-03T11:36:52Z")).toBe(
      Date.UTC(2026, 10, 3, 11, 36, 52) / 1000,
    );
    for (const bad of ["", "soon", null, undefined, 0, -5, {}]) {
      expect(parseResolutionTs(bad)).toBeNull();
    }
  });
});

describe("parseResolutionRows(线上原样行)", () => {
  it("posed:待提议,没有提议,不算被质疑", () => {
    expect(one(POSED)).toEqual({
      conditionId: POSED.condition_id,
      status: "posed",
      phase: "pending",
      verdict: null,
      contested: false,
      extendedReview: false,
      expectedAt: null,
      updatedAt: 1752267880,
      resolvedAt: null,
      wasArbitrated: null,
      uma: null,
    });
  });

  it("proposed:提议落在第二个结果,带预计结算时间", () => {
    const s = one(PROPOSED);
    expect(s.phase).toBe("proposed");
    expect(s.verdict).toEqual({ kind: "outcome", index: 1 });
    expect(s.expectedAt).toBe(Date.UTC(2026, 10, 3, 11, 36, 52) / 1000);
    expect(s.updatedAt).toBe(1793698612);
    expect(s.contested).toBe(false);
  });

  it("challenged:was_disputed 仍是 false,但生命周期本身说明被质疑过", () => {
    const s = one(CHALLENGED);
    expect(s.phase).toBe("challenged");
    expect(s.verdict).toEqual({ kind: "outcome", index: 0 });
    expect(s.contested).toBe(true);
    expect(s.updatedAt).toBe(1772960467);
  });

  it("UMA 终局行:结果取终局价", () => {
    const s = one(UMA_RESOLVED);
    expect(s.phase).toBe("resolved");
    expect(s.verdict).toEqual({ kind: "outcome", index: 1 });
    expect(s.contested).toBe(false);
  });

  it("CTF 终局行:无 question_id,结果取 payouts,时间是 RFC3339", () => {
    const s = one(CTF_RESOLVED);
    expect(s.phase).toBe("resolved");
    expect(s.verdict).toEqual({ kind: "outcome", index: 1 });
    expect(s.resolvedAt).toBe(Date.UTC(2026, 9, 21, 21, 9, 33) / 1000);
    expect(s.updatedAt).toBe(s.resolvedAt);
    expect(s.wasArbitrated).toBe(false);
  });

  it("重新提议:取最新那份提议,并记为被质疑过", () => {
    const s = one({
      ...PROPOSED,
      status: "reproposed",
      proposed_price: "0",
      reproposed_price: "1000000000000000000",
    });
    expect(s.phase).toBe("proposed");
    expect(s.verdict).toEqual({ kind: "outcome", index: 0 });
    expect(s.contested).toBe(true);
  });

  it("交 UMA 投票:提议取被争议的那份(重新提议的优先)", () => {
    const s = one({
      ...CHALLENGED,
      status: "disputed",
      reproposed_price: "0",
      was_disputed: true,
    });
    expect(s.phase).toBe("disputed");
    expect(s.verdict).toEqual({ kind: "outcome", index: 1 });
    expect(s.contested).toBe(true);
  });

  it("extended_review 透出;没见过的状态归 unknown 并保留原文", () => {
    const s = one({ ...PROPOSED, extended_review: true });
    expect(s.extendedReview).toBe(true);
    const u = one({ ...PROPOSED, status: "Paused_By_Admin" });
    expect(u.phase).toBe("unknown");
    expect(u.status).toBe("paused_by_admin");
    expect(u.verdict).toBeNull();
  });

  it("坏行单独跳过,同一 condition 只留第一行,键是小写", () => {
    const upper = {
      ...PROPOSED,
      condition_id: PROPOSED.condition_id.toUpperCase().replace("0X", "0x"),
    };
    const m = parseResolutionRows({
      data: [
        { status: "proposed" },
        { ...POSED, condition_id: "0xnothex" },
        upper,
        { ...PROPOSED, status: "resolved", price: "0" },
        null,
      ],
    });
    expect([...m.keys()]).toEqual([PROPOSED.condition_id]);
    expect(m.get(PROPOSED.condition_id)?.phase).toBe("proposed");
  });

  it("未命中与坏 body 都是空表", () => {
    expect(parseResolutionRows({ data: [] }).size).toBe(0);
    for (const body of [null, [], "x", { data: "x" }, {}]) {
      expect(parseResolutionRows(body).size).toBe(0);
    }
  });
});

// 新版(Protocol V2)市场走 UMA 的行(字段按 2026-12 的 Get resolution state 文档):顶层 status 是
// 市场自己的状态,UMA 结清前不动;这一轮的请求、提议、质疑在 uma 里。
const V2_CID = `0x${"ab".repeat(32)}`;
const v2Row = (uma: Record<string, unknown> | null, status = "active") => ({
  condition_id: V2_CID,
  status,
  extended_review: false,
  was_disputed: false,
  transaction_hash: `0x${"1".repeat(64)}`,
  log_index: "4",
  last_update_timestamp: "2026-12-10T08:00:00Z",
  uma,
});
const proposal = (price: string, expires = "2026-12-10T10:00:00Z") => ({
  proposer: `0x${"AB".repeat(20)}`,
  price,
  proposed_at: "2026-12-10T08:00:00Z",
  expires_at: expires,
  transaction_hash: `0x${"2".repeat(64)}`,
  log_index: 7,
});
const ts = (iso: string) => Date.parse(iso) / 1000;

describe("新版市场的 uma 对象(W4)", () => {
  it("挑战期:阶段和提议从 uma 来,挑战期截止读 expires_at", () => {
    const st = one(
      v2Row({
        state: "proposed",
        cycle: 1,
        requested_at: "2026-12-10T07:00:00Z",
        proposal_count: 1,
        dispute_count: 0,
        proposal: proposal("0"),
        dispute: null,
      }),
    );
    expect(st.status).toBe("active");
    expect(st.phase).toBe("proposed");
    expect(st.verdict).toEqual({ kind: "outcome", index: 1 });
    expect(st.contested).toBe(false);
    expect(st.uma).toEqual({
      state: "proposed",
      cycle: 1,
      requestedAt: ts("2026-12-10T07:00:00Z"),
      proposalCount: 1,
      disputeCount: 0,
      proposed: { kind: "outcome", index: 1 },
      proposer: `0x${"ab".repeat(20)}`,
      proposedAt: ts("2026-12-10T08:00:00Z"),
      challengeEndsAt: ts("2026-12-10T10:00:00Z"),
      disputer: null,
      disputedAt: null,
      settled: null,
    });
  });

  it("被质疑一次等重新提议、第二轮挑战期、质疑满两次交投票、结清", () => {
    const disputed1 = one(
      v2Row({
        state: "disputed",
        cycle: 1,
        proposal_count: 1,
        dispute_count: 1,
        proposal: proposal("1000000000000000000"),
        dispute: {
          disputer: `0x${"cd".repeat(20)}`,
          disputed_at: "2026-12-10T09:00:00Z",
        },
      }),
    );
    expect([disputed1.phase, disputed1.contested]).toEqual([
      "challenged",
      true,
    ]);
    expect(disputed1.verdict).toEqual({ kind: "outcome", index: 0 });
    expect(disputed1.uma?.disputedAt).toBe(ts("2026-12-10T09:00:00Z"));

    const requested2 = one(
      v2Row({
        state: "requested",
        cycle: 2,
        proposal_count: 1,
        dispute_count: 1,
        proposal: null,
        dispute: null,
      }),
    );
    expect([
      requested2.phase,
      requested2.verdict,
      requested2.contested,
    ]).toEqual(["challenged", null, true]);

    const proposed2 = one(
      v2Row({
        state: "proposed",
        cycle: 2,
        proposal_count: 2,
        dispute_count: 1,
        proposal: proposal("0"),
        dispute: null,
      }),
    );
    expect([proposed2.phase, proposed2.contested]).toEqual(["proposed", true]);

    const vote = one(
      v2Row({
        state: "disputed",
        cycle: 2,
        proposal_count: 2,
        dispute_count: 2,
        proposal: proposal("0"),
        dispute: null,
      }),
    );
    expect(vote.phase).toBe("disputed");

    const settled = one(
      v2Row({
        state: "settled",
        cycle: 1,
        proposal_count: 1,
        dispute_count: 0,
        proposal: proposal("500000000000000000"),
        settled_price: "500000000000000000",
      }),
    );
    expect([settled.phase, settled.verdict]).toEqual([
      "resolved",
      { kind: "split" },
    ]);
  });

  it("等人提议的第一轮是待提议;顶层已经结算或仲裁就听顶层的", () => {
    expect(
      one(
        v2Row({
          state: "requested",
          cycle: 1,
          proposal_count: 0,
          dispute_count: 0,
        }),
      ).phase,
    ).toBe("pending");
    const top = one({
      ...v2Row(
        {
          state: "proposed",
          cycle: 1,
          proposal_count: 1,
          dispute_count: 0,
          proposal: proposal("0"),
        },
        "resolved",
      ),
      payouts: [1, 0],
    });
    expect([top.phase, top.verdict]).toEqual([
      "resolved",
      { kind: "outcome", index: 0 },
    ]);
    expect(top.uma?.state).toBe("proposed");
    expect(
      one(v2Row({ state: "proposed", proposal: proposal("0") }, "arbitration"))
        .phase,
    ).toBe("disputed");
  });

  it("uma 坏了不连累整行;没见过的 uma 状态不改阶段", () => {
    const bad = one(v2Row({ cycle: 1 } as Record<string, unknown>));
    expect([bad.phase, bad.uma]).toEqual(["pending", null]);
    const odd = one(v2Row({ state: "Expired", cycle: 1 }));
    expect([odd.phase, odd.uma?.state]).toEqual(["pending", "expired"]);
    expect(umaPhase({ ...odd.uma!, state: "expired" })).toBeNull();
  });
});

describe("fetchResolution", () => {
  it("单个 condition 一次请求;小写 id;未命中是 null", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return new Response(JSON.stringify({ data: [PROPOSED] }), {
          status: 200,
        });
      }),
    );
    const s = await fetchResolution(PROPOSED.condition_id.toUpperCase());
    expect(s?.phase).toBe("proposed");
    expect(calls).toEqual([
      `https://data-api.polymarket.com/v2/resolutions?condition=${PROPOSED.condition_id}`,
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('{"data":[]}', { status: 200 })),
    );
    expect(await fetchResolution(POSED.condition_id)).toBeNull();
  });

  it("上游非 2xx 抛错(不当成「没有记录」)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad", { status: 400 })),
    );
    await expect(fetchResolution(POSED.condition_id)).rejects.toThrow(
      "fetchResolution 400",
    );
  });
});

describe("getResolutions", () => {
  const stateOf = (row: unknown) => one(row);

  it("去重、按小写归一;第二次走缓存;失败不缓存、下一次重试", async () => {
    const fetcher = vi.fn(async (cid: string) => {
      if (cid === CHALLENGED.condition_id) throw new Error("boom");
      if (cid === POSED.condition_id) return null;
      return stateOf(PROPOSED);
    });
    const ids = [
      PROPOSED.condition_id,
      PROPOSED.condition_id.toUpperCase().replace("0X", "0x"),
      POSED.condition_id,
      CHALLENGED.condition_id,
    ];
    const first = await getResolutions(ids, { fetcher });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(first.states.get(PROPOSED.condition_id)?.phase).toBe("proposed");
    expect(first.states.has(POSED.condition_id)).toBe(true);
    expect(first.states.get(POSED.condition_id)).toBeNull();
    expect(first.failed).toEqual([CHALLENGED.condition_id]);
    expect(first.states.has(CHALLENGED.condition_id)).toBe(false);

    const second = await getResolutions(ids, { fetcher });
    // 只有失败的那个再打一次上游。
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(second.failed).toEqual([CHALLENGED.condition_id]);
    expect(second.states.get(PROPOSED.condition_id)?.phase).toBe("proposed");
  });

  it("按阶段分档缓存:挑战期 1 分钟、待提议 5 分钟、已结算 10 分钟", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-03T10:00:00Z"));
      const rows: Record<string, unknown> = {
        [PROPOSED.condition_id]: PROPOSED,
        [POSED.condition_id]: POSED,
        [UMA_RESOLVED.condition_id]: UMA_RESOLVED,
      };
      const fetcher = vi.fn(async (cid: string) => stateOf(rows[cid]));
      const ids = Object.keys(rows);
      const calledFor = () => fetcher.mock.calls.map((c) => c[0]);
      await getResolutions(ids, { fetcher });
      expect(fetcher).toHaveBeenCalledTimes(3);

      vi.setSystemTime(new Date("2026-11-03T10:01:01Z"));
      fetcher.mockClear();
      await getResolutions(ids, { fetcher });
      expect(calledFor()).toEqual([PROPOSED.condition_id]);

      vi.setSystemTime(new Date("2026-11-03T10:05:01Z"));
      fetcher.mockClear();
      await getResolutions(ids, { fetcher });
      expect(calledFor().sort()).toEqual(
        [PROPOSED.condition_id, POSED.condition_id].sort(),
      );

      vi.setSystemTime(new Date("2026-11-03T10:10:01Z"));
      fetcher.mockClear();
      await getResolutions(ids, { fetcher });
      expect(calledFor()).toContain(UMA_RESOLVED.condition_id);
    } finally {
      vi.useRealTimers();
    }
  });
});
