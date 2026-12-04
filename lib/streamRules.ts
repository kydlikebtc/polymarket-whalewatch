import { FEED_KINDS } from "./overviewRules";
import {
  DEFAULT_FILTER_MIN_USD,
  FILTER_CAT_OTHER,
  parseFilterCat,
} from "./siteFilterRules";

// 实时流(Coinglass 方向第四期 G32,2026-11-12,docs/api-access.md §24)的规则:参数、
// 节奏、上限、事件 id 和帧的写法。纯函数,不读库:路由、lib/whaleStream.ts 和
// lib/openapi/operations.ts 读同一份数。
//
// 流里是首页「鲸鱼动作」那一栏的同一份数据(lib/whaleFeed.ts,G20):大单、共识、池内
// 钱包的持仓变动、组合单、拆单过档、大赢家。服务端每 5 秒看一次本地表里有没有新出现的,
// 有就推。零上游。
//
// 合单事件(拆单聚合 S21)是第七类 order,发 `order` 事件(data 是合单对象,lib/orders/object.ts)。
// 它不是「鲸鱼动作」那一栏里的一类,要点名(kind=order)才推:kind=all 不含它,已有的连接
// 收到的东西不变。
//
// 几个上限都是为了「长连接占内存」(脑暴文档第四期的风险):全站连接数、每把 key 的连接
// 数、每条连接最长多久、积压多少算读得太慢、补发最多几条、服务端最多留多少条。

/** 每隔几秒看一次有没有新的。 */
export const STREAM_POLL_SEC = 5;
/** 每一轮往回看多久:组合单晚一两分钟才入库,10 分钟够它进来。 */
export const STREAM_FRESH_WINDOW_SEC = 600;
/**
 * 持仓变动的时刻是那一次快照的时刻,入库比它晚;清仓还要等下一次快照确认(晚一个小时
 * 以上)。所以每分钟再单看一轮持仓变动,往回 3 小时(和持仓快照算旧的那条线一样长)。
 */
export const STREAM_LATE_EVERY_SEC = 60;
export const STREAM_LATE_WINDOW_SEC = 3 * 3600;
/** 一轮每一类最多看几条。 */
export const STREAM_SCAN_LIMIT = 2_000;
/** 流里最小的一条:本站记大单的下限,也是首页那一栏最低的一档。 */
export const STREAM_FLOOR_USD: number = DEFAULT_FILTER_MIN_USD;
/** minUsd 最大能填多少(再大就一条都不会有,多半是填错了单位)。 */
export const STREAM_MAX_MIN_USD = 100_000_000;
/** 服务端留最近多久、最多几条,给断线续传和 since 补发用。 */
export const STREAM_BUFFER_SEC = 3600;
export const STREAM_BUFFER_MAX = 3_000;
/**
 * 合单事件(order)在缓存里另算条数,最多这么多:它们不挤掉鲸鱼动作那六类的 3,000 条,
 * kind=all 的连接能补的和以前一样多。
 */
export const STREAM_ORDER_BUFFER_MAX = 3_000;
/** 一次连接最多补发几条(超了只补最新的这么多条,hello 里写明)。 */
export const STREAM_BACKLOG_MAX = 500;
/** 全站最多几条连接、每把 key 最多几条。 */
export const STREAM_MAX_CONNECTIONS = 50;
export const STREAM_MAX_PER_KEY = 2;
/** 一条连接最长多久,到了发 bye 再断开,客户端带 Last-Event-ID 重连就接上了。 */
export const STREAM_MAX_AGE_SEC = 3600;
/** 多久没发东西就发一行注释,免得中间的代理把空闲连接掐掉。 */
export const STREAM_PING_SEC = 15;
/** 多久发一次 status(引擎还在不在、持仓变动比到了哪)。 */
export const STREAM_STATUS_SEC = 60;
/** 多久重新核一次 key(吊销、会员到期、降成延迟档、范围变了)。 */
export const STREAM_RECHECK_SEC = 300;
/** 断线后客户端隔多久重连(SSE 的 retry 字段)。 */
export const STREAM_RETRY_MS = 5_000;
/** 最后一条连接走了以后,再过多久停掉轮询(停了再开就是新的一轮,续传要按时间补)。 */
export const STREAM_IDLE_STOP_SEC = 120;
/** 一条连接积压多少字节还没被读走,就算读得太慢,断开。 */
export const STREAM_SLOW_BYTES = 1 << 20;
/** 换了一轮之后按时间补发:从上一条的时刻再往前多补这么久(晚入库的那些)。 */
export const STREAM_LATE_SLACK_SEC = 300;

