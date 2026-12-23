import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import { z } from "zod";
import type { DB } from "./db";
import { SOURCE_REPO_URL } from "./siteDefaults";

// 浏览器推送(Web Push,下一轮脑暴 W14,2026-12-11):个人规则不接 Telegram / Discord 也能把通知
// 推到浏览器(手机上加到主屏幕的网页也行)。
//
// 协议自己写,不加依赖:
//   - 载荷加密是 RFC 8291(aes128gcm,RFC 8188 的一条记录):每次一对临时的 P-256 密钥,和浏览器给的
//     p256dh 做 ECDH,用浏览器给的 auth 做 HKDF,随机 16 字节的盐。单测用 RFC 8291 附录 A 的例子逐字节核对。
//   - 服务器身份是 VAPID(RFC 8292):ES256 签的 JWT(aud = 推送服务的源,12 小时过期,sub = 站点地址
//     或 mailto),请求头 `Authorization: vapid t=…, k=…`。
//
// 只在配了 WEB_PUSH_PUBLIC_KEY + WEB_PUSH_PRIVATE_KEY 时开(`npm run web-push-keys` 生成一对)。订阅存在
// push_subscriptions:一个用户最多 MAX_SUBSCRIPTIONS 台设备,推送服务答 404 / 410(订阅失效)就删掉那一行。
// 推送地址只认几家浏览器推送服务的域名(SUBSCRIPTION_HOSTS):用户交上来的地址,服务器要往那里发
// POST,不能让它指向内网。

/** 一个用户最多存几台设备的订阅;再多就挤掉最早的。 */
export const MAX_SUBSCRIPTIONS = 10;
/** 推送载荷的上限(字节,加密前):RFC 8291 一条记录 4,096 字节,扣掉填充和标签,留足余量。 */
export const MAX_PAYLOAD_BYTES = 3000;
/** 推送服务替离线的设备留多久(秒)。通知过了一天就没什么用了。 */
export const PUSH_TTL_SEC = 86_400;
/** 推送服务连着这么多次答 401 / 403(订阅绑的公钥和现在的对不上),删掉这份订阅。 */
export const KEY_MISMATCH_LIMIT = 3;
/** 记录大小(RFC 8188 的 rs)。一条记录装完。 */
const RECORD_SIZE = 4096;
/** 浏览器推送服务的域名:Chrome / Edge(FCM)、Firefox、Safari、旧版 Edge(WNS)。 */
export const SUBSCRIPTION_HOSTS: readonly string[] = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "notify.windows.com",
];

const b64u = (b: Buffer | Uint8Array): string =>
  Buffer.from(b).toString("base64url");
const fromB64u = (s: string): Buffer => Buffer.from(s, "base64url");

// ---------------------------------------------------------------- VAPID

export interface WebPushConfig {
  /** P-256 公钥,未压缩的 65 字节,base64url。浏览器订阅时用它(applicationServerKey)。 */
  publicKey: string;
  /** P-256 私钥 d,32 字节,base64url。 */
  privateKey: string;
  /** JWT 的 sub:站点的 https 地址或 mailto:。 */
  subject: string;
}

/** 读环境变量;没配全、或者两把钥匙对不上是 null(这时整个功能关着)。 */
export function webPushConfig(
  env: Record<string, string | undefined> = process.env,
): WebPushConfig | null {
  const publicKey = env.WEB_PUSH_PUBLIC_KEY?.trim();
  const privateKey = env.WEB_PUSH_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  // 推送服务联系谁:写了 WEB_PUSH_SUBJECT 就得是 https 或 mailto(写错了整个关着,免得悄悄用别的);
  // 没写就用 PUBLIC_URL,它不是 https(本地跑)时用本站的默认地址。
  const contact = /^(https:\/\/|mailto:)/;
  const explicit = env.WEB_PUSH_SUBJECT?.trim();
  if (explicit && !contact.test(explicit)) return null;
  const site = env.PUBLIC_URL?.trim();
  const subject =
    explicit ||
    (site && contact.test(site) ? site : SOURCE_REPO_URL);
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(fromB64u(privateKey));
    if (!ecdh.getPublicKey().equals(fromB64u(publicKey))) return null;
  } catch {
    return null;
  }
  return { publicKey, privateKey, subject };
}

