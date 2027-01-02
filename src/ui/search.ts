// 图纸库的搜索：每张图纸先备好要比的词，打字时只做比较。
// 不做拼音和纠错；英文名、口语叫法靠一张别名表（sdv.json 的 searchAliases）和各素材自己的别名。
import { SEARCH_ALIASES } from './sdv';

export interface SearchDoc {
  /** 它自己的名字（星露谷的素材是素材名，别的图纸是全名） */
  name: string;
  /** 名字的几种写法：自己的名字、全名、去掉「系列名 · 」的短名 */
  names: string[];
  /** 别的能搜到它的词：标签、尺寸、系列名、别名 */
  keys: string[];
  /** 有这个的图纸平时搜不到，只有搜的词和其中一个一模一样才出现 */
  exact?: string[];
}

const norm = (s: string) => s.trim().toLowerCase();
/** 「鱼1」和「鱼 1」算一样 */
const squash = (s: string) => norm(s).replace(/\s+/g, '');

/** name 是它自己的名字；more 是名字的别的写法（全名、短名） */
export function makeDoc(o: { name: string; more?: readonly string[]; keys?: readonly string[]; exact?: readonly string[] }): SearchDoc {
  const name = norm(o.name);
  const names = [...new Set([name, ...(o.more ?? []).map(norm)].filter(Boolean))];
  const keys = [...new Set((o.keys ?? []).map(norm).filter(Boolean))];
  return o.exact ? { name, names, keys, exact: o.exact.map(squash) } : { name, names, keys };
}

/** 搜的词，加上别名表里对上的：整句等于或以左边的词开头时，同时按右边的词搜 */
export function expandQuery(query: string, aliases: Record<string, string> = SEARCH_ALIASES): string[] {
  const q = norm(query);
  if (!q) return [];
  const more = Object.keys(aliases).filter(k => q.startsWith(norm(k))).map(k => norm(aliases[k]));
  return [...new Set([q, ...more])];
}

/**
 * 这张图纸排在第几档，-1 是没搜到：
 * 0 名字一模一样 → 1 去掉系列名后一模一样（搜「向日葵」：叫向日葵的素材在前，「世界名画 · 向日葵」在后）→ 2 名字里有
 * → 3 别名、标签、尺寸、系列名里有 → 4 只认整句的那些（搜「猫」时猫的图纸在前，星露谷那张叫「猫」的整板在最后）
 */
export function matchRank(doc: SearchDoc, terms: readonly string[]): number {
  let best = -1;
  for (const t of terms) {
    const rank = doc.exact ? (doc.exact.includes(squash(t)) ? 4 : -1)
      : doc.name === t ? 0
      : doc.names.includes(t) ? 1
      : doc.names.some(n => n.includes(t)) ? 2
      : doc.keys.some(k => k.includes(t)) ? 3 : -1;
    if (rank >= 0 && (best < 0 || rank < best)) best = rank;
  }
  return best;
}
