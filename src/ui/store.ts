// 我的收藏：用户点了「收藏」的图纸，存在当前浏览器的 localStorage 里。
// 存的是格子表格（几十 KB），打开能继续编辑；收藏之后的编辑自动跟着存。可以导出 / 导入 JSON 备份。
import { platform } from '@platform';
import type { CardLayer } from '../core/cardLayer';
import type { SizeId, StyleId } from '../core/config';
import type { Grid } from '../core/grid';
import { colorOf } from '../core/palette';
import { dropProgress, restoreProgress } from './beadProgress';
import { cleanRef, cleanTags } from './library';
import { validatePatternData } from './pngData';

export interface PatternEntry {
  id: string;
  name: string;
  size: SizeId;
  style: StyleId;
  fullBoard: boolean;
  mirrored: boolean;
  grid: Grid;
  cardLayer?: CardLayer;
  thumb: string; // 小缩略图 data URL，列表里用
  tags?: string[]; // 从图纸库收藏的带着图纸库的标签；自己做的没有
  libId?: string; // 从图纸库收藏的：对应图纸库里的 id，用来显示「已收藏」
  ref?: string; // 从图纸库拿去改 / 收藏的：原图文件名（只存名字，图在网站的 patterns/refs/ 里），编辑时能开原图小窗对照
  createdAt: number;
  updatedAt: number;
}

const KEY = 'bead-patterns-v1';
const listeners = new Set<(restored: boolean) => void>();

// 没读出来不等于没有收藏：读的时候出错（存储被禁用了）就不往回写，免得把还在的收藏盖成空的
let readFailed = false;
// 存着的内容不是一份收藏列表（不该发生；可能是别的版本写的）：覆盖之前先挪到旁边留一份
let unreadable: string | null = null;

// 校验不过、页面上不显示的条目（色号这一版不认识、别的版本写的格式）：原样留着，保存时跟着写回去。
// 读的时候就丢掉的话，下一次收藏会把它们永久删掉；留着，哪天又认得了还在
let hidden: unknown[] = [];

/** 一份存着的收藏拆成：能用的条目、要原样留着的条目。不是列表返回 null */
function parse(raw: string): { entries: PatternEntry[]; hidden: unknown[] } | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const entries: PatternEntry[] = [], rest: unknown[] = [];
  for (const item of data) {
    const e = toEntry(item);
    if (e) entries.push(e.thumb ? e : { ...e, thumb: makeThumb(e.grid) });
    else if (!isAutoSaved(item)) rest.push(item);
  }
  return { entries, hidden: rest };
}

function read(): PatternEntry[] {
  readFailed = false;
  unreadable = null;
  hidden = [];
  let raw: string | null;
  try {
    raw = platform.storage.getItem(KEY);
  } catch {
    readFailed = true;
    return [];
  }
  if (!raw) return [];
  const got = parse(raw);
  if (!got) {
    unreadable = raw;
    return [];
  }
  hidden = got.hidden;
  return got.entries;
}

const idOf = (item: unknown): unknown => (item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined);
/** 留着的条目接在后面一起存；和要存的条目同 id 的不留（导入备份、撤销放回了一份好的） */
function withHidden(entries: PatternEntry[], rest: unknown[]): unknown[] {
  if (!rest.length) return entries;
  const ids = new Set(entries.map(e => e.id));
  return [...entries, ...rest.filter(item => !ids.has(idOf(item) as string))];
}

/** 存不下时返回 false（浏览器空间满了），调用方提示用户 */
function write(entries: PatternEntry[], restored = false): boolean {
  let ok = !readFailed;
  if (ok && unreadable != null) {
    try { platform.storage.setItem(`${KEY}-unreadable`, unreadable); } catch { /* 留不下就算了，不能因为它以后都存不了 */ }
    unreadable = null;
  }
  try {
    if (ok) platform.storage.setItem(KEY, JSON.stringify(withHidden(entries, hidden)));
  } catch {
    ok = false;
  }
  listeners.forEach(fn => fn(restored));
  return ok;
}

