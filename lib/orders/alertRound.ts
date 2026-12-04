import type { AlertConditions } from "../alertConditions";
import type { Trade } from "../types";
import {
  orderFetchFloor,
  orderPushLive,
  type OrderEngineConfig,
} from "./config";
import type { OrderDeliveryResult } from "./delivery";
import type { OrderEngine, OrderRoundResult } from "./engine";

// 提醒循环的一轮（拆单聚合 S10 起）：只抓一次成交，同时交给逐笔规则和合单引擎。
//
// - 抓取下限：引擎开着时取现有下限和 floorUsd 里较小的一个；关着时和改动前一样。逐笔规则自己在
//   内存里按 minUsd 筛，行为不变。
// - 逐笔规则这一轮抛错（抓取之后），引擎照样用已经抓到的成交跑完自己这一轮；抓取本身失败时两边
//   都没有成交，引擎这一轮不跑。提醒条件整个关掉时逐笔规则不抓取（和改动前一样），引擎用空的
//   一轮收掉该收的单。
// - 引擎出错只回报给调用方记日志，不影响逐笔规则的结果和它的心跳。
// - 合单推送（S11）开着时（引擎开着、push 是 on），逐笔规则这一轮拿不到推送函数（perFillPush 为
//   false），只入库；Telegram 改由合单投递发。投递在引擎这一步之后跑，不管引擎这一轮成没成（之前
//   轮次的事件照样要发、要改）；投递出错同样只回报。推送关着时逐笔规则和改动前完全一样。
// - 逐笔规则开跑之前先告诉调用方这一轮推不推（notePushMode），调用方记下这一轮写的提醒行属于
//   哪一边（markPushAlertIds）。Discord 按它分逐笔事件和合单事件，和 Telegram 是同一个判断。
// - 配置里关掉引擎的那一轮（阶段 1 验收 F1）：引擎停下，正式链全部结束、还开着的正式合单收单，
//   原因记 switch，和合单推送从开到关一样；投递照常在后面跑，根消息改到定稿，有延迟的路由按
//   收单时刻发定稿卡片。之后关着的轮次什么都不读不写。收单出错只回报，逐笔规则照跑。
// 心跳由调用方打（worker/embeddedEngine.ts 里的 beat 调用是循环登记表的判据）。

export interface AlertRoundInput {
  engine: OrderEngine;
  conditions: AlertConditions;
  orderConfig: OrderEngineConfig;
  /** 引擎之外的现有下限（今天是 min(minUsd, 10,000)）。 */
  baseFloorUsd: number;
  /** 按下限抓一次成交。 */
  fetchTrades: (floorUsd: number) => Promise<Trade[]>;
  /**
   * 跑逐笔规则：拿到只抓一次的抓取函数、锚点回调（引擎没在跑时是 undefined），和这一轮逐笔规则
   * 推不推送（合单推送开着时是 false：只入库）。
   */
  runAlert: (io: {
    fetchTrades: () => Promise<Trade[]>;
    onMatched?: (t: Trade) => void;
    perFillPush: boolean;
  }) => Promise<number>;
  /**
   * 逐笔规则开跑之前调用，live 是这一轮合单推送开着（逐笔规则不推送）。调用方据此记下这一轮逐笔
   * 规则写的提醒行属于哪一边（lib/orders/config.ts 的 markPushAlertIds）。抛错算逐笔规则这一轮失败。
   */
  notePushMode?: (live: boolean) => void;
  /** 合单推送的投递（lib/orders/delivery.ts），引擎这一步之后跑；没给就不投递。 */
  deliver?: () => Promise<OrderDeliveryResult>;
  nowSec: number;
  /** 引擎这一轮之前要先启动时的起算时刻和回看秒数（由调用方按「进程启动时开着」还是「中途打开」给）。 */
  startAt: () => { startTs: number; lookbackSec: number };
}

export type AlertRoundOrders =
  /**
   * 引擎关着：这一轮什么都不读不写。刚关掉的那一轮收掉了正式链时带 switched（收单的合单数、
   * 结束的链数）。
   */
  | { status: "disabled"; switched?: { closed: number; ended: number } }
  /** 抓取失败，没有成交可吃，引擎这一轮不跑。 */
  | { status: "no-fetch" }
  | { status: "ok"; result: OrderRoundResult }
  | { status: "error"; error: unknown };

