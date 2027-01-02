// 成品图：能直接发出去的一张竖图（3:4，1080×1440）。暖灰底上放拼好的豆子，下面写名字和「豆板 · 色数 · 颗数」，右下角署名。
// 豆子的画法就是成品预览那一套（core/finished），这里只管排版；只读图纸，不改它。尺寸不随设备变。
import { SIZES, boardFor } from '../core/config';
import { FINISHED_BG, renderFinished } from '../core/finished';
import { contentBounds, legendOf, type Grid } from '../core/grid';
import { SHEET_FONT, sheetLogo, sheetLogoReady } from './sheet';

export const CARD_W = 1080;
export const CARD_H = 1440;
const MAX_W = 0.84; // 图案最宽占画面多少
const MAX_H = 0.7;
const TOP = 64; // 图案在这一段里上下居中，下面留给文字
const TEXT_TOP = 1180;
const INK = '#1a1a1a';
const SUB = '#55524c';

export interface CardLayout {
  /** 只画有豆子的那一块（图纸四周的空位不算） */
  piece: Grid;
  /** 每颗豆多少像素（整数，豆子不糊） */
  s: number;
  /** 成品那块图（连四周留给投影的一圈）贴在哪 */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 最左上那颗豆的左上角 */
  beadX: number;
  beadY: number;
}

/** 有豆子的那一块；空图纸返回 null */
function pieceOf(grid: Grid): Grid | null {
  const b = contentBounds(grid);
  if (!b) return null;
  const w = b.right - b.left + 1, h = b.bottom - b.top + 1;
  if (w === grid.width && h === grid.height) return grid;
  const cells: (string | null)[] = new Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells[y * w + x] = grid.cells[(b.top + y) * grid.width + b.left + x];
  return { width: w, height: h, cells };
}

/** 图案等比放进「宽 ≤ 84%、高 ≤ 70%」，在文字上面那一段里居中 */
export function finishedCardLayout(grid: Grid): CardLayout | null {
  const piece = pieceOf(grid);
  if (!piece) return null;
  const s = Math.max(2, Math.floor(Math.min((CARD_W * MAX_W) / (piece.width + 1.6), (CARD_H * MAX_H) / (piece.height + 1.6))));
  const pad = Math.ceil(s * 0.8); // 和 renderFinished 留的边一样
  const w = piece.width * s + pad * 2, h = piece.height * s + pad * 2;
  const x = Math.round((CARD_W - w) / 2), y = Math.round(TOP + (TEXT_TOP - TOP - h) / 2);
  return { piece, s, x, y, w, h, beadX: x + pad, beadY: y + pad };
}

const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

/** 图上那行规格：78×78 · 14 色 · 3,456 颗（和大图详情里的数一样，都按整张图纸算） */
export function finishedSpec(grid: Grid): string {
  const legend = legendOf(grid);
  const board = boardFor(grid.width, grid.height);
  const beads = legend.reduce((n, l) => n + l.count, 0);
  return `${board ? SIZES[board].label : `${grid.width}×${grid.height}`} · ${legend.length} 色 · ${thousands(beads)} 颗`;
}

/** 名字太长：先缩字号，缩到底还放不下就截断加省略号 */
function fitText(ctx: CanvasRenderingContext2D, text: string, room: number, size: number, min: number, weight: string): string {
  let px = size;
  ctx.font = `${weight}${px}px ${SHEET_FONT}`;
  while (px > min && ctx.measureText(text).width > room) {
    px -= 2;
    ctx.font = `${weight}${px}px ${SHEET_FONT}`;
  }
  if (ctx.measureText(text).width <= room) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > room) chars.pop();
  return `${chars.join('')}…`;
}

export function renderFinishedCard(grid: Grid, options: { title?: string } = {}, canvas: HTMLCanvasElement = document.createElement('canvas')): HTMLCanvasElement {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = FINISHED_BG;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const L = finishedCardLayout(grid);
  if (L) {
    const img = renderFinished(L.piece, L.s); // 底色就是 FINISHED_BG，直接贴上去没有接缝
    ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), L.x, L.y);
  }
  const left = Math.round((CARD_W * (1 - MAX_W)) / 2), right = CARD_W - left, room = right - left;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const name = options.title?.trim();
  if (name && name !== '未命名') {
    ctx.fillStyle = INK;
    ctx.fillText(fitText(ctx, name, room, 46, 30, 'bold '), left, 1262);
  }
  ctx.fillStyle = SUB;
  ctx.fillText(fitText(ctx, finishedSpec(grid), room, 30, 20, ''), left, 1318);
  // 右下角署名：标志 + 「DouDou 拼豆图纸」，图被转存了也知道出处
  void sheetLogoReady();
  const brand = 'DouDou 拼豆图纸';
  ctx.font = `bold 28px ${SHEET_FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'right';
  ctx.fillText(brand, right, 1384);
  const logo = sheetLogo();
  if (logo) ctx.drawImage(logo, Math.round(right - ctx.measureText(brand).width - 44), 1384 - 30, 36, 36);
  return canvas;
}
