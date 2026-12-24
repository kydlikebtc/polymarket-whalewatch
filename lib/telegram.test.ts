import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  editMessageText,
  isPermanentSendError,
  sendMessage,
  sendMessageWithId,
  stripHtml,
  TelegramPermanentError,
} from "./telegram";

beforeEach(() => vi.restoreAllMocks());

const okRes = { ok: true, status: 200, json: async () => ({ ok: true }) };
const errRes = (status: number, body: object = {}) => ({
  ok: false,
  status,
  json: async () => ({ ok: false, ...body }),
});
// Instant sleep that records the requested waits.
const sleepSpy = () => vi.fn(async (_ms: number) => {});

describe("sendMessage", () => {
  it("POSTs to the bot sendMessage endpoint with HTML parse_mode and a timeout signal", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okRes);
    vi.stubGlobal("fetch", fetchMock);
    await sendMessage({ botToken: "T", chatId: "@c" }, "hello");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/botT/sendMessage");
    expect(JSON.parse(init.body).parse_mode).toBe("HTML");
    expect(JSON.parse(init.body).chat_id).toBe("@c");
    // One hung connection must not freeze the serial engine loop for minutes.
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps link previews off, except for the one page a message asks for", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okRes);
    vi.stubGlobal("fetch", fetchMock);
    const creds = { botToken: "T", chatId: "@c" };
    await sendMessage(creds, "hello");
    await sendMessage(creds, "hello", { preview: "https://x.test/story/1" });
    const [plain, shown] = fetchMock.mock.calls.map((c) =>
      JSON.parse(c[1].body),
    );
    expect(plain.disable_web_page_preview).toBe(true);
    expect(plain.link_preview_options).toBeUndefined();
    expect(shown.disable_web_page_preview).toBeUndefined();
    expect(shown.link_preview_options.url).toBe("https://x.test/story/1");
  });

  it("retries after retry_after then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errRes(429, { parameters: { retry_after: 0 } }))
      .mockResolvedValueOnce(okRes);
    vi.stubGlobal("fetch", fetchMock);
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws after exhausting 429 retries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(errRes(429, { parameters: { retry_after: 0 } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      sendMessage({ botToken: "T", chatId: "@c" }, "hi"),
    ).rejects.toThrow(/rate limited/);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("caps the 429 wait: a retry_after above 60s throws immediately (transient) without sleeping", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValue(errRes(429, { parameters: { retry_after: 300 } }));
    vi.stubGlobal("fetch", fetchMock);
    const sleep = sleepSpy();
    let caught: unknown;
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi", {
      sleep,
    }).catch((e) => (caught = e));
    expect(String(caught)).toContain("retry_after=300");
    expect(isPermanentSendError(caught)).toBe(false); // at-least-once re-sends next cycle
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("retry_after=300s"),
    );
    warnSpy.mockRestore();
  });

  it("retries 5xx with 1s/2s/4s backoff then succeeds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errRes(502))
      .mockResolvedValueOnce(errRes(503))
      .mockResolvedValueOnce(okRes);
    vi.stubGlobal("fetch", fetchMock);
    const sleep = sleepSpy();
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi", { sleep });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
  });

  it("throws a TRANSIENT error after exhausting 5xx retries (4 attempts total)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(errRes(500));
    vi.stubGlobal("fetch", fetchMock);
    let caught: unknown;
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi", {
      sleep: sleepSpy(),
    }).catch((e) => (caught = e));
    expect(String(caught)).toContain("status 500");
    expect(isPermanentSendError(caught)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4); // 1 + 3 backoff retries
  });

  it("retries network-level failures (fetch rejects) with the same backoff", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(okRes);
    vi.stubGlobal("fetch", fetchMock);
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi", {
      sleep: sleepSpy(),
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("downgrades a permanent 4xx to a plain-text resend (no parse_mode, HTML stripped)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        errRes(400, { description: "can't parse entities" }),
      )
      .mockResolvedValueOnce(okRes);
    vi.stubGlobal("fetch", fetchMock);
    await sendMessage(
      { botToken: "T", chatId: "@c" },
      '<b>A &amp; B</b> <a href="https://x">市场</a>',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(retryBody.parse_mode).toBeUndefined();
    expect(retryBody.text).toBe("A & B 市场");
  });

  it("throws a permanent-marked error when the plain-text downgrade also fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValue(errRes(403, { description: "bot was kicked" }));
    vi.stubGlobal("fetch", fetchMock);
    let caught: unknown;
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi").catch(
      (e) => (caught = e),
    );
    expect(caught).toBeInstanceOf(TelegramPermanentError);
    expect(isPermanentSendError(caught)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2); // original + one downgrade, never more
  });

  it("a MIXED 429 + 5xx sequence terminates: independent bounded counters, no infinite wait", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Alternate 429 (capped wait) and 5xx (backoff). rateAttempt (max 5) and
    // transientAttempt (max 3) are separate counters — the interleaving must
    // not reset either one. Sequence: 429,500,429,502,429,503,500 → three 1s
    // rate waits + three backoffs consumed, the 4th 5xx throws transiently.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errRes(429, { parameters: { retry_after: 1 } }))
      .mockResolvedValueOnce(errRes(500))
      .mockResolvedValueOnce(errRes(429, { parameters: { retry_after: 1 } }))
      .mockResolvedValueOnce(errRes(502))
      .mockResolvedValueOnce(errRes(429, { parameters: { retry_after: 1 } }))
      .mockResolvedValueOnce(errRes(503))
      .mockResolvedValue(errRes(500));
    vi.stubGlobal("fetch", fetchMock);
    const sleep = sleepSpy();
    let caught: unknown;
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi", { sleep }).catch(
      (e) => (caught = e),
    );
    expect(String(caught)).toContain("status 500");
    expect(isPermanentSendError(caught)).toBe(false); // transient → claim rollback + next-cycle retry
    expect(fetchMock).toHaveBeenCalledTimes(7); // bounded: never loops forever
    // 3 capped rate waits (1s each) interleaved with the 1s/2s/4s backoff.
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([
      1000, 1000, 1000, 2000, 1000, 4000,
    ]);
  });

  it("does NOT classify 429 as permanent", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(errRes(429, { parameters: { retry_after: 0 } }));
    vi.stubGlobal("fetch", fetchMock);
    let caught: unknown;
    await sendMessage({ botToken: "T", chatId: "@c" }, "hi").catch(
      (e) => (caught = e),
    );
    expect(isPermanentSendError(caught)).toBe(false);
  });
});

