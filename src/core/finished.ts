// 拼豆成品预览：把图纸画成「拼好、熨平之后」的样子。只读图纸，不改它；纯计算，界面和缩略图都能复用。
//
// 每颗豆是一个圆顶：中间有孔，往外到半径 R 降到 0，顶部平、边缘圆。熨平的豆子胀开和邻居连上：
// 同色相邻的豆子高度按「或」叠加、融成一片；不同颜色之间取高的那个，交界处留一道很浅的缝。
// 外轮廓是一颗颗圆豆的起伏，不是方块台阶。高度算出法线，用左上来的柔光上色（哑光，没有高光），
// 孔里画孔壁的阴影，材料下面一层柔和投影。参数是 2026-12-05 在四种质感里选定的「熨平 · 哑光柔和」。
import type { Grid } from './grid';
import { colorOf } from './palette';

const R = 0.74; // 豆子胀开后的半径（豆距 = 1）
const P = 2.6; // 圆顶形状：越大顶越平、边越陡
const HOLE = 0.08; // 熨平后剩下的孔
const RIM = 0.06; // 孔边升起的宽度
const FLATTEN = 0.22; // 顶上的浅起伏压平多少
const LIGHT = 0.22; // 明暗强度
const GRAIN = 0.035; // 表面细颗粒
const SEAM = 0.1; // 不同颜色交界的浅缝
const SHADOW = 0.14; // 投影深浅
const HOLE_SHADE = 0.2; // 孔里的阴影
export const FINISHED_BG = '#eeebe5';

export interface FinishedImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const hexRgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// 固定的噪声：同一张图每次画都一样，不闪
function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** 一颗豆在距中心 d 处的高度：孔里 0，孔边升起，顶部平，到 R 处圆滑落到 0 */
function bump(d: number): number {
  if (d >= R || d <= HOLE) return 0;
  const outer = Math.sqrt(Math.max(0, 1 - Math.pow(d / R, P)));
  const t = Math.min(1, (d - HOLE) / RIM);
  return outer * t * t * (3 - 2 * t);
}

/** 一块合适的豆子像素大小：整张放进 maxSide 像素以内，每颗 4–24 像素 */
export function finishedScale(grid: Grid, maxSide: number): number {
  return Math.max(4, Math.min(24, Math.floor(maxSide / (Math.max(grid.width, grid.height) + 1.6))));
}

