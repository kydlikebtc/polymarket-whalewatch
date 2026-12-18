// Look up wallet intel for a batch of addresses (Pro plan or above).
// Node 22+: node --experimental-strip-types wallet-intel.ts 0xabc... 0xdef...
const BASE = process.env.WHALEWATCH_URL ?? "http://localhost:3000";
const KEY = process.env.WHALEWATCH_KEY ?? "";
const addresses = process.argv.slice(2);
if (addresses.length === 0) {
  console.error("usage: wallet-intel.ts <address> [address...]  (up to 100)");
  process.exit(2);
}

const res = await fetch(`${BASE}/api/wallets/intel`, {
  method: "POST",
  headers: { "x-feed-token": KEY, "content-type": "application/json" },
  body: JSON.stringify({ addresses }),
});
const body: any = await res.json();
if (!res.ok) {
  console.error(res.status, body);
  process.exit(1);
}
for (const w of body.wallets) {
  if (!w.known) {
    console.log(`${w.address}  unknown to this site`);
    continue;
  }
  const pnl =
    w.stats?.pnl == null
      ? "—"
      : `${w.stats.pnl < 0 ? "-" : ""}$${Math.abs(Math.round(w.stats.pnl)).toLocaleString("en-US")}`;
  console.log(
    `${w.address}  pool=${w.smartMoney?.inPool ? "yes" : "no"}  band=${w.smartMoney?.scoreBand ?? "—"}  pnl=${pnl}  labels=${(w.labels ?? []).join(",") || "—"}`,
  );
}
