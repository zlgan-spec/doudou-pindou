// 网站版（默认构建，GitHub Pages）：浏览器什么都有。
// 存储 localStorage；保存图纸直接下载（分板打 zip）；抠图模型和出图都在 Worker 里跑；图纸库从 public/patterns/ 读；HEIC 浏览器解不了才用 heic2any 转。
import type { Grid } from '../../core/grid';
import type { RgbaImage } from '../../core/image';
import { generatePattern, generateRich, type PatternInput, type PatternOptions } from '../../core/pipeline';
import { KIND_NAME, kindOf } from '../saveKind';
import type { ExportImage, Note, Platform } from '../types';
import { arrowTabs } from './arrowTabs';
import { copy } from './copy';
import { makeZip } from './zip';

// 出图线程：起不来、出错或一直不回话，就退回在页面里算
let genWorker: Worker | null = null;
let genBroken = false;
let genId = 0;
// 正常一两秒出图，慢手机上的大图也就十来秒；这么久没回话多半是线程脚本卡在半路没下完，或者线程死了：
// 扔掉它，这次和以后都在页面里算。脚本下载失败、线程报错会直接触发 error，不用等到这里
const GENERATE_TIMEOUT_MS = 30_000;
function warmUp(): void {
  if (genBroken) return;
  try {
    genWorker ??= new Worker(new URL('../../workers/generate.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    genBroken = true;
  }
}
function generate(input: PatternInput, options: PatternOptions, rich: boolean): Promise<Grid> {
  warmUp();
  const run = () => (rich ? generateRich : generatePattern)(input, options);
  if (genBroken || !genWorker) return Promise.resolve().then(run);
  const w = genWorker;
  const id = ++genId;
  return new Promise((resolve, reject) => {
    let timer = 0;
    const done = () => {
      window.clearTimeout(timer);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', fallBack);
      w.removeEventListener('messageerror', fallBack);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.data.id !== id) return;
      done();
      if (event.data.grid) resolve(event.data.grid);
      else reject(new Error(event.data.message));
    };
    const fallBack = () => {
      done();
      genBroken = true;
      if (genWorker === w) { w.terminate(); genWorker = null; }
      resolve(Promise.resolve().then(run));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', fallBack);
    w.addEventListener('messageerror', fallBack);
    timer = window.setTimeout(fallBack, GENERATE_TIMEOUT_MS);
    w.postMessage({ id, input, options, rich });
  });
}

// 抠图模型（U²-Netp，onnxruntime-web）在另一个 Worker 里跑
let cutWorker: Worker | null = null;
let cutId = 0;
// 第一次要下载约 10MB 的模型，慢网络也给够时间；超过就当失败，换一个新的 Worker，下次重试从头来
const CUTOUT_TIMEOUT_MS = 90_000;
function cutoutModel(image: RgbaImage, onLoading: () => void): Promise<Float32Array> {
  cutWorker ??= new Worker(new URL('../../workers/cutout.worker.ts', import.meta.url), { type: 'module' });
  const id = ++cutId;
  const w = cutWorker;
  return new Promise((resolve, reject) => {
    let timer = 0;
    const finish = (error: Error | null, mask?: Float32Array) => {
      window.clearTimeout(timer);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onCrash);
      w.removeEventListener('messageerror', onCrash);
      if (error) {
        // Worker 崩了或卡住：扔掉它，下次用新的（模型加载状态也一起清掉）
        if (cutWorker === w) { w.terminate(); cutWorker = null; }
        reject(error);
      } else resolve(mask!);
    };
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.id !== id) return;
      if (msg.type === 'progress') {
        if (msg.phase === 'loading') onLoading();
        return;
      }
      if (msg.type === 'result') finish(null, new Float32Array(msg.mask));
      else finish(new Error(msg.message));
    };
    const onCrash = () => finish(new Error('抠图线程出错'));
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onCrash);
    w.addEventListener('messageerror', onCrash);
    timer = window.setTimeout(() => finish(new Error('抠图超时')), CUTOUT_TIMEOUT_MS);
    const pixels = image.data.slice().buffer;
    w.postMessage({ id, width: image.width, height: image.height, pixels, base: import.meta.env.BASE_URL }, [pixels]);
  });
}

