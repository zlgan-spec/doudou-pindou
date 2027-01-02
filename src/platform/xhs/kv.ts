// 本地存储（小工具版）：小红书小工具不保证 localStorage 可用，推荐用平台的 Storage JS API（客户端 9.46+）。
// 平台接口是异步的，页面里原来的读写都是同步的，所以启动时先把所有 key 读进内存，之后同步读内存、写的时候顺手存到平台。
// 没有平台接口（普通浏览器预览）或客户端明确低于 9.46 时用 localStorage；版本问不出来但接口在，照样用平台的。
//
// 三件事不能出错：
// 1. 平台不回话不能卡住页面。每次调用都限时，启动最多等 INIT_MS，没读完的 key 在后台接着读。
// 2. 没读出来不等于没存过。超时、报错、返回的格式不认识，这个 key 就进保护状态：页面照常读写内存，
//    但不往平台存、也不删平台上的任何东西，免得拿着空值把还在平台里的收藏盖掉。后来读出来了再接回去。
//    报错只在一种情况下当「没存过」：这个客户端对没存过的 key 就是报错，而且平台此刻是好的
//    （一个肯定存着的 key 读得出来），见 missingRejects。
// 3. 写到一半小工具被关掉，读到的要么是完整的旧值，要么是完整的新值。一个 key 放得下的值直接存在 key 里，
//    一次写入要么成、要么没动；放不下的拆成几段，先写进两组段名里没在用的那一组（key#0、key#1… 和 key#b0、key#b1…），
//    全部写完再把 key 改成一张「去哪组读、几段、总长」的条子，旧的那组最后才删。
//    删到一半断了只会留下没人指着的段，不影响读，下次写这个 key 之前顺手清掉。
// 1.17.0 及以前的分段格式（key#n 记段数 + key#0…）照样能读，第一次写的时候换成上面的格式。

const KEYS = ['bead-theme', 'bead-draft', 'bead-copied-color', 'bead-patterns-v1', 'bead-list-collapsed', 'doudou-guide-v2', 'bead-ref-window-v2', 'bead-progress-v1'];
// 平台文档写的单条上限是 3 MiB（早先是 1 MB）。这里仍按不超过 1 MB 切，两种都装得下
const CHUNK = 400 * 1024; // 按字符切
const MAX_BYTES = 900 * 1024; // 一段编码后最多这么多字节；中文多的值按字符切会超，超了就切小一点
const MIN_CLIENT = 9460;
const NOTE = '\u0001parts:'; // 条子的开头；正常的值不会这么开头，万一有也走分段，不会和条子弄混
const NOTE_RE = /^\u0001parts:([01]):(\d{1,4}):(\d{1,9})$/;
const NEVER_STORED = 'doudou-never-stored';
const PROBE = 'doudou-probe'; // 肯定存着的 key：只有「没存过就报错」的客户端才会写它
const PROBE_DATA = JSON.stringify('1');

const INIT_MS = 3000; // 启动时最多等存储这么久（含问版本），到点先让页面出来
const VERSION_MS = 1500; // 问客户端版本最多等这么久，问不到按「版本未知」走
const CALL_MS = 5000; // 单次平台调用最多等这么久
const RETRY_MS = [0, 2000, 5000, 15000]; // 没读出来隔多久再读一次；都不行，这次打开就不再试

export interface StorageEvents {
  /** 这个 key 的一次改动没存上：平台报错、超时，或者这个 key 还在保护状态 */
  onWriteError?: (key: string) => void;
  /** 启动时这些 key 没从平台读出来，进了保护状态：页面照常读写，但改动只在内存里，这次关掉就没了 */
  onUnavailable?: (keys: string[]) => void;
  /** 后来读出来了，保护解除。内存里这个 key 的值可能换了（平台上原有的，或者合并出来的），界面要重读 */
  onRecovered?: (key: string) => void;
  /** 保护期间页面改过、平台上又读出了原有的值：两份怎么并成一份。不给就保护到这次关闭，两边都不动 */
  merge?: (key: string, stored: string, current: string | null) => string | null;
}

