// 组件页（只在本地开发时有，网址 #/kit，不进正式版）：档位和现有组件都摆在这里，新增组件先在这里登记一份。
// 数值不在这里写第二遍：档位从 styles.css 的变量里现读，组件直接用正式的 class。
// 规则：字号、圆角、阴影只从档位取，间距用 2 / 4 的倍数（tests/style-scale.test.ts 会查）。
import type { CSSProperties, ReactNode } from 'react';

const TEXT = ['--text-xs', '--text-s', '--text-m', '--text-l', '--text-xl', '--title-s', '--title-m', '--title-l'];
const RADIUS = ['--radius-2xs', '--radius-xs', '--radius-s', '--radius', '--radius-pill'];
const SHADOW = ['--shadow-0', '--shadow-1', '--shadow-2', '--shadow-3', '--shadow-up', '--ring-focus', '--ring-selected', '--ring-line', '--edge-inset'];
const CONTROL = ['--control-s', '--control-m', '--control-l'];
const COLOR = ['--bg', '--surface', '--card', '--fill', '--line', '--faint', '--muted', '--ink', '--danger'];

const valueOf = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 };
const box: CSSProperties = { width: 96, height: 56, border: '1px solid var(--line)', background: 'var(--surface)' };
const still: CSSProperties = { position: 'static', transform: 'none', opacity: 1, margin: 0 };

// 一小块像素图，给卡片和文件夹当示例图
const THUMB = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" shape-rendering="crispEdges"><rect width="4" height="4" fill="#fbe7c6"/><rect x="1" y="1" width="2" height="2" fill="#f7a072"/><rect x="1" y="1" width="1" height="1" fill="#0a0a0a"/><rect x="2" y="2" width="1" height="1" fill="#0a0a0a"/></svg>')}`;

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="res-section" style={{ maxWidth: 'none', marginBottom: 40 }}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Token({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {children}
      <small style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>{name}<br />{valueOf(name)}</small>
    </div>
  );
}

