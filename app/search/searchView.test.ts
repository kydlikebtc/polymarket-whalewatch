import { describe, expect, it } from "vitest";
import {
  DEFAULT_SITE_FILTER,
  FILTER_DIMS,
  filterFromSearch,
} from "../../lib/siteFilterRules";
import { classifySearchInput } from "../../lib/searchRules";
import type { SiteSearch } from "../../lib/siteSearch";
import {
  allMarketsHref,
  flatRows,
  highlightParts,
  isEditableTarget,
  lookupAnswerStart,
  moveActive,
  paletteSections,
  shortcutAction,
  textQueryOf,
  type LookupState,
} from "./searchView";

const WALLET = "0x" + "ab".repeat(20);
const CID = "0x" + "cd".repeat(32);
const cid = (n: number): string => "0x" + n.toString(16).padStart(64, "0");
const IDLE: LookupState = { status: "idle" };

const input = (raw: string) => classifySearchInput(raw);

function found(over: Partial<SiteSearch> = {}): SiteSearch {
  return {
    q: "fed december",
    asOf: 1_794_000_000,
    scope: 1000,
    markets: [
      {
        conditionId: cid(1),
        title: "Fed decreases rates by 50 bps?",
        eventSlug: "fed-decision-in-december",
        eventTitle: "Fed decision in December?",
        category: "Economy",
        subcategory: null,
        outcome0: "Yes",
        price: 0.12,
        vol24: 700_000,
        shortWindow: false,
      },
    ],
    marketsTotal: 1,
    events: [
      {
        slug: "fed-decision-in-december",
        title: "Fed decision in December?",
        category: "Economy",
        subcategory: null,
        markets: 2,
        vol24: 700_000,
      },
    ],
    wallets: [],
    ...over,
  };
}

const kinds = (
  secs: ReturnType<typeof paletteSections>,
): Array<[string, string[]]> =>
  secs.map((s) => [s.id, s.rows.map((r) => r.kind)]);

describe("paletteSections:认出来的一串", () => {
  it("没有输入:没有行", () => {
    expect(paletteSections(null, null, IDLE)).toEqual([]);
  });

  it("钱包地址、conditionId、事件链接:一行,直接去那一页", () => {
    expect(paletteSections(input(WALLET.toUpperCase()), null, IDLE)).toEqual([
      {
        id: "direct",
        rows: [
          {
            kind: "direct",
            key: `direct:wallet:${WALLET}`,
            target: "wallet",
            id: WALLET,
            href: `/wallet/${WALLET}`,
          },
        ],
      },
    ]);
    expect(flatRows(paletteSections(input(CID), null, IDLE))).toMatchObject([
      { kind: "direct", target: "market", href: `/market/${CID}` },
    ]);
    expect(
      flatRows(
        paletteSections(
          input("https://polymarket.com/event/fed-decision-in-december"),
          null,
          IDLE,
        ),
      ),
    ).toMatchObject([
      {
        kind: "direct",
        target: "event",
        id: "fed-decision-in-december",
        href: "/event/fed-decision-in-december",
      },
    ]);
  });

  it("认出来的一串不管搜索结果:上一个词留下的结果不会混进来", () => {
    expect(kinds(paletteSections(input(WALLET), found(), IDLE))).toEqual([
      ["direct", ["direct"]],
    ]);
  });

  it("只有用户名的个人主页链接:没有行(面板另外说明)", () => {
    expect(
      paletteSections(input("https://polymarket.com/@quietharbor"), null, IDLE),
    ).toEqual([]);
  });
});

