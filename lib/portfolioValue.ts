import { dataApiV2Url } from "./dataApiV2";
import { fetchWithRetry } from "./fetchWithRetry";

// 钱包总资产(第二轮 U8,2026-11-06):Data API v2 的 /v2/value。档案上「当前持仓」
// 那一格原来只有活仓市值(/v2/positions 里没结算、≥ $1 的仓,按现价加总),看不到
// 组合单;官方这个数是「单一市场的持仓按市价 + 还没结束的组合单按成本」。
//
// 11-06 实测(带 nocache):`?user=<钱包>` → `{"data":{"proxy_wallet":"0x…","value":6591646.2575}}`,
// 一次一个钱包,不分页。两个坑:
//   - user 写成逗号分隔的几个钱包,照样回 200,value 是 0、proxy_wallet 是拼起来的那串 ——
//     所以回来的 proxy_wallet 必须和问的钱包一样才认;
//   - condition 筛选会去掉组合单那一项,而且两个 id 的结果对不上,这里不用。
// 只是展示:评分、准入、告警都不读它。

export interface PortfolioValue {
  /** 美元:持仓按市价 + 未结束的组合单按成本(官方口径)。 */
  value: number;
  /** 读到的时刻(秒)。 */
  at: number;
}

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

const newCacheBust = () =>
  Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);

/** 纯函数:/v2/value 的响应 → 美元;形状不对、钱包对不上、不是有限非负数 = null。 */
export function parsePortfolioValue(
  raw: unknown,
  wallet: string,
): number | null {
  const data = (raw as { data?: unknown } | null)?.data as
    | { proxy_wallet?: unknown; value?: unknown }
    | null
    | undefined;
  if (data == null || typeof data !== "object") return null;
  if (
    typeof data.proxy_wallet !== "string" ||
    data.proxy_wallet.toLowerCase() !== wallet.toLowerCase()
  ) {
    return null;
  }
  const v =
    typeof data.value === "number"
      ? data.value
      : typeof data.value === "string" && data.value.trim() !== ""
        ? Number(data.value)
        : NaN;
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/**
 * 一个钱包的总资产。上游失败、回的东西认不出 → 抛错(调用方决定降级成 null,
 * 而且不缓存失败)。带 `_cb`:每次一个没请求过的 URL,中间哪一层缓存都碰不到。
 */
export async function fetchPortfolioValue(
  wallet: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<PortfolioValue> {
  const w = wallet.toLowerCase();
  if (!ADDRESS_RE.test(w)) throw new Error("portfolioValue: bad wallet");
  const url = dataApiV2Url("/value", { user: w, _cb: newCacheBust() });
  const res = await fetchWithRetry(url, {
    timeoutMs: 8000,
    headers: { "User-Agent": "polymarket-whalewatch" },
    label: "portfolioValue",
  });
  if (!res.ok) throw new Error(`portfolioValue ${res.status}`);
  const value = parsePortfolioValue(await res.json(), w);
  if (value == null) throw new Error("portfolioValue: unexpected body");
  return { value, at: nowSec };
}
