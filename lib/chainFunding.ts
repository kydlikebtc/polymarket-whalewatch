// 钱包的链上入金（下一轮脑暴 W18「疑似同一人」，2026-12-11）。
//
// 读 Polygon 节点（默认和 PUSD 余额同一组公共节点，lib/pusdBalance.ts）：钱包第一笔活动前后，抵押币
// （PUSD、USDC.e、USDC）转进这个钱包的 Transfer 日志，第一笔是谁打的。
// 节点的 eth_getLogs 一次能扫的块数有上限（各家不同，报错文字也不同），这里从大往小试，记住每个节点认的大小；
// 每次调用都计数，调用方按预算停。云端开发容器连不上 Polygon，形状在 PR 金丝雀上探
// （lib/upstreamCanaryProbes.ts 的 chain-wallet-funding，12-11 三轮的结论写在 lib/sameEntityChain.ts）。

import { DEFAULT_RPCS } from "./pusdBalance";

/** 抵押币：PUSD（现在入金铸出来的）、USDC.e（老的抵押币）、原生 USDC。都是 6 位小数。 */
export const COLLATERAL_TOKENS: Readonly<Record<string, string>> = {
  "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb": "PUSD",
  "0x2791bca1f2de4661ed88a30c99a7a9449aa84174": "USDC.e",
  "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359": "USDC",
};
const TOKEN_DECIMALS = 1e6;

/** Transfer(address,address,uint256) 的事件签名。 */
export const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const HEX_RE = /^0x[0-9a-fA-F]*$/;