/** 存储里的收藏被换了（平台存储晚一步才读出来）：让开着的列表重新读一遍 */
export function refreshPatterns(): void {
  listeners.forEach(fn => fn(false));
}

/**
 * 平台存储晚一步才读出来时用：stored 是平台上原来那份，current 是这期间页面上存的那份，按 id 并成一份。
 * 两边都有的留改得晚的；只在一边有的都留（这期间新做的图要存上，原来的收藏一张不少）。
 * 这期间取消的收藏会回来：分不清「取消了」和「当时没读到」，宁可多留。
 * 平台上那份读不懂、页面上没存过：原样返回平台上那份（不拿页面上的去盖；返回值和 stored 一样，存储那边就不会再写）
 */
export function mergeStored(stored: string, current: string | null): string {
  const old = parse(stored);
  if (!old) return stored;
  const now = current == null ? null : parse(current);
  if (!now) return stored;
  const byId = new Map<string, PatternEntry>();
  for (const e of old.entries) byId.set(e.id, e);
  for (const e of now.entries) {
    const was = byId.get(e.id);
    if (!was || e.updatedAt >= was.updatedAt) byId.set(e.id, e);
  }
  const entries = [...byId.values()];
  const seen = new Set<unknown>();
  const rest = [...old.hidden, ...now.hidden].filter(item => {
    const id = idOf(item);
    if (typeof id !== 'string') return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return JSON.stringify(withHidden(entries, rest));
}

/**
 * 收藏条目的校验：本地存储和备份文件都可能被改过，逐项检查类型和范围，不合格的整条丢掉，
 * 免得一条坏数据让「我的收藏」整页打不开。图纸本身走和 PNG 导入同一套校验（尺寸、色号）
 */
function toEntry(e: unknown): PatternEntry | null {
  if (!e || typeof e !== 'object') return null;
  const o = e as Record<string, unknown>;
  if (typeof o.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id)) return null;
  if (isAutoSaved(o)) return null;
  const data = validatePatternData(o);
  if (!data) return null;
  const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return {
    id: o.id,
    name: data.name,
    size: data.size,
    style: data.style,
    fullBoard: data.fullBoard,
    mirrored: data.mirrored,
    grid: data.grid,
    ...(data.cardLayer ? { cardLayer: data.cardLayer } : {}),
    thumb: typeof o.thumb === 'string' && o.thumb.startsWith('data:image/png;base64,') ? o.thumb : '',
    tags: cleanTags(o.tags),
    libId: typeof o.libId === 'string' && /^[\w-]{1,40}$/.test(o.libId) ? o.libId : undefined,
    ref: cleanRef(o.ref),
    createdAt: time(o.createdAt),
    updatedAt: time(o.updatedAt),
  };
}
const isEntry = (e: PatternEntry | null): e is PatternEntry => e !== null;
// 早期版本会自动存每次生成（starred: false），那些不算收藏，也不用留
function isAutoSaved(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { starred?: unknown }).starred === false;
}

