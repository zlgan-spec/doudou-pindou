// 成品预览（图纸库、我的收藏的大图里用）：整张成品图放进看图区，一条竖线从左往右扫过去揭开。底色跟看图区一样是黑的（--stage-black）。
// 画的时候中间转圈；按看图区的大小和屏幕清晰度画，最大 2000 像素见方。
import { useEffect, useRef, useState } from 'react';
import { finishedScale, renderFinished } from '../core/finished';
import type { Grid } from '../core/grid';

export function FinishedView({ grid }: { grid: Grid }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    const el = box.current;
    if (!el) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const side = Math.min(2000, Math.max(400, Math.min(el.clientWidth, el.clientHeight) * dpr));
    // 先让转圈出来再算（大图要几百毫秒）
    const t = window.setTimeout(() => {
      const bg = getComputedStyle(el).getPropertyValue('--stage-black').trim();
      const img = renderFinished(grid, finishedScale(grid, side), /^#[0-9a-f]{6}$/i.test(bg) ? bg : undefined);
      const c = canvas.current;
      if (!c) return;
      c.width = img.width;
      c.height = img.height;
      c.getContext('2d')!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
      setReady(true);
    }, 30);
    return () => window.clearTimeout(t);
  }, [grid]);
  return (
    <div className="finished-view" ref={box}>
      {!ready && <div className="sheet-loading" role="status" aria-label="正在画成品"><span><i /></span></div>}
      <div className={`finished-fit ${ready ? 'on' : ''}`}>
        <canvas ref={canvas} aria-label="成品预览" />
        <i aria-hidden />
      </div>
    </div>
  );
}
