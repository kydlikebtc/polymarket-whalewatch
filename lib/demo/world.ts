// The invented world behind demo mode (WHALEWATCH_DEMO=1): events, markets and
// wallets that do not exist, laid out relative to the moment the demo starts.
//
// Everything is made up on purpose. A demo that attached invented trades to
// real markets or real wallets would be a false record about them, so teams,
// countries, coins and people here are fictional and every slug starts with
// "demo-". Titles stay in English, as on Polymarket.
//
// Pure: same `nowSec` in, same world out. No clock, no database, no network.

export const DEMO_SLUG_PREFIX = "demo-";
const HOUR = 3_600;
const DAY = 86_400;

/** Small deterministic generator; each caller seeds its own stream. */
export function demoRandom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface DemoMarket {
  /** 1-based; also series_market.id. */
  n: number;
  conditionId: string;
  slug: string;
  title: string;
  /** Short name inside a multi-outcome event ("Ada Quill"). */
  label: string | null;
  eventSlug: string;
  eventTitle: string;
  category: string;
  subcategory: string | null;
  outcomes: [string, string];
  tokens: [string, string];
  /** Price of outcome 0 right now. */
  price: number;
  vol24: number;
  liquidity: number;
  endSec: number;
  startSec: number | null;
  negRisk: boolean;
}

/** A market that opened during the last days, for the new-markets page. */
export interface DemoLaunch extends DemoMarket {
  openedSec: number;
  /** Price of outcome 0 when it opened. */
  openPrice: number;
  /** How many large trades it saw soon after opening. */
  whales: number;
}

export interface DemoWallet {
  address: string;
  name: string | null;
  /** On the smart-money list. */
  smart: boolean;
  whitelist: boolean;
  score: number;
  pnl: number;
  winRate: number;
  settled: number;
  markets: number;
  /** Days since the wallet's first trade. */
  ageDays: number;
}

/** One fill of an invented whale order. */
export interface DemoFill {
  wallet: DemoWallet;
  m: DemoMarket;
  /** Index of the outcome traded. */
  side: 0 | 1;
  action: "BUY" | "SELL";
  usd: number;
  price: number;
  ts: number;
  tx: string;
}

export interface DemoWorld {
  nowSec: number;
  markets: DemoMarket[];
  /** Kept apart from `markets`, so nothing trades or holds them before they opened. */
  launches: DemoLaunch[];
  wallets: DemoWallet[];
  /** Everything the demo has traded so far; lib/demo/seed.ts fills it. */
  fills: DemoFill[];
}

export const demoMarkets = (w: DemoWorld): DemoMarket[] => [
  ...w.markets,
  ...w.launches,
];

const hex = (r: () => number, len: number): string => {
  let out = "";
  while (out.length < len)
    out += Math.floor(r() * 0x1_0000_0000)
      .toString(16)
      .padStart(8, "0");
  return out.slice(0, len);
};

const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const round = (x: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(x * k) / k;
};

const TEAMS: Record<string, string[]> = {
  "Coastal Basketball": [
    "Harbor Gulls",
    "Northport Herons",
    "Calder Foxes",
    "Saltmarsh Kings",
    "Pine Ridge Owls",
    "Lakemoor Stags",
    "Redcliff Rams",
    "Bayview Comets",
    "Ironvale Bulls",
    "Westmere Jets",
  ],
  "Meridian Football": [
    "Ashford United",
    "Riverton City",
    "Oakhaven Rovers",
    "Stonebridge Athletic",
    "Greywater Town",
    "Eastmoor Wanderers",
    "Kingsferry Albion",
    "Millbrook Rangers",
  ],
  "Glacier Hockey": [
    "Frostgate Wolves",
    "Timberline Bears",
    "Silver Bay Pike",
    "Highpass Rockets",
    "Snowfield Lynx",
    "Copper Hill Moose",
  ],
};

const SMART_NAMES = [
  "quietwhale",
  "tide-table",
  "MeridianDesk",
  "northstar_7",
  "saltandsteel",
  "KelpForest",
  "longtail.demo",
  "harbormaster",
  "slowriver",
  "BlueHour",
];

interface EventSpec {
  title: string;
  category: string;
  sub: string | null;
  /** Seconds from now until the event ends. */
  endIn: number;
  /** Sports: kickoff, seconds from now. */
  startIn?: number;
  /** 24 h volume of the whole event, USD. */
  vol: number;
  negRisk?: boolean;
  markets: {
    title: string;
    label?: string;
    outcomes?: [string, string];
    price: number;
    share: number;
  }[];
}

