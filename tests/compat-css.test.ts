// 老内核（Chrome 61）的 CSS 回退：重点是没有 flex gap 时补的 margin，该补哪一边、哪些不能补。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compatCss, unresolvedGaps } from '../scripts/compat-css.mjs';

/** 处理后的 CSS 里，某个选择器在没有 flex gap 时补了什么；没补返回空数组 */
function patched(css: string, sel: string): string[] {
  const out: string[] = [];
  for (const m of compatCss(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').some(s => s.trim() === `.no-flex-gap ${sel}>*+*`)) out.push(m[2]);
  }
  return out;
}

describe('没有 flex gap 时补 margin', () => {
  it('横排补左边，竖排补上边，「行 列」两个值各取各的', () => {
    expect(patched('.a{display:flex;gap:8px}', '.a')).toEqual(['margin-left:8px']);
    expect(patched('.a{display:flex;flex-direction:column;gap:8px}', '.a')).toEqual(['margin-top:8px']);
    expect(patched('.a{display:flex;gap:6px 12px}', '.a')).toEqual(['margin-left:12px']);
    expect(patched('.a{display:flex;flex-flow:column wrap;gap:6px 12px}', '.a')).toEqual(['margin-top:6px']);
  });

  it('Grid 不补：display 写在本条、写在同一个选择器的另一条、或只看得出 grid-template', () => {
    expect(patched('.g{display:grid;gap:8px}', '.g')).toEqual([]);
    expect(patched('.g{display:grid}@media (max-width:860px){.g{gap:4px}}', '.g')).toEqual([]);
    expect(patched('.color-grid{display:grid;gap:12px}.pattern-grid{grid-template-columns:1fr 1fr;gap:10px}', '.pattern-grid')).toEqual([]);
  });

  it('只写 gap 的规则，方向看更笼统的那条', () => {
    const css = '.main{display:flex;flex-direction:column;gap:12px}.page .main{gap:6px}.main.open{gap:4px}';
    expect(patched(css, '.page .main')).toEqual(['margin-top:6px']);
    expect(patched(css, '.main.open')).toEqual(['margin-top:4px']);
  });

  it('窄屏里才改成竖排的，宽屏那条仍按横排补，窄屏把左边清零', () => {
    const css = '.head{display:flex;gap:10px}@media (max-width:860px){.head{flex-direction:column;gap:2px}}';
    expect(patched(css, '.head')).toEqual(['margin-left:10px', 'margin-top:2px;margin-left:0']);
  });

  it('改了方向或改成 Grid 却没重写 gap，也要把原来那边清掉', () => {
    expect(patched('.r{display:flex;flex-direction:column;gap:2px}@media (max-width:860px){.r{flex-direction:row}}', '.r')).toEqual(['margin-top:2px', 'margin-left:2px;margin-top:0']);
    expect(patched('.s{display:inline-flex;gap:2px}.s.glide{display:inline-grid}', '.s.glide')).toEqual(['margin-left:0']);
  });

  it('不相干的规则不混进来', () => {
    const css = '.x .main{flex-direction:column}.main{display:flex;gap:6px}.main-2{flex-direction:column}';
    expect(patched(css, '.main')).toEqual(['margin-left:6px']);
  });

  it('动画帧不动，后面的规则不会错位', () => {
    const css = '@keyframes k{from{opacity:0}to{opacity:1}}@font-face{font-family:x}.a{display:flex;gap:8px}';
    expect(compatCss(css)).toContain('@keyframes k{from{opacity:0}to{opacity:1}}');
    expect(patched(css, '.a')).toEqual(['margin-left:8px']);
  });
});

describe('整站样式', () => {
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*([:;{},>])\s*/g, '$1');

  it('写了 gap 的规则都看得出是 Flex 还是 Grid（看不出就在那条里写上 display）', () => {
    expect(unresolvedGaps(css)).toEqual([]);
  });

  it('图纸库网格不补 margin', () => {
    expect(patched(css, '.pattern-grid')).toEqual([]);
  });

  it.each(['.page-make .result-main', '.page-make .bead-merge', '.page-make .bead-merge.open', '.size-picker.column', '.sc-rail'])('%s 是竖排，只补上边', sel => {
    const got = patched(css, sel);
    expect(got.length).toBeGreaterThan(0);
    for (const d of got) expect(d).toMatch(/^margin-top:[^;]+(;margin-left:0)?$/);
  });

  it('用了 aspect-ratio 的卡片在不支持时有靠内边距撑高的回退', () => {
    const fallback = /@supports not \(aspect-ratio:1\)\{((?:[^{}]+\{[^{}]*\})+)\}/g;
    const all = [...css.matchAll(fallback)].map(m => m[1]).join('');
    expect(all).toMatch(/\.pattern-grid \.color-chip\.pattern-thumb\{[^}]*padding-top:100%/);
    expect(all).toMatch(/\.color-chip\{height:0;padding:calc\(75% - 8px\)/);
  });
});

describe('其他回退', () => {
  it('旧值在前、新值在后', () => {
    expect(compatCss('.a{height:100dvh}')).toBe('.a{height:100vh;height:100dvh}');
    expect(compatCss('.a{display:grid;gap:8px}')).toBe('.a{display:grid;grid-gap:8px;gap:8px}');
    expect(compatCss('.a{width:min(560px,100%)}')).toBe('.a{width:100%;width:min(560px,100%)}');
  });
});
