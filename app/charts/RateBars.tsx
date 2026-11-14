import type { ReactNode } from "react";
import { rateBar } from "./barGeometry";

// 比率条(图表化 V28,2026-11-13):命中率这种 0–1 的比率,一组一个名字、组里一到几根横条。
// 刻度固定在 0–100%,条从 0 画起(条长就是比率,不截轴);须线是 95% 区间,短竖线是基准
// (同一批信号按入场价算出来的市场预期),整列一道虚的参考线(方向命中的 50%)。条是灰的,
// 组里的几根按 shade 深浅分(10 分钟、1 小时、24 小时由浅到深),不是身份色。样本太少的画浅
// (faded),旁边的字写明。几何在 ./barGeometry.ts 的 rateBar(有测试)。
//
// HTML 的块按百分比摆,窄卡片里也跟着变。条是 aria-hidden:每根条的读数和区间写在 sr 那一句
// 里,读屏读那一句。

export interface RateBarItem {
  key: string;
  /** 0–1;null 是这一根没有读数(不画条,值那一栏写 text)。 */
  value: number | null;
  lo?: number | null;
  hi?: number | null;
  /** 基准(0–1),画一道短竖线。 */
  mark?: number | null;
  /** 1 浅、2 中、3 深。 */
  shade?: 1 | 2 | 3;
  /** 样本太少:画浅。 */
  faded?: boolean;
  /** 条右边写的字。 */
  text: ReactNode;
  /** 读屏读的一整句(读数、区间、样本)。 */
  sr: string;
  title?: string;
}

export interface RateBarGroup {
  key: string;
  label: ReactNode;
  sub?: ReactNode;
  bars: readonly RateBarItem[];
}

const TICKS = [0, 0.25, 0.5, 0.75, 1];

export function RateBars({
  groups,
  refValue,
  ariaLabel,
}: {
  groups: readonly RateBarGroup[];
  /** 整列的虚参考线(0–1);不给不画。 */
  refValue?: number;
  ariaLabel: string;
}) {
  const refPct =
    refValue == null ? null : Math.max(0, Math.min(1, refValue)) * 100;
  return (
    <div className="rate-bars" role="list" aria-label={ariaLabel}>
      <div className="rate-bars__axis" aria-hidden>
        <div />
        <div className="rate-bars__scale">
          {TICKS.map((v) => (
            <span
              key={v}
              className="rate-bars__tick"
              data-edge={v === 0 ? "start" : v === 1 ? "end" : undefined}
              data-mid={v === 0.25 || v === 0.75 ? "1" : undefined}
              style={{ left: `${v * 100}%` }}
            >
              {`${Math.round(v * 100)}%`}
            </span>
          ))}
        </div>
        <div />
      </div>
      {groups.map((g) => (
        <div key={g.key} className="rate-bars__group" role="listitem">
          <div className="rate-bars__label">
            {g.label}
            {g.sub ? <div className="rate-bars__sub">{g.sub}</div> : null}
          </div>
          <div className="rate-bars__rows">
            {g.bars.map((b) => {
              const geo = rateBar(b);
              return (
                <div
                  key={b.key}
                  className="rate-bars__row"
                  data-faded={b.faded ? "1" : undefined}
                  title={b.title}
                >
                  <div className="rate-bars__track" aria-hidden>
                    {refPct != null ? (
                      <span
                        className="rate-bars__ref"
                        style={{ left: `${refPct}%` }}
                      />
                    ) : null}
                    {geo ? (
                      <span
                        className="rate-bars__bar"
                        data-shade={b.shade ?? 3}
                        style={{ width: `${geo.width}%` }}
                      />
                    ) : null}
                    {geo && geo.lo != null && geo.hi != null ? (
                      <span
                        className="rate-bars__ci"
                        style={{
                          left: `${geo.lo}%`,
                          width: `${geo.hi - geo.lo}%`,
                        }}
                      />
                    ) : null}
                    {geo && geo.mark != null ? (
                      <span
                        className="rate-bars__mark"
                        style={{ left: `${geo.mark}%` }}
                      />
                    ) : null}
                  </div>
                  <div className="rate-bars__value">
                    <span aria-hidden>{b.text}</span>
                    <span className="rate-bars__sr">{b.sr}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
