// 豆图生成：先选豆板尺寸 → 传图自动生成 → 调背景 → 编辑 → 导出。
// 第一次打开是尺寸 + 上传区；传图后是图纸和色号清单，移除背景在工具栏的开关里。换图用顶上的「换图」，换尺寸用右下角的「换尺寸」。
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { MAX_CUSTOM_SIDE, SIZES, boardFor, tierFor, type SizeId, type StyleId } from '../core/config';
import { mirrorGrid, startHistory, type History } from '../core/edit';
import { beadCount, contentBounds, legendOf, type Grid } from '../core/grid';
import type { Mask } from '../core/image';
import type { Reference } from './Editor';
import type { RgbaImage } from '../core/image';
import { resolveKind, trimClear, trimForEnlarge, type PatternInput, type PatternOptions } from '../core/pipeline';
import { recommendSize } from '../core/recommend';
import { cutout, type CutoutResult } from './cutout';
import { generateInBackground, warmUp } from './generate';
import { Editor, type Doc } from './Editor';
import { UploadCard } from './Upload';
import { DEFAULT_SIZING, SizePicker, modeLabel, type Sizing } from './SizePicker';
import { readPattern } from './pngData';
import { loadLibrary, refUrl } from './library';
import { clearDraft, loadDraft, saveDraft, type Draft } from './draft';
import { FileTooLargeError, isHeic, loadImage, MAX_FILE_BYTES, readBundledImage, tooManyPixels } from './loadImage';
import { askCrop, type CropRect } from './Cropper';
import { platform } from '@platform';
import { imageFromPaste } from './paste';
import { loadProgress, saveProgress } from './beadProgress';
import { createPattern, deletePattern, getPattern, listPatterns, subscribe, updatePattern, type PatternEntry } from './store';

interface Source {
  image: RgbaImage;
  previewUrl: string;
  name: string;
  pixelArt: { cols: number; rows: number } | null;
  original: RgbaImage;
}

interface Props {
  /** 从"我的收藏"或图纸库打开的那一份；换一份就换 key 重新挂载 */
  opened: PatternEntry | null;
  /** 首页上传的图片：带编号，同一张图传两次也会重新处理 */
  incoming?: { file: File; n: number } | null;
  /** 当前是不是在做豆图页（页面一直挂着，切走时顶栏不显示这页的按钮） */
  active?: boolean;
}

const TOO_LARGE = '图片太大（超过 30MB 或像素太多），先压缩一下或截个图再传';

/** 原图里拿去出图的那块（主体蒙版或不透明区域的外框），按比例记，方便叠到任意尺寸的预览图上 */
function subjectCrop(image: RgbaImage, mask: Mask | null): Reference['crop'] {
  const { width: w, height: h } = image;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if ((mask ? mask.data[i] : image.data[i * 4 + 3] / 255) < 0.5) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x + 1 > x1) x1 = x + 1;
      if (y + 1 > y1) y1 = y + 1;
    }
  }
  if (x1 <= x0) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h };
}

