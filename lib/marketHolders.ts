import { z } from "zod";
import { fetchWithRetry } from "./fetchWithRetry";
import { dataApiV2Url } from "./dataApiV2";
import type { SmartTag } from "./smartWallets";

// 市场持仓透视(2026-11-03,Data API v2)。市场卡上「谁拿着这个市场、赚还是亏」
// 的那张表:官方持仓快照,与 02 段按近 24h 成交推出来的「留存敞口」互补 ——
// 那边看流量(谁刚买),这边看存量(谁押着不放,包括更早建仓的人)。
//
// 两个上游,都只在用户点「拉一次持有人」时各打一次(见 holders 路由):
//   /v2/holders?condition=…&include_pnl=true&limit=100
//   /v2/oi?condition=…
//
// 2026-11-03 线上实测(写进这里,因为文档没写全,而且有两处会直接骗人):
//   - body 是 `{ data: [{ token_id, holders: [...] }], pagination }`,按 token 分组;
//     `limit` 是**每组**的条数,组内按 amount(股数)降序。
//   - 只用 include_pnl=true 那一版:它的 amount 与 /v2/positions 的 current_size
//     逐个对得上;不带 include_pnl 的默认版同一批钱包给的是另一套股数和旧用户名
//     (一个钱包默认版 62,344 股,positions 与带盈亏版都是 396,552 股)。
//   - 带盈亏版的 amount 是**单边毛持仓**:两边都持有的钱包两边各列一次。
//   - `avg_price` 含手续费((entry_cost + 手续费) / 股数),而 `entry_cost_usdc`
//     与 `unrealized_pnl` 不含。均价若直接用 avg_price,和旁边那列盈亏就是两套
//     成本口径 —— 所以这里的均价一律用 entry_cost_usdc / 股数,与盈亏同口径。
//   - 负风险(neg-risk)市场的 No 一侧,头号「持有人」是 NegRiskAdapter 的销毁
//     地址 NO_TOKEN_BURN_ADDRESS(见下),成本为 0、动辄上千万股:转换掉的 No
//     被转到这里作废。它不是持有人,不列、不计入任何合计。
//   - /v2/oi 只认单个 condition;两个 id 的 CSV 实测静默返回全站 GLOBAL 一行。

/** 每边最多列多少人 —— /v2/holders 带 include_pnl 时的上限。 */
export const HOLDERS_PER_SIDE = 100;

/** 「前 N 名占未平仓量」的 N。 */
export const TOP_N_CONCENTRATION = 10;

/**
 * NegRiskAdapter 的 No 份额销毁地址:合约里定义为
 * `address(bytes20(keccak256("NO_TOKEN_BURN_ADDRESS")))`,本地重算核对过。
 * 负风险转换(convert)把 No 份额转到这里作废,所以它在 holders 里永远是零成本
 * 的超级大户 —— 照列会让每个负风险市场的 No 一侧头名都是一个「浮盈千万」的
 * 幽灵钱包。
 */
export const NEG_RISK_NO_BURN_ADDRESS =
  "0xa5ef39c3d3e10d0b270233af41cac69796b12966";

// Polymarket 给没设用户名的账号自动生成的名字长这样:「0x<地址>-<毫秒时间戳>」。
// 它只是地址的复读,不当名字用。
const AUTO_NAME_RE = /^0x[0-9a-fA-F]{40}-\d+$/;
const MAX_NAME_LEN = 40;

// 数字字段:实测是 JSON number;字符串数字也收(上游别的路由出现过),
// 其余一律当缺失。文档原话:缺失或 null 的数字字段是「拿不到」,不是 0。
const num = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v),
  z.number().finite(),
);
const optNum = num.nullable().optional().catch(null);
const optStr = z.string().nullable().optional().catch(null);

const HolderSchema = z.object({
  proxy_wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  amount: num,
  outcome_index: z.number().int().nullable().optional().catch(null),
  name: optStr,
  pseudonym: optStr,
  display_username_public: z.boolean().nullable().optional().catch(null),
  entry_cost_usdc: optNum,
  current_price: optNum,
  current_value: optNum,
  unrealized_pnl: optNum,
});

const GroupSchema = z.object({
  token_id: z.string().min(1),
  holders: z.array(z.unknown()),
});

