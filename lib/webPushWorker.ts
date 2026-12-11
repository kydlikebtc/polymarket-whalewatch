// 浏览器推送的服务工作线程的源码(下一轮脑暴 W14,lib/webPush.ts);/sw.js 那条路由原样给出来。
//
//   - push:载荷是 lib/webPush.ts 的 pushPayload({title, body, url, tag}),弹一条通知;同 tag 的新通知替换旧的。
//   - notificationclick:打开 url(站内路径按本站的源补全;别的协议一律回首页),已经开着这一页就切过去。
//   - pushsubscriptionchange:浏览器换了订阅,重新订阅(要服务器公钥)再交给 /api/me/push。

export const SW_SOURCE = `/* WhaleWatch service worker: browser push only, no caching. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch (e) {
    d = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof d.title === "string" && d.title ? d.title : "WhaleWatch";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof d.body === "string" ? d.body : "",
      tag: typeof d.tag === "string" && d.tag ? d.tag : undefined,
      data: { url: typeof d.url === "string" && d.url ? d.url : "/me?tab=inbox" },
      icon: "/api/pwa-icon?size=192",
      badge: "/api/pwa-icon?size=96",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url;
  try {
    url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  } catch (e) {
    url = new URL("/", self.location.origin);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") url = new URL("/", self.location.origin);
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (w.url === url.href && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(url.href);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const r = await fetch("/api/me/push", { credentials: "same-origin" });
      if (!r.ok) return;
      const j = await r.json();
      if (!j.publicKey) return;
      const sub =
        event.newSubscription ||
        (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: j.publicKey }));
      await fetch("/api/me/push", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "subscribe",
          subscription: sub.toJSON(),
          replaces: event.oldSubscription ? event.oldSubscription.endpoint : null,
        }),
      });
    })(),
  );
});
`;
