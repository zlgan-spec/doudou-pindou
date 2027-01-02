// 像素画网格识别：AI 画出来或放大过的像素图，一个"像素"其实是一块 N×N 的色块，
// 而且格距不一定是整数、原点也不一定在 0。这里估计出真实格距和相位，让后面的采样严格按格取色。
// 不是像素画（照片、渐变）时返回 null，流水线走普通路径。
import { rgbToLab, labDistance } from './color';
import type { RgbaImage } from './image';

export interface PixelGrid {
  pitch: number;   // 一个像素画格子对应多少图片像素（不规则网格时是自相关估出的平均格距）
  offsetX: number; // 第一条格线的位置（图片像素）
  offsetY: number;
  cols: number;
  rows: number;
  /** 不规则网格：每条格线的实际位置（含首尾）。有它时 pitch/offset 只作参考 */
  xs?: number[];
  ys?: number[];
  method: 'lattice' | 'boundaries';
}

const EDGE_THRESHOLD = 0.12;  // 相邻像素 Oklab 距离超过这个值算一条边
const MIN_PITCH = 4;
const MAX_PITCH = 64;

/** 每一行 / 列上颜色跳变的位置直方图 */
export function edgeProfile(img: RgbaImage, axis: 'x' | 'y'): Float64Array {
  const { width, height, data } = img;
  const len = axis === 'x' ? width : height;
  const other = axis === 'x' ? height : width;
  const hist = new Float64Array(len);
  const step = Math.max(1, Math.floor(other / 64)); // 抽 64 条线就够
  for (let k = 0; k < other; k += step) {
    let prev: [number, number, number] | null = null;
    for (let i = 1; i < len; i++) {
      const [x, y] = axis === 'x' ? [i, k] : [k, i];
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 128) {
        prev = null;
        continue;
      }
      const cur = rgbToLab(data[idx], data[idx + 1], data[idx + 2]);
      if (prev && labDistance(prev, cur) > EDGE_THRESHOLD) hist[i] += 1;
      prev = cur;
    }
  }
  return hist;
}