describe("paletteSections:要去上游查的 slug", () => {
  const link = input(
    "https://polymarket.com/event/fed-decision-in-december/fed-cuts-50-bps",
  );

  it("还没查、正在查:一行「去查」", () => {
    for (const lookup of [
      IDLE,
      { status: "busy", slug: "fed-cuts-50-bps" } as const,
    ]) {
      expect(paletteSections(link, null, lookup)).toEqual([
        {
          id: "lookup",
          rows: [
            {
              kind: "lookup",
              key: "lookup:fed-cuts-50-bps",
              slug: "fed-cuts-50-bps",
              eventSlug: "fed-decision-in-december",
            },
          ],
        },
      ]);
    }
  });

  it("查到一个事件:先是事件页,再是它的市场;格式不对的 conditionId 丢掉", () => {
    const secs = paletteSections(link, null, {
      status: "candidates",
      slug: "fed-cuts-50-bps",
      eventSlug: "fed-decision-in-december",
      candidates: [
        { conditionId: CID.toUpperCase().replace("0X", "0x"), question: "A?" },
        { conditionId: "0x1234", question: "broken" },
        { conditionId: "../../admin", question: "evil" },
        { conditionId: cid(7), question: "" },
      ],
    });
    expect(kinds(secs)).toEqual([
      ["direct", ["direct"]],
      ["candidates", ["candidate", "candidate"]],
    ]);
    expect(flatRows(secs).map((r) => ("href" in r ? r.href : null))).toEqual([
      "/event/fed-decision-in-december",
      `/market/${CID}`,
      `/market/${cid(7)}`,
    ]);
  });

  it("上游给的事件 slug 不像 slug:不列事件页,退到链接里带的那个", () => {
    const base = {
      status: "candidates" as const,
      slug: "fed-cuts-50-bps",
      candidates: [{ conditionId: CID, question: "A?" }],
    };
    expect(
      flatRows(paletteSections(link, null, { ...base, eventSlug: null }))[0],
    ).toMatchObject({
      kind: "direct",
      href: "/event/fed-decision-in-december",
    });
    const bare = input("https://polymarket.com/market/fed-cuts-50-bps");
    expect(
      kinds(paletteSections(bare, null, { ...base, eventSlug: "../x" })),
    ).toEqual([["candidates", ["candidate"]]]);
  });

  it("别的 slug 的查询结果不算数", () => {
    expect(
      kinds(
        paletteSections(link, null, {
          status: "candidates",
          slug: "something-else",
          eventSlug: "x-y",
          candidates: [{ conditionId: CID, question: "A?" }],
        }),
      ),
    ).toEqual([["lookup", ["lookup"]]]);
  });

  it("没查到:链接里带着事件就退到事件页;没带就没有行", () => {
    const err = {
      status: "error",
      slug: "fed-cuts-50-bps",
      message: "未找到",
      notFound: true,
    } as const;
    expect(flatRows(paletteSections(link, null, err))).toMatchObject([
      { kind: "direct", target: "event", id: "fed-decision-in-december" },
    ]);
    expect(
      paletteSections(
        input("https://polymarket.com/market/fed-cuts-50-bps"),
        null,
        err,
      ),
    ).toEqual([]);
  });
});

