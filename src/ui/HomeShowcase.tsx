// 首页标题下面的图纸展示。正式版用 G（系列封面轨道）；A–F 是 2026-12-05 做的对比稿，只在本地开发时用 ?home= 看。
// 图从图纸库的系列里取，点了进对应的系列。
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { groupSeries, loadLibrary, refUrl, type Library, type LibraryPattern } from './library';
import { libraryThumb } from './Patterns';

export type ShowcaseVariant = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';

interface Pick { series: { id: string; name: string }; cover: LibraryPattern; items: LibraryPattern[] }

/** 置顶系列：封面 + 前几张（只要主图，不要别的尺寸） */
function pinned(lib: Library): Pick[] {
  const { groups } = groupSeries({ ...lib, patterns: lib.patterns.filter(p => !p.variantOf) });
  return groups.filter(g => g.series.pinned).map(g => ({
    series: g.series,
    cover: g.patterns.find(p => p.id === g.series.cover) ?? g.patterns[0],
    items: g.patterns,
  }));
}

const go = (id: string) => `#/patterns/s/${id}`;

export function HomeShowcase({ variant }: { variant: ShowcaseVariant }) {
  if (variant === 'G') return <AlbumRail />;
  return <ShowcaseOld variant={variant} />;
}

/**
 * 首页轨道里一开始摆的几张（2026-12-05 定；12-06 加圣诞老人、百变小樱粉翼天使，紧挨蒙娜丽莎右边，往后一转就看到）：蒙娜丽莎在中间，左边两张、右边五张。
 * 先列中间和右边（往后自动转的方向），左边两张放在整条的最后，转一圈回来正好接上
 */
const RAIL_RIGHT = ['wp-01-mona-lisa', 'christmas-santa-claus', 'ccs-pink-wing-angel', 'inuyasha-inuyasha', 'conan-haibara', 'hhyq-fei'];
const RAIL_LEFT = ['idv-geisha', 'wp-10-liberty-leading-the-people']; // 从左往右：红蝶、自由引导人民
const RAIL_PER_SERIES = 3; // 其余的每个系列取几张（封面先），打乱了排在中间

interface RailItem { p: LibraryPattern; series: { id: string; name: string }; count: number }

/** 轨道的整条：挑好的几张开头和结尾，其余系列各取几张、随机打乱放中间。挑的图不在这份图纸库里（比如小工具版没有）就跳过 */
function railItems(lib: Library): RailItem[] {
  const { groups } = groupSeries({ ...lib, patterns: lib.patterns.filter(p => !p.variantOf) });
  const all: RailItem[] = groups.flatMap(g => g.patterns.map(p => ({ p, series: g.series, count: g.patterns.length })));
  const byId = new Map(all.map(x => [x.p.id, x]));
  const chosen = new Set([...RAIL_RIGHT, ...RAIL_LEFT]);
  const pick = (ids: string[]) => ids.map(id => byId.get(id)).filter((x): x is RailItem => !!x);
  const rest = groups.flatMap(g => {
    const cover = g.patterns.find(p => p.id === g.series.cover);
    const ps = [...(cover ? [cover] : []), ...g.patterns.filter(p => p !== cover)].filter(p => !chosen.has(p.id));
    return ps.slice(0, RAIL_PER_SERIES).map(p => byId.get(p.id)!);
  });
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...pick(RAIL_RIGHT), ...rest, ...pick(RAIL_LEFT)];
}

/**
 * G：图纸轨道（2026-12-05 定）：一张张图纸，中间一张最大，两边的斜着往后排、越远越小越淡；
 * 自己每 2.6 秒往下转一张，手指左右滑、点两边那张都能换，点中间那张进它所在的系列。下面写图纸名、系列和张数。
 * 系统开了「减少动态效果」就不自动转，只能手动换
 */