const dateLabel = (sec: number): string =>
  new Date(sec * 1000).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

function gameEvents(nowSec: number, r: () => number): EventSpec[] {
  const out: EventSpec[] = [];
  for (const [league, teams] of Object.entries(TEAMS)) {
    // Three rounds: today, tomorrow and later this week.
    for (let round_ = 0; round_ < 4; round_++) {
      for (let i = 0; i + 1 < teams.length; i += 2) {
        const a = teams[(i + round_ * 3) % teams.length];
        const b = teams[(i + round_ * 3 + 1) % teams.length];
        const startIn = Math.round(
          (round_ * 22 + 2 + r() * 18) * HOUR + (r() < 0.12 ? -3 * HOUR : 0),
        );
        const p = round(0.28 + r() * 0.44, 3);
        const line = Math.round(2 + r() * 9) + 0.5;
        const hockey = league === "Glacier Hockey";
        const football = league === "Meridian Football";
        const total =
          (hockey || football
            ? Math.round(2 + r() * 4)
            : Math.round(205 + r() * 30)) + 0.5;
        out.push({
          title: `${a} vs. ${b}`,
          category: "Sports",
          sub: football ? "Soccer" : hockey ? "Hockey" : "Basketball",
          startIn,
          endIn: startIn + 3 * HOUR,
          vol:
            30_000 *
            Math.pow(1 / Math.max(r(), 0.01), 0.75) *
            (round_ === 0 ? 3 : 1),
          markets: [
            { title: `${a} vs. ${b}`, outcomes: [a, b], price: p, share: 0.72 },
            {
              title: `Spread: ${a} (-${football || hockey ? 1.5 : line})`,
              outcomes: [a, b],
              price: round(
                Math.min(0.9, Math.max(0.08, p - 0.04 - r() * 0.1)),
                3,
              ),
              share: 0.18,
            },
            {
              title: `${a} vs. ${b}: O/U ${total}`,
              outcomes: ["Over", "Under"],
              price: round(0.42 + r() * 0.16, 3),
              share: 0.1,
            },
          ],
        });
      }
    }
  }
  return out;
}

/** One question, several mutually exclusive answers whose prices sum to about 1. */
function choice(
  spec: Omit<EventSpec, "markets" | "negRisk"> & {
    question: (label: string) => string;
    options: [string, number][];
  },
): EventSpec {
  const { question, options, ...rest } = spec;
  return {
    ...rest,
    negRisk: true,
    markets: options.map(([label, price]) => ({
      title: question(label),
      label,
      price,
      share: 0.35 / options.length + price * 0.65,
    })),
  };
}

