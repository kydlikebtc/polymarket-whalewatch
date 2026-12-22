import { describe, it, expect, vi, afterEach } from "vitest";
import {
  fetchWithRetry,
  RETRY_AFTER_CAP_MS,
  retryAfterMs,
} from "./fetchWithRetry";

const ok = { ok: true, status: 200 };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchWithRetry", () => {
  it("returns an ok response immediately (single request)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok);
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("https://x/api");
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a transient 502 then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce(ok);
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await fetchWithRetry("https://x/api", {
      baseDelayMs: 1,
      label: "t",
    });
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("[t] transient 502"),
    );
  });

  it("returns a non-transient status immediately without retrying", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    vi.stubGlobal("fetch", fetchMock);
    const res = await fetchWithRetry("https://x/api", { baseDelayMs: 1 });
    expect(res.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the LAST transient response after exhausting attempts (caller keeps its !res.ok handling)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await fetchWithRetry("https://x/api", {
      attempts: 3,
      baseDelayMs: 1,
    });
    expect(res.status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    warnSpy.mockRestore();
  });

  it("retries thrown network errors and rethrows after exhaustion", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("boom"));
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      fetchWithRetry("https://x/api", { attempts: 2, baseDelayMs: 1 }),
    ).rejects.toThrow("boom");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it("waits out a 429's Retry-After (v2's busy signal) before retrying", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ "Retry-After": "3" }),
        })
        .mockResolvedValueOnce(ok);
      vi.stubGlobal("fetch", fetchMock);
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const p = fetchWithRetry("https://x/api", { baseDelayMs: 1, label: "t" });
      await vi.advanceTimersByTimeAsync(2_999);
      expect(fetchMock).toHaveBeenCalledTimes(1); // still waiting
      await vi.advanceTimersByTimeAsync(1);
      expect((await p).ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          "[t] transient 429, retry 1/4 (Retry-After 3s)",
        ),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps a long Retry-After and never waits less than its own backoff", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          headers: new Headers({ "Retry-After": "120" }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ "Retry-After": "0" }),
        })
        .mockResolvedValueOnce(ok);
      vi.stubGlobal("fetch", fetchMock);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const p = fetchWithRetry("https://x/api", { baseDelayMs: 300 });
      // 120s is capped at RETRY_AFTER_CAP_MS.
      await vi.advanceTimersByTimeAsync(RETRY_AFTER_CAP_MS - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      // "0" does not undercut attempt 2's own 600ms backoff.
      await vi.advanceTimersByTimeAsync(599);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect((await p).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retryAfterMs reads delta-seconds and HTTP dates, and ignores junk or a missing header", () => {
    const res = (v: string | null) => ({
      headers: new Headers(v == null ? {} : { "Retry-After": v }),
    });
    const now = Date.parse("2026-11-03T08:00:00Z");
    expect(retryAfterMs(res("2"), now)).toBe(2000);
    expect(retryAfterMs(res("1.5"), now)).toBe(1500);
    expect(retryAfterMs(res("Tue, 03 Nov 2026 08:00:05 GMT"), now)).toBe(5000);
    expect(retryAfterMs(res("Tue, 03 Nov 2026 07:00:00 GMT"), now)).toBe(0);
    expect(retryAfterMs(res("soon"), now)).toBeNull();
    expect(retryAfterMs(res("-1"), now)).toBeNull();
    expect(retryAfterMs(res(null), now)).toBeNull();
    // Test doubles elsewhere are plain objects without headers.
    expect(retryAfterMs({}, now)).toBeNull();
  });

  it("passes headers and label through to the request/logs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok);
    vi.stubGlobal("fetch", fetchMock);
    await fetchWithRetry("https://x/api", {
      headers: { "User-Agent": "polymarket-whalewatch" },
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ "User-Agent": "polymarket-whalewatch" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("passes a POST body through and leaves GET requests without one", async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok);
    vi.stubGlobal("fetch", fetchMock);
    await fetchWithRetry("https://x/books", {
      method: "POST",
      body: '[{"token_id":"1"}]',
    });
    const post = fetchMock.mock.calls[0][1] as RequestInit;
    expect(post.method).toBe("POST");
    expect(post.body).toBe('[{"token_id":"1"}]');
    await fetchWithRetry("https://x/api");
    const get = fetchMock.mock.calls[1][1] as RequestInit;
    expect(get.method).toBeUndefined();
    expect(get.body).toBeUndefined();
  });
});
