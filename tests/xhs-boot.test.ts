// 小工具启动（src/platform/xhs/boot.ts）：平台接口不回话、出错时，启动照样在有限时间内做完，并说一句收藏没读出来
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const hang = () => new Promise<never>(() => {});
const style = new Map<string, string>();
const classes = new Set<string>();

function stubPage(miniTool: Record<string, unknown> | null, launchOptions?: unknown) {
  vi.stubGlobal('window', {
    xhs: miniTool ? { miniTool, launchOptions } : undefined,
    innerHeight: 800,
    addEventListener() {},
    setTimeout,
    matchMedia: () => ({ matches: true }),
    location: { reload() {} },
  });
  vi.stubGlobal('document', {
    documentElement: { style: { setProperty: (k: string, v: string) => style.set(k, v) }, classList: { add: (c: string) => classes.add(c) } },
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
}

async function start() {
  const { boot } = await import('../src/platform/xhs/boot');
  const { onAlbumNote } = await import('../src/platform/xhs/album');
  let done = false;
  void boot().then(() => { done = true; });
  const notes: string[] = [];
  const subscribe = () => onAlbumNote(n => notes.push(n.text));
  return { isDone: () => done, notes, subscribe };
}

beforeEach(() => { vi.useFakeTimers(); style.clear(); classes.clear(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

test('平台正常：马上启动完，不多说话', async () => {
  const data = new Map<string, string>();
  stubPage({
    getStorage: async ({ key }: { key: string }) => ({ data: data.get(key) ?? null }),
    setStorage: async ({ key, data: d }: { key: string; data: string }) => { data.set(key, d); },
    removeStorage: async ({ key }: { key: string }) => { data.delete(key); },
    getWindowInfo: async () => ({ statusBarHeight: 44, menuButtons: { back: { bottom: 88 } } }),
  }, { miniToolEnv: { buildVersion: 9600001 } });
  const app = await start();
  await vi.advanceTimersByTimeAsync(50);
  expect(app.isDone()).toBe(true);
  app.subscribe();
  await vi.advanceTimersByTimeAsync(10);
  expect(app.notes).toEqual([]);
  expect(style.get('--top-inset')).toBe('96px');
  expect(classes.has('dark')).toBe(true);
});

test('三个平台接口都不回话：5 秒内启动完，提示收藏没读出来', async () => {
  stubPage({ getStorage: hang, setStorage: hang, removeStorage: hang, getWindowInfo: hang, getLaunchOptions: hang });
  const app = await start();
  await vi.advanceTimersByTimeAsync(1000);
  expect(app.isDone()).toBe(false);
  await vi.advanceTimersByTimeAsync(4000);
  expect(app.isDone()).toBe(true);
  app.subscribe(); // 页面这时才画出来、才开始听提示
  await vi.advanceTimersByTimeAsync(10);
  expect(app.notes).toEqual(['收藏没读出来，这次的改动不会保存。']);
  expect(style.get('--top-inset')).toBeTruthy(); // 先按估计值留了位置
});

test('只有窗口信息不回话：1.5 秒后不再等，收藏照常', async () => {
  stubPage({
    getStorage: async () => ({ data: null }), setStorage: async () => {}, removeStorage: async () => {}, getWindowInfo: hang,
  }, { miniToolEnv: { buildVersion: 9600001 } });
  const app = await start();
  await vi.advanceTimersByTimeAsync(1600);
  expect(app.isDone()).toBe(true);
  app.subscribe();
  await vi.advanceTimersByTimeAsync(10);
  expect(app.notes).toEqual([]);
});

test('平台对象一读就报错：照样启动完，提示收藏没读出来', async () => {
  stubPage(null);
  Object.defineProperty((window as unknown as { xhs?: unknown }), 'xhs', { get() { throw new Error('bridge not ready'); } });
  const app = await start();
  await vi.advanceTimersByTimeAsync(50);
  expect(app.isDone()).toBe(true);
  app.subscribe();
  await vi.advanceTimersByTimeAsync(10);
  expect(app.notes).toEqual(['收藏没读出来，这次的改动不会保存。']);
});

test('settled：按时做完是 true，超时和出错是 false', async () => {
  const { settled } = await import('../src/platform/xhs/boot');
  const results: boolean[] = [];
  void settled(Promise.resolve(1), 100).then(v => results.push(v));
  void settled(Promise.reject(new Error('x')), 100).then(v => results.push(v));
  void settled(hang(), 100).then(v => results.push(v));
  await vi.advanceTimersByTimeAsync(150);
  expect(results).toEqual([true, false, false]);
});

test('收藏晚一步才读出来：这期间新做的图和平台上原有的并在一起，草稿用页面上现在的', async () => {
  const PATTERNS = 'bead-patterns-v1';
  const cells: (string | null)[] = new Array(52 * 52).fill(null);
  cells[0] = 'H7';
  const entry = (id: string, name: string, updatedAt: number) => ({
    id, name, size: 'small', style: 'sticker', fullBoard: true, mirrored: false, grid: { width: 52, height: 52, cells },
    thumb: 'data:image/png;base64,AAAA', createdAt: 1, updatedAt,
  });
  const names = (raw: string | null | undefined) => (JSON.parse(raw ?? '[]') as { name: string }[]).map(e => e.name).sort();
  // 平台上存的是再包一层 JSON 的字符串
  const data = new Map<string, string>([[PATTERNS, JSON.stringify(JSON.stringify([entry('a-1', '原有的', 100)]))], ['bead-draft', JSON.stringify('old-draft')]]);
  const onPlatform = (key: string) => JSON.parse(data.get(key)!) as string;
  let up = false;
  stubPage({
    getStorage: ({ key }: { key: string }) => (up ? Promise.resolve({ data: data.get(key) ?? null }) : hang()), // 这里用不回话；直接报错也一样进保护，见下一个测试
    setStorage: async ({ key, data: d }: { key: string; data: string }) => { if (!up) throw new Error('not ready'); data.set(key, d); },
    removeStorage: async ({ key }: { key: string }) => { if (!up) throw new Error('not ready'); data.delete(key); },
    getWindowInfo: async () => ({ statusBarHeight: 44 }),
  }, { miniToolEnv: { buildVersion: 9600001 } });
  const app = await start();
  await vi.advanceTimersByTimeAsync(3100);
  expect(app.isDone()).toBe(true);
  app.subscribe();
  const { kv } = await import('../src/platform/xhs/kv');
  expect(kv.getItem(PATTERNS)).toBeNull();
  kv.setItem(PATTERNS, JSON.stringify([entry('c-1', '刚做的', 400)]));
  kv.setItem('bead-draft', 'new-draft');
  up = true;
  await vi.advanceTimersByTimeAsync(10000); // 等这一次读超时、下一次重读
  expect(names(kv.getItem(PATTERNS))).toEqual(['刚做的', '原有的']);
  expect(names(onPlatform(PATTERNS))).toEqual(['刚做的', '原有的']);
  expect(kv.getItem('bead-draft')).toBe('new-draft');
  expect(onPlatform('bead-draft')).toBe('new-draft');
  expect(app.notes).toContain('收藏读出来了。');
});

test('这次打开平台读取全都报错：提示收藏没读出来，照常收藏一张也不盖掉平台上原有的，下次打开都还在', async () => {
  const PATTERNS = 'bead-patterns-v1';
  const before = JSON.stringify(JSON.stringify([{ id: 'a-1', name: '原有的一' }, { id: 'a-2', name: '原有的二' }]));
  const data = new Map<string, string>([[PATTERNS, before]]);
  const tool = (broken: boolean) => ({
    getStorage: ({ key }: { key: string }) => (broken ? Promise.reject({ errMsg: 'getStorage:fail internal error' }) : Promise.resolve({ data: data.get(key) ?? null })),
    setStorage: async ({ key, data: d }: { key: string; data: string }) => { data.set(key, d); },
    removeStorage: async ({ key }: { key: string }) => { data.delete(key); },
    getWindowInfo: async () => ({ statusBarHeight: 44 }),
  });
  stubPage(tool(true), { miniToolEnv: { buildVersion: 9600001 } });
  const app = await start();
  await vi.advanceTimersByTimeAsync(3100);
  expect(app.isDone()).toBe(true);
  app.subscribe();
  await vi.advanceTimersByTimeAsync(10);
  expect(app.notes).toEqual(['收藏没读出来，这次的改动不会保存。']);
  const { kv, initStorage } = await import('../src/platform/xhs/kv');
  expect(kv.getItem(PATTERNS)).toBeNull();
  kv.setItem(PATTERNS, JSON.stringify([{ id: 'c-1', name: '刚收藏的' }]));
  await vi.advanceTimersByTimeAsync(60000);
  expect(data.get(PATTERNS)).toBe(before);
  // 下次打开，平台好了
  stubPage(tool(false), { miniToolEnv: { buildVersion: 9600001 } });
  await initStorage();
  expect(kv.getItem(PATTERNS)).toBe(JSON.parse(before));
});

test('开拼进度比收藏晚读出来：开着的图纸会收到通知，期间标的和原来的都在；没读出来时标了会说一句', async () => {
  const PROGRESS = 'bead-progress-v1';
  const wrap = (v: unknown) => JSON.stringify(JSON.stringify(v));
  const data = new Map<string, string>([[PROGRESS, wrap({ aaa: { done: ['A1', 'A4'], at: 5 } })]]);
  let hung = false;
  stubPage({
    getStorage: ({ key }: { key: string }) => {
      if (key === PROGRESS && !hung) { hung = true; return hang(); }
      return Promise.resolve({ data: data.get(key) ?? null });
    },
    setStorage: async ({ key, data: d }: { key: string; data: string }) => { data.set(key, d); },
    removeStorage: async ({ key }: { key: string }) => { data.delete(key); },
    getWindowInfo: async () => ({ statusBarHeight: 44 }),
  }, { miniToolEnv: { buildVersion: 9600001 } });
  const app = await start();
  await vi.advanceTimersByTimeAsync(3100);
  app.subscribe();
  const { kv } = await import('../src/platform/xhs/kv');
  const { subscribeProgress } = await import('../src/ui/beadProgress');
  let told = 0;
  subscribeProgress(() => { told++; });
  kv.setItem(PROGRESS, JSON.stringify({ aaa: { done: ['D6'], at: 9 } }));
  kv.setItem(PROGRESS, JSON.stringify({ aaa: { done: ['D6', 'E1'], at: 10 } }));
  await vi.advanceTimersByTimeAsync(10);
  expect(app.notes).toEqual(['开拼的进度还没读出来，现在标的可能存不下来。']);
  await vi.advanceTimersByTimeAsync(10000);
  expect(told).toBe(1);
  expect(JSON.parse(kv.getItem(PROGRESS)!).aaa.done).toEqual(['A1', 'A4', 'D6', 'E1']);
  expect(JSON.parse(JSON.parse(data.get(PROGRESS)!)).aaa.done).toEqual(['A1', 'A4', 'D6', 'E1']);
  expect(app.notes).toContain('开拼的进度读出来了。');
});
