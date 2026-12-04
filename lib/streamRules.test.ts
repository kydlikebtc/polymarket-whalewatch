import { describe, expect, it } from "vitest";
import { FEED_KINDS } from "./overviewRules";
import {
  formatEventId,
  parseEventId,
  parseStreamParams,
  scopeKinds,
  sseFrame,
  STREAM_EVENTS,
  STREAM_FLOOR_USD,
  STREAM_KIND_SCOPE,
  STREAM_KINDS,
  STREAM_RUN_RE,
  streamMatches,
  type StreamMatchable,
} from "./streamRules";

const NOW = Date.UTC(2026, 10, 12, 6, 0, 0) / 1000;
const raw = (
  o: Partial<Record<"kind" | "minUsd" | "cat" | "since", string>>,
) => ({
  kind: o.kind ?? null,
  minUsd: o.minUsd ?? null,
  cat: o.cat ?? null,
  since: o.since ?? null,
});
const ok = (o: Parameters<typeof raw>[0]) => {
  const p = parseStreamParams(raw(o), NOW);
  if (!p.ok) throw new Error(p.error);
  return p.params;
};
const bad = (o: Parameters<typeof raw>[0]): string => {
  const p = parseStreamParams(raw(o), NOW);
  if (p.ok) throw new Error("expected a 400");
  return p.error;
};

describe("parseStreamParams", () => {
  it("什么都不给:六类、$2,000 起、全部品类、不补发", () => {
    expect(ok({})).toEqual({
      kinds: [...FEED_KINDS],
      allKinds: true,
      minUsd: STREAM_FLOOR_USD,
      cat: null,
      since: null,
    });
    expect(ok({ kind: "all", cat: "all" })).toMatchObject({
      allKinds: true,
      cat: null,
    });
  });

  it("kind 可以是逗号隔开的几类,按固定顺序回显;认不出来、空的都是 400", () => {
    expect(ok({ kind: "win,trade, move" })).toMatchObject({
      kinds: ["trade", "move", "win"],
      allKinds: false,
    });
    expect(ok({ kind: "trade,trade" }).kinds).toEqual(["trade"]);
    for (const kind of [
      "",
      "trades",
      "trade,",
      "all,trade",
      "TRADE",
      "all,order",
      "orders",
    ]) {
      expect(bad({ kind }), kind).toMatch(/^bad kind/);
    }
  });

  it("合单事件(order,拆单聚合 S21)要点名才推:all 不含它,已有的连接收到的东西不变", () => {
    expect(STREAM_KINDS).toEqual([...FEED_KINDS, "order"]);
    expect(ok({}).kinds).not.toContain("order");
    expect(ok({ kind: "all" }).kinds).not.toContain("order");
    expect(ok({ kind: "order" })).toMatchObject({
      kinds: ["order"],
      allKinds: false,
    });
    expect(ok({ kind: "order,trade" }).kinds).toEqual(["trade", "order"]);
    expect(STREAM_EVENTS).toContain("order");
  });

  it("minUsd:$2,000 到 $1 亿之间的数;小了、空的、不是数都是 400", () => {
    expect(ok({ minUsd: "25000" }).minUsd).toBe(25_000);
    expect(ok({ minUsd: "2e3" }).minUsd).toBe(2_000);
    expect(ok({ minUsd: "12500.5" }).minUsd).toBe(12_500.5);
    for (const minUsd of ["1999", "", " ", "abc", "Infinity", "1e9", "-5"]) {
      expect(bad({ minUsd }), minUsd).toMatch(/^bad minUsd/);
    }
  });

  it("since 是 unix 秒;写成毫秒(在未来)、不是整数都是 400;很早的不算错", () => {
    expect(ok({ since: String(NOW - 600) }).since).toBe(NOW - 600);
    expect(ok({ since: "0" }).since).toBe(0);
    expect(ok({ since: String(NOW + 30) }).since).toBe(NOW + 30);
    expect(bad({ since: String(NOW * 1000) })).toMatch(/milliseconds/);
    for (const since of ["", "1.5", "-1", "abc", "1e9"]) {
      expect(bad({ since }), since).toMatch(/^bad since/);
    }
  });

  it("cat 和首页那一栏同一个写法(去空白、截到 40 个字)", () => {
    expect(ok({ cat: " Sports " }).cat).toBe("Sports");
    expect(ok({ cat: "other" }).cat).toBe("other");
    expect(ok({ cat: "" }).cat).toBeNull();
  });
});