describe("stripHtml", () => {
  it("strips tags and unescapes entities (&amp; last)", () => {
    expect(stripHtml('<b>A &amp; B</b> &lt;raw&gt; <a href="u">l</a>')).toBe(
      "A & B <raw> l",
    );
    expect(stripHtml("&amp;lt;")).toBe("&lt;"); // no double-unescape
  });
});

describe("isPermanentSendError", () => {
  it("duck-types on the permanent marker", () => {
    expect(isPermanentSendError(new TelegramPermanentError("x"))).toBe(true);
    expect(
      isPermanentSendError(Object.assign(new Error("x"), { permanent: true })),
    ).toBe(true);
    expect(isPermanentSendError(new Error("x"))).toBe(false);
    expect(isPermanentSendError(null)).toBe(false);
    expect(isPermanentSendError("permanent")).toBe(false);
  });
});

// 合单推送（拆单聚合 S11）的两个调用。
const sentRes = (messageId: number) => ({
  ok: true,
  status: 200,
  json: async () => ({ ok: true, result: { message_id: messageId } }),
});
const badRequest = (description: string) =>
  errRes(400, { error_code: 400, description });

describe("sendMessageWithId", () => {
  it("returns the new message's id; HTML, no link preview, no reply by default", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sentRes(42));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      sendMessageWithId({ botToken: "T", chatId: "@c" }, "<b>hi</b>"),
    ).resolves.toBe(42);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/botT/sendMessage");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      chat_id: "@c",
      text: "<b>hi</b>",
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    expect(body.reply_parameters).toBeUndefined();
  });

  it("replies with reply_parameters and still sends when the original is gone", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sentRes(43));
    vi.stubGlobal("fetch", fetchMock);
    await sendMessageWithId({ botToken: "T", chatId: "@c" }, "x", {
      replyTo: 7,
    });
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body).reply_parameters,
    ).toEqual({ message_id: 7, allow_sending_without_reply: true });
  });

  it("a success without a message id returns null (sent, but not editable)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: {} }),
      }),
    );
    await expect(
      sendMessageWithId({ botToken: "T", chatId: "@c" }, "x"),
    ).resolves.toBeNull();
  });

  it("same failure rules as sendMessage: permanent 4xx downgrades to plain text once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(badRequest("Bad Request: can't parse entities"))
      .mockResolvedValueOnce(sentRes(44));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      sendMessageWithId({ botToken: "T", chatId: "@c" }, "<b>a &amp; b</b>"),
    ).resolves.toBe(44);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.parse_mode).toBeUndefined();
    expect(second.text).toBe("a & b");
  });

  it("transient failures throw a non-permanent error after the retries", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(errRes(502)));
    let caught: unknown;
    await sendMessageWithId({ botToken: "T", chatId: "@c" }, "x", {
      sleep: sleepSpy(),
    }).catch((e) => (caught = e));
    expect(caught).toBeInstanceOf(Error);
    expect(isPermanentSendError(caught)).toBe(false);
  });
});

