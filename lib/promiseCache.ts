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
