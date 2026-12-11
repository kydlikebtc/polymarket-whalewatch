import {
  type ChainRpc,
  blockAt,
  createChainRpc,
  isContract,
  latestBlock,
  receiptTransfers,
  sentCount,
  type TransferLog,
  transferLogs,
  txEnds,
  ZERO_ADDRESS,
} from "./chainFunding";
import type { DB } from "./db";
import { ENTITY_RULES } from "./sameEntity";
import { getWalletAges } from "./walletAge";

// 疑似同一人的链上读数（下一轮脑暴 W18，2026-12-11）：每 10 分钟一轮，按 Polygon 节点的调用预算读一批候选
// 钱包的第一笔入金是谁打的，存进 wallet_chain、chain_addresses（lib/sameEntity.ts 读）。
//
// 候选：近 30 天同步出手够格的钱包对两边，加上近 7 天本站记下大额、聪明钱成交最多的 300 个钱包。
// 入金（一个钱包读一次，出错或没扫完的一天后再读）：第一笔活动（wallet_age）前 1 天到后 1 小时转进来的
// 抵押币，第一笔是谁打的。转账的 from 是普通地址就是它；是 0x0（铸出来的）或者合约，就看同一笔交易里别的
// 抵押币转账有没有普通地址打出来的，再不行看交易发起人。热钱包、中继也照存，读的时候按发过几笔交易剔掉。
//
// 节点：默认用 PUSD 余额那一组公共节点。PR 金丝雀 12-11 量的：publicnode 往回 14 天的日志都读得到、一次认
// 1,000 到 6,250 块，两个月前的块一律 HTTP 403；1rpc.io 一次只认 50 块。所以默认只读第一笔活动在
// FUND_PUBLIC_DAYS 天以内的钱包，更老的记成 old、不花调用。设了 ENTITY_RPC_URLS（逗号分隔，能读老日志的
// 节点，比如带 key 的归档节点）就只用它们，不限年龄，以前记成 old 的也重读。
// 每轮最多 60 次节点调用、2 分钟；用完就停，下一轮接着。只读，不进告警、推送和战绩。

/**
 * 用公共节点时只读第一笔活动在这么多天以内的钱包：金丝雀量到 publicnode 往回 14 天都读得到，扣掉入金窗口
 * 往前的 1 天，再留一天余量。
 */
export const FUND_PUBLIC_DAYS = 12;

export const ENTITY_CHAIN = {
  /** 每轮间隔。 */
  stepSec: 600,
  /** 每轮最多几次节点调用。 */
  passCalls: 60,
  /** 每轮最多多久。 */
  passMs: 120_000,
  /** 一次 eth_getLogs 扫描最多几次调用。 */
  scanCalls: 25,
  /** 入金看第一笔活动前多久到后多久。 */
  fundBeforeSec: 86_400,
  fundAfterSec: 3_600,
  /** 用公共节点时只读第一笔活动在这么多天以内的钱包（公共节点不给老日志）。 */
  fundPublicDays: FUND_PUBLIC_DAYS,
  /** 入金出错、没扫完的，多久以后再读。 */
  fundRetrySec: 86_400,
  /** 候选：近几天的大额、聪明钱成交。 */
  candidateDays: 7,
  candidateMax: 300,
  /** 表留多久。 */
  chainKeepDays: 365,
  addressKeepDays: 30,
} as const;

export const ENTITY_RUN_KEY = "same_entity_run";
/** 能读老日志的节点（逗号分隔）；不设就用公共节点、只读新钱包。 */
export const ENTITY_RPC_ENV = "ENTITY_RPC_URLS";

/** ENTITY_RPC_URLS 里认得出的 https 地址；没有给 null。 */
export function entityRpcUrls(
  env: Record<string, string | undefined> = process.env,
): string[] | null {
  const list = String(env[ENTITY_RPC_ENV] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^https:\/\/[^\s]+$/.test(s));
  return list.length > 0 ? list : null;
}
const DAY_SEC = 86_400;
const utcDay = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 10);

