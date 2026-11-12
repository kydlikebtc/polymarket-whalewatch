import { describe, expect, it } from "vitest";
import type { DataMarketHistory, DataMarketPoint } from "../../lib/dataApi";
import { EMBED_PALETTE } from "../../lib/embedCards";
import type { OiGlobal, OiSeries } from "../../lib/oiBoard";
import {
  marketLine,
  marketRangeQuery,
  parseEmbedRange,
  renderMarketChartEmbed,
  renderOiChartEmbed,
  utcClockText,
  utcDateText,
  utcDayText,
  utcDays,
} from "./chartCards";

const H = 3_600;
const D = 86_400;
const BASE = "https://whalewatch.example";
const CID = "0x" + "ab".repeat(32);
// 2026-11-12 00:00 UTC。
const DAY0 = Date.UTC(2026, 10, 12) / 1000;

function point(ts: number, close: number | null): DataMarketPoint {
  return {
    ts,
    open: close,
    high: close,
    low: close,
    close,
    volume: null,
    volumeTotal: null,
    liquidity: null,
    spread: null,
    oi: null,
    readings: 12,
    flow: null,
  };
}

function history(
  points: DataMarketPoint[],
  over: Partial<DataMarketHistory> = {},
): DataMarketHistory {
  return {
    conditionId: CID,
    status: "ok",
    title: "Will it rain in Paris?",
    slug: "rain-paris",
    eventSlug: null,
    outcome0: "Yes",
    outcome1: "No",
    endTs: null,
    firstSeen: DAY0 - 30 * D,
    window: { from: DAY0 + 12 * H - 7 * D, to: DAY0 + 12 * H },
    recordedSince: DAY0 - 30 * D,
    points,
    ...over,
  };
}

describe("参数和文字", () => {
  it("range 只认四档,别的是 null(由路由挑默认)", () => {
    expect(parseEmbedRange("7d")).toBe("7d");
    expect(parseEmbedRange("all")).toBe("all");
    expect(parseEmbedRange("2d")).toBeNull();
    expect(parseEmbedRange(null)).toBeNull();
  });

  it("四档区间读的粒度:24 小时是 5 分钟快照,7 天、30 天是小时线,全部是日线", () => {
    expect(marketRangeQuery("1d")).toEqual({ interval: "5m", days: 1 });
    expect(marketRangeQuery("7d")).toEqual({ interval: "1h", days: 7 });
    expect(marketRangeQuery("30d")).toEqual({ interval: "1h", days: 30 });
    expect(marketRangeQuery("all").interval).toBe("1d");
  });

  it("日子和时刻都按 UTC 写", () => {
    expect(utcDays.start(DAY0 + 23 * H)).toBe(DAY0);
    expect(utcDays.add(DAY0, -2)).toBe(DAY0 - 2 * D);
    expect(utcDayText(DAY0 + 5 * H)).toBe("Nov 12");
    expect(utcDateText(DAY0)).toBe("Nov 12, 2026");
    expect(utcClockText(DAY0 + 3 * H + 25 * 60)).toBe("03:25");
  });
});

