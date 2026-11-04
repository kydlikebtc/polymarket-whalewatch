import { describe, it, expect, vi, type Mock } from "vitest";
import { openDb } from "./db";
import {
  BOT_WALLET_HANDLE_HTML,
  BOT_WALLET_PROMPT_HTML,
  formatMarketCardTg,
  runBotCycle,
  telegramAcceptsButtonUrl,
  type BotUpdate,
} from "./botCommands";
import type { WalletCard } from "./botWallet";
import type { MarketCard } from "./marketCard";

const card = (over: Partial<MarketCard> = {}): MarketCard => ({
  conditionId: "0xc1",
  identity: { title: "Will X happen?", slug: "x", eventSlug: "x-ev" },
  meta: {
    conditionId: "0xc1",
    volume24hr: 120_000,
    liquidity: 50_000,
    endDate: null,
    closed: false,
    category: null,
    feesEnabled: false,
    feeType: null,
    feeSchedule: null,
    umaDisputed: false,
    gameStartTime: null,
    eventStartTime: null,
    outcomes: ["Yes", "No"],
    clobTokenIds: ["tok-a", "tok-b"],
    outcomePrices: [0.4, 0.6],
  },
  brief: {
    classification: {
      kind: "consensus",
      group: {
        conditionId: "0xc1",
        outcome: "Yes",
        title: "Will X happen?",
        slug: "x",
        eventSlug: "x-ev",
        asset: "tok",
        outcomeIndex: 0,
        wallets: [],
        walletCount: 3,
        totalNetUsd: 45_000,
        avgBuyPrice: 0.379,
        firstTs: 0,
        lastTs: 0,
        formationTs: 0,
      },
    },
    smartFlow: [
      {
        outcome: "Yes",
        totalExposureUsd: 34_855,
        totalNetShares: 70_000,
        wallets: [
          {
            wallet: "0xa",
            exposureUsd: 34_855,
            netShares: 70_000,
            avgBuyPrice: 0.5,
            score: 80,
            winRate: 0.7,
            isMarketMaker: false,
          },
        ],
      },
    ],
    accum: [],
    settled: false,
  },
  freshFlow: [
    {
      wallet: "0xf",
      ageDays: 0.2,
      usd: 9_971,
      price: 0.684,
      outcome: "Yes",
      ts: 1,
    },
  ],
  history: [
    {
      type: "consensus",
      createdAt: 1,
      title: "Will X happen?",
      outcome: "Yes",
      side: "BUY",
      usd: 18_470,
      price: null,
      eventSlug: "x-ev",
      won: 1,
      price1h: 0.725,
      price24h: null,
      resolved: true,
      foldKey: "consensus:0xc1:Yes",
    },
  ],
  window: { trades: 36, truncated: false, hours: 24 },
  // 默认 null = 底座没覆盖到这个市场。TG 版式不渲染 pulse 段,夹具给 null 就
  // 够;需要断言标签的用例自己 over 掉。
  pulse: null,
  ...over,
});