/** 一个持有人在一边的原始读数(已归一,未打标)。 */
export interface RawHolder {
  wallet: string; // 小写
  name: string | null;
  shares: number;
  /** 上游给的 outcome_index;999 = 上游标不出来,按缺失处理。 */
  outcomeIndex: number | null;
  entryCostUsd: number | null; // 不含手续费
  valueUsd: number | null; // 现值 = 股数 × 现价
  unrealizedPnlUsd: number | null; // 上游口径 = 现值 − entry_cost
}

export interface RawHolderGroup {
  tokenId: string;
  /** 上游这一组给了几条(过滤前)—— 给满 limit 说明名单外还有人。 */
  served: number;
  holders: RawHolder[];
}

function displayName(h: z.infer<typeof HolderSchema>): string | null {
  const name = (h.name ?? "").trim();
  const pick =
    h.display_username_public !== false &&
    name !== "" &&
    !AUTO_NAME_RE.test(name)
      ? name
      : (h.pseudonym ?? "").trim();
  if (pick === "") return null;
  return pick.length > MAX_NAME_LEN ? `${pick.slice(0, MAX_NAME_LEN)}…` : pick;
}

/**
 * 读 /v2/holders 的 body。按 token_id 归组(不按数组位置 —— 文档没承诺顺序),
 * 坏行单独跳过而不连累整组,0 股与重复钱包丢掉,组内按股数降序。
 */
export function parseHoldersBody(body: unknown): RawHolderGroup[] {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  const byToken = new Map<
    string,
    { served: number; rows: Map<string, RawHolder> }
  >();
  for (const g of data) {
    const pg = GroupSchema.safeParse(g);
    if (!pg.success) continue;
    let group = byToken.get(pg.data.token_id);
    if (!group) {
      group = { served: 0, rows: new Map() };
      byToken.set(pg.data.token_id, group);
    }
    group.served += pg.data.holders.length;
    const rows = group.rows;
    for (const raw of pg.data.holders) {
      const ph = HolderSchema.safeParse(raw);
      if (!ph.success) continue;
      const h = ph.data;
      if (!(h.amount > 0)) continue;
      const wallet = h.proxy_wallet.toLowerCase();
      if (rows.has(wallet)) continue;
      const value =
        h.current_value ??
        (h.current_price != null ? h.amount * h.current_price : null);
      rows.set(wallet, {
        wallet,
        name: displayName(h),
        shares: h.amount,
        outcomeIndex:
          h.outcome_index != null &&
          h.outcome_index >= 0 &&
          h.outcome_index < 999
            ? h.outcome_index
            : null,
        entryCostUsd: h.entry_cost_usdc ?? null,
        valueUsd: value,
        unrealizedPnlUsd: h.unrealized_pnl ?? null,
      });
    }
  }
  return [...byToken].map(([tokenId, g]) => ({
    tokenId,
    served: g.served,
    holders: [...g.rows.values()].sort((a, b) => b.shares - a.shares),
  }));
}

/**
 * 读 /v2/oi 的 body,取这个市场那一行的 `value`(美元)。全站 GLOBAL 行、别的
 * 市场的行、非有限数一律不认 —— 拿不到就是 null,不是 0。
 */
export function parseOpenInterest(
  body: unknown,
  conditionId: string,
): number | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  const cid = conditionId.toLowerCase();
  for (const row of data) {
    if (row === null || typeof row !== "object") continue;
    const r = row as { condition_id?: unknown; value?: unknown };
    if (typeof r.condition_id !== "string") continue;
    if (r.condition_id.toLowerCase() !== cid) continue;
    const v = typeof r.value === "string" ? Number(r.value) : r.value;
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  }
  return null;
}

const UA = { "User-Agent": "polymarket-whalewatch" };

/** 一次请求:这个市场每边按股数前 `limit` 名的持有人(带盈亏)。 */
export async function fetchMarketHolders(
  conditionId: string,
  limit: number = HOLDERS_PER_SIDE,
): Promise<RawHolderGroup[]> {
  const url = dataApiV2Url("/holders", {
    condition: conditionId,
    include_pnl: true,
    limit,
  });
  const res = await fetchWithRetry(url, {
    attempts: 2,
    timeoutMs: 15_000,
    headers: UA,
    label: "fetchMarketHolders",
  });
  if (!res.ok) throw new Error(`fetchMarketHolders ${res.status}`);
  return parseHoldersBody(await res.json());
}

