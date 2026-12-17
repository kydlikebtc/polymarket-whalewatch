// 链上大额成交对账（Y4，2026-12-17）。回答一个问题：不走订单簿的大宗成交（RFQ 之类），本站的成交流
// 有没有漏。
//
// 做法：每小时读上一个整点小时里交易所合约的成交事件（OrderFilled：四个 topic =
// [签名, 订单哈希, 挂单方, 吃单方]，识别方法同 lib/orderHash.ts，PR 金丝雀 12-11 验过），按交易把吃单方
// 的成交额加起来（见 takerFills），取 ≥ $10,000 的；先按交易哈希 + 钱包对本地 seen_trades（成交流处理过的每一笔，
// 键以交易哈希开头），本地没有的，再按市场读一次成交接口确认（最多几次）。
//
// 预算：每小时最多 10 次节点调用（换节点重试也算），一次 eth_getLogs 不超过 2,000 块；节点失败就把这一小时
// 记成 na，不补。只读，不进告警、推送和战绩。读数在 /manage 健康度 → 采集引擎的卡上：近 7 天按金额算的漏掉
// 比例，超过 1% 结论是「成交流漏大宗」（链上补读并入 T44），否则「没有发现漏」。
//
// 云端开发容器连不上 Polygon 节点，事件的数据布局和一小时的日志量在 PR 金丝雀上看
// （lib/upstreamCanaryProbes.ts 的 chain-fills-decode、chain-fills-hour）。

import { type ChainRpc, createChainRpc, type RpcLog } from "./chainFunding";
import type { DB } from "./db";
import { getMarketTrades } from "./polymarket";

export const CHAIN_FILLS = {
  /** 只看这么大的（吃单方一笔交易的合计，美元）。 */
  minUsd: 10_000,
  /** 每小时最多几次节点调用。 */
  callBudget: 10,
  /** 一次 eth_getLogs 最多几块。 */
  maxBlocks: 2_000,
  /**
   * 每小时只抽这么多块（约 7.5 分钟，Polygon 现在 1.5 秒一块）：PR 金丝雀 12-17 量的，一小时 2,400 块、
   * 2,000 块里 30 万条日志，整小时读一遍要几百 MB。抽样按小时轮换起点（8 段轮一圈），漏掉比例按金额算不偏。
   */
  sampleBlocks: 300,
  sampleSlots: 8,
  /** 节点嫌大时减半，最少几块。 */
  minBlocks: 50,
  /** 本地没有的，最多按市场确认几笔。 */
  confirmMax: 5,
  /** 整点过后等多久再读（等成交流追上）。 */
  delaySec: 600,
  keepDays: 90,
  /** 漏掉比例过这条线，结论是「成交流漏大宗」。 */
  missRateLine: 0.01,
  sampleMax: 5,
} as const;

/**
 * 交易所合约（PR 金丝雀 12-11 在大额成交的回执里看到的发事件合约）。读日志按地址过滤，
 * 再按形状认成交事件，不靠签名常量。
 */
export const EXCHANGE_CONTRACTS: readonly string[] = [
  "0xe111180000d2663c0091e4f400237545b87b996b",
  "0xe3333700ca9d93003f00f0f71f8515005f6c00aa",
];

const TOPIC_RE = /^0x[0-9a-f]{64}$/;
const ZERO_TOPIC = `0x${"0".repeat(64)}`;
const ADDRESS_TOPIC_RE = /^0x0{24}[0-9a-f]{40}$/;
const topicAddress = (t: string): string => `0x${t.slice(-40)}`;
const hex = (n: number): string =>
  `0x${Math.max(0, Math.floor(n)).toString(16)}`;
const RANGE_ERROR_RE =
  /range|limit|too many|too large|exceed|maximum|max |query returned more|10000|response size|timeout|timed out/i;

/** 代币编号的下限：小于它的字当金额读（金额是 6 位小数的整数，远小于 2^128）。 */
const ASSET_ID_FLOOR = 1n << 128n;

export interface FillEvent {
  tx: string;
  block: number;
  logIndex: number;
  contract: string;
  sig: string;
  orderHash: string;
  /** 订单的主人（挂单方那一格）。 */
  maker: string;
  /** 吃单方那一格。 */
  taker: string;
  /** 这张订单这次成交的抵押币金额（美元）；数据布局认不出为 null。 */
  usd: number | null;
  /** 这张订单成交的结果代币（十进制字符串）；认不出为 null。 */
  asset: string | null;
  /** data 的原始字（认不出时给金丝雀看布局）。 */
  words: bigint[];
}

