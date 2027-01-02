// 开拼的进度：按图纸记、互不影响、取消收藏一起删、只留最近 200 张、坏数据当没有
import { beforeEach, describe, expect, it, vi } from 'vitest';

const box = vi.hoisted(() => ({ data: new Map<string, string>(), failSet: false }));
vi.mock('@platform', () => ({
  platform: {
    storage: {
      getItem: (k: string) => (box.data.has(k) ? box.data.get(k)! : null),
      setItem: (k: string, v: string) => { if (box.failSet) throw new Error('quota'); box.data.set(k, v); },
      removeItem: (k: string) => { box.data.delete(k); },
    },
  },
}));
import { dropProgress, loadProgress, mergeProgress, saveProgress } from '../src/ui/beadProgress';
import { createPattern, deletePattern, deletePatterns, getPattern, restorePatterns } from '../src/ui/store';

const KEY = 'bead-progress-v1';
vi.stubGlobal('document', {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => {} }),
    toDataURL: () => 'data:image/png;base64,AAAA',
  }),
});
const draft = (name: string) => {
  const cells: (string | null)[] = new Array(52 * 52).fill(null);
  cells[0] = 'H7';
  return { name, size: 'small' as const, style: 'sticker' as const, fullBoard: true, mirrored: false, grid: { width: 52, height: 52, cells } };
};

beforeEach(() => { box.data.clear(); box.failSet = false; });

describe('开拼的进度', () => {
  it('存了再读（等于刷新后）还是那几个；两张图纸互不影响', () => {
    saveProgress('a-1', ['H2', 'H7', 'F15']);
    saveProgress('b-1', ['A1']);
    expect(loadProgress('a-1')).toEqual(['H2', 'H7', 'F15']);
    expect(loadProgress('b-1')).toEqual(['A1']);
    expect(loadProgress('never')).toEqual([]);
    saveProgress('a-1', ['H2']);
    expect(loadProgress('a-1')).toEqual(['H2']);
    expect(loadProgress('b-1')).toEqual(['A1']);
  });

  it('清空（重来）后不占位置；全清空连 key 都不留', () => {
    saveProgress('a-1', ['H2']);
    saveProgress('b-1', ['A1']);
    saveProgress('a-1', []);
    expect(Object.keys(JSON.parse(box.data.get(KEY)!))).toEqual(['b-1']);
    saveProgress('b-1', []);
    expect(box.data.has(KEY)).toBe(false);
    saveProgress('c-1', []); // 本来就没有：不写
    expect(box.data.has(KEY)).toBe(false);
  });

  it('取消收藏再撤销：进度跟着图纸回来', () => {
    const a = createPattern(draft('甲'))!;
    saveProgress(a, ['H7', 'A1']);
    const gone = deletePatterns([a]);
    expect(loadProgress(a)).toEqual([]);
    expect(restorePatterns(gone)).toBe(true);
    expect(loadProgress(a)).toEqual(['H7', 'A1']);
  });

  it('两份进度并起来：各张图纸都留，同一张的色号也并起来（没读出来时标的，不能把原来的挤掉）', () => {
    const stored = JSON.stringify({ a: { done: ['A1'], at: 1 }, b: { done: ['B1', 'B3'], at: 2 } });
    const now = JSON.stringify({ b: { done: ['B2', 'B1'], at: 5 }, c: { done: ['C1'], at: 7 } });
    expect(JSON.parse(mergeProgress(stored, now))).toEqual({ a: { done: ['A1'], at: 1 }, b: { done: ['B1', 'B3', 'B2'], at: 5 }, c: { done: ['C1'], at: 7 } });
    expect(JSON.parse(mergeProgress(stored, null))).toEqual(JSON.parse(stored));
  });

  it('取消收藏时进度一起删，图纸数据本身不带进度', () => {
    const a = createPattern(draft('甲'))!, b = createPattern(draft('乙'))!, c = createPattern(draft('丙'))!;
    for (const id of [a, b, c]) saveProgress(id, ['H7']);
    expect(Object.keys(getPattern(a)!)).not.toContain('done');
    expect(box.data.get('bead-patterns-v1')).not.toContain('"done"');
    deletePattern(a);
    expect(loadProgress(a)).toEqual([]);
    expect(loadProgress(b)).toEqual(['H7']);
    deletePatterns([b, 'no-such']);
    expect(Object.keys(JSON.parse(box.data.get(KEY)!))).toEqual([c]);
    dropProgress(['no-such']);
    expect(loadProgress(c)).toEqual(['H7']);
  });

  it('最多留 200 张，超了丢最久没动的', () => {
    vi.useFakeTimers({ now: 1000 });
    for (let i = 0; i < 203; i++) {
      vi.setSystemTime(1000 + i);
      saveProgress(`p-${i}`, ['H7']);
    }
    const ids = Object.keys(JSON.parse(box.data.get(KEY)!));
    expect(ids.length).toBe(200);
    expect(ids).not.toContain('p-0');
    expect(ids).not.toContain('p-2');
    expect(ids).toContain('p-3');
    expect(ids).toContain('p-202');
    vi.useRealTimers();
  });

  it('存着的内容坏了、存不下：都不报错，当没有进度', () => {
    for (const raw of ['not json', '[1,2]', '"text"', '{"a-1":{"done":"H7"},"bad id!":{"done":["H7"]},"b-1":{"done":["H7",5,null]}}']) {
      box.data.set(KEY, raw);
      expect(loadProgress('a-1')).toEqual([]);
    }
    expect(loadProgress('b-1')).toEqual(['H7']);
    box.failSet = true;
    expect(() => saveProgress('z-1', ['H7'])).not.toThrow();
  });
});
