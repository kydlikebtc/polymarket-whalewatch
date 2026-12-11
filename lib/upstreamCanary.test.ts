import { describe, expect, it } from "vitest";
import {
  CHANGELOG_SEEN_THROUGH,
  FINGERPRINT_MARK,
  annotateNotice,
  canaryStatus,
  changelogFindings,
  collectNotices,
  countRawRows,
  createRecorder,
  displayUrl,
  fingerprint,
  firstRawRow,
  gammaLegacyFindings,
  httpFindings,
  isRelevantEntry,
  missingKeys,
  noticeHeaders,
  parseChangelog,
  parseChangelogDate,
  registryReport,
  renderReport,
  tailLines,
  reportJson,
  routeOf,
  sanitizeInline,
  type Exchange,
  type ProbeResult,
} from "./upstreamCanary";

// 2026-11-04 页面上的原样写法(开头几条,正文截短):整行加粗的日期、空行、标题。
const CHANGELOG_MD = `> ## Documentation Index
> Fetch the complete documentation index at: https://docs.polymarket.com/llms.txt

# Predictions Changelog

**Nov 2, 2026**

Data API v1 retirement

Data API v1 retires on November 2, 2026. GET /v1/accounting/snapshot has no V2 replacement.

**Oct 21, 2026**

PolyBolt: seven new forex pairs on price.equity

Seven pairs join price.equity.

**Oct 21, 2026**

PolyBolt: market status on equity prices

**Oct 7, 2026**

Data API: /v2/tokens, plus the fixes shipped since September 28

**Sept 24, 2025**

Something older

**September 15, 2025**

Even older
`;

const NOW_SEC = Date.UTC(2026, 10, 4, 12, 0, 0) / 1000; // 2026-11-04 12:00 UTC

function ex(over: Partial<Exchange>): Exchange {
  return {
    method: "GET",
    rawUrl: "https://data-api.polymarket.com/v2/trades?limit=1",
    url: "data-api.polymarket.com/v2/trades?limit=1",
    status: 200,
    error: null,
    ms: 10,
    notices: [],
    rawRows: 1,
    firstRow: null,
    ...over,
  };
}

function probe(over: Partial<ProbeResult>): ProbeResult {
  return {
    id: "trades",
    group: "data-api",
    label: "GET /v2/trades",
    status: "pass",
    findings: [],
    exchanges: [],
    ms: 100,
    skipReason: null,
    ...over,
  };
}

describe("rows and keys", () => {
  it("counts the row array of every upstream shape", () => {
    expect(countRawRows({ data: [1, 2, 3], pagination: {} })).toBe(3);
    expect(countRawRows([{ a: 1 }, { a: 2 }])).toBe(2); // gamma 旧路由
    // gamma keyset 版(2026-11-04 实测)
    expect(countRawRows({ markets: [{}, {}, {}], next_cursor: "x" })).toBe(3);
    expect(countRawRows({ events: [{ markets: [{}, {}] }] })).toBe(1);
    expect(countRawRows({ history: [{ t: 1, p: 0.5 }] })).toBe(1); // CLOB
    expect(countRawRows({ data: { points: [{}, {}] } })).toBe(2); // user-pnl
    expect(countRawRows({ data: { trades: 4 } })).toBe(1); // user-stats
    expect(countRawRows({ data: null })).toBe(0); // v2 miss
    expect(countRawRows({ bids: [], asks: [] })).toBe(1); // CLOB /book
    expect(countRawRows({ jsonrpc: "2.0", id: 1, result: "0x0" })).toBe(1);
    expect(countRawRows({ jsonrpc: "2.0", id: 1, error: { code: -1 } })).toBe(0);
    expect(countRawRows("text")).toBeNull();
  });

  it("takes a shallow first row, arrays cut to two elements", () => {
    const row = firstRawRow({
      data: [{ token_id: "1", holders: [{ a: 1 }, { a: 2 }, { a: 3 }] }],
    });
    expect(row).toEqual({ token_id: "1", holders: [{ a: 1 }, { a: 2 }] });
    expect(firstRawRow({ data: { trades: 4 } })).toEqual({ trades: 4 });
    expect(firstRawRow({ bids: [], asks: [], market: "m" })).toEqual({
      bids: [],
      asks: [],
      market: "m",
    });
    expect(firstRawRow({ data: [] })).toBeNull();
    // keyset 的事件行里也有 markets 数组:取的是事件那一层
    expect(
      firstRawRow({ events: [{ slug: "e", markets: [{ a: 1 }] }], next_cursor: "c" }),
    ).toEqual({ slug: "e", markets: [{ a: 1 }] });
  });

  it("treats a null value as present and a missing key as missing", () => {
    expect(missingKeys({ a: null, b: 1 }, ["a", "b", "c"])).toEqual(["c"]);
    expect(missingKeys(null, ["a"])).toEqual(["a"]);
  });
});