/** 给定格距，找让最多边落在格线上的相位，返回 [相位, 命中比例] */
function bestPhase(hist: Float64Array, pitch: number): [number, number] {
  // 每处边的位置按格距取余、排好序再做前缀和：某个相位落在格线 ±TOLERANCE 内的边用二分查出来，
  // 不用每试一个相位就把所有位置扫一遍（照片边多，原来要算几千万次）
  const rs: number[] = [], ws: number[] = [];
  let total = 0;
  for (let i = 0; i < hist.length; i++) {
    if (!hist[i]) continue;
    rs.push(((i % pitch) + pitch) % pitch);
    ws.push(hist[i]);
    total += hist[i];
  }
  if (total === 0) return [0, 0];
  const order = rs.map((_, k) => k).sort((a, b) => rs[a] - rs[b]);
  const r = order.map(k => rs[k]);
  const sum = new Float64Array(r.length + 1);
  order.forEach((k, j) => (sum[j + 1] = sum[j] + ws[k]));
  const below = (v: number, strict: boolean) => { // 余数小于（strict）/ 不大于 v 的有几个
    let lo = 0, hi = r.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (strict ? r[mid] < v : r[mid] <= v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const within = (a: number, b: number) => sum[below(b, false)] - sum[below(a, true)]; // 余数在 [a, b] 里的边
  let bestOff = 0, bestHit = -1;
  const steps = Math.max(1, Math.round(pitch * 4)); // 相位精度 1/4 像素
  for (let s = 0; s < steps; s++) {
    const off = (s / steps) * pitch;
    const a = off - TOLERANCE, b = off + TOLERANCE; // 格线两侧各 TOLERANCE，超出 0 或格距的部分绕到另一头
    let hit = within(Math.max(0, a), Math.min(pitch, b));
    if (a < 0) hit += within(a + pitch, pitch);
    if (b >= pitch) hit += within(0, b - pitch); // 余数 0 就是格距那条线
    if (hit > bestHit) [bestOff, bestHit] = [off, hit];
  }
  return [bestOff, bestHit / total];
}

const TOLERANCE = 0.75;
const MIN_SCORE = 0.45; // 0 = 和随机分布一样，1 = 全部边都在格线上
const SURE_SCORE = 0.55; // 规则格距得分到这里不用再复核

/** 命中比例换算成"比随机好多少"：格距小的时候随机也能命中很多，必须扣掉 */
function scoreOf(ratio: number, pitch: number): number {
  const baseline = Math.min(1, (TOLERANCE * 2) / pitch);
  return (ratio - baseline) / (1 - baseline);
}

export interface GridAnalysis {
  pitch: number;
  scoreX: number;
  scoreY: number;
  offsetX: number;
  offsetY: number;
}

/** 横竖两个方向一起选格距（像素是方的），再各自找相位 */
export function analyzePixelGrid(img: RgbaImage): GridAnalysis {
  const hx = edgeProfile(img, 'x'), hy = edgeProfile(img, 'y');
  let best = { pitch: 0, score: -Infinity };
  for (let p = MIN_PITCH; p <= MAX_PITCH; p++) {
    const score = scoreOf(bestPhase(hx, p)[1], p) + scoreOf(bestPhase(hy, p)[1], p);
    if (score > best.score) best = { pitch: p, score };
  }
  let fine = best;
  for (let p = best.pitch - 1; p <= best.pitch + 1; p += 0.05) {
    if (p < MIN_PITCH) continue;
    const score = scoreOf(bestPhase(hx, p)[1], p) + scoreOf(bestPhase(hy, p)[1], p);
    if (score > fine.score) fine = { pitch: p, score };
  }
  const [offsetX, rx] = bestPhase(hx, fine.pitch);
  const [offsetY, ry] = bestPhase(hy, fine.pitch);
  return { pitch: fine.pitch, scoreX: scoreOf(rx, fine.pitch), scoreY: scoreOf(ry, fine.pitch), offsetX, offsetY };
}

/** 有边的位置占全部位置的比例。像素画的边只在格线附近（约 1~3 格 / 格距），照片几乎处处有边 */
function occupancy(hist: Float64Array): number {
  const max = Math.max(...hist);
  if (!max) return 0;
  let n = 0;
  for (const v of hist) if (v > max * 0.05) n++;
  return n / hist.length;
}

const MAX_OCCUPANCY_PER_PITCH = 3.2; // 允许每条格线两侧各糊 1 像素

// ---------- 不规则网格：AI 画的"像素风" ----------
// AI 画出来的像素图不是真网格：每格宽度在 ±25% 内浮动，同一条格线在图的上下两端还会错开两三个像素，
// 边缘也是软的。固定格距套不上，所以改成三步：
//   1. 用全图的"边能量"剖面（相邻像素 Oklab 距离按行 / 列求和）做自相关估格距 —— 自相关只看间距、不看相位，不怕漂移；
//   2. 动态规划摆格线：在"格线落在边上"和"间距接近格距"之间取最优，大片平涂区按格距补线；
//   3. 用像素画的本质特征做验收 —— 颜色变化几乎都发生在格线上、格子内部是平涂。
// 格子很小（< 8 像素）时内部没法判断平不平，改看周期性：缩小过的真像素图边是严格周期的，照片和卡通不是。

const NOISE_FLOOR = 0.02;        // 相邻像素色差低于这个值当作噪点（JPEG、渐变），不计入边能量
const LARGE_CELL_PITCH = 8;      // 格距 ≥ 8 像素才能看格子内部是否平涂
const MIN_PERIODICITY = 0.5;     // 小格距：自相关峰谷差下限（像素贴纸 ≥ 0.65，照片 / 卡通 ≤ 0.35）
const MIN_CONCENTRATION = 0.3;   // 大格距：边能量集中在格线上的比例，扣掉随机基线（像素画 ≥ 0.45，照片 / 卡通 ≤ 0.1）
const MIN_FLAT_SHARE = 0.85;     // 大格距：内部平涂的格子占比下限
const FLAT_DENSITY = 0.02;       // 格子中心区域每对相邻像素的平均边能量低于这个值算平涂
const BAND_RATIO = 0.12;         // 格线两侧算作"在格线上"的宽度（格距的比例），容纳软边和弯曲
const GAP_MIN = 0.75, GAP_MAX = 1.35; // 相邻格线间距允许的范围（格距的倍数）
const EDGE_GAP_MIN = 0.5;        // 图片边缘的半格允许更窄
const LINE_COST = 0.3;           // 每放一条格线的代价（单位：平均每格的边能量），防止把软边拆成两条线
const DEVIATION_COST = 1.0;      // 间距偏离格距的代价（每 100% 偏差扣一个单位）
const HIGHPASS_HALF = 48;        // 自相关前去掉的慢变化成分的半窗
const MIN_CELLS = 8, MAX_CELLS = 200;
// 两个方向估的格距对不上时的重估（见 analyzeIrregularGrid）
const RESCUE_PEAKS = 3;                // 每个方向取自相关最高的几个峰当候选格距
const RESCUE_MIN_CONCENTRATION = 0.45; // 重估出来的网格验收更严，免得把卡通、截图认成像素画
const RESCUE_MAX_EMPTY = 0.3;          // 没贴到边的格线最多占这么多（表情截图这类“大格子里套小图”的会超）
const EMPTY_LINE = 0.15;               // 格线带内的边能量不到「有边的格线」（第 80 百分位）的这么多，算没贴到边
// 倍数复核：自相关最高的峰常常落在真格距的 2 倍、3 倍上（两格宽的条纹、非整数格距隔几格才对齐一次），
// 规则格距又容易落在真格距的 1/2、1/3 上（细的格线把粗格的边全都接住）。所以把这些候选的倍数、分数都拿去摆一遍格线，
// 按同一套证据（边落在格线上 × 格线都贴着边）比，只在候选之间比较
const HARMONIC_DIVISORS = 6;           // 每个候选格距再试它的 1/2 … 1/6
// 格距放大到 2、3 倍后，落在格线上的边还有原来的这么多：细的那套格线是多余的，取大的。
// 细的那套格线带本身就盖住一多半位置时（格距只有四五个像素），它接住边不说明什么，放宽；
// 否则要几乎一点不少才放大（细节大多两格宽、偶尔有一格的图，一格的细节不能丢）
const HARMONIC_KEEP: [number, number] = [0.72, 0.92];
const HARMONIC_DENSE = 0.5;
const KEEP_MARGIN = 1.25;              // 两个方向本来就对得上的格距，别的候选要比它好这么多才换（细格距的分数天然偏高一点）
const SAME_PITCH = 0.15;               // 和「两个方向对得上」的格距差不到这么多的，算同一个格距，照原来的摆
const REFINE_TOLERANCE = 0.02;         // 摆出来的格线平均间距和候选格距差得比这多，就按平均间距再摆一遍
// 证据要的是「处处有周期」，不是「有几条强线」：给照片加一圈黑框，框的几条边能量极大、又正好落在格线上，
// 会被当成「边都集中在格线上」。算证据前把最强的几条线压到和其余的线一样高（画了格线的图每条线一样强，不受影响）
const CLIP_PEAKS = 8;                  // 每个方向最多压这么多条
// 规则格距的复核：格线里没贴到边的超过这么多，说明格距估细了（或者只是几条强线凑巧对上），换它的整数倍再试
const LATTICE_MAX_EMPTY = 0.35;
const LATTICE_COARSE_GAP = 0.2;        // 不规则格线的集中度比规则格距的高出这么多，说明规则格距估大了
const LATTICE_KEEP = 0.9;              // 整数倍的格距，命中的边至少要有原来的这么多

interface Gradients {
  dx: Float32Array; // dx[y*w+x]：像素 (x-1,y) 与 (x,y) 的色差，x=0 或任一方透明时为 0
  dy: Float32Array; // dy[y*w+x]：像素 (x,y-1) 与 (x,y) 的色差
  gx: Float64Array; // 长 w+1：每条竖格线位置 i（像素 i-1 和 i 之间）的边能量
  gy: Float64Array; // 长 h+1
  qx: Float64Array; // gx 把最强的几条线压平之后的：算「是不是像素画」的证据用
  qy: Float64Array;
  opaque: Uint8Array;
}

function computeGradients(img: RgbaImage): Gradients {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const lab = new Float32Array(n * 3);
  const opaque = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] < 128) continue;
    opaque[i] = 1;
    const [l, a, b] = rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    lab[i * 3] = l;
    lab[i * 3 + 1] = a;
    lab[i * 3 + 2] = b;
  }
  const dist = (i: number, j: number) => {
    const dl = lab[i * 3] - lab[j * 3], da = lab[i * 3 + 1] - lab[j * 3 + 1], db = lab[i * 3 + 2] - lab[j * 3 + 2];
    return Math.max(0, Math.sqrt(dl * dl + da * da + db * db) - NOISE_FLOOR);
  };
  const dx = new Float32Array(n), dy = new Float32Array(n);
  const gx = new Float64Array(w + 1), gy = new Float64Array(h + 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!opaque[i]) continue;
      if (x > 0 && opaque[i - 1]) gx[x] += dx[i] = dist(i, i - 1);
      if (y > 0 && opaque[i - w]) gy[y] += dy[i] = dist(i, i - w);
    }
  }
  return { dx, dy, gx, gy, qx: clipStrongLines(gx), qy: clipStrongLines(gy), opaque };
}

