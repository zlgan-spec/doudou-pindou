// 星露谷物语：一个入口、八个分类、四百多个单素材。
// 图纸库（index.json）里只有 146 张图纸：57 个村民和垃圾熊是一张一个，其余 88 张是几个素材排在一起的合图。
// 这里按旁挂的 sdv.json（短名、每个素材的名字和位置框、分类、精选、别名）把合图里的素材一个个裁出来，
// 居中放到 52 板上，当成普通图纸用：大图、看成品、改图纸、保存都走现成的路。不另存一份格子，所以和合图永远对得上。
// 素材的 id 是「合图 id-序号」，序号 = 它在 sdv.json 里的先后，只往后加、不改；村民和垃圾熊的 id 就是原来那张的。
import { SIZES } from '../core/config';
import { centerOn, contentBox, cropBox, type Box } from '../core/sprites';
import type { LibraryPattern } from './library';
import DATA from './sdv.json';

interface RawItem { id: string; name: string; box: number[]; alias?: string[]; dupOf?: string; hidden?: boolean }
interface RawSheet { id: string; cat: string; short: string; single?: boolean; alias?: string[]; items?: RawItem[] }
interface RawCat { id: string; name: string; default?: boolean; sheetOrder?: string[] }

const SHEETS = DATA.sheets as RawSheet[];
const CATS = DATA.cats as RawCat[];
/** 「整板」这个分类：原来的合图 */
export const SDV_BOARD = 'board';
const PICK = 'pick';

/** 入口：名字、网址里的 id、它顶替的三个旧系列、旧网址落到哪个分类、封面、搜索别名、网格底下那行小字（空着不显示） */
export const SDV: { id: string; name: string; replaces: string[]; oldRoutes: Record<string, string>; cover: string[]; note: string; aliases: string[] } = DATA.hub;
/** 搜索别名：整句等于或以左边的词开头时，同时按右边的词搜（stardew → 星露谷物语、labubu → 拉布布） */
export const SEARCH_ALIASES: Record<string, string> = DATA.searchAliases;
/** 单素材都放在这块板上（最大的素材 34×41，放得下） */
export const SDV_SIDE = SIZES.small.board;

export interface SdvEntry {
  /** 单素材：裁出来放在 52 板上的图纸；合图：图纸库里那张，名字换成短名 */
  pattern: LibraryPattern;
  /** 素材名或合图短名（卡片便签、大图标题、收藏里的名字） */
  label: string;
  /** 分类 id；合图是 SDV_BOARD */
  cat: string;
  alias: string[];
  /** 有豆子的那块在图纸上的位置（大图打开时放大到这里；缩略图按它取景） */
  box: Box;
  /** 单素材：它所在的合图。村民和垃圾熊没有 */
  sheet?: { id: string; label: string };
  /** 合图：上面每个素材的名字和去处。重复的指向留下的那一个，不单独出卡片的是 null */
  parts?: Array<{ id: string | null; name: string }>;
  /** 合图：只在搜索词和这些词一模一样时出现在搜索结果里（短名、不单独出卡片的素材名） */
  exact?: string[];
}

export interface SdvHub {
  entries: Map<string, SdvEntry>;
  /** 分类行，顺序即显示顺序；ids 是这一类里图纸的 id */
  cats: Array<{ id: string; name: string; ids: string[]; default: boolean }>;
  /** 不选分类时：各类素材接起来，不含整板 */
  all: string[];
}

const fullName = (label: string) => `${SDV.name} · ${label}`;

/** 某个分类里合图的先后：写了 sheetOrder 的按 id 开头排（动物伙伴：家畜 → 产物 → 宠物 → 野生），其余照 sdv.json 的先后 */
function sheetsOf(cat: RawCat): RawSheet[] {
  const list = SHEETS.filter(s => s.cat === cat.id);
  const order = cat.sheetOrder;
  if (!order) return list;
  const rank = (s: RawSheet) => { const i = order.findIndex(p => s.id.startsWith(p)); return i < 0 ? order.length : i; };
  return list.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(x => x.s);
}

