// 成品图（能直接发出去的竖图）：固定 1080×1440，图案放进「宽 ≤ 84%、高 ≤ 70%」，图上的名字和规格；豆子的位置和颜色对得上图纸
import { describe, expect, it } from 'vitest';
import { renderFinished } from '../src/core/finished';
import type { Grid } from '../src/core/grid';
import { colorOf } from '../src/core/palette';
import { CARD_H, CARD_W, finishedCardLayout, finishedSpec, renderFinishedCard } from '../src/render/finishedCard';
import { finishedFileName, saveRequest } from '../src/ui/saveFinished';

/** w×h 的图纸，[x0,y0]–[x1,y1] 这一块按色号轮着铺 */
function gridOf(w: number, h: number, box: [number, number, number, number], codes = ['A6', 'H7', 'F5']): Grid {
  const cells: (string | null)[] = new Array(w * h).fill(null);
  for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) cells[y * w + x] = codes[(x + y) % codes.length];
  return { width: w, height: h, cells };
}

interface Drawn { text: string; x: number; y: number; align: string; size: number }
function fakeCanvas() {
  const texts: Drawn[] = [];
  const images: { x: number; y: number; w: number; h: number }[] = [];
  const fills: string[] = [];
  const ctx = {
    font: '', fillStyle: '', textAlign: 'left', textBaseline: '',
    measureText(t: string) {
      const size = Number(/(\d+)px/.exec(this.font)![1]);
      return { width: [...t].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.6), 0) };
    },
    fillText(text: string, x: number, y: number) { texts.push({ text, x, y, align: this.textAlign, size: Number(/(\d+)px/.exec(this.font)![1]) }); },
    fillRect() { fills.push(this.fillStyle); },
    putImageData(img: { width: number; height: number }, x: number, y: number) { images.push({ x, y, w: img.width, h: img.height }); },
    drawImage() {},
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,CARD' } as unknown as HTMLCanvasElement;
  return { canvas, texts, images, fills };
}
(globalThis as unknown as { ImageData: unknown }).ImageData = class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} };

describe('成品图的版式', () => {
  it('固定 1080×1440（3:4），不随图纸大小变', () => {
    for (const g of [gridOf(52, 52, [10, 10, 30, 30]), gridOf(104, 104, [0, 0, 103, 103]), gridOf(208, 104, [0, 0, 207, 103])]) {
      const { canvas, fills } = fakeCanvas();
      renderFinishedCard(g, {}, canvas);
      expect([canvas.width, canvas.height]).toEqual([1080, 1440]);
      expect(fills[0]).toBe('#eeebe5');
    }
    expect([CARD_W, CARD_H]).toEqual([1080, 1440]);
  });

  it('图案等比放进宽 ≤ 84%、高 ≤ 70%，左右居中，整块在文字上面', () => {
    const cases = [gridOf(52, 52, [0, 0, 51, 51]), gridOf(104, 104, [0, 0, 103, 103]), gridOf(52, 52, [20, 5, 27, 46]), gridOf(104, 52, [2, 20, 100, 28]), gridOf(312, 208, [0, 0, 311, 207]), gridOf(52, 52, [25, 25, 25, 25])];
    for (const g of cases) {
      const L = finishedCardLayout(g)!;
      expect(L.w).toBeLessThanOrEqual(CARD_W * 0.84);
      expect(L.h).toBeLessThanOrEqual(CARD_H * 0.7);
      expect(Math.abs(L.x * 2 + L.w - CARD_W)).toBeLessThanOrEqual(1);
      expect(L.y).toBeGreaterThanOrEqual(40);
      expect(L.y + L.h).toBeLessThanOrEqual(1190); // 名字那一行从 1216 往下
      expect(Number.isInteger(L.s)).toBe(true);
      // 再大一个像素就放不下了（除非到了最小 2）：没有白白画小
      const s1 = L.s + 1;
      expect((L.piece.width + 1.6) * s1 > CARD_W * 0.84 || (L.piece.height + 1.6) * s1 > CARD_H * 0.7).toBe(true);
    }
  });

  it('只画有豆子的那一块：图纸四周的空位不占画面；空图纸不画豆子也不报错', () => {
    const L = finishedCardLayout(gridOf(52, 52, [20, 10, 29, 19]))!;
    expect([L.piece.width, L.piece.height]).toEqual([10, 10]);
    expect(L.s).toBe(78); // 907 / 11.6
    expect(finishedCardLayout({ width: 52, height: 52, cells: new Array(2704).fill(null) })).toBeNull();
    const { canvas, images, texts } = fakeCanvas();
    renderFinishedCard({ width: 52, height: 52, cells: new Array(2704).fill(null) }, { title: '空的' }, canvas);
    expect(images).toEqual([]);
    expect(texts.map(t => t.text)).toContain('52×52 · 0 色 · 0 颗');
  });

  it('贴上去的那块就是成品预览画的那张，位置和版式里算的一样', () => {
    const g = gridOf(52, 52, [5, 5, 40, 30]);
    const L = finishedCardLayout(g)!;
    const { canvas, images } = fakeCanvas();
    renderFinishedCard(g, {}, canvas);
    const img = renderFinished(L.piece, L.s);
    expect(images).toEqual([{ x: L.x, y: L.y, w: img.width, h: img.height }]);
    expect([L.w, L.h]).toEqual([img.width, img.height]);
  });

  it('抽 3 颗豆：成品图上那颗豆的颜色就是图纸对应格子的色号', () => {
    const g = gridOf(52, 52, [10, 12, 33, 40]);
    const L = finishedCardLayout(g)!;
    const img = renderFinished(L.piece, L.s);
    for (const [gx, gy] of [[10, 12], [21, 30], [33, 40]]) {
      const code = g.cells[gy * 52 + gx]!;
      const want = [1, 3, 5].map(k => parseInt(colorOf(code).hex.slice(k, k + 2), 16));
      // 这颗豆在整张图上的位置：豆心往右下偏 0.3 颗（避开中间的孔）
      const px = Math.round(L.beadX + (gx - 10 + 0.8) * L.s), py = Math.round(L.beadY + (gy - 12 + 0.8) * L.s);
      const i = ((py - L.y) * img.width + (px - L.x)) * 4;
      for (let k = 0; k < 3; k++) expect(Math.abs(img.data[i + k] - want[k])).toBeLessThan(40);
    }
  });
});

