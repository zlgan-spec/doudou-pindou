// 我的收藏：读写、校验、存不下、读不出来时不把原有的收藏盖掉
import { beforeEach, describe, expect, it, vi } from 'vitest';

const box = vi.hoisted(() => ({ data: new Map<string, string>(), failGet: false, failSet: false }));
vi.mock('@platform', () => ({
  platform: {
    storage: {
      getItem: (k: string) => { if (box.failGet) throw new Error('denied'); return box.data.has(k) ? box.data.get(k)! : null; },
      setItem: (k: string, v: string) => { if (box.failSet) throw new Error('quota'); box.data.set(k, v); },
      removeItem: (k: string) => { box.data.delete(k); },
    },
  },
}));
import { createPattern, deletePattern, deletePatterns, displayName, exportPatterns, getPattern, importPatterns, listPatterns, mergeStored, refreshPatterns, restorePatterns, subscribe, updatePattern } from '../src/ui/store';

const KEY = 'bead-patterns-v1';
const THUMB = 'data:image/png;base64,AAAA';
// 缩略图要画布：给一个只记宽高的假画布
vi.stubGlobal('document', {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => {} }),
    toDataURL: () => THUMB,
  }),
});

function grid(code: string | null = 'H7') {
  const cells: (string | null)[] = new Array(52 * 52).fill(null);
  cells[0] = code;
  return { width: 52, height: 52, cells };
}
const draft = (name: string) => ({ name, size: 'small' as const, style: 'sticker' as const, fullBoard: true, mirrored: false, grid: grid() });
const stored = () => JSON.parse(box.data.get(KEY) ?? '[]') as { id: string; name: string }[];

beforeEach(() => { box.data.clear(); box.failGet = false; box.failSet = false; });