/**
 * 一次请求:这个市场的未平仓量(美元)。它只是持有人表上的一个附加读数,
 * 所以失败一律降级成 null,不连累整段。
 */
export async function fetchOpenInterest(
  conditionId: string,
): Promise<number | null> {
  try {
    const res = await fetchWithRetry(
      dataApiV2Url("/oi", { condition: conditionId }),
      {
        attempts: 2,
        timeoutMs: 10_000,
        headers: UA,
        label: "fetchOpenInterest",
      },
    );
    if (!res.ok) return null;
    return parseOpenInterest(await res.json(), conditionId);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 组装:打聪明钱标签、标两边都持、按边汇总、算集中度。纯函数。
// ---------------------------------------------------------------------------

export interface HolderView {
  wallet: string;
  name: string | null;
  /** 这一边里的名次(1 起),按股数。销毁地址剔除后重新排。 */
  rank: number;
  shares: number;
  /** 建仓均价 = entry_cost / 股数(不含手续费,与盈亏同口径);判不了为 null。 */
  avgPrice: number | null;
  valueUsd: number | null;
  /** 未实现盈亏(上游口径);上游成本为 0 或缺失时判不了,为 null。 */
  unrealizedPnlUsd: number | null;
  /** 同一钱包也出现在另一边的名单里(带盈亏版是单边毛持仓)。 */
  bothSides: boolean;
  /** 本站聪明钱池成员才有;做市机器人照样打标,但不计入下面的聪明钱合计。 */
  smart: {
    score: number | null;
    winRate: number | null;
    isMarketMaker: boolean;
  } | null;
}

export interface HolderSideView {
  tokenId: string;
  outcomeIndex: number | null;
  outcome: string | null;
  /** 上游这一边给满了 limit 条 —— 名单外还有人,合计只是前 N 名的。 */
  capped: boolean;
  /**
   * 这一边的现价(0–1):和名单同一份快照,按各行的现值 ÷ 份额取中位数(上游的
   * current_value 就是份额 × current_price)。一行现值都没有是 null。市场卡的成本
   * 分布(G8)用它分水上水下;对外合约不带这个字段。
   */
  price: number | null;
  listedCount: number;
  listedValueUsd: number;
  /** 池内、非做市的聪明钱:人数与现值合计。 */
  smartCount: number;
  smartValueUsd: number;
  holders: HolderView[];
}

export interface MarketHoldersView {
  conditionId: string;
  limitPerSide: number;
  sides: HolderSideView[];
  /** 两边名单里都出现的钱包数。 */
  bothSidesWallets: number;
  /** 名单里出现过负风险 No 销毁地址(已剔除)。 */
  burnAddressExcluded: boolean;
  openInterestUsd: number | null;
  topN: number;
  /**
   * 前 N 名持有人(两边合并按钱包计现值)占未平仓量的比例。未平仓量拿不到,
   * 或合计明显超过未平仓量(两个快照对不上)时为 null —— 不印一个错的比例。
   */
  topShareOfOi: number | null;
}

export interface HoldersMeta {
  outcomes: string[];
  clobTokenIds: string[];
}

// 合计比未平仓量多出这么一点仍算同一时刻(两个请求不是同一个快照);
// 再多就是口径对不上,不印比例。
const OI_SNAPSHOT_SLACK = 1.02;

/** 一边的现价:各行现值 ÷ 份额的中位数,落在 0–1 以外的行不算;一行都没有是 null。 */
export function sidePrice(holders: readonly RawHolder[]): number | null {
  const prices = holders
    .filter((h) => h.valueUsd != null && h.shares > 0)
    .map((h) => (h.valueUsd as number) / h.shares)
    .filter((p) => Number.isFinite(p) && p >= 0 && p <= 1)
    .sort((a, b) => a - b);
  if (prices.length === 0) return null;
  const m = prices.length >> 1;
  return prices.length % 2 === 1 ? prices[m] : (prices[m - 1] + prices[m]) / 2;
}

export function composeMarketHolders(
  conditionId: string,
  groups: RawHolderGroup[],
  smartTags: Map<string, SmartTag>,
  meta: HoldersMeta | null,
  openInterestUsd: number | null,
  limitPerSide: number = HOLDERS_PER_SIDE,
): MarketHoldersView {
  let burnAddressExcluded = false;
  const cleaned = groups.map((g) => {
    const holders = g.holders.filter((h) => {
      if (h.wallet !== NEG_RISK_NO_BURN_ADDRESS) return true;
      burnAddressExcluded = true;
      return false;
    });
    return { tokenId: g.tokenId, served: g.served, holders };
  });

  const sidesSeen = new Map<string, number>(); // wallet -> 出现在几边
  for (const g of cleaned) {
    for (const h of g.holders) {
      sidesSeen.set(h.wallet, (sidesSeen.get(h.wallet) ?? 0) + 1);
    }
  }

  const sides: HolderSideView[] = cleaned.map((g) => {
    const metaIdx = meta ? meta.clobTokenIds.indexOf(g.tokenId) : -1;
    const outcomeIndex =
      metaIdx >= 0
        ? metaIdx
        : (g.holders.find((h) => h.outcomeIndex != null)?.outcomeIndex ?? null);
    const outcome =
      outcomeIndex != null ? (meta?.outcomes[outcomeIndex] ?? null) : null;
    let smartCount = 0;
    let smartValueUsd = 0;
    let listedValueUsd = 0;
    const holders: HolderView[] = g.holders.map((h, i) => {
      const tag = smartTags.get(h.wallet);
      const smart = tag
        ? {
            score: tag.score,
            winRate: tag.winRate,
            isMarketMaker: tag.isMarketMaker === true,
          }
        : null;
      const value = h.valueUsd;
      if (value != null) listedValueUsd += value;
      if (smart && !smart.isMarketMaker) {
        smartCount += 1;
        smartValueUsd += value ?? 0;
      }
      // 上游成本为 0(或缺失)就没有可用的成本价:均价与盈亏都判不了。
      const basisKnown = h.entryCostUsd != null && h.entryCostUsd > 0;
      const pnl = basisKnown
        ? (h.unrealizedPnlUsd ??
          (value != null ? value - (h.entryCostUsd as number) : null))
        : null;
      return {
        wallet: h.wallet,
        name: h.name,
        rank: i + 1,
        shares: h.shares,
        avgPrice: basisKnown ? (h.entryCostUsd as number) / h.shares : null,
        valueUsd: value,
        unrealizedPnlUsd: pnl,
        bothSides: (sidesSeen.get(h.wallet) ?? 0) > 1,
        smart,
      };
    });
    return {
      tokenId: g.tokenId,
      outcomeIndex,
      outcome,
      capped: g.served >= limitPerSide,
      price: sidePrice(g.holders),
      listedCount: holders.length,
      listedValueUsd,
      smartCount,
      smartValueUsd,
      holders,
    };
  });
  // 与 KPI 现价格同序:第一结果在前;对不上号的边排最后,保持上游顺序。
  sides.sort(
    (a, b) =>
      (a.outcomeIndex ?? Number.MAX_SAFE_INTEGER) -
      (b.outcomeIndex ?? Number.MAX_SAFE_INTEGER),
  );

  // 集中度:按钱包合并两边的现值,取前 N 名。名单是每边按股数的前 100,
  // 同一边里股数序就是现值序,所以前 10 名一定在名单里。
  const byWallet = new Map<string, number>();
  for (const s of sides) {
    for (const h of s.holders) {
      if (h.valueUsd == null) continue;
      byWallet.set(h.wallet, (byWallet.get(h.wallet) ?? 0) + h.valueUsd);
    }
  }
  const topSum = [...byWallet.values()]
    .sort((a, b) => b - a)
    .slice(0, TOP_N_CONCENTRATION)
    .reduce((s, v) => s + v, 0);
  let topShareOfOi: number | null = null;
  if (openInterestUsd != null && openInterestUsd > 0 && byWallet.size > 0) {
    const share = topSum / openInterestUsd;
    if (share <= OI_SNAPSHOT_SLACK) topShareOfOi = Math.min(1, share);
  }

  return {
    conditionId,
    limitPerSide,
    sides,
    bothSidesWallets: [...sidesSeen.values()].filter((n) => n > 1).length,
    burnAddressExcluded,
    openInterestUsd,
    topN: TOP_N_CONCENTRATION,
    topShareOfOi,
  };
}
