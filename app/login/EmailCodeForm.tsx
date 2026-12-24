"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { accountErrorMessage } from "../../lib/accountMessages";
import { useLang } from "../i18n";
import "./emailCode.css";

// 邮箱验证码的两步表单(R18):填邮箱 → 填 6 位数字。登录页和「我的 → 账号连接」共用。
// 码只在要码的那个浏览器里有效(lib/emailLogin.ts),所以两步在同一页做完。

const RESEND_SEC = 60;

class RequestError extends Error {
  constructor(
    readonly code: string,
    readonly retryAfterSec: number | null,
    readonly attemptsLeft: number | null,
  ) {
    super(code);
  }
}

async function post(body: unknown): Promise<void> {
  const response = await fetch("/api/auth/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (response?.ok) return;
  const value = await response?.json().catch(() => null);
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  throw new RequestError(
    typeof value?.error === "string" ? value.error : "unavailable",
    num(value?.retryAfterSec),
    num(value?.attemptsLeft),
  );
}

export default function EmailCodeForm({
  mode,
  onDone,
}: {
  mode: "login" | "link";
  onDone: () => void;
}) {
  const { lang } = useLang();
  const text = (zh: string, en: string) => (lang === "zh" ? zh : en);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<RequestError | null>(null);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((n) => n - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);
  useEffect(() => {
    if (sentTo) codeInput.current?.focus();
  }, [sentTo]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      const failed =
        e instanceof RequestError
          ? e
          : new RequestError("unavailable", null, null);
      setError(failed);
      if (failed.retryAfterSec) setWait(failed.retryAfterSec);
      if (failed.code === "email_code_expired") {
        setCode("");
        setWait(0);
      }
    } finally {
      setBusy(false);
    }
  }
  const send = () =>
    act(async () => {
      await post({ action: "start", mode, email, lang });
      setSentTo(email.trim());
      setCode("");
      setWait(RESEND_SEC);
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!sentTo) return void send();
    void act(async () => {
      await post({ action: "verify", code });
      setDone(true);
      onDone();
    });
  };

  const waiting =
    wait >= 120
      ? text(
          `${Math.ceil(wait / 60)} 分钟后可重发`,
          `Resend in ${Math.ceil(wait / 60)} min`,
        )
      : text(`${wait} 秒后可重发`, `Resend in ${wait}s`);

  return (
    <form className="email-code" onSubmit={submit}>
      {sentTo ? (
        <>
          <p className="email-code__sent" role="status">
            {text("验证码已发到 ", "We sent a code to ")}
            <strong>{sentTo}</strong>
            {text(
              "，10 分钟内有效。没收到的话看看垃圾邮件。",
              ". It is valid for 10 minutes. If it doesn't arrive, check your spam folder.",
            )}
          </p>
          <label htmlFor={`email-code-${mode}`}>
            {text("邮件里的 6 位数字", "The 6 digits in the email")}
          </label>
          <input
            ref={codeInput}
            id={`email-code-${mode}`}
            className="ds-input email-code__digits"
            value={code}
            onChange={(e) =>
              setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
            }
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            disabled={busy || done}
            required
          />
        </>
      ) : (
        <>
          <label htmlFor={`email-address-${mode}`}>
            {text("邮箱地址", "Email address")}
          </label>
          <input
            id={`email-address-${mode}`}
            className="ds-input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@example.com"
            maxLength={254}
            disabled={busy}
            required
          />
        </>
      )}
      {error && (
        <p className="email-code__error" role="alert">
          {accountErrorMessage(error.code, lang)}
          {error.attemptsLeft != null &&
            text(
              `还可以试 ${error.attemptsLeft} 次。`,
              ` ${error.attemptsLeft} ${error.attemptsLeft === 1 ? "try" : "tries"} left.`,
            )}
        </p>
      )}
      <button
        className="ds-btn ds-btn--primary"
        disabled={busy || done || (sentTo ? code.length !== 6 : !email.trim())}
      >
        {busy || done
          ? text("处理中…", "Working…")
          : !sentTo
            ? text("发送验证码", "Email me a code")
            : mode === "login"
              ? text("登录", "Sign in")
              : text("绑定这个邮箱", "Link this email")}
      </button>
      {sentTo && !done && (
        <p className="email-code__more">
          <button
            type="button"
            disabled={busy || wait > 0}
            onClick={() => void send()}
          >
            {wait > 0 ? waiting : text("重新发送", "Send a new code")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setSentTo(null);
              setError(null);
              setWait(0);
            }}
          >
            {text("换一个邮箱", "Use another email")}
          </button>
        </p>
      )}
    </form>
  );
}