function longEvents(nowSec: number): EventSpec[] {
  const at = (days: number) => dateLabel(nowSec + days * DAY);
  const yes = (
    title: string,
    category: string,
    sub: string | null,
    days: number,
    vol: number,
    price: number,
  ): EventSpec => ({
    title,
    category,
    sub,
    endIn: days * DAY,
    vol,
    markets: [{ title, price, share: 1 }],
  });
  const ladder = (
    coin: string,
    unit: number,
    now: number,
    days: number,
    vol: number,
  ): EventSpec => ({
    title: `${coin} above ___ on ${at(days)}?`,
    category: "Crypto",
    sub: coin,
    endIn: days * DAY,
    vol,
    markets: [-3, -2, -1, 0, 1, 2, 3].map((k) => {
      const strike = now + k * unit;
      const p =
        1 / (1 + Math.exp((k * 1.15) / Math.sqrt(Math.max(1, days / 3))));
      return {
        title: `${coin} above $${strike.toLocaleString("en-US")} on ${at(days)}?`,
        label: `$${strike.toLocaleString("en-US")}`,
        price: round(Math.min(0.97, Math.max(0.03, p)), 3),
        share: 0.08 + 0.1 * (3 - Math.abs(k)),
      };
    }),
  });
  return [
    choice({
      title: "Norland presidential election winner",
      category: "Politics",
      sub: "Elections",
      endIn: 74 * DAY,
      vol: 2_900_000,
      question: (l) => `Will ${l} win the Norland presidential election?`,
      options: [
        ["Ada Quill", 0.46],
        ["Tomas Brandt", 0.31],
        ["Ines Calloway", 0.14],
        ["Rowan Pike", 0.06],
        ["Someone else", 0.03],
      ],
    }),
    choice({
      title: "Coastal Basketball champion",
      category: "Sports",
      sub: "Basketball",
      endIn: 160 * DAY,
      vol: 1_350_000,
      question: (l) => `Will the ${l} win the Coastal Basketball title?`,
      options: [
        ["Harbor Gulls", 0.29],
        ["Calder Foxes", 0.21],
        ["Saltmarsh Kings", 0.17],
        ["Lakemoor Stags", 0.12],
        ["Bayview Comets", 0.09],
        ["Redcliff Rams", 0.07],
        ["Westmere Jets", 0.04],
      ],
    }),
    choice({
      title: "Meridian Football league winner",
      category: "Sports",
      sub: "Soccer",
      endIn: 140 * DAY,
      vol: 980_000,
      question: (l) => `Will ${l} win the Meridian Football league?`,
      options: [
        ["Ashford United", 0.38],
        ["Kingsferry Albion", 0.27],
        ["Riverton City", 0.2],
        ["Oakhaven Rovers", 0.09],
        ["Stonebridge Athletic", 0.05],
      ],
    }),
    choice({
      title: "Harbor Film Awards: Best Picture",
      category: "Culture",
      sub: "Awards",
      endIn: 52 * DAY,
      vol: 410_000,
      question: (l) => `Will ${l} win Best Picture at the Harbor Film Awards?`,
      options: [
        ["The Lighthouse Keeper", 0.41],
        ["Paper Rivers", 0.26],
        ["Nine Winters", 0.18],
        ["Afterglow", 0.1],
        ["Small Hours", 0.04],
      ],
    }),
    choice({
      title: "Norland central bank decision next month",
      category: "Economy",
      sub: "Rates",
      endIn: 33 * DAY,
      vol: 1_720_000,
      question: (l) => `Norland central bank: ${l} next month?`,
      options: [
        ["No change", 0.63],
        ["25 bps cut", 0.29],
        ["50 bps cut", 0.05],
        ["Any hike", 0.03],
      ],
    }),
    choice({
      title: `Highest temperature in Harbor City on ${at(1)}?`,
      category: "Weather",
      sub: null,
      endIn: 30 * HOUR,
      vol: 145_000,
      question: (l) =>
        `Will the highest temperature in Harbor City be ${l} on ${at(1)}?`,
      options: [
        ["44°F or below", 0.08],
        ["45–46°F", 0.21],
        ["47–48°F", 0.37],
        ["49–50°F", 0.23],
        ["51°F or above", 0.1],
      ],
    }),
    choice({
      title: "Which lab ships the top-rated model this quarter?",
      category: "Tech",
      sub: "AI",
      endIn: 60 * DAY,
      vol: 690_000,
      question: (l) => `Will ${l} ship the top-rated model this quarter?`,
      options: [
        ["Aster Labs", 0.44],
        ["Beacon Research", 0.3],
        ["Cobalt AI", 0.17],
        ["Dune Systems", 0.08],
      ],
    }),
    ladder("Orbcoin", 5, 120, 3, 1_600_000),
    ladder("Orbcoin", 10, 120, 24, 720_000),
    ladder("Tidalcoin", 100, 2_400, 3, 880_000),
    ladder("Tidalcoin", 200, 2_400, 45, 360_000),
    yes(
      `Will the Norland budget pass by ${at(20)}?`,
      "Politics",
      "Legislation",
      20,
      940_000,
      0.71,
    ),
    yes(
      `Snap election called in Eastmark by ${at(90)}?`,
      "Politics",
      "Elections",
      90,
      310_000,
      0.18,
    ),
    yes(
      `Will Norland and Eastmark sign the river treaty by ${at(45)}?`,
      "Politics",
      "Diplomacy",
      45,
      530_000,
      0.34,
    ),
    yes(
      "Will Rowan Pike drop out before the first debate?",
      "Politics",
      "Elections",
      38,
      120_000,
      0.27,
    ),
    yes(
      `Harbor City mayor resigns by ${at(60)}?`,
      "Politics",
      null,
      60,
      64_000,
      0.09,
    ),
    yes(
      "Norland inflation above 3.0% this month?",
      "Economy",
      "Inflation",
      18,
      450_000,
      0.42,
    ),
    yes(
      "Norland unemployment above 5% this month?",
      "Economy",
      "Jobs",
      11,
      210_000,
      0.23,
    ),
    yes(
      "Norland enters a recession this year?",
      "Economy",
      "Growth",
      200,
      380_000,
      0.16,
    ),
    yes(
      `Tidalcoin fund approved by ${at(80)}?`,
      "Crypto",
      "Tidalcoin",
      80,
      540_000,
      0.58,
    ),
    yes(
      "Will Orbcoin set an all-time high this month?",
      "Crypto",
      "Orbcoin",
      28,
      670_000,
      0.37,
    ),
    yes(
      `Acme headset on sale by ${at(100)}?`,
      "Tech",
      "Hardware",
      100,
      95_000,
      0.64,
    ),
    yes("Aster Labs IPO this year?", "Tech", "IPO", 220, 260_000, 0.21),
    yes(
      "Paper Rivers opening weekend above $40M?",
      "Culture",
      "Movies",
      9,
      88_000,
      0.49,
    ),
    yes(
      "Will Juno Vale announce a world tour this month?",
      "Culture",
      "Music",
      25,
      57_000,
      0.31,
    ),
    yes("Snow in Harbor City this week?", "Weather", null, 5, 43_000, 0.12),
    yes(
      "Named storm before the season starts?",
      "Weather",
      null,
      120,
      71_000,
      0.36,
    ),
    yes(
      `Will the Eastmark port strike end by ${at(14)}?`,
      "World",
      "Labour",
      14,
      1_120_000,
      0.86,
    ),
    yes("Harbor Bridge reopens on schedule?", "World", null, 30, 39_000, 0.55),
    // Nearly decided, for the endgame pages.
    yes(
      `Will Ada Quill be on the Norland ballot on ${at(12)}?`,
      "Politics",
      "Elections",
      12,
      230_000,
      0.973,
    ),
    yes(
      "Orbcoin above $60 at the end of the month?",
      "Crypto",
      "Orbcoin",
      8,
      310_000,
      0.985,
    ),
    yes(
      "Norland holds the vote as scheduled?",
      "Politics",
      "Elections",
      74,
      150_000,
      0.948,
    ),
    yes(
      "Will Eastmark leave the Meridian union this year?",
      "World",
      "Diplomacy",
      210,
      180_000,
      0.031,
    ),
  ];
}

