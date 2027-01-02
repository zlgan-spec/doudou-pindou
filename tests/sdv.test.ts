// 星露谷物语：旁挂数据（src/ui/sdv.json）和公开图纸库对得上；单素材逐格等于合图里的那一块；搜索、新手小图按规则来
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { beadCount, legendOf, type Grid } from '../src/core/grid';
import { contentBox, cropBox, cropToContent, mergeLegends, packSprites } from '../src/core/sprites';
import { EASY_MAX, isEasy, nameInSeries, parseLibrary, patternSizeLabels, sizeVariants, type LibraryPattern } from '../src/ui/library';
import { buildSdv, SDV, SDV_BOARD, SDV_SIDE, SEARCH_ALIASES, sdvFrame } from '../src/ui/sdv';
import { expandQuery, makeDoc, matchRank } from '../src/ui/search';
import DATA from '../src/ui/sdv.json';

interface RawItem { id: string; name: string; box: number[]; alias?: string[]; dupOf?: string; hidden?: boolean }
interface RawSheet { id: string; cat: string; short: string; single?: boolean; alias?: string[]; items?: RawItem[] }
interface RawPattern { id: string; colors: string[]; rows: string[] }
const SHEETS = DATA.sheets as RawSheet[];
const raw = JSON.parse(readFileSync('public/patterns/index.json', 'utf8')) as { patterns: RawPattern[] };
const lib = parseLibrary(raw);
const hub = buildSdv(lib.patterns)!;
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** 直接从 index.json 的 rows 读一格（不经过读库、居中放板那一路），拿来和裁出来的素材对 */
const rawCell = (p: RawPattern, x: number, y: number) => { const ch = p.rows[y]?.[x]; return !ch || ch === '.' ? null : p.colors[DIGITS.indexOf(ch)]; };
const rawOf = new Map(raw.patterns.map(p => [p.id, p]));
const items = SHEETS.flatMap(s => (s.items ?? []).map(it => ({ sheet: s, it })));
const cat = (id: string) => hub.cats.find(c => c.id === id)!;