/** 画成品图。s = 每颗豆多少像素；四周留出 0.8 颗的边给投影和胀出来的轮廓；bg 是底色（#rrggbb） */
export function renderFinished(grid: Grid, s: number, bgHex: string = FINISHED_BG): FinishedImage {
  const { width: w, height: h, cells } = grid;
  const pad = Math.ceil(s * 0.8);
  const W = w * s + pad * 2, H = h * s + pad * 2;
  // 颜色编号：同色比较只比编号
  const ids = new Map<string, number>();
  const palette: [number, number, number][] = [];
  const cid = new Int32Array(w * h).fill(-1);
  cells.forEach((c, i) => {
    if (!c) return;
    let k = ids.get(c);
    if (k === undefined) {
      k = palette.length;
      ids.set(c, k);
      palette.push(hexRgb(colorOf(c).hex));
    }
    cid[i] = k;
  });

  const height = new Float32Array(W * H);
  const owner = new Int32Array(W * H).fill(-1);
  const seam = new Float32Array(W * H);
  const accC = new Int32Array(9), accV = new Float32Array(9);
  for (let py = 0; py < H; py++) {
    const by = (py + 0.5 - pad) / s;
    const cy = Math.floor(by);
    for (let px = 0; px < W; px++) {
      const bx = (px + 0.5 - pad) / s;
      const cx = Math.floor(bx);
      // 周围 3×3 颗按颜色归组，组内「或」叠加
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = cy + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = cx + dx;
          if (xx < 0 || xx >= w) continue;
          const c = cid[yy * w + xx];
          if (c < 0) continue;
          const v = bump(Math.hypot(bx - (xx + 0.5), by - (yy + 0.5)));
          if (v <= 0) continue;
          let j = 0;
          while (j < n && accC[j] !== c) j++;
          if (j === n) { accC[n] = c; accV[n] = 0; n++; }
          accV[j] = 1 - (1 - accV[j]) * (1 - v);
        }
      }
      if (!n) continue;
      let best = -1, bv = 0, sv = 0;
      for (let j = 0; j < n; j++) {
        if (accV[j] > bv) { sv = bv; bv = accV[j]; best = accC[j]; } else if (accV[j] > sv) sv = accV[j];
      }
      const k = py * W + px;
      height[k] = Math.min(1, bv / (1 - FLATTEN));
      owner[k] = best;
      if (sv > 0) seam[k] = Math.max(0, 1 - (bv - sv) / 0.18);
    }
  }

  // 投影：材料往右下挪一点再模糊两遍
  const shadow = new Float32Array(W * H);
  const off = Math.max(1, Math.round(s * 0.1));
  for (let y = off; y < H; y++) for (let x = off; x < W; x++) shadow[y * W + x] = height[(y - off) * W + (x - off)] > 0.02 ? 1 : 0;
  const br = Math.max(1, Math.round(s * 0.18));
  boxBlur(shadow, W, H, br);
  boxBlur(shadow, W, H, br);

  const data = new Uint8ClampedArray(W * H * 4);
  const bg = hexRgb(bgHex);
  const lx0 = -0.45, ly0 = -0.6, lz0 = 0.66;
  const ln = Math.hypot(lx0, ly0, lz0);
  const lx = lx0 / ln, ly = ly0 / ln, lz = lz0 / ln;
  const slope = 0.55 * s;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = y * W + x;
      const sh = shadow[k] * SHADOW;
      let r = bg[0] * (1 - sh), g = bg[1] * (1 - sh), b = bg[2] * (1 - sh);
      const hv = height[k];
      if (hv <= 0) {
        // 孔里：看到的是孔壁的阴影，不是一个发白的亮点
        const bx = (x + 0.5 - pad) / s, by = (y + 0.5 - pad) / s;
        const cx = Math.floor(bx), cy = Math.floor(by);
        if (cx >= 0 && cy >= 0 && cx < w && cy < h && cid[cy * w + cx] >= 0) {
          const d = Math.hypot(bx - cx - 0.5, by - cy - 0.5);
          if (d < HOLE + 0.01) {
            const c = palette[cid[cy * w + cx]];
            const t = HOLE_SHADE * (0.6 + 0.4 * (d / HOLE));
            r = r * (1 - t) + c[0] * 0.45 * t; g = g * (1 - t) + c[1] * 0.45 * t; b = b * (1 - t) + c[2] * 0.45 * t;
          }
        }
      } else if (owner[k] >= 0) {
        const c = palette[owner[k]];
        const hx = (height[x < W - 1 ? k + 1 : k] - height[x > 0 ? k - 1 : k]) * slope * 0.5;
        const hy = (height[y < H - 1 ? k + W : k] - height[y > 0 ? k - W : k]) * slope * 0.5;
        const nl = Math.hypot(hx, hy, 1);
        const ndl = (-hx * lx - hy * ly + lz) / nl;
        const shade = 1 + (ndl - lz) * LIGHT * 2 - seam[k] * SEAM + (hash(x, y) - 0.5) * GRAIN * 2;
        const a = Math.min(1, hv / 0.06); // 边缘和背景混一下，不起锯齿
        r = r * (1 - a) + c[0] * shade * a;
        g = g * (1 - a) + c[1] * shade * a;
        b = b * (1 - a) + c[2] * shade * a;
      }
      data[k * 4] = r;
      data[k * 4 + 1] = g;
      data[k * 4 + 2] = b;
      data[k * 4 + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

function boxBlur(a: Float32Array, W: number, H: number, r: number): void {
  const tmp = new Float32Array(a.length);
  const d = 2 * r + 1;
  for (let y = 0; y < H; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += a[y * W + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = acc / d;
      acc += a[y * W + Math.min(W - 1, x + r + 1)] - a[y * W + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      a[y * W + x] = acc / d;
      acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
    }
  }
}
