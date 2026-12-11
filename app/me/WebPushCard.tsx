"use client";

import { useCallback, useEffect, useState } from "react";
import { useLang } from "../i18n";

// 「账号连接」里的浏览器推送(下一轮脑暴 W14,lib/webPush.ts):在这台浏览器上开 / 关推送,发一条测试,
// 看这个账户开过推送的设备。开好以后,个人规则勾「浏览器推送」才推得过来。

type Device = {
  id: number;
  service: string;
  userAgent: string | null;
  createdAt: number;
  lastOkAt: number | null;
  current: boolean;
};
type PushState = {
  enabled: boolean;
  publicKey: string | null;
  devices: Device[];
};
type Support = "checking" | "ok" | "unsupported" | "ios-home";

async function call(
  body?: unknown,
): Promise<
  PushState & { test?: { delivered: number; removed: number; failed: number } }
> {
  const r = await fetch(
    "/api/me/push",
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const v = await r.json();
  if (!r.ok)
    throw new Error(typeof v.error === "string" ? v.error : "unavailable");
  return v;
}

/** 服务器公钥(base64url)→ 浏览器订阅要的字节。 */
function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64u.length % 4)) % 4);
  const raw = atob((b64u + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
}

/** 看一眼这是哪种设备(设备列表里写给人看的,不用精确)。 */
function deviceName(ua: string | null): string {
  if (!ua) return "—";
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  const br = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "";
  return [br, os].filter(Boolean).join(" · ") || ua.slice(0, 40);
}

export default function WebPushCard() {
  const { lang } = useLang();
  const text = (zh: string, en: string) => (lang === "zh" ? zh : en);
  const [support, setSupport] = useState<Support>("checking");
  const [state, setState] = useState<PushState | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    const ok =
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as { standalone?: boolean }).standalone === true;
    if (!ok) {
      setSupport(ios && !standalone ? "ios-home" : "unsupported");
      setState(await call());
      return;
    }
    setSupport("ok");
    setPermission(Notification.permission);
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    setEndpoint(sub?.endpoint ?? null);
    setState(
      sub
        ? await call({ action: "status", endpoint: sub.endpoint })
        : await call(),
    );
  }, []);

  useEffect(() => {
    void refresh().catch((e) =>
      setError(e instanceof Error ? e.message : "unavailable"),
    );
  }, [refresh]);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "unavailable");
    } finally {
      setBusy(false);
    }
  }

  const enable = () =>
    act(async () => {
      if (!state?.publicKey)
        throw new Error(
          text("浏览器推送还没开通", "Browser push is not set up yet"),
        );
      const p = await Notification.requestPermission();
      setPermission(p);
      if (p !== "granted") {
        throw new Error(
          text(
            "浏览器没有允许通知。去浏览器的网站设置里把通知打开，再点一次。",
            "The browser did not allow notifications. Turn them on in the site settings and try again.",
          ),
        );
      }
      const reg = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
      });
      await navigator.serviceWorker.ready;
      const key = keyBytes(state.publicKey);
      let old = await reg.pushManager.getSubscription();
      // 服务器换过密钥:旧订阅绑的是旧公钥,推不过来,退掉重订。
      if (old && !sameKey(old.options.applicationServerKey, key)) {
        await old.unsubscribe();
        old = null;
      }
      const sub = old ?? (await register(reg, key));
      setEndpoint(sub.endpoint);
      setState(await call({ action: "subscribe", subscription: sub.toJSON() }));
      setNotice(
        text(
          "这台浏览器已开启推送。去「监控规则」里给规则勾上「浏览器推送」。",
          "Push is on for this browser. Tick “Browser push” on a rule under Monitoring.",
        ),
      );
    });

  /** 向浏览器的推送服务登记;失败或 30 秒没回音都给一句能照着做的话(浏览器原本的报错是英文技术语)。 */
  async function register(
    reg: ServiceWorkerRegistration,
    key: Uint8Array<ArrayBuffer>,
  ): Promise<PushSubscription> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), 30_000);
        }),
      ]);
    } catch {
      throw new Error(
        text(
          "浏览器没能向它的推送服务登记。无痕 / 隐私窗口不支持推送；换普通窗口，或者看看网络能不能连上浏览器的推送服务，再试一次。",
          "The browser could not register with its push service. Private windows do not support push; use a normal window, or check that the network can reach the browser's push service, then try again.",
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  const disable = () =>
    act(async () => {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      const ep = sub?.endpoint ?? endpoint;
      if (sub) await sub.unsubscribe();
      setEndpoint(null);
      setState(
        ep ? await call({ action: "unsubscribe", endpoint: ep }) : await call(),
      );
      setNotice(
        text("这台浏览器不再收推送。", "This browser no longer receives push."),
      );
    });

  const test = () =>
    act(async () => {
      const r = await call({ action: "test" });
      setState(r);
      setNotice(
        r.test && r.test.delivered > 0
          ? text(
              `测试推送已交给 ${r.test.delivered} 台设备，几秒内会弹出来。`,
              `Test sent to ${r.test.delivered} device(s); it should appear within seconds.`,
            )
          : text(
              "没有设备收下测试推送：试试在这台浏览器上关掉再开一次。",
              "No device accepted the test. Try turning push off and on again in this browser.",
            ),
      );
    });

  const remove = (id: number) =>
    act(async () => {
      setState(await call({ action: "remove", id }));
    });

  const here = state?.devices.find((d) => d.current) ?? null;
  const on = support === "ok" && permission === "granted" && here != null;
  const date = (sec: number) =>
    new Date(sec * 1000).toLocaleString(lang === "zh" ? "zh-CN" : "en-US");

  return (
    <article className="connection-card" aria-labelledby="push-connection">
      <header>
        <span
          className="connection-icon connection-icon--push"
          aria-hidden="true"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
        </span>
        <h3 id="push-connection">{text("浏览器推送", "Browser push")}</h3>
        <span
          className={`connection-badge${on ? " connection-badge--linked" : ""}`}
        >
          {on ? text("这台已开启", "On here") : text("这台未开启", "Off here")}
        </span>
      </header>
      {error && (
        <p
          className="connection-copy"
          role="alert"
          style={{ color: "var(--ww-warn)" }}
        >
          {error}
        </p>
      )}
      {notice && (
        <p className="connection-copy" role="status">
          {notice}
        </p>
      )}
      {!state && !error && (
        <p className="connection-copy">{text("读取中…", "Loading…")}</p>
      )}
      {state && !state.enabled && (
        <p className="connection-copy">
          {text(
            "管理员还没开通浏览器推送（服务器没配推送密钥）。开通以后这里可以一键开启。",
            "Browser push is not set up on this server yet (no push keys). Once it is, you can turn it on here.",
          )}
        </p>
      )}
      {state && state.enabled && (
        <>
          <p className="connection-copy">
            {text(
              "不用 Telegram 或 Discord，也能把个人规则的通知推到这台浏览器；手机上把网站加到主屏幕也能收。关掉浏览器也收得到，但要系统允许这个浏览器发通知。",
              "Get your rule notifications in this browser without Telegram or Discord; on a phone, add the site to the home screen. They arrive with the browser closed, as long as the system lets the browser show notifications.",
            )}
          </p>
          {support === "ios-home" && (
            <div className="connection-note">
              {text(
                "iPhone / iPad 上要先在 Safari 里点「分享 → 添加到主屏幕」，从主屏幕的图标打开本站，再到这里开启（iOS 16.4 以上）。",
                "On iPhone or iPad, first tap Share → Add to Home Screen in Safari, open the site from the home-screen icon, then turn push on here (iOS 16.4 or later).",
              )}
            </div>
          )}
          {support === "unsupported" && (
            <div className="connection-note">
              {text(
                "这个浏览器不支持网页推送。换 Chrome、Edge、Firefox 或 Safari 的新版本试试。",
                "This browser does not support web push. Try a recent Chrome, Edge, Firefox or Safari.",
              )}
            </div>
          )}
          {support === "ok" && permission === "denied" && (
            <div className="connection-note">
              {text(
                "这个浏览器已经拒绝了本站的通知。到浏览器的网站设置里把通知改成允许，刷新后再开启。",
                "This browser has blocked notifications for this site. Allow them in the site settings, reload, and turn push on.",
              )}
            </div>
          )}
          {support === "ok" && (
            <div className="connection-actions">
              {on ? (
                <>
                  <button
                    className="ds-btn ds-btn--sm"
                    disabled={busy}
                    onClick={() => void test()}
                  >
                    {text("发一条测试", "Send a test")}
                  </button>
                  <button
                    className="ds-btn ds-btn--sm"
                    disabled={busy}
                    onClick={() => void disable()}
                  >
                    {text("在这台浏览器上关闭", "Turn off in this browser")}
                  </button>
                </>
              ) : (
                <button
                  className="ds-btn ds-btn--primary"
                  disabled={busy || permission === "denied"}
                  onClick={() => void enable()}
                >
                  {busy
                    ? text("处理中…", "Working…")
                    : text("在这台浏览器上开启", "Turn on in this browser")}
                </button>
              )}
            </div>
          )}
          {state.devices.length > 0 && (
            <div className="connection-note">
              <strong>
                {text(
                  `这个账户开了推送的设备（${state.devices.length}）`,
                  `Devices with push on (${state.devices.length})`,
                )}
              </strong>
              <ul className="push-devices">
                {state.devices.map((d) => (
                  <li key={d.id}>
                    <span>
                      {deviceName(d.userAgent)}
                      {d.current ? text("（这台）", " (this one)") : ""}
                    </span>
                    <span className="push-devices__meta">
                      {d.lastOkAt
                        ? text("上次送达 ", "Last delivered ") +
                          date(d.lastOkAt)
                        : text("开启于 ", "Added ") + date(d.createdAt)}
                    </span>
                    {!d.current && (
                      <button
                        className="connection-disconnect"
                        style={{ margin: 0 }}
                        disabled={busy}
                        onClick={() => void remove(d.id)}
                      >
                        {text("移除", "Remove")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p
            className="connection-copy"
            style={{ marginTop: 16, marginBottom: 0 }}
          >
            {text(
              "规则推到哪里在「监控规则」里选；外部推送（含浏览器推送）要会员。",
              "Choose where each rule goes under Monitoring; external pushes, browser push included, need a membership.",
            )}
          </p>
        </>
      )}
    </article>
  );
}
