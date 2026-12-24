export interface TgCreds {
  botToken: string;
  chatId: string;
}

interface TgResponse {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

// A PERMANENT (non-retryable) send failure: HTTP 4xx other than 429 — bad
// entities, bot kicked from the chat, chat not found. Retrying the identical
// request can never succeed, so the alert engines must KEEP their claim
// (record the alert without a push) instead of rolling back — otherwise one
// poison message pins the head of the oldest-first queue every cycle.
export class TelegramPermanentError extends Error {
  readonly permanent = true;
  /** Telegram's own `description` for the refused request, when it gave one. */
  readonly description?: string;
  constructor(message: string, description?: string) {
    super(message);
    this.name = "TelegramPermanentError";
    this.description = description;
  }
}

// Duck-typed on the `permanent` marker (not instanceof) so bundler module
// duplication can never break the engines' transient/permanent classification.
export const isPermanentSendError = (e: unknown): boolean =>
  typeof e === "object" &&
  e !== null &&
  (e as { permanent?: unknown }).permanent === true;

// The serial engine loop awaits every send: one hung connection must not
// freeze /trades polling for undici's default ~300s.
const TIMEOUT_MS = 10_000;
// 5xx / network-level failures: bounded short backoff, then throw (transient —
// the engines roll the claim back and the at-least-once path re-sends next cycle).
const TRANSIENT_BACKOFF_MS = [1_000, 2_000, 4_000];
// 429: honor retry_after up to this cap. A larger ask is NOT slept on — throw
// immediately (transient) rather than blocking the serial loop for minutes.
const RETRY_AFTER_CAP_SEC = 60;
const MAX_RATE_RETRIES = 5;

// HTML → plain text for the parse-mode-less downgrade resend: tags stripped,
// entities unescaped (&amp; last so unescaping can't mint new entities).
export const stripHtml = (s: string): string =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

/** Telegram inline keyboard 的 URL 按钮（一行一个）。 */
export interface TgUrlButton {
  text: string;
  url: string;
}

export interface TgSendOpts {
  // Injectable for tests only — production callers never pass this.
  sleep?: (ms: number) => Promise<void>;
  /**
   * 附在消息下方的 URL 按钮。用于「点一下就开浏览器」这类动作 ——
   * 比让用户去点一串长 URL 文本可靠得多（长链接在 TG 里会折行、易误触）。
   *
   * 注意：**纯文本降级路径也会带上它**。按钮不属于 parse_mode 的范畴，
   * HTML 解析失败时按钮依然有效，丢掉它会让降级后的消息失去唯一的动作入口。
   */
  buttons?: TgUrlButton[];
  /** 消息上面放这个网址的大预览图。不给就照旧关掉链接预览。 */
  preview?: string;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((r) => setTimeout(r, ms));

/**
 * Send one Telegram message with bounded failure handling:
 *  - 10s request timeout (AbortSignal.timeout);
 *  - 5xx / network errors: 3 retries at 1s/2s/4s, then throw (transient);
 *  - 429: wait retry_after (capped at 60s, max 5 waits); a retry_after above
 *    the cap throws immediately (transient) instead of freezing the loop;
 *  - other 4xx: PERMANENT — retried ONCE with parse_mode dropped (plain text,
 *    HTML stripped) so a formatting bug degrades the message instead of
 *    killing the push; if that also fails, a TelegramPermanentError
 *    (`permanent: true`) is thrown for the engines to keep their claim on.
 */
export async function sendMessage(
  creds: TgCreds,
  html: string,
  opts: TgSendOpts = {},
): Promise<void> {
  try {
    return await postWithRetry(creds, html, true, opts);
  } catch (e) {
    if (!isPermanentSendError(e)) throw e;
    console.warn(
      `[telegram] permanent failure with parse_mode=HTML — downgrading to plain text once: ${e instanceof Error ? e.message : String(e)}`,
    );
    try {
      return await postWithRetry(creds, stripHtml(html), false, opts);
    } catch (e2) {
      // Spec'd as permanent regardless of the downgrade's own failure mode:
      // the original request already failed permanently, and this message must
      // not re-enter the oldest-first queue forever.
      throw new TelegramPermanentError(
        `telegram send failed even after plain-text downgrade: ${e2 instanceof Error ? e2.message : String(e2)}`,
      );
    }
  }
}

// One logical send in a fixed parse mode, with the transient retry loop.
async function postWithRetry(
  creds: TgCreds,
  text: string,
  htmlMode: boolean,
  opts: TgSendOpts,
): Promise<void> {
  await callWithRetry(
    creds,
    "sendMessage",
    {
      chat_id: creds.chatId,
      text,
      ...(htmlMode ? { parse_mode: "HTML" } : {}),
      ...(opts.preview
        ? {
            link_preview_options: {
              url: opts.preview,
              prefer_large_media: true,
              show_above_text: true,
            },
          }
        : { disable_web_page_preview: true }),
      ...replyMarkup(opts),
    },
    opts,
  );
}

const replyMarkup = (opts: TgSendOpts) =>
  opts.buttons && opts.buttons.length > 0
    ? {
        reply_markup: {
          inline_keyboard: opts.buttons.map((b) => [b]),
        },
      }
    : {};

// One Bot API call with the shared failure handling (see sendMessage): 10s
// timeout, 5xx / network retries, capped 429 waits, other 4xx permanent.
// Returns the response's `result`.
async function callWithRetry(
  creds: TgCreds,
  method: string,
  payload: Record<string, unknown>,
  opts: TgSendOpts,
): Promise<unknown> {
  const sleep = opts.sleep ?? defaultSleep;
  let transientAttempt = 0; // consumed by 5xx AND network-level failures
  let rateAttempt = 0; // consumed by capped 429 waits

  for (;;) {
    let res: Response;
    try {
      res = await fetch(
        `https://api.telegram.org/bot${creds.botToken}/${method}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    } catch (e) {
      // Network-level failure or the 10s timeout — transient.
      const msg = e instanceof Error ? e.message : String(e);
      if (transientAttempt >= TRANSIENT_BACKOFF_MS.length) {
        throw new Error(
          `telegram ${method} network failure after ${transientAttempt + 1} attempt(s): ${msg}`,
        );
      }
      const delay = TRANSIENT_BACKOFF_MS[transientAttempt++];
      console.warn(
        `[telegram] network error (${msg}) — retry ${transientAttempt}/${TRANSIENT_BACKOFF_MS.length} in ${delay}ms`,
      );
      await sleep(delay);
      continue;
    }

    const data: TgResponse = await res.json().catch(() => ({ ok: false }));
    if (data.ok) return data.result;

    const retryAfter = data.parameters?.retry_after;
    if (res.status === 429 || retryAfter !== undefined) {
      if (retryAfter !== undefined && retryAfter > RETRY_AFTER_CAP_SEC) {
        console.warn(
          `[telegram] rate limited with retry_after=${retryAfter}s (> ${RETRY_AFTER_CAP_SEC}s cap) — throwing for next-cycle re-send instead of blocking the loop`,
        );
        throw new Error(
          `telegram ${method} rate limited: retry_after=${retryAfter}s exceeds the ${RETRY_AFTER_CAP_SEC}s cap`,
        );
      }
      if (rateAttempt >= MAX_RATE_RETRIES) {
        throw new Error(
          `telegram ${method} still rate limited after ${rateAttempt} wait(s): ${JSON.stringify(data)}`,
        );
      }
      const waitSec = Math.min(retryAfter ?? 1, RETRY_AFTER_CAP_SEC);
      rateAttempt++;
      console.warn(
        `[telegram] 429 rate limited — waiting ${waitSec}s (retry ${rateAttempt}/${MAX_RATE_RETRIES})`,
      );
      await sleep(waitSec * 1000);
      continue;
    }

    if (res.status >= 500) {
      if (transientAttempt >= TRANSIENT_BACKOFF_MS.length) {
        throw new Error(
          `telegram ${method} failed (status ${res.status}) after ${transientAttempt + 1} attempt(s): ${JSON.stringify(data)}`,
        );
      }
      const delay = TRANSIENT_BACKOFF_MS[transientAttempt++];
      console.warn(
        `[telegram] server error ${res.status} — retry ${transientAttempt}/${TRANSIENT_BACKOFF_MS.length} in ${delay}ms`,
      );
      await sleep(delay);
      continue;
    }

    if (res.status >= 400 && res.status < 500) {
      // Non-429 4xx: bad entities / bot kicked / chat not found — permanent.
      throw new TelegramPermanentError(
        `telegram ${method} failed permanently (status ${res.status}): ${JSON.stringify(data)}`,
        typeof data.description === "string" ? data.description : undefined,
      );
    }

    // ok:false with a non-error HTTP status (or an unparsable body) — treat as
    // transient-shaped and let the at-least-once path retry next cycle.
    throw new Error(
      `telegram ${method} failed (status ${res.status}): ${JSON.stringify(data)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 合单推送（拆单聚合 S11）：一条消息先发出去，拿回编号，之后原地编辑。重试、限流等待、纯文本
// 降级和永久错误的分类都和 sendMessage 一样；sendMessage 本身不变。

export interface TgOrderSendOpts extends TgSendOpts {
  /**
   * 回复哪一条（同一个对话里的消息编号）。原消息没了也照发（allow_sending_without_reply），
   * 发成一条独立消息。
   */
  replyTo?: number;
}

const noPreview = { link_preview_options: { is_disabled: true } };

/**
 * 发一条消息并返回它的编号。失败的处理同 sendMessage：瞬时错误抛普通错误，永久错误先去掉
 * parse_mode 按纯文本重发一次，再失败抛 TelegramPermanentError。接口回了成功、却没有编号时返回
 * null（消息已经发出去了，只是以后编辑不了）。
 */
export async function sendMessageWithId(
  creds: TgCreds,
  html: string,
  opts: TgOrderSendOpts = {},
): Promise<number | null> {
  const payload = (text: string, htmlMode: boolean) => ({
    chat_id: creds.chatId,
    text,
    ...(htmlMode ? { parse_mode: "HTML" } : {}),
    ...noPreview,
    ...(opts.replyTo != null
      ? {
          reply_parameters: {
            message_id: opts.replyTo,
            allow_sending_without_reply: true,
          },
        }
      : {}),
    ...replyMarkup(opts),
  });
  let result: unknown;
  try {
    result = await callWithRetry(
      creds,
      "sendMessage",
      payload(html, true),
      opts,
    );
  } catch (e) {
    if (!isPermanentSendError(e)) throw e;
    console.warn(
      `[telegram] permanent failure with parse_mode=HTML — downgrading to plain text once: ${e instanceof Error ? e.message : String(e)}`,
    );
    try {
      result = await callWithRetry(
        creds,
        "sendMessage",
        payload(stripHtml(html), false),
        opts,
      );
    } catch (e2) {
      throw new TelegramPermanentError(
        `telegram send failed even after plain-text downgrade: ${e2 instanceof Error ? e2.message : String(e2)}`,
      );
    }
  }
  const id = (result as { message_id?: unknown } | null | undefined)
    ?.message_id;
  return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
}

/** 编辑的结果：改好了、内容本来就一样、消息不在了（或者不能再编辑）。 */
export type TgEditOutcome = "ok" | "unchanged" | "gone";

// 接口的 400 里，哪些说的是「内容没变」，哪些说的是「这条消息编辑不了了」。
const NOT_MODIFIED = /message is not modified/i;
const GONE =
  /message to edit not found|message can't be edited|message not found|MESSAGE_ID_INVALID/i;

function editOutcomeOf(e: unknown): TgEditOutcome | null {
  if (!isPermanentSendError(e)) return null;
  const d = (e as TelegramPermanentError).description ?? "";
  if (NOT_MODIFIED.test(d)) return "unchanged";
  if (GONE.test(d)) return "gone";
  return null;
}

/**
 * 原地编辑一条消息的正文。接口说内容没变算 unchanged，说消息不存在或不能编辑算 gone，两种都不
 * 抛。其余失败同 sendMessage：瞬时错误抛普通错误；别的永久错误先按纯文本重试一次，再失败抛
 * TelegramPermanentError。
 */
export async function editMessageText(
  creds: TgCreds,
  messageId: number,
  html: string,
  opts: TgSendOpts = {},
): Promise<TgEditOutcome> {
  const payload = (text: string, htmlMode: boolean) => ({
    chat_id: creds.chatId,
    message_id: messageId,
    text,
    ...(htmlMode ? { parse_mode: "HTML" } : {}),
    ...noPreview,
    ...replyMarkup(opts),
  });
  try {
    await callWithRetry(creds, "editMessageText", payload(html, true), opts);
    return "ok";
  } catch (e) {
    const outcome = editOutcomeOf(e);
    if (outcome) return outcome;
    if (!isPermanentSendError(e)) throw e;
    console.warn(
      `[telegram] permanent edit failure with parse_mode=HTML — downgrading to plain text once: ${e instanceof Error ? e.message : String(e)}`,
    );
    try {
      await callWithRetry(
        creds,
        "editMessageText",
        payload(stripHtml(html), false),
        opts,
      );
      return "ok";
    } catch (e2) {
      const again = editOutcomeOf(e2);
      if (again) return again;
      if (!isPermanentSendError(e2)) throw e2;
      throw new TelegramPermanentError(
        `telegram edit failed even after plain-text downgrade: ${e2 instanceof Error ? e2.message : String(e2)}`,
      );
    }
  }
}
