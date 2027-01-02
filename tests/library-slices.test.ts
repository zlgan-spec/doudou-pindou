// 读图纸库分成小段、中间让出线程：结果和一口气读完的一样，段和段之间别的事插得进来
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLibrary, parseLibraryInSlices } from '../src/ui/library';
import { breathe, inSlices } from '../src/ui/slices';

const raw = JSON.parse(readFileSync('public/patterns/index.json', 'utf8'));

describe('分段读图纸库', () => {
  it('真实图纸库：分段读的结果和一口气读的一样', async () => {
    const whole = parseLibrary(raw);
    expect(whole.patterns.length).toBe(1019);
    expect(await parseLibraryInSlices(raw)).toEqual(whole);
  });

  it('坏条目、重复 id、清单里没有的系列、指向不存在的图纸的「另一个尺寸」：两种读法处理得一样', async () => {
    const p = (id: string, more: Record<string, unknown> = {}) => ({ id, name: id, colors: ['A1'], rows: ['00', '0.'], ...more });
    const data = {
      series: [{ id: 'cats', name: '猫' }, { id: 'cats', name: '重复' }, { id: 'Bad', name: '坏' }],
      patterns: [
        p('a', { series: 'cats', ref: 'a.png' }), p('a'), p('b', { series: 'no-such' }), p('a-big', { variantOf: 'a' }), p('c', { variantOf: 'gone' }),
        p('bad-color', { colors: ['??'] }), p('bad-row', { rows: ['00', '0'] }), p('bad-char', { rows: ['0x', '00'] }), p('too-few-colors', { rows: ['01', '00'] }), null, 'x',
      ],
    };
    const whole = parseLibrary(data);
    expect(whole.patterns.map(x => [x.id, x.series, x.variantOf, x.ref])).toEqual([['a', 'cats', null, 'a.png'], ['b', null, null, null], ['a-big', null, 'a', 'a.png'], ['c', null, null, null]]);
    expect(await parseLibraryInSlices(data)).toEqual(whole);
    expect(await parseLibraryInSlices(null)).toEqual({ patterns: [], series: [] });
  });

  it('每一段之间让出线程：排在后面的事能插进来，顺序不乱、一个不漏', async () => {
    const seen: string[] = [];
    const timer = new Promise<void>(resolve => setTimeout(() => { seen.push('别的事'); resolve(); }, 0));
    await inSlices([1, 2, 3, 4, 5, 6], n => {
      seen.push(String(n));
      const until = performance.now() + 3;
      while (performance.now() < until); // 每个都要做 3 毫秒
    }, 5);
    await timer;
    expect(seen.filter(x => x !== '别的事')).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(seen.indexOf('别的事')).toBeLessThan(seen.indexOf('6'));
  });

  it('让出线程之后会回来', async () => {
    let back = false;
    await breathe().then(() => { back = true; });
    expect(back).toBe(true);
  });
});
