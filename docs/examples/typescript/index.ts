// Pull the last 30 days of the "smart-money buy share" daily index.
// Node 22+: node --experimental-strip-types index.ts [index-slug]
const BASE = process.env.WHALEWATCH_URL ?? "http://localhost:3000";
const KEY = process.env.WHALEWATCH_KEY ?? "";
const slug = process.argv[2] ?? "smart-buy-share";

const headers: Record<string, string> = KEY ? { "x-feed-token": KEY } : {};
const res = await fetch(`${BASE}/api/data/index/${slug}?days=30`, { headers });
const body: any = await res.json();
if (!res.ok) {
  console.error(res.status, body);
  process.exit(1);
}
console.log(
  `${body.index.nameEn} (${body.index.unit}), frozen through ${body.frozenThrough ?? "—"}`,
);
for (const p of body.points) {
  console.log(`${p.day}  ${p.value == null ? "—" : p.value}`);
}