describe("marketLine", () => {
  it("没有时间窗(本站还没卷出这种粒度)是 null", () => {
    expect(marketLine(history([], { window: null }), "7d", "1h")).toBeNull();
  });

  it("缺的那一根把线断开,不画成 0;小时线的收盘画在这一小时最后一个 5 分钟格上", () => {
    const to = DAY0 + 12 * H;
    const h = history(
      [
        point(to - 4 * H, 0.5),
        point(to - 3 * H, 0.52),
        // to - 2H 没有
        point(to - 1 * H, 0.57),
      ],
      { window: { from: to - 4 * H, to } },
    );
    const m = marketLine(h, "7d", "1h")!;
    expect(m.line).toEqual([
      { t: to - 4 * H + 3300, v: 0.5 },
      { t: to - 3 * H + 3300, v: 0.52 },
      null,
      { t: to - 1 * H + 3300, v: 0.57 },
    ]);
    expect(m.first?.v).toBe(0.5);
    expect(m.last?.v).toBe(0.57);
    expect([m.lo, m.hi]).toEqual([0.5, 0.57]);
  });

  it("按天的悬停段对齐 UTC 日,没读数的日子写 no reading,变化只跟紧挨着的前一天比", () => {
    const to = DAY0 + 12 * H;
    const h = history(
      [
        point(to - 40 * H, 0.4), // Nov 10 20:00
        point(to - 13 * H, 0.42), // Nov 11 23:00
        point(to - 1 * H, 0.45), // Nov 12 11:00
      ],
      { window: { from: to - 3 * D, to } },
    );
    const m = marketLine(h, "7d", "1h")!;
    expect(m.unit).toBe("utcDay");
    // 3 天的窗口跨 4 个 UTC 日:头尾两段被截短。
    expect(m.spans.map((s) => [s.t0, s.t1])).toEqual([
      [to - 3 * D, DAY0 - 2 * D],
      [DAY0 - 2 * D, DAY0 - D],
      [DAY0 - D, DAY0],
      [DAY0, to],
    ]);
    expect(m.spans.map((s) => s.tip)).toEqual([
      "Nov 9 (UTC) · no reading",
      "Nov 10 (UTC) · 40.0¢",
      "Nov 11 (UTC) · 42.0¢ · +2.0¢",
      "Nov 12 (UTC) · 45.0¢ · +3.0¢",
    ]);
    const gap = marketLine(
      history([point(to - 40 * H, 0.4), point(to - 1 * H, 0.45)], {
        window: { from: to - 3 * D, to },
      }),
      "7d",
      "1h",
    )!;
    expect(gap.spans[3].tip).toBe("Nov 12 (UTC) · 45.0¢");
  });

  it("「全部」从第一根画起,不留本站记录之前那一大段空白", () => {
    const to = DAY0;
    const h = history([point(to - 3 * D, 0.2), point(to - D, 0.3)], {
      window: { from: to - 3650 * D, to },
    });
    const m = marketLine(h, "all", "1d")!;
    expect(m.from).toBe(to - 3 * D);
    expect(m.line.length).toBe(3);
    expect(m.line[1]).toBeNull();
  });

  it("近 24 小时按整点分段,5 分钟快照画在它自己那一格上", () => {
    const to = DAY0 + 12 * H + 25 * 60;
    const h = history([point(to - 10 * 60, 0.61), point(to - 5 * 60, 0.62)], {
      window: { from: to - D, to },
    });
    const m = marketLine(h, "1d", "5m")!;
    expect(m.unit).toBe("hour");
    expect(m.line).toEqual([
      { t: to - 600, v: 0.61 },
      { t: to - 300, v: 0.62 },
    ]);
    expect(m.spans[0].t0).toBe(to - D);
    expect(m.spans[1].t0).toBe(DAY0 - 11 * H);
    expect(m.spans.at(-1)!.tip).toBe("Nov 12 12:00–13:00 UTC · 62.0¢");
  });
});

describe("renderMarketChartEmbed", () => {
  const to = DAY0 + 12 * H;
  const pts = Array.from({ length: 48 }, (_, i) =>
    point(to - (48 - i) * H, 0.5 + i * 0.001),
  );
  const opts = { theme: "light" as const, baseUrl: BASE };

  it("有读数:市场名、最新价、区间内的涨跌、线、悬停提示、署名回链到市场卡", () => {
    const html = renderMarketChartEmbed(
      { history: history(pts), range: "7d", interval: "1h" },
      opts,
    );
    expect(html).toContain("Will it rain in Paris?");
    expect(html).toContain("54.7¢");
    expect(html).toContain('<span class="up">+4.7¢</span>');
    expect(html).toContain("last 7 days");
    expect(html).toContain("<path d=");
    expect(html).toContain('<rect class="hv"');
    expect(html).toContain("<title>Nov 12 (UTC) · 54.7¢ · +1.2¢</title>");
    expect(html).toContain(`href="${BASE}/market/${CID}"`);
    expect(html).toContain("hourly closes");
  });

  it("零脚本;别人起的市场名、结果名要转义(嵌入卡是注入面)", () => {
    const html = renderMarketChartEmbed(
      {
        history: history(pts, {
          title: '<script>alert(1)</script> & "x"',
          outcome0: "<b>Yes</b>",
        }),
        range: "7d",
        interval: "1h",
      },
      opts,
    );
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;",
    );
    expect(html).toContain("&lt;b&gt;Yes&lt;/b&gt;");
    expect(html).not.toContain("<b>Yes</b>");
  });

  it("这个市场记录的时间比区间短:写从哪天开始记录", () => {
    const html = renderMarketChartEmbed(
      {
        history: history(pts, { firstSeen: to - 2 * D }),
        range: "7d",
        interval: "1h",
      },
      opts,
    );
    expect(html).toContain("Recorded since Nov 10, 2026");
    const full = renderMarketChartEmbed(
      { history: history(pts), range: "7d", interval: "1h" },
      opts,
    );
    expect(full).not.toContain("Recorded since");
    // 线比「开始记录」还早(库里有更早的日线):不写,免得和图对不上。
    const older = renderMarketChartEmbed(
      {
        history: history([point(DAY0 - 20 * D, 0.5), point(DAY0 - D, 0.6)], {
          firstSeen: DAY0 - 5 * D,
          window: { from: DAY0 - 3650 * D, to },
        }),
        range: "all",
        interval: "1d",
      },
      opts,
    );
    expect(older).toContain("since Oct 23, 2026");
    expect(older).not.toContain("Recorded since");
  });

  it("本站没记录的市场:一张说明卡,不画图", () => {
    const html = renderMarketChartEmbed(
      {
        history: history([], { status: "none", title: null, window: null }),
        range: "7d",
        interval: "1h",
      },
      opts,
    );
    expect(html).toContain("not in this site's records");
    expect(html).not.toContain("<svg");
  });

  it("区间里一个读数都没有:如实说,不画一条 0 的线", () => {
    const html = renderMarketChartEmbed(
      { history: history([]), range: "7d", interval: "1h" },
      opts,
    );
    expect(html).toContain("No price readings in this range yet.");
    expect(html).not.toContain("<svg");
  });

  it("dark 主题换底色", () => {
    const html = renderMarketChartEmbed(
      { history: history(pts), range: "7d", interval: "1h" },
      { theme: "dark", baseUrl: BASE },
    );
    expect(html).toContain(`background:${EMBED_PALETTE.dark.bg}`);
    expect(html).not.toContain(`background:${EMBED_PALETTE.light.bg}`);
  });
});