/**
 * 哪一类要 key 的哪个订阅范围。大单、共识就是信号总线的 large、consensus 两类:
 * /api/signals 的 bus 和 webhook 都按 key 的范围在服务端筛,这里也一样。其余四类是零上游
 * 的读物,和 §18、§20 的读物端点一样不看范围。
 */
export const STREAM_KIND_SCOPE: Readonly<Partial<Record<StreamKind, string>>> =
  {
    trade: "large",
    consensus: "consensus",
    // 合单事件和大额成交是同一类事实,和信号总线一样按 large 放行(lib/keyScopes.ts)。
    order: "large",
  };

/** 流里能点名的类型:鲸鱼动作那六类,加上合单事件 order(要点名,all 不含它)。 */
export const STREAM_KINDS = [...FEED_KINDS, "order"] as const;
export type StreamKind = (typeof STREAM_KINDS)[number];

/** SSE 的 event 字段。开放集:客户端认不得的事件请跳过。 */
export const STREAM_EVENTS = [
  "hello",
  "item",
  "order",
  "status",
  "bye",
] as const;
export type StreamEventName = (typeof STREAM_EVENTS)[number];

/**
 * 服务端主动断开的原因(bye 事件)。开放集。读得太慢的连接直接断开、丢掉积压,来不及发
 * bye(积压里的那一条也一起丢了)。
 */
export const STREAM_BYE_REASONS = ["max_age", "access_changed"] as const;
export type StreamByeReason = (typeof STREAM_BYE_REASONS)[number];

export interface StreamFilter {
  kinds: StreamKind[];
  /** kind 是不是没给(或给的 all):没给的话,key 没有范围的那几类不推,不报错。 */
  allKinds: boolean;
  minUsd: number;
  /** gamma 的品类名、"other",或 null = 全部。 */
  cat: string | null;
}

export interface StreamParams extends StreamFilter {
  /** 连上时先补发这个时刻以后的;null = 不补。 */
  since: number | null;
}

export type ParsedStreamParams =
  | { ok: true; params: StreamParams }
  | { ok: false; error: string };

const INT_RE = /^\d{1,15}$/;

/**
 * 解析查询参数。认不出来的一律 400,不悄悄换成默认值。since 比服务端留的还早不算错:
 * 从留着的最早那一条补起,hello 里写明从哪补的。
 */
export function parseStreamParams(
  raw: {
    kind: string | null;
    minUsd: string | null;
    cat: string | null;
    since: string | null;
  },
  nowSec: number,
): ParsedStreamParams {
  // all 是鲸鱼动作那六类,不含合单事件 order(要点名)。
  let kinds: StreamKind[] = [...FEED_KINDS];
  let allKinds = true;
  if (raw.kind != null && raw.kind !== "all") {
    const parts = raw.kind.split(",").map((s) => s.trim());
    const bad = parts.filter(
      (p) => !(STREAM_KINDS as readonly string[]).includes(p),
    );
    if (parts.length === 0 || bad.length > 0) {
      return {
        ok: false,
        error: `bad kind: use all or a comma list of ${STREAM_KINDS.join(", ")}`,
      };
    }
    kinds = STREAM_KINDS.filter((k) => parts.includes(k));
    allKinds = false;
  }
  let minUsd = STREAM_FLOOR_USD;
  if (raw.minUsd != null) {
    const n = raw.minUsd.trim() === "" ? NaN : Number(raw.minUsd);
    if (!Number.isFinite(n) || n < STREAM_FLOOR_USD || n > STREAM_MAX_MIN_USD) {
      return {
        ok: false,
        error: `bad minUsd: a number from ${STREAM_FLOOR_USD} to ${STREAM_MAX_MIN_USD}`,
      };
    }
    minUsd = n;
  }
  let since: number | null = null;
  if (raw.since != null) {
    if (!INT_RE.test(raw.since)) {
      return { ok: false, error: "bad since: unix seconds" };
    }
    since = Number(raw.since);
    if (since > nowSec + 60) {
      return {
        ok: false,
        error: "bad since: in the future (unix seconds, not milliseconds)",
      };
    }
  }
  return {
    ok: true,
    params: { kinds, allKinds, minUsd, cat: parseFilterCat(raw.cat), since },
  };
}

