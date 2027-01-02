// 首页：居中的大标题 + 一句说明 + 按钮，下面一条系列封面轨道（HomeShowcase）；鼠标移动时有坐标十字线跟着（HeroCrosshair），不铺图案。
// 隐藏功能：把图片直接拖进这一屏，松手就去做豆图（粘贴图片在 App 里处理）。
// 回到改版前的样子（左标题 + 右上传卡片）：git 标签 home-before-beadfield；铺满豆子的那版：home-beadfield-try。
import { useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { HeroCrosshair } from './HeroCrosshair';
import { DouWord } from './DouWord';
import { isHeic } from './loadImage';
import { Logo } from './Logo';
import { HomeShowcase, type ShowcaseVariant } from './HomeShowcase';
import { warmLibrary } from './homeRail';

// 标题下面的系列封面轨道（G，2026-12-05 定）。本地开发时还能用 ?home=A…F 看之前那几版对比
const SHOWCASE: ShowcaseVariant = (import.meta.env.DEV && (new URLSearchParams(window.location.search).get('home') as ShowcaseVariant | null)) || 'G';

interface Props {
  onFile: (file: File) => void;
}

const d = (n: number) => ({ '--d': n }) as CSSProperties;
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

export function Home({ onFile }: Props) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0); // 拖过子元素时 enter/leave 会成对多触发几次，数到 0 才算真的离开

  return (
    // 标题 + 封面轨道是一整块，在导航栏底线和页脚之间上下居中（上下留白一样多）
    <div className="home-stage">
    <section
      className={`frame-row hero-field ${dragging ? 'over' : ''} with-showcase`}
      onDragEnter={e => { if (!hasFiles(e)) return; depth.current++; setDragging(true); }}
      onDragOver={e => { if (hasFiles(e)) e.preventDefault(); }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); }}
      onDrop={e => {
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        const file = e.dataTransfer.files[0];
        // 不是图片（比如拖进来一个文本文件）就不跳转，免得换掉做豆图里已有的图纸
        if (file && (file.type.startsWith('image/') || isHeic(file))) onFile(file);
      }}
    >
      <HeroCrosshair />
      <div className="hero-center">
        <h1 className="display hero-title enter" style={d(1)} aria-label="万物皆可 DOU"><span className="line">万物皆可<DouWord /><span className="title-bead" aria-hidden><Logo size={96} animated /></span></span></h1>
        <p className="lede enter" style={d(2)}><span className="phrase">一张图片，变成拼豆图纸</span><span className="phrase">免费 · 图片不上传</span></p>
        {dragging ? (
          <p className="hero-drop-hint">松手，就用这张图开始</p>
        ) : (
          <div className="hero-actions enter" style={d(3)}>
            <a className="btn primary pill caps" href="#/make">开始做图纸</a>
            {/* 首页不读整份图纸库：鼠标、手指、焦点落到这个按钮上才开始读，点下去时已经在路上了 */}
            <a className="btn accent pill caps" href="#/patterns" onPointerEnter={warmLibrary} onTouchStart={warmLibrary} onFocus={warmLibrary}>看看图纸库</a>
            {/* 小工具版：把小工具卡片发给站内好友（客户端 9.53+ 才有，没有就不出现） */}
          </div>
        )}
      </div>
    </section>
    <div className="frame-row"><HomeShowcase variant={SHOWCASE} /></div>
    </div>
  );
}