const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
/** 卡片和大图标题上写的名字：没起名的写做的日期（12-31），不是一排「未命名」。存着的名字不动 */
export function displayName(e: Pick<PatternEntry, 'name' | 'createdAt'>): string {
  if (e.name && e.name !== '未命名') return e.name;
  if (!e.createdAt) return '未命名';
  const d = new Date(e.createdAt);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 最近改过的在前（刚做的、刚改的都在最上面） */
export function listPatterns(): PatternEntry[] {
  return read().sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

/** restored：这次是「撤销取消收藏」放回来的，和导入、新收藏分开 */
export function subscribe(fn: (restored: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 一颗豆画一个像素，页面上靠 image-rendering: pixelated 放大，图小、画得快
export function makeThumb(grid: Grid): string {
  const canvas = document.createElement('canvas');
  canvas.width = grid.width;
  canvas.height = grid.height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(grid.width, grid.height);
  grid.cells.forEach((code, i) => {
    if (!code) return;
    const hex = colorOf(code).hex;
    img.data[i * 4] = parseInt(hex.slice(1, 3), 16);
    img.data[i * 4 + 1] = parseInt(hex.slice(3, 5), 16);
    img.data[i * 4 + 2] = parseInt(hex.slice(5, 7), 16);
    img.data[i * 4 + 3] = 255;
  });
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

type Draft = Omit<PatternEntry, 'id' | 'thumb' | 'createdAt' | 'updatedAt'>;

/** 收藏一份，返回 id；浏览器空间满了返回 null */
export function createPattern(draft: Draft): string | null {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const now = Date.now();
  const entries = read();
  entries.push({ ...draft, id, thumb: makeThumb(draft.grid), createdAt: now, updatedAt: now });
  return write(entries) ? id : null;
}

/** 收藏后继续编辑，跟着存 */
/** 存不下时返回 false（浏览器空间满了），调用方提示用户 */
export function updatePattern(id: string, patch: Partial<Draft>): boolean {
  const entries = read();
  const e = entries.find(x => x.id === id);
  if (!e) return true;
  Object.assign(e, patch, { updatedAt: Date.now() });
  if (patch.grid) e.thumb = makeThumb(patch.grid);
  return write(entries);
}

export function deletePattern(id: string): void {
  if (write(read().filter(e => e.id !== id))) dropProgress([id]);
}

/** 一次取消几张收藏；返回删掉的那几张，「撤销」时交给 restorePatterns 原样放回 */
export function deletePatterns(ids: string[]): PatternEntry[] {
  const all = read();
  const gone = all.filter(e => ids.includes(e.id));
  if (gone.length && write(all.filter(e => !ids.includes(e.id)))) dropProgress(gone.map(e => e.id)); // 开拼的进度跟着图纸走
  return gone;
}

/** 撤销取消收藏：原样放回（id、时间都不变）；已经在的不重复放 */
export function restorePatterns(entries: PatternEntry[]): boolean {
  const all = read();
  const have = new Set(all.map(e => e.id));
  const back = entries.filter(e => !have.has(e.id));
  if (!write([...all, ...back], true)) return false;
  restoreProgress(back.map(e => e.id));
  return true;
}

export function getPattern(id: string): PatternEntry | undefined {
  return read().find(e => e.id === id);
}

export function exportPatterns(): Blob {
  const data = { app: 'doudou', version: 1, exportedAt: new Date().toISOString(), patterns: read() };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

/** 导入备份：同 id 的以文件里的为准；返回新加了几张、更新了几张（和收藏里一模一样的不算） */
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const MAX_BACKUP_ENTRIES = 500;
export async function importPatterns(file: File): Promise<{ added: number; updated: number }> {
  if (file.size > MAX_BACKUP_BYTES) throw new Error('文件太大');
  const text = await file.text();
  const data = JSON.parse(text);
  const incoming: unknown[] = Array.isArray(data) ? data : Array.isArray(data?.patterns) ? data.patterns : [];
  // 同一个文件里重复的 id 只留最后一条；最多 500 条
  const byId = new Map<string, PatternEntry>();
  for (const e of incoming.slice(0, MAX_BACKUP_ENTRIES).map(toEntry).filter(isEntry)) byId.set(e.id, e);
  const valid = [...byId.values()];
  if (!valid.length) throw new Error('文件里没有图纸');
  const before = read();
  const content = (e: PatternEntry) => JSON.stringify([e.name, e.size, e.style, e.fullBoard, e.mirrored, e.grid, e.tags ?? [], e.libId ?? '', e.ref ?? '', e.cardLayer ?? null]);
  let added = 0, updated = 0;
  for (const v of valid) {
    const old = before.find(e => e.id === v.id);
    if (!old) added++;
    else if (content(old) !== content(v)) updated++;
  }
  const entries = before.filter(e => !valid.some(v => v.id === e.id));
  // 缩略图现算，不信任文件里的
  for (const v of valid) entries.push({ ...v, thumb: makeThumb(v.grid) });
  if (!write(entries)) throw new Error('浏览器空间不够');
  return { added, updated };
}