describe("paletteSections:搜索词", () => {
  it("不到两个字符:没有行", () => {
    expect(paletteSections(input("f"), found(), IDLE)).toEqual([]);
  });

  it("事件在前,市场在后,钱包最后;空的段不出现", () => {
    const secs = paletteSections(input("fed december"), found(), IDLE);
    expect(kinds(secs)).toEqual([
      ["events", ["event"]],
      ["markets", ["market"]],
    ]);
    expect(flatRows(secs).map((r) => ("href" in r ? r.href : null))).toEqual([
      "/event/fed-decision-in-december",
      `/market/${cid(1)}`,
    ]);
  });

  it("配得上的市场比列出来的多:末尾多一行去全市场总表", () => {
    const secs = paletteSections(
      input("fed december"),
      found({ marketsTotal: 23 }),
      IDLE,
    );
    const last = flatRows(secs).at(-1);
    expect(last).toEqual({
      kind: "all",
      key: "all:markets",
      total: 23,
      href: "/markets?q=fed+december&thin=1&short=1&cat=all",
    });
  });

  it("0x 开头的半截:列出地址以它开头的钱包", () => {
    const secs = paletteSections(
      input("0xabab"),
      found({
        q: "0xabab",
        markets: [],
        marketsTotal: 0,
        events: [],
        wallets: [{ address: WALLET, status: "whitelist", score: 88 }],
      }),
      IDLE,
    );
    expect(secs).toEqual([
      {
        id: "wallets",
        rows: [
          {
            kind: "wallet",
            key: `wallet:${WALLET}`,
            hit: { address: WALLET, status: "whitelist", score: 88 },
            href: `/wallet/${WALLET}`,
          },
        ],
      },
    ]);
  });

  it("接口答回来的地址、conditionId、slug 格式不对:那一行丢掉", () => {
    const base = found();
    const secs = paletteSections(
      input("fed december"),
      found({
        markets: [{ ...base.markets[0], conditionId: "javascript:alert(1)" }],
        events: [{ ...base.events[0], slug: ".." }],
        wallets: [{ address: "0x12", status: "pool", score: 1 }],
      }),
      IDLE,
    );
    expect(secs).toEqual([]);
  });

  it("长得像 slug 的词:本站的结果后面还有一行「去上游查」", () => {
    const q = "fed-decision-in-december";
    const secs = paletteSections(input(q), found({ q }), IDLE);
    expect(kinds(secs)).toEqual([
      ["events", ["event"]],
      ["markets", ["market"]],
      ["lookup", ["lookup"]],
    ]);
    expect(flatRows(secs).at(-1)).toEqual({
      kind: "lookup",
      key: `lookup:${q}`,
      slug: q,
      eventSlug: null,
    });
    // 结果还没回来也有这一行。
    expect(kinds(paletteSections(input(q), null, IDLE))).toEqual([
      ["lookup", ["lookup"]],
    ]);
  });

  it("每一行的 key 不重复", () => {
    const q = "fed-decision-in-december";
    const rows = flatRows(
      paletteSections(input(q), found({ q, marketsTotal: 9 }), IDLE),
    );
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
});

describe("lookupAnswerStart", () => {
  const slugText = input("fed-decision-in-december");
  const result = found({ q: "fed-decision-in-december" });
  const answered: LookupState = {
    status: "candidates",
    slug: "fed-decision-in-december",
    eventSlug: "fed-decision-in-december",
    candidates: [
      { conditionId: cid(7), question: "A?" },
      { conditionId: cid(8), question: "B?" },
    ],
  };
  const start = (lookup: LookupState, inp = slugText, res = result) =>
    lookupAnswerStart(paletteSections(inp, res, lookup), lookup);

  it("还没查、正在查:没有", () => {
    expect(start(IDLE)).toBe(-1);
    expect(start({ status: "busy", slug: "fed-decision-in-december" })).toBe(
      -1,
    );
  });

  it("按名字搜的时候,上游答回来的行排在本站结果下面:从事件页那一行算起", () => {
    const secs = paletteSections(slugText, result, answered);
    expect(kinds(secs)).toEqual([
      ["events", ["event"]],
      ["markets", ["market"]],
      ["direct", ["direct"]],
      ["candidates", ["candidate", "candidate"]],
    ]);
    expect(lookupAnswerStart(secs, answered)).toBe(2);
  });

  it("上游没给像样的事件 slug:从第一个候选算起", () => {
    expect(start({ ...answered, eventSlug: "../x" })).toBe(2);
    expect(
      kinds(
        paletteSections(slugText, result, { ...answered, eventSlug: null }),
      ).at(-1),
    ).toEqual(["candidates", ["candidate", "candidate"]]);
  });

  it("粘贴的是市场链接:答回来的就是全部的行,从头算", () => {
    const link = input(
      "https://polymarket.com/event/fed-decision-in-december/fed-cuts-50-bps",
    );
    expect(start({ ...answered, slug: "fed-cuts-50-bps" }, link, found())).toBe(
      0,
    );
    // 没查成,退到链接里带的事件:也是第一行。
    expect(
      start(
        {
          status: "error",
          slug: "fed-cuts-50-bps",
          message: "HTTP 503",
          notFound: false,
        },
        link,
        found(),
      ),
    ).toBe(0);
  });

  it("答的是别的 slug、或者没查成也没有退路:没有", () => {
    expect(start({ ...answered, slug: "something-else" })).toBe(-1);
    expect(
      start({
        status: "error",
        slug: "fed-decision-in-december",
        message: "HTTP 503",
        notFound: false,
      }),
    ).toBe(-1);
  });
});

describe("allMarketsHref", () => {
  it("带着搜索词,把成交很小的和短周期盘都打开,并且明说不带全局筛选", () => {
    expect(allMarketsHref("bitcoin 100k")).toBe(
      "/markets?q=bitcoin+100k&thin=1&short=1&cat=all",
    );
    expect(allMarketsHref("a&b=c#d")).toBe(
      "/markets?q=a%26b%3Dc%23d&thin=1&short=1&cat=all",
    );
  });

  it("cat=all 让总表把全局筛选的四样都放回默认(访客记着别的也一样)", () => {
    const search = new URL(allMarketsHref("fed"), "https://x.test")
      .searchParams;
    expect(filterFromSearch(search, FILTER_DIMS)).toEqual(DEFAULT_SITE_FILTER);
  });
});

describe("textQueryOf", () => {
  it("只有够长的搜索词才去找", () => {
    expect(textQueryOf(null)).toBeNull();
    expect(textQueryOf(input("b"))).toBeNull();
    expect(textQueryOf(input("  bitcoin   100k "))).toBe("bitcoin 100k");
    expect(textQueryOf(input(WALLET))).toBeNull();
    expect(
      textQueryOf(input("https://polymarket.com/event/fed-december")),
    ).toBeNull();
  });
});

describe("moveActive", () => {
  it("上下走一步,到头绕回去", () => {
    expect(moveActive(0, 1, 3)).toBe(1);
    expect(moveActive(2, 1, 3)).toBe(0);
    expect(moveActive(0, -1, 3)).toBe(2);
    expect(moveActive(1, -1, 3)).toBe(0);
  });

  it("没有行是 -1;原来没选中时,向下是第一行、向上是最后一行", () => {
    expect(moveActive(0, 1, 0)).toBe(-1);
    expect(moveActive(-1, 1, 3)).toBe(0);
    expect(moveActive(-1, -1, 3)).toBe(2);
    expect(moveActive(7, 1, 3)).toBe(0);
  });
});

describe("shortcutAction", () => {
  const key = (
    k: string,
    over: Partial<{
      ctrlKey: boolean;
      metaKey: boolean;
      altKey: boolean;
      shiftKey: boolean;
      isComposing: boolean;
      defaultPrevented: boolean;
    }> = {},
  ) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...over });

  it("「/」打开;光标在输入框里时是在打字,不算", () => {
    expect(shortcutAction(key("/"), false, false)).toBe("open");
    expect(shortcutAction(key("/"), true, false)).toBeNull();
    // 有的键盘要按着 Shift 才打得出「/」。
    expect(shortcutAction(key("/", { shiftKey: true }), false, false)).toBe(
      "open",
    );
    expect(
      shortcutAction(key("/", { ctrlKey: true }), false, false),
    ).toBeNull();
  });

  it("Ctrl+K 在哪儿都行(输入框里也行),再按一次收起", () => {
    expect(shortcutAction(key("k", { ctrlKey: true }), false, false)).toBe(
      "toggle",
    );
    expect(shortcutAction(key("K", { ctrlKey: true }), true, false)).toBe(
      "toggle",
    );
    expect(shortcutAction(key("k"), false, false)).toBeNull();
    expect(
      shortcutAction(key("k", { ctrlKey: true, shiftKey: true }), false, false),
    ).toBeNull();
    expect(
      shortcutAction(key("k", { ctrlKey: true, altKey: true }), false, false),
    ).toBeNull();
  });

  it("苹果电脑上认 ⌘K,不认 Ctrl+K(那是输入框里的「删到行尾」)", () => {
    expect(shortcutAction(key("k", { metaKey: true }), true, true)).toBe(
      "toggle",
    );
    expect(shortcutAction(key("k", { ctrlKey: true }), true, true)).toBeNull();
    expect(
      shortcutAction(key("k", { metaKey: true }), false, false),
    ).toBeNull();
  });

  it("输入法正在选字、或者别处已经处理过这一下:不管", () => {
    expect(
      shortcutAction(key("/", { isComposing: true }), false, false),
    ).toBeNull();
    expect(
      shortcutAction(
        key("k", { ctrlKey: true, defaultPrevented: true }),
        false,
        false,
      ),
    ).toBeNull();
  });
});

