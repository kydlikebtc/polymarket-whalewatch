import { describe, expect, it } from "vitest";
import {
  addressTopic,
  fetchReceiptLogs,
  orderHashEvidence,
  topicAddress,
} from "./orderHash";

// 链上订单哈希探针（拆单聚合 S35，P33）的纯函数。都是假地址、假哈希。

const W = "0xfa4e000000000000000000000000000000003301";
const OTHER = "0xfa4e000000000000000000000000000000003302";
const EXCHANGE = "0xfa4e0000000000000000000000000000000ee001";
const SIG = `0x${"d0".repeat(32)}`;
const MATCHED = `0x${"63".repeat(32)}`;
const XFER = `0x${"c3".repeat(32)}`;
const H1 = `0x${"a1".repeat(32)}`;
const H2 = `0x${"b2".repeat(32)}`;

const log = (topics: string[]) => ({ address: EXCHANGE, topics, data: "0x" });

describe("回执里的订单哈希", () => {
  it("钱包在挂单方那一格是它自己的订单；在吃单方那一格是它吃掉的挂单", () => {
    const ev = orderHashEvidence(
      [
        // 别人的挂单被 W 吃掉：挂单方 OTHER，吃单方 W。
        log([SIG, H2, addressTopic(OTHER), addressTopic(W)]),
        // W 自己那张订单：挂单方 W，吃单方是交易所。
        log([SIG, H1, addressTopic(W), addressTopic(EXCHANGE)]),
        // 别的形状：三个 topic 的、订单哈希是零的，都不算。
        log([MATCHED, H1, addressTopic(W)]),
        log([SIG, `0x${"0".repeat(64)}`, addressTopic(W), addressTopic(OTHER)]),
        // ERC-1155 TransferSingle(operator, from, to)：第二个 topic 是地址，不算。
        log([
          XFER,
          addressTopic(EXCHANGE),
          addressTopic(W),
          addressTopic(OTHER),
        ]),
      ],
      W.toUpperCase().replace("0X", "0x"),
    );
    expect(ev).toEqual({
      logs: 5,
      fillShapes: { [SIG]: 2 },
      ownOrderHashes: [H1],
      asTaker: 1,
      contracts: [EXCHANGE],
      walletShapes: { [SIG]: 2 },
    });
    expect(topicAddress(addressTopic(W))).toBe(W);
  });

  it("读回执：第一个节点报错就试下一个；都不行带上原因", async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      if (url.includes("bad")) return new Response("nope", { status: 503 });
      return Response.json({
        result: {
          logs: [log([SIG, H1, addressTopic(W), addressTopic(EXCHANGE)])],
        },
      });
    }) as unknown as typeof fetch;
    const ok = await fetchReceiptLogs(
      "0xabc",
      ["https://bad.example", "https://good.example"],
      fake,
    );
    expect(calls).toEqual(["https://bad.example", "https://good.example"]);
    expect(ok).toMatchObject({ rpc: "https://good.example" });
    const none = (async () =>
      Response.json({ result: null })) as unknown as typeof fetch;
    expect(
      await fetchReceiptLogs("0xabc", ["https://a.example"], none),
    ).toEqual({
      error: "a.example: 没有回执",
    });
  });
});
