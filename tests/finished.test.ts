import { describe, expect, it } from 'vitest';
import { finishedScale, renderFinished } from '../src/core/finished';
import type { Grid } from '../src/core/grid';
import { colorOf } from '../src/core/palette';

const grid = (rows: string[], map: Record<string, string>): Grid => ({ width: rows[0].length, height: rows.length, cells: rows.join('').split('').map(c => (c === '.' ? null : map[c])) });

describe('成品预览', () => {
  it('大小按豆子算，四周留一圈；不改原图纸', () => {
    const g = grid(['AA', 'AB'], { A: 'A6', B: 'H7' });
    const before = g.cells.slice();
    const img = renderFinished(g, 10);
    expect(img.width).toBe(2 * 10 + 2 * 8);
    expect(img.height).toBe(img.width);
    expect(g.cells).toEqual(before);
  });
  it('大片同色的地方是这个颜色（不是背景、不发白）', () => {
    const g = grid(['AAAAA', 'AAAAA', 'AAAAA', 'AAAAA', 'AAAAA'], { A: 'A6' });
    const s = 12, img = renderFinished(g, s);
    const pad = (img.width - 5 * s) / 2;
    // 两颗豆中间（不是孔）
    const x = pad + 2 * s, y = pad + 2.5 * s, i = (y * img.width + x) * 4;
    const hex = colorOf('A6').hex;
    const want = [1, 3, 5].map(k => parseInt(hex.slice(k, k + 2), 16));
    for (let k = 0; k < 3; k++) expect(Math.abs(img.data[i + k] - want[k])).toBeLessThan(30);
  });
  it('每颗豆的像素大小：整张放进给定宽度，4–24 像素', () => {
    expect(finishedScale({ width: 100, height: 100, cells: [] }, 2000)).toBe(19);
    expect(finishedScale({ width: 10, height: 10, cells: [] }, 2000)).toBe(24);
    expect(finishedScale({ width: 500, height: 100, cells: [] }, 1000)).toBe(4);
  });
});
