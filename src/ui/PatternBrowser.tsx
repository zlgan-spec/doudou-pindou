// 图纸库和我的收藏共用的浏览方式（照着色卡库）：搜索框 + 一排标签 + 缩略图网格，点图放大看整张图纸，旁边一键下载。
// 图纸库：顶上一排按系列筛；「全部」里同一个系列的图纸放在一起、每个系列另起一行，卡片只放图。
// 系列可以自带分类（星露谷物语：精选、村民……整板），进去默认停在其中一类；这样的系列里能勾几个素材排成一板。
// 两处的「选择」都能算豆子：把选中的几张要备的豆加起来。
import type { CardLayer } from '../core/cardLayer';
import { Fragment, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ScrollBar, TOOL_GAP } from './ScrollBar';
import { SIZES, boardLabel, type SizeId, type StyleId } from '../core/config';
import { beadCount, legendOf, type Grid } from '../core/grid';
import { packSprites, type Box } from '../core/sprites';
import { renderSheet } from '../render/sheet';
import { BeadTotal } from './BeadTotal';
import { SheetStage } from './SheetStage';
import { DETAIL_TAGS, buildFilters, nameInSeries, patternSizeLabels, primaryCategory, sizeOf } from './library';
import { platform } from '@platform';
import type { ExportImage } from '../platform/types';
import { NoteToast, setToastHost } from './NoteToast';
import { embedPatternDataUrl, sheetFileName } from './pngData';
import { finishedUrl, saveRequest } from './saveFinished';
import { expandQuery, makeDoc, matchRank } from './search';

export interface BrowserItem {
  id: string;
  name: string;
  tags: string[];
  grid: Grid;
  cardLayer?: CardLayer;
  mirrored: boolean;
  /** 缩略图（data URL）。图纸库给的是一个函数：卡片滚到跟前才画，进页面时不用把上千张都画一遍 */
  thumb: string | (() => string);
  /** 作者 · 出处，图纸库才有 */
  credit?: ReactNode;
  /** 同一张图的各个尺寸（含自己，从小到大）。有的话大图里能切换，下载、收藏、拿去改都跟着选中的尺寸走 */
  sizes?: BrowserItem[];
  /** 卡片便签和大图标题上写的短名字（星露谷的素材名、合图短名）；不写就从名字里去掉「系列名 · 」 */
  label?: string;
  /** 我的收藏的卡片上写的更短的名字；不写就和大图标题一样（label ?? name） */
  card?: string;
  /** 这个素材所在的合图：出处后面跟一个能点的短名，点了大图换成那张 */
  from?: { id: string; label: string };
  /** 这张合图上的素材：大图按钮下面列出名字，点了换成那个素材；id 是 null 的只写名字、点不了 */
  parts?: Array<{ id: string | null; name: string }>;
  /** 图案只占图纸中间一小块时它在哪（格子坐标）；大图打开仍先看整张 */
  focus?: Box;
  /** 搜索时除了名字还认的词（别名） */
  keys?: string[];
  /** 平时不进搜索结果、也不进「全部」的列表，只有搜的词和其中一个一模一样才出现（星露谷的合图：它上面的素材已经各有卡片） */
  exact?: string[];
}

interface Props {
  items: BrowserItem[];
  /** 大图下面那排按钮；close 用于点了「改图纸」之类要离开的操作；look 是「看成品」开关按钮（字不变，按下变白底描边），由各页放在最前面（顺序：看成品、改图纸、存相册） */
  actions: (item: BrowserItem, close: () => void, look: ReactNode) => ReactNode;
  /** 我的收藏：右上角「选择」，勾几张一起取消收藏 */
  onRemove?: (ids: string[]) => void;
  /** 图纸库里能排板的系列：勾几个素材点「拼一板」，排好的那一板交出去（存进收藏、打开去改） */
  onCompose?: (board: Grid, picked: BrowserItem[]) => void;
  /** 图纸库才有：「全部」里按系列摆，点进去看整套（我的收藏不分组） */
  series?: SeriesGroup[];
  /** 图纸库「全部」的摆法：按大类分段，每段系列在前、单张在后，一块一行（排好的顺序，见 Patterns.tsx） */
  blocks?: BrowserItem[][];
}

const ALL = '全部';
/** 不成系列的单张收在这个文件夹里 */
const SINGLES = 'singles';

function sizeLabel(grid: Grid): string | null {
  const s = sizeOf(grid);
  return s ? SIZES[s].label : null;
}

type SheetSource = { name: string; grid: Grid; mirrored: boolean; size?: SizeId; style?: StyleId; fullBoard?: boolean; cardLayer?: CardLayer };

/** 画要保存的图纸 PNG（带格子表格，拿回做豆图能接着改） */
function sheetImages(p: SheetSource, codes: boolean): ExportImage[] {
  return [{
    name: sheetFileName(p.name, p.mirrored),
    url: embedPatternDataUrl(
      renderSheet(p.grid, { mirrored: p.mirrored, scale: platform.exportScale(p.grid), title: p.name, codes }).toDataURL('image/png'),
      { name: p.name, size: p.size ?? sizeOf(p.grid) ?? 'small', style: p.style ?? 'sticker', fullBoard: p.fullBoard ?? false, mirrored: p.mirrored, grid: p.grid, cardLayer: p.cardLayer },
    ),
  }];
}

