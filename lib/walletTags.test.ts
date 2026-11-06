import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import { getWalletTagsBatch, getWalletTags, INCENTIVE_TAG } from "./walletTags";
import { recordEvidence, type CandidateEvidence } from "./discovery";
import { INCENTIVE_LED_SHARE } from "./walletPnl";

const ev = (
  address: string,
  channel: CandidateEvidence["channel"],
  conditionId: string,
  ts = 1_000,
): CandidateEvidence => ({
  address,
  channel,
  conditionId,
  ts,
  usd: 6_000,
  price: 0.5,
  note: "n",
  title: "Test Market",
  slug: "test-market",
  eventSlug: "test-event",
  outcome: "Yes",
});

describe("getWalletTagsBatch", () => {
  it("derives status, source, and channel tags from the existing tables", () => {
    const db = openDb(":memory:");
    db.prepare(
      `INSERT INTO smart_wallets (address, source, is_whitelist) VALUES
       ('0xboard', 'leaderboard', 0),
       ('0xspec', 'category:tech', 0),
       ('0xdisc', 'discovered:splitter', 0),
       ('0xmanual', NULL, 1)`,
    ).run();
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES ('0xbot', 5000, 1)",
    ).run();
    recordEvidence(
      db,
      [
        ev("0xcand", "echo", "0xm1", 900),
        ev("0xcand", "echo", "0xm2", 950),
        ev("0xcand", "early_winner", "0xm3", 900),
      ],
      1_000,
    );

    const tags = getWalletTagsBatch(
      db,
      ["0xboard", "0xSPEC", "0xdisc", "0xmanual", "0xbot", "0xcand", "0xnone"],
      1_000,
    );
    expect(tags.get("0xboard")!.map((t) => t.key)).toEqual(["src:leaderboard"]);
    expect(tags.get("0xspec")![0]).toMatchObject({
      key: "src:category:tech",
      label: "🏅 分类榜·tech",
      kind: "source",
    });
    expect(tags.get("0xdisc")![0].label).toContain("发现入池·拆单建仓");
    expect(tags.get("0xmanual")!.map((t) => t.key)).toEqual(["whitelist"]);
    expect(tags.get("0xbot")![0]).toMatchObject({ key: "bot", kind: "status" });
    // Channel tags sorted by breadth, with distinct-market counts.
    expect(tags.get("0xcand")!.map((t) => t.key)).toEqual([
      "ch:echo",
      "ch:early_winner",
    ]);
    expect(tags.get("0xcand")![0].count).toBe(2);
    expect(tags.get("0xnone")).toEqual([]);
  });

  it("ignores evidence outside the 30-day window and stacks bot+pool tags", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO smart_wallets (address, source, is_whitelist) VALUES ('0xw', 'leaderboard', 1)",
    ).run();
    db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, fetched_at) VALUES ('0xw', 2000, 1)",
    ).run();
    recordEvidence(db, [ev("0xw", "echo", "0xm1", 1_000)], 1_000);
    const nowSec = 1_000 + 31 * 86_400;
    const tags = getWalletTags(db, "0xw", nowSec);
    // bot (unshifted first) + whitelist + source; the stale channel tag gone.
    expect(tags.map((t) => t.key)).toEqual([
      "bot",
      "whitelist",
      "src:leaderboard",
    ]);
  });

  it("tags wallets whose all-in profit is mostly rebates and rewards, on the dossier's line", () => {
    const db = openDb(":memory:");
    const ins = db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, economic_pnl, wallet_income, fetched_at) VALUES (?, 10, ?, ?, 1)",
    );
    ins.run("0xhalf", 1_000, INCENTIVE_LED_SHARE * 1_000); // exactly on the line
    ins.run("0xmost", 1_000, 600);
    ins.run("0xless", 1_000, 499);
    ins.run("0xrescued", 500, 800); // positions lost 300, rebates turned it positive
    ins.run("0xlosing", -100, 50);
    ins.run("0xnoincome", 1_000, 0);
    ins.run("0xunknownincome", 1_000, null); // cached before the column
    ins.run("0xunknownpnl", null, 500);

    const tags = getWalletTagsBatch(db, [
      "0xhalf",
      "0xMOST",
      "0xless",
      "0xrescued",
      "0xlosing",
      "0xnoincome",
      "0xunknownincome",
      "0xunknownpnl",
      "0xnone",
    ]);
    const tagged = [...tags]
      .filter(([, list]) => list.some((t) => t.key === "incentive"))
      .map(([w]) => w);
    expect(tagged).toEqual(["0xhalf", "0xmost", "0xrescued"]);
    expect(tags.get("0xmost")).toEqual([INCENTIVE_TAG]);
    expect(INCENTIVE_TAG).toEqual({
      key: "incentive",
      label: "💸 靠返佣奖励",
      kind: "status",
    });
    // Only a mark: a wallet under the market-maker threshold stays no bot.
    expect(tags.get("0xmost")!.some((t) => t.key === "bot")).toBe(false);
    expect(tags.get("0xnone")).toEqual([]);
  });

  it("puts the incentive tag right after the bot tag, before the whitelist, source and channels", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO smart_wallets (address, source, is_whitelist) VALUES ('0xw', 'leaderboard', 1), ('0xp', 'leaderboard', 0)",
    ).run();
    const ins = db.prepare(
      "INSERT INTO wallet_stats (wallet, markets_traded, economic_pnl, wallet_income, fetched_at) VALUES (?, ?, 1000, 900, 1)",
    );
    ins.run("0xw", 5_000); // also over the market-maker line
    ins.run("0xp", 10);
    ins.run("0xc", 10); // a candidate outside the pool
    recordEvidence(
      db,
      [ev("0xw", "echo", "0xm1"), ev("0xc", "echo", "0xm1")],
      1_000,
    );
    const tags = getWalletTagsBatch(db, ["0xw", "0xp", "0xc"], 1_000);
    expect(tags.get("0xw")!.map((t) => t.key)).toEqual([
      "bot",
      "incentive",
      "whitelist",
      "src:leaderboard",
      "ch:echo",
    ]);
    expect(tags.get("0xp")!.map((t) => t.key)).toEqual([
      "incentive",
      "src:leaderboard",
    ]);
    expect(tags.get("0xc")!.map((t) => t.key)).toEqual([
      "incentive",
      "ch:echo",
    ]);
  });
});
