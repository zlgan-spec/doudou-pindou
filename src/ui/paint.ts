/**
 * 等转圈真的画到屏幕上再开始算：要在主线程算很久的活（小工具版出图、合并颜色）前先等两帧。
 * 只等 setTimeout 有时不够——还没画出来主线程就被占住，用户只看到页面不动。
 * 页面在后台时 requestAnimationFrame 不跑，最多等 120ms 也照样往下走
 */
export function afterPaint(): Promise<void> {
  return new Promise(resolve => {
    let done = false;
    const go = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(go, 0)));
    setTimeout(go, 120);
  });
}
