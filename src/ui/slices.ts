// 一大批活分成小段做，段和段之间把线程让出来：页面照常响应点击、滚动、动画，不会卡住几百毫秒。
// 读整份图纸库（一千多张、四百多万格）就是这样的活。

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** 让出线程，等浏览器把手头的事（画面、点击）处理完再回来。用 MessageChannel：setTimeout 连着用会被拉长到 4 毫秒，页面在后台时是 1 秒 */
export function breathe(): Promise<void> {
  return new Promise(resolve => {
    if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return; }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(0);
  });
}

/** 挨个处理 items；每连着做满 budgetMs 毫秒就让出一次线程。默认 24 毫秒：够短，点击和滚动不觉得卡（浏览器把 50 毫秒以上才算卡）；再短让得太勤，总时间反而拖长 */
export async function inSlices<T>(items: readonly T[], each: (item: T) => void, budgetMs = 24): Promise<void> {
  let since = now();
  for (const item of items) {
    each(item);
    if (now() - since >= budgetMs) {
      await breathe();
      since = now();
    }
  }
}