/** 日志的 data 切成 32 字节一个的字。 */
export function dataWords(data: string): bigint[] {
  const h = data.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length % 64 !== 0) return [];
  const out: bigint[] = [];
  for (let i = 0; i < h.length; i += 64)
    out.push(BigInt(`0x${h.slice(i, i + 64)}`));
  return out;
}

/**
 * 成交额和结果代币。V2 交易所的 OrderFilled（PR 金丝雀 12-17 读到，7 个字）：[方向, 代币, 挂单方给的数量,
 * 吃单方给的数量, 手续费, …]，方向 0 = 挂单方买（给抵押币，美元 = 挂单方给的数量），1 = 挂单方卖（收抵押币，
 * 美元 = 吃单方给的数量）；三笔 BUY 和成交流的金额分毫不差。数量 ÷ 1e6 是美元。
 * 认不出的布局给 null（计入「认不出」，金丝雀和管理页会报）。
 */
export function decodeFillAmounts(
  words: readonly bigint[],
): { usd: number; asset: string } | null {
  if (words.length < 4) return null;
  const [side, token, makerAmount, takerAmount] = words;
  if (makerAmount >= ASSET_ID_FLOOR || takerAmount >= ASSET_ID_FLOOR)
    return null;
  if (token < ASSET_ID_FLOOR) return null;
  if (side === 0n)
    return { usd: Number(makerAmount) / 1e6, asset: token.toString() };
  if (side === 1n)
    return { usd: Number(takerAmount) / 1e6, asset: token.toString() };
  return null;
}

/** 一条日志读成成交事件；形状不对的给 null。 */
export function parseFillLog(log: RpcLog): FillEvent | null {
  const t = (log.topics ?? []).map((x) => String(x).toLowerCase());
  if (t.length !== 4 || !t.every((x) => TOPIC_RE.test(x))) return null;
  if (t[1] === ZERO_TOPIC || ADDRESS_TOPIC_RE.test(t[1])) return null;
  if (!ADDRESS_TOPIC_RE.test(t[2]) || !ADDRESS_TOPIC_RE.test(t[3])) return null;
  const tx = String(log.transactionHash ?? "").toLowerCase();
  const block = Number.parseInt(String(log.blockNumber ?? ""), 16);
  if (!TOPIC_RE.test(tx) || !Number.isFinite(block)) return null;
  const words = dataWords(String(log.data ?? ""));
  const dec = decodeFillAmounts(words);
  return {
    tx,
    block,
    logIndex: Number.parseInt(String(log.logIndex ?? "0x0"), 16) || 0,
    contract: String(log.address ?? "").toLowerCase(),
    sig: t[0],
    orderHash: t[1],
    maker: topicAddress(t[2]),
    taker: topicAddress(t[3]),
    usd: dec?.usd ?? null,
    asset: dec?.asset ?? null,
    words,
  };
}

export interface TakerFill {
  tx: string;
  wallet: string;
  usd: number;
  asset: string | null;
  block: number;
  /**
   * own：吃单那张订单自己的事件（吃单方那一格是交易所合约，挂单方那一格是下单的钱包），金额准；
   * sum：没有那条事件时，把吃单方那一格是这个钱包的挂单成交加起来（铸造 / 合并撮合时是对手那边的抵押币，近似）。
   */
  rule: "own" | "sum";
}

/**
 * 按交易认吃单方的成交。同一笔交易、同一个钱包：有 own 事件就用 own 的合计；没有就用 sum。
 * 交易所合约自己、认不出金额的不计。
 */
export function takerFills(
  events: readonly FillEvent[],
  exchanges: readonly string[] = EXCHANGE_CONTRACTS,
): TakerFill[] {
  const ex = new Set(exchanges.map((a) => a.toLowerCase()));
  const own = new Map<string, TakerFill>();
  const sum = new Map<string, TakerFill>();
  for (const e of events) {
    if (e.usd == null) continue;
    const isOwn = ex.has(e.taker) || e.taker === e.contract;
    const wallet = isOwn ? e.maker : e.taker;
    if (ex.has(wallet)) continue;
    const k = `${e.tx}:${wallet}`;
    const map = isOwn ? own : sum;
    const cur = map.get(k);
    if (cur) cur.usd += e.usd;
    else
      map.set(k, {
        tx: e.tx,
        wallet,
        usd: e.usd,
        asset: e.asset,
        block: e.block,
        rule: isOwn ? "own" : "sum",
      });
  }
  const out = [...own.values()];
  for (const [k, f] of sum) if (!own.has(k)) out.push(f);
  return out;
}

