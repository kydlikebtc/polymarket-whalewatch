import { DEFAULT_COHORT } from "./cohortBirth";
import type {
  CandidateWallet,
  Detector,
  DetectorCtx,
  FollowCandidate,
  FollowSourceKind,
  StrategyParams,
} from "./followCandidate";
import { detectCohortFollowCandidates } from "./sourceCohortFollow";
import { detectConsensusCandidates } from "./sourceConsensus";
import { detectHeavyCandidates } from "./sourceHeavy";
import { detectLopsidedCandidates } from "./sourceLopsided";
import { detectResolvedCandidates } from "./sourceResolved";
import {
  detectEarlyWinnerCandidates,
  detectLoneWolfCandidates,
} from "./sourceWallet";
import type { Trade } from "./types";

/**
 * 信号共振(第五批,设计 docs/plans/2026-09-23-strategy-tiers-batch5-design.md
 * §3.1):同一市场同一边,被 ≥minFamilies 个**不同检测族**、≥minDistinctWallets
 * 个**不同钱包**先后看多。
 *
 * 为什么在这里用冻结的参考参数把各族 detector 重跑一遍,而不是读
 * strategy_signals / follow_positions:那两张表只记「过了各档护栏、真的开了仓」
 * 的信号,被 maxPrice / 偏离护栏 / 取价失败拦下的信号不落库,读库会系统性漏计。
 * 也不读「其它已启用档各自的阈值」:同族多档阈值不同,信哪一档没有唯一答案。
 * 参考参数 = 各族最宽松的正向档;反向档、「逆势少数边」(side=minor 的对照)、
 * 共振自身都不计票。
 *
 * 为什么要「不同钱包」:同一钱包的一笔 $50k、评分 90 的单会同时触发巨鲸与
 * 高分独狼,那是一个人说了两遍,不是两个来源的共振。
 *
 * 各族的「到场时刻」一律取**下界**(2026-09-24 复审修正,设计 §3.1 实施修正):
 * 这一族条件在窗口内首次成立的真实时刻只会比它晚、不会比它早。共振的成立时刻
 * 由各族到场时刻排出来,于是新鲜度闸门只可能错杀一个新鲜的共振,不可能放行
 * 一个早已成立的共振(设计承诺「部署后第一轮不会给 6 小时前就已成立的共振
 * 补开仓」靠的就是这一条)(以本轮窗口所见为准;窄残余见设计 §3.1 实施修正)。逐族:
 *   - consensus / lopsided / lone_wolf / early_winner:detector 的 formationTs
 *     本来就是跨线/形成时刻,直接用;
 *   - heavy:最早一笔达标成交(detectHeavyCandidates 的 earliestArrival)——
 *     缺省折叠取的是金额最大那笔,6h 窗口里常常晚于首笔达标;
 *   - resolved:上轮分歧快照的 ts(ctx.prevTilt)。detector 的 formationTs 恒为
 *     nowSec,认输形态在 6h 窗口里会持续好几个小时,每轮都像"刚到场";而快照
 *     那一刻市场还在分歧,认输不可能早于它被观察到。缺快照 → 不计票;
 *   - cohort_follow:组员里第 m 个「首笔 BUY」的时刻(m = 参考门槛
 *     minWallets)。detector 的 formationTs 是组员最后一笔成交(买卖都算),
 *     会一路往后滑;而窗口内组员在首笔买入前敞口不可能为正,m 个组员都买过
 *     之前同批条件不可能成立。凑不齐 m 个首笔买入 → 不计票。
 * 改写只发生在共振内部:巨鲸 / 分歧解除 / 同批新钱包三档自己的 formationTs、
 * 告警链路与 lib/cohortBirth.ts 的 CohortGroup 一个字节不动。
 *
 * 各族 detector 直接从各自文件导入(不经 followCandidate 的 DETECTORS),
 * 否则 followCandidate → sourceConfluence → followCandidate 会形成运行时环。
 */
export interface ConfluenceRef {
  kind: FollowSourceKind;
  detect: Detector;
  params: Partial<StrategyParams>;
}

/** 子检测回看整个 6h 窗口;共振自身的新鲜度由成立时刻单独判断。 */
const LOOKBACK_SEC = 6 * 3600;

export const CONFLUENCE_REFERENCE: readonly ConfluenceRef[] = [
  // 激进
  {
    kind: "consensus",
    detect: detectConsensusCandidates,
    params: { minWallets: 2, minPerWalletUsd: 5000 },
  },
  // 巨鲸(到场时刻取最早一笔达标成交,不是金额最大那笔 —— 见文件头)
  {
    kind: "heavy",
    detect: (trades, p, ctx) =>
      detectHeavyCandidates(trades, p, ctx, { earliestArrival: true }),
    params: { minSingleFillUsd: 50000 },
  },
  // 一边倒分歧(只跟主导边;逆势少数边是对照档,不计票)
  {
    kind: "lopsided",
    detect: detectLopsidedCandidates,
    params: { minTiltPct: 0.7, side: "lead" },
  },
  // 分歧解除(无可调阈值)
  { kind: "resolved", detect: detectResolvedCandidates, params: {} },
  // 高分独狼
  {
    kind: "lone_wolf",
    detect: detectLoneWolfCandidates,
    params: { minWalletScore: 90, minNetUsd: 10000 },
  },
  // 早期赢家跟投
  {
    kind: "early_winner",
    detect: detectEarlyWinnerCandidates,
    params: { minNetUsd: 5000 },
  },
  // 同批新钱包(门槛缺省 = DEFAULT_COHORT)
  { kind: "cohort_follow", detect: detectCohortFollowCandidates, params: {} },
];

