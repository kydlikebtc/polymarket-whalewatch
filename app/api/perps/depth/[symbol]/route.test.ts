import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { openDb } from "../../../../../lib/db";
import { depthBudget } from "../../../../../lib/perps/depth";
import { GET } from "./route";

// 永续品种页「盘口深度」接口（Z8）：认不出来的品种 404；读到了 200；全站这一分钟的额度用完时 429 + Retry-After，
// 正文照样是一份读数（unavailable = budget）。

const dir = mkdtempSync(join(tmpdir(), "perps-depth-route-"));
let seq = 0;
beforeEach(() => {
  vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`));
  const now = Math.floor(Date.now() / 1000);
  const db = openDb(process.env.DASH_DB!);
  const ins = db.prepare(
    `INSERT INTO perps_instruments (instrument_id, symbol, display_symbol, settled, updated_at) VALUES (?, ?, ?, 0, ?)`,
  );
  ins.run(6, "BTC-USD", "BTC", now);
  ins.run(7, "ETH-USD", "ETH", now);
  db.close();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const call = (symbol: string) =>
  GET(
    new Request(`https://ww.example/api/perps/depth/${symbol}`, {
      headers: { "x-forwarded-for": `10.0.1.${seq}` },
    }),
    { params: Promise.resolve({ symbol }) },
  );

describe("GET /api/perps/depth/[symbol]", () => {
  it("answers 404 for an unknown instrument without reading upstream", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect((await call("nope-usd")).status).toBe(404);
    expect((await call("%3Cscript%3E")).status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads seven days of hourly depth from upstream and caches it", async () => {
    const hour = Math.floor(Date.now() / 3_600_000) * 3600;
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(String(url));
        return new Response(
          JSON.stringify({
            data: [
              {
                timestamp: (hour - 3600) * 1000,
                samples: 120,
                mid: "87000",
                spread_bps: "0.22",
                bid_depth: {
                  "5": "1000000",
                  "20": "2000000",
                  "100": "4500000",
                },
                ask_depth: {
                  "5": "1100000",
                  "20": "2100000",
                  "100": "4700000",
                },
              },
            ],
            more: false,
          }),
          { status: 200 },
        );
      }),
    );
    const res = await call("BTC-USD");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({
      instrumentId: 6,
      slug: "btc-usd",
      cached: false,
      unavailable: null,
    });
    expect(body.points).toHaveLength(1);
    expect(body.points[0].bid["20"]).toBe(2_000_000);
    const u = new URL(urls[0]);
    expect(u.searchParams.get("instrument_id")).toBe("6");
    expect(u.searchParams.get("interval")).toBe("1h");
    expect(u.searchParams.get("start_timestamp")).toBe(
      String((hour - 168 * 3600) * 1000),
    );
    // 第二次在缓存里。
    const again = await (await call("btc-usd")).json();
    expect(again.cached).toBe(true);
    expect(urls).toHaveLength(1);
  });

  it("answers 429 with Retry-After when the site-wide minute budget is spent", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    // 钉在一分钟的正中，免得用完额度和请求跨了分钟。
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Math.floor(Date.now() / 60_000) * 60_000 + 30_000);
    while (depthBudget.take()) {
      // 用完这一分钟的额度。
    }
    const res = await call("eth-usd");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    const body = await res.json();
    expect(body).toMatchObject({
      slug: "eth-usd",
      unavailable: "budget",
      points: null,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
