// 草稿：只存一张，新的盖旧的；一周前的不再提；读出来的走和导入图纸一样的校验；存不下、读不出都不报错
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const box = vi.hoisted(() => ({ data: new Map<string, string>(), fail: false }));
vi.mock('@platform', () => ({
  platform: {
    storage: {
      getItem: (k: string) => { if (box.fail) throw new Error('denied'); return box.data.has(k) ? box.data.get(k)! : null; },
      setItem: (k: string, v: string) => { if (box.fail) throw new Error('quota'); box.data.set(k, v); },
      removeItem: (k: string) => { if (box.fail) throw new Error('denied'); box.data.delete(k); },
    },
  },
}));
import { clearDraft, loadDraft, saveDraft } from '../src/ui/draft';

const KEY = 'bead-draft';
const DAY = 24 * 3600 * 1000;
function pattern(name: string) {
  const cells: (string | null)[] = new Array(52 * 52).fill(null);
  cells[5] = 'H7';
  return { name, size: 'small' as const, style: 'sticker' as const, fullBoard: true, mirrored: true, grid: { width: 52, height: 52, cells } };
}

beforeEach(() => { box.data.clear(); box.fail = false; vi.useFakeTimers({ now: 10 * DAY }); });
afterEach(() => { vi.useRealTimers(); });

describe('草稿', () => {
  it('存了能读回来，带上保存时间和原图文件名；新的盖旧的；清掉就没有', () => {
    expect(loadDraft()).toBeNull();
    saveDraft({ ...pattern('第一张'), ref: 'cat-1.png' });
    saveDraft({ ...pattern('第二张'), ref: 'cat-2.png' });
    expect(loadDraft()).toEqual({ ...pattern('第二张'), savedAt: 10 * DAY, ref: 'cat-2.png' });
    expect(box.data.size).toBe(1);
    clearDraft();
    expect(loadDraft()).toBeNull();
    expect(box.data.has(KEY)).toBe(false);
  });

  it('正好一周还在，过了一周不再提', () => {
    saveDraft(pattern('旧的'));
    vi.setSystemTime(17 * DAY);
    expect(loadDraft()?.name).toBe('旧的');
    vi.setSystemTime(17 * DAY + 1);
    expect(loadDraft()).toBeNull();
  });

  it('存着的内容不合格就当没有：不是 JSON、没有保存时间、色号不认识、原图文件名带路径', () => {
    const put = (v: unknown) => box.data.set(KEY, typeof v === 'string' ? v : JSON.stringify(v));
    put('{"half":');
    expect(loadDraft()).toBeNull();
    put(pattern('没有时间'));
    expect(loadDraft()).toBeNull();
    put({ ...pattern('坏色号'), savedAt: 10 * DAY, grid: { width: 1, height: 1, cells: ['ZZ9'] } });
    expect(loadDraft()).toBeNull();
    put({ ...pattern('带路径'), savedAt: 10 * DAY, ref: '../../etc/passwd.png' });
    expect(loadDraft()).toEqual({ ...pattern('带路径'), savedAt: 10 * DAY });
    put({ ...pattern('x'), name: { evil: 1 }, savedAt: 10 * DAY });
    expect(loadDraft()?.name).toBe('未命名');
  });

  it('存储出错时存、读、清都不抛错', () => {
    saveDraft(pattern('在的'));
    box.fail = true;
    expect(() => saveDraft(pattern('存不下'))).not.toThrow();
    expect(loadDraft()).toBeNull();
    expect(() => clearDraft()).not.toThrow();
    box.fail = false;
    expect(loadDraft()?.name).toBe('在的');
  });
});