describe('收藏的读写', () => {
  it('收藏、读出、改、删', () => {
    const changed = vi.fn();
    const off = subscribe(changed);
    const id = createPattern(draft('猫'))!;
    expect(id).toMatch(/^[\w-]{1,40}$/);
    expect(listPatterns().map(e => [e.id, e.name, e.thumb])).toEqual([[id, '猫', THUMB]]);
    expect(updatePattern(id, { name: '橘猫', grid: grid('A1') })).toBe(true);
    expect(getPattern(id)).toMatchObject({ name: '橘猫', grid: { cells: expect.arrayContaining(['A1']) } });
    deletePattern(id);
    expect(listPatterns()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(3);
    off();
  });

  it('最近改过的排前面；改一张不存在的不报错也不新建', () => {
    vi.useFakeTimers({ now: 1000 });
    const a = createPattern(draft('甲'))!;
    vi.setSystemTime(2000);
    const b = createPattern(draft('乙'))!;
    expect(listPatterns().map(e => e.id)).toEqual([b, a]);
    vi.setSystemTime(3000);
    updatePattern(a, { name: '甲改' });
    expect(listPatterns().map(e => e.id)).toEqual([a, b]);
    expect(updatePattern('no-such', { name: 'x' })).toBe(true);
    expect(stored().length).toBe(2);
    vi.useRealTimers();
  });

  it('一次取消几张，撤销时原样放回（id、时间不变，不重复放）', () => {
    const ids = ['甲', '乙', '丙'].map(n => createPattern(draft(n))!);
    const before = listPatterns();
    const gone = deletePatterns([ids[0], ids[2]]);
    expect(gone.map(e => e.name).sort()).toEqual(['丙', '甲']);
    expect(listPatterns().map(e => e.name)).toEqual(['乙']);
    expect(restorePatterns(gone)).toBe(true);
    expect(restorePatterns(gone)).toBe(true);
    expect(listPatterns().sort((x, y) => x.id.localeCompare(y.id))).toEqual(before.sort((x, y) => x.id.localeCompare(y.id)));
  });
});

describe('存不下', () => {
  it('收藏返回 null、修改返回 false，原来存着的一点不变', () => {
    const id = createPattern(draft('猫'))!;
    const was = box.data.get(KEY);
    box.failSet = true;
    expect(createPattern(draft('狗'))).toBeNull();
    expect(updatePattern(id, { name: '改名' })).toBe(false);
    expect(restorePatterns([{ ...listPatterns()[0], id: 'other-1' }])).toBe(false);
    expect(box.data.get(KEY)).toBe(was);
    box.failSet = false;
    expect(listPatterns().map(e => e.name)).toEqual(['猫']);
  });
});

describe('校验', () => {
  const ok = (id: string, extra: object = {}) => ({ id, ...draft(id), thumb: THUMB, createdAt: 1, updatedAt: 1, ...extra });

  it('不合格的条目整条不显示，不影响别的', () => {
    box.data.set(KEY, JSON.stringify([
      ok('good-1'),
      ok('bad id!'),
      ok('bad-code', { grid: { width: 1, height: 1, cells: ['<img src=x>'] } }),
      ok('bad-size', { grid: { width: 2, height: 2, cells: ['H7'] } }),
      ok('auto-saved', { starred: false }),
      null, 'text', 42,
      ok('good-2', { name: { evil: true }, thumb: 'javascript:alert(1)', tags: 'nope', libId: '../x', ref: 'http://x/y.png', createdAt: 'yesterday' }),
    ]));
    const list = listPatterns();
    expect(list.map(e => e.id).sort()).toEqual(['good-1', 'good-2']);
    expect(list.find(e => e.id === 'good-2')).toMatchObject({ name: '未命名', thumb: THUMB, libId: undefined, ref: undefined, createdAt: 0 });
  });

  it('校验不过的条目页面上不显示，但收藏、修改、取消、撤销之后都还原样存着', () => {
    const odd = ok('bad-code', { grid: { width: 1, height: 1, cells: ['ZZ99'] }, extra: { keep: 'me' } });
    const future = { id: 'from-newer', schema: 9, payload: [1, 2, 3] };
    box.data.set(KEY, JSON.stringify([ok('good-1'), odd, future, ok('auto-saved', { starred: false })]));
    expect(listPatterns().map(e => e.id)).toEqual(['good-1']);
    const kept = () => (JSON.parse(box.data.get(KEY)!) as { id: string }[]).filter(e => e.id === 'bad-code' || e.id === 'from-newer');
    const id = createPattern(draft('新的'))!;
    expect(kept()).toEqual([odd, future]);
    updatePattern(id, { name: '改名' });
    expect(kept()).toEqual([odd, future]);
    const gone = deletePatterns(['good-1']);
    expect(kept()).toEqual([odd, future]);
    restorePatterns(gone);
    deletePattern(id);
    expect(kept()).toEqual([odd, future]);
    expect(listPatterns().map(e => e.id)).toEqual(['good-1']);
    // 早期自动存的不算收藏，不留
    expect(stored().some(e => e.id === 'auto-saved')).toBe(false);
  });

  it('留着的条目和导入的备份同 id：以导入的好条目为准，不存两份', async () => {
    box.data.set(KEY, JSON.stringify([ok('good-1'), ok('bad-code', { grid: { width: 1, height: 1, cells: ['ZZ99'] } })]));
    await importPatterns(new File([JSON.stringify([ok('bad-code')])], 'b.json'));
    expect(stored().map(e => e.id).sort()).toEqual(['bad-code', 'good-1']);
    expect(listPatterns().map(e => e.id).sort()).toEqual(['bad-code', 'good-1']);
  });

  it('存着的内容读不懂（不是 JSON、不是列表）：当作没有收藏，但覆盖之前先留一份在旁边', () => {
    for (const raw of ['{"half": [1, 2', '{"version":2,"patterns":[]}', '"just text"']) {
      box.data.clear();
      box.data.set(KEY, raw);
      expect(listPatterns()).toEqual([]);
      expect(box.data.get(KEY)).toBe(raw); // 只是看，不会动它
      expect(createPattern(draft('新的'))).not.toBeNull();
      expect(box.data.get(`${KEY}-unreadable`)).toBe(raw);
      expect(stored().map(e => e.name)).toEqual(['新的']);
    }
  });

  it('留不下那一份（空间不够）也不能从此存不了', () => {
    box.data.set(KEY, 'not json');
    const real = box.data.set.bind(box.data);
    box.data.set = (k: string, v: string) => { if (k.endsWith('-unreadable')) throw new Error('quota'); return real(k, v); };
    try {
      expect(createPattern(draft('新的'))).not.toBeNull();
      expect(stored().map(e => e.name)).toEqual(['新的']);
    } finally {
      box.data.set = real;
    }
  });

  it('读的时候出错（存储被禁用）：不是没有收藏，这时候收藏、修改、删除都不往回写', () => {
    const id = createPattern(draft('猫'))!;
    const was = box.data.get(KEY);
    box.failGet = true;
    expect(listPatterns()).toEqual([]);
    expect(createPattern(draft('狗'))).toBeNull();
    expect(updatePattern(id, { name: '改名' })).toBe(true); // 读不到这张，当它不存在
    deletePattern(id);
    expect(deletePatterns([id])).toEqual([]);
    expect(restorePatterns([])).toBe(false);
    expect(box.data.get(KEY)).toBe(was);
    box.failGet = false;
    expect(listPatterns().map(e => e.name)).toEqual(['猫']);
  });
});

describe('平台存储晚一步才读出来：按 id 合并', () => {
  const entry = (id: string, name: string, updatedAt: number) => ({ id, ...draft(name), thumb: THUMB, createdAt: 1, updatedAt });
  const ids = (raw: string | null) => (JSON.parse(raw ?? '[]') as { id: string; name: string }[]).map(e => `${e.id}:${e.name}`).sort();

  it('这期间新做的图和原来的收藏都在；两边都有的留改得晚的', () => {
    const old = JSON.stringify([entry('a-1', '旧甲', 100), entry('b-1', '旧乙', 300)]);
    const now = JSON.stringify([entry('a-1', '新甲', 200), entry('b-1', '更旧的乙', 250), entry('c-1', '保护期间新做的', 400)]);
    expect(ids(mergeStored(old, now))).toEqual(['a-1:新甲', 'b-1:旧乙', 'c-1:保护期间新做的']);
  });

  it('页面上什么都没存、或存的读不懂：平台上那份一字不动', () => {
    const old = JSON.stringify([entry('a-1', '旧甲', 100)]);
    expect(mergeStored(old, null)).toBe(old);
    expect(mergeStored(old, 'not json')).toBe(old);
    expect(ids(mergeStored(old, '[]'))).toEqual(['a-1:旧甲']);
  });

  it('平台上那份读不懂：原样留着，不拿页面上的去盖', () => {
    expect(mergeStored('{"half": [1', JSON.stringify([entry('c-1', '新的', 1)]))).toBe('{"half": [1');
    expect(mergeStored('{"version":2}', '[]')).toBe('{"version":2}');
  });

  it('两边校验不过的条目都留着，同 id 的只留一份；合并出来的还能正常读', () => {
    const odd = { id: 'odd-1', grid: 'nope' };
    const old = JSON.stringify([entry('a-1', '旧甲', 100), odd, 42]);
    const now = JSON.stringify([entry('c-1', '新的', 400), odd]);
    const out = mergeStored(old, now)!;
    expect((JSON.parse(out) as unknown[]).filter(e => e === 42 || (e as { id?: string }).id === 'odd-1')).toEqual([odd, 42]);
    box.data.set(KEY, out);
    expect(listPatterns().map(e => e.name)).toEqual(['新的', '旧甲']);
  });

  it('合并后叫一声，开着的列表会重读', () => {
    const changed = vi.fn();
    const off = subscribe(changed);
    refreshPatterns();
    expect(changed).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('没起名的图纸', () => {
  it('卡片上写做的日期；起了名就写名字；存着的名字不变', () => {
    const at = new Date(2026, 11, 31, 9, 5).getTime();
    expect(displayName({ name: '未命名', createdAt: at })).toBe('12-31');
    expect(displayName({ name: '', createdAt: new Date(2026, 0, 2).getTime() })).toBe('01-02');
    expect(displayName({ name: '生日小狗', createdAt: at })).toBe('生日小狗');
    expect(displayName({ name: '未命名', createdAt: 0 })).toBe('未命名'); // 很早的收藏没记时间
    const id = createPattern(draft('未命名'))!;
    expect(getPattern(id)!.name).toBe('未命名');
  });
});

describe('备份', () => {
  it('导出再导入：一模一样的不算更新；改过的算更新；新的算新加；缩略图现算', async () => {
    const a = createPattern(draft('甲'))!;
    createPattern(draft('乙'));
    const backup = JSON.parse(await exportPatterns().text()) as { app: string; patterns: { id: string; name: string; thumb: string }[] };
    expect([backup.app, backup.patterns.length]).toEqual(['doudou', 2]);
    const asFile = (data: unknown) => new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' });
    expect(await importPatterns(asFile(backup))).toEqual({ added: 0, updated: 0 });
    backup.patterns.find(p => p.id === a)!.name = '甲改';
    backup.patterns.push({ ...backup.patterns[0], id: 'brand-new', thumb: 'data:image/png;base64,EVIL' });
    expect(await importPatterns(asFile(backup))).toEqual({ added: 1, updated: 1 });
    expect(getPattern(a)!.name).toBe('甲改');
    expect(getPattern('brand-new')!.thumb).toBe(THUMB);
    expect(listPatterns().length).toBe(3);
  });

  it('文件里没有图纸、文件太大、存不下都报错，收藏不变', async () => {
    createPattern(draft('甲'));
    const was = box.data.get(KEY);
    await expect(importPatterns(new File(['{"patterns":[{"id":"x"}]}'], 'b.json'))).rejects.toThrow('文件里没有图纸');
    await expect(importPatterns({ size: 10 * 1024 * 1024 + 1 } as File)).rejects.toThrow('文件太大');
    box.failSet = true;
    const one = { id: 'one-1', ...draft('一'), thumb: '', createdAt: 1, updatedAt: 1 };
    await expect(importPatterns(new File([JSON.stringify([one])], 'b.json'))).rejects.toThrow('浏览器空间不够');
    expect(box.data.get(KEY)).toBe(was);
  });
});

it('订阅的一方分得出「撤销取消收藏」和导入：只有撤销才说是放回来的', async () => {
  const id = createPattern(draft('甲'))!;
  const backup = JSON.stringify({ app: 'doudou', version: 1, patterns: listPatterns() });
  const seen: boolean[] = [];
  const gone = deletePatterns([id]);
  const off = subscribe(restored => seen.push(restored));
  expect(restorePatterns(gone)).toBe(true);
  deletePatterns([id]);
  await importPatterns(new File([backup], 'b.json'));
  off();
  expect(getPattern(id)).toBeTruthy();
  expect(seen).toEqual([true, false, false]);
});
