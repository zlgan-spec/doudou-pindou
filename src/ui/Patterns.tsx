// 图纸库（整理好的现成图纸，public/patterns/index.json）和我的收藏（收藏过的图纸）：顶部导航里各占一个按钮，页面没有页头，打开就是搜索和图纸。
import { platform } from '@platform';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SIZES } from '../core/config';
import { contentBounds, type Grid } from '../core/grid';
import { categoryRank, groupSeries, loadLibrary, placeAfter, sizeOf, sizeVariants, type Library as LibraryData, type LibraryPattern } from './library';
import { Mine } from './Mine';
import { NoteToast } from './NoteToast';
import { downloadSheet, PatternBrowser, SheetExportButton, type BrowserItem, type SeriesGroup } from './PatternBrowser';
import { createPattern, listPatterns, makeThumb, subscribe, type PatternEntry } from './store';

export type LibraryTab = 'library' | 'mine';

interface Props {
  tab: LibraryTab;
  onOpen: (entry: PatternEntry, from: 'store' | 'library') => void;
}

/** 图纸库的一张，转成编辑器和收藏夹认的格式（id 留空 = 还没收藏） */
function toEntry(p: LibraryPattern): PatternEntry {
  const size = sizeOf(p.grid);
  return {
    id: '', name: p.name, size: size ?? 'small', style: 'sticker', fullBoard: !size, mirrored: p.mirrored, grid: p.grid, cardLayer: p.cardLayer,
    thumb: '', tags: p.tags, libId: p.id, ...(p.ref ? { ref: p.ref } : {}), createdAt: 0, updatedAt: 0,
  };
}

