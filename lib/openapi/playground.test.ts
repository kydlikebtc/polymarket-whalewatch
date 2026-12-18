import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { OPERATIONS } from "./operations";
import {
  curlSnippet,
  encodePart,
  FALLBACK_SAMPLES,
  hasRequestExample,
  initialValues,
  missingPath,
  PLAY_KEY_ENV,
  pyLiteral,
  pySnippet,
  requestPath,
  snippets,
  toPlayOps,
  tsSnippet,
  type PlayOp,
} from "./playground";
import { readPlaygroundSamples } from "./playgroundSamples";

// 接口试用台（Z11）的表单描述和代码生成：操作表里每一条都生成三段代码，key 只以环境变量出现，地址按表单的值拼。

const ORIGIN = "https://whalewatch.example";
const OPS = toPlayOps(OPERATIONS);
const op = (id: string): PlayOp => OPS.find((o) => o.id === id)!;
/** 用户在试用台里填的 key：任何一段代码里都不能出现。 */
const TYPED_KEY = "wlk_typed_in_the_form_0123456789";

describe("toPlayOps", () => {
  it("one form per operation, same order, ids unique", () => {
    expect(OPS.map((o) => o.id)).toEqual(OPERATIONS.map((o) => o.operationId));
    expect(new Set(OPS.map((o) => o.id)).size).toBe(OPS.length);
  });

  it("every POST operation has an example body", () => {
    for (const o of OPERATIONS.filter((x) => x.method === "post")) {
      expect(o.requestBody, o.path).toBeTruthy();
      expect(hasRequestExample(o.requestBody!), o.path).toBe(true);
    }
    expect(JSON.parse(op("postWalletsIntel")?.example ?? "null")).toEqual({
      addresses: [FALLBACK_SAMPLES.address],
    });
  });

  it("reads enums, ranges and defaults off the schema", () => {
    const markets = op("getDataMarkets");
    expect(markets.params.find((p) => p.name === "limit")).toMatchObject({
      in: "query",
      kind: "integer",
      min: 1,
      max: 1000,
      dflt: "100",
    });
    const signals = op("getSignals");
    expect(signals.params[0]).toMatchObject({
      name: "windowHours",
      kind: "enum",
      options: ["6", "12", "24", "48"],
    });
    expect(op("getStream").body).toBe("sse");
    expect(op("getRecordCsv").body).toBe("csv");
  });
});

describe("requestPath", () => {
  it("fills path params, keeps unfilled ones as {name}, skips empty query params", () => {
    const h = op("getDataMarketHistory");
    expect(missingPath(h, {})).toEqual(["conditionId"]);
    expect(requestPath(h, {})).toBe("/api/data/markets/{conditionId}/history");
    expect(
      requestPath(h, { conditionId: "0xabc", interval: "1h", days: " " }),
    ).toBe("/api/data/markets/0xabc/history?interval=1h");
  });

  it("encodes values so they are safe inside shell quotes", () => {
    expect(encodePart(`a b'"$(x)!*`)).toBe("a%20b%27%22%24%28x%29%21%2A");
    const m = op("getDataMarkets");
    const url = requestPath(m, { category: `Pop "culture" $HOME` });
    expect(url).toBe(
      "/api/data/markets?category=Pop%20%22culture%22%20%24HOME",
    );
    expect(curlSnippet(m, { category: "it's" }, ORIGIN)).toContain(
      "category=it%27s",
    );
  });
});