/** 生成一对 VAPID 钥匙(scripts/web-push-keys.ts 用)。 */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: b64u(ecdh.getPublicKey()),
    privateKey: b64u(ecdh.getPrivateKey()),
  };
}

/** VAPID 的 JWT(ES256)。aud 是推送地址的源。 */
export function vapidJwt(
  endpoint: string,
  cfg: WebPushConfig,
  nowSec: number,
): string {
  const pub = fromB64u(cfg.publicKey);
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: cfg.privateKey,
      x: b64u(pub.subarray(1, 33)),
      y: b64u(pub.subarray(33, 65)),
    },
    format: "jwk",
  });
  const header = b64u(
    Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })),
  );
  const payload = b64u(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: nowSec + 12 * 3600,
        sub: cfg.subject,
      }),
    ),
  );
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${header}.${payload}.${b64u(signature)}`;
}

// ---------------------------------------------------------------- 加密(RFC 8291)

export interface EncryptOptions {
  /** 测试用:固定的盐和临时私钥(RFC 8291 附录 A)。 */
  salt?: Buffer;
  ephemeralPrivateKey?: Buffer;
}

/** 按浏览器给的 p256dh、auth 把载荷加密成 aes128gcm 的请求体。 */
export function encryptPayload(
  plaintext: Buffer,
  p256dh: string,
  auth: string,
  opts: EncryptOptions = {},
): Buffer {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  const salt = opts.salt ?? randomBytes(16);
  const ecdh = createECDH("prime256v1");
  if (opts.ephemeralPrivateKey) ecdh.setPrivateKey(opts.ephemeralPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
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
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12),
  );
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  // 一条记录,也是最后一条:明文后面跟分隔符 0x02,不再填充。
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([
    salt,
    rs,
    Buffer.from([asPublic.length]),
    asPublic,
    body,
  ]);
}

// ---------------------------------------------------------------- 订阅

/** 浏览器 PushSubscription.toJSON() 的样子,只收要用的几样。 */
export const PushSubscriptionInput = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({
    p256dh: z
      .string()
      .regex(/^[A-Za-z0-9_-]+={0,2}$/)
      .max(200),
    auth: z
      .string()
      .regex(/^[A-Za-z0-9_-]+={0,2}$/)
      .max(100),
  }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

/** 推送地址是不是认得的推送服务(https,域名在 SUBSCRIPTION_HOSTS 里或者是它的子域名)。 */
export function allowedEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.username ||
    url.password
  ) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return SUBSCRIPTION_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function initializeWebPushSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT,
      created_at INTEGER NOT NULL,
      last_ok_at INTEGER,
      last_status INTEGER,
      fail_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_owner ON push_subscriptions(owner_user_id, id);
  `);
}

/** 存一台设备的订阅。同一个推送地址换了用户,归新用户(浏览器只能一个人用着)。 */
export function savePushSubscription(
  db: DB,
  userId: number,
  input: unknown,
  opts: { nowSec: number; userAgent?: string | null },
): { id: number } {
  const sub = PushSubscriptionInput.parse(input);
  if (!allowedEndpoint(sub.endpoint)) throw new Error("不认得的推送服务地址");
  const p256dh = fromB64u(sub.keys.p256dh);
  const auth = fromB64u(sub.keys.auth);
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) {
    throw new Error("订阅的密钥格式不对");
  }
  // 公钥得是曲线上的点:算一次 ECDH,不在曲线上会抛。
  try {
    const probe = createECDH("prime256v1");
    probe.generateKeys();
    probe.computeSecret(p256dh);
  } catch {
    throw new Error("订阅的密钥格式不对");
  }
  const ua = opts.userAgent ? opts.userAgent.slice(0, 200) : null;
  return db.transaction(() => {
    db.prepare(
      `INSERT INTO push_subscriptions (owner_user_id, endpoint, p256dh, auth, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET owner_user_id = excluded.owner_user_id,
         p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent,
         fail_count = 0`,
    ).run(userId, sub.endpoint, b64u(p256dh), b64u(auth), ua, opts.nowSec);
    // 超出的挤掉最早的。
    db.prepare(
      `DELETE FROM push_subscriptions WHERE owner_user_id = ? AND id NOT IN (
         SELECT id FROM push_subscriptions WHERE owner_user_id = ? ORDER BY id DESC LIMIT ?)`,
    ).run(userId, userId, MAX_SUBSCRIPTIONS);
    const row = db
      .prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?")
      .get(sub.endpoint) as { id: number };
    return { id: row.id };
  })();
}