describe("urls and headers", () => {
  it("drops cache-busting params from the displayed url", () => {
    expect(
      displayUrl(
        "https://data-api.polymarket.com/v2/user-pnl?user=0xab&_cb=k2j&interval=1w",
      ),
    ).toBe("data-api.polymarket.com/v2/user-pnl?user=0xab&interval=1w");
    expect(displayUrl("https://docs.polymarket.com/changelog.md?nocache=x")).toBe(
      "docs.polymarket.com/changelog.md",
    );
    expect(displayUrl(`https://x.io/${"a".repeat(300)}`).length).toBe(160);
    expect(routeOf("https://gamma-api.polymarket.com/markets?slug=x")).toBe(
      "gamma-api.polymarket.com/markets",
    );
  });

  it("picks deprecation and sunset notices out of the response headers", () => {
    const h = new Headers({
      "content-type": "application/json",
      deprecation: "@1767225600",
      sunset: "Fri, 01 Jan 2027 00:00:00 GMT",
      link: '<https://docs.polymarket.com/migrate>; rel="deprecation"',
    });
    expect(noticeHeaders(h)).toEqual([
      "deprecation: @1767225600",
      "sunset: Fri, 01 Jan 2027 00:00:00 GMT",
      'link: <https://docs.polymarket.com/migrate>; rel="deprecation"',
    ]);
    expect(
      noticeHeaders(new Headers({ link: '<https://x>; rel="next"' })),
    ).toEqual([]);
  });
});

describe("recorder", () => {
  it("records each exchange without consuming the body the caller reads", async () => {
    const inner = async () =>
      new Response(JSON.stringify({ data: [{ a: 1 }, { a: 2 }] }), {
        status: 200,
        headers: { "content-type": "application/json", sunset: "soon" },
      });
    const rec = createRecorder(inner as unknown as typeof fetch);
    const list = rec.begin();
    const res = await rec.fetch("https://data-api.polymarket.com/v2/oi?_cb=1");
    expect(await res.json()).toEqual({ data: [{ a: 1 }, { a: 2 }] });
    rec.end(list);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      method: "GET",
      url: "data-api.polymarket.com/v2/oi",
      status: 200,
      rawRows: 2,
      firstRow: { a: 1 },
      notices: ["sunset: soon"],
    });
    expect(rec.total()).toBe(1);
  });

  it("records a thrown request and rethrows it", async () => {
    const inner = async () => {
      throw new TypeError("fetch failed", { cause: new Error("ECONNRESET") });
    };
    const rec = createRecorder(inner as unknown as typeof fetch);
    const list = rec.begin();
    await expect(rec.fetch("https://clob.polymarket.com/book")).rejects.toThrow(
      "fetch failed",
    );
    expect(list[0]).toMatchObject({
      status: null,
      error: "fetch failed(ECONNRESET)",
    });
  });

  it("does not file a late reply under a probe that already ended", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const inner = async () => {
      await gate;
      return new Response("{}", { headers: { "content-type": "application/json" } });
    };
    const rec = createRecorder(inner as unknown as typeof fetch);
    const first = rec.begin();
    const pending = rec.fetch("https://a.io/slow");
    rec.end(first);
    const second = rec.begin();
    release();
    await pending;
    expect(first).toHaveLength(0);
    expect(second).toHaveLength(0);
  });
});

