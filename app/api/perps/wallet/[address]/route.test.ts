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
import { portfolioBudget } from "../../../../../lib/perps/portfolioBudget";
import { GET } from "./route";

// 永续钱包页接口（Y10 / T32）：非法地址 400；全站预算用完时 429 + Retry-After，正文照样带本站已有的事件。

const dir = mkdtempSync(join(tmpdir(), "perps-wallet-route-"));
let seq = 0;
beforeEach(() => vi.stubEnv("DASH_DB", join(dir, `${seq++}.sqlite`)));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const call = (address: string) =>
  GET(
    new Request(`https://ww.example/api/perps/wallet/${address}`, {
      headers: { "x-forwarded-for": `10.0.0.${seq}` },
    }),
    { params: Promise.resolve({ address }) },
  );

describe("GET /api/perps/wallet/[address]", () => {
  it("refuses a malformed address", async () => {
    for (const bad of ["0x123", "hello", "0x" + "g".repeat(40)]) {
      const res = await call(bad);
      expect(res.status).toBe(400);
    }
  });

  it("answers 429 with Retry-After and the local events when the budget is spent", async () => {
    const address = "0x" + "cd".repeat(20);
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB!);
    db.prepare(
      `INSERT INTO perps_events (round, ts, instrument_id, symbol, account, type, side, size_before, size_after, notional, price)
       VALUES (?, ?, 1, 'BTC-USD', ?, 'close', 'short', -2, 0, 900, 100)`,
    ).run(now - 60, now - 60, address);
    db.close();
    while (portfolioBudget.take("page")) {
      // 用完这一分钟的预算。
    }
    const res = await call(address.toUpperCase().replace("0X", "0x"));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = await res.json();
    expect(body.address).toBe(address);
    expect(body.unavailable).toBe("budget");
    expect(body.positions).toBeNull();
    expect(body.events).toHaveLength(1);
  });
});
