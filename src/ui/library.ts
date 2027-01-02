// 图纸库：整理好的现成图纸，源文件是 public/patterns/index.json（网站版打开页面时读一次；小工具版打包时筛一份带进包里）。
// 每张图纸直接存格子（一行一个字符串，像字符画），缩略图和大图都在浏览器里现画，不用另存图片。
// 标签只能从 tags.json 的固定词表里选，避免「猫」「猫咪」「小猫」各一个；尺寸标签按豆板自动给。
// 尺寸规则：读进来时把图案居中放到能装下它的最小豆板（52 / 78 / 104）上，超过 104×104 的不收。
// 系列：文件顶部的 series 清单写系列名、说明、封面，清单顺序就是显示顺序；每张图纸用 series 字段写它属于哪个系列。
import { cardFromMask, type CardLayer } from '../core/cardLayer';
import { SIZES, boardFor, type SizeId } from '../core/config';
import { beadCount, contentBounds, legendOf, placeOnBoard, type Grid } from '../core/grid';
import { isValidCode } from '../core/palette';
import { cellsFromRuns, unpackMask } from './libraryPack';
import { inSlices } from './slices';
import TAG_GROUPS from './tags.json';
import { platform } from '@platform';

// 标签分三层：大类（每张有且只有一个，写在第一个，决定它在「全部」里排在哪一段，词表顺序就是显示顺序）、细分、用途
export const CATEGORY_TAGS: readonly string[] = TAG_GROUPS['大类'];
export const DETAIL_TAGS: readonly string[] = TAG_GROUPS['细分'];
export const USE_TAGS: readonly string[] = TAG_GROUPS['用途'];
const KNOWN_TAGS = new Set([...CATEGORY_TAGS, ...DETAIL_TAGS, ...USE_TAGS]);

/** 图纸的大类在词表里排第几（没有大类的排最后） */
export function categoryRank(tags: readonly string[]): number {
  const c = tags.find(t => CATEGORY_TAGS.includes(t));
  return c ? CATEGORY_TAGS.indexOf(c) : CATEGORY_TAGS.length;
}

/** 图纸的大类：标签里第一个大类词（每张只有一个，见 scripts/normalize-tags.mjs），没有就是 null */
export function primaryCategory(tags: readonly string[]): string | null {
  return tags.find(t => CATEGORY_TAGS.includes(t)) ?? null;
}

/** 文件夹里卡片上的名字：以「系列名 · 」开头的去掉这段（「第五人格 · 守夜人」→「守夜人」） */
export function nameInSeries(name: string, series: string): string {
  // 「系列 · 名字」「系列·名字」「系列 名字」都认：库里三种写法都有（拉布布·橙色、猫猫星球 土星）；没有分隔的（金渐层伸懒腰）不拆
  if (!series) return name;
  for (const sep of [' · ', '·', ' ']) {
    if (!name.startsWith(series + sep)) continue;
    const rest = name.slice(series.length + sep.length).trim();
    if (rest && !rest.startsWith('·')) return rest;
  }
  return name;
}

export interface FilterChip { name: string; n: number }
export interface FilterItem { id: string; tags: readonly string[]; size: string | null }

/**
 * 筛选按钮：cats 是大类（单选，按每张图纸的大类数）；subs 是选中大类下的细分 / 用途标签（我的收藏用，图纸库看文件夹不用这排）；
 * sizes 是有图纸的豆板尺寸。整个范围都有的标签不出（点了等于没筛）
 */
export function buildFilters(items: readonly FilterItem[], cat: string | null): { cats: FilterChip[]; subs: FilterChip[]; sizes: FilterChip[] } {
  const count = (list: readonly FilterItem[], f: (i: FilterItem) => boolean) => list.filter(f).length;
  const cats = [...CATEGORY_TAGS].map(name => ({ name, n: count(items, i => primaryCategory(i.tags) === name) })).filter(c => c.n > 0);
  const scope = cat ? items.filter(i => primaryCategory(i.tags) === cat) : items;
  const subs = [...DETAIL_TAGS, ...USE_TAGS].filter(t => !CATEGORY_TAGS.includes(t)).map(name => ({ name, n: count(scope, i => i.tags.includes(name)) })).filter(c => c.n > 0 && c.n < scope.length);
  const sizes = Object.values(SIZES).map(s => ({ name: s.label, n: count(items, i => i.size === s.label) })).filter(c => c.n > 0);
  return { cats, subs, sizes };
}