/** Newest first. `firstId` continues the numbering of the older markets. */
function newLaunches(nowSec: number, firstId: number): DemoLaunch[] {
  const at = (days: number) => dateLabel(nowSec + days * DAY);
  // title, category, subcategory, opened (hours ago), ends (days from now),
  // 24 h volume, price at the opening, price now, large early trades
  const rows: [
    string,
    string,
    string,
    number,
    number,
    number,
    number,
    number,
    number,
  ][] = [
    [
      `Will the Norland rail strike start by ${at(9)}?`,
      "World",
      "Labour",
      0.4,
      9,
      21_000,
      0.5,
      0.46,
      0,
    ],
    [
      `Orbcoin sets a new high by ${at(12)}?`,
      "Crypto",
      "Orbcoin",
      1.4,
      12,
      190_000,
      0.5,
      0.38,
      2,
    ],
    [
      "Will Ada Quill name a running mate this week?",
      "Politics",
      "Elections",
      2.7,
      6,
      240_000,
      0.42,
      0.61,
      3,
    ],
    [
      "Harbor Gulls change head coach before the playoffs?",
      "Sports",
      "Basketball",
      4.1,
      40,
      34_000,
      0.3,
      0.22,
      0,
    ],
    [
      `Eastmark central bank calls an extra meeting by ${at(15)}?`,
      "Economy",
      "Rates",
      5.6,
      15,
      160_000,
      0.2,
      0.33,
      1,
    ],
    [
      "Frostgate Wolves sign a new goaltender this month?",
      "Sports",
      "Hockey",
      8.3,
      25,
      18_000,
      0.5,
      0.57,
      0,
    ],
    [
      `Will the Meridian union hold a summit by ${at(30)}?`,
      "World",
      "Diplomacy",
      11.5,
      30,
      47_000,
      0.6,
      0.71,
      0,
    ],
    [
      `Orbcoin exchange listing in Norland by ${at(20)}?`,
      "Crypto",
      "Orbcoin",
      15.2,
      20,
      210_000,
      0.35,
      0.29,
      2,
    ],
    [
      "Second Norland television debate takes place?",
      "Politics",
      "Elections",
      19.6,
      18,
      62_000,
      0.7,
      0.83,
      0,
    ],
    [
      `Eastmark port reopens to cargo by ${at(5)}?`,
      "World",
      "Labour",
      22.4,
      5,
      150_000,
      0.45,
      0.27,
      1,
    ],
    [
      "Ashford United sold before the season ends?",
      "Sports",
      "Soccer",
      33,
      90,
      26_000,
      0.25,
      0.19,
      0,
    ],
    [
      `Norland publishes its budget by ${at(11)}?`,
      "Economy",
      "Budget",
      49,
      11,
      140_000,
      0.55,
      0.68,
      1,
    ],
    [
      `Orbcoin network upgrade goes live by ${at(28)}?`,
      "Crypto",
      "Orbcoin",
      68,
      28,
      39_000,
      0.6,
      0.52,
      0,
    ],
  ];
  const r = demoRandom(505);
  return rows.map(
    ([title, category, sub, ago, days, vol24, openPrice, price, whales], i) => {
      const n = firstId + i;
      const slug = `${DEMO_SLUG_PREFIX}${slugify(title)}`;
      return {
        n,
        conditionId: `0xde30${hex(r, 60)}`,
        slug,
        title,
        label: null,
        eventSlug: slug,
        eventTitle: title,
        category,
        subcategory: sub,
        outcomes: ["Yes", "No"],
        tokens: [`9000${n}1`, `9000${n}2`],
        price,
        vol24,
        liquidity: Math.round(vol24 * 0.4 + 5_000),
        endSec: nowSec + days * DAY,
        startSec: null,
        negRisk: false,
        openedSec: nowSec - Math.round(ago * HOUR),
        openPrice,
        whales,
      };
    },
  );
}

