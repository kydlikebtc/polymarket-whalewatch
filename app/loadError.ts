// 加载失败的人话标题 —— 纯函数,LoadError 组件(app/ui.tsx)消费。
//
// 2026-10-30 UI 评审:各页此前直接把原始错误串摆给访客 ——「加载失败: fetch
// failed」「读取失败：HTTP 502」—— 访客读不出该等、该刷新还是该走。这里只做
// 一件事:把原始串归成四类,每类给一句访客能懂的标题;原始串本身不丢,收进
// 组件里可展开的「技术细节」。
//
// 归类只看字面特征,不做网络探测:错误串来自两条路 —— 浏览器 fetch 抛的
// TypeError(Chrome「Failed to fetch」、Safari「Load failed」、Firefox
// 「NetworkError…」),以及我们自己的 API 把上游失败写进 JSON 的 error 字段
// (Node undici 的「fetch failed」、getaddrinfo ENOTFOUND、HTTP 状态码)。

export type LoadErrorKind = "network" | "timeout" | "upstream" | "unknown";

// 先判超时再判网络:「The operation was aborted due to timeout」同时含
// abort 与 timeout,属于超时;而 ECONNRESET 之类不含时间语义,归网络。
const TIMEOUT_RE =
  /time(?:d)?[\s-]?out|\b408\b|\b504\b|\babort(?:ed|error)?\b|ETIMEDOUT/i;
const NETWORK_RE =
  /fetch failed|failed to fetch|load failed|networkerror|network error|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|socket hang up/i;
// 「HTTP 502」「status code 503」「upstream: 500」一类:状态码前必须有这几个
// 词之一。不认裸三位数 —— JSON 解析错误常带「at position 512」,裸匹配会把
// 它误判成上游 5xx。
const UPSTREAM_RE = /\b(?:HTTP|status(?: code)?|upstream)\s*:?\s*[45]\d\d\b/i;

export function classifyLoadError(
  raw: string | null | undefined,
): LoadErrorKind {
  const s = (raw ?? "").trim();
  if (!s) return "unknown";
  if (TIMEOUT_RE.test(s)) return "timeout";
  if (NETWORK_RE.test(s)) return "network";
  if (UPSTREAM_RE.test(s)) return "upstream";
  return "unknown";
}

// 标题即字典键(中文原文),由组件过 t()。四句都只说「发生了什么」,
// 不猜原因归属(是访客网络还是我们的上游)—— 这一层判断不了,猜错比不说更糟。
export const LOAD_ERROR_TITLE: Record<LoadErrorKind, string> = {
  network: "连不上数据源",
  timeout: "数据源响应超时",
  upstream: "数据源返回了错误",
  unknown: "这部分数据没有加载出来",
};