describe('星露谷：旁挂数据', () => {
  it('146 张图纸都在库里；素材 464 = 441 个出卡片 + 17 个重复 + 6 个不单独出', () => {
    expect(SHEETS.length).toBe(146);
    expect(SHEETS.filter(s => !lib.patterns.some(p => p.id === s.id)).map(s => s.id)).toEqual([]);
    const singles = SHEETS.filter(s => s.single).length;
    expect([singles, SHEETS.length - singles]).toEqual([58, 88]);
    expect([items.length + singles, items.filter(x => x.it.dupOf).length, items.filter(x => x.it.hidden).length]).toEqual([464, 17, 6]);
    expect(hub.all.length).toBe(441);
  });

  it('素材的 id = 合图 id-序号（在文件里的先后，只增不改），全都不重样', () => {
    for (const s of SHEETS) (s.items ?? []).forEach((it, i) => expect(it.id).toBe(`${s.id}-${i + 1}`));
    const ids = [...SHEETS.map(s => s.id), ...items.map(x => x.it.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('八个分类的个数和先后；精选 21 个照清单的顺序；动物伙伴鸡在最前', () => {
    expect(hub.cats.map(c => [c.name, c.ids.length])).toEqual([['精选', 21], ['村民', 57], ['动物伙伴', 65], ['钓鱼图鉴', 74], ['农作物', 90], ['怪物', 51], ['工具武器', 104], ['整板', 88]]);
    expect(hub.cats.filter(c => c.default).map(c => c.id)).toEqual(['pick']);
    expect(cat('pick').ids).toEqual(DATA.picks);
    expect(hub.entries.get(cat('animal').ids[0])!.label).toBe('棕色母鸡');
    expect(hub.all).toEqual(['villager', 'animal', 'fish', 'crop', 'monster', 'gear'].flatMap(id => cat(id).ids));
    expect(cat('pick').ids.every(id => hub.all.includes(id))).toBe(true);
  });

  it('入口：封面、旧网址落到的分类、重复素材指向的正主都找得到', () => {
    expect(SDV.cover.map(id => hub.entries.get(id)?.label)).toEqual(['莱纳斯', '阿比盖尔', '海莉']);
    expect(Object.entries(SDV.oldRoutes).map(([from, to]) => [from, cat(to)?.name])).toEqual([['sdv-people', '村民'], ['sdv-creatures', '动物伙伴'], ['sdv-items', '工具武器']]);
    expect(Object.keys(SDV.oldRoutes).sort()).toEqual([...SDV.replaces].sort());
    for (const { it } of items) if (it.dupOf) {
      const to = hub.entries.get(it.dupOf);
      expect(to?.label, it.id).toBe(it.name);
      expect(hub.entries.has(it.id), it.id).toBe(false);
    }
    for (const { it } of items) if (it.hidden) expect(hub.entries.has(it.id), it.id).toBe(false);
  });

  it('小工具版带的星露谷图纸就是这 146 张（打包清单和旁挂数据一致）', () => {
    const packed = JSON.parse(readFileSync('scripts/xhs-stardew-ids.json', 'utf8')) as string[];
    expect([...packed].sort()).toEqual(SHEETS.map(s => s.id).sort());
  });
});

describe('星露谷：单素材', () => {
  it('441 个逐个：都在 52 板正中；每一格 = 合图位置框里对应的那一格；位置框贴着素材、没有多余的空边', () => {
    let checked = 0;
    for (const { sheet, it } of items) {
      const e = hub.entries.get(it.id);
      if (!e) continue;
      const src = rawOf.get(sheet.id)!;
      const [bx, by, w, h] = it.box;
      const g = e.pattern.grid;
      expect([g.width, g.height], it.id).toEqual([SDV_SIDE, SDV_SIDE]);
      expect(e.box, it.id).toEqual({ x: Math.floor((SDV_SIDE - w) / 2), y: Math.floor((SDV_SIDE - h) / 2), w, h });
      expect(contentBox(g), `${it.id} 位置框`).toEqual(e.box);
      let diff = 0;
      for (let y = 0; y < SDV_SIDE; y++) for (let x = 0; x < SDV_SIDE; x++) {
        const inside = x >= e.box.x && x < e.box.x + w && y >= e.box.y && y < e.box.y + h;
        const want = inside ? rawCell(src, bx + x - e.box.x, by + y - e.box.y) : null;
        if (g.cells[y * SDV_SIDE + x] !== want) diff++;
      }
      expect(diff, `${it.id} 和合图不一样的格数`).toBe(0);
      checked++;
    }
    expect(checked).toBe(441 - 58);
  });

  it('村民和垃圾熊还是原来那张：id、格子都不变，只换了名字', () => {
    for (const s of SHEETS.filter(x => x.single)) {
      const e = hub.entries.get(s.id)!, p = lib.patterns.find(x => x.id === s.id)!;
      expect(e.pattern.grid, s.id).toBe(p.grid);
      expect(e.pattern.name).toBe(`星露谷物语 · ${s.short}`);
      expect(e.box).toEqual(contentBox(p.grid));
    }
  });

  it('色数、颗数 = 按位置框从合图里现算的；一张合图上所有素材的颗数加起来 = 整张合图', () => {
    for (const s of SHEETS.filter(x => !x.single)) {
      const src = rawOf.get(s.id)!;
      let sum = 0;
      for (const it of s.items!) {
        const [bx, by, w, h] = it.box;
        const counts = new Map<string, number>();
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = rawCell(src, bx + x, by + y); if (c) counts.set(c, (counts.get(c) ?? 0) + 1); }
        const beads = [...counts.values()].reduce((a, b) => a + b, 0);
        sum += beads;
        const e = hub.entries.get(it.id);
        if (!e) continue;
        expect(beadCount(e.pattern.grid), it.id).toBe(beads);
        expect(new Map(legendOf(e.pattern.grid).map(l => [l.code, l.count])), it.id).toEqual(counts);
      }
      expect(sum, s.id).toBe(beadCount(hub.entries.get(s.id)!.pattern.grid));
    }
  });

  it('整板：名字换成短名，上面每个素材都列着；重复的指向正主，不单独出卡片的点不了', () => {
    const boards = cat(SDV_BOARD).ids.map(id => hub.entries.get(id)!);
    for (const b of boards) {
      const sheet = SHEETS.find(s => s.id === b.pattern.id)!;
      expect(b.pattern.name).toBe(`星露谷物语 · ${sheet.short}`);
      expect(b.parts!.map(p => p.name)).toEqual(sheet.items!.map(it => it.name));
      for (const [i, p] of b.parts!.entries()) {
        const it = sheet.items![i];
        expect(p.id, it.id).toBe(it.hidden ? null : it.dupOf ?? it.id);
        if (p.id) expect(hub.entries.get(p.id)!.label).toBe(p.name);
      }
    }
    expect(boards.flatMap(b => b.parts!).filter(p => !p.id).length).toBe(6);
    // 卡片、标题上的名字都没有用顿号拼起来的长名
    expect([...hub.entries.values()].filter(e => /、/.test(e.pattern.name) || e.label.length > 10).map(e => e.label)).toEqual([]);
  });

  it('缩略图的画框：宽高各是 max(18, 那一边 + 2)，素材居中；小白鸡（9 格）和白色母鸡（16 格）同一个比例', () => {
    for (const id of hub.all) {
      const e = hub.entries.get(id)!, f = sdvFrame(e);
      const w = Math.max(18, e.box.w + 2), h = Math.max(18, e.box.h + 2);
      expect([f.width, f.height], id).toEqual([w, h]);
      const at = contentBox(f)!;
      expect([at.x, at.y], id).toEqual([Math.floor((w - at.w) / 2), Math.floor((h - at.h) / 2)]);
      expect(cropToContent(f).cells, id).toEqual(cropBox(e.pattern.grid, e.box).cells);
    }
    expect(sdvFrame(hub.entries.get('sdv-farm-01-4')!).width).toBe(sdvFrame(hub.entries.get('sdv-farm-01-3')!).width);
  });

  it('自选拼板：整板和素材都能排；排出来每个素材逐格等于原素材，颗数、色号 = 各素材之和', () => {
    const pick = (...ids: string[]) => ids.map(id => hub.entries.get(id)!.pattern.grid);
    const four = pick('sdv-wild-03-2', 'sdv-farm-01-3', 'sdv-pet-01-1', 'sdv-crop-03-5');
    const p = packSprites(four)!;
    expect(p.side).toBe(52);
    p.at.forEach((b, i) => expect(cropBox(p.grid, b).cells).toEqual(cropToContent(four[i]).cells));
    expect(legendOf(p.grid)).toEqual(mergeLegends(four));
    expect(packSprites(pick('sdv-haley', 'sdv-penny', 'sdv-emily'))!.side).toBe(52);
    expect(packSprites(pick('sdv-haley', 'sdv-penny', 'sdv-emily', 'sdv-alex'))!.side).toBe(78);
    expect(packSprites(pick('sdv-fish-01', 'sdv-wild-03-2'))!.side).toBe(52); // 34×51 的整板旁边正好再放一个 16 格的
    expect(packSprites(pick('sdv-fish-01', 'sdv-fish-02'))!.side).toBe(78);
  });
});

// 搜索：照图纸库页面备词的办法（PatternBrowser 的 docs）把整个库过一遍
describe('搜索', () => {
  const mains = lib.patterns.filter(p => !p.variantOf);
  const variants = sizeVariants(lib.patterns);
  const seriesName = new Map(lib.series.map(s => [s.id, s.name]));
  const order = (p: LibraryPattern) => (hub.entries.has(p.id) ? [] : [p]);
  const picks = cat('pick').ids;
  const sdvOrder = [...picks, ...hub.all.filter(id => !picks.includes(id)), ...cat(SDV_BOARD).ids];
  const corpus = [
    ...mains.flatMap(order).map(p => ({ id: p.id, label: nameInSeries(p.name, seriesName.get(p.series ?? '') ?? ''), sdv: false,
      doc: makeDoc({ name: p.name, more: [nameInSeries(p.name, seriesName.get(p.series ?? '') ?? '')], keys: [...p.tags, ...patternSizeLabels({ grid: p.grid, sizes: variants.get(p.id) }), seriesName.get(p.series ?? '') ?? ''] }) })),
    ...sdvOrder.map(id => { const e = hub.entries.get(id)!; return { id, label: e.label, sdv: true,
      doc: makeDoc({ name: e.label, more: [e.pattern.name], keys: [...e.pattern.tags, ...patternSizeLabels(e.pattern), SDV.name, ...SDV.aliases, ...e.alias], exact: e.exact }) }; }),
  ];
  const search = (q: string) => {
    const terms = expandQuery(q);
    return corpus.map((c, at) => ({ c, at, rank: matchRank(c.doc, terms) })).filter(x => x.rank >= 0).sort((a, b) => a.rank - b.rank || a.at - b.at).map(x => x.c);
  };
  const boards = new Set(cat(SDV_BOARD).ids);

  it('别名表：整句等于或以左边的词开头时，同时按右边的词搜；不分大小写', () => {
    expect(expandQuery(' Stardew ')).toEqual(['stardew', '星露谷物语']);
    expect(expandQuery('SDV')).toEqual(['sdv', '星露谷物语']);
    expect(expandQuery('labubu粉')).toEqual(['labubu粉', '拉布布']);
    expect(expandQuery('鱼')).toEqual(['鱼']);
    expect(Object.keys(SEARCH_ALIASES).length).toBe(20);
  });

  it('stardew、Stardew、SDV、星露谷：各 441 个，精选在前，没有整板', () => {
    for (const q of ['stardew', 'Stardew', 'SDV', '星露谷']) {
      const r = search(q);
      expect(r.length, q).toBe(441);
      expect(r.slice(0, 21).map(x => x.id), q).toEqual(picks);
      expect(r.some(x => boards.has(x.id)), q).toBe(false);
    }
  });

  it('鸡 13 个、没有合图；祝尼魔、junimo、羊毛各 1 个；传说之鱼 2 个；labubu、conan 有结果', () => {
    const ji = search('鸡');
    expect(ji.map(x => x.label).sort()).toEqual(['大鸡蛋', '小棕鸡', '小白鸡', '小蓝鸡', '小虚空鸡', '小金鸡', '棕色母鸡', '棕色鸡蛋', '白色母鸡', '白色鸡蛋', '蓝色母鸡', '虚空母鸡', '金色母鸡'].sort());
    expect(search('祝尼魔').map(x => x.id)).toEqual(['sdv-wild-03-2']);
    expect(search('junimo').map(x => x.id)).toEqual(['sdv-wild-03-2']);
    expect(search('羊毛').map(x => x.label)).toEqual(['动物毛']);
    expect(search('传说之鱼').map(x => x.label)).toEqual(['传说之鱼', '传说之鱼二代']);
    expect(search('labubu').length).toBeGreaterThan(0);
    expect(search('conan').length).toBeGreaterThan(0);
  });

  it('每个出卡片的素材：搜它的名字，第一条就是它；重复素材的名字只出一张同名卡片', () => {
    const miss: string[] = [];
    for (const id of hub.all) {
      const e = hub.entries.get(id)!;
      const first = search(e.label)[0];
      if (!first || first.label !== e.label || !first.sdv) miss.push(e.label);
    }
    expect(miss).toEqual([]);
    // 别的系列里去掉系列名后同名的（蜡笔小新 · 小猪、世界名画 · 向日葵）排在叫这个名字的素材后面，也在第一排
    expect(search('向日葵').slice(0, 2).map(x => x.id)).toEqual(['sdv-crop-07-5', 'wp-04-sunflowers']);
    // 重复素材只留了正主：同名的素材卡片只有一张（「绵羊」这种和整板短名一样的，整板另算）
    for (const { it } of items) if (it.dupOf) expect(search(it.name).filter(x => x.label === it.name && !boards.has(x.id)).map(x => x.id), it.name).toEqual([it.dupOf]);
  });

  it('整板只在搜的词和短名一模一样时出现（「鱼1」「鱼 1」都算），排在最后；不单独出卡片的素材名搜到它所在的整板', () => {
    expect(search('鱼 1').map(x => x.label)).toEqual(['鱼 1']);
    expect(search('鱼1').map(x => x.label)).toEqual(['鱼 1']);
    const cats = search('猫');
    expect(cats.length).toBeGreaterThan(1);
    expect(cats[cats.length - 1].label).toBe('猫');
    expect(boards.has(cats[0].id)).toBe(false);
    expect(search('蓝爵植株').map(x => x.label)).toEqual(['春季作物 3']);
  });

  it('搜不到时给的四个词都有结果；原来搜得到的别的系列的图纸一张不少', () => {
    for (const q of ['祝尼魔', '猫', '圣诞', '小樱']) expect(search(q).length, q).toBeGreaterThan(0);
    // 改前的办法：名字、标签、尺寸、系列名里有这个词
    const before = (q: string) => mains.filter(p => !hub.entries.has(p.id) && [p.name, ...p.tags, ...patternSizeLabels({ grid: p.grid, sizes: variants.get(p.id) }), seriesName.get(p.series ?? '') ?? ''].some(t => t.toLowerCase().includes(q)));
    for (const q of ['猫', '圣诞', '52', '第五人格', '动漫', '柯南', 'clawd', '小']) {
      const now = new Set(search(q).map(x => x.id));
      expect(before(q).filter(p => !now.has(p.id)).map(p => p.id), q).toEqual([]);
    }
  });
});

describe('新手小图', () => {
  const board = (side: number, codes: string[], n: number): Grid => ({ width: side, height: side, cells: Array.from({ length: side * side }, (_, i) => (i < n ? codes[i % codes.length] : null)) });
  const codes = (n: number) => ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11', 'A12', 'A13', 'A14', 'A15', 'A16'].slice(0, n);

  it('规则：52 板、不超过 15 色、不超过 1500 颗，三条都要满足', () => {
    expect(EASY_MAX).toEqual({ colors: 15, beads: 1500 });
    expect(isEasy(board(52, codes(15), 1500))).toBe(true);
    expect(isEasy(board(52, codes(16), 1500))).toBe(false);
    expect(isEasy(board(52, codes(15), 1501))).toBe(false);
    expect(isEasy(board(78, codes(5), 100))).toBe(false);
  });

  it('星露谷只收精选里符合的（17 个）；别的系列照规则算，同一张图看符合的那个尺寸', () => {
    expect(cat('pick').ids.filter(id => isEasy(hub.entries.get(id)!.pattern.grid)).length).toBe(17);
    const variants = sizeVariants(lib.patterns);
    const others = lib.patterns.filter(p => !p.variantOf && !hub.entries.has(p.id) && (variants.get(p.id) ?? [p]).some(v => isEasy(v.grid)));
    expect(others.length).toBeGreaterThan(0);
    for (const p of others) {
      const v = (variants.get(p.id) ?? [p]).find(x => isEasy(x.grid))!;
      expect(v.grid.width, p.id).toBe(52);
      expect(legendOf(v.grid).length, p.id).toBeLessThanOrEqual(15);
      expect(beadCount(v.grid), p.id).toBeLessThanOrEqual(1500);
    }
  });
});
