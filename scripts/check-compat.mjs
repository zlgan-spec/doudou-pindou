// 兼容性静态检查：对构建产物（dist/、dist-xhs/）查「目标环境跑不了的写法」，不用真机也能拦住一部分问题。
// 用法：node scripts/check-compat.mjs                       两个渠道都查（哪个目录不在就报错）
//      node scripts/check-compat.mjs --only xhs            只查一个渠道（web / xhs）
//      node scripts/check-compat.mjs --web <目录> --xhs <目录> --json <文件>
// 有「错误」时退出码 1；「提醒」不影响退出码。只读产物，不构建、不联网。
//
// 查什么：
// - 小工具（官方底线 ES2017 + Chrome / WebView 61，iOS 18.4+）：JS 语法、没补也没判断就用的新接口、容器禁用的接口、
//   CSS 里会让整条规则失效或没有回退值的写法、index.html 的要求（经典外置脚本、入口不在 assets/）、包体积离上限多远
// - 网站（Vite 默认目标 Chrome 111 / Firefox 114 / Safari 16.4）：JS 语法和 CSS 没超出目标、CSP 放行的哈希和内联脚本对得上、关键标签都在
//
// 查不了的：真机上平台接口的行为、触控手感、相册权限。这些只能靠真机清单。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { parseAst } from 'vite';

/** 两个渠道声明的目标。小工具的 safari 是 iOS 18.4；网站的三个数来自 Vite 的默认目标 */
export const TARGETS = {
  xhs: { es: 2017, chrome: 61, safari: 18.4, firefox: Infinity },
  web: { es: 2022, chrome: 111, safari: 16.4, firefox: 114 },
};

// ---------- JS 语法 ----------

/** 每种新语法：哪一版标准、各内核从哪版起认。Infinity = 还不认 */
export const SYNTAX = {
  'object-spread': { label: '对象展开 / 剩余 {...a}', es: 2018, chrome: 60, safari: 11.1, firefox: 55 },
  'async-iteration': { label: 'for await / 异步生成器', es: 2018, chrome: 63, safari: 12, firefox: 57 },
  'regex-lookbehind': { label: '正则后行断言 (?<=)', es: 2018, chrome: 62, safari: 16.4, firefox: 78 },
  'regex-named-group': { label: '正则具名分组 (?<name>)', es: 2018, chrome: 64, safari: 11.1, firefox: 78 },
  'regex-dotall': { label: '正则 s 标志', es: 2018, chrome: 62, safari: 11.1, firefox: 78 },
  'regex-unicode-property': { label: '正则 \\p{…}', es: 2018, chrome: 64, safari: 11.1, firefox: 78 },
  'optional-catch': { label: 'catch 不带参数', es: 2019, chrome: 66, safari: 11.1, firefox: 58 },
  'optional-chaining': { label: '可选链 ?.', es: 2020, chrome: 80, safari: 13.1, firefox: 74 },
  'nullish': { label: '空值合并 ??', es: 2020, chrome: 80, safari: 13.1, firefox: 72 },
  'bigint': { label: 'BigInt 字面量', es: 2020, chrome: 67, safari: 14, firefox: 68 },
  'dynamic-import': { label: '动态 import()', es: 2020, chrome: 63, safari: 11.1, firefox: 67 },
  'import-meta': { label: 'import.meta', es: 2020, chrome: 64, safari: 11.1, firefox: 62 },
  'logical-assignment': { label: '逻辑赋值 ??= ||= &&=', es: 2021, chrome: 85, safari: 14, firefox: 79 },
  'numeric-separator': { label: '数字分隔符 1_000', es: 2021, chrome: 75, safari: 13, firefox: 70 },
  'class-field': { label: '类字段', es: 2022, chrome: 72, safari: 14.1, firefox: 69 },
  'class-private': { label: '类私有成员 #x', es: 2022, chrome: 84, safari: 15, firefox: 90 },
  'class-static-block': { label: '类静态块', es: 2022, chrome: 94, safari: 16.4, firefox: 93 },
  'top-level-await': { label: '顶层 await', es: 2022, chrome: 89, safari: 15, firefox: 89 },
  'regex-indices': { label: '正则 d 标志', es: 2022, chrome: 90, safari: 15, firefox: 88 },
  'regex-v-flag': { label: '正则 v 标志', es: 2024, chrome: 112, safari: 17, firefox: 116 },
  'using': { label: 'using 声明', es: 2026, chrome: 134, safari: Infinity, firefox: 141 },
  'esm': { label: 'import / export 语句', es: 2015, chrome: 61, safari: 10.1, firefox: 60, moduleOnly: true },
};

function walk(node, visit, ancestors = []) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, ancestors);
  ancestors.push(node);
  for (const key in node) {
    if (key === 'type' || key === 'start' || key === 'end') continue;
    const v = node[key];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') walk(c, visit, ancestors); }
    else if (v && typeof v.type === 'string') walk(v, visit, ancestors);
  }
  ancestors.pop();
}

const isFn = n => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

