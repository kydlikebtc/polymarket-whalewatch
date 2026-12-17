import type { DB } from "./db";
import { issueLoginCode } from "./linkCodes";
import { issueTelegramConnectionCode } from "./telegramConnections";
import type { TgUrlButton } from "./telegram";
import { foldAlertEscalations } from "./outcomeStats";
import { cents, esc, escAttr, usd, urlSeg } from "./tgFormat";
import type { MarketCard } from "./marketCard";
import type { ResolveResult } from "./marketCard";
import { buildBotHoldings, formatBotHoldingsTg } from "./botHoldings";
import {
  formatWalletCardTg,
  isProfileHandle,
  loadWalletCard,
  parseWalletInput,
  telegramSubject,
  type WalletCard,
} from "./botWallet";
import { marketUrl } from "./polymarketLinks";

// Telegram bot 🎯 market-card queries: DM the bot a Polymarket link / market
// slug / conditionId and get the signal card back as a message. The card
// composition is lib/marketCard (shared with /api/market — the two surfaces
// cannot drift); this module owns update polling, command classification and
// the compact TG rendering.
//
// 2026-11-04(第二轮 N4)多两样:发钱包地址(或 polymarket.com/profile/0x… 主页链接)回
// 一张钱包卡(lib/botWallet,复用档案、战绩、盈亏拆解的共享服务和限流桶,和市场卡共用
// 每轮的组卡上限);/holdings 回聪明钱持仓榜前 5(lib/botHoldings,只读本地)。
//
// Single-poller constraint: Telegram allows ONE getUpdates consumer per bot
// token — a second engine polling the same token gets 409s. Same caveat as
// the documented dual-engine deployment: run the bot loop in one process.

export interface BotUpdate {
  update_id: number;
  message?: {
    chat?: { id: number; type?: string };
    // Telegram puts the sender's @username here, NOT on `chat` — needed so a
    // logged-in user can eyeball which account they landed in (design §4.1).
    from?: { id?: number; is_bot?: boolean; username?: string };
    text?: string;
  };
}

export const BOT_HELP_HTML =
  "🎯 <b>市场信号卡</b>\n" +
  "发送任意一种即可查询：\n" +
  "· Polymarket 市场链接（https://polymarket.com/event/…）\n" +
  "· market slug（如 fed-september-2026）\n" +
  "· conditionId（0x…64 位）\n" +
  "返回该市场的共识/分歧状态、聪明钱留存敞口、拆单累计、新钱包异常流与本工具告警战绩。\n\n" +
  "👛 发一个<b>钱包地址</b>（0x 开头 40 位）或它的 Polymarket 主页链接，回一张钱包卡：本站评分档、已结算战绩、盈亏拆解、当前大仓。\n" +
  "🐋 发送 /holdings 看聪明钱持仓榜前 5。\n\n" +
  "🔑 发送 /login 获取网页登录链接。\n" +
  "🔗 发送 /connect 获取绑定码，将 Telegram 绑定到已登录的网站账户。";

// The 🎯 menu command's reply: a prompt, not a state machine — ANY next text
// message is already treated as a query, so the prompt is the whole flow.
export const BOT_CARD_PROMPT_HTML =
  "🎯 把 Polymarket <b>市场链接</b> / <b>market slug</b> / <b>conditionId</b> 发给我，立刻返回该市场的信号卡。";

// /wallet 菜单命令:和 /card 一样只是提示 —— 下一条消息里的地址本来就会被认出来。
export const BOT_WALLET_PROMPT_HTML =
  "👛 把<b>钱包地址</b>（0x 开头 40 位）或它的 Polymarket 主页链接（polymarket.com/profile/0x…）发给我，回一张钱包卡：本站评分档、已结算战绩、盈亏拆解、当前大仓。";

// polymarket.com/@用户名:换成地址要再问一次上游,bot 不替人问,告诉他怎么拿地址。
export const BOT_WALLET_HANDLE_HTML =
  "👛 暂时只认 0x 开头的钱包地址：在对方 Polymarket 主页复制地址发给我，或者发 polymarket.com/profile/0x… 这种链接。";

// --- 登录码签发(2026-09-15 用户体系批次 1)--------------------------------
//
// **方向是安全设计的核心**:码由 bot 签发(此刻 chat_id 已经确定),网页只负责
// 消费。反过来做 —— 网页签发码、用户拿去 Telegram —— 会引入会话固定攻击:
// 攻击者签发码、把深链伪装成「点此领取信号」发给受害者,受害者一点击就把自己
// 的 chat_id 绑到攻击者的码上,攻击者随即换出受害者的 session。
// 详见 docs/plans/2026-09-15-user-system-design.md §4.1 与 lib/linkCodes.ts。
//
// 签发挂在这里而不是新起一个消费者,是硬约束:Telegram 对一个 bot token 只允许
// 一个 getUpdates 消费者(见文件头 Single-poller constraint)。

