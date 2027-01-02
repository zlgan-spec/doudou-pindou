// 开拼的进度：哪几个色号已经拼完。按收藏里的图纸 id 记在本机，和图纸数据分开存（不改图纸本身，旧收藏不用迁移）。
// 只留最近动过的 200 张；图纸取消收藏时一起删。
import { platform } from '@platform';

const KEY = 'bead-progress-v1';
const MAX_SHEETS = 200;

type Book = Record<string, { done: string[]; at: number }>;

const readBook = (): Book => {
  try { return parseBook(platform.storage.getItem(KEY)); } catch { return {}; }
};

function parseBook(text: string | null): Book {
  try {
    const data: unknown = JSON.parse(text ?? 'null');
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const book: Book = {};
    for (const id of Object.keys(data)) {
      const v = (data as Record<string, unknown>)[id] as { done?: unknown; at?: unknown } | null;
      if (!v || !Array.isArray(v.done) || !/^[\w-]{1,40}$/.test(id)) continue;
      book[id] = { done: v.done.filter((c): c is string => typeof c === 'string' && c.length <= 8), at: typeof v.at === 'number' ? v.at : 0 };
    }
    return book;
  } catch {
    return {};
  }
}

function writeBook(book: Book): void {
  try {
    const ids = Object.keys(book);
    if (!ids.length) return platform.storage.removeItem(KEY);
    // 超了丢最久没动的
    if (ids.length > MAX_SHEETS) {
      ids.sort((a, b) => book[b].at - book[a].at);
      for (const id of ids.slice(MAX_SHEETS)) delete book[id];
    }
    platform.storage.setItem(KEY, JSON.stringify(book));
  } catch {
    // 存不下：进度只在这次打开期间有效
  }
}

/** 这张图纸拼完了哪些色号 */
export function loadProgress(id: string): string[] {
  return readBook()[id]?.done ?? [];
}

/** 记下拼完的色号；一个都没有就不占位置 */
export function saveProgress(id: string, done: string[]): void {
  const book = readBook();
  if (done.length) book[id] = { done, at: Date.now() };
  else if (book[id]) delete book[id];
  else return;
  writeBook(book);
}

/** 小工具的平台存储晚读出来时：两份进度按图纸并起来。同一张的色号也并起来：没读出来时界面显示的是 0，那时标的是新加的，不是全部 */
export function mergeProgress(stored: string, current: string | null): string {
  const book = parseBook(stored);
  const now = parseBook(current);
  for (const id of Object.keys(now)) {
    const old = book[id];
    book[id] = old ? { done: [...new Set([...old.done, ...now[id].done])], at: Math.max(old.at, now[id].at) } : now[id];
  }
  return JSON.stringify(book);
}

const listeners = new Set<() => void>();
/** 存着的进度被换了（平台存储晚一步才读出来）：让开着的图纸重新读一遍 */
export function refreshProgress(): void {
  listeners.forEach(fn => fn());
}
export function subscribeProgress(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 这次打开期间跟着图纸删掉的进度：点「撤销」时放回去
const dropped = new Map<string, Book[string]>();

/** 撤销取消收藏：进度也放回去 */
export function restoreProgress(ids: string[]): void {
  const back = ids.filter(id => dropped.has(id));
  if (!back.length) return;
  const book = readBook();
  for (const id of back) {
    book[id] = dropped.get(id)!;
    dropped.delete(id);
  }
  writeBook(book);
}

/** 图纸取消收藏了：进度一起删，撤销时能放回 */
export function dropProgress(ids: string[]): void {
  const book = readBook();
  const had = ids.filter(id => book[id]);
  if (!had.length) return;
  for (const id of had) {
    dropped.set(id, book[id]);
    delete book[id];
  }
  writeBook(book);
}
