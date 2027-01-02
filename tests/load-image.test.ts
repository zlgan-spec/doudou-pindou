// 读图前的像素数检查：文件不大但像素极多的图（解压炸弹）要在解码前拦下；文件头读不出宽高的，解码后再按实际宽高拦
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@platform', () => ({ platform: { decodeImage: (file: Blob) => Promise.resolve(file) } }));
import { FileTooLargeError, MAX_PIXELS, headerSize, loadImage, tooManyPixels } from '../src/ui/loadImage';

const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap(p => (typeof p === 'string' ? [...p].map(ch => ch.charCodeAt(0)) : p)));
const file = (data: Uint8Array<ArrayBuffer>, name: string, type: string) => new File([data], name, { type });
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];
const be16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const pad = (n: number) => new Array<number>(n).fill(0);

const png = (w: number, h: number) => bytes([0x89], 'PNG', [13, 10, 26, 10], be32(13), 'IHDR', be32(w), be32(h), [8, 6, 0, 0, 0], pad(8));
const gif = (w: number, h: number) => bytes('GIF89a', le16(w), le16(h), [0x80, 0, 0], pad(16));
/** JPEG：SOI + 一段 APP0（body 字节）+ SOF0 */
const jpeg = (w: number, h: number, body = 14) => bytes([0xff, 0xd8, 0xff, 0xe0], be16(body + 2), pad(body), [0xff, 0xc0], be16(17), [8], be16(h), be16(w), [3], pad(16));
const riff = (chunk: string, payload: number[]) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [0, 0, 0, 0], payload, pad(16));
const webpLossy = (w: number, h: number) => riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h)]);
function webpLossless(w: number, h: number): Uint8Array<ArrayBuffer> {
  const bits = (w - 1) | ((h - 1) << 14); // 宽 - 1 占低 14 位，高 - 1 占接下来的 14 位（超过 32 位的部分这里用不到）
  return riff('VP8L', [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff]);
}
const webpExtended = (w: number, h: number) => riff('VP8X', [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

describe('文件头里的宽高', () => {
  it.each([
    ['PNG', png(300, 200)],
    ['GIF', gif(300, 200)],
    ['JPEG', jpeg(300, 200)],
    ['WebP 有损', webpLossy(300, 200)],
    ['WebP 无损', webpLossless(300, 200)],
    ['WebP 扩展格式', webpExtended(300, 200)],
  ])('%s 读得出来', async (_name, data) => {
    expect(await headerSize(new Blob([data]))).toEqual([300, 200]);
  });

  it('各格式能写下的最大宽高都读对', async () => {
    expect(await headerSize(new Blob([gif(65535, 65535)]))).toEqual([65535, 65535]);
    expect(await headerSize(new Blob([webpLossy(16383, 16383)]))).toEqual([16383, 16383]);
    expect(await headerSize(new Blob([webpLossless(16384, 16384)]))).toEqual([16384, 16384]);
    expect(await headerSize(new Blob([webpLossless(16384, 3)]))).toEqual([16384, 3]);
    expect(await headerSize(new Blob([webpExtended(16777216, 12345)]))).toEqual([16777216, 12345]);
  });

  it('读不出来的返回 null：HEIC、SOF 不在前 256KB 的 JPEG、截断的文件、别的东西', async () => {
    expect(await headerSize(new Blob([bytes([0, 0, 0, 24], 'ftypheic', pad(32))]))).toBeNull();
    const farSof = new Uint8Array(300 * 1024); // 前面全是别的数据，SOF 在 256KB 以后
    farSof.set([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xfd]); // 一段 65533 字节的 APP1，后面跟的也不是 SOF
    expect(await headerSize(new Blob([farSof]))).toBeNull();
    expect(await headerSize(new Blob([bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X')]))).toBeNull();
    expect(await headerSize(new Blob([bytes('GIF8')]))).toBeNull();
    expect(await headerSize(new Blob([bytes('hello world, not an image at all')]))).toBeNull();
    expect(await headerSize(new Blob([]))).toBeNull();
  });
});

describe('超过 4000 万像素', () => {
  const decode = vi.fn();
  afterEach(() => { vi.unstubAllGlobals(); decode.mockReset(); });
  const stub = (width = 10, height = 10) => {
    const bitmap = { width, height, close: vi.fn() };
    decode.mockResolvedValue(bitmap);
    vi.stubGlobal('createImageBitmap', decode);
    return bitmap;
  };

  it.each([
    ['PNG', png(8000, 5001), 'a.png', 'image/png'],
    ['GIF', gif(40000, 1001), 'a.gif', 'image/gif'],
    ['JPEG', jpeg(8000, 5001), 'a.jpg', 'image/jpeg'],
    ['WebP 有损', webpLossy(8000, 5001), 'a.webp', 'image/webp'],
    ['WebP 无损', webpLossless(8000, 5001), 'a.webp', 'image/webp'],
    ['WebP 扩展格式', webpExtended(8000, 5001), 'a.webp', 'image/webp'],
  ])('%s：解码前就拒绝，不交给浏览器解码', async (_name, data, name, type) => {
    stub();
    expect(data.length).toBeLessThan(1024);
    await expect(loadImage(file(data, name, type))).rejects.toBeInstanceOf(FileTooLargeError);
    expect(decode).not.toHaveBeenCalled();
  });

  it('正好 4000 万像素不拦在文件头这一步', async () => {
    stub(8000, 5001); // 让它在解码后那一步停下，证明文件头这步放行了
    expect(8000 * 5000).toBe(MAX_PIXELS);
    await expect(loadImage(file(png(8000, 5000), 'a.png', 'image/png'))).rejects.toBeInstanceOf(FileTooLargeError);
    expect(decode).toHaveBeenCalledOnce();
  });

  it('文件头读不出宽高（SOF 很靠后的 JPEG、HEIC）：解码后按实际宽高再判一次，超了就停、释放位图、不往画布上画', async () => {
    const createElement = vi.fn();
    vi.stubGlobal('document', { createElement });
    const farSof = new Uint8Array(300 * 1024);
    farSof.set([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xfd]);
    for (const f of [file(farSof, 'a.jpg', 'image/jpeg'), file(bytes([0, 0, 0, 24], 'ftypheic', pad(32)), 'a.heic', 'image/heic')]) {
      const bitmap = stub(10000, 4001);
      await expect(loadImage(f)).rejects.toBeInstanceOf(FileTooLargeError);
      expect(decode).toHaveBeenCalledOnce();
      expect(bitmap.close).toHaveBeenCalledOnce();
      decode.mockReset();
    }
    expect(createElement).not.toHaveBeenCalled();
  });

  // 打开裁剪窗之前问的就是这一个：四种格式超限都答得出来，不用解码
  it.each([
    ['PNG', png(7000, 6000)],
    ['GIF', gif(7000, 6000)],
    ['JPEG', jpeg(7000, 6000)],
    ['WebP 有损', webpLossy(7000, 6000)],
    ['WebP 无损', webpLossless(7000, 6000)],
    ['WebP 扩展格式', webpExtended(7000, 6000)],
  ])('%s 7000×6000：只看文件头就知道超了', async (_name, data) => {
    stub();
    expect(await tooManyPixels(new Blob([data]))).toBe(true);
    expect(decode).not.toHaveBeenCalled();
  });

  it('没超的、文件头读不出宽高的：不在这一步拦（读不出的留给解码后再判）', async () => {
    expect(await tooManyPixels(new Blob([png(8000, 5000)]))).toBe(false);
    expect(await tooManyPixels(new Blob([bytes([0, 0, 0, 24], 'ftypheic', pad(32))]))).toBe(false);
    const farSof = new Uint8Array(300 * 1024);
    farSof.set([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xfd]);
    expect(await tooManyPixels(new Blob([farSof]))).toBe(false);
    expect(await tooManyPixels(new Blob([bytes('not an image')]))).toBe(false);
  });

  it('超过 30MB 的文件直接不读', async () => {
    stub();
    const big = { size: 30 * 1024 * 1024 + 1, name: 'a.png', type: 'image/png' } as File;
    await expect(loadImage(big)).rejects.toBeInstanceOf(FileTooLargeError);
    expect(decode).not.toHaveBeenCalled();
  });
});
