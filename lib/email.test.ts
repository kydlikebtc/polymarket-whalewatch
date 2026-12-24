import { afterEach, describe, expect, it, vi } from "vitest";
import { emailStatus, sendEmail } from "./email";

const ENV = { RESEND_API_KEY: "re_k", EMAIL_FROM: "WhaleWatch <a@ww.example>" };
const MESSAGE = {
  to: "someone@mail.example",
  subject: "123456 is your code",
  text: "123456",
  html: "<p>123456</p>",
};

afterEach(() => vi.restoreAllMocks());

describe("emailStatus", () => {
  it("needs a key and a usable sender", () => {
    expect(emailStatus({})).toEqual({
      configured: false,
      missing: ["RESEND_API_KEY", "EMAIL_FROM"],
    });
    expect(emailStatus(ENV).configured).toBe(true);
    expect(emailStatus({ ...ENV, EMAIL_FROM: "a@ww.example" }).configured).toBe(
      true,
    );
    for (const from of ["WhaleWatch", "a@b", "x\r\nBcc: y <a@ww.example>"]) {
      expect(emailStatus({ ...ENV, EMAIL_FROM: from }).missing).toEqual([
        "EMAIL_FROM",
      ]);
    }
  });
});

describe("sendEmail", () => {
  it("posts one message with the key and a user agent", async () => {
    const calls: [string, RequestInit][] = [];
    await sendEmail(MESSAGE, ENV, (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return Response.json({ id: "x" });
    }) as unknown as typeof fetch);
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers).toMatchObject({
      authorization: "Bearer re_k",
      "user-agent": "whalewatch",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      from: ENV.EMAIL_FROM,
      to: [MESSAGE.to],
      subject: MESSAGE.subject,
      text: MESSAGE.text,
      html: MESSAGE.html,
    });
  });

  it("never logs the recipient or the code when the provider refuses", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const refuse = (async () =>
      Response.json(
        {
          name: "validation_error",
          message: `bad address ${MESSAGE.to} ${MESSAGE.text}`,
        },
        { status: 422 },
      )) as unknown as typeof fetch;
    await expect(sendEmail(MESSAGE, ENV, refuse)).rejects.toMatchObject({
      code: "send_failed",
    });
    const drop = (async () => {
      throw new TypeError(`fetch failed for ${MESSAGE.to}`);
    }) as unknown as typeof fetch;
    await expect(sendEmail(MESSAGE, ENV, drop)).rejects.toMatchObject({
      code: "send_failed",
    });
    const written = log.mock.calls.flat().join("\n");
    expect(written).toContain("HTTP 422 validation_error");
    expect(written).not.toContain(MESSAGE.to);
    expect(written).not.toContain("123456");
  });

  it("does not call out when it is not configured", async () => {
    const fetchFn = vi.fn();
    await expect(sendEmail(MESSAGE, {}, fetchFn)).rejects.toMatchObject({
      code: "not_configured",
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