function isHeic(file: File): boolean {
  return /\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type);
}

function dataUrlBytes(url: string): Uint8Array<ArrayBuffer> {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function download(blob: Blob, fileName: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// 下载完说一句存的是哪种图（成品图 / 图纸）：「看成品」开着时存的是成品图，免得用户以为拿到的是图纸
const noteListeners = new Set<(note: Note) => void>();

const storage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
  removeItem: (key: string) => localStorage.removeItem(key),
};

/** 首页图纸轨道用的那一小份图纸（构建时从图纸库里挑出来的，见 vite.config.ts 的 homeRailFile），读不到返回 null */
let railFetch: AbortController | null = null;
export const loadHomeRail = (): Promise<unknown> => {
  railFetch = new AbortController();
  return fetch(`${import.meta.env.BASE_URL}patterns/home.json`, { signal: railFetch.signal }).then(r => (r.ok ? r.json() : null));
};
/** 首页那一小份还没读完就离开首页了：停掉，网速让给接下来要读的（多半是整份图纸库） */
export const dropHomeRail = (): void => railFetch?.abort();

/**
 * 首页画好以后要不要先在空闲时把整份图纸库读起来（压缩后一兆多；读好了点进图纸库不用等）：
 * 浏览器说现在是 2G 那样的网速（读完要几分钟，还占着线路）就不提前读，等用户要进图纸库了才读。
 * 一般的慢网（浏览器报 3g）照样提前读：越慢越该趁用户还在看首页时读
 */
export const canWarmLibrary = (): boolean => {
  const c = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  return !(c && /2g/.test(c.effectiveType ?? ''));
};

export const platform: Platform = {
  id: 'web',
  caps: {
    themeToggle: true,
    externalLinks: true,
    backup: true,
  },
  fullscreen: {
    enter: () => document.documentElement.requestFullscreen?.().catch(() => { /* 不支持就只铺满窗口 */ }),
    exit: () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); },
  },
  copyText: text => navigator.clipboard.writeText(text),
  arrowTabs,
  copy,
  boot: () => Promise.resolve(), // 主题防闪烁由 vite.config.ts 注入的内联脚本在渲染前做
  storage,
  async decodeImage(file) {
    if (!isHeic(file)) return file;
    // 先让浏览器自己解（Safari 17 起认 HEIC）：解得了就不用下 1.3MB 的解码库
    try {
      (await createImageBitmap(file)).close();
      return file;
    } catch { /* 浏览器不认，换解码库 */ }
    const { default: heic2any } = await import('heic2any');
    const out = await heic2any({ blob: file, toType: 'image/png' });
    return Array.isArray(out) ? out[0] : out;
  },
  quickSave: null,
  cutoutModel,
  warmUp,
  generate,
  loadLibraryData: () => fetch(`${import.meta.env.BASE_URL}patterns/index.json`).then(r => (r.ok ? r.json() : null)),
  /** 下载的清晰度：小图放大画，大图按 1 倍，色号都看得清 */
  exportScale: grid => (grid.width > 104 ? 1 : grid.width > 80 ? 1.5 : 2),
  exportSheet(req) {
    // 让「正在下载」先显示出来再开始画（大图要一两秒）
    return new Promise<void>(resolve => {
      window.setTimeout(() => {
        try {
          const images: ExportImage[] = req.build(true);
          if (images.length === 1) download(new Blob([dataUrlBytes(images[0].url)], { type: 'image/png' }), req.fileName);
          else download(makeZip(images.map(i => ({ name: i.name, data: dataUrlBytes(i.url) }))), req.fileName.replace(/\.png$/, '.zip'));
          const kind = kindOf(req);
          if (kind) noteListeners.forEach(fn => fn({ text: `${KIND_NAME[kind]}已下载` }));
        } finally {
          resolve();
        }
      }, 30);
    });
  },
  onNote(fn) {
    noteListeners.add(fn);
    return () => { noteListeners.delete(fn); };
  },
  Host: null,
};
