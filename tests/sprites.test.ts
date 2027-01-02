// 小素材的三件事：按位置框裁、几个排到一块板上、几张图纸的色号加起来。都只搬格子，前后逐格一样
import { describe, expect, it } from 'vitest';
import { beadCount, createGrid, legendOf, type Grid } from '../src/core/grid';
import { centerOn, contentBox, cropBox, cropToContent, mergeLegends, packSprites, PACK_GAP } from '../src/core/sprites';
import { beadTotal, beadTotalText } from '../src/render/beadList';

/** w×h 的实心块，四个角各一个不同的色号（排错、翻转了能看出来） */
function block(w: number, h: number, fill = 'H7'): Grid {
  const g = createGrid(w, h);
  g.cells.fill(fill);
  g.cells[0] = 'A1'; g.cells[w - 1] = 'A2'; g.cells[(h - 1) * w] = 'A3'; g.cells[h * w - 1] = 'A4';
  return g;
}
const same = (a: Grid, b: Grid) => a.width === b.width && a.height === b.height && a.cells.every((c, i) => c === b.cells[i]);

describe('裁素材', () => {
  it('按位置框裁出来的每一格 = 原图对应位置那一格；伸到图外的是空格', () => {
    const g = createGrid(4, 3);
    g.cells = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4'];
    expect(cropBox(g, { x: 1, y: 1, w: 2, h: 2 }).cells).toEqual(['B2', 'B3', 'C2', 'C3']);
    expect(cropBox(g, { x: 3, y: 2, w: 2, h: 2 }).cells).toEqual(['C4', null, null, null]);
  });

  it('裁掉四周的空格、居中放到画框里，图案不变', () => {
    const board = centerOn(block(5, 3), 20)!;
    expect(contentBox(board)).toEqual({ x: 7, y: 8, w: 5, h: 3 });
    expect(same(cropToContent(board), block(5, 3))).toBe(true);
    expect(centerOn(block(21, 3), 20)).toBeNull();
  });
});

describe('排板', () => {
  const squares = (n: number) => Array.from({ length: n }, () => block(16, 16));

  it('依次试 52、78、104，用第一个放得下的：16 格的素材 9 个以内 52 板，16 个以内 78 板，25 个以内 104 板，再多放不下', () => {
    const side = (n: number) => packSprites(squares(n))?.side ?? null;
    expect([1, 4, 9, 10, 16, 17, 25, 26].map(side)).toEqual([52, 52, 52, 78, 78, 104, 104, null]);
  });

  it('四个 16 格的素材排成 2×2（整块接近方形），不是 3 + 1', () => {
    const p = packSprites(squares(4))!;
    expect(new Set(p.at.map(b => b.x)).size).toBe(2);
    expect(new Set(p.at.map(b => b.y)).size).toBe(2);
  });

  it('每个素材逐格等于原素材，都在板内，两两至少隔 2 格；颗数和色号 = 各素材之和', () => {
    const sprites = [block(14, 29, 'F11'), block(16, 16, 'C12'), block(9, 9, 'A6'), block(30, 31, 'G8'), block(16, 15, 'H2'), block(12, 20, 'B8'), block(34, 41, 'D10')];
    for (let n = 1; n <= sprites.length; n++) {
      const list = sprites.slice(0, n);
      const p = packSprites(list)!;
      expect(p.grid.width).toBe(p.side);
      p.at.forEach((b, i) => {
        expect(same(cropBox(p.grid, b), list[i]), `第 ${i} 个`).toBe(true);
        expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= p.side && b.y + b.h <= p.side).toBe(true);
      });
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = p.at[i], b = p.at[j];
        const dx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), dy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
        expect(Math.max(dx, dy), `${i} 和 ${j}`).toBeGreaterThanOrEqual(PACK_GAP);
      }
      expect(beadCount(p.grid)).toBe(list.reduce((s, g) => s + beadCount(g), 0));
      expect(legendOf(p.grid)).toEqual(mergeLegends(list));
    }
  });

  it('整块在板上居中，同一行底边对齐；素材带着四周的空格传进来也一样', () => {
    const tall = block(10, 20), short = block(10, 8);
    const p = packSprites([centerOn(short, 52)!, centerOn(tall, 52)!])!;
    const [s, t] = p.at;
    expect(s.y + s.h).toBe(t.y + t.h);
    const box = contentBox(p.grid)!;
    expect([box.x, box.y]).toEqual([Math.floor((52 - box.w) / 2), Math.floor((52 - box.h) / 2)]);
  });

  it('一个都没有、或者有一个比 104 板还大：返回 null', () => {
    expect(packSprites([])).toBeNull();
    expect(packSprites([block(105, 4)])).toBeNull();
  });
});

describe('备豆清单', () => {
  const a = createGrid(3, 1), b = createGrid(2, 2), c = createGrid(2, 1);
  a.cells = ['H7', 'H7', 'A1'];
  b.cells = ['H7', 'F15', null, 'A1'];
  c.cells = ['M5', 'A1'];

  it('每个色号的颗数 = 各张之和，色数 = 各张色号的并集，多的在前', () => {
    expect(mergeLegends([a, b, c])).toEqual([{ code: 'A1', count: 3 }, { code: 'H7', count: 3 }, { code: 'F15', count: 1 }, { code: 'M5', count: 1 }]);
    expect(mergeLegends([a])).toEqual(legendOf(a));
  });

  it('合计一行、复制的文字和表是同一份数：行数 = 色数 + 1', () => {
    const total = beadTotal([a, b, c], '张');
    expect(total.summary).toBe('3 张 · 4 色 · 8 颗');
    expect(total.beads).toBe(total.rows.reduce((n, r) => n + r.count, 0));
    expect(beadTotalText(total).split('\n')).toEqual(['备豆清单（3 张 · 4 色 · 8 颗）', 'A1 3', 'H7 3', 'F15 1', 'M5 1']);
    const big = createGrid(52, 52);
    big.cells.fill('H2');
    expect(beadTotal([big], '个').summary).toBe('1 个 · 1 色 · 2,704 颗');
  });
});
