// 链上订单哈希校准的研究脚本(拆单聚合 S35,P33;规则见 lib/orders/hashCalibration.ts 文件头)。
// 不进产品:在 GitHub 的运行器或自己的电脑上跑,生产服务器不读链。
//
// 用法:
//   WW_BASE_URL=https://站点 ADMIN_TOKEN=… npm run order-hash-calibrate
//   … npm run order-hash-calibrate -- --dry-run      # 只打印结果,不写回
//   POLYGON_RPCS=https://a,https://b 换节点(默认和余额读数用的同一组公共节点)
//
// 先 GET /api/admin/orders/hash-calibration?sample=1 取样本,按交易哈希读回执(每笔最多试 3 轮,
// 同时读 4 笔),calibrate() 比完 POST 回同一个接口。退出码:0 = 写回了(或 dry run);1 = 出错。
import { fetchReceiptLogs, type ReceiptLog } from "../lib/orderHash";
import {
  calibrate,
  type CalibrationRun,
  type HashSample,
} from "../lib/orders/hashCalibration";
import { DEFAULT_RPCS } from "../lib/pusdBalance";

const ATTEMPTS = 3;
const PARALLEL = 4;

async function readReceipts(
  txs: readonly string[],
  rpcs: readonly string[],
): Promise<Map<string, ReceiptLog[]>> {
  const out = new Map<string, ReceiptLog[]>();
  let next = 0;
  const worker = async () => {
    while (next < txs.length) {
      const tx = txs[next++];
      for (let i = 0; i < ATTEMPTS; i++) {
        const r = await fetchReceiptLogs(tx, rpcs);
        if ("logs" in r) {
          out.set(tx.toLowerCase(), r.logs);
          break;
        }
        if (i === ATTEMPTS - 1) console.error(`读不到 ${tx}:${r.error}`);
        else await new Promise((ok) => setTimeout(ok, 1000 * (i + 1)));
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return out;
}

async function main(): Promise<number> {
  const base = process.env.WW_BASE_URL?.replace(/\/$/, "");
  const token = process.env.ADMIN_TOKEN;
  if (!base || !token) {
    console.error("要 WW_BASE_URL 和 ADMIN_TOKEN");
    return 1;
  }
  const dryRun = process.argv.includes("--dry-run");
  const rpcs = process.env.POLYGON_RPCS
    ? process.env.POLYGON_RPCS.split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_RPCS;
  const url = `${base}/api/admin/orders/hash-calibration`;
  const headers = { "x-admin-token": token };
  const res = await fetch(`${url}?sample=1`, { headers });
  if (!res.ok) {
    console.error(`取样本 HTTP ${res.status}`);
    return 1;
  }
  const { sample } = (await res.json()) as { sample: HashSample };
  const txs = [
    ...new Set(sample.orders.flatMap((o) => o.fills.map((f) => f.tx))),
  ];
  console.log(`样本 ${sample.orders.length} 张合单、${txs.length} 笔交易`);
  const receipts = await readReceipts(txs, rpcs);
  const run: CalibrationRun = {
    runAt: Math.floor(Date.now() / 1000),
    since: sample.since,
    ...calibrate(sample.orders, receipts),
  };
  console.log(JSON.stringify(run));
  if (dryRun) return 0;
  const post = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(run),
  });
  if (!post.ok) {
    console.error(`写回 HTTP ${post.status}:${await post.text()}`);
    return 1;
  }
  console.log("写回了");
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
