// 引擎循环的展示元数据 —— 公开状态页 /status 与运营页 /manage 共用。
//
// 抽出来的理由很具体:这两处各自维护过一份 LOOP_LABEL,一旦引擎加了循环
// (delivery 就是后加的),漏改的那一处会把新循环显示成裸 key「delivery」,
// 而恰恰是公开状态页最不该出现内部标识符。阈值不在这里 —— 它是引擎事实,
// 归 lib/health.ts 的 LOOP_STALE_AFTER_SEC,这里只管怎么念给人听。

import type { DisplayLoop } from "../lib/displayLoops";

export interface LoopMeta {
  /** 人话名字。 */
  label: string;
  /** 正常节奏,让读者能自己判断「多久没心跳算不对」。 */
  cadence: string;
  /** 这个循环挂了,用户会看不到什么 —— 状态页要答的是这个,不是内部架构。 */
  impact: string;
}

export const LOOP_META: Record<string, LoopMeta> = {
  alert: {
    label: "大额成交告警",
    cadence: "每 4 秒",
    impact: "大额与聪明钱成交不再推送",
  },
  consensus: {
    label: "聪明钱共识 + 策略跟单",
    cadence: "每 5 分钟",
    impact: "共识信号与策略买入停止产生",
  },
  outcome_backfill: {
    label: "结算回填(战绩验证)",
    cadence: "每 10 分钟",
    impact: "已结算市场的胜负不再回填,战绩会停在旧数字",
  },
  delivery: {
    label: "对外信号投递",
    cadence: "每 30 秒",
    impact: "频道与 webhook 收不到新信号",
  },
  market_daily: {
    label: "每日市场聚合",
    cadence: "每 30 分钟",
    impact: "市场脉搏五榜与确信指数停更,日榜/分歧帖跟着静默",
  },
  updown_sim: {
    label: "涨跌模拟录制",
    cadence: "每 10 秒",
    impact: "涨跌模拟单停止录制与结算,/updown 数据停在旧窗口",
  },
  orders: {
    label: "合单引擎",
    cadence: "每 4 秒",
    impact: "成交不再归并成合单（影子运行中，推送不受影响）",
  },
  // 𝕏 播报只在配了 X 凭证的部署里启动,因此**不在** lib/health 的
  // LOOP_STALE_AFTER_SEC 里(没配就永远不该判它缺席)。但它一旦跑起来就会
  // 打心跳,于是会出现在 /status 与 /manage 的循环表里 —— 没有这一条,
  // 那两处会把它显示成裸 key「x_broadcast」,正是本模块存在的理由。
  x_broadcast: {
    label: "𝕏 自动播报",
    cadence: "每 60 秒",
    impact: "X 上停止自动发帖(Telegram 与站内不受影响)",
  },
};

/**
 * 展示型循环(持仓快照、组合单、未平仓量、重仓市场结算进度、行情快照)的展示元数据,/status
 * 「展示页的数据」那一块用。
 *
 * 它们刻意不打心跳(理由见 worker/embeddedEngine.ts 各自那段),所以不在上面的
 * LOOP_META 里;状态读自 lib/displayLoops.ts。多一个 href:停了就是这一页停在旧数据上。
 * 三段文案以变量传进 t(),coverage 闸扫不到 —— 英文由 app/loopRegistry.test.ts 守着。
 */
export const DISPLAY_LOOP_META: Record<
  DisplayLoop,
  LoopMeta & { href: string }
> = {
  smart_positions: {
    label: "持仓快照",
    cadence: "每小时",
    impact: "持仓榜与持仓变动停在旧快照",
    href: "/holdings",
  },
  combos: {
    label: "组合单收录",
    cadence: "每分钟",
    impact: "组合单雷达收不到新成交",
    href: "/combos",
  },
  oi_snapshot: {
    label: "未平仓量快照",
    cadence: "每天 UTC 0–6 点",
    impact: "脉搏「未平仓量」停在旧的一天",
    href: "/pulse",
  },
  settlement_watch: {
    label: "重仓市场结算进度",
    cadence: "每 10 分钟",
    impact: "持仓榜上的挑战期、争议中标记停在旧状态",
    href: "/holdings",
  },
  market_snapshot: {
    label: "行情快照",
    cadence: "每 5 分钟",
    impact: "全市场总表停在旧的价格和成交上",
    href: "/markets",
  },
};

/** 未登记的循环回退成 key 本身 —— 宁可难看,不可漏显示一个真在跑的循环。 */
export function loopMeta(loop: string): LoopMeta {
  return (
    LOOP_META[loop] ?? {
      label: loop,
      cadence: "—",
      impact: "—",
    }
  );
}
