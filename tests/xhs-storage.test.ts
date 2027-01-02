// 小工具的平台存储：写到一半断掉不丢数据、平台不回话不卡启动、没读出来不当成没存过
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { initStorage, kv, storageIdle, unavailableKeys, type StorageEvents } from '../src/platform/xhs/kv';

const KEY = 'bead-patterns-v1';
const CHUNK = 16; // 测试里一段只切 16 个字符，几十个字符的值就要分好几段，「第几步断掉」才穷举得过来
const ALL_KEYS = ['bead-theme', 'bead-draft', 'bead-copied-color', 'bead-patterns-v1', 'bead-list-collapsed', 'doudou-guide-v2', 'bead-ref-window-v2', 'bead-progress-v1'];

/** 断在第 at 次平台调用：lost 报错且没生效；applied 报错但其实生效了；dead-* 从这次起再也不回话（小工具被关掉），before / after 是这次生效没有 */
type Mode = 'lost' | 'applied' | 'dead-before' | 'dead-after';
const MODES: Mode[] = ['lost', 'applied', 'dead-before', 'dead-after'];

class Fake {
  calls = 0;
  sets = 0;
  removes = 0;
  fault: { at: number; mode: Mode } | null = null;
  dead = false;
  /** 单条和总量上限（字节），0 = 不限 */
  maxItem = 0;
  quota = 0;
  died: Promise<void>;
  private die!: () => void;
  constructor(public store: Map<string, string>) {
    this.died = new Promise(resolve => { this.die = resolve; });
  }
  private step<T>(apply: () => T): Promise<T> {
    if (this.dead) return new Promise(() => {});
    const n = ++this.calls;
    const f = this.fault;
    if (f && n === f.at) {
      if (f.mode === 'lost') return Promise.reject(new Error('fail'));
      if (f.mode === 'applied') { apply(); return Promise.reject(new Error('fail')); }
      if (f.mode === 'dead-after') apply();
      this.dead = true;
      this.die();
      return new Promise(() => {});
    }
    try { return Promise.resolve(apply()); } catch (e) { return Promise.reject(e); }
  }
  tool = {
    getStorage: ({ key }: { key: string }): Promise<unknown> => this.step(() => ({ data: this.store.has(key) ? this.store.get(key)! : null })),
    setStorage: ({ key, data }: { key: string; data: string }): Promise<unknown> => this.step(() => {
      this.sets++;
      const size = (s: string) => new TextEncoder().encode(s).length;
      if (this.maxItem && size(data) > this.maxItem) throw new Error('item too large');
      if (this.quota) {
        let total = size(data);
        this.store.forEach((v, k) => { if (k !== key) total += size(v); });
        if (total > this.quota) throw new Error('quota exceeded');
      }
      this.store.set(key, data);
    }),
    removeStorage: ({ key }: { key: string }): Promise<unknown> => this.step(() => { this.removes++; this.store.delete(key); }),
  };
}

function install(tool: unknown, buildVersion: number | null = 9510000): void {
  vi.stubGlobal('window', { xhs: { ...(buildVersion ? { launchOptions: { miniToolEnv: { buildVersion } } } : {}), miniTool: tool } });
}

/** 打开一次小工具：读完平台存储 */
async function open(store: Map<string, string>, on?: StorageEvents | ((key: string) => void)): Promise<Fake> {
  const fake = new Fake(store);
  install(fake.tool);
  await initStorage(on, CHUNK);
  fake.calls = 0;
  return fake;
}
const reopenAndRead = async (store: Map<string, string>) => { await open(store); return kv.getItem(KEY); };

// ---- 几种起点 ----
const text = (seed: string, len: number) => Array.from({ length: len }, (_, i) => seed[i % seed.length] + (i % 7)).join('').slice(0, len);
const A = 'small-A', B = 'small-B!';
const L3 = text('abcde', 40), L3b = text('vwxyz', 40), L5 = text('mnopq', 70), FINAL = text('HIJKL', 55);

async function savedByNew(value: string): Promise<Map<string, string>> {
  const store = new Map<string, string>();
  await open(store);
  kv.setItem(KEY, value);
  await storageIdle();
  return store;
}
const oldSingle = (value: string) => new Map([[KEY, JSON.stringify(value)]]);
function oldChunked(value: string): Map<string, string> {
  const store = new Map<string, string>();
  const n = Math.ceil(value.length / CHUNK);
  for (let i = 0; i < n; i++) store.set(`${KEY}#${i}`, JSON.stringify(value.slice(i * CHUNK, (i + 1) * CHUNK)));
  store.set(`${KEY}#n`, JSON.stringify(String(n)));
  return store;
}

/** 平台上除了「现在这份值」用到的 key 之外还剩什么（没人指着的段、旧版段数记录） */
function leftovers(store: Map<string, string>): string[] {
  const used = new Set<string>();
  const main = store.get(KEY);
  if (main != null) {
    used.add(KEY);
    const m = /^\u0001parts:([01]):(\d+):/.exec(JSON.parse(main) as string);
    if (m) for (let i = 0; i < Number(m[2]); i++) used.add(m[1] === '1' ? `${KEY}#b${i}` : `${KEY}#${i}`);
  }
  return [...store.keys()].filter(k => k.startsWith(KEY) && !used.has(k));
}

