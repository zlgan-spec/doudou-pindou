// 图纸库（整理好的现成图纸，public/patterns/index.json）和我的收藏（收藏过的图纸）：顶部导航里各占一个按钮，页面没有页头，打开就是搜索和图纸。
import { platform } from '@platform';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SIZES } from '../core/config';
import { beadCount, type Grid } from '../core/grid';
import { cropToContent } from '../core/sprites';
import { categoryRank, groupSeries, isEasy, loadLibrary, placeAfter, sizeOf, sizeVariants, type Library as LibraryData, type LibraryPattern } from './library';
import { Mine } from './Mine';
import { NoteToast } from './NoteToast';
import { downloadSheet, PatternBrowser, SheetExportButton, type BrowserItem, type SeriesGroup } from './PatternBrowser';
import { buildSdv, SDV, SDV_BOARD, sdvFrame, type SdvEntry } from './sdv';
import { createPattern, listPatterns, makeThumb, subscribe, type PatternEntry } from './store';

export type LibraryTab = 'library' | 'mine';

// 新手小图：按规则（library.ts 的 isEasy）凑出来的文件夹，和「散装」一样不是一个真的系列。放在文件夹墙第几格、封面露哪三张（中、左、右）都在这里改
const EASY = { id: 'easy', name: '新手小图', at: 0, cover: ['sdv-wild-03-2', 'cow-cat-bow', 'sdv-crop-03-5'] };
/** 星露谷里勾几个素材排成的那一板，存进收藏时叫什么：第一个勾的素材 + 个数，拼了几块也分得开 */
const composedName = (picked: BrowserItem[]) => `${picked[0].label ?? picked[0].name}等 ${picked.length} 个`;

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
    const sizes = sizeVariants(all);
    return all.filter(p => !p.variantOf).map(p => ({ ...browserItem(p), sizes: sizes.get(p.id)?.map(v => ({ ...browserItem(v), name: p.name })) }));
  }, [patterns]);

  // 星露谷物语：三个旧系列并成一个入口，里面是从合图裁出来的单素材和原来的合图（整板）
  const sdv = useMemo(() => {
    const hub = patterns ? buildSdv(patterns) : null;
    if (!hub) return null;
    const cards = new Map<string, BrowserItem>();
    for (const [id, e] of hub.entries) cards.set(id, sdvItem(e));
    const card = (id: string) => cards.get(id)!;
    const group: SeriesGroup = {
      id: SDV.id, name: SDV.name, items: hub.all.map(card),
      cats: hub.cats.map(c => ({ id: c.id, name: c.name, items: c.ids.map(card), big: c.id === SDV_BOARD })),
      defaultCat: hub.cats.find(c => c.default)?.id,
      routes: SDV.oldRoutes, cover: SDV.cover.flatMap(id => cards.get(id) ?? []),
      mini: true, unit: '个', note: SDV.note, aliases: SDV.aliases, compose: true,
    };
    // 搜索和按尺寸看全部时的先后：精选在前，再是其余素材，最后是整板
    const picks = hub.cats.find(c => c.default)?.ids ?? [];
    const boards = hub.cats.find(c => c.id === SDV_BOARD)?.ids ?? [];
    const order = [...picks, ...hub.all.filter(id => !picks.includes(id)), ...boards].map(card);
    return { hub, group, order, picks: picks.map(card) };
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
  // 5. 星露谷的三个系列并成一个文件夹，放在三个里最靠前那个的位置
  // 6. 「新手小图」是按规则凑的文件夹，只在「全部」下出现；里面的图纸在上面各段里照旧
  const { series, blocks } = useMemo((): { series: SeriesGroup[]; blocks: BrowserItem[][] } => {
    if (!lib) return { series: [], blocks: [] };
    const byId = new Map(items.map(i => [i.id, i]));
    const latest = (ps: LibraryPattern[]) => ps.reduce((m, p) => (p.addedAt > m ? p.addedAt : m), '');
    const { groups, singles } = groupSeries({ ...lib, patterns: lib.patterns.filter(p => !p.variantOf) });
    const ordered = placeAfter(groups
      .map((g, order) => ({ ...g, rank: categoryRank(g.patterns[0].tags), date: latest(g.patterns), order }))
      .sort((a, b) => Number(!!b.series.pinned) - Number(!!a.series.pinned)
        || (a.series.pinned ? a.order - b.order : a.rank - b.rank || b.date.localeCompare(a.date) || a.order - b.order)));
    type Ranked = SeriesGroup & { rank: number; block: BrowserItem[] };
    const seriesGroups: Ranked[] = [];
    let merged = false;
    for (const { series: s, patterns: ps } of ordered) {
      const rank = categoryRank(ps[0].tags);
      if (sdv && SDV.replaces.includes(s.id)) {
        if (!merged) seriesGroups.push({ ...sdv.group, rank, block: sdv.order });
        merged = true;
        continue;
      }
      const list = ps.map(p => byId.get(p.id)!);
      seriesGroups.push({ id: s.id, name: s.name, items: list, rank, block: list });
    }
    const singleBlocks = new Map<number, LibraryPattern[]>();
    for (const p of singles) {
      if (merged && sdv!.hub.entries.has(p.id)) continue; // 已经在星露谷的文件夹里
      const r = categoryRank(p.tags);
      singleBlocks.set(r, [...(singleBlocks.get(r) ?? []), p]);
    }
    const ranks = [...new Set([...seriesGroups.map(g => g.rank), ...singleBlocks.keys()])].sort((a, b) => a - b);
    const all = ranks.flatMap(r => [
      ...seriesGroups.filter(g => g.rank === r).map(g => g.block),
      ...(singleBlocks.has(r) ? [[...singleBlocks.get(r)!].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).map(p => byId.get(p.id)!)] : []),
    ]);

    // 新手小图：同一张图有几个尺寸时看符合规则的那个尺寸（打开大图就停在 52）；星露谷只收精选里符合的，全收会把别的淹掉
    const easy: Array<{ item: BrowserItem; beads: number }> = [];
    for (const item of items) {
      if (merged && sdv!.hub.entries.has(item.id)) continue;
      const fit = (item.sizes ?? [item]).find(v => isEasy(v.grid));
      if (fit) easy.push({ item, beads: beadCount(fit.grid) });
    }
    if (merged) for (const item of sdv!.picks) if (isEasy(item.grid)) easy.push({ item, beads: beadCount(item.grid) });
    easy.sort((a, b) => a.beads - b.beads); // 颗数少的在前：最前面是钥匙扣大小的
    const out: SeriesGroup[] = seriesGroups;
    if (easy.length) {
      const list = easy.map(e => e.item);
      const cover = EASY.cover.flatMap(id => list.find(i => i.id === id) ?? []);
      out.splice(Math.min(EASY.at, out.length), 0, { id: EASY.id, name: EASY.name, items: list, rule: true, prefer: SIZES.small.label, ...(cover.length === 3 ? { cover } : {}) });
    }
    return { series: out, blocks: all };
  }, [lib, items, sdv]);

  // 大图下面的按钮要拿到图纸本身：图纸库里的每一张，加上星露谷裁出来的素材（合图、村民用换了短名的那份）
  const patternOf = useMemo(() => {
    const map = new Map((patterns ?? []).map(p => [p.id, p]));
    if (sdv) for (const [id, e] of sdv.hub.entries) map.set(id, e.pattern);
    return map;
  }, [patterns, sdv]);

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
    // 星露谷的素材：收藏里的名字就是素材名，不带「星露谷物语 · 」。整板不去：短名（「鱼 1」）到了收藏里看不出是哪个系列的，留全称
    const sd = sdv?.hub.entries.get(p.id);
    if (sd && sd.cat !== SDV_BOARD) e.name = sd.label;
    const id = createPattern({ name: e.name, size: e.size, style: e.style, fullBoard: e.fullBoard, mirrored: e.mirrored, grid: e.grid, cardLayer: e.cardLayer, tags: e.tags, libId: e.libId, ...(e.ref ? { ref: e.ref } : {}) });
    const saved = id ? listPatterns().find(x => x.id === id) : undefined;
    if (!saved) { setNote(platform.copy.storageFull('收藏不进去')); return; }
    close();
    onOpen(saved, 'store');
  };

  // 「拼一板」：排好的那一板存进收藏，直接打开去改（和「改图纸」同一条路）
  const compose = (grid: Grid, picked: BrowserItem[]) => {
    const tags = sdv?.group.items[0]?.tags ?? [];
    const id = createPattern({ name: composedName(picked), size: sizeOf(grid) ?? 'large', style: 'sticker', fullBoard: false, mirrored: false, grid, tags });
    const saved = id ? listPatterns().find(x => x.id === id) : undefined;
    if (!saved) { setNote(platform.copy.storageFull('收藏不进去')); return; }
    onOpen(saved, 'store');
  };

  return (
    <>
      <NoteToast note={note} onDone={clearNote} />
      <PatternBrowser
        items={items}
        series={series}
        blocks={blocks}
        onCompose={compose}
        actions={(item, close, look) => {
          const p = patternOf.get(item.id);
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

/** 图纸库的一张，转成浏览用的卡片。缩略图给的是函数：卡片滚到跟前才画 */
function browserItem(p: LibraryPattern): BrowserItem {
  return {
    id: p.id, name: p.name, tags: p.tags, grid: p.grid, cardLayer: p.cardLayer, mirrored: p.mirrored, thumb: () => libraryThumb(p.id, p.grid), // 卡片只画有豆子的部分，图更大、细节看得清
    credit: p.author || p.source ? (
      <>
        {[p.author, p.source].filter(Boolean).join(' · ')}
        {p.link && platform.caps.externalLinks && <> · <a href={p.link} target="_blank" rel="noreferrer noopener">原图</a></>}
      </>
    ) : undefined,
  };
}

/** 星露谷的一个素材或一张合图。素材的缩略图按固定的画框取景（sdvFrame），大图打开先放大到素材 */
function sdvItem(e: SdvEntry): BrowserItem {
  const p = e.pattern, board = e.cat === SDV_BOARD;
  return {
    ...browserItem(p), label: e.label, keys: e.alias,
    thumb: board ? () => libraryThumb(p.id, p.grid) : () => cachedThumb(`${p.id}@frame`, () => sdvFrame(e)),
    ...(board ? { parts: e.parts, exact: e.exact } : { from: e.sheet, focus: e.box }),
  };
}

// 图纸库的缩略图画一次就记住，再进图纸库不用重画
const thumbs = new Map<string, string>();
function cachedThumb(key: string, grid: () => Grid): string {
  let t = thumbs.get(key);
  if (!t) thumbs.set(key, (t = makeThumb(grid())));
  return t;
}
/** 裁掉四周的空格，只留有豆子的那块（卡片缩略图用；豆板大小在大图里看） */
export function libraryThumb(id: string, grid: Grid): string {
  return cachedThumb(id, () => cropToContent(grid));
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
