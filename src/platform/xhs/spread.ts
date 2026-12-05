// 帮账号拉人的平台接口（小工具版）：发笔记 postNote（§3.3）。先探测方法存在，没有就当没有：入口不出现、不报错。
// 分享不做：容器右上角自带分享按钮（getWindowInfo.menuButtons.share），2026-11-09 真机确认后删掉。
// 关注作者不做：平台 2026-11-30 下线了拉起关注弹窗的接口，容器右上角「···」里有常驻关注入口。
import type { NoteAction } from '../types';

interface MiniTool {
  writeTempFile?: (o: { data: string }) => Promise<{ filePath: string }>;
  postNote?: (o: { title?: string; content?: string; pageType?: string; mediaInfo: { image_resources: Array<{ url: string }> } }) => Promise<unknown>;
}

/** 预填的笔记标题（平台上限 20 字）和正文（上限 1000 字）。不写「原创」（用户的原图可能是别人的）、不放网址。
 *  出处写成站内的小工具名和自己的话题（用户发的笔记都聚到 #DouDou拼豆图纸 下），不叫人关注：用户自己的笔记里像广告，会被删 */
export const NOTE_TITLE = '我的拼豆图纸（DouDou 一键生成）';
export const NOTE_CONTENT = '用小红书小工具「DouDou 拼豆图纸」做的～\n图片一键转图纸，色号都标好了，照着拼就行\n想要同款就搜「DouDou 拼豆图纸」\n#拼豆图纸 #小红书小工具 #DouDou拼豆图纸 #拼豆';
const MAX_IMAGES = 18;

let noteOn = false;

function miniTool(): MiniTool | null {
  const xhs = (window as unknown as { xhs?: { miniTool?: MiniTool } }).xhs;
  return (xhs && xhs.miniTool) || null;
}

function reason(e: unknown): string {
  const m = e && typeof e === 'object' && 'errMsg' in e ? String((e as { errMsg: unknown }).errMsg) : e instanceof Error ? e.message : String(e);
  return m.replace(/^\w+:fail\s*/, '').slice(0, 60) || '未知原因';
}

/** 启动时调一次：看发笔记要的两个方法在不在 */
export async function initSpread(): Promise<void> {
  const mt = miniTool();
  noteOn = !!mt && typeof mt.postNote === 'function' && typeof mt.writeTempFile === 'function';
}

/** 存相册成功后提示条里的按钮：发笔记。say 是提示条 */
export function afterSaveActions(urls: string[], say: (text: string) => void): NoteAction[] {
  return noteOn ? [{ label: '发笔记', run: () => postNote(urls, say) }] : [];
}

// 和存相册一样：点击里就开始写临时文件，写完立刻拉发布页，中间不等别的
function postNote(urls: string[], say: (text: string) => void): void {
  const mt = miniTool();
  if (!mt || typeof mt.postNote !== 'function' || typeof mt.writeTempFile !== 'function') return;
  const write = mt.writeTempFile.bind(mt);
  const post = mt.postNote.bind(mt);
  Promise.all(urls.slice(0, MAX_IMAGES).map(data => write({ data })))
    .then(files => post({ title: NOTE_TITLE, content: NOTE_CONTENT, pageType: 'photo_publish', mediaInfo: { image_resources: files.map(f => ({ url: f.filePath })) } }))
    .then(() => { /* 成功只代表发布页被拉起、用户点了发布，审核结果这里不知道：不说「已发布」 */ })
    .catch(e => { if (!/cancel|取消/i.test(reason(e))) say(`没能打开发布页（${reason(e)}）`); });
}
