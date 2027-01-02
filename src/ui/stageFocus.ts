// 大图打开时先放大到图案那一块。星露谷的素材只有十几格，放在 52 板正中，整张放进看图区时只有指甲盖大、色号看不清。
// 看图区（SheetStage）自己管缩放，这里从外面走它已有的两条路：按住 Ctrl 滚轮（等于捏合）放大，再把图案滚到正中。
// 看图区以后能直接收「先看哪一块」时，这个文件可以整个换掉。
import type { Grid } from '../core/grid';
import type { Box } from '../core/sprites';
import { sheetLayout } from '../render/sheet';

/** 图案四周多露出几格 */
const MARGIN = 3;

/** 等看图区量好大小后，放大到「图案外框 + 四周 3 格」正好放满，图案居中。返回取消（换图、关大图时调） */
export function focusStage(dialog: HTMLElement, grid: Grid, box: Box): () => void {
  const L = sheetLayout(grid);
  let frame = 0, tries = 0;
  const center = (view: HTMLElement, canvas: HTMLElement) => {
    const k = canvas.offsetWidth / L.width; // 屏幕上一个版式单位多宽
    const cx = L.gridX + (box.x + box.w / 2) * L.cell, cy = L.gridY + (box.y + box.h / 2) * L.cell;
    view.scrollTo(canvas.offsetLeft + cx * k - view.clientWidth / 2, canvas.offsetTop + cy * k - view.clientHeight / 2);
  };
  const run = () => {
    const view = dialog.querySelector<HTMLElement>('.viewer-sheet'), canvas = dialog.querySelector<HTMLElement>('.viewer-canvas');
    if (!view || !canvas || canvas.offsetWidth < 1) {
      if (++tries < 60) frame = requestAnimationFrame(run); // 看图区还没量好
      return;
    }
    const fit = canvas.offsetWidth / L.width; // 这时还是整张放进看图区的大小
    const want = Math.min(view.clientWidth / ((box.w + MARGIN * 2) * L.cell), view.clientHeight / ((box.h + MARGIN * 2) * L.cell));
    if (want / fit < 1.05) return; // 图案本来就差不多占满
    const r = view.getBoundingClientRect();
    dialog.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -Math.log(want / fit) / 0.01, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
    // 放大是按鼠标位置算的，图案不一定在正中：等新的大小排好再滚过去。
    // 新的大小不一定下一帧就到（系统开了「减弱动态效果」时全站的过渡是 0.01 毫秒，宽度要晚几帧才变），
    // 所以等到宽度变了、并且连着两帧不再变，再滚；看图区自己也会在这时滚一次，所以滚完再补一帧
    const before = canvas.offsetWidth;
    let last = before, waited = 0;
    const settle = () => {
      const now = canvas.offsetWidth;
      if (++waited < 30 && (now === before || now !== last)) { last = now; frame = requestAnimationFrame(settle); return; }
      center(view, canvas);
      frame = requestAnimationFrame(() => center(view, canvas));
    };
    frame = requestAnimationFrame(settle);
  };
  frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
}
