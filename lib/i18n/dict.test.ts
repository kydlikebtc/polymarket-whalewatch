import { describe, it, expect } from "vitest";
import { DICT } from "./dict";
import { DICT_COMMON } from "./dict/common";
import { DICT_HOME } from "./dict/home";
import { DICT_ALERTS } from "./dict/alerts";
import { DICT_CONSENSUS } from "./dict/consensus";
import { DICT_ACCUMULATION } from "./dict/accumulation";
import { DICT_DISCOVERY } from "./dict/discovery";
import { DICT_FOLLOW } from "./dict/follow";
import { DICT_DEEP } from "./dict/deep";
import { DICT_WALLET } from "./dict/wallet";
import { DICT_MARKET } from "./dict/market";
import { DICT_GLOSSARY } from "./dict/glossary";
import { DICT_MISC } from "./dict/misc";
import { DICT_STATUS } from "./dict/status";
import { DICT_PULSE } from "./dict/pulse";
import { DICT_CALIBRATION } from "./dict/calibration";
import { DICT_SELFTEST } from "./dict/selftest";
import { DICT_GUIDE } from "./dict/guide";
import { DICT_UPDOWN } from "./dict/updown";
import { DICT_HOLDINGS } from "./dict/holdings";
import { DICT_COMBOS } from "./dict/combos";
import { DICT_EVENT } from "./dict/event";
import { DICT_DOCS } from "./dict/docs";
import { DICT_MARKETS } from "./dict/markets";
import { DICT_OVERVIEW } from "./dict/overview";
import { DICT_SEARCH } from "./dict/search";
import { DICT_FILTERS } from "./dict/filters";
import { DICT_CALENDAR } from "./dict/calendar";
import { DICT_CATEGORY } from "./dict/category";
import { DICT_HEATMAP } from "./dict/heatmap";
import { DICT_YIELD } from "./dict/yield";
import { DICT_EVENTS } from "./dict/events";
import { DICT_WHALES } from "./dict/whales";
import { DICT_OI } from "./dict/oi";
import { DICT_FLOW } from "./dict/flow";
import { DICT_WIPEOUT } from "./dict/wipeout";
import { DICT_VOLUME } from "./dict/volume";
import { DICT_COMPARE } from "./dict/compare";
import { DICT_OPPORTUNITIES } from "./dict/opportunities";
import { DICT_INDICES } from "./dict/indices";
import { DICT_RECAP } from "./dict/recap";
import { DICT_RECORD_PAGE } from "./dict/recordPage";
import { DICT_API_DOCS } from "./dict/apiDocs";
import { DICT_DEVELOPERS } from "./dict/developers";
import { DICT_PERPS } from "./dict/perps";
import { DICT_NEW_MARKETS } from "./dict/newMarkets";
import { DICT_REWARDS } from "./dict/rewards";
import { DICT_VOICES } from "./dict/voices";
import { DICT_SPORTS } from "./dict/sports";

// 字典卫生:四条规则挡住四类真实事故 ——
//  1. 空译文 → 英文界面出现空洞;
//  2. 译文=原文 → 假翻译(键值抄反或占位没删);
//  3. 占位符集合不一致 → 英文丢变量({n} 消失,数字不见);
//  4. 跨分片同键异值 → 后导入的分片静默覆盖前者(真实发生过:deep 的
//     「胜率: win rate」把 consensus/discovery 的「Win rate」改成小写,
//     四个页面的表头跟着变,没有任何报错)。
function placeholders(s: string): string[] {
  return [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

const SHARDS: [string, Record<string, string>][] = [
  ["common", DICT_COMMON],
  ["home", DICT_HOME],
  ["alerts", DICT_ALERTS],
  ["consensus", DICT_CONSENSUS],
  ["accumulation", DICT_ACCUMULATION],
  ["discovery", DICT_DISCOVERY],
  ["follow", DICT_FOLLOW],
  ["deep", DICT_DEEP],
  ["wallet", DICT_WALLET],
  ["market", DICT_MARKET],
  ["glossary", DICT_GLOSSARY],
  ["misc", DICT_MISC],
  ["status", DICT_STATUS],
  // 2026-08-28 补录:这两片自内容引擎批次(08-27)出生起就没进过本名单,
  // 跨分片撞车检查对它们一直裸奔 —— 第一梯队五件套批次顺手锁上。
  ["pulse", DICT_PULSE],
  ["calibration", DICT_CALIBRATION],
  ["selftest", DICT_SELFTEST],
  ["guide", DICT_GUIDE],
  ["updown", DICT_UPDOWN],
  ["holdings", DICT_HOLDINGS],
  ["combos", DICT_COMBOS],
  ["event", DICT_EVENT],
  ["docs", DICT_DOCS],
  ["markets", DICT_MARKETS],
  ["overview", DICT_OVERVIEW],
  ["search", DICT_SEARCH],
  ["filters", DICT_FILTERS],
  ["calendar", DICT_CALENDAR],
  ["category", DICT_CATEGORY],
  ["heatmap", DICT_HEATMAP],
  ["yield", DICT_YIELD],
  ["events", DICT_EVENTS],
  ["whales", DICT_WHALES],
  ["oi", DICT_OI],
  ["flow", DICT_FLOW],
  ["wipeout", DICT_WIPEOUT],
  ["volume", DICT_VOLUME],
  ["compare", DICT_COMPARE],
  ["opportunities", DICT_OPPORTUNITIES],
  ["indices", DICT_INDICES],
  ["recap", DICT_RECAP],
  ["recordPage", DICT_RECORD_PAGE],
  ["apiDocs", DICT_API_DOCS],
  ["developers", DICT_DEVELOPERS],
  ["perps", DICT_PERPS],
  ["newMarkets", DICT_NEW_MARKETS],
  ["rewards", DICT_REWARDS],
  ["voices", DICT_VOICES],
  ["sports", DICT_SPORTS],
];

describe("DICT hygiene", () => {
  const entries = Object.entries(DICT);
  it("has entries", () => {
    expect(entries.length).toBeGreaterThan(0);
  });
  it("no empty translations", () => {
    const empty = entries.filter(([, v]) => v.trim() === "");
    expect(empty.map(([k]) => k)).toEqual([]);
  });
  it("no value === key fake translations (只查含汉字的键 —— 语言中立键天然同形)", () => {
    const fake = entries.filter(([k, v]) => k === v && /[一-鿿]/.test(k));
    expect(fake.map(([k]) => k)).toEqual([]);
  });
  it("placeholder sets match between zh key and en value", () => {
    const mismatched = entries.filter(
      ([k, v]) =>
        JSON.stringify(placeholders(k)) !== JSON.stringify(placeholders(v)),
    );
    expect(mismatched.map(([k]) => k)).toEqual([]);
  });
  it("no cross-shard key collisions with DIFFERENT values (静默覆盖)", () => {
    const seen = new Map<string, { shard: string; value: string }>();
    const conflicts: string[] = [];
    for (const [shard, dict] of SHARDS) {
      for (const [k, v] of Object.entries(dict)) {
        const prev = seen.get(k);
        // 同键同值是无害的刻意复用(如两页共用「金额」);同键异值才是事故。
        if (prev && prev.value !== v) {
          conflicts.push(
            `${JSON.stringify(k)}: ${prev.shard}=${JSON.stringify(prev.value)} vs ${shard}=${JSON.stringify(v)}`,
          );
        } else if (!prev) {
          seen.set(k, { shard, value: v });
        }
      }
    }
    expect(conflicts).toEqual([]);
  });
});