export type ScopedKinds =
  | { ok: true; kinds: StreamKind[] }
  | { ok: false; error: string };

/**
 * 按 key 的订阅范围收窄。busTypes 为 null = 不限(env 令牌、本地开发、没限范围的 key)。
 * 点名要了某一类而 key 没有它的范围:403,不悄悄少给;没点名(all)就只是不推那几类。
 */
export function scopeKinds(
  filter: Pick<StreamFilter, "kinds" | "allKinds">,
  allows: (scope: string) => boolean,
): ScopedKinds {
  const blocked = filter.kinds.filter((k) => {
    const scope = STREAM_KIND_SCOPE[k];
    return scope != null && !allows(scope);
  });
  if (blocked.length > 0 && !filter.allKinds) {
    const scope = STREAM_KIND_SCOPE[blocked[0]]!;
    return {
      ok: false,
      error: `scope '${scope}' not granted for this key (kind ${blocked[0]})`,
    };
  }
  return { ok: true, kinds: filter.kinds.filter((k) => !blocked.includes(k)) };
}

/** 一条要比对的东西:类型、金额(合单事件是事件那一刻的链累计)、品类(和它在不在行情快照里)。 */
export interface StreamMatchable {
  kind: StreamKind;
  usd: number;
  category: string | null;
  /** 这个市场在不在行情快照里:不在的说不出品类,选了品类就不推(组合单也是)。 */
  inSnapshot: boolean;
}

/** 这一条该不该推给这个过滤条件。品类的口径和首页那一栏一样(lib/whaleFeed.ts)。 */
export function streamMatches(
  e: StreamMatchable,
  f: Pick<StreamFilter, "kinds" | "minUsd" | "cat">,
): boolean {
  if (!f.kinds.includes(e.kind) || !(e.usd >= f.minUsd)) return false;
  if (f.cat == null) return true;
  if (!e.inSnapshot) return false;
  return f.cat === FILTER_CAT_OTHER ? !e.category : e.category === f.cat;
}

// ---------------------------------------------------------------- 事件 id

/**
 * 一轮轮询的标识:轮询停了再开(进程重启、没人连了两分钟)就是新的一轮。8 位小写字母和
 * 数字。
 */
export const STREAM_RUN_RE = /^[0-9a-z]{8}$/;

export interface StreamCursor {
  run: string;
  seq: number;
  /** 这一条是什么时候第一次被看到的(unix 秒)。 */
  seenAt: number;
}

/** 事件 id:`<轮次>.<序号>.<第一次看到的时刻>`。客户端原样带回来就行,别解析它。 */
export const formatEventId = (c: StreamCursor): string =>
  `${c.run}.${c.seq}.${c.seenAt}`;

export function parseEventId(raw: string | null): StreamCursor | null {
  if (raw == null) return null;
  const m = /^([0-9a-z]{8})\.(\d{1,15})\.(\d{1,12})$/.exec(raw.trim());
  if (!m) return null;
  return { run: m[1], seq: Number(m[2]), seenAt: Number(m[3]) };
}

// ---------------------------------------------------------------- 帧

/**
 * 一个 SSE 事件。data 是一行 JSON:JSON.stringify 会把字符串里的换行写成 \n,所以不会
 * 断成两行。
 */
export function sseFrame(
  event: StreamEventName,
  data: unknown,
  id?: string,
): string {
  return `${id != null ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** hello 里的说明:这是读物,不是信号,也不保证送达。 */
export const STREAM_NOTICE =
  "研究用途读物 · 不是信号 · 不保证送达(要保证送达用 webhook) · 非投资建议 · 只读非托管";

/** 连接一开始的那一帧:告诉客户端断了以后隔多久重连。 */
export const SSE_RETRY_FRAME = `retry: ${STREAM_RETRY_MS}\n\n`;

/** 心跳:一行注释,客户端看不到,只让连接不空着。 */
export const SSE_PING_FRAME = ": ping\n\n";
