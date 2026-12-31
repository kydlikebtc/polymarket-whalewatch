// Fills an empty database with the invented world of lib/demo/world.ts, so every
// main page of a fresh checkout has something to show (WHALEWATCH_DEMO=1).
//
// Writes the same tables the engine writes, laid out backwards from `nowSec`:
// 60 days of prices, 8 days of hourly bars, a week of whale fills, 90 days of
// graded alerts. Past alerts win as often as their price said they would, so
// /record shows what the live site shows: following whales has no edge.
//
// Never call this on a database that holds anything else. lib/demo/mode.ts
// gives demo mode its own file and refuses to seed one it did not create.
import type { DB } from "../db";
import {
  PATH_MINUTES,
  STATUS_KEY,
  type NewMarketsRunStatus,
} from "../newMarkets";
import { insertStory, storyDay } from "../story";
import {
  demoMarkets,
  demoRandom,
  demoWorld,
  type DemoFill,
  type DemoLaunch,
  type DemoMarket,
  type DemoWallet,
  type DemoWorld,
} from "./world";

const HOUR = 3_600;
const DAY = 86_400;
const SLOT = 300;
/** Rolled hourly bars are kept this long. */
const HOURLY_DAYS = 8;
const DAILY_DAYS = 60;

const floorTo = (sec: number, step: number): number =>
  Math.floor(sec / step) * step;
const clamp = (x: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, x));
const cents = (x: number): number => Math.round(x * 100) / 100;
const mills = (x: number): number => Math.round(x * 1000) / 1000;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);
/** Prices are stored as integers of 1/10,000 dollar in the series tables. */
const px = (p: number): number => Math.round(p * 10_000);
/** Trading rhythm of a day: busiest in the UTC evening. */
const rhythm = (sec: number): number =>
  0.6 +
  0.4 *
    Math.sin(((new Date(sec * 1000).getUTCHours() - 11) / 24) * 2 * Math.PI);

/** The newest finished 5-minute snapshot at `nowSec`. */
export const demoSlot = (nowSec: number): number =>
  floorTo(nowSec, SLOT) - SLOT;

const MARKET_LATEST_SQL = `INSERT OR REPLACE INTO market_latest
  (condition_id, market_id, rank, seen_at, slug, title, event_slug, event_title,
   category, subcategory, outcome0, outcome1, price, price1, last_trade, bid, ask,
   spread, ch1h, ch24h, ch7d, vol24, vol1w, vol1m, vol_total, liq, event_oi,
   event_vol24, event_liq, oi, oi_at, end_ts, start_ts, neg_risk, accepting,
   short_window, fees_enabled, fee_rate, fee_exponent, uma_status, token0, token1)
  VALUES (@cid, @n, @n, @seen, @slug, @title, @eventSlug, @eventTitle, @category,
   @subcategory, @o0, @o1, @price, @price1, @price, @bid, @ask, @spread, @ch1h,
   @ch24h, @ch7d, @vol24, @vol1w, @vol1m, @volTotal, @liq, @eventOi, @eventVol24,
   @eventLiq, @oi, @oiAt, @endTs, @startTs, @negRisk, 1, 0, @fees, @feeRate,
   @feeExp, '', @token0, @token1)`;

