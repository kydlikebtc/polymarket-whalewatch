"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useLang } from "../i18n";
import { useWatchlist } from "../watchlist";
import {
  cardMode,
  ONBOARDING_KEY,
  onboardingSteps,
  parseOnboardingLocal,
  type OnboardingLocal,
  type OnboardingServer,
  type StepId,
} from "./onboardingView";

// 首页的三步引导(下一轮脑暴 W17,lib/onboarding.ts):加自选 → 建个人规则 → 接通推送。
// 三步都做完、或者点了「不再显示」就不挂。登录了的账户,挂出来、本机有自选、点了不再显示
// 各记一次(/api/me/onboarding,/manage 的激活率读它)。没登录的访客不挂(Dashboard.tsx;下一轮
// 优化 R11):他们先看第一屏那句介绍和 Telegram 按钮。

function readLocal(): OnboardingLocal {
  try {
    return parseOnboardingLocal(localStorage.getItem(ONBOARDING_KEY));
  } catch {
    return { dismissed: false, done: false };
  }
}

function writeLocal(v: OnboardingLocal): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, JSON.stringify(v));
  } catch {
    // 隐私模式等:这一次照常关,只是不记住。
  }
}

function report(event: "shown" | "watch" | "dismiss"): void {
  void fetch("/api/me/onboarding", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event }),
    keepalive: true,
  }).catch(() => undefined);
}

export function OnboardingCard() {
  const { t } = useLang();
  const watch = useWatchlist();
  const [local, setLocal] = useState<OnboardingLocal | null>(null);
  const [server, setServer] = useState<OnboardingServer | null>(null);
  const [failed, setFailed] = useState(false);
  const reported = useRef<Set<string>>(new Set());

  useEffect(() => {
    const l = readLocal();
    setLocal(l);
    if (l.dismissed || l.done) return;
    let live = true;
    fetch("/api/me/onboarding", { cache: "no-store" })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<OnboardingServer>)
          : Promise.reject(new Error(String(r.status))),
      )
      .then((v) => live && setServer(v))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const steps = onboardingSteps(watch.list.length, server);
  const ready = watch.ready && local != null && server != null && !failed;
  const mode = cardMode(
    local ?? { dismissed: false, done: false },
    steps,
    ready,
  );

  // 登录了的账户:挂出来记一次,本机有自选记一次(一次访问里各发一回,服务器只记第一次)。
  useEffect(() => {
    if (mode === "hidden" || !server?.loggedIn) return;
    const once = (e: "shown" | "watch") => {
      if (reported.current.has(e)) return;
      reported.current.add(e);
      report(e);
    };
    once("shown");
    if (watch.list.length > 0) once("watch");
  }, [mode, server?.loggedIn, watch.list.length]);

  // 「都做完了」挂过一次就记下,下次不挂。
  useEffect(() => {
    if (mode === "complete" && local && !local.done)
      writeLocal({ ...local, done: true });
  }, [mode, local]);

  if (mode === "hidden" || !local) return null;

  const dismiss = () => {
    const next = { ...local, dismissed: true };
    writeLocal(next);
    setLocal(next);
    if (server?.loggedIn) report("dismiss");
  };

  const titles: Record<StepId, string> = {
    watch: t("把想盯的市场加进自选"),
    rule: t("建一条个人规则"),
    channel: t("接通推送"),
  };
  const descs: Record<StepId, string> = {
    watch: t(
      "在市场总表点市场名前面的 ☆。首页和各个榜单的「只看自选」就只列它们；自选只存在这台浏览器里。",
    ),
    rule: t(
      "盯住一个钱包、一个市场或者一类信号，命中了就通知你。也可以在钱包页、市场卡上点「关注」，条件会带好。",
    ),
    channel: t(
      "绑定 Telegram 或者开启浏览器推送，规则命中时推到手机或电脑。不接也能在「通知中心」看。",
    ),
  };
  const actions = {
    markets: t("去市场总表"),
    login: t("登录后继续"),
    newRule: t("新建规则"),
    connect: t("去账号连接"),
  };
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <section className="onboard" aria-labelledby="onboard-title">
      <div className="onboard__head">
        <div>
          <h2 id="onboard-title" className="onboard__title">
            {mode === "complete" ? t("三步都做完了") : t("三步用起来")}
          </h2>
          <p className="onboard__lead">
            {mode === "complete"
              ? t("规则命中时会推给你。规则在「我的 → 监控规则」里随时改。")
              : t(
                  "已完成 {done}/3。做完以后，你关心的钱包和市场一有动静就会推给你。",
                  { done: doneCount },
                )}
          </p>
        </div>
        <button
          type="button"
          className="ds-btn ds-btn--sm onboard__close"
          onClick={dismiss}
        >
          {mode === "complete" ? t("关闭") : t("不再显示")}
        </button>
      </div>
      {mode === "steps" && (
        <ol className="onboard__steps">
          {steps.map((s, i) => (
            <li
              key={s.id}
              className={`onboard__step${s.done ? " onboard__step--done" : ""}`}
            >
              <span className="onboard__num" aria-hidden="true">
                {s.done ? "✓" : i + 1}
              </span>
              <div className="onboard__body">
                <strong>
                  {titles[s.id]}
                  {s.done && (
                    <span className="onboard__sr">{t("（已完成）")}</span>
                  )}
                </strong>
                <p>{descs[s.id]}</p>
                {s.href && s.action && (
                  <Link className="onboard__action" href={s.href}>
                    {actions[s.action]} →
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {mode === "steps" && (
        <p className="onboard__foot">
          {t(
            "Telegram、Discord 私信和浏览器推送要会员；免费账户的通知进「通知中心」，有延迟。",
          )}
        </p>
      )}
    </section>
  );
}