interface Case { name: string; seed: () => Promise<Map<string, string>> | Map<string, string>; old: string | null; next: string | null }
const CASES: Case[] = [
  { name: '没存过 → 小值', seed: () => new Map(), old: null, next: A },
  { name: '没存过 → 大值', seed: () => new Map(), old: null, next: L3 },
  { name: '小值 → 小值', seed: () => savedByNew(A), old: A, next: B },
  { name: '小值 → 大值', seed: () => savedByNew(A), old: A, next: L3 },
  { name: '大值 → 小值', seed: () => savedByNew(L3), old: L3, next: A },
  { name: '大值 → 更大', seed: () => savedByNew(L3), old: L3, next: L5 },
  { name: '大值 → 变小但仍分段', seed: () => savedByNew(L5), old: L5, next: L3 },
  { name: '大值 → 同样大小换内容', seed: () => savedByNew(L3), old: L3, next: L3b },
  { name: '小值 → 删除', seed: () => savedByNew(A), old: A, next: null },
  { name: '大值 → 删除', seed: () => savedByNew(L3), old: L3, next: null },
  { name: '旧版单 key → 小值', seed: () => oldSingle(A), old: A, next: B },
  { name: '旧版单 key → 大值', seed: () => oldSingle(A), old: A, next: L3 },
  { name: '旧版单 key → 删除', seed: () => oldSingle(A), old: A, next: null },
  { name: '旧版分段 → 小值', seed: () => oldChunked(L3), old: L3, next: A },
  { name: '旧版分段 → 大值', seed: () => oldChunked(L3), old: L3, next: L5 },
  { name: '旧版分段 → 同样大小换内容', seed: () => oldChunked(L3), old: L3, next: L3b },
  { name: '旧版分段 → 删除', seed: () => oldChunked(L3), old: L3, next: null },
];
const change = (next: string | null) => (next == null ? kv.removeItem(KEY) : kv.setItem(KEY, next));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('写到一半断掉', () => {
  // 断过之后平台上的样子（去重），留给下一组：从这些「脏」起点再写一次、再断一次
  const dirty = new Map<string, { store: Map<string, string>; value: string | null }>();

  test.each(CASES)('$name：断在任何一步，重新打开读到的都是完整的旧值或新值', async c => {
    const seed = await c.seed();
    expect(await reopenAndRead(new Map(seed))).toBe(c.old);

    // 不出错时一共几次平台调用
    const clean = new Map(seed);
    const dry = await open(clean);
    change(c.next);
    await storageIdle();
    const total = dry.calls;
    expect(await reopenAndRead(clean)).toBe(c.next);
    expect(leftovers(clean)).toEqual([]);

    for (let at = 1; at <= total; at++) {
      for (const mode of MODES) {
        const store = new Map(seed);
        const fake = await open(store);
        fake.fault = { at, mode };
        change(c.next);
        await (mode.startsWith('dead') ? fake.died : storageIdle());
        const value = await reopenAndRead(store);
        expect([c.old, c.next], `断在第 ${at} 步（${mode}）`).toContain(value);
        dirty.set(JSON.stringify([...store]), { store: new Map(store), value });

        // 断过以后正常再存一次：读到新存的，之前留下的零碎都清干净
        kv.setItem(KEY, FINAL);
        await storageIdle();
        expect(await reopenAndRead(store), `断在第 ${at} 步（${mode}）之后再存`).toBe(FINAL);
        expect(leftovers(store), `断在第 ${at} 步（${mode}）之后再存`).toEqual([]);
      }
    }
  });

  test.each(CASES)('$name：平台报错后不重新打开、接着存，再断在任何一步，读到的也是完整的一份', async c => {
    const seed = await c.seed();
    const dry = await open(new Map(seed));
    change(c.next);
    await storageIdle();
    const total = dry.calls;
    for (let at = 1; at <= total; at++) {
      for (const mode of ['lost', 'applied'] as Mode[]) {
        /** 第一次写在第 at 步报错，接着存 FINAL（可以再断在第 j 步） */
        const run = async (again?: { at: number; mode: Mode }) => {
          const store = new Map(seed);
          const fake = await open(store);
          fake.fault = { at, mode };
          change(c.next);
          await storageIdle();
          fake.calls = 0;
          fake.fault = again || null;
          kv.setItem(KEY, FINAL);
          await (again ? fake.died : storageIdle());
          return { store, calls: fake.calls };
        };
        const done = await run();
        expect(await reopenAndRead(done.store), `第 ${at} 步报错（${mode}）后接着存`).toBe(FINAL);
        expect(leftovers(done.store), `第 ${at} 步报错（${mode}）后接着存`).toEqual([]);
        for (let j = 1; j <= done.calls; j++) {
          for (const mode2 of ['dead-before', 'dead-after'] as Mode[]) {
            const { store } = await run({ at: j, mode: mode2 });
            expect([c.old, c.next, FINAL], `第 ${at} 步报错（${mode}）后接着存，又断在第 ${j} 步（${mode2}）`).toContain(await reopenAndRead(store));
          }
        }
      }
    }
  });

  test('从断过的状态出发再写、再断：读到的仍是完整的旧值或新值，零碎不越积越多', async () => {
    expect(dirty.size).toBeGreaterThan(20);
    let most = 0;
    for (const { store: seed, value: old } of dirty.values()) {
      for (const next of [B, L5, null]) {
        const clean = new Map(seed);
        const dry = await open(clean);
        change(next);
        await storageIdle();
        const total = dry.calls;
        for (let at = 1; at <= total; at++) {
          for (const mode of MODES) {
            const store = new Map(seed);
            const fake = await open(store);
            fake.fault = { at, mode };
            change(next);
            await (mode.startsWith('dead') ? fake.died : storageIdle());
            expect([old, next]).toContain(await reopenAndRead(store));
            most = Math.max(most, leftovers(store).length);
          }
        }
      }
    }
    // 两组段名各最多留下一份最大的值那么多段（70 字符 = 5 段），外加一条旧版段数记录
    expect(most).toBeLessThanOrEqual(2 * 5 + 1);
  });
});

