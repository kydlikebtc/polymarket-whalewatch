import { keyAllows } from "../../../lib/apiKeys";
import {
  CONTRACT_RETRY_AFTER_SEC,
  gateContract,
} from "../../../lib/contractAccess";
import type { ApiError } from "../../../lib/contractResponses";
import { openDb } from "../../../lib/db";
import { partnerForKey } from "../../../lib/partners";
import { parseStreamParams, scopeKinds } from "../../../lib/streamRules";
import { streamBody, streamHub } from "../../../lib/whaleStream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 实时流(Coinglass 方向第四期 G32,docs/api-access.md §24):把首页「鲸鱼动作」那一栏的同一份
// 数据(大单、共识、持仓变动、组合单、拆单过档、大赢家,lib/whaleFeed.ts)用 Server-Sent Events
// 推给 realtime 档的 key,补在 webhook 旁边。零上游:服务端每 5 秒看一次本地表,有新的就推
// (lib/whaleStream.ts)。
//
// 合单事件(拆单聚合 S21,§25)是第七类 order:发 `order` 事件,data 是合单对象(和 bus[]、
// webhook、/api/orders/{id} 的 events[] 同一个形状)。要点名(kind=order)才推,kind=all 不含它。
//
// 门:和 §18–§22 的读物一样 realtime 专属(gateContract,延迟档 403)。大单、共识、合单事件三类
// 和信号总线同一道范围边界(要 large、consensus、large);点名要了 key 没有范围的那一类回 403。
//
// 参数(认不出来答 400,不悄悄换成默认值):
//   kind    all,或者逗号隔开的几类(trade, consensus, move, combo, accum, win, order)。
//           all 是前六类,不含 order。
//   minUsd  金额不小于它(美元,2000 起;合单事件比的是事件那一刻的链累计)。
//   cat     只推这个品类的市场上的;不带、空的、all 是全部。
//   since   连上时先补这个时刻(unix 秒)以后的,最多往回 1 小时。
// 断线重连带 Last-Event-ID 请求头(EventSource 会自己带),从断的地方接着补。
//
// key 只认请求头(x-feed-token 或 Bearer),不认查询参数:key 不进地址栏、访问日志和浏览器历史。
// 所以浏览器里原生的 EventSource 连不上(它不能带请求头),请从服务端连。
//
// 上限:全站 50 条连接、每把 key 2 条,超了 429 + Retry-After;每条最长 60 分钟。

const error = (status: number, message: string, headers?: HeadersInit) =>
  Response.json({ error: message } satisfies ApiError, { status, headers });

export async function GET(req: Request) {
  const url = new URL(req.url);
  const nowSec = Math.floor(Date.now() / 1000);
  const parsed = parseStreamParams(
    {
      kind: url.searchParams.get("kind"),
      minUsd: url.searchParams.get("minUsd"),
      cat: url.searchParams.get("cat"),
      since: url.searchParams.get("since"),
    },
    nowSec,
  );
  if (!parsed.ok) return error(400, parsed.error);

  let gate: ReturnType<typeof gateContract>;
  let partner: ReturnType<typeof partnerForKey> = null;
  let db: ReturnType<typeof openDb> | null = null;
  try {
    db = openDb(process.env.DASH_DB ?? "data.sqlite");
    gate = gateContract(req, db, {
      what: "the live stream",
      capability: "stream",
    });
    // 合作方(T25):这条连接的 item / order 多一个 links;没有合作方的 key 一切照旧。
    if (gate.ok) partner = partnerForKey(db, gate.access.keyId ?? null);
  } catch (e) {
    console.error("[/api/stream] gate failed:", e);
    return error(500, e instanceof Error ? e.message : String(e));
  } finally {
    db?.close();
  }
  if (!gate.ok) return gate.response;
  const access = gate.access;

  const scoped = scopeKinds(parsed.params, (scope) =>
    keyAllows(access.busTypes, scope),
  );
  if (!scoped.ok) return error(403, scoped.error);

  const hub = streamHub();
  try {
    hub.prepare();
  } catch (e) {
    console.error("[/api/stream] prepare failed:", e);
    return error(500, e instanceof Error ? e.message : String(e));
  }
  const subject =
    access.keyId != null ? `apikey:${access.keyId}` : "feed-token";
  // 有套餐的 key 的连接数按套餐(T22);老 key 照旧是全站的每 key 上限。
  const maxPerKey = access.apiPlan?.plan.streamConnections ?? hub.maxPerKey;
  const admission = hub.admission(subject, maxPerKey);
  if (admission !== "ok") {
    return error(
      429,
      admission === "per_key"
        ? `this key already has ${maxPerKey} live streams open — close one, or retry after the Retry-After seconds`
        : "too many live streams open on this server — retry after the Retry-After seconds",
      { "retry-after": String(CONTRACT_RETRY_AFTER_SEC) },
    );
  }

  const { body, detach } = streamBody(
    (sink) =>
      hub.attach(
        {
          subject,
          keyId: access.keyId ?? null,
          busTypes: access.busTypes ?? null,
          kinds: scoped.kinds,
          minUsd: parsed.params.minUsd,
          cat: parsed.params.cat,
          since: parsed.params.since,
          lastEventId: req.headers.get("last-event-id"),
          ...(access.apiPlan ? { maxPerKey } : {}),
          ...(partner ? { partner } : {}),
        },
        sink,
      ).detach,
  );
  req.signal?.addEventListener("abort", detach, { once: true });

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      // nginx 之类的反向代理默认攒够一块再发,SSE 要它别攒。
      "X-Accel-Buffering": "no",
    },
  });
}
