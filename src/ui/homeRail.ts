// 首页图纸轨道摆哪些图：平时读构建时挑好的那一小份（scripts/home-rail.mjs），首页不用等整份图纸库；
// 那一小份读不到（本地换了一份图纸库、文件没了）才退回去读整份图纸库现挑。
import { canWarmLibrary, dropHomeRail, loadHomeRail } from '@platform';
import RAIL from './homeRail.json';
import type { RailPicks } from '../../scripts/home-rail.mjs';
import { groupSeries, loadLibrary, parseLibrary, type Library, type LibraryPattern } from './library';

const PICKS: RailPicks = RAIL;

/** 构建时挑好的那一小份的样子（scripts/home-rail.mjs 写的）：patterns 按「开头几张、各系列的几张、结尾几张」排好，写法和图纸库里的一样 */
interface HomeRailData {
  series: Array<{ id: string; name: string; count: number }>;
  head: string[];
  tail: string[];
  patterns: unknown[];
}

export interface RailItem { p: LibraryPattern; series: { id: string; name: string }; count: number }
/** 轨道的三段：开头几张（中间和右边）、其余系列各取的几张、结尾几张（转一圈回来接在最左边） */
export interface RailParts { head: RailItem[]; rest: RailItem[]; tail: RailItem[] }

/** 从整份图纸库里挑（挑的图不在这份图纸库里，比如小工具版没有，就跳过） */
export function railFromLibrary(lib: Library): RailParts {
  const { groups } = groupSeries({ ...lib, patterns: lib.patterns.filter(p => !p.variantOf) });
  const all: RailItem[] = groups.flatMap(g => g.patterns.map(p => ({ p, series: g.series, count: g.patterns.length })));
  const byId = new Map(all.map(x => [x.p.id, x]));
  const chosen = new Set([...PICKS.right, ...PICKS.left]);
  const pick = (ids: string[]) => ids.map(id => byId.get(id)).filter((x): x is RailItem => !!x);
  const rest = groups.filter(g => !PICKS.skip?.includes(g.series.id)).flatMap(g => {
    const ids = PICKS.lead?.[g.series.id] ?? [g.series.cover];
    const lead = ids.map(id => g.patterns.find(p => p.id === id)).filter((p): p is LibraryPattern => !!p);
    const ps = [...lead, ...g.patterns.filter(p => !lead.includes(p))].filter(p => !chosen.has(p.id));
    return ps.slice(0, PICKS.perSeries).map(p => byId.get(p.id)!);
  });
  return { head: pick(PICKS.right), rest, tail: pick(PICKS.left) };
}

/** 读构建时挑好的那一小份。格式不对、一张都读不出来返回 null */
export function railFromData(data: unknown): RailParts | null {
  const d = data as Partial<HomeRailData> | null;
  if (!d || !Array.isArray(d.patterns) || !Array.isArray(d.series) || !Array.isArray(d.head) || !Array.isArray(d.tail)) return null;
  const lib = parseLibrary({ series: d.series, patterns: d.patterns });
  const count = new Map<string, number>();
  for (const s of d.series) if (s && typeof s.id === 'string' && typeof s.count === 'number') count.set(s.id, s.count);
  const items = lib.patterns.flatMap((p): RailItem[] => {
    const series = lib.series.find(s => s.id === p.series);
    return series ? [{ p, series, count: count.get(series.id) ?? 0 }] : [];
  });
  if (!items.length) return null;
  const head = new Set(d.head), tail = new Set(d.tail);
  return { head: items.filter(x => head.has(x.p.id)), rest: items.filter(x => !head.has(x.p.id) && !tail.has(x.p.id)), tail: items.filter(x => tail.has(x.p.id)) };
}

/** 整条轨道：开头、结尾照挑好的摆，中间的随机打乱 */
export function arrangeRail(parts: RailParts, random: () => number = Math.random): RailItem[] {
  const rest = [...parts.rest];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...parts.head, ...rest, ...parts.tail];
}

const WARM_AFTER_MS = 1500;
let warmTimer: ReturnType<typeof setTimeout> | undefined;
let live = 0; // 现在这一次读的编号；离开首页或者又读了一次，之前那次就不算数了

/** 首页轨道要摆的图纸 */
export function loadRail(): Promise<RailItem[]> {
  const me = ++live;
  return loadHomeRail()
    .then(railFromData, () => null)
    .then(parts => {
      if (parts) return parts;
      if (me !== live) throw new Error('离开首页了'); // 是自己取消的，不是没读到：不退回去读整份图纸库
      return loadLibrary().then(railFromLibrary);
    })
    .then(parts => {
      // 首页画好、安静一会儿之后，先把整份图纸库读起来（不和首页抢网速，分小段读、不卡页面），点进图纸库就不用等。
      // 这个渠道说现在不合适（网站版：网速太慢）就不读
      if (me === live && canWarmLibrary()) warmTimer = setTimeout(warmLibrary, WARM_AFTER_MS);
      return arrangeRail(parts);
    });
}

/** 离开首页：还没读完的那一小份不要了（把网速让给接下来要读的东西），排着队的提前读也取消 */
export function dropRail(): void {
  live++;
  clearTimeout(warmTimer);
  dropHomeRail();
}

/** 用户多半要进图纸库了（手指、鼠标落到入口上）：先把整份图纸库读起来。读不到不要紧，进了图纸库会再读 */
export function warmLibrary(): void {
  loadLibrary().catch(() => {});
}
