// 存的是哪一种图：图纸，还是成品图（「看成品」开着时保存键存的就是成品图，看到什么存什么）。
// 渠道照它说存完的那句话（「成品图已下载」「图纸已存到相册」）；不给就和以前一样（网站版不说话，小工具版说「已保存到相册」）。
import type { ExportRequest, SaveKind } from './types';

export type { SaveKind };
export type KindRequest = ExportRequest;

export const kindOf = (req: ExportRequest): SaveKind | undefined => req.kind;
export const otherOf = (req: ExportRequest): (() => string[]) | undefined => req.other;
export const KIND_NAME: Record<SaveKind, string> = { sheet: '图纸', finished: '成品图' };