export default function Kit() {
  return (
    <section className="frame-row">
      <div className="cell tool-body">
        <h1 className="title" style={{ marginBottom: 32 }}>组件页</h1>

        <Block title="字号">
          {TEXT.map(n => <p key={n} style={{ margin: 0, fontSize: `var(${n})` }}>拼豆图纸 DouDou 52×52　<span style={{ color: 'var(--muted)' }}>{n} · {valueOf(n)}</span></p>)}
        </Block>

        <Block title="圆角">
          <div style={row}>{RADIUS.map(n => <Token key={n} name={n}><div style={{ ...box, borderRadius: `var(${n})` }} /></Token>)}</div>
        </Block>

        <Block title="阴影和描边环">
          <div style={{ ...row, gap: 32 }}>{SHADOW.map(n => <Token key={n} name={n}><div style={{ ...box, border: 0, borderRadius: 'var(--radius-s)', boxShadow: `var(${n})` }} /></Token>)}</div>
        </Block>

        <Block title="控件高度">
          <div style={row}>{CONTROL.map(n => <Token key={n} name={n}><div style={{ width: 96, height: `var(${n})`, borderRadius: 'var(--radius-pill)', background: 'var(--fill)' }} /></Token>)}</div>
        </Block>

        <Block title="颜色">
          <div style={row}>{COLOR.map(n => <Token key={n} name={n}><div style={{ ...box, width: 72, height: 44, borderRadius: 'var(--radius-s)', background: `var(${n})` }} /></Token>)}</div>
        </Block>

        <Block title="按钮">
          <div style={row}>
            <button className="btn">默认</button>
            <button className="btn primary">主按钮</button>
            <button className="btn soft">浅底</button>
            <button className="btn link">文字按钮</button>
            <button className="btn pill">胶囊</button>
            <button className="btn primary pill">胶囊主按钮</button>
            <button className="btn accent pill">胶囊紫按钮</button>
            <button className="btn small">小号</button>
            <button className="btn pill" aria-pressed>已按下</button>
            <button className="btn" disabled>不可点</button>
          </div>
        </Block>

        <Block title="分段选择">
          <div style={row}>
            <div className="seg" role="radiogroup"><button className="on">自适应</button><button>52×52</button><button>78×78</button></div>
            <div className="seg mini" role="radiogroup"><button className="on">贴纸</button><button>写实</button></div>
            <div className="seg mini glide" role="radiogroup" style={{ '--n': 3, '--at': 2 } as CSSProperties}><button>52×52</button><button>78×78</button><button className="on">104×104</button></div>
          </div>
        </Block>

        <Block title="筛选标签">
          <div className="chips"><button className="on">全部<small>276</small></button><button>动漫<small>82</small></button><button>动物<small>103</small></button></div>
          <div className="chips sub"><button className="on">猫咪<small>40</small></button><button>杯垫<small>12</small></button></div>
        </Block>

        <Block title="搜索框和下拉">
          <div className="search-row" style={{ maxWidth: 560 }}>
            <label className="search">
              <svg viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
              <input placeholder="搜名字或系列" aria-label="搜索示例" />
            </label>
            <select className="size-pick" aria-label="下拉示例"><option>全部尺寸</option><option>52×52</option></select>
            <select className="size-pick mini" aria-label="小号下拉示例"><option>像素字体</option><option>圆体</option></select>
          </div>
        </Block>

        <Block title="开关">
          <div style={{ ...row, maxWidth: 480 }}>
            <button className="switch-row" role="switch" aria-checked style={{ flex: 1 }}><span><b>描边</b></span><i aria-hidden /></button>
            <button className="switch-row" role="switch" aria-checked={false} style={{ flex: 1 }}><span><b>镜像</b></span><i aria-hidden /></button>
          </div>
        </Block>

        <Block title="卡片">
          <ul className="color-grid" style={{ maxWidth: 560 }}>
            <li><button><span className="color-chip" style={{ background: '#f7a072' }} /><span className="color-meta"><b>A7</b><small>#F7A072</small></span></button></li>
            <li><button><span className="color-chip" style={{ background: '#0a0a0a' }} /><span className="color-meta"><b>H7</b><small>#0A0A0A</small></span></button></li>
          </ul>
          <ul className="color-grid pattern-grid" style={{ maxWidth: 420 }}>
            <li><button aria-label="图纸卡片示例"><span className="color-chip pattern-thumb"><img src={THUMB} alt="" /></span></button></li>
            <li><button aria-label="打开文件夹时的图纸卡片示例"><span className="color-chip pattern-thumb"><img src={THUMB} alt="" /><b className="pattern-tag">守夜人</b></span></button></li>
          </ul>
        </Block>

        <Block title="小卡片网格（.pattern-grid.mini：星露谷的单素材，一行多放几个）">
          <ul className="color-grid pattern-grid mini" style={{ maxWidth: 560 }}>
            {['祝尼魔', '白色母鸡', '村民武器的名字很长'].map(name => (
              <li key={name}><button aria-label={`小卡片示例 ${name}`}><span className="color-chip pattern-thumb clear"><img src={THUMB} alt="" /><b className="pattern-tag">{name}</b></span></button></li>
            ))}
            <li className="pick on"><button aria-label="勾选中的小卡片示例"><span className="color-chip pattern-thumb clear"><img src={THUMB} alt="" /><b className="pattern-tag">选中</b></span></button></li>
          </ul>
        </Block>

        <Block title="自带分类的系列标题行（.folder-head.wide：放不下时分类自己横滑，返回和系列名不动）">
          <div className="color-tools" style={{ position: 'static', margin: 0, padding: 0, maxWidth: 560 }}>
            <div className="folder-head wide">
              <button className="btn link folder-up">← <span>全部系列</span></button>
              <b>星露谷物语</b><small>441</small>
              <div className="chips sub folder-subs" role="tablist">
                <span className="paren" aria-hidden>(</span>
                <button role="tab" aria-selected className="on">精选<small>21</small></button>
                <span className="sep" aria-hidden>/</span>
                <button role="tab" aria-selected={false}>村民<small>57</small></button>
                <span className="sep" aria-hidden>/</span>
                <button role="tab" aria-selected={false}>整板<small>88</small></button>
                <span className="paren" aria-hidden>)</span>
              </div>
            </div>
          </div>
        </Block>

        <Block title="大图里的出处和素材名（.viewer-jump、.viewer-parts）">
          <div style={{ maxWidth: 300, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <dl className="viewer-facts">
              <div><dt>豆子</dt><dd>165 颗</dd></div>
              <div><dt>出处</dt><dd className="has-jump">星露谷物语 · <button className="viewer-jump">鱼 1 ›</button></dd></div>
            </dl>
            <div className="viewer-parts">
              <button>传说之鱼</button><button>传说之鱼二代</button><button>冰川鱼</button><button disabled>蓝爵植株</button>
            </div>
          </div>
        </Block>

        <Block title="搜不到（.search-empty：一句话 + 热门词 + 做一张）">
          <div className="search-empty">
            <p className="color-hint">没找到「pikachu」</p>
            <div className="hot-words"><button>祝尼魔</button><button>猫</button><button>圣诞</button><button>小樱</button></div>
            <a className="btn pill" href="#/kit">做一张</a>
          </div>
        </Block>

        <Block title="备豆清单（.ask.bead-total）和选择条（.select-bar）">
          <div style={{ ...row, alignItems: 'flex-start' }}>
            <div className="ask bead-total" style={still}>
              <h2>备豆清单</h2>
              <p className="bead-total-sum">3 张 · 18 色 · 2,345 颗</p>
              <ul className="bead-total-list">
                <li className="bead-row"><span className="bead-swatch" style={{ background: '#0a0a0a' }} /><b>H7</b><span className="num">752</span></li>
                <li className="bead-row"><span className="bead-swatch" style={{ background: '#ffffff' }} /><b>H2</b><span className="num">610</span></li>
                <li className="bead-row"><span className="bead-swatch" style={{ background: '#f7a072' }} /><b>F15</b><span className="num">114</span></li>
              </ul>
              <div className="ask-actions">
                <button className="btn link">关闭</button>
                <button className="btn pill">复制</button>
                <button className="btn primary pill">存相册</button>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="select-bar" style={still}><span>已选 3 张</span><button className="btn pill" aria-pressed>全选</button><button className="btn pill">取消收藏</button><button className="btn primary pill">算豆子</button></div>
              <div className="select-bar" style={still}><span className="wide">已选 4 · 52 板 · 23 色</span><button className="btn pill">算豆子</button><button className="btn primary pill">拼一板</button></div>
            </div>
          </div>
        </Block>

        <Block title="拼完标记（开拼：.bead-list.beading 里的 li.cur 空心 ✓、li.done 实心 ✓ 变淡）和开关行（.bead-go）">
          <aside className="bead-list beading" style={{ position: 'static', height: 'auto', width: 190 }}>
            <ul>
              {([['H2', '#ffffff', 2105, 'done'], ['H7', '#0a0a0a', 752, 'done'], ['F15', '#f7a072', 114, 'on cur'], ['A17', '#f4d35e', 107, '']] as const).map(([code, hex, n, mark]) => (
                <li key={code} className={mark}>
                  <button className="bead-row" aria-label={`拼完标记示例 ${code}`}>
                    <span className="bead-swatch" style={{ background: hex }}>{mark && <svg className="bead-tick" viewBox="0 0 16 16" aria-hidden><path d="M4.2 8.4l2.6 2.6 5-5.6" /><path d="M4.2 8.4l2.6 2.6 5-5.6" /></svg>}</span>
                    <b>{code}</b>
                    <span className="num">{n}</span>
                  </button>
                </li>
              ))}
              <li className="bead-reset"><button className="btn link small">重来</button></li>
            </ul>
            <div className="bead-go">
              <button className="switch-row" role="switch" aria-checked>
                <span><b>开拼</b></span>
                <small>2/4</small>
                <i aria-hidden />
              </button>
            </div>
          </aside>
        </Block>

        <Block title="文件夹">
          <ul className="folder-grid" style={{ maxWidth: 440 }}>
            <li>
              <button className="folder" aria-label="文件夹示例">
                <span className="folder-back" aria-hidden />
                <span className="folder-papers" aria-hidden><img src={THUMB} alt="" /><img src={THUMB} alt="" /><img src={THUMB} alt="" /></span>
                <span className="folder-front"><b>后会友期</b><small>3</small></span>
              </button>
            </li>
            <li>
              <button className="folder" aria-label="文件夹示例">
                <span className="folder-back" aria-hidden />
                <span className="folder-papers" aria-hidden><img src={THUMB} alt="" /></span>
                <span className="folder-front"><b>散装</b><small>1</small></span>
              </button>
            </li>
          </ul>
        </Block>

        <Block title="提示条">
          <div style={row}>
            <div className="toast notice show" style={still}>已存到相册</div>
            <div className="toast notice has-action show" style={still}><span>已取消收藏</span><button>撤销</button></div>
          </div>
        </Block>

        <Block title="加载中（全站同一个转圈，外面加 .busy）">
          <div style={{ ...row, alignItems: 'flex-start' }}>
            <p className="status busy">正在读取图纸库…</p>
            <button className="btn primary pill busy" disabled>正在下载…</button>
            <div className="toast notice busy show" style={still}>正在生成图纸…</div>
            <div className="toast notice has-action busy show" style={still}><span>正在加载抠图模型…</span><button>先不抠图</button></div>
          </div>
          <div className="empty busy" style={{ minHeight: 120, marginTop: 16 }}><p>正在生成图纸…</p></div>
        </Block>

        <Block title="对话框">
          <div className="ask" style={still}>
            <h2>换一张图？</h2>
            <p>现在这张还没收藏，换了就找不回来。</p>
            <div className="ask-actions">
              <button className="btn link">取消</button>
              <button className="btn pill">直接换</button>
              <button className="btn primary pill">收藏后再换</button>
            </div>
          </div>
        </Block>

        <Block title="空状态">
          <div className="empty tall"><p>还没有收藏。在 <a href="#/make">做豆图</a> 里点「收藏」，图纸会出现在这里。</p></div>
        </Block>
      </div>
    </section>
  );
}