describe("scopeKinds", () => {
  const none = () => false;
  const only =
    (...scopes: string[]) =>
    (s: string) =>
      scopes.includes(s);

  it("大单要 large、共识要 consensus,其余四类不看范围", () => {
    expect(STREAM_KIND_SCOPE).toEqual({
      trade: "large",
      consensus: "consensus",
      order: "large",
    });
    expect(
      scopeKinds({ kinds: [...FEED_KINDS], allKinds: true }, none),
    ).toEqual({
      ok: true,
      kinds: ["move", "combo", "accum", "win"],
    });
    expect(
      scopeKinds({ kinds: [...FEED_KINDS], allKinds: true }, only("large")),
    ).toEqual({ ok: true, kinds: ["trade", "move", "combo", "accum", "win"] });
    expect(
      scopeKinds({ kinds: [...FEED_KINDS], allKinds: true }, () => true),
    ).toEqual({ ok: true, kinds: [...FEED_KINDS] });
  });

  it("点名要了没有范围的那一类:403 的说明写明缺哪个范围,不悄悄少给", () => {
    expect(
      scopeKinds(
        { kinds: ["trade", "move"], allKinds: false },
        only("consensus"),
      ),
    ).toEqual({
      ok: false,
      error: "scope 'large' not granted for this key (kind trade)",
    });
    expect(
      scopeKinds({ kinds: ["move", "win"], allKinds: false }, none),
    ).toEqual({ ok: true, kinds: ["move", "win"] });
  });

  it("合单事件要 large 范围:没有就 403", () => {
    expect(
      scopeKinds({ kinds: ["order"], allKinds: false }, only("consensus")),
    ).toEqual({
      ok: false,
      error: "scope 'large' not granted for this key (kind order)",
    });
    expect(
      scopeKinds({ kinds: ["order", "move"], allKinds: false }, only("large")),
    ).toEqual({ ok: true, kinds: ["order", "move"] });
  });
});

describe("streamMatches", () => {
  const e = (o: Partial<StreamMatchable> = {}): StreamMatchable => ({
    kind: "trade",
    usd: 12_000,
    category: "Sports",
    inSnapshot: true,
    ...o,
  });
  const all = { kinds: [...FEED_KINDS], minUsd: 2_000, cat: null };

  it("类型和金额:金额等于门槛算", () => {
    expect(streamMatches(e(), all)).toBe(true);
    expect(streamMatches(e(), { ...all, kinds: ["move"] })).toBe(false);
    expect(streamMatches(e(), { ...all, minUsd: 12_000 })).toBe(true);
    expect(streamMatches(e(), { ...all, minUsd: 12_001 })).toBe(false);
    expect(streamMatches(e({ usd: Number.NaN }), all)).toBe(false);
  });

  it("品类:名字要一样;other 是在快照里但没有品类的;不在快照里的(组合单)选了品类就不推", () => {
    expect(streamMatches(e(), { ...all, cat: "Sports" })).toBe(true);
    expect(streamMatches(e(), { ...all, cat: "sports" })).toBe(false);
    expect(streamMatches(e(), { ...all, cat: "other" })).toBe(false);
    expect(streamMatches(e({ category: null }), { ...all, cat: "other" })).toBe(
      true,
    );
    const offSnapshot = e({ kind: "combo", category: null, inSnapshot: false });
    expect(streamMatches(offSnapshot, all)).toBe(true);
    expect(streamMatches(offSnapshot, { ...all, cat: "other" })).toBe(false);
    expect(streamMatches(offSnapshot, { ...all, cat: "Sports" })).toBe(false);
  });
});

describe("事件 id 与帧", () => {
  it("id 原样往返;格式不对的认不出来", () => {
    const c = { run: "0a1b2c3d", seq: 42, seenAt: NOW };
    expect(formatEventId(c)).toBe(`0a1b2c3d.42.${NOW}`);
    expect(parseEventId(formatEventId(c))).toEqual(c);
    expect(parseEventId(` ${formatEventId(c)} `)).toEqual(c);
    for (const s of [
      null,
      "",
      "0a1b2c3d.42",
      "0A1B2C3D.1.2",
      "abc.1.2",
      "0a1b2c3d.x.2",
    ]) {
      expect(parseEventId(s), String(s)).toBeNull();
    }
    expect(STREAM_RUN_RE.test("0a1b2c3d")).toBe(true);
  });

  it("data 是一行 JSON:字符串里的换行写成 \\n,不会断成两条", () => {
    const frame = sseFrame("item", { title: "a\nb\r\nc" }, "0a1b2c3d.1.2");
    expect(frame).toBe(
      'id: 0a1b2c3d.1.2\nevent: item\ndata: {"title":"a\\nb\\r\\nc"}\n\n',
    );
    expect(frame.split("\n\n")).toHaveLength(2);
    expect(sseFrame("status", { ok: true })).toBe(
      'event: status\ndata: {"ok":true}\n\n',
    );
  });
});