// ------------------------------------------------------------------ 读日志

export interface HourScan {
  events: FillEvent[];
  /** 形状像成交的日志里认不出金额的条数。 */
  undecoded: number;
  logs: number;
  fromBlock: number;
  toBlock: number;
  /** 扫完了的最后一块（一段都没扫完是 fromBlock − 1）。 */
  through: number;
  calls: number;
  error: string | null;
}

/** 某一秒附近的块号：读一次最新块、一次估计的块，按两块之间的实际速度修正一次。 */
export async function hourBlocks(
  rpc: ChainRpc,
  fromSec: number,
  toSec: number,
): Promise<{ from: number; to: number } | { error: string }> {
  const head = await rpc.call<{ number?: string; timestamp?: string } | null>(
    "eth_getBlockByNumber",
    ["latest", false],
  );
  if ("error" in head || !head.result)
    return { error: "error" in head ? head.error : "最新块没读到" };
  const hn = Number.parseInt(String(head.result.number ?? ""), 16);
  const ht = Number.parseInt(String(head.result.timestamp ?? ""), 16);
  if (!Number.isFinite(hn) || !Number.isFinite(ht))
    return { error: "最新块读不懂" };
  const guess = Math.max(1, Math.round(hn - (ht - fromSec) / 2));
  const g = await rpc.call<{ number?: string; timestamp?: string } | null>(
    "eth_getBlockByNumber",
    [hex(guess), false],
  );
  if ("error" in g || !g.result)
    return { error: "error" in g ? g.error : "估计块没读到" };
  const gt = Number.parseInt(String(g.result.timestamp ?? ""), 16);
  if (!Number.isFinite(gt) || ht <= gt) return { error: "估计块读不懂" };
  const rate = (ht - gt) / (hn - guess); // 秒/块
  const at = (sec: number) => Math.round(guess + (sec - gt) / rate);
  return { from: Math.max(1, at(fromSec)), to: Math.min(hn, at(toSec) - 1) };
}

/** 这一小时抽哪一段：按小时轮换的第 k 段（一小时分 sampleSlots 段），长 sampleBlocks 块，不出这一小时。 */
export function sampleWindow(
  from: number,
  to: number,
  hourSec: number,
): { from: number; to: number } {
  const total = to - from + 1;
  if (total <= CHAIN_FILLS.sampleBlocks) return { from, to };
  const slot = Math.floor(hourSec / 3600) % CHAIN_FILLS.sampleSlots;
  const step = Math.floor(
    (total - CHAIN_FILLS.sampleBlocks) / (CHAIN_FILLS.sampleSlots - 1),
  );
  const start = from + slot * step;
  return {
    from: start,
    to: Math.min(to, start + CHAIN_FILLS.sampleBlocks - 1),
  };
}

/** 扫一段块里交易所合约的成交事件，按预算停。 */
export async function scanFills(
  rpc: ChainRpc,
  fromBlock: number,
  toBlock: number,
  maxCalls: number,
  opts: { exchanges?: readonly string[]; maxBlocks?: number } = {},
): Promise<HourScan> {
  const start = rpc.calls;
  const events: FillEvent[] = [];
  let undecoded = 0;
  let logs = 0;
  let at = fromBlock;
  let size = Math.min(
    opts.maxBlocks ?? CHAIN_FILLS.maxBlocks,
    toBlock - fromBlock + 1,
  );
  let error: string | null = null;
  while (at <= toBlock && rpc.calls - start < maxCalls) {
    const end = Math.min(toBlock, at + size - 1);
    const r = await rpc.call<RpcLog[]>("eth_getLogs", [
      {
        address: [...(opts.exchanges ?? EXCHANGE_CONTRACTS)],
        fromBlock: hex(at),
        toBlock: hex(end),
      },
    ]);
    if ("error" in r) {
      error = r.error;
      if (RANGE_ERROR_RE.test(r.error) && size > CHAIN_FILLS.minBlocks) {
        size = Math.max(CHAIN_FILLS.minBlocks, Math.floor(size / 2));
        continue;
      }
      break;
    }
    if (!Array.isArray(r.result)) {
      error = "日志不是数组";
      break;
    }
    error = null;
    logs += r.result.length;
    for (const l of r.result) {
      const e = parseFillLog(l);
      if (!e) continue;
      if (e.usd == null) undecoded++;
      events.push(e);
    }
    at = end + 1;
  }
  return {
    events,
    undecoded,
    logs,
    fromBlock,
    toBlock,
    through: at - 1,
    calls: rpc.calls - start,
    error,
  };
}