describe("formatMarketCardTg", () => {
  it("分区版式:空行隔段,价格加粗做锚点,三个小节可扫读", () => {
    const html = formatMarketCardTg(card());
    // 头部块:标题 + 现价(价格加粗) + 量。
    expect(html).toContain("🎯 <b>Will X happen?</b>");
    expect(html).toContain("Yes <b>40¢</b> · No <b>60¢</b>");
    expect(html).toContain("24h 量 $120,000");
    // 空行分区(TG 可读性的关键)。
    expect(html).toContain("\n\n");
    // 信号区:共识醒目,金额与均价独立行。
    expect(html).toContain("🔥 <b>共识</b> · 3 钱包买入 <b>Yes</b>");
    expect(html).toContain("净买 $45,000 @37.9¢");
    // 聪明钱动向区:小节标题 + 每行一个事实。
    expect(html).toContain("<b>聪明钱动向</b>");
    expect(html).toContain("🏆 Yes 留仓 <b>$34,855</b>（1 钱包 · 均价 50¢）");
    expect(html).toContain("🆕 新钱包 1 笔 · 最大 $9,971 @68.4¢（账龄 5小时）");
    // 战绩区。
    expect(html).toContain("<b>本工具战绩</b>");
    expect(html).toContain("📐 90d 1 条告警 · 已判定 1/1 中");
    expect(html).toContain("polymarket.com/event/x-ev");
  });

  it("已结算市场:不说「留仓」,改报窗口净股数,且均价不被归零的敞口权重带崩", () => {
    const base = card();
    const html = formatMarketCardTg({
      ...base,
      brief: {
        ...base.brief,
        settled: true,
        // 服务端(lib/marketBrief 结算闸门)已把敞口归零后的真实形状。
        smartFlow: base.brief.smartFlow.map((f) => ({
          ...f,
          totalExposureUsd: 0,
          wallets: f.wallets.map((w) => ({ ...w, exposureUsd: 0 })),
        })),
      },
    });
    expect(html).not.toContain("留仓");
    expect(html).toContain("🏆 Yes 窗口净买 <b>70,000</b> 股");
    // 权重换成净股数后,均价仍是 50¢ —— 用 exposureUsd 加权会打印 0¢。
    expect(html).toContain("均价 50¢");
    expect(html).toContain("已结算");
  });

  it("战绩行折叠共识升级 —— 一次共识不报成三条(与推送/看板同口径)", () => {
    // 实测复现过的错法:同一组 2→3→4 人的三条升级行 + 一条判负的大额,
    // 逐行计数输出「已判定 3/4 中」,而诚实口径是 1/2。
    const esc = (n: number, won: number) => ({
      type: "consensus",
      createdAt: n,
      title: "Will X happen?",
      outcome: "Yes",
      side: "BUY",
      usd: 1000 * n,
      price: null,
      eventSlug: "x-ev",
      won,
      price1h: null,
      price24h: null,
      resolved: true,
      foldKey: "consensus:0xc1:Yes",
    });
    const html = formatMarketCardTg(
      card({
        history: [
          esc(1, 1),
          esc(2, 1),
          esc(3, 1),
          {
            type: "large",
            createdAt: 4,
            title: "Will X happen?",
            outcome: "Yes",
            side: "BUY",
            usd: 12_000,
            price: 0.4,
            eventSlug: "x-ev",
            won: 0,
            price1h: null,
            price24h: null,
            resolved: true,
            foldKey: null, // 单笔成交:独立信号,不折叠
          },
        ],
      }),
    );
    expect(html).toContain("已判定 1/2 中");
    expect(html).not.toContain("已判定 3/4 中");
    // 「N 条告警」仍报原始行数 —— 这个市场上确实推送过 4 次。
    expect(html).toContain("90d 4 条告警");
  });

  it("publicUrl → 链接区带 🔗 完整信号卡（identity 缺失也照带,cid 已知）", () => {
    const html = formatMarketCardTg(card(), {
      publicUrl: "https://whalewatch.wired.fund",
    });
    expect(html).toContain('href="https://whalewatch.wired.fund/market/0xc1"');
    expect(html).toContain("🔗");
    expect(html).toContain("完整信号卡");
    const bare = formatMarketCardTg(card({ identity: null }), {
      publicUrl: "https://whalewatch.wired.fund",
    });
    expect(bare).toContain("/market/0xc1");
  });

  it("空窗口/无共识时诚实降级:⚪️ 状态行,空节整段消失,不编数字", () => {
    const html = formatMarketCardTg(
      card({
        identity: null,
        brief: {
          classification: { kind: "none" },
          smartFlow: [],
          accum: [],
          settled: false,
        },
        freshFlow: [],
        history: [],
        window: { trades: 0, truncated: false, hours: 24 },
      }),
    );
    expect(html).toContain("0xc1"); // 无 identity 退回 cid
    expect(html).toContain("⚪️ 近 24h 无共识/分歧");
    expect(html).not.toContain("🆕");
    expect(html).not.toContain("聪明钱动向"); // 空节不留孤儿标题
    expect(html).toContain("📐 90d 暂无告警");
  });

  it("拆单与新钱包挂在聪明钱动向节下,各占一行", () => {
    const html = formatMarketCardTg(card());
    const section = html.split("<b>聪明钱动向</b>")[1].split("\n\n")[0];
    expect(section).toContain("🏆");
    expect(section).toContain("🆕");
  });
});

const upd = (id: number, text: string, chatId = 42): BotUpdate => ({
  update_id: id,
  message: { chat: { id: chatId, type: "private" }, text },
});

const cycleDeps = (over: Record<string, unknown> = {}) => ({
  getUpdatesFn: vi.fn(async () => [] as BotUpdate[]),
  send: vi.fn(async () => {}),
  buildCard: vi.fn(async () => card()),
  resolve: vi.fn(async () => ({ kind: "cid" as const, conditionId: "0xc1" })),
  ...over,
});