describe("httpFindings", () => {
  it("judges the last attempt of each url and counts the retries", () => {
    const url = "https://data-api.polymarket.com/v2/trades?_cb=1";
    const f = httpFindings([
      ex({ rawUrl: url, status: 502 }),
      ex({ rawUrl: url, status: 200 }),
    ]);
    expect(f).toEqual([
      { severity: "info", code: "retried", message: "重试 1 次后答上来了" },
    ]);
  });

  it("fails a final non-2xx or network error with a code that has no query string", () => {
    const f = httpFindings([
      ex({ rawUrl: "https://data-api.polymarket.com/v2/trades?cursor=abc", status: 410 }),
      ex({ rawUrl: "https://clob.polymarket.com/book?token_id=1", status: null, error: "timeout" }),
    ]);
    expect(f.map((x) => [x.severity, x.code])).toEqual([
      ["fail", "http410:data-api.polymarket.com/v2/trades"],
      ["fail", "net:clob.polymarket.com/book"],
    ]);
  });

  it("leaves WebSocket exchanges to the WS probe (101 is its success)", () => {
    const f = httpFindings([
      ex({ method: "WS", rawUrl: "wss://ws-subscriptions-clob.polymarket.com/ws/market", status: 101 }),
      ex({ method: "WS", rawUrl: "wss://ws-subscriptions-clob.polymarket.com/ws/market", status: null, error: "连接出错" }),
    ]);
    expect(f).toEqual([]);
  });

  it("soft probes only warn on request failures", () => {
    const f = httpFindings([ex({ status: 404 })], { soft: true });
    expect(f[0].severity).toBe("warn");
  });

  it("only notes the notices a probe expects (the side-by-side gamma probe)", () => {
    const f = httpFindings([ex({ notices: ["sunset: x"] })], { expectNotices: true });
    expect(f.map((x) => x.severity)).toEqual(["info"]);
  });

  it("warns once per distinct deprecation notice", () => {
    const f = httpFindings([
      ex({ notices: ["sunset: x"] }),
      ex({ rawUrl: "https://data-api.polymarket.com/v2/trades?limit=2", notices: ["sunset: x"] }),
    ]);
    expect(f.filter((x) => x.severity === "warn")).toHaveLength(1);
    expect(f[0].code).toBe("notice:data-api.polymarket.com/v2/trades → sunset: x");
  });
});

describe("gammaLegacyFindings", () => {
  it("fails once per legacy gamma route the site's fetchers fell back to", () => {
    const f = gammaLegacyFindings([
      ex({ rawUrl: "https://gamma-api.polymarket.com/markets/keyset?slug=a", status: 404 }),
      ex({ rawUrl: "https://gamma-api.polymarket.com/markets?slug=a" }),
      ex({ rawUrl: "https://gamma-api.polymarket.com/markets?slug=a&closed=true" }),
      ex({ rawUrl: "https://gamma-api.polymarket.com/events?slug=e" }),
    ]);
    expect(f.map((x) => [x.severity, x.code])).toEqual([
      ["fail", "gamma_legacy:gamma-api.polymarket.com/events"],
      ["fail", "gamma_legacy:gamma-api.polymarket.com/markets"],
    ]);
  });

  it("ignores keyset routes and other hosts", () => {
    expect(
      gammaLegacyFindings([
        ex({ rawUrl: "https://gamma-api.polymarket.com/markets/keyset?slug=a" }),
        ex({ rawUrl: "https://gamma-api.polymarket.com/events/keyset?slug=e" }),
        ex({ rawUrl: "https://data-api.polymarket.com/v2/markets" }),
        ex({ rawUrl: "not a url" }),
      ]),
    ).toEqual([]);
  });
});

