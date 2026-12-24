import { MANUAL_ONLY, type AutoSwitchStatus } from "../../lib/autoSwitchRules";
import type {
  GateDailyVerdict,
  GateRow,
  GateSpec,
  GateState,
} from "../../lib/gateDaily";
import type { SwitchChange } from "../../lib/switchLog";

// 「开关总表」（Y2）的纯展示函数：GET /api/admin/gate-daily 的一份响应 → 表格的每一行。

export type GateSpecView = Omit<GateSpec, "read">;

export interface GateDailyResponse {
  day: string | null;
  computedAt: number | null;
  rows: (GateRow & { word: string })[];
  gates: GateSpecView[];
  history: { day: string; verdicts: Record<string, GateDailyVerdict> }[];
  lastChanges: Record<string, SwitchChange>;
  auto?: AutoSwitchStatus;
}

export interface BoardLine {
  id: string;
  kind: GateSpecView["kind"];
  label: string;
  /** 现在：开 / 关 / 待定 / —。 */
  now: string;
  nowTone: "up" | "flat" | null;
  changes: string;
  basis: string;
  /** 读数一句话；这一天没有这一行（新加的编号）是 null。 */
  reading: string | null;
  verdict: GateDailyVerdict | null;
  word: string | null;
  /** 最近 14 天的结论，旧的在前（看走势）。 */
  trend: (GateDailyVerdict | null)[];
  lastChange: string;
  /** 自动开关（R10）：下一步会怎样；action 是能点的那个按钮。不归自动管的开关写为什么；决定和研究读数是 null。 */
  auto: { note: string; action: "auto" | "manual" | null } | null;
  where: GateSpecView["where"];
}

const stateWord = (kind: GateSpecView["kind"], s: GateState | undefined) => {
  if (kind === "decision") return { now: "待定", tone: null };
  if (kind === "research") return { now: "—", tone: null };
  if (s === "on") return { now: "开", tone: "up" as const };
  if (s === "off") return { now: "关", tone: "flat" as const };
  return { now: "—", tone: null };
};

const utc = (sec: number): string =>
  new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

export function changeText(c: SwitchChange | undefined): string {
  if (!c) return "没有记录";
  return `${utc(c.at)} UTC · ${c.from ?? "—"} → ${c.to} · ${c.actor}`;
}

export function boardLines(r: GateDailyResponse): BoardLine[] {
  const rows = new Map(r.rows.map((x) => [x.id, x]));
  const auto = new Map((r.auto?.rows ?? []).map((x) => [x.id as string, x]));
  const oldFirst = [...r.history].reverse();
  return r.gates.map((g) => {
    const row = rows.get(g.id);
    const a = auto.get(g.id);
    // 归自动管的开关，现在开没开看实时的，不看今天早上那份读数。
    const st = stateWord(g.kind, a ? (a.on ? "on" : "off") : row?.state);
    return {
      id: g.id,
      kind: g.kind,
      label: g.label,
      now: st.now,
      nowTone: st.tone,
      changes: g.changes,
      basis: g.basis,
      reading: row?.text ?? null,
      verdict: row?.verdict ?? null,
      word: row?.word ?? null,
      trend: oldFirst.map((h) => h.verdicts[g.id] ?? null),
      lastChange: g.kind === "switch" ? changeText(r.lastChanges[g.id]) : "—",
      auto: a
        ? { note: a.note, action: a.mode === "auto" ? "manual" : "auto" }
        : g.kind === "switch"
          ? {
              note: `只能手动：${MANUAL_ONLY[g.id] ?? "没有归自动管"}`,
              action: null,
            }
          : null,
      where: g.where,
    };
  });
}

/** 表头上那一句：读数哪天算的；还没有读数时说为什么。 */
export function freshnessText(r: GateDailyResponse): string {
  if (!r.day || r.computedAt == null) {
    return "还没有读数：引擎每个 UTC 日算一次（部署后第一轮就算），算完这里就有。";
  }
  return `读数是 ${r.day} 算的（${utc(r.computedAt)} UTC），引擎每个 UTC 日算一次。`;
}

export const VERDICT_TONE: Record<GateDailyVerdict, string> = {
  ready: "ds-tag--up",
  wait: "",
  thin: "ds-tag--warn",
  na: "ds-tag--warn",
};

/** 自动开关那一句：整体在不在跑，为什么没在开。 */
export function autoText(a: AutoSwitchStatus | undefined): string {
  if (!a) return "";
  if (a.paused) return "自动开关已暂停：既不开也不关。";
  return a.outlet
    ? "自动开关在跑：连续 3 天达标自己打开（一天最多一个），出现异常自己关回去，每次变动发一条运维消息。"
    : "自动开关在跑，但没有收运维消息的 Telegram 目标：异常照样关，新的先不开。";
}