const LOGIN_UNAVAILABLE_HTML =
  "🔑 登录暂不可用：站点地址未配置。请联系管理员设置 PUBLIC_URL 后重试。";

const LOGIN_FAILED_HTML = "🔑 登录码签发失败，请稍后再发一次 /login。";

/**
 * @param fallbackUrl 非 null = **没有**按钮，URL 必须写进正文；
 *                    null = 有按钮，正文不带 URL。
 */
function loginReplyHtml(fallbackUrl: string | null): string {
  // 有按钮时 URL 不进正文（长链接会折行、难点中、可能被客户端截断）；
  // 没按钮时必须进正文，否则这条消息就没有任何可点的东西了。
  const action = fallbackUrl
    ? `点此登录：${esc(fallbackUrl)}`
    : "点下方按钮完成登录。";
  return (
    "🔑 <b>登录 WhaleWatch</b>\n" +
    `${action}\n\n` +
    "有效期 <b>10 分钟</b>，用过即失效。\n" +
    "⚠️ <b>请勿转发此消息</b> —— 拿到这个链接的人可以登入你的账号。"
  );
}

/**
 * Telegram 会**校验 inline 按钮的 URL**，localhost / 私有网段 / 无点主机名
 * 一律回 400 `Wrong HTTP URL`，而且那是 permanent error —— 整条消息被丢弃，
 * 用户什么都收不到（不是"只少个按钮"）。正文里的链接则不受此校验。
 *
 * 所以本地开发（PUBLIC_URL=http://localhost:3456）必须退回正文链接，
 * 否则 bot 在开发环境下完全哑掉。这条判断就是那道分界。
 */
export function telegramAcceptsButtonUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return false;
  if (h === "127.0.0.1" || h === "::1" || h === "[::1]") return false;
  if (
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  ) {
    return false;
  }
  // 无点主机名（如 "myhost"）Telegram 同样不接受。
  return h.includes(".");
}

/**
 * 签发登录码并组出回复。
 *
 * 两种失败都**不抛**:未配 publicUrl → 明说不可用(fail-closed,绝不吐一个点了
 * 会 404 的半截链接);签发异常 → 记日志 + 通用失败文案。让异常冒到 runBotCycle
 * 的 catch 也能工作(offset 照样前进),但用户就收不到任何回复了 —— 宁可多花
 * 一层 try 换一句人话。
 */
interface BotReply {
  html: string;
  buttons?: TgUrlButton[];
}

function buildLoginReply(
  db: DB,
  chatId: number,
  username: string | undefined,
  publicUrl: string | undefined,
  nowSec: number,
): BotReply {
  const base = (publicUrl ?? "").trim().replace(/\/+$/, "");
  if (!base) return { html: LOGIN_UNAVAILABLE_HTML };
  try {
    const code = issueLoginCode(
      db,
      { chatId: String(chatId), username },
      nowSec,
    );
    const url = `${base}/api/auth/login?c=${code}`;
    return telegramAcceptsButtonUrl(url)
      ? { html: loginReplyHtml(null), buttons: [{ text: "🔑 点此登录", url }] }
      : { html: loginReplyHtml(url) };
  } catch (e) {
    console.error("[bot] issueLoginCode failed:", e);
    return { html: LOGIN_FAILED_HTML };
  }
}

/** Connection proofs are private and never authorize a login or contain a login URL. */
function buildConnectionReply(
  db: DB,
  message: NonNullable<BotUpdate["message"]>,
  nowSec: number,
): BotReply {
  try {
    const result = issueTelegramConnectionCode(db, {
      chatId: String(message.chat?.id ?? ""),
      senderId: String(message.from?.id ?? ""),
      chatType: message.chat?.type ?? "",
      senderIsBot: message.from?.is_bot,
      username: message.from?.username,
    }, nowSec);
    if (!result.ok) {
      if (result.reason === "rate_limited") {
        return { html: `🔗 请在 ${result.retryAfterSec} 秒后重新发送 /connect。` };
      }
      return { html: "🔗 请由本人在与此 Bot 的私聊中发送 /connect，群聊不能签发绑定码。" };
    }
    return { html:
      "🔗 <b>绑定 Telegram 到 WhaleWatch 账户</b>\n\n" +
      "在已登录的网站打开「账户连接」，粘贴以下代码：\n" +
      `<code>${esc(result.code)}</code>\n\n` +
      "有效期 <b>10 分钟</b>，仅能使用一次；只能绑定，不能用于登录。\n" +
      "请核对网站当前登录账户。<b>请勿转发绑定码</b>。",
    };
  } catch {
    // Even transport/SQLite errors must never include the generated proof in logs.
    console.error("[bot] Telegram connection code issuance failed");
    return { html: "🔗 绑定码暂时无法签发，请稍后重试 /connect。" };
  }
}

