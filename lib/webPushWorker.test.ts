import { describe, expect, it, vi } from "vitest";
import { SW_SOURCE } from "./webPushWorker";
import { GET as swRoute } from "../app/sw.js/route";
import manifest from "../app/manifest";

// 服务工作线程(下一轮脑暴 W14):在一个假的 self 里跑 /sw.js 的源码,看三个事件各做了什么。

type Listener = (event: Record<string, unknown>) => void;

function boot(
  opts: {
    windows?: { url: string; focus: () => unknown }[];
    fetchFn?: typeof fetch;
  } = {},
) {
  const listeners = new Map<string, Listener>();
  const waits: Promise<unknown>[] = [];
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const subscribed: unknown[] = [];
  const self = {
    location: { origin: "https://ww.example" },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    skipWaiting: vi.fn(),
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => opts.windows ?? []),
      openWindow: vi.fn(async (u: string) => void opened.push(u)),
    },
    registration: {
      showNotification: vi.fn(
        async (title: string, options: Record<string, unknown>) =>
          void shown.push({ title, options }),
      ),
      pushManager: {
        subscribe: vi.fn(async (o: unknown) => {
          subscribed.push(o);
          return {
            toJSON: () => ({
              endpoint: "https://fcm.googleapis.com/fcm/send/new",
            }),
          };
        }),
      },
    },
  };
  new Function("self", "fetch", SW_SOURCE)(self, opts.fetchFn ?? vi.fn());
  const fire = async (type: string, event: Record<string, unknown>) => {
    listeners.get(type)!({
      ...event,
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits.splice(0));
  };
  return { self, fire, shown, opened, subscribed, listeners };
}

const data = (v: unknown) => ({ json: () => v, text: () => String(v) });

describe("/sw.js", () => {
  it("路由给出源码,作用域整站,不缓存", async () => {
    const r = swRoute();
    expect(r.headers.get("content-type")).toContain("javascript");
    expect(r.headers.get("service-worker-allowed")).toBe("/");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(await r.text()).toBe(SW_SOURCE);
  });

  it("push:按载荷弹通知;载荷坏了也弹,标题兜底", async () => {
    const w = boot();
    expect([...w.listeners.keys()].sort()).toEqual([
      "activate",
      "install",
      "notificationclick",
      "push",
      "pushsubscriptionchange",
    ]);
    await w.fire("push", {
      data: data({
        title: "Market A",
        body: "Whale bought",
        url: "https://ww.example/market/0xabc",
        tag: "large:1",
      }),
    });
    expect(w.shown[0]).toEqual({
      title: "Market A",
      options: {
        body: "Whale bought",
        tag: "large:1",
        data: { url: "https://ww.example/market/0xabc" },
        icon: "/api/pwa-icon?size=192",
        badge: "/api/pwa-icon?size=96",
      },
    });
    await w.fire("push", {
      data: {
        json: () => {
          throw new Error("bad");
        },
        text: () => "plain",
      },
    });
    expect(w.shown[1].title).toBe("WhaleWatch");
    expect(w.shown[1].options).toMatchObject({
      body: "plain",
      data: { url: "/me?tab=inbox" },
    });
  });

  it("点通知:开着同一页就切过去,不然新开;别的协议回首页", async () => {
    const focus = vi.fn();
    const w = boot({
      windows: [{ url: "https://ww.example/market/0xabc", focus }],
    });
    const click = (url: unknown) =>
      w.fire("notificationclick", {
        notification: { close: vi.fn(), data: { url } },
      });
    await click("https://ww.example/market/0xabc");
    expect(focus).toHaveBeenCalledTimes(1);
    await click("/me?tab=inbox");
    await click("javascript:alert(1)");
    expect(w.opened).toEqual([
      "https://ww.example/me?tab=inbox",
      "https://ww.example/",
    ]);
  });

  it("订阅换了:取服务器公钥重订,连同旧地址交给 /api/me/push", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return Response.json({ enabled: true, publicKey: "BPUB", devices: [] });
    }) as unknown as typeof fetch;
    const w = boot({ fetchFn });
    await w.fire("pushsubscriptionchange", {
      oldSubscription: { endpoint: "https://fcm.googleapis.com/fcm/send/old" },
    });
    expect(w.subscribed).toEqual([
      { userVisibleOnly: true, applicationServerKey: "BPUB" },
    ]);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      action: "subscribe",
      subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/new" },
      replaces: "https://fcm.googleapis.com/fcm/send/old",
    });
  });
});

describe("网页应用清单", () => {
  it("整站作用域、独立窗口、图标有 192 和 512(含 maskable)", () => {
    const m = manifest();
    expect(m).toMatchObject({
      start_url: "/",
      scope: "/",
      display: "standalone",
    });
    expect(m.icons?.map((i) => `${i.sizes} ${i.purpose}`)).toEqual([
      "192x192 any",
      "512x512 any",
      "512x512 maskable",
    ]);
  });
});
