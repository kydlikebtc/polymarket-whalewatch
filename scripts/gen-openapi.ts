import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildGenerated,
  GENERATED,
  serializeGenerated,
} from "./openapi/generated";

// npm run openapi:改了 lib/contractResponses.ts(或它引用到的类型)、或者在
// docs/api-access.md §16 记了一条变更之后跑一次,把 /api-docs/openapi.json 的
// schema 部分重新生成。scripts/openapi/openapi.test.ts 比对的就是这份文件。

const t0 = Date.now();
const g = buildGenerated();
writeFileSync(path.join(process.cwd(), GENERATED), serializeGenerated(g));
console.log(
  `${GENERATED}: ${Object.keys(g.schemas).length} schemas, contract ${g.contractDate} (${Date.now() - t0} ms)`,
);