interface MiniTool {
  setStorage?: (o: { key: string; data: string }) => Promise<unknown>;
  getStorage?: (o: { key: string }) => Promise<unknown>;
  removeStorage?: (o: { key: string }) => Promise<unknown>;
  getLaunchOptions?: () => Promise<{ miniToolEnv?: { buildVersion?: unknown } }>;
}
interface XhsWindow { xhs?: { miniTool?: MiniTool; launchOptions?: { miniToolEnv?: { buildVersion?: unknown } } } }

type Slot = 0 | 1;
/** 一个 key 在平台上现在是什么样 */
interface State {
  /** key 本身存着东西（值本身，或者一张条子） */
  main: boolean;
  /** 条子指着哪组、几段、总长；值直接在 key 里或者没有值时是 null */
  at: { slot: Slot; n: number; len: number } | null;
  /** 旧版的段数记录 key#n 还在，以及它记的段数（它名下的段是 key#0…，和第 0 组同名） */
  legacyPtr: boolean;
  legacyN: number;
  /** 两组段名里除了条子指着的那些，确定没有别的东西 */
  clean: boolean;
  /** 上面这些不一定对（没读过，或者上次写到一半失败了）：下次写之前重读一遍 */
  unsure: boolean;
  /** 保护状态：还没从平台读出来 */
  unreadable: boolean;
  /** 保护期间页面改过这个 key */
  touched: boolean;
  /** 有一次调用超时了还没回话。它可能晚点才生效，回话之前这个 key 不再发新的调用，免得先后乱掉 */
  busy: boolean;
  /** 最近一次写入没成功，内存里的值还没存上 */
  failed: boolean;
  /** 内存里的值是从 localStorage 接过来的，存上平台以后把本地那份删掉 */
  fromLocal: boolean;
}

class Timeout extends Error {}
class Stuck extends Error {}
class ReadError extends Error {}

type Call = <T>(run: () => Promise<T>) => Promise<T>;
interface Io { mt: MiniTool; call: Call }

const memory = new Map<string, string>();
const states = new Map<string, State>();
let platform: MiniTool | null = null;
let chunk = CHUNK;
let events: StorageEvents = {};
let ready = false;
// 没存过的 key，文档说平台返回空（安卓 null、iOS 空串）。万一有的客户端是报错，报错就和「没读出来」分不开了。
// 'empty'：试过，没存过的 key 返回空，所以报错一律是没读出来。
// 'rejects'：试过，没存过的 key 报错、同时肯定存着的 key 读得出来，这个客户端就是拿报错表示没存过。
// null：还不知道（没试，或者试的时候平台整个读不了）。这时候的报错不能当没存过：
// 平台一时读不了的那次打开，所有 key 都会报错，当成没存过的话第一次写入就把平台上的收藏盖掉了。
let missingAs: 'empty' | 'rejects' | null = null;
let probing: Promise<boolean> | null = null;

function miniTool(): MiniTool | null {
  const xhs = (window as unknown as XhsWindow).xhs;
  return (xhs && xhs.miniTool) || null;
}

const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

/** 等 p，最多等 ms；到点不再等（p 自己晚点有结果也不拦它） */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Timeout()), ms);
    p.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}

/** 客户端 buildVersion（如 9462004 = 9.46.2 + 编译号 004），取不到是 0 */
export async function buildVersion(): Promise<number> {
  const xhs = (window as unknown as XhsWindow).xhs;
  const sync = Number(xhs && xhs.launchOptions && xhs.launchOptions.miniToolEnv && xhs.launchOptions.miniToolEnv.buildVersion) || 0;
  if (sync) return sync;
  const mt = miniTool();
  if (!mt || typeof mt.getLaunchOptions !== 'function') return 0;
  try {
    const o = await within(Promise.resolve().then(() => mt.getLaunchOptions!()), VERSION_MS);
    return Number(o && o.miniToolEnv && o.miniToolEnv.buildVersion) || 0;
  } catch {
    return 0;
  }
}

/** 启动时读：超时就算这次没读出来，晚到的结果不要了 */
const reader = (mt: MiniTool): Io => ({ mt, call: run => within(Promise.resolve().then(run), CALL_MS) });