describe("editMessageText", () => {
  it("POSTs editMessageText with the chat, message id and HTML", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sentRes(9));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      editMessageText({ botToken: "T", chatId: "@c" }, 9, "<b>new</b>"),
    ).resolves.toBe("ok");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/botT/editMessageText");
    expect(JSON.parse(init.body)).toMatchObject({
      chat_id: "@c",
      message_id: 9,
      text: "<b>new</b>",
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  it("「内容没变」 is unchanged, not a failure, and is not retried", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        badRequest(
          "Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message",
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      editMessageText({ botToken: "T", chatId: "@c" }, 9, "same"),
    ).resolves.toBe("unchanged");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    "Bad Request: message to edit not found",
    "Bad Request: message can't be edited",
    "Bad Request: MESSAGE_ID_INVALID",
  ])("「%s」 is gone", async (description) => {
    const fetchMock = vi.fn().mockResolvedValue(badRequest(description));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      editMessageText({ botToken: "T", chatId: "@c" }, 9, "x"),
    ).resolves.toBe("gone");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("another permanent 4xx downgrades to plain text once, then classifies again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(badRequest("Bad Request: can't parse entities"))
      .mockResolvedValueOnce(
        badRequest("Bad Request: message is not modified"),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      editMessageText({ botToken: "T", chatId: "@c" }, 9, "<b>x</b>"),
    ).resolves.toBe("unchanged");
    expect(
      JSON.parse(fetchMock.mock.calls[1][1].body).parse_mode,
    ).toBeUndefined();
  });

  it("a permanent failure after the downgrade throws a permanent-marked error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        errRes(403, {
          description: "Forbidden: bot was kicked from the channel chat",
        }),
      ),
    );
    let caught: unknown;
    await editMessageText({ botToken: "T", chatId: "@c" }, 9, "x").catch(
      (e) => (caught = e),
    );
    expect(isPermanentSendError(caught)).toBe(true);
  });

  it("rate limits wait like sendMessage, then succeed", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errRes(429, { parameters: { retry_after: 2 } }))
      .mockResolvedValueOnce(sentRes(9));
    vi.stubGlobal("fetch", fetchMock);
    const sleep = sleepSpy();
    await expect(
      editMessageText({ botToken: "T", chatId: "@c" }, 9, "x", { sleep }),
    ).resolves.toBe("ok");
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000]);
  });
});