describe("renderOiChartEmbed", () => {
  const nowSec = DAY0 + 12 * H + 15 * 60;
  const hourNow = DAY0 + 12 * H;

  /** 最近 n 小时每小时一个读数(从 base 每小时加 step)。 */
  function global(n: number, base: number, step: number): OiGlobal {
    const hourly: OiSeries = {
      t0: hourNow - (n - 1) * H,
      step: H,
      oi: Array.from({ length: n }, (_, i) => base + i * step),
      pusd: Array.from({ length: n }, () => null),
    };
    const recent: OiSeries = {
      t0: hourNow - 23 * H,
      step: 600,
      oi: Array.from({ length: 24 * 6 }, (_, i) => base + i * 1000),
      pusd: Array.from({ length: 24 * 6 }, () => null),
    };
    const last = base + (n - 1) * step;
    return {
      since: hourly.t0,
      oi: { value: last, at: nowSec - 300, stale: false },
      pusd: null,
      changes: [],
      recent,
      hourly,
      daily: { t0: DAY0, step: D, oi: [last], pusd: [null] },
    };
  }

  it("近 7 天:最新读数、区间涨跌、每个 UTC 日的净变化柱", () => {
    const g = global(7 * 24, 3_000_000_000, 100_000);
    const html = renderOiChartEmbed(g, {
      theme: "light",
      baseUrl: BASE,
      range: "7d",
      nowSec,
    });
    expect(html).toContain("WhaleWatch · Polymarket open interest");
    expect(html).toContain('<span class="big">$3.02B</span>');
    expect(html).toContain("last 7 days");
    expect(html).toContain("net change per UTC day");
    expect(html).toContain(`fill="${EMBED_PALETTE.light.up}"`);
    expect(html).toContain(`href="${BASE}/oi"`);
    expect(html).not.toMatch(/<script/i);
  });

  it("近 24 小时按小时出柱;本站记录比区间短时写从哪天开始", () => {
    const g = global(6, 3_000_000_000, -1_000_000);
    const html = renderOiChartEmbed(g, {
      theme: "light",
      baseUrl: BASE,
      range: "1d",
      nowSec,
    });
    expect(html).toContain("net change per hour");
    expect(html).toContain("Recorded since Nov 12, 2026");
  });

  it("没有读数:如实说,不画图", () => {
    const g = global(1, 0, 0);
    const empty: OiGlobal = {
      ...g,
      since: null,
      oi: null,
      recent: { ...g.recent, oi: g.recent.oi.map(() => null) },
      hourly: { ...g.hourly, oi: [null] },
      daily: { ...g.daily, oi: [null] },
    };
    const html = renderOiChartEmbed(empty, {
      theme: "dark",
      baseUrl: BASE,
      range: "7d",
      nowSec,
    });
    expect(html).toContain("No open-interest readings in this range yet.");
    expect(html).not.toContain("<svg");
    expect(html).toContain(`background:${EMBED_PALETTE.dark.bg}`);
  });
});
