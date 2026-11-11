// 锁住页面滚动:盖在页面上面的东西开着的时候(抽屉导航、搜索面板),下面的页面不跟着滚。
//
// 以前各写各的:打开时记下 body 的 overflow,改成 hidden,关上时改回记下的那个值。两层叠着
// 开、又不是后开的先关时,这样会还原错 —— 抽屉开着的时候点搜索:搜索面板记下的是抽屉设的
// hidden,抽屉随后收起、把它改回了空,面板关上时又把 hidden 写了回去,页面从此滚不动
// (2026-11-10 在手机宽度下实测到)。
//
// 这里改成数数:有一层锁着就是 hidden,最后一层松开才还原成第一层来之前的值。谁先谁后都对。

let locks = 0;
let before = "";

/** 锁住页面滚动,返回松开它的函数(多调几次只算一次)。 */
export function lockPageScroll(): () => void {
  const { style } = document.body;
  if (locks === 0) {
    before = style.overflow;
    style.overflow = "hidden";
  }
  locks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks -= 1;
    if (locks === 0) document.body.style.overflow = before;
  };
}