export interface EntityChainRun {
  at: number;
  /** 这一轮读了几个钱包的入金。 */
  funding: number;
  /** 入金找到了普通地址的。 */
  funded: number;
  /** 太老、公共节点读不到，记成 old 的（不花调用）。 */
  old: number;
  /** 用的是 ENTITY_RPC_URLS（能读老日志）。 */
  archive: boolean;
  calls: number;
  errors: number;
  /** 预算或时间用完，还有没读的。 */
  stopped: boolean;
  /** 还在排队的。 */
  fundingLeft: number;
  lastError: string | null;
}

/** 候选钱包：同步出手够格的在前，再按近 7 天的大额、聪明钱成交金额。小写、去重。 */
export function entityCandidates(db: DB, nowSec: number): string[] {
  const fromDay = utcDay(nowSec - (ENTITY_RULES.syncDays - 1) * DAY_SEC);
  const sync = db
    .prepare(
      `SELECT wallet_a, wallet_b FROM wallet_sync_pairs WHERE day >= ?
        GROUP BY wallet_a, wallet_b
       HAVING SUM(syncs) >= ? AND COUNT(DISTINCT condition_id) >= ?`,
    )
    .all(fromDay, ENTITY_RULES.minSyncs, ENTITY_RULES.minSyncMarkets) as {
    wallet_a: string;
    wallet_b: string;
  }[];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (w: string) => {
    const k = w.toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(k) || seen.has(k)) return;
    seen.add(k);
    out.push(k);
  };
  for (const r of sync) {
    push(r.wallet_a);
    push(r.wallet_b);
  }
  const alerted = db
    .prepare(
      `SELECT lower(json_extract(payload, '$.proxyWallet')) AS w,
              SUM(CAST(json_extract(payload, '$.size') AS REAL) * CAST(json_extract(payload, '$.price') AS REAL)) AS usd
         FROM alerts
        WHERE created_at >= ? AND type IN ('large', 'smart') AND json_valid(payload)
        GROUP BY w ORDER BY usd DESC LIMIT ?`,
    )
    .all(
      nowSec - ENTITY_CHAIN.candidateDays * DAY_SEC,
      ENTITY_CHAIN.candidateMax,
    ) as {
    w: string | null;
  }[];
  for (const r of alerted) if (r.w) push(r.w);
  return out;
}

interface ChainRow {
  wallet: string;
  read_at: number;
  funding_status: string;
}

/** 地址是不是合约、发过几笔交易：先查 chain_addresses（30 天内读过的），没有再问节点。 */
async function addressInfo(
  db: DB,
  rpc: ChainRpc,
  address: string,
  nowSec: number,
): Promise<{ contract: boolean | null; sent: number | null }> {
  const row = db
    .prepare(
      `SELECT contract, sent, read_at FROM chain_addresses WHERE address = ?`,
    )
    .get(address) as
    | { contract: number | null; sent: number | null; read_at: number }
    | undefined;
  if (
    row &&
    row.read_at >= nowSec - ENTITY_CHAIN.addressKeepDays * DAY_SEC &&
    row.contract != null
  ) {
    return { contract: row.contract === 1, sent: row.sent };
  }
  const contract = await isContract(rpc, address);
  const sent = contract === false ? await sentCount(rpc, address) : null;
  db.prepare(
    `INSERT INTO chain_addresses (address, contract, sent, read_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(address) DO UPDATE SET contract = excluded.contract, sent = excluded.sent, read_at = excluded.read_at`,
  ).run(address, contract == null ? null : contract ? 1 : 0, sent, nowSec);
  return { contract, sent };
}