const SERIES_MARKET_SQL = `INSERT OR REPLACE INTO series_market
  (id, condition_id, slug, title, event_slug, outcome0, outcome1, end_ts, first_seen, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const SERIES_1H_SQL = `INSERT OR REPLACE INTO series_market_1h
  (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 12)`;
const SERIES_5M_SQL =
  "INSERT OR REPLACE INTO series_market_5m (ts, market_id, price, spread, liq, vol) VALUES (?, ?, ?, ?, ?, ?)";

interface MarketNow {
  m: DemoMarket;
  volTotal: number;
  oi: number;
}

/** Prices, volumes and open interest: the 5-minute, hourly and daily series. */
function seedMarkets(db: DB, w: DemoWorld): MarketNow[] {
  const r = demoRandom(11);
  const now = w.nowSec;
  const slot = demoSlot(now);
  const hour = floorTo(now, HOUR);
  const rolled = hour - HOUR;
  const latest = db.prepare(MARKET_LATEST_SQL);
  const market = db.prepare(SERIES_MARKET_SQL);
  const h1 = db.prepare(SERIES_1H_SQL);
  const d1 = db.prepare(
    `INSERT OR REPLACE INTO series_market_1d (market_id, ts, o, h, l, c, vol, liq, spread, oi, n)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 24)`,
  );
  const m5 = db.prepare(SERIES_5M_SQL);
  const eventTotals = new Map<
    string,
    { vol: number; liq: number; oi: number }
  >();
  const nowRows: MarketNow[] = w.markets.map((m) => {
    const volTotal = Math.round(m.vol24 * (12 + r() * 40));
    const oi = Math.round(m.vol24 * (1.2 + r() * 5));
    const t = eventTotals.get(m.eventSlug) ?? { vol: 0, liq: 0, oi: 0 };
    t.vol += m.vol24;
    t.liq += m.liquidity;
    t.oi += oi;
    eventTotals.set(m.eventSlug, t);
    return { m, volTotal, oi };
  });

  for (const { m, volTotal, oi } of nowRows) {
    const spread =
      m.price > 0.96 || m.price < 0.04 ? 0.002 : r() < 0.7 ? 0.01 : 0.02;
    // Walk backwards from the present, so the last bar lands on today's price.
    const vola = m.startSec != null ? 0.006 : 0.009;
    const drift = (r() - 0.5) * 0.0025;
    const age = m.startSec != null ? 5 + r() * 9 : 20 + r() * 60;
    const path = new Map<number, { p: number; vol: number; oi: number }>();
    let p = m.price;
    let vol = volTotal;
    let o = oi;
    const firstHour = Math.max(
      hour - Math.round(age * 24) * HOUR,
      hour - DAILY_DAYS * DAY,
    );
    for (let t = hour; t >= firstHour; t -= HOUR) {
      path.set(t, { p, vol: Math.max(0, Math.round(vol)), oi: Math.round(o) });
      vol -=
        (m.vol24 / 24) * rhythm(t) * (0.6 + r() * 0.8) * (r() < 0.03 ? 4 : 1);
      if (r() < 0.012) p += (r() - 0.5) * 0.16; // news
      p = clamp(p - drift + (r() - 0.5) * 2 * vola, 0.01, 0.99);
      o = Math.max(1_000, o * (1 - 0.0016 + (r() - 0.5) * 0.02));
    }
    const at = (sec: number) => path.get(floorTo(sec, HOUR))?.p ?? null;
    const change = (back: number): number | null => {
      const then = at(hour - back);
      return then == null
        ? null
        : Math.round((m.price - then) * 10_000) / 10_000;
    };
    const daily = new Map<
      number,
      { o: number; h: number; l: number; c: number; vol: number; oi: number }
    >();
    for (const t of [...path.keys()].sort((a, b) => a - b)) {
      if (t > rolled) continue;
      const cur = path.get(t)!;
      const next = path.get(t + HOUR) ?? cur;
      const hi = Math.max(cur.p, next.p) + r() * 0.004;
      const lo = Math.min(cur.p, next.p) - r() * 0.004;
      if (t >= hour - HOURLY_DAYS * DAY)
        h1.run(
          m.n,
          t,
          px(cur.p),
          px(clamp(hi, 0.001, 0.999)),
          px(clamp(lo, 0.001, 0.999)),
          px(next.p),
          next.vol,
          m.liquidity,
          px(spread),
          next.oi,
        );
      const d = floorTo(t, DAY);
      const day = daily.get(d);
      if (!day)
        daily.set(d, {
          o: cur.p,
          h: hi,
          l: lo,
          c: next.p,
          vol: next.vol,
          oi: next.oi,
        });
      else
        Object.assign(day, {
          h: Math.max(day.h, hi),
          l: Math.min(day.l, lo),
          c: next.p,
          vol: next.vol,
          oi: next.oi,
        });
    }
    for (const [d, b] of daily)
      d1.run(
        m.n,
        d,
        px(b.o),
        px(clamp(b.h, 0.001, 0.999)),
        px(clamp(b.l, 0.001, 0.999)),
        px(b.c),
        b.vol,
        m.liquidity,
        px(spread),
        b.oi,
      );
    // The last three hours of 5-minute snapshots, and one at each look-back the
    // board compares with.
    const marks = new Set<number>([4, 24, 24 * 7].map((h) => slot - h * HOUR));
    for (let t = slot - 3 * HOUR; t <= slot; t += SLOT) marks.add(t);
    for (const t of marks) {
      const a = path.get(floorTo(t, HOUR));
      if (!a) continue;
      const b = path.get(floorTo(t, HOUR) + HOUR) ?? {
        p: m.price,
        vol: volTotal,
      };
      const k = (t - floorTo(t, HOUR)) / HOUR;
      const last = t === slot;
      m5.run(
        t,
        m.n,
        px(last ? m.price : a.p + (b.p - a.p) * k),
        px(spread),
        m.liquidity,
        last ? volTotal : Math.round(a.vol + (b.vol - a.vol) * k),
      );
    }
    market.run(
      m.n,
      m.conditionId,
      m.slug,
      m.title,
      m.eventSlug,
      m.outcomes[0],
      m.outcomes[1],
      m.endSec,
      firstHour,
      now,
    );
    const ev = eventTotals.get(m.eventSlug)!;
    const fees = m.category === "Sports" || m.category === "Crypto";
    latest.run({
      cid: m.conditionId,
      n: m.n,
      seen: slot + 20,
      slug: m.slug,
      title: m.title,
      eventSlug: m.eventSlug,
      eventTitle: m.eventTitle,
      category: m.category,
      subcategory: m.subcategory,
      o0: m.outcomes[0],
      o1: m.outcomes[1],
      price: m.price,
      price1: Math.round((1 - m.price) * 1000) / 1000,
      bid: Math.round((m.price - spread / 2) * 1000) / 1000,
      ask: Math.round((m.price + spread / 2) * 1000) / 1000,
      spread,
      ch1h: change(HOUR),
      ch24h: change(DAY),
      ch7d: change(7 * DAY),
      vol24: m.vol24,
      vol1w: Math.round(Math.min(volTotal, m.vol24 * 6)),
      vol1m: Math.round(Math.min(volTotal, m.vol24 * 20)),
      volTotal,
      liq: m.liquidity,
      eventOi: ev.oi,
      eventVol24: ev.vol,
      eventLiq: ev.liq,
      oi,
      oiAt: now - 900,
      endTs: m.endSec,
      startTs: m.startSec,
      negRisk: m.negRisk ? 1 : 0,
      fees: fees ? 1 : 0,
      feeRate: fees ? 0.02 : null,
      feeExp: fees ? 1 : null,
      token0: m.tokens[0],
      token1: m.tokens[1],
    });
  }

  const sweep = db.prepare(
    `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error)
     VALUES (?, ?, 4000, 1, ?, ?, 1, NULL)`,
  );
  for (let t = slot - 3 * HOUR; t <= slot; t += SLOT)
    sweep.run(t, t + 2, w.markets.length, w.markets.length);

  // Site totals: open interest every 10 minutes, volume and category sums hourly.
  const oiNow = nowRows.reduce((a, x) => a + x.oi, 0);
  const g = db.prepare(
    "INSERT OR REPLACE INTO series_global (ts, oi, pusd, read_at) VALUES (?, ?, ?, ?)",
  );
  let oi = oiNow;
  for (let t = floorTo(now - 120, 600); t > now - 30 * DAY; t -= 600) {
    g.run(t, Math.round(oi), Math.round(oi * 0.38), t + 30);
    oi *= 1 - (r() - 0.47) * 0.0024;
  }
  const cat = db.prepare(
    `INSERT OR REPLACE INTO series_cat_1h (ts, category, subcategory, markets, events, vol24, liq, oi)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const cats = new Map<
    string,
    { n: number; ev: Set<string>; vol: number; liq: number; oi: number }
  >();
  for (const x of nowRows) {
    const key = `${x.m.category}|${x.m.subcategory ?? ""}`;
    const c = cats.get(key) ?? {
      n: 0,
      ev: new Set<string>(),
      vol: 0,
      liq: 0,
      oi: 0,
    };
    c.n++;
    c.ev.add(x.m.eventSlug);
    c.vol += x.m.vol24;
    c.liq += x.m.liquidity;
    c.oi += x.oi;
    cats.set(key, c);
  }
  // One open-interest reading a day per market, for the trend on the market card.
  const daily = db.prepare(
    "INSERT OR REPLACE INTO market_oi (snap_day, condition_id, value, read_at, neg_risk) VALUES (?, ?, ?, ?, ?)",
  );
  for (const x of nowRows) {
    let v = x.oi;
    for (let d = 0; d < 30; d++) {
      const at = floorTo(now, DAY) - d * DAY + 600;
      if (at > now) continue;
      daily.run(
        utcDay(at),
        x.m.conditionId,
        Math.round(v),
        at,
        x.m.negRisk ? 1 : 0,
      );
      v *= 0.975 + (r() - 0.45) * 0.06;
    }
  }
  let k = 1;
  for (let t = hour; t > hour - HOURLY_DAYS * DAY; t -= HOUR) {
    for (const [key, c] of cats) {
      const [name, sub] = key.split("|");
      const wob = k * (0.98 + r() * 0.04);
      cat.run(
        t,
        name,
        sub,
        c.n,
        c.ev.size,
        Math.round(c.vol * wob),
        Math.round(c.liq),
        Math.round(c.oi * (0.9 + 0.1 * k)),
      );
    }
    k = clamp(k * (1 + (r() - 0.51) * 0.05), 0.6, 1.5);
  }
  const vol = db.prepare(
    "INSERT OR REPLACE INTO series_vol_1h (ts, vol, markets, listed) VALUES (?, ?, ?, ?)",
  );
  const volDay = nowRows.reduce((a, x) => a + x.m.vol24, 0);
  for (let t = hour - HOURLY_DAYS * DAY; t < hour; t += HOUR)
    vol.run(
      t,
      Math.round((volDay / 24) * rhythm(t) * 1.6 * (0.75 + r() * 0.5)),
      w.markets.length,
      w.markets.length,
    );
  return nowRows;
}

/**
 * Price of a launch at any moment since it opened: from the opening price to
 * today's, wobbling most in the first two hours. Same market, same path.
 */
function launchPrice(m: DemoLaunch, nowSec: number): (sec: number) => number {
  const r = demoRandom(m.n * 151);
  const n = Math.max(1, Math.floor((nowSec - m.openedSec) / 60));
  const walk = [0];
  for (let i = 1; i <= n; i++)
    walk.push(
      walk[i - 1] + (r() - 0.5) * 2 * (0.0008 + 0.006 * Math.exp(-i / 120)),
    );
  const settle = (i: number) => 1 - Math.exp(-i / 90);
  return (sec) => {
    const i = clamp(Math.floor((sec - m.openedSec) / 60), 0, n);
    const wobble = walk[i] - (walk[n] * i) / n;
    const trend = ((m.price - m.openPrice) * settle(i)) / settle(n);
    return mills(clamp(m.openPrice + trend + wobble, 0.02, 0.98));
  };
}

