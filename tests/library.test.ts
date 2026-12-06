// 图纸库的系列：读取时的检查和分组
import { describe, expect, it } from 'vitest';
import { groupSeries, parseLibrary, patternSizeLabels, placeAfter } from '../src/ui/library';

const pattern = (id: string, series?: string) => ({ id, name: id, tags: [], colors: ['A1'], rows: ['00', '00'], ...(series ? { series } : {}) });
const cats = { id: 'golden-cat', name: '金渐层', note: '同一只猫的一组动作', cover: 'cat-2' };

describe('系列', () => {
  it('图纸带上系列 id，清单里没有的系列当没写', () => {
    const lib = parseLibrary({ series: [cats], patterns: [pattern('cat-1', 'golden-cat'), pattern('x', 'no-such')] });
    expect(lib.patterns.map(p => p.series)).toEqual(['golden-cat', null]);
    expect(lib.series).toEqual([cats]);
  });

  it('系列 id 格式不对、没有名字、重复的都跳过', () => {
    const lib = parseLibrary({ series: [{ id: 'Bad Id', name: '坏' }, { id: 'noname' }, cats, { ...cats, name: '重复' }] });
    expect(lib.series.map(s => s.name)).toEqual(['金渐层']);
  });

  it('够 3 张按系列分组，按清单顺序排，系列里按文件里的先后；不够的当单张', () => {
    const lib = parseLibrary({
      series: [{ id: 'drinks', name: '饮品' }, cats],
      patterns: [pattern('solo'), pattern('cat-1', 'golden-cat'), pattern('cat-2', 'golden-cat'), pattern('latte', 'drinks'), pattern('cat-3', 'golden-cat'), pattern('mocha', 'drinks')],
    });
    const { groups, singles } = groupSeries(lib);
    expect(groups.map(g => [g.series.id, g.patterns.map(p => p.id)])).toEqual([['golden-cat', ['cat-1', 'cat-2', 'cat-3']]]);
    expect(singles.map(p => p.id)).toEqual(['solo', 'latte', 'mocha']);
  });

  it('系列可以置顶，没写就没有这个字段', () => {
    const lib = parseLibrary({ series: [{ ...cats, pinned: true }, { id: 'drinks', name: '饮品', pinned: 'yes' }], patterns: [] });
    expect(lib.series.map(s => s.pinned)).toEqual([true, undefined]);
  });

  it('写了 after 的系列紧跟在那个系列后面，能连成一串；跟的不在就原地不动，跟自己、绕圈的不乱', () => {
    const lib = parseLibrary({ series: [
      { id: 'cow-cat', name: '奶牛猫', after: 'siamese-cat' }, { id: 'drinks', name: '饮品' }, { id: 'ragdoll-cat', name: '布偶猫', after: 'golden-cat' },
      cats, { id: 'siamese-cat', name: '暹罗猫', after: 'ragdoll-cat' }, { id: 'lost', name: '没人跟', after: 'no-such' }, { id: 'self', name: '自己', after: 'self' },
    ], patterns: [] });
    expect(lib.series.find(s => s.id === 'self')?.after).toBeUndefined();
    const order = placeAfter(lib.series.map(series => ({ series }))).map(g => g.series.id);
    expect(order).toEqual(['drinks', 'golden-cat', 'ragdoll-cat', 'siamese-cat', 'cow-cat', 'lost', 'self']);
    const loop = parseLibrary({ series: [{ id: 'a', name: 'A', after: 'b' }, { id: 'b', name: 'B', after: 'a' }], patterns: [] });
    expect(placeAfter(loop.series.map(series => ({ series }))).map(g => g.series.id).sort()).toEqual(['a', 'b']);
  });

  it('同一张图的其他尺寸：挂在主图上从小到大排，不单独成一张；指向不存在的图纸时当普通的一张', async () => {
    const { sizeVariants } = await import('../src/ui/library');
    const big = { ...pattern('cat-big'), rows: ['000', '000', '000'], variantOf: 'cat' };
    const lib = parseLibrary({ series: [cats], patterns: [pattern('cat', 'golden-cat'), big, { ...pattern('lost'), variantOf: 'no-such' }, { ...pattern('chain'), variantOf: 'cat-big' }] });
    expect(lib.patterns.map(p => [p.id, p.variantOf])).toEqual([['cat', null], ['cat-big', 'cat'], ['lost', null], ['chain', null]]);
    const sizes = sizeVariants(lib.patterns);
    expect([...sizes.keys()]).toEqual(['cat']);
    expect(sizes.get('cat')!.map(p => p.id)).toEqual(['cat', 'cat-big']);
  });

  it('文件夹里的名字去掉开头的「系列名 · 」，别的名字不动', async () => {
    const { nameInSeries } = await import('../src/ui/library');
    expect(nameInSeries('第五人格 · 守夜人', '第五人格')).toBe('守夜人');
    expect(nameInSeries('金渐层伸懒腰', '金渐层')).toBe('金渐层伸懒腰');
    expect(nameInSeries('第五人格 · ', '第五人格')).toBe('第五人格 · ');
    expect(nameInSeries('布偶猫 · 坐', '散装')).toBe('布偶猫 · 坐');
    expect(nameInSeries('拉布布·橙色', '拉布布')).toBe('橙色');
    expect(nameInSeries('猫猫星球 土星', '猫猫星球')).toBe('土星');
    expect(nameInSeries('人民币 100', '货币')).toBe('人民币 100');
    expect(nameInSeries('王者荣耀 · 貂蝉', '王者荣耀')).toBe('貂蝉');
  });

  it('原图只认 refs/ 里的一个文件名；另一个尺寸没写就用主图的，写了用自己的', () => {
    const lib = parseLibrary({ patterns: [
      { ...pattern('cat'), ref: 'cat-orig.png' },
      { ...pattern('cat-big'), rows: ['000', '000', '000'], variantOf: 'cat' },
      { ...pattern('cat-mid'), rows: ['000', '000', '000'], variantOf: 'cat', ref: 'cat-mid.webp' },
      ...['../x.png', '/etc/x.png', 'https://a.b/x.png', 'refs/x.png', 'X.PNG', 'x.svg', 'x.png?a=1'].map((ref, i) => ({ ...pattern(`bad-${i}`), ref })),
      pattern('none'),
    ] });
    expect(lib.patterns.map(p => [p.id, p.ref])).toEqual([
      ['cat', 'cat-orig.png'], ['cat-big', 'cat-orig.png'], ['cat-mid', 'cat-mid.webp'],
      ...[0, 1, 2, 3, 4, 5, 6].map(i => [`bad-${i}`, null]),
      ['none', null],
    ]);
  });

  it('没有系列清单的旧文件照样能读', () => {
    const lib = parseLibrary({ v: 1, patterns: [pattern('a')] });
    expect(lib.series).toEqual([]);
    expect(groupSeries(lib).singles.map(p => p.id)).toEqual(['a']);
  });
});