/** 解析一段 JS，数出用到的新语法。返回 { ast, found: { 语法名: { count, at } } }；解析不了就抛错 */
export function scanSyntax(code, sourceType = 'script') {
  const ast = parseAst(code, { sourceType });
  const found = {};
  const hit = (name, node) => {
    const f = (found[name] ??= { count: 0, at: node.start });
    f.count++;
  };
  walk(ast, (n, up) => {
    const parent = up[up.length - 1];
    switch (n.type) {
      case 'ChainExpression': hit('optional-chaining', n); break;
      case 'LogicalExpression': if (n.operator === '??') hit('nullish', n); break;
      case 'AssignmentExpression': if (n.operator === '??=' || n.operator === '||=' || n.operator === '&&=') hit('logical-assignment', n); break;
      case 'PropertyDefinition': case 'AccessorProperty': hit('class-field', n); break;
      case 'PrivateIdentifier': hit('class-private', n); break;
      case 'StaticBlock': hit('class-static-block', n); break;
      case 'CatchClause': if (!n.param) hit('optional-catch', n); break;
      case 'ForOfStatement': if (n.await) hit('async-iteration', n); break;
      case 'FunctionDeclaration': case 'FunctionExpression': if (n.async && n.generator) hit('async-iteration', n); break;
      case 'SpreadElement': if (parent && parent.type === 'ObjectExpression') hit('object-spread', n); break;
      case 'RestElement': if (parent && parent.type === 'ObjectPattern') hit('object-spread', n); break;
      case 'ImportExpression': hit('dynamic-import', n); break;
      case 'MetaProperty': if (n.meta && n.meta.name === 'import') hit('import-meta', n); break;
      case 'ImportDeclaration': case 'ExportNamedDeclaration': case 'ExportDefaultDeclaration': case 'ExportAllDeclaration': hit('esm', n); break;
      case 'AwaitExpression': if (!up.some(isFn)) hit('top-level-await', n); break;
      case 'VariableDeclaration': if (n.kind === 'using' || n.kind === 'await using') hit('using', n); break;
      case 'Literal':
        if (n.bigint != null) hit('bigint', n);
        else if (typeof n.value === 'number' && typeof n.raw === 'string' && n.raw.includes('_')) hit('numeric-separator', n);
        else if (n.regex) {
          const { pattern, flags } = n.regex;
          if (/\(\?<[=!]/.test(pattern)) hit('regex-lookbehind', n);
          if (/\(\?<[^=!]/.test(pattern)) hit('regex-named-group', n);
          if (/\\[pP]\{/.test(pattern)) hit('regex-unicode-property', n);
          if (flags.includes('s')) hit('regex-dotall', n);
          if (flags.includes('d')) hit('regex-indices', n);
          if (flags.includes('v')) hit('regex-v-flag', n);
        }
        break;
    }
  });
  return { ast, found };
}

/** 哪些语法超出了目标 */
export function syntaxProblems(found, target) {
  const out = [];
  for (const [name, f] of Object.entries(found)) {
    const s = SYNTAX[name];
    if (s.moduleOnly) continue; // import / export 由「能不能按经典脚本解析」把关
    const over = s.es > target.es || s.chrome > target.chrome || s.safari > target.safari || s.firefox > target.firefox;
    if (over) out.push({ name, label: s.label, count: f.count, at: f.at, needs: `ES${s.es} / Chrome ${s.chrome} / Safari ${s.safari} / Firefox ${s.firefox}` });
  }
  return out;
}

// ---------- JS 接口 ----------

/** Chrome 61 之后才有的接口（小工具要么补上、要么先判断再用）。call = 按「.名字(」的调用认；on = 只认挂在这个对象上的；global = 按全局名字认 */
export const NEW_APIS = [
  { name: 'Array.prototype.flat', call: 'flat', chrome: 69 },
  { name: 'Array.prototype.flatMap', call: 'flatMap', chrome: 69 },
  { name: 'Array / String.prototype.at', call: 'at', chrome: 92 },
  { name: 'String.prototype.replaceAll', call: 'replaceAll', chrome: 85 },
  { name: 'String.prototype.matchAll', call: 'matchAll', chrome: 73 },
  { name: 'String.prototype.trimStart', call: 'trimStart', chrome: 66 },
  { name: 'String.prototype.trimEnd', call: 'trimEnd', chrome: 66 },
  { name: 'Promise.prototype.finally', call: 'finally', chrome: 63 },
  { name: 'Promise.allSettled', call: 'allSettled', on: 'Promise', chrome: 76 },
  { name: 'Promise.any', call: 'any', on: 'Promise', chrome: 85 },
  { name: 'Object.fromEntries', call: 'fromEntries', on: 'Object', chrome: 73 },
  { name: 'Object.hasOwn', call: 'hasOwn', on: 'Object', chrome: 93 },
  { name: 'Blob.prototype.arrayBuffer', call: 'arrayBuffer', chrome: 76 },
  { name: 'Blob.prototype.text', call: 'text', argc: 0, chrome: 76 },
  { name: 'Blob.prototype.stream', call: 'stream', argc: 0, chrome: 76 },
  { name: 'CanvasRenderingContext2D.roundRect', call: 'roundRect', chrome: 99 },
  { name: 'Array.prototype.findLast', call: 'findLast', chrome: 97 },
  { name: 'Array.prototype.findLastIndex', call: 'findLastIndex', chrome: 97 },
  { name: 'Array.prototype.toSorted', call: 'toSorted', chrome: 110 },
  { name: 'Array.prototype.toReversed', call: 'toReversed', chrome: 110 },
  { name: 'Element.replaceChildren', call: 'replaceChildren', chrome: 86 },
  { name: 'Element.getAnimations', call: 'getAnimations', chrome: 84 },
  { name: 'Element.toggleAttribute', call: 'toggleAttribute', chrome: 69 },
  { name: 'ResizeObserver', global: 'ResizeObserver', chrome: 64 },
  { name: 'OffscreenCanvas', global: 'OffscreenCanvas', chrome: 69 },
  { name: 'AbortController', global: 'AbortController', chrome: 66 },
  { name: 'queueMicrotask', global: 'queueMicrotask', chrome: 71 },
  { name: 'globalThis', global: 'globalThis', chrome: 71 },
  { name: 'BigInt', global: 'BigInt', chrome: 67 },
  { name: 'WeakRef', global: 'WeakRef', chrome: 84 },
  { name: 'structuredClone', global: 'structuredClone', chrome: 98 },
  { name: 'requestIdleCallback', global: 'requestIdleCallback', chrome: 47, note: 'iOS 的 WebKit 一直没有' },
];

/** 小工具容器禁用的接口（官方能力清单「不可用能力」）：产物里出现就算错 */
export const FORBIDDEN_XHS = [
  { name: 'fetch', global: 'fetch' }, { name: 'XMLHttpRequest', global: 'XMLHttpRequest' },
  { name: 'WebSocket', global: 'WebSocket' }, { name: 'EventSource', global: 'EventSource' },
  { name: 'eval', global: 'eval' }, { name: 'WebAssembly', global: 'WebAssembly' },
  { name: 'SharedWorker', global: 'SharedWorker' }, { name: 'Worker', global: 'Worker' },
  { name: 'new Function()', ctor: 'Function' },
  { name: 'navigator.clipboard', member: 'clipboard' }, { name: 'requestFullscreen', member: 'requestFullscreen' },
  { name: 'document.execCommand', member: 'execCommand' }, { name: 'navigator.geolocation', member: 'geolocation' },
  { name: 'navigator.serviceWorker', member: 'serviceWorker' },
];

/**
 * 看过、确认没问题的用法。near 是出现位置前后 200 个字符里要能对上的特征，对不上就重新报出来让人再看一遍。
 * 前四条是 React 的视图过渡代码，只有浏览器有 document.startViewTransition（Chrome 111+）时才会执行，那时这些接口都在。
 */
export const REVIEWED = [
  { api: 'Promise.allSettled', near: /\.finished/, why: 'React 视图过渡，有 startViewTransition 才执行' },
  { api: 'Promise.prototype.finally', near: /\.finished\.finally/, why: 'React 视图过渡，有 startViewTransition 才执行' },
  { api: 'Element.getAnimations', near: /pseudoElement|getAnimations\(\{subtree/, why: 'React 视图过渡，有 startViewTransition 才执行' },
  { api: 'CanvasRenderingContext2D.roundRect', near: /measureText|textBaseline/, why: '首页十字线的坐标标签，只在鼠标移动时画，手机上走不到' },
];

/** 这个接口有没有在产物里补上：Object.defineProperty(x, "名字"…)、内置对象.prototype.名字 = …、window.名字 = … */
function polyfilled(code, api) {
  const n = api.call || api.global;
  const q = '[`\'"]';
  return new RegExp(`defineProperty\\([\\w$.]+,\\s*${q}${n}${q}|(?:Array|String|Promise|Blob|Object|Element)\\.prototype\\.${n}\\s*=[^=]|(?:window|self|globalThis)\\.${n}\\s*=[^=]`).test(code);
}

/** 出现的地方有没有先判断：外层的 ?: / if / && / || 的条件里提到了这个名字，或者它本身就在 typeof、in 里 */
function guarded(code, name, ancestors, node) {
  const mention = new RegExp(`(?<![\\w$])${name}(?![\\w$])`);
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const a = ancestors[i];
    const child = ancestors[i + 1] || node;
    if (a.type === 'UnaryExpression' && a.operator === 'typeof') return true;
    if (a.type === 'BinaryExpression' && a.operator === 'in') return true;
    let test = null;
    if (a.type === 'ConditionalExpression' || a.type === 'IfStatement') test = a.test === child ? a : a.test;
    else if (a.type === 'LogicalExpression') test = a.left === child ? a : a.left;
    if (test && mention.test(code.slice(test.start, test.end))) return true;
  }
  return false;
}

/** 数出产物里用到的新接口和禁用接口。返回 { newApis: [{ name, chrome, count, unguarded, state, why, at }], forbidden: [{ name, count, at }] } */
export function scanApis(code, ast) {
  const uses = new Map(); // 接口名 → { api, sites: [{ at, guarded }] }
  const banned = new Map();
  const add = (map, key, extra, site) => {
    if (!map.has(key)) map.set(key, { ...extra, sites: [] });
    map.get(key).sites.push(site);
  };
  const byCall = new Map(NEW_APIS.filter(a => a.call).map(a => [a.call, a]));
  const byGlobal = new Map(NEW_APIS.filter(a => a.global).map(a => [a.global, a]));
  const banGlobal = new Map(FORBIDDEN_XHS.filter(a => a.global).map(a => [a.global, a]));
  const banMember = new Map(FORBIDDEN_XHS.filter(a => a.member).map(a => [a.member, a]));
  // 自己声明的同名变量不算全局接口（压缩后的变量名基本不会撞，保险起见还是排除）
  const declared = new Set();
  walk(ast, n => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') declared.add(n.id.name);
    if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id) declared.add(n.id.name);
  });
  walk(ast, (n, up) => {
    const parent = up[up.length - 1];
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.type === 'Identifier') {
      const api = byCall.get(n.callee.property.name);
      if (api && (api.argc == null || n.arguments.length === api.argc) && (!api.on || (n.callee.object.type === 'Identifier' && n.callee.object.name === api.on))) {
        add(uses, api.name, { api }, { at: n.callee.property.start, guarded: guarded(code, api.call, up, n) });
      }
    }
    if (n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier' && banMember.has(n.property.name)) {
      add(banned, banMember.get(n.property.name).name, {}, { at: n.property.start });
    }
    if ((n.type === 'NewExpression' || n.type === 'CallExpression') && n.callee.type === 'Identifier' && n.callee.name === 'Function') {
      add(banned, 'new Function()', {}, { at: n.start });
    }
    if (n.type === 'Identifier' && !declared.has(n.name)) {
      // 只认「引用」：不是属性名、不是对象的键、不是参数名
      const isProp = parent && ((parent.type === 'MemberExpression' && parent.property === n && !parent.computed)
        || ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && parent.key === n && !parent.computed));
      const isMemberOfWindow = parent && parent.type === 'MemberExpression' && parent.property === n && !parent.computed
        && parent.object.type === 'Identifier' && (parent.object.name === 'window' || parent.object.name === 'self');
      if (!isProp || isMemberOfWindow) {
        const api = byGlobal.get(n.name);
        if (api) add(uses, api.name, { api }, { at: n.start, guarded: guarded(code, n.name, up, n) });
        const ban = banGlobal.get(n.name);
        if (ban && !(parent && parent.type === 'UnaryExpression' && parent.operator === 'typeof')) add(banned, ban.name, {}, { at: n.start });
      }
    }
  });
  const newApis = [];
  for (const [name, { api, sites }] of uses) {
    const open = sites.filter(s => !s.guarded);
    let state = 'guarded', why = '用之前先判断了';
    if (open.length) {
      if (polyfilled(code, api)) { state = 'polyfilled'; why = '产物里补上了'; }
      else {
        const left = open.filter(s => {
          const around = code.slice(Math.max(0, s.at - 200), s.at + 200);
          const r = REVIEWED.find(x => x.api === name && x.near.test(around));
          if (r) why = `看过：${r.why}`;
          return !r;
        });
        state = left.length ? 'unguarded' : 'reviewed';
        if (left.length) why = api.note || `Chrome ${api.chrome} 才有，没补也没先判断`;
        open.length = 0;
        open.push(...left);
      }
    }
    newApis.push({ name, chrome: api.chrome, count: sites.length, unguarded: state === 'unguarded' ? open.length : 0, state, why, at: (open[0] || sites[0]).at });
  }
  const forbidden = [...banned].map(([name, { sites }]) => ({ name, count: sites.length, at: sites[0].at }));
  return { newApis, forbidden };
}

