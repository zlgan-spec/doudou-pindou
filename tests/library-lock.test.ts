// 图纸库保护：已经上线的图纸（按 id）内容不能悄悄变、不能悄悄没了；新加图纸不拦
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIBRARY_FILE, LOCK_FILE, compare, explain, fingerprints, type LockPattern } from '../scripts/library-lock.mjs';

const library = JSON.parse(readFileSync(LIBRARY_FILE, 'utf8')) as { patterns: LockPattern[] };
const lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8')) as Record<string, string>;
const copy = () => JSON.parse(JSON.stringify(library)) as typeof library;

describe('图纸库指纹', () => {
  it('已经上线的图纸一张没变、一张没少', () => {
    const diff = compare(lock, library);
    expect(diff.changed.length + diff.removed.length, explain(diff)).toBe(0);
  });

  it('指纹文件够小（不到 100KB），记着的图纸不少于 1011 张', () => {
    expect(readFileSync(LOCK_FILE).length).toBeLessThan(100 * 1024);
    expect(Object.keys(lock).length).toBeGreaterThanOrEqual(1011);
  });

  it('改掉任意一张的一个色号、一格、卡片层或镜像，都能认出是哪张', () => {
    const picks = [0, Math.floor(library.patterns.length / 2), library.patterns.length - 1];
    for (const i of picks) {
      const id = library.patterns[i].id;
      const color = copy();
      color.patterns[i].colors[0] = color.patterns[i].colors[0] === 'A1' ? 'A2' : 'A1';
      expect(compare(lock, color).changed, `${id} 改色号`).toEqual([id]);

      const cell = copy();
      const row = cell.patterns[i].rows[0];
      cell.patterns[i].rows[0] = (row[0] === '.' ? '0' : '.') + row.slice(1);
      expect(compare(lock, cell).changed, `${id} 改一格`).toEqual([id]);

      const mirror = copy();
      mirror.patterns[i].mirrored = !mirror.patterns[i].mirrored;
      expect(compare(lock, mirror).changed, `${id} 改镜像`).toEqual([id]);
    }
    const withCard = library.patterns.findIndex(p => p.cardMask !== undefined);
    const card = copy();
    delete card.patterns[withCard].cardMask;
    expect(compare(lock, card).changed).toEqual([library.patterns[withCard].id]);
  });

  it('改名字、标签这些说明文字不算改图纸', () => {
    const meta = copy() as { patterns: (LockPattern & { name?: string; tags?: string[] })[] };
    meta.patterns[0].name = '换个名字';
    meta.patterns[0].tags = ['换个标签'];
    expect(compare(lock, meta)).toEqual({ changed: [], removed: [], added: [] });
  });

  it('删掉一张会被拦住；新加一张不拦', () => {
    const fewer = copy();
    const [gone] = fewer.patterns.splice(3, 1);
    expect(compare(lock, fewer)).toEqual({ changed: [], removed: [gone.id], added: [] });
    const more = copy();
    more.patterns.push({ ...more.patterns[0], id: 'brand-new-pattern' });
    expect(compare(lock, more)).toEqual({ changed: [], removed: [], added: ['brand-new-pattern'] });
    expect(explain(compare(lock, more))).toBe('');
  });

  it('不过的时候说清楚是哪几张、该怎么办', () => {
    const bad = copy();
    bad.patterns[0].colors[0] = bad.patterns[0].colors[0] === 'A1' ? 'A2' : 'A1';
    const [gone] = bad.patterns.splice(5, 1);
    const message = explain(compare(lock, bad));
    expect(message).toContain(library.patterns[0].id);
    expect(message).toContain(gone.id);
    expect(message).toContain('npm run library:lock');
    expect(Object.keys(fingerprints(bad)).length).toBe(library.patterns.length - 1);
  });
});
