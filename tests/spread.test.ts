// 发笔记接口：预填文案守平台限制；接口不存在就不出入口。关注作者已不做（平台 2026-11-30 下线关注弹窗接口）
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Fake = Record<string, unknown>;
function install(miniTool: Fake, buildVersion = 9530001) {
  (globalThis as unknown as { window: unknown }).window = { xhs: { launchOptions: { miniToolEnv: { buildVersion } }, miniTool } };
}
const full = {
  writeTempFile: vi.fn((o: { data: string }) => Promise.resolve({ filePath: `/tmp/${o.data.length}.png` })),
  postNote: vi.fn((_o: unknown) => Promise.resolve({})),
  followAuthor: vi.fn(() => Promise.resolve({ follow_status: 1 })),
};

// initSpread 每次都从头判断，不用重置模块（重置了 kv 也会变成另一份）
const load = () => import('../src/platform/xhs/spread');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('预填的笔记文案', () => {
  it('标题不超过 20 字、正文不超过 1000 字，带出处和话题，不写原创、不放网址', async () => {
    const { NOTE_TITLE, NOTE_CONTENT } = await load();
    expect(NOTE_TITLE.length).toBeLessThanOrEqual(20);
    expect(NOTE_CONTENT.length).toBeLessThanOrEqual(1000);
    expect(NOTE_CONTENT).toContain('#拼豆图纸');
    expect(NOTE_CONTENT).toContain('#小红书小工具');
    expect(NOTE_CONTENT).toContain('#DouDou拼豆图纸');
    expect(NOTE_CONTENT).toContain('「DouDou 拼豆图纸」');
    expect(`${NOTE_TITLE}${NOTE_CONTENT}`).not.toMatch(/关注/);
    expect(`${NOTE_TITLE}${NOTE_CONTENT}`).not.toMatch(/原创|https?:|www\.|\.com|\.cn/i);
  });
});

describe('入口开不开', () => {
  it('不在小红书里：都没有', async () => {
    (globalThis as unknown as { window: unknown }).window = {};
    const m = await load();
    await m.initSpread();
    expect(m.afterSaveActions(['data:x'], () => {})).toEqual([]);
  });
  it('接口齐：只有发笔记，平台还留着 followAuthor 也不调', async () => {
    install(full);
    const m = await load();
    await m.initSpread();
    expect(m.afterSaveActions(['data:x'], () => {}).map(a => a.label)).toEqual(['发笔记']);
    expect(full.followAuthor).not.toHaveBeenCalled();
  });
  it('没有 postNote 就没有「发笔记」', async () => {
    const { postNote: _p, ...rest } = full;
    void _p;
    install(rest);
    const m = await load();
    await m.initSpread();
    expect(m.afterSaveActions(['data:x'], () => {})).toEqual([]);
  });
});