describe('旧版格式', () => {
  test('单 key、分段都原样读出；写一次之后换成新格式，旧版的 key 不留', async () => {
    const emoji = `开头😀${text('甲乙丙丁', 50)}"引号"\\反斜杠\n换行`;
    for (const value of [A, L5, emoji, '']) {
      expect(await reopenAndRead(oldSingle(value))).toBe(value);
      const store = oldChunked(value || 'x');
      expect(await reopenAndRead(store)).toBe(value || 'x');
      kv.setItem(KEY, `${value}!`);
      await storageIdle();
      expect(await reopenAndRead(store)).toBe(`${value}!`);
      expect(leftovers(store)).toEqual([]);
    }
  });

  test('旧版写到一半断掉留下的（段不全）读成没存过，之后能正常存', async () => {
    const store = oldChunked(L3);
    store.delete(`${KEY}#0`);
    expect(await reopenAndRead(store)).toBeNull();
    expect(unavailableKeys()).toEqual([]);
    kv.setItem(KEY, L5);
    await storageIdle();
    expect(await reopenAndRead(store)).toBe(L5);
    expect(leftovers(store)).toEqual([]);
  });

  test('换格式换到一半（两种都在）：以新的为准，删除后旧的不会冒出来', async () => {
    const store = oldChunked(L3);
    store.set(KEY, JSON.stringify(A));
    expect(await reopenAndRead(store)).toBe(A);
    kv.removeItem(KEY);
    await storageIdle();
    expect(await reopenAndRead(store)).toBeNull();
    expect(leftovers(store)).toEqual([]);
  });
});

describe('平台调用次数', () => {
  // 1.17.0 的写法：小值 = 读段数 + 写 key；分段 = 读段数 + 删旧段 M + 删段数 + 删 key + 写新段 N + 写段数；删除 = 读段数 + 删旧段 M + 删段数 + 删 key
  const before = { small: 2, large: (n: number, m: number) => n + m + 4, remove: (m: number) => m + 3 };

  test('每次保存的调用次数不超过原来的两倍', async () => {
    const store = new Map<string, string>();
    const fake = await open(store);
    const count = async (next: string | null) => { fake.calls = 0; change(next); await storageIdle(); return fake.calls; };
    expect(await count(A)).toBe(3); // 这次打开后第一次写：先探两组段名里有没有零碎（2 次读），再写
    expect(await count(B)).toBe(1);
    expect(await count(L3)).toBe(3 + 1); // 3 段 + 条子
    expect(await count(L5)).toBe(5 + 1 + 3); // 5 段 + 条子 + 删旧的 3 段
    expect(await count(L3)).toBe(3 + 1 + 5);
    expect(await count(A)).toBe(1 + 3);
    expect(await count(L3)).toBe(3 + 1);
    expect(await count(null)).toBe(1 + 3);
    expect(3).toBeLessThanOrEqual(before.small * 2);
    expect(5 + 1 + 3).toBeLessThanOrEqual(before.large(5, 3));
    expect(1 + 3).toBeLessThanOrEqual(before.remove(3));
  });

  test('连着改几次：排着队的只写最后一次，最后存下的是最后那个值', async () => {
    const store = new Map<string, string>();
    const fake = await open(store);
    for (const v of [A, L3, B, L5, L3b]) kv.setItem(KEY, v);
    kv.setItem('bead-draft', 'draft-1');
    kv.setItem('bead-draft', 'draft-2');
    expect(kv.getItem(KEY)).toBe(L3b);
    await storageIdle();
    expect(fake.sets).toBeLessThanOrEqual(1 + 3 + 1 + 1); // 第一次写小值 A，其余并成一次：3 段 + 条子；草稿一次
    expect(leftovers(store)).toEqual([]);
    await open(store);
    expect(kv.getItem(KEY)).toBe(L3b);
    expect(kv.getItem('bead-draft')).toBe('draft-2');
  });

  test('平台回得慢、先发的后到也不会乱：同一个 key 上一次调用没回话不发下一次', async () => {
    const store = new Map<string, string>();
    const fake = new Fake(store);
    let inFlight = 0, overlap = false, delay = 50;
    const slow = <T>(run: () => Promise<T>) => {
      if (inFlight++) overlap = true;
      const wait = (delay = Math.max(1, delay - 3)); // 越后面的调用回得越快
      return new Promise<T>((resolve, reject) => { setTimeout(() => { inFlight--; run().then(resolve, reject); }, wait); });
    };
    install({
      getStorage: (o: { key: string }) => slow(() => fake.tool.getStorage(o)),
      setStorage: (o: { key: string; data: string }) => (o.key.startsWith(KEY) ? slow(() => fake.tool.setStorage(o)) : fake.tool.setStorage(o)),
      removeStorage: (o: { key: string }) => slow(() => fake.tool.removeStorage(o)),
    });
    const booted = initStorage(undefined, CHUNK);
    await vi.advanceTimersByTimeAsync(2000);
    await booted;
    overlap = false;
    inFlight = 0;
    kv.setItem(KEY, L5);
    await vi.advanceTimersByTimeAsync(20);
    kv.setItem(KEY, L3);
    await vi.advanceTimersByTimeAsync(20);
    kv.setItem(KEY, A);
    kv.setItem(KEY, L3b);
    await vi.advanceTimersByTimeAsync(3000);
    await storageIdle();
    expect(overlap).toBe(false);
    expect(await reopenAndRead(store)).toBe(L3b);
    expect(leftovers(store)).toEqual([]);
  });
});