// ---------------------------------------------------------------------------
// Sectioned TG rendering of a MarketCard. Layout principles (born from a live
// readability complaint — everything used to pile into one undifferentiated
// stack of lines):
//  1. BLANK LINES between sections — Telegram's only real grouping primitive.
//  2. Bold section headers (聪明钱动向 / 本工具战绩) so the eye can jump.
//  3. Prices/amounts in bold as scan anchors; names stay plain.
//  4. One fact per line — no more gluing amount+count+price into one string.
//  5. Honest degradation: an empty section disappears whole (no orphan
//     headers), missing data says so — never invented numbers.
// ---------------------------------------------------------------------------

export function formatMarketCardTg(
  card: MarketCard,
  opts: { publicUrl?: string } = {},
): string {
  const blocks: string[] = [];

  // -- Header: title / bold prices / volume ------------------------------
  const head: string[] = [
    `🎯 <b>${esc(card.identity?.title ?? card.conditionId)}</b>`,
  ];
  if (card.meta && card.meta.outcomes.length > 0) {
    const prices = card.meta.outcomes
      .slice(0, 4)
      .map((o, i) => {
        const p = card.meta?.outcomePrices[i];
        return p != null ? `${esc(o)} <b>${cents(p)}</b>` : null;
      })
      .filter(Boolean)
      .join(" · ");
    head.push(`${prices}${card.meta.closed ? " · 已结算" : ""}`);
    if (card.meta.volume24hr != null) {
      head.push(`24h 量 ${usd(card.meta.volume24hr)}`);
    }
  }
  blocks.push(head.join("\n"));

  // -- Signal state -------------------------------------------------------
  const cls = card.brief.classification;
  if (cls.kind === "consensus") {
    blocks.push(
      `🔥 <b>共识</b> · ${cls.group.walletCount} 钱包买入 <b>${esc(cls.group.outcome)}</b>\n` +
        `净买 ${usd(cls.group.totalNetUsd)} @${cents(cls.group.avgBuyPrice)}`,
    );
  } else if (cls.kind === "disagreement") {
    const sides = cls.market.sides
      .map((s) => `${esc(s.outcome)} ${s.walletCount} 钱包 ${usd(s.netUsd)}`)
      .join(" vs ");
    blocks.push(`⚖️ <b>分歧</b>\n${sides}`);
  } else {
    blocks.push(`⚪️ 近 ${card.window.hours}h 无共识/分歧`);
  }

  // -- Smart-money activity (one fact per line; whole block omitted when
  //    the window carried nothing) ---------------------------------------
  const activity: string[] = [];
  for (const f of card.brief.smartFlow.slice(0, 2)) {
    // Outcome-level entry price = SHARE-weighted mean of wallet averages.
    // Weighting by exposureUsd (= shares × price) would be price-SQUARED
    // weighted, and on a settled market — where every exposure is zeroed —
    // it would collapse the whole line to a fabricated "均价 0¢".
    const shownShares = f.wallets.reduce((s, w) => s + w.netShares, 0);
    const wavg =
      shownShares > 0
        ? f.wallets.reduce((s, w) => s + w.avgBuyPrice * w.netShares, 0) /
          shownShares
        : 0;
    activity.push(
      card.brief.settled
        ? // 已结算:赎回不走成交流水,「留仓」无从谈起 —— 只报窗口台账。
          // 合计用 totalNetShares(未截断),与 totalExposureUsd 同一口径。
          `🏆 ${esc(f.outcome)} 窗口净买 <b>${Math.round(f.totalNetShares).toLocaleString("en-US")}</b> 股（${f.wallets.length} 钱包 · 均价 ${cents(wavg)} · 已结算,不计敞口）`
        : `🏆 ${esc(f.outcome)} 留仓 <b>${usd(f.totalExposureUsd)}</b>（${f.wallets.length} 钱包 · 均价 ${cents(wavg)}）`,
    );
  }
  if (card.brief.accum.length > 0) {
    const top = card.brief.accum[0];
    activity.push(
      `🧩 拆单 ${card.brief.accum.length} 人 · 最大 ${usd(top.exposureUsd)} @${cents(top.avgBuyPrice)}`,
    );
  }
  if (card.freshFlow.length > 0) {
    const top = card.freshFlow[0];
    const age =
      top.ageDays < 1
        ? `${Math.round(top.ageDays * 24)}小时`
        : `${Math.round(top.ageDays)}天`;
    activity.push(
      `🆕 新钱包 ${card.freshFlow.length} 笔 · 最大 ${usd(top.usd)} @${cents(top.price)}（账龄 ${age}）`,
    );
  }
  if (activity.length > 0) {
    blocks.push(`<b>聪明钱动向</b>\n${activity.join("\n")}`);
  }

  // -- The tool's own record ---------------------------------------------
  let record: string;
  if (card.history.length === 0) {
    record = "📐 90d 暂无告警";
  } else {
    // 折叠共识升级行:一个组从 2 人涨到 4 人会写三条 alerts 行,逐行计数会
    // 把一次共识报成三条战绩(实测曾输出「已判定 3/4 中」而诚实口径是 1/2)。
    // 与推送脚注、看板验证条同一条规则 —— 同一件事不能在三处报出三个数。
    // 注意只折叠分母/分子:「N 条告警」仍报原始行数,那是这个市场上真实发生
    // 过的推送次数。
    const judged = foldAlertEscalations(
      card.history.filter((h) => h.won != null),
    );
    const wins = judged.filter((h) => h.won === 1).length;
    record =
      `📐 90d ${card.history.length} 条告警` +
      (judged.length > 0
        ? ` · 已判定 ${wins}/${judged.length} 中`
        : " · 尚未判定");
  }
  blocks.push(`<b>本工具战绩</b>\n${record}`);

  // -- Links + honesty footer --------------------------------------------
  const links: string[] = [];
  if (opts.publicUrl) {
    links.push(
      `<a href="${opts.publicUrl}/market/${urlSeg(card.conditionId)}">完整信号卡</a>`,
    );
  }
  if (card.identity) {
    links.push(
      `<a href="${escAttr(marketUrl(card.identity.eventSlug))}">Polymarket</a>`,
    );
  }
  const tail: string[] = [];
  if (links.length > 0) tail.push(`🔗 ${links.join(" · ")}`);
  if (card.window.truncated) tail.push("⚠️ 窗口触顶截断,以上指标为下界");
  if (tail.length > 0) blocks.push(tail.join("\n"));

  return blocks.join("\n\n");
}

