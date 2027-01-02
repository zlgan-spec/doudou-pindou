// 图纸库指纹：给 public/patterns/index.json 里每张图纸的内容（色号表、每一格、卡片层、镜像）记一个短指纹，
// 存在 tests/library-lock.json。测试拿它对现在的图纸库：已经上线的图纸被改了、被删了就不过，新加的不拦。
// 用户照着图纸买豆、拼到一半，图纸悄悄变了是最难发现的问题；批量脚本、手滑都可能碰到别的图纸。
// 用法：npm run library:lock    有意改了已有图纸、或者加了新图纸之后跑，把指纹更新成现在的样子，和图纸库一起提交
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LIBRARY_FILE = path.join(root, 'public/patterns/index.json');
export const LOCK_FILE = path.join(root, 'tests/library-lock.json');

/** 一张图纸的内容指纹；名字、标签、系列这些说明文字不算内容 */
export function fingerprint(pattern) {
  const content = JSON.stringify([pattern.colors, pattern.rows, pattern.cardMask ?? null, pattern.mirrored === true]);
  return createHash('sha256').update(content).digest('hex').slice(0, 10);
}

/** 整个图纸库 → { 图纸 id: 指纹 } */
export function fingerprints(library) {
  const out = {};
  for (const p of library.patterns) out[p.id] = fingerprint(p);
  return out;
}

/** 拿记下的指纹对现在的图纸库：内容变了的、不见了的、还没记的 */
export function compare(lock, library) {
  const now = fingerprints(library);
  return {
    changed: Object.keys(lock).filter(id => id in now && now[id] !== lock[id]),
    removed: Object.keys(lock).filter(id => !(id in now)),
    added: Object.keys(now).filter(id => !(id in lock)),
  };
}

/** 给人看的一句话：哪几张、怎么办；没问题返回空串 */
export function explain(diff) {
  const list = ids => `${ids.slice(0, 20).join('、')}${ids.length > 20 ? ` 等 ${ids.length} 张` : ''}`;
  const lines = [];
  if (diff.changed.length) lines.push(`已经上线的图纸内容变了（${diff.changed.length} 张）：${list(diff.changed)}`);
  if (diff.removed.length) lines.push(`已经上线的图纸不见了（${diff.removed.length} 张）：${list(diff.removed)}`);
  if (!lines.length) return '';
  return `${lines.join('\n')}\n不是有意改的：检查 public/patterns/index.json 的改动，把这几张改回去。\n是有意改的：跑 npm run library:lock 更新指纹，和图纸库一起提交。`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const library = JSON.parse(readFileSync(LIBRARY_FILE, 'utf8'));
  let lock = {};
  try { lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8')); } catch { /* 第一次跑还没有 */ }
  const diff = compare(lock, library);
  writeFileSync(LOCK_FILE, `${JSON.stringify(fingerprints(library), null, 0).replace(/","/g, '",\n"')}\n`);
  console.log(`指纹已更新：共 ${library.patterns.length} 张，新记 ${diff.added.length} 张，内容有变 ${diff.changed.length} 张，去掉 ${diff.removed.length} 张`);
  for (const [label, ids] of [['内容有变', diff.changed], ['去掉', diff.removed]]) if (ids.length) console.log(`${label}：${ids.join('、')}`);
}
