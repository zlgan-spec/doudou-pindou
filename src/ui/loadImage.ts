// 读取用户选的图片：先交给渠道解码（网站版 HEIC 转 PNG），再缩到最长边 1024 像素以内（更大没有意义，只会更慢、更占内存）。
import { platform } from '@platform';
import type { RgbaImage } from '../core/image';
import { stripChecker } from '../core/checker';
import { detectPixelGrid, resampleOnGrid } from '../core/pixelgrid';
import type { CropRect } from './Cropper';

const MAX_SIDE = 1024;

export function isHeic(file: File): boolean {
  return /\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type);
}

export interface LoadedImage {
  image: RgbaImage;
  previewUrl: string;
  /** 识别为像素画时，image 已重采样为 1 像素 = 1 格；这里记录原始格数 */
  pixelArt: { cols: number; rows: number } | null;
  /** 原图（像素画重采样前的）：像素画格数比豆板还大时，改用它按普通图缩小 */
  original: RgbaImage;
}

/** 超过 30MB 的图片不读：浏览器会先完整解码再缩小，特别大的图会把页面卡死 */
export const MAX_FILE_BYTES = 30 * 1024 * 1024;
export class FileTooLargeError extends Error {}

/**
 * 解码前先看文件头里的宽高（PNG 的 IHDR、JPEG 的 SOF、WebP 的三种头、GIF 的画布大小）：文件不大但像素极多的图，解码会占好几 GB 内存。
 * 读不出来（HEIC、AVIF、SOF 不在前 256KB 的 JPEG……）返回 null，解码之后再按实际宽高判一次
 */
export const MAX_PIXELS = 40e6;
export async function headerSize(file: Blob): Promise<[number, number] | null> {
  const b = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b.length >= 24) return [u32(16), u32(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16(i + 7), u16(i + 5)];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + u16(i + 2);
    }
    return null;
  }
  const tag = (i: number, s: string) => b.length >= i + s.length && s.split('').every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (tag(0, 'GIF8') && b.length >= 10) return [b[6] | (b[7] << 8), b[8] | (b[9] << 8)];
  if (tag(0, 'RIFF') && tag(8, 'WEBP') && b.length >= 30) {
    // 有损：帧头的起始码后面是 14 位的宽、高
    if (tag(12, 'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return [(b[26] | (b[27] << 8)) & 0x3fff, (b[28] | (b[29] << 8)) & 0x3fff];
    // 无损：标志字节 0x2f 后面连着 14 位的「宽 - 1」和 14 位的「高 - 1」
    if (tag(12, 'VP8L') && b[20] === 0x2f) return [1 + (b[21] | ((b[22] & 0x3f) << 8)), 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10))];
    // 扩展格式（带透明、动画）：画布的「宽 - 1」「高 - 1」各 24 位
    if (tag(12, 'VP8X')) return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
  }
  return null;
}

/** 文件头里写着的像素数就超了：不用解码就知道。打开裁剪窗之前也要问一次，裁剪窗会把整张图交给浏览器显示 */
export async function tooManyPixels(file: Blob): Promise<boolean> {
  const dims = await headerSize(file);
  return !!dims && dims[0] * dims[1] > MAX_PIXELS;
}

/** 读随包带的图（图纸库的原图）。小工具里不能用 fetch，用图片元素读出来再画一遍；读不到、不让取像素都会报错 */
export async function readBundledImage(url: string): Promise<Blob> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('没有这张图'));
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d')!.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('读不出这张图'))), 'image/png'));
}

/** crop：用户框出的部分（占原图的比例）；先按原图分辨率裁，再缩到最长边 1024 */
export async function loadImage(file: File, crop?: CropRect | null): Promise<LoadedImage> {
  if (file.size > MAX_FILE_BYTES) throw new FileTooLargeError('图片太大');
  if (await tooManyPixels(file)) throw new FileTooLargeError('图片像素太多');
  const blob = await platform.decodeImage(file);
  const bitmap = await createImageBitmap(blob);
  // 文件头里没读出宽高的，到这里才知道有多大：超了就不往下画
  if (bitmap.width * bitmap.height > MAX_PIXELS) {
    bitmap.close();
    throw new FileTooLargeError('图片像素太多');
  }
  const sx = crop ? Math.round(crop.x * bitmap.width) : 0, sy = crop ? Math.round(crop.y * bitmap.height) : 0;
  const sw = crop ? Math.max(1, Math.min(bitmap.width - sx, Math.round(crop.w * bitmap.width))) : bitmap.width;
  const sh = crop ? Math.max(1, Math.min(bitmap.height - sy, Math.round(crop.h * bitmap.height))) : bitmap.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, width, height);
  const full: RgbaImage = { width, height, data };
  // 「假透明」棋盘格背景改成真透明，预览也跟着显示透明
  if (stripChecker(full)) ctx.putImageData(new ImageData(data, width, height), 0, 0);
  const previewUrl = canvas.toDataURL('image/png');
  const grid = detectPixelGrid(full);
  if (grid && grid.cols >= 8 && grid.rows >= 8) {
    return { image: resampleOnGrid(full, grid), previewUrl, pixelArt: { cols: grid.cols, rows: grid.rows }, original: full };
  }
  return { image: full, previewUrl, pixelArt: null, original: full };
}
