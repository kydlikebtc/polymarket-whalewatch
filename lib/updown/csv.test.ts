import { describe, expect, it } from "vitest";
import { buildCyclesCsv, CYCLES_CSV_COLUMNS, cyclesCsvFilename } from "./csv";
import type { CycleView } from "./read";
import type { Fill, Side } from "./types";

const T0 = 1_800_000_000; // 2027-01-15T08:00:00Z

const cv = (over: Partial<CycleView> = {}): CycleView => ({
  id: 7,
  conditionId: "0xc1",
  slug: "btc-updown-5m-1800000000",
  variant: "stop10_keep",
  coin: "btc",
  duration: "5m",
  windowStart: T0,
  notional: 20,
  shares: 20,
  status: "settled",
  scenario: "no_trigger",
  flags: [],
  fills: [],
  triggers: [],
  triggerOffsetSec: null,
  proceeds: 0,
  feeUsd: 0,
  slippageUsd: 0,
  redeemUsd: 20,
  pnlGross: 0,
  pnlNet: 0,
  winner: "up",
  voidReason: null,
  ...over,
});

const fill = (side: Side, triggerMs: number, over: Partial<Fill> = {}): Fill => ({
  side,
  trigger_ts_ms: triggerMs,
  trigger_bid: 0.1,
  exec_ts_ms: triggerMs + 250,
  exec_bid: 0.099,
  spread: 0.01,
  depth_at_bid: 500,
  shares_sold: 20,
  avg_price: 0.0975,
  proceeds: 1.95,
  fee: 0.1234,
  slippage_usd: 0.05,
  levels: 2,
  partial: false,
  ...over,
});

/** 正文第 i 行(0 = 表头)按逗号切开 —— 只用于不含引号字段的行。 */
const cells = (csv: string, i: number) => csv.split("\n")[i].split(",");
const col = (name: string) => CYCLES_CSV_COLUMNS.indexOf(name);

