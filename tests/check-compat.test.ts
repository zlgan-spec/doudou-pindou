// 兼容性静态检查（scripts/check-compat.mjs）自己的测试：每类问题放一个最小的坏例子，确认拦得住；好例子不误报
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { checkChannel, checkCss, checkHtml, measureXhs, scanApis, scanSyntax, syntaxProblems, TARGETS, XHS_LIMITS } from '../scripts/check-compat.mjs';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function tmp(files: Record<string, string | Buffer>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'compat-'));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  }
  return dir;
}
const xhsSyntax = (code: string) => syntaxProblems(scanSyntax(code, 'script').found, TARGETS.xhs).map(p => p.name).sort();
const apis = (code: string) => scanApis(code, scanSyntax(code, 'script').ast);

test('小工具：ES2017 以内的写法不报', () => {
  expect(xhsSyntax('async function f(a = 1, ...r) { const { x } = await g(); return [...r, x ** 2, `${a}`]; } class A { m() {} }')).toEqual([]);
});

test('小工具：高于 ES2017 的语法逐样认得出', () => {
  expect(xhsSyntax('a?.b')).toEqual(['optional-chaining']);
  expect(xhsSyntax('a ?? b')).toEqual(['nullish']);
  expect(xhsSyntax('a ??= 1; b ||= 2')).toEqual(['logical-assignment']);
  expect(xhsSyntax('class A { x = 1 }')).toEqual(['class-field']);
  expect(xhsSyntax('class A { #x = 1; static { A.y = 2 } }')).toEqual(['class-field', 'class-private', 'class-static-block']);
  expect(xhsSyntax('try { f() } catch { g() }')).toEqual(['optional-catch']);
  expect(xhsSyntax('const a = { ...b }; const { c, ...d } = a')).toEqual(['object-spread']);
  expect(xhsSyntax('async function f() { for await (const x of y) {} }')).toEqual(['async-iteration']);
  expect(xhsSyntax('const a = 1_000n')).toEqual(['bigint']);
  expect(xhsSyntax('const a = 1_000')).toEqual(['numeric-separator']);
  expect(xhsSyntax('/(?<=a)b/.test(s); /(?<n>a)/s.test(s); /\\p{L}/u.test(s)')).toEqual(['regex-dotall', 'regex-lookbehind', 'regex-named-group', 'regex-unicode-property']);
  expect(xhsSyntax('import("./x.js")')).toEqual(['dynamic-import']);
});

test('小工具：import / export 按经典脚本解析不了', () => {
  expect(() => scanSyntax('import x from "./x.js"', 'script')).toThrow();
});

test('网站：ES2022 的写法在目标内，超出目标的报出来', () => {
  const web = (code: string) => syntaxProblems(scanSyntax(code, 'module').found, TARGETS.web).map(p => p.name);
  expect(web('const a = b?.c ?? 1; class A { #x = 1; static { A.y = 2 } } try { f() } catch { g() } await h()')).toEqual([]);
  expect(web('/[\\p{L}--[a-z]]/v.test(s)')).toContain('regex-v-flag');
});

test('新接口：没补也没判断的报出来，带位置', () => {
  const r = apis('var a = [[1]].flat(); var b = new ResizeObserver(f); file.arrayBuffer().then(g);');
  expect(r.newApis.filter(a => a.state === 'unguarded').map(a => a.name).sort()).toEqual(['Array.prototype.flat', 'Blob.prototype.arrayBuffer', 'ResizeObserver']);
});

test('新接口：补上了、先判断了的不报', () => {
  const polyfilled = apis('Object.defineProperty(Array.prototype, "flat", { value: function () {} }); window.ResizeObserver = function () {}; var a = [[1]].flat(); new ResizeObserver(f);');
  expect(polyfilled.newApis.map(a => a.state)).toEqual(['polyfilled', 'polyfilled']);
  const guarded = apis('var q = typeof queueMicrotask === "function" ? queueMicrotask : setTimeout; if (typeof ResizeObserver !== "undefined") new ResizeObserver(f); s.replaceAll ? s.replaceAll("a", "b") : s;');
  expect(guarded.newApis.every(a => a.state === 'guarded')).toBe(true);
});

