import { describe, expect, it, vi } from "vitest";
import {
  allowPrivateWebhooks,
  guardedWebhookFetch,
  isPrivateAddress,
  webhookUrlProblem,
} from "./webhookTarget";

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "127.8.9.10",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "2001:db8::1",
  ])("refuses %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1",
    "192.169.0.1",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("allows %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });

  it("is false for anything that isn't an IP literal", () => {
    expect(isPrivateAddress("example.com")).toBe(false);
  });
});

describe("webhookUrlProblem", () => {
  const env = {};

  it("accepts a public https URL", () => {
    expect(
      webhookUrlProblem("https://hooks.example.com/ww", { env }),
    ).toBeNull();
    expect(webhookUrlProblem("https://8.8.8.8/ww", { env })).toBeNull();
  });

  it("wants https unless the caller allows http", () => {
    expect(webhookUrlProblem("http://hooks.example.com/", { env })).toMatch(
      /https/,
    );
    expect(
      webhookUrlProblem("http://hooks.example.com/", { allowHttp: true, env }),
    ).toBeNull();
    expect(
      webhookUrlProblem("ftp://hooks.example.com/", { allowHttp: true, env }),
    ).toMatch(/http/);
    expect(webhookUrlProblem("not a url", { env })).toMatch(/valid/);
  });

  it.each([
    "https://localhost/hook",
    "https://LOCALHOST./hook",
    "https://api.localhost/hook",
    "https://printer.local/hook",
    "https://metadata.google.internal/computeMetadata/v1/",
    "https://router.lan/hook",
    "https://nas.home.arpa/hook",
    "https://127.0.0.1/hook",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/hook",
    "https://[::ffff:127.0.0.1]/hook",
    "https://2130706433/hook",
    "https://0x7f.1/hook",
    "https://10.0.0.5:8443/hook",
  ])("refuses %s", (url) => {
    expect(webhookUrlProblem(url, { env })).not.toBeNull();
  });

  it("refuses a user name or password in the URL", () => {
    expect(
      webhookUrlProblem("https://a:b@hooks.example.com/", { env }),
    ).toMatch(/password/);
  });

  it("lets WEBHOOK_ALLOW_PRIVATE through private targets, but not bad schemes", () => {
    const open = { WEBHOOK_ALLOW_PRIVATE: "1" };
    expect(allowPrivateWebhooks(open)).toBe(true);
    expect(allowPrivateWebhooks({ WEBHOOK_ALLOW_PRIVATE: "0" })).toBe(false);
    expect(
      webhookUrlProblem("https://127.0.0.1/hook", { env: open }),
    ).toBeNull();
    expect(webhookUrlProblem("http://127.0.0.1/hook", { env: open })).toMatch(
      /https/,
    );
  });
});

describe("guardedWebhookFetch", () => {
  const ok = () => vi.fn(async () => new Response("ok", { status: 200 }));
  const env = {};

  it("POSTs to a host that resolves publicly, with redirects off", async () => {
    const fetchFn = ok();
    const lookup = vi.fn(async () => [{ address: "93.184.215.14" }]);
    const res = await guardedWebhookFetch(
      "https://hooks.example.com/ww",
      { method: "POST", body: "{}" },
      { fetchFn: fetchFn as unknown as typeof fetch, lookup, env },
    );
    expect(res.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith("hooks.example.com");
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.redirect).toBe("manual");
    expect(init.method).toBe("POST");
  });

  it("refuses a name that resolves to any private address", async () => {
    const fetchFn = ok();
    const lookup = async () => [
      { address: "93.184.215.14" },
      { address: "10.0.0.7" },
    ];
    await expect(
      guardedWebhookFetch(
        "https://rebind.example.com/",
        {},
        {
          fetchFn: fetchFn as unknown as typeof fetch,
          lookup,
          env,
        },
      ),
    ).rejects.toMatchObject({
      name: "WebhookTargetRefused",
      message: /10\.0\.0\.7/,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("refuses a name that doesn't resolve, and a literal private address without a lookup", async () => {
    const fetchFn = ok();
    const lookup = vi.fn(async () => []);
    await expect(
      guardedWebhookFetch(
        "https://nowhere.example.com/",
        {},
        {
          fetchFn: fetchFn as unknown as typeof fetch,
          lookup,
          env,
        },
      ),
    ).rejects.toMatchObject({ name: "WebhookTargetRefused" });
    lookup.mockClear();
    await expect(
      guardedWebhookFetch(
        "https://169.254.169.254/",
        {},
        {
          fetchFn: fetchFn as unknown as typeof fetch,
          lookup,
          env,
        },
      ),
    ).rejects.toMatchObject({ name: "WebhookTargetRefused" });
    expect(lookup).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("skips the checks with WEBHOOK_ALLOW_PRIVATE=1 but still never follows redirects", async () => {
    const fetchFn = ok();
    const lookup = vi.fn(async () => [{ address: "10.0.0.7" }]);
    await guardedWebhookFetch(
      "https://10.0.0.7/hook",
      {},
      {
        fetchFn: fetchFn as unknown as typeof fetch,
        lookup,
        env: { WEBHOOK_ALLOW_PRIVATE: "1" },
      },
    );
    expect(lookup).not.toHaveBeenCalled();
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.redirect).toBe("manual");
  });
});
