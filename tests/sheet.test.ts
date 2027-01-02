// 导出的图纸：整张的尺寸、表头（名字、规格）、色卡区的排法。没有真画布，用一个只记下画了什么的假画布量版式
import { describe, expect, it } from 'vitest';
import { PALETTE } from '../src/core/palette';
import type { Grid } from '../src/core/grid';
import { cleanName } from '../src/ui/pngData';
import { boardName, cellSizeFor, hitCell, hitLegend, renderSheet, renderSheetDiff, sheetLayout } from '../src/render/sheet';

interface Drawn { text: string; x: number; y: number; font: string; size: number; width: number }
/** 假画布：汉字按一个字宽、其余按 0.6 个字宽量（比真字体只宽不窄） */
function fakeCanvas(wide = 1) {
  const texts: Drawn[] = [];
  const cards: { x: number; y: number; w: number; h: number }[] = [];
  let rect: number[] = [];
  const noop = () => {};
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', textAlign: '', textBaseline: '', lineWidth: 1, imageSmoothingEnabled: true,
    measureText(t: string) {
      const size = Number(/(\d+)px/.exec(this.font)![1]);
      return { width: [...t].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.6), 0) * wide };
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y, font: this.font, size: Number(/(\d+)px/.exec(this.font)![1]), width: this.measureText(text).width });
    },
    // 色卡是圆角卡片：moveTo 起点 + 四个 arcTo，从里面能还原出卡片的位置和大小
    moveTo(x: number, y: number) { rect = [x, y]; },
    arcTo(x1: number, y1: number, x2: number, y2: number) { rect.push(x1, y1, x2, y2); },
    closePath() {
      if (rect.length !== 18) return;
      const xs = rect.filter((_, i) => i % 2 === 0), ys = rect.filter((_, i) => i % 2 === 1);
      cards.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    },
    setTransform: noop, fillRect: noop, strokeRect: noop, drawImage: noop, save: noop, restore: noop, beginPath: noop,
    lineTo: noop, stroke: noop, rect: noop, clip: noop, fill: noop,
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, texts, cards };
}

/** side×side（或 w×h）的图纸，前 colors 个色号各放一格 */
function gridOf(w: number, h = w, colors = 3): Grid {
  const cells: (string | null)[] = new Array(w * h).fill(null);
  for (let i = 0; i < colors; i++) cells[i] = PALETTE[i].code;
  return { width: w, height: h, cells };
}

describe('整张的尺寸', () => {
  it('52 板每格 36 像素，更大的板 32 像素', () => {
    expect([cellSizeFor(52), cellSizeFor(78), cellSizeFor(104), cellSizeFor(208)]).toEqual([36, 32, 32, 32]);
  });

  it('52×52：宽 = 格子 + 两边坐标条 + 两边留白，高 = 表头 + 格子 + 坐标条 + 一行色卡', () => {
    const L = sheetLayout(gridOf(52));
    expect(L).toMatchObject({ cell: 36, gridX: 63, gridY: 117, width: 1998, legendTop: 2052, height: 2164, cardW: 76, cardH: 83, gap: 13, perRow: 21, band: 0 });
    expect(L.width).toBe(L.gridX + 52 * L.cell + L.axis + L.pad);
  });

  it('104×104：宽 3510，没有板号条', () => {
    const L = sheetLayout(gridOf(104));
    expect([L.cell, L.width, L.band]).toEqual([32, 26 + 30 + 104 * 32 + 30 + 26, 0]);
  });

  it('几块板拼的大图：坐标条外面多一条写板号，板名竖着用字母、横着用数字', () => {
    const one = sheetLayout(gridOf(104)), two = sheetLayout(gridOf(208, 104));
    expect(two.band).toBeGreaterThan(0);
    expect(two.gridX - one.gridX).toBe(two.band);
    expect(two.gridY - one.gridY).toBe(two.band);
    expect([boardName(0, 0), boardName(0, 1), boardName(1, 0), boardName(2, 4)]).toEqual(['A1', 'A2', 'B1', 'C5']);
  });

  it('画布像素 = 版式尺寸 × 倍数；只画一块时 = 那一块 × 倍数', () => {
    const grid = gridOf(52), L = sheetLayout(grid);
    const full = fakeCanvas();
    renderSheet(grid, { scale: 2 }, full.canvas);
    expect([full.canvas.width, full.canvas.height]).toEqual([L.width * 2, L.height * 2]);
    const part = fakeCanvas();
    renderSheet(grid, { scale: 1.5, region: { x: 100, y: 50, w: 400, h: 300 } }, part.canvas);
    expect([part.canvas.width, part.canvas.height]).toEqual([600, 450]);
  });
});

