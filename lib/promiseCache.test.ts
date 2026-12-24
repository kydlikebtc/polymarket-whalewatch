import { describe, it, expect, vi, afterEach } from "vitest";
import { createPromiseCache, createStaleCache } from "./promiseCache";

afterEach(() => {
  vi.useRealTimers();
});

describe("createPromiseCache", () => {
  it("concurrent misses share ONE in-flight load (no cold-cache stampede)", async () => {
    let release!: (v: string) => void;
    const gate = new Promise<string>((r) => (release = r));
    const load = vi.fn(() => gate);
    const shared = createPromiseCache<string>(1000);
    const p1 = shared("k", load);
    const p2 = shared("k", load);
    expect(load).toHaveBeenCalledTimes(1);
    release("v");
    expect(await p1).toBe("v");
    expect(await p2).toBe("v");
  });

  it("with a max, the oldest key is evicted first once the cache is full", async () => {
    const load = vi.fn(async () => "v");
    const shared = createPromiseCache<string>(60_000, 2);
    await shared("a", load);
    await shared("b", load);
    await shared("c", load); // evicts a
    expect(load).toHaveBeenCalledTimes(3);
    await shared("b", load); // still cached
    await shared("c", load); // still cached
    expect(load).toHaveBeenCalledTimes(3);
    await shared("a", load); // reloads, evicts b
    expect(load).toHaveBeenCalledTimes(4);
    await shared("b", load);
    expect(load).toHaveBeenCalledTimes(5);
  });

  it("distinct keys load independently", async () => {
    const load = vi.fn(async () => "v");
    const shared = createPromiseCache<string>(1000);
    await shared("a", load);
    await shared("b", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("serves the cached promise within the TTL and reloads after expiry", async () => {
    vi.useFakeTimers();
    const load = vi.fn(async () => "v");
    const shared = createPromiseCache<string>(1000);
    await shared("k", load);
    vi.advanceTimersByTime(999);
    await shared("k", load);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    await shared("k", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a failed load evicts itself so the next call retries within the TTL", async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce("v");
    const shared = createPromiseCache<string>(60_000);
    await expect(shared("k", load)).rejects.toThrow("boom");
    await expect(shared("k", load)).resolves.toBe("v");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a stale entry's late failure does not evict a fresh replacement", async () => {
    vi.useFakeTimers();
    let rejectFirst!: (e: Error) => void;
    const first = new Promise<string>((_, rej) => (rejectFirst = rej));
    const load = vi
      .fn<() => Promise<string>>()
      .mockReturnValueOnce(first)
      .mockResolvedValue("fresh");
    const shared = createPromiseCache<string>(1000);
    shared("k", load).catch(() => {}); // stale in-flight entry
    vi.advanceTimersByTime(1001); // TTL expires while still in flight
    const p2 = shared("k", load); // fresh entry replaces the stale one
    rejectFirst(new Error("late"));
    await Promise.resolve(); // let the stale entry's eviction handler run
    const p3 = shared("k", load); // must still hit the FRESH cached entry
    expect(p3).toBe(p2);
    await expect(p2).resolves.toBe("fresh");
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("createStaleCache", () => {
  it("新鲜的直接给;过了新鲜期先给旧的、回头重算;太旧了才等", async () => {
    vi.useFakeTimers();
    let n = 0;
    const load = vi.fn(() => ++n);
    const stale = createStaleCache<number>(1_000, 10_000);
    expect(await stale("k", load)).toBe(1);
    expect(await stale("k", load)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_500);
    // 一起来的几个都拿旧的,只重算一次。
    expect(await Promise.all([stale("k", load), stale("k", load)])).toEqual([
      1, 1,
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);
    expect(await stale("k", load)).toBe(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(await stale("k", load)).toBe(3);
  });

  it("后台重算失败:旧的留着,下一次再试;第一次就失败要报错", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let bad = false;
    const load = vi.fn(async () => {
      if (bad) throw new Error("boom");
      return "ok";
    });
    const stale = createStaleCache<string>(1_000, 10_000);
    expect(await stale("k", load)).toBe("ok");
    bad = true;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await stale("k", load)).toBe("ok");
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await stale("k", load)).toBe("ok");
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(3);
    await expect(stale("other", load)).rejects.toThrow("boom");
    warn.mockRestore();
  });
});
