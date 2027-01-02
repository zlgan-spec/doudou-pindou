// 小素材：从一张合图里按位置框裁出一个、把几个素材排到一块板上、把几张图纸的色号加起来。
// 都只搬格子，不缩放、不旋转、不重新取色：裁出来的每一格 = 原图对应位置那一格。
import { contentBounds, createGrid, legendOf, type Grid, type LegendItem } from './grid';

/** 位置框：左上角 + 宽高，单位是格 */
export interface Box { x: number; y: number; w: number; h: number }

/** 按位置框裁出一块；框伸到图外的部分是空格 */
export function cropBox(grid: Grid, box: Box): Grid {
  const out = createGrid(box.w, box.h);
  for (let y = 0; y < box.h; y++) {
    const sy = box.y + y;
    if (sy < 0 || sy >= grid.height) continue;
    for (let x = 0; x < box.w; x++) {
      const sx = box.x + x;
      if (sx >= 0 && sx < grid.width) out.cells[y * box.w + x] = grid.cells[sy * grid.width + sx];
    }
  }
  return out;
}

/** 有豆子的那一块在图里的位置框；全空返回 null */
export function contentBox(grid: Grid): Box | null {
  const b = contentBounds(grid);
  return b ? { x: b.left, y: b.top, w: b.right - b.left + 1, h: b.bottom - b.top + 1 } : null;
}

/** 裁掉四周的空格，只留有豆子的那块；全空的原样返回 */
export function cropToContent(grid: Grid): Grid {
  const box = contentBox(grid);
  return box ? cropBox(grid, box) : grid;
}

/** 把素材放到 side×side 的画框正中（偏左上取整，和 placeOnBoard 一样）；比画框大返回 null */
export function centerOn(sprite: Grid, side: number): Grid | null {
  if (sprite.width > side || sprite.height > side) return null;
  const out = createGrid(side, side);
  const ox = Math.floor((side - sprite.width) / 2), oy = Math.floor((side - sprite.height) / 2);
  for (let y = 0; y < sprite.height; y++) for (let x = 0; x < sprite.width; x++) out.cells[(oy + y) * side + ox + x] = sprite.cells[y * sprite.width + x];
  return out;
}

/** 几张图纸合起来要备的豆：每个色号的颗数相加，排法同 legendOf（用量多的在前，一样多按色号） */
export function mergeLegends(grids: readonly Grid[]): LegendItem[] {
  const counts = new Map<string, number>();
  for (const g of grids) for (const { code, count } of legendOf(g)) counts.set(code, (counts.get(code) ?? 0) + count);
  return [...counts]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code, 'en', { numeric: true }));
}

export interface Packed {
  /** 用的是哪块板（每边几颗） */
  side: number;
  grid: Grid;
  /** 每个素材放在板上哪里，顺序同传进来的 */
  at: Box[];
}

/** 排板时素材之间空几格 */
export const PACK_GAP = 2;

/**
 * 把几个素材排到放得下的最小一块板上（和图纸库里合图的排法一样）：
 * 按高度从高到矮，一行行从左到右放，素材之间空 gap 格；同一行底边对齐，每一行水平居中，整块在板上居中。
 * 一行最多放多宽会影响整块的形状：每块板把能用的行宽都试一遍，取整块最接近方形的（四个 16 格的素材排成 2×2，不是 3 + 1）。
 * 素材先裁掉四周的空格；哪块板都放不下返回 null
 */
export function packSprites(sprites: readonly Grid[], boards: readonly number[] = [52, 78, 104], gap = PACK_GAP): Packed | null {
  const tight = sprites.map(cropToContent);
  if (!tight.length) return null;
  // 高的在前；一样高的照选的先后
  const order = tight.map((_, i) => i).sort((a, b) => tight[b].height - tight[a].height || a - b);
  const widest = Math.max(...tight.map(s => s.width));
  for (const side of boards) {
    let best: { rows: number[][]; width: number; height: number } | null = null;
    for (let limit = widest; limit <= side; limit++) {
      const rows: number[][] = [];
      let used = 0;
      for (const i of order) {
        const w = tight[i].width;
        if (rows.length && used + gap + w <= limit) { rows[rows.length - 1].push(i); used += gap + w; } else { rows.push([i]); used = w; }
      }
      const width = Math.max(...rows.map(r => rowWidth(r, tight, gap)));
      const height = rows.reduce((n, r) => n + tight[r[0]].height, 0) + gap * (rows.length - 1); // 每行第一个最高
      if (width > side || height > side) continue;
      const span = Math.max(width, height), bestSpan = best ? Math.max(best.width, best.height) : Infinity;
      if (span < bestSpan || (span === bestSpan && rows.length < best!.rows.length)) best = { rows, width, height };
    }
    if (!best) continue;
    const grid = createGrid(side, side);
    const at: Box[] = new Array(tight.length);
    let y = Math.floor((side - best.height) / 2);
    for (const row of best.rows) {
      const rowH = tight[row[0]].height;
      let x = Math.floor((side - rowWidth(row, tight, gap)) / 2);
      for (const i of row) {
        const s = tight[i], top = y + rowH - s.height;
        for (let sy = 0; sy < s.height; sy++) for (let sx = 0; sx < s.width; sx++) grid.cells[(top + sy) * side + x + sx] = s.cells[sy * s.width + sx];
        at[i] = { x, y: top, w: s.width, h: s.height };
        x += s.width + gap;
      }
      y += rowH + gap;
    }
    return { side, grid, at };
  }
  return null;
}

function rowWidth(row: readonly number[], sprites: readonly Grid[], gap: number): number {
  return row.reduce((n, i) => n + sprites[i].width, 0) + gap * (row.length - 1);
}