// ---------- CSS ----------

const MODERN_VALUE = /(?<![-\w])(?:min|max|clamp)\(|\d(?:dvh|svh|lvh|dvw)\b|color-mix\(|(?<![-\w])env\(/;

/** 把样式表拆成一条条「选择器 { 声明 }」（最里层的规则；@media 等外层只留名字） */
function cssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim();
    if (/^(\d|from|to)\b/.test(selector) || selector.startsWith('@')) continue; // @keyframes 的帧、@font-face / @property 这类
    const decls = m[2].split(/;(?![^(]*\))/).map(d => d.trim()).filter(Boolean).map(d => {
      const i = d.indexOf(':');
      return i < 0 ? null : { prop: d.slice(0, i).trim(), value: d.slice(i + 1).trim() };
    }).filter(Boolean);
    rules.push({ selector, decls, at: m.index });
  }
  return { clean, rules };
}

/** 选择器列表按顶层逗号拆开 */
function splitSelectors(list) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Chrome 61 不认的选择器：和别的选择器写在同一条规则里，整条都会被丢掉 */
const NEW_SELECTORS = [
  [/:is\(/, ':is()', 88], [/:where\(/, ':where()', 88], [/:has\(/, ':has()', 105],
  [/:focus-visible/, ':focus-visible', 86], [/::marker/, '::marker', 86], [/:not\([^()]*,/, ':not(a, b)', 88],
];

/**
 * 检查样式表。channel = 'xhs'（Chrome 61 + iOS）或 'web'（Chrome 111 / Firefox 114 / Safari 16.4）。
 * 返回 { errors: [...], warnings: [...], info: {...} }，每条 { rule, text, sample }
 */
export function checkCss(css, channel) {
  const { clean, rules } = cssRules(css);
  const errors = [], warnings = [];
  const err = (rule, text, sample) => errors.push({ rule, text, sample: String(sample).slice(0, 120) });
  const warn = (rule, text, sample) => warnings.push({ rule, text, sample: String(sample).slice(0, 120) });
  const count = re => (clean.match(re) || []).length;

  // 两个渠道都要：iOS / Safari 的 user-select 至今要带 -webkit- 前缀
  if (/(?<![-\w])user-select:\s*none/.test(clean) && !/-webkit-user-select:\s*none/.test(clean)) {
    err('user-select-prefix', 'user-select: none 没带 -webkit- 前缀，iOS / Safari 上不生效（长按会选中文字）', 'user-select:none');
  }
  if (/[^{}]*&[^{}]*\{/.test(clean.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, ''))) {
    err('css-nesting', '有 CSS 嵌套（&）：Chrome 112 / Safari 16.5 / Firefox 117 才认', (clean.match(/[^{}]*&[^{}]*\{/) || [''])[0]);
  }

  if (channel === 'web') {
    if (count(/:has\(/g)) warn('has-selector', `:has() 用了 ${count(/:has\(/g)} 处：Firefox 121 才认，目标里的 Firefox 114–120 上这些规则不生效`, ':has(');
    for (const [re, name] of [[/@starting-style/, '@starting-style'], [/light-dark\(/, 'light-dark()'], [/@scope/, '@scope']]) {
      if (re.test(clean)) err('too-new', `${name} 超出了网站的目标浏览器`, name);
    }
    return { errors, warnings, info: { rules: rules.length } };
  }

  // ---- 小工具：Chrome 61 ----
  for (const [re, name] of [[/@layer\b/, '@layer'], [/@container\b/, '@container'], [/@scope\b/, '@scope'], [/@starting-style\b/, '@starting-style']]) {
    if (re.test(clean)) err('at-rule', `${name}：Chrome 61 不认，里面的样式整块失效`, name);
  }
  const range = clean.match(/@media[^{]*[<>]=?[^{]*/);
  if (range) err('media-range', '@media 用了 (width <= …) 这种写法：Chrome 104 才认，老内核上整块不生效', range[0]);

  const seen = new Map(); // 「选择器|属性」出现过几次（自定义属性的回退是另起一条规则给的）
  for (const r of rules) for (const d of r.decls) seen.set(`${r.selector}|${d.prop}`, (seen.get(`${r.selector}|${d.prop}`) || 0) + 1);

  for (const r of rules) {
    const sels = splitSelectors(r.selector);
    for (const [re, name, since] of NEW_SELECTORS) {
      const withIt = sels.filter(s => re.test(s));
      if (withIt.length && withIt.length < sels.length) {
        err('selector-list', `${name}（Chrome ${since}）和别的选择器写在同一条规则里：Chrome 61 会把整条规则丢掉`, r.selector);
      }
    }
    const earlier = new Map(); // 属性 → 前面有没有一条老内核认的值
    for (const d of r.decls) {
      const modern = MODERN_VALUE.test(d.value);
      if (modern) {
        const custom = d.prop.startsWith('--');
        // 回退可以是同一个属性，也可以是它的简写（padding 之于 padding-bottom）；
        // 整个值只有一个 env() 的不算缺：老内核丢掉这一条，等于不留安全区，本来就是想要的结果
        const ok = custom ? seen.get(`${r.selector}|${d.prop}`) > 1
          : earlier.get(d.prop) || [...earlier.keys()].some(p => d.prop.startsWith(`${p}-`)) || /^env\([^()]*\)$/.test(d.value);
        if (!ok) err('no-fallback', `${d.prop} 用了 min() / max() / clamp() / dvh / color-mix() / env()，前面没有老内核认的回退值`, `${r.selector}{${d.prop}:${d.value}}`);
      } else earlier.set(d.prop, true);
      if (d.prop === 'inset' || /^inset-(inline|block)/.test(d.prop)) err('inset', 'inset 简写：Chrome 87 才认，老内核上定位全丢', `${r.selector}{${d.prop}:${d.value}}`);
      if (/^(margin|padding|border)-(inline|block)(-|$)/.test(d.prop) && !/-(start|end)$/.test(d.prop)) err('logical-prop', `${d.prop}：Chrome 87 才认`, r.selector);
      if (d.prop === 'translate' || d.prop === 'scale' || d.prop === 'rotate') err('individual-transform', `单独的 ${d.prop} 属性：Chrome 104 才认`, r.selector);
      if (/#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{4}(?![0-9a-fA-F])/.test(d.value) && !/url\(/.test(d.value)) err('hex-alpha', '带透明度的 #rrggbbaa：Chrome 62 才认', `${d.prop}:${d.value}`);
      if (/(?:rgb|hsl)a?\([^(),]+\s[^(),]+\)/.test(d.value)) err('color-space-syntax', 'rgb(0 0 0 / 50%) 这种空格写法：Chrome 65 才认', `${d.prop}:${d.value}`);
      if (/^overflow(-[xy])?$/.test(d.prop) && d.value === 'clip') {
        const before = r.decls.slice(0, r.decls.indexOf(d)).some(x => x.prop === d.prop);
        if (!before && !/@supports not \(overflow(-[xy])?:\s*clip\)/.test(clean)) warn('overflow-clip', `${d.prop}: clip（Chrome 90）没有回退：前面没写 hidden，也没有 @supports not (overflow: clip) 的规则`, r.selector);
      }
    }
  }
  const info = {
    rules: rules.length,
    aspectRatio: count(/(?<![-\w(])aspect-ratio:/g),
    flexGapFallbacks: count(/\.no-flex-gap /g),
    backdropFilter: count(/(?<![-\w])backdrop-filter:/g),
  };
  if (info.aspectRatio && !/@supports not \(aspect-ratio/.test(clean)) warn('aspect-ratio', `aspect-ratio 用了 ${info.aspectRatio} 处（Chrome 88），没找到 @supports not (aspect-ratio…) 的回退`, 'aspect-ratio');
  if (/(?<![-\w])gap:/.test(clean) && !info.flexGapFallbacks) warn('flex-gap', 'Flex 的 gap（Chrome 84）没有 .no-flex-gap 的回退规则', 'gap');
  return { errors, warnings, info };
}

// ---------- index.html ----------

const sha256 = text => `sha256-${createHash('sha256').update(text).digest('base64')}`;
const decodeEntities = s => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** 检查入口页。返回 { errors, scripts: [外置脚本路径], styles: [样式表路径] } */
export function checkHtml(html, channel) {
  const errors = [];
  const err = (rule, text) => errors.push({ rule, text });
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(m => ({ attrs: m[1], body: m[2] }));
  const src = t => (/\bsrc="([^"]*)"/.exec(t.attrs) || [])[1];
  const scripts = scriptTags.map(src).filter(Boolean);
  const styles = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(m => (/\bhref="([^"]*)"/.exec(m[0]) || [])[1]).filter(Boolean);
  const inline = scriptTags.filter(t => !src(t) && t.body.trim());

  if (!/<div id="root">/.test(html)) err('root', '没有 <div id="root">');
  if (!/<meta name="viewport"/.test(html)) err('viewport', '没有 viewport');
  if (!/<title>[^<]+<\/title>/.test(html)) err('title', '没有 <title>');
  if (!/class="[^"]*\bboot\b/.test(html)) err('boot-spinner', '没有启动时的转圈（.boot）');
  if (!/class="boot-late"/.test(html) || !/\.boot-late\s*\{/.test(html)) err('boot-late', '没有「打不开怎么办」的静态提示（.boot-late 和它的内联样式）');
  if (!scripts.length) err('entry-script', '没有外置的启动脚本');
  if (!styles.length) err('stylesheet', '没有样式表');

  if (channel === 'xhs') {
    if (inline.length) err('inline-script', `有 ${inline.length} 段内联脚本：小工具容器不执行`);
    if (scriptTags.some(t => /type="module"/.test(t.attrs))) err('module-script', '有 type="module" 的脚本：小工具只收经典脚本');
    if (/\scrossorigin[\s>=]/.test(html)) err('crossorigin', '标签上还带着 crossorigin');
    if (/\son[a-z]+\s*=\s*["']/.test(html.replace(/<meta[^>]*>/g, ''))) err('inline-handler', '有行内事件（onclick= 之类）：小工具容器不执行');
    if (/(?:src|href)="(?:https?:)?\/\//.test(html)) err('external-url', '引用了外部地址：小工具不能联网');
    if (!/viewport-fit=cover/.test(html)) err('viewport-fit', 'viewport 没有 viewport-fit=cover（刘海屏安全区要用）');
    for (const p of [...scripts, ...styles]) {
      if (!p.startsWith('./')) err('relative-path', `${p} 不是 ./ 开头的包内相对路径`);
      if (/^\.?\/?assets\//.test(p)) err('entry-in-assets', `${p} 在 assets/ 里：平台会把 assets/ 改成按需取回、不保证离线可用，入口 JS / CSS 要放在外面`);
    }
    if (/<a\b[^>]*href=""/.test(html)) err('reload-link', '小工具的提示里还留着「刷新」链接');
  } else {
    const csp = decodeEntities((/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html) || [])[1] || '');
    if (!csp) err('csp', '没有内容安全策略（CSP）');
    else {
      const scriptSrc = (/script-src ([^;]*)/.exec(csp) || [])[1] || '';
      if (/'unsafe-inline'/.test(scriptSrc)) err('csp-unsafe-inline', "script-src 放开了 'unsafe-inline'");
      for (const t of inline) if (!scriptSrc.includes(`'${sha256(t.body)}'`)) err('csp-hash', `有一段内联脚本的哈希不在 CSP 里，浏览器不会执行：${t.body.slice(0, 40)}…`);
      const hashes = scriptSrc.match(/'sha256-[^']+'/g) || [];
      for (const h of hashes) if (!inline.some(t => `'${sha256(t.body)}'` === h)) err('csp-stale-hash', `CSP 里的 ${h} 对不上任何内联脚本`);
      if (!/object-src 'none'/.test(csp) || !/base-uri 'self'/.test(csp)) err('csp-weak', 'CSP 少了 object-src / base-uri 的限制');
    }
    if (!scriptTags.some(t => /type="module"/.test(t.attrs) && src(t))) err('module-entry', '没有 type="module" 的启动脚本');
    if (!/<meta name="description"/.test(html)) err('description', '没有 description');
    if (!/<meta name="referrer"/.test(html)) err('referrer', '没有 referrer 策略');
  }
  return { errors, scripts, styles };
}

// ---------- 包体积（小工具） ----------

/** 官方命令行预检的数：zip 10 MiB、解压 30 MiB、2000 个文件；文本文件超过 2 MiB 建议检查 */
export const XHS_LIMITS = { zip: 10 * 1024 * 1024, unpacked: 30 * 1024 * 1024, entries: 2000, textFile: 2 * 1024 * 1024 };
const XHS_ALLOWED = new Set(['.html', '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff', '.woff2', '.json']);

function listFiles(dir) {
  const out = [];
  (function go(d) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) go(p); else out.push(p);
    }
  })(dir);
  return out;
}

/** 量小工具包：文件数、解压大小、估算的 zip 大小（逐个文件 deflate，和 zip 命令的结果差不到 1%） */
export function measureXhs(dir, limits = XHS_LIMITS) {
  const errors = [], warnings = [];
  const files = listFiles(dir);
  let unpacked = 0, zip = 22;
  for (const f of files) {
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const ext = path.extname(f).toLowerCase();
    if (!XHS_ALLOWED.has(ext)) errors.push({ rule: 'file-type', text: `${rel}：不在容器允许的文件类型里` });
    const data = readFileSync(f);
    unpacked += data.length;
    zip += Math.min(data.length, deflateRawSync(data, { level: 6 }).length) + 76 + 2 * Buffer.byteLength(rel);
    if (/\.(js|css|html|json|svg)$/.test(ext) && data.length > limits.textFile) {
      warnings.push({ rule: 'big-text', text: `${rel} 有 ${mib(data.length)}：官方建议单个文本文件 2 MiB 以内（启动时要整个读完再解析）` });
    }
  }
  if (!existsSync(path.join(dir, 'index.html'))) errors.push({ rule: 'no-index', text: '根目录没有 index.html' });
  if (files.filter(f => path.basename(f) === 'index.html').length > 1) errors.push({ rule: 'many-index', text: 'index.html 不止一个' });
  if (files.length > limits.entries) errors.push({ rule: 'entries', text: `${files.length} 个文件，超过 ${limits.entries}` });
  if (unpacked > limits.unpacked) errors.push({ rule: 'unpacked', text: `解压后 ${mib(unpacked)}，超过 ${mib(limits.unpacked)}` });
  if (zip > limits.zip) errors.push({ rule: 'zip', text: `zip 约 ${mib(zip)}，超过上限 ${mib(limits.zip)}` });
  else if (zip > limits.zip * 0.9) warnings.push({ rule: 'zip-near', text: `zip 约 ${mib(zip)}，离上限 ${mib(limits.zip)} 不到 10%` });
  return { errors, warnings, size: { files: files.length, unpacked, zip, zipLimit: limits.zip, zipLeft: limits.zip - zip } };
}

const mib = n => `${(n / 1024 / 1024).toFixed(2)} MiB`;

// ---------- 整个渠道 ----------

function lineOf(code, at) {
  const head = code.slice(0, at);
  const line = head.split('\n').length;
  return { line, col: at - head.lastIndexOf('\n'), text: code.slice(Math.max(0, at - 40), at + 60).replace(/\s+/g, ' ') };
}

/** 查一个渠道的产物目录。返回 { channel, dir, ok, errors, warnings, details } */
export function checkChannel(channel, dir) {
  const errors = [], warnings = [];
  const details = { syntax: [], apis: [], forbidden: [], css: {}, size: null, files: {} };
  const push = (list, file, items) => { for (const i of items) list.push({ file, ...i }); };
  const indexPath = path.join(dir, 'index.html');
  if (!existsSync(indexPath)) {
    return { channel, dir, ok: false, errors: [{ file: 'index.html', rule: 'missing', text: `${dir} 里没有 index.html（还没构建？）` }], warnings, details };
  }
  const target = TARGETS[channel];
  const html = checkHtml(readFileSync(indexPath, 'utf8'), channel);
  push(errors, 'index.html', html.errors);

  const all = listFiles(dir).map(f => path.relative(dir, f).split(path.sep).join('/'));
  for (const ref of [...html.scripts, ...html.styles]) {
    const rel = ref.replace(/^\.?\//, '').replace(/^.*?\/(?=assets\/)/, '');
    if (!all.includes(rel) && !all.some(f => ref.endsWith(f))) errors.push({ file: 'index.html', rule: 'missing-file', text: `引用的 ${ref} 不在产物里` });
  }
  if (all.some(f => f.endsWith('.map'))) errors.push({ file: all.find(f => f.endsWith('.map')), rule: 'source-map', text: '产物里有 source map' });

  // JS：小工具所有脚本按经典脚本解析；网站的入口和分块按模块解析（heic2any 是第三方的经典写法库，两种都试）
  for (const rel of all.filter(f => f.endsWith('.js'))) {
    const code = readFileSync(path.join(dir, rel), 'utf8');
    let scan;
    try {
      scan = scanSyntax(code, channel === 'xhs' ? 'script' : 'module');
    } catch (e) {
      errors.push({ file: rel, rule: 'parse', text: channel === 'xhs' ? `按经典脚本解析不了（混进了 import / export，或语法有错）：${String(e.message || e).split('\n')[0]}` : `解析不了：${String(e.message || e).split('\n')[0]}` });
      continue;
    }
    details.files[rel] = { bytes: Buffer.byteLength(code), syntax: Object.fromEntries(Object.entries(scan.found).map(([k, v]) => [k, v.count])) };
    for (const p of syntaxProblems(scan.found, target)) {
      const item = { file: rel, rule: 'syntax', text: `${p.label} 用了 ${p.count} 处，要 ${p.needs}`, where: lineOf(code, p.at) };
      details.syntax.push(item);
      errors.push(item);
    }
    if (channel === 'xhs') {
      const apis = scanApis(code, scan.ast);
      for (const a of apis.newApis) {
        details.apis.push({ file: rel, ...a });
        if (a.state === 'unguarded') errors.push({ file: rel, rule: 'api', text: `${a.name}：${a.why}（${a.unguarded} 处）`, where: lineOf(code, a.at) });
      }
      for (const f of apis.forbidden) {
        details.forbidden.push({ file: rel, ...f });
        errors.push({ file: rel, rule: 'forbidden-api', text: `${f.name}：小工具容器禁用（${f.count} 处）`, where: lineOf(code, f.at) });
      }
    }
  }
  for (const rel of all.filter(f => f.endsWith('.css'))) {
    const css = checkCss(readFileSync(path.join(dir, rel), 'utf8'), channel);
    details.css[rel] = css.info;
    push(errors, rel, css.errors);
    push(warnings, rel, css.warnings);
  }
  if (channel === 'xhs') {
    const m = measureXhs(dir);
    details.size = m.size;
    push(errors, '(包)', m.errors);
    push(warnings, '(包)', m.warnings);
  } else {
    details.size = { files: all.length, unpacked: all.reduce((n, f) => n + statSync(path.join(dir, f)).size, 0) };
  }
  return { channel, dir, ok: errors.length === 0, errors, warnings, details };
}

function report(result) {
  const name = result.channel === 'xhs' ? '小工具' : '网站';
  const t = TARGETS[result.channel];
  const lines = [`\n== ${name}（${result.dir}）目标：${result.channel === 'xhs' ? `ES${t.es} / Chrome ${t.chrome} / iOS ${t.safari}` : `Chrome ${t.chrome} / Firefox ${t.firefox} / Safari ${t.safari}`}`];
  const d = result.details;
  if (d.size && d.size.zip != null) {
    lines.push(`   包：${d.size.files} 个文件，解压 ${mib(d.size.unpacked)}，zip 约 ${mib(d.size.zip)}，离上限 ${mib(d.size.zipLimit)} 还有 ${mib(d.size.zipLeft)}（${Math.round(d.size.zipLeft / d.size.zipLimit * 100)}%）`);
  } else if (d.size) lines.push(`   产物：${d.size.files} 个文件，${mib(d.size.unpacked)}`);
  const ok = d.apis.filter(a => a.state !== 'unguarded');
  if (ok.length) lines.push(`   用到的新接口（都有着落）：${ok.map(a => `${a.name}〔Chrome ${a.chrome}，${a.why}〕`).join('；')}`);
  for (const e of result.errors) lines.push(`   ✗ [${e.file}] ${e.text}${e.where ? `\n       第 ${e.where.line} 行第 ${e.where.col} 列：…${e.where.text}…` : e.sample ? `\n       ${e.sample}` : ''}`);
  for (const w of result.warnings) lines.push(`   ! [${w.file}] ${w.text}`);
  lines.push(result.ok ? `   通过（${result.warnings.length} 条提醒）` : `   没通过：${result.errors.length} 个错误，${result.warnings.length} 条提醒`);
  return lines.join('\n');
}

export function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const arg = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const only = arg('--only');
  const dirs = { web: path.resolve(arg('--web') ?? path.join(root, 'dist')), xhs: path.resolve(arg('--xhs') ?? path.join(root, 'dist-xhs')) };
  const results = ['web', 'xhs'].filter(c => !only || only === c).map(c => checkChannel(c, dirs[c]));
  for (const r of results) console.log(report(r));
  const ok = results.every(r => r.ok);
  const json = arg('--json');
  if (json) writeFileSync(json, `${JSON.stringify({ ok, checkedAt: new Date().toISOString(), targets: TARGETS, results }, null, 2)}\n`);
  console.log(ok ? '\n兼容性静态检查通过' : '\n兼容性静态检查没通过');
  return ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
