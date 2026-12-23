import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  verify,
} from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "./db";
import {
  allowedEndpoint,
  countPushDevices,
  encryptPayload,
  generateVapidKeys,
  listPushDevices,
  MAX_PAYLOAD_BYTES,
  MAX_SUBSCRIPTIONS,
  pushPayload,
  pushText,
  removePushDeviceById,
  removePushSubscription,
  savePushSubscription,
  sendWebPushToUser,
  vapidJwt,
  webPushConfig,
  type WebPushConfig,
} from "./webPush";

const b = (s: string) => Buffer.from(s, "base64url");
const NOW = 1_800_000_000;
const dbs: DB[] = [];
afterEach(() => dbs.splice(0).forEach((d) => d.close()));
const freshDb = () => {
  const db = openDb(":memory:");
  dbs.push(db);
  return db;
};

/** 一个假浏览器:自己的 P-256 钥匙和 auth,能把收到的请求体解开(RFC 8291 接收方)。 */
function fakeBrowser(endpoint = "https://fcm.googleapis.com/fcm/send/abc") {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const auth = Buffer.from("0123456789abcdef");
  return {
    sub: {
      endpoint,
      keys: {
        p256dh: ua.getPublicKey().toString("base64url"),
        auth: auth.toString("base64url"),
      },
    },
    decrypt(body: Buffer): string {
      const salt = body.subarray(0, 16);
      const idlen = body[20];
      const asPublic = body.subarray(21, 21 + idlen);
      const ct = body.subarray(21 + idlen);
      const shared = ua.computeSecret(asPublic);
      const info = Buffer.concat([
        Buffer.from("WebPush: info\0"),
        ua.getPublicKey(),
        asPublic,
      ]);
      const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
      const cek = Buffer.from(
        hkdfSync(
          "sha256",
          ikm,
          salt,
          Buffer.from("Content-Encoding: aes128gcm\0"),
          16,
        ),
      );
      const nonce = Buffer.from(
        hkdfSync(
          "sha256",
          ikm,
          salt,
          Buffer.from("Content-Encoding: nonce\0"),
          12,
        ),
      );
      const d = createDecipheriv("aes-128-gcm", cek, nonce);
      d.setAuthTag(ct.subarray(ct.length - 16));
      const plain = Buffer.concat([
        d.update(ct.subarray(0, ct.length - 16)),
        d.final(),
      ]);
      expect(plain[plain.length - 1]).toBe(2);
      return plain.subarray(0, plain.length - 1).toString();
    },
  };
}

const keys = generateVapidKeys();
const CFG: WebPushConfig = { ...keys, subject: "https://whalewatch.example" };