describe("runBotCycle", () => {
  it("/start → 帮助文案;offset 前进并持久化", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(100, "/start")]),
    });
    await runBotCycle(db, deps);
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect((deps.send.mock.calls[0] as unknown[])[1]).toContain("市场信号卡");
    const off = db
      .prepare("SELECT value FROM config WHERE key='bot_updates_offset'")
      .get() as { value: string };
    expect(off.value).toBe("101");
    // 下一轮用新 offset 拉取。
    await runBotCycle(db, deps);
    expect(deps.getUpdatesFn).toHaveBeenLastCalledWith(101);
  });

  it("/card 菜单命令 → 引导提示（下一条消息即查询,无需状态机）", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/card", 55)]),
    });
    await runBotCycle(db, deps);
    expect(deps.buildCard).not.toHaveBeenCalled();
    const msg = (deps.send.mock.calls[0] as unknown[])[1] as string;
    expect(msg).toContain("发给我");
    expect((deps.send.mock.calls[0] as unknown[])[0]).toBe(55);
  });

  it("文本查询 → 解析 → 组卡 → 回复到发问的 chat", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "fed-september", 77)]),
    });
    const r = await runBotCycle(db, deps);
    expect(deps.resolve).toHaveBeenCalledWith("fed-september");
    expect(deps.buildCard).toHaveBeenCalledWith("0xc1");
    expect((deps.send.mock.calls[0] as unknown[])[0]).toBe(77);
    expect((deps.send.mock.calls[0] as unknown[])[1]).toContain("🎯");
    expect(r.cards).toBe(1);
  });

  it("事件多市场 → 候选列表;解析失败 → 提示", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "some-event"), upd(2, "???")]),
      resolve: vi
        .fn()
        .mockResolvedValueOnce({
          kind: "candidates",
          candidates: [
            { conditionId: "0xaa", question: "Q1?" },
            { conditionId: "0xbb", question: "Q2?" },
          ],
        })
        .mockResolvedValueOnce({ kind: "error", message: "未找到该市场" }),
    });
    await runBotCycle(db, deps);
    const msgs = deps.send.mock.calls.map((c) => (c as unknown[])[1] as string);
    expect(msgs[0]).toContain("Q1?");
    expect(msgs[0]).toContain("0xaa");
    expect(msgs[1]).toContain("未找到该市场");
  });

  it("非 message 更新(频道贴文/成员变更)跳过但 offset 照常前进", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [
        { update_id: 5 } as BotUpdate, // my_chat_member 等无 message 的更新
        upd(6, "/help"),
      ]),
    });
    await runBotCycle(db, deps);
    expect(deps.send).toHaveBeenCalledTimes(1);
    const off = db
      .prepare("SELECT value FROM config WHERE key='bot_updates_offset'")
      .get() as { value: string };
    expect(off.value).toBe("7");
  });

  it("单轮组卡上限:超出的查询留给下一轮(offset 停在其之前)", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "a"), upd(2, "b"), upd(3, "c")]),
      maxCards: 2,
    });
    const r = await runBotCycle(db, deps);
    expect(r.cards).toBe(2);
    const off = db
      .prepare("SELECT value FROM config WHERE key='bot_updates_offset'")
      .get() as { value: string };
    expect(off.value).toBe("3"); // update 3 未处理,下一轮从它开始
  });

  it("无更新 → 不写 offset 不发消息", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps();
    await runBotCycle(db, deps);
    expect(deps.send).not.toHaveBeenCalled();
    expect(
      db
        .prepare("SELECT value FROM config WHERE key='bot_updates_offset'")
        .get(),
    ).toBeUndefined();
  });
});