/** 最强的几条线压到「下一条」那么高。线少的图（十几格的小图）少压几条，免得把正常的线也压没了 */
function clipStrongLines(g: Float64Array): Float64Array {
  const peaks: number[] = [];
  for (let i = 1; i < g.length - 1; i++) if (g[i] > 0 && g[i] >= g[i - 1] && g[i] > g[i + 1]) peaks.push(g[i]);
  const n = Math.min(CLIP_PEAKS, Math.floor(peaks.length / 4));
  if (n < 1) return g;
  peaks.sort((a, b) => b - a);
  const cap = peaks[n];
  return g.map(v => Math.min(v, cap));
}

function prefixSums(g: ArrayLike<number>): Float64Array {
  const cs = new Float64Array(g.length + 1);
  for (let i = 0; i < g.length; i++) cs[i + 1] = cs[i] + g[i];
  return cs;
}

/** 边能量剖面的自相关：峰的位置就是格距；峰谷差衡量周期性有多强（严格周期 → 1，平滑 / 随机 → 0） */
function autocorrelation(g: Float64Array): { lag: number; periodicity: number; peaks: number[]; ac: Float64Array } {
  const n = g.length;
  // 去掉慢变化（照片里"这片区域边多、那片边少"），只留格距尺度的起伏
  const cs = prefixSums(g);
  const hp = new Float64Array(n);
  let den = 0;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - HIGHPASS_HALF), hi = Math.min(n, i + HIGHPASS_HALF + 1);
    hp[i] = g[i] - (cs[hi] - cs[lo]) / (hi - lo);
    den += hp[i] * hp[i];
  }
  const maxLag = Math.min(MAX_PITCH, Math.floor(n / 4));
  if (!den || maxLag < MIN_PITCH) return { lag: 0, periodicity: 0, peaks: [], ac: new Float64Array(0) };
  const ac = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += hp[i] * hp[i - lag];
    ac[lag] = s / den;
  }
  let lag = MIN_PITCH;
  for (let l = MIN_PITCH + 1; l <= maxLag; l++) if (ac[l] > ac[lag]) lag = l;
  // 其余的峰（局部最高点，从高到低）：格子大小浮动大的图，最高的峰不一定是真格距
  const peaks: number[] = [];
  for (let l = MIN_PITCH; l <= maxLag; l++) if (ac[l] > 0 && ac[l] >= ac[l - 1] && (l === maxLag || ac[l] >= ac[l + 1])) peaks.push(l);
  peaks.sort((a, b) => ac[b] - ac[a]);
  return { lag, periodicity: periodicityAt(ac, lag), peaks: peaks.slice(0, RESCUE_PEAKS), ac };
}

/** 自相关在某个间隔上的峰谷差（峰取这个间隔 ±1 里最高的，谷取它前后半个间隔里最低的） */
function periodicityAt(ac: Float64Array, lag: number): number {
  const maxLag = ac.length - 1;
  const l = Math.round(lag);
  if (l < 1 || l > maxLag) return 0;
  const half = Math.ceil(l / 2);
  let trough = Infinity;
  for (let k = Math.max(1, l - half); k <= Math.min(maxLag, l + half); k++) trough = Math.min(trough, ac[k]);
  return ac[l] - trough;
}

/**
 * 动态规划摆格线：位置 0..n（n = 图片边长），首尾必须是格线。
 * 目标 = Σ 格线带内边能量 − 每条线的固定代价 − 间距偏离格距的代价。
 * 有边的地方线会贴着边走（间距在 [0.75, 1.35] 格距内自由），平涂区没有边可贴，代价项让线按格距均匀排。
 */