describe('真实大小', () => {
  test('中文多的大值：每段都不超过 1 MB，表情不会被切成两半，读回来一字不差', async () => {
    const value = `${'豆'.repeat(400 * 1024 - 1)}😀${'拼'.repeat(450 * 1024)}😀${'a'.repeat(300 * 1024)}`;
    const store = new Map<string, string>();
    const fake = new Fake(store);
    fake.maxItem = 1024 * 1024;
    install(fake.tool);
    const failed = vi.fn();
    await initStorage(failed);
    kv.setItem(KEY, value);
    await storageIdle();
    expect(failed).not.toHaveBeenCalled();
    for (const [k, data] of store) {
      if (k === KEY) continue;
      const part = JSON.parse(data) as string;
      const last = part.charCodeAt(part.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff, k).toBe(false);
    }
    install(new Fake(store).tool);
    await initStorage();
    expect(kv.getItem(KEY) === value).toBe(true);
  });

  test('总量快满了、新的一份写不下：报没存上，平台上原来那份一点没动，删掉一些之后又能存', async () => {
    const big = 'x'.repeat(1200 * 1024), bigger = 'y'.repeat(1300 * 1024), small = 'z'.repeat(500 * 1024);
    const store = new Map<string, string>();
    const fake = new Fake(store);
    fake.quota = 2 * 1024 * 1024;
    install(fake.tool);
    const failed = vi.fn();
    await initStorage(failed);
    kv.setItem(KEY, big);
    await storageIdle();
    expect(failed).not.toHaveBeenCalled();
    kv.setItem(KEY, bigger); // 旧的 1.2 MB 还在，新的 1.3 MB 放不下
    await storageIdle();
    expect(failed).toHaveBeenCalledWith(KEY);
    expect(kv.getItem(KEY) === bigger).toBe(true); // 这次打开期间页面上还是新的
    const again = new Fake(store);
    again.quota = fake.quota;
    install(again.tool);
    await initStorage(failed);
    expect(kv.getItem(KEY) === big).toBe(true);
    kv.setItem(KEY, small);
    await storageIdle();
    install(new Fake(store).tool);
    await initStorage();
    expect(kv.getItem(KEY) === small).toBe(true);
    expect(leftovers(store)).toEqual([]);
  });
});

