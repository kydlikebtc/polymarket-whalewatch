import { describe, expect, it } from "vitest";
import type { CalendarMarket, SettlingMarket } from "../../lib/calendarBoard";
import { CALENDAR_PAGE_DAYS } from "../../lib/calendarRules";
import { FILTER_CAT_OTHER } from "../../lib/siteFilterRules";
import { sortRows } from "../table/tableModel";
import {
  calendarCategoryOptions,
  calendarQueryEntries,
  calendarRows,
  DEFAULT_CALENDAR_QUERY,
  eventLead,
  eventsPerDay,
  groupCalendar,
  inCalendarScope,
  localDayIndex,
  localDayStart,
  next24h,
  parseCalendarQuery,
  settlingCounts,
} from "./calendarView";

// 2026-11-11 06:00 UTC = 新加坡(UTC+8)下午 2 点。getTimezoneOffset() 在 UTC+8 是 -480。
const NOW = Date.UTC(2026, 10, 11, 6, 0, 0) / 1000;
const SG = -480;
const HOUR = 3600;
const DAY = 86_400;

let seq = 0;
const m = (over: Partial<CalendarMarket> = {}): CalendarMarket => ({
  conditionId: `0x${(++seq).toString(16).padStart(4, "0")}`,
  title: "Market?",
  eventSlug: null,
  eventTitle: null,
  category: "Politics",
  subcategory: null,
  outcome0: "Yes",
  outcome1: "No",
  price: 0.4,
  at: NOW + HOUR,
  kind: "end",
  vol24: 10_000,
  oi: 5000,
  eventOi: null,
  eventVol24: null,
  negRisk: false,
  settling: null,
  ...over,
});

const s = (over: Partial<SettlingMarket> = {}): SettlingMarket => ({
  conditionId: `0x${(++seq).toString(16).padStart(4, "0")}`,
  title: "Settling?",
  eventSlug: null,
  eventTitle: null,
  category: "Sports",
  subcategory: null,
  outcome0: "Yes",
  outcome1: "No",
  price: 0.9,
  phase: "proposed",
  source: "gamma",
  verdict: null,
  expectedAt: null,
  challengeEndsAt: null,
  since: null,
  endTs: NOW - DAY,
  vol24: 1000,
  oi: 100,
  eventOi: null,
  ...over,
});

describe("按访客的时区分天", () => {
  it("新加坡下午 2 点:今晚 23:59 还是今天,零点是明天", () => {
    // 新加坡的今天零点 = UTC 前一天 16:00。
    const sgMidnight = Date.UTC(2026, 10, 11, 16, 0, 0) / 1000;
    expect(localDayIndex(sgMidnight - 60, NOW, SG)).toBe(0);
    expect(localDayIndex(sgMidnight, NOW, SG)).toBe(1);
    expect(localDayIndex(NOW - 10 * HOUR, NOW, SG)).toBe(0);
    expect(localDayIndex(NOW - 15 * HOUR, NOW, SG)).toBe(-1);
    expect(localDayStart(1, NOW, SG)).toBe(sgMidnight);
    expect(localDayStart(0, NOW, SG)).toBe(sgMidnight - DAY);
  });

  it("同一个时刻在 UTC 的访客看是另一天", () => {
    const t = Date.UTC(2026, 10, 11, 20, 0, 0) / 1000;
    expect(localDayIndex(t, NOW, SG)).toBe(1);
    expect(localDayIndex(t, NOW, 0)).toBe(0);
  });
});

