import { describe, expect, it } from "vitest";
import type { AbilityReport, AbilitySide } from "../../lib/abilityList";
import { ABILITY_RULES } from "../../lib/abilityList";
import {
  abilityLedger,
  abilityRuleNote,
  pText,
  sideRow,
  walletRow,
} from "./abilityListView";

const side = (o: Partial<AbilitySide["excess"]> = {}): AbilitySide => ({
  wallets: 2,
  bets: 1_200,
  won: 70,
  expected: 61.25,
  excess: { n: 120, markets: 90, ret: 0.0729, lo: -0.01, hi: 0.156, ...o },
});
const report = {
  live: false,
  lastRun: null,
  candidates: 1_900,
  tested: 1_400,
  status: { ok: 600, thin: 700, busy: 90, error: 10 },
  listed: 41,
  overlap: 23,
  pool: 640,
  poolTested: 300,
  rows: [],
  rules: ABILITY_RULES,
} as unknown as AbilityReport;

describe("能力名单卡片的文字", () => {
  it("一行台账和口径说明", () => {
    expect(abilityLedger(report)).toBe(
      "候选 1,900 个钱包，测过 1,400 个：够 30 个事件的 600 个，事件太少 700 个，自动化账户 90 个，没读到 10 个 · 名单上 41 个，其中 23 个也在现在的池子里 · 还没开始检验（引擎启动后几分钟开始）",
    );
    expect(abilityRuleNote(report)).toContain(
      "第一笔 $2,000 以上、价格在 5¢ 到 95¢ 的买入",
    );
  });

  it("并排成绩一行；没有已结算的写横杠", () => {
    expect(sideRow("ability", "能力名单", side())).toEqual({
      key: "ability",
      label: "能力名单",
      bets: "1,200 注，已结算 120",
      events: "90",
      won: "70 / 61.3",
      excess: "+7.3 个百分点",
      range: "−1.0 到 +15.6 个百分点",
    });
    expect(
      sideRow(
        "pool",
        "现在的池子",
        side({ n: 0, markets: 0, ret: null, lo: null, hi: null }),
      ),
    ).toMatchObject({ won: "—", excess: "—", range: "—" });
  });

  it("名单一行", () => {
    expect(pText(0.0001)).toBe("不到 0.1%");
    expect(pText(0.0123)).toBe("1.2%");
    expect(
      walletRow({
        wallet: "0x1234567890123456789012345678901234567890",
        inPool: true,
        events: 210,
        cost: 100_000,
        pnl: 12_345,
        p: 0.002,
        listedAt: 1,
      }),
    ).toMatchObject({
      text: "0x1234…7890",
      pool: "在",
      events: "210",
      roi: "12.3%",
      p: "0.2%",
    });
  });
});
