// 抠图入口：图片自带透明背景 → 直接用；纯色背景 → 算法去除；其他 → 抠图模型（有模型的渠道）。失败时退回不抠图。
import { platform } from '@platform';
import { alphaMask, cleanMask, dominantBorderMask, plainBackgroundMask, type Mask, type RgbaImage } from '../core/image';

export type CutoutMethod = 'alpha' | 'plain' | 'model' | 'failed';

/**
 * 没抠成的原因，决定提示怎么说、要不要让用户重试：
 * - unsupported：这里抠不了复杂背景（小工具没有模型；像素画不跑模型）
 * - error：模型下载、加载出错或超时，可能是网络问题，再试一次可能就好
 * - nosubject：抠完几乎全空或全满，没认出主体
 */
export type CutoutFailure = 'unsupported' | 'error' | 'nosubject';

export interface CutoutResult {
  mask: Mask | null;
  method: CutoutMethod;
  failure?: CutoutFailure;
}

/** 抠出来几乎为空或几乎全满，说明没认出主体（比如整张纯色图），退回不抠图 */
function usable(mask: Mask): boolean {
  const covered = mask.data.reduce((n, v) => n + v, 0) / mask.data.length;
  return covered >= 0.02 && covered <= 0.98;
}

const failed = (failure: CutoutFailure): CutoutResult => ({ mask: null, method: 'failed', failure });

export interface CutoutOptions {
  /** 像素画只用透明 / 纯色背景两种办法；几十像素的小图跑模型没有意义 */
  allowModel?: boolean;
}

export async function cutout(image: RgbaImage, onLoading: () => void = () => {}, options: CutoutOptions = {}): Promise<CutoutResult> {
  const alpha = alphaMask(image);
  if (alpha) {
    const mask = cleanMask(alpha, { holeShare: 0 }); // 作者自己抠好的透明图，里面的空洞一个都不填
    return usable(mask) ? { mask, method: 'alpha' } : failed('nosubject');
  }
  const plain = plainBackgroundMask(image) ?? dominantBorderMask(image);
  if (plain) {
    const mask = cleanMask(plain);
    if (usable(mask)) return { mask, method: 'plain' };
  }
  const model = platform.cutoutModel;
  if (options.allowModel === false || !model) return failed('unsupported');
  let data: Float32Array;
  try {
    data = await model(image, onLoading);
  } catch {
    return failed('error');
  }
  const mask = cleanMask({ width: image.width, height: image.height, data });
  return usable(mask) ? { mask, method: 'model' } : failed('nosubject');
}
