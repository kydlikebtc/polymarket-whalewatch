import type { DB } from "./db";
import {
  maybeMeasureStorage,
  measuredToday,
  runLogLine,
  type StorageRunSummary,
} from "./storageLedger";

// 存储台账每天那一次测量,放到子进程里做(2026-11-10,Coinglass 方向开工前的运维准备)。
//
// 为什么:台账给每张表数 COUNT(*)、用 dbstat 量体积,两样都要把整棵 B 树走一遍,
// better-sqlite3 又是同步的。表都小的时候一张几毫秒,表与表之间让出事件循环就够了;
// 行情快照的表一天进几十万行,一张表走一遍要几秒(冷盘上更久),这几秒里 4 秒一拍的
// 告警循环、Telegram 发送和所有页面一起停。引擎和网站是同一个进程,这一点不改,所以把
// 这件一天一次的重活挪出去:spawn 一个子进程跑 scripts/measure-storage.ts,它自己开
// 一条连接(WAL 下读不挡写),量完把这一天写进台账就退出。和 /manage「跑重推」
// (lib/walkforwardRun.ts)是同一条路。
//
// 子进程起不来(环境里没有 npx)当场退回进程内量,和以前一样;子进程起来了但没量成
// (被杀、超时)的,下一个小时再起,同一天连着 3 次没成才退回进程内量 —— 宁可卡几秒,
// 不让台账断档。spawn 由调用方注入(真接线在 worker/embeddedEngine.ts),这里不碰
// child_process,假子进程可以直测。

export interface MeasureChild {
  on(event: "exit" | "error", cb: (arg?: unknown) => void): void;
  stdout: { on(event: "data", cb: (chunk: unknown) => void): void } | null;
  stderr: { on(event: "data", cb: (chunk: unknown) => void): void } | null;
  kill(): unknown;
}

/** 子进程最多跑这么久。整库几个 GB、冷盘,也就一两分钟;再久当它卡死了。 */
export const MEASURE_CHILD_TIMEOUT_MS = 10 * 60_000;
/** 同一天子进程连着这么多次没量成,退回进程内量。 */
export const MEASURE_CHILD_MAX_FAILURES = 3;
/** 留子进程输出的末尾这么多字符(结论和报错都在最后)。 */
const TAIL_CAP = 2_000;

export interface ChildOutcome {
  /** 起来了没有:false = spawn 抛错或 error 事件(ENOENT),这个环境起不了子进程。 */
  spawned: boolean;
  exitCode: number | null;
  timedOut: boolean;
  tail: string;
}

/** 起一个子进程,等它退出(或超时杀掉)。永不抛。 */
export function runMeasureChild(
  spawnFn: () => MeasureChild,
  timeoutMs: number = MEASURE_CHILD_TIMEOUT_MS,
): Promise<ChildOutcome> {
  return new Promise((resolve) => {
    let child: MeasureChild;
    try {
      child = spawnFn();
    } catch (e) {
      resolve({
        spawned: false,
        exitCode: null,
        timedOut: false,
        tail: e instanceof Error ? e.message : String(e),
      });
      return;
    }
    let tail = "";
    let done = false;
    let timedOut = false;
    const append = (chunk: unknown) => {
      tail = (tail + String(chunk)).slice(-TAIL_CAP);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // 杀不掉也照样收尾:下面的 finish 不等 exit。
      }
      finish(true, null);
    }, timeoutMs);
    const finish = (spawned: boolean, exitCode: number | null) => {
      if (done) return; // error 之后迟到的 exit、超时之后的 exit 都不翻案
      done = true;
      clearTimeout(timer);
      resolve({ spawned, exitCode, timedOut, tail: tail.trim() });
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("exit", (code) => {
      finish(true, typeof code === "number" ? code : null);
    });
    child.on("error", (e) => {
      append(`\n${e instanceof Error ? e.message : String(e)}`);
      finish(false, null);
    });
  });
}

export interface MeasureTick {
  /** 这一轮在哪儿量的。 */
  via: "child" | "inline";
  /** 量成了(今天的那一行在台账里了)。 */
  ok: boolean;
  /** 引擎日志的一行。 */
  line: string;
  /** 有表没量到,或者这一轮没量成:日志用 warn。 */
  warn: boolean;
}

export interface MeasurerDeps {
  /** 起子进程;null = 这个环境不用子进程(测试、没有库文件),一律进程内量。 */
  spawn: ((dbPath: string) => MeasureChild) | null;
  nowSec?: () => number;
  timeoutMs?: number;
  /** 进程内量的那条路(默认 maybeMeasureStorage)。 */
  inline?: (db: DB) => Promise<StorageRunSummary | null>;
}

const summaryLine = (r: StorageRunSummary | null): MeasureTick => ({
  via: "inline",
  ok: true,
  line: r ? runLogLine(r) : "[storage] already measured today",
  warn: r != null && r.failed > 0,
});

/**
 * 引擎每小时问一次的那个东西:今天量过了给 null;没量就起子进程去量,量完回一行日志。
 * 失败计数是内存态,跨天清零(新的一天从子进程重新试起)。
 */
export function createStorageMeasurer(deps: MeasurerDeps) {
  const clock = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  // 进程内量也用同一个钟:不传的话它自己看系统时间,和上面「今天量过了没有」问的可能
  // 不是同一天。线上两边本来都是系统时间,没有差别;有差别的是给了假钟的测试 —— 那条
  // 测试只在假钟那一天(2026-11-10)碰巧是绿的,过了那天就红。
  const inline =
    deps.inline ?? ((db: DB) => maybeMeasureStorage(db, { nowSec: clock }));
  let failDay = "";
  let failures = 0;
  let running = false;

  return {
    async tick(db: DB): Promise<MeasureTick | null> {
      const nowSec = clock();
      if (measuredToday(db, nowSec)) return null;
      // 上一轮的子进程还没回来(超时是 10 分钟,循环是 1 小时,正常碰不到):不叠着起。
      if (running) return null;
      const day = new Date(nowSec * 1000).toISOString().slice(0, 10);
      if (day !== failDay) {
        failDay = day;
        failures = 0;
      }
      const dbPath = db.name && db.name !== ":memory:" ? db.name : null;
      if (!deps.spawn || !dbPath || failures >= MEASURE_CHILD_MAX_FAILURES) {
        return summaryLine(await inline(db));
      }
      running = true;
      let out: ChildOutcome;
      try {
        const spawn = deps.spawn;
        out = await runMeasureChild(() => spawn(dbPath), deps.timeoutMs);
      } finally {
        running = false;
      }
      if (!out.spawned) {
        // 这个环境起不了子进程:等下一个小时也一样,当场进程内量。
        console.warn(
          `[storage] measuring in-process: the child could not start (${out.tail})`,
        );
        failures = MEASURE_CHILD_MAX_FAILURES;
        return summaryLine(await inline(db));
      }
      const ok = out.exitCode === 0 && measuredToday(db, clock());
      const last = out.tail.split("\n").pop() ?? "";
      if (ok) {
        failures = 0;
        return {
          via: "child",
          ok: true,
          line: last || "[storage] measured in a child process",
          warn: / failed \(/.test(last),
        };
      }
      failures++;
      const why = out.timedOut
        ? "timed out"
        : out.exitCode === 0
          ? "exited 0 but wrote no ledger row"
          : `exit ${out.exitCode ?? "?"}`;
      return {
        via: "child",
        ok: false,
        line:
          `[storage] child measurement failed (${why}, ${failures}/${MEASURE_CHILD_MAX_FAILURES} today)` +
          (last ? `: ${last}` : ""),
        warn: true,
      };
    },
  };
}
