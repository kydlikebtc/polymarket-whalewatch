import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// 钱包页「疑似同一人」(下一轮脑暴 W18):真库(临时文件),零上游,fetch 被换成一碰就报错的桩。
const saved = { dashDb: process.env.DASH_DB };
const dir = mkdtempSync(join(tmpdir(), "wallet-entity-"));
process.env.DASH_DB = join(dir, "test.sqlite");
const upstream = vi.fn(() => {
  throw new Error("疑似同一人不该调上游");
});
vi.stubGlobal("fetch", upstream);
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
  process.env.DASH_DB = saved.dashDb;
});

const { GET } = await import("./route");
const { openDb } = await import("../../../../../lib/db");
const { setEntityPublic } = await import("../../../../../lib/sameEntity");

const A1 = "0x" + "a1".repeat(20);
const A2 = "0x" + "a2".repeat(20);
const LONE = "0x" + "a3".repeat(20);
const FUNDER = "0x" + "f1".repeat(20);
const call = (w: string) =>
  GET(new Request(`http://x/api/wallet/${w}/entity`), {
    params: Promise.resolve({ address: w }),
  });

describe("/api/wallet/[address]/entity", () => {
  it("坏地址 400;开关关着只答 enabled=false;打开后给这个钱包所在的组", async () => {
    expect((await call("0x12")).status).toBe(400);
    const now = Math.floor(Date.now() / 1000);
    const db = openDb(process.env.DASH_DB!);
    const fund = db.prepare(
      `INSERT INTO wallet_chain (wallet, read_at, first_ts, funding_status, funder, via, fund_usd)
       VALUES (?, ?, ?, 'ok', ?, 'transfer', 1000)`,
    );
    fund.run(A1, now, now - 86_400, FUNDER);
    fund.run(A2, now, now - 3_600, FUNDER);
    db.prepare(
      `INSERT INTO chain_addresses (address, contract, sent, read_at) VALUES (?, 0, 3, ?)`,
    ).run(FUNDER, now);

    expect(await (await call(A1)).json()).toEqual({
      wallet: A1,
      enabled: false,
      cluster: null,
    });

    setEntityPublic(db, true);
    db.close();
    const on = await (await call(A1.toUpperCase().replace("0X", "0x"))).json();
    expect(on.enabled).toBe(true);
    expect(on.cluster.wallets).toEqual([A1, A2]);
    expect(on.cluster.strong).toBe(true);
    expect(on.cluster.evidence[0]).toMatchObject({
      kind: "address",
      address: FUNDER,
      sent: 3,
    });
    expect(await (await call(LONE)).json()).toEqual({
      wallet: LONE,
      enabled: true,
      cluster: null,
    });
    expect(upstream).not.toHaveBeenCalled();
  });
});
