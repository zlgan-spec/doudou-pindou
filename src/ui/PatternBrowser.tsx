// 图纸库和我的收藏共用的浏览方式（照着色卡库）：搜索框 + 一排标签 + 缩略图网格，点图放大看整张图纸，旁边一键下载。
// 图纸库：顶上一排按系列筛；「全部」里同一个系列的图纸放在一起、每个系列另起一行，卡片只放图。
import type { CardLayer } from '../core/cardLayer';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ScrollBar, TOOL_GAP } from './ScrollBar';
import { SIZES, boardLabel, type SizeId, type StyleId } from '../core/config';
import { beadCount, legendOf, type Grid } from '../core/grid';
import { renderSheet } from '../render/sheet';
import { SheetStage } from './SheetStage';
import { DETAIL_TAGS, buildFilters, nameInSeries, patternSizeLabels, primaryCategory, sizeOf } from './library';
import { platform } from '@platform';
import type { ExportImage } from '../platform/types';
import { setToastHost } from './NoteToast';
import { embedPatternDataUrl, sheetFileName } from './pngData';

export interface BrowserItem {
  id: string;
  name: string;
  tags: string[];
  grid: Grid;
  cardLayer?: CardLayer;
  mirrored: boolean;
  thumb: string;
  /** 作者 · 出处，图纸库才有 */
  credit?: ReactNode;
  /** 同一张图的各个尺寸（含自己，从小到大）。有的话大图里能切换，下载、收藏、拿去改都跟着选中的尺寸走 */
  sizes?: BrowserItem[];
}

interface Props {
  items: BrowserItem[];
  /** 大图下面那排按钮；close 用于点了「改图纸」之类要离开的操作；look 是「看成品 / 看图纸」切换按钮，由各页放在最前面（顺序：看成品、改图纸、存相册） */
  actions: (item: BrowserItem, close: () => void, look: ReactNode) => ReactNode;
  /** 我的收藏：右上角「选择」，勾几张一起取消收藏 */
  onRemove?: (ids: string[]) => void;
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
      const urls = ready.current?.for.grid === sheet.grid ? ready.current.urls : sheetImages(sheet, true).map(i => i.url);
      setBusy(true);
      quick(urls).then(done, done); // 同步发出：第一个平台接口在这次点击里调用
      return;
    }
    setBusy(true);
    onExport().then(done, done); // 不用 finally：Chrome 61（小工具老安卓）没有
  };
  return (
    <button className={`btn primary pill ${busy ? 'busy' : ''}`} onClick={run} disabled={busy}>
      {busy ? platform.copy.exportingLabel : platform.copy.sheetExportLabel}
    </button>
  );
}

/** 图纸库的一个系列，我的收藏没有 */
export interface SeriesGroup {
  id: string;
  name: string;
  items: BrowserItem[];
}

/** 旧的系列页网址 #/patterns/s/<系列 id> 还能用：打开就是选中这个系列 */
const seriesOfHash = () => /^#\/patterns\/s\/([a-z0-9-]+)/.exec(window.location.hash)?.[1] ?? null;

/** 卡片：图纸库只放一张图（名字在悬停提示和大图里），打开文件夹时左下角贴一张写名字的小便签（label），不占高度；我的收藏下面写名字 + 豆板 */
function Card({ item, i, bare, label, onOpen, picked }: { item: BrowserItem; i: number; bare: boolean; label?: string; onOpen: (id: string) => void; picked?: boolean }) {
  return (
    <li style={{ '--i': Math.min(i, 40) } as CSSProperties} className={picked === undefined ? undefined : picked ? 'pick on' : 'pick'}>
      <button onClick={() => onOpen(item.id)} aria-label={picked === undefined ? `查看 ${item.name}` : `${picked ? '取消选中' : '选中'} ${item.name}`} aria-pressed={picked} title={item.name}>
        <span className="color-chip pattern-thumb"><img src={item.thumb} alt="" />{bare && label && <b className="pattern-tag">{label}</b>}</span>
        {!bare && (
          <span className="color-meta">
            <b>{item.name}</b>
            <small className="pattern-size">{sizeLabel(item.grid) ?? `${item.grid.width}×${item.grid.height}`}</small>
          </span>
        )}
      </button>
    </li>
  );
}

