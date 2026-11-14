// 图表面板标题栏的三个动作(图表化 V5,2026-11-13):下载 PNG、全屏、复制嵌入代码。按钮在
// ./PanelActions.tsx,这里是不碰 React 的部分。
//
// 下载 PNG 不用截图库:把面板的 DOM 复制一份,每个元素的计算样式抄成行内样式(颜色令牌、
// 字号、布局都定死),塞进 SVG 的 foreignObject 当一张图读出来,画到 2 倍大的 canvas 上,
// 底下再加一条署名(WhaleWatch、研究读数不是信号、网址和导出时刻)。全站是系统字体栈,
// 图里的字和页面上一样。带 data-export-skip 的元素(按钮本身)不进图。读不出来(老浏览器
// 不让 foreignObject 进 canvas)就抛错,按钮那边说一声。
//
// 文件名和嵌入代码是纯函数,有测试。

/**
 * 下载的文件名:whalewatch-<页面>-<标题里的英文字母和数字>-<本地时间 yyyymmdd-hhmm>.png。只用
 * ASCII:有的浏览器(无头的 Chromium 就是)遇到中文的 download 名字会改叫「download」,中文
 * 标题只留页面那一段。
 */
export function exportFileName(title: string, at: Date, path: string): string {
  const slug = (s: string): string =>
    s
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40)
      .replace(/-$/, "");
  const page = slug(path.split("/").filter(Boolean)[0] ?? "") || "home";
  const p = (n: number): string => String(n).padStart(2, "0");
  const stamp = `${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}`;
  return (
    ["whalewatch", page, slug(title), stamp].filter(Boolean).join("-") + ".png"
  );
}

export interface PanelEmbed {
  /** 嵌入卡的站内路径(/embed/oi、/embed/market/{cid})。 */
  path: string;
  /** iframe 的 title(英文,卡是英文的)。 */
  title: string;
  width: number;
  height: number;
}

/** 一段可以直接贴的 iframe 代码(和 app/EmbedSnippet.tsx 同一个写法)。 */
export function embedSnippet(origin: string, e: PanelEmbed): string {
  return `<iframe src="${origin}${e.path}" width="${e.width}" height="${e.height}" style="border:0;max-width:100%" loading="lazy" title="${e.title}"></iframe>`;
}

/** 底下那条署名的高度(CSS 像素)。 */
export const FOOTER_PX = 30;
/** 图按几倍画:手机上看、转发到群里都不糊。 */
export const EXPORT_SCALE = 2;

function inlineStyles(src: Element, dst: Element): void {
  const cs = getComputedStyle(src);
  const st = (dst as HTMLElement).style;
  if (st) {
    for (let i = 0; i < cs.length; i++) {
      const name = cs[i];
      st.setProperty(
        name,
        cs.getPropertyValue(name),
        cs.getPropertyPriority(name),
      );
    }
  }
  const a = src.children;
  const b = dst.children;
  for (let i = 0; i < a.length && i < b.length; i++) inlineStyles(a[i], b[i]);
}

/** 颜色令牌的值;读不到就用面板自己算出来的颜色(不写死颜色,themeTokens.test 管着)。 */
function token(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return v || fallback;
}

/** 面板 → PNG。left、right 是署名那一条左右两头的字(已经过 t())。 */
export async function panelPng(
  el: HTMLElement,
  footer: { left: string; right: string },
): Promise<Blob> {
  const w = Math.ceil(el.offsetWidth);
  const h = Math.ceil(el.offsetHeight);
  const clone = el.cloneNode(true) as HTMLElement;
  inlineStyles(el, clone);
  for (const n of Array.from(clone.querySelectorAll("[data-export-skip]"))) {
    n.remove();
  }
  clone.style.margin = "0";
  clone.style.width = `${w}px`;
  clone.style.height = `${h}px`;
  clone.style.boxShadow = "none";
  const xhtml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();

  const H = h + FOOTER_PX;
  const canvas = document.createElement("canvas");
  canvas.width = w * EXPORT_SCALE;
  canvas.height = H * EXPORT_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
  const own = getComputedStyle(el);
  ctx.fillStyle = token("--ww-surface", own.backgroundColor);
  ctx.fillRect(0, 0, w, H);
  ctx.drawImage(img, 0, 0, w, h);
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";
  ctx.font = `12px ${font}`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = token("--ww-text-muted", own.color);
  const y = h + FOOTER_PX / 2;
  ctx.textAlign = "left";
  ctx.fillText(footer.left, 12, y);
  ctx.textAlign = "right";
  ctx.fillText(footer.right, w - 12, y);

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
      "image/png",
    ),
  );
}

/** 把一个 Blob 存成文件(临时链接点一下再收回)。 */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
