// 上游契约金丝雀的命令行入口(说明见 lib/upstreamCanary.ts 文件头)。
//
// 用法:
//   npm run canary                        # 跑一轮,报告打到标准输出
//   npm run canary -- --out canary-out    # 另存 report.md 和 report.json
//
// 要能直连 Polymarket(data-api、gamma、CLOB、文档站)和两个 Polygon RPC。云端
// 开发容器连不上,所以定时跑在 GitHub Actions 上:
// .github/workflows/upstream-canary.yml。在那里报告会追加到运行摘要,
// GITHUB_OUTPUT 里写 status(pass / warn / fail)、fingerprint 和 base64 的报告,
// 给开 issue 的那个 job 用。
//
// 退出码:0 = 通过或只有提醒;1 = 有失败;2 = 金丝雀自己崩了。
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  canaryStatus,
  fingerprint,
  renderReport,
  reportJson,
  tailLines,
} from "../lib/upstreamCanary";
import { runCanary } from "../lib/upstreamCanaryProbes";

function argValue(name: string): string | null {
  const args = process.argv.slice(2);
  const i = args.indexOf(name);
  if (i >= 0 && i + 1 < args.length) return args[i + 1];
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : null;
}

// GitHub 的多行写法(name<<分隔符)。分隔符随机:值里就算有一行碰巧长得一样,
// 也截不断。
function writeOutput(name: string, value: string): void {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const delim = `EOF_${randomBytes(8).toString("hex")}`;
  appendFileSync(file, `${name}<<${delim}\n${value}\n${delim}\n`);
}

// 本地:进度和明细走 stderr,stdout 只有报告,可以直接重定向成文件。Actions 里
// 全走 stdout:runner 把两条流分开收、再按时间合并,报告会和 JSON 明细交错成一团。
const inActions = process.env.GITHUB_ACTIONS === "true";
const say = (line: string): void => {
  if (inActions) console.log(line);
  else console.error(line);
};

async function main(): Promise<number> {
  const run = await runCanary({ log: say });
  const md = renderReport(run);
  const json = JSON.stringify(reportJson(run), null, 2);
  const status = canaryStatus(run.probes);

  console.log(md);
  const out = argValue("--out");
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "report.md"), `${md}\n`);
    writeFileSync(join(out, "report.json"), `${json}\n`);
  }
  if (inActions) {
    // 机器可读的全量(每次交换的状态码、行数、第一行的字段名)折叠进日志,
    // 判错时对着看。
    say("::group::report.json");
    say(json);
    say("::endgroup::");
    // JSON 明细有两三千行,报告在它前面:结论在最后再打一遍,一个探针一行,只看日志
    // 尾巴也读得到。
    for (const line of tailLines(run)) say(line);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `${md}\n`);
  writeOutput("status", status);
  writeOutput("fingerprint", fingerprint(run.probes));
  writeOutput("report_b64", Buffer.from(md, "utf8").toString("base64"));
  return status === "fail" ? 1 : 0;
}

function exitSoon(code: number): void {
  process.exitCode = code;
  // 超时落败的探针可能还有请求、连接挂着;正常情况下进程自己会退,这个计时器
  // 不拖住它(unref),只在有东西挂住时兜底。
  setTimeout(() => process.exit(code), 10_000).unref();
}

main().then(exitSoon, (e) => {
  console.error("[canary] crashed:", e);
  exitSoon(2);
});