describe("isEditableTarget", () => {
  it("输入框、多行框、下拉框、可编辑的块算;别的不算", () => {
    expect(isEditableTarget({ tagName: "INPUT" })).toBe(true);
    expect(isEditableTarget({ tagName: "textarea" })).toBe(true);
    expect(isEditableTarget({ tagName: "SELECT" })).toBe(true);
    expect(isEditableTarget({ tagName: "DIV", isContentEditable: true })).toBe(
      true,
    );
    expect(isEditableTarget({ tagName: "DIV" })).toBe(false);
    expect(isEditableTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget({})).toBe(false);
  });
});

describe("highlightParts", () => {
  it("配上的那几段标出来,不分大小写,原文的大小写不变", () => {
    expect(highlightParts("Fed decision in December?", ["fed", "dec"])).toEqual(
      [
        { text: "Fed", hit: true },
        { text: " ", hit: false },
        { text: "dec", hit: true },
        { text: "ision in ", hit: false },
        { text: "Dec", hit: true },
        { text: "ember?", hit: false },
      ],
    );
  });

  it("挨着的、叠着的几段并成一段", () => {
    expect(highlightParts("bitcoin", ["bit", "tco", "coin"])).toEqual([
      { text: "bitcoin", hit: true },
    ]);
  });

  it("没有配上的:原样一段;空的词不算;空字符串没有段", () => {
    expect(highlightParts("Lakers vs. Celtics", ["bitcoin", ""])).toEqual([
      { text: "Lakers vs. Celtics", hit: false },
    ]);
    expect(highlightParts("", ["a"])).toEqual([]);
  });

  it("转小写会变长的字符:不标,免得位置对不上", () => {
    const text = "İstanbul election";
    expect(text.toLowerCase().length).not.toBe(text.length);
    expect(highlightParts(text, ["election"])).toEqual([{ text, hit: false }]);
  });

  it("拼回去就是原文", () => {
    const text = "Will Bitcoin reach $100k by December 31?";
    const parts = highlightParts(text, ["bitcoin", "100k", "31"]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual([
      "Bitcoin",
      "100k",
      "31",
    ]);
  });
});
