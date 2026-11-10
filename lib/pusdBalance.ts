// PUSD (Polymarket USD) cash balance via Polygon RPC. PUSD is the collateral
// token deposits get minted into (CollateralOnramp) — a wallet's PUSD balance
// is its idle, not-yet-wagered cash on Polymarket.
// Verified live: decimals() = 6; balanceOf via public RPC matches reality.
const PUSD_CONTRACT = "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb";
const DECIMALS = 1e6;

// balanceOf(address) selector.
const BALANCE_OF = "0x70a08231";

// Public Polygon RPCs, tried in order (current-state eth_call needs no archive
// node). Both verified reachable; polygon-rpc.com is dead and Blockscout's
// tokenbalance module returns empty results, so neither is listed.
export const DEFAULT_RPCS = [
  "https://polygon-bor-rpc.publicnode.com",
  "https://1rpc.io/matic",
];

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

// totalSupply() selector.
const TOTAL_SUPPLY = "0x18160ddd";

/**
 * One read-only `eth_call` against the PUSD contract, tried on each RPC in
 * order. Returns the raw uint256, or null when every RPC fails (HTTP error,
 * RPC-level error object, timeout, unparsable result).
 */
async function callPusd(data: string, rpcs: string[]): Promise<bigint | null> {
  for (const rpc of rpcs) {
    try {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: PUSD_CONTRACT, data }, "latest"],
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { result?: unknown };
      if (
        typeof json.result !== "string" ||
        !/^0x[0-9a-fA-F]+$/.test(json.result)
      ) {
        continue; // RPC-level error object or an empty "0x" → try the next endpoint
      }
      return BigInt(json.result);
    } catch {
      // Timeout / network / parse — fall through to the next RPC.
    }
  }
  return null;
}

/**
 * Current PUSD balance of a wallet in USD, or null when the address is
 * malformed or every RPC fails. Balances move constantly — no caching here;
 * callers decide their own freshness policy.
 */
export async function fetchPusdBalance(
  wallet: string,
  opts: { rpcs?: string[] } = {},
): Promise<number | null> {
  const { rpcs = DEFAULT_RPCS } = opts;
  if (!ADDRESS_RE.test(wallet)) return null;
  const data = BALANCE_OF + wallet.toLowerCase().slice(2).padStart(64, "0");
  const raw = await callPusd(data, rpcs);
  if (raw == null) {
    console.warn(`[pusdBalance] all RPCs failed for ${wallet}`);
    return null;
  }
  return Number(raw) / DECIMALS;
}

/**
 * PUSD in existence right now, in USD: `totalSupply()` of the contract — the
 * collateral behind open positions plus the cash sitting idle in wallets.
 * Null when every RPC fails — never 0, an unknown supply is not an empty one.
 */
export async function fetchPusdSupply(
  opts: { rpcs?: string[] } = {},
): Promise<number | null> {
  const raw = await callPusd(TOTAL_SUPPLY, opts.rpcs ?? DEFAULT_RPCS);
  return raw == null ? null : Number(raw) / DECIMALS;
}
