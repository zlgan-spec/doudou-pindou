// 首页图纸轨道：构建时挑出来的那一小份（scripts/home-rail.mjs）和从整份图纸库现挑的（homeRail.ts）是同一批图、同一个顺序
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { arrangeRail, railFromData, railFromLibrary, type RailParts } from '../src/ui/homeRail';
import PICKS from '../src/ui/homeRail.json';
import { pickHomeRail } from '../scripts/home-rail.mjs';
import { parseLibrary } from '../src/ui/library';

const raw = JSON.parse(readFileSync('public/patterns/index.json', 'utf8')) as { series: unknown[]; patterns: Array<Record<string, unknown>> };
const flat = (parts: RailParts) => ({
  head: parts.head.map(x => x.p.id), rest: parts.rest.map(x => x.p.id), tail: parts.tail.map(x => x.p.id),
  series: [...parts.head, ...parts.rest, ...parts.tail].map(x => `${x.series.id} ${x.series.name} ${x.count}`),
});
const pattern = (id: string, series: string, more: Record<string, unknown> = {}) => ({ id, name: id, colors: ['A1'], rows: ['00', '0.'], series, ...more });

describe('首页图纸轨道的数据', () => {
  it('真实图纸库：挑出来的图、先后、系列名和张数，和从整份图纸库现挑的一样', () => {
    const data = pickHomeRail(raw, PICKS)!;
    const small = railFromData(JSON.parse(JSON.stringify(data)))!;
    const full = railFromLibrary(parseLibrary(raw));
    expect(flat(small)).toEqual(flat(full));
    expect(small.head.map(x => x.p.id)).toEqual(PICKS.right);
    expect(small.tail.map(x => x.p.id)).toEqual(PICKS.left);
    expect(small.rest.length).toBeGreaterThan(30);
  });

  it('真实图纸库：每张的格子和整份图纸库里的一样（缩略图画出来就一样）', () => {
    const small = railFromData(pickHomeRail(raw, PICKS))!;
    const byId = new Map(parseLibrary(raw).patterns.map(p => [p.id, p]));
    for (const x of [...small.head, ...small.rest, ...small.tail]) expect(x.p.grid).toEqual(byId.get(x.p.id)!.grid);
  });

  it('真实图纸库：每个系列的封面都在这个系列里；星露谷只上三个人物，不上鱼和工具', () => {
    for (const s of raw.series as Array<{ id: string; cover?: string }>) expect(raw.patterns.find(p => p.id === s.cover)?.series, s.id).toBe(s.id);
    const ids = railFromLibrary(parseLibrary(raw)).rest.map(x => x.p.id);
    expect(ids.filter(id => id.startsWith('sdv-'))).toEqual(['sdv-linus', 'sdv-abigail', 'sdv-haley']);
    expect(ids).toContain('xyy-xi');
  });

  it('比整份图纸库小得多', () => {
    const size = JSON.stringify(pickHomeRail(raw, PICKS)).length;
    expect(size).toBeLessThan(readFileSync('public/patterns/index.json', 'utf8').length / 8);
  });

  it('只带一部分图纸的库（小工具版）：挑的图不在就跳过，结果仍和现挑的一样', () => {
    const part = { series: raw.series, patterns: raw.patterns.filter(p => p.author === 'DouDou' && !PICKS.right.slice(0, 2).includes(String(p.id))) };
    const small = railFromData(pickHomeRail(part, PICKS))!;
    expect(flat(small)).toEqual(flat(railFromLibrary(parseLibrary(part))));
    expect(small.head.map(x => x.p.id)).toEqual(PICKS.right.slice(2).filter(id => part.patterns.some(p => p.id === id)));
  });

  it('不够 3 张的系列、另一个尺寸、重复的 id 都不算；封面排在这个系列的最前面', () => {
    const lib = {
      series: [{ id: 'cats', name: '猫', cover: 'cat-3' }, { id: 'two', name: '两张' }, { id: 'cats', name: '重复的系列' }],
      patterns: [
        pattern('cat-1', 'cats'), pattern('cat-2', 'cats'), pattern('cat-2', 'cats'), pattern('cat-3', 'cats'), pattern('cat-4', 'cats'),
        pattern('cat-1-big', 'cats', { variantOf: 'cat-1' }), pattern('cat-5', 'cats', { variantOf: 'no-such' }),
        pattern('t-1', 'two'), pattern('t-2', 'two'), pattern('solo', ''),
      ],
    };
    const data = pickHomeRail(lib, { right: ['cat-4', 'not-here'], left: ['t-1'], perSeries: 3 })!;
    expect(data.series).toEqual([{ id: 'cats', name: '猫', count: 5 }]);
    expect(data.patterns.map(p => p.id)).toEqual(['cat-4', 'cat-3', 'cat-1', 'cat-2']);
    expect([data.head, data.tail]).toEqual([['cat-4'], []]);
    expect(flat(railFromData(data)!)).toEqual(flat(railFromLibrary(parseLibrary(lib))) && { head: ['cat-4'], rest: ['cat-3', 'cat-1', 'cat-2'], tail: [], series: Array(4).fill('cats 猫 5') });
  });

  it('空库、一个系列都凑不出来：没有数据；读到不对的东西：当没读到', () => {
    expect(pickHomeRail(null, PICKS)).toBeNull();
    expect(pickHomeRail({ series: [{ id: 'two', name: '两张' }], patterns: [pattern('t-1', 'two')] }, PICKS)).toBeNull();
    for (const bad of [null, undefined, 'x', {}, { patterns: [], series: [], head: [], tail: [] }, { patterns: [{ id: 'a' }], series: [], head: [], tail: [] }]) expect(railFromData(bad)).toBeNull();
  });

  it('排成一条：开头、结尾照挑好的摆，中间的打乱，一张不多一张不少', () => {
    const parts = railFromData(pickHomeRail(raw, PICKS))!;
    let seed = 7;
    const line = arrangeRail(parts, () => (seed = (seed * 16807) % 2147483647) / 2147483647).map(x => x.p.id);
    expect(line.slice(0, parts.head.length)).toEqual(PICKS.right);
    expect(line.slice(-parts.tail.length)).toEqual(PICKS.left);
    const middle = line.slice(parts.head.length, -parts.tail.length);
    expect([...middle].sort()).toEqual(parts.rest.map(x => x.p.id).sort());
    expect(middle).not.toEqual(parts.rest.map(x => x.p.id));
  });
});
