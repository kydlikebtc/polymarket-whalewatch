"use client";

import Link from "../../Link";
import { useCallback, useEffect, useState } from "react";
import type { WalletCompareResponse } from "../../../lib/walletCompare";
import { LAYER_KEYS, layerCells, layerLabel } from "../../recordLayersView";
import { DASH, signedUsdShort, usdShort, utcStamp } from "../../format";
import { useLang } from "../../i18n";
import { CaveatChip, LoadError, PageHead, StateBlock, Tag } from "../../ui";
import {
  durationText,
  pairLeadText,
  pairOverlapText,
  relationLabel,
  shortAddr,
  sideText,
  walletLabel,
} from "./compareView";

// 钱包对比(下一轮脑暴 W16)。两三个钱包并排:现在的持仓哪里重叠、近 30 天三层战绩、近 90 天谁先
// 大额进场。读数在 lib/walletCompare.ts,接口是 /api/wallet-compare;地址在 ?w= 里,页面服务端
// 把它原样传进来。

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** 输入框里的文字 → 地址列表(去重、小写);不是地址的原样留着,好提示。 */
function splitInput(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s !== ""),
    ),
  ];
}

function Caveat() {
  const { t } = useLang();
  return (
    <CaveatChip label={t("口径")}>
      <ul style={{ margin: 0, paddingLeft: "1.2em" }}>
        <li>
          {t(
            "持仓是现在的，和钱包页同一份读数（60 秒缓存）；一个钱包的持仓很多时只读现值最大的那些。",
          )}
        </li>
        <li>
          {t(
            "三层战绩是近 30 天本站大额、聪明钱提醒的结算结果，和钱包页「本工具历史命中」同一套算法。",
          )}
        </li>
        <li>
          {t(
            "谁先进场只看近 90 天本站记下的大额买入：低于提醒门槛的小单不在里面，所以是「谁先大额进场」，不是谁的第一笔。同一秒买进算同时。",
          )}
        </li>
      </ul>
    </CaveatChip>
  );
}