const refParams = (
  base: StrategyParams,
  ref: ConfluenceRef,
): StrategyParams => ({
  id: base.id,
  source: ref.kind,
  sizeUsd: base.sizeUsd,
  exitRule: base.exitRule,
  maxEntryDeviationCents: base.maxEntryDeviationCents,
  maxPrice: base.maxPrice,
  freshSec: LOOKBACK_SEC,
  side: "lead",
  reverse: false,
  ...ref.params,
});

/**
 * 同批族的到场下界:组员里第 m 个「首笔 BUY」的时刻。首笔买入只在同一市场
 * 同一结果上找;组员地址来自 detectCohorts(已小写),成交地址大小写不定,
 * 两边都按小写比。凑不齐 m 个 → null(不计票)。
 */
function cohortArrival(
  c: FollowCandidate,
  trades: Trade[],
  m: number,
): number | null {
  const members = new Set((c.wallets ?? []).map((w) => w.wallet.toLowerCase()));
  const firstBuy = new Map<string, number>();
  for (const t of trades) {
    if (
      t.side !== "BUY" ||
      t.conditionId !== c.conditionId ||
      t.outcome !== c.outcome
    )
      continue;
    const w = t.proxyWallet.toLowerCase();
    if (!members.has(w)) continue;
    const prev = firstBuy.get(w);
    if (prev == null || t.timestamp < prev) firstBuy.set(w, t.timestamp);
  }
  if (!(m >= 1) || firstBuy.size < m) return null;
  return [...firstBuy.values()].sort((a, b) => a - b)[m - 1];
}

/**
 * 一个候选在共振里的到场时刻(下界,见文件头)。null = 下界无从确定 → 该候选
 * 不计票(fail-closed:宁可少算一族,也不拿 nowSec / 最后一笔顶替)。按 kind
 * 改写而不是按参考表的某个字段:任何挂在这两个族名下的 detector(含单测注入
 * 的假 detector)都受同一条约束。heavy 的下界已由参考表里的 earliestArrival
 * 算进 formationTs,这里原样使用。
 */
function arrivalOf(
  kind: FollowSourceKind,
  c: FollowCandidate,
  trades: Trade[],
  rp: StrategyParams,
  ctx: DetectorCtx,
): number | null {
  switch (kind) {
    case "resolved": {
      const ts = ctx.prevTilt.get(c.conditionId)?.ts;
      return typeof ts === "number" && Number.isFinite(ts) ? ts : null;
    }
    case "cohort_follow":
      return cohortArrival(
        c,
        trades,
        rp.minWallets ?? DEFAULT_COHORT.minWallets,
      );
    default:
      return c.formationTs;
  }
}

/** 下界无从确定的原因(不计票留痕用)。 */
const NO_ARRIVAL_REASON: Partial<Record<FollowSourceKind, string>> = {
  resolved: "缺上轮分歧快照",
  cohort_follow: "组员首笔买入凑不齐门槛人数",
};

/** 某族在某 (cid,outcome) 上的命中:候选 + 它在共振里的到场时刻(下界)。 */
interface Arrived {
  kind: FollowSourceKind;
  c: FollowCandidate;
  at: number;
}