// ------------------------------------------------------------------ 对账

/** 本地成交流处理过这一笔吗（seen_trades 的键 = 交易哈希:代币:钱包:方向:股数）。 */
export function seenLocally(db: DB, tx: string, wallet: string): boolean {
  const rows = db
    .prepare(
      "SELECT dedup_key FROM seen_trades WHERE dedup_key >= ? AND dedup_key < ? LIMIT 50",
    )
    .all(`${tx}:`, `${tx};`) as { dedup_key: string }[];
  const w = wallet.toLowerCase();
  return rows.some((r) => r.dedup_key.toLowerCase().includes(`:${w}:`));
}

export interface ChainFillRow {
  hour: number;
  status: "ok" | "partial" | "na";
  chainCount: number;
  chainUsd: number;
  matched: number;
  /** 本地没有、按市场读成交接口找到了的（成交流里有，本站这一笔没处理到）。 */
  apiOnly: number;
  missing: number;
  missingUsd: number;
  /** 本地没有、也没确认的（预算用完或者代币不认识）。 */
  unchecked: number;
  undecoded: number;
  blocksScanned: number;
  blocksTotal: number;
  calls: number;
  sample: string[];
  error: string | null;
  computedAt: number;
}

export function initializeChainFillsSchema(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chain_fill_check (
      hour INTEGER PRIMARY KEY, status TEXT NOT NULL, chain_count INTEGER NOT NULL DEFAULT 0,
      chain_usd REAL NOT NULL DEFAULT 0, matched INTEGER NOT NULL DEFAULT 0, api_only INTEGER NOT NULL DEFAULT 0,
      missing INTEGER NOT NULL DEFAULT 0, missing_usd REAL NOT NULL DEFAULT 0, unchecked INTEGER NOT NULL DEFAULT 0,
      undecoded INTEGER NOT NULL DEFAULT 0, blocks_scanned INTEGER NOT NULL DEFAULT 0, blocks_total INTEGER NOT NULL DEFAULT 0,
      calls INTEGER NOT NULL DEFAULT 0, sample TEXT NOT NULL DEFAULT '[]', error TEXT, computed_at INTEGER NOT NULL
    );
  `);
}

export interface ChainFillDeps {
  rpc?: ChainRpc;
  /** 按市场确认:这一笔(交易、钱包)在成交接口里吗。默认读 /v2/trades?condition=。 */
  confirm?: (
    condition: string,
    tx: string,
    wallet: string,
    sinceSec: number,
  ) => Promise<boolean>;
  /** 代币 → 市场;默认查 token_map。 */
  conditionOf?: (asset: string) => string | null;
}

const defaultConfirm = async (
  condition: string,
  tx: string,
  wallet: string,
  sinceSec: number,
): Promise<boolean> => {
  const r = await getMarketTrades(
    { condition, takerOnly: true },
    { untilTs: sinceSec, maxPages: 2 },
  );
  const w = wallet.toLowerCase();
  return r.rows.some(
    (t) =>
      t.transactionHash.toLowerCase() === tx &&
      t.proxyWallet.toLowerCase() === w,
  );
};

/** 对一个整点小时（hourSec = 小时开始）跑一遍，写进 chain_fill_check。从不抛。 */
export async function runChainFillCheck(
  db: DB,
  hourSec: number,
  nowSec: number,
  deps: ChainFillDeps = {},
): Promise<ChainFillRow> {
  const rpc = deps.rpc ?? createChainRpc();
  const conditionOf =
    deps.conditionOf ??
    ((asset: string) =>
      (
        db
          .prepare("SELECT condition_id FROM token_map WHERE token_id = ?")
          .get(asset) as { condition_id: string | null } | undefined
      )?.condition_id ?? null);
  const confirm = deps.confirm ?? defaultConfirm;
  const row: ChainFillRow = {
    hour: hourSec,
    status: "na",
    chainCount: 0,
    chainUsd: 0,
    matched: 0,
    apiOnly: 0,
    missing: 0,
    missingUsd: 0,
    unchecked: 0,
    undecoded: 0,
    blocksScanned: 0,
    blocksTotal: 0,
    calls: 0,
    sample: [],
    error: null,
    computedAt: nowSec,
  };
  try {
    const start = rpc.calls;
    const range = await hourBlocks(rpc, hourSec, hourSec + 3600);
    if ("error" in range) {
      row.error = range.error;
    } else {
      row.blocksTotal = Math.max(0, range.to - range.from + 1);
      const win = sampleWindow(range.from, range.to, hourSec);
      const scan = await scanFills(
        rpc,
        win.from,
        win.to,
        CHAIN_FILLS.callBudget - (rpc.calls - start),
      );
      row.blocksScanned = Math.max(0, scan.through - win.from + 1);
      row.undecoded = scan.undecoded;
      row.error = scan.error;
      if (row.blocksScanned > 0) {
        row.status = scan.through >= win.to ? "ok" : "partial";
        const big = takerFills(scan.events).filter(
          (f) => f.usd >= CHAIN_FILLS.minUsd,
        );
        let confirms = 0;
        for (const f of big) {
          row.chainCount++;
          row.chainUsd += f.usd;
          if (seenLocally(db, f.tx, f.wallet)) {
            row.matched++;
            continue;
          }
          const cond = f.asset ? conditionOf(f.asset) : null;
          if (!cond || confirms >= CHAIN_FILLS.confirmMax) {
            row.unchecked++;
            continue;
          }
          confirms++;
          let found = false;
          try {
            found = await confirm(cond, f.tx, f.wallet, hourSec);
          } catch {
            row.unchecked++;
            continue;
          }
          if (found) {
            row.apiOnly++;
          } else {
            row.missing++;
            row.missingUsd += f.usd;
            if (row.sample.length < CHAIN_FILLS.sampleMax)
              row.sample.push(f.tx);
          }
        }
      }
    }
    row.calls = rpc.calls - start;
  } catch (e) {
    row.status = "na";
    row.error = e instanceof Error ? e.message : String(e);
  }
  writeChainFillRow(db, row);
  return row;
}

export function writeChainFillRow(db: DB, r: ChainFillRow): void {
  db.prepare(
    `INSERT INTO chain_fill_check (hour, status, chain_count, chain_usd, matched, api_only, missing, missing_usd, unchecked,
       undecoded, blocks_scanned, blocks_total, calls, sample, error, computed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(hour) DO UPDATE SET status = excluded.status, chain_count = excluded.chain_count, chain_usd = excluded.chain_usd,
       matched = excluded.matched, api_only = excluded.api_only, missing = excluded.missing, missing_usd = excluded.missing_usd,
       unchecked = excluded.unchecked, undecoded = excluded.undecoded, blocks_scanned = excluded.blocks_scanned,
       blocks_total = excluded.blocks_total, calls = excluded.calls, sample = excluded.sample, error = excluded.error,
       computed_at = excluded.computed_at`,
  ).run(
    r.hour,
    r.status,
    r.chainCount,
    r.chainUsd,
    r.matched,
    r.apiOnly,
    r.missing,
    r.missingUsd,
    r.unchecked,
    r.undecoded,
    r.blocksScanned,
    r.blocksTotal,
    r.calls,
    JSON.stringify(r.sample),
    r.error,
    r.computedAt,
  );
}

// ------------------------------------------------------------------ 引擎钩子

let inFlight = false;

/** 该读的小时:上一个整点小时,整点过后 delaySec 才读;已经有行的不读。 */
export function dueChainFillHour(db: DB, nowSec: number): number | null {
  const hour = Math.floor((nowSec - CHAIN_FILLS.delaySec) / 3600) * 3600 - 3600;
  const have = db
    .prepare("SELECT 1 FROM chain_fill_check WHERE hour = ?")
    .get(hour);
  return have ? null : hour;
}

/** 引擎每轮调:该读就在后台读一次(同一时刻只有一个在飞),顺手清过期的行。从不抛。 */
export function maybeChainFillCheck(
  db: DB,
  nowSec: number = Math.floor(Date.now() / 1000),
  deps: ChainFillDeps = {},
): Promise<ChainFillRow | null> | null {
  if (inFlight) return null;
  let hour: number | null;
  try {
    hour = dueChainFillHour(db, nowSec);
  } catch {
    return null;
  }
  if (hour == null) return null;
  inFlight = true;
  return runChainFillCheck(db, hour, nowSec, deps)
    .then((r) => {
      db.prepare("DELETE FROM chain_fill_check WHERE hour < ?").run(
        nowSec - CHAIN_FILLS.keepDays * 86_400,
      );
      console.log(`[chain-fills] ${chainFillLogLine(r)}`);
      return r;
    })
    .catch((e) => {
      console.error("[chain-fills] failed", e);
      return null;
    })
    .finally(() => {
      inFlight = false;
    });
}

export function resetChainFillsForTest(): void {
  inFlight = false;
}

export function chainFillLogLine(r: ChainFillRow): string {
  const h = new Date(r.hour * 1000).toISOString().slice(0, 13);
  return `${h}h ${r.status} chain=${r.chainCount} ($${Math.round(r.chainUsd)}) matched=${r.matched} apiOnly=${r.apiOnly} missing=${r.missing} ($${Math.round(r.missingUsd)}) unchecked=${r.unchecked} undecoded=${r.undecoded} blocks=${r.blocksScanned}/${r.blocksTotal} calls=${r.calls}${r.error ? ` error=${r.error}` : ""}`;
}

// ------------------------------------------------------------------ 读数

export interface ChainFillSummary {
  hours: number;
  okHours: number;
  partialHours: number;
  naHours: number;
  chainCount: number;
  chainUsd: number;
  matched: number;
  apiOnly: number;
  missing: number;
  missingUsd: number;
  unchecked: number;
  undecoded: number;
  /** 按金额算的漏掉比例;一笔都没有为 null。 */
  missRate: number | null;
  verdict: "missing" | "clean" | "thin";
  sample: string[];
  lastHour: number | null;
}

/** 近 days 天的合计和结论。 */
export function readChainFillSummary(
  db: DB,
  nowSec: number,
  days = 7,
): ChainFillSummary {
  const rows = db
    .prepare(
      "SELECT * FROM chain_fill_check WHERE hour >= ? ORDER BY hour DESC",
    )
    .all(nowSec - days * 86_400) as Record<string, unknown>[];
  const n = (r: Record<string, unknown>, k: string) => Number(r[k] ?? 0) || 0;
  const s: ChainFillSummary = {
    hours: rows.length,
    okHours: 0,
    partialHours: 0,
    naHours: 0,
    chainCount: 0,
    chainUsd: 0,
    matched: 0,
    apiOnly: 0,
    missing: 0,
    missingUsd: 0,
    unchecked: 0,
    undecoded: 0,
    missRate: null,
    verdict: "thin",
    sample: [],
    lastHour: rows.length > 0 ? n(rows[0], "hour") : null,
  };
  for (const r of rows) {
    if (r.status === "ok") s.okHours++;
    else if (r.status === "partial") s.partialHours++;
    else s.naHours++;
    s.chainCount += n(r, "chain_count");
    s.chainUsd += n(r, "chain_usd");
    s.matched += n(r, "matched");
    s.apiOnly += n(r, "api_only");
    s.missing += n(r, "missing");
    s.missingUsd += n(r, "missing_usd");
    s.unchecked += n(r, "unchecked");
    s.undecoded += n(r, "undecoded");
    if (s.sample.length < CHAIN_FILLS.sampleMax) {
      try {
        for (const tx of JSON.parse(String(r.sample ?? "[]")) as string[])
          if (s.sample.length < CHAIN_FILLS.sampleMax) s.sample.push(tx);
      } catch {
        // 坏行跳过
      }
    }
  }
  if (s.chainUsd > 0) s.missRate = s.missingUsd / s.chainUsd;
  // 结论要有至少一天的整小时读数和 20 笔以上的大额成交;不够写「样本不足」。
  if (s.okHours + s.partialHours >= 24 && s.chainCount >= 20)
    s.verdict =
      (s.missRate ?? 0) > CHAIN_FILLS.missRateLine ? "missing" : "clean";
  return s;
}
