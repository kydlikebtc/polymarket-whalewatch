// 合并字典 —— 分片按页面拆(并行施工零冲突),此处唯一汇合点。
// 重复键后导入者胜;卫生规则见 lib/i18n/dict.test.ts。
import { DICT_COMMON } from "./common";
import { DICT_HOME } from "./home";
import { DICT_ALERTS } from "./alerts";
import { DICT_CONSENSUS } from "./consensus";
import { DICT_ACCUMULATION } from "./accumulation";
import { DICT_DISCOVERY } from "./discovery";
import { DICT_FOLLOW } from "./follow";
import { DICT_DEEP } from "./deep";
import { DICT_WALLET } from "./wallet";
import { DICT_MARKET } from "./market";
import { DICT_GLOSSARY } from "./glossary";
import { DICT_MISC } from "./misc";
import { DICT_STATUS } from "./status";
import { DICT_PULSE } from "./pulse";
import { DICT_CALIBRATION } from "./calibration";
import { DICT_SELFTEST } from "./selftest";
import { DICT_GUIDE } from "./guide";
import { DICT_ACCOUNT } from "./account";
import { DICT_UPDOWN } from "./updown";
import { DICT_HOLDINGS } from "./holdings";
import { DICT_COMBOS } from "./combos";
import { DICT_EVENT } from "./event";
import { DICT_DOCS } from "./docs";
import { DICT_MARKETS } from "./markets";
import { DICT_OVERVIEW } from "./overview";
import { DICT_SEARCH } from "./search";
import { DICT_FILTERS } from "./filters";
import { DICT_CALENDAR } from "./calendar";
import { DICT_CATEGORY } from "./category";
import { DICT_HEATMAP } from "./heatmap";
import { DICT_YIELD } from "./yield";
import { DICT_EVENTS } from "./events";
import { DICT_WHALES } from "./whales";
import { DICT_OI } from "./oi";
import { DICT_FLOW } from "./flow";
import { DICT_WIPEOUT } from "./wipeout";
import { DICT_VOLUME } from "./volume";
import { DICT_COMPARE } from "./compare";
import { DICT_OPPORTUNITIES } from "./opportunities";
import { DICT_INDICES } from "./indices";
import { DICT_RECAP } from "./recap";
import { DICT_RECORD_PAGE } from "./recordPage";
import { DICT_API_DOCS } from "./apiDocs";
import { DICT_DEVELOPERS } from "./developers";
import { DICT_PERPS } from "./perps";
import { DICT_NEW_MARKETS } from "./newMarkets";
import { DICT_REWARDS } from "./rewards";
import { DICT_VOICES } from "./voices";
import { DICT_SPORTS } from "./sports";
import { DICT_FACTS } from "./facts";

export const DICT: Record<string, string> = {
  ...DICT_COMMON,
  ...DICT_HOME,
  ...DICT_ALERTS,
  ...DICT_CONSENSUS,
  ...DICT_ACCUMULATION,
  ...DICT_DISCOVERY,
  ...DICT_FOLLOW,
  ...DICT_DEEP,
  ...DICT_WALLET,
  ...DICT_MARKET,
  ...DICT_GLOSSARY,
  ...DICT_MISC,
  ...DICT_STATUS,
  ...DICT_PULSE,
  ...DICT_CALIBRATION,
  ...DICT_SELFTEST,
  ...DICT_GUIDE,
  ...DICT_ACCOUNT,
  ...DICT_UPDOWN,
  ...DICT_HOLDINGS,
  ...DICT_COMBOS,
  ...DICT_EVENT,
  ...DICT_DOCS,
  ...DICT_MARKETS,
  ...DICT_OVERVIEW,
  ...DICT_SEARCH,
  ...DICT_FILTERS,
  ...DICT_CALENDAR,
  ...DICT_CATEGORY,
  ...DICT_HEATMAP,
  ...DICT_YIELD,
  ...DICT_EVENTS,
  ...DICT_WHALES,
  ...DICT_OI,
  ...DICT_FLOW,
  ...DICT_WIPEOUT,
  ...DICT_VOLUME,
  ...DICT_COMPARE,
  ...DICT_OPPORTUNITIES,
  ...DICT_INDICES,
  ...DICT_RECAP,
  ...DICT_RECORD_PAGE,
  ...DICT_API_DOCS,
  ...DICT_DEVELOPERS,
  ...DICT_PERPS,
  ...DICT_NEW_MARKETS,
  ...DICT_REWARDS,
  ...DICT_VOICES,
  ...DICT_SPORTS,
  ...DICT_FACTS,
};