describe("deprecation notices", () => {
  // 2026-11-04 PR 上那一轮,gamma 每个 /markets、/events 响应都带这三个头。
  const GAMMA_NOTICES = [
    "deprecation: true",
    "sunset: Fri, 01 May 2026 00:00:00 GMT",
    'warning: 299 - "use /markets/keyset"',
  ];
  const NOW = Date.UTC(2026, 10, 4, 3, 38);

  it("says how long ago a sunset date passed, or how far off it is", () => {
    expect(annotateNotice(GAMMA_NOTICES[1], NOW)).toBe(
      "sunset: Fri, 01 May 2026 00:00:00 GMT(停用日期 2026-05-01 已过 187 天,随时可能关)",
    );
    expect(annotateNotice("sunset: Tue, 01 Dec 2026 00:00:00 GMT", NOW)).toBe(
      "sunset: Tue, 01 Dec 2026 00:00:00 GMT(离停用日期 2026-12-01 还有 27 天)",
    );
    expect(annotateNotice("sunset: soon", NOW)).toBe("sunset: soon");
    expect(annotateNotice("deprecation: true", NOW)).toBe("deprecation: true");
  });

  it("collects each route's notices once, with how many probes hit them", () => {
    const gamma = (path: string) =>
      ex({ rawUrl: `https://gamma-api.polymarket.com${path}`, notices: GAMMA_NOTICES });
    const got = collectNotices([
      probe({ id: "gamma-market", exchanges: [gamma("/markets?condition_ids=1")] }),
      probe({
        id: "gamma-market-closed",
        exchanges: [gamma("/markets?condition_ids=2"), gamma("/markets?condition_ids=2&closed=true")],
      }),
      probe({ id: "gamma-events", exchanges: [gamma("/events?slug=x")] }),
      probe({ id: "trades", exchanges: [ex({})] }),
    ]);
    expect([...got.keys()]).toEqual([
      "gamma-api.polymarket.com/events",
      "gamma-api.polymarket.com/markets",
    ]);
    expect(got.get("gamma-api.polymarket.com/markets")).toEqual({
      notices: GAMMA_NOTICES,
      probes: 2,
    });
  });

  it("lists the notices once under their own heading instead of in every row", () => {
    const exs = [
      ex({ rawUrl: "https://gamma-api.polymarket.com/markets?slug=a", notices: GAMMA_NOTICES }),
    ];
    const findings = httpFindings(exs);
    const p = (id: string, label: string) =>
      probe({ id, group: "gamma", label, status: "warn", findings, exchanges: exs });
    const md = renderReport({
      startedAt: NOW,
      finishedAt: NOW,
      probes: [p("gamma-slug", "GET /markets?slug="), p("gamma-market", "GET /markets?condition_ids=")],
      requests: 2,
    });
    expect(md).toContain(
      "| gamma · GET /markets?slug= | 提醒 | 响应头带弃用提示(见下面「弃用提示」) |",
    );
    expect(md).toContain("### 弃用提示");
    expect(md).toContain(
      "- `gamma-api.polymarket.com/markets`(2 个探针碰到):deprecation: true;" +
        "sunset: Fri, 01 May 2026 00:00:00 GMT(停用日期 2026-05-01 已过 187 天,随时可能关);" +
        'warning: 299 - "use /markets/keyset"',
    );
    // 提示的原文只在那一节出现一次
    expect(md.split("use /markets/keyset").length - 1).toBe(1);
  });
});

describe("changelog", () => {
  it("reads every date spelling seen on the page", () => {
    expect(parseChangelogDate("Nov 2, 2026")).toBe("2026-11-02");
    expect(parseChangelogDate("Sept 24, 2025")).toBe("2025-09-24");
    expect(parseChangelogDate("Sep 4, 2026")).toBe("2026-09-04");
    expect(parseChangelogDate("September 15, 2025")).toBe("2025-09-15");
    expect(parseChangelogDate("April 8, 2026")).toBe("2026-04-08");
    expect(parseChangelogDate("2026-11-02")).toBe("2026-11-02");
    expect(parseChangelogDate("Feb 30, 2026")).toBeNull();
    expect(parseChangelogDate("Smarch 1, 2026")).toBeNull();
    expect(parseChangelogDate("Data API v1 retirement")).toBeNull();
  });

  it("splits the markdown page into dated entries in page order", () => {
    const entries = parseChangelog(CHANGELOG_MD);
    expect(entries.map((e) => [e.date, e.title])).toEqual([
      ["2026-11-02", "Data API v1 retirement"],
      ["2026-10-21", "PolyBolt: seven new forex pairs on price.equity"],
      ["2026-10-21", "PolyBolt: market status on equity prices"],
      ["2026-10-07", "Data API: /v2/tokens, plus the fixes shipped since September 28"],
      ["2025-09-24", "Something older"],
      ["2025-09-15", "Even older"],
    ]);
    expect(entries[0].text).toContain("no V2 replacement");
  });

  it("also reads heading dates and Mintlify Update labels", () => {
    const md = `## Nov 9, 2026\n\n### Gamma keyset is now required\n\nbody\n\n<Update label="Nov 8, 2026" description="x">\n\nCLOB prices-history retired\n\n</Update>\n`;
    expect(parseChangelog(md).map((e) => [e.date, e.title])).toEqual([
      ["2026-11-09", "Gamma keyset is now required"],
      ["2026-11-08", "CLOB prices-history retired"],
    ]);
  });

  it("flags relevant entries by keyword and leaves price-feed entries alone", () => {
    const [v1, forex, , tokens] = parseChangelog(CHANGELOG_MD);
    expect(isRelevantEntry(v1)).toBe(true);
    expect(isRelevantEntry(tokens)).toBe(true);
    expect(isRelevantEntry(forex)).toBe(false);
  });

  it("stays quiet about entries already read on 2026-11-04", () => {
    const f = changelogFindings(parseChangelog(CHANGELOG_MD), NOW_SEC);
    expect(CHANGELOG_SEEN_THROUGH).toBe("2026-11-02");
    expect(f).toEqual([
      {
        severity: "info",
        code: "changelog_newest",
        message: "最新一条:2026-11-02「Data API v1 retirement」",
      },
    ]);
  });

  it("warns on a fresh relevant entry and only notes an unrelated one", () => {
    const md = `**Nov 6, 2026**\n\nGamma /markets and /events retire on Dec 1, 2026\n\n**Nov 5, 2026**\n\nPolyBolt: new symbols\n\n${CHANGELOG_MD}`;
    const f = changelogFindings(parseChangelog(md), NOW_SEC + 3 * 86_400);
    expect(f.map((x) => [x.severity, x.code])).toEqual([
      ["info", "changelog_newest"],
      ["warn", "changelog:2026-11-06:gamma /markets and /events retire on dec 1, 2026"],
      ["info", "changelog_other:2026-11-05"],
    ]);
  });

  it("lets a fresh entry age out of the window without any code change", () => {
    const md = `**Nov 6, 2026**\n\nGamma /markets retires\n\n${CHANGELOG_MD}`;
    const f = changelogFindings(parseChangelog(md), NOW_SEC + 30 * 86_400);
    expect(f.some((x) => x.severity === "warn")).toBe(false);
  });

  it("warns when the page no longer parses", () => {
    expect(changelogFindings([], NOW_SEC)).toEqual([
      expect.objectContaining({ severity: "warn", code: "changelog_unparsed" }),
    ]);
  });
});

