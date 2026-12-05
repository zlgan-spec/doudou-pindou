// 首页标题下面的热门图纸展示（2026-12-05 做了四版给 Ruby 挑，选定前只在本地开发时用 ?home=A|B|C|D 看，正式版不出现）。
// 图从图纸库的置顶系列里取（第五人格、世界名画、再见爱人……），点了进对应的系列。
import { useEffect, useState } from 'react';
import { groupSeries, loadLibrary, refUrl, type Library, type LibraryPattern } from './library';
import { libraryThumb } from './Patterns';

export type ShowcaseVariant = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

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
