// 小红书小工具版（vite build --mode xhs）。容器的限制见官方能力清单：
// 禁 WebAssembly（没有抠图模型）、Worker 要客户端 9.53+ 且只收包内经典脚本（这里不用，出图在页面里算）、禁 fetch（图纸库打进包里）、
// 禁文件下载（存相册）、localStorage 不保证（用平台存储）、禁剪贴板 / 外链 / 全屏、沉浸式全屏要给状态栏和小红书按钮让位。
// 官方支持 Android 10+ / iOS 18.4+，安卓产物仍要兼容 Chrome / WebView 61；别的系统（比如鸿蒙）官方没说，所以每个平台接口都先看在不在、调用都限时。
import './polyfills';
import type { Grid } from '../../core/grid';
import { generatePattern, generateRich, type PatternInput, type PatternOptions } from '../../core/pipeline';
import { afterPaint } from '../../ui/paint';
import { sheetLayout } from '../../render/sheet';
import type { Platform } from '../types';
import libraryData from 'virtual:library-data';
import { LIBRARY_GLOBAL, parseChunks } from '../../ui/libraryPack';
import { onAlbumNote, saveDataUrls } from './album';
import { boot } from './boot';
import { copy } from './copy';
import { ExportHost, openExport } from './ExportSheet';
import { kv } from './kv';

// 图纸库：图纸本身由 index.html 里排在启动脚本前面的几个脚本带进来（紧凑写法，见 ui/libraryPack.ts），这里只有系列清单、段数和首页要摆的那几张的 id。
// 用到时才读：首页只取它要摆的几十张，进了图纸库取全部（紧凑写法原样交给 ui/library.ts 去读，读好的图纸库由它记着）
const packed = libraryData as { v: unknown; series: unknown; chunks: number; home: { series: unknown; head: string[]; tail: string[]; ids: string[] } | null };
const carried = (): unknown => (window as unknown as Record<string, unknown>)[LIBRARY_GLOBAL];
const loadLibraryData = (): Promise<unknown> => afterPaint().then(() => { // 先让「正在读取」画出来再读
  const patterns = parseChunks(carried(), packed.chunks);
  return patterns && { v: packed.v, series: packed.series, patterns };
});
/** 首页画好以后要不要先在空闲时把整份图纸库读起来：图纸库就在包里，读它不花流量，总是可以 */
export const canWarmLibrary = (): boolean => true;
/** 首页图纸轨道用的那几十张（格式同网站版的 patterns/home.json），读不到返回 null */
export const loadHomeRail = (): Promise<unknown> => Promise.resolve().then(() => {
  const home = packed.home;
  const all = home && parseChunks(carried(), packed.chunks);
  if (!home || !all) return null;
  const byId: Record<string, unknown> = {};
  for (const p of all) byId[String(p.id)] = p;
  return { series: home.series, head: home.head, tail: home.tail, patterns: home.ids.map(id => byId[id]).filter(Boolean) };
});
/** 包里的东西一读就有，没有要停的 */
export const dropHomeRail = (): void => {};

export const platform: Platform = {
  id: 'xhs',
  caps: {
    themeToggle: false,
    externalLinks: false,
    backup: false,
  },
  // 全屏由小红书容器管；剪贴板容器不开放；手机没有键盘
  fullscreen: null,
  copyText: null,
  arrowTabs: null,
  copy,
  boot,
  storage: kv,
  // 不带 HEIC 解码库：小红书的选图器交过来的一般已是 JPG / PNG；万一还是 HEIC，交给系统解码，解不了就报错
  decodeImage: file => Promise.resolve(file),
  cutoutModel: null,
  warmUp() {},
  // 出图在页面里算（小工具里用不了 Web Worker）：先等转圈画到屏幕上再算，不然用户只看到页面卡住
  generate(input: PatternInput, options: PatternOptions, rich: boolean): Promise<Grid> {
    return afterPaint().then(() => (rich ? generateRich : generatePattern)(input, options));
  },
  loadLibraryData,
  /** 存相册的清晰度：长边约 2400 像素（手机相册放大看色号够清楚；再大手机上编码要好几秒） */
  exportScale(grid: Grid): number {
    const L = sheetLayout(grid);
    return Math.min(2, 2400 / Math.max(L.width, L.height));
  },
  quickSave: (urls, meta) => saveDataUrls(urls, meta),
  exportSheet(req) {
    openExport(req);
    return Promise.resolve();
  },
  onNote: onAlbumNote,
  Host: ExportHost,
};