/** 保存整张图纸（网站版下载、小工具版存相册），PNG 里带着格子表格，拿回做豆图能接着改 */
export function downloadSheet(p: SheetSource): Promise<void> {
  return platform.exportSheet({ title: p.name, fileName: sheetFileName(p.name, p.mirrored), build: codes => sheetImages(p, codes) });
}

/**
 * 大图旁的「存相册」按钮：在干活时转圈、点不了，免得连点下好几份。
 * 小工具版传 sheet：打开大图（或换尺寸）后先在空闲时把图画好，点一下直接存相册，不再弹预览；存完底部提示「已保存到相册」。
 * 平台要求存相册由点击直接触发，所以图没画好时就在这次点击里当场画（会卡一下），不等异步
 */
export function SheetExportButton({ onExport, sheet }: { onExport: () => Promise<void>; sheet?: SheetSource }) {
  const [busy, setBusy] = useState(false);
  const finished = useContext(LookFinished); // 大图开着「看成品」：存的是成品图，看到什么存什么
  const quick = platform.quickSave && sheet ? platform.quickSave : null;
  const ready = useRef<{ for: SheetSource; urls: string[] } | null>(null);
  useEffect(() => {
    if (!quick || !sheet) return;
    const t = window.setTimeout(() => { ready.current = { for: sheet, urls: sheetImages(sheet, true).map(i => i.url) }; }, 120); // 等大图先画出来
    return () => window.clearTimeout(t);
  }, [quick, sheet?.grid]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = () => {
    if (busy) return;
    const done = () => setBusy(false);
    if (quick && sheet) {
      const sheets = () => (ready.current?.for.grid === sheet.grid ? ready.current.urls : sheetImages(sheet, true).map(i => i.url));
      const urls = finished ? [finishedUrl(sheet)] : sheets();
      setBusy(true);
      // 同步发出：第一个平台接口在这次点击里调用
      quick(urls, { kind: finished ? 'finished' : 'sheet', other: finished ? sheets : () => [finishedUrl(sheet)] }).then(done, done);
      return;
    }
    setBusy(true);
    // 不用 finally：Chrome 61（小工具老安卓）没有
    (sheet ? platform.exportSheet(saveRequest(sheet, finished, sheet.name, codes => sheetImages(sheet, codes))) : onExport()).then(done, done);
  };
  return (
    <button className={`btn primary pill ${busy ? 'busy' : ''}`} onClick={run} disabled={busy}>
      {busy ? platform.copy.exportingLabel : platform.copy.sheetExportLabel}
    </button>
  );
}

/** 大图现在是不是开着「看成品」，保存键照它决定存哪种图 */
const LookFinished = createContext(false);

/** 图纸库的一个系列（文件夹），我的收藏没有 */
export interface SeriesGroup {
  id: string;
  name: string;
  /** 文件夹里的全部图纸；文件夹上的数字就是它的个数 */
  items: BrowserItem[];
  /** 自带分类：标题后面那排括号里的字。进来默认选中 defaultCat，再点一下选中的那项 = 看全部 items */
  cats?: Array<{ id: string; name: string; items: BrowserItem[]; /** 这一类用大卡片（整板） */ big?: boolean }>;
  defaultCat?: string;
  /** 旧网址：这些系列 id 也打开这个文件夹，落在对应的分类 */
  routes?: Record<string, string>;
  /** 文件夹上露出来的三张（中、左、右）；不写就是前三张 */
  cover?: BrowserItem[];
  /** 小卡片：一行多放几个（几百个十几格的小素材，用大卡片要翻很久） */
  mini?: boolean;
  /** 数量的单位，默认「张」 */
  unit?: string;
  /** 网格最下面的一行小字；空着不显示 */
  note?: string;
  /** 搜这些词等于搜系列名（stardew → 星露谷物语） */
  aliases?: string[];
  /** 能勾几个素材排成一板（要同时给 onCompose） */
  compose?: boolean;
  /** 按规则凑出来的文件夹（新手小图）：只在「全部」下出现；里面的图纸还算在各自的系列里 */
  rule?: boolean;
  /** 打开大图时先看哪个尺寸（「52×52」） */
  prefer?: string;
}

/** 搜不到时给的几个词，点了直接搜（都保证有结果） */
const HOT_WORDS = ['祝尼魔', '猫', '圣诞', '小樱'];

// 函数形式的缩略图画过一次就记住（Patterns 里另有一份按图纸 id 的缓存，这里省掉再问一遍）
const drawn = new WeakMap<() => string, string>();
function thumbOf(thumb: BrowserItem['thumb']): string {
  if (typeof thumb === 'string') return thumb;
  let url = drawn.get(thumb);
  if (url === undefined) drawn.set(thumb, (url = thumb()));
  return url;
}

// 卡片离屏幕还有一屏左右时开始画它的缩略图：全页共用一个观察器。老内核没有 IntersectionObserver 就直接画
const waiting = new WeakMap<Element, () => void>();
let watcher: IntersectionObserver | null = null;
function whenNear(el: Element, run: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { run(); return () => {}; }
  watcher ??= new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      watcher!.unobserve(e.target);
      const fn = waiting.get(e.target);
      waiting.delete(e.target);
      if (fn) fn();
    }
  }, { rootMargin: '600px 0px' });
  waiting.set(el, run);
  watcher.observe(el);
  return () => { waiting.delete(el); watcher!.unobserve(el); };
}

