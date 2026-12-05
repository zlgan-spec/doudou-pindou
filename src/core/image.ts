// 出图核心使用的图片和主体蒙版格式，与浏览器 ImageData 兼容，但不依赖页面。
import { labDistance, rgbToLab, type Lab } from './color';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray; // RGBA
}

/** 主体蒙版：每个像素 0~1，1 = 主体 */
export interface Mask {
  width: number;
  height: number;
  data: Float32Array;
}

// --- 纯色背景：边缘颜色足够统一时，从边缘往里去除相近颜色 ---

const PLAIN_EDGE_SHARE = 0.8;    // 边缘至少 8 成像素接近同一颜色，才算纯色背景
const PLAIN_EDGE_TOLERANCE = 0.06;
const PLAIN_FILL_TOLERANCE = 0.07;
const FILL_GLOBAL_TOLERANCE = 0.2;  // 背景整体允许离种子色多远（照顾暗角、渐变）
const FILL_STEP_TOLERANCE = 0.03;   // 相邻两个像素之间最多差多少（主体边界是突变，过不去）

function labAt(img: RgbaImage, i: number): Lab {
  return rgbToLab(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]);
}

function isTransparent(img: RgbaImage, i: number): boolean {
  return img.data[i * 4 + 3] < 128;
}

function borderIndices(width: number, height: number): number[] {
  const out: number[] = [];
  for (let x = 0; x < width; x++) out.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) out.push(y * width, y * width + width - 1);
  return out;
}

/** 图片本身带透明背景时直接用透明度做蒙版 */
export function alphaMask(img: RgbaImage): Mask | null {
  let transparent = 0;
  const data = new Float32Array(img.width * img.height);
  for (let i = 0; i < data.length; i++) {
    data[i] = img.data[i * 4 + 3] / 255;
    if (data[i] < 0.5) transparent++;
  }
  return transparent > data.length * 0.02 ? { width: img.width, height: img.height, data } : null;
}

/**
 * 从边缘上接近 center 颜色的像素出发向内填充。两个条件同时满足才继续：
 * 和种子色的差在 FILL_GLOBAL_TOLERANCE 内（背景可以有暗角、渐变），
 * 和来源像素的差在 FILL_STEP_TOLERANCE 内（主体边界是颜色突变，过不去）。
 */
