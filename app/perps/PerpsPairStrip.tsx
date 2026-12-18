"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { EventPerp, PairEvent } from "../../lib/perps/pairs";
import { TONE_COLOR, toneOf } from "../format";
import { useLang } from "../i18n";
import {
  fundingAnnualText,
  fundingRateText,
  perpsPriceText,
} from "./perpsView";

// 预测盘和永续联动（Y11，T33）的两条链接条。没有配对就什么都不画（规格：没有配对的页面不出空的链接条）。

const YEAR_SEC = 365 * 86_400;

/** 预测盘事件页：这个事件配上的永续品种、现价、资金费率（读 /api/perps/pairs）。 */
export function EventPerpsStrip({ eventSlug }: { eventSlug: string }) {
  const { t } = useLang();
  const [perps, setPerps] = useState<EventPerp[]>([]);
  useEffect(() => {
    let alive = true;
    fetch(`/api/perps/pairs?event=${encodeURIComponent(eventSlug)}`)
      .then((r) => r.json() as Promise<{ perps?: EventPerp[] }>)
      .then((j) => {
        if (alive) setPerps(Array.isArray(j.perps) ? j.perps : []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [eventSlug]);
  if (perps.length === 0) return null;
  return (
    <div className="pair-strip" role="note">
      <span className="pair-strip__label">{t("同一标的的永续")}</span>
      {perps.map((p) => {
        const annual =
          p.fundingRate != null
            ? p.fundingRate * (YEAR_SEC / (p.fundingIntervalSec || 3600))
            : null;
        return (
          <Link
            key={p.slug}
            className="pair-strip__item"
            href={`/perps/${encodeURIComponent(p.slug)}`}
          >
            <strong>{p.display}</strong> {perpsPriceText(p.markPrice)}
            <span
              className="pair-strip__sub"
              style={{ color: TONE_COLOR[toneOf(p.fundingRate)] }}
            >
              {t("资金费率 {v}（年化 {a}）", {
                v: fundingRateText(p.fundingRate),
                a: fundingAnnualText(annual),
              })}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/** 永续品种页：配上的预测盘事件（服务端读好传进来）。 */
export function PerpEventsStrip({ events }: { events: readonly PairEvent[] }) {
  const { t } = useLang();
  if (events.length === 0) return null;
  return (
    <div className="pair-strip" role="note">
      <span className="pair-strip__label">{t("相关的预测盘事件")}</span>
      {events.map((e) => (
        <Link
          key={e.eventSlug}
          className="pair-strip__item"
          href={`/event/${encodeURIComponent(e.eventSlug)}`}
        >
          {e.title}
        </Link>
      ))}
    </div>
  );
}