describe('发笔记', () => {
  it('9.62 起让平台在正文末尾署名；更早的版本、版本问不出来的不传', async () => {
    for (const [version, want] of [[9620001, 'template2'], [9619999, undefined], [0, undefined]] as const) {
      full.postNote.mockClear();
      install(full, version);
      const m = await load();
      await m.initSpread();
      m.afterSaveActions(['data:a'], () => {})[0].run();
      await vi.waitFor(() => expect(full.postNote).toHaveBeenCalledTimes(1));
      expect((full.postNote.mock.calls[0][0] as { mentionAuthor?: string }).mentionAuthor).toBe(want);
    }
  });
  it('每张图先 writeTempFile 换成路径再传给 postNote，最多 18 张；成功不说「已发布」', async () => {
    install(full);
    const m = await load();
    await m.initSpread();
    const said: string[] = [];
    const urls = Array.from({ length: 20 }, (_, i) => `data:image/png;base64,${'a'.repeat(i + 1)}`);
    m.afterSaveActions(urls, t => said.push(t))[0].run();
    await new Promise(r => setTimeout(r, 0));
    expect(full.writeTempFile).toHaveBeenCalledTimes(18);
    expect(full.postNote).toHaveBeenCalledTimes(1);
    const arg = full.postNote.mock.calls[0][0] as { title: string; content: string; pageType: string; mediaInfo: { image_resources: Array<{ url: string }> } };
    expect(arg.title).toBe(m.NOTE_TITLE);
    expect(arg.content).toBe(m.NOTE_CONTENT);
    expect(arg.pageType).toBe('photo_publish');
    expect(arg.mediaInfo.image_resources).toHaveLength(18);
    expect(arg.mediaInfo.image_resources[0].url).toMatch(/^\/tmp\//);
    expect(said).toEqual([]);
  });
  it('图可以点的那一刻才取：成品图后画好的也带得上', async () => {
    install(full);
    const m = await load();
    await m.initSpread();
    expect(m.noteAvailable()).toBe(true);
    let urls = ['data:sheet'];
    const action = m.afterSaveActions(() => urls, () => {})[0];
    urls = ['data:finished', 'data:sheet'];
    action.run();
    await new Promise(r => setTimeout(r, 0));
    expect(full.writeTempFile.mock.calls.map(c => c[0].data)).toEqual(['data:finished', 'data:sheet']);
    expect((full.postNote.mock.calls[0][0] as { mediaInfo: { image_resources: unknown[] } }).mediaInfo.image_resources).toHaveLength(2);
  });
  it('拉不起发布页时说原因；用户取消不说', async () => {
    install({ ...full, postNote: () => Promise.reject({ errMsg: 'postNote:fail no permission' }) });
    const m = await load();
    await m.initSpread();
    const said: string[] = [];
    m.afterSaveActions(['data:x'], t => said.push(t))[0].run();
    await new Promise(r => setTimeout(r, 0));
    expect(said).toEqual(['没能打开发布页（no permission）']);
    install({ ...full, postNote: () => Promise.reject({ errMsg: 'postNote:fail user cancel' }) });
    const m2 = await load();
    await m2.initSpread();
    const said2: string[] = [];
    m2.afterSaveActions(['data:x'], t => said2.push(t))[0].run();
    await new Promise(r => setTimeout(r, 0));
    expect(said2).toEqual([]);
  });
});

describe('存相册后说的话和发笔记带的图', () => {
  const album = () => import('../src/platform/xhs/album');
  const withAlbum = (extra: Fake = {}) => ({ ...full, saveImageToPhotosAlbum: vi.fn(() => Promise.resolve({})), ...extra });

  it('发笔记的顺序：成品图在前、图纸在后；存的是哪一种都一样', async () => {
    const { noteImages } = await album();
    const now = (fn: () => void) => fn();
    expect(noteImages(['sheet'], { kind: 'sheet', other: () => ['finished'] }, now)()).toEqual(['finished', 'sheet']);
    expect(noteImages(['finished'], { kind: 'finished', other: () => ['overview', 'A1', 'A2'] }, now)()).toEqual(['finished', 'overview', 'A1', 'A2']);
    expect(noteImages(['overview', 'A1'], { kind: 'sheet', other: () => ['finished'] }, now)()).toEqual(['finished', 'overview', 'A1']);
  });

  it('另一种图还没画好（或画不出来）就只发存的那几张，不等', async () => {
    const { noteImages } = await album();
    let run: (() => void) | null = null;
    const get = noteImages(['sheet'], { kind: 'sheet', other: () => ['finished'] }, fn => { run = fn; });
    expect(get()).toEqual(['sheet']);
    run!();
    expect(get()).toEqual(['finished', 'sheet']);
    expect(noteImages(['sheet'], { kind: 'sheet', other: () => { throw new Error('画布没了'); } }, fn => fn())()).toEqual(['sheet']);
    expect(noteImages(['a', 'b'], {})()).toEqual(['a', 'b']);
  });

  it('提示条写清存了什么：成品图 / 图纸；没说哪种、存了多张的照旧', async () => {
    install(withAlbum());
    const m = await load();
    await m.initSpread();
    const { saveDataUrls, onAlbumNote } = await album();
    const said: string[] = [];
    const off = onAlbumNote(n => said.push(n.text));
    expect(await saveDataUrls(['data:a'], { kind: 'finished' })).toBe(1);
    expect(await saveDataUrls(['data:a'], { kind: 'sheet' })).toBe(1);
    expect(await saveDataUrls(['data:a'])).toBe(1);
    expect(await saveDataUrls(['data:a', 'data:b'], { kind: 'sheet' })).toBe(2);
    expect(said).toEqual(['成品图已存到相册', '图纸已存到相册', '已保存到相册', '已保存 2 张到相册']);
    off();
  });

  it('存成功后点「发笔记」：成品图是存完才画的，不在保存那次点击里画', async () => {
    vi.useFakeTimers();
    const tool = withAlbum();
    install(tool);
    const m = await load();
    await m.initSpread();
    const { saveDataUrls, onAlbumNote } = await album();
    const other = vi.fn(() => ['data:finished']);
    let actions: { label: string; run: () => void }[] = [];
    const off = onAlbumNote(n => { actions = n.actions ?? []; });
    const saving = saveDataUrls(['data:sheet'], { kind: 'sheet', other });
    expect(other).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(await saving).toBe(1);
    expect(other).not.toHaveBeenCalled();
    expect(actions.map(a => a.label)).toEqual(['发笔记']);
    await vi.advanceTimersByTimeAsync(400);
    expect(other).toHaveBeenCalledTimes(1);
    tool.writeTempFile.mockClear();
    actions[0].run();
    await vi.advanceTimersByTimeAsync(0);
    expect(tool.writeTempFile.mock.calls.map(c => c[0].data)).toEqual(['data:finished', 'data:sheet']);
    off();
    vi.useRealTimers();
  });

  describe('相册不回话', () => {
    const never = () => new Promise<never>(() => {});

    it.each([
      ['写临时文件不回话', { writeTempFile: vi.fn(never) }],
      ['存相册不回话', { saveImageToPhotosAlbum: vi.fn(never) }],
    ])('%s：15 秒后不再等，返回 0 张，说一句「相册没有回应」（大图的按钮才恢复得了）', async (_name, broken) => {
      vi.useFakeTimers();
      install(withAlbum(broken));
      const { saveDataUrls, onAlbumNote, ALBUM_STUCK, ALBUM_WAIT_MS } = await album();
      const said: string[] = [];
      const off = onAlbumNote(n => said.push(n.text));
      let result: number | null = null;
      void saveDataUrls(['data:a'], { kind: 'sheet' }).then(n => { result = n; });
      await vi.advanceTimersByTimeAsync(ALBUM_WAIT_MS - 1);
      expect(result).toBeNull();
      expect(said).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(result).toBe(0);
      expect(said).toEqual([ALBUM_STUCK]);
      off();
      vi.useRealTimers();
    });

    it('预览窗用的 saveImages：返回 stuck，自己不弹提示条（预览窗里有一行字）', async () => {
      vi.useFakeTimers();
      install(withAlbum({ saveImageToPhotosAlbum: vi.fn(never) }));
      const { saveImages, onAlbumNote, ALBUM_WAIT_MS } = await album();
      const said: string[] = [];
      const off = onAlbumNote(n => said.push(n.text));
      const saving = saveImages(['data:a']);
      await vi.advanceTimersByTimeAsync(ALBUM_WAIT_MS);
      expect(await saving).toEqual({ saved: 0, stuck: true });
      expect(said).toEqual([]);
      off();
      vi.useRealTimers();
    });

    it('不再等之后平台才回话：照样说存好了', async () => {
      vi.useFakeTimers();
      let answer: (() => void) | null = null;
      install(withAlbum({ saveImageToPhotosAlbum: vi.fn(() => new Promise(resolve => { answer = () => resolve({}); })) }));
      const { saveDataUrls, onAlbumNote, ALBUM_STUCK, ALBUM_WAIT_MS } = await album();
      const said: string[] = [];
      const off = onAlbumNote(n => said.push(n.text));
      const saving = saveDataUrls(['data:a'], { kind: 'sheet' });
      await vi.advanceTimersByTimeAsync(ALBUM_WAIT_MS);
      expect(await saving).toBe(0);
      answer!();
      await vi.advanceTimersByTimeAsync(0);
      expect(said).toEqual([ALBUM_STUCK, '图纸已存到相册']);
      off();
      vi.useRealTimers();
    });

    it('张数多、每张都慢但都在动：不算没回应，全部存完', async () => {
      vi.useFakeTimers();
      const slow = () => new Promise(resolve => { setTimeout(() => resolve({}), 9000); });
      install(withAlbum({ saveImageToPhotosAlbum: vi.fn(slow) }));
      const { saveDataUrls, onAlbumNote } = await album();
      const said: string[] = [];
      const off = onAlbumNote(n => said.push(n.text));
      const saving = saveDataUrls(['data:a', 'data:b', 'data:c']);
      await vi.advanceTimersByTimeAsync(27000);
      expect(await saving).toBe(3);
      expect(said).toEqual(['已保存 3 张到相册']);
      off();
      vi.useRealTimers();
    });

    it('没有存相册接口：马上返回 0 张，说存不了', async () => {
      const { saveImageToPhotosAlbum: _s, ...rest } = withAlbum();
      void _s;
      install(rest);
      const { saveDataUrls, onAlbumNote, NO_ALBUM } = await album();
      const said: string[] = [];
      const off = onAlbumNote(n => said.push(n.text));
      expect(await saveDataUrls(['data:a'])).toBe(0);
      expect(said).toEqual([NO_ALBUM]);
      off();
    });
  });
});