export interface LibraryPattern {
  id: string;
  name: string;
  tags: string[];
  author: string;
  source: string;
  link: string | null;
  addedAt: string;
  mirrored: boolean;
  grid: Grid;
  cardLayer?: CardLayer;
  /** 属于哪个系列（系列 id），不属于写 null */
  series: string | null;
  /** 这是哪一张图纸的另一个尺寸（那张的 id）。图纸库里不单独出卡片，在那张的大图里切换；不是就写 null */
  variantOf: string | null;
  /** 原图文件名（在图纸库 index.json 同级的 refs/ 里），拿去改时编辑器里能开原图小窗对照；没有写 null。另一个尺寸没写就用主图的 */
  ref: string | null;
}

export interface LibrarySeries {
  id: string;
  name: string;
  /** 一句话说明，如「同一只猫的一组动作」 */
  note: string;
  /** 封面用哪张图纸（图纸 id），不写或找不到就用系列里第一张 */
  cover: string | null;
  /** 置顶：热门的系列排在图纸库最前面（几个都置顶时按清单先后） */
  pinned?: boolean;
  /** 紧跟在哪个系列后面（系列 id）：同一套动作换花色的几个系列（金渐层 → 布偶猫 → 暹罗猫 → 奶牛猫）不管怎么排都挨在一起 */
  after?: string;
}

export interface Library {
  patterns: LibraryPattern[];
  series: LibrarySeries[];
}

/** 系列至少几张才按系列显示，不够的当单张 */
export const SERIES_MIN = 3;
const ID = /^[a-z0-9-]{1,40}$/;

/** 格子里用的字符：'.' 是空格，其余按顺序对应 colors 里的色号 */
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MAX_SIDE = 200;

/** 只留词表里的标签，去重 */
export function cleanTags(tags: unknown): string[] {
  return Array.isArray(tags) ? [...new Set(tags.filter((t): t is string => typeof t === 'string' && KNOWN_TAGS.has(t)))] : [];
}

/** 图纸放在哪块豆板上：按颗数算（图纸库、收藏的图纸都已经是整块豆板）；超过 104 返回 null */
export function patternSizeLabels(item: { grid: Grid; sizes?: readonly { grid: Grid }[] }): string[] {
  return (item.sizes ?? [item]).flatMap(({ grid }) => {
    const size = sizeOf(grid);
    return size ? [SIZES[size].label] : [];
  });
}

export function sizeOf(grid: Grid): SizeId | null {
  return boardFor(grid.width, grid.height);
}

/** 「新手小图」的规则：放在 52 板上，颜色和颗数都不多，买得齐、拼得完 */
export const EASY_MAX = { colors: 15, beads: 1500 };
export function isEasy(grid: Grid): boolean {
  return sizeOf(grid) === 'small' && beadCount(grid) <= EASY_MAX.beads && legendOf(grid).length <= EASY_MAX.colors;
}

