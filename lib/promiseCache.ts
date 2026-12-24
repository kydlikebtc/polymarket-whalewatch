// TTL'd promise cache, extracted from the consensus route's getWindowShared:
// the cache holds the PROMISE, not the resolved value, so concurrent misses
// join ONE in-flight load instead of each firing their own upstream pull (a
// deep window fetch is up to ~14 requests with retries — a cold-cache
// stampede multiplies that). Used by the scan/accumulation/consensus routes.
//
// `max` bounds the key count for routes whose key space is public and
// enumerable (a wallet address): past it the oldest entry goes first, the same
// rule as lib/boundedCache. Left out, the cache is unbounded as before.
export function createPromiseCache<T>(ttlMs: number, max = Infinity) {
  const cache = new Map<string, { at: number; promise: Promise<T> }>();
  return function shared(key: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
    const entry = { at: Date.now(), promise: load() };
    // A failed load must not stay cached, or every request within the TTL
    // would re-reject without retrying. Only evict OUR entry: a stale
    // rejection must not drop a newer (possibly successful) replacement.
    entry.promise.catch(() => {
      if (cache.get(key) === entry) cache.delete(key);
    });
    // Delete-then-set moves a refreshed key to the end of the insertion order,
    // so eviction takes the least recently loaded key.
    cache.delete(key);
    while (cache.size >= max) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    cache.set(key, entry);
    return entry.promise;
  };
}

/**
 * 过期了也先给旧的(下一轮优化 R12):freshMs 以内直接给;过了 freshMs、还在 staleMs 以内,
 * 先把旧的给出去,响应走了以后再重算一次,下一个人拿到新的;更旧或者没有才等。给那些要扫全部
 * 提醒、一次算几秒的读数用:没有人需要等它,代价是最多看到 staleMs 之前的。
 *
 * 重算失败时旧的留着,下一次再试。
 */
export function createStaleCache<T>(freshMs: number, staleMs: number) {
  const entries = new Map<
    string,
    { at: number; value: T; refreshing: boolean }
  >();
  const pending = new Map<string, Promise<T>>();
  const run = (key: string, load: () => T | Promise<T>): Promise<T> => {
    const inFlight = pending.get(key);
    if (inFlight) return inFlight;
    const p = (async () => load())()
      .then((value) => {
        entries.set(key, { at: Date.now(), value, refreshing: false });
        return value;
      })
      .finally(() => pending.delete(key));
    pending.set(key, p);
    return p;
  };
  return function stale(key: string, load: () => T | Promise<T>): Promise<T> {
    const hit = entries.get(key);
    const age = hit ? Date.now() - hit.at : Infinity;
    if (!hit || age >= staleMs) return run(key, load);
    if (age >= freshMs && !hit.refreshing) {
      hit.refreshing = true;
      setTimeout(() => {
        run(key, load).catch((e) => {
          hit.refreshing = false;
          console.warn(`[cache] refresh of ${key} failed:`, e);
        });
      }, 0);
    }
    return Promise.resolve(hit.value);
  };
}
