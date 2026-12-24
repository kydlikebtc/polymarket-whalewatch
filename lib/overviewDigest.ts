import { isDefaultRow, rankMovers } from "./boardLists";
import type { DB } from "./db";
import { readFlowMarkets, readFlowSite } from "./flowBoard";
import { readOverviewSource } from "./overview";
import { RESEARCH_FOOTER } from "./researchCopy";
import { HOUR_SEC } from "./seriesRollup";
import { DEFAULT_FILTER_MIN_USD } from "./siteFilterRules";
import type {
  DigestBlock,
  DigestLine,
  DigestSeg,
  DigestView,
} from "./smartMoneyDigest";
import { cents, esc, escAttr, usd, usdCompact } from "./tgFormat";

// 定时总览播报(Coinglass 方向第四期 G29,2026-11-12)。每 4 小时一条,把首页仪表盘最上面的三样东西
// 折成一条消息:
//   1. 全站指标:首页指标条(G1)那几个数,lib/overview.ts 的 readOverviewSource 读出来的同一份。
//   2. 4 小时异动前五:总表的 4 小时涨跌(本站两轮快照的价格差),24h 成交 $10,000 以上的二元市场
//      里变得最多的五个。和首页异动榜同一个排法(lib/boardLists.ts 的 rankMovers),只是门槛从
//      $1,000 提到 $10,000(5¢ 到 95¢、同一场只列一个这两条也一样):频道里一条消息给所有人看,几千美元的薄市场跳一下不值得点名(和 G27
//      扫全站的行情提醒同一条线)。
//   3. 大单净流向前五:资金流向页(G14,lib/flowBoard.ts)的 4 小时那一档,单笔 $2,000 以上(那一页
//      的默认档),按流向一个结果的净额排。
// 全部读本地表,零上游。
//
// 时段:UTC 00、04、08、12、16、20 点各一个。整点过 10 分钟才发:那时大单读数刚把上一个小时读全,
// 快照也有了新的一轮。过 1 小时还发不出去(引擎停着、快照旧了)就跳过这一段,不补发:一条晚了几个
// 小时的「现在」比没有更糟。
//
// 一个时段只算一次。第一个来要的出口(Telegram 频道、Discord、个人规则,谁先到算谁)把它算出来,
// 冻结在 config 的 overview_digest 里,三个出口读同一份:数一样,Discord 每 5 秒一轮也不用每轮重读
// 一千个市场。快照旧了(行情快照 20 分钟没更新)就不算,一分钟后再看。
//
// 出口全部默认关(新能力一律默认关,运营者在投递目标里显式打开才推)。每条开头写「行情总览，不是信号」、
// 结尾写不进战绩:只是行情读数,不进 /record、不算战绩、不产生信号。

/** 一个时段多长。 */
export const OVERVIEW_SLOT_SEC = 4 * HOUR_SEC;
/** 整点过多久才发。 */
export const OVERVIEW_POST_DELAY_SEC = 10 * 60;
/** 从该发的时刻起,多久之内还发;过了就跳过这一段。 */
export const OVERVIEW_POST_GRACE_SEC = 50 * 60;
/** 没算出来(快照旧了)的时候,隔多久再看一次。 */
export const OVERVIEW_RETRY_SEC = 60;
/** 两张榜各列几个。 */
export const OVERVIEW_TOP_N = 5;
/** 异动只排 24h 成交不少于这个数的市场。 */
export const OVERVIEW_MOVER_MIN_VOL24_USD = 10_000;
/** 大单:单笔不少于这个数(资金流向页的默认档)。 */
export const OVERVIEW_FLOW_MIN_USD: number = DEFAULT_FILTER_MIN_USD;
/** 异动和资金流向都看这么多个小时。 */
export const OVERVIEW_WINDOW_HOURS = 4;
/** 每条消息开头那一句。 */
export const OVERVIEW_LABEL = "行情总览，不是信号";

const CONFIG_KEY = "overview_digest";

export const OVERVIEW_SCOPE =
  "行情快照每 5 分钟一轮，合计只算成交最大的 1,000 个市场；异动只排 24h 成交 $10,000 以上、现价在 5¢ 到 95¢ 之间、不是短周期盘的市场，同一场比赛只列一个，涨跌是价格差，+4.2¢ 就是概率涨了 4.2 个百分点；大单按整点小时记，读全了的小时才算，流向按吃单一方算";

/** 页尾的链接:首页总览、资金流向页的 4 小时那一档。 */
export const OVERVIEW_PAGES: { label: string; path: string }[] = [
  { label: "首页总览", path: "/" },
  { label: "资金流向", path: "/flow?win=4h" },
];