function placeLines(g: Float64Array, pitch: number): { lines: number[]; band: number } {
  const n = g.length - 1;
  const band = Math.max(1, Math.round(BAND_RATIO * pitch));
  const cs = prefixSums(g);
  const bandEnergy = (i: number) => cs[Math.min(n + 1, i + band + 1)] - cs[Math.max(0, i - band)];
  const unit = cs[n + 1] / Math.max(1, n / pitch); // 平均每格的边能量
  const gapMin = Math.max(2, Math.round(GAP_MIN * pitch));
  const gapMax = Math.max(gapMin + 1, Math.round(GAP_MAX * pitch));
  const edgeGapMin = Math.max(1, Math.round(EDGE_GAP_MIN * pitch));
  const score = new Float64Array(n + 1).fill(-Infinity);
  const prev = new Int32Array(n + 1).fill(-1);
  score[0] = 0;
  for (let i = 1; i <= n; i++) {
    const energy = bandEnergy(i) - LINE_COST * unit;
    for (let j = Math.max(0, i - gapMax); j < i; j++) {
      if (score[j] === -Infinity) continue;
      const gap = i - j;
      if (gap < (j === 0 || i === n ? edgeGapMin : gapMin)) continue;
      const v = score[j] + energy - DEVIATION_COST * unit * Math.abs(gap - pitch) / pitch;
      if (v > score[i]) {
        score[i] = v;
        prev[i] = j;
      }
    }
  }
  if (score[n] === -Infinity) return { lines: [0, n], band };
  const lines: number[] = [];
  for (let i = n; i >= 0; i = prev[i]) {
    lines.push(i);
    if (i === 0) break;
  }
  return { lines: lines.reverse(), band };
}

/** 边能量落在格线带内的比例，扣掉"带占了多少位置"这个随机基线：像素画 → 接近 1，边到处都有的图 → 接近 0 */
function concentration(g: Float64Array, lines: number[], band: number): number {
  const n = g.length;
  const covered = new Uint8Array(n);
  for (const p of lines) for (let i = Math.max(0, p - band); i <= Math.min(n - 1, p + band); i++) covered[i] = 1;
  let total = 0, onLines = 0, coveredCount = 0;
  for (let i = 0; i < n; i++) {
    total += g[i];
    if (covered[i]) {
      onLines += g[i];
      coveredCount++;
    }
  }
  if (!total || coveredCount >= n) return 0;
  const coverage = coveredCount / n;
  return (onLines / total - coverage) / (1 - coverage);
}

/** 落在格线带内的边能量占全部的比例（不扣基线：只用来比同一张图的两套格线） */
function lineShare(g: Float64Array, lines: number[], band: number): number {
  const cs = prefixSums(g);
  let on = 0, end = 0; // end：上一条线的带盖到哪了，带重叠的部分不重复算
  for (const p of lines) {
    const lo = Math.max(end, p - band, 0), hi = Math.min(g.length, p + band + 1);
    if (hi > lo) on += cs[hi] - cs[lo];
    end = Math.max(end, hi);
  }
  return cs[g.length] ? on / cs[g.length] : 0;
}

/** 格线间距偏离格距的平均幅度（格距的倍数）：不算首尾两格（图片边上可以是半格） */
function gapSpread(lines: number[], pitch: number): number {
  let sum = 0, n = 0;
  for (let i = 2; i + 1 < lines.length; i++) {
    sum += Math.abs(lines[i] - lines[i - 1] - pitch);
    n++;
  }
  return n ? sum / n / pitch : 0;
}

/**
 * 每条格线（不算首尾两条）带内的边能量，和「贴到边」的标准。
 * 标准按有边的那批格线定（能量的第 80 百分位的 EMPTY_LINE 倍）：格距细了一倍时一半的线是空的，
 * 拿中位数当标准会把标准也拉到空线上去
 */
function lineEnergies(g: Float64Array, lines: number[], band: number): { energy: number[]; floor: number } {
  const cs = prefixSums(g);
  const energy = lines.slice(1, -1).map(p => cs[Math.min(g.length, p + band + 1)] - cs[Math.max(0, p - band)]);
  const sorted = energy.slice().sort((a, b) => a - b);
  return { energy, floor: sorted.length ? EMPTY_LINE * sorted[Math.floor(sorted.length * 0.8)] : 0 };
}

/**
 * 没贴到边的格线占比：格距估小了，多摆的格线落在色块中间，这个值就高。
 * 只看第一条到最后一条贴到边的格线之间：图四周的留白不算（小图放在大底色上）
 */
function emptyLines(g: Float64Array, lines: number[], band: number): number {
  const { energy, floor } = lineEnergies(g, lines, band);
  if (energy.length < 2 || !(floor > 0)) return 1;
  let first = 0, last = energy.length - 1;
  while (first < last && energy[first] < floor) first++;
  while (last > first && energy[last] < floor) last--;
  if (last - first + 1 < MIN_CELLS) return 1;
  let empty = 0;
  for (let i = first; i <= last; i++) if (energy[i] < floor) empty++;
  return empty / (last - first + 1);
}

/** 相邻两条都贴到边的格线之间的距离：这才是图里真实的格距（平涂区里的格线是照候选格距补的，不算数） */
function edgeGaps(g: Float64Array, lines: number[], band: number): number[] {
  const { energy, floor } = lineEnergies(g, lines, band);
  const gaps: number[] = [];
  if (!(floor > 0)) return gaps;
  for (let i = 1; i < energy.length; i++) if (energy[i] >= floor && energy[i - 1] >= floor) gaps.push(lines[i + 1] - lines[i]);
  return gaps;
}

