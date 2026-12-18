import { readFileSync } from "node:fs";
import path from "node:path";
import { generateSchemas, type JsonSchema } from "./schemaGen";

// lib/openapi/schemas.generated.json 的内容从哪来。CLI(scripts/gen-openapi.ts)
// 写它,测试(openapi.test.ts)重新算一遍比对 —— 两边走同一个函数,不会出现
// 「脚本和测试各算各的」。

export const ENTRY = "lib/contractResponses.ts";
/** JSDoc 写给订阅方看的文件:只有这里的注释进 description(schemaGen describeFrom)。 */
export const DESCRIBED = [
  ENTRY,
  "lib/contractViews.ts",
  "lib/dataApi.ts",
  "lib/indexBoard.ts",
  "lib/dataRewards.ts",
  "lib/perps/dataLiq.ts",
  "lib/marketPretrade.ts",
  "lib/orders/object.ts",
  "lib/walletIntel.ts",
  "lib/partners.ts",
];
export const GENERATED = "lib/openapi/schemas.generated.json";
export const API_DOC = "docs/api-access.md";

export interface GeneratedFile {
  /** docs/api-access.md §16 最新一条的日期:契约最后一次变的那天,做 info.version。 */
  contractDate: string;
  schemas: Record<string, JsonSchema>;
}

/** §16 变更记录里最上面(最新)那条的日期。 */
export function latestContractDate(md: string): string {
  const at = md.search(/^## 16\. /m);
  if (at < 0) throw new Error(`${API_DOC}: 找不到「## 16.」变更记录`);
  const m = md.slice(at).match(/^- \*\*(\d{4}-\d{2}-\d{2})\*\*/m);
  if (!m) throw new Error(`${API_DOC}: §16 里没有「- **YYYY-MM-DD**」条目`);
  return m[1];
}

export function buildGenerated(root: string = process.cwd()): GeneratedFile {
  return {
    contractDate: latestContractDate(
      readFileSync(path.join(root, API_DOC), "utf8"),
    ),
    schemas: generateSchemas({
      entry: path.join(root, ENTRY),
      tsconfig: path.join(root, "tsconfig.json"),
      describeFrom: DESCRIBED.map((f) => path.join(root, f)),
    }),
  };
}

/** 落盘的格式:两格缩进 + 结尾换行。测试按解析后的内容比对,换行风格无所谓。 */
export const serializeGenerated = (g: GeneratedFile): string =>
  `${JSON.stringify(g, null, 2)}\n`;