export interface OverviewDigestMover {
  conditionId: string;
  title: string | null;
  outcome0: string | null;
  /** 第一个结果的价格,0–1。 */
  price: number;
  /** 4 小时的价格差(0.042 = +4.2¢)。 */
  ch: number;
  vol24: number | null;
}

export interface OverviewDigestFlow {
  conditionId: string;
  title: string | null;
  /** 净流向的那个结果;上游没给名字是 null。 */
  outcome: string | null;
  /** 0 = 第一个结果,1 = 第二个。 */
  outcomeIndex: 0 | 1;
  /** 流向那个结果的净额(整美元,总是正的)。 */
  net: number;
  /** 这个市场这一段大单的成交合计。 */
  gross: number;
  /** 那个结果的价格(行情快照最新一轮);没有是 null。 */
  price: number | null;
}

export interface OverviewDigest {
  /** 时段的起点(UTC 整点,4 小时的倍数)。 */
  slot: number;
  /** 该发的时刻(slot + 10 分钟):Discord 和个人规则的事件时刻。 */
  postAt: number;
  /** 行情快照最新一轮的时刻。 */
  asOf: number;
  /** 什么时候算的。 */
  builtAt: number;
  kpi: {
    oi: {
      value: number;
      ch24h: number | null;
      at: number;
      stale: boolean;
    } | null;
    vol24: { value: number; markets: number; ch24h: number | null } | null;
    whale: { fills: number; usd: number; hours: number } | null;
    smart: {
      buyUsd: number;
      sellUsd: number;
      moves: number;
      at: number;
      stale: boolean;
    } | null;
    breadth: { up: number; down: number; flat: number };
    ending: { markets: number; events: number };
  };
  /** 4 小时异动前五;4 小时前那一轮快照没拍到是 null。 */
  movers: OverviewDigestMover[] | null;
  /**
   * 大单净流向:最近 4 个整点小时(到最近一个读全了的整点为止)。还没有读全的小时、或者大单读数
   * 停了(最近一个读全的整点离现在超过 90 分钟)是 null。
   */
  flows: {
    from: number;
    end: number;
    /** 4 个小时里读全了几个;不满 4 个时数是下限。 */
    read: number;
    minUsd: number;
    /** 全站这一段大单的主动买入、卖出。 */
    buy: number;
    sell: number;
    rows: OverviewDigestFlow[];
  } | null;
  /** 大单读数停了:最近一个读全的整点小时的结束时刻;没停是 null。 */
  flowStaleAt: number | null;
}

/** 现在在不在某个时段的发送窗口里([slot + 10 分钟, slot + 1 小时));不在是 null。 */
export function overviewWindowOf(
  nowSec: number,
): { slot: number; postAt: number; until: number } | null {
  const slot = Math.floor(nowSec / OVERVIEW_SLOT_SEC) * OVERVIEW_SLOT_SEC;
  const postAt = slot + OVERVIEW_POST_DELAY_SEC;
  const until = postAt + OVERVIEW_POST_GRACE_SEC;
  return nowSec >= postAt && nowSec < until ? { slot, postAt, until } : null;
}

/**
 * 算一个时段的总览。行情快照旧了(20 分钟没更新)或者还没有快照是 null:不拿旧数冒充现在。
 * 指标条、异动、资金流向各自缺了就各自写明,不挡整条。
 */
