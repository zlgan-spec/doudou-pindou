// 备豆清单：几张图纸合起来要备哪些色号、各多少颗。弹窗里的表、复制出去的文字、存成的图都从同一份数据来，数字不会对不上。
// 存成的图：宽 1080 的竖图，始终白底（和图纸一样，不跟深色模式变）。从上到下：标题和合计、选中图纸的小图一排、
// 色号表三列（色块、色号、颗数）、右下角 DouDou 标识；色号多了把图加长，不分页。
import { colorOf } from '../core/palette';
import type { Grid, LegendItem } from '../core/grid';
import { cropToContent, mergeLegends } from '../core/sprites';
import { BEST, frame } from '../ui/Logo';

export const BEAD_LIST_TITLE = '备豆清单';

export interface BeadSum {
  /** 合计一行：「3 张 · 18 色 · 2,345 颗」 */
  summary: string;
  beads: number;
  /** 每个色号要几颗，多的在前 */
  rows: LegendItem[];
}

/** 把几张图纸的色号加起来。unit 是数量的单位：图纸说「张」，星露谷的素材说「个」 */
export function beadTotal(grids: readonly Grid[], unit: string): BeadSum {
  const rows = mergeLegends(grids);
  const beads = rows.reduce((n, r) => n + r.count, 0);
  return { rows, beads, summary: `${grids.length} ${unit} · ${rows.length} 色 · ${beads.toLocaleString('en-US')} 颗` };
}

/** 复制出去的文字（贴给卖家或备忘录）：第一行标题和合计，下面一行一个色号 */
export function beadTotalText(total: BeadSum): string {
  return [`${BEAD_LIST_TITLE}（${total.summary}）`, ...total.rows.map(r => `${r.code} ${r.count}`)].join('\n');
}

const WIDTH = 1080;
const PAD = 64;
const THUMB = 96, THUMB_GAP = 12, THUMB_MAX = 8;
const COLS = 3, COL_GAP = 32, ROW_H = 76;
const FONT = '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", sans-serif';

// 右下角的标志：和图纸表头同一个（浅色版）。SVG 转成图片要等一下，没好之前只写字
let logo: HTMLImageElement | null = null;
let logoLoading = false;
function loadLogo(): void {
  if (logoLoading || typeof Image === 'undefined') return;
  logoLoading = true;
  const inner = frame(BEST, 'bead-list-logo', 3, 1.1)
    .replace(/var\(--ink, (#[0-9a-f]+)\)/g, '$1')
    .replace(/var\(--bead-side, (#[0-9a-f]+)\)/g, '$1')
    .replace(/var\(--bead-face, (#[0-9a-f]+)\)/g, '$1');
  const img = new Image();
  img.onload = () => { logo = img; };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="200" height="200">${inner}</svg>`)}`;
}
loadLogo();

/** 画成图。grids 是选中的那几张，顶上一排小图用（最多 8 个，多的写「+4」） */
export function renderBeadList(total: BeadSum, grids: readonly Grid[], canvas: HTMLCanvasElement = document.createElement('canvas')): HTMLCanvasElement {
  const tableTop = PAD + 150 + THUMB + 48;
  const tableRows = Math.ceil(total.rows.length / COLS);
  const height = tableTop + tableRows * ROW_H + 40 + 48 + PAD;
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.textBaseline = 'alphabetic';

  ctx.textAlign = 'left';
  ctx.fillStyle = '#1a1a1a';
  ctx.font = `bold 60px ${FONT}`;
  ctx.fillText(BEAD_LIST_TITLE, PAD, PAD + 58);
  ctx.fillStyle = '#555555';
  ctx.font = `34px ${FONT}`;
  ctx.fillText(total.summary, PAD, PAD + 116);

  // 小图：一颗豆画成整数个像素，边缘才是齐的
  ctx.imageSmoothingEnabled = false;
  const thumbTop = PAD + 150;
  grids.slice(0, THUMB_MAX).forEach((grid, i) => {
    const x = PAD + i * (THUMB + THUMB_GAP);
    ctx.strokeStyle = '#e5e5e5';
    ctx.lineWidth = 2;
    roundRect(ctx, x + 1, thumbTop + 1, THUMB - 2, THUMB - 2, 14);
    ctx.stroke();
    const g = cropToContent(grid);
    const cell = Math.max(1, Math.floor((THUMB - 16) / Math.max(g.width, g.height)));
    const ox = x + Math.round((THUMB - g.width * cell) / 2), oy = thumbTop + Math.round((THUMB - g.height * cell) / 2);
    g.cells.forEach((code, n) => {
      if (!code) return;
      ctx.fillStyle = colorOf(code).hex;
      ctx.fillRect(ox + (n % g.width) * cell, oy + Math.floor(n / g.width) * cell, cell, cell);
    });
  });
  if (grids.length > THUMB_MAX) {
    ctx.fillStyle = '#6f6f6f';
    ctx.font = `34px ${FONT}`;
    ctx.fillText(`+${grids.length - THUMB_MAX}`, PAD + THUMB_MAX * (THUMB + THUMB_GAP) + 4, thumbTop + THUMB / 2 + 12);
  }

  ctx.fillStyle = '#e5e5e5';
  ctx.fillRect(PAD, tableTop - 24, WIDTH - PAD * 2, 2);

  const colW = (WIDTH - PAD * 2 - COL_GAP * (COLS - 1)) / COLS;
  total.rows.forEach((row, i) => {
    const x = PAD + (i % COLS) * (colW + COL_GAP), mid = tableTop + Math.floor(i / COLS) * ROW_H + ROW_H / 2;
    ctx.beginPath();
    ctx.arc(x + 22, mid, 21, 0, Math.PI * 2);
    ctx.fillStyle = colorOf(row.code).hex;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)'; // 白色、浅色的豆在白底上也看得出一个圈
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#1a1a1a';
    ctx.textAlign = 'left';
    ctx.font = `bold 34px ${FONT}`;
    ctx.fillText(row.code, x + 60, mid + 12);
    ctx.textAlign = 'right';
    ctx.font = `34px ${FONT}`;
    ctx.fillText(String(row.count), x + colW, mid + 12);
  });

  // 右下角：标志 + DouDou
  loadLogo();
  const base = height - PAD;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1a1a1a';
  ctx.font = `bold 30px ${FONT}`;
  ctx.fillText('DouDou', WIDTH - PAD, base - 8);
  if (logo) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(logo, WIDTH - PAD - ctx.measureText('DouDou').width - 10 - 44, base - 48, 44, 44);
  }
  return canvas;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