// --- /login 登录码签发(2026-09-15 用户体系批次 1)------------------------
//
// 方向提醒:码由 **bot** 签发(此刻 chat_id 已确定),网页只消费。反过来做会
// 引入会话固定攻击,详见 docs/plans/2026-09-15-user-system-design.md §4.1。
describe("runBotCycle · /login", () => {
  const loginDeps = (over: Record<string, unknown> = {}) =>
    cycleDeps({ publicUrl: "https://whalewatch.example", ...over });

  const sentText = (deps: ReturnType<typeof cycleDeps>, i = 0) =>
    (deps.send.mock.calls[i] as unknown[])[1] as string;

  /** 第三个实参 = inline URL 按钮。登录链接在按钮里，不在正文。 */
  const sentButtons = (deps: ReturnType<typeof cycleDeps>, i = 0) =>
    (deps.send.mock.calls[i] as unknown[])[2] as
      { text: string; url: string }[] | undefined;

  // ⚠️ 这一组锁住的是一个**真机才暴露**的回归:Telegram 会校验 inline 按钮的
  // URL，localhost / 私有网段一律回 400 Wrong HTTP URL，且被归为 permanent
  // error —— 整条消息被丢弃，用户发 /login 什么都收不到。单测的 send 是
  // mock 的，不校验 URL，所以这个洞只有跑起来才看得见。
  describe("按钮 URL 的可用性判断", () => {
    it("公网 https 用按钮", () => {
      expect(
        telegramAcceptsButtonUrl(
          "https://whalewatch.wired.fund/api/auth/login?c=x",
        ),
      ).toBe(true);
    });

    it.each([
      ["localhost", "http://localhost:3456/api/auth/login?c=x"],
      ["127.0.0.1", "http://127.0.0.1:3456/x"],
      ["10.x 私有段", "http://10.0.0.5/x"],
      ["192.168.x 私有段", "http://192.168.1.9/x"],
      ["172.16-31.x 私有段", "http://172.20.0.1/x"],
      ["无点主机名", "http://myhost/x"],
      ["非 http 协议", "ftp://example.com/x"],
      ["不是 URL", "随便写的"],
    ])("%s 不用按钮", (_label, url) => {
      expect(telegramAcceptsButtonUrl(url)).toBe(false);
    });

    it("172.15 / 172.32 不在私有段内，仍可用按钮", () => {
      expect(telegramAcceptsButtonUrl("http://172.15.0.1/x")).toBe(true);
      expect(telegramAcceptsButtonUrl("http://172.32.0.1/x")).toBe(true);
    });
  });

  it("本地开发（localhost）退回正文链接，且不带按钮 —— 否则 bot 整个哑掉", async () => {
    const db = openDb(":memory:");
    const deps = cycleDeps({
      publicUrl: "http://localhost:3456",
      getUpdatesFn: vi.fn(async () => [upd(1, "/login", 777)]),
    });
    await runBotCycle(db, deps);

    const row = db.prepare("SELECT code FROM tg_link_codes").get() as {
      code: string;
    };
    expect(sentButtons(deps)).toBeUndefined();
    expect(sentText(deps)).toContain(
      `http://localhost:3456/api/auth/login?c=${row.code}`,
    );
  });

  it("/login → 签发码并回带码的登录链接", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/login", 777)]),
    });
    await runBotCycle(db, deps);

    const row = db
      .prepare("SELECT code, tg_chat_id FROM tg_link_codes")
      .get() as { code: string; tg_chat_id: string };
    expect(row.tg_chat_id).toBe("777");

    // 链接在 inline 按钮里 —— 长 URL 放正文会折行、难点中，还可能被客户端截断。
    const btns = sentButtons(deps);
    expect(btns).toHaveLength(1);
    expect(btns![0].url).toBe(
      `https://whalewatch.example/api/auth/login?c=${row.code}`,
    );
    // 正文不该再带裸链接（否则等于给了两个入口，其中一个还是难点的那个）。
    expect(sentText(deps)).not.toContain("http");
  });

  it("/start login（网页深链走的就是这条）→ 与 /login 等价", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/start login", 888)]),
    });
    await runBotCycle(db, deps);

    const row = db.prepare("SELECT tg_chat_id FROM tg_link_codes").get() as {
      tg_chat_id: string;
    };
    expect(row.tg_chat_id).toBe("888");
    expect(sentButtons(deps)![0].url).toContain("/api/auth/login?c=");
  });

  it("回复里带有效期与「勿转发」警示", async () => {
    // 码是持有即凭证的,转发出去等于把账号给人。文案是唯一的防线。
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/login")]),
    });
    await runBotCycle(db, deps);
    expect(sentText(deps)).toContain("10 分钟");
    expect(sentText(deps)).toContain("勿转发");
  });

  it("记录 @username,供登录后自查身份用", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [
        {
          update_id: 1,
          message: {
            chat: { id: 42, type: "private" },
            from: { username: "alice" },
            text: "/login",
          },
        } as BotUpdate,
      ]),
    });
    await runBotCycle(db, deps);
    const row = db.prepare("SELECT tg_username FROM tg_link_codes").get() as {
      tg_username: string | null;
    };
    expect(row.tg_username).toBe("alice");
  });

  it("再次 /login 使旧码失效 —— 私聊里不堆一串可用凭证", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi
        .fn()
        .mockResolvedValueOnce([upd(1, "/login", 777)])
        .mockResolvedValueOnce([upd(2, "/login", 777)]),
    });
    await runBotCycle(db, deps);
    await runBotCycle(db, deps);

    const rows = db.prepare("SELECT code FROM tg_link_codes").all();
    expect(rows).toHaveLength(1);
  });

  it("未配 publicUrl → 明说暂不可用,不吐半截链接", async () => {
    // fail-closed:宁可告诉用户「现在不能登录」,也不能发一个点了会 404 的链接。
    const db = openDb(":memory:");
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/login")]),
    });
    await runBotCycle(db, deps);
    expect(sentButtons(deps)).toBeUndefined();
    expect(db.prepare("SELECT code FROM tg_link_codes").all()).toHaveLength(0);
  });

  it("签发抛错也不卡住 offset —— 否则 bot 会永远重放这条消息", async () => {
    const db = openDb(":memory:");
    // 删表制造签发失败。
    db.prepare("DROP TABLE tg_link_codes").run();
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(5, "/login")]),
    });
    await runBotCycle(db, deps);

    const off = db
      .prepare("SELECT value FROM config WHERE key='bot_updates_offset'")
      .get() as { value: string };
    expect(off.value).toBe("6");
  });

  it("裸 /start 仍回帮助文案,不签发码", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/start")]),
    });
    await runBotCycle(db, deps);
    expect(sentText(deps)).toContain("市场信号卡");
    expect(sentButtons(deps)).toBeUndefined();
    expect(db.prepare("SELECT code FROM tg_link_codes").all()).toHaveLength(0);
  });

  it("/help 与 /card 行为不变", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "/help"), upd(2, "/card")]),
    });
    await runBotCycle(db, deps);
    expect(sentText(deps, 0)).toContain("市场信号卡");
    expect(sentText(deps, 1)).toContain("发给我");
    expect(db.prepare("SELECT code FROM tg_link_codes").all()).toHaveLength(0);
  });

  it("非命令文本仍走 conditionId 解析 —— 登录分支没有抢走查询", async () => {
    const db = openDb(":memory:");
    const deps = loginDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, "fed-september")]),
    });
    const r = await runBotCycle(db, deps);
    expect(deps.resolve).toHaveBeenCalledWith("fed-september");
    expect(r.cards).toBe(1);
  });
});

