import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { issueApiKey, revokeApiKey } from "./apiKeys";
import { openDb, type DB } from "./db";
import {
  deletePartner,
  getPartner,
  listPartners,
  partnerForKey,
  partnerLinks,
  savePartner,
} from "./partners";
import {
  getReferralParams,
  marketUrl,
  marketUrlWith,
  setReferralParams,
} from "./polymarketLinks";
import { ensureDevUser } from "./users";

// 合作方(T25):参数校验和推荐链接同一套;一把 key 一个;两个合作方互不串;不碰本站的链接。

let db: DB;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => {
  db.close();
  setReferralParams(null);
});

let n = 0;
const key = () =>
  issueApiKey(db, {
    label: `k${++n}`,
    tier: "realtime",
    ownerUserId: ensureDevUser(db, `owner-${n}`, 1000).id,
  }).id;

describe("savePartner", () => {
  it("新建:只取分享链接里合规的参数,丢掉的列出来;读回来一样", () => {
    const k = key();
    const r = savePartner(
      db,
      {
        keyId: k,
        name: "  Bot A ",
        link: "https://polymarket.com/event/x?via=bot-a&bad%20name=1",
        note: "builder code",
      },
      500,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dropped).toEqual(["bad name"]);
    expect(r.partner).toMatchObject({
      keyId: k,
      name: "Bot A",
      params: [["via", "bot-a"]],
      note: "builder code",
      createdAt: 500,
    });
    expect(partnerForKey(db, k)?.id).toBe(r.partner.id);
    expect(listPartners(db)).toHaveLength(1);
  });

  it("不合规的链接、名字为空、key 不在或已吊销、一把 key 挂两个都不行", () => {
    const k = key();
    const bad = savePartner(db, {
      keyId: k,
      name: "A",
      link: "https://evil.example/?via=x",
    });
    expect(bad).toMatchObject({ ok: false, status: 400 });
    expect(savePartner(db, { keyId: k, name: " ", link: null })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      savePartner(db, { keyId: 9999, name: "A", link: null }),
    ).toMatchObject({ ok: false, status: 404 });
    const gone = key();
    revokeApiKey(db, gone);
    expect(
      savePartner(db, { keyId: gone, name: "A", link: null }),
    ).toMatchObject({ ok: false, status: 404 });
    const first = savePartner(db, { keyId: k, name: "A", link: null });
    expect(first.ok).toBe(true);
    expect(savePartner(db, { keyId: k, name: "B", link: null })).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it("改:换参数、换名字;不填链接 = 不带参数;删掉以后这把 key 没有合作方", () => {
    const k = key();
    const r = savePartner(db, {
      keyId: k,
      name: "A",
      link: "https://polymarket.com/?via=a",
    });
    if (!r.ok) throw new Error(r.error);
    const r2 = savePartner(db, {
      id: r.partner.id,
      keyId: k,
      name: "A2",
      link: "",
    });
    expect(r2.ok && r2.partner).toMatchObject({ name: "A2", params: [] });
    expect(getPartner(db, r.partner.id)?.source).toBeNull();
    expect(deletePartner(db, r.partner.id)).toBe(true);
    expect(partnerForKey(db, k)).toBeNull();
    expect(deletePartner(db, r.partner.id)).toBe(false);
  });

  it("库里的参数坏了:当不带参数,不抛错", () => {
    const k = key();
    db.prepare(
      "INSERT INTO partners (key_id, name, link_params, created_at, updated_at) VALUES (?, 'X', '{oops', 1, 1)",
    ).run(k);
    expect(partnerForKey(db, k)?.params).toEqual([]);
  });
});

describe("partnerLinks", () => {
  it("两个合作方各用各的参数,互不串;也不碰本站的推荐参数", () => {
    setReferralParams({ prediction: [["site", "ww"]] });
    const a = { params: [["via", "a"]] as const };
    const b = {
      params: [
        ["ref", "b"],
        ["x", "1"],
      ] as const,
    };
    expect(partnerLinks("fed", a).trade).toBe(
      "https://polymarket.com/event/fed?via=a",
    );
    expect(partnerLinks("fed", b).trade).toBe(
      "https://polymarket.com/event/fed?ref=b&x=1",
    );
    expect(partnerLinks(null, a).trade).toBeNull();
    // 本站的链接照旧是本站的参数。
    expect(marketUrl("fed")).toBe("https://polymarket.com/event/fed?site=ww");
    expect(getReferralParams().prediction).toEqual([["site", "ww"]]);
  });

  it("marketUrlWith 再清洗一遍:坏参数不进链接", () => {
    expect(
      marketUrlWith("e", [
        ["ok", "1"],
        ["bad key", "2"],
        ["x", "<script>"],
      ]),
    ).toBe("https://polymarket.com/event/e?ok=1");
    expect(marketUrlWith("a b", [])).toBe("https://polymarket.com/event/a%20b");
  });
});