/** 按尺寸规则放到能装下图案的最小豆板上；超过 104×104 返回 null */
function toBoard(grid: Grid): Grid | null {
  const b = contentBounds(grid);
  const s = b ? boardFor(b.right - b.left + 1, b.bottom - b.top + 1) : 'small';
  return s ? placeOnBoard(grid, SIZES[s].board) : null;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 原图文件名：只认 refs/ 里的一个文件名（小写字母、数字、短横线 + 图片后缀），带路径、网址的一律不认 */
const REF = /^[a-z0-9][a-z0-9-]{0,54}\.(png|jpe?g|webp)$/;
export const cleanRef = (v: unknown): string | undefined => (typeof v === 'string' && REF.test(v) ? v : undefined);
/** 原图的地址：和图纸库 index.json 同级的 refs/ 文件夹 */
export const refUrl = (name: string) => `${import.meta.env.BASE_URL}patterns/refs/${name}`;

function decode(o: Record<string, unknown>): LibraryPattern | null {
  const id = text(o.id, 40);
  if (!ID.test(id)) return null;
  const colors = o.colors, rows = o.rows;
  if (!Array.isArray(colors) || colors.length > DIGITS.length || !colors.every(c => typeof c === 'string' && isValidCode(c))) return null;
  // 字符 → 色号先列成一张按字符编码查的表：整份图纸库四百多万格，逐格到 DIGITS 里找位置，读库要多花一倍时间
  const byChar: Array<string | null | undefined> = [];
  byChar[46] = null; // '.'
  for (let i = 0; i < colors.length; i++) byChar[DIGITS.charCodeAt(i)] = colors[i] as string;
  let width: number, cells: (string | null)[], mask = o.cardMask;
  if (rows === undefined && typeof o.r === 'string' && typeof o.w === 'number') {
    // 紧凑写法（小工具包里的图纸库，见 libraryPack.ts）：直接读出格子，规矩和下面一行行读的一样
    width = o.w;
    if (!Number.isInteger(width) || width < 1 || width > MAX_SIDE) return null;
    const got = cellsFromRuns(o.r, byChar, width * MAX_SIDE);
    if (!got || !got.length || got.length % width) return null;
    cells = got;
    if (mask === undefined && typeof o.m === 'string') mask = unpackMask(o.m, width);
  } else {
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_SIDE || !rows.every(r => typeof r === 'string')) return null;
    width = (rows[0] as string).length;
    if (width < 1 || width > MAX_SIDE) return null;
    cells = new Array<string | null>(width * rows.length);
    let at = 0;
    for (const row of rows as string[]) {
      if (row.length !== width) return null;
      for (let x = 0; x < width; x++) {
        const c = byChar[row.charCodeAt(x)];
        if (c === undefined) return null;
        cells[at++] = c;
      }
    }
  }
  const height = cells.length / width;
  const rawGrid = { width, height, cells };
  const card = cardFromMask(mask, rawGrid, o.mirrored === true);
  const grid = toBoard(rawGrid);
  if (!grid) return null;
  let cardLayer: CardLayer | undefined;
  const bounds = card && contentBounds(rawGrid);
  if (card && bounds) {
    const ox = Math.floor((grid.width - (bounds.right - bounds.left + 1)) / 2) - bounds.left;
    const oy = Math.floor((grid.height - (bounds.bottom - bounds.top + 1)) / 2) - bounds.top;
    const layer = new Array<string | null>(grid.cells.length).fill(null);
    card.grid.cells.forEach((c, i) => { if (c) layer[(Math.floor(i / width) + oy) * grid.width + i % width + ox] = c; });
    cardLayer = { ...card, grid: { ...grid, cells: layer } };
  }
  const link = text(o.link, 300);
  return {
    id,
    name: text(o.name, 30) || '未命名',
    tags: cleanTags(o.tags),
    author: text(o.author, 40),
    source: text(o.source, 60),
    link: /^https:\/\/[^\s"<>]+$/.test(link) ? link : null, // 只认 https 链接
    addedAt: text(o.addedAt, 10),
    mirrored: o.mirrored === true,
    grid,
    ...(cardLayer ? { cardLayer } : {}),
    series: ID.test(text(o.series, 40)) ? text(o.series, 40) : null,
    variantOf: ID.test(text(o.variantOf, 40)) ? text(o.variantOf, 40) : null,
    ref: cleanRef(o.ref) ?? null,
  };
}

function decodeSeries(o: Record<string, unknown>): LibrarySeries | null {
  const id = text(o.id, 40), name = text(o.name, 20);
  if (!ID.test(id) || !name) return null;
  const cover = text(o.cover, 40);
  const after = text(o.after, 40);
  return { id, name, note: text(o.note, 60), cover: ID.test(cover) ? cover : null, ...(o.pinned === true ? { pinned: true } : {}), ...(ID.test(after) && after !== id ? { after } : {}) };
}

/** 排好的系列里，写了 after 的挪到它跟的那个系列后面（跟同一个的按原来先后，能连成一串）；跟的系列不在这份清单里就原地不动，绕成圈的放最后 */
export function placeAfter<T extends { series: LibrarySeries }>(list: T[]): T[] {
  const ids = new Set(list.map(g => g.series.id));
  const follows = (g: T) => !!g.series.after && ids.has(g.series.after);
  const out = list.filter(g => !follows(g));
  let waiting = list.filter(follows);
  while (waiting.length) {
    const left: T[] = [];
    for (const g of waiting) {
      const i = out.findIndex(o => o.series.id === g.series.after);
      if (i < 0) { left.push(g); continue; }
      let j = i + 1;
      while (j < out.length && out[j].series.after === g.series.after) j++;
      out.splice(j, 0, g);
    }
    if (left.length === waiting.length) { out.push(...left); break; }
    waiting = left;
  }
  return out;
}

const objects = (list: unknown): Record<string, unknown>[] => (Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

function readSeries(raw: { series?: unknown }): LibrarySeries[] {
  const seen = new Set<string>();
  return objects(raw.series).flatMap(o => {
    const sr = decodeSeries(o);
    if (!sr || seen.has(sr.id)) return [];
    seen.add(sr.id);
    return [sr];
  });
}

/** 一张张读图纸：读得出来、id 没见过的放进 into */
function patternReader(series: LibrarySeries[], into: LibraryPattern[]): (o: Record<string, unknown>) => void {
  const seen = new Set<string>();
  const known = new Set(series.map(sr => sr.id));
  return o => {
    const p = decode(o);
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    into.push({ ...p, series: p.series && known.has(p.series) ? p.series : null });
  };
}

function finishLibrary(patterns: LibraryPattern[], series: LibrarySeries[]): Library {
  // 另一个尺寸必须指向一张真的在库里、自己不是「另一个尺寸」的图纸，否则当成普通的一张
  const mains = new Set(patterns.filter(p => !p.variantOf).map(p => p.id));
  const fixed = patterns.map(p => (p.variantOf && !mains.has(p.variantOf) ? { ...p, variantOf: null } : p));
  // 另一个尺寸没写原图就用主图的（同一张画出的几个尺寸共用一张原图）
  const refOf = new Map(fixed.filter(p => !p.variantOf).map(p => [p.id, p.ref]));
  return { patterns: fixed.map(p => (p.variantOf && !p.ref ? { ...p, ref: refOf.get(p.variantOf) ?? null } : p)), series };
}

/** 检查整份图纸库：格式不对的条目跳过，id 重复的只留第一个，写了清单里没有的系列当没写 */
export function parseLibrary(data: unknown): Library {
  const raw = (data ?? {}) as { patterns?: unknown; series?: unknown };
  const series = readSeries(raw);
  const patterns: LibraryPattern[] = [];
  objects(raw.patterns).forEach(patternReader(series, patterns));
  return finishLibrary(patterns, series);
}

/** 和 parseLibrary 结果一样，只是分成小段读、中间让出线程：整份图纸库一口气读完要一两百毫秒（慢手机上更久），这期间页面点不动 */
export async function parseLibraryInSlices(data: unknown): Promise<Library> {
  const raw = (data ?? {}) as { patterns?: unknown; series?: unknown };
  const series = readSeries(raw);
  const patterns: LibraryPattern[] = [];
  await inSlices(objects(raw.patterns), patternReader(series, patterns));
  return finishLibrary(patterns, series);
}

/** 同一张图的各个尺寸：主图加上指向它的那些，从小到大排。只有一个尺寸的不在返回里 */
export function sizeVariants(patterns: readonly LibraryPattern[]): Map<string, LibraryPattern[]> {
  const out = new Map<string, LibraryPattern[]>();
  for (const p of patterns) {
    if (!p.variantOf) continue;
    const main = patterns.find(m => m.id === p.variantOf);
    if (main) out.set(main.id, [...(out.get(main.id) ?? [main]), p]);
  }
  for (const list of out.values()) list.sort((a, b) => a.grid.width * a.grid.height - b.grid.width * b.grid.height);
  return out;
}

/** 按系列分组：够张数的系列按清单顺序排，系列里按图纸在文件里的先后；其余都是单张 */
export function groupSeries(lib: Library): { groups: Array<{ series: LibrarySeries; patterns: LibraryPattern[] }>; singles: LibraryPattern[] } {
  const groups = lib.series
    .map(series => ({ series, patterns: lib.patterns.filter(p => p.series === series.id) }))
    .filter(g => g.patterns.length >= SERIES_MIN);
  const grouped = new Set(groups.map(g => g.series.id));
  return { groups, singles: lib.patterns.filter(p => !p.series || !grouped.has(p.series)) };
}

let cache: Promise<Library> | null = null;

/** 读图纸库；读不到（断网、文件没了）就报错，下次调用重新读。retry：不等还没读完的那次，重新读一遍（网慢卡住时点「重试」） */
export function loadLibrary(retry = false): Promise<Library> {
  if (retry) cache = null;
  const p = (cache ??= platform.loadLibraryData().then(data => {
    if (data == null) throw new Error('图纸库读不到');
    return parseLibraryInSlices(data);
  }));
  p.catch(() => { if (cache === p) cache = null; });
  return p;
}