function Thumb({ src }: { src: BrowserItem['thumb'] }) {
  const img = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState(() => (typeof src === 'string' ? src : drawn.get(src) ?? ''));
  useEffect(() => {
    if (typeof src === 'string' || drawn.has(src)) { setUrl(thumbOf(src)); return; }
    setUrl('');
    return img.current ? whenNear(img.current, () => setUrl(thumbOf(src))) : undefined;
  }, [src]);
  return <img ref={img} src={url || undefined} alt="" />;
}

// 卡片分批放进页面：先放一屏多一点，快滚到跟前时再接着放。几百张一次全放（搜「星露谷」441 张），慢手机上点一下要卡三四百毫秒。
// 翻页、全选、搜索算的都是整份列表，不受这里影响。老内核没有 IntersectionObserver 就一次全放
const FIRST_BATCH = 60, NEXT_BATCH = 120;
const BATCHED = typeof IntersectionObserver !== 'undefined';
function useBatches(total: number, view: string): { shown: number; more: (el: HTMLElement | null) => void } {
  const [grown, setGrown] = useState({ view, n: FIRST_BATCH });
  // 换了一种看法（搜别的词、换分类、换文件夹）就从头来；同一种看法下列表自己变了（取消了一张收藏）不重来，不然页面会跳回前面。
  // 记着是哪种看法下长出来的，不用等下一轮渲染再清
  const n = grown.view === view ? grown.n : FIRST_BATCH;
  const shown = BATCHED ? Math.min(n, total) : total;
  const watching = useRef<IntersectionObserver | null>(null);
  // 列表末尾放一个看不见的记号：它离屏幕不到两屏时接着放下一批。每放完一批重新挂一次，记号还在跟前就马上再放（一路快滚也跟得上）
  const more = useCallback((el: HTMLElement | null) => {
    watching.current?.disconnect();
    watching.current = null;
    if (!el) return;
    watching.current = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setGrown({ view, n: shown + NEXT_BATCH });
    }, { rootMargin: '1600px 0px' });
    watching.current.observe(el);
  }, [view, shown]);
  return { shown, more };
}

/** 旧的系列页网址 #/patterns/s/<系列 id> 还能用：打开就是选中这个系列 */
const seriesOfHash = () => /^#\/patterns\/s\/([a-z0-9-]+)/.exec(window.location.hash)?.[1] ?? null;

/**
 * 卡片：图纸库只放一张图（名字在悬停提示和大图里），打开文件夹时左下角贴一张写名字的小便签（label），不占高度；我的收藏下面写名字 + 豆板。
 * clear：图往上让，不被便签盖住（小素材的脚、鞋正好在左下角）
 */
function Card({ item, i, bare, label, clear, onOpen, picked }: { item: BrowserItem; i: number; bare: boolean; label?: string; clear?: boolean; onOpen: (id: string) => void; picked?: boolean }) {
  const name = bare ? item.name : item.label ?? item.name;
  return (
    <li style={{ '--i': Math.min(i, 40) } as CSSProperties} className={picked === undefined ? undefined : picked ? 'pick on' : 'pick'}>
      <button onClick={() => onOpen(item.id)} aria-label={picked === undefined ? `查看 ${name}` : `${picked ? '取消选中' : '选中'} ${name}`} aria-pressed={picked} title={name}>
        <span className={`color-chip pattern-thumb ${bare && label && clear ? 'clear' : ''}`}><Thumb src={item.thumb} />{bare && label && <b className="pattern-tag">{label}</b>}</span>
        {!bare && (
          <span className="color-meta">
            <b>{item.card ?? name}</b>
            <small className="pattern-size">{sizeLabel(item.grid) ?? `${item.grid.width}×${item.grid.height}`}</small>
          </span>
        )}
      </button>
    </li>
  );
}