export function PatternBrowser({ items, actions, series = [], blocks: allBlocks, onRemove }: Props) {
  // 选择模式（我的收藏）：点卡片是勾选，底部一条「取消收藏」
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const toggleChosen = (id: string) => setChosen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const stopSelecting = () => { setSelecting(false); setChosen(new Set()); };
  const catsRef = useRef<HTMLDivElement>(null);
  const subsRef = useRef<HTMLDivElement>(null);
  const folderSubsRef = useRef<HTMLDivElement>(null);
  const library = series.length > 0;
  const [query, setQuery] = useState('');
  const seriesOf = useMemo(() => new Map(series.flatMap(s => s.items.map(i => [i.id, s.name] as const))), [series]);
  // 图纸库默认是一面「文件夹」：一个系列一个文件夹（不成系列的收在「散装」里），点一下打开；上面一排大类只是把文件夹筛少一点。
  // 我的收藏没有系列：一排大类、一排标签。尺寸是搜索框旁边的下拉
  const [cat, setCat] = useState<string | null>(null);
  const [sub, setSub] = useState<string | null>(null);
  const [size, setSize] = useState('');
  const [open, setOpen] = useState<string | null>(seriesOfHash);   // 打开的文件夹（系列 id）；网址 #/patterns/s/<id>，浏览器的后退就是合上
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = items.find(i => i.id === activeId) ?? null;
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
  const folders = useMemo((): SeriesGroup[] => {
    if (!library) return [];
    const singles = ordered.filter(i => !seriesOf.has(i.id));
    return [...series, ...(singles.length ? [{ id: SINGLES, name: '散装', items: singles }] : [])];
  }, [library, series, ordered, seriesOf]);
  const openFolder = folders.find(f => f.id === open) ?? null;

  const filters = useMemo(() => buildFilters(
    items.map(i => ({ id: i.id, tags: i.tags, size: sizeLabel(i.grid) })), library ? null : cat,
  ), [items, cat, library]);
  // 只改网址，open 跟着 hashchange 走：这样点按钮和按浏览器后退是同一条路
  const go = (id: string | null) => { if (id) wallY.current = window.scrollY; window.location.hash = id ? `#/patterns/s/${id}` : '#/patterns'; };
  const pickCat = (c: string | null) => { setCat(c); setSub(null); if (open) { wallY.current = 0; go(null); } };

  const q = query.trim().toLowerCase();
  // 文件夹墙：没在搜、没选尺寸、没打开文件夹时
  const wall = library && !q && !size && !openFolder;
  // 打开的文件夹能按细分标签分成几组（比如第五人格的求生者 / 监管者，每张都带其中一个）时，标题下面出一排筛选；
  // 只有一部分图纸带的标签（哆啦 A 梦里的「猫咪」）、整个文件夹都有的标签都不出
  const folderSubs = useMemo(() => {
    if (!library || !openFolder || q) return [];
    const chips = [...DETAIL_TAGS].map(name => ({ name, n: openFolder.items.filter(i => i.tags.includes(name)).length }))
      .filter(c => c.n > 0 && c.n < openFolder.items.length);
    const covered = openFolder.items.every(i => chips.some(c => i.tags.includes(c.name)));
    return chips.length > 1 && covered ? chips : [];
  }, [library, openFolder, q]);
  // 换文件夹、合上文件夹时筛选回到「全部」；图纸库只在打开的文件夹里按细分筛
  useEffect(() => { if (library) setSub(null); }, [library, open]);
  const subOn = library ? (folderSubs.some(c => c.name === sub) ? sub : null) : sub;
  const shownFolders = useMemo(() => folders
    .map(f => (f.id === SINGLES && cat ? { ...f, items: f.items.filter(i => primaryCategory(i.tags) === cat) } : f))
    .filter(f => f.items.length && (!cat || primaryCategory(f.items[0].tags) === cat)), [folders, cat]);
  const list = useMemo(() => (q || !openFolder ? ordered : openFolder.items).filter(i => {
    const s = seriesOf.get(i.id) ?? '';
    if (cat && (q || !openFolder) && primaryCategory(i.tags) !== cat) return false;
    if (subOn && !i.tags.includes(subOn)) return false;
    const sizes = patternSizeLabels(i);
    if (size && !sizes.includes(size)) return false;
    return !q || i.name.toLowerCase().includes(q) || [...i.tags, ...sizes, s].some(t => t && t.toLowerCase().includes(q));
  }), [ordered, openFolder, q, cat, subOn, size, seriesOf]);
  const blocks = useMemo(() => [list], [list]);

  // 网站版：← → 切上面那排大类；打开了文件夹就切文件夹里的细分（没有细分不动，不合上文件夹）
  const arrowRow = useRef(() => null as HTMLElement | null);
  arrowRow.current = () => (openFolder && !q ? folderSubsRef.current : catsRef.current);
  useEffect(() => platform.arrowTabs?.(() => arrowRow.current()), []);

  // 大图里翻页的顺序 = 页面上从左到右、从上到下的顺序；首尾相接
  const order = useMemo(() => blocks.flat(), [blocks]);
  const step = (d: 1 | -1) => {
    const at = order.findIndex(i => i.id === activeId);
    if (at >= 0) setActiveId(order[(at + d + order.length) % order.length].id);
  };

  const inFolder = !!openFolder && !q;
  // 卡片和大图标题：进了系列（或搜索结果里）已经知道是哪个系列，名字去掉「系列名 · 」前缀；下载、存相册的图纸上仍是全称
  const shortName = (item: BrowserItem) => openFolder && !q ? nameInSeries(item.name, openFolder.name) : q ? nameInSeries(item.name, seriesOf.get(item.id) ?? '') : undefined;
  let n = 0;
  return (
    <>
      <div className="color-tools">
        <div className="search-row">
          <label className="search">
            <svg viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={library ? '搜名字或系列' : '搜名字或标签'} maxLength={20} aria-label="搜索图纸" />
          </label>
          {filters.sizes.length > 1 && (
            <select className="size-pick" value={size} onChange={e => setSize(e.target.value)} aria-label="豆板尺寸">
              <option value="">全部尺寸</option>
              {filters.sizes.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
            </select>
          )}
          {onRemove && items.length > 0 && <button className={`btn pill select-toggle ${selecting ? 'on' : ''}`} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>{selecting ? '完成' : '选择'}</button>}
        </div>
        {/* 第三行随状态换：没进系列时是大类标签；进了系列换成「← 全部系列 + 系列名 + 组别」（2026-12-05 定：固定区始终只有搜索一行 + 这一行） */}
        {filters.cats.length > 1 && !inFolder && (
          <>
            <ScrollBar target={catsRef} axis="x" gap={TOOL_GAP} deps={[filters.cats.length]} />
            <div className="chips" ref={catsRef} role="tablist" aria-label="大类">
              <button role="tab" aria-selected={!cat} className={!cat ? 'on' : ''} onClick={() => pickCat(null)}>{ALL}<small>{items.length}</small></button>
              {filters.cats.map(c => (
                <button key={c.name} role="tab" aria-selected={cat === c.name} className={cat === c.name ? 'on' : ''} onClick={() => pickCat(c.name)}>
                  {c.name}<small>{c.n}</small>
                </button>
              ))}
            </div>
          </>
        )}
        {!library && filters.subs.length > 0 && (
          <>
            <ScrollBar target={subsRef} axis="x" gap={TOOL_GAP} deps={[filters.subs.length, cat]} />
            <div className="chips sub" ref={subsRef} role="tablist" aria-label="标签">
              {filters.subs.map(c => (
                <button key={c.name} role="tab" aria-selected={sub === c.name} className={sub === c.name ? 'on' : ''} onClick={() => setSub(sub === c.name ? null : c.name)}>
                  {c.name}<small>{c.n}</small>
                </button>
              ))}
            </div>
          </>
        )}
        {inFolder && (
          <div className="folder-head">
            <button className="btn link" onClick={() => go(null)}>← 全部系列</button>
            <b>{openFolder!.name}</b><small>{openFolder!.items.length}</small>
            {/* 能分组的系列（第五人格的求生者 / 监管者）：紧跟在张数后面、括号括起来的文字，点了筛选；和系列名一起固定在顶部 */}
            {folderSubs.length > 0 && (
              <div className="chips sub folder-subs" ref={folderSubsRef} role="tablist" aria-label="标签">
                {/* 没有「全部」：默认就是全部，点一个只看这一组，再点一下取消；点另一个直接换过去（2026-12-05 定） */}
                <span className="paren" aria-hidden>(</span>
                {folderSubs.map((c, i) => (
                  <Fragment key={c.name}>
                    {i > 0 && <span className="sep" aria-hidden>/</span>}
                    <button role="tab" aria-selected={subOn === c.name} className={subOn === c.name ? 'on' : ''} onClick={() => setSub(subOn === c.name ? null : c.name)}>
                      {c.name}<small>{c.n}</small>
                    </button>
                  </Fragment>
                ))}
                <span className="paren" aria-hidden>)</span>
              </div>
            )}
          </div>
        )}
      </div>


      {wall ? (
        <ul className="folder-grid">
          {shownFolders.map((f, i) => (
            <li key={f.id} style={{ '--i': Math.min(i, 40) } as CSSProperties}>
              <button className="folder" onClick={() => go(f.id)} aria-label={`打开 ${f.name}，${f.items.length} 张`}>
                <span className="folder-back" aria-hidden />
                <span className="folder-papers" aria-hidden>
                  {f.items.slice(0, 3).map(it => <img key={it.id} src={it.thumb} alt="" />)}
                </span>
                <span className="folder-front"><b>{f.name}</b><small>{f.items.length}</small></span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {wall ? null : !list.length ? (
        <p className="color-hint">{q && (size || cat || subOn) ? '当前筛选无结果，试试其他筛选或关键词' : <>没有找到{query.trim() ? `「${query.trim()}」` : '这一类的图纸'}，换个{query.trim() ? '名字' : '筛选'}试试</>}</p>
      ) : (
        // 图纸库打开文件夹或搜索时，卡片上显示名字；我的收藏和色卡库同一套卡片
        <div className="pattern-blocks">
          {blocks.map((b, bi) => (
            <ul key={bi} className={`color-grid ${library ? 'pattern-grid' : ''}`}>
              {b.map(item => <Card key={item.id} item={item} i={n++} bare={library} label={shortName(item)} onOpen={selecting ? toggleChosen : setActiveId} picked={selecting ? chosen.has(item.id) : undefined} />)}
            </ul>
          ))}
        </div>
      )}

      {selecting && (
        <div className="select-bar" role="toolbar" aria-label="选中的图纸">
          <span>已选 {chosen.size} 张</span>
          <button className="btn pill" onClick={() => setChosen(chosen.size === order.length ? new Set() : new Set(order.map(i => i.id)))}>{chosen.size === order.length ? '全不选' : '全选'}</button>
          <button className="btn primary pill" disabled={!chosen.size} onClick={() => { onRemove!([...chosen]); stopSelecting(); }}>取消收藏</button>
        </div>
      )}
      {active && <Viewer item={active} title={shortName(active)} prefer={size} actions={actions} onClose={() => setActiveId(null)} onStep={order.length > 1 ? step : undefined} />}
    </>
  );
}

/**
 * 大图弹窗。左右两边的箭头、键盘 ← ↑ / → ↓ 翻到上一张 / 下一张，顺序和页面上排的一样，首尾相接一直能翻。
 * 不用滚轮和滑动翻页：触控板缩放、拖动看图时容易误翻
 */
function Viewer({ item: card, title, prefer, actions, onClose, onStep }: { item: BrowserItem; title?: string; prefer?: string; actions: Props['actions']; onClose: () => void; onStep?: (d: 1 | -1) => void }) {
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
      aria-label={item.name}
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
          <h2 className="title" title={item.name}>{title ?? item.name}</h2>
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
          {item.credit && <div><dt>出处</dt><dd>{item.credit}</dd></div>}
        </dl>
        <div className="viewer-actions">{actions(item, () => dialog.current?.close(), (
          <button className="btn pill" aria-pressed={look === 'finished'} onClick={() => setLook(l => (l === 'sheet' ? 'finished' : 'sheet'))}>{look === 'sheet' ? '看成品' : '看图纸'}</button>
        ))}</div>
        {(() => {
          const hint = card.sizes && card.sizes.length > 1 ? platform.copy.viewerHintSizes(card.sizes.length) : platform.copy.viewerHint;
          return hint ? <p className="fine">{hint}</p> : null;
        })()}
      </aside>
    </dialog>
  );
}