/** 写入过程里的调用：超时就放弃这次写入，等那个调用有了结果，再把内存里最新的值重存一遍 */
function writer(mt: MiniTool, key: string, s: State): Io {
  const call: Call = run => {
    const p = Promise.resolve().then(run);
    return within(p, CALL_MS).catch(e => {
      if (!(e instanceof Timeout)) throw e;
      s.busy = true;
      s.unsure = true;
      s.clean = false;
      const done = () => {
        s.busy = false;
        if (s.failed && platform === mt && states.get(key) === s) persist(key, memory.has(key) ? memory.get(key)! : null);
      };
      p.then(done, done);
      throw new Stuck();
    });
  };
  return { mt, call };
}

// 平台存的 data 必须是 JSON 字符串，所以每个值先 JSON.stringify 一次。
// 读回来：空 = 没存过；能解出字符串 = 值；别的样子都算没读出来，不能当成没存过
function decode(r: unknown): string | null {
  const data = r && typeof r === 'object' ? (r as { data?: unknown }).data : r;
  if (data == null || data === '') return null;
  if (typeof data === 'string') {
    try {
      const v = JSON.parse(data) as unknown;
      if (typeof v === 'string') return v;
    } catch { /* 不认识 */ }
  }
  throw new ReadError();
}

/**
 * 刚才有一次读取报错：这个报错能不能当「没存过」。只有两件事都试出来才能：
 * 肯定没存过的 key 报错，肯定存着的 key 读得出来（平台此刻是好的）。后一个 key 没有就先写一个，不碰用户的数据。
 * 没试出来就不记结果，下次报错再试（平台可能只是一时读不了）。同时来问的共用一次试探
 */
function missingRejects(mt: MiniTool): Promise<boolean> {
  if (missingAs === 'empty') return Promise.resolve(false);
  if (!probing) {
    const p = probe(mt).catch(() => false);
    probing = p;
    p.then(() => { if (probing === p) probing = null; });
  }
  return probing;
}

async function probe(mt: MiniTool): Promise<boolean> {
  const ask = (key: string) => within(Promise.resolve().then(() => mt.getStorage!({ key })), CALL_MS);
  const alive = async () => {
    try { return decode(await ask(PROBE)) != null; } catch { return false; }
  };
  const missing = async (): Promise<'empty' | 'rejects' | null> => {
    try {
      await ask(NEVER_STORED);
      return 'empty';
    } catch (e) {
      return e instanceof Timeout ? null : 'rejects';
    }
  };
  const learn = (as: 'empty' | 'rejects') => { if (platform === mt) missingAs = as; };
  // 已经知道是「没存过就报错」的客户端：只看平台此刻好不好
  if (missingAs === 'rejects') return alive();
  const first = await missing();
  if (first === 'empty') learn('empty');
  if (first !== 'rejects') return false;
  if (!(await alive())) {
    try {
      await within(Promise.resolve().then(() => mt.setStorage!({ key: PROBE, data: PROBE_DATA })), CALL_MS);
    } catch {
      return false;
    }
    if (!(await alive())) return false;
  }
  // 再问一遍没存过的 key：刚才那次报错要是赶上平台一时读不了、现在好了，这次就会返回空
  const again = await missing();
  if (again === 'empty') learn('empty');
  if (again !== 'rejects') return false;
  learn('rejects');
  return true;
}

async function get(io: Io, key: string): Promise<string | null> {
  const ask = () => io.call(() => io.mt.getStorage!({ key }));
  let r: unknown;
  try {
    r = await ask();
  } catch (e) {
    if (e instanceof Stuck) throw e;
    if (e instanceof Timeout || !(await missingRejects(io.mt))) throw new ReadError();
    // 平台此刻是好的：这个 key 再读一遍，还报错才是没存过（头一次报错可能赶上平台一时读不了）
    try {
      r = await ask();
    } catch (e2) {
      if (e2 instanceof Stuck) throw e2;
      if (e2 instanceof Timeout) throw new ReadError();
      return null;
    }
  }
  return decode(r);
}
const put = (io: Io, key: string, data: string) => io.call(() => io.mt.setStorage!({ key, data }));
const drop = (io: Io, key: string) => io.call(() => io.mt.removeStorage!({ key }));
const partKey = (key: string, slot: Slot, i: number) => (slot ? `${key}#b${i}` : `${key}#${i}`);

