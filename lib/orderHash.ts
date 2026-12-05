// 链上订单哈希（拆单聚合 S35，P33）的探针部分：按交易哈希读 Polygon 上的交易回执，在交易所合约的成交
// 事件里找订单哈希、挂单方、吃单方。规格先探后做：在 GitHub 的运行器上读几笔已知的大额成交（云端开发
// 容器连不上 Polygon 的公共节点），三件都读得到才做校准脚本和卡片，读不到就搁置。
//
// 不靠事件签名的哈希（库里没有 keccak），按形状认：交易所的成交事件 OrderFilled 有三个带索引的参数
// （订单哈希、挂单方、吃单方），日志的 topics 就是 [签名, 订单哈希, 挂单方, 吃单方]。一个钱包自己那张
// 订单的成交，它在「挂单方」那一格（订单的 maker 就是下单的钱包）；它吃掉别人的挂单时，它在「吃单方」
// 那一格。两格里都找得到这个钱包、订单哈希是非零的 32 字节，就算读到了。

/** 交易回执里的一条日志（只要用得到的几项）。 */
export interface ReceiptLog {
  address: string;
  topics: string[];
  data: string;
}

const TOPIC_RE = /^0x[0-9a-fA-F]{64}$/;
const ZERO_TOPIC = `0x${"0".repeat(64)}`;
const ADDRESS_TOPIC_RE = /^0x0{24}[0-9a-f]{40}$/;

/** 地址补成 32 字节的 topic（小写）。 */
export const addressTopic = (wallet: string): string =>
  `0x${wallet.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;

/** topic 里的地址（后 20 字节）。 */
export const topicAddress = (topic: string): string =>
  `0x${topic.slice(-40).toLowerCase()}`;

export interface OrderHashEvidence {
  /** 回执里的日志条数。 */
  logs: number;
  /** 形状像成交事件的（四个 topic、第二个是非零的 32 字节）：按第一个 topic（事件签名）计数。 */
  fillShapes: Record<string, number>;
  /** 这个钱包在「挂单方」那一格的：它自己那张订单的订单哈希。 */
  ownOrderHashes: string[];
  /** 这个钱包在「吃单方」那一格的条数：它吃掉的别人的挂单。 */
  asTaker: number;
  /** 这些日志是哪几个合约发的。 */
  contracts: string[];
  /** 认出这个钱包的日志按事件签名计数（挂单方、吃单方两格合起来）。 */
  walletShapes: Record<string, number>;
}

/** 一笔交易的回执日志里，这个钱包的订单哈希、挂单方、吃单方读不读得到。 */
export function orderHashEvidence(
  logs: readonly ReceiptLog[],
  wallet: string,
): OrderHashEvidence {
  const me = addressTopic(wallet);
  const fillShapes: Record<string, number> = {};
  const own = new Set<string>();
  const contracts = new Set<string>();
  let asTaker = 0;
  const walletShapes: Record<string, number> = {};
  for (const l of logs) {
    const t = (l.topics ?? []).map((x) => String(x).toLowerCase());
    if (t.length !== 4 || !t.every((x) => TOPIC_RE.test(x))) continue;
    if (t[1] === ZERO_TOPIC) continue;
    // 第二个 topic 是地址（前 12 字节是 0）的不是订单哈希：ERC-1155 的 TransferSingle(operator, from,
    // to) 也是四个 topic，形状一样（探针第一轮就被它混进来过）。
    if (ADDRESS_TOPIC_RE.test(t[1])) continue;
    fillShapes[t[0]] = (fillShapes[t[0]] ?? 0) + 1;
    if (t[2] === me || t[3] === me) {
      walletShapes[t[0]] = (walletShapes[t[0]] ?? 0) + 1;
    }
    if (t[2] === me) {
      own.add(t[1]);
      contracts.add(l.address.toLowerCase());
    }
    if (t[3] === me) {
      asTaker++;
      contracts.add(l.address.toLowerCase());
    }
  }
  return {
    logs: logs.length,
    fillShapes,
    ownOrderHashes: [...own],
    asTaker,
    contracts: [...contracts],
    walletShapes,
  };
}

/**
 * 读一笔交易的回执，依次试每个节点。读不到（HTTP 错、节点报错、超时、交易还没有回执）返回 null，
 * 带上最后一个错误说明。
 */
export async function fetchReceiptLogs(
  txHash: string,
  rpcs: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ logs: ReceiptLog[]; rpc: string } | { error: string }> {
  let error = "没有节点可试";
  for (const rpc of rpcs) {
    try {
      const res = await fetchImpl(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_getTransactionReceipt",
          params: [txHash],
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        error = `${new URL(rpc).host} HTTP ${res.status}`;
        continue;
      }
      const json = (await res.json()) as {
        result?: { logs?: ReceiptLog[] } | null;
        error?: { message?: string };
      };
      if (json.error) {
        error = `${new URL(rpc).host}: ${json.error.message ?? "节点报错"}`;
        continue;
      }
      if (!json.result || !Array.isArray(json.result.logs)) {
        error = `${new URL(rpc).host}: 没有回执`;
        continue;
      }
      return { logs: json.result.logs, rpc };
    } catch (e) {
      error = `${new URL(rpc).host}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return { error };
}