describe('平台不回话、读不出来', () => {
  const stored = () => new Map([[KEY, JSON.stringify(A)], ['bead-draft', JSON.stringify('draft')]]);
  /** 启动：平台慢的时候 initStorage 要靠时间往前走才返回，返回用了多久一起给出来 */
  async function boot(tool: unknown, on?: StorageEvents, version: number | null = 9510000): Promise<number> {
    install(tool, version);
    const t0 = Date.now();
    let took = -1;
    const done = initStorage(on, CHUNK).then(() => { took = Date.now() - t0; });
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    return took;
  }
  const never = () => new Promise<never>(() => {});

  test('永不返回：3 秒内启动完，所有 key 进保护状态，页面能读写内存，平台一次都不写', async () => {
    const fake = new Fake(stored());
    const on = { onWriteError: vi.fn(), onUnavailable: vi.fn(), onRecovered: vi.fn() };
    const took = await boot({ ...fake.tool, getStorage: never }, on);
    expect(took).toBeLessThanOrEqual(3000);
    expect(unavailableKeys()).toEqual(ALL_KEYS);
    expect(on.onUnavailable).toHaveBeenCalledWith(ALL_KEYS);
    expect(kv.getItem(KEY)).toBeNull();
    kv.setItem(KEY, B);
    kv.removeItem('bead-draft');
    expect(kv.getItem(KEY)).toBe(B);
    await vi.advanceTimersByTimeAsync(120000); // 后台重试几次都没读出来
    expect(on.onWriteError).toHaveBeenCalledWith(KEY);
    expect(on.onWriteError).toHaveBeenCalledWith('bead-draft');
    expect(on.onRecovered).not.toHaveBeenCalled();
    expect([fake.sets, fake.removes]).toEqual([0, 0]);
    expect([...fake.store]).toEqual([...stored()]);
  });

  test('问版本永不返回、存储也永不返回：一共也只等 3 秒', async () => {
    const fake = new Fake(stored());
    const took = await boot({ ...fake.tool, getStorage: never, getLaunchOptions: never }, {}, null);
    expect(took).toBeLessThanOrEqual(3000);
    expect(unavailableKeys()).toEqual(ALL_KEYS);
  });

  test('问不出版本但存储接口在：用平台存储，不退回 localStorage', async () => {
    const local = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k) });
    const fake = new Fake(stored());
    await boot({ ...fake.tool, getLaunchOptions: never }, {}, null);
    expect(kv.getItem(KEY)).toBe(A);
    kv.setItem(KEY, B);
    await storageIdle();
    expect(fake.store.get(KEY)).toBe(JSON.stringify(B));
    expect(local.size).toBe(0);
  });

  test('明确低于 9.46：用 localStorage，不碰平台', async () => {
    const local = new Map<string, string>([[KEY, A]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k) });
    const fake = new Fake(new Map());
    await boot(fake.tool, {}, 9450001);
    expect(kv.getItem(KEY)).toBe(A);
    kv.setItem(KEY, B);
    expect(local.get(KEY)).toBe(B);
    expect(fake.calls).toBe(0);
  });

  test('以前存在 localStorage 的（问不出版本的客户端）：平台上没有才接过来，存上平台后删掉本地那份', async () => {
    const local = new Map<string, string>([[KEY, L3], ['bead-draft', 'local-draft']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k) });
    const store = new Map([['bead-draft', JSON.stringify('platform-draft')]]);
    await boot(new Fake(store).tool);
    expect(kv.getItem(KEY)).toBe(L3);
    expect(kv.getItem('bead-draft')).toBe('platform-draft'); // 平台上有的以平台为准，本地那份不动
    await storageIdle();
    expect([...local]).toEqual([['bead-draft', 'local-draft']]);
    await boot(new Fake(store).tool);
    expect(kv.getItem(KEY)).toBe(L3);
  });

  describe('延迟返回（比启动等的时间长）', () => {
    /** 每次读都过 ms 才回话 */
    const lazy = (fake: Fake, ms: number) => ({
      ...fake.tool,
      getStorage: (o: { key: string }) => new Promise(resolve => { setTimeout(() => resolve(fake.tool.getStorage(o)), ms); }),
    });

    test('期间页面没改过：读出来以后接上平台里的值，通知界面重读，之后照常存', async () => {
      const fake = new Fake(stored());
      const on = { onWriteError: vi.fn(), onUnavailable: vi.fn(), onRecovered: vi.fn() };
      await boot(lazy(fake, 2000), on); // 每个 key 要读两次（key 和旧版段数记录），4 秒才读完
      expect(unavailableKeys()).toEqual(ALL_KEYS);
      expect(kv.getItem(KEY)).toBeNull();
      await vi.advanceTimersByTimeAsync(1500);
      expect(unavailableKeys()).toEqual([]);
      expect(kv.getItem(KEY)).toBe(A);
      expect(on.onRecovered).toHaveBeenCalledWith(KEY);
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(10000);
      await storageIdle();
      expect(fake.store.get(KEY)).toBe(JSON.stringify(B));
      expect(on.onWriteError).not.toHaveBeenCalled();
    });

    test('期间页面改过、没给合并办法：一直保护，平台上原来的值不动', async () => {
      const fake = new Fake(stored());
      const on = { onWriteError: vi.fn(), onRecovered: vi.fn() };
      await boot(lazy(fake, 2000), on);
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(60000);
      expect(unavailableKeys()).toEqual([KEY]);
      expect(kv.getItem(KEY)).toBe(B);
      expect(on.onWriteError).toHaveBeenCalledWith(KEY);
      expect(on.onRecovered).not.toHaveBeenCalledWith(KEY);
      expect(fake.store.get(KEY)).toBe(JSON.stringify(A));
      expect([fake.sets, fake.removes]).toEqual([0, 0]);
    });

    test('期间页面改过、给了合并办法：两份并起来存回平台', async () => {
      const fake = new Fake(stored());
      const on = { onRecovered: vi.fn(), merge: vi.fn((_key: string, was: string, now: string | null) => `${was}+${now}`) };
      await boot(lazy(fake, 2000), on);
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(20000);
      await storageIdle();
      expect(on.merge).toHaveBeenCalledWith(KEY, A, B);
      expect(kv.getItem(KEY)).toBe(`${A}+${B}`);
      expect(on.onRecovered).toHaveBeenCalledWith(KEY);
      expect(unavailableKeys()).toEqual([]);
      expect(JSON.parse(fake.store.get(KEY)!)).toBe(`${A}+${B}`);
    });

    test('期间页面改过、平台上没有、以前存在 localStorage：两份并起来存上平台，再删本地那份', async () => {
      const local = new Map([[KEY, A]]);
      vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k) });
      const fake = new Fake(new Map());
      await boot(lazy(fake, 2000), { merge: (_key: string, was: string, now: string | null) => `${was}+${now}` });
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(20000);
      await storageIdle();
      expect(kv.getItem(KEY)).toBe(`${A}+${B}`);
      expect(JSON.parse(fake.store.get(KEY)!)).toBe(`${A}+${B}`);
      expect(local.has(KEY)).toBe(false);
    });

    test('同上但存不上平台：本地那份留着', async () => {
      const local = new Map([[KEY, A]]);
      vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k) });
      const fake = new Fake(new Map());
      await boot({ ...lazy(fake, 2000), setStorage: () => Promise.reject(new Error('full')) }, { merge: (_key: string, was: string, now: string | null) => `${was}+${now}` });
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(20000);
      await storageIdle();
      expect(kv.getItem(KEY)).toBe(`${A}+${B}`);
      expect(local.get(KEY)).toBe(A);
    });

    test('期间页面改过、平台上确实没有：把页面上的存上去', async () => {
      const fake = new Fake(new Map());
      await boot(lazy(fake, 2000));
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(20000);
      await storageIdle();
      expect(unavailableKeys()).toEqual([]);
      expect(fake.store.get(KEY)).toBe(JSON.stringify(B));
    });
  });

  test('分段存的有一段一时读成空：不当没存过，再读一次就接上，平台上的段一个不少', async () => {
    const fake = new Fake(new Map());
    await boot(fake.tool);
    kv.setItem(KEY, L3);
    await vi.advanceTimersByTimeAsync(1000);
    await storageIdle();
    const was = [...fake.store];
    let left = 1;
    expect(was.length).toBeGreaterThan(2);
    const flaky = { ...fake.tool, getStorage: (o: { key: string }) => (o.key === `${KEY}#1` && left-- > 0 ? Promise.resolve({ data: null }) : fake.tool.getStorage(o)) };
    await boot(flaky);
    await vi.advanceTimersByTimeAsync(5000);
    expect(kv.getItem(KEY)).toBe(L3);
    expect(unavailableKeys()).toEqual([]);
    expect([...fake.store]).toEqual(was);
  });

  describe('抛错', () => {
    const failing = (fake: Fake, times: number) => {
      let left = times;
      return { ...fake.tool, getStorage: (o: { key: string }) => (o.key === KEY && left-- > 0 ? Promise.reject(new Error('busy')) : fake.tool.getStorage(o)) };
    };

    test('一直报错：这个 key 进保护状态，改动不往平台写，别的 key 不受影响', async () => {
      const fake = new Fake(stored());
      const on = { onWriteError: vi.fn(), onUnavailable: vi.fn() };
      await boot(failing(fake, Infinity), on);
      expect(unavailableKeys()).toEqual([KEY]);
      expect(on.onUnavailable).toHaveBeenCalledWith([KEY]);
      expect(kv.getItem('bead-draft')).toBe('draft');
      kv.setItem(KEY, B);
      kv.removeItem(KEY);
      kv.setItem('bead-draft', 'draft-2');
      await vi.advanceTimersByTimeAsync(120000);
      await storageIdle();
      expect(on.onWriteError).toHaveBeenCalledWith(KEY);
      expect(fake.store.get(KEY)).toBe(JSON.stringify(A));
      expect(fake.store.get('bead-draft')).toBe(JSON.stringify('draft-2'));
    });

    test('只错一次：马上再读一次就读出来了', async () => {
      const fake = new Fake(stored());
      const on = { onUnavailable: vi.fn() };
      install(failing(fake, 1));
      await initStorage(on, CHUNK);
      expect(kv.getItem(KEY)).toBe(A);
      expect(on.onUnavailable).not.toHaveBeenCalled();
    });

    test('启动时错了几次、几秒后好了：后台读出来，接上平台里的值', async () => {
      const fake = new Fake(stored());
      const on = { onRecovered: vi.fn() };
      await boot(failing(fake, 3), on); // 第 1、2 次紧挨着，第 3 次在 2 秒后，第 4 次在 7 秒后
      expect(unavailableKeys()).toEqual([KEY]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(unavailableKeys()).toEqual([]);
      expect(kv.getItem(KEY)).toBe(A);
      expect(on.onRecovered).toHaveBeenCalledWith(KEY);
    });

    test('有的客户端没存过的 key 就是报错（试出来的）：报错只能当没存过，和 1.17.0 一样能存', async () => {
      const fake = new Fake(new Map());
      install({ ...fake.tool, getStorage: (o: { key: string }) => (fake.store.has(o.key) ? fake.tool.getStorage(o) : Promise.reject(new Error('data not found'))) });
      await initStorage(undefined, CHUNK);
      expect(unavailableKeys()).toEqual([]);
      kv.setItem(KEY, L3);
      await storageIdle();
      expect(await reopenAndRead(fake.store)).toBe(L3);
    });

    type Tool = Fake['tool'];
    /** 没存过的 key 就报错的客户端 */
    const rejecting = (fake: Fake): Tool => ({ ...fake.tool, getStorage: o => (fake.store.has(o.key) ? fake.tool.getStorage(o) : Promise.reject(new Error('data not found'))) });
    /** 平台一时读不了：这次打开的头 n 次读取（不管哪个 key）都报错，之后恢复 */
    const outage = (tool: Tool, n: number): Tool => {
      let left = n;
      return { ...tool, getStorage: o => (left-- > 0 ? Promise.reject(new Error('internal error')) : tool.getStorage(o)) };
    };
    const userKeys = (store: Map<string, string>) => [...store].filter(([k]) => ALL_KEYS.some(key => k.startsWith(key)));

    test.each([
      ['没存过返回空的客户端', (fake: Fake) => fake.tool],
      ['没存过就报错的客户端', rejecting],
    ])('%s，这次打开平台读取全都报错：所有 key 进保护状态，照常收藏也不往平台写，下次打开原来的还在', async (_name, client) => {
      const fake = new Fake(stored());
      if (client === rejecting) await open(fake.store); // 以前正常打开过一次（这种客户端会留下一个肯定存着的 key）
      const before = userKeys(fake.store);
      const on = { onWriteError: vi.fn(), onUnavailable: vi.fn() };
      await boot(outage(client(fake), Infinity), on);
      expect(unavailableKeys()).toEqual(ALL_KEYS);
      expect(on.onUnavailable).toHaveBeenCalledWith(ALL_KEYS);
      kv.setItem(KEY, B);
      kv.removeItem('bead-draft');
      await vi.advanceTimersByTimeAsync(120000);
      await storageIdle();
      expect(on.onWriteError).toHaveBeenCalledWith(KEY);
      expect(fake.removes).toBe(0);
      expect(userKeys(fake.store)).toEqual(before);
      install(client(fake));
      await initStorage(undefined, CHUNK);
      expect(kv.getItem(KEY)).toBe(A);
      expect(kv.getItem('bead-draft')).toBe('draft');
    });

    test.each([
      ['没存过返回空的客户端', (fake: Fake) => fake.tool],
      ['没存过就报错的客户端', rejecting],
    ])('%s，平台读取在第几次恢复都一样：存着的 key 要么读出原值、要么在保护状态，不会被当成没存过', async (_name, client) => {
      for (let n = 1; n <= 90; n++) {
        const fake = new Fake(stored());
        await boot(outage(client(fake), n));
        await vi.advanceTimersByTimeAsync(30000); // 后台重试都做完
        for (const [key, value] of [[KEY, A], ['bead-draft', 'draft']]) {
          const ok = kv.getItem(key) === value || unavailableKeys().indexOf(key) >= 0;
          expect(ok, `头 ${n} 次读取报错，${key}`).toBe(true);
        }
        // 照常改一个 key，下次打开另一个 key 原来的值还在
        kv.setItem('bead-draft', 'draft-2');
        await vi.advanceTimersByTimeAsync(30000);
        await storageIdle();
        expect(fake.store.get(KEY), `头 ${n} 次读取报错`).toBe(JSON.stringify(A));
      }
    });

    test('平台只是一时读不了（几秒后好了）：后台读出来，接上原来的值，之后照常存', async () => {
      const fake = new Fake(stored());
      const on = { onUnavailable: vi.fn(), onRecovered: vi.fn(), onWriteError: vi.fn() };
      let down = true;
      await boot({ ...fake.tool, getStorage: (o: { key: string }) => (down ? Promise.reject(new Error('internal error')) : fake.tool.getStorage(o)) }, on);
      expect(unavailableKeys()).toEqual(ALL_KEYS);
      down = false;
      await vi.advanceTimersByTimeAsync(8000);
      expect(unavailableKeys()).toEqual([]);
      expect(kv.getItem(KEY)).toBe(A);
      expect(on.onRecovered).toHaveBeenCalledWith(KEY);
      kv.setItem(KEY, B);
      await storageIdle();
      expect(on.onWriteError).not.toHaveBeenCalled();
      expect(fake.store.get(KEY)).toBe(JSON.stringify(B));
    });

    test('没存过就报错的客户端：存着的 key 偶尔报一次错，不会被当成没存过', async () => {
      const fake = new Fake(stored());
      await open(fake.store);
      let once = true;
      const tool = rejecting(fake);
      install({ ...tool, getStorage: (o: { key: string }) => (o.key === KEY && once ? ((once = false), Promise.reject(new Error('busy'))) : tool.getStorage(o)) });
      await initStorage(undefined, CHUNK);
      expect(unavailableKeys()).toEqual([]);
      expect(kv.getItem(KEY)).toBe(A);
    });

    test('没存过就报错的客户端：第二次打开不再写那个肯定存着的 key，没存过的照样能存', async () => {
      const fake = new Fake(new Map());
      install(rejecting(fake));
      await initStorage(undefined, CHUNK);
      expect(fake.sets).toBe(1);
      const again = new Fake(fake.store);
      install(rejecting(again));
      await initStorage(undefined, CHUNK);
      expect(again.sets).toBe(0);
      expect(unavailableKeys()).toEqual([]);
      kv.setItem(KEY, L3);
      kv.setItem(KEY, A);
      kv.removeItem(KEY);
      kv.setItem(KEY, L5);
      await storageIdle();
      const last = new Fake(again.store);
      install(rejecting(last));
      await initStorage(undefined, CHUNK);
      expect(kv.getItem(KEY)).toBe(L5);
      expect(leftovers(again.store)).toEqual([]);
    });

    test('没存过就报错、连那个肯定存着的 key 也写不上：分不清，保护起来不写', async () => {
      const fake = new Fake(stored());
      const on = { onUnavailable: vi.fn() };
      await boot({ ...rejecting(fake), setStorage: () => Promise.reject(new Error('quota exceeded')) }, on);
      expect(unavailableKeys()).toEqual(ALL_KEYS); // 存着的 key 也要读旧版段数记录，那一次报错同样分不清
      expect(on.onUnavailable).toHaveBeenCalledWith(ALL_KEYS);
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(60000);
      expect([...fake.store]).toEqual([...stored()]);
    });
  });

  describe('返回的格式', () => {
    const answering = (fake: Fake, answer: unknown) => ({ ...fake.tool, getStorage: (o: { key: string }) => (o.key === KEY ? Promise.resolve(answer) : fake.tool.getStorage(o)) });

    test.each([
      ['数字', { data: 123 }], ['对象', { data: { a: 1 } }], ['不是 JSON', { data: '{oops' }], ['JSON 但不是字符串', { data: '[1,2]' }], ['整个结果是数字', 42], ['整个结果是 true', true],
    ])('不认识的格式（%s）：当没读出来，保护起来不往上写', async (_name, answer) => {
      const fake = new Fake(stored());
      const on = { onWriteError: vi.fn(), onUnavailable: vi.fn() };
      await boot(answering(fake, answer), on);
      expect(unavailableKeys()).toEqual([KEY]);
      kv.setItem(KEY, B);
      await vi.advanceTimersByTimeAsync(120000);
      expect(on.onWriteError).toHaveBeenCalledWith(KEY);
      expect(fake.store.get(KEY)).toBe(JSON.stringify(A));
      expect([fake.sets, fake.removes]).toEqual([0, 0]);
    });

    test.each([
      ['null', null], ['undefined', undefined], ['空串', ''], ['data 是 null（安卓）', { data: null }], ['data 是空串（iOS）', { data: '' }], ['没有 data', {}],
    ])('空的几种样子（%s）：是没存过，可以存', async (_name, answer) => {
      const fake = new Fake(new Map());
      install(answering(fake, answer));
      await initStorage(undefined, CHUNK);
      expect(unavailableKeys()).toEqual([]);
      expect(kv.getItem(KEY)).toBeNull();
      kv.setItem(KEY, B);
      await storageIdle();
      expect(fake.store.get(KEY)).toBe(JSON.stringify(B));
    });
  });

  test('写的时候平台不回话：5 秒后报没存上，回话之前不再发新的调用，回话之后把最新的值补存上', async () => {
    const store = await savedByNew(L3);
    const fake = new Fake(store);
    let release: (() => void) | null = null;
    let hold = false;
    const on = { onWriteError: vi.fn() };
    install({
      ...fake.tool,
      setStorage: (o: { key: string; data: string }) => (hold
        ? new Promise(resolve => { hold = false; release = () => resolve(fake.tool.setStorage(o)); })
        : fake.tool.setStorage(o)),
    });
    await initStorage(on, CHUNK);
    hold = true;
    kv.setItem(KEY, L5); // 第一段就卡住
    await vi.advanceTimersByTimeAsync(4999);
    expect(on.onWriteError).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(on.onWriteError).toHaveBeenCalledTimes(1);
    const calls = fake.calls;
    kv.setItem(KEY, L3b); // 那次调用还没回话
    await vi.advanceTimersByTimeAsync(1000);
    expect(on.onWriteError).toHaveBeenCalledTimes(2);
    expect(fake.calls).toBe(calls);
    release!(); // 卡住的那次终于回话
    await vi.advanceTimersByTimeAsync(1000);
    await storageIdle();
    expect(await reopenAndRead(store)).toBe(L3b);
    expect(leftovers(store)).toEqual([]);
  });

  test('写入失败时通知页面，这次打开期间页面上仍是新值；重新打开读到的是平台上原有的', async () => {
    const fake = new Fake(new Map([[KEY, JSON.stringify(A)]]));
    const failed = vi.fn();
    install({ ...fake.tool, setStorage: () => Promise.reject(new Error('quota exceeded')) });
    await initStorage(failed, CHUNK);
    expect(() => kv.setItem(KEY, 'test-collection')).not.toThrow();
    expect(kv.getItem(KEY)).toBe('test-collection');
    await storageIdle();
    expect(failed).toHaveBeenCalledWith(KEY);
    expect(await reopenAndRead(fake.store)).toBe(A);
  });

  test('界面回调自己出错，不影响后面的写入', async () => {
    const store = new Map<string, string>();
    const fake = new Fake(store);
    let fail = true;
    install({ ...fake.tool, setStorage: (o: { key: string; data: string }) => (fail ? Promise.reject(new Error('x')) : fake.tool.setStorage(o)) });
    await initStorage(() => { throw new Error('界面出错'); }, CHUNK);
    kv.setItem(KEY, A);
    await storageIdle();
    fail = false;
    kv.setItem(KEY, B);
    await storageIdle();
    expect(store.get(KEY)).toBe(JSON.stringify(B));
  });
});

test('没有平台接口（普通浏览器预览）：读写 localStorage', async () => {
  const local = new Map<string, string>([['bead-theme', 'dark']]);
  vi.stubGlobal('window', {});
  vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k) });
  await initStorage();
  expect(kv.getItem('bead-theme')).toBe('dark');
  kv.setItem(KEY, A);
  kv.removeItem('bead-theme');
  expect([...local]).toEqual([[KEY, A]]);
  expect(unavailableKeys()).toEqual([]);
});
