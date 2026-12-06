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
  { title: '处理原图', body: <>{ph('用 AI 将照片转成喜欢的卡通风、像素风，简化细节、减少杂色，保留关键特征。这一步最影响图纸的最终效果，也是下面提示词要帮大家做好的一步。')}</> },
  { title: '生成图纸', body: <>{ph('将处理好的图片导入 DouDou')}<span className="ph">「<a href="#/make">做豆图</a>」，</span>{ph('生成对应尺寸的拼豆图纸。')}</> },
  { title: '微调细节', body: <>{ph('根据需要，在')}<span className="ph">「<a href="#/make">做豆图</a>」</span>{ph('中调整五官、轮廓和剩余杂色。')}</> },
];

export function Prompts() {
  const [size, setSize] = useState<Size>(78);
  const [copied, setCopied] = useState<'' | 'done' | 'selected'>('');
  const timer = useRef(0);
  const box = useRef<HTMLPreElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = prompt(size);

  // 小工具容器不开放剪贴板（官方能力清单把 navigator.clipboard、execCommand('copy') 列为不可用），做不到一点就复制。
  // 退一步：提示词放进只读文本框，点一下文字就整段选中，手机自己会弹出「复制 / 拷贝」，再点一下就好（不用先按按钮再长按）。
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
          <p className="lede enter" style={{ '--d': 1 } as CSSProperties}>{ph('明明原图很好看，转成拼豆图纸后，五官却糊成一片，还多了很多杂色？')}</p>
          <p className="lede enter" style={{ '--d': 2 } as CSSProperties}>{ph('这是因为拼豆的格数和颜色有限，照片中丰富的光影、渐变和细节，很难直接用一颗颗豆子还原。')}</p>
          <p className="lede enter" style={{ '--d': 3 } as CSSProperties}>{ph('想要图纸好看，关键是')}<strong>{ph('先把图片变成适合拼豆的样子，再转图纸。')}</strong></p>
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
                      <h3>{ph('不会处理图片？试试这些 AI 提示词')}</h3>
                      <p>{ph('我们针对不同豆板尺寸准备了提示词，帮你把普通照片变成更适合拼豆的图片。')}</p>
                      <p>{ph('选择想拼的尺寸，复制对应的提示词，连同照片或参考图一起发给豆包、ChatGPT 等支持图片生成的 AI 即可。')}</p>
                      <div className="prompt-box">
                        <div className="prompt-bar">
                          <div className="seg" role="radiogroup" aria-label="豆板">
                            {SIZES.map(n => (
                              <button key={n} role="radio" aria-checked={size === n} className={size === n ? 'on' : ''} onClick={() => setSize(n)}>{n} 豆板</button>
                            ))}
                          </div>
                          {platform.copyText
                            ? <button className="btn primary pill" onClick={copy}>{copied === 'done' ? '已复制' : copied === 'selected' ? '已选中，按 ⌘C / Ctrl+C 复制' : '复制提示词'}</button>
                            : <span className="prompt-hint">点一下提示词就全选，再点「复制」</span>}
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
            <p><span aria-hidden>💡 </span><strong>最后的建议</strong>{ph('：有喜欢的风格，可以把风格图片和提示词一起发给 AI，让它照着配色、造型和画风来做。还没有参考图的话，欢迎去')}<span className="ph">「<a href="#/patterns">图纸库</a>」找找～</span></p>
          </aside>
          </div>
        </div>
      </section>
    </>
  );
}
