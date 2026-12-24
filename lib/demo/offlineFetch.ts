import { demoUpstream, type DemoSource } from "./upstream";

// Demo mode's network: requests to Polymarket are answered from the invented
// world, everything else outside this machine is refused. Pages keep their
// ordinary code paths, and a forgotten token in .env cannot send anything.

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

export class DemoOfflineError extends TypeError {
  constructor(host: string) {
    super(`demo mode makes no network requests (${host})`);
    this.name = "DemoOfflineError";
  }
}

const urlOf = (input: RequestInfo | URL): URL | null => {
  const raw =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  try {
    return new URL(raw);
  } catch {
    return null; // relative: this site
  }
};

export function offlineFetch(
  source: () => DemoSource | null,
  local: typeof fetch,
): typeof fetch {
  return async (input, init) => {
    const url = urlOf(input as RequestInfo | URL);
    if (!url || LOCAL.has(url.hostname)) return local(input, init);
    const src = source();
    const body = typeof init?.body === "string" ? init.body : null;
    const answer = src ? demoUpstream(src, url, body) : undefined;
    if (answer === undefined) throw new DemoOfflineError(url.hostname);
    return new Response(JSON.stringify(answer), {
      status: answer === null ? 404 : 200,
      headers: { "content-type": "application/json" },
    });
  };
}

/**
 * Puts `offlineFetch` in front of the global fetch and keeps it there: the dev
 * server puts the original back on every compile, so an assignment only changes
 * what local requests go through.
 */
export function installOfflineFetch(source: () => DemoSource | null): void {
  let local = globalThis.fetch;
  const guarded = offlineFetch(source, (input, init) => local(input, init));
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    enumerable: true,
    get: () => guarded,
    set: (next: typeof fetch) => {
      if (next !== guarded) local = next;
    },
  });
}