export function CompareClient({ initial }: { initial: string[] }) {
  const { t } = useLang();
  const [input, setInput] = useState(
    initial.length === 1 ? `${initial[0]}, ` : initial.join(", "),
  );
  const [wallets, setWallets] = useState<string[]>(
    initial.length >= 2 ? initial : [],
  );
  const [data, setData] = useState<WalletCompareResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (list: string[]) => {
    if (list.length < 2) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/wallet-compare?w=${list.join(",")}`);
      const body = (await res.json()) as
        | WalletCompareResponse
        | { error: string };
      if (!res.ok || "error" in body)
        throw new Error("error" in body ? body.error : `HTTP ${res.status}`);
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(wallets);
  }, [wallets, load]);

  const parsed = splitInput(input);
  const bad = parsed.filter((s) => !ADDRESS_RE.test(s));
  const inputError =
    bad.length > 0
      ? t("不是钱包地址：{x}", { x: bad.join(", ") })
      : parsed.length > 3
        ? t("最多对比 3 个钱包")
        : null;
  const canSubmit = inputError == null && parsed.length >= 2;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    window.history.replaceState(
      null,
      "",
      `/wallet/compare?w=${parsed.join(",")}`,
    );
    setData(null);
    setWallets(parsed);
  };

  const names = data ? data.wallets.map(walletLabel) : [];

  return (
    <main className="ds-main">
      <PageHead
        title={t("钱包对比")}
        aside={<Caveat />}
        desc={t(
          "两三个钱包并排看：现在的持仓哪里重叠、近 30 天三层战绩、近 90 天谁先大额进场。",
        )}
      />

      <form className="ds-card compare-form" onSubmit={submit}>
        <label className="ds-label" htmlFor="compare-wallets">
          {t("钱包地址（2 到 3 个，逗号或空格隔开）")}
        </label>
        <div className="compare-form__row">
          <input
            id="compare-wallets"
            className="ds-input mono"
            value={input}
            spellCheck={false}
            placeholder="0x…, 0x…"
            onChange={(e) => setInput(e.target.value)}
          />
          <button
            className="ds-btn ds-btn--primary"
            type="submit"
            disabled={!canSubmit}
          >
            {t("对比")}
          </button>
        </div>
        {inputError ? (
          <div className="ds-hint compare-form__error">{inputError}</div>
        ) : null}
      </form>

      {wallets.length < 2 ? (
        <StateBlock title={t("填两三个钱包地址开始对比")}>
          {t("也可以在钱包页点「对比」，把那个钱包带过来再补一个。")}
        </StateBlock>
      ) : error ? (
        <LoadError error={error} onRetry={() => void load(wallets)} />
      ) : !data || loading ? (
        <div className="ds-card ds-empty">{t("读取中…")}</div>
      ) : (
        <>
          {data.degraded ? (
            <div
              className="ds-callout ds-callout--warn"
              style={{ marginBottom: "var(--s-4)" }}
            >
              {t(
                "实时读数被限流（公共接口预算已满）：持仓这次没读，战绩统计用的是缓存。过一分钟再点「对比」。",
              )}
            </div>
          ) : null}
          <WalletsTable data={data} names={names} />
          <RecordTable data={data} names={names} />
          <OverlapSection data={data} names={names} />
          <LeadsSection data={data} names={names} />
        </>
      )}
    </main>
  );
}

function WalletHead({ w }: { w: WalletCompareResponse["wallets"][number] }) {
  const { t } = useLang();
  return (
    <div className="cell-stack cell-stack--start">
      <Link href={`/wallet/${w.address}`}>{walletLabel(w)}</Link>
      {w.name ? (
        <span className="ds-hint mono">{shortAddr(w.address)}</span>
      ) : null}
      {w.smart ? (
        <span>
          <Tag variant="brand">
            {w.smart.isMarketMaker ? t("做市商") : t("聪明钱池")}
          </Tag>
        </span>
      ) : null}
    </div>
  );
}

function WalletsTable({
  data,
  names,
}: {
  data: WalletCompareResponse;
  names: string[];
}) {
  const { t } = useLang();
  const rows: { label: string; cells: (string | null)[] }[] = [
    {
      label: t("净盈亏"),
      cells: data.wallets.map((w) =>
        w.stats?.netPnl != null ? signedUsdShort(w.stats.netPnl) : null,
      ),
    },
    {
      label: t("胜率"),
      cells: data.wallets.map((w) =>
        w.stats?.winRate != null
          ? t("{p}%（结算 {n} 个）", {
              p: Math.round(w.stats.winRate * 100),
              n: w.stats.settledCount,
            })
          : null,
      ),
    },
    {
      label: t("现在持仓"),
      cells: data.wallets.map((w) =>
        w.holdings
          ? t("{n} 个 · {v}", {
              n: w.holdings.count,
              v: usdShort(w.holdings.totalValue),
            }) + (w.holdings.truncated ? t("（只读了最大的那些）") : "")
          : t("没读到"),
      ),
    },
    {
      label: t("和别人重叠"),
      cells: data.overlap.perWallet.map((p) =>
        p.count == null
          ? null
          : t("{n} 个市场 · {v}", {
              n: p.sharedCount,
              v: usdShort(p.sharedValue),
            }),
      ),
    },
    {
      label: t("近 90 天大额买过的市场"),
      cells: data.leads.markets.map(
        (n, i) => String(n) + (data.leads.truncated[i] ? "+" : ""),
      ),
    },
  ];
  return (
    <div className="ds-card ds-table-wrap">
      <table className="ds-table compare-table">
        <thead>
          <tr>
            <th />
            {data.wallets.map((w) => (
              <th key={w.address}>
                <WalletHead w={w} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              {r.cells.map((c, i) => (
                <td key={i} className="num" data-label={names[i]}>
                  {c ?? DASH}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RecordTable({
  data,
  names,
}: {
  data: WalletCompareResponse;
  names: string[];
}) {
  const { t } = useLang();
  return (
    <div className="ds-card ds-table-wrap compare-section">
      <div className="card-bar">
        <span className="ds-label">{t("三层战绩")}</span>
        <span className="ds-hint">
          {t(
            "近 {n} 天本站大额、聪明钱提醒 · 命中 / 样本 · 超出市场同价位预期",
            { n: data.recordWindowDays },
          )}
        </span>
      </div>
      <table className="ds-table compare-table">
        <thead>
          <tr>
            <th>{t("样本单位")}</th>
            {data.wallets.map((w, i) => (
              <th key={w.address}>{names[i]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LAYER_KEYS.map((key) => {
            const label = layerLabel(key, t, data.mainBasis);
            return (
              <tr key={key}>
                <td title={label.hint}>
                  {label.name}
                  {data.mainBasis === "order" && key === "order" ? (
                    <>
                      {" "}
                      <Tag variant="brand">{t("主口径")}</Tag>
                    </>
                  ) : null}
                </td>
                {data.wallets.map((w, i) => {
                  if (!w.record || w.recordAlerts === 0)
                    return (
                      <td key={w.address} className="num" data-label={names[i]}>
                        <span className="ds-hint">
                          {w.record ? t("没有提醒") : DASH}
                        </span>
                      </td>
                    );
                  const c = layerCells(w.record[key], t);
                  return (
                    <td key={w.address} className="num" data-label={names[i]}>
                      <div className="cell-stack cell-stack--start">
                        <span>
                          {c.wins} / {c.samples}
                          {c.excess != null ? ` · ${c.excess}` : ""}
                        </span>
                        <span
                          className={c.tone === "strong" ? "up" : "ds-hint"}
                        >
                          {c.verdict}
                        </span>
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OverlapSection({
  data,
  names,
}: {
  data: WalletCompareResponse;
  names: string[];
}) {
  const { t } = useLang();
  const o = data.overlap;
  return (
    <div className="ds-card ds-table-wrap compare-section">
      <div className="card-bar">
        <span className="ds-label">{t("持仓重叠")}</span>
        <span className="ds-hint">
          {o.sharedMarkets > o.rows.length
            ? t("共 {n} 个市场，列出前 {m} 个", {
                n: o.sharedMarkets,
                m: o.rows.length,
              })
            : t("至少两个钱包现在都持有的市场")}
        </span>
      </div>
      <ul className="compare-pairs">
        {o.pairs.map((p) => (
          <li key={`${p.a}-${p.b}`}>{pairOverlapText(p, names, t)}</li>
        ))}
      </ul>
      {o.rows.length === 0 ? (
        <div className="ds-empty">
          {data.wallets.some((w) => !w.holdings)
            ? t("有钱包的持仓没读到，重叠没法算全。")
            : t("现在没有共同持有的市场。")}
        </div>
      ) : (
        <table className="ds-table compare-table">
          <thead>
            <tr>
              <th>{t("市场")}</th>
              <th>{t("关系")}</th>
              {data.wallets.map((w, i) => (
                <th key={w.address}>{names[i]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {o.rows.map((r) => {
              const rel = relationLabel(r.relation, t);
              return (
                <tr key={r.conditionId}>
                  <td className="cell-wrap">
                    <Link href={`/market/${r.conditionId}`}>
                      {r.title || shortAddr(r.conditionId)}
                    </Link>
                  </td>
                  <td data-label={t("关系")}>
                    <Tag variant={rel.variant}>{rel.text}</Tag>
                  </td>
                  {r.sides.map((s, i) => (
                    <td key={i} className="num" data-label={names[i]}>
                      {s == null ? (
                        <span className="ds-hint">{t("没读到")}</span>
                      ) : s.length === 0 ? (
                        DASH
                      ) : (
                        <div className="cell-stack cell-stack--start">
                          {s.map((x) => (
                            <span key={x.outcome}>{sideText(x, t)}</span>
                          ))}
                        </div>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function LeadsSection({
  data,
  names,
}: {
  data: WalletCompareResponse;
  names: string[];
}) {
  const { t } = useLang();
  const l = data.leads;
  return (
    <div className="ds-card ds-table-wrap compare-section">
      <div className="card-bar">
        <span className="ds-label">{t("谁先进场")}</span>
        <span className="ds-hint">
          {t("近 {n} 天本站记下的大额买入，每个钱包每个市场取最早一笔", {
            n: l.windowDays,
          })}
          {l.sharedMarkets > l.rows.length
            ? ` · ${t("列出最近的 {m} 个", { m: l.rows.length })}`
            : ""}
        </span>
      </div>
      <ul className="compare-pairs">
        {l.pairs.map((p) => (
          <li key={`${p.a}-${p.b}`}>{pairLeadText(p, names, t)}</li>
        ))}
      </ul>
      {l.rows.length === 0 ? (
        <div className="ds-empty">
          {t("这几个钱包近期没有都大额买过的市场。")}
        </div>
      ) : (
        <table className="ds-table compare-table">
          <thead>
            <tr>
              <th>{t("市场")}</th>
              {data.wallets.map((w, i) => (
                <th key={w.address}>{names[i]}</th>
              ))}
              <th className="is-right">{t("领先")}</th>
            </tr>
          </thead>
          <tbody>
            {l.rows.map((r) => (
              <tr key={r.conditionId}>
                <td className="cell-wrap">
                  <Link href={`/market/${r.conditionId}`}>
                    {r.title || shortAddr(r.conditionId)}
                  </Link>
                  {!r.sameSide ? (
                    <>
                      {" "}
                      <Tag variant="down">{t("反向")}</Tag>
                    </>
                  ) : null}
                </td>
                {r.entries.map((e, i) => (
                  <td key={i} className="num" data-label={names[i]}>
                    {e == null ? (
                      DASH
                    ) : (
                      <div className="cell-stack cell-stack--start">
                        <span>
                          {r.first === i ? (
                            <>
                              <Tag variant="up">{t("先")}</Tag>{" "}
                            </>
                          ) : null}
                          {utcStamp(e.at)}
                        </span>
                        <span className="ds-hint">
                          {e.outcome} · {usdShort(e.usd)}
                          {e.price != null
                            ? ` @ ${Math.round(e.price * 1000) / 10}¢`
                            : ""}
                        </span>
                      </div>
                    )}
                  </td>
                ))}
                <td className="is-right num" data-label={t("领先")}>
                  {r.first == null ? t("同时") : durationText(r.leadSec, t)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
