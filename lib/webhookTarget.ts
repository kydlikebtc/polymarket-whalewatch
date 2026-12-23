// Bare specifiers (next.config.mjs convention): the webpack dev fallback can't
// resolve the "node:" scheme in server bundles.
import { lookup as dnsLookup } from "dns/promises";
import { isIP } from "net";

// Where an outbound webhook may point (2026-12-22, open-source security pass).
//
// Webhook endpoints used to be registered only by the operator, which kept the
// SSRF surface behind ADMIN_TOKEN. Since /api/me/webhooks any paying member
// registers their own URL, and the engine POSTs to it from inside the server's
// network. Without a check that URL can name the machine itself, a cloud
// metadata address or a service on the private network, and the test button
// reports back the status code and timing: a small port scanner.
//
// Two layers:
//   - webhookUrlProblem(): the URL text alone, at registration and before
//     every delivery (https for members, no user:pass@, no port-less tricks,
//     no localhost names, no private or reserved IP literal);
//   - guardedWebhookFetch(): resolves the host and refuses when any address it
//     resolves to is private, then POSTs with redirect "manual" so a public
//     URL can't bounce the request to an internal one.
// A name that resolves to a public address at the check and a private one at
// connect time (DNS rebinding) is not covered: closing that needs the socket's
// own lookup pinned, which plain fetch doesn't offer. The check still stops
// every literal address and every name that resolves privately to begin with.
//
// WEBHOOK_ALLOW_PRIVATE=1 turns both layers off, for a self-hosted setup that
// delivers to a receiver on its own network.

const TRUTHY = new Set(["1", "true", "yes", "on"]);

export function allowPrivateWebhooks(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return TRUTHY.has((env.WEBHOOK_ALLOW_PRIVATE ?? "").trim().toLowerCase());
}

function ipv4Parts(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    ? nums
    : null;
}

function privateV4([a, b, c]: number[]): boolean {
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expand an IPv6 literal to its eight 16-bit groups, or null if it isn't one. */
function ipv6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  // A trailing dotted quad (::ffff:10.0.0.1) becomes two groups.
  const lastColon = s.lastIndexOf(":");
  const tail = s.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = ipv4Parts(tail);
    if (!v4) return null;
    s =
      s.slice(0, lastColon + 1) +
      ((v4[0] << 8) | v4[1]).toString(16) +
      ":" +
      ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [
    ...head,
    ...Array(halves.length === 2 ? missing : 0).fill("0"),
    ...rest,
  ];
  const nums = groups.map((g) =>
    /^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN,
  );
  return nums.length === 8 && nums.every((n) => Number.isInteger(n))
    ? nums
    : null;
}

/**
 * True for an address a public webhook must never reach: loopback, private,
 * link-local, carrier-grade NAT, multicast, reserved, and the IPv6 forms that
 * carry one of those IPv4 addresses. Anything that isn't an IP literal is false.
 */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip.replace(/%.*$/, ""));
  if (kind === 4) {
    const v4 = ipv4Parts(ip);
    return v4 ? privateV4(v4) : true;
  }
  if (kind !== 6) return false;
  const g = ipv6Groups(ip);
  if (!g) return true;
  const allZeroUpTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (allZeroUpTo(7) && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
  const embedded = [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff];
  if (allZeroUpTo(5) && g[5] === 0xffff) return privateV4(embedded); // ::ffff:a.b.c.d
  if (allZeroUpTo(6)) return privateV4(embedded); // ::a.b.c.d (deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b) return privateV4(embedded); // NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  return false;
}

const LOCAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
];

/**
 * Why this URL may not be a webhook target, or null when it may. Looks at the
 * text only (no DNS). `allowHttp` is for operator-registered endpoints, whose
 * documented contract has always accepted http://.
 */
export function webhookUrlProblem(
  raw: string,
  opts: { allowHttp?: boolean; env?: Record<string, string | undefined> } = {},
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "not a valid URL";
  }
  const httpOk = opts.allowHttp && url.protocol === "http:";
  if (url.protocol !== "https:" && !httpOk) {
    return opts.allowHttp ? "only http(s) URLs" : "the URL must be https";
  }
  if (url.username || url.password)
    return "the URL must not carry a user name or password";
  if (allowPrivateWebhooks(opts.env)) return null;
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!host) return "the URL has no host";
  if (host === "localhost" || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) {
    return "the URL points at this machine or a local network name";
  }
  // The URL parser already turns numeric hosts into dotted quads
  // (https://2130706433/ has hostname 127.0.0.1), so one check covers them.
  if (isIP(host) && isPrivateAddress(host)) {
    return "the URL points at a private or reserved address";
  }
  return null;
}

/** Thrown by guardedWebhookFetch when the target is refused; `name` is stable. */
export class WebhookTargetRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookTargetRefused";
  }
}

export type LookupFn = (host: string) => Promise<{ address: string }[]>;

const defaultLookup: LookupFn = (host) =>
  dnsLookup(host, { all: true, verbatim: true });

/**
 * fetch() for webhook deliveries: refuses private targets (by text and by DNS)
 * and never follows redirects, so a 3xx comes back as the response itself.
 */
export async function guardedWebhookFetch(
  input: string,
  init: RequestInit = {},
  deps: {
    fetchFn?: typeof fetch;
    lookup?: LookupFn;
    env?: Record<string, string | undefined>;
  } = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchFn ?? fetch;
  if (!allowPrivateWebhooks(env)) {
    const problem = webhookUrlProblem(input, { allowHttp: true, env });
    if (problem) throw new WebhookTargetRefused(problem);
    const host = new URL(input).hostname.replace(/^\[|\]$/g, "");
    if (!isIP(host)) {
      const addrs = await (deps.lookup ?? defaultLookup)(host);
      if (addrs.length === 0)
        throw new WebhookTargetRefused("the host does not resolve");
      const bad = addrs.find((a) => isPrivateAddress(a.address));
      if (bad) {
        throw new WebhookTargetRefused(
          `the host resolves to a private or reserved address (${bad.address})`,
        );
      }
    }
  }
  return fetchFn(input, { ...init, redirect: "manual" });
}