export function demoWorld(nowSec: number): DemoWorld {
  // One stream per part, so adding a market does not reshuffle the wallets.
  const rm = demoRandom(20_261_224);
  const rh = demoRandom(404);
  const markets: DemoMarket[] = [];
  const slugs = new Set<string>();
  for (const ev of [...longEvents(nowSec), ...gameEvents(nowSec, rm)]) {
    const day =
      ev.startIn == null
        ? ""
        : `-${new Date((nowSec + ev.startIn) * 1000).toISOString().slice(0, 10)}`;
    const base = `${DEMO_SLUG_PREFIX}${slugify(ev.title)}${day}`;
    let eventSlug = base;
    for (let k = 2; slugs.has(eventSlug); k++) eventSlug = `${base}-${k}`;
    slugs.add(eventSlug);
    ev.markets.forEach((m, i) => {
      const n = markets.length + 1;
      const conditionId = `0xde30${hex(rh, 60)}`;
      markets.push({
        n,
        conditionId,
        slug:
          ev.markets.length === 1
            ? eventSlug
            : `${eventSlug}-${slugify(m.label ?? (i === 0 ? "winner" : m.title))}`,
        title: m.title,
        label: m.label ?? null,
        eventSlug,
        eventTitle: ev.title,
        category: ev.category,
        subcategory: ev.sub,
        outcomes: m.outcomes ?? ["Yes", "No"],
        // Token ids are decimal strings upstream.
        tokens: [`9000${n}1`, `9000${n}2`],
        price: m.price,
        vol24: Math.round(ev.vol * m.share),
        liquidity: Math.round(ev.vol * m.share * 0.6 + 8_000),
        endSec: nowSec + Math.round(ev.endIn),
        startSec: ev.startIn == null ? null : nowSec + ev.startIn,
        negRisk: ev.negRisk === true,
      });
    });
  }
  // Rank by volume: market n = 1 is the busiest one.
  markets.sort((a, b) => b.vol24 - a.vol24 || a.n - b.n);
  markets.forEach((m, i) => {
    m.n = i + 1;
    m.tokens = [`9000${i + 1}1`, `9000${i + 1}2`];
  });

  const rw = demoRandom(77);
  const wallets: DemoWallet[] = [];
  for (let i = 0; i < 170; i++) {
    const smart = i < 90;
    const lost = rw() < (smart ? 0.12 : 0.55);
    const pnl = Math.round(
      (lost ? -1 : 1) * 18_000 * Math.pow(1 / Math.max(rw(), 0.01), 0.9),
    );
    wallets.push({
      address: `0xde30${hex(rh, 36)}`,
      name: i < SMART_NAMES.length ? SMART_NAMES[i] : null,
      smart,
      whitelist: i < 4,
      score: smart ? round(94 - i * 0.55 - rw() * 6, 1) : 0,
      pnl,
      winRate: round(0.44 + rw() * 0.2, 3),
      settled: Math.round(25 + rw() * 380),
      markets: Math.round(40 + rw() * 520),
      ageDays: smart
        ? Math.round(120 + rw() * 900)
        : Math.round(1 + rw() * rw() * 500),
    });
  }
  const launches = newLaunches(nowSec, markets.length + 1);
  return { nowSec, markets, launches, wallets, fills: [] };
}