export type AlertRoundDelivery =
  /** 没给投递函数。 */
  | { status: "skipped" }
  | { status: "ok"; result: OrderDeliveryResult }
  | { status: "error"; error: unknown };

export interface AlertRoundResult {
  alert: { ok: true; fired: number } | { ok: false; error: unknown };
  orders: AlertRoundOrders;
  delivery: AlertRoundDelivery;
  /** 这一轮逐笔规则推不推送（合单推送开着时不推）。 */
  perFillPush: boolean;
  /** 这一轮实际用的抓取下限；没抓是 null。 */
  floorUsd: number | null;
  /** 抓到几行；没抓或抓取失败是 null。 */
  fetched: number | null;
}

export async function runAlertRound(
  input: AlertRoundInput,
): Promise<AlertRoundResult> {
  const { engine, conditions, orderConfig, nowSec } = input;
  // 关着的轮次：引擎这一步的结果在这里就定了（停下、收掉正式链，见 OrderEngine.disable）。
  let off: AlertRoundOrders | null = null;
  if (orderConfig.enabled && !engine.running) {
    const { startTs, lookbackSec } = input.startAt();
    engine.start(startTs, lookbackSec, nowSec);
  } else if (!orderConfig.enabled) {
    try {
      const r = engine.disable(nowSec);
      off =
        r.closed > 0 || r.ended > 0
          ? { status: "disabled", switched: r }
          : { status: "disabled" };
    } catch (error) {
      off = { status: "error", error };
    }
  }

  const floorUsd = orderFetchFloor(input.baseFloorUsd, orderConfig);
  const perFillPush = !orderPushLive(orderConfig);
  // 抓取在逐笔规则里面发生；结果放进这个盒子，引擎从这里拿。
  const box: { trades: Trade[] | null; floorUsd: number | null } = {
    trades: null,
    floorUsd: null,
  };
  const fetchOnce = async () => {
    box.floorUsd = floorUsd;
    const trades = await input.fetchTrades(floorUsd);
    box.trades = trades;
    return trades;
  };

  let alert: AlertRoundResult["alert"];
  try {
    input.notePushMode?.(!perFillPush);
    const fired = await input.runAlert({
      fetchTrades: fetchOnce,
      onMatched: engine.running ? engine.noteMatched : undefined,
      perFillPush,
    });
    alert = { ok: true, fired };
  } catch (error) {
    alert = { ok: false, error };
  }

  let orders: AlertRoundOrders;
  const trades: readonly Trade[] | null =
    box.trades ?? (conditions.enabled ? null : []);
  if (off) orders = off;
  else if (!engine.running) orders = { status: "disabled" };
  else if (trades == null) orders = { status: "no-fetch" };
  else {
    try {
      const result = await engine.runRound({
        trades,
        conditions,
        config: orderConfig,
        nowSec,
      });
      orders = { status: "ok", result };
    } catch (error) {
      orders = { status: "error", error };
    }
  }
  let delivery: AlertRoundDelivery = { status: "skipped" };
  if (input.deliver) {
    try {
      delivery = { status: "ok", result: await input.deliver() };
    } catch (error) {
      delivery = { status: "error", error };
    }
  }
  return {
    alert,
    orders,
    delivery,
    perFillPush,
    floorUsd: box.floorUsd,
    fetched: box.trades == null ? null : box.trades.length,
  };
}

/**
 * 这一轮该打哪几个心跳。alert：逐笔规则这一轮没抛错（和改动前一样，抛错的那一轮不打）。
 * orders：引擎这一步跑完了，包括配置里关掉、什么都不做的轮次；抓取失败没跑、或者出错的不打。
 */
export function roundBeats(round: AlertRoundResult): {
  alert: boolean;
  orders: boolean;
} {
  return {
    alert: round.alert.ok,
    orders: round.orders.status === "ok" || round.orders.status === "disabled",
  };
}
