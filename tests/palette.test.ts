// 色值表校验：221 色齐全、没有两个色号共用一个颜色、和 2026-12-25 核对过的色卡（tests/mard-221.csv）逐色一致
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hexToLab } from '../src/core/color';
import { AUTO_PALETTE, colorOf, isValidCode, nearest, PALETTE } from '../src/core/palette';
import { MARD_COLORS } from '../src/core/palette-data';
import { generatePattern } from '../src/core/pipeline';

const SERIES: Record<string, number> = { A: 26, B: 32, C: 29, D: 26, E: 24, F: 25, G: 21, H: 23, M: 15 };

describe('MARD 221 色值表', () => {
  it('9 个系列 221 色，按顺序一个不缺', () => {
    const want = Object.entries(SERIES).flatMap(([s, n]) => Array.from({ length: n }, (_, i) => `${s}${i + 1}`));
    expect(want.length).toBe(221);
    expect(MARD_COLORS.map(([code]) => code)).toEqual(want);
  });
  it('都是六位大写 Hex，没有两个色号同色', () => {
    expect(MARD_COLORS.filter(([, hex]) => !/^#[0-9A-F]{6}$/.test(hex))).toEqual([]);
    expect(new Set(MARD_COLORS.map(([, hex]) => hex)).size).toBe(221);
  });
  it('和核对过的色卡逐色一致', () => {
    const rows = readFileSync(new URL('./mard-221.csv', import.meta.url), 'utf8').trim().split('\n').slice(1).map(l => l.split(','));
    expect(MARD_COLORS.map(c => [...c])).toEqual(rows);
  });
});

describe('H1 不自动选', () => {
  it('色卡里还有 H1，手动选得到；自动选色的范围只少了它', () => {
    expect(isValidCode('H1')).toBe(true);
    expect(PALETTE.filter(c => !AUTO_PALETTE.includes(c)).map(c => c.code)).toEqual(['H1']);
  });
  it('就算颜色和 H1 一模一样，也配成别的色号', () => {
    expect(nearest(hexToLab(colorOf('H1').hex)).code).not.toBe('H1');
  });
  it('整张 H1 灰的图，照片、卡通、像素画三条路径都不出 H1', () => {
    const size = 120, data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) data.set((i % size) < size / 2 ? [226, 226, 226, 255] : [200, 40, 40, 255], i * 4);
    const image = { width: size, height: size, data };
    for (const kind of ['photo', 'flat', 'pixel'] as const) {
      const grid = generatePattern({ image, mask: null, kind }, { size: 'small', style: 'sticker' });
      expect(grid.cells.filter(Boolean).length, kind).toBeGreaterThan(0);
      expect(grid.cells.includes('H1'), kind).toBe(false);
    }
  });
});
