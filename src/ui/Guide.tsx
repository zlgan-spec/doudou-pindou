// 新手引导：第一次进编辑器时，别处变暗、只亮一块，一个分区几行短句：右上角文件操作 → 色号清单 → 工具栏 → 成品预览（眼睛）→ 右下角看图。看过（或跳过）一次就不再自动出现，点顶栏的「?」重看
import { platform } from '@platform';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const KEY = 'doudou-guide-v2'; // v2（2026-12-05）：加了成品预览这一步，看过旧引导的人再看一次
const PAD = 6; // 亮出来的框比目标大一圈
const GAP = 12; // 说明卡离亮框的距离
const CARD_H = 150; // 说明卡还没量出来时先按这个高度放

// 目标用 data-guide 标在元素上（Editor 里），改布局不用改这里；同名的几个元素合成一块亮。
// 文案一行一个意思、自己换行（不靠浏览器折行），每行不超过 18 个字；第一步说明卡放在亮框下面，其余放上面（2026-12-05 定）
const STEPS: Array<{ target: string; lines: string[]; below?: boolean }> = [
  { target: 'file', lines: ['为图纸命名、收藏或更换图片', `点击「${platform.copy.exportLabel}」保存图纸`], below: true },
  { target: 'beads', lines: ['点击色卡，仅显示该颜色，再点恢复', '长按色卡，可替换或删除颜色', '右侧可调整色数和图纸尺寸'] },
  { target: 'tools', lines: ['使用画笔、橡皮、填充等工具', '自由编辑你的拼豆图纸'] },
  { target: 'finished', lines: ['点击眼睛，预览拼好的成品效果', '再次点击，返回图纸'] },
  { target: 'view', lines: ['双指缩放，拖动查看图纸细节', '点击网格，切换图纸视图', '点击「?」，随时重看引导'] },
];

/** 同一步的几个元素合成一个框；不在同一行的（手机上名字在图纸上方、按钮在底部）只取和最后一个同一行的 */
function targetRect(els: HTMLElement[]): DOMRect | null {
  const rects = els.map(e => e.getBoundingClientRect()).filter(r => r.width && r.height);
  if (!rects.length) return null;
  const anchor = rects[rects.length - 1], mid = anchor.top + anchor.height / 2;
  const row = rects.filter(r => Math.abs(r.top + r.height / 2 - mid) < anchor.height);
  const left = Math.min(...row.map(r => r.left)), top = Math.min(...row.map(r => r.top));
  return new DOMRect(left, top, Math.max(...row.map(r => r.right)) - left, Math.max(...row.map(r => r.bottom)) - top);
}

function seen(): boolean {
  try {
    return platform.storage.getItem(KEY) === '1';
  } catch {
    return true; // 存储用不了（无痕模式等）：不打扰
  }
}

function markSeen() {
  try {
    platform.storage.setItem(KEY, '1');
  } catch {
    /* 存不了就只在这次不再出现 */
  }
}