export function buildOverviewDigest(
  db: DB,
  nowSec: number,
  slot: number,
): OverviewDigest | null {
  const src = readOverviewSource(db, nowSec);
  const board = src.board;
  if (board.asOf == null || board.stale || board.rows.length === 0) return null;
  const k = src.kpi;

  const pool = board.rows.filter(
    (r) => isDefaultRow(r) && (r.vol24 ?? 0) >= OVERVIEW_MOVER_MIN_VOL24_USD,
  );
  const movers =
    board.priceRefs["4h"] == null
      ? null
      : rankMovers(pool, "4h", OVERVIEW_TOP_N).map((m) => ({
          conditionId: m.conditionId,
          title: m.title,
          outcome0: m.outcome0,
          price: m.price ?? 0,
          ch: m.ch,
          vol24: m.vol24,
        }));

  const opts = {
    windowHours: OVERVIEW_WINDOW_HOURS,
    minUsd: OVERVIEW_FLOW_MIN_USD,
  };
  const site = readFlowSite(db, nowSec, opts);
  let flows: OverviewDigest["flows"] = null;
  let flowStaleAt: number | null = null;
  if (site.end != null && site.site && site.site.read > 0) {
    if (site.stale) flowStaleAt = site.end;
    else {
      const rows = readFlowMarkets(db, nowSec, site.end, opts)
        .markets.flatMap((r): OverviewDigestFlow[] => {
          if (!r.whale) return [];
          const [b0, s0, b1, s1] = r.whale;
          // 买第一个结果、卖第二个结果算流向第一个结果(资金流向页同一个口径)。
          const net = b0 + s1 - (s0 + b1);
          if (net === 0) return [];
          const idx: 0 | 1 = net > 0 ? 0 : 1;
          return [
            {
              conditionId: r.conditionId,
              title: r.title,
              outcome: idx === 0 ? r.outcome0 : r.outcome1,
              outcomeIndex: idx,
              net: Math.abs(net),
              gross: b0 + s0 + b1 + s1,
              price:
                r.price == null
                  ? null
                  : idx === 0
                    ? r.price
                    : Math.round((1 - r.price) * 1e4) / 1e4,
            },
          ];
        })
        .sort(
          (a, b) =>
            b.net - a.net ||
            b.gross - a.gross ||
            (a.conditionId < b.conditionId ? -1 : 1),
        )
        .slice(0, OVERVIEW_TOP_N);
      flows = {
        from: site.end - OVERVIEW_WINDOW_HOURS * HOUR_SEC,
        end: site.end,
        read: site.site.read,
        minUsd: OVERVIEW_FLOW_MIN_USD,
        buy: site.site.whale.buy,
        sell: site.site.whale.sell,
        rows,
      };
    }
  }

  return {
    slot,
    postAt: slot + OVERVIEW_POST_DELAY_SEC,
    asOf: board.asOf,
    builtAt: nowSec,
    kpi: {
      oi: k.oi
        ? {
            value: k.oi.value,
            ch24h: k.oi.ch24h,
            at: k.oi.at,
            stale: k.oi.stale,
          }
        : null,
      vol24: k.vol24,
      whale: k.whale,
      smart: k.smart
        ? {
            buyUsd: k.smart.buyUsd,
            sellUsd: k.smart.sellUsd,
            moves: k.smart.moves,
            at: k.smart.at,
            stale: k.smart.stale,
          }
        : null,
      breadth: k.breadth,
      ending: k.ending,
    },
    movers,
    flows,
    flowStaleAt,
  };
}

interface Frozen {
  slot: number;
  checkedAt: number;
  digest: OverviewDigest | null;
}

function readFrozen(db: DB): Frozen | null {
  const row = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(CONFIG_KEY) as { value: string | null } | undefined;
  if (!row?.value) return null;
  try {
    const p = JSON.parse(row.value) as Partial<Frozen>;
    if (typeof p.slot !== "number" || typeof p.checkedAt !== "number")
      return null;
    return { slot: p.slot, checkedAt: p.checkedAt, digest: p.digest ?? null };
  } catch {
    return null;
  }
}

/**
 * 现在这个时段的总览:不在发送窗口里是 null;算过就读冻结的那一份;还没算(或者上次快照旧了、
 * 过了一分钟)就现算,算出来就冻结。写不进去(只读的库)也照样返回算出来的那份。
 */
export function currentOverviewDigest(
  db: DB,
  nowSec: number,
): OverviewDigest | null {
  const w = overviewWindowOf(nowSec);
  if (!w) return null;
  const frozen = readFrozen(db);
  if (frozen && frozen.slot === w.slot) {
    if (frozen.digest) return frozen.digest;
    if (nowSec - frozen.checkedAt < OVERVIEW_RETRY_SEC) return null;
  }
  let digest: OverviewDigest | null = null;
  try {
    digest = buildOverviewDigest(db, nowSec, w.slot);
  } catch (e) {
    console.error(
      "[overviewDigest] 总览读不出来(一分钟后再试):",
      e instanceof Error ? e.message : String(e),
    );
  }
  if (!digest) {
    console.log(
      "[overviewDigest] 行情快照不新鲜，这个时段先不发(一分钟后再看)",
    );
  }
  try {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      CONFIG_KEY,
      JSON.stringify({
        slot: w.slot,
        checkedAt: nowSec,
        digest,
      } satisfies Frozen),
    );
  } catch (e) {
    console.error(
      "[overviewDigest] 冻结失败(这一份照发):",
      e instanceof Error ? e.message : String(e),
    );
  }
  return digest;
}

// ---------------------------------------------------------------- 排版