/** 第一笔入金是谁打的：转账本身 → 同一笔交易里别的抵押币转账 → 交易发起人，取第一个普通地址。 */
export async function resolveFunder(
  db: DB,
  rpc: ChainRpc,
  wallet: string,
  first: TransferLog,
  nowSec: number,
): Promise<{ funder: string; via: "transfer" | "receipt" | "sender" } | null> {
  const isPerson = async (a: string): Promise<boolean> =>
    a !== ZERO_ADDRESS &&
    a !== wallet &&
    (await addressInfo(db, rpc, a, nowSec)).contract === false;
  if (await isPerson(first.from))
    return { funder: first.from, via: "transfer" };
  const steps = await receiptTransfers(rpc, first.tx);
  for (const s of steps ?? []) {
    if (s.from === first.from && s.to === first.to) continue;
    if (await isPerson(s.from)) return { funder: s.from, via: "receipt" };
  }
  const ends = await txEnds(rpc, first.tx);
  if (ends && (await isPerson(ends.from)))
    return { funder: ends.from, via: "sender" };
  return null;
}

async function readFunding(
  db: DB,
  rpc: ChainRpc,
  wallet: string,
  head: { number: number; ts: number },
  nowSec: number,
  ageOf: (w: string) => Promise<number | null>,
  archive: boolean,
): Promise<{ status: string; error: string | null }> {
  const write = (
    status: string,
    f: {
      first?: number | null;
      funder?: string | null;
      via?: string | null;
      tx?: string | null;
      usd?: number | null;
      symbol?: string | null;
      error?: string | null;
    } = {},
  ) =>
    db
      .prepare(
        `INSERT INTO wallet_chain (wallet, read_at, first_ts, funding_status, funder, via, fund_tx, fund_usd, fund_symbol, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(wallet) DO UPDATE SET read_at = excluded.read_at, first_ts = excluded.first_ts,
           funding_status = excluded.funding_status, funder = excluded.funder, via = excluded.via,
           fund_tx = excluded.fund_tx, fund_usd = excluded.fund_usd, fund_symbol = excluded.fund_symbol,
           error = excluded.error`,
      )
      .run(
        wallet,
        nowSec,
        f.first ?? null,
        status,
        f.funder ?? null,
        f.via ?? null,
        f.tx ?? null,
        f.usd ?? null,
        f.symbol ?? null,
        f.error ?? null,
      );
  const first = await ageOf(wallet);
  if (first == null) {
    write("noage");
    return { status: "noage", error: null };
  }
  if (!archive && first < nowSec - ENTITY_CHAIN.fundPublicDays * DAY_SEC) {
    write("old", { first });
    return { status: "old", error: null };
  }
  const fromB = await blockAt(rpc, first - ENTITY_CHAIN.fundBeforeSec, head);
  const toB = await blockAt(rpc, first + ENTITY_CHAIN.fundAfterSec, head);
  if (fromB == null || toB == null) {
    write("error", { first, error: "块号没读到" });
    return { status: "error", error: "块号没读到" };
  }
  const scan = await transferLogs(
    rpc,
    { to: wallet },
    fromB,
    toB,
    ENTITY_CHAIN.scanCalls,
  );
  const firstIn = scan.logs[0];
  if (!firstIn) {
    const status = scan.complete ? "none" : scan.error ? "error" : "partial";
    write(status, { first, error: scan.error ?? null });
    return { status, error: scan.error ?? null };
  }
  const who = await resolveFunder(db, rpc, wallet, firstIn, nowSec);
  write(who ? "ok" : "nofunder", {
    first,
    funder: who?.funder ?? null,
    via: who?.via ?? null,
    tx: firstIn.tx,
    usd: firstIn.usd,
    symbol: firstIn.symbol,
  });
  return { status: who ? "ok" : "nofunder", error: null };
}

/** 清过期的行。 */
export function pruneEntityChain(db: DB, nowSec: number): void {
  db.prepare(`DELETE FROM wallet_chain WHERE read_at < ?`).run(
    nowSec - ENTITY_CHAIN.chainKeepDays * DAY_SEC,
  );
  db.prepare(`DELETE FROM chain_addresses WHERE read_at < ?`).run(
    nowSec - ENTITY_CHAIN.addressKeepDays * DAY_SEC,
  );
}

