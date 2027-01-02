// 首页图纸轨道要用的那一小份数据：构建时从整份图纸库（public/patterns/index.json）里挑出来（vite.config.ts 用）。
// 首页只摆几十张图，不值得为它把整份图纸库（一千多张，压缩后一兆多）拉下来；整份的等进了图纸库再读。
// 挑法和 src/ui/homeRail.ts 的 railFromLibrary 一样（tests/home-rail.test.ts 对着真实图纸库核对）。

const ID = /^[a-z0-9-]{1,40}$/;
const SERIES_MIN = 3; // 和 src/ui/library.ts 的 SERIES_MIN 一样：不够这个数的系列不算系列
const list = v => (Array.isArray(v) ? v.filter(x => !!x && typeof x === 'object') : []);
const str = v => (typeof v === 'string' ? v.trim() : '');

/**
 * 轨道上摆哪些图纸，各属于哪个系列、那个系列一共几张。picks 见 src/ui/homeRail.json（开头、结尾各摆哪几张，其余每个系列取几张）。
 * 返回 { series, head, tail, patterns }：patterns 按「开头几张、各系列的几张、结尾几张」排好，写法和图纸库里的一样（只留画缩略图要的字段）。
 * 图纸库是空的或者一个系列都凑不出来返回 null
 */
export function pickHomeRail(data, picks) {
  const raw = data ?? {};
  const seenSeries = new Set();
  const series = list(raw.series).filter(s => {
    const id = str(s.id);
    if (!ID.test(id) || !str(s.name) || seenSeries.has(id)) return false;
    seenSeries.add(id);
    return true;
  });
  const seen = new Set();
  const patterns = list(raw.patterns).filter(p => {
    const id = str(p.id);
    if (!ID.test(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  // 「另一个尺寸」不单独出：指向一张真的在库里、自己不是另一个尺寸的图纸才算
  const mains = new Set(patterns.filter(p => !ID.test(str(p.variantOf))).map(p => str(p.id)));
  const main = patterns.filter(p => !mains.has(str(p.variantOf)));
  const groups = series
    .map(s => ({ s, items: main.filter(p => str(p.series) === str(s.id)) }))
    .filter(g => g.items.length >= SERIES_MIN);
  if (!groups.length) return null;

  const inGroups = new Map();
  for (const g of groups) for (const p of g.items) inGroups.set(str(p.id), p);
  const chosen = new Set([...picks.right, ...picks.left]);
  const pick = ids => ids.map(id => inGroups.get(id)).filter(Boolean);
  const rest = groups.filter(g => !picks.skip?.includes(str(g.s.id))).flatMap(g => {
    const ids = picks.lead?.[str(g.s.id)] ?? [str(g.s.cover)];
    const lead = ids.map(id => g.items.find(p => str(p.id) === id)).filter(Boolean);
    return [...lead, ...g.items.filter(p => !lead.includes(p))].filter(p => !chosen.has(str(p.id))).slice(0, picks.perSeries);
  });
  const head = pick(picks.right), tail = pick(picks.left);
  const out = [...head, ...rest, ...tail];
  const used = new Set(out.map(p => str(p.series)));
  return {
    series: groups.filter(g => used.has(str(g.s.id))).map(g => ({ id: str(g.s.id), name: str(g.s.name), count: g.items.length })),
    head: head.map(p => str(p.id)),
    tail: tail.map(p => str(p.id)),
    patterns: out.map(p => ({ id: p.id, name: p.name, series: p.series, colors: p.colors, rows: p.rows })),
  };
}
