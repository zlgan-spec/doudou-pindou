// 构建后给 CSS 补老安卓（Chrome 61）的回退写法。官方 Skill 的做法：同一属性「旧值在前、新值在后」，
// 新浏览器用后面的新写法，Chrome 61 看不懂新写法就丢掉那一条、留下前面的旧值。只加回退，不改原来的规则。
//
// 1. min() / max() / clamp() / dvh / color-mix()：在前面插一条 Chrome 61 能懂的近似值
//    - 手机优先：min(固定值, 相对值) 取相对值（窄屏上通常是它生效）；max(下限, …) 取下限；clamp(a, b, c) 取 b
//    - dvh 换成 vh；color-mix 换成接近的半透明色
// 2. gap：Grid 补 grid-gap（Chrome 61 认识），Flex 的 gap 由页面加的 .no-flex-gap 类用 margin 补
//    （见 src/platform/xhs/compat.ts 的检测）。margin 加在哪一边要看横排还是竖排，Grid 不能加：
//    一条规则常常只写 gap，display / flex-direction 写在更笼统的那条里（.page-make .result-main 和 .result-main），
//    所以按层叠顺序把能套到同一个元素上的规则合起来看，见 layoutOf

const MODERN = /(?<![-\w])(min|max|clamp)\(|dvh|color-mix\(/;

/** 拆出一层函数的参数（顶层逗号分开） */
function args(inner) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of inner) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** 找到第一个 name( 的完整范围 */
function findCall(value, names) {
  const re = new RegExp(`(?<![-\\w])(${names.join('|')})\\(`);
  const m = re.exec(value);
  if (!m) return null;
  let depth = 0;
  for (let i = m.index + m[1].length; i < value.length; i++) {
    if (value[i] === '(') depth++;
    if (value[i] === ')') { depth--; if (depth === 0) return { start: m.index, end: i + 1, name: m[1], inner: value.slice(m.index + m[1].length + 1, i) }; }
  }
  return null;
}

const wrap = v => (/\s[-+*/]\s/.test(v) && !/^calc\(/.test(v) ? `calc(${v})` : v);
const relative = v => /%|vw|vh|vmin|vmax|em\b|rem\b/.test(v);

function pick(name, list) {
  if (name === 'clamp') return wrap(list[1]);
  if (name === 'max') return wrap(list[0]);
  // min：取带相对单位的那个（窄屏上一般是它）
  const rel = list.find(relative);
  return wrap(rel ?? list[0]);
}

function colorMixFallback(inner) {
  const [, a, b] = args(inner);
  const pct = Number((/(\d+)%/.exec(a) || [])[1] || 50) / 100;
  if (/transparent/.test(b)) return `rgba(128,128,128,${Math.min(0.5, pct).toFixed(2)})`;
  return (/var\(--[\w-]+\)/.exec(b) || ['rgba(128,128,128,.3)'])[0];
}

function fallbackValue(value) {
  let v = value;
  for (let guard = 0; guard < 20; guard++) {
    const call = findCall(v, ['min', 'max', 'clamp', 'color-mix']);
    if (!call) break;
    const rep = call.name === 'color-mix' ? colorMixFallback(call.inner) : pick(call.name, args(call.inner));
    v = v.slice(0, call.start) + rep + v.slice(call.end);
  }
  v = v.replace(/(\d)dvh/g, '$1vh');
  return MODERN.test(v) ? null : v;
}

/** 声明列表 "a:b;c:d" → 插好回退的新声明列表；自定义属性的回退另外收在 vars 里 */
function patchDecls(decls, vars) {
  const parts = decls.split(/;(?![^(]*\))/);
  const out = [];
  for (const d of parts) {
    const i = d.indexOf(':');
    if (i < 0) { out.push(d); continue; }
    const prop = d.slice(0, i), val = d.slice(i + 1);
    if (/^--/.test(prop.trim())) {
      // 自定义属性：Chrome 61 会照存变量值，用的地方才算错，没法「旧值在前」；回退值放进 @supports not 里单独给
      const fb = MODERN.test(val) ? fallbackValue(val) : null;
      if (fb) vars.push(`${prop}:${fb}`);
      out.push(d);
      continue;
    }
    const fb = MODERN.test(val) ? fallbackValue(val) : null;
    if (fb) out.push(`${prop}:${fb}`);
    // Grid 的 gap 在 Chrome 61 只认 grid-* 前缀写法
    const alias = { gap: 'grid-gap', 'row-gap': 'grid-row-gap', 'column-gap': 'grid-column-gap' }[prop.trim()];
    if (alias) out.push(`${alias}:${fb ?? val}`);
    out.push(d);
  }
  return out.join(';');
}

/** 声明列表里某个属性最后写的值；没写返回 undefined */
function valueOf(decls, prop) {
  const all = [...decls.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))];
  return all.length ? all[all.length - 1][1].replace(/!important/, '').trim() : undefined;
}

/** 弹性盒的方向；没写返回 undefined。压缩后的 CSS 会把方向和换行并成 flex-flow，只写 wrap 就是横排 */
function directionOf(decls) {
  const flow = valueOf(decls, 'flex-flow');
  return valueOf(decls, 'flex-direction') ?? (flow && (/(row|column)(-reverse)?/.exec(flow) || ['row'])[0]);
}

/** 按顶层逗号拆开选择器列表（:not(a, b) 里的逗号不算） */
const splitSelectors = sel => args(sel).filter(Boolean);

/** 选择器拆成一节一节，每节是一组简单选择器：'.app.page-make .result > li' → [[.app, .page-make], [.result], [li]] */
function compounds(sel) {
  const list = [];
  let depth = 0, cur = '';
  for (const ch of sel.trim().replace(/\s*>\s*/g, ' >')) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ' ' && depth === 0) { list.push(cur); cur = ''; } else cur += ch;
  }
  list.push(cur);
  return list.filter(Boolean).map(c => ({
    child: c[0] === '>',
    parts: c.replace(/^>/, '').match(/::?[\w-]+(\((?:[^()]|\([^()]*\))*\))?|[.#][\w-]+|\[[^\]]*\]|\*|[\w-]+/g) || [],
  }));
}

/** 选择器权重，按 [#id, .class, 标签] 压成一个数 */
function weight(cs) {
  let n = 0;
  for (const { parts } of cs) {
    for (const p of parts) {
      if (p[0] === '#') n += 1e4;
      else if (p.startsWith(':not(')) n += weight(compounds(p.slice(5, -1)));
      else if (/^(\.|\[|:[^:])/.test(p)) n += 100;
      else if (p !== '*') n += 1;
    }
  }
  return n;
}

/** 凡是 b 能选中的元素，a 是不是也一定选中（a 比 b 笼统，或者一样）。拿不准时当作不是 */
function covers(a, b) {
  const has = (x, y) => x.parts.every(p => y.parts.includes(p));
  let j = b.length - 1;
  if (!has(a[a.length - 1], b[j])) return false;
  for (let i = a.length - 2; i >= 0; i--) {
    const child = a[i + 1].child; // 直接子级：必须正好是上一节，而且 b 那里也写了 >
    if (child && !b[j].child) return false;
    j--;
    while (!child && j >= 0 && !has(a[i], b[j])) j--;
    if (j < 0 || !has(a[i], b[j])) return false;
  }
  return true;
}

/** b 所在的 @media 生效时，a 所在的是不是也一定生效：没有 @media、同一条、或 a 的 max-width 更宽 */
function mediaCovers(a, b) {
  const max = q => Number((/^@media\s*\(max-width:\s*(\d+)px\)$/.exec(q) || [])[1]);
  return a.every(q => b.some(r => r === q || max(q) >= max(r)));
}

/** 收集所有普通规则：{ at: 外面套着的 @ 规则, sel, cs, w, decls, order } ，一个选择器一条 */
function collect(css) {
  const rules = [], stack = [];
  let from = 0, order = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') { stack.push({ head: css.slice(from, i).trim(), body: i + 1, leaf: true }); from = i + 1; }
    else if (css[i] === '}') {
      const top = stack.pop();
      if (top && top.leaf && top.head[0] !== '@' && !stack.some(s => /^@(-webkit-)?keyframes/.test(s.head))) {
        const at = stack.map(s => s.head), decls = css.slice(top.body, i);
        for (const sel of splitSelectors(top.head)) {
          const cs = compounds(sel);
          rules.push({ at, sel, cs, w: weight(cs), decls, order });
        }
      }
      if (top && top.leaf) order++;
      if (stack.length) stack[stack.length - 1].leaf = false;
      from = i + 1;
    } else if (css[i] === ';' && (!stack.length || stack[stack.length - 1].head[0] === '@')) from = i + 1; // @import 之类没有花括号的
  }
  return rules;
}

/**
 * 一条规则选中的元素最后怎么排：把所有「一定也套在它身上」的规则按层叠顺序合起来，读 display、方向和 gap。
 * 没有哪条写 display 时，写了 grid-template / grid-auto 的算 Grid（.pattern-grid 的 display: grid 写在同一个元素的另一个类里）；
 * 还是看不出来就是 unknown，按 Flex 横排处理，测试会要求把 display 写进那条规则
 */
function layoutOf(rule, rules) {
  const hit = rules.filter(r => covers(r.cs, rule.cs) && mediaCovers(r.at, rule.at)).sort((a, b) => a.w - b.w || a.order - b.order);
  const last = read => hit.reduce((v, r) => read(r.decls) ?? v, undefined);
  const display = last(d => valueOf(d, 'display'));
  const kind = /grid/.test(display) ? 'grid' : /flex/.test(display) ? 'flex' : display ? 'other'
    : hit.some(r => /(?:^|;)\s*grid-(template|auto)/.test(r.decls)) ? 'grid' : 'unknown';
  const gap = last(d => valueOf(d, 'gap'));
  if (kind === 'grid' || kind === 'other' || !gap) return { kind, hit };
  const [row, col = row] = gap.split(/\s+(?![^(]*\))/);
  return { kind, hit, ...(/^column/.test(last(directionOf)) ? { side: 'top', size: row } : { side: 'left', size: col }) };
}

/** 没有 flex gap 时要补的 margin：Map<规则序号, [选择器, 声明][]>；unknown 收看不出排法的选择器 */
function flexGapMargins(css) {
  const rules = collect(css), out = new Map(), unknown = [];
  const touches = rules.filter(r => /(?:^|;)\s*(gap|display|flex-direction|flex-flow)\s*:/.test(r.decls) && !/::|:(before|after)$/.test(r.sel));
  const layouts = new Map(touches.map(r => [r, layoutOf(r, rules)]));
  for (const [r, l] of layouts) {
    const own = valueOf(r.decls, 'gap');
    if (l.kind === 'unknown' && own) unknown.push(r.sel);
    // 更笼统的规则在另一边补过、这条改了方向或改成 Grid：把那边清零，不然两边都有
    const undo = new Set(l.hit.filter(h => h !== r).map(h => (layouts.get(h) || {}).side).filter(side => side && side !== l.side));
    if (l.side && directionOf(r.decls) === 'row') undo.add('top'); // 特地写 row，就是要盖掉别处的竖排
    if (l.kind === 'other' || (!own && !undo.size)) continue;
    const decl = [l.side && `margin-${l.side}:${l.size}`, ...[...undo].map(side => `margin-${side}:0`)].filter(Boolean).join(';');
    if (decl) out.set(r.order, [...(out.get(r.order) || []), [r.sel, decl]]);
  }
  return { margins: out, unknown };
}

/** 写了 gap、但从整份 CSS 里看不出是 Flex 还是 Grid 的选择器（测试用：应该是空的） */
export const unresolvedGaps = css => flexGapMargins(css).unknown;

export function compatCss(css) {
  const { margins } = flexGapMargins(css);
  let order = 0;
  return css.replace(/([^{}]+)\{([^{}]*)\}/g, (all, sel, decls) => {
    const own = margins.get(order++) || [];
    const s = sel.trim();
    if (/^(\d|from|to)/.test(s)) return all; // @keyframes 的帧
    const vars = [];
    let rule = `${sel}{${patchDecls(decls, vars)}}`;
    if (vars.length) rule += `@supports not (width:min(1px,2px)){${s}{${vars.join(';')}}}`;
    const byDecl = new Map();
    for (const [x, decl] of own) byDecl.set(decl, [...(byDecl.get(decl) || []), `.no-flex-gap ${x}>*+*`]);
    for (const [decl, sels] of byDecl) rule += `${sels.join(',')}{${decl}}`;
    return rule;
  });
}