// ---------------------------------------------------------------------------
// One poll-and-reply cycle. Injected deps everywhere (poller / sender / card
// builder / resolver) — the engine wires the real ones.
// ---------------------------------------------------------------------------

const OFFSET_KEY = "bot_updates_offset";
const DEFAULT_MAX_CARDS = 3;

export interface BotCycleDeps {
  getUpdatesFn: (offset: number) => Promise<BotUpdate[]>;
  send: (
    chatId: number,
    html: string,
    buttons?: TgUrlButton[],
  ) => Promise<void>;
  buildCard: (conditionId: string) => Promise<MarketCard>;
  resolve: (input: string) => Promise<ResolveResult>;
  // Per-cycle ceiling on card builds (each costs a market-window fetch).
  // Excess queries are NOT dropped: the offset stops before them, so the next
  // cycle picks them up.
  maxCards?: number;
  // Deployed dashboard base URL → the reply's 完整信号卡 deep link, and the
  // base of the /login?c=<code> link handed out by /login.
  publicUrl?: string;
  // 钱包卡(地址已小写;chatId 定限流主体)。省略 = 用真的共享服务(lib/botWallet)。
  // 和 buildCard 一样算进 maxCards:都要花上游预算。
  walletCard?: (address: string, chatId: number) => Promise<WalletCard>;
  // Injection point for tests; defaults to wall clock.
  nowSec?: () => number;
}