/** 删掉这个用户的一台设备(按推送地址);删到了回 true。 */
export function removePushSubscription(
  db: DB,
  userId: number,
  endpoint: string,
): boolean {
  return (
    db
      .prepare(
        "DELETE FROM push_subscriptions WHERE owner_user_id = ? AND endpoint = ?",
      )
      .run(userId, endpoint).changes > 0
  );
}

/** 按编号删掉这个用户的一台设备(设备列表里点「移除」)。 */
export function removePushDeviceById(
  db: DB,
  userId: number,
  id: number,
): boolean {
  return (
    db
      .prepare(
        "DELETE FROM push_subscriptions WHERE owner_user_id = ? AND id = ?",
      )
      .run(userId, id).changes > 0
  );
}

export interface PushDevice {
  id: number;
  /** 推送服务的域名(不给完整地址:那是这台设备的凭据)。 */
  service: string;
  userAgent: string | null;
  createdAt: number;
  lastOkAt: number | null;
  /** 这一台是不是发请求的这个浏览器(按推送地址比)。 */
  current: boolean;
}

export function listPushDevices(
  db: DB,
  userId: number,
  currentEndpoint?: string | null,
): PushDevice[] {
  const rows = db
    .prepare(
      `SELECT id, endpoint, user_agent, created_at, last_ok_at FROM push_subscriptions
        WHERE owner_user_id = ? ORDER BY id DESC`,
    )
    .all(userId) as {
    id: number;
    endpoint: string;
    user_agent: string | null;
    created_at: number;
    last_ok_at: number | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    service: new URL(r.endpoint).hostname,
    userAgent: r.user_agent,
    createdAt: r.created_at,
    lastOkAt: r.last_ok_at,
    current: currentEndpoint != null && r.endpoint === currentEndpoint,
  }));
}

export function countPushDevices(db: DB, userId: number): number {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM push_subscriptions WHERE owner_user_id = ?",
      )
      .get(userId) as { n: number }
  ).n;
}

// ---------------------------------------------------------------- 发送

/** 通知的样子(服务工作线程 app/sw.js 照着弹)。 */
export interface PushMessage {
  title: string;
  body: string;
  /** 点开去哪(站内路径或完整地址)。 */
  url: string | null;
  /** 同一个 tag 的新通知替换旧的。 */
  tag?: string;
}

/**
 * 通知正文按纯文本弹:去掉 Markdown 的加粗 / 代码 / 删除线记号,去掉单独一行的链接(点通知就去那一页),
 * 连着的空行并成一行。
 */