/** 内部平涂的格子占比：每格取中间一半区域，相邻像素平均色差低于 FLAT_DENSITY 算平涂；透明格不算 */
function flatShare(grad: Gradients, width: number, xs: number[], ys: number[]): number {
  let flat = 0, cells = 0;
  for (let r = 0; r + 1 < ys.length; r++) {
    const insetY = Math.max(1, Math.round((ys[r + 1] - ys[r]) * 0.25));
    const y0 = ys[r] + insetY, y1 = ys[r + 1] - insetY;
    if (y1 - y0 < 2) continue;
    for (let c = 0; c + 1 < xs.length; c++) {
      const insetX = Math.max(1, Math.round((xs[c + 1] - xs[c]) * 0.25));
      const x0 = xs[c] + insetX, x1 = xs[c + 1] - insetX;
      if (x1 - x0 < 2) continue;
      let energy = 0, pairs = 0, opaque = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * width + x;
          opaque += grad.opaque[i];
          if (x > x0) {
            energy += grad.dx[i];
            pairs++;
          }
          if (y > y0) {
            energy += grad.dy[i];
            pairs++;
          }
        }
      }
      if (opaque < (y1 - y0) * (x1 - x0) * 0.5) continue;
      cells++;
      if (energy / pairs < FLAT_DENSITY) flat++;
    }
  }
  return cells ? flat / cells : 0;
}

export interface IrregularAnalysis {
  pitch: number;
  lagX: number;
  lagY: number;
  periodicityX: number;
  periodicityY: number;
  concentrationX: number;
  concentrationY: number;
  flatShare: number;
  /** 没贴到边的格线占比（两个方向里大的那个） */
  empty: number;
  cols: number;
  rows: number;
  grid: PixelGrid | null; // 通过验收才有
}

/** 候选格距：自相关的几个峰、它们的 1/2 … 1/6 和 2、3 倍，四舍五入到半像素去重 */
function harmonicCandidates(lags: number[], extra: number[]): number[] {
  const out = new Set<number>();
  const add = (p: number) => {
    const v = Math.round(p * 2) / 2;
    if (v >= MIN_PITCH && v <= MAX_PITCH) out.add(v);
  };
  for (const l of lags) {
    for (const d of [-1, 0, 1]) add(l + d);
    for (let k = 2; k <= HARMONIC_DIVISORS; k++) add(l / k);
    add(l * 2);
    add(l * 3);
  }
  for (const p of extra) add(p);
  return [...out];
}

/**
 * 不规则网格分析：返回全部指标（给调试台看），grid 非空表示通过验收。
 * extraPitches：另外要一起比的候选格距（规则格距没通过复核时，把它的整数倍交过来）
 */
export function analyzeIrregularGrid(img: RgbaImage, extraPitches: number[] = []): IrregularAnalysis | null {
  return analyzeIrregular(computeGradients(img), img.width, extraPitches);
}

/** 调试：每个候选格距的证据（给测试台看） */
export function gridCandidates(img: RgbaImage): Array<Record<string, number>> {
  const grad = computeGradients(img);
  const out: Array<Record<string, number>> = [];
  analyzeIrregular(grad, img.width, [], out);
  return out;
}