describe("加密(RFC 8291)", () => {
  it("附录 A 的例子逐字节对上", () => {
    const out = encryptPayload(
      Buffer.from("When I grow up, I want to be a watermelon"),
      "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      "BTBZMqHH6r4Tts7J_aSIgg",
      {
        salt: b("DGv6ra1nlYgDCS1FRnbzlw"),
        ephemeralPrivateKey: b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
      },
    );
    expect(out.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("随机的盐和临时钥匙:接收方解得开,每次都不一样", () => {
    const br = fakeBrowser();
    const one = encryptPayload(
      Buffer.from("你好 whale"),
      br.sub.keys.p256dh,
      br.sub.keys.auth,
    );
    const two = encryptPayload(
      Buffer.from("你好 whale"),
      br.sub.keys.p256dh,
      br.sub.keys.auth,
    );
    expect(one.equals(two)).toBe(false);
    expect(br.decrypt(one)).toBe("你好 whale");
    expect(br.decrypt(two)).toBe("你好 whale");
  });
});

describe("VAPID", () => {
  it("JWT:ES256 签名用公钥验得过;aud 是推送服务的源,12 小时过期", () => {
    const jwt = vapidJwt(
      "https://fcm.googleapis.com/fcm/send/abc?x=1",
      CFG,
      NOW,
    );
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(b(h).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(b(p).toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: NOW + 12 * 3600,
      sub: "https://whalewatch.example",
    });
    const pub = b(CFG.publicKey);
    const key = createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: pub.subarray(1, 33).toString("base64url"),
        y: pub.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    expect(
      verify(
        "sha256",
        Buffer.from(`${h}.${p}`),
        { key, dsaEncoding: "ieee-p1363" },
        b(s),
      ),
    ).toBe(true);
  });

  it("配置:两把钥匙都有、对得上、sub 是 https 或 mailto 才开", () => {
    expect(webPushConfig({})).toBeNull();
    expect(webPushConfig({ WEB_PUSH_PUBLIC_KEY: keys.publicKey })).toBeNull();
    const other = generateVapidKeys();
    expect(
      webPushConfig({
        WEB_PUSH_PUBLIC_KEY: keys.publicKey,
        WEB_PUSH_PRIVATE_KEY: other.privateKey,
      }),
    ).toBeNull();
    expect(
      webPushConfig({
        WEB_PUSH_PUBLIC_KEY: keys.publicKey,
        WEB_PUSH_PRIVATE_KEY: keys.privateKey,
        WEB_PUSH_SUBJECT: "ops@example.com",
      }),
    ).toBeNull();
    expect(
      webPushConfig({
        WEB_PUSH_PUBLIC_KEY: keys.publicKey,
        WEB_PUSH_PRIVATE_KEY: keys.privateKey,
        PUBLIC_URL: "https://ww.example",
      }),
    ).toEqual({ ...keys, subject: "https://ww.example" });
    // 本地跑(PUBLIC_URL 是 http):用项目源码仓库的地址当联系地址,不因此关掉。
    expect(
      webPushConfig({
        WEB_PUSH_PUBLIC_KEY: keys.publicKey,
        WEB_PUSH_PRIVATE_KEY: keys.privateKey,
        PUBLIC_URL: "http://127.0.0.1:3000",
      })?.subject,
    ).toBe("https://github.com/kydlikebtc/polymarket-whalewatch");
    expect(
      webPushConfig({
        WEB_PUSH_PUBLIC_KEY: keys.publicKey,
        WEB_PUSH_PRIVATE_KEY: keys.privateKey,
        WEB_PUSH_SUBJECT: "mailto:ops@example.com",
      })?.subject,
    ).toBe("mailto:ops@example.com");
  });
});

describe("订阅", () => {
  it("推送地址只认几家推送服务的 https 域名(防止服务器被指去内网)", () => {
    expect(allowedEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(
      true,
    );
    expect(
      allowedEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"),
    ).toBe(true);
    expect(allowedEndpoint("https://web.push.apple.com/QH")).toBe(true);
    expect(
      allowedEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=1"),
    ).toBe(true);
    expect(allowedEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(
      false,
    );
    expect(allowedEndpoint("https://fcm.googleapis.com.evil.example/x")).toBe(
      false,
    );
    expect(allowedEndpoint("https://127.0.0.1/x")).toBe(false);
    expect(allowedEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
    expect(allowedEndpoint("https://u:p@fcm.googleapis.com/x")).toBe(false);
    expect(allowedEndpoint("not a url")).toBe(false);
  });

  it("存、换人、挤掉最早的、删;钥匙格式不对、地址不认得的不收", () => {
    const db = freshDb();
    const br = fakeBrowser();
    savePushSubscription(db, 1, br.sub, {
      nowSec: NOW,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120",
    });
    expect(listPushDevices(db, 1, br.sub.endpoint)).toEqual([
      expect.objectContaining({
        service: "fcm.googleapis.com",
        current: true,
        createdAt: NOW,
        lastOkAt: null,
      }),
    ]);
    // 同一个浏览器换了账户登录:归新账户。
    savePushSubscription(db, 2, br.sub, { nowSec: NOW + 1 });
    expect(listPushDevices(db, 1)).toEqual([]);
    expect(listPushDevices(db, 2)).toHaveLength(1);
    expect(() =>
      savePushSubscription(
        db,
        2,
        { ...br.sub, endpoint: "https://evil.example/x" },
        { nowSec: NOW },
      ),
    ).toThrow(/推送服务/);
    expect(() =>
      savePushSubscription(
        db,
        2,
        {
          ...br.sub,
          endpoint: "https://fcm.googleapis.com/x",
          keys: { ...br.sub.keys, auth: "AAAA" },
        },
        { nowSec: NOW },
      ),
    ).toThrow(/密钥/);
    expect(() =>
      savePushSubscription(
        db,
        2,
        {
          ...br.sub,
          endpoint: "https://fcm.googleapis.com/y",
          keys: {
            ...br.sub.keys,
            p256dh: Buffer.alloc(65, 4).toString("base64url"),
          },
        },
        { nowSec: NOW },
      ),
    ).toThrow(/密钥/);
    for (let i = 0; i < MAX_SUBSCRIPTIONS + 2; i++) {
      savePushSubscription(
        db,
        3,
        fakeBrowser(`https://fcm.googleapis.com/fcm/send/d${i}`).sub,
        { nowSec: NOW + i },
      );
    }
    const devices = listPushDevices(db, 3);
    expect(devices).toHaveLength(MAX_SUBSCRIPTIONS);
    expect(devices.at(-1)!.createdAt).toBe(NOW + 2);
    expect(
      removePushSubscription(db, 3, "https://fcm.googleapis.com/fcm/send/d11"),
    ).toBe(true);
    expect(
      removePushSubscription(db, 1, "https://fcm.googleapis.com/fcm/send/d10"),
    ).toBe(false);
    expect(removePushDeviceById(db, 2, devices[1].id)).toBe(false);
    expect(removePushDeviceById(db, 3, devices[1].id)).toBe(true);
    expect(listPushDevices(db, 3)).toHaveLength(MAX_SUBSCRIPTIONS - 2);
  });
});

describe("发送", () => {
  it("正文按纯文本:去掉加粗记号和单独一行的链接", () => {
    expect(
      pushText(
        "**聪明钱发现**\n0xabc `x`\nhttps://ww.example/wallet/0xabc\n\n\n\n免责声明",
      ),
    ).toBe("聪明钱发现\n0xabc x\n\n免责声明");
    expect(pushText("看 https://ww.example/a 这里")).toBe(
      "看 https://ww.example/a 这里",
    );
  });

  it("载荷:正文太长就截,压在上限里", () => {
    const p = pushPayload({
      title: "T",
      body: "长".repeat(5000),
      url: "/x",
      tag: "k",
    });
    expect(p.length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
    const j = JSON.parse(p.toString());
    expect(j).toMatchObject({ title: "T", url: "/x", tag: "k" });
    expect(j.body.endsWith("…")).toBe(true);
  });

  it("每台设备各发一条:请求头、加密的正文;410 删掉,429 记下 retry-after,成功记送达时刻", async () => {
    const db = freshDb();
    const a = fakeBrowser("https://fcm.googleapis.com/fcm/send/a");
    const gone = fakeBrowser(
      "https://updates.push.services.mozilla.com/wpush/v2/gone",
    );
    const busy = fakeBrowser("https://web.push.apple.com/busy");
    for (const x of [a, gone, busy])
      savePushSubscription(db, 7, x.sub, { nowSec: NOW });
    const seen: {
      url: string;
      headers: Record<string, string>;
      body: Buffer;
    }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen.push({
        url,
        headers: init.headers as Record<string, string>,
        body: Buffer.from(init.body as Uint8Array),
      });
      if (url.endsWith("/gone")) return new Response("", { status: 410 });
      if (url.endsWith("/busy"))
        return new Response("", {
          status: 429,
          headers: { "retry-after": "120" },
        });
      return new Response("", { status: 201 });
    }) as unknown as typeof fetch;
    const r = await sendWebPushToUser(
      db,
      7,
      {
        title: "大额成交",
        body: "某钱包买入 $50K",
        url: "/market/0x1",
        tag: "large:1",
      },
      CFG,
      { nowSec: NOW + 5, fetchFn },
    );
    expect(r).toEqual({
      delivered: 1,
      removed: 1,
      failed: 1,
      lastStatus: 429,
      retryAfterSec: 120,
    });
    expect(seen).toHaveLength(3);
    const h = seen[0].headers;
    expect(h["content-encoding"]).toBe("aes128gcm");
    expect(h.ttl).toBe("86400");
    expect(h.authorization).toMatch(
      new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${CFG.publicKey}$`),
    );
    expect(JSON.parse(a.decrypt(seen[0].body))).toEqual({
      title: "大额成交",
      body: "某钱包买入 $50K",
      url: "/market/0x1",
      tag: "large:1",
    });
    const left = listPushDevices(db, 7);
    expect(left.map((d) => d.service).sort()).toEqual([
      "fcm.googleapis.com",
      "web.push.apple.com",
    ]);
    expect(left.find((d) => d.service === "fcm.googleapis.com")!.lastOkAt).toBe(
      NOW + 5,
    );
  });

  it("网络错误:记一次失败,不删", async () => {
    const db = freshDb();
    savePushSubscription(db, 8, fakeBrowser().sub, { nowSec: NOW });
    const fetchFn = (async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    const r = await sendWebPushToUser(
      db,
      8,
      { title: "x", body: "y", url: null },
      CFG,
      { nowSec: NOW, fetchFn },
    );
    expect(r).toEqual({
      delivered: 0,
      removed: 0,
      failed: 1,
      lastStatus: null,
    });
    expect(
      db.prepare("SELECT fail_count FROM push_subscriptions").get(),
    ).toEqual({ fail_count: 1 });
  });

  it("连着 3 次 403(服务器换过密钥):删掉订阅;中间成功一次就重新数", async () => {
    const db = freshDb();
    savePushSubscription(db, 8, fakeBrowser().sub, { nowSec: NOW });
    const statuses = [403, 403, 201, 403, 403, 403];
    const fetchFn = (async () =>
      new Response(null, {
        status: statuses.shift()!,
      })) as unknown as typeof fetch;
    const send = () =>
      sendWebPushToUser(db, 8, { title: "x", body: "y", url: null }, CFG, {
        nowSec: NOW,
        fetchFn,
      });
    expect((await send()).failed).toBe(1);
    expect((await send()).failed).toBe(1);
    expect((await send()).delivered).toBe(1);
    expect((await send()).failed).toBe(1);
    expect((await send()).failed).toBe(1);
    expect(await send()).toEqual({
      delivered: 0,
      removed: 1,
      failed: 0,
      lastStatus: null,
    });
    expect(countPushDevices(db, 8)).toBe(0);
  });
});