describe("snippets for every operation", () => {
  const samples = { ...FALLBACK_SAMPLES };
  for (const o of OPS) {
    it(`${o.method} ${o.path}`, () => {
      const values = initialValues(o, samples);
      expect(missingPath(o, values), "path samples").toEqual([]);
      const { curl, ts, py } = snippets(o, values, ORIGIN);
      const path = requestPath(o, values);
      for (const code of [curl, ts, py]) {
        expect(code).not.toContain(TYPED_KEY);
        expect(code).not.toMatch(/\{\w+\}\/|\{\w+\}"/); // 没有没填的路径参数
      }
      // curl：同一个地址；要 key 的带环境变量。
      expect(curl.startsWith(`curl -s`)).toBe(true);
      expect(curl).toContain(`"${ORIGIN}${path}"`);
      expect(curl.includes(`$${PLAY_KEY_ENV}`)).toBe(o.auth !== "public");
      // TypeScript：fetch 同一个地址，能被解析（不执行）。
      expect(ts).toContain(JSON.stringify(ORIGIN + path));
      expect(ts.includes(`process.env.${PLAY_KEY_ENV}`)).toBe(
        o.auth !== "public",
      );
      const AsyncFunction = Object.getPrototypeOf(async () => {})
        .constructor as new (...args: string[]) => unknown;
      expect(
        () =>
          new AsyncFunction("process", ts.replace(/res\.body!/g, "res.body")),
      ).not.toThrow();
      // Python：requests，key 从环境变量读。
      expect(py).toContain("import requests");
      expect(py.includes(`os.environ`)).toBe(o.auth !== "public");
      expect(py).toContain(
        o.method === "POST" ? "requests.post(" : "requests.get(",
      );
      if (o.body === "sse") {
        expect(curl).toContain(" -N");
        expect(py).toContain("stream=True");
        expect(ts).toContain("getReader()");
      }
      if (o.method === "POST") {
        expect(curl).toContain("-X POST");
        expect(curl).toContain(`-d '`);
        expect(py).toContain("json=");
      }
    });
  }
});

describe("snippet details", () => {
  it("optional-key endpoints send the key only when it is set", () => {
    const m = op("getDataRewards");
    const ts = tsSnippet(m, { limit: "20" }, ORIGIN);
    expect(ts).toContain(`const key = process.env.${PLAY_KEY_ENV};`);
    expect(ts).toContain(`...(key ? { "x-feed-token": key } : {})`);
    const py = pySnippet(m, { limit: "20" }, ORIGIN);
    expect(py).toContain(`key = os.environ.get("${PLAY_KEY_ENV}")`);
    expect(py).toContain(`headers={"x-feed-token": key} if key else {}`);
    expect(py).toContain(`params={"limit": "20"}`);
  });

  it("public endpoints carry no key at all", () => {
    const h = op("getHealth");
    expect(curlSnippet(h, {}, ORIGIN)).toBe(`curl -s "${ORIGIN}/api/health"`);
    expect(tsSnippet(h, {}, ORIGIN)).toBe(
      `const res = await fetch("${ORIGIN}/api/health");\nconsole.log(res.status, await res.json());`,
    );
    expect(pySnippet(h, {}, ORIGIN)).not.toContain("import os");
  });

  it("POST bodies: valid JSON is compacted for curl and kept as a literal elsewhere; a quote in it is escaped for the shell", () => {
    const w = op("postWalletsIntel");
    const body = `{"addresses": ["0xab'cd"]}`;
    expect(curlSnippet(w, {}, ORIGIN, body)).toContain(
      `-d '{"addresses":["0xab'\\''cd"]}'`,
    );
    expect(tsSnippet(w, {}, ORIGIN, body)).toContain(
      'body: JSON.stringify({\n    "addresses": [\n      "0xab\'cd"\n    ]\n  }),',
    );
    expect(pySnippet(w, {}, ORIGIN, body)).toContain(
      'json={\n        "addresses": [\n            "0xab\'cd",\n        ],\n    },',
    );
    // 不是合法 JSON：原样发（服务端回 400，正好看到报错）。
    expect(tsSnippet(w, {}, ORIGIN, "{oops")).toContain(`body: "{oops",`);
    expect(pySnippet(w, {}, ORIGIN, "{oops")).toContain(`data="{oops"`);
  });

  it("pyLiteral maps JSON to Python", () => {
    expect(pyLiteral({ a: [true, false, null, 1.5, "x"] })).toBe(
      '{\n    "a": [\n        True,\n        False,\n        None,\n        1.5,\n        "x",\n    ],\n}',
    );
    expect(pyLiteral([])).toBe("[]");
    expect(pyLiteral({})).toBe("{}");
  });
});

describe("readPlaygroundSamples", () => {
  it("falls back when tables are empty, and reads real values when they exist", () => {
    const db = openDb(":memory:");
    expect(readPlaygroundSamples(db)).toEqual(FALLBACK_SAMPLES);
    const cid = "0x" + "ab".repeat(32);
    db.prepare(
      "INSERT INTO market_latest (condition_id, market_id, rank, seen_at, event_slug) VALUES (?, 1, 1, 0, 'nba-finals')",
    ).run(cid.toUpperCase().replace("0X", "0x"));
    db.prepare(
      "INSERT INTO wallet_stats (wallet, realized_pnl) VALUES (?, 5000)",
    ).run("0x" + "cd".repeat(20));
    const s = readPlaygroundSamples(db);
    expect(s).toMatchObject({
      conditionId: cid,
      rewardConditionId: cid,
      address: "0x" + "cd".repeat(20),
      slug: "nba-finals",
      orderId: FALLBACK_SAMPLES.orderId,
    });
  });

  it("picks only an order the detail endpoint can find (one with a chain)", () => {
    const db = openDb(":memory:");
    const addOrder = (key: string, root: number) =>
      Number(
        db
          .prepare(
            `INSERT INTO orders (open_key, root_id, seq, role, wallet, asset, side, condition_id,
               first_ts, last_ts, fired_at, mode, rule_version)
             VALUES (?, ?, 0, 'open', '0xw', 'a1', 'BUY', '0xc', 1, 1, 1, 'live', 1)`,
          )
          .run(key, root).lastInsertRowid,
      );
    const chained = addOrder("k1", 1);
    db.prepare(
      `INSERT INTO order_chains (root_id, wallet, asset, side, condition_id, tracking_until, mode, updated_at)
       VALUES (1, '0xw', 'a1', 'BUY', '0xc', 0, 'live', 0)`,
    ).run();
    addOrder("k2", 99); // 更新，但没有链：详情端点查不到
    expect(readPlaygroundSamples(db).orderId).toBe(String(chained));
  });
});