function analyzeIrregular(grad: Gradients, width: number, extraPitches: number[], trace?: Array<Record<string, number>>): IrregularAnalysis | null {
  const ax = autocorrelation(grad.gx), ay = autocorrelation(grad.gy);
  if (!ax.lag || !ay.lag) return null;
  // 压平强线之后再估一次格距：带框的图，框的几条边会把自相关的峰带偏
  const qax = autocorrelation(grad.qx), qay = autocorrelation(grad.qy);
  // 像素是方的：两个方向的格距要一致。原样的对不上，就看压平强线之后的
  const same = (a: number, b: number) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(1, 0.15 * Math.max(a, b));
  const rawAgree = same(ax.lag, ay.lag);
  const agree = rawAgree || same(qax.lag, qay.lag);
  // 格线照整张图摆（画框的边也是格线该贴的地方）；证据只算把最强几条线压平之后的
  const fitOnce = (pitch: number) => {
    const bx = placeLines(grad.gx, pitch), by = placeLines(grad.gy, pitch);
    const cx = concentration(grad.qx, bx.lines, bx.band), cy = concentration(grad.qy, by.lines, by.band);
    const ex = emptyLines(grad.qx, bx.lines, bx.band), ey = emptyLines(grad.qy, by.lines, by.band);
    // 好的格距：边都落在格线上（集中度高），格线也都贴着边（空线少），格线间距也匀（都接近格距）。
    // 格距估大了第一项掉，估小了第二项掉，估偏了（差一两成，格线靠拉伸勉强贴上边）第三项掉
    const spread = (gapSpread(bx.lines, pitch) + gapSpread(by.lines, pitch)) / 2;
    const score = (cx * (1 - ex) + cy * (1 - ey)) * Math.max(0, 1 - 2 * spread);
    trace?.push({ pitch, cols: bx.lines.length - 1, rows: by.lines.length - 1, cx, cy, ex, ey, spread, score });
    return { pitch, bx, by, cx, cy, empty: Math.max(ex, ey), score };
  };
  type Fit = ReturnType<typeof fitOnce>;
  // 格线是贴着边摆的，间距可以比候选格距宽或窄三成：候选差一点也能摆对，但格线带的宽度、空线的标准都跟着候选走，
  // 同一组格线会算出不同的分。所以摆完按「相邻两条都贴到边的格线」的实际间距再摆一遍，让候选收到图里真实的格距上
  const cache = new Map<number, Fit>();
  const fit = (pitch: number): Fit => {
    let p = Math.round(pitch * 4) / 4;
    for (let round = 0; ; round++) {
      let t = cache.get(p);
      if (!t) cache.set(p, (t = fitOnce(p)));
      const gaps = [...edgeGaps(grad.qx, t.bx.lines, t.bx.band), ...edgeGaps(grad.qy, t.by.lines, t.by.band)].sort((a, b) => a - b);
      if (round >= 2 || gaps.length < MIN_CELLS) return t;
      // 中位数附近的那些间距求平均（非整数格距：间距是 9、10、10 这样交替的）
      const median = gaps[gaps.length >> 1];
      const near = gaps.filter(v => v >= median * 0.8 && v <= median * 1.25);
      const actual = Math.round((near.reduce((a, v) => a + v, 0) / near.length) * 4) / 4;
      if (actual < MIN_PITCH || actual > MAX_PITCH || Math.abs(actual - p) <= p * REFINE_TOLERANCE) return t;
      p = actual;
    }
  };
  const base = fitOnce(rawAgree || !agree ? (ax.lag + ay.lag) / 2 : (qax.lag + qay.lag) / 2);
  const lags = [ax.lag, ay.lag, ...ax.peaks, ...ay.peaks, qax.lag, qay.lag, ...qax.peaks, ...qay.peaks].filter(l => l > 0);
  let best = base;
  for (const p of harmonicCandidates(lags, extraPitches)) {
    const t = fit(p);
    if (t.score > best.score) best = t;
  }
  // 倍数复核：细一倍的格线照样能接住所有的边，分数不会低。把格距放大到 2、3 倍再摆一遍，
  // 落在格线上的边没少多少，说明细的那套有一半是多余的，取大的；一直放大到不成立为止
  const onLines = (t: Fit, band: number) => (lineShare(grad.qx, t.bx.lines, band) + lineShare(grad.qy, t.by.lines, band)) / 2;
  for (let climbed = true; climbed;) {
    climbed = false;
    for (const k of [3, 2]) {
      if (best.pitch * k > MAX_PITCH) continue;
      const coarse = fit(best.pitch * k);
      if (coarse.pitch < best.pitch * 1.5) continue; // 摆完又收回到原来的格距上了
      const dense = (2 * best.bx.band + 1) / best.pitch >= HARMONIC_DENSE;
      if (onLines(coarse, best.bx.band) >= HARMONIC_KEEP[dense ? 0 : 1] * onLines(best, best.bx.band)) {
        best = coarse;
        climbed = true;
        break;
      }
    }
  }
  // 两个方向本来就对得上的格距优先：新选出来的没有明显更好、或者和它是同一个格距（没差到倍数），就照原来的摆，
  // 原来认对的图一颗不变
  const kept = best === base || (agree && (best.score < base.score * KEEP_MARGIN || Math.abs(best.pitch - base.pitch) <= base.pitch * SAME_PITCH));
  if (kept) best = base;
  const { pitch, bx, by } = best;
  const cols = bx.lines.length - 1, rows = by.lines.length - 1;
  // 只有「两个方向对得上、又没被别的候选比下去」的格距按原来的标准验收，其余的更严
  const trusted = agree && kept;
  const perX = kept && rawAgree ? ax.periodicity : Math.max(periodicityAt(ax.ac, pitch), periodicityAt(qax.ac, pitch));
  const perY = kept && rawAgree ? ay.periodicity : Math.max(periodicityAt(ay.ac, pitch), periodicityAt(qay.ac, pitch));
  const result: IrregularAnalysis = {
    pitch,
    lagX: ax.lag,
    lagY: ay.lag,
    periodicityX: perX,
    periodicityY: perY,
    concentrationX: best.cx,
    concentrationY: best.cy,
    flatShare: flatShare(grad, width, bx.lines, by.lines),
    empty: best.empty,
    cols,
    rows,
    grid: null,
  };
  if (cols < MIN_CELLS || rows < MIN_CELLS || cols > MAX_CELLS || rows > MAX_CELLS) return result;
  // 小格距只看周期性会把 JPEG 照片当成像素画（8×8 压缩块缩小后也有周期），所以两种格距都要求边集中在格线上
  const need = trusted ? MIN_CONCENTRATION : RESCUE_MIN_CONCENTRATION;
  const concentrated = result.concentrationX >= need && result.concentrationY >= need;
  const periodic = perX >= MIN_PERIODICITY && perY >= MIN_PERIODICITY;
  const accepted = !trusted
    // 换过来的候选验收更严：空线要少；大格子看格内平涂，小格子看周期性
    ? concentrated && best.empty <= RESCUE_MAX_EMPTY && (pitch >= LARGE_CELL_PITCH ? result.flatShare >= MIN_FLAT_SHARE : periodic)
    : pitch < LARGE_CELL_PITCH
    ? periodic && concentrated
    : concentrated && result.flatShare >= MIN_FLAT_SHARE;
  if (accepted) {
    result.grid = { pitch, offsetX: bx.lines[0], offsetY: by.lines[0], cols, rows, xs: bx.lines, ys: by.lines, method: 'boundaries' };
  }
  return result;
}

/** 规则格线的位置，加上图片两头还剩半格以上的那一格 */
function withEdgeCells(offset: number, pitch: number, cells: number, length: number): number[] {
  const lines = Array.from({ length: cells + 1 }, (_, i) => offset + i * pitch);
  if (offset >= pitch * EDGE_GAP_MIN) lines.unshift(0);
  if (length - lines[lines.length - 1] >= pitch * EDGE_GAP_MIN) lines.push(length);
  return lines;
}

/** 规则格线的位置（取整到像素），给空线检查用 */
function latticeLines(offset: number, pitch: number, length: number): number[] {
  const lines: number[] = [];
  for (let p = offset % pitch; p <= length + 0.5; p += pitch) lines.push(Math.round(p));
  return lines;
}

