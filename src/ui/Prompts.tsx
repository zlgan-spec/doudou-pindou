// 提示词：先让 AI 把图改成好拼的样子，再拿来转图纸。一篇短文 + 按豆板一键复制的提示词。
import { platform } from '@platform';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

const SIZES = [104, 78, 52] as const;
type Size = (typeof SIZES)[number];

// 用户先发图再粘贴，复制过去就能用，不留要手填的空
const prompt = (n: Size) => `请把我发的图片画成 ${n}×${n} 格的像素画，用来做拼豆。

1. 格式要求
* 先建立真实像素矩阵，再逐格填色，而不是先画图再叠加网格。
* 一格一纯色，完整铺满，使用 MARD 221 色卡里的颜色。
* 所有色块及轮廓严格对齐格子，禁止半格、混色、渐变、纹理及抗锯齿。
* 不画格子线，不写色号、数字或图例。
* 无画框、无背景、无白边，输出透明 PNG；透明区域同样以整格为单位。
* 交付前逐格校验，确保格数准确、格内颜色唯一。

2. 风格要求
* Q 版卡通像素风（Chibi Pixel Art），童趣、圆润、可爱，色彩明快且和谐。
* 保留主体的标志性造型与配色，适当夸张可爱特征，简化次要细节。
* 轮廓自然流畅，五官清晰协调，使用连续色块表达层次，避免零碎杂色。
* 使用与主体协调的深色描边，避免粗黑边。
* 主体完整、结构紧凑，充分利用画布，确保缩小后仍然清晰、美观、有辨识度。`;

// 中文只在标点后换行：每个短句包成一块（.ph），宽度不够时整块挪到下一行，不会把「橘猫」「没修过」这种词拆开、也不会只剩一两个字掉下去
const ph = (s: string) => (s.match(/[，、；：？！。～]*[^，、；：？！。～]+[，、；：？！。～]*/g) ?? [s]).map((t, i) => <span className="ph" key={i}>{t}</span>);

const STEPS = [
  { title: '处理原图', body: <>{ph('选好豆板尺寸，复制下面的提示词，连同照片发给豆包、ChatGPT 等能生图的 AI，转成细节简洁、颜色干净的像素画。这一步最影响成品。')}</> },
  { title: '生成图纸', body: <>{ph('把处理好的图导入')}<span className="ph">「<a href="#/make">做豆图</a>」，</span>{ph('生成对应尺寸的图纸。')}</> },
  { title: '微调细节', body: <>{ph('在')}<span className="ph">「<a href="#/make">做豆图</a>」</span>{ph('里修五官、轮廓和杂色。')}</> },
];

export function Prompts() {
  const [size, setSize] = useState<Size>(78);
  const [copied, setCopied] = useState<'' | 'done' | 'selected'>('');
  const timer = useRef(0);
  const box = useRef<HTMLPreElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = prompt(size);

  // 小工具容器不开放剪贴板（官方能力清单把 navigator.clipboard、execCommand('copy') 列为不可用），做不到一点就复制。
  // 退一步：提示词放进只读文本框，长按照常能复制；点一下顺手整段选中。不写操作说明，复制文字大家都会（Ruby 12-06）。
  // iOS 上只读框调 select 不生效，所以选的那一下先去掉只读、选完再加回去；inputMode none 不弹键盘
  const selectField = () => {
    const el = field.current;
    if (!el) return;
    el.readOnly = false;
    el.focus();
    el.setSelectionRange(0, el.value.length);
    el.readOnly = true;
  };
  // 文本框高度跟着内容走，整段一次看完，不在框里再滚
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  // 网站：写不了剪贴板（浏览器不给权限）就把整段选中，让用户自己按复制
  const selectAll = () => {
    const sel = window.getSelection();
    if (box.current && sel) sel.selectAllChildren(box.current);
  };
  const copy = async () => {
    let state: 'done' | 'selected' = 'done';
    try {
      await platform.copyText!(text);
    } catch {
      selectAll();
      state = 'selected';
    }
    setCopied(state);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(''), 2400);
  };

  return (
    <>
      <section className="frame-row">
        <div className="cell tool-hero prompts-hero">
          <div className="prompts-col">
          <h1 className="title enter">{ph('照片转图纸，为什么又糊又乱？')}</h1>
          <p className="lede enter" style={{ '--d': 1 } as CSSProperties}>{ph('拼豆的格数和颜色有限，照片里的光影、渐变和细节很难用豆子还原，转出来就五官模糊、杂色多。')}</p>
          <p className="lede enter" style={{ '--d': 2 } as CSSProperties}>{ph('所以关键是')}<strong>{ph('先把图片变成适合拼豆的样子，再转图纸。')}</strong></p>
          </div>
        </div>
      </section>
      <section className="frame-row">
        <div className="cell tool-body prompts">
          <div className="prompts-col">
          <h2>{ph('好看的拼豆图纸，三步搞定')}</h2>
          {/* 三步用一条竖线串起来，提示词直接放在第 1 步里面：一眼看出提示词是做第 1 步用的（GOV.UK step by step 的做法）。紫色只给第 1 步的圆点 */}
          <ol className="prompt-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className={i === 0 ? 'key' : undefined}>
                <span className="step-no" aria-hidden>{i + 1}</span>
                <div className="step-body">
                  <p><span className="ph"><strong>{s.title}</strong>：</span>{s.body}</p>
                  {i === 0 && (
                    <div className="prompt-inner">
                      <div className="prompt-box">
                        <div className="prompt-bar">
                          <div className="seg" role="radiogroup" aria-label="豆板">
                            {SIZES.map(n => (
                              <button key={n} role="radio" aria-checked={size === n} className={size === n ? 'on' : ''} onClick={() => setSize(n)}>{n} 豆板</button>
                            ))}
                          </div>
                          {platform.copyText && <button className="btn primary pill" onClick={copy}>{copied === 'done' ? '已复制' : copied === 'selected' ? '已选中，按 ⌘C / Ctrl+C 复制' : '复制提示词'}</button>}
                        </div>
                        {platform.copyText
                          ? <pre ref={box} className="prompt-text">{text}</pre>
                          : <textarea ref={field} className="prompt-text" value={text} readOnly inputMode="none" rows={1} aria-label="提示词，点一下全选" onClick={selectField} onFocus={selectField} />}
                      </div>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>

          <aside className="prompt-tip">
            <p><span aria-hidden>💡 </span>{ph('各家 AI 效果不一，可以多试几次；附上喜欢的风格图会更准，可以去')}<span className="ph">「<a href="#/patterns">图纸库</a>」找。</span></p>
          </aside>
          </div>
        </div>
      </section>
    </>
  );
}
