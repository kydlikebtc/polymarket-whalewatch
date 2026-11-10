// 顶栏时钟前面那个小圆点亮不亮(2026-11-10)。
//
// 之前它是一直在跳的绿点,旁边写着「实时」—— 可它只是浏览器的本地时钟,引擎停了
// 它照样绿。全站别处的规矩是「没有证据不显示绿色」(DESIGN.md 的 StatusDot),
// 这里补上:绿点要有一条刚读到的证据,证明扫描成交的那个循环还在按时跑。
//
// 证据从哪来:公开的 /api/health(/status 页用的同一个接口),里面每个循环一行。
// 只看 alert 这一条:它就是 4 秒一轮扫成交、发告警的主循环,「实时」两个字说的
// 就是它。别的循环(共识、结算回填、每日聚合)停了,/status 上会写,但成交流
// 还是新的,顶栏不跟着报。
//
// 三种状态:
//   live    —— 最近一次读到的 alert 循环没有超时            → 绿点 + 「实时」
//   lagging —— 读到了,但它超时了、从没跑过,或者接口说库打不开 → 琥珀点,不写「实时」
//   unknown —— 还没读到,或者上一条证据太旧(接口连续读不到)  → 灰点,不写「实时」

export type LiveState = "live" | "lagging" | "unknown";

export interface LiveEvidence {
  /** 读到的那一刻,扫描循环是不是在按时跑。 */
  scanning: boolean;
  /** 浏览器读到这条证据的时刻(毫秒)。 */
  atMs: number;
}

/** 多久读一次。 */
export const LIVE_POLL_MS = 60_000;

/**
 * 一条证据管多久。两轮半:中间丢一次(网络抖一下)不改状态,连着丢两次以上
 * 就不能再拿两分多钟前的那次「正常」当现在。
 */
export const LIVE_EVIDENCE_TTL_MS = 150_000;

/** 扫描成交的主循环在 /api/health 里的名字。 */
export const SCAN_LOOP = "alert";

/**
 * 从 /api/health 的响应体里读「扫描循环是不是在按时跑」。
 * 接口在任何一个循环超时时答 503,但响应体的形状不变,所以不看状态码,只看这一行。
 * 认不出的形状(库打不开时没有 loops)一律算没在跑。
 */
export function scanningFromHealth(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const loops = (body as { loops?: unknown }).loops;
  if (!Array.isArray(loops)) return false;
  for (const row of loops) {
    if (!row || typeof row !== "object") continue;
    const r = row as { loop?: unknown; stale?: unknown; lastTs?: unknown };
    if (r.loop !== SCAN_LOOP) continue;
    return r.stale === false && typeof r.lastTs === "number";
  }
  return false;
}

export function liveState(
  evidence: LiveEvidence | null,
  nowMs: number,
): LiveState {
  if (!evidence) return "unknown";
  if (nowMs - evidence.atMs > LIVE_EVIDENCE_TTL_MS) return "unknown";
  return evidence.scanning ? "live" : "lagging";
}
