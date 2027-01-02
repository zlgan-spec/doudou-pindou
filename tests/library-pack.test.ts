// 小工具包里图纸库的紧凑写法：解开后和 public/patterns/index.json 里的一字不差
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chunkScript, packChunks, packPattern } from '../scripts/library-pack.mjs';
import { LIBRARY_GLOBAL, parseChunks, unpackPattern } from '../src/ui/libraryPack';
import { parseLibrary } from '../src/ui/library';

const text = readFileSync('public/patterns/index.json', 'utf8');
const raw = JSON.parse(text) as { series: unknown[]; patterns: Array<Record<string, unknown>> };
/** 像浏览器那样把几个脚本跑一遍，拿到 window 上的那个数组 */
const run = (scripts: string[]) => {
  const window: Record<string, unknown> = {};
  for (const code of scripts) new Function('window', code)(window);
  return window[LIBRARY_GLOBAL];
};

describe('图纸库的紧凑写法', () => {
  it('整份图纸库 1019 张：换成紧凑写法再解开，每张都和原来一样', () => {
    expect(raw.patterns.length).toBeGreaterThan(1000);
    for (const p of raw.patterns) {
      const packed = packPattern(p);
      expect(packed.rows, String(p.id)).toBeUndefined();
      expect(unpackPattern(JSON.parse(JSON.stringify(packed))), String(p.id)).toEqual(p);
    }
  });

  it('分段、包成脚本、跑一遍、解开：读出来的图纸库和直接读 index.json 的一样', () => {
    const chunks = packChunks(raw.patterns, 1.5 * 1024 * 1024);
    const scripts = chunks.map(chunkScript);
    expect(chunks.length).toBeGreaterThan(1);
    for (const s of scripts) expect(new TextEncoder().encode(s).length).toBeLessThan(2 * 1024 * 1024); // 平台建议单个文本文件 2 MiB 以内
    expect(scripts.join('').length).toBeLessThan(text.length * 0.4);
    const carried = parseChunks(run(scripts), chunks.length)!;
    expect(carried.map(unpackPattern)).toEqual(raw.patterns);
    expect(parseLibrary({ series: raw.series, patterns: carried })).toEqual(parseLibrary(raw));
  });

  it('读库时直接读紧凑写法：读出来的图纸库和读 index.json 的一样（格子、卡片层、尺寸、原图都一样）', () => {
    const whole = parseLibrary(raw);
    expect(parseLibrary({ series: raw.series, patterns: raw.patterns.map(packPattern) })).toEqual(whole);
    expect(whole.patterns.filter(p => p.cardLayer).length).toBeGreaterThan(500);
  });

  it('紧凑写法写坏了的条目：和原样写坏了的一样被跳过，不读出半张', () => {
    const good = { id: 'ok', name: 'ok', colors: ['A1', 'B2'], w: 3, r: '0#1.' }; // 000 / 01.
    const ids = (patterns: unknown[]) => parseLibrary({ patterns }).patterns.map(p => p.id);
    expect(parseLibrary({ patterns: [good] }).patterns[0].grid).toEqual(parseLibrary({ patterns: [{ id: 'ok', name: 'ok', colors: ['A1', 'B2'], rows: ['000', '01.'] }] }).patterns[0].grid);
    expect(ids([
      { ...good, id: 'short', r: '0#1' },            // 格子数不是宽的整数倍
      { ...good, id: 'bad-char', r: '0#x.' },        // 不认识的字符
      { ...good, id: 'no-color', r: '0#2.' },        // 用了色号表里没有的颜色
      { ...good, id: 'mark-first', r: '#000.' },      // 次数符号前面没有格子
      { ...good, id: 'bad-long', r: '0~?.' },        // 长次数写坏了
      { ...good, id: 'cut-long', r: '0~0' },         // 长次数没写完
      { ...good, id: 'empty', r: '' },
      { ...good, id: 'w0', w: 0 }, { ...good, id: 'w-frac', w: 1.5 }, { ...good, id: 'w-big', w: 201, r: '0~35' },
      { ...good, id: 'too-tall', w: 1, r: '0~35' },  // 220 行，超过 200
      good,
    ])).toEqual(['ok']);
    // 遮罩写坏了：图纸照读，只是没有卡片层（和原样写法一样）
    const masked = parseLibrary({ patterns: [{ ...good, m: '0,6' }, { ...good, id: 'bad-mask', m: 'zz' }, { ...good, id: 'short-mask', m: '0,3' }, { ...good, id: 'huge-mask', m: '0,zzzzzzzz' }, { ...good, id: 'junk-mask', m: '0,-3,x' }] }).patterns;
    expect(masked.map(p => [p.id, !!p.cardLayer])).toEqual([['ok', false], ['bad-mask', false], ['short-mask', false], ['huge-mask', false], ['junk-mask', false]]);
    const card = parseLibrary({ patterns: [{ ...good, r: '0(', m: '0,6' }] }).patterns[0];
    expect(card.cardLayer).toEqual(parseLibrary({ patterns: [{ id: 'ok', name: 'ok', colors: ['A1', 'B2'], rows: ['000', '000'], cardMask: ['111', '111'] }] }).patterns[0].cardLayer);
    expect(card.cardLayer).toBeTruthy();
  });

  it('少了一段、多了一段、有一段坏了：读不出来，不拿半份当整份', () => {
    const chunks = packChunks(raw.patterns.slice(0, 40), 20000);
    expect(chunks.length).toBeGreaterThan(2);
    expect(parseChunks(chunks, chunks.length)).toHaveLength(40);
    expect(parseChunks(chunks.slice(1), chunks.length)).toBeNull();
    expect(parseChunks([...chunks, chunks[0]], chunks.length)).toBeNull();
    expect(parseChunks([...chunks.slice(1), chunks[0].slice(0, -5)], chunks.length)).toBeNull();
    expect(parseChunks(undefined, chunks.length)).toBeNull();
    expect(parseChunks([], 0)).toEqual([]);
  });

  it('各种长度的连续格子都对得上（1、2、3、18、19、3862、3863 个，再长的拆开写）', () => {
    for (const n of [1, 2, 3, 4, 17, 18, 19, 20, 80, 81, 3861, 3862, 3863, 3864, 3881, 7724, 10000]) {
      for (const w of [1, 7, 104]) {
        if ((n + 2) % w) continue;
        const cells = `a${'.'.repeat(n)}Z`;
        const rows = cells.match(new RegExp(`.{${w}}`, 'g'))!;
        const p = { id: 'x', colors: ['A1'], rows, cardMask: rows.map((r, y) => (y % 2 ? '1' : '0').repeat(r.length)) };
        expect(unpackPattern(packPattern(p)), `${n} / ${w}`).toEqual(p);
      }
    }
    const p = { id: 'x', rows: ['0000', '0011', '1111', '....'], cardMask: ['1111', '1000', '0000', '0001'] };
    expect(packPattern(p)).toEqual({ id: 'x', w: 4, r: '0(1(.#', m: '0,5,a,1' });
  });

  it('格子不整齐、带别的字符、遮罩对不上的条目原样留着（读库时照旧跳过）', () => {
    for (const p of [
      { id: 'a', rows: ['00', '0'] }, { id: 'b', rows: [] }, { id: 'c', rows: ['0~', '00'] }, { id: 'd', rows: 'x' }, { id: 'e' },
      { id: 'f', rows: ['00', '00'], cardMask: ['11'] }, { id: 'g', rows: ['00'], cardMask: ['12'] }, { id: 'h', rows: ['00'], w: 9 },
    ] as Array<Record<string, unknown>>) {
      expect(packPattern(p)).toBe(p);
      expect(unpackPattern(p)).toBe(p);
    }
  });

  it('脚本里没有会让老内核解析失败的字符，引号和反斜杠都转义了', () => {
    const tricky = [{ id: 'x', name: '引号 " 反斜杠 \\ 换行 \u2028 \u2029 </script>', rows: ['00'] }];
    const script = chunkScript(packChunks(tricky, 1000)[0]);
    expect(script).not.toMatch(/[\u2028\u2029]/);
    expect(parseChunks(run([script]), 1)!.map(unpackPattern)).toEqual(tricky);
  });
});
