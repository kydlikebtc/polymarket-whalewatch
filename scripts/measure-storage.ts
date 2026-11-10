// 存储台账的每日测量,子进程版(lib/storageLedgerRun.ts 的文件头写了为什么)。
//
//   npx tsx scripts/measure-storage.ts [dbPath]     # 默认 DASH_DB,再默认 data.sqlite
//
// 引擎每小时问一次「今天量了没有」,没量就起这个脚本:自己开一条连接,给每张表数行数、
// 量体积,把这一天写进 storage_ledger / storage_ledger_runs 就退出。今天已经量过就什么
// 都不做。只写台账那两张表,零上游;手工跑和引擎起的是同一条路。
//
// 退出码:量成了(或今天已经量过)0;整体出错(库打不开、dbstat 用不了)1,引擎下一个
// 小时再起。有几张表没量到不算失败,记在台账那一行里。
import { openDb } from "../lib/db";
import { maybeMeasureStorage, runLogLine } from "../lib/storageLedger";

const DB_PATH = process.argv[2] ?? process.env.DASH_DB ?? "data.sqlite";

const db = openDb(DB_PATH);
try {
  const r = await maybeMeasureStorage(db);
  console.log(r ? runLogLine(r) : "[storage] already measured today");
} catch (e) {
  console.error(
    `[storage] measurement failed: ${e instanceof Error ? e.message : String(e)}`,
  );
  process.exitCode = 1;
} finally {
  db.close();
}