// --- 钱包卡与持仓榜(2026-11-04,第二轮 N4)--------------------------------
describe("runBotCycle · 钱包卡与持仓榜", () => {
  const ADDR = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
  const LOWER = ADDR.toLowerCase();
  const CID = `0x${"c1".padStart(64, "0")}`;

  const walletCardOf = (address: string): WalletCard => ({
    address,
    name: "whale",
    local: { status: "pool", score: 72, winRate: 0.6, isMarketMaker: false },
    stats: null,
    localOnly: null,
    pnl: null,
    pnlGap: "failed",
    holdings: null,
    holdingsFailed: false,
    builtAt: 0,
  });

  const walletDeps = (texts: string[], over: Record<string, unknown> = {}) =>
    cycleDeps({
      getUpdatesFn: vi.fn(async () => texts.map((t, i) => upd(i + 1, t, 77))),
      walletCard: vi.fn(async (address: string) => walletCardOf(address)),
      publicUrl: "https://ww.example",
      ...over,
    }) as ReturnType<typeof cycleDeps> & {
      walletCard: Mock<(address: string, chatId: number) => Promise<WalletCard>>;
    };

  const sent = (deps: ReturnType<typeof cycleDeps>) =>
    deps.send.mock.calls.map((c) => (c as unknown[])[1] as string);

  it("裸地址 → 钱包卡:地址转小写、按发问的 chat 计预算,不走市场解析", async () => {
    const db = openDb(":memory:");
    const deps = walletDeps([`  ${ADDR} `]);
    const r = await runBotCycle(db, deps);
    expect(deps.walletCard).toHaveBeenCalledWith(LOWER, 77);
    expect(deps.resolve).not.toHaveBeenCalled();
    expect(deps.buildCard).not.toHaveBeenCalled();
    expect((deps.send.mock.calls[0] as unknown[])[0]).toBe(77);
    expect(sent(deps)[0]).toContain("👛 <b>钱包 whale</b>");
    expect(sent(deps)[0]).toContain(`<code>${LOWER}</code>`);
    expect(sent(deps)[0]).toContain(`<a href="https://ww.example/wallet/${LOWER}">完整档案</a>`);
    expect(r.cards).toBe(1);
  });

  it("主页链接、/wallet 加地址也认;/wallet 单发是提示,跟的不是地址回提示,@用户名回怎么拿地址", async () => {
    const db = openDb(":memory:");
    const deps = walletDeps(
      [
        `https://polymarket.com/profile/${ADDR}`,
        `/wallet ${ADDR}`,
        `/wallet@WhaleWatchBot ${ADDR}`,
        "/wallet",
        "/wallet nonsense",
        "/wallet https://polymarket.com/@whale",
        "https://polymarket.com/@whale",
      ],
      { maxCards: 10 },
    );
    const r = await runBotCycle(db, deps);
    expect(deps.walletCard.mock.calls).toEqual([
      [LOWER, 77],
      [LOWER, 77],
      [LOWER, 77],
    ]);
    expect(r).toEqual({ processed: 7, cards: 3 });
    const msgs = sent(deps);
    expect(msgs[3]).toBe(BOT_WALLET_PROMPT_HTML);
    expect(msgs[4]).toBe(`❓ 这不是钱包地址。\n\n${BOT_WALLET_PROMPT_HTML}`);
    expect(msgs[5]).toBe(BOT_WALLET_HANDLE_HTML);
    expect(msgs[6]).toBe(BOT_WALLET_HANDLE_HTML);
    expect(deps.resolve).not.toHaveBeenCalled();
  });

  it("64 位的 conditionId 仍走市场解析,不当成钱包", async () => {
    const db = openDb(":memory:");
    const deps = walletDeps([CID]);
    await runBotCycle(db, deps);
    expect(deps.resolve).toHaveBeenCalledWith(CID);
    expect(deps.walletCard).not.toHaveBeenCalled();
  });

  it("钱包卡和市场卡共用每轮的组卡上限,超出的留到下一轮", async () => {
    const db = openDb(":memory:");
    const deps = walletDeps([ADDR, "fed-september", `/wallet ${ADDR}`], { maxCards: 2 });
    const r = await runBotCycle(db, deps);
    expect(r).toEqual({ processed: 2, cards: 2 });
    expect(deps.walletCard).toHaveBeenCalledTimes(1);
    expect(deps.buildCard).toHaveBeenCalledTimes(1);
    const off = db
      .prepare("SELECT value FROM config WHERE key='bot_updates_offset'")
      .get() as { value: string };
    expect(off.value).toBe("3");
  });

  it("组钱包卡抛错:不卡住 offset", async () => {
    const db = openDb(":memory:");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = walletDeps([ADDR, "/help"], {
      walletCard: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const r = await runBotCycle(db, deps);
    expect(r.processed).toBe(2);
    expect(sent(deps)).toHaveLength(1);
    err.mockRestore();
  });

  it("/holdings、/top 回持仓榜:只读本地,不占组卡上限", async () => {
    const db = openDb(":memory:");
    const deps = walletDeps(["/holdings", "/top", "/holdings@WhaleWatchBot"], { maxCards: 0 });
    const r = await runBotCycle(db, deps);
    expect(r).toEqual({ processed: 3, cards: 0 });
    for (const m of sent(deps)) {
      expect(m).toContain("🐋 <b>聪明钱持仓榜</b>");
      expect(m).toContain("还没有持仓快照");
      expect(m).toContain('<a href="https://ww.example/holdings">完整持仓榜</a>');
    }
  });

  it("帮助文案里有钱包卡和持仓榜", async () => {
    const db = openDb(":memory:");
    const deps = walletDeps(["/help"]);
    await runBotCycle(db, deps);
    expect(sent(deps)[0]).toContain("👛 发一个<b>钱包地址</b>");
    expect(sent(deps)[0]).toContain("/holdings");
  });

  it("没注入时用真的共享服务:引擎没心跳就只读本地,一个上游请求都不打", async () => {
    const db = openDb(":memory:");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = cycleDeps({
      getUpdatesFn: vi.fn(async () => [upd(1, ADDR, 77)]),
      nowSec: () => 1_800_000_000,
    });
    const r = await runBotCycle(db, deps);
    expect(r.cards).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    const msg = sent(deps)[0];
    expect(msg).toContain(`<code>${LOWER}</code>`);
    expect(msg).toContain("不在本站的聪明钱池里");
    expect(msg).toContain("⚠️ 采集引擎状态异常：这次只读了本地缓存");
    fetchSpy.mockRestore();
    warn.mockRestore();
  });
});