function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : 3; // 表情的两个码元各算 3，只会多算
  }
  return n;
}

/** 切成几段，每段已经编码好，可以直接交给平台 */
function split(value: string): string[] {
  const out: string[] = [];
  let from = 0;
  do {
    let size = Math.min(chunk, value.length - from);
    for (;;) {
      let to = from + size;
      // 不把一个表情（两个码元）切成两半：老内核会把落单的半个存坏
      if (size > 1 && to < value.length && (value.charCodeAt(to - 1) & 0xfc00) === 0xd800) to--;
      const data = JSON.stringify(value.slice(from, to));
      if (size <= 1024 || utf8Bytes(data) <= MAX_BYTES) {
        out.push(data);
        from = to;
        break;
      }
      size >>= 1;
    }
  } while (from < value.length);
  return out;
}

const blank = (): State => ({
  main: false, at: null, legacyPtr: false, legacyN: 0, clean: false, unsure: true,
  unreadable: false, touched: false, busy: false, failed: false, fromLocal: false,
});
function stateOf(key: string): State {
  let s = states.get(key);
  if (!s) states.set(key, (s = blank()));
  return s;
}

/** 读 key 和旧版段数记录，弄清值在哪；值直接存在 key 里时顺便返回 */
async function locate(io: Io, key: string, s: State): Promise<string | null> {
  const main = await get(io, key);
  const count = await get(io, `${key}#n`);
  const m = main != null ? NOTE_RE.exec(main) : null;
  s.main = main != null;
  s.at = m ? { slot: Number(m[1]) as Slot, n: Number(m[2]), len: Number(m[3]) } : null;
  s.legacyPtr = count != null;
  s.legacyN = count != null && /^\d{1,4}$/.test(count) ? Number(count) : 0;
  return m || (main != null && main.indexOf(NOTE) === 0) ? null : main;
}

/** 少一段就是 null：旧版写到一半断掉会留下这种，那份已经没法读了 */
async function readParts(io: Io, key: string, slot: Slot, n: number): Promise<string | null> {
  let out = '';
  for (let i = 0; i < n; i++) {
    const part = await get(io, partKey(key, slot, i));
    if (part == null) return null;
    out += part;
  }
  return out;
}

/** last：最后一次尝试。条子还在、段却凑不齐，可能只是有一段一时没读到，先当没读出来再试；一直凑不齐才当那份已经没了 */
async function read(io: Io, key: string, s: State, last: boolean): Promise<string | null> {
  s.unsure = true;
  const inline = await locate(io, key, s);
  let value: string | null;
  if (s.at) {
    const v = await readParts(io, key, s.at.slot, s.at.n);
    value = v != null && v.length === s.at.len ? v : null;
    if (value == null && !last) throw new ReadError();
  } else if (s.main) {
    value = inline; // key 里有东西就以它为准，旧版段数记录不再作数
  } else {
    value = s.legacyN ? await readParts(io, key, 0, s.legacyN) : null;
  }
  s.unsure = false;
  return value;
}

/**
 * 删掉旧版的段数记录和它名下的段。先删段、从最后一段删起：少一段旧值就读不出来了，中途断了不会读到半份；
 * 段数记录留到最后，断了下次还知道要删到第几段。哪一段没删掉不要紧，记录一删它们就没人指着了，以后再清
 */
async function dropLegacy(io: Io, key: string, s: State): Promise<void> {
  if (!(s.at && s.at.slot === 0)) {
    for (let i = s.legacyN - 1; i >= 0; i--) {
      try { await drop(io, `${key}#${i}`); } catch (e) { if (e instanceof Stuck) throw e; }
    }
  }
  await drop(io, `${key}#n`);
  s.legacyPtr = false;
  s.legacyN = 0;
}

/**
 * 清掉没人指着的段：上次写到一半断了留下的。段都是从 0 往上写、从后往前删，所以留下的一定是连着的一截，
 * 从该空的位置往上探到头，再从后往前删。清不掉不影响读写，下次再清
 */