describe("groupCalendar:按事件和天并", () => {
  it("同一个事件同一天的并成一行,时刻取最早;不同天各一行", () => {
    const a = m({ eventSlug: "e1", eventTitle: "Event 1", at: NOW + 3 * HOUR });
    const b = m({ eventSlug: "e1", eventTitle: "Event 1", at: NOW + HOUR });
    const c = m({ eventSlug: "e1", eventTitle: "Event 1", at: NOW + 2 * DAY });
    const solo = m({ title: "Solo?", at: NOW + 2 * HOUR });
    const rows = groupCalendar([b, solo, a, c], NOW, SG);
    expect(rows.map((r) => [r.title, r.day, r.markets, r.at])).toEqual([
      ["Event 1", 0, 2, NOW + HOUR],
      ["Solo?", 0, 1, NOW + 2 * HOUR],
      ["Market?", 2, 1, NOW + 2 * DAY],
    ]);
    // 只有一个市场的那一行写市场名(比事件名具体)。
    expect(rows[2].title).toBe("Market?");
  });

  it("只留 7 天以内的(本地的天),过去的不留", () => {
    const today = m({ at: NOW + HOUR });
    const last = m({ at: localDayStart(CALENDAR_PAGE_DAYS, NOW, SG) - 1 });
    const beyond = m({ at: localDayStart(CALENDAR_PAGE_DAYS, NOW, SG) });
    const rows = groupCalendar([today, last, beyond], NOW, SG);
    expect(rows.map((r) => r.day)).toEqual([0, CALENDAR_PAGE_DAYS - 1]);
    expect(groupCalendar([today, last], NOW, SG, 1)).toHaveLength(1);
  });

  it("成交和未平仓量:有 gamma 给的整个事件的数就用它,没有就加起来(负风险的不算)", () => {
    const withEvent = [
      m({ eventSlug: "e", eventOi: 900, eventVol24: 70_000, oi: 10 }),
      m({ eventSlug: "e", eventOi: 900, eventVol24: 70_000, oi: 20 }),
    ];
    const summed = [
      m({ eventSlug: "f", oi: 10, vol24: 1 }),
      m({ eventSlug: "f", oi: null, vol24: 2 }),
    ];
    const [e, f] = groupCalendar([...withEvent, ...summed], NOW, SG);
    expect(e).toMatchObject({ oi: 900, vol24: 70_000 });
    expect(f).toMatchObject({ oi: 10, vol24: 3 });
  });

  it("结算进度取走得最远的那一档", () => {
    const rows = groupCalendar(
      [
        m({ eventSlug: "e", settling: "proposed" }),
        m({ eventSlug: "e", settling: "disputed" }),
        m({ eventSlug: "e", settling: null }),
        m({ eventSlug: "g" }),
      ],
      NOW,
      SG,
    );
    expect(rows.map((r) => r.settling)).toEqual(["disputed", null]);
  });
});

describe("eventLead:领先的是什么", () => {
  it("一个市场:价格高的那一边", () => {
    expect(eventLead([m({ price: 0.7 })])).toMatchObject({
      text: "Yes",
      price: 0.7,
    });
    const no = eventLead([m({ price: 0.25 })]);
    expect(no.text).toBe("No");
    expect(no.price).toBeCloseTo(0.75);
    expect(eventLead([m({ price: null })])).toMatchObject({
      text: null,
      price: null,
    });
  });

  it("几个负风险市场:价格最高的那个结果,用市场名", () => {
    const lead = eventLead([
      m({ negRisk: true, title: "Alice?", price: 0.3 }),
      m({ negRisk: true, title: "Bob?", price: 0.55 }),
      m({ negRisk: true, title: "Carol?", price: null }),
    ]);
    expect(lead).toMatchObject({ text: "Bob?", price: 0.55 });
  });

  it("比赛(胜负、让分、大小分):成交最大的那个市场里价格高的那一边", () => {
    const lead = eventLead([
      m({ outcome0: "Over", outcome1: "Under", price: 0.52, vol24: 3000 }),
      m({
        outcome0: "Lakers",
        outcome1: "Celtics",
        price: 0.38,
        vol24: 90_000,
      }),
    ]);
    expect(lead.text).toBe("Celtics");
    expect(lead.price).toBeCloseTo(0.62);
  });
});

describe("calendarRows:表要的行", () => {
  const ev = groupCalendar(
    [
      m({ title: "Small today", oi: 100, at: NOW + HOUR }),
      m({ title: "Big tomorrow", oi: 900_000, at: NOW + DAY }),
      m({ title: "Big today", oi: 50_000, at: NOW + 3 * HOUR, kind: "start" }),
      m({ title: "No OI today", oi: null, at: NOW + 2 * HOUR }),
    ],
    NOW,
    SG,
  );

  it("先按未平仓量排好;表按日期(稳定)排完,同一天里还是按未平仓量", () => {
    const rows = calendarRows(ev, DEFAULT_CALENDAR_QUERY);
    expect(rows.map((r) => r.title)).toEqual([
      "Big tomorrow",
      "Big today",
      "Small today",
      "No OI today",
    ]);
    const byDay = sortRows(rows, (r) => r.day, "asc");
    expect(byDay.map((r) => r.title)).toEqual([
      "Big today",
      "Small today",
      "No OI today",
      "Big tomorrow",
    ]);
  });

  it("只看一天、只看开赛", () => {
    expect(
      calendarRows(ev, { day: 1, kind: "all" }).map((r) => r.title),
    ).toEqual(["Big tomorrow"]);
    expect(
      calendarRows(ev, { day: "all", kind: "start" }).map((r) => r.title),
    ).toEqual(["Big today"]);
  });

  it("日期条上每天几行", () => {
    expect(eventsPerDay(ev)).toEqual([3, 1, 0, 0, 0, 0, 0]);
  });
});