describe('筛选：大类、标签、尺寸', () => {
  const item = (id: string, tags: string[], size = '52×52') => ({ id, tags, size });
  const items = [
    item('conan', ['动漫']), item('ran', ['动漫']),
    item('cat-1', ['动物', '猫咪']), item('cat-2', ['动物', '猫咪'], '78×78'), item('dog', ['动物']),
    item('lake', ['风景', '挂画']),
  ];

  it('大类只数每张图纸的第一个大类，没有图纸的大类不出按钮', async () => {
    const { buildFilters, primaryCategory } = await import('../src/ui/library');
    expect(primaryCategory(['动漫', '猫咪'])).toBe('动漫');
    expect(primaryCategory(['猫咪'])).toBeNull();
    expect(buildFilters(items, null).cats).toEqual([{ name: '动漫', n: 2 }, { name: '动物', n: 3 }, { name: '风景', n: 1 }]);
  });

  it('选了大类：第二排是这个大类下的标签；整类都有的标签不出', async () => {
    const { buildFilters } = await import('../src/ui/library');
    expect(buildFilters(items, '动物').subs).toEqual([{ name: '猫咪', n: 2 }]);
    expect(buildFilters(items, '风景').subs).toEqual([]);
  });

  it('选「全部」：第二排是全部标签；尺寸只列有图纸的', async () => {
    const { buildFilters } = await import('../src/ui/library');
    const f = buildFilters(items, null);
    expect(f.subs).toEqual([{ name: '猫咪', n: 2 }, { name: '挂画', n: 1 }]);
    expect(f.sizes).toEqual([{ name: '52×52', n: 5 }, { name: '78×78', n: 1 }]);
  });
});

it('图纸尺寸包含主图和变体，用于尺寸筛选和关键词搜索', () => {
  const grid = (side: number) => ({ width: side, height: side, cells: [] });
  expect(patternSizeLabels({ grid: grid(104), sizes: [{ grid: grid(52) }, { grid: grid(104) }] })).toEqual(['52×52', '104×104']);
  expect(patternSizeLabels({ grid: grid(78) })).toEqual(['78×78']);
});

describe('公开图纸库', () => {
  it('每一条都读得进来，卡片标记都有效', async () => {
    const { readFileSync } = await import('node:fs');
    const raw = JSON.parse(readFileSync('public/patterns/index.json', 'utf8')) as { patterns: { id: string; cardMask?: string[] }[]; series: unknown[] };
    const lib = parseLibrary(raw);
    expect(lib.patterns.length).toBe(raw.patterns.length);
    expect(lib.series.length).toBe(raw.series.length);
    const marked = raw.patterns.filter(p => p.cardMask).map(p => p.id);
    expect(lib.patterns.filter(p => p.cardLayer).map(p => p.id)).toEqual(marked);
  });
});
