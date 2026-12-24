// Looks at a running site the way a new visitor would, for .github/workflows/release.yml.
//
//   node scripts/image-check.mjs demo http://localhost:3000 60
//     every reading below must be there within 60 s, or exit 1
//   node scripts/image-check.mjs live http://localhost:3000 600
//     notes the second at which each reading appears (Markdown), always exit 0
const [mode, base, limit] = process.argv.slice(2);
const deadline = Date.now() + Number(limit) * 1000;
const startedAt = Date.now();

const json = async (path) => {
  const res = await fetch(base + path);
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return res.json();
};

const READINGS = [
  ["The home page opens", async () => (await fetch(`${base}/`)).ok],
  [
    "Engine healthy (/api/health)",
    async () => (await fetch(`${base}/api/health`)).ok,
  ],
  [
    "Markets with a price",
    async () =>
      (await json("/api/markets")).rows.filter((r) => r.price != null).length >=
      50,
  ],
  [
    "24-hour volume",
    async () => (await json("/api/overview")).kpi.vol24.value > 0,
  ],
  [
    "Site-wide open interest",
    async () => (await json("/api/overview")).kpi.oi.value > 0,
  ],
  [
    "Whale fills in the last 24 hours",
    async () => (await json("/api/overview")).kpi.whale?.fills > 0,
  ],
  [
    "Items in the whale feed",
    async () => (await json("/api/whale-feed?kind=all")).items.length > 0,
  ],
];

const seenAt = new Map();
const lastError = new Map();
while (Date.now() < deadline && seenAt.size < READINGS.length) {
  for (const [name, read] of READINGS) {
    if (seenAt.has(name)) continue;
    try {
      if (await read())
        seenAt.set(name, Math.round((Date.now() - startedAt) / 1000));
    } catch (e) {
      lastError.set(name, e instanceof Error ? e.message : String(e));
    }
  }
  if (seenAt.size < READINGS.length)
    await new Promise((r) => setTimeout(r, mode === "demo" ? 1_000 : 5_000));
}

console.log(`| Reading | Seen after |\n| --- | --- |`);
for (const [name] of READINGS) {
  const s = seenAt.get(name);
  const missing = `not within ${limit} s${lastError.has(name) ? ` (${lastError.get(name)})` : ""}`;
  console.log(`| ${name} | ${s == null ? missing : `${s} s`} |`);
}
if (mode === "demo" && seenAt.size < READINGS.length) process.exit(1);