function AlbumRail() {
  const [picks, setPicks] = useState<RailItem[] | null>(null);
  const [at, setAt] = useState(0);
  const hold = useRef(0); // 用户动过之后多久内不自动转
  const drag = useRef<number | null>(null); // 手指按下时的横坐标
  const swiped = useRef(false); // 刚滑过：这一下松手不算点（不然在中间那张上滑一下就进系列了）
  useEffect(() => { loadLibrary().then(l => setPicks(railItems(l)), () => setPicks([])); }, []);
  useEffect(() => {
    if (!picks?.length || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setInterval(() => { if (Date.now() > hold.current) setAt(i => (i + 1) % picks.length); }, 2600);
    return () => window.clearInterval(t);
  }, [picks]);
  if (!picks || !picks.length) return null;
  const n = picks.length;
  const go = (i: number) => { hold.current = Date.now() + 6000; setAt(((i % n) + n) % n); };
  const down = (e: ReactPointerEvent) => { drag.current = e.clientX; swiped.current = false; };
  const up = (e: ReactPointerEvent) => {
    const x0 = drag.current; drag.current = null;
    if (x0 === null) return;
    const dx = e.clientX - x0;
    if (Math.abs(dx) > 30) { swiped.current = true; go(at + (dx < 0 ? 1 : -1)); }
  };
  const noClickAfterSwipe = (e: ReactMouseEvent) => { if (swiped.current) { e.preventDefault(); e.stopPropagation(); swiped.current = false; } };
  const cur = picks[at];
  // 「世界名画 · 蒙娜丽莎」下面已写系列名，只留「蒙娜丽莎」；剩下的只是编号（「王者荣耀 · 1 号」）就只写系列名，下面只写张数
  const short = (k: RailItem) => k.p.name.startsWith(`${k.series.name} · `) ? k.p.name.slice(k.series.name.length + 3) : k.p.name;
  const numbered = (k: RailItem) => /^\d+\s*号?$/.test(short(k));
  return (
    <section className="showcase sc-rail" aria-label="图纸" aria-roledescription="轮播">
      <div className="rail-stage" onPointerDown={down} onPointerUp={up} onPointerCancel={() => { drag.current = null; }} onClickCapture={noClickAfterSwipe}>
        {picks.map((k, i) => {
          let d = i - at;
          if (d > n / 2) d -= n;
          if (d < -n / 2) d += n;
          const far = Math.abs(d);
          if (far > 3) return null;
          const style = { '--d': d, '--far': far, zIndex: 10 - far } as CSSProperties;
          return d === 0 ? (
            <a key={k.p.id} className="rail-card on" style={style} href={`#/patterns/s/${k.series.id}`} draggable={false} aria-label={`打开 ${k.series.name}`}>
              <img src={libraryThumb(k.p.id, k.p.grid)} alt="" draggable={false} />
            </a>
          ) : (
            <button key={k.p.id} className="rail-card" style={style} onClick={() => go(i)} aria-label={k.p.name} tabIndex={far === 1 ? 0 : -1}>
              <img src={libraryThumb(k.p.id, k.p.grid)} alt="" draggable={false} />
            </button>
          );
        })}
      </div>
      <a className="rail-cap" href={`#/patterns/s/${cur.series.id}`} key={cur.p.id}>
        <b>{numbered(cur) ? cur.series.name : short(cur)}</b>
        <small>{numbered(cur) ? '' : `${cur.series.name} · `}{cur.count} 张图纸</small>
      </a>
    </section>
  );
}

function ShowcaseOld({ variant }: { variant: ShowcaseVariant }) {
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [at, setAt] = useState(0);
  useEffect(() => { loadLibrary().then(l => setPicks(pinned(l)), () => setPicks([])); }, []);
  // D：精选大图每 3 秒换一张
  useEffect(() => {
    if (variant !== 'D' || !picks?.length) return;
    const t = window.setInterval(() => setAt(i => (i + 1) % picks.length), 3000);
    return () => window.clearInterval(t);
  }, [variant, picks]);
  if (!picks || !picks.length) return null;

  // E / F：拿一张带原图的图纸，演示「原图 → 拼豆图纸」，下面三条卖点（产品首页常见做法：动效讲清产品做什么）
  if (variant === 'E' || variant === 'F') {
    const demo = picks.flatMap(k => [k.cover, ...k.items]).find(p => p.ref) ?? null;
    if (!demo || !demo.ref) return null;
    return (
      <section className="showcase sc-e" aria-label="原图变拼豆图纸">
        {variant === 'E' ? <WipeDemo src={refUrl(demo.ref)} pattern={libraryThumb(demo.id, demo.grid)} /> : <SliderDemo src={refUrl(demo.ref)} pattern={libraryThumb(demo.id, demo.grid)} />}
        <ul className="sc-points">
          <li><b>免费</b><span>不用注册，直接用</span></li>
          <li><b>不上传</b><span>图片只在你手机里处理</span></li>
          <li><b>照着拼</b><span>标好 MARD 色号和颗数</span></li>
        </ul>
      </section>
    );
  }

  const thumb = (p: LibraryPattern) => <img src={libraryThumb(p.id, p.grid)} alt="" />;

  if (variant === 'A') {
    // 三张系列封面一排，下面写系列名
    return (
      <section className="showcase sc-a" aria-label="热门图纸">
        <h2 className="sc-title">热门图纸</h2>
        <div className="sc-a-row">
          {picks.slice(0, 3).map(k => (
            <a key={k.series.id} className="sc-a-card" href={go(k.series.id)}>
              <span className="sc-a-img">{thumb(k.cover)}</span>
              <b>{k.series.name}</b>
            </a>
          ))}
        </div>
      </section>
    );
  }
  if (variant === 'B') {
    // 一条慢慢往左滚的图纸带（两份首尾相接，滚完无缝接上）
    const strip = picks.flatMap(k => k.items.slice(0, 5).map(p => ({ p, s: k.series.id })));
    return (
      <section className="showcase sc-b" aria-label="热门图纸">
        <div className="sc-b-track">
          {[...strip, ...strip].map(({ p, s }, i) => <a key={`${p.id}-${i}`} className="sc-b-item" href={go(s)} tabIndex={i < strip.length ? 0 : -1}>{thumb(p)}</a>)}
        </div>
        <a className="btn link sc-more" href="#/patterns">看看全部图纸 →</a>
      </section>
    );
  }
  if (variant === 'C') {
    // 拼贴墙：每个置顶系列两张，排成三列两行
    const tiles = picks.flatMap(k => k.items.slice(0, 2).map(p => ({ p, s: k.series.id, n: k.series.name })));
    return (
      <section className="showcase sc-c" aria-label="热门图纸">
        <div className="sc-c-grid">
          {tiles.slice(0, 6).map(({ p, s, n }) => <a key={p.id} className="sc-c-tile" href={go(s)} title={n}>{thumb(p)}</a>)}
        </div>
      </section>
    );
  }
  // D：一张精选大图 + 系列名，几秒换一张，下面圆点
  const k = picks[at % picks.length];
  return (
    <section className="showcase sc-d" aria-label="热门图纸">
      <a className="sc-d-main" href={go(k.series.id)}>
        <span className="sc-d-img" key={k.series.id}>{thumb(k.cover)}</span>
        <span className="sc-d-cap"><b>{k.series.name}</b><small>{k.items.length} 张 →</small></span>
      </a>
      <div className="sc-d-dots" role="tablist" aria-label="切换系列">
        {picks.map((x, i) => <button key={x.series.id} role="tab" aria-selected={i === at % picks.length} className={i === at % picks.length ? 'on' : ''} onClick={() => setAt(i)} aria-label={x.series.name} />)}
      </div>
    </section>
  );
}

/** E：原图上面盖着图纸，一条扫描线从左往右扫过去，扫过的地方变成豆子，循环 */
function WipeDemo({ src, pattern }: { src: string; pattern: string }) {
  return (
    <div className="sc-demo sc-wipe" aria-hidden>
      <img src={src} alt="" className="sc-demo-src" />
      <img src={pattern} alt="" className="sc-demo-out" />
      <span className="sc-demo-line" />
      <span className="sc-demo-tag sc-tag-l">原图</span><span className="sc-demo-tag sc-tag-r">拼豆图纸</span>
    </div>
  );
}

/** F：前后对比，拖中间那条线（手指、鼠标都行），左边原图、右边图纸 */
function SliderDemo({ src, pattern }: { src: string; pattern: string }) {
  const [at, setAt] = useState(50);
  return (
    <div className="sc-demo sc-slide" style={{ ['--at' as string]: `${at}%` }}>
      <img src={pattern} alt="" className="sc-demo-src" />
      <img src={src} alt="" className="sc-demo-out" />
      <span className="sc-demo-line"><i /></span>
      <span className="sc-demo-tag sc-tag-l">原图</span><span className="sc-demo-tag sc-tag-r">拼豆图纸</span>
      <input type="range" min={0} max={100} value={at} onChange={e => setAt(Number(e.target.value))} aria-label="拖动对比原图和图纸" />
    </div>
  );
}
