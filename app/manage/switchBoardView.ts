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
  const oldFirst = [...r.history].reverse();
  return r.gates.map((g) => {
    const row = rows.get(g.id);
    const st = stateWord(g.kind, row?.state);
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