export function pushText(content: string): string {
  return content
    .replace(/\*\*|__|~~|`/g, "")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => !/^<?https?:\/\/\S+>?$/.test(l.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 把载荷压进上限:正文从后面截。 */
export function pushPayload(m: PushMessage): Buffer {
  const cut = (s: string, n: number) =>
    s.length > n ? `${s.slice(0, n - 1)}…` : s;
  let body = cut(m.body, 600);
  for (;;) {
    const buf = Buffer.from(
      JSON.stringify({
        title: cut(m.title, 120),
        body,
        url: m.url,
        tag: m.tag ?? null,
      }),
    );
    if (buf.length <= MAX_PAYLOAD_BYTES || body.length <= 20) return buf;
    body = cut(body, Math.floor(body.length * 0.7));
  }
}

export interface SendResult {
  status: number;
  /** 订阅失效(404 / 410):删掉。 */
  gone: boolean;
  /** 推送服务让等多久再试(秒)。 */
  retryAfterSec?: number;
}

/** 给一台设备发一条。网络错误抛出去(结果不明)。 */
export async function sendWebPush(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: Buffer,
  cfg: WebPushConfig,
  opts: { nowSec: number; fetchFn?: typeof fetch; urgency?: "normal" | "high" },
): Promise<SendResult> {
  if (!allowedEndpoint(sub.endpoint)) return { status: 0, gone: true };
  const body = encryptPayload(payload, sub.p256dh, sub.auth);
  const r = await (opts.fetchFn ?? fetch)(sub.endpoint, {
    method: "POST",
    headers: {
      authorization: `vapid t=${vapidJwt(sub.endpoint, cfg, opts.nowSec)}, k=${cfg.publicKey}`,
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(PUSH_TTL_SEC),
      urgency: opts.urgency ?? "normal",
    },
    body: new Uint8Array(body),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  const ra = Number(r.headers.get("retry-after"));
  return {
    status: r.status,
    gone: r.status === 404 || r.status === 410,
    ...(Number.isFinite(ra) && ra > 0 ? { retryAfterSec: ra } : {}),
  };
}

export interface UserSendResult {
  /** 推送服务收下了几台(2xx)。 */
  delivered: number;
  /** 失效删掉了几台。 */
  removed: number;
  /** 别的失败几台,和其中最后一个状态码。 */
  failed: number;
  lastStatus: number | null;
  retryAfterSec?: number;
}

/** 给一个用户的每台设备各发一条;失效的删掉,成败记在行上。 */
export async function sendWebPushToUser(
  db: DB,
  userId: number,
  message: PushMessage,
  cfg: WebPushConfig,
  opts: { nowSec: number; fetchFn?: typeof fetch },
): Promise<UserSendResult> {
  const subs = db
    .prepare(
      "SELECT id, endpoint, p256dh, auth, fail_count FROM push_subscriptions WHERE owner_user_id = ? ORDER BY id",
    )
    .all(userId) as {
    id: number;
    endpoint: string;
    p256dh: string;
    auth: string;
    fail_count: number;
  }[];
  const payload = pushPayload(message);
  const out: UserSendResult = {
    delivered: 0,
    removed: 0,
    failed: 0,
    lastStatus: null,
  };
  for (const s of subs) {
    let res: SendResult;
    try {
      res = await sendWebPush(s, payload, cfg, opts);
    } catch {
      out.failed++;
      out.lastStatus = null;
      db.prepare(
        "UPDATE push_subscriptions SET fail_count = fail_count + 1, last_status = NULL WHERE id = ?",
      ).run(s.id);
      continue;
    }
    if (res.status >= 200 && res.status < 300) {
      out.delivered++;
      db.prepare(
        "UPDATE push_subscriptions SET last_ok_at = ?, last_status = ?, fail_count = 0 WHERE id = ?",
      ).run(opts.nowSec, res.status, s.id);
    } else if (res.gone) {
      out.removed++;
      db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(s.id);
    } else if (
      (res.status === 401 || res.status === 403) &&
      s.fail_count + 1 >= KEY_MISMATCH_LIMIT
    ) {
      // 推送服务连着几次说身份不对:多半是服务器换了密钥,这份订阅绑的是旧公钥,再推也推不过去。
      out.removed++;
      db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(s.id);
    } else {
      out.failed++;
      out.lastStatus = res.status;
      if (res.retryAfterSec) out.retryAfterSec = res.retryAfterSec;
      db.prepare(
        "UPDATE push_subscriptions SET fail_count = fail_count + 1, last_status = ? WHERE id = ?",
      ).run(res.status, s.id);
    }
  }
  return out;
}