async function tidy(io: Io, key: string, s: State): Promise<void> {
  try {
    if (s.legacyPtr && s.main) await dropLegacy(io, key, s);
    for (const slot of [0, 1] as Slot[]) {
      const base = s.at && s.at.slot === slot ? s.at.n : slot === 0 && s.legacyPtr ? s.legacyN : 0;
      let end = base;
      while ((await get(io, partKey(key, slot, end))) != null) end++;
      for (let i = end - 1; i >= base; i--) await drop(io, partKey(key, slot, i));
    }
    s.clean = true;
  } catch (e) {
    if (e instanceof Stuck) throw e;
  }
}

async function writePlatform(mt: MiniTool, key: string, s: State, value: string | null): Promise<void> {
  if (s.busy) throw new Stuck();
  const io = writer(mt, key, s);
  if (s.unsure) {
    await locate(io, key, s);
    s.unsure = false;
    s.clean = false;
  }
  if (!s.clean) await tidy(io, key, s);
  // 旧版段数记录没清掉、key 里又有东西：key 一删它就会重新作数，把更早的值带回来，所以先删它
  if (s.legacyPtr && s.main) {
    await drop(io, `${key}#n`);
    s.legacyPtr = false;
    s.legacyN = 0;
    s.clean = false;
  }
  const old = s.at;
  const settled = s.clean && !s.legacyPtr; // 这次要换掉旧版格式的话，写完下次再探一遍，不直接当干净
  s.unsure = true;
  s.clean = false;
  if (value == null) {
    if (s.main) {
      await drop(io, key);
      s.main = false;
      s.at = null;
    } else if (s.legacyPtr) {
      await dropLegacy(io, key, s);
    }
  } else {
    const parts = split(value);
    if (parts.length === 1 && value.indexOf(NOTE) !== 0) {
      await put(io, key, parts[0]);
      s.at = null;
    } else {
      const slot: Slot = old ? (old.slot ? 0 : 1) : s.legacyPtr ? 1 : 0;
      for (let i = 0; i < parts.length; i++) await put(io, partKey(key, slot, i), parts[i]);
      await put(io, key, JSON.stringify(`${NOTE}${slot}:${parts.length}:${value.length}`));
      s.at = { slot, n: parts.length, len: value.length };
    }
    s.main = true;
  }
  s.unsure = false;
  // 到这里新值已经存好。下面只是删旧的，删不掉不算没存上
  try {
    if (s.legacyPtr) await dropLegacy(io, key, s);
    if (old) for (let i = old.n - 1; i >= 0; i--) await drop(io, partKey(key, old.slot, i));
    s.clean = settled;
  } catch { /* 下次写之前再清 */ }
}

/** 界面那边的回调出错，不能把存储也带倒 */
function emit(run: () => void): void {
  try { run(); } catch { /* 忽略 */ }
}
const reportWriteError = (key: string) => emit(() => events.onWriteError?.(key));

// 同一个 key 的写入排队，避免先写的后到；排着队还没开始写的只留最后一个值，连着改几次不用每次都写一遍
const queues = new Map<string, Promise<void>>();
const waiting = new Map<string, string | null>();
function persist(key: string, value: string | null): void {
  const mt = platform;
  if (!mt) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch { reportWriteError(key); }
    return;
  }
  const s = stateOf(key);
  if (s.unreadable) {
    s.touched = true;
    Promise.resolve().then(() => reportWriteError(key));
    return;
  }
  const queued = waiting.has(key);
  waiting.set(key, value);
  if (queued) return;
  const prev = queues.get(key) || Promise.resolve();
  queues.set(key, prev.then(() => {
    const latest = waiting.get(key) as string | null;
    waiting.delete(key);
    return writePlatform(mt, key, s, latest).then(() => {
      s.failed = false;
      if (s.fromLocal) {
        s.fromLocal = false;
        try { localStorage.removeItem(key); } catch { /* 删不掉就留着，平台上有值以后不会再读它 */ }
      }
    }, () => {
      s.failed = true;
      reportWriteError(key);
    });
  }));
}