test('新接口：别的对象上同名的方法不算', () => {
  expect(apis('lib.any(x); el.text("a"); obj.prototype = 1; var o = { flat: 1 }; o.flat;').newApis).toEqual([]);
});

test('小工具禁用的接口报出来；只是 typeof 探一下的不算', () => {
  expect(apis('fetch("/a"); new Worker("w.js"); navigator.clipboard.writeText("x"); new Function("return 1")').forbidden.map(f => f.name).sort())
    .toEqual(['Worker', 'fetch', 'navigator.clipboard', 'new Function()']);
  expect(apis('var has = typeof fetch === "function"; var o = { fetch: 1 }; o.fetch;').forbidden).toEqual([]);
});

test('小工具样式：会让整条规则失效的选择器', () => {
  expect(checkCss('.a:focus-visible,.b:hover{outline:0}', 'xhs').errors.map(e => e.rule)).toEqual(['selector-list']);
  expect(checkCss('.a:focus-visible{outline:0}.b:hover{outline:0}', 'xhs').errors).toEqual([]);
});

test('小工具样式：新写法要有回退值', () => {
  expect(checkCss('.a{width:min(560px,100%)}', 'xhs').errors.map(e => e.rule)).toEqual(['no-fallback']);
  expect(checkCss('.a{width:100%;width:min(560px,100%)}', 'xhs').errors).toEqual([]);
  expect(checkCss('.a{padding:8px 20px 16px;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))}', 'xhs').errors).toEqual([]);
  expect(checkCss('.a{padding-bottom:env(safe-area-inset-bottom,0px)}', 'xhs').errors).toEqual([]);
  expect(checkCss('.a{--h:clamp(1px,2vw,3px)}', 'xhs').errors.map(e => e.rule)).toEqual(['no-fallback']);
  expect(checkCss('.a{--h:clamp(1px,2vw,3px)}@supports not (width:min(1px,2px)){.a{--h:2vw}}', 'xhs').errors).toEqual([]);
});

test('小工具样式：Chrome 61 不认的属性和颜色写法', () => {
  const rules = (css: string) => checkCss(css, 'xhs').errors.map(e => e.rule);
  expect(rules('.a{inset:0}')).toEqual(['inset']);
  expect(rules('.a{box-shadow:inset 0 0 0 1px rgba(0,0,0,.06)}')).toEqual([]);
  expect(rules('.a{color:#0000001f}')).toEqual(['hex-alpha']);
  expect(rules('.a{color:rgb(0 0 0 / 50%)}')).toEqual(['color-space-syntax']);
  expect(rules('@media (width<=860px){.a{color:red}}')).toEqual(['media-range']);
  expect(rules('.a{margin-inline:auto}')).toEqual(['logical-prop']);
});

test('两个渠道：user-select 要带 -webkit- 前缀（iOS / Safari）', () => {
  expect(checkCss('.a{user-select:none}', 'xhs').errors.map(e => e.rule)).toEqual(['user-select-prefix']);
  expect(checkCss('.a{user-select:none}', 'web').errors.map(e => e.rule)).toEqual(['user-select-prefix']);
  expect(checkCss('.a{-webkit-user-select:none;user-select:none}', 'xhs').errors).toEqual([]);
});

const BOOT = '<style>.boot-late{opacity:0}</style></head><body><div id="root"><p class="status busy boot"></p><p class="boot-late">打不开？</p></div>';
const xhsHtml = (extra: string, script = '<script src="./index-abc.js"></script>', css = './style-abc.css') =>
  `<!doctype html><html><head><meta name="viewport" content="width=device-width, viewport-fit=cover" /><title>t</title><link rel="stylesheet" href="${css}">${BOOT}${extra}${script}</body></html>`;

test('小工具入口页：合格的不报', () => {
  expect(checkHtml(xhsHtml(''), 'xhs').errors).toEqual([]);
});