export async function runBotCycle(
  db: DB,
  deps: BotCycleDeps,
): Promise<{ processed: number; cards: number }> {
  const { getUpdatesFn, send, buildCard, resolve } = deps;
  const maxCards = deps.maxCards ?? DEFAULT_MAX_CARDS;
  const now = deps.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const walletCard =
    deps.walletCard ??
    ((address: string, chatId: number) =>
      loadWalletCard(db, address, {
        subject: telegramSubject(db, chatId, now()),
        nowSec: now(),
      }));
  const stored = db
    .prepare("SELECT value FROM config WHERE key = ?")
    .get(OFFSET_KEY) as { value: string | null } | undefined;
  const offset = stored?.value ? Number(stored.value) : 0;
  const updates = await getUpdatesFn(offset);
  if (updates.length === 0) return { processed: 0, cards: 0 };

  let nextOffset: number | null = null;
  let processed = 0;
  let cards = 0;
  for (const u of updates) {
    const text = u.message?.text?.trim();
    const chatId = u.message?.chat?.id;
    // Non-message updates (channel posts, membership changes) and empty
    // texts are consumed silently — the offset must advance past them or the
    // loop replays them forever.
    if (!text || typeof chatId !== "number") {
      nextOffset = u.update_id + 1;
      processed++;
      continue;
    }
    const isCommand =
      /^\/(start|login|help|card|connect|linkaccount|wallet|holdings|top)\b/.test(text);
    const isConnect = /^\/(connect|linkaccount)(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(text)
      || /^\/start(?:@[A-Za-z0-9_]+)?\s+connect$/.test(text);
    // `/login` and `/start login` are the same action — the latter is what
    // Telegram emits when someone taps the web page's t.me deep link.
    const isLogin = /^\/login\b/.test(text) || /^\/start\s+login\b/.test(text);
    // 钱包卡:发地址或主页链接,或者 /wallet 后面跟着地址。
    const walletCmd = /^\/wallet(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(text);
    const walletAddr = walletCmd
      ? parseWalletInput(walletCmd[1] ?? "")
      : isCommand
        ? null
        : parseWalletInput(text);
    // A query costs upstream budget: a market lookup, or a wallet card.
    const isQuery = walletAddr != null || !isCommand;
    if (isQuery && cards >= maxCards) {
      // Budget spent: leave THIS update (and everything after) for the next
      // cycle by pointing the offset at it.
      nextOffset = u.update_id;
      break;
    }
    // Replies are best-effort (unlike alert pushes there is no claim to roll
    // back): a send failure logs, the offset still advances — the user can
    // simply re-ask.
    try {
      if (walletAddr) {
        cards++;
        await send(
          chatId,
          formatWalletCardTg(await walletCard(walletAddr, chatId), {
            publicUrl: deps.publicUrl,
          }),
        );
      } else if (isCommand) {
        let reply: BotReply;
        if (isConnect) {
          reply = buildConnectionReply(db, u.message!, now());
        } else if (isLogin) {
          reply = buildLoginReply(
            db,
            chatId,
            u.message?.from?.username,
            deps.publicUrl,
            now(),
          );
        } else if (/^\/card\b/.test(text)) {
          reply = { html: BOT_CARD_PROMPT_HTML };
        } else if (walletCmd) {
          const arg = (walletCmd[1] ?? "").trim();
          reply = {
            html: !arg
              ? BOT_WALLET_PROMPT_HTML
              : isProfileHandle(arg)
                ? BOT_WALLET_HANDLE_HTML
                : `❓ 这不是钱包地址。\n\n${BOT_WALLET_PROMPT_HTML}`,
          };
        } else if (/^\/(holdings|top)\b/.test(text)) {
          reply = {
            html: formatBotHoldingsTg(buildBotHoldings(db, now()), {
              publicUrl: deps.publicUrl,
              nowSec: now(),
            }),
          };
        } else {
          reply = { html: BOT_HELP_HTML };
        }
        await send(chatId, reply.html, reply.buttons);
      } else if (isProfileHandle(text)) {
        await send(chatId, BOT_WALLET_HANDLE_HTML);
      } else {
        const r = await resolve(text);
        if (r.kind === "cid") {
          cards++;
          await send(
            chatId,
            formatMarketCardTg(await buildCard(r.conditionId), {
              publicUrl: deps.publicUrl,
            }),
          );
        } else if (r.kind === "candidates") {
          const list = r.candidates
            .slice(0, 10)
            .map(
              (c) =>
                `· ${esc(c.question)}\n  <code>${esc(c.conditionId)}</code>`,
            )
            .join("\n");
          await send(
            chatId,
            `该事件包含 ${r.candidates.length} 个市场,点按复制 conditionId 后发我:\n${list}`,
          );
        } else {
          await send(chatId, `❓ ${esc(r.message)}\n\n${BOT_HELP_HTML}`);
        }
      }
    } catch (e) {
      if (isConnect) console.error("[bot] Telegram connection reply failed");
      else console.error("[bot] reply failed:", e);
    }
    nextOffset = u.update_id + 1;
    processed++;
  }
  if (nextOffset != null) {
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)").run(
      OFFSET_KEY,
      String(nextOffset),
    );
  }
  return { processed, cards };
}