/** 从平台读出来了（可能是启动之后才读出来的）：接进内存，解除保护 */
function settle(key: string, s: State, stored: string | null): void {
  if (stored == null) {
    // 1.17.0 及以前问不出客户端版本时存在 localStorage 里，现在改用平台了：平台上确实没有这个 key，就把那份接过来。
    // 这期间页面改过也要接，和页面上的并起来：平台一旦有了值，以后就不再看 localStorage，那份旧收藏就再也出不来了
    try {
      stored = localStorage.getItem(key);
      s.fromLocal = stored != null;
    } catch { /* 没有就算了 */ }
  }
  if (!s.touched) {
    if (stored != null) memory.set(key, stored);
    s.unreadable = false;
    if (s.fromLocal) persist(key, stored);
  } else {
    const current = memory.has(key) ? memory.get(key)! : null;
    let next = current;
    if (stored != null) {
      const merge = events.merge;
      if (!merge) return;
      try { next = merge(key, stored, current); } catch { return; }
    }
    if (next == null) memory.delete(key);
    else memory.set(key, next);
    s.unreadable = false;
    s.touched = false;
    if (s.fromLocal || next !== stored) persist(key, next);
  }
  if (ready) emit(() => events.onRecovered?.(key));
}

async function load(mt: MiniTool, key: string, s: State): Promise<void> {
  const io = reader(mt);
  const current = () => platform === mt && states.get(key) === s;
  for (let i = 0; ; i++) {
    try {
      const v = await read(io, key, s, i >= RETRY_MS.length);
      if (current()) settle(key, s, v);
      return;
    } catch {
      if (i >= RETRY_MS.length || !current()) return;
      if (RETRY_MS[i]) await sleep(RETRY_MS[i]);
    }
  }
}

/** 现在在保护状态的 key：没从平台读出来，改动只在内存里 */
export function unavailableKeys(): string[] {
  return Array.from(states.keys()).filter(key => states.get(key)!.unreadable);
}

/** 排着队的写入都做完（测试用） */
export function storageIdle(): Promise<void> {
  return Promise.all(Array.from(queues.values())).then(() => {});
}

/**
 * 启动时调一次，读完再渲染页面；最多等 INIT_MS，平台不回话也会返回。
 * on 可以只给一个函数（= onWriteError）。chunkChars 只给测试用：一段切小一点，才能把「写到第几步断掉」穷举一遍
 */
export async function initStorage(on?: StorageEvents | ((key: string) => void), chunkChars = CHUNK): Promise<void> {
  const started = Date.now();
  events = typeof on === 'function' ? { onWriteError: on } : on || {};
  chunk = chunkChars;
  platform = null;
  missingAs = null;
  probing = null;
  ready = false;
  memory.clear();
  states.clear();
  queues.clear();
  waiting.clear();
  const mt = miniTool();
  const version = mt ? await buildVersion() : 0;
  if (mt && typeof mt.setStorage === 'function' && typeof mt.getStorage === 'function' && typeof mt.removeStorage === 'function'
    && !(version && Math.floor(version / 1000) < MIN_CLIENT)) {
    platform = mt;
    void missingRejects(mt); // 先试起来：正常的客户端一次读取就知道报错不是没存过
    const jobs = KEYS.map(key => {
      const s = blank();
      s.unreadable = true;
      states.set(key, s);
      return load(mt, key, s);
    });
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, Math.max(0, INIT_MS - (Date.now() - started)));
      Promise.all(jobs).then(() => { clearTimeout(timer); resolve(); });
    });
    ready = true;
    const down = unavailableKeys();
    if (down.length) emit(() => events.onUnavailable?.(down));
    return;
  }
  for (const key of KEYS) {
    try {
      const v = localStorage.getItem(key);
      if (v != null) memory.set(key, v);
    } catch { /* 读不到就当没有 */ }
  }
  ready = true;
}

/** 和 localStorage 一样的用法 */
export const kv = {
  getItem(key: string): string | null {
    return memory.has(key) ? memory.get(key)! : null;
  },
  setItem(key: string, value: string): void {
    memory.set(key, value);
    persist(key, value);
  },
  removeItem(key: string): void {
    memory.delete(key);
    persist(key, null);
  },
};