/** replay：每加 1 就从头再放一遍（顶栏「?」） */
export function Guide({ replay = 0 }: { replay?: number }) {
  const [step, setStep] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  // 说明卡的真实高度（放在亮框上面时要用）：画出来以后量一次
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const h = cardRef.current?.offsetHeight;
    if (h && h !== cardHeight) setCardHeight(h);
  });

  useEffect(() => {
    if (replay) setStep(0);
  }, [replay]);

  // 编辑器刚出来时布局还在动（图纸渲染、侧栏展开），等一下再开始
  useEffect(() => {
    if (seen()) return;
    const t = window.setTimeout(() => setStep(0), 600);
    return () => window.clearTimeout(t);
  }, []);

  const finish = useCallback(() => {
    markSeen();
    setStep(null);
  }, []);
  const next = useCallback(() => setStep(s => {
    if (s === null) return s;
    if (s < STEPS.length - 1) return s + 1;
    markSeen();
    return null;
  }), []);

  const els = step === null ? [] : [...document.querySelectorAll<HTMLElement>(`[data-guide="${STEPS[step].target}"]`)];
  const el = els.length ? els[els.length - 1] : null;

  // 跟着目标走：滚到能看见，窗口变化、滚动时重新量
  useLayoutEffect(() => {
    if (step === null) return;
    if (!el) {
      // 这一步的目标不在页面上（比如还没加载出来）：跳到下一步，没有了就结束
      if (step < STEPS.length - 1) setStep(step + 1);
      else finish();
      return;
    }
    // 滚到屏幕中间：贴着顶部会被吸顶的导航栏挡住（手机上工具栏就在图纸上方）
    const r0 = el.getBoundingClientRect();
    const sticky = el.closest('.topbar, .page-actions'); // 顶栏、手机底部按钮条本来就固定在屏幕上，不用滚
    // 只有真的在屏幕外才滚；手机编辑器一屏放下，贴着底边的色块条不用滚（滚了会把整页顶上去）
    const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-inset')) || 0;
    if (!sticky && (r0.top < Math.max(0, inset) || r0.bottom > window.innerHeight)) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const measure = () => setRect(targetRect(els));
    // 目标刚出现时还在播入场动画、滚动也要一会儿：头一秒每帧都量，跟上它停下来的位置
    const until = performance.now() + 1000;
    let raf = 0;
    const follow = () => {
      measure();
      if (performance.now() < until) raf = requestAnimationFrame(follow);
    };
    follow();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
    // els 每次渲染都是新数组，跟着 el（最后一个）变就够了
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, el, finish]);

  // 当前亮的是哪块，挂在根元素上：样式里按它临时露出平时悬停才出现的东西（色号清单的「⋯」）
  useEffect(() => {
    if (step === null) return;
    document.documentElement.dataset.guideStep = STEPS[step].target;
    return () => { delete document.documentElement.dataset.guideStep; };
  }, [step]);

  useEffect(() => {
    if (step === null) return;
    // 和常见的引导一样：→ ↓ 回车 空格 下一步，← ↑ 上一步，Esc 关掉（不用滚轮翻，触控板一碰就翻页）
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return finish();
      // 引导自己的按钮（跳过、下一步）上的回车、空格交给按钮；焦点留在别处（比如刚点过的「?」）时拦下来翻页，不让浏览器再点一次那个按钮
      const onGuideButton = e.target instanceof HTMLButtonElement && !!e.target.closest('.guide');
      if (['ArrowRight', 'ArrowDown'].includes(e.key) || (!onGuideButton && ['Enter', ' '].includes(e.key))) {
        e.preventDefault();
        next();
      } else if (['ArrowLeft', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        setStep(s => (s ? s - 1 : s));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [step, finish, next]);

  if (step === null || !rect) return null;
  const last = step === STEPS.length - 1;
  const hole = { left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 };

  // 说明卡：宽度统一，高度随文案；第一步放在亮框下面，其余放在上面，离亮框 12px；左右夹在屏幕里，和亮框右对齐
  const CARD_W = Math.min(300, window.innerWidth - 32);
  const vw = window.innerWidth, vh = window.innerHeight;
  const cardH = cardHeight ?? CARD_H;
  const below = !!STEPS[step].below;
  let top = below ? hole.top + hole.height + GAP : hole.top - GAP - cardH;
  if (top < 16 || top + cardH > vh - 16) top = below ? hole.top - GAP - cardH : hole.top + hole.height + GAP; // 这一边放不下就放另一边
  top = Math.max(16, Math.min(top, vh - cardH - 16));
  let left = hole.left + hole.width - CARD_W;
  // 电脑上色号清单、工具栏是竖长条：上下放不下，放在亮框右边（右边不够放左边），顶端对齐
  const tall = hole.height > hole.width * 1.5;
  if (tall && hole.left + hole.width + GAP + CARD_W <= vw - 16) { left = hole.left + hole.width + GAP; top = Math.max(16, Math.min(hole.top, vh - cardH - 16)); }
  else if (tall && hole.left - GAP - CARD_W >= 16) { left = hole.left - GAP - CARD_W; top = Math.max(16, Math.min(hole.top, vh - cardH - 16)); }
  left = Math.max(16, Math.min(left, vw - CARD_W - 16));

  // 点哪里都是下一步（像常见的引导那样），只有「跳过」例外
  return createPortal(
    <div className="guide" role="dialog" aria-modal="true" aria-label="新手引导" onClick={next}>
      <div className="guide-hole" style={hole} />
      <div className="guide-card" ref={cardRef} style={{ left, top, width: CARD_W }} key={step}>
        <span className="guide-count">{step + 1} / {STEPS.length}</span>
        <p>{STEPS[step].lines.map(l => <span key={l}>{l}</span>)}</p>
        <div className="guide-actions">
          {!last && <button className="btn link small" onClick={e => { e.stopPropagation(); finish(); }}>跳过</button>}
          <button className="btn primary pill small">{last ? '知道了' : '下一步'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