export function Generator({ opened, incoming = null, active = true }: Props) {
  const [source, setSource] = useState<Source | null>(null);
  const [sizing, setSizing] = useState<Sizing>(opened ? { ...DEFAULT_SIZING, mode: opened.size } : DEFAULT_SIZING);
  const [style, setStyle] = useState<StyleId>(opened?.style ?? 'sticker'); // 界面上不再让用户选，默认贴纸风；拖回的 PNG 沿用它存的风格
  const [removeBg, setRemoveBg] = useState(false); // 默认保留背景，用户勾选才抠图
  const [history, setHistory] = useState<History<Doc> | null>(() => (opened ? startHistory({ grid: opened.grid, mirrored: opened.mirrored, cardLayer: opened.cardLayer }) : null));
  // 像素画比所选豆板大、已缩小转换时：告诉用户原样 1:1 要多大的豆板，一点就换
  const [fitHint, setFitHint] = useState<{ cols: number; rows: number; need: SizeId | null } | null>(null);
  const [status, setStatus] = useState<string>(''); // 只放需要用户知道的一句话，生成成功本身不用说
  const [progress, setProgress] = useState<string>(''); // 生成中的进度，结束即清空
  const [error, setError] = useState<string>('');
  // 建议类提示（抠图没找到主体、图太扁、像素画太大）在底部提示条里停 8 秒就收起；出错和进度不自动收
  useEffect(() => {
    if (!status && !fitHint) return;
    const t = window.setTimeout(() => { setStatus(''); setFitHint(null); }, 8000);
    return () => window.clearTimeout(t);
  }, [status, fitHint]);
  const [busy, setBusy] = useState(false);
  // 抠图等了 20 秒还没好（多半是第一次下载模型、网慢）：提示条里给一个「先不抠图」
  const [slowCut, setSlowCut] = useState(false);
  const cut = useRef<{ for: RgbaImage; result: CutoutResult } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [genId, setGenId] = useState(0); // 每次重新生成，编辑器的工具状态重置
  const [fullBoard, setFullBoard] = useState(opened?.fullBoard ?? false); // 保留背景的照片占满整块板，检查时不看安全边距
  // 原图对照：生成时记下原图的哪一块对应图纸的哪一块
  const [reference, setReference] = useState<Reference | null>(null);
  // 图纸库的图纸（拿去改、收藏后再打开、接着改草稿）带着原图：原图整张对应打开时图纸里有豆子的那块
  const [libRef, setLibRef] = useState<{ name: string; grid: Grid } | null>(() => (opened?.ref ? { name: opened.ref, grid: opened.grid } : null));
  // 以前收藏的图纸库图纸没记原图：按图纸库 id 去图纸库里找（只用来显示，不改写收藏）
  useEffect(() => {
    if (!opened?.libId || opened.ref) return;
    let live = true;
    const req = requestId.current; // 查到之前已经换了图就不要了
    loadLibrary().then(lib => {
      const ref = lib.patterns.find(p => p.id === opened.libId)?.ref;
      if (live && ref && req === requestId.current) setLibRef(r => r ?? { name: ref, grid: opened.grid });
    }, () => {});
    return () => { live = false; };
  }, [opened]);
  const libReference = useMemo((): Reference | null => {
    const box = libRef && contentBounds(libRef.grid);
    return libRef && box ? { url: refUrl(libRef.name), crop: { x: 0, y: 0, w: 1, h: 1 }, box } : null;
  }, [libRef]);
  // 首页拖进来、粘贴的图：等这一页换成开始页（旧图纸收走）后直接进裁剪，只点一次「生成图纸」
  const [pending, setPending] = useState<File | null>(null);
  // 照片出的图不够像时提一句「提示词」：同一张原图只提一次，提示条被别的话占着就等空了再出
  const [photoHint, setPhotoHint] = useState(false);
  const hinted = useRef<Source | null>(null);
  // 当前图纸在"我的收藏"里的 id：只有用户点了收藏才有；收藏后的编辑自动跟着存
  const [patternId, setPatternId] = useState<string | null>(opened?.id || null); // 图纸库打开的 id 为空：还没收藏
  const [docName, setDocName] = useState(opened?.name && opened.name !== '未命名' ? opened.name : ''); // 空 = 还没起名，不用文件名
  // 从图纸库打开时的原样：没改过就还是图纸库那张
  const libOriginal = useRef(opened && !opened.id && opened.libId ? history?.present : undefined);
  // 收藏时带上的图纸库编号和标签；换成别的图就不是那张了
  const libMeta = useRef(opened ? { tags: opened.tags, libId: opened.libId } : null);
  const stage = useRef<HTMLElement>(null);
  useEffect(warmUp, []);

  // 出图、颜色数量拉杆换出来的图都记在这里（拉杆不算手改）：当前图在里面，换尺寸 / 风格时就不用问「会丢掉你改过的内容」
  const historyNow = useRef(history);
  historyNow.current = history;
  // 「看成品」开着时换尺寸、重新生成：编辑器会重建，预览要接着开着
  const finishedPreview = useState(false);
  const cleanGrids = useRef(new WeakSet<Grid>());
  const edited = !!history && history.past.length > 0 && !cleanGrids.current.has(history.present.grid);
  // 没有原图、只有图纸：从「我的收藏」、图纸库打开的，草稿，或拖回来的本站图纸 PNG。换尺寸要先补选原图
  const fromStore = !source && !!history;

  // 手机上编辑器是一屏放下的：生成完回到页面顶部，不往下滚（往下滚会把顶部顶到状态栏和小红书按钮下面）
  useEffect(() => {
    if (genId === 0 || !window.matchMedia('(max-width: 860px)').matches) return;
    window.scrollTo(0, 0);
  }, [genId]);

  // 没收藏的图纸自动存成草稿（只存一张），刷新、关页面再回来能接着改；收藏后改动跟着收藏存，草稿就不要了
  // 等着存的草稿 / 收藏（防抖中），关页面时马上存
  const pendingDraft = useRef<(() => void) | null>(null);
  const pendingStore = useRef<(() => void) | null>(null);
  const [draftOffer, setDraftOffer] = useState<Draft | null>(() => (opened || incoming ? null : loadDraft()));
  useEffect(() => {
    if (!history) return;
    if (patternId) return clearDraft();
    // 图纸库原样打开、还没动过的不算草稿：再去图纸库点别的，不用问「会被替换」（打开它时已经确认过替换旧草稿）
    if (libOriginal.current && history.present === libOriginal.current) return clearDraft();
    const doc = history.present;
    const save = () => {
      pendingDraft.current = null;
      saveDraft({ name: docName.trim() || '未命名', size: boardFor(doc.grid.width, doc.grid.height) ?? 'large', style, fullBoard, mirrored: doc.mirrored, grid: doc.grid, cardLayer: doc.cardLayer, ...(libRef ? { ref: libRef.name } : {}) });
    };
    pendingDraft.current = save;
    const timer = window.setTimeout(save, 800);
    return () => {
      window.clearTimeout(timer);
      pendingDraft.current = null;
    };
  }, [history, patternId, docName, style, fullBoard, libRef]);
  // 刷新、关页面、切到后台时，还没到点的那次保存马上存，刚改的一笔不丢
  useEffect(() => {
    const flush = () => {
      pendingDraft.current?.();
      pendingStore.current?.();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  const resumeDraft = (d: Draft) => {
    requestId.current++;
    shownOptions.current = lastOptions.current = { sizing: { ...sizing, mode: d.size }, style: d.style, removeBg };
    setSource(null);
    setSizing(v => ({ ...v, mode: d.size }));
    setStyle(d.style);
    setFullBoard(d.fullBoard);
    setDocName(d.name === '未命名' ? '' : d.name);
    setPatternId(null);
    setHistory(startHistory({ grid: d.grid, mirrored: d.mirrored, cardLayer: d.cardLayer }));
    setLibRef(d.ref ? { name: d.ref, grid: d.grid } : null);
    setGenId(n => n + 1);
    setDraftOffer(null);
  };

  // 编辑后自动存回"我的收藏"（稍等半秒合并连续的笔画）
  useEffect(() => {
    if (!history || !patternId) return;
    const doc = history.present;
    const save = () => {
      pendingStore.current = null;
      // 尺寸、占满整板也跟着存：收藏后换豆板重新生成，收藏里是新的这份
      const ok = updatePattern(patternId, { grid: doc.grid, mirrored: doc.mirrored, name: docName.trim() || '未命名', size: boardFor(doc.grid.width, doc.grid.height) ?? 'large', fullBoard, cardLayer: doc.cardLayer });
      setError(ok ? '' : platform.copy.storageFull('刚才的修改没存进收藏'));
    };
    pendingStore.current = save;
    const timer = window.setTimeout(save, 500);
    return () => {
      window.clearTimeout(timer);
      pendingStore.current = null;
    };
  }, [history, patternId, docName, fullBoard]);

  // 从图纸库打开、之前已经收藏过的：图纸没改时按钮显示「已收藏」，点了是取消那份收藏；
  // 改过就是新的一份，按钮回到「收藏」，点了另存一份，不覆盖收藏里那份（那份可能是之前改过的）
  const findLibStarred = () => (opened?.libId ? listPatterns().find(e => e.libId === opened.libId) : undefined);
  const [libStarred, setLibStarred] = useState(() => !!libOriginal.current && !!findLibStarred());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => (libOriginal.current ? subscribe(() => setLibStarred(!!findLibStarred())) : undefined), []);
  const showLibStarred = !patternId && libStarred && !!history && history.present === libOriginal.current;

  // 在"我的收藏"页改了收藏 / 删除，这边同步
  // 在收藏页取消了收藏就断开；点了「撤销」、这边还是那张图纸，就接回去，之后的修改和进度照旧存进收藏。
  // 导入备份带回来的不接：那是文件里的内容，接上就会被这边的图纸盖掉
  const lost = useRef<{ id: string; genId: number } | null>(null);
  useEffect(() => subscribe(restored => {
    if (patternId) {
      if (getPattern(patternId)) return;
      lost.current = { id: patternId, genId };
      setPatternId(null);
    } else if (lost.current && getPattern(lost.current.id)) {
      if (restored && lost.current.genId === genId) setPatternId(lost.current.id);
      lost.current = null;
    }
  }), [patternId, genId]);

  const savedId = useRef(patternId);
  savedId.current = patternId;

  // 每次生成有一个编号：生成中换了图或改了选项，旧结果回来时直接丢掉
  const requestId = useRef(0);

  // 最近一次生成用的输入：「颜色数量」往右拉时拿它按更高的上限重新生成，并先算出原图最多能出几色
  const lastInput = useRef<{ input: PatternInput; options: PatternOptions } | null>(null);
  // 「颜色数量」往右加色用的多色版：第一次点开时在后台用原图按尽量多的颜色生成一份，之后往右拖就从它合并到想要的色数，不用每次重新生成
  const [rich, setRich] = useState<{ genId: number; grid: Grid } | null>(null);
  const [baseColors, setBaseColors] = useState(0); // 刚生成时的色数：滑块以它为中心
  // 多色版（往右加颜色时用）：用到时才算，算一次记住。小工具里出图在主线程上、要卡将近一秒，所以不再一打开「颜色数量」就算
  const richJob = useRef<{ genId: number; job: Promise<Grid> } | null>(null);
  const requestRich = (): Promise<Grid> => {
    const last = lastInput.current;
    if (!last) return Promise.reject(new Error('没有原图'));
    if (richJob.current?.genId === genId) return richJob.current.job;
    const at = genId;
    const job = generateInBackground(last.input, last.options, true).then(grid => { setRich({ genId: at, grid }); return grid; });
    job.catch(() => { if (richJob.current?.job === job) richJob.current = null; });
    richJob.current = { genId: at, job };
    return job;
  };

  // 「颜色数量」往左：用原图按 n 色重新出图（平滑力度跟着加大）
  const fewerColors = (n: number, smooth: number) => {
    const last = lastInput.current!;
    return generateInBackground(last.input, { ...last.options, maxColors: n, smooth });
  };

  // 正在跑的那次生成。explicit = 刚选的图（换图、补选原图），原图和尺寸等生成好了才一起换上；否则是改选项触发的重新生成
  const job = useRef<{ src: Source; sz: Sizing; style: StyleId; again: boolean; explicit: boolean } | null>(null);
  const [resizing, setResizing] = useState(false); // 改选项触发的重新生成：尺寸还能接着点，以最后一次为准
  // 眼前这张图纸是按什么选项出的：生成失败时选项退回它，图纸和选中的尺寸对得上
  const shownOptions = useRef({ sizing, style, removeBg });

  // again = 同一张图纸换尺寸 / 抠图重新生成：名字和收藏都留着（收藏跟着换成新生成的）
  const generate = useCallback(async (src: Source, sz: Sizing, styleId: StyleId, bg: boolean, again = false, explicit = false): Promise<void> => {
    const id = ++requestId.current;
    job.current = { src, sz, style: styleId, again, explicit };
    setResizing(!explicit);
    setBusy(true);
    setError('');
    setFitHint(null);
    setSlowCut(false);
    // 没生成出来：旧图纸留着，选项退回旧图纸的（开始页上还没有图纸，选好的尺寸不动）
    const fail = (message: string) => {
      setError(message);
      if (!historyNow.current) return;
      lastOptions.current = shownOptions.current;
      setSizing(shownOptions.current.sizing);
      setStyle(shownOptions.current.style);
      setRemoveBg(shownOptions.current.removeBg);
    };
    if (!again) setPhotoHint(false); // 换了一张图：上一张的提示不留
    try {
      // 自定义：图案放进宽 × 高；自适应的像素画按 1:1（最大到自定义上限）；其余按选的豆板
      const cells = trimClear(src.image);
      const pa = src.pixelArt && { cols: cells.width, rows: cells.height };
      const fit = sz.mode === 'custom' ? { w: sz.w, h: sz.h }
        : sz.mode === 'auto' && pa ? { w: Math.min(pa.cols, MAX_CUSTOM_SIDE), h: Math.min(pa.rows, MAX_CUSTOM_SIDE) }
        : undefined;
      // 像素画的格数比豆板能放的还多：不再对半缩（细节会丢一半），改用原图按普通图缩到豆板放得下，并提示换大一号能 1:1
      const limit = fit ?? (sz.mode !== 'auto' && sz.mode !== 'custom' ? { w: SIZES[sz.mode].board, h: SIZES[sz.mode].board } : null);
      const tooBig = !!pa && !!limit && (pa.cols > limit.w || pa.rows > limit.h);
      const image = tooBig ? src.original : src.image;
      const pixelArt = !!src.pixelArt && !tooBig;
      let mask = null;
      let note = '';
      if (bg) {
        if (cut.current?.for !== image) {
          setProgress('正在识别主体…');
          const slow = window.setTimeout(() => { if (id === requestId.current) setSlowCut(true); }, 20000);
          let result: CutoutResult;
          try {
            result = await cutout(image, () => setProgress(platform.copy.cutoutLoading), { allowModel: !!platform.cutoutModel && !pixelArt });
          } finally {
            window.clearTimeout(slow);
          }
          if (id !== requestId.current) return;
          setSlowCut(false);
          // 加载出错、超时的不记住：关掉再打开「移除背景」会重新试；没认出主体、这里抠不了的记住，不白跑
          cut.current = result.failure === 'error' ? null : { for: image, result };
          if (result.failure === 'error') { mask = null; note = platform.copy.cutoutError; }
        }
        if (cut.current?.for === image) {
          mask = cut.current.result.mask;
          const f = cut.current.result.failure;
          if (f) note = f === 'unsupported' ? platform.copy.cutoutUnsupported : platform.copy.cutoutFailed;
        }
      }
      setProgress('正在生成图纸…');
      await new Promise(r => setTimeout(r, 0));
      const kind = resolveKind({ image, mask, pixelArt });
      // 自适应（非像素画）：按图里细节能保住多少，挑能保住细节的最小一块板
      // 带描边的图：推荐里带着按线宽算的格数（描边正好落在整格上），自适应时照它出
      const rec = !fit && (sz.mode === 'auto' || sz.mode === 'custom') ? recommendSize(image, mask, kind, null) : null;
      const useFit = fit ?? (sz.mode === 'auto' ? rec?.fit : undefined);
      const sizeId: SizeId = useFit ? tierFor(useFit.w, useFit.h) : rec ? rec.size : sz.mode as SizeId;
      // 像素画选了固定豆板或自定义宽高：整数倍放大到放得下的最大，不然同一张图换块大板就缩成一小块
      const options: PatternOptions = { size: sizeId, style: styleId, fit: useFit, enlarge: pixelArt && sz.mode !== 'auto' };
      const board = useFit ?? { w: SIZES[sizeId].board, h: SIZES[sizeId].board };
      const clear = trimClear(image);
      // 保留背景的像素画：裁掉一圈白底就能多放大一倍的，裁
      const tight = options.enlarge ? trimForEnlarge(clear, board.w, board.h) : { image: clear, x: 0, y: 0 };
      let input: PatternInput = { image: mask ? image : tight.image, mask, pixelArt, kind };
      let grid = await generateInBackground(input, options);
      if (id !== requestId.current) return;
      if (mask && beadCount(grid) === 0) {
        // 抠完什么都不剩（主体太小或太碎），退回保留背景
        mask = null;
        input = { image: tight.image, mask: null, pixelArt };
        grid = await generateInBackground(input, options);
        note = '没找到明显的主体，已保留背景。';
      }
      if (id !== requestId.current) return;
      if (beadCount(grid) === 0) return fail('这张图里没有可以拼的内容，换一张试试');
      lastInput.current = { input, options };
      const saved = savedId.current;
      // 收藏里的图纸补选原图重新生成：选的可能不是同一张图，另存一份，收藏里原来那份不动
      const apart = again && explicit && !!saved;
      if (apart) pendingStore.current?.();
      else if (again && saved) saveProgress(saved, []); // 同一份图纸换了新图：格子都变了，拼完的色号重新记
      // 换尺寸、开关移除背景（again）时，镜像过的接着镜像
      const mirrored = again && !!historyNow.current?.present.mirrored;
      const shown = mirrored ? mirrorGrid(grid) : grid;
      cleanGrids.current.add(shown);
      setHistory(startHistory({ grid: shown, mirrored }));
      const box = contentBounds(grid);
      const full = (kind === 'photo' && !mask) || (kind === 'pixel' && !!box &&
        Math.max(box.right - box.left + 1, box.bottom - box.top + 1) > SIZES[sizeId].maxSubject);
      // 参考图对着图案：裁过白底的，只对留下的那块
      const whole = subjectCrop(image, mask);
      const crop = mask ? whole : { x: whole.x + tight.x / image.width, y: whole.y + tight.y / image.height, w: tight.image.width / image.width, h: tight.image.height / image.height };
      setReference(box ? { url: src.previewUrl, crop, box } : null);
      setFullBoard(full);
      setGenId(n => n + 1);
      setBaseColors(legendOf(grid).length);
      if (tooBig && pa) setFitHint({ cols: pa.cols, rows: pa.rows, need: boardFor(pa.cols, pa.rows) });
      // 自定义的宽高默认从这次的图案大小开始改
      const settled = box && sz.mode !== 'custom' ? { ...sz, w: box.right - box.left + 1, h: box.bottom - box.top + 1 } : sz;
      shownOptions.current = lastOptions.current = { sizing: settled, style: styleId, removeBg: bg };
      setSource(src);
      setSizing(settled);
      setStyle(styleId);
      if (apart) {
        setPatternId(null); // 新的这份接着会自动收藏
        setNote('新图纸另存了一份，原来那份还在「我的收藏」里');
      } else if (again) autoSaved.current = src; // 补选了原图还是同一张图纸，取消过收藏的不再自动收回来
      else {
        setLibRef(null);
        libOriginal.current = undefined;
        libMeta.current = null;
        setDocName(''); // 文件名常常是一串乱码，不拿来当名字；用户在顶栏或收藏时再起
        setPatternId(null); // 新图片生成的图纸还没收藏
      }
      const b = box;
      const longSide = b ? Math.max(b.right - b.left, b.bottom - b.top) + 1 : 0;
      const shortSide = b ? Math.min(b.right - b.left, b.bottom - b.top) + 1 : 0;
      if (shortSide && longSide / shortSide > 2 && !fit && sizeId !== 'large') {
        const tall = b!.bottom - b!.top > b!.right - b!.left;
        note += `图比较${tall ? '瘦长' : '扁'}（最窄处只有 ${shortSide} 颗），可以重新选更大的豆板，或先把图裁到主体。`;
      }
      setStatus(note);
      if (kind === 'photo' && hinted.current !== src) {
        hinted.current = src;
        setPhotoHint(true);
      }
    } catch (e) {
      if (id !== requestId.current) return;
      fail(`生成失败：${e instanceof Error ? e.message : String(e)}。换一张图试试。`);
    } finally {
      if (id === requestId.current) {
        job.current = null;
        setResizing(false);
        setBusy(false);
        setProgress('');
      }
    }
  }, []);

  // 改了尺寸、风格或背景开关，自动重新生成；如果已经手动改过图，先确认。
  // 自定义的宽高只有在选着「自定义」时才算改了尺寸（其他模式下宽高跟着图案大小更新，不触发重新生成）
  const lastOptions = useRef({ sizing, style, removeBg });
  useEffect(() => {
    const prev = lastOptions.current;
    const sameSize = prev.sizing.mode === sizing.mode && (sizing.mode !== 'custom' || (prev.sizing.w === sizing.w && prev.sizing.h === sizing.h));
    if (sameSize && prev.style === style && prev.removeBg === removeBg) return;
    const running = job.current;
    if (running?.explicit) { // 新图还在生成时关掉抠图：接着生成新图，不拿旧原图重来
      lastOptions.current = { sizing, style, removeBg };
      void generate(running.src, running.sz, running.style, removeBg, running.again, true);
      return;
    }
    if (!source || !history) {
      lastOptions.current = { sizing, style, removeBg };
      return;
    }
    // 上一次还没生成完又点了别的尺寸：刚才已经问过，不再问
    const beaded = !!patternId && loadProgress(patternId).length > 0;
    if ((edited || beaded) && !running && !window.confirm(`重新生成会丢掉${edited ? '你改过的内容' : ''}${edited && beaded ? '和' : ''}${beaded ? '开拼的进度' : ''}，继续吗？`)) {
      setSizing(prev.sizing);
      setStyle(prev.style);
      setRemoveBg(prev.removeBg);
      return;
    }
    lastOptions.current = { sizing, style, removeBg };
    void generate(source, sizing, style, removeBg, true);
  }, [sizing, style, removeBg, source, history, edited, patternId, generate]);

  /** 不是图片、太大的在这里拦下，并说明原因 */
  const usable = async (file: File): Promise<boolean> => {
    if (!file.type.startsWith('image/') && !isHeic(file)) {
      setError('请选择图片文件（JPG、PNG、HEIC）');
      return false;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('图片超过 30MB，先压缩一下或截个图再传');
      return false;
    }
    // 像素太多的图在这里就拦下：再往下裁剪窗会把整张图交给浏览器显示，内存小的手机等不到提示就卡住了
    if (await tooManyPixels(file)) {
      setError(TOO_LARGE);
      return false;
    }
    return true;
  };

  /** 读图并生成。新图生成好之前旧图纸一直留着，读不出来、生成失败都不丢 */
  const loadAndGenerate = async (file: File, crop: CropRect | null, sz: Sizing, styleId: StyleId, again: boolean) => {
    const id = ++requestId.current; // 还在跑的生成不要了
    job.current = null;
    setResizing(false);
    setBusy(true);
    setError('');
    setProgress('正在读取图片…');
    try {
      const { image, previewUrl, pixelArt, original } = await loadImage(file, crop);
      if (id !== requestId.current) return;
      await generate({ image, previewUrl, name: file.name, pixelArt, original }, sz, styleId, removeBg, again, true);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof FileTooLargeError ? TOO_LARGE : '这张图读不出来，换一张试试。iPhone 照片读不了的话，可以先截图再上传。');
      // 正在换尺寸时又选了这张：换尺寸那次已经不要了，选项退回眼前这张图纸的
      if (historyNow.current) {
        lastOptions.current = shownOptions.current;
        setSizing(shownOptions.current.sizing);
        setStyle(shownOptions.current.style);
        setRemoveBg(shownOptions.current.removeBg);
      }
      setProgress('');
      setBusy(false);
    }
  };

  /** 换图时用多大的板：选着的固定豆板接着用；自定义宽高是照上一张图定的，回到自适应 */
  const sizingForNew = (): Sizing => {
    if (!history) return sizing;
    if (source) return sizing.mode === 'custom' ? DEFAULT_SIZING : sizing;
    return { ...DEFAULT_SIZING, mode: boardFor(history.present.grid.width, history.present.grid.height) ?? 'auto' };
  };

  const openFile = async (file: File | undefined, asked = false) => {
    if (!file || !(await usable(file))) return;
    // 改过但没收藏的图纸，换图前问一句（收藏过的改动已经自动存了）
    if (!asked && edited && !patternId && !window.confirm('换图会丢掉当前图纸的修改，继续吗？')) return;
    // 开始页上还存着上次没收藏的草稿：新图纸生成后会顶掉它，先问一句，可以顺手收藏
    if (!asked && !history) {
      const draft = loadDraft();
      if (draft) return void setDraftAsk({ file, draft });
    }
    setError('');
    setStatus('');
    // 本站导出的图纸 PNG：直接还原成可编辑的图纸，不重新生成
    const saved = await readPattern(file);
    if (saved) {
      requestId.current++; // 丢掉还在跑的生成
      job.current = null;
      setResizing(false);
      shownOptions.current = lastOptions.current = { sizing: { ...sizing, mode: saved.size }, style: saved.style, removeBg };
      setSource(null);
      setSizing(v => ({ ...v, mode: saved.size }));
      setStyle(saved.style);
      setFullBoard(saved.fullBoard);
      setDocName(saved.name);
      setPatternId(null);
      setLibRef(null); // 拖回来的图纸 PNG 不带原图
      libOriginal.current = undefined;
      libMeta.current = null;
      setHistory(startHistory({ grid: saved.grid, mirrored: saved.mirrored, cardLayer: saved.cardLayer }));
      setGenId(n => n + 1);
      setBusy(false);
      setProgress('');
      return;
    }
    // 先框一下要的部分（默认整张，直接点「生成图纸」就是不裁）；点取消就不换图
    const crop = await askCrop(file);
    if (crop === 'cancel') return;
    await loadAndGenerate(file, crop, sizingForNew(), 'sticker', false); // 风格也不沿用上一张（拖回的 PNG 可能是写实风）
  };

  // 没有原图（草稿、收藏、图纸库、导入的图纸 PNG）时换尺寸：先要原图，按新尺寸从头生成；不想找原图就把图案直接搬到新板上
  // lib = 图纸库自带原图，直接用那张，不用再选
  const [resizeAsk, setResizeAsk] = useState<{ sz: Sizing; direct: () => void; lib: boolean } | null>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  const resizeTo = useRef<Sizing>(DEFAULT_SIZING);
  const regenerateFromFile = async (file: File) => {
    const sz = resizeTo.current;
    if (!(await usable(file))) return;
    // 选的是导出的图纸，不是原图：当成新的一份打开，原来那份收藏不动
    if (await readPattern(file)) {
      if (edited && !patternId && !window.confirm('换图会丢掉当前图纸的修改，继续吗？')) return;
      await openFile(file, true);
      setNote('这是导出的图纸，不是原图，已单独打开');
      return;
    }
    const crop = await askCrop(file);
    if (crop !== 'cancel') await loadAndGenerate(file, crop, sz, style, true);
  };
  const regenerateFromLib = async (ask: NonNullable<typeof resizeAsk>) => {
    if (!libRef) return;
    const id = ++requestId.current;
    setBusy(true);
    setError('');
    setProgress('正在读取图片…');
    try {
      const blob = await readBundledImage(refUrl(libRef.name));
      if (id === requestId.current) await loadAndGenerate(new File([blob], libRef.name, { type: blob.type }), null, ask.sz, style, true);
    } catch {
      if (id !== requestId.current) return;
      setBusy(false);
      setProgress('');
      setResizeAsk({ ...ask, lib: false }); // 自带的原图读不到：改成让用户自己选
    }
  };

  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;

  // ⌘V / Ctrl+V 粘贴图片：没传图时按选好的豆板直接生成；已有图纸时用新图重新生成——
  // 收藏过的直接换（原来的还在收藏里），没收藏的先弹窗问一句，可以顺手收藏
  const [pasteAsk, setPasteAsk] = useState<File | null>(null);
  const [draftAsk, setDraftAsk] = useState<{ file: File; draft: Draft } | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(''), 3000);
    return () => window.clearTimeout(timer);
  }, [note]);
  const onPasteImage = (file: File) => {
    if (!history) return void openFile(file);
    if (patternId) {
      void openFile(file, true);
      setNote('已换成新图片，原来的图纸在「我的收藏」里');
      return;
    }
    setPasteAsk(file);
  };
  const onPasteRef = useRef(onPasteImage);
  onPasteRef.current = onPasteImage;
  useEffect(() => {
    if (!active) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = imageFromPaste(e);
      if (!file) return;
      e.preventDefault();
      onPasteRef.current(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [active]);

  // 本站导出的图纸 PNG 直接还原；普通图片先回到第一步让用户选尺寸
  const receive = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) return openFile(file); // 交给 openFile 报「图片太大」，不先整份读进内存
    if (await readPattern(file)) return openFile(file);
    if (edited && !patternId && !window.confirm('换图会丢掉当前图纸的修改，继续吗？')) return;
    requestId.current++;
    job.current = null;
    setResizing(false);
    setBusy(false);
    setProgress('');
    setSizing(sizingForNew());
    setSource(null);
    setLibRef(null);
    setHistory(null);
    setStatus('');
    setError('');
    setPending(file);
  };
  const receiveRef = useRef(receive);
  receiveRef.current = receive;
  useEffect(() => {
    if (incoming) void receiveRef.current(incoming.file);
  }, [incoming]);
  useEffect(() => {
    if (!pending) return;
    setPending(null);
    void openFileRef.current(pending);
  }, [pending]);

  // 「不够像？」停 6 秒自己收起；进度、报错、别的建议在的时候让它们先
  const showPhotoHint = photoHint && !!history && !busy && !error && !(fitHint && source) && !status;
  useEffect(() => {
    if (!showPhotoHint) return;
    const t = window.setTimeout(() => setPhotoHint(false), 6000);
    return () => window.clearTimeout(t);
  }, [showPhotoHint]);

  const pick = () => !busy && fileInput.current?.click();
  // 收藏时可以顺便把名字传进来（编辑器里弹出的起名小框）
  const toggleStar = (newName?: string) => {
    if (!history) return;
    const nameNow = (newName ?? docName).trim();
    if (newName !== undefined) setDocName(newName);
    if (patternId) {
      if (!window.confirm(`取消收藏「${nameNow || '未命名'}」？取消后找不回来。`)) return;
      deletePattern(patternId);
      setPatternId(null);
      return;
    }
    if (showLibStarred) {
      const mine = findLibStarred();
      if (mine && window.confirm(`取消收藏「${mine.name}」？取消后找不回来。`)) deletePattern(mine.id);
      return;
    }
    addToStore(nameNow);
  };
  const addToStore = (nameNow: string) => {
    if (!history) return;
    const id = saveCopy(nameNow);
    if (!id) setError(platform.copy.storageFull('收藏不进去'));
    setPatternId(id);
  };
  /** 眼前这张图纸存成新的一份收藏，返回 id；存不下返回 null */
  const saveCopy = (nameNow: string): string | null => {
    if (!history) return null;
    const doc = history.present;
    return createPattern({ name: nameNow || '未命名', size: boardFor(doc.grid.width, doc.grid.height) ?? 'large', style, fullBoard, mirrored: doc.mirrored, grid: doc.grid, cardLayer: doc.cardLayer, ...libMeta.current, ...(libRef ? { ref: libRef.name } : {}) });
  };
  /** 不用原图，直接换板：放不下会缩小。收藏里的图纸先另存一份再换，原来那份不动 */
  const swapBoard = (direct: () => void) => {
    if (patternId) {
      pendingStore.current?.();
      const id = saveCopy(docName.trim());
      if (!id) return setError(platform.copy.storageFull('没有换板，新的一份存不下'));
      setPatternId(id);
      setGenId(n => n + 1); // 新的一份，开拼的进度从头记
      setNote('新图纸另存了一份，原来那份还在「我的收藏」里');
    }
    direct();
  };
  // 做出来的图纸自动存进「我的收藏」，之后的修改自动保存，不会因为换图、关页面丢掉（不想要了在收藏里取消）。
  // 每张新图（上传的图片、拖回的图纸 PNG、恢复的草稿）只自动存一次：换尺寸、调颜色更新的还是同一份；
  // 用户自己点☆取消了，同一张图再换尺寸也不再自动收回来。图纸库原样打开的不存（点「改图纸」才存）
  const autoSaved = useRef<unknown>(null);
  useEffect(() => {
    if (!history || patternId || libOriginal.current) return;
    const key = source ?? genId;
    if (autoSaved.current === key) return;
    autoSaved.current = key;
    addToStore(docName.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [genId]);

  // 手动起了名就是想留着：没收藏的顺手收进「我的收藏」，之后改名、改图都跟着存
  // 图纸库原样打开、收藏里已有一份时先不收（那份还在），等改了图变成新的一份再收
  const renamedOnLib = useRef(false);
  const rename = (n: string) => {
    setDocName(n);
    if (patternId || !n.trim()) return;
    if (showLibStarred) renamedOnLib.current = true;
    else addToStore(n.trim());
  };
  useEffect(() => {
    if (!renamedOnLib.current || showLibStarred || patternId || !docName.trim()) return;
    renamedOnLib.current = false;
    addToStore(docName.trim());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLibStarred]);

  const fileInputEl = (
    <input
      ref={fileInput}
      type="file"
      accept="image/*,.heic,.heif"
      hidden
      onChange={(e: ChangeEvent<HTMLInputElement>) => {
        void openFile(e.target.files?.[0]);
        e.target.value = '';
      }}
    />
  );

  // 豆板尺寸：放在上传卡片顶部，先选再传图
  const sizeSeg = <SizePicker value={sizing} onChange={setSizing} disabled={busy} />;
  // 编辑器侧栏里的尺寸：有原图才能按新尺寸重新生成
  const aspect = useMemo(() => {
    if (!source) return undefined;
    const { width, height } = trimClear(source.image);
    return width / height;
  }, [source]);

  if (!source && !fromStore) {
    return (
      <div className="start-screen">
        <header className="page-head start-head">
          <h1 className="title">将图片转为拼豆图</h1>
          {draftOffer && !busy && (
            <div className="draft-offer" role="status">
              <span>上次还有一张没收藏的图纸{draftOffer.name !== '未命名' ? `「${draftOffer.name}」` : ''}，要接着改吗？</span>
              <button className="btn link small" onClick={() => { clearDraft(); setDraftOffer(null); }}>不用</button>
              <button className="btn primary pill small" onClick={() => resumeDraft(draftOffer)}>接着改</button>
            </div>
          )}
        </header>
        <UploadCard header={sizeSeg} onFile={f => void openFile(f)} busy={busy} progress={progress} />
        {fileInputEl}
        {error && <p className="error center">{error}</p>}
        {draftAsk && (
          <ReplaceAsk
            title="用这张新图片生成？"
            body={`上次没收藏的图纸${draftAsk.draft.name !== '未命名' ? `「${draftAsk.draft.name}」` : ''}会被替换，找不回来了`}
            onSave={() => {
              const { file, draft: d } = draftAsk;
              setDraftAsk(null);
              if (!createPattern({ name: d.name, size: d.size, style: d.style, fullBoard: d.fullBoard, mirrored: d.mirrored, grid: d.grid, ...(d.ref ? { ref: d.ref } : {}) })) {
                setError(platform.copy.storageFull('草稿没收藏进去'));
                return;
              }
              setDraftOffer(null);
              void openFile(file, true);
            }}
            onReplace={() => { const f = draftAsk.file; setDraftAsk(null); setDraftOffer(null); void openFile(f, true); }}
            onCancel={() => setDraftAsk(null)}
          />
        )}
      </div>
    );
  }

  return (
    <>
      {fileInputEl}
      <input
        ref={sourceInput}
        type="file"
        accept="image/*,.heic,.heif"
        hidden
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void regenerateFromFile(file);
        }}
      />
      <div className="layout">
        {/* 还在上传页（没有图纸）时，出错写在这里；有图纸以后所有提示都放在底部浮出的提示条里，不占图纸上方的位置 */}
        {!history && error && (
          <div className="gen-notes">
            <p className="error">{error}</p>
          </div>
        )}
        <main className="stage" ref={stage}>
          {history ? (
            <Editor
              key={genId}
              finishedPreview={finishedPreview}
              history={history}
              onHistory={h => { if (!busy) setHistory(h); }} // 重新生成时先不收手改：新图一出来就会盖掉它
              style={style}
              fullBoard={fullBoard}
              starred={!!patternId || showLibStarred}
              onImport={pick}
              reference={source ? reference : libReference}
              active={active}
              removeBg={source ? removeBg : undefined}
              onToggleRemoveBg={() => setRemoveBg(v => !v)}
              busy={busy}
              notice={busy ? progress && (
                <>
                  <span>{progress}</span>
                  {/* 关掉抠图就按原图重新生成，这次没抠完的不要了；模型在后台接着下，下次就快了 */}
                  {slowCut && <button onClick={() => setRemoveBg(false)}>先不抠图</button>}
                </>
              ) : error ? error : fitHint && source ? (
                <>
                  这张像素画是 {fitHint.cols}×{fitHint.rows}，比{sizing.mode === 'custom' ? `自定义的 ${sizing.w}×${sizing.h}` : ` ${modeLabel(sizing.mode)} `}大，已缩小转换
                  {fitHint.need && <button onClick={() => setSizing(v => ({ ...v, mode: fitHint.need! }))}>换成 {SIZES[fitHint.need].label}</button>}
                </>
              ) : status ? status : showPhotoHint ? (
                <>
                  不够像？
                  <button onClick={() => { setPhotoHint(false); window.location.hash = '#/prompts'; }}>提示词</button>
                </>
              ) : null}
              onToggleStar={toggleStar}
              colorRange={source && lastInput.current ? { base: baseColors, rich: rich?.genId === genId ? rich.grid : null, loadRich: requestRich, fewer: fewerColors, clean: cleanGrids.current } : undefined}
              sizing={source ? { value: sizing, onChange: setSizing, aspect, live: resizing } : undefined}
              onResizeNoSource={(sz, direct) => setResizeAsk({ sz, direct, lib: !!libRef })}
              name={docName}
              onRename={rename}
              progressId={patternId}
            />
          ) : (
            <div className={`empty ${busy ? 'busy' : ''}`}><p>{busy ? progress : ' '}</p></div>
          )}
        </main>
      </div>
      {resizeAsk && (
        <ReplaceAsk
          key={String(resizeAsk.lib)}
          title="换尺寸要用原图重新生成"
          body={`${patternId ? '会另存一份，收藏里这份不动' : '手工改过的地方会重新来过'}。直接换板图案不会变大，放不下会缩小`}
          saveLabel={resizeAsk.lib ? '用原图重新生成' : '选原图'}
          replaceLabel="不用原图，直接换板"
          onSave={() => {
            const ask = resizeAsk;
            setResizeAsk(null);
            if (ask.lib) return void regenerateFromLib(ask);
            resizeTo.current = ask.sz;
            sourceInput.current?.click();
          }}
          onReplace={() => { swapBoard(resizeAsk.direct); setResizeAsk(null); }}
          onCancel={() => setResizeAsk(null)}
        />
      )}
      {pasteAsk && (
        <ReplaceAsk
          title="用这张新图片重新生成？"
          body="当前图纸还没收藏，换图后就找不回来了"
          onSave={() => { const f = pasteAsk; setPasteAsk(null); toggleStar(); void openFile(f, true); }}
          onReplace={() => { const f = pasteAsk; setPasteAsk(null); void openFile(f, true); }}
          onCancel={() => setPasteAsk(null)}
        />
      )}
      <div className={`toast ${note ? 'show' : ''}`} role="status" aria-live="polite">{note}</div>
    </>
  );
}

/** 换新图会顶掉没收藏的图纸（编辑中粘贴新图、开始页上还有草稿）、没有原图时换尺寸：先问一句 */
function ReplaceAsk({ title, body, saveLabel = '收藏后再换', replaceLabel = '直接换', onSave, onReplace, onCancel }: { title: string; body: string; saveLabel?: string; replaceLabel?: string; onSave: () => void; onReplace: () => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    (document.activeElement as HTMLElement | null)?.blur();
    primary.current?.focus(); // showModal 会把焦点给第一个按钮（取消），改成给主按钮
  }, []);
  return (
    <dialog ref={dialog} className="ask" onClose={onCancel} onClick={e => { if (e.target === dialog.current) dialog.current.close(); }} aria-labelledby="paste-ask-title">
      <h2 id="paste-ask-title">{title}</h2>
      <p>{body}</p>
      <div className="ask-actions">
        <button className="btn link" onClick={() => dialog.current?.close()}>取消</button>
        <button className="btn pill" onClick={onReplace}>{replaceLabel}</button>
        <button ref={primary} className="btn primary pill" onClick={onSave}>{saveLabel}</button>
      </div>
    </dialog>
  );
}