export const addressTopic = (a: string): string =>
  `0x${a.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
const topicAddress = (t: string): string => `0x${t.slice(-40).toLowerCase()}`;
const hex = (n: number): string =>
  `0x${Math.max(0, Math.floor(n)).toString(16)}`;

export interface RpcLog {
  address?: string;
  topics?: string[];
  data?: string;
  transactionHash?: string;
  blockNumber?: string;
  logIndex?: string;
}

export interface TransferLog {
  token: string;
  /** PUSD、USDC.e、USDC。 */
  symbol: string;
  from: string;
  to: string;
  usd: number;
  tx: string;
  block: number;
  logIndex: number;
}

/** 一条日志读成抵押币转账；不是抵押币的、形状不对的给 null。 */
export function parseTransfer(log: RpcLog): TransferLog | null {
  const token = String(log.address ?? "").toLowerCase();
  const symbol = COLLATERAL_TOKENS[token];
  if (!symbol) return null;
  const t = (log.topics ?? []).map((x) => String(x).toLowerCase());
  if (t.length !== 3 || t[0] !== TRANSFER_TOPIC) return null;
  const data = String(log.data ?? "");
  if (!HEX_RE.test(data) || data.length < 3) return null;
  const block = Number.parseInt(String(log.blockNumber ?? ""), 16);
  const logIndex = Number.parseInt(String(log.logIndex ?? "0x0"), 16);
  const tx = String(log.transactionHash ?? "").toLowerCase();
  if (!Number.isFinite(block) || !/^0x[0-9a-f]{64}$/.test(tx)) return null;
  return {
    token,
    symbol,
    from: topicAddress(t[1]),
    to: topicAddress(t[2]),
    usd: Number(BigInt(data)) / TOKEN_DECIMALS,
    tx,
    block,
    logIndex: Number.isFinite(logIndex) ? logIndex : 0,
  };
}

export type RpcResult<T> = { result: T; rpc: string } | { error: string };

/** 一组节点：按顺序试，每次调用都计数（调用方按 calls 管预算）。 */
export interface ChainRpc {
  call<T>(method: string, params: unknown[]): Promise<RpcResult<T>>;
  /** 到现在发出去几次请求（换节点重试也算）。 */
  readonly calls: number;
  /** 每个节点认的 eth_getLogs 块数（试出来的），没试过的不在里面。 */
  readonly logRange: Map<string, number>;
}

export function createChainRpc(
  opts: {
    rpcs?: readonly string[];
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
): ChainRpc {
  const rpcs = opts.rpcs ?? DEFAULT_RPCS;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  let calls = 0;
  const logRange = new Map<string, number>();
  return {
    get calls() {
      return calls;
    },
    logRange,
    async call<T>(method: string, params: unknown[]): Promise<RpcResult<T>> {
      let error = "没有节点可试";
      for (const rpc of rpcs) {
        const host = new URL(rpc).host;
        calls++;
        try {
          const res = await fetchImpl(rpc, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) {
            error = `${host} HTTP ${res.status}`;
            continue;
          }
          const json = (await res.json()) as {
            result?: T;
            error?: { message?: string; code?: number };
          };
          if (json.error) {
            error = `${host}: ${json.error.message ?? "节点报错"}`;
            continue;
          }
          if (json.result === undefined) {
            error = `${host}: 没有 result`;
            continue;
          }
          return { result: json.result, rpc };
        } catch (e) {
          error = `${host}: ${e instanceof Error ? e.message : String(e)}`;
        }
      }
      return { error };
    },
  };
}

interface RpcBlock {
  number?: string;
  timestamp?: string;
}

async function blockHead(
  rpc: ChainRpc,
  tag: string | number,
): Promise<{ number: number; ts: number } | null> {
  const r = await rpc.call<RpcBlock | null>("eth_getBlockByNumber", [
    typeof tag === "number" ? hex(tag) : tag,
    false,
  ]);
  if ("error" in r || !r.result) return null;
  const number = Number.parseInt(String(r.result.number ?? ""), 16);
  const ts = Number.parseInt(String(r.result.timestamp ?? ""), 16);
  return Number.isFinite(number) && Number.isFinite(ts) ? { number, ts } : null;
}

/** 最新块。 */
export const latestBlock = (rpc: ChainRpc) => blockHead(rpc, "latest");

/**
 * 某个时刻附近的块号（差 10 分钟以内就停，最多 4 次修正）。Polygon 出块大约 2 秒，但历年变过，所以
 * 按两次读数之间的实际速度修正。读不到给 null。
 */
export async function blockAt(
  rpc: ChainRpc,
  ts: number,
  head?: { number: number; ts: number },
): Promise<number | null> {
  const top = head ?? (await latestBlock(rpc));
  if (!top) return null;
  if (ts >= top.ts) return top.number;
  let guess = Math.max(1, Math.round(top.number - (top.ts - ts) / 2));
  for (let i = 0; i < 4; i++) {
    const b = await blockHead(rpc, guess);
    if (!b) return null;
    const off = ts - b.ts;
    if (Math.abs(off) <= 600) return b.number;
    const span = top.number - b.number;
    const rate = span > 0 ? (top.ts - b.ts) / span : 2;
    guess = Math.max(
      1,
      Math.min(top.number, Math.round(b.number + off / (rate > 0 ? rate : 2))),
    );
  }
  return guess;
}

/** eth_getLogs 一次扫多少块：先试大的，节点嫌大就减半，到下限还不行就算读不到。 */
export const LOG_RANGE_START = 50_000;
export const LOG_RANGE_MIN = 1_000;

const RANGE_ERROR_RE =
  /range|limit|too many|too large|exceed|maximum|max |query returned more|10000|response size|timeout|timed out/i;

/**
 * 一段块里转进（to）或转出（from）这个地址的抵押币。分段扫，按节点认的大小；maxCalls 用完就停，
 * complete=false（只读到前面一段）。日志按块号、日志序号排。
 */
export async function transferLogs(
  rpc: ChainRpc,
  q: { to?: string; from?: string },
  fromBlock: number,
  toBlock: number,
  maxCalls: number,
): Promise<{
  logs: TransferLog[];
  complete: boolean;
  /** 扫完了的最后一个块（一段都没扫完是 fromBlock − 1）。 */
  through: number;
  error?: string;
  calls: number;
}> {
  const start = rpc.calls;
  const topics: (string | null)[] = [
    TRANSFER_TOPIC,
    q.from ? addressTopic(q.from) : null,
    q.to ? addressTopic(q.to) : null,
  ];
  const out: TransferLog[] = [];
  let at = fromBlock;
  let size = Math.max(...[...rpc.logRange.values(), 0]) || LOG_RANGE_START;
  let lastError: string | undefined;
  while (at <= toBlock) {
    if (rpc.calls - start >= maxCalls) {
      return {
        logs: sortLogs(out),
        complete: false,
        through: at - 1,
        error: lastError,
        calls: rpc.calls - start,
      };
    }
    const end = Math.min(toBlock, at + size - 1);
    const r = await rpc.call<RpcLog[]>("eth_getLogs", [
      {
        address: Object.keys(COLLATERAL_TOKENS),
        topics,
        fromBlock: hex(at),
        toBlock: hex(end),
      },
    ]);
    if ("error" in r) {
      lastError = r.error;
      if (RANGE_ERROR_RE.test(r.error) && size > LOG_RANGE_MIN) {
        size = Math.max(LOG_RANGE_MIN, Math.floor(size / 2));
        continue;
      }
      return {
        logs: sortLogs(out),
        complete: false,
        through: at - 1,
        error: r.error,
        calls: rpc.calls - start,
      };
    }
    if (!Array.isArray(r.result)) {
      return {
        logs: sortLogs(out),
        complete: false,
        through: at - 1,
        error: `${new URL(r.rpc).host}: 日志不是数组`,
        calls: rpc.calls - start,
      };
    }
    const host = new URL(r.rpc).host;
    rpc.logRange.set(host, Math.max(rpc.logRange.get(host) ?? 0, end - at + 1));
    for (const l of r.result) {
      const t = parseTransfer(l);
      if (t) out.push(t);
    }
    at = end + 1;
  }
  return {
    logs: sortLogs(out),
    complete: true,
    through: toBlock,
    calls: rpc.calls - start,
  };
}

const sortLogs = (l: TransferLog[]): TransferLog[] =>
  l.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);

/** 地址上有没有合约代码（合约 = 交易所、跨链桥、代理钱包这类，不算一个人）。读不到给 null。 */
export async function isContract(
  rpc: ChainRpc,
  address: string,
): Promise<boolean | null> {
  if (!ADDRESS_RE.test(address)) return null;
  const r = await rpc.call<string>("eth_getCode", [address, "latest"]);
  if ("error" in r || typeof r.result !== "string") return null;
  return r.result !== "0x" && r.result !== "0x0" && r.result.length > 2;
}

/** 这个地址发过几笔交易（nonce）。热钱包、中继发过成千上万笔。读不到给 null。 */
export async function sentCount(
  rpc: ChainRpc,
  address: string,
): Promise<number | null> {
  if (!ADDRESS_RE.test(address)) return null;
  const r = await rpc.call<string>("eth_getTransactionCount", [
    address,
    "latest",
  ]);
  if ("error" in r || typeof r.result !== "string") return null;
  const n = Number.parseInt(r.result, 16);
  return Number.isFinite(n) ? n : null;
}

/** 一笔交易是谁发的、发给谁（tx.from、tx.to）。读不到给 null。 */
export async function txEnds(
  rpc: ChainRpc,
  hash: string,
): Promise<{ from: string; to: string | null } | null> {
  const r = await rpc.call<{ from?: string; to?: string | null } | null>(
    "eth_getTransactionByHash",
    [hash],
  );
  if ("error" in r || !r.result) return null;
  const from = String(r.result.from ?? "").toLowerCase();
  if (!ADDRESS_RE.test(from)) return null;
  const to = r.result.to ? String(r.result.to).toLowerCase() : null;
  return { from, to };
}

/** 一笔交易回执里所有抵押币转账（看一笔入金或提现在链上走了哪几步）。 */
export async function receiptTransfers(
  rpc: ChainRpc,
  hash: string,
): Promise<TransferLog[] | null> {
  const r = await rpc.call<{ logs?: RpcLog[] } | null>(
    "eth_getTransactionReceipt",
    [hash],
  );
  if ("error" in r || !r.result || !Array.isArray(r.result.logs)) return null;
  return sortLogs(
    r.result.logs
      .map((l) => parseTransfer(l))
      .filter((t): t is TransferLog => t != null),
  );
}