export function detectPixelGrid(img: RgbaImage): PixelGrid | null {
  const hx = edgeProfile(img, 'x'), hy = edgeProfile(img, 'y');
  const a = analyzePixelGrid(img);
  const grad = computeGradients(img);
  let irregular = analyzeIrregular(grad, img.width, []);
  // 规则格距刚过线时（低清 JPEG 也能到 0.49），再看边是不是真的集中在格线上
  const concentrated = !!irregular && irregular.concentrationX >= MIN_CONCENTRATION && irregular.concentrationY >= MIN_CONCENTRATION;
  const lattice = (pitch: number) => {
    const [offX, rx] = bestPhase(hx, pitch), [offY, ry] = bestPhase(hy, pitch);
    const sx = scoreOf(rx, pitch), sy = scoreOf(ry, pitch);
    const limit = MAX_OCCUPANCY_PER_PITCH / pitch;
    const ok = sx >= MIN_SCORE && sy >= MIN_SCORE && ((sx >= SURE_SCORE && sy >= SURE_SCORE) || concentrated) && occupancy(hx) <= limit && occupancy(hy) <= limit;
    const offsetX = offX % pitch, offsetY = offY % pitch;
    const grid: PixelGrid = { pitch, offsetX, offsetY, cols: Math.floor((img.width - offsetX) / pitch), rows: Math.floor((img.height - offsetY) / pitch), method: 'lattice' };
    // 图片边上被裁掉一部分的那一格：还剩半格以上就留着（和不规则格线一样），不然裁剪位置差一点就少一行一列
    const xs = withEdgeCells(offsetX, pitch, grid.cols, img.width), ys = withEdgeCells(offsetY, pitch, grid.rows, img.height);
    if (xs.length - 1 !== grid.cols || ys.length - 1 !== grid.rows) Object.assign(grid, { xs, ys, cols: xs.length - 1, rows: ys.length - 1 });
    return { ok, sx, sy, grid };
  };
  const found = lattice(a.pitch);
  if (found.ok) {
    // 复核：格线大多要贴着边。细了一倍的格距（一半的格线落在色块中间）、只靠画框几条强线对上的格距，都过不了
    const empty = (g: PixelGrid) => {
      const band = Math.max(1, Math.round(BAND_RATIO * g.pitch));
      return Math.max(
        emptyLines(grad.qx, latticeLines(g.offsetX, g.pitch, img.width), band),
        emptyLines(grad.qy, latticeLines(g.offsetY, g.pitch, img.height), band));
    };
    if (empty(found.grid) <= LATTICE_MAX_EMPTY) {
      // 规则格距也可能估大一倍（真格距是 10.5 这种半像素时，整数里只有 21 对得上）：一半的边落在格子中间。
      // 不规则格线那边找到了细得多、边也集中得多的格距，就用那边的
      const g = found.grid, band = Math.max(1, Math.round(BAND_RATIO * g.pitch));
      const cx = concentration(grad.qx, latticeLines(g.offsetX, g.pitch, img.width), band);
      const cy = concentration(grad.qy, latticeLines(g.offsetY, g.pitch, img.height), band);
      const finer = irregular?.grid && irregular.pitch * 1.5 <= g.pitch
        && irregular.concentrationX >= cx + LATTICE_COARSE_GAP && irregular.concentrationY >= cy + LATTICE_COARSE_GAP;
      return finer ? irregular!.grid : g;
    }
    // 换成它的整数倍：命中的边不能比原来少（真格距的 2 倍会漏掉一半的边），从大到小取第一个各项都过的
    const multiples: number[] = [];
    for (let k = Math.floor(MAX_PITCH / a.pitch); k >= 2; k--) multiples.push(a.pitch * k);
    for (const p of multiples) {
      const t = lattice(p);
      if (t.ok && t.sx >= found.sx * LATTICE_KEEP && t.sy >= found.sy * LATTICE_KEEP && empty(t.grid) <= LATTICE_MAX_EMPTY) return t.grid;
    }
    irregular = analyzeIrregular(grad, img.width, multiples);
  }
  // 规则格距套不上，试不规则格线
  return irregular?.grid ?? null;
}

/** 按识别出的网格重新采样：每格取中心区域的多数色（避开格子边缘的压缩毛边），输出 1 像素 = 1 格的小图 */
export function resampleOnGrid(img: RgbaImage, grid: PixelGrid): RgbaImage {
  const { pitch, offsetX, offsetY, cols, rows } = grid;
  const out = new Uint8ClampedArray(cols * rows * 4);
  const xs = grid.xs ?? Array.from({ length: cols + 1 }, (_, c) => offsetX + c * pitch);
  const ys = grid.ys ?? Array.from({ length: rows + 1 }, (_, r) => offsetY + r * pitch);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // 每格取中间一半区域，避开格子边缘的软边
      const cw = xs[c + 1] - xs[c], ch = ys[r + 1] - ys[r];
      const x0 = Math.round(xs[c] + cw * 0.25), x1 = Math.max(x0 + 1, Math.round(xs[c + 1] - cw * 0.25));
      const y0 = Math.round(ys[r] + ch * 0.25), y1 = Math.max(y0 + 1, Math.round(ys[r + 1] - ch * 0.25));
      const tally = new Map<number, number>();
      let alphaSum = 0, n = 0;
      for (let y = y0; y < y1 && y < img.height; y++) {
        for (let x = x0; x < x1 && x < img.width; x++) {
          const i = (y * img.width + x) * 4;
          n++;
          alphaSum += img.data[i + 3];
          if (img.data[i + 3] < 128) continue;
          // 量化到 4 级/通道再投票，JPEG 噪点不会把同一块色拆成几十种
          const key = ((img.data[i] >> 4) << 8) | ((img.data[i + 1] >> 4) << 4) | (img.data[i + 2] >> 4);
          tally.set(key, (tally.get(key) ?? 0) + 1);
        }
      }
      const o = (r * cols + c) * 4;
      if (!n || tally.size === 0) {
        out[o + 3] = 0;
        continue;
      }
      let bestKey = 0, bestN = 0;
      for (const [k, v] of tally) if (v > bestN) [bestKey, bestN] = [k, v];
      // 用该主色桶内像素的平均值作为输出色
      let rs = 0, gs = 0, bs = 0, m = 0;
      for (let y = y0; y < y1 && y < img.height; y++) {
        for (let x = x0; x < x1 && x < img.width; x++) {
          const i = (y * img.width + x) * 4;
          if (img.data[i + 3] < 128) continue;
          const key = ((img.data[i] >> 4) << 8) | ((img.data[i + 1] >> 4) << 4) | (img.data[i + 2] >> 4);
          if (key !== bestKey) continue;
          rs += img.data[i];
          gs += img.data[i + 1];
          bs += img.data[i + 2];
          m++;
        }
      }
      out[o] = Math.round(rs / m);
      out[o + 1] = Math.round(gs / m);
      out[o + 2] = Math.round(bs / m);
      out[o + 3] = alphaSum / n >= 128 ? 255 : 0;
    }
  }
  keepThinLines(img, xs, ys, cols, rows, out);
  return { width: cols, height: rows, data: out };
}