/** 从图纸库里把星露谷的入口搭出来；图纸库里一张星露谷的都没有（换了一份库）返回 null */
export function buildSdv(patterns: readonly LibraryPattern[]): SdvHub | null {
  const byId = new Map(patterns.map(p => [p.id, p]));
  const entries = new Map<string, SdvEntry>();
  const materials = new Map<string, string[]>(); // 分类 → 素材 id
  const boards: string[] = [];
  const shown = new Set<string>();
  for (const sheet of SHEETS) for (const it of sheet.items ?? []) if (!it.hidden && !it.dupOf && byId.has(sheet.id)) shown.add(it.id);

  for (const cat of CATS) {
    if (cat.id === PICK || cat.id === SDV_BOARD) continue;
    const ids: string[] = [];
    for (const sheet of sheetsOf(cat)) {
      const p = byId.get(sheet.id);
      const whole = p && contentBox(p.grid);
      if (!p || !whole) continue;
      if (sheet.single || !sheet.items) {
        entries.set(sheet.id, { pattern: { ...p, name: fullName(sheet.short) }, label: sheet.short, cat: cat.id, alias: sheet.alias ?? [], box: whole });
        ids.push(sheet.id);
        continue;
      }
      // 合图读进来时已经居中放到板上：素材的位置 = 内容外框左上角 + 位置框
      for (const it of sheet.items) {
        if (it.hidden || it.dupOf) continue;
        const [x, y, w, h] = it.box;
        const grid = centerOn(cropBox(p.grid, { x: whole.x + x, y: whole.y + y, w, h }), SDV_SIDE);
        if (!grid) continue;
        entries.set(it.id, {
          pattern: { ...p, id: it.id, name: fullName(it.name), grid, cardLayer: undefined, link: null, series: null, variantOf: null, ref: null },
          label: it.name, cat: cat.id, alias: it.alias ?? [],
          box: { x: Math.floor((SDV_SIDE - w) / 2), y: Math.floor((SDV_SIDE - h) / 2), w, h },
          sheet: { id: sheet.id, label: sheet.short },
        });
        ids.push(it.id);
      }
      entries.set(sheet.id, {
        pattern: { ...p, name: fullName(sheet.short) }, label: sheet.short, cat: SDV_BOARD, alias: [], box: whole,
        parts: sheet.items.map(it => { const to = it.dupOf ?? it.id; return { id: !it.hidden && shown.has(to) ? to : null, name: it.name }; }),
        exact: [sheet.short, ...sheet.items.filter(it => it.hidden).map(it => it.name)],
      });
      boards.push(sheet.id);
    }
    materials.set(cat.id, ids);
  }
  if (!entries.size) return null;

  const cats = CATS.map(c => ({
    id: c.id, name: c.name, default: c.default === true,
    ids: c.id === PICK ? DATA.picks.filter(id => entries.has(id)) : c.id === SDV_BOARD ? boards : materials.get(c.id) ?? [],
  })).filter(c => c.ids.length);
  return { entries, cats, all: [...materials.values()].flat() };
}

/**
 * 单素材缩略图的画框：宽、高各是 max(18, 素材那一边 + 2) 格，素材居中。16 格以内的素材共用一个比例（小鸡看着就比母鸡小），大的各自撑满。
 * 宽高分开算：卡片底下让给了名字便签，放图的地方是横的，宽的素材（鱼、鱼竿）不用跟着正方形缩小
 */
export function sdvFrame(e: SdvEntry) {
  const { w, h } = e.box;
  const fw = Math.max(18, w + 2), fh = Math.max(18, h + 2);
  return cropBox(cropBox(e.pattern.grid, e.box), { x: -Math.floor((fw - w) / 2), y: -Math.floor((fh - h) / 2), w: fw, h: fh });
}