describe("buildCyclesCsv", () => {
  it("表头固定顺序、英文 snake_case;正文每轮一行,末尾换行", () => {
    const csv = buildCyclesCsv([cv(), cv({ id: 8 })]);
    expect(csv.split("\n")[0]).toBe(
      "cycle_id,variant,coin,duration,window_start_utc,window_start_unix,slug,status,scenario,void_reason,flags,notional,shares,trigger_side,trigger_offset_sec,trigger_up_offset_sec,trigger_down_offset_sec,exec_bid,trigger_bid,avg_price,shares_sold,slippage_usd,fee_usd,proceeds,redeem_usd,pnl_gross,pnl_net,winner",
    );
    expect(csv.endsWith("\n")).toBe(true);
    expect(csv.split("\n")).toHaveLength(4); // 表头 + 2 行 + 末尾空串
    expect(buildCyclesCsv([])).toBe(`${CYCLES_CSV_COLUMNS.join(",")}\n`);
  });

  it("一轮止损打在输方:逐列取值;exec_bid / trigger_bid / avg_price / shares_sold 取首笔成交;只有一边触发时另一边偏移为空", () => {
    const trig = T0 * 1000 + 261_321;
    const csv = buildCyclesCsv([
      cv({
        scenario: "loser_stopped",
        triggers: [{ side: "down", tsMs: trig }],
        triggerOffsetSec: 261.321,
        fills: [fill("down", trig)],
        proceeds: 1.95,
        feeUsd: 0.1234,
        slippageUsd: 0.05,
        pnlGross: 1.95,
        pnlNet: 1.8266,
      }),
    ]);
    expect(csv.split("\n")[1]).toBe(
      "7,stop10_keep,btc,5m,2027-01-15T08:00:00.000Z,1800000000,btc-updown-5m-1800000000,settled,loser_stopped,,,20,20,down,261.321,,261.321,0.099,0.1,0.0975,20,0.05,0.1234,1.95,20,1.95,1.8266,up",
    );
  });

  it("两边都触发:trigger_side / trigger_offset_sec 是首个触发,两边各自的偏移分列;首笔成交按成交时间", () => {
    const up = T0 * 1000 + 12_500;
    const down = T0 * 1000 + 250_250;
    const csv = buildCyclesCsv([
      cv({
        scenario: "both_stopped",
        triggers: [
          { side: "up", tsMs: up },
          { side: "down", tsMs: down },
        ],
        triggerOffsetSec: 12.5,
        fills: [
          fill("up", up, { exec_bid: 0.097, avg_price: 0.095 }),
          fill("down", down),
        ],
      }),
    ]);
    const r = cells(csv, 1);
    expect(r[col("trigger_side")]).toBe("up");
    expect(r[col("trigger_offset_sec")]).toBe("12.5");
    expect(r[col("trigger_up_offset_sec")]).toBe("12.5");
    expect(r[col("trigger_down_offset_sec")]).toBe("250.25");
    expect(r[col("exec_bid")]).toBe("0.097");
    expect(r[col("avg_price")]).toBe("0.095");
  });

  it("trigger_offset_sec 列为空(旧数据未回填)时按首个触发现算", () => {
    const r = cells(
      buildCyclesCsv([
        cv({
          scenario: "winner_stopped",
          triggers: [{ side: "up", tsMs: T0 * 1000 + 99_999 }],
          triggerOffsetSec: null,
        }),
      ]),
      1,
    );
    expect(r[col("trigger_offset_sec")]).toBe("99.999");
    expect(r[col("trigger_up_offset_sec")]).toBe("99.999");
  });

  it("空值:剔除轮的结局 / 盈亏 / 赎回 / 费 / 赢方与未触发轮的触发、成交列都留空(不写 null / NaN)", () => {
    const r = cells(
      buildCyclesCsv([
        cv({
          status: "void",
          scenario: null,
          voidReason: "downtime",
          feeUsd: null,
          redeemUsd: null,
          pnlGross: null,
          pnlNet: null,
          winner: null,
        }),
      ]),
      1,
    );
    expect(r).toHaveLength(CYCLES_CSV_COLUMNS.length);
    for (const name of [
      "scenario",
      "flags",
      "trigger_side",
      "trigger_offset_sec",
      "trigger_up_offset_sec",
      "trigger_down_offset_sec",
      "exec_bid",
      "trigger_bid",
      "avg_price",
      "shares_sold",
      "fee_usd",
      "redeem_usd",
      "pnl_gross",
      "pnl_net",
      "winner",
    ]) {
      expect([name, r[col(name)]]).toEqual([name, ""]);
    }
    expect(r[col("status")]).toBe("void");
    expect(r[col("void_reason")]).toBe("downtime");
    expect(r[col("slippage_usd")]).toBe("0");
  });

  it("负数用 ASCII 负号、不加引号;浮点尾巴抹到最多 6 位小数;标记用 | 连接", () => {
    const r = cells(
      buildCyclesCsv([
        cv({
          scenario: "winner_stopped",
          flags: ["early_trigger", "unfilled"],
          pnlGross: -18.000000000000004,
          pnlNet: -18.1234,
          slippageUsd: 5.551115123125783e-17,
          proceeds: 1.8740000000000001,
        }),
      ]),
      1,
    );
    expect(r[col("pnl_net")]).toBe("-18.1234");
    expect(r[col("pnl_gross")]).toBe("-18");
    expect(r[col("slippage_usd")]).toBe("0");
    expect(r[col("proceeds")]).toBe("1.874");
    expect(r[col("flags")]).toBe("early_trigger|unfilled");
    expect(r.join(",")).not.toContain("−");
  });

  it("字符串按 RFC 4180 转义:含逗号 / 引号 / 换行的字段加引号、引号翻倍", () => {
    const line = buildCyclesCsv([
      cv({ status: "void", scenario: null, voidReason: 'manual, "ops"\nnote' }),
    ])
      .split("\n")
      .slice(1)
      .join("\n");
    expect(line).toContain(',void,,"manual, ""ops""\nnote",');
  });
});

describe("cyclesCsvFilename", () => {
  it("updown-cycles-<coin|all>-<duration|all>-<days>d.csv", () => {
    expect(cyclesCsvFilename({ coin: "btc", duration: "5m", days: 30 })).toBe(
      "updown-cycles-btc-5m-30d.csv",
    );
    expect(cyclesCsvFilename({ coin: null, duration: null, days: 7 })).toBe(
      "updown-cycles-all-all-7d.csv",
    );
    expect(cyclesCsvFilename({ coin: "eth", duration: null, days: 365 })).toBe(
      "updown-cycles-eth-all-365d.csv",
    );
  });
});