/** 一轮：补入金，节点调用或时间用完就停。结果记进 config（same_entity_run）。 */
export async function runEntityChainPass(
  db: DB,
  opts: {
    rpc?: ChainRpc;
    /** 节点能读老日志（默认看 ENTITY_RPC_URLS 设没设）。 */
    archive?: boolean;
    nowSec?: number;
    ageOf?: (w: string) => Promise<number | null>;
    nowMs?: () => number;
  } = {},
): Promise<EntityChainRun> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const nowMs = opts.nowMs ?? (() => Date.now());
  const custom = entityRpcUrls();
  const archive = opts.archive ?? custom != null;
  const rpc = opts.rpc ?? createChainRpc(custom ? { rpcs: custom } : {});
  const ageOf =
    opts.ageOf ??
    (async (w: string) =>
      (await getWalletAges(db, [w]))[w.toLowerCase()] ?? null);
  const startMs = nowMs();
  pruneEntityChain(db, nowSec);
  const candidates = entityCandidates(db, nowSec);
  const rows = new Map<string, ChainRow>();
  const sel = db.prepare(
    `SELECT wallet, read_at, funding_status FROM wallet_chain WHERE wallet = ?`,
  );
  for (const w of candidates) {
    const r = sel.get(w) as ChainRow | undefined;
    if (r) rows.set(w, r);
  }
  const fundingQueue = candidates.filter((w) => {
    const r = rows.get(w);
    if (!r) return true;
    // 换成能读老日志的节点以后，以前太老没读的重读。
    if (archive && r.funding_status === "old") return true;
    return (
      (r.funding_status === "error" ||
        r.funding_status === "partial" ||
        r.funding_status === "noage") &&
      r.read_at < nowSec - ENTITY_CHAIN.fundRetrySec
    );
  });
  const run: EntityChainRun = {
    at: nowSec,
    funding: 0,
    funded: 0,
    old: 0,
    archive,
    calls: 0,
    errors: 0,
    stopped: false,
    fundingLeft: fundingQueue.length,
    lastError: null,
  };
  const out = (): EntityChainRun => {
    run.calls = rpc.calls;
    db.prepare(
      `INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(ENTITY_RUN_KEY, JSON.stringify(run));
    return run;
  };
  if (fundingQueue.length === 0) return out();
  const head = await latestBlock(rpc);
  if (!head) {
    run.errors++;
    run.stopped = true;
    run.lastError = "最新块没读到";
    return out();
  }
  const spent = () =>
    rpc.calls >= ENTITY_CHAIN.passCalls ||
    nowMs() - startMs >= ENTITY_CHAIN.passMs;
  for (const w of fundingQueue) {
    if (spent()) {
      run.stopped = true;
      return out();
    }
    const r = await readFunding(db, rpc, w, head, nowSec, ageOf, archive);
    run.funding++;
    run.fundingLeft--;
    if (r.status === "ok") run.funded++;
    if (r.status === "old") run.old++;
    if (r.error) {
      run.errors++;
      run.lastError = r.error;
    }
  }
  return out();
}

/** 上一轮的记录（管理页卡片读）。 */
export function readEntityChainRun(db: DB): EntityChainRun | null {
  const row = db
    .prepare(`SELECT value FROM config WHERE key = ?`)
    .get(ENTITY_RUN_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as EntityChainRun;
  } catch {
    return null;
  }
}

/** 引擎日志一行。 */
export function entityChainLogLine(r: EntityChainRun): string {
  return `[sameEntity] 入金 ${r.funding} 个（找到 ${r.funded}，太老没读 ${r.old}），节点 ${r.calls} 次，出错 ${r.errors}${r.stopped ? `，还排着 ${r.fundingLeft}` : ""}${r.lastError ? `；最近一次错误：${r.lastError}` : ""}`;
}