/**
 * 细线不断：AI 画的像素图里，眼镜框、口袋线、发丝这类深色线常常比一格细、也不在格子正中，
 * 按格子中间的多数色取，线经过格子边上时这一格就读成了底色，线就断了。
 * 这里补一遍：一格里深色（描边那么深）、又明显比它读出的颜色深的像素占到三成以上，就按这些深色像素取色。
 * 只认深色的线：浅底上的红线、棕线这类中间调的细线不补（邮票内框那种两像素的细线会被补成半截、颜色也发灰）。
 * 两种情况不补，免得把线撑粗、把色块撑大：
 * - 深色像素偏在格子一侧，而那一侧的邻格本来就是深色（是旁边色块没对齐格线蹭进来的，不是线）；
 * - 一条线正好骑在两格中间，两格都够三成：只留深色多的那一格。
 * 格子太小（不到 8 像素）时不做：没有足够的像素判断。真正的像素画每格只有一种颜色，不受影响。
 */
const LINE_MIN_CELL = 8;
const LINE_MIN_SHARE = 0.3;
const LINE_MAX_L = 0.45;      // 线本身要这么深（Oklab 亮度）
const LINE_DARKER = 0.2;      // 还要比这一格读出的颜色暗这么多
const LINE_OFF_CENTER = 0.15; // 深色像素的重心偏离格子中心这么多（格宽的比例）算偏在一侧
function keepThinLines(img: RgbaImage, xs: number[], ys: number[], cols: number, rows: number, out: Uint8ClampedArray): void {
  // 每个像素都要算亮度，一张 1024 的图有一百万个：按 5 位 / 通道查表，同一档颜色只算一次
  const lut = new Float32Array(32768).fill(-1);
  const light = (i: number) => {
    const r = img.data[i] >> 3, g = img.data[i + 1] >> 3, b = img.data[i + 2] >> 3;
    const key = (r << 10) | (g << 5) | b;
    if (lut[key] < 0) lut[key] = rgbToLab((r << 3) | 4, (g << 3) | 4, (b << 3) | 4)[0];
    return lut[key];
  };
  const cellL = new Float32Array(cols * rows);
  for (let k = 0; k < cols * rows; k++) cellL[k] = out[k * 4 + 3] ? rgbToLab(out[k * 4], out[k * 4 + 1], out[k * 4 + 2])[0] : -1;
  interface Line { share: number; rgb: [number, number, number]; dx: number; dy: number }
  const found = new Map<number, Line>();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const x0 = Math.round(xs[c]), x1 = Math.min(img.width, Math.round(xs[c + 1]));
      const y0 = Math.round(ys[r]), y1 = Math.min(img.height, Math.round(ys[r + 1]));
      if (cellL[k] < 0 || x1 - x0 < LINE_MIN_CELL || y1 - y0 < LINE_MIN_CELL) continue;
      let n = 0, dark = 0, rs = 0, gs = 0, bs = 0, sx = 0, sy = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4;
          if (img.data[i + 3] < 128) continue;
          n++;
          const l = light(i);
          if (l > LINE_MAX_L || cellL[k] - l < LINE_DARKER) continue;
          dark++;
          rs += img.data[i];
          gs += img.data[i + 1];
          bs += img.data[i + 2];
          sx += x + 0.5;
          sy += y + 0.5;
        }
      }
      if (!n || dark < n * LINE_MIN_SHARE) continue;
      found.set(k, {
        share: dark / n,
        rgb: [Math.round(rs / dark), Math.round(gs / dark), Math.round(bs / dark)],
        dx: (sx / dark - (x0 + x1) / 2) / (x1 - x0),
        dy: (sy / dark - (y0 + y1) / 2) / (y1 - y0),
      });
    }
  }
  for (const [k, line] of found) {
    const c = k % cols, r = (k - c) / cols;
    const lineL = rgbToLab(...line.rgb)[0];
    // 深色像素偏向哪一侧，就看那一侧的邻格
    const sides: Array<[number, number]> = [];
    if (Math.abs(line.dx) > LINE_OFF_CENTER) sides.push([Math.sign(line.dx), 0]);
    if (Math.abs(line.dy) > LINE_OFF_CENTER) sides.push([0, Math.sign(line.dy)]);
    let keep = true;
    for (const [dx, dy] of sides) {
      const nc = c + dx, nr = r + dy;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const j = nr * cols + nc;
      const other = found.get(j);
      if (other ? other.share > line.share || (other.share === line.share && j < k) : cellL[j] >= 0 && cellL[j] - lineL < LINE_DARKER / 2) keep = false;
    }
    if (!keep) continue;
    out[k * 4] = line.rgb[0];
    out[k * 4 + 1] = line.rgb[1];
    out[k * 4 + 2] = line.rgb[2];
  }
}