describe('图上的字', () => {
  it('规格：豆板 · 色数 · 颗数，按整张图纸算，颗数带千分位', () => {
    expect(finishedSpec(gridOf(78, 78, [0, 0, 71, 47]))).toBe('78×78 · 3 色 · 3,456 颗');
    expect(finishedSpec(gridOf(52, 52, [0, 0, 9, 9], ['H7']))).toBe('52×52 · 1 色 · 100 颗');
    expect(finishedSpec(gridOf(208, 104, [0, 0, 207, 103]))).toBe('208×104 · 3 色 · 21,632 颗');
  });

  it('起了名：名字一行、规格一行，左对齐同一条边；右下角署名', () => {
    const { canvas, texts } = fakeCanvas();
    renderFinishedCard(gridOf(78, 78, [0, 0, 71, 47]), { title: ' 生日小狗 ' }, canvas);
    expect(texts.map(t => t.text)).toEqual(['生日小狗', '78×78 · 3 色 · 3,456 颗', 'DouDou 拼豆图纸']);
    const [name, spec, brand] = texts;
    expect(name.x).toBe(spec.x);
    expect(name.x).toBe(Math.round(CARD_W * 0.08));
    expect(name.y).toBeLessThan(spec.y);
    expect(spec.y).toBeLessThan(brand.y);
    expect(brand.align).toBe('right');
    expect(brand.x).toBe(CARD_W - name.x);
    expect(brand.y).toBeLessThan(CARD_H - 40);
  });

  it('没起名（空、「未命名」）：不写名字那行', () => {
    for (const title of [undefined, '', '  ', '未命名']) {
      const { canvas, texts } = fakeCanvas();
      renderFinishedCard(gridOf(52, 52, [0, 0, 9, 9]), { title }, canvas);
      expect(texts.map(t => t.text)).toEqual(['52×52 · 3 色 · 100 颗', 'DouDou 拼豆图纸']);
    }
  });

  it('名字很长：先缩字号，还放不下就截断加省略号，不画出右边', () => {
    const { canvas, texts } = fakeCanvas();
    renderFinishedCard(gridOf(52, 52, [0, 0, 9, 9]), { title: '名'.repeat(60) }, canvas);
    const name = texts[0];
    expect(name.text.endsWith('…')).toBe(true);
    expect(name.size).toBe(30);
    expect(name.x + [...name.text].length * name.size).toBeLessThanOrEqual(CARD_W - name.x + name.size);
  });
});

describe('保存键存哪一种', () => {
  const sheet = { grid: gridOf(52, 52, [0, 0, 9, 9]), name: '小猫', mirrored: false };
  const sheets = (codes: boolean) => [{ name: 'sheet.png', url: `data:sheet;codes=${codes}` }, { name: 'A1.png', url: 'data:a1' }];
  const realDoc = (globalThis as { document?: unknown }).document;
  const withCanvas = <T>(fn: () => T): T => {
    (globalThis as { document?: unknown }).document = { createElement: () => fakeCanvas().canvas };
    try { return fn(); } finally { (globalThis as { document?: unknown }).document = realDoc; }
  };

  it('看成品关着：存图纸，画法原样交出去（和以前逐字节相同）；发笔记另带成品图', () => {
    const req = saveRequest(sheet, false, '小猫', sheets);
    expect(req.kind).toBe('sheet');
    expect(req.build).toBe(sheets);
    expect(req.fileName).toMatch(/^DouDou_小猫_\d{8}\.png$/);
    expect(withCanvas(() => req.other!())).toEqual(['data:image/png;base64,CARD']);
  });

  it('看成品开着：存的是一张成品图，文件名带「_成品」；发笔记另带图纸（总览 + 分板）', () => {
    const req = saveRequest(sheet, true, '小猫', sheets);
    expect(req.kind).toBe('finished');
    expect(req.fileName).toMatch(/^DouDou_小猫_\d{8}_成品\.png$/);
    expect(withCanvas(() => req.build(true))).toEqual([{ name: req.fileName, url: 'data:image/png;base64,CARD' }]);
    expect(req.other!()).toEqual(['data:sheet;codes=true', 'data:a1']);
    expect(finishedFileName('', true)).toMatch(/_镜像版_成品\.png$/);
  });
});