describe("verdict, fingerprint and report", () => {
  const failing = probe({
    status: "fail",
    findings: [
      { severity: "fail", code: "http410:data-api.polymarket.com/v2/trades", message: "答 HTTP 410" },
      { severity: "info", code: "info", message: "最新一笔在 3 分钟前" },
    ],
  });
  const warning = probe({
    id: "changelog",
    group: "docs",
    label: "docs.polymarket.com/changelog",
    status: "warn",
    findings: [
      { severity: "warn", code: "changelog:2026-11-06:x", message: "新条目 @someone | x" },
    ],
  });
  const skipped = probe({ id: "oi", status: "skip", skipReason: "缺少取样市场" });

  it("takes the worst probe as the verdict", () => {
    expect(canaryStatus([failing, warning])).toBe("fail");
    expect(canaryStatus([warning, skipped])).toBe("warn");
    expect(canaryStatus([probe({}), skipped])).toBe("pass");
  });

  it("fingerprints only the warn and fail codes, independent of order and wording", () => {
    const a = fingerprint([failing, warning]);
    const reworded = probe({
      ...failing,
      findings: [{ ...failing.findings[0], message: "different words" }],
    });
    expect(fingerprint([warning, reworded])).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(fingerprint([probe({}), skipped])).toBe("clean");
  });

  it("renders the issues table, the changelog section and the fingerprint mark", () => {
    const run = {
      startedAt: Date.UTC(2026, 10, 4, 22, 47),
      finishedAt: Date.UTC(2026, 10, 4, 22, 48),
      probes: [failing, warning, skipped],
      requests: 7,
    };
    const md = renderReport(run);
    expect(md).toContain("## 上游契约金丝雀:1 个探针失败");
    expect(md).toContain("运行于 2026-11-04 22:47 UTC,用时 60 秒,7 次上游请求,3 个探针");
    expect(md).toContain("| Data API v2 · GET /v2/trades | 失败 | 答 HTTP 410 |");
    // 上游文字不能 @ 到人、不能拆表
    expect(md).toContain("新条目 ＠someone / x");
    expect(md).not.toContain("@someone");
    expect(md).toContain("### 官方变更日志");
    expect(md).toContain(`<!-- ${FINGERPRINT_MARK}: ${fingerprint(run.probes)} -->`);
    const json = reportJson(run) as { status: string; probes: unknown[] };
    expect(json.status).toBe("fail");
    expect(json.probes).toHaveLength(3);
  });

  it("停用登记一节:要人看的行、响应头带弃用提示却登记成现行的、登记里没有的路由(W10)", () => {
    const hit = (url: string) => ex({ rawUrl: url, url });
    const p = probe({
      exchanges: [
        hit("https://data-api.polymarket.com/v2/trades?limit=5"),
        hit("https://data-api.polymarket.com/v2/brand-new?x=1"),
        hit("https://gamma-api.polymarket.com/markets/keyset?limit=1"),
      ],
    });
    const run = { startedAt: 0, finishedAt: Date.UTC(2026, 11, 11, 12), probes: [p], requests: 3 };
    const notices = new Map([
      ["gamma-api.polymarket.com/markets/keyset", { notices: ["deprecation: true"], probes: 1 }],
    ]);
    const lines = registryReport(run, notices);
    expect(lines[0]).toBe(
      "- 要人看:gamma-api.polymarket.com/markets · 已公告停用 · 只做兜底 · 继任者 gamma-api.polymarket.com/markets/keyset · 停用日 2026-05-01(已过 224 天)",
    );
    expect(lines).toContain(
      "- `gamma-api.polymarket.com/markets/keyset` 的响应头带弃用提示,登记里还标着现行:去 lib/upstreamRoutes.ts 改登记",
    );
    expect(lines).toContain(
      "- `data-api.polymarket.com/v2/brand-new` 这一轮碰到了,登记里没有:去 lib/upstreamRoutes.ts 加一行",
    );
    expect(lines.some((l) => l.includes("/v2/trades"))).toBe(false);
    const md = renderReport(run);
    expect(md).toContain("### 停用登记");
    expect(md).toContain("- 要人看:gamma-api.polymarket.com/events");
  });

  it("gives each flagged probe one row, failures first", () => {
    const both = probe({
      id: "gamma-updown",
      group: "gamma",
      label: "GET /events · 涨跌盘发现",
      status: "fail",
      findings: [
        { severity: "warn", code: "slow", message: "慢" },
        { severity: "fail", code: "net:gamma", message: "没答上来" },
        { severity: "fail", code: "updown_missing", message: "当前窗口没找到:涨跌模拟单会停" },
        { severity: "info", code: "info", message: "不进表" },
      ],
    });
    const md = renderReport({ startedAt: 0, finishedAt: 0, probes: [warning, both], requests: 2 });
    const rows = md.split("\n").filter((l) => l.startsWith("| ") && l.includes("|") && !l.includes("---"));
    const flaggedRows = rows.slice(1, 3);
    expect(flaggedRows).toEqual([
      "| gamma · GET /events · 涨跌盘发现 | 失败 | 没答上来<br>当前窗口没找到:涨跌模拟单会停<br>慢 |",
      "| 官方变更日志 · docs.polymarket.com/changelog | 提醒 | 新条目 ＠someone / x |",
    ]);
  });

  it("tailLines:日志末尾一个探针一行,失败的话在前,弃用响应头只说一句", () => {
    const noisy = probe({
      id: "gamma-top-list",
      group: "gamma",
      label: "GET /markets/keyset",
      status: "warn",
      findings: [
        { severity: "info", code: "info", message: "前 200 个开着的市场" },
        { severity: "warn", code: "notice:Sunset", message: "Sunset: Wed, 04 Nov 2026" },
        { severity: "warn", code: "top_list_fees", message: "费率读不出 | 看一下" },
      ],
    });
    const lines = tailLines({
      startedAt: 0,
      finishedAt: 0,
      probes: [failing, noisy, skipped, probe({ id: "status" })],
      requests: 9,
    });
    expect(lines[0]).toBe(
      "canary fail: 4 probes (fail 1 · warn 1 · pass 1 · skip 1), 9 requests",
    );
    expect(lines[1]).toBe("fail trades · [fail] 答 HTTP 410; 最新一笔在 3 分钟前");
    expect(lines[2]).toBe(
      "warn gamma-top-list · [warn] 费率读不出 / 看一下; 前 200 个开着的市场; 响应头带弃用提示",
    );
    expect(lines[3].startsWith("skip ")).toBe(true);
    expect(lines[3]).toContain(skipped.skipReason as string);
    expect(lines[4]).toBe("pass status · —");
    expect(lines).toHaveLength(5);
  });

  it("sanitizes text that would break a table or ping someone", () => {
    expect(sanitizeInline("a | b\n@c <b>`d`</b>")).toBe("a / b ＠c bd/b");
    expect(sanitizeInline("x".repeat(500))).toHaveLength(240);
  });
});