/** 「2026-11-12 04:00 UTC」。 */
export const utcText = (sec: number): string =>
  `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
/** 「04:05」。 */
const hhmm = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(11, 16);
const minus = "−";
/** 比例变化(0.012 → +1.2%)。 */
const pctText = (f: number): string =>
  `${f > 0 ? "+" : f < 0 ? minus : ""}${Math.abs(f * 100).toFixed(1)}%`;
/** 价格差(0.123 → +12.3¢)。 */
const centsText = (d: number): string =>
  `${d > 0 ? "+" : d < 0 ? minus : ""}${Math.abs(d * 100).toFixed(1)}¢`;
const count = (n: number): string => n.toLocaleString("en-US");
const clip = (s: string, max: number): string => {
  const plain = s
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(plain);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : plain;
};
/** 市场名最多几个字:Telegram 那份 80;Discord(一条 1,800 字)48;纯文本(1,300 字)40。 */
export const OVERVIEW_TITLE_MAX = {
  telegram: 80,
  discord: 48,
  plain: 40,
} as const;

/** 标题:时段的起点。 */
export const overviewTitle = (d: OverviewDigest): string =>
  `全站总览 · ${utcText(d.slot)}`;
/** 标题下面那一行。 */
export const overviewSubline = (d: OverviewDigest): string =>
  `${OVERVIEW_LABEL} · 快照 ${hhmm(d.asOf)} UTC`;

/**
 * 三个出口共用的内容:Telegram(带链接)、Discord 和纯文本(不带行内链接,市场名截得更短,好让
 * 三段都装进一条)。
 */
export function overviewView(
  d: OverviewDigest,
  base: string,
  opts: { links?: boolean; titleMax?: number } = {},
): DigestView {
  const links = opts.links ?? true;
  const titleMax = opts.titleMax ?? OVERVIEW_TITLE_MAX.telegram;
  const nameOf = (title: string | null, cid: string): string =>
    clip(title || cid.slice(0, 10), titleMax);
  const market = (cid: string): string | null =>
    links && base ? `${base}/market/${encodeURIComponent(cid)}` : null;
  const blocks: DigestBlock[] = [];

  const k = d.kpi;
  const kpi: DigestLine[] = [];
  if (k.oi) {
    kpi.push([
      `未平仓量 ${usdCompact(k.oi.value)}` +
        (k.oi.ch24h != null ? `，较 24 小时前 ${pctText(k.oi.ch24h)}` : "") +
        (k.oi.stale ? `（读数停在 ${hhmm(k.oi.at)} UTC）` : ""),
    ]);
  }
  if (k.vol24) {
    kpi.push([
      `24h 成交合计 ${usdCompact(k.vol24.value)}（${count(k.vol24.markets)} 个市场）` +
        (k.vol24.ch24h != null
          ? `，较 24 小时前 ${pctText(k.vol24.ch24h)}`
          : ""),
    ]);
  }
  if (k.whale) {
    kpi.push([
      `大单成交 24h ${usdCompact(k.whale.usd)}，${count(k.whale.fills)} 笔（单笔 $2,000 以上` +
        (k.whale.hours < 24 ? `，读全了 ${k.whale.hours} 个小时` : "") +
        "）",
    ]);
  }
  if (k.smart) {
    kpi.push([
      `聪明钱 24h 加 ${usdCompact(k.smart.buyUsd)} · 减 ${usdCompact(k.smart.sellUsd)}` +
        (k.smart.stale ? `（持仓快照停在 ${hhmm(k.smart.at)} UTC）` : ""),
    ]);
  }
  const b = k.breadth;
  if (b.up + b.down + b.flat > 0) {
    kpi.push([
      `24h 涨 ${count(b.up)} · 跌 ${count(b.down)} · 平 ${count(b.flat)}`,
    ]);
  }
  if (k.ending.markets > 0) {
    kpi.push([
      `未来 24 小时截止或开赛：${count(k.ending.markets)} 个市场（${count(k.ending.events)} 个事件）`,
    ]);
  }
  if (kpi.length > 0) blocks.push({ title: "全站指标", lines: kpi });

  const movers: DigestLine[] =
    d.movers == null
      ? [["4 小时前那一轮快照没拍到，这一段没有数"]]
      : d.movers.length === 0
        ? [["这 4 个小时没有价格变过 0.5¢ 的市场"]]
        : d.movers.map(
            (m, i): DigestLine => [
              `${i + 1}. `,
              {
                text: nameOf(m.title, m.conditionId),
                href: market(m.conditionId),
              },
              ` — ${clip(m.outcome0 || "第一个结果", 40)} ${cents(m.price)}，${centsText(m.ch)}` +
                (m.vol24 != null ? `，24h 成交 ${usdCompact(m.vol24)}` : ""),
            ],
          );
  blocks.push({ title: "4 小时异动前五", lines: movers });

  const f = d.flows;
  const flows: DigestLine[] = [];
  if (f) {
    flows.push([
      `${hhmm(f.from)}–${hhmm(f.end)} UTC，单笔 ${usd(f.minUsd)} 以上：全站买入 ${usdCompact(f.buy)} · 卖出 ${usdCompact(f.sell)}` +
        (f.read < OVERVIEW_WINDOW_HOURS
          ? `（${OVERVIEW_WINDOW_HOURS} 个小时里读全了 ${f.read} 个，数是下限）`
          : ""),
    ]);
    if (f.rows.length === 0) flows.push(["这一段没有流向一边的大单"]);
    for (const [i, r] of f.rows.entries()) {
      flows.push([
        `${i + 1}. `,
        { text: nameOf(r.title, r.conditionId), href: market(r.conditionId) },
        ` — 净流向 ${clip(r.outcome || (r.outcomeIndex === 0 ? "第一个结果" : "第二个结果"), 40)} ${usdCompact(r.net)}` +
          `（大单成交 ${usdCompact(r.gross)}）` +
          (r.price != null ? `，现价 ${cents(r.price)}` : ""),
      ]);
    }
  } else if (d.flowStaleAt != null) {
    flows.push([`大单读数停在 ${hhmm(d.flowStaleAt)} UTC，这一段不列`]);
  } else {
    flows.push(["还没有读全的整点小时，这一段没有数"]);
  }
  blocks.push({ title: "大单净流向前五", lines: flows });

  return { label: overviewTitle(d), blocks, scope: OVERVIEW_SCOPE };
}

/** Telegram 频道那一份(HTML,带链接)。 */
export function composeOverviewMessage(
  d: OverviewDigest,
  publicUrl: string,
): string {
  const v = overviewView(d, publicUrl);
  const seg = (s: DigestSeg): string =>
    typeof s === "string"
      ? esc(s)
      : s.href
        ? `<a href="${escAttr(s.href)}">${esc(s.text)}</a>`
        : esc(s.text);
  const out: string[] = [`🛰 <b>${esc(v.label)}</b>`, esc(overviewSubline(d))];
  for (const b of v.blocks) {
    out.push(
      "",
      `<b>${esc(b.title)}</b>`,
      ...b.lines.map((l) => l.map(seg).join("")),
    );
  }
  out.push("", `口径：${esc(v.scope)}`, RESEARCH_FOOTER);
  if (publicUrl) {
    out.push(
      OVERVIEW_PAGES.map(
        (p) => `<a href="${escAttr(publicUrl + p.path)}">${esc(p.label)} →</a>`,
      ).join(" · "),
    );
  }
  return out.join("\n");
}

/** 纯文本那份正文最多这么长(调用方在后面接事件时间、链接和免责,总长 1,400 以内)。 */
const PLAIN_MAX = 1_300;
/** 纯文本那份不写口径全文(装不下),只留一句。 */
const PLAIN_SCOPE = "口径：本站行情快照和整点小时的大单读数，详见首页总览";

/**
 * 站内信和个人 Telegram 私信那一份(纯文本,不带行内链接)。整行整行地装,装不下停在「更多明细见
 * 网站」,不切半行。
 */
export function composeOverviewPlain(d: OverviewDigest): string {
  const v = overviewView(d, "", {
    links: false,
    titleMax: OVERVIEW_TITLE_MAX.plain,
  });
  const text = (l: DigestLine) =>
    l.map((s) => (typeof s === "string" ? s : s.text)).join("");
  const head = [
    `【全站总览 · ${OVERVIEW_LABEL}】`,
    `${utcText(d.slot)} · 快照 ${hhmm(d.asOf)} UTC`,
  ];
  const out = [...head];
  let used = head.join("\n").length + PLAIN_SCOPE.length + 2;
  let cut = false;
  for (const b of v.blocks) {
    for (const line of [`${b.title}：`, ...b.lines.map(text)]) {
      if (cut) break;
      if (used + line.length + 1 > PLAIN_MAX) {
        out.push("… 更多明细见网站");
        cut = true;
        break;
      }
      out.push(line);
      used += line.length + 1;
    }
  }
  out.push(PLAIN_SCOPE);
  return out.join("\n");
}