/** Markets that just opened: what /new lists, and the prices behind their own pages. */
function seedLaunches(db: DB, w: DemoWorld): void {
  const now = w.nowSec;
  const slot = demoSlot(now);
  const rolled = floorTo(now, HOUR) - HOUR;
  const spread = 0.01;
  const launch = db.prepare(
    `INSERT OR REPLACE INTO new_markets
       (condition_id, market_id, question, slug, event_slug, event_title, outcomes, assets, tags, first_seen, ws_ts, path, path_done)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const latest = db.prepare(MARKET_LATEST_SQL);
  const market = db.prepare(SERIES_MARKET_SQL);
  const h1 = db.prepare(SERIES_1H_SQL);
  const m5 = db.prepare(SERIES_5M_SQL);
  w.launches.forEach((m, i) => {
    const price = launchPrice(m, now);
    const age = now - m.openedSec;
    const volTotal = Math.round(m.vol24 * Math.max(1, (age / DAY) * 0.8));
    const oi = Math.round(volTotal * 0.6);
    const volAt = (sec: number) =>
      Math.round((volTotal * Math.max(0, sec - m.openedSec)) / age);
    // Like the live feed: a point for each minute in which the price moved.
    const path: [number, number][] = [];
    for (let k = 0; k <= Math.min(PATH_MINUTES, Math.floor(age / 60)); k++) {
      const p = px(price(m.openedSec + k * 60));
      if (p !== path.at(-1)?.[1]) path.push([k, p]);
    }
    launch.run(
      m.conditionId,
      String(m.n),
      m.title,
      m.slug,
      m.eventSlug,
      m.eventTitle,
      JSON.stringify(m.outcomes),
      JSON.stringify(m.tokens),
      JSON.stringify([m.category, m.subcategory]),
      m.openedSec,
      m.openedSec - 1,
      // One the feed missed: its chart comes from the 5-minute snapshots.
      i === 6 ? null : JSON.stringify(path),
      age > PATH_MINUTES * 60 ? 1 : 0,
    );
    market.run(
      m.n,
      m.conditionId,
      m.slug,
      m.title,
      m.eventSlug,
      m.outcomes[0],
      m.outcomes[1],
      m.endSec,
      m.openedSec,
      now,
    );
    for (let t = floorTo(m.openedSec, SLOT) + SLOT; t <= slot; t += SLOT)
      m5.run(
        t,
        m.n,
        px(t === slot ? m.price : price(t)),
        px(spread),
        m.liquidity,
        volAt(t),
      );
    for (let t = floorTo(m.openedSec, HOUR); t <= rolled; t += HOUR) {
      const marks = Array.from({ length: 13 }, (_, k) =>
        px(price(t + k * SLOT)),
      );
      h1.run(
        m.n,
        t,
        marks[0],
        Math.max(...marks),
        Math.min(...marks),
        marks[12],
        volAt(t + HOUR),
        m.liquidity,
        px(spread),
        oi,
      );
    }
    const change = (back: number): number | null =>
      age < back ? null : mills(m.price - price(now - back));
    latest.run({
      cid: m.conditionId,
      n: m.n,
      seen: slot + 20,
      slug: m.slug,
      title: m.title,
      eventSlug: m.eventSlug,
      eventTitle: m.eventTitle,
      category: m.category,
      subcategory: m.subcategory,
      o0: m.outcomes[0],
      o1: m.outcomes[1],
      price: m.price,
      price1: mills(1 - m.price),
      bid: mills(m.price - spread / 2),
      ask: mills(m.price + spread / 2),
      spread,
      ch1h: change(HOUR),
      ch24h: change(DAY),
      ch7d: null,
      vol24: m.vol24,
      vol1w: volTotal,
      vol1m: volTotal,
      volTotal,
      liq: m.liquidity,
      eventOi: oi,
      eventVol24: m.vol24,
      eventLiq: m.liquidity,
      oi,
      oiAt: now - 900,
      endTs: m.endSec,
      startTs: null,
      negRisk: 0,
      fees: 0,
      feeRate: null,
      feeExp: null,
      token0: m.tokens[0],
      token1: m.tokens[1],
    });
  });
}

/** The first large trades in the launches; some come from days-old wallets. */
function launchOrders(w: DemoWorld): DemoFill[][] {
  const r = demoRandom(18);
  const now = w.nowSec;
  const smart = w.wallets.filter((x) => x.smart);
  const out: DemoFill[][] = [];
  for (const m of w.launches) {
    const price = launchPrice(m, now);
    let ts = m.openedSec;
    for (let k = 0; k < m.whales; k++) {
      ts += Math.round((4 + r() * 22) * 60);
      // Days old now, but already trading when this order went in.
      const fresh = w.wallets.filter(
        (x) => x.ageDays <= 7 && now - x.ageDays * DAY < ts,
      );
      const pool = k === 0 && fresh.length > 0 ? fresh : smart;
      const side: 0 | 1 = r() < 0.6 ? 0 : 1;
      const p = price(ts);
      out.push([
        {
          wallet: pool[Math.floor(r() * pool.length)],
          m,
          side,
          action: "BUY",
          usd: Math.max(10_500, m.vol24 * (0.05 + r() * 0.1)),
          price: side === 0 ? p : mills(1 - p),
          ts,
          tx: TX(r),
        },
      ]);
    }
  }
  return out;
}

const TX = (r: () => number): string =>
  `0xde30${Array.from({ length: 60 }, () => Math.floor(r() * 16).toString(16)).join("")}`;

/** One whale order: a run of fills in one direction, minutes apart. */
function demoOrder(r: () => number, w: DemoWorld, endTs: number): DemoFill[] {
  const smart = r() < 0.55;
  const pool = w.wallets.filter((x) => x.smart === smart);
  const wallet = pool[Math.floor(Math.pow(r(), 1.6) * pool.length)];
  const m = w.markets[Math.floor(Math.pow(r(), 1.9) * w.markets.length)];
  const side: 0 | 1 = r() < 0.55 ? 0 : 1;
  const total = clamp(
    6_000 * Math.pow(1 / Math.max(r(), 0.004), 0.75),
    6_000,
    420_000,
  );
  const n = r() < 0.45 ? 1 : 2 + Math.floor(Math.pow(r(), 2) * 22);
  const now = side === 0 ? m.price : 1 - m.price;
  let price = clamp(now + (r() - 0.55) * 0.06, 0.03, 0.97);
  const action = r() < 0.72 ? "BUY" : "SELL";
  const out: DemoFill[] = [];
  let ts = endTs;
  for (let i = 0; i < n; i++) {
    const usd = (total / n) * (0.5 + r());
    if (usd >= 2_000 || n === 1)
      out.push({
        wallet,
        m,
        side,
        action,
        usd,
        price: Math.round(price * 1000) / 1000,
        ts,
        tx: TX(r),
      });
    ts -= Math.round(20 + r() * 260);
    price = clamp(price + (r() - 0.5) * 0.01, 0.02, 0.98);
  }
  return out.reverse();
}

const tradePayload = (f: DemoFill): string =>
  JSON.stringify({
    proxyWallet: f.wallet.address,
    side: f.action,
    asset: f.m.tokens[f.side],
    conditionId: f.m.conditionId,
    size: cents(f.usd / f.price),
    price: f.price,
    timestamp: f.ts,
    title: f.m.title,
    slug: f.m.slug,
    eventSlug: f.m.eventSlug,
    outcome: f.m.outcomes[f.side],
    outcomeIndex: f.side,
    name: f.wallet.name ?? "",
    transactionHash: f.tx,
  });

const INSERT_ALERT =
  "INSERT OR IGNORE INTO alerts (type, dedup_key, payload, created_at) VALUES (?, ?, ?, ?)";
const INSERT_OUTCOME = `INSERT OR REPLACE INTO alert_outcomes
  (alert_id, price_1m, price_5m, price_15m, price_10m, price_1h, price_24h, resolved, resolution_price, won, checked_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Writes the fills of one order as the alerts the engine would have fired. */
function writeOrder(db: DB, fills: DemoFill[]): void {
  const ins = db.prepare(INSERT_ALERT);
  for (const f of fills) {
    if (!f.wallet.smart && f.usd < 10_000) continue;
    ins.run(
      f.wallet.smart ? "smart" : "large",
      `${f.tx}:${f.m.tokens[f.side]}:${f.wallet.address}:${f.action}:${cents(f.usd / f.price)}`,
      tradePayload(f),
      f.ts + 6,
    );
  }
}

/** The last seven days of whale activity, and the hourly flow totals over it. */
function seedWhales(db: DB, w: DemoWorld): void {
  const r = demoRandom(12);
  const now = w.nowSec;
  const orders: DemoFill[][] = [];
  // The headline on the home page: one large order that is easy to follow.
  const hero = w.markets.find(
    (m) =>
      m.startSec != null &&
      m.outcomes[0] !== "Over" &&
      m.price > 0.4 &&
      m.price < 0.7,
  );
  if (hero) {
    const start = now - 5 * HOUR;
    const wallet = w.wallets[1];
    let p = clamp(hero.price - 0.06, 0.1, 0.9);
    orders.push(
      Array.from({ length: 18 }, (_, i) => {
        p = Math.min(hero.price - 0.02, p + 0.002);
        return {
          wallet,
          m: hero,
          side: 0 as const,
          action: "BUY" as const,
          usd: 6_000 + r() * 16_000,
          price: Math.round(p * 1000) / 1000,
          ts: start + i * 190 + Math.floor(r() * 60),
          tx: TX(r),
        };
      }),
    );
  }
  for (let i = 0; i < 520; i++) {
    const back = Math.pow(r(), 1.35) * 7 * DAY;
    orders.push(demoOrder(r, w, Math.round(now - 90 - back)));
  }
  orders.push(...launchOrders(w));
  for (const o of orders) writeOrder(db, o);

  // Hourly flow per market and for the whole site, from the same orders plus the
  // smaller fills nobody is alerted about.
  const cell = new Map<
    string,
    { buy0: number; sell0: number; buy1: number; sell1: number; n: number }
  >();
  const hour = floorTo(now, HOUR);
  const add = (
    ts: number,
    m: DemoMarket,
    side: 0 | 1,
    buy: boolean,
    usd: number,
  ) => {
    const bucket = usd >= 50_000 ? 3 : usd >= 10_000 ? 2 : 1;
    const key = `${floorTo(ts, HOUR)}|${m.n}|${bucket}`;
    const c = cell.get(key) ?? { buy0: 0, sell0: 0, buy1: 0, sell1: 0, n: 0 };
    if (side === 0) c[buy ? "buy0" : "sell0"] += Math.round(usd);
    else c[buy ? "buy1" : "sell1"] += Math.round(usd);
    c.n++;
    cell.set(key, c);
  };
  type HourSum = Record<
    | "n"
    | "usd"
    | "buy"
    | "n10"
    | "u10"
    | "b10"
    | "n50"
    | "u50"
    | "b50"
    | "n100"
    | "u100"
    | "sn"
    | "su"
    | "sb"
    | "fn"
    | "fu"
    | "fb",
    number
  >;
  const hours = new Map<number, HourSum>();
  const sum = (ts: number, usd: number, buy: boolean, wallet: DemoWallet) => {
    const h = floorTo(ts, HOUR);
    const s = hours.get(h) ?? {
      n: 0,
      usd: 0,
      buy: 0,
      n10: 0,
      u10: 0,
      b10: 0,
      n50: 0,
      u50: 0,
      b50: 0,
      n100: 0,
      u100: 0,
      sn: 0,
      su: 0,
      sb: 0,
      fn: 0,
      fu: 0,
      fb: 0,
    };
    const b = buy ? usd : 0;
    s.n++;
    s.usd += usd;
    s.buy += b;
    if (usd >= 10_000) {
      s.n10++;
      s.u10 += usd;
      s.b10 += b;
    }
    if (usd >= 50_000) {
      s.n50++;
      s.u50 += usd;
      s.b50 += b;
    }
    if (usd >= 100_000) {
      s.n100++;
      s.u100 += usd;
    }
    if (wallet.smart) {
      s.sn++;
      s.su += usd;
      s.sb += b;
    }
    if (wallet.ageDays <= 30) {
      s.fn++;
      s.fu += usd;
      s.fb += b;
    }
    hours.set(h, s);
  };
  const book = (f: DemoFill) => {
    w.fills.push(f);
    add(f.ts, f.m, f.side, f.action === "BUY", f.usd);
    sum(f.ts, f.usd, f.action === "BUY", f.wallet);
  };
  for (const o of orders) for (const f of o) book(f);
  for (let h = hour - HOURLY_DAYS * DAY; h <= hour; h += HOUR) {
    const span = h === hour ? Math.max(60, now - 60 - h) : HOUR;
    const n = Math.round(26 * rhythm(h) * (0.6 + r() * 0.8) * (span / HOUR));
    for (let i = 0; i < n; i++) {
      const f = demoOrder(r, w, h + Math.floor(r() * span)).slice(-1)[0];
      if (f)
        book({
          ...f,
          ts: h + Math.floor(r() * span),
          usd: 2_000 + Math.pow(r(), 3) * 7_500,
        });
    }
  }
  const flow = db.prepare(
    `INSERT OR REPLACE INTO series_flow_1h (ts, market_id, bucket, buy0, sell0, buy1, sell1, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const [key, c] of cell) {
    const [ts, id, bucket] = key.split("|").map(Number);
    flow.run(ts, id, bucket, c.buy0, c.sell0, c.buy1, c.sell1, c.n);
  }
  const site = db.prepare(
    `INSERT OR REPLACE INTO series_flow_hour
       (ts, through, fills, usd, updated_at, buy, fills_10k, usd_10k, buy_10k, fills_50k, usd_50k, buy_50k,
        fills_100k, usd_100k, fills_1m, usd_1m, smart_fills, smart_usd, smart_buy, fresh_fills, fresh_usd, fresh_buy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`,
  );
  for (const [h, s] of hours) {
    const through = h === hour ? now - 60 : h + HOUR;
    const i = Math.round;
    site.run(
      h,
      through,
      s.n,
      i(s.usd),
      through + 30,
      i(s.buy),
      s.n10,
      i(s.u10),
      i(s.b10),
      s.n50,
      i(s.u50),
      i(s.b50),
      s.n100,
      i(s.u100),
      s.sn,
      i(s.su),
      i(s.sb),
      s.fn,
      i(s.fu),
      i(s.fb),
    );
  }
  seedConsensus(db, w);
}

/** Several smart wallets on the same side: the consensus alerts. */
function seedConsensus(db: DB, w: DemoWorld): void {
  const r = demoRandom(13);
  const ins = db.prepare(INSERT_ALERT);
  const state = db.prepare(
    "INSERT OR REPLACE INTO consensus_state (condition_id, outcome, wallet_count, total_usd, last_alert_ts) VALUES (?, ?, ?, ?, ?)",
  );
  for (let i = 0; i < 26; i++) {
    const m = w.markets[Math.floor(Math.pow(r(), 1.5) * 90)];
    const side = r() < 0.55 ? 0 : 1;
    const n = 2 + Math.floor(Math.pow(r(), 2) * 4);
    const ts = Math.round(w.nowSec - 300 - Math.pow(r(), 1.2) * 5 * DAY);
    const price = clamp(
      (side === 0 ? m.price : 1 - m.price) + (r() - 0.6) * 0.05,
      0.04,
      0.96,
    );
    const start = Math.floor(r() * 70);
    const wallets = Array.from({ length: n }, (_, k) => {
      const x = w.wallets[(start + k * 7) % 90];
      return {
        wallet: x.address,
        name: x.name,
        score: x.score,
        netUsd: Math.round(5_000 + r() * 40_000),
        avgPrice: cents(price),
      };
    });
    const total = wallets.reduce((a, x) => a + x.netUsd, 0);
    ins.run(
      "consensus",
      `consensus:${m.conditionId}:${m.outcomes[side]}:${n}`,
      JSON.stringify({
        conditionId: m.conditionId,
        outcome: m.outcomes[side],
        outcomeIndex: side,
        asset: m.tokens[side],
        title: m.title,
        slug: m.slug,
        eventSlug: m.eventSlug,
        walletCount: n,
        totalNetUsd: total,
        avgBuyPrice: Math.round(price * 1000) / 1000,
        firstTs: ts - 2 * HOUR,
        lastTs: ts,
        wallets,
        params: { minWallets: 2, minPerWalletUsd: 5_000, windowSec: DAY },
      }),
      ts,
    );
    state.run(m.conditionId, m.outcomes[side], n, total, ts);
  }
}

/** The smart-money list, its records, holdings, moves and the official boards. */
function seedWallets(db: DB, w: DemoWorld): void {
  const r = demoRandom(14);
  const now = w.nowSec;
  const sw = db.prepare(
    `INSERT OR REPLACE INTO smart_wallets (address, score, realized_pnl, win_rate, roi, volume, consistency, is_whitelist, updated_at, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'leaderboard')`,
  );
  const ws = db.prepare(
    `INSERT OR REPLACE INTO wallet_stats (wallet, win_rate, realized_pnl, roi, settled_count, truncated, markets_traded, fetched_at, economic_pnl, wallet_income, pnl_7d, pnl_30d, pnl_curve)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?, ?)`,
  );
  const age = db.prepare(
    "INSERT OR REPLACE INTO wallet_age (wallet, first_ts, fetched_at) VALUES (?, ?, ?)",
  );
  const pw = db.prepare(
    "INSERT OR REPLACE INTO smart_positions_wallets (wallet, fetched_at, complete, held_at) VALUES (?, ?, 1, ?)",
  );
  const pos = db.prepare(
    `INSERT OR REPLACE INTO smart_positions (wallet, condition_id, outcome_index, outcome, title, slug, event_slug, end_date, name, size, cost_usd, cur_price, value_usd, first_entry_at, last_event_at, mergeable, fetched_at, event_title, group_item_title)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  );
  const readAt = now - 900;
  const lean = new Map(w.markets.map((m) => [m.n, r()]));
  const hedged = new Map<
    string,
    {
      m: DemoMarket;
      side: number;
      wallets: number;
      value: number;
      cost: number;
      size: number;
    }
  >();
  w.wallets.forEach((x, i) => {
    // 31 daily points of profit, ending at the current figure.
    const step = Math.max(1_500, Math.abs(x.pnl) * 0.035);
    const vals = [x.pnl];
    for (let d = 1; d <= 30; d++)
      vals.push(vals[d - 1] - (r() - 0.46) * step * (r() < 0.1 ? 4 : 1));
    const curve = vals
      .map((v, d) => [readAt - HOUR - d * DAY, Math.round(v)])
      .reverse();
    ws.run(
      x.address,
      x.winRate,
      x.pnl,
      cents((r() - 0.25) * 0.5),
      x.settled,
      x.markets,
      now - 3 * HOUR,
      Math.round(x.pnl * 1.03),
      Math.round(x.pnl - vals[7]),
      Math.round(x.pnl - vals[30]),
      JSON.stringify(curve),
    );
    age.run(x.address, Math.round(now - x.ageDays * DAY), now - DAY);
    if (!x.smart) return;
    sw.run(
      x.address,
      x.score,
      x.pnl,
      x.winRate,
      cents(0.04 + r() * 0.35),
      Math.abs(x.pnl) * (8 + r() * 20),
      cents(0.4 + r() * 0.5),
      x.whitelist ? 1 : 0,
      now - 2 * HOUR,
    );
    pw.run(x.address, readAt, readAt);
    const held = new Set<number>();
    for (let k = 3 + Math.floor(r() * 12); k > 0; k--) {
      const m = w.markets[Math.floor(Math.pow(r(), 1.6) * w.markets.length)];
      if (held.has(m.n)) continue;
      held.add(m.n);
      const side = r() < lean.get(m.n)! ? 0 : 1;
      const price =
        side === 0 ? m.price : Math.round((1 - m.price) * 1000) / 1000;
      const value = 900 * Math.pow(1 / Math.max(r(), 0.006), 0.95);
      const size = Math.round(value / Math.max(price, 0.02));
      const avg = clamp(price + (r() - 0.52) * 0.16, 0.02, 0.98);
      const opened = now - Math.round((0.4 + r() * 20) * DAY);
      pos.run(
        x.address,
        m.conditionId,
        side,
        m.outcomes[side],
        m.title,
        m.slug,
        m.eventSlug,
        new Date(m.endSec * 1000).toISOString(),
        x.name,
        size,
        Math.round(size * avg),
        price,
        Math.round(size * price),
        opened,
        Math.min(now - 1_200, opened + Math.round(r() * 3 * DAY)),
        readAt,
        m.eventTitle,
        m.label,
      );
      const key = `${m.n}|${side}`;
      const h = hedged.get(key) ?? {
        m,
        side,
        wallets: 0,
        value: 0,
        cost: 0,
        size: 0,
      };
      h.wallets++;
      h.value += size * price;
      h.cost += size * avg;
      h.size += size;
      hedged.set(key, h);
    }
    void i;
  });

  // The same holdings, one archived day at a time.
  const daily = db.prepare(
    `INSERT OR REPLACE INTO smart_positions_daily (day, condition_id, outcome_index, outcome, title, wallets, value_usd, cost_usd, size, cur_price, hedged, snapshot_ts, event_slug)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  );
  for (const h of hedged.values()) {
    let k = 1;
    const born = h.m.startSec != null ? 2 + r() * 6 : 15 + r() * 60;
    for (let d = 0; d < Math.min(born, 60); d++) {
      const ts = now - d * DAY;
      daily.run(
        utcDay(ts),
        h.m.conditionId,
        h.side,
        h.m.outcomes[h.side],
        h.m.title,
        Math.max(1, Math.round(h.wallets * k)),
        Math.round(h.value * k),
        Math.round(h.cost * k),
        Math.round(h.size * k),
        h.side === 0 ? h.m.price : 1 - h.m.price,
        ts,
        h.m.eventSlug,
      );
      k = clamp(k * (0.97 + (r() - 0.45) * 0.08), 0.1, 1.3);
    }
  }

  // What the wallets changed in the last 30 hours.
  const move = db.prepare(
    `INSERT OR REPLACE INTO smart_position_moves (ts, prev_ts, wallet, condition_id, outcome_index, kind, size_before, size_after, cost_before, cost_after, price, usd, outcome, title, slug, event_slug, end_date, name, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (let h = floorTo(readAt, HOUR); h > readAt - 30 * HOUR; h -= HOUR) {
    const ts = Math.min(readAt, h + 900);
    for (let k = 2 + Math.floor(r() * 7); k > 0; k--) {
      const x = w.wallets[Math.floor(Math.pow(r(), 1.3) * 90)];
      const m = w.markets[Math.floor(Math.pow(r(), 1.6) * w.markets.length)];
      const side = r() < 0.55 ? 0 : 1;
      const price = side === 0 ? m.price : 1 - m.price;
      const kind = ["open", "add", "add", "reduce", "exit"][
        Math.floor(r() * 5)
      ];
      const usd = Math.round(1_500 * Math.pow(1 / Math.max(r(), 0.01), 0.95));
      const size = Math.round(usd / Math.max(price, 0.02));
      const before = kind === "open" ? 0 : Math.round(size * (1 + r() * 2));
      const after =
        kind === "exit"
          ? 0
          : kind === "reduce"
            ? before - Math.round(size * 0.8)
            : before + size;
      move.run(
        ts,
        ts - HOUR,
        x.address,
        m.conditionId,
        side,
        kind,
        before,
        Math.max(0, after),
        Math.round(before * price),
        Math.round(Math.max(0, after) * price),
        price,
        usd,
        m.outcomes[side],
        m.title,
        m.slug,
        m.eventSlug,
        new Date(m.endSec * 1000).toISOString(),
        x.name,
        kind === "exit" ? ts : null,
      );
    }
  }

  const board = db.prepare(
    "INSERT OR REPLACE INTO official_board (period, rank, wallet, name, pnl, volume, read_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const scale = { day: 30_000, week: 140_000, month: 520_000, all: 3_800_000 };
  for (const [period, top] of Object.entries(scale)) {
    const order = [...w.wallets].sort(() => r() - 0.5).slice(0, 100);
    order.forEach((x, i) => {
      const pnl = Math.round(
        top * Math.pow(100 / (i + 1), 0.55) * 0.12 * (0.94 + r() * 0.1),
      );
      board.run(
        period,
        i + 1,
        x.address,
        x.name,
        pnl,
        Math.round(pnl * (6 + r() * 25)),
        now - 240,
      );
    });
  }
}

/** Finished markets: graded alerts, published signals and wiped-out losers. */
function seedHistory(db: DB, w: DemoWorld): void {
  const r = demoRandom(15);
  const now = w.nowSec;
  const alert = db.prepare(INSERT_ALERT);
  const outcome = db.prepare(INSERT_OUTCOME);
  const cat = db.prepare(
    "INSERT OR IGNORE INTO event_category (event_slug, category, subcategory, fetched_at) VALUES (?, ?, ?, ?)",
  );
  for (const m of w.markets)
    cat.run(m.eventSlug, m.category, m.subcategory, now - HOUR);

  const teams = w.markets.filter(
    (m) =>
      m.startSec != null &&
      m.title.includes(" vs. ") &&
      !m.title.includes("O/U"),
  );
  const topics = w.markets.filter((m) => m.startSec == null);
  interface Past {
    cid: string;
    slug: string;
    title: string;
    category: string;
    sub: string | null;
    outcomes: [string, string];
    close: number;
    q: number;
    won0: boolean;
  }
  const past: Past[] = Array.from({ length: 620 }, (_, i) => {
    const src =
      r() < 0.62 ? teams[i % teams.length] : topics[i % topics.length];
    const close = Math.round(now - 1_500 - Math.pow(r(), 1.25) * 88 * DAY);
    const q = clamp(0.06 + r() * 0.88, 0.05, 0.95);
    const slug = `demo-past-${i + 1}-${src.eventSlug.slice(5, 45)}`;
    cat.run(slug, src.category, src.subcategory, now - HOUR);
    return {
      cid: `0xde30${"ff"}${(i + 1).toString(16).padStart(58, "0")}`,
      slug,
      title: src.title,
      category: src.category,
      sub: src.subcategory,
      outcomes: src.outcomes,
      close,
      q,
      won0: r() < q,
    };
  });
  // Follow-up prices drift the way the market finally went, only a little.
  const later = (price: number, won: boolean, k: number): number =>
    Math.round(
      clamp(price + (won ? 1 : -1) * k * r() + (r() - 0.5) * 0.02, 0.01, 0.99) *
        1000,
    ) / 1000;
  const grade = (
    id: number | bigint,
    price: number,
    won: boolean,
    ts: number,
    resolved: boolean,
  ) => {
    const old = now - ts;
    outcome.run(
      id,
      later(price, won, 0.004),
      later(price, won, 0.008),
      later(price, won, 0.012),
      later(price, won, 0.01),
      old > HOUR ? later(price, won, 0.02) : null,
      old > DAY ? later(price, won, 0.05) : null,
      resolved ? 1 : 0,
      resolved ? (won ? 1 : 0) : null,
      resolved ? (won ? 1 : 0) : null,
      now - 600,
    );
  };
  for (const [i, p] of past.entries()) {
    for (let k = 1 + Math.floor(r() * 4); k > 0; k--) {
      const side = r() < 0.5 ? 0 : 1;
      const smart = r() < 0.6;
      const x = smart
        ? w.wallets[Math.floor(r() * 90)]
        : w.wallets[90 + Math.floor(r() * 80)];
      const price =
        Math.round(
          clamp((side === 0 ? p.q : 1 - p.q) + (r() - 0.5) * 0.05, 0.03, 0.97) *
            1000,
        ) / 1000;
      const won = side === 0 ? p.won0 : !p.won0;
      const ts = Math.round(p.close - (0.05 + r() * 2.5) * DAY);
      const usd = 10_000 * Math.pow(1 / Math.max(r(), 0.02), 0.7);
      const group = r() < 0.14;
      const base = {
        conditionId: p.cid,
        title: p.title,
        slug: p.slug,
        eventSlug: p.slug,
        outcome: p.outcomes[side],
        outcomeIndex: side,
        asset: `9100${i}${side}`,
      };
      const res = group
        ? alert.run(
            "consensus",
            `consensus:${p.cid}:${p.outcomes[side]}:3`,
            JSON.stringify({
              ...base,
              avgBuyPrice: price,
              lastTs: ts,
              firstTs: ts - HOUR,
              walletCount: 3,
              totalNetUsd: Math.round(usd * 2),
              wallets: [],
            }),
            ts,
          )
        : alert.run(
            smart ? "smart" : "large",
            `demo-past:${i}:${k}`,
            JSON.stringify({
              ...base,
              proxyWallet: x.address,
              name: x.name ?? "",
              side: "BUY",
              price,
              size: cents(usd / price),
              timestamp: ts,
              transactionHash: TX(r),
            }),
            ts,
          );
      if (res.changes) grade(res.lastInsertRowid, price, won, ts, true);
    }
  }
  // Alerts on open markets have follow-up prices but no result yet.
  const open = db
    .prepare(
      `SELECT a.id, a.payload, a.created_at AS ts FROM alerts a LEFT JOIN alert_outcomes o ON o.alert_id = a.id
        WHERE o.alert_id IS NULL AND a.created_at < ?`,
    )
    .all(now - 1_000) as { id: number; payload: string; ts: number }[];
  for (const a of open) {
    const d = JSON.parse(a.payload) as { price?: number; avgBuyPrice?: number };
    grade(a.id, d.price ?? d.avgBuyPrice ?? 0.5, r() < 0.5, a.ts, false);
  }

  // Published signals of the public strategies, settled like the alerts above.
  const strategies = db
    .prepare("SELECT id, name FROM follow_strategies")
    .all() as { id: number; name: string }[];
  const counts: Record<string, number> = {
    精英共识: 130,
    首发共识: 90,
    巨鲸: 110,
    一边倒分歧: 60,
    分歧解除: 34,
    超级巨鲸: 22,
  };
  const signal = db.prepare(
    `INSERT OR IGNORE INTO strategy_signals (strategy_id, condition_id, outcome, outcome_index, asset, title, slug, event_slug, formation_ts, reference_price, wallet_count, total_net_usd, entry_price, size_usd, emitted_at, settled, settled_ts, exit_price, won, realized_pnl)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 500, ?, ?, ?, ?, ?, ?)`,
  );
  const delivered = db.prepare(
    "INSERT OR IGNORE INTO signal_deliveries (signal_id, event, channel, delivered_at, status) VALUES (?, 'entry', 'tg_paid', ?, 'sent')",
  );
  // Pushing is on for the published ones. The engine that would send is not running.
  const publish = db.prepare(
    "UPDATE follow_strategies SET push_enabled = 1 WHERE id = ?",
  );
  for (const s of strategies) {
    if (counts[s.name]) publish.run(s.id);
    // Wins minus what the prices promised. Kept near zero, so that no strategy
    // looks good or bad by the luck of a small sample.
    let excess = 0;
    for (let k = counts[s.name] ?? 0; k > 0; k--) {
      const live = r() < 0.08;
      const p = past[Math.floor(r() * past.length)];
      const pickLoser = excess > 0 ? r() < 0.75 : r() < 0.25;
      const side = live ? (r() < 0.5 ? 0 : 1) : p.won0 === pickLoser ? 1 : 0;
      const m = w.markets[Math.floor(r() * 80)];
      const price =
        Math.round(
          clamp(
            live
              ? side === 0
                ? m.price
                : 1 - m.price
              : side === 0
                ? p.q
                : 1 - p.q,
            0.05,
            0.95,
          ) * 1000,
        ) / 1000;
      const at = Math.round(
        live ? now - r() * 2 * DAY : p.close - (0.1 + r() * 3) * DAY,
      );
      const won = side === 0 ? p.won0 : !p.won0;
      const res = signal.run(
        s.id,
        live ? m.conditionId : p.cid,
        (live ? m : p).outcomes[side],
        side,
        live ? m.tokens[side] : null,
        live ? m.title : p.title,
        live ? m.slug : p.slug,
        live ? m.eventSlug : p.slug,
        at - 60,
        price,
        2 + Math.floor(r() * 4),
        Math.round(20_000 + r() * 120_000),
        price,
        at,
        live ? 0 : 1,
        live ? null : p.close,
        live ? null : won ? 1 : 0,
        live ? null : won ? 1 : 0,
        live ? null : cents((won ? 1 / price - 1 : -1) * 500),
      );
      if (!res.changes) continue;
      delivered.run(res.lastInsertRowid, at + 5);
      if (!live) excess += (won ? 1 : 0) - price;
    }
  }

  // The losing side of every market that closed in the last ten days.
  const wipe = db.prepare(
    `INSERT OR REPLACE INTO settle_wipeout (condition_id, closed_at, read_at, slug, title, event_slug, event_title, loser, loser_name, winner_name, neg_risk, vol, holders, capped, shares, cost, cost_holders, cost_shares)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const loser = db.prepare(
    "INSERT OR REPLACE INTO settle_wipeout_loser (closed_at, wipeout_id, rank, wallet, shares, cost, both_sides) VALUES (?, ?, ?, ?, ?, ?, 0)",
  );
  for (const p of past) {
    if (p.close < now - 10 * DAY) continue;
    const lost = p.won0 ? 1 : 0;
    const price = lost === 0 ? p.q : 1 - p.q;
    const holders = 8 + Math.floor(r() * 92);
    const cost = Math.round(4_000 + Math.pow(r(), 3) * 420_000);
    const shares = Math.round(cost / price);
    const res = wipe.run(
      p.cid,
      p.close,
      p.close + 240,
      p.slug,
      p.title,
      p.slug,
      p.title,
      lost,
      p.outcomes[lost],
      p.outcomes[1 - lost],
      Math.round(cost * (3 + r() * 9)),
      holders,
      holders >= 98 ? 1 : 0,
      shares,
      cost,
      holders,
      shares,
    );
    let left = cost;
    for (let k = 1; k <= 10; k++) {
      const c = Math.round(left * (0.2 + r() * 0.3));
      left -= c;
      loser.run(
        p.close,
        res.lastInsertRowid,
        k,
        w.wallets[Math.floor(r() * w.wallets.length)].address,
        Math.round(c / price),
        c,
      );
    }
  }
}

/** Daily totals per market for the volume history, category and pulse pages. */
function seedDaily(db: DB, w: DemoWorld): void {
  const r = demoRandom(16);
  const ins = db.prepare(
    `INSERT OR REPLACE INTO market_daily
       (day, condition_id, title, slug, event_slug, category, subcategory, trades, volume_usd, wallet_count, top_outcome, one_sided,
        small_usd, small_net_usd, small_top_outcome, whale_usd, whale_net_usd, whale_top_outcome, price_first, price_last, covered_from_sec, truncated, max_fill_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  );
  const today = floorTo(w.nowSec, DAY);
  for (const m of w.markets) {
    let p = m.price;
    const days = m.startSec != null ? 6 : 90;
    for (let d = 1; d <= days; d++) {
      const t0 = today - d * DAY;
      const weekend = [0, 6].includes(new Date(t0 * 1000).getUTCDay());
      const v = Math.round(
        m.vol24 *
          0.5 *
          Math.exp(-d / 70) *
          (weekend ? 1.3 : 1) *
          (0.4 + r() * 1.2),
      );
      const p1 = p;
      p = clamp(p + (r() - 0.5) * 0.05, 0.02, 0.98);
      if (v < 2_000) continue;
      const small = Math.round(v * (0.3 + r() * 0.15));
      const whale = Math.round(v * (0.2 + r() * 0.2));
      const against = r() < 0.1;
      const top = r() < p1 ? 0 : 1;
      ins.run(
        utcDay(t0),
        m.conditionId,
        m.title,
        m.slug,
        m.eventSlug,
        m.category,
        m.subcategory,
        Math.max(1, Math.round(v / 8_000)),
        v,
        Math.max(1, Math.round(v / 14_000)),
        m.outcomes[top],
        cents(0.5 + r() * 0.5),
        small,
        Math.round(small * (0.1 + r() * 0.5)),
        m.outcomes[top],
        whale,
        Math.round(whale * (0.2 + r() * 0.6)),
        m.outcomes[against ? 1 - top : top],
        p,
        p1,
        t0,
        Math.round(v * (0.1 + r() * 0.2)),
      );
    }
  }
}

/** Endgame quotes, neg-risk sums, split-buying tiers and settlement risk. */
/** Three whale stories: one that won, one that lost, and today's, still open. */
function seedStories(db: DB, w: DemoWorld): void {
  const r = demoRandom(71);
  const day = floorTo(w.nowSec, DAY);
  const plans = [
    { back: 0, fills: 36, usd: 412_000, result: null },
    { back: 1, fills: 14, usd: 168_000, result: 0 },
    { back: 3, fills: 22, usd: 236_000, result: 1 },
  ];
  const used = new Set<string>();
  for (const [i, p] of plans.entries()) {
    const m = w.markets.find(
      (x) =>
        !used.has(x.eventSlug) &&
        x.price > 0.3 &&
        x.price < 0.7 &&
        !/-updown-/.test(x.slug),
    );
    if (!m) return;
    used.add(m.eventSlug);
    const wallet = w.wallets[7 + i * 11];
    const start = day - p.back * DAY - 6 * HOUR;
    const weights = Array.from({ length: p.fills }, () => 0.3 + r() ** 3 * 4);
    const all = weights.reduce((s, x) => s + x, 0);
    const rows = weights.map((x, k): [number, number, number] => [
      start + Math.round(k * 95 + r() * 60),
      Math.round((x / all) * p.usd),
      Math.round((m.price - 0.015 + (k / p.fills) * 0.02) * 1000) / 1000,
    ]);
    const usd = rows.reduce((s, x) => s + x[1], 0);
    const shares = rows.reduce((s, x) => s + x[1] / x[2], 0);
    const prices = rows.map((x) => x[2]);
    const name = storyDay(day - p.back * DAY);
    insertStory(
      db,
      name,
      {
        v: 1,
        wallet: wallet.address,
        conditionId: m.conditionId,
        outcome: m.outcomes[0],
        outcomeIndex: 0,
        title: m.title,
        slug: m.slug,
        eventSlug: m.eventSlug,
        category: m.category,
        subcategory: m.subcategory,
        usd,
        shares,
        vwap: usd / shares,
        fills: rows.length,
        firstTs: rows[0][0],
        lastTs: rows[rows.length - 1][0],
        maxFillUsd: Math.max(...rows.map((x) => x[1])),
        minPrice: Math.min(...prices),
        maxPrice: Math.max(...prices),
        smart: wallet.smart,
        walletPnl: wallet.pnl,
        walletMarkets: wallet.markets,
        rows,
      },
      day - p.back * DAY + HOUR,
      "published",
    );
    if (p.result != null)
      db.prepare(
        "UPDATE whale_stories SET result = ?, result_price = ? WHERE day = ?",
      ).run(p.result ? "won" : "lost", p.result, name);
  }
}

function seedBoards(db: DB, w: DemoWorld): void {
  const r = demoRandom(17);
  const now = w.nowSec;
  const book = db.prepare(
    "UPDATE market_latest SET book_at = ?, book_side = ?, book_ask = ?, book_ask_usd = ?, book_depth_usd = ? WHERE condition_id = ?",
  );
  for (const m of w.markets) {
    const lead = Math.max(m.price, 1 - m.price);
    if (lead < 0.9) continue;
    const depth = Math.round(m.liquidity * (0.05 + r() * 0.2));
    book.run(
      now - 240,
      m.price >= 0.5 ? 0 : 1,
      Math.min(0.998, lead + 0.004),
      Math.round(depth * 0.3),
      depth,
      m.conditionId,
    );
  }
  const sum = db.prepare(
    `INSERT OR REPLACE INTO neg_risk_sum (event_slug, grp, read_at, title, augmented, markets, quoted, inactive, mid, ask, bid, fee_ask, fee_bid, lead_label, lead_price, vol24, oi, end_ts)
     VALUES (?, 'all', ?, ?, 0, ?, ?, 0, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`,
  );
  const groups = new Map<string, DemoMarket[]>();
  for (const m of w.markets)
    if (m.negRisk)
      groups.set(m.eventSlug, [...(groups.get(m.eventSlug) ?? []), m]);
  for (const [slug, ms] of groups) {
    const mid = ms.reduce((a, m) => a + m.price, 0);
    const lead = ms.reduce((a, m) => (m.price > a.price ? m : a));
    const vol = ms.reduce((a, m) => a + m.vol24, 0);
    sum.run(
      slug,
      now - 300,
      ms[0].eventTitle,
      ms.length,
      ms.length,
      mid,
      mid + 0.005 * ms.length,
      mid - 0.005 * ms.length,
      lead.label,
      lead.price,
      vol,
      vol * 3,
      ms[0].endSec,
    );
  }
  const accum = db.prepare(
    `INSERT INTO accum_alerts (wallet, condition_id, outcome_index, outcome, asset, title, slug, event_slug, tier_usd, exposure_usd, buy_usd, sell_usd, buy_count, max_buy_usd, avg_buy_price, price_at, first_ts, last_ts, wallet_status, window_sec, floor_usd, rule_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 21600, 2000, 1, ?)`,
  );
  const tiers = [25_000, 50_000, 100_000, 250_000];
  for (let i = 0; i < 48; i++) {
    const x = w.wallets[Math.floor(r() * w.wallets.length)];
    const m = w.markets[Math.floor(Math.pow(r(), 1.5) * w.markets.length)];
    const side = r() < 0.55 ? 0 : 1;
    const usd = Math.round(25_000 * Math.exp(Math.pow(r(), 2) * 2.7));
    const n = 3 + Math.floor(r() * 11);
    const ts = Math.round(now - 200 - Math.pow(r(), 1.3) * 7 * DAY);
    const price =
      Math.round(
        clamp(
          (side === 0 ? m.price : 1 - m.price) + (r() - 0.5) * 0.04,
          0.03,
          0.97,
        ) * 1000,
      ) / 1000;
    accum.run(
      x.address,
      m.conditionId,
      side,
      m.outcomes[side],
      m.tokens[side],
      m.title,
      m.slug,
      m.eventSlug,
      tiers.filter((t) => usd >= t).pop(),
      usd,
      usd,
      n,
      Math.round((usd / n) * 1.7),
      price,
      clamp(price + 0.004, 0.01, 0.99),
      ts - Math.round((0.4 + r() * 5) * HOUR),
      ts,
      x.whitelist ? "whitelist" : x.smart ? "pool" : "none",
      ts,
    );
  }
}

/** Loops whose last pass the status page and /api/health look at. */
const LOOPS = [
  "alert",
  "consensus",
  "outcome_backfill",
  "delivery",
  "market_daily",
  "updown_sim",
  "orders",
];

/** Marks every loop as having just run and the snapshot as fresh. */
export function touchDemo(db: DB, nowSec: number): void {
  const beat = db.prepare(
    `INSERT INTO heartbeats (loop, last_ts, day, cycles, max_gap_sec) VALUES (?, ?, ?, 1, 0)
     ON CONFLICT(loop) DO UPDATE SET last_ts = excluded.last_ts,
       cycles = CASE WHEN day = excluded.day THEN cycles + 1 ELSE 1 END, day = excluded.day`,
  );
  const set = db.prepare(
    "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
  );
  for (const loop of LOOPS) beat.run(loop, nowSec, utcDay(nowSec));
  const hour = floorTo(nowSec, HOUR);
  set.run("series_rolled_hour", String(hour - HOUR));
  set.run("wipeout_run_at", String(nowSec - 30));
  set.run("wipeout_cursor", String(nowSec - 30));
  set.run(STATUS_KEY, JSON.stringify(launchFeed(db, nowSec)));
}

/** The state the new-markets connection would report; /new calls it stale after five minutes. */
function launchFeed(db: DB, nowSec: number): NewMarketsRunStatus {
  const { n, last } = db
    .prepare("SELECT COUNT(*) AS n, MAX(first_seen) AS last FROM new_markets")
    .get() as { n: number; last: number | null };
  const started = db
    .prepare("SELECT value FROM config WHERE key = 'engine_started_at'")
    .get() as { value: string } | undefined;
  return {
    connected: true,
    startedAtMs: started ? Number(started.value) * 1000 : null,
    msgs: n,
    parsed: n,
    skipped: 0,
    newMarkets: n,
    resolved: 0,
    quotes: 0,
    reconnects: 0,
    errors: 0,
    subscribed: 1,
    lastMsgMs: nowSec * 1000,
    lastNewMarketMs: last == null ? null : last * 1000,
    lastResolvedMs: null,
    lastClose: null,
    at: nowSec,
    stored: n,
    shortSkipped: 0,
    tracked: 0,
    pathSkipped: 0,
    settleNudges: 0,
    wipeoutWakes: 0,
  };
}

/** Builds the whole demo in one transaction. The database must be empty. */
export function seedDemo(db: DB, nowSec: number): DemoWorld {
  const w = demoWorld(nowSec);
  const set = db.prepare(
    "INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)",
  );
  db.transaction(() => {
    seedMarkets(db, w);
    seedLaunches(db, w);
    seedWallets(db, w);
    seedWhales(db, w);
    seedHistory(db, w);
    seedDaily(db, w);
    seedBoards(db, w);
    seedStories(db, w);
    const hour = floorTo(nowSec, HOUR);
    set.run("engine_started_at", String(nowSec - 6 * DAY));
    set.run("series_first_hour", String(hour - HOURLY_DAYS * DAY));
    set.run("series_vol_backfilled", "1");
    set.run("wipeout_since", String(nowSec - 30 * DAY));
    touchDemo(db, nowSec);
  })();
  return w;
}

/** One minute of demo time: loops beat, and now and then a whale trades. */
export function tickDemo(db: DB, w: DemoWorld, nowSec: number): void {
  const r = demoRandom(nowSec);
  db.transaction(() => {
    touchDemo(db, nowSec);
    if (r() < 0.45) {
      const order = demoOrder(r, w, nowSec - 20);
      writeOrder(db, order);
      w.fills.push(...order);
    }
    const slot = demoSlot(nowSec);
    const newest = db
      .prepare("SELECT MAX(ts) AS t FROM series_sweep")
      .get() as { t: number | null };
    if (newest.t != null && newest.t >= slot) return;
    // A new 5-minute snapshot: every price moves a little.
    const latest = db.prepare(
      `UPDATE market_latest SET seen_at = ?, price = ?, price1 = ?, last_trade = ?, bid = ?, ask = ?, oi_at = ? WHERE condition_id = ?`,
    );
    const m5 = db.prepare(
      `INSERT OR REPLACE INTO series_market_5m (ts, market_id, price, spread, liq, vol)
       SELECT ?, market_id, ?, ?, liq, vol FROM series_market_5m WHERE market_id = ? AND ts = ?`,
    );
    for (const m of demoMarkets(w)) {
      if (r() < 0.5 && m.price > 0.04 && m.price < 0.96)
        m.price =
          Math.round(clamp(m.price + (r() - 0.5) * 0.008, 0.03, 0.97) * 1000) /
          1000;
      latest.run(
        slot + 20,
        m.price,
        Math.round((1 - m.price) * 1000) / 1000,
        m.price,
        Math.round((m.price - 0.005) * 1000) / 1000,
        Math.round((m.price + 0.005) * 1000) / 1000,
        nowSec - 900,
        m.conditionId,
      );
      if (newest.t != null) m5.run(slot, px(m.price), 100, m.n, newest.t);
    }
    db.prepare(
      `INSERT OR REPLACE INTO series_sweep (ts, started_at, ms, pages, listed, stored, complete, error) VALUES (?, ?, 4000, 1, ?, ?, 1, NULL)`,
    ).run(slot, slot + 2, w.markets.length, w.markets.length);
    db.prepare(
      "UPDATE smart_positions_wallets SET fetched_at = ?, held_at = ?",
    ).run(nowSec - 300, nowSec - 300);
    db.prepare("UPDATE smart_positions SET fetched_at = ?").run(nowSec - 300);
    db.prepare("UPDATE official_board SET read_at = ?").run(nowSec - 120);
    const g = floorTo(nowSec - 120, 600);
    db.prepare(
      "INSERT OR IGNORE INTO series_global (ts, oi, pusd, read_at) SELECT ?, oi, pusd, ? FROM series_global ORDER BY ts DESC LIMIT 1",
    ).run(g, nowSec);
  })();
}
