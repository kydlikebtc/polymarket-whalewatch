// Pull the last 24 hours of signals and print large trades and consensus events.
// Node 22+: node --experimental-strip-types signals.ts
const BASE = process.env.WHALEWATCH_URL ?? "http://localhost:3000";
const KEY = process.env.WHALEWATCH_KEY ?? "";

async function get(path: string): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(BASE + path, { headers: { "x-feed-token": KEY } });
    if (res.status === 429 && attempt === 0) {
      const wait = Number(res.headers.get("retry-after") ?? "60");
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return res.json();
  }
}

const feed = await get("/api/signals?windowHours=24");
console.log(
  `healthy=${feed.healthy} delayedMin=${feed.delayedMin} signals=${feed.bus.length}`,
);
for (const s of feed.bus.slice(0, 10)) {
  const usd =
    s.netUsd == null ? "" : ` $${Math.round(s.netUsd).toLocaleString("en-US")}`;
  console.log(
    `${s.sourceType.padEnd(10)} ${s.outcome ?? ""}${usd}  ${s.title ?? s.conditionId}`,
  );
}
