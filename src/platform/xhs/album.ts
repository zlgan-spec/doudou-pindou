// 保存图纸到相册（小工具版）：小红书小工具不能下载文件，用平台的 writeTempFile + saveImageToPhotosAlbum（客户端 9.42+）。
// 平台要求「由用户主动操作（点击等）触发」：所以图在打开「存到相册」预览时就画好，
// 用户点按钮时 saveDataUrls 第一件事就是调平台接口，中间不等任何异步。
// 结果用底部提示条说一句；失败时带上平台返回的原因，方便真机排查。
// 全部存成功时提示条里带「发笔记」（能不能用由 spread.ts 判断）。
import { KIND_NAME, type SaveKind } from '../saveKind';
import type { Note, NoteAction } from '../types';
import { afterSaveActions, noteAvailable } from './spread';

interface MiniTool {
  writeTempFile?: (o: { data: string }) => Promise<{ filePath: string }>;
  saveImageToPhotosAlbum?: (o: { filePath: string }) => Promise<unknown>;
}

export type AlbumNote = Note;
const listeners = new Set<(note: AlbumNote) => void>();
// 页面还没画出来时（启动阶段）说的话先留着，等 App 订阅了再给
let early: AlbumNote | null = null;
/** App 订阅提示条 */
export function onAlbumNote(fn: (note: AlbumNote) => void): () => void {
  listeners.add(fn);
  if (early) {
    const note = early;
    early = null;
    // 晚一拍再给：App 刚挂上时会把提示条清一次（换页就收起），同步给会被它清掉
    setTimeout(() => { if (listeners.has(fn)) fn(note); }, 0);
  }
  return () => { listeners.delete(fn); };
}
export function showNote(text: string, actions?: NoteAction[]): void {
  if (!listeners.size) { early = { text, actions }; return; }
  listeners.forEach(fn => fn({ text, actions }));
}

function miniTool(): MiniTool | null {
  try {
    const xhs = (window as unknown as { xhs?: { miniTool?: MiniTool } }).xhs;
    return (xhs && xhs.miniTool) || null;
  } catch {
    return null; // 平台对象还没准备好、一读就报错：当作没有
  }
}

function reason(e: unknown): string {
  const m = e && typeof e === 'object' && 'errMsg' in e ? String((e as { errMsg: unknown }).errMsg) : e instanceof Error ? e.message : String(e);
  return m.replace(/^\w+:fail\s*/, '').slice(0, 60) || '未知原因';
}

/** 存相册的接口不在（客户端太旧、这个系统的小红书还没接、普通浏览器里预览）时说的话：给两条出路 */
export const NO_ALBUM = '这里存不了相册。把小红书更新到最新版再试，或先截图。';

/** 能不能存相册（平台接口不在就不能） */
export function albumAvailable(): boolean {
  const mt = miniTool();
  return !!mt && typeof mt.writeTempFile === 'function' && typeof mt.saveImageToPhotosAlbum === 'function';
}

/** 存的是哪种图、发笔记时另带哪种图（见 saveKind.ts） */
export interface SaveMeta {
  kind?: SaveKind;
  other?: () => string[];
}

/**
 * 发笔记带哪几张：成品图在前（好看），图纸在后（有用）。
 * 另一种图在存成功后的空闲里画；点「发笔记」时还没画好就只发存的那几张，不让这次点击等（平台要求点击里直接调接口）
 */
export function noteImages(saved: string[], meta: SaveMeta, later: (fn: () => void) => void = fn => { setTimeout(fn, 300); }): () => string[] {
  let extra: string[] = [];
  const other = meta.other;
  if (other) later(() => { try { extra = other(); } catch { /* 画不出来就不带 */ } });
  return () => (meta.kind === 'finished' ? [...saved, ...extra] : [...extra, ...saved]);
}

/** 平台这么久没回话就不再等：按钮要能恢复，不能一直转圈 */
export const ALBUM_WAIT_MS = 15000;
export const ALBUM_STUCK = '相册没有回应，可以再点一次试试';

/** saved：到返回时存成功的张数。stuck：平台一直没回话，没等完就返回了 */
export interface SaveResult {
  saved: number;
  stuck: boolean;
}

/**
 * 存一张或几张（大图分板时一块板一张）。必须在点击事件里同步调用。
 * 平台每一步最多等 ALBUM_WAIT_MS，到点先返回（stuck），不拦那次调用：它晚点有了结果，照样用提示条说一句
 */
export function saveImages(urls: string[], meta: SaveMeta = {}): Promise<SaveResult> {
  const mt = miniTool();
  if (!mt || typeof mt.writeTempFile !== 'function' || typeof mt.saveImageToPhotosAlbum !== 'function') {
    showNote(NO_ALBUM);
    return Promise.resolve({ saved: 0, stuck: false });
  }
  const write = mt.writeTempFile.bind(mt);
  const save = mt.saveImageToPhotosAlbum.bind(mt);
  // 先把所有临时文件都开始写（第一张在点击里立刻发出），再按顺序存进相册
  const files = urls.map(data => write({ data }));
  let saved = 0;
  let failure = '';
  return new Promise<SaveResult>(resolve => {
    let timer = 0;
    const giveUp = () => resolve({ saved, stuck: true });
    // 每做完一步重新计时：张数多的时候总时间可以长，但不能有哪一步一直没动静
    const moved = () => {
      clearTimeout(timer);
      timer = setTimeout(giveUp, ALBUM_WAIT_MS) as unknown as number;
    };
    moved();
    const run = files.reduce<Promise<void>>((prev, file) => prev.then(async () => {
      if (failure) return;
      try {
        const { filePath } = await file;
        moved();
        await save({ filePath });
        moved();
        saved++;
      } catch (e) {
        failure = reason(e);
      }
    }), Promise.resolve());
    void run.then(() => {
      clearTimeout(timer);
      if (saved === urls.length) {
        const done = urls.length > 1 ? `已保存 ${saved} 张到相册` : meta.kind ? `${KIND_NAME[meta.kind]}已存到相册` : '已保存到相册';
        showNote(done, afterSaveActions(noteAvailable() ? noteImages(urls, meta) : urls, showNote));
      }
      else if (/auth|权限|deny|denied/i.test(failure)) showNote('没有相册权限：请在手机设置里允许小红书访问相册后再试');
      else if (saved) showNote(`保存了 ${saved} 张，还有 ${urls.length - saved} 张没存进相册（${failure}）`);
      else showNote(`没能保存到相册（${failure}）`);
      resolve({ saved, stuck: false });
    });
  });
}

/** 一键存相册（大图、材料清单）：没有预览窗，平台没回话用提示条说。返回存成功的张数 */
export function saveDataUrls(urls: string[], meta: SaveMeta = {}): Promise<number> {
  return saveImages(urls, meta).then(r => {
    if (r.stuck) showNote(ALBUM_STUCK);
    return r.saved;
  });
}