describe('表头', () => {
  const grid = gridOf(52);
  const header = (options: Parameters<typeof renderSheet>[1], wide = 1) => {
    const c = fakeCanvas(wide);
    renderSheet(grid, options, c.canvas);
    const L = sheetLayout(grid);
    return { L, texts: c.texts.filter(t => t.y < L.gridY - L.axis) };
  };

  it('写「DouDou / 名字」和「共 N 颗 · 豆板」；镜像版写在规格前面', () => {
    const { texts } = header({ title: '小猫', mirrored: true });
    expect(texts.map(t => t.text)).toEqual(['DouDou', ' / ', '小猫', '镜像版 · 共 3 颗 · 52×52 豆板']);
  });

  it('没起名、叫「未命名」、只有空格的都只写 DouDou', () => {
    for (const title of [undefined, '未命名', '   ']) {
      expect(header({ title }).texts.map(t => t.text)).toEqual(['DouDou', '共 3 颗 · 52×52 豆板']);
    }
  });

  it('名字最长 60 个字（存的时候就截断）；60 个汉字在最小的 52 板上表头也不出界，规格文字不用缩小', () => {
    const title = cleanName('拼'.repeat(200));
    expect(title.length).toBe(60);
    const { L, texts } = header({ title, mirrored: true });
    const spec = texts[texts.length - 1];
    expect(spec.text).toContain('豆板');
    expect(spec.size).toBe(Math.round(L.cell * 0.42));
    for (const t of texts) expect(t.x + t.width, t.text.slice(0, 6)).toBeLessThanOrEqual(L.width - L.pad);
    for (let i = 1; i < texts.length; i++) expect(texts[i].x).toBeGreaterThanOrEqual(texts[i - 1].x + texts[i - 1].width);
  });

  it('实在放不下时规格文字缩小到正好放下，最小 10 像素', () => {
    const fits = header({ title: '拼'.repeat(60) }, 1.2);
    const spec = fits.texts[fits.texts.length - 1];
    expect(spec.size).toBeLessThan(Math.round(fits.L.cell * 0.42));
    expect(spec.size).toBeGreaterThanOrEqual(10);
    expect(spec.x + spec.width).toBeLessThanOrEqual(fits.L.width - fits.L.pad);
    const tiny = header({ title: '拼'.repeat(60) }, 3);
    expect(tiny.texts[tiny.texts.length - 1].size).toBe(10);
  });
});

describe('色卡区', () => {
  it('一个色号一张卡，按一行 perRow 张从左到右、从上到下排，都在图纸范围里，互不重叠', () => {
    const grid = gridOf(52, 52, 30), L = sheetLayout(grid);
    const c = fakeCanvas();
    renderSheet(grid, {}, c.canvas);
    const cards = c.cards.filter((_, i) => i % 2 === 0); // 每张卡描两遍：一遍裁剪上色，一遍描边
    expect(cards.length).toBe(30);
    expect(L.perRow).toBe(21);
    cards.forEach((card, i) => {
      expect([card.w, card.h]).toEqual([L.cardW, L.cardH]);
      expect([card.x, card.y]).toEqual([L.pad + (i % 21) * (L.cardW + L.gap), L.legendTop + Math.floor(i / 21) * (L.cardH + L.gap)]);
      expect(card.x + card.w).toBeLessThanOrEqual(L.width - L.pad);
      expect(card.y + card.h).toBeLessThanOrEqual(L.height - L.pad);
    });
    expect(L.legendTop).toBeGreaterThan(L.gridY + 52 * L.cell + L.axis);
  });

  it('色卡多一行，图纸高一行；色卡上写色号和颗数', () => {
    const one = sheetLayout(gridOf(52, 52, 21)), two = sheetLayout(gridOf(52, 52, 22));
    expect(two.height - one.height).toBe(one.cardH + one.gap);
    const grid = gridOf(52, 52, 2);
    grid.cells[10] = PALETTE[0].code;
    const c = fakeCanvas();
    renderSheet(grid, {}, c.canvas);
    const L = sheetLayout(grid);
    const legend = c.texts.filter(t => t.y > L.legendTop).map(t => t.text);
    expect(legend).toEqual([PALETTE[0].code, '2', PALETTE[1].code, '1']);
  });

  it('点在第几张色卡、第几格上', () => {
    const grid = gridOf(52, 52, 30), L = sheetLayout(grid);
    const center = (i: number): [number, number] => [L.pad + (i % L.perRow) * (L.cardW + L.gap) + L.cardW / 2, L.legendTop + Math.floor(i / L.perRow) * (L.cardH + L.gap) + L.cardH / 2];
    expect([0, 20, 21, 29].map(i => hitLegend(grid, ...center(i)))).toEqual([0, 20, 21, 29]);
    expect(hitLegend(grid, L.pad + L.cardW + L.gap / 2, L.legendTop + 5)).toBe(-1); // 两张卡之间
    expect(hitLegend(grid, ...center(29).map((v, k) => (k ? v : v + L.cardW + L.gap)) as [number, number])).toBe(-1); // 最后一张后面的空位
    expect(hitLegend(grid, 5, 5)).toBe(-1);
    expect(hitCell(grid, L.gridX + 0.5 * L.cell, L.gridY + 0.5 * L.cell)).toEqual([0, 0]);
    expect(hitCell(grid, L.gridX + 51.5 * L.cell, L.gridY + 51.5 * L.cell)).toEqual([51, 51]);
    expect(hitCell(grid, L.gridX - 1, L.gridY + 5)).toBeNull();
    expect(hitCell(grid, L.gridX + 52 * L.cell + 1, L.gridY + 5)).toBeNull();
  });
});

describe('只重画改过的格子', () => {
  it('改几格可以局部重画；尺寸变了、色卡行数变了、改动超过四分之一都要整张重画', () => {
    const prev = gridOf(52), c = fakeCanvas();
    renderSheet(prev, {}, c.canvas);
    const next = { ...prev, cells: prev.cells.slice() };
    next.cells[100] = PALETTE[5].code;
    expect(renderSheetDiff(prev, next, {}, c.canvas)).toBe(true);
    expect(renderSheetDiff(prev, gridOf(78), {}, c.canvas)).toBe(false);
    expect(renderSheetDiff(prev, gridOf(52, 52, 22), {}, c.canvas)).toBe(false);
    const many = { ...prev, cells: prev.cells.map((cell, i) => (i % 3 === 0 ? PALETTE[7].code : cell)) };
    expect(renderSheetDiff(prev, many, {}, c.canvas)).toBe(false);
  });
});