function floodBackground(img: RgbaImage, center: Lab, border: number[]): Uint8Array {
  const { width, height } = img;
  const background = new Uint8Array(width * height);
  const labs = new Map<number, Lab>();
  const lab = (i: number) => {
    let l = labs.get(i);
    if (!l) labs.set(i, (l = labAt(img, i)));
    return l;
  };
  const stack: number[] = [];
  for (const i of border) {
    if (labDistance(lab(i), center) < PLAIN_FILL_TOLERANCE) {
      background[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop()!;
    const from = lab(i);
    const x = i % width, y = (i - x) / width;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (background[j]) continue;
      if (isTransparent(img, j)) {
        background[j] = 1;
        stack.push(j);
        continue;
      }
      const here = lab(j);
      if (labDistance(here, center) < FILL_GLOBAL_TOLERANCE && labDistance(here, from) < FILL_STEP_TOLERANCE) {
        background[j] = 1;
        stack.push(j);
      }
    }
  }
  return background;
}

function toMask(background: Uint8Array, width: number, height: number): Mask {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = background[i] ? 0 : 1;
  return { width, height, data };
}

/**
 * 主体贴着画面边缘时，边缘颜色不够统一，但背景仍然是一种平涂色：
 * 取边缘上最多的那种颜色，只要它占边缘三成以上、填充后连成一片且占画面一定面积，就当背景。
 * 填出来的背景得真是平涂色（绝大部分接近那种颜色）：照片里的墙有明暗，填充会顺着渐变
 * 漫进脸、浅色猫毛这些颜色相近的主体，这种交给抠图模型。
 */
const DOMINANT_MIN_BORDER_SHARE = 0.3;
const DOMINANT_MIN_AREA_SHARE = 0.1;
const DOMINANT_MIN_FLAT_SHARE = 0.8;

export function dominantBorderMask(img: RgbaImage): Mask | null {
  const { width, height } = img;
  const border = borderIndices(width, height).filter(i => !isTransparent(img, i));
  if (border.length === 0) return null;
  const labs = border.map(i => labAt(img, i));
  const centers: { lab: Lab; n: number }[] = [];
  for (const lab of labs) {
    const hit = centers.find(c => labDistance(c.lab, lab) < PLAIN_EDGE_TOLERANCE);
    if (hit) hit.n++;
    else centers.push({ lab, n: 1 });
  }
  const top = centers.sort((a, b) => b.n - a.n)[0];
  if (top.n < labs.length * DOMINANT_MIN_BORDER_SHARE) return null;
  const background = floodBackground(img, top.lab, border);
  let area = 0, flat = 0;
  for (let i = 0; i < background.length; i++) {
    if (!background[i]) continue;
    area++;
    if (isTransparent(img, i) || labDistance(labAt(img, i), top.lab) < PLAIN_EDGE_TOLERANCE) flat++;
  }
  if (area < width * height * DOMINANT_MIN_AREA_SHARE) return null;
  if (flat < area * DOMINANT_MIN_FLAT_SHARE) return null;
  return toMask(background, width, height);
}

/** 纯色背景时返回蒙版，否则返回 null（交给抠图模型） */
export function plainBackgroundMask(img: RgbaImage): Mask | null {
  const { width, height } = img;
  const border = borderIndices(width, height).filter(i => !isTransparent(img, i));
  if (border.length === 0) return null;
  const labs = border.map(i => labAt(img, i));
  const median: Lab = [0, 1, 2].map(k => {
    const v = labs.map(l => l[k]).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  }) as Lab;
  const close = labs.filter(l => labDistance(l, median) < PLAIN_EDGE_TOLERANCE).length;
  if (close < labs.length * PLAIN_EDGE_SHARE) return null;
  return toMask(floodBackground(img, median, border), width, height);
}

// 蒙版整理的两个阈值（按整张图的面积算）：
// 另一块主体至少有最大那块的 35%、又占全图 1% 以上才留（两只猫、两片嘴唇）；更小的是背景里的碎渣、截图里的界面条。
// 最大那块本身不到全图 2% 时一块都不加：那是没认出主体，交给「没认出主体」处理
const KEEP_SHARE_OF_MAIN = 0.35;
const KEEP_SHARE_OF_IMAGE = 0.01;
const MAIN_MIN_SHARE = 0.02;
// 主体内部的洞不到全图 0.6%（52 板上约 16 颗）就填，是蒙版的破洞；更大的是真空隙（手臂和身体之间、嘴唇中间）
const SMALL_HOLE_SHARE = 0.006;

export interface CleanMaskOptions {
  /** 填多大的洞（占全图的比例）。图片自带透明背景时传 0：作者抠好的空洞一个都不填 */
  holeShare?: number;
}

/** 蒙版整理：二值化；留下最大的主体和够大的其他主体，去掉碎渣；只填主体内部的小破洞 */
export function cleanMask(mask: Mask, options: CleanMaskOptions = {}): Mask {
  const { width, height } = mask;
  const n = width * height;
  const holeShare = options.holeShare ?? SMALL_HOLE_SHARE;
  const fg = new Uint8Array(n);
  for (let i = 0; i < n; i++) fg[i] = mask.data[i] >= 0.5 ? 1 : 0;

  // 同一个值连成一片的区域编号（4 邻接），返回每片的面积
  const regions = (want: (i: number) => boolean, label: Int32Array): number[] => {
    const sizes: number[] = [];
    for (let s = 0; s < n; s++) {
      if (label[s] !== -1 || !want(s)) continue;
      const id = sizes.length, stack = [s];
      label[s] = id;
      let size = 0;
      while (stack.length) {
        const i = stack.pop()!;
        size++;
        const x = i % width, y = (i - x) / width;
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (label[j] !== -1 || !want(j)) continue;
          label[j] = id;
          stack.push(j);
        }
      }
      sizes.push(size);
    }
    return sizes;
  };

  const part = new Int32Array(n).fill(-1);
  const sizes = regions(i => fg[i] === 1, part);
  if (sizes.length === 0) return { width, height, data: new Float32Array(n) };
  const biggest = Math.max(...sizes);
  const extras = biggest >= n * MAIN_MIN_SHARE;
  const keep = sizes.map(s => s === biggest || (extras && s >= biggest * KEEP_SHARE_OF_MAIN && s >= n * KEEP_SHARE_OF_IMAGE));
  const kept = (i: number) => part[i] !== -1 && keep[part[i]];

  // 不属于留下的主体的地方：连着图片边缘的是背景；被主体围住的是洞，小的填上，大的留着
  const gap = new Int32Array(n).fill(-1);
  const gapSizes = regions(i => !kept(i), gap);
  const touchesBorder = new Uint8Array(gapSizes.length);
  for (const i of borderIndices(width, height)) if (gap[i] !== -1) touchesBorder[gap[i]] = 1;
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (kept(i)) data[i] = 1;
    else if (!touchesBorder[gap[i]] && gapSizes[gap[i]] <= n * holeShare) data[i] = 1;
  }
  return { width, height, data };
}

/** 蒙版缩放到图片尺寸（最近邻） */
export function resizeMask(mask: Mask, width: number, height: number): Mask {
  if (mask.width === width && mask.height === height) return mask;
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(mask.height - 1, Math.floor((y + 0.5) * mask.height / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(mask.width - 1, Math.floor((x + 0.5) * mask.width / width));
      data[y * width + x] = mask.data[sy * mask.width + sx];
    }
  }
  return { width, height, data };
}
