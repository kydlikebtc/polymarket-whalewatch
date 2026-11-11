// 路由切换时的页面骨架(app/loading.tsx 和各路由自己的 loading.tsx 共用)。
//
// 骨架的形状必须与落地后的页壳一致,否则内容一到就整屏跳动:页头区(标题 /
// 描述,右侧动作区;2026-10-30 起没有小标和底边)→ KPI 分格卡(一张白卡
// N 等分,格间 1px 竖线)→ 主表卡(标题条 + 分格行)。灰块只在真正会有文字
// 的位置出现。wide 给宽页面用(.ds-main--wide,行情类的大表和首页仪表盘):骨架和
// 落地后的页面一样宽,顶栏不会先窄后宽地跳一下。kpi 是指标条有几格(首页是六格)。
// 宽页面在顶栏下面都有一条全局筛选条(app/filters/FilterBar.tsx),骨架也留出这一条,
// 内容到的时候页头不会往下跳一截。没有筛选条的宽页面(品类看板的首页)传 filterBar={false}。

const ROW_WIDTHS = ["92%", "74%", "86%", "68%", "90%", "78%"];

const BAR = { borderRadius: "var(--r-sm)" } as const;

const KPI_CELLS = { 4: [0, 1, 2, 3], 6: [0, 1, 2, 3, 4, 5] } as const;

export function PageSkeleton({
  wide = false,
  kpi = 4,
  filterBar = wide,
}: {
  wide?: boolean;
  kpi?: 4 | 6;
  /** 留不留全局筛选条那一条;缺省跟着 wide。 */
  filterBar?: boolean;
}) {
  return (
    <>
      {filterBar ? (
        <div className="gfilter" aria-hidden>
          <div className="gfilter__inner">
            <div
              className="skeleton"
              style={{ ...BAR, height: 30, width: 560, maxWidth: "100%" }}
            />
          </div>
        </div>
      ) : null}
      <main
        className={wide ? "ds-main ds-main--wide" : "ds-main"}
        aria-busy="true"
      >
        {/* 页头区 —— 与 PageHead 同壳:24px 标题 · 14px 描述 · 右侧动作区 */}
        <div className="page-head">
          <div className="page-head__main">
            <div
              className="skeleton"
              style={{ ...BAR, height: 24, width: 260, maxWidth: "60%" }}
            />
            <div
              className="skeleton"
              style={{ ...BAR, height: 14, width: "62%", marginTop: 12 }}
            />
          </div>
          <div className="page-head__actions">
            <div
              className="skeleton"
              style={{ ...BAR, height: 32, width: 148 }}
            />
          </div>
        </div>

        {/* KPI 分格卡 —— 白卡 + 1px 竖线由 .kpi / .kpi-card 提供,骨架只填内容。宽页面的
          KPI 条是 kpi--four(平板宽度上 2 × 2)或 kpi--six(首页),骨架跟着用。 */}
        <section
          className={
            kpi === 6 ? "kpi kpi--six" : wide ? "kpi kpi--four" : "kpi"
          }
        >
          {KPI_CELLS[kpi].map((i) => (
            <div className="kpi-card" key={i}>
              <div
                className="skeleton"
                style={{ ...BAR, height: 12, width: "56%" }}
              />
              <div
                className="skeleton"
                style={{ ...BAR, height: 18, width: "40%", marginTop: 10 }}
              />
              <div
                className="skeleton"
                style={{ ...BAR, height: 12, width: "72%", marginTop: 10 }}
              />
            </div>
          ))}
        </section>

        {/* 主表卡 —— 圆角 12 / 1px 描边 / 散淡阴影,与 .ds-table-wrap 同框 */}
        <div
          className="ds-card"
          style={{ marginTop: "var(--s-5)", overflow: "hidden" }}
        >
          <div
            style={{
              padding: "var(--s-3) var(--s-4)",
              borderBottom: "1px solid var(--ww-border)",
            }}
          >
            <div
              className="skeleton"
              style={{ ...BAR, height: 14, width: 200, maxWidth: "50%" }}
            />
          </div>
          {ROW_WIDTHS.map((w, i) => (
            <div
              key={w}
              style={{
                padding: "var(--s-3) var(--s-4)",
                borderBottom:
                  i === ROW_WIDTHS.length - 1
                    ? "none"
                    : "1px solid var(--ww-border)",
              }}
            >
              <div
                className="skeleton"
                style={{ ...BAR, height: 14, width: w }}
              />
            </div>
          ))}
        </div>
      </main>
    </>
  );
}
