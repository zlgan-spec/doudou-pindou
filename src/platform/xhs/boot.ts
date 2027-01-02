// 小工具版的启动：读平台存储、量安全区、看发笔记能不能用、补老内核的差异、设深浅色。做完才渲染页面。
// 问平台的每一步都限时、各管各的：接口在却一直不回话的客户端（没接全的系统、老版本）不能让页面永远停在转圈。
import { showNote } from './album';
import { markFlexGap } from './compat';
import { initStorage, unavailableKeys } from './kv';
import { initSafeArea } from './safeArea';
import { initSpread } from './spread';
import { mergeProgress, refreshProgress } from '../../ui/beadProgress';
import { mergeStored, refreshPatterns } from '../../ui/store';

// kv.ts 自己会在 3 秒内返回；这里再兜一层，防它出错或卡住
const STORAGE_WAIT_MS = 5000;
const WINDOW_WAIT_MS = 1500;
const PATTERNS = 'bead-patterns-v1';
const DRAFT = 'bead-draft';
const PROGRESS = 'bead-progress-v1';

/** 等 p；超时或出错返回 false，不再等（p 自己晚点做完也不拦它） */
export function settled(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), ms);
    p.then(() => { clearTimeout(timer); resolve(true); }, () => { clearTimeout(timer); resolve(false); });
  });
}

// 收藏没从平台读出来（kv.ts 会护住平台上的旧数据，这期间的改动只在内存里）：说一句，给个重试
function sayUnread(): void {
  showNote('收藏没读出来，这次的改动不会保存。', [{ label: '重试', run: () => window.location.reload() }]);
}

// 小工具不允许内联脚本：主题（深色 / 浅色）在渲染前设好，之后 App 跟着系统变
function applyTheme(): void {
  if (window.matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
}

export async function boot(): Promise<void> {
  let reminded = false;
  let progressReminded = false;
  const storageReady = Promise.resolve().then(() => initStorage({
    onUnavailable(keys) {
      if (keys.indexOf(PATTERNS) >= 0 || keys.indexOf(DRAFT) >= 0) sayUnread();
    },
    onWriteError(key) {
      if (unavailableKeys().indexOf(key) >= 0) {
        // 还没读出来的 key 每次改动都会走到这里：只在第一次动收藏时再提醒一遍，不跟着每一笔编辑弹
        if (key === PATTERNS && !reminded) { reminded = true; sayUnread(); }
        if (key === PROGRESS && !progressReminded) { progressReminded = true; showNote('开拼的进度还没读出来，现在标的可能存不下来。'); }
        return;
      }
      if (key === PATTERNS) showNote('收藏变更未保存。请先留在当前页面，存相册备份图纸。');
      if (key === DRAFT) showNote('草稿未保存。请先留在当前页面，存相册备份图纸。');
    },
    onRecovered(key) {
      if (key === PROGRESS) {
        refreshProgress();
        if (progressReminded) showNote('开拼的进度读出来了。');
        return;
      }
      if (key !== PATTERNS) return;
      refreshPatterns();
      showNote('收藏读出来了。');
    },
    // 没读出来的那段时间页面上改过：收藏和开拼进度按 id 并起来，两边的都留；别的 key（草稿、界面设置）用页面上现在的，页面上没有就留平台那份，不删
    merge(key, stored, current) {
      if (key === PATTERNS) return mergeStored(stored, current);
      if (key === PROGRESS) return mergeProgress(stored, current);
      return current == null ? stored : current;
    },
  }));
  // 窗口信息超时没关系：已经先按估计值留了位置，平台晚点回话照样生效
  const [stored] = await Promise.all([settled(storageReady, STORAGE_WAIT_MS), settled(Promise.resolve().then(initSafeArea), WINDOW_WAIT_MS)]);
  if (!stored) sayUnread();
  // 剩下几步出错就跳过那一步，照样把页面画出来
  for (const step of [initSpread, markFlexGap, applyTheme]) { // initSpread 只看发笔记的方法在不在，不等网络
    try { void step(); } catch { /* 这一步不做了 */ }
  }
}