export function PatternBrowser({ items, actions, series = [], blocks: allBlocks, onRemove, onCompose }: Props) {
  // 选择模式：点卡片是勾选。我的收藏：底部一条「全选 / 取消收藏 / 算豆子」；能排板的系列：「算豆子 / 拼一板」
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const stopSelecting = () => { setSelecting(false); setChosen(new Set()); };
  const [note, setNote] = useState('');
  const clearNote = useCallback(() => setNote(''), []);
  const [totalOpen, setTotalOpen] = useState(false);
  const catsRef = useRef<HTMLDivElement>(null);
  const folderSubsRef = useRef<HTMLDivElement>(null);
  const library = series.length > 0;
  const [query, setQuery] = useState('');
  // 每张图纸算在哪个系列里（按规则凑的文件夹不算：里面的图纸各有自己的系列）；系列的搜索别名
  const seriesOf = useMemo(() => {
    const map = new Map<string, SeriesGroup>();
    for (const s of series) if (!s.rule) for (const i of [...s.items, ...(s.cats ?? []).flatMap(c => c.items)]) map.set(i.id, s);
    return map;
  }, [series]);
  // 图纸归哪个大类：有系列的跟着系列走（看系列第一张），和文件夹摆在哪一类是同一条规则，标签上的数字才和点进去看到的一样
  // （世界名画里有人物也有风景，整个文件夹在「人物」下；按每张自己的标签数，「其他 1」点进去是空的）
  const catOf = useCallback((i: BrowserItem) => primaryCategory((seriesOf.get(i.id)?.items[0] ?? i).tags), [seriesOf]);
  // 图纸库默认是一面「文件夹」：一个系列一个文件夹（不成系列的收在「散装」里），点一下打开；上面一排大类只是把文件夹筛少一点。
  // 我的收藏没有系列：一排大类、一排标签。尺寸是搜索框旁边的下拉
  const [cat, setCat] = useState<string | null>(null);
  const [subPick, setSubPick] = useState<{ of: string | null; sub: string | null } | null>(null);
  const [size, setSize] = useState('');
  const [open, setOpen] = useState<string | null>(seriesOfHash);   // 打开的文件夹（系列 id）；网址 #/patterns/s/<id>，浏览器的后退就是合上
  const [activeId, setActiveId] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setOpen(seriesOfHash());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  // 打开文件夹从头看（换网址时整页本来就回顶）；合上回到刚才翻到的那一排
  const wallY = useRef(0);
  useLayoutEffect(() => { if (!open) window.scrollTo({ top: wallY.current, behavior: 'instant' }); }, [open]);

  // 图纸库照排好的顺序（同一系列挨在一起）；我的收藏照自己的顺序
  const ordered = useMemo(() => (library && allBlocks ? allBlocks.flat() : items), [library, allBlocks, items]);
  const byId = useMemo(() => new Map([...items, ...ordered].map(i => [i.id, i])), [items, ordered]);
  const active = activeId ? byId.get(activeId) ?? null : null;
  const folders = useMemo((): SeriesGroup[] => {
    if (!library) return [];
    const singles = ordered.filter(i => !seriesOf.has(i.id));
    return [...series, ...(singles.length ? [{ id: SINGLES, name: '散装', items: singles }] : [])];
  }, [library, series, ordered, seriesOf]);
  const openFolder = (open && folders.find(f => f.id === open || !!f.routes?.[open])) || null;

  const filters = useMemo(() => buildFilters(
    items.map(i => ({ id: i.id, tags: (seriesOf.get(i.id)?.items[0] ?? i).tags, size: sizeLabel(i.grid) })), library ? null : cat,
  ), [items, cat, library, seriesOf]);
  // 只改网址，open 跟着 hashchange 走：这样点按钮和按浏览器后退是同一条路
  const go = (id: string | null) => { if (id) wallY.current = window.scrollY; window.location.hash = id ? `#/patterns/s/${id}` : '#/patterns'; };
  const pickCat = (c: string | null) => { setCat(c); if (open) { wallY.current = 0; go(null); } };

  const q = query.trim().toLowerCase();
  // 在能排板的系列里勾选时，搜索只在这个系列里找（别的系列的图排不进来），标题那一行留着
  const composing = selecting && !!openFolder?.compose;
  const inFolder = !!openFolder && (!q || composing);
  // 文件夹墙：没在搜、没选尺寸、没打开文件夹时
  const wall = library && !q && !size && !openFolder;
  // 标题后面那排筛选。系列自带分类的用它的；否则看能不能按细分标签分成几组（比如第五人格的求生者 / 监管者，每张都带其中一个）：
  // 只有一部分图纸带的标签（哆啦 A 梦里的「猫咪」）、整个文件夹都有的标签都不出
  const folderSubs = useMemo((): Array<{ id: string; name: string; n: number }> => {
    if (!library || !openFolder || !inFolder) return [];
    if (openFolder.cats) return openFolder.cats.map(c => ({ id: c.id, name: c.name, n: c.items.length }));
    const chips = [...DETAIL_TAGS].map(name => ({ id: name, name, n: openFolder.items.filter(i => i.tags.includes(name)).length }))
      .filter(c => c.n > 0 && c.n < openFolder.items.length);
    const covered = openFolder.items.every(i => chips.some(c => i.tags.includes(c.name)));
    return chips.length > 1 && covered ? chips : [];
  }, [library, openFolder, inFolder]);
  // 换文件夹、合上文件夹时筛选回到默认：一般是「全部」，自带分类的系列是它的默认分类（旧网址进来的落在对应那一类）。
  // 选过的记着是在哪个网址下选的，换了网址就不算数，不用等下一轮渲染再清
  const defaultSub = openFolder?.cats ? openFolder.routes?.[open ?? ''] ?? openFolder.defaultCat ?? null : null;
  const sub = subPick && subPick.of === open ? subPick.sub : library ? defaultSub : null;
  const setSub = (s: string | null) => setSubPick({ of: open, sub: s });
  useEffect(() => { if (!open) setSubPick(null); }, [open]); // 合上再打开同一个文件夹：也回到默认
  const subOn = library ? (folderSubs.some(c => c.id === sub) ? sub : null) : sub;
  const catOn = openFolder?.cats?.find(c => c.id === subOn) ?? null;
  // 换了分类：把选中的那项滑进看得见的范围（手机上分类这一段横着滑，旧网址进来可能落在最后几项）
  useEffect(() => {
    const row = folderSubsRef.current, on = row?.querySelector<HTMLElement>('button.on');
    if (!row || !on || row.scrollWidth <= row.clientWidth) return;
    const r = row.getBoundingClientRect(), b = on.getBoundingClientRect();
    if (b.left < r.left + 16) row.scrollLeft -= r.left + 16 - b.left;
    else if (b.right > r.right - 16) row.scrollLeft += b.right - (r.right - 16);
  }, [subOn, open]);
  // 离开能排板的系列（合上、去了别的文件夹）就退出勾选
  useEffect(() => { if (library) { setSelecting(false); setChosen(c => (c.size ? new Set() : c)); } }, [library, openFolder?.id]);

  const shownFolders = useMemo(() => folders
    .map(f => (f.id === SINGLES && cat ? { ...f, items: f.items.filter(i => primaryCategory(i.tags) === cat) } : f))
    .filter(f => f.items.length && (!cat || (!f.rule && primaryCategory(f.items[0].tags) === cat))), [folders, cat]);

  // 大类后面的数字 = 点进去那些文件夹上的数字加起来（星露谷按拆出来的素材数，不按原来的合图数）。
  // 按规则凑的文件夹（新手小图）不算：里面的图纸已经在各自的系列里数过了
  const catCounts = useMemo(() => {
    const map = new Map<string | null, number>();
    const add = (c: string | null, n: number) => map.set(c, (map.get(c) ?? 0) + n);
    for (const f of folders) {
      if (f.rule) continue;
      add(null, f.items.length);
      if (f.id === SINGLES) for (const i of f.items) add(primaryCategory(i.tags) ?? '', 1);
      else add(primaryCategory(f.items[0].tags) ?? '', f.items.length);
    }
    return map;
  }, [folders]);

  // 搜索：名字、短名、别名、标签、尺寸、系列名和系列的别名。每张图纸要比的词先备好，打字时只做比较
  const docs = useMemo(() => new Map(ordered.map(i => {
    const s = seriesOf.get(i.id);
    return [i.id, makeDoc({ name: i.label ?? i.name, more: [i.name, nameInSeries(i.name, s?.name ?? '')], keys: [...i.tags, ...patternSizeLabels(i), s?.name ?? '', ...(s?.aliases ?? []), ...(i.keys ?? [])], exact: i.exact })];
  })), [ordered, seriesOf]);
  // 自带分类的系列里不出尺寸下拉（里面全是同一块板），之前在外面选过的尺寸进来也不算
  const sizeOn = inFolder && openFolder?.cats ? '' : size;
  const list = useMemo(() => {
    const sized = (i: BrowserItem) => !sizeOn || patternSizeLabels(i).includes(sizeOn);
    if (q) {
      const terms = expandQuery(q);
      const pool = composing ? ordered.filter(i => seriesOf.get(i.id) === openFolder) : ordered;
      // 排序：名字一模一样的 → 名字里有的 → 别名、标签、系列里有的（档次见 matchRank）；同一档照图纸库原来的先后
      const hits = pool
        .filter(i => (composing || !cat || catOf(i) === cat) && sized(i))
        .map((item, at) => ({ item, at, rank: matchRank(docs.get(item.id)!, terms) }))
        .filter(x => x.rank >= 0);
      // 我的收藏照旧按最近改过的排，不按档次重排
      return (library ? hits.sort((a, b) => a.rank - b.rank || a.at - b.at) : hits).map(x => x.item);
    }
    if (openFolder) return (catOn ? catOn.items : subOn ? openFolder.items.filter(i => i.tags.includes(subOn)) : openFolder.items).filter(sized);
    return ordered.filter(i => !i.exact && (!cat || catOf(i) === cat) && (!subOn || i.tags.includes(subOn)) && sized(i));
  }, [ordered, openFolder, composing, q, cat, catOf, subOn, catOn, sizeOn, seriesOf, docs]);
  const blocks = useMemo(() => [list], [list]);
  const batches = useBatches(list.length, [q, cat, subOn, sizeOn, openFolder?.id, composing].join('\n'));

  // 网站版：← → 切上面那排大类；打开了文件夹就切文件夹里的细分（没有细分不动，不合上文件夹）
  const arrowRow = useRef(() => null as HTMLElement | null);
  arrowRow.current = () => (inFolder ? folderSubsRef.current : catsRef.current);
  useEffect(() => platform.arrowTabs?.(() => arrowRow.current()), []);

  // 大图里翻页的顺序 = 页面上从左到右、从上到下的顺序；首尾相接。
  // 从出处、素材名跳到一张不在这个列表里的图时，翻页从跳出去之前那张接着走（箭头不消失、不变灰）
  const order = useMemo(() => blocks.flat(), [blocks]);
  const stepFrom = useRef<string | null>(null);
  const inOrder = (id: string | null) => !!id && order.some(i => i.id === id);
  const show = (id: string) => { if (inOrder(id)) stepFrom.current = id; setActiveId(id); };
  const step = (d: 1 | -1) => {
    const here = inOrder(activeId);
    const at = order.findIndex(i => i.id === (here ? activeId : stepFrom.current));
    if (!order.length) return;
    // 两张都不在列表里了（列表换过）：往后翻从第一张起，往前翻从最后一张起
    show(order[((at < 0 ? (d > 0 ? -1 : 0) : at) + d + order.length) % order.length].id);
  };

  // 勾选。能排板的系列每勾一个就排一次：哪块板都放不下的那一个不勾上
  const picked = useMemo(() => [...chosen].map(id => byId.get(id)).filter((i): i is BrowserItem => !!i), [chosen, byId]);
  const packed = useMemo(() => (composing && picked.length ? packSprites(picked.map(i => i.grid)) : null), [composing, picked]);
  const packedColors = useMemo(() => (packed ? legendOf(packed.grid).length : 0), [packed]);
  const toggleChosen = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      if (composing && !packSprites([...next].flatMap(x => byId.get(x)?.grid ?? []))) { setNote('一板放不下了'); return; }
    }
    setChosen(next);
  };
  const unit = openFolder?.unit ?? '张';

  // 卡片和大图标题：进了系列（或搜索结果里）已经知道是哪个系列，名字去掉「系列名 · 」前缀；下载、存相册的图纸上仍是全称。
  // 新手小图是从各系列凑的，留着系列名（「布偶猫 站立」），不然分不清是谁；星露谷的素材名自己说得清，照旧写短名
  const gathered = inFolder && !q && !!openFolder?.rule;
  const shortName = (item: BrowserItem) => (!library || gathered ? item.label ?? item.name
    : inFolder || q ? item.label ?? nameInSeries(item.name, (openFolder && !q ? openFolder : seriesOf.get(item.id))?.name ?? '') : undefined);
  const mini = inFolder && !!openFolder?.mini && (!!q || !catOn?.big);
  let n = 0;
  return (
    <>
      <div className="color-tools">
        <div className="search-row">
          <label className="search">
            <svg viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={library ? '搜名字或系列' : '搜名字'} maxLength={20} aria-label="搜索图纸" />
          </label>
          {filters.sizes.length > 1 && !(inFolder && openFolder?.cats) && (
            <select className="size-pick" value={size} onChange={e => setSize(e.target.value)} aria-label="豆板尺寸">
              <option value="">全部尺寸</option>
              {filters.sizes.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
          )}
          {(onRemove ? items.length > 0 : inFolder && !!openFolder?.compose && !!onCompose) && <button className={`btn pill select-toggle ${selecting ? 'on' : ''}`} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>{selecting ? '完成' : '选择'}</button>}
        </div>
        {/* 第三行随状态换：没进系列时是大类标签；进了系列换成「← 全部系列 + 系列名 + 组别」（2026-12-05 定：固定区始终只有搜索一行 + 这一行） */}
        {/* 我的收藏不出标签（2026-12-05 定：全部、游戏人物、求生者这些按钮先不要，以后再做收藏的分类） */}
        {library && filters.cats.length > 1 && !inFolder && (
          <>
            <ScrollBar target={catsRef} axis="x" gap={TOOL_GAP} deps={[filters.cats.length]} />
            <div className="chips" ref={catsRef} role="tablist" aria-label="大类">
              <button role="tab" aria-selected={!cat} className={!cat ? 'on' : ''} onClick={() => pickCat(null)}>{ALL}<small>{catCounts.get(null)}</small></button>
              {filters.cats.map(c => (
                <button key={c.name} role="tab" aria-selected={cat === c.name} className={cat === c.name ? 'on' : ''} onClick={() => pickCat(c.name)}>
                  {c.name}<small>{catCounts.get(c.name)}</small>
                </button>
              ))}
            </div>
          </>
        )}
        {inFolder && (
          <>
            {/* 自带分类的系列一行八项，手机上放不下：分类自己横着滑（返回键和系列名不动），下面出同一种细滚动条（滑动区上下各多出 4px 的点击区，滚动条往上收 4px） */}
            {openFolder!.cats && <ScrollBar target={folderSubsRef} axis="x" gap={TOOL_GAP - 4} deps={[open, folderSubs.length]} />}
            <div className={`folder-head ${openFolder!.cats ? 'wide' : ''}`}>
              <button className="btn link folder-up" onClick={() => go(null)}>← <span>全部系列</span></button>
              <b>{openFolder!.name}</b><small>{openFolder!.items.length}</small>
              {/* 能分组的系列（第五人格的求生者 / 监管者）：紧跟在张数后面、括号括起来的文字，点了筛选；和系列名一起固定在顶部 */}
              {folderSubs.length > 0 && (
                <div className="chips sub folder-subs" ref={folderSubsRef} role="tablist" aria-label="标签">
                  {/* 没有「全部」：默认就是全部，点一个只看这一组，再点一下取消；点另一个直接换过去（2026-12-05 定） */}
                  <span className="paren" aria-hidden>(</span>
                  {folderSubs.map((c, i) => (
                    <Fragment key={c.id}>
                      {i > 0 && <span className="sep" aria-hidden>/</span>}
                      <button role="tab" aria-selected={subOn === c.id} className={subOn === c.id ? 'on' : ''} onClick={() => setSub(subOn === c.id ? null : c.id)}>
                        {c.name}<small>{c.n}</small>
                      </button>
                    </Fragment>
                  ))}
                  <span className="paren" aria-hidden>)</span>
                </div>
              )}
            </div>
          </>
        )}
      </div>


      {wall ? (
        <ul className="folder-grid">
          {shownFolders.map((f, i) => (
            <li key={f.id} style={{ '--i': Math.min(i, 40) } as CSSProperties}>
              <button className="folder" onClick={() => go(f.id)} aria-label={`打开 ${f.name}，${f.items.length} ${f.unit ?? '张'}`}>
                <span className="folder-back" aria-hidden />
                <span className="folder-papers" aria-hidden>
                  {(f.cover ?? f.items.slice(0, 3)).map(it => <Thumb key={it.id} src={it.thumb} />)}
                </span>
                <span className="folder-front"><b>{f.name}</b><small>{f.items.length}</small></span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {wall ? null : !list.length ? (
        library && q && !composing && !size && !cat ? (
          // 图纸库里搜不到：给几个一定有结果的词，再给一条自己做的路
          <div className="search-empty">
            <p className="color-hint">没找到「{query.trim()}」</p>
            <div className="hot-words">{HOT_WORDS.map(w => <button key={w} onClick={() => setQuery(w)}>{w}</button>)}</div>
            <a className="btn pill" href="#/make">做一张</a>
          </div>
        ) : (
          <p className="color-hint">{q && (size || cat || subOn) ? '当前筛选无结果，试试其他筛选或关键词' : <>没有找到{query.trim() ? `「${query.trim()}」` : '这一类的图纸'}，换个{query.trim() ? '名字' : '筛选'}试试</>}</p>
        )
      ) : (
        // 图纸库打开文件夹或搜索时，卡片上显示名字；我的收藏和色卡库同一套卡片
        <div className="pattern-blocks">
          {blocks.map((b, bi) => (
            <ul key={bi} className={`color-grid ${library ? 'pattern-grid' : ''} ${mini ? 'mini' : ''}`}>
              {/* 后面接着放进来的卡片不排队等入场（i = 0）：滚到跟前要马上看得见 */}
              {b.slice(0, batches.shown).map(item => <Card key={item.id} item={item} i={n++ < FIRST_BATCH ? n - 1 : 0} bare={library} label={shortName(item)} clear={gathered || !!item.focus} onOpen={selecting ? toggleChosen : show} picked={selecting ? chosen.has(item.id) : undefined} />)}
            </ul>
          ))}
          {batches.shown < list.length && <div ref={batches.more} aria-hidden />}
        </div>
      )}
      {inFolder && !!openFolder!.note && <p className="fine folder-note">{openFolder!.note}</p>}

      {selecting && (composing ? (
        <div className="select-bar" role="toolbar" aria-label="选中的素材">
          <span className="wide">已选 {chosen.size}{packed ? ` · ${packed.side} 板 · ${packedColors} 色` : ''}</span>
          <button className="btn pill" disabled={!chosen.size} onClick={() => setTotalOpen(true)}>算豆子</button>
          <button className="btn primary pill" disabled={chosen.size < 2 || !packed} onClick={() => { if (packed) { onCompose!(packed.grid, picked); stopSelecting(); } }}>拼一板</button>
        </div>
      ) : (
        <div className="select-bar" role="toolbar" aria-label="选中的图纸">
          <span>已选 {chosen.size} 张</span>
          {/* 字不跟着变（变了整条会左右挪）：全选中时是按下的样子，再点一下全不选 */}
          <button className="btn pill" aria-pressed={order.length > 0 && chosen.size === order.length} onClick={() => setChosen(chosen.size === order.length ? new Set() : new Set(order.map(i => i.id)))}>全选</button>
          <button className="btn pill" disabled={!chosen.size} onClick={() => { onRemove!([...chosen]); stopSelecting(); }}>取消收藏</button>
          <button className="btn primary pill" disabled={!chosen.size} onClick={() => setTotalOpen(true)}>算豆子</button>
        </div>
      ))}
      {/* 写在选择条后面：提示条浮在它上面，不叠在一起 */}
      <NoteToast note={note} onDone={clearNote} />
      {totalOpen && picked.length > 0 && <BeadTotal items={picked} unit={unit} onClose={() => setTotalOpen(false)} />}
      {active && <Viewer item={active} title={shortName(active)} fullName={library ? active.name : active.label ?? active.name} prefer={(inFolder && openFolder?.prefer) || size} actions={actions} onClose={() => setActiveId(null)} onStep={order.length > 1 || (order.length > 0 && !inOrder(activeId)) ? step : undefined} onJump={show} />}
    </>
  );
}

/**
 * 大图弹窗。左右两边的箭头、键盘 ← ↑ / → ↓ 翻到上一张 / 下一张，顺序和页面上排的一样，首尾相接一直能翻。
 * 不用滚轮和滑动翻页：触控板缩放、拖动看图时容易误翻
 */
function Viewer({ item: card, title, fullName, prefer, actions, onClose, onStep, onJump }: { item: BrowserItem; title?: string; /** 悬停提示和读屏用的全名 */ fullName: string; prefer?: string; actions: Props['actions']; onClose: () => void; onStep?: (d: 1 | -1) => void; onJump: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // 同一张图有几个尺寸：默认看卡片上的那个（正按尺寸筛选时看筛的那个），在信息栏里切换。
  // 选过的尺寸翻页时一直沿用（选了 78 就一直看 78）；下一张没有这个尺寸就看它的默认；关掉大图后回到默认
  const [picked, setPicked] = useState<string | null>(null);
  // 看图纸还是看成品：翻页时沿用（挑图时可以一直看成品）
  const [look, setLook] = useState<'sheet' | 'finished'>('sheet');
  const item = card.sizes?.find(v => picked && sizeLabel(v.grid) === picked)
    ?? card.sizes?.find(v => prefer && sizeLabel(v.grid) === prefer)
    ?? card;

  useEffect(() => {
    dialog.current?.showModal();
    (document.activeElement as HTMLElement | null)?.blur(); // 不让浏览器自动把焦点放到第一个按钮上
    setToastHost(dialog.current); // 存相册的提示条要渲染进这个模态窗口里
    return () => setToastHost(null);
  }, []);
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  // 隐藏功能：按 F 图纸全屏（信息栏收起），Esc 先退出全屏、再按才关大图。界面上不加按钮
  const [full, setFull] = useState(false);
  const fullRef = useRef(full);
  fullRef.current = full;
  const setFullScreen = useCallback((on: boolean) => {
    setFull(on);
    // 没有真全屏的渠道（小工具由容器管）只把图纸区铺满窗口
    if (on) platform.fullscreen?.enter();
    else platform.fullscreen?.exit();
  }, []);
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFull(false); }; // 浏览器自己按 Esc 退出的
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);
  useEffect(() => {
    // 挂在整页上：大图一打开焦点就被拿掉、落在 body 上，挂在弹窗上要先点一下弹窗才收得到按键
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea')) return;
      if (e.key.toLowerCase() === 'f') { e.preventDefault(); setFullScreen(!fullRef.current); return; }
      if (!stepRef.current) return;
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
      if (!d) return;
      e.preventDefault();
      stepRef.current(d);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`viewer ${full ? 'full' : ''}`}
      onCancel={e => { if (fullRef.current) { e.preventDefault(); setFullScreen(false); } }}
      onClose={onClose}
      onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}
      aria-label={fullName}
    >
      <div className="viewer-left">
        {/* 换图时看图区整个重来：缩放回到整张 */}
        <SheetStage key={item.id} item={item} finished={look === 'finished'} />
        {onStep && (
          <>
            <button className="viewer-step prev" onClick={() => onStep(-1)} aria-label="上一张" title="上一张（← / ↑）">
              <svg viewBox="0 0 24 24" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <button className="viewer-step next" onClick={() => onStep(1)} aria-label="下一张" title="下一张（→ / ↓）">
              <svg viewBox="0 0 24 24" aria-hidden><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </>
        )}
      </div>
      <aside className="viewer-info">
        <div className="viewer-head">
          <h2 className="title" title={fullName}>{title ?? item.name}</h2>
          <button className="viewer-close" onClick={() => dialog.current?.close()} aria-label="关闭">
            <svg viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <dl className="viewer-facts">
          <div>
            <dt>豆板</dt>
            <dd>
              {card.sizes ? (
                // 几个尺寸：豆板这一行右边是一条滑块，点哪个尺寸白块滑过去
                <span className="seg mini glide" role="radiogroup" aria-label="豆板尺寸"
                  style={{ '--n': card.sizes.length, '--at': Math.max(0, card.sizes.findIndex(v => v.id === item.id)) } as CSSProperties}>
                  {card.sizes.map(v => (
                    <button key={v.id} role="radio" aria-checked={v.id === item.id} className={v.id === item.id ? 'on' : ''} onClick={() => setPicked(sizeLabel(v.grid))}>
                      {sizeLabel(v.grid) ?? `${v.grid.width}×${v.grid.height}`}
                    </button>
                  ))}
                </span>
              ) : boardLabel(item.grid.width, item.grid.height)}
            </dd>
          </div>
          <div><dt>颜色</dt><dd>{legendOf(item.grid).length} 色</dd></div>
          <div><dt>豆子</dt><dd>{beadCount(item.grid).toLocaleString()} 颗</dd></div>
          {(item.credit || item.from) && (
            <div>
              <dt>出处</dt>
              {/* 素材的出处后面跟它所在的合图，点了换成那张 */}
              <dd className={item.from ? 'has-jump' : undefined}>
                {item.credit}
                {item.from && <>{item.credit ? ' · ' : ''}<button className="viewer-jump" onClick={() => onJump(item.from!.id)} aria-label={`看整板 ${item.from.label}`}>{item.from.label} ›</button></>}
              </dd>
            </div>
          )}
        </dl>
        <div className="viewer-actions"><LookFinished.Provider value={look === 'finished'}>{actions(item, () => dialog.current?.close(), (
          <button className="btn pill" aria-pressed={look === 'finished'} title={look === 'finished' ? '再点一下回到图纸' : undefined} onClick={() => setLook(l => (l === 'sheet' ? 'finished' : 'sheet'))}>看成品</button>
        ))}</LookFinished.Provider></div>
        {(() => {
          const hint = card.sizes && card.sizes.length > 1 ? platform.copy.viewerHintSizes(card.sizes.length) : platform.copy.viewerHint;
          return hint ? <p className="fine">{hint}</p> : null;
        })()}
        {/* 合图：这张板上的素材名，点一个换成那个单素材。放在按钮下面，翻页时三个按钮不动 */}
        {card.parts && (
          <div className="viewer-parts">
            {card.parts.map((p, i) => <button key={i} disabled={!p.id} onClick={() => p.id && onJump(p.id)} aria-label={`看 ${p.name}`}>{p.name}</button>)}
          </div>
        )}
      </aside>
    </dialog>
  );
}