test('小工具入口页：内联脚本、模块脚本、入口在 assets/ 里、少了提示，都拦住', () => {
  const rules = (html: string) => checkHtml(html, 'xhs').errors.map(e => e.rule);
  expect(rules(xhsHtml('<script>var a = 1</script>'))).toContain('inline-script');
  expect(rules(xhsHtml('', '<script type="module" src="./index-abc.js"></script>'))).toContain('module-script');
  expect(rules(xhsHtml('', '<script src="./assets/index-abc.js"></script>'))).toContain('entry-in-assets');
  expect(rules(xhsHtml('', undefined, './assets/style-abc.css'))).toContain('entry-in-assets');
  expect(rules(xhsHtml('<button onclick="go()">x</button>'))).toContain('inline-handler');
  expect(rules(xhsHtml('').replace(/<p class="boot-late">[^<]*<\/p>/, ''))).toContain('boot-late');
  expect(rules(xhsHtml('').replace(', viewport-fit=cover', ''))).toContain('viewport-fit');
});

const hash = (code: string) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
const webHtml = (inline: string, allowed: string) =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;; script-src &#39;self&#39; ${allowed.replace(/'/g, '&#39;')}; object-src &#39;none&#39;; base-uri &#39;self&#39;"><meta name="referrer" content="strict-origin-when-cross-origin"><script>${inline}</script><meta name="viewport" content="width=device-width" /><meta name="description" content="d" /><title>t</title><script type="module" crossorigin src="/assets/index-abc.js"></script><link rel="stylesheet" crossorigin href="/assets/index-abc.css">${BOOT}</body></html>`;

test('网站入口页：内联脚本的哈希要和 CSP 对上', () => {
  const code = 'var a = 1';
  expect(checkHtml(webHtml(code, hash(code)), 'web').errors).toEqual([]);
  expect(checkHtml(webHtml(`${code};`, hash(code)), 'web').errors.map(e => e.rule).sort()).toEqual(['csp-hash', 'csp-stale-hash']);
  expect(checkHtml(webHtml(code, `${hash(code)} 'unsafe-inline'`), 'web').errors.map(e => e.rule)).toEqual(['csp-unsafe-inline']);
});

test('小工具包：超过上限、混进不允许的文件，都拦住', () => {
  const dir = tmp({ 'index.html': 'x', 'index-abc.js': 'var a = 1;', 'notes.txt': 'x' });
  expect(measureXhs(dir).errors.map(e => e.rule)).toEqual(['file-type']);
  const big = tmp({ 'index.html': 'x', 'index-abc.js': Buffer.alloc(4096, 97) });
  expect(measureXhs(big, { ...XHS_LIMITS, unpacked: 1024, zip: 16 }).errors.map(e => e.rule).sort()).toEqual(['unpacked', 'zip']);
  const ok = measureXhs(big);
  expect(ok.errors).toEqual([]);
  expect(ok.size.zipLeft).toBeGreaterThan(0);
});

test('整个渠道：一份合格的小工具产物通过，改坏一处就不通过', () => {
  const good = { 'index.html': xhsHtml(''), 'index-abc.js': 'var a = [1].map(function (x) { return x; });', 'style-abc.css': '.a{-webkit-user-select:none;user-select:none}' };
  expect(checkChannel('xhs', tmp(good)).ok).toBe(true);
  const bad = checkChannel('xhs', tmp({ ...good, 'index-abc.js': 'var a = b?.c; fetch("/x");' }));
  expect(bad.ok).toBe(false);
  expect(bad.errors.map(e => e.rule).sort()).toEqual(['forbidden-api', 'syntax']);
  expect(checkChannel('xhs', tmp({ 'style-abc.css': '' })).ok).toBe(false); // 没有 index.html
});

test('小工具样式：overflow: clip 没有回退时提醒，有 @supports not 的回退就不提', () => {
  expect(checkCss('.a{overflow-x:clip}', 'xhs').warnings.map(w => w.rule)).toEqual(['overflow-clip']);
  expect(checkCss('.a{overflow-x:clip}@supports not (overflow-x:clip){html{overflow-x:hidden}}', 'xhs').warnings).toEqual([]);
  expect(checkCss('.a{overflow-x:hidden;overflow-x:clip}', 'xhs').warnings).toEqual([]);
});