function Library({ onOpen }: { onOpen: Props['onOpen'] }) {
  const [lib, setLib] = useState<LibraryData | null>(null);
  const patterns = lib?.patterns ?? null;
  const [starred, setStarred] = useState(() => listPatterns());
  const [note, setNote] = useState('');
  const clearNote = useCallback(() => setNote(''), []);

  // 读图纸库（网站版要下载，小工具版在包里）：读了 10 秒还没好、或者读失败了，给一个「重试」
  const [wait, setWait] = useState<'loading' | 'slow' | 'failed'>('loading');
  const attempt = useRef(0);
  const load = useCallback((retry: boolean) => {
    const n = ++attempt.current;
    setWait('loading');
    const slow = window.setTimeout(() => { if (n === attempt.current) setWait('slow'); }, 10000);
    loadLibrary(retry).then(l => { window.clearTimeout(slow); setLib(l); }, () => {
      window.clearTimeout(slow);
      if (n === attempt.current) setWait('failed');
    });
  }, []);

  useEffect(() => {
    load(false);
    return subscribe(() => setStarred(listPatterns()));
  }, [load]);

  // 同一张图有几个尺寸时只出一张卡片：主图带上各个尺寸，在大图里切换
  const items = useMemo((): BrowserItem[] => {
    const all = patterns ?? [];
    const one = (p: LibraryPattern): BrowserItem => ({
      id: p.id, name: p.name, tags: p.tags, grid: p.grid, cardLayer: p.cardLayer, mirrored: p.mirrored, thumb: libraryThumb(p.id, p.grid), // 卡片只画有豆子的部分，图更大、细节看得清
      credit: p.author || p.source ? (
        <>
          {[p.author, p.source].filter(Boolean).join(' · ')}
          {p.link && platform.caps.externalLinks && <> · <a href={p.link} target="_blank" rel="noreferrer noopener">原图</a></>}
        </>
      ) : undefined,
    });
    const sizes = sizeVariants(all);
    return all.filter(p => !p.variantOf).map(p => ({ ...one(p), sizes: sizes.get(p.id)?.map(v => ({ ...one(v), name: p.name })) }));
  }, [patterns]);

  // 有几个尺寸的图纸：下载的文件名和收藏里的名字带上尺寸，几份才分得开
  const multi = useMemo(() => new Set([...sizeVariants(patterns ?? []).values()].flat().map(p => p.id)), [patterns]);
  const sized = (p: LibraryPattern): LibraryPattern => {
    const size = sizeOf(p.grid);
    return multi.has(p.id) && size ? { ...p, name: `${p.name} ${SIZES[size].label}` } : p;
  };
  const sheetOf = (p: LibraryPattern) => ({ ...sized(p), size: sizeOf(p.grid) ?? undefined });

  // 「全部」的摆法（用户先按喜好找大类，再看一套套的系列）：
  // 0. 置顶的系列（index.json 里 pinned: true，放热门的）排最前；置顶的有几个时按 index.json 系列清单的先后
  // 1. 按大类分段，顺序照 tags.json「大类」；系列的大类看它第一张的第一个大类标签
  // 2. 同一大类里，系列在前：最近加入的系列在前，同一天的按 index.json 系列清单的先后
  // 3. 不成系列的单张放这一类最后，新的在前；系列里面照系列自己的顺序
  // 4. 系列写了 after 的，紧跟在那个系列后面（同一套动作换花色的几个系列挨在一起）
  const { series, blocks } = useMemo((): { series: SeriesGroup[]; blocks: BrowserItem[][] } => {
    if (!lib) return { series: [], blocks: [] };
    const byId = new Map(items.map(i => [i.id, i]));
    const latest = (ps: LibraryPattern[]) => ps.reduce((m, p) => (p.addedAt > m ? p.addedAt : m), '');
    const { groups, singles } = groupSeries({ ...lib, patterns: lib.patterns.filter(p => !p.variantOf) });
    const ordered = placeAfter(groups
      .map((g, order) => ({ ...g, rank: categoryRank(g.patterns[0].tags), date: latest(g.patterns), order }))
      .sort((a, b) => Number(!!b.series.pinned) - Number(!!a.series.pinned)
        || (a.series.pinned ? a.order - b.order : a.rank - b.rank || b.date.localeCompare(a.date) || a.order - b.order)));
    const seriesGroups = ordered.map(({ series: s, patterns: ps }) => ({ id: s.id, name: s.name, items: ps.map(p => byId.get(p.id)!), rank: categoryRank(ps[0].tags) }));
    const singleBlocks = new Map<number, LibraryPattern[]>();
    for (const p of singles) {
      const r = categoryRank(p.tags);
      singleBlocks.set(r, [...(singleBlocks.get(r) ?? []), p]);
    }
    const ranks = [...new Set([...seriesGroups.map(g => g.rank), ...singleBlocks.keys()])].sort((a, b) => a - b);
    const all = ranks.flatMap(r => [
      ...seriesGroups.filter(g => g.rank === r).map(g => g.items),
      ...(singleBlocks.has(r) ? [[...singleBlocks.get(r)!].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).map(p => byId.get(p.id)!)] : []),
    ]);
    return { series: seriesGroups, blocks: all };
  }, [lib, items]);

  if (!patterns) {
    const again = <button className="btn link small" onClick={() => load(true)}>重试</button>;
    if (wait === 'failed') return <p className="status">图纸库没读出来 {again}</p>;
    return <p className="status busy">{wait === 'slow' ? <>正在读取图纸库，网有点慢 {again}</> : '正在读取图纸库…'}</p>;
  }
  if (!patterns.length) {
    return (
      <div className="empty tall">
        <p>图纸正在整理中</p>
      </div>
    );
  }

  // 「改图纸」：这张图存进「我的收藏」再打开去改，之后的修改自动存回这份收藏（不想要了在收藏里取消）。
  // 之前已经二创过、收藏里有这张的：直接打开那份，接着上次的改
  const startRemix = (p: LibraryPattern, close: () => void) => {
    const mine = starred.find(e => e.libId === p.id);
    if (mine) { close(); onOpen(mine, 'store'); return; }
    const e = toEntry(sized(p));
    const id = createPattern({ name: e.name, size: e.size, style: e.style, fullBoard: e.fullBoard, mirrored: e.mirrored, grid: e.grid, cardLayer: e.cardLayer, tags: e.tags, libId: e.libId, ...(e.ref ? { ref: e.ref } : {}) });
    const saved = id ? listPatterns().find(x => x.id === id) : undefined;
    if (!saved) { setNote(platform.copy.storageFull('收藏不进去')); return; }
    close();
    onOpen(saved, 'store');
  };

  return (
    <>
      <NoteToast note={note} onDone={clearNote} />
      <PatternBrowser
        items={items}
        series={series}
        blocks={blocks}
        actions={(item, close, look) => {
          const p = patterns.find(x => x.id === item.id);
          if (!p) return null;
          return (
            <>
              {look}
              <button className="btn pill" onClick={() => startRemix(p, close)}>改图纸</button>
              <SheetExportButton onExport={() => downloadSheet(sheetOf(p))} sheet={sheetOf(p)} />
            </>
          );
        }}
      />
    </>
  );
}

/** 裁掉四周的空格，只留有豆子的那块（卡片缩略图用；豆板大小在大图里看） */
// 图纸库的缩略图画一次就记住，再进图纸库不用重画
const thumbs = new Map<string, string>();
export function libraryThumb(id: string, grid: Grid): string {
  let t = thumbs.get(id);
  if (!t) thumbs.set(id, (t = makeThumb(cropToContent(grid))));
  return t;
}

function cropToContent(grid: Grid): Grid {
  const b = contentBounds(grid);
  if (!b) return grid;
  const w = b.right - b.left + 1, h = b.bottom - b.top + 1;
  const cells: (string | null)[] = [];
  for (let y = b.top; y <= b.bottom; y++) cells.push(...grid.cells.slice(y * grid.width + b.left, y * grid.width + b.right + 1));
  return { width: w, height: h, cells };
}

export function Patterns({ tab, onOpen }: Props) {
  return (
    <section className="frame-row">
      <div className="cell tool-body" key={tab}>
        {/* 没有页头：标题只给读屏用，看得见的位置由顶部导航高亮说明 */}
        <h1 className="sr-only">{tab === 'mine' ? '我的收藏' : '图纸库'}</h1>
        {tab === 'mine' ? <Mine onOpen={e => onOpen(e, 'store')} /> : <Library onOpen={onOpen} />}
      </div>
    </section>
  );
}