describe("筛选和指标", () => {
  it("品类和自选:自选按市场 id,品类按 gamma 的品类名", () => {
    const a = m({ category: "Sports" });
    const b = m({ category: null });
    expect(inCalendarScope(a, { cat: "Sports", watch: null })).toBe(true);
    expect(inCalendarScope(a, { cat: "Politics", watch: null })).toBe(false);
    expect(inCalendarScope(b, { cat: FILTER_CAT_OTHER, watch: null })).toBe(
      true,
    );
    expect(
      inCalendarScope(a, { cat: null, watch: new Set([a.conditionId]) }),
    ).toBe(true);
    expect(
      inCalendarScope(b, { cat: null, watch: new Set([a.conditionId]) }),
    ).toBe(false);
  });

  it("品类下拉数的是这一页列得出来的市场(7 天以内的和在结算的),一个市场只数一次", () => {
    const shared = "0xshared";
    const opts = calendarCategoryOptions(
      [
        m({ category: "Sports" }),
        m({ category: "Sports", conditionId: shared }),
        m({ category: "Politics" }),
        m({ category: "Crypto", at: localDayStart(7, NOW, SG) }),
      ],
      [s({ category: "Sports", conditionId: shared }), s({ category: null })],
      NOW,
      SG,
    );
    expect(opts).toEqual([
      { key: "Sports", markets: 2 },
      { key: FILTER_CAT_OTHER, markets: 1 },
      { key: "Politics", markets: 1 },
    ]);
  });

  it("往后 24 小时:事件和市场各几个", () => {
    expect(
      next24h(
        [
          m({ eventSlug: "e", at: NOW + HOUR }),
          m({ eventSlug: "e", at: NOW + 2 * HOUR }),
          m({ at: NOW + DAY }),
          m({ at: NOW + DAY + 1 }),
          m({ at: NOW }),
        ],
        NOW,
      ),
    ).toEqual({ events: 2, markets: 3 });
  });

  it("结算中按三档数", () => {
    expect(
      settlingCounts([
        s({ phase: "proposed" }),
        s({ phase: "proposed" }),
        s({ phase: "disputed" }),
      ]),
    ).toEqual({ proposed: 2, challenged: 0, disputed: 1 });
  });
});

describe("地址栏", () => {
  it("认得的才收,认不出来的回到默认", () => {
    expect(parseCalendarQuery("")).toEqual(DEFAULT_CALENDAR_QUERY);
    expect(
      parseCalendarQuery("?day=3&kind=start&sort=oi&dir=asc&ssort=endTs"),
    ).toEqual({
      day: 3,
      kind: "start",
      sort: { key: "oi", dir: "asc" },
      settleSort: { key: "endTs", dir: "desc" },
    });
    for (const q of ["?day=7", "?day=-1", "?day=1.5", "?day=x", "?day=10"]) {
      expect(parseCalendarQuery(q).day, q).toBe("all");
    }
    expect(parseCalendarQuery("?kind=both").kind).toBe("all");
    expect(parseCalendarQuery("?sort=nope").sort).toBeNull();
  });

  it("写回去:默认值不写,读回来是同一份", () => {
    expect(
      calendarQueryEntries(DEFAULT_CALENDAR_QUERY).filter(([, v]) => v != null),
    ).toEqual([]);
    expect(
      calendarQueryEntries({
        ...DEFAULT_CALENDAR_QUERY,
        sort: { key: "day", dir: "asc" },
        settleSort: { key: "oi", dir: "desc" },
      }).filter(([, v]) => v != null),
    ).toEqual([]);
    const q = {
      day: 0,
      kind: "end" as const,
      sort: { key: "vol24", dir: "desc" as const },
      settleSort: { key: "phase", dir: "asc" as const },
    };
    const search = new URLSearchParams(
      calendarQueryEntries(q).filter(
        (e): e is [string, string] => e[1] != null,
      ),
    ).toString();
    expect(parseCalendarQuery(`?${search}`)).toEqual(q);
  });

  it("这一页的参数名不和全局筛选、首页老扫描器的重名", async () => {
    const { FILTER_PARAM } = await import("../../lib/siteFilterRules");
    const { CALENDAR_PARAM } = await import("../../lib/calendarRules");
    const mine = Object.values(CALENDAR_PARAM) as string[];
    for (const k of Object.values(FILTER_PARAM)) expect(mine).not.toContain(k);
  });
});