export function makeConfluenceDetector(
  refs: readonly ConfluenceRef[],
): Detector {
  return (trades, params, ctx) => {
    const minFamilies = params.minFamilies ?? 2;
    const minDistinctWallets = params.minDistinctWallets ?? 2;
    // (cid|outcome) → 族 → 该族到场最早的候选
    const hits = new Map<string, Map<FollowSourceKind, Arrived>>();
    const noArrival = new Map<FollowSourceKind, number>();
    for (const ref of refs) {
      const rp = refParams(params, ref);
      let cands: FollowCandidate[];
      try {
        cands = ref.detect(trades, rp, ctx);
      } catch (e) {
        console.warn(
          `[follow] strategy ${params.id} (confluence) 子检测 ${ref.kind} 抛错,本轮视为未命中:`,
          e,
        );
        continue;
      }
      for (const c of cands) {
        const at = arrivalOf(ref.kind, c, trades, rp, ctx);
        if (at == null) {
          noArrival.set(ref.kind, (noArrival.get(ref.kind) ?? 0) + 1);
          continue;
        }
        const key = `${c.conditionId}|${c.outcome}`;
        const fam = hits.get(key) ?? new Map<FollowSourceKind, Arrived>();
        const prev = fam.get(ref.kind);
        if (!prev || at < prev.at) fam.set(ref.kind, { kind: ref.kind, c, at });
        hits.set(key, fam);
      }
    }
    if (noArrival.size > 0) {
      const parts = [...noArrival].map(
        ([kind, n]) =>
          `${kind} ${n} 个(${NO_ARRIVAL_REASON[kind] ?? "到场时刻缺失"})`,
      );
      console.log(
        `[follow] strategy ${params.id} (confluence) 到场时刻无从确定,不计票(fail-closed):${parts.join("、")}`,
      );
    }
    const out: FollowCandidate[] = [];
    let stale = 0;
    for (const fam of hits.values()) {
      if (fam.size < minFamilies) continue;
      // 按到场时刻依次加入:族数与不同钱包数都达标的那一刻 = 共振成立。
      const ordered = [...fam.values()].sort((a, b) => a.at - b.at);
      const wallets = new Map<string, CandidateWallet>();
      // 用普通 for 而不是 forEach:回调里给外层变量赋值,TypeScript 的控制流
      // 分析看不见,会把 completing 收窄成 null/never 导致编译失败。
      let completing: Arrived | null = null;
      for (let i = 0; i < ordered.length; i++) {
        const { c } = ordered[i];
        // 并集在补齐之后仍会继续合并:这个内层循环不会因为 completing 已经
        // 锁定(见下面)就提前退出,晚于补齐时刻才到位的族照样并入 wallets。
        // 这只影响 walletCount/totalNetUsd/wallets 三个纯归因字段,判定本身
        // 不读这里累加的后续结果。confluence 这一档的种子参数没配
        // minImpact24h(设计文档 §2.2,只有「相对冲击」配了),当前 totalNetUsd
        // 不驱动任何开仓判定 —— 但 minImpact24h 护栏(lib/follow.ts
        // runFollowCycle)按 source 泛读 totalNetUsd、不特判 confluence,这不
        // 是这段代码的强保证,只是本批种子配置的事实。
        for (const w of c.wallets ?? []) {
          const k = w.wallet.toLowerCase();
          const prev = wallets.get(k);
          if (!prev || w.netUsd > prev.netUsd)
            wallets.set(k, { ...w, wallet: k });
        }
        // 补齐时刻在这里锁定,且只锁一次:按到场时刻升序,族数(i+1)与不同
        // 钱包数(wallets.size)"同时"达标的第一个下标 = 成立时刻,!completing
        // 一旦为真,后续 i 都不会再改写。任何一族都可能是补齐族:它可能带来
        // 缺的钱包,也可能只带来缺的族(consensus 早已凑够两个钱包、只差第二
        // 个族时,下一个到场的族不带新钱包也会补齐)。正因如此,各族到场时刻
        // 必须是下界(见文件头)—— 哪一族拿"本轮"或"最后一笔成交"冒充到场,
        // 一个早就该成立的组合就会借它的时间戳被续成新鲜。一个更早就已经用
        // 其它族同时凑够两项条件的共振也不会被后到的族推迟或改写 ——
        // completing 已锁定,新鲜度只看那个更早锁定的到场时刻。
        if (
          !completing &&
          i + 1 >= minFamilies &&
          wallets.size >= minDistinctWallets
        ) {
          completing = ordered[i];
        }
      }
      if (!completing) continue;
      const done: Arrived = completing;
      if (ctx.nowSec - done.at > params.freshSec) {
        stale++;
        continue;
      }
      const union = [...wallets.values()];
      // 构成日志(设计 §9.4 第一周验证):哪几族、各自何时到场、谁补齐的。
      console.log(
        `[follow] strategy ${params.id} (confluence) 共振成立 ${done.c.conditionId}/${done.c.outcome}:` +
          `各族到场 ${ordered.map((a) => `${a.kind}@${a.at}`).join("、")} → ` +
          `补齐族 ${done.kind}@${done.at}(距今 ${ctx.nowSec - done.at}s),不同钱包 ${union.length} 个`,
      );
      out.push({
        ...done.c,
        // 共振的成立时刻 = 补齐族的到场时刻(下界),不是那一族 detector 自己
        // 的 formationTs(分歧解除 / 同批两族二者不同,见文件头)。
        formationTs: done.at,
        sourceKind: "confluence",
        walletCount: union.length,
        totalNetUsd: union.reduce((s, w) => s + w.netUsd, 0),
        wallets: union,
      });
    }
    if (stale > 0) {
      console.log(
        `[follow] strategy ${params.id} (confluence) 新鲜度闸门:跳过 ${stale} 个早已成立的共振(不补开历史)`,
      );
    }
    return out;
  };
}

export const detectConfluenceCandidates: Detector =
  makeConfluenceDetector(CONFLUENCE_REFERENCE);
